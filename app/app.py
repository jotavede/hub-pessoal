"""Hub pessoal: calendário com login, leitura de agendas iCal e feed para o celular."""
import hashlib, hmac, ipaddress, os, re, secrets, socket, sqlite3, sys, threading, time, urllib.request
from datetime import date, datetime, timedelta, timezone
from urllib.parse import urljoin, urlsplit
from zoneinfo import ZoneInfo

import icalendar
import recurring_ical_events
from flask import Flask, Response, abort, g, jsonify, request, send_from_directory
from werkzeug.security import check_password_hash, generate_password_hash

DADOS = os.environ.get("HUB_DATA", "/data")
FUSO = ZoneInfo("America/Sao_Paulo")
SEGURO = os.environ.get("HUB_INSEGURO") != "1"      # "1" só para testes locais sem HTTPS
COOKIE = "__Host-hub" if SEGURO else "hub"
SESSAO_DIAS = 60
VALIDADE_CACHE = 300                                # segundos entre leituras de cada agenda
TAMANHO_MAX = 15 * 1024 * 1024
CORES = {"azul", "ambar", "rosa", "violeta", "verde"}
REPETE = {"", "DAILY", "WEEKLY", "MONTHLY", "YEARLY"}

app = Flask(__name__, static_folder=None)
app.config["MAX_CONTENT_LENGTH"] = 64 * 1024


# ---------- banco ----------
def conectar():
    c = sqlite3.connect(os.path.join(DADOS, "hub.db"), timeout=10)
    c.row_factory = sqlite3.Row
    return c


def criar_banco():
    with conectar() as c:
        c.execute("PRAGMA journal_mode=WAL")
        c.executescript("""
        CREATE TABLE IF NOT EXISTS config(chave TEXT PRIMARY KEY, valor TEXT);
        CREATE TABLE IF NOT EXISTS sessoes(hash TEXT PRIMARY KEY, expira REAL);
        CREATE TABLE IF NOT EXISTS eventos(id TEXT PRIMARY KEY, titulo TEXT, dia_inteiro INT,
          inicio TEXT, fim TEXT, repete TEXT, local TEXT, notas TEXT, alterado TEXT);
        CREATE TABLE IF NOT EXISTS agendas(id TEXT PRIMARY KEY, nome TEXT, url TEXT, cor TEXT,
          ics BLOB, lido REAL, tentado REAL, erro TEXT);
        """)
        c.execute("INSERT OR IGNORE INTO config VALUES('feed', ?)", (secrets.token_urlsafe(24),))


def db():
    if "db" not in g:
        g.db = conectar()
    return g.db


@app.teardown_appcontext
def fechar(_):
    c = g.pop("db", None)
    if c:
        c.close()


def config(chave):
    r = db().execute("SELECT valor FROM config WHERE chave=?", (chave,)).fetchone()
    return r and r["valor"]


def gravar(c, chave, valor):
    c.execute("INSERT OR REPLACE INTO config VALUES(?,?)", (chave, valor))


def resumo(txt):
    return hashlib.sha256(txt.encode()).hexdigest()


def erro(msg, status=400):
    return jsonify(erro=msg), status


# ---------- login ----------
falhas, trava = {}, threading.Lock()


def ip():
    return request.headers.get("X-Forwarded-For", request.remote_addr or "").split(",")[-1].strip()


def bloqueado():
    with trava:
        agora = time.time()
        for k in [k for k, v in falhas.items() if agora - v[-1] > 900]:
            del falhas[k]
        return len(falhas.get(ip(), [])) >= 8


def falhou():
    with trava:
        falhas.setdefault(ip(), []).append(time.time())


def logado():
    t = request.cookies.get(COOKIE)
    return bool(t and db().execute("SELECT 1 FROM sessoes WHERE hash=? AND expira>?",
                                   (resumo(t), time.time())).fetchone())


def abrir_sessao():
    t = secrets.token_urlsafe(32)
    db().execute("DELETE FROM sessoes WHERE expira<?", (time.time(),))
    db().execute("INSERT INTO sessoes VALUES(?,?)", (resumo(t), time.time() + SESSAO_DIAS * 86400))
    db().commit()
    r = jsonify(ok=True)
    r.set_cookie(COOKIE, t, max_age=SESSAO_DIAS * 86400, secure=SEGURO, httponly=True, samesite="Lax", path="/")
    return r


LIVRES = {"estado", "entrar", "criar_senha"}


@app.before_request
def proteger():
    if not request.path.startswith("/api/"):
        return None
    # cabeçalho próprio: outro site não consegue enviá-lo sem permissão (evita CSRF)
    if request.method != "GET" and request.headers.get("X-Hub") != "1":
        return erro("Pedido recusado.", 403)
    if request.endpoint not in LIVRES and not logado():
        return erro("Entre de novo para continuar.", 401)


@app.after_request
def cabecalhos(r):
    r.headers["Content-Security-Policy"] = (
        "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
    r.headers["X-Content-Type-Options"] = "nosniff"
    r.headers["Referrer-Policy"] = "no-referrer"
    if request.path.startswith(("/api/", "/feed/")):
        r.headers["Cache-Control"] = "no-store"
    return r


def corpo():
    d = request.get_json(silent=True)
    return d if isinstance(d, dict) else {}


@app.get("/api/estado")
def estado():
    return jsonify(logado=logado(), configurado=bool(config("senha")), cor=config("cor") or "#5fd2a7")


@app.post("/api/entrar")
def entrar():
    if bloqueado():
        return erro("Muitas tentativas. Espere 15 minutos e tente de novo.", 429)
    s = config("senha")
    if not s or not check_password_hash(s, str(corpo().get("senha", ""))):
        falhou()
        return erro("Senha incorreta.", 403)
    return abrir_sessao()


@app.post("/api/criar-senha")
def criar_senha():
    if bloqueado():
        return erro("Muitas tentativas. Espere 15 minutos e tente de novo.", 429)
    d, cod = corpo(), config("codigo")
    if not cod or not hmac.compare_digest(cod, resumo(str(d.get("codigo", "")))):
        falhou()
        return erro("Este link já foi usado ou não vale mais. Gere outro na VPS.", 403)
    senha = str(d.get("senha", ""))
    if len(senha) < 10:
        return erro("Use pelo menos 10 caracteres.")
    gravar(db(), "senha", generate_password_hash(senha))
    db().execute("DELETE FROM config WHERE chave='codigo'")
    db().execute("DELETE FROM sessoes")
    return abrir_sessao()


@app.post("/api/sair")
def sair():
    db().execute("DELETE FROM sessoes WHERE hash=?", (resumo(request.cookies.get(COOKIE, "")),))
    db().commit()
    r = jsonify(ok=True)
    r.delete_cookie(COOKIE, path="/", secure=SEGURO, httponly=True, samesite="Lax")
    return r


# ---------- leitura de agendas externas ----------
class Falha(Exception):
    pass


def validar_url(url):
    p = urlsplit(url)
    if p.scheme != "https" or not p.hostname:
        raise Falha("O endereço precisa começar com https:// ou webcal://.")
    try:
        ips = {i[4][0] for i in socket.getaddrinfo(p.hostname, p.port or 443, type=socket.SOCK_STREAM)}
    except (OSError, ValueError):
        raise Falha("Não encontrei esse endereço. Confira se copiou inteiro.")
    if not all(ipaddress.ip_address(i.split("%")[0]).is_global for i in ips):
        raise Falha("Esse endereço não é público.")


class Redireciona(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        validar_url(urljoin(req.full_url, newurl))
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def baixar(url):
    validar_url(url)
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "hub-calendario/1.0"})
        with urllib.request.build_opener(Redireciona).open(req, timeout=15) as r:
            dados = r.read(TAMANHO_MAX + 1)
    except Falha:
        raise
    except urllib.error.HTTPError as e:
        raise Falha(f"A agenda recusou a leitura (erro {e.code}). O endereço pode ter mudado.")
    except Exception:
        raise Falha("A agenda não respondeu. Tente de novo em alguns minutos.")
    if len(dados) > TAMANHO_MAX:
        raise Falha("Essa agenda é grande demais para ler.")
    try:
        icalendar.Calendar.from_ical(dados)
    except Exception:
        raise Falha("Esse endereço não é de uma agenda iCal. Ele costuma terminar em .ics.")
    return dados


def atualizar(id_, url):
    c = conectar()
    try:
        try:
            dados = baixar(url)
            c.execute("UPDATE agendas SET ics=?, lido=?, erro=NULL WHERE id=?", (dados, time.time(), id_))
        except Falha as e:
            c.execute("UPDATE agendas SET erro=? WHERE id=?", (str(e), id_))
        c.commit()
    finally:
        c.close()


def atualizar_velhas(forcar=False):
    limite = time.time() - (0 if forcar else VALIDADE_CACHE)
    velhas = db().execute("SELECT id,url FROM agendas WHERE COALESCE(tentado,0)<?", (limite,)).fetchall()
    fios = []
    for a in velhas:
        db().execute("UPDATE agendas SET tentado=? WHERE id=?", (time.time(), a["id"]))
        fios.append(threading.Thread(target=atualizar, args=(a["id"], a["url"]), daemon=True))
    db().commit()
    for f in fios:
        f.start()
    if forcar:
        for f in fios:
            f.join(20)


lidos = {}   # id -> (lido, calendário já interpretado)


def calendario_da(a):
    guardado = lidos.get(a["id"])
    if not guardado or guardado[0] != a["lido"]:
        ics = db().execute("SELECT ics FROM agendas WHERE id=?", (a["id"],)).fetchone()["ics"]
        guardado = lidos[a["id"]] = (a["lido"], icalendar.Calendar.from_ical(ics))
    return guardado[1]


# ---------- eventos ----------
def montar_ics(linhas, para_feed=False):
    cal = icalendar.Calendar()
    cal.add("prodid", "-//hub pessoal//pt-BR")
    cal.add("version", "2.0")
    if para_feed:
        cal.add("x-wr-calname", "Meu hub")
        cal.add("refresh-interval", timedelta(hours=1), parameters={"VALUE": "DURATION"})
        cal.add("x-published-ttl", "PT1H")
    for l in linhas:
        e = icalendar.Event()
        e.add("uid", l["id"] + "@hub")
        e.add("summary", l["titulo"])
        alterado = datetime.fromisoformat(l["alterado"])
        e.add("dtstamp", alterado)
        e.add("last-modified", alterado)
        if l["dia_inteiro"]:
            e.add("dtstart", date.fromisoformat(l["inicio"]))
            e.add("dtend", date.fromisoformat(l["fim"]) + timedelta(days=1))
        else:
            e.add("dtstart", datetime.fromisoformat(l["inicio"]).replace(tzinfo=FUSO))
            e.add("dtend", datetime.fromisoformat(l["fim"]).replace(tzinfo=FUSO))
        if l["repete"]:
            e.add("rrule", {"freq": l["repete"]})
        if l["local"]:
            e.add("location", l["local"])
        if l["notas"]:
            e.add("description", l["notas"])
        cal.add_component(e)
    if para_feed:
        cal.add_missing_timezones()
    return cal


def limpar(html):
    return re.sub(r"<[^>]+>", "", re.sub(r"(?i)<br\s*/?>|</p>", "\n", str(html or ""))).strip()


def expandir(cal, de, ate, agenda, cor):
    saida = []
    for e in recurring_ical_events.of(cal, skip_bad_series=True).between(de, ate):
        if str(e.get("STATUS", "")).upper() == "CANCELLED":
            continue
        ini, fim = e.start, e.end
        inteiro = not isinstance(ini, datetime)
        if inteiro:
            fim = max(ini, fim - timedelta(days=1))       # último dia, incluído
        else:
            ini, fim = [(x.astimezone(FUSO) if x.tzinfo else x).replace(tzinfo=None) for x in (ini, fim)]
        uid = str(e.get("UID", ""))
        saida.append(dict(
            id=uid.removesuffix("@hub") if agenda == "hub" else None, agenda=agenda, cor=cor,
            titulo=str(e.get("SUMMARY", "")) or "Sem título", diaInteiro=inteiro,
            inicio=ini.isoformat()[:16], fim=fim.isoformat()[:16],
            local=str(e.get("LOCATION", "")), notas=limpar(e.get("DESCRIPTION"))))
    return saida


@app.get("/api/eventos")
def listar():
    try:
        de, ate = (date.fromisoformat(request.args[k]) for k in ("de", "ate"))
    except (KeyError, ValueError):
        return erro("Período inválido.")
    if not 0 < (ate - de).days <= 100:
        return erro("Período inválido.")
    atualizar_velhas(request.args.get("agora") == "1")
    proprios = db().execute("SELECT * FROM eventos").fetchall()
    evs = expandir(montar_ics(proprios), de, ate, "hub", "verde")
    series = {l["id"]: l for l in proprios}
    for e in evs:                                       # dados da série, para editar
        l = series[e["id"]]
        e["repete"], e["serie"] = l["repete"], dict(inicio=l["inicio"], fim=l["fim"])
    agendas = []
    for a in db().execute("SELECT id,nome,cor,lido,erro FROM agendas ORDER BY rowid").fetchall():
        problema = a["erro"]
        if a["lido"]:
            try:
                evs += expandir(calendario_da(a), de, ate, a["id"], a["cor"])
            except Exception:
                app.logger.exception("agenda %s", a["id"])
                problema = "Não consegui interpretar essa agenda."
        agendas.append(dict(id=a["id"], nome=a["nome"], cor=a["cor"], lido=a["lido"], erro=problema))
    evs.sort(key=lambda e: (e["inicio"][:10], not e["diaInteiro"], e["inicio"], e["titulo"]))
    return jsonify(eventos=evs, agendas=agendas)


def ler_evento():
    d = corpo()
    titulo = str(d.get("titulo", "")).strip()[:200]
    if not titulo:
        raise Falha("Dê um nome ao evento.")
    inteiro = bool(d.get("diaInteiro"))
    try:
        conv = date.fromisoformat if inteiro else datetime.fromisoformat
        ini, fim = conv(str(d["inicio"])), conv(str(d["fim"]))
        if not inteiro and (ini.tzinfo or fim.tzinfo):
            raise ValueError
    except (KeyError, ValueError):
        raise Falha("Confira a data e a hora.")
    if fim < ini or (not inteiro and fim == ini):
        raise Falha("O fim precisa ser depois do início.")
    repete = d.get("repete") or ""
    if repete not in REPETE:
        raise Falha("Repetição inválida.")
    return (titulo, int(inteiro), ini.isoformat()[:16], fim.isoformat()[:16], repete,
            str(d.get("local", "")).strip()[:300], str(d.get("notas", "")).strip()[:4000],
            datetime.now(timezone.utc).replace(microsecond=0).isoformat())


@app.errorhandler(Falha)
def falha(e):
    return erro(str(e))


@app.post("/api/eventos")
def criar():
    v, id_ = ler_evento(), secrets.token_hex(12)
    db().execute("INSERT INTO eventos VALUES(?,?,?,?,?,?,?,?,?)", (id_, *v))
    db().commit()
    return jsonify(id=id_), 201


@app.put("/api/eventos/<id_>")
def editar(id_):
    n = db().execute("UPDATE eventos SET titulo=?,dia_inteiro=?,inicio=?,fim=?,repete=?,local=?,notas=?,alterado=?"
                     " WHERE id=?", (*ler_evento(), id_)).rowcount
    db().commit()
    return jsonify(ok=True) if n else erro("Esse evento não existe mais.", 404)


@app.delete("/api/eventos/<id_>")
def apagar(id_):
    db().execute("DELETE FROM eventos WHERE id=?", (id_,))
    db().commit()
    return jsonify(ok=True)


# ---------- agendas e feed ----------
@app.post("/api/agendas")
def conectar_agenda():
    d = corpo()
    url = re.sub(r"^webcals?://", "https://", str(d.get("url", "")).strip(), flags=re.I)
    dados = baixar(url)
    cal = icalendar.Calendar.from_ical(dados)
    nome = (str(d.get("nome", "")).strip() or str(cal.get("X-WR-CALNAME", "")) or "Agenda")[:80]
    cor = d.get("cor") if d.get("cor") in CORES else "azul"
    if db().execute("SELECT 1 FROM agendas WHERE url=?", (url,)).fetchone():
        return erro("Essa agenda já está conectada.")
    agora = time.time()
    db().execute("INSERT INTO agendas VALUES(?,?,?,?,?,?,?,NULL)",
                 (secrets.token_hex(8), nome, url, cor, dados, agora, agora))
    db().commit()
    return jsonify(nome=nome), 201


@app.delete("/api/agendas/<id_>")
def desconectar(id_):
    db().execute("DELETE FROM agendas WHERE id=?", (id_,))
    db().commit()
    lidos.pop(id_, None)
    return jsonify(ok=True)


@app.put("/api/cor")
def mudar_cor():
    cor = str(corpo().get("cor", "")).lower()
    if not re.fullmatch(r"#[0-9a-f]{6}", cor):
        return erro("Cor inválida.")
    gravar(db(), "cor", cor)
    db().commit()
    return jsonify(cor=cor)


@app.get("/api/feed")
def ver_feed():
    return jsonify(caminho=f"/feed/{config('feed')}.ics")


@app.post("/api/feed")
def trocar_feed():
    gravar(db(), "feed", secrets.token_urlsafe(24))
    db().commit()
    return ver_feed()


@app.get("/feed/<token>.ics")
def feed(token):
    if not hmac.compare_digest(token.encode(), config("feed").encode()):
        abort(404)
    ics = montar_ics(db().execute("SELECT * FROM eventos").fetchall(), True).to_ical()
    return Response(ics, mimetype="text/calendar")


# ---------- arquivos ----------
@app.get("/")
def pagina():
    r = send_from_directory("static", "index.html")
    r.headers["Cache-Control"] = "no-cache"
    return r


@app.get("/<path:nome>")
def arquivo(nome):
    r = send_from_directory("static", nome)
    r.headers["Cache-Control"] = "max-age=31536000" if nome.endswith(".woff2") else "no-cache"
    return r


if __name__ == "__main__":
    criar_banco()
    if sys.argv[1:] == ["codigo"]:                      # cria ou recupera a senha
        cod = secrets.token_urlsafe(18)
        with conectar() as c:
            gravar(c, "codigo", resumo(cod))
        print(cod)
    elif sys.argv[1:] == ["tem-senha"]:
        with conectar() as c:
            sys.exit(0 if c.execute("SELECT 1 FROM config WHERE chave='senha'").fetchone() else 1)
    else:
        from waitress import serve
        serve(app, host="0.0.0.0", port=int(os.environ.get("PORT", 8000)), threads=8)
