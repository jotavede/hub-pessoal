"""Hub pessoal: calendário com login, leitura de agendas iCal e feed para o celular."""
import base64, calendar, gzip, hashlib, hmac, ipaddress, json, os, re, secrets, socket, sqlite3, sys, threading, time, unicodedata, urllib.request
from datetime import date, datetime, timedelta, timezone
from urllib.parse import quote, urljoin, urlsplit
from zoneinfo import ZoneInfo

import icalendar
import recurring_ical_events
from cryptography.hazmat.primitives import serialization
from flask import Flask, Response, abort, g, jsonify, request, send_from_directory
from py_vapid import Vapid02
from pywebpush import WebPushException, webpush
from werkzeug.security import check_password_hash, generate_password_hash

import gcal
from gcal import Falha

DADOS = os.environ.get("HUB_DATA", "/data")
FUSO = ZoneInfo("America/Sao_Paulo")
SEGURO = os.environ.get("HUB_INSEGURO") != "1"      # "1" só para testes locais sem HTTPS
COOKIE = "__Host-hub" if SEGURO else "hub"
SESSAO_DIAS = 60
VALIDADE_CACHE = 300                                # segundos entre leituras de cada agenda
VALIDADE_GOOGLE = 60                                # no Google só vem o que mudou, então dá para ler mais vezes
TAMANHO_MAX = 15 * 1024 * 1024
CORES = {"azul", "ambar", "rosa", "violeta", "verde"}
REPETE = {"", "DAILY", "WEEKLY", "MONTHLY", "YEARLY"}

FOCO_MAX = 3
AVISO_MIN = {0, 5, 10, 15, 30, 60}                  # antecedências possíveis do lembrete
ROTINA = {"", "DAILY", "UTEIS", "WEEKLY", "MONTHLY", "YEARLY"}
RESUMO = {"", "06:00", "07:00", "08:00", "09:00"}        # horário do resumo da manhã; vazio desliga
LIXEIRA_DIAS = 7
BACKUPS_LOCAIS = 14
SERVICOS_PUSH = ("push.apple.com", "fcm.googleapis.com", "push.services.mozilla.com", "notify.windows.com")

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
        CREATE TABLE IF NOT EXISTS tarefas(id TEXT PRIMARY KEY, titulo TEXT, foco TEXT, feita TEXT, criada REAL);
        CREATE TABLE IF NOT EXISTS prazos(tarefa TEXT PRIMARY KEY, quando TEXT, definido REAL);
        CREATE TABLE IF NOT EXISTS rotinas(tarefa TEXT PRIMARY KEY, regra TEXT, ancora TEXT, anterior TEXT);
        CREATE TABLE IF NOT EXISTS lixeira(id TEXT PRIMARY KEY, tipo TEXT, titulo TEXT, dados TEXT, quando REAL);
        CREATE TABLE IF NOT EXISTS aparelhos(endpoint TEXT PRIMARY KEY, dados TEXT, criado REAL);
        CREATE TABLE IF NOT EXISTS google_itens(agenda TEXT, id TEXT, serie TEXT, json TEXT, PRIMARY KEY(agenda,id));
        CREATE TABLE IF NOT EXISTS avisados(chave TEXT PRIMARY KEY, quando REAL);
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


def config(chave, c=None):
    r = (c or db()).execute("SELECT valor FROM config WHERE chave=?", (chave,)).fetchone()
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
    return jsonify(logado=logado(), configurado=bool(config("senha")), cor=config("cor") or "#5fd2a7", tom=config("tom") or "preto")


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


@app.post("/api/senha")
def trocar_senha():
    if bloqueado():
        return erro("Muitas tentativas. Espere 15 minutos e tente de novo.", 429)
    d = corpo()
    if not check_password_hash(config("senha"), str(d.get("atual", ""))):
        falhou()
        return erro("A senha atual está incorreta.", 403)
    nova = str(d.get("nova", ""))
    if len(nova) < 10:
        return erro("Use pelo menos 10 caracteres na senha nova.")
    gravar(db(), "senha", generate_password_hash(nova))
    db().execute("DELETE FROM sessoes WHERE hash<>?", (resumo(request.cookies.get(COOKIE, "")),))
    db().commit()
    return jsonify(ok=True)


# ---------- leitura de agendas externas ----------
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
            if url.startswith("google:"):
                ler_google(c, id_, url[7:])
            else:
                dados = baixar(url)
                c.execute("UPDATE agendas SET ics=?, lido=?, erro=NULL WHERE id=?", (dados, time.time(), id_))
        except Falha as e:
            c.rollback()
            c.execute("UPDATE agendas SET erro=? WHERE id=?", (str(e), id_))
        c.commit()
    finally:
        c.close()


google_trava = threading.Lock()


def ler_google(c, id_, agenda):
    with google_trava:
        chave = config("google", c)
        if not chave:
            raise Falha("Falta a chave do robô. Envie de novo em Editar o Google por aqui.")
        velha = time.time() - float(config(f"gtudo:{id_}", c) or 0) > 86400      # confere tudo uma vez por dia
        mudou = gcal.sincronizar(c, chave, id_, agenda, velha)
        if c.execute("SELECT 1 FROM agendas WHERE id=?", (id_,)).fetchone():     # pode ter sido removida no meio
            regravar(c, id_, mudou)
        else:
            esquecer_google(c, id_)
        c.commit()


def regravar(c, id_, mudou=True):
    if mudou or not config(f"gversao:{id_}", c):
        c.execute("UPDATE agendas SET ics=? WHERE id=?", (gcal.para_ics(gcal.itens_de(c, id_)), id_))
        gravar(c, f"gversao:{id_}", secrets.token_hex(6))
    c.execute("UPDATE agendas SET lido=?, erro=NULL WHERE id=?", (time.time(), id_))


def esquecer_google(c, id_):
    c.execute("DELETE FROM google_itens WHERE agenda=?", (id_,))
    c.executemany("DELETE FROM config WHERE chave=?", [(f"{k}:{id_}",) for k in ("gsync", "gtudo", "gpapel", "gversao")])


def atualizar_velhas(c, forcar=False):
    agora = time.time()
    velhas = c.execute("SELECT id,url FROM agendas WHERE COALESCE(tentado,0)<(CASE WHEN url LIKE 'google:%' THEN ? ELSE ? END)",
                       (agora - (0 if forcar else VALIDADE_GOOGLE), agora - (0 if forcar else VALIDADE_CACHE))).fetchall()
    fios = []
    for a in velhas:
        c.execute("UPDATE agendas SET tentado=? WHERE id=?", (time.time(), a["id"]))
        fios.append(threading.Thread(target=atualizar, args=(a["id"], a["url"]), daemon=True))
    c.commit()
    for f in fios:
        f.start()
    if forcar:
        for f in fios:
            f.join(20)


expansao = threading.Lock()
lidos = {}   # id -> (versão, calendário já interpretado, eventos do Google)


def calendario_da(a, c):
    guardado, do_google = lidos.get(a["id"]), a["url"].startswith("google:")
    versao = config(f"gversao:{a['id']}", c) if do_google else a["lido"]
    if not guardado or guardado[0] != versao:
        ics = c.execute("SELECT ics FROM agendas WHERE id=?", (a["id"],)).fetchone()["ics"]
        guardado = lidos[a["id"]] = (versao, icalendar.Calendar.from_ical(ics),
                                       gcal.itens_de(c, a["id"]) if do_google else None)
    return guardado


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
        original = ini.isoformat()
        inteiro = not isinstance(ini, datetime)
        if inteiro:
            fim = max(ini, fim - timedelta(days=1))       # último dia, incluído
        else:
            ini, fim = [(x.astimezone(FUSO) if x.tzinfo else x).replace(tzinfo=None) for x in (ini, fim)]
        uid = str(e.get("UID", ""))
        saida.append(dict(
            id=uid.removesuffix("@hub") if agenda == "hub" else str(e.get("X-HUB-ID", "")) or None,
            uid=uid, ocorrencia=original, editavel=agenda == "hub", agenda=agenda, cor=cor,
            titulo=str(e.get("SUMMARY", "")) or "Sem título", diaInteiro=inteiro,
            inicio=ini.isoformat()[:16], fim=fim.isoformat()[:16],
            local=str(e.get("LOCATION", "")), notas=limpar(e.get("DESCRIPTION"))))
    return saida


def completar_google(evs, itens, pode):
    """Junta o que o formulário precisa para editar."""
    for e in evs:
        i = itens.get(e["id"])
        if not i:
            continue
        m = itens.get(i.get("recurringEventId")) or i
        e["editavel"], e["convidados"] = pode and gcal.editavel(i), bool(i.get("attendees"))
        e["repete"] = gcal.repeticao(m)
        if e["repete"]:
            _, ini, fim = gcal.horario(m)
            e["serie"] = dict(inicio=ini, fim=fim)


def do_site(linhas, de, ate):
    evs, series = expandir(montar_ics(linhas), de, ate, "hub", "verde"), {l["id"]: l for l in linhas}
    for e in evs:                                       # dados da série, para editar
        l = series[e["id"]]
        e["repete"], e["serie"] = l["repete"], dict(inicio=l["inicio"], fim=l["fim"])
    return evs


def sem_acento(t):
    return "".join(x for x in unicodedata.normalize("NFD", str(t or "").lower()) if not unicodedata.combining(x))


@app.get("/api/busca")
def buscar():
    """Procura em tudo. De um evento que se repete, vem só a última vez e a próxima."""
    termos = sem_acento(request.args.get("q", "")[:100]).split()
    if len("".join(termos)) < 2:
        return jsonify(proximos=[], passados=[], tarefas=[])
    bate = lambda *campos: (lambda txt: all(t in txt for t in termos))(sem_acento(" ".join(str(x or "") for x in campos)))
    c, h = db(), date.fromisoformat(hoje())
    de, ate, grupos = h - timedelta(days=1830), h + timedelta(days=731), []
    with expansao:
        linhas = [l for l in c.execute("SELECT * FROM eventos").fetchall() if bate(l["titulo"], l["local"], l["notas"])]
        grupos.append(do_site(linhas, de, ate))
        for a in c.execute("SELECT id,nome,url,cor,lido,erro FROM agendas WHERE lido IS NOT NULL ORDER BY rowid").fetchall():
            try:
                _, cal, itens = calendario_da(a, c)
                uids = {str(e.get("UID")) for e in cal.walk("VEVENT") if bate(e.get("SUMMARY"), e.get("LOCATION"), limpar(e.get("DESCRIPTION")))}
                if not uids:
                    continue
                so = icalendar.Calendar()
                for e in cal.subcomponents:
                    if e.name == "VTIMEZONE" or e.name == "VEVENT" and str(e.get("UID")) in uids:
                        so.add_component(e)
                evs = [e for e in expandir(so, de, ate, a["id"], a["cor"]) if bate(e["titulo"], e["local"], e["notas"])]
                if itens is not None:
                    completar_google(evs, itens, config(f"gpapel:{a['id']}", c) in ("writer", "owner"))
                grupos.append(evs)
            except Exception:
                app.logger.exception("busca na agenda %s", a["id"])
    agora, perto, longe = datetime.now(FUSO).replace(tzinfo=None).isoformat()[:16], {}, {}
    for e in (e for g_ in grupos for e in g_):
        futuro = e["fim"] >= (h.isoformat() if e["diaInteiro"] else agora)
        k, onde = (e["agenda"], e.pop("uid"), e["titulo"]), perto if futuro else longe
        if k not in onde or (e["inicio"] < onde[k]["inicio"]) == futuro:
            onde[k] = e
    ts = [dict(id=t["id"], titulo=t["titulo"], prazo=t["quando"], repete=t["regra"] or "", feita=t["feita"]) for t in c.execute(
        "SELECT t.*,p.quando,r.regra FROM tarefas t LEFT JOIN prazos p ON p.tarefa=t.id LEFT JOIN rotinas r ON r.tarefa=t.id"
        " ORDER BY feita IS NOT NULL, feita DESC, criada DESC") if bate(t["titulo"])]
    vistas = set()                                      # rotina concluída muitas vezes aparece uma vez só
    ts = [t for t in ts if not t["feita"] or not (t["titulo"] in vistas or vistas.add(t["titulo"]))]
    return jsonify(proximos=sorted(perto.values(), key=lambda e: e["inicio"])[:15],
                   passados=sorted(longe.values(), key=lambda e: e["inicio"], reverse=True)[:15], tarefas=ts[:15])


def juntar(c, de, ate):
    """Eventos do site e das agendas conectadas, em ordem."""
    with expansao:
        return _juntar(c, de, ate)


def _juntar(c, de, ate):
    evs = do_site(c.execute("SELECT * FROM eventos").fetchall(), de, ate)
    agendas = []
    for a in c.execute("SELECT id,nome,url,cor,lido,erro FROM agendas ORDER BY rowid").fetchall():
        problema, pode = a["erro"], config(f"gpapel:{a['id']}", c) in ("writer", "owner")
        if a["lido"]:
            try:
                _, cal, itens = calendario_da(a, c)
                dela = expandir(cal, de, ate, a["id"], a["cor"])
                if itens is not None:
                    completar_google(dela, itens, pode)
                evs += dela
            except Exception:
                app.logger.exception("agenda %s", a["id"])
                problema = "Não consegui interpretar essa agenda."
        agendas.append(dict(id=a["id"], nome=a["nome"], cor=a["cor"], lido=a["lido"], erro=problema, edita=pode))
    evs.sort(key=lambda e: (e["inicio"][:10], not e["diaInteiro"], e["inicio"], e["titulo"]))
    return evs, agendas


@app.get("/api/eventos")
def listar():
    try:
        de, ate = (date.fromisoformat(request.args[k]) for k in ("de", "ate"))
    except (KeyError, ValueError):
        return erro("Período inválido.")
    if not 0 < (ate - de).days <= 100:
        return erro("Período inválido.")
    atualizar_velhas(db(), request.args.get("agora") == "1")
    evs, agendas = juntar(db(), de, ate)
    return jsonify(eventos=evs, agendas=agendas)


def ler_evento(repeticoes=REPETE):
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
    if repete not in repeticoes:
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
    l = db().execute("SELECT * FROM eventos WHERE id=?", (id_,)).fetchone()
    lixo = l and jogar_fora("evento", l["titulo"], list(l))
    db().execute("DELETE FROM eventos WHERE id=?", (id_,))
    db().commit()
    return jsonify(ok=True, lixeira=lixo)


# ---------- lixeira ----------
def jogar_fora(tipo, titulo, dados):
    id_ = secrets.token_hex(8)
    db().execute("INSERT INTO lixeira VALUES(?,?,?,?,?)", (id_, tipo, titulo, json.dumps(dados), time.time()))
    return id_


def limpar_lixeira(c):
    c.execute("DELETE FROM lixeira WHERE quando<?", (time.time() - LIXEIRA_DIAS * 86400,))


@app.get("/api/lixeira")
def ver_lixeira():
    return jsonify(itens=[dict(id=l["id"], tipo=l["tipo"], titulo=l["titulo"],
                               dias=max(1, int(-(-(l["quando"] + LIXEIRA_DIAS * 86400 - time.time()) // 86400))))
                          for l in db().execute("SELECT * FROM lixeira WHERE quando>? ORDER BY quando DESC",
                                                (time.time() - LIXEIRA_DIAS * 86400,))])


@app.post("/api/lixeira/<id_>")
def recuperar(id_):
    l = db().execute("SELECT * FROM lixeira WHERE id=?", (id_,)).fetchone()
    if not l:
        return erro("Isso não está mais na lixeira.", 404)
    d = json.loads(l["dados"])
    if l["tipo"] == "google":
        agenda, chave = agenda_google(d["agenda"])
        try:
            i = gcal.chamar(chave, "PATCH", agenda, caminho_google(dict(id=d["evento"])), dict(sendUpdates="none"), dict(status="confirmed"))
        except Falha as e:
            if e.codigo in (400, 403, 404, 410):
                raise Falha("O Google não deixou recuperar por aqui. Abra a lixeira do Google Agenda, no computador.")
            raise
        db().execute("DELETE FROM config WHERE chave=?", (f"gsync:{d['agenda']}",))      # relê tudo: a série volta com as exceções
        db().execute("DELETE FROM lixeira WHERE id=?", (id_,))
        depois_de_mudar(d["agenda"], agenda, i)
        return jsonify(ok=True)
    if l["tipo"] == "evento":
        db().execute("INSERT OR REPLACE INTO eventos VALUES(?,?,?,?,?,?,?,?,?)", d)
    else:
        for tabela, n in (("tarefas", 5), ("prazos", 3), ("rotinas", 4)):
            if d.get(tabela):
                db().execute(f"INSERT OR REPLACE INTO {tabela} VALUES({','.join('?' * n)})", d[tabela])
    db().execute("DELETE FROM lixeira WHERE id=?", (id_,))
    db().commit()
    return jsonify(ok=True)


@app.delete("/api/lixeira")
def esvaziar():
    db().execute("DELETE FROM lixeira")
    db().commit()
    return jsonify(ok=True)


# ---------- eventos do Google ----------
def agenda_google(id_):
    a = db().execute("SELECT id,url FROM agendas WHERE id=? AND url LIKE 'google:%'", (id_,)).fetchone()
    chave = config("google")
    if not a or not chave:
        raise Falha("Essa agenda não está mais ligada para edição.")
    if config(f"gpapel:{id_}") not in ("writer", "owner"):
        raise Falha("O robô só pode ver essa agenda. No Google Agenda, mude a permissão dele para Fazer alterações nos eventos.")
    return a["url"][7:], chave


def depois_de_mudar(id_, agenda, *itens):
    """O Google já gravou: mostra na hora e depois busca o resto que tiver mudado."""
    c = db()
    with google_trava:
        for i in itens:
            gcal.guardar(c, id_, i)
        regravar(c, id_)
        c.commit()
    try:
        ler_google(c, id_, agenda)
    except Falha:
        c.rollback()


def alvo_google(id_, evento, agenda, chave, serie, ocorrencia):
    itens = gcal.itens_de(db(), id_)
    i = itens.get(evento)
    if not i:
        raise Falha("Esse evento não existe mais no Google.")
    if serie:
        i = itens.get(i.get("recurringEventId")) or i
    if not gcal.editavel(i):
        raise Falha("Esse evento é de outra pessoa. Só quem criou pode mudar.")
    return gcal.achar_data(chave, agenda, evento, ocorrencia) if i.get("recurrence") and not serie else i


def caminho_google(i):
    return "/" + quote(i["id"], safe="")


@app.post("/api/google/<id_>/eventos")
def criar_google(id_):
    agenda, chave = agenda_google(id_)
    i = gcal.chamar(chave, "POST", agenda, params=dict(sendUpdates="none"), corpo=gcal.novo(ler_evento()))
    depois_de_mudar(id_, agenda, i)
    return jsonify(id=i["id"]), 201


@app.put("/api/google/<id_>/eventos/<evento>")
def editar_google(id_, evento):
    agenda, chave = agenda_google(id_)
    d, v = corpo(), ler_evento(REPETE | {gcal.MANTER})
    i = alvo_google(id_, evento, agenda, chave, bool(d.get("serie")), d.get("ocorrencia"))
    m = gcal.mudancas(i, v, limpar)
    if m:
        depois_de_mudar(id_, agenda, gcal.chamar(chave, "PATCH", agenda, caminho_google(i), dict(sendUpdates="none"), m))
    return jsonify(ok=True)


@app.delete("/api/google/<id_>/eventos/<evento>")
def apagar_google(id_, evento):
    agenda, chave = agenda_google(id_)
    d = corpo()
    i = alvo_google(id_, evento, agenda, chave, bool(d.get("serie")), d.get("ocorrencia"))
    try:
        gcal.chamar(chave, "DELETE", agenda, caminho_google(i), dict(sendUpdates="none"))
    except Falha as e:
        if e.codigo not in (404, 410):                  # já tinha sido apagado
            raise
    lixo = jogar_fora("google", i.get("summary") or "Sem título", dict(agenda=id_, evento=i["id"]))
    depois_de_mudar(id_, agenda, {**i, "status": "cancelled"})
    return jsonify(ok=True, lixeira=lixo)


@app.get("/api/google")
def ver_google():
    chave = config("google")
    return jsonify(robo=json.loads(chave)["client_email"] if chave else None)


@app.post("/api/google")
def ligar_google():
    d = corpo()
    chave, pedida = gcal.ler_chave(str(d.get("chave", ""))), str(d.get("agenda", "")).strip()
    linhas = {}                                         # agenda do Google -> linha que já existe aqui
    for a in db().execute("SELECT id,url FROM agendas").fetchall():
        g_id = a["url"][7:] if a["url"].startswith("google:") else gcal.agenda_do_ical(a["url"])
        if g_id:
            linhas[g_id.lower()] = a["id"]
    candidatas = [pedida.lower()] if pedida else list(linhas)
    if not candidatas:
        return erro("Escreva o seu Gmail, para eu saber qual agenda abrir.")
    certas, problema = [], None
    for g_id in candidatas:
        try:
            if gcal.papel(chave, g_id) in ("writer", "owner"):
                certas.append(g_id)
            else:
                problema = problema or Falha("O robô só pode ver essa agenda. No Google Agenda, mude a permissão dele para Fazer alterações nos eventos.")
        except Falha as e:
            problema = e
    if not certas:
        raise problema
    gravar(db(), "google", chave)
    for g_id in certas:
        id_ = linhas.get(g_id)
        if id_:                                         # a mesma agenda deixa de ser só leitura, sem duplicar
            db().execute("UPDATE agendas SET url=?, erro=NULL WHERE id=?", ("google:" + g_id, id_))
        else:
            id_ = secrets.token_hex(8)
            db().execute("INSERT INTO agendas VALUES(?,?,?,?,NULL,NULL,NULL,NULL)", (id_, "Google", "google:" + g_id, "azul"))
        esquecer_google(db(), id_)
        db().commit()
        ler_google(db(), id_, g_id)
    return jsonify(ligadas=len(certas)), 201


# ---------- tarefas e painel ----------
def hoje():
    return datetime.now(FUSO).date().isoformat()


# ---------- rotinas: tarefas que voltam ----------
def cai_em(regra, ancora, d):
    fim_do_mes = calendar.monthrange(d.year, d.month)[1]
    return (regra == "DAILY" or regra == "UTEIS" and d.weekday() < 5 or regra == "WEEKLY" and d.weekday() == ancora.weekday()
            or regra in ("MONTHLY", "YEARLY") and d.day == min(ancora.day, fim_do_mes)
            and (regra == "MONTHLY" or d.month == ancora.month))


def proxima_data(regra, ancora, depois):
    return next(d for d in (depois + timedelta(n) for n in range(1, 400)) if cai_em(regra, ancora, d))


def adiantar(c):
    """Rotina perdida não acumula: passa para a data mais recente em vez de ficar atrasada."""
    h = date.fromisoformat(hoje())
    for r in c.execute("SELECT r.*,p.quando FROM rotinas r JOIN prazos p ON p.tarefa=r.tarefa JOIN tarefas t ON t.id=r.tarefa"
                       " WHERE t.feita IS NULL AND substr(p.quando,1,10)<?", (h.isoformat(),)).fetchall():
        prazo, anc = date.fromisoformat(r["quando"][:10]), date.fromisoformat(r["ancora"])
        nova = next((d for d in (h - timedelta(n) for n in range((h - prazo).days)) if cai_em(r["regra"], anc, d)), None)
        if nova:
            meia_noite = datetime(h.year, h.month, h.day, tzinfo=FUSO).timestamp()
            c.execute("UPDATE prazos SET quando=?, definido=? WHERE tarefa=?", (nova.isoformat() + r["quando"][10:], meia_noite, r["tarefa"]))
    c.commit()


def gravar_rotina(id_, regra):
    if regra not in ROTINA:
        raise Falha("Repetição inválida.")
    antes = db().execute("SELECT * FROM rotinas WHERE tarefa=?", (id_,)).fetchone()
    if not regra:
        db().execute("DELETE FROM rotinas WHERE tarefa=?", (id_,))
        return
    p = db().execute("SELECT quando FROM prazos WHERE tarefa=?", (id_,)).fetchone()
    q = p["quando"] if p else hoje()
    d = date.fromisoformat(q[:10])
    if regra == "UTEIS" and d.weekday() > 4:
        d = proxima_data(regra, d, d)
    if not p or d.isoformat() != q[:10]:
        gravar_prazo(id_, d.isoformat() + q[10:])
    # a âncora guarda o dia original: conta do dia 31 cai no 28 em fevereiro e volta ao 31 em março
    igual = antes and antes["regra"] == regra and cai_em(regra, date.fromisoformat(antes["ancora"]), d)
    db().execute("INSERT OR REPLACE INTO rotinas VALUES(?,?,?,?)",
                 (id_, regra, antes["ancora"] if igual else d.isoformat(), antes["anterior"] if antes else None))


def concluir_rotina(t):
    """Ao concluir, cria a próxima. Devolve a data dela."""
    r = db().execute("SELECT r.*,p.quando FROM rotinas r JOIN prazos p ON p.tarefa=r.tarefa WHERE r.tarefa=?", (t["id"],)).fetchone()
    if not r:
        return None
    base = max(date.fromisoformat(hoje()), date.fromisoformat(r["quando"][:10]))
    d, nova = proxima_data(r["regra"], date.fromisoformat(r["ancora"]), base), secrets.token_hex(12)
    db().execute("INSERT INTO tarefas VALUES(?,?,NULL,NULL,?)", (nova, t["titulo"], time.time()))
    gravar_prazo(nova, d.isoformat() + r["quando"][10:])
    db().execute("UPDATE rotinas SET tarefa=?, anterior=? WHERE tarefa=?", (nova, t["id"], t["id"]))
    return d.isoformat()


def reabrir_rotina(id_):
    """Desmarcou: a próxima some e esta volta a ser a da vez."""
    r = db().execute("SELECT r.tarefa FROM rotinas r JOIN tarefas t ON t.id=r.tarefa WHERE r.anterior=? AND t.feita IS NULL", (id_,)).fetchone()
    if r:
        db().execute("DELETE FROM tarefas WHERE id=?", (r["tarefa"],))
        db().execute("DELETE FROM prazos WHERE tarefa=?", (r["tarefa"],))
        db().execute("UPDATE rotinas SET tarefa=?, anterior=NULL WHERE tarefa=?", (id_, r["tarefa"]))


@app.get("/api/painel")
def painel():
    adiantar(db())
    d = date.fromisoformat(hoje())
    evs, _ = juntar(db(), d, d + timedelta(days=8))
    ts = db().execute("SELECT t.*,p.quando,r.regra FROM tarefas t LEFT JOIN prazos p ON p.tarefa=t.id LEFT JOIN rotinas r ON r.tarefa=t.id"
                      " WHERE feita IS NULL OR feita=? ORDER BY criada", (hoje(),))
    saida = []
    for t in ts:                                        # no dia do prazo a tarefa sobe sozinha e fica até ser feita
        vence = bool(t["quando"]) and t["quando"][:10] <= hoje()
        saida.append(dict(id=t["id"], titulo=t["titulo"], foco=vence or t["foco"] == hoje(), vence=vence,
                          prazo=t["quando"], repete=t["regra"] or "", feita=bool(t["feita"])))
    return jsonify(eventos=evs, tarefas=saida)


def em_foco():
    return db().execute("SELECT COUNT(*) FROM tarefas WHERE foco=? AND feita IS NULL", (hoje(),)).fetchone()[0]


def titulo_tarefa(d):
    t = str(d.get("titulo", "")).strip()[:300]
    if not t:
        raise Falha("Escreva a tarefa.")
    return t


def gravar_prazo(id_, p):
    if not p:
        db().execute("DELETE FROM prazos WHERE tarefa=?", (id_,))
        return
    try:
        q = (datetime if "T" in p else date).fromisoformat(p)
        if isinstance(q, datetime) and q.tzinfo:
            raise ValueError
    except (TypeError, ValueError):
        raise Falha("Confira a data do prazo.")
    p = q.isoformat()[:16]
    antes = db().execute("SELECT quando FROM prazos WHERE tarefa=?", (id_,)).fetchone()
    if not antes or antes["quando"] != p:
        db().execute("INSERT OR REPLACE INTO prazos VALUES(?,?,?)", (id_, p, time.time()))


@app.post("/api/tarefas")
def criar_tarefa():
    d = corpo()
    # com prazo, ela aparece no dia certo e não ocupa um dos destaques de hoje
    t, id_, foco = titulo_tarefa(d), secrets.token_hex(12), not (d.get("prazo") or d.get("repete")) and em_foco() < FOCO_MAX
    gravar_prazo(id_, d.get("prazo"))
    gravar_rotina(id_, d.get("repete") or "")
    db().execute("INSERT INTO tarefas VALUES(?,?,?,NULL,?)", (id_, t, hoje() if foco else None, time.time()))
    db().commit()
    return jsonify(id=id_, foco=foco), 201


@app.put("/api/tarefas/<id_>")
def editar_tarefa(id_):
    d = corpo()
    t = db().execute("SELECT * FROM tarefas WHERE id=?", (id_,)).fetchone()
    if not t:
        return erro("Essa tarefa não existe mais.", 404)
    titulo = titulo_tarefa(d) if "titulo" in d else t["titulo"]
    foco, feita = t["foco"], t["feita"]
    if "feita" in d:
        feita = hoje() if d["feita"] else None
        if not d["feita"] and foco == hoje() and em_foco() >= FOCO_MAX:
            foco = None                                 # reaberta, mas os destaques já estão cheios
    if "foco" in d:
        if d["foco"] and foco != hoje() and em_foco() >= FOCO_MAX:
            raise Falha("Você já tem 3 em destaque. Conclua uma ou tire o destaque dela.")
        foco = hoje() if d["foco"] else None
    if "prazo" in d:
        gravar_prazo(id_, d["prazo"])
    if "repete" in d:
        gravar_rotina(id_, d["repete"] or "")
    db().execute("UPDATE tarefas SET titulo=?,foco=?,feita=? WHERE id=?", (titulo, foco, feita, id_))
    proxima = None
    if feita and not t["feita"]:
        proxima = concluir_rotina(dict(t, titulo=titulo))
    elif t["feita"] and not feita:
        reabrir_rotina(id_)
    db().commit()
    return jsonify(ok=True, proxima=proxima)


@app.delete("/api/tarefas/<id_>")
def apagar_tarefa(id_):
    t = db().execute("SELECT * FROM tarefas WHERE id=?", (id_,)).fetchone()
    dados = {}
    for tabela, campo in (("tarefas", "id"), ("prazos", "tarefa"), ("rotinas", "tarefa")):
        l = db().execute(f"SELECT * FROM {tabela} WHERE {campo}=?", (id_,)).fetchone()
        dados[tabela] = l and list(l)
        db().execute(f"DELETE FROM {tabela} WHERE {campo}=?", (id_,))
    lixo = t and jogar_fora("tarefa", t["titulo"], dados)
    db().commit()
    return jsonify(ok=True, lixeira=lixo)


# ---------- lembretes no aparelho ----------
def chave_push(c):
    """Par de chaves que identifica este site para a Apple e o Google. Criado uma vez."""
    pem = config("vapid", c)
    if pem:
        return Vapid02.from_pem(pem.encode())
    v = Vapid02()
    v.generate_keys()
    gravar(c, "vapid", v.private_pem().decode())
    c.commit()
    return v


@app.get("/api/lembretes")
def ver_lembretes():
    pub = chave_push(db()).public_key.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    return jsonify(chave=base64.urlsafe_b64encode(pub).rstrip(b"=").decode(), minutos=int(config("minutos") or 10), resumo=hora_resumo(db()),
                   aparelhos=db().execute("SELECT COUNT(*) FROM aparelhos").fetchone()[0])


@app.put("/api/lembretes")
def mudar_lembretes():
    d = corpo()
    if "resumo" in d:
        if d["resumo"] not in RESUMO:
            return erro("Horário inválido.")
        gravar(db(), "resumo", d["resumo"])
    if "minutos" in d or "resumo" not in d:
        if d.get("minutos") not in AVISO_MIN:
            return erro("Tempo inválido.")
        gravar(db(), "minutos", str(d["minutos"]))
    db().commit()
    return jsonify(ok=True)


@app.post("/api/aparelhos")
def ligar_aparelho():
    d = corpo()
    fim, k = str(d.get("endpoint", "")), d.get("keys")
    p = urlsplit(fim)
    if p.scheme != "https" or p.port not in (None, 443) or not any(
            (p.hostname or "") == s or (p.hostname or "").endswith("." + s) for s in SERVICOS_PUSH):
        return erro("Este navegador usa um serviço de avisos que não conheço.")
    if not isinstance(k, dict) or not all(isinstance(k.get(x), str) for x in ("p256dh", "auth")):
        return erro("O navegador não enviou os dados do aviso. Tente de novo.")
    dados = json.dumps(dict(endpoint=fim, keys=dict(p256dh=k["p256dh"], auth=k["auth"])))
    gravar(db(), "site", "https://" + request.host)
    db().execute("INSERT OR REPLACE INTO aparelhos VALUES(?,?,?)", (fim, dados, time.time()))
    db().commit()
    return jsonify(ok=True), 201


@app.delete("/api/aparelhos")
def desligar_aparelho():
    db().execute("DELETE FROM aparelhos WHERE endpoint=?", (str(corpo().get("endpoint", "")),))
    db().commit()
    return jsonify(ok=True)


@app.post("/api/aparelhos/teste")
def testar_aparelho():
    fim = str(corpo().get("endpoint", ""))
    if not avisar(db(), "Lembretes ligados", "É assim que eles vão aparecer.", so=fim):
        return erro("O aviso não saiu. Desative e ative os lembretes de novo.", 502)
    return jsonify(ok=True)


def avisar(c, titulo, texto, so=None):
    """Envia para os aparelhos e devolve quantos receberam."""
    chave, certos = chave_push(c), 0
    for a in c.execute("SELECT endpoint,dados FROM aparelhos").fetchall():
        if so is not None and a["endpoint"] != so:
            continue
        try:
            webpush(json.loads(a["dados"]), json.dumps(dict(titulo=titulo, texto=texto)), vapid_private_key=chave,
                    vapid_claims={"sub": config("site", c)}, ttl=3600, headers={"Urgency": "high"}, timeout=10)
            certos += 1
        except WebPushException as e:
            status = getattr(e.response, "status_code", None)
            app.logger.warning("aviso recusado: %s", status)
            if status in (404, 410):                    # o aparelho desativou
                c.execute("DELETE FROM aparelhos WHERE endpoint=?", (a["endpoint"],))
                c.commit()
        except Exception as e:
            app.logger.warning("aviso falhou: %s", type(e).__name__)
    return certos


def hora_resumo(c):
    h = config("resumo", c)
    return "07:00" if h is None else h


def resumo_do_dia(c, evs, agora):
    """Um aviso só, de manhã, com tudo do dia. Dia vazio não gera aviso."""
    h = agora.date().isoformat()
    do_dia = [e for e in evs if e["inicio"][:10] <= h <= e["fim"][:10] and (e["diaInteiro"] or e["fim"] > agora.isoformat()[:16])]
    ts = c.execute("SELECT titulo,quando FROM tarefas t LEFT JOIN prazos p ON p.tarefa=t.id WHERE feita IS NULL"
                   " AND (foco=? OR substr(quando,1,10)<=?) ORDER BY quando IS NULL, quando", (h, h)).fetchall()
    if not do_dia and not ts:
        return None
    def lista(nomes):
        return ", ".join(nomes[:4]) + (f" e mais {len(nomes) - 4}" if len(nomes) > 4 else "")
    hora = lambda e: "" if e["diaInteiro"] or e["inicio"][:10] < h else e["inicio"][11:] + " "
    linhas = [lista([hora(e) + e["titulo"][:40] for e in do_dia])] if do_dia else []
    if ts:
        linhas.append("Tarefas: " + lista([t["titulo"][:40] for t in ts]))
    conta = lambda n, um, varios: [f"{n} {um if n == 1 else varios}"] if n else []
    return "Hoje: " + " e ".join(conta(len(do_dia), "evento", "eventos") + conta(len(ts), "tarefa", "tarefas")), "\n".join(linhas)


def a_avisar(evs, agora, minutos):
    """Lembretes que devem sair agora: lista de (chave, título, texto)."""
    saida, inteiros = [], []
    for e in evs:
        if e["diaInteiro"]:
            if e["inicio"] == agora.date().isoformat():
                inteiros.append(e["titulo"])
            continue
        ini = datetime.fromisoformat(e["inicio"])
        falta = (ini - agora).total_seconds() / 60
        if -2 < falta <= minutos:
            n = int(-(-falta // 1))
            quando = "Agora" if n <= 0 else f"Em {n} min" if n < 60 else "Em 1 hora"
            saida.append((f"{e['agenda']}|{e['titulo']}|{e['inicio']}", e["titulo"],
                          f"{quando}, às {e['inicio'][11:]}" + (f". {e['local']}" if e["local"] else "")))
    if inteiros and 8 <= agora.hour < 12:
        saida.append(("dia|" + agora.date().isoformat(), "Hoje", ", ".join(inteiros)))
    return saida


def prazos_a_avisar(ts, agora, minutos):
    """Véspera às 18h, no dia às 8h e, se tiver hora, 1 hora antes. Nada logo depois de a pessoa criar a tarefa."""
    saida, dia = [], agora.date()
    for rotulo, alvo, de, ate in (("Vence amanhã", dia + timedelta(days=1), 18, 22), ("Vence hoje", dia, 8, 12)):
        inicio = datetime(dia.year, dia.month, dia.day, de)
        nomes = [t["titulo"] for t in ts if t["quando"][:10] == alvo.isoformat() and t["definido"] < inicio
                 and not (de == 18 and t.get("regra") in ("DAILY", "UTEIS"))]      # o que é de todo dia não precisa de véspera
        if nomes and de <= agora.hour < ate:
            saida.append((f"prazo|{rotulo}|{dia}", rotulo, ", ".join(nomes)))
    for t in ts:
        if "T" not in t["quando"]:
            continue
        q = datetime.fromisoformat(t["quando"])
        falta = (q - agora).total_seconds() / 60
        antes = 60 if (q - t["definido"]).total_seconds() > 3600 else minutos
        if -2 < falta <= antes:
            n = max(0, int(-(-falta // 1)))
            saida.append((f"prazo|{t['id']}|{t['quando']}", t["titulo"],
                          ("Vence agora" if not n else "Vence em 1 hora" if n == 60 else f"Vence em {n} min") + f", às {t['quando'][11:]}"))
    return saida


def tarefas_com_prazo(c):
    return [dict(t, definido=datetime.fromtimestamp(t["definido"], FUSO).replace(tzinfo=None)) for t in c.execute(
        "SELECT t.id,titulo,quando,definido,regra FROM tarefas t JOIN prazos p ON p.tarefa=t.id"
        " LEFT JOIN rotinas r ON r.tarefa=t.id WHERE feita IS NULL").fetchall()]


def lembrar(c, evs, agora):
    minutos, h = int(config("minutos", c) or 10), hora_resumo(c)
    avisos = a_avisar(evs, agora, minutos) + prazos_a_avisar(tarefas_com_prazo(c), agora, minutos)
    if h:                                               # o resumo já conta os eventos de dia inteiro e o que vence hoje
        avisos = [a for a in avisos if not a[0].startswith(("dia|", "prazo|Vence hoje|"))]
        inicio = datetime.combine(agora.date(), datetime.strptime(h, "%H:%M").time())
        if inicio <= agora < inicio + timedelta(hours=3) and not c.execute(
                "SELECT 1 FROM avisados WHERE chave=?", (f"resumo|{agora.date()}",)).fetchone():
            r = resumo_do_dia(c, evs, agora)
            if r:
                avisos.insert(0, (f"resumo|{agora.date()}", *r))
    for chave, titulo, texto in avisos:
        if c.execute("SELECT 1 FROM avisados WHERE chave=?", (chave,)).fetchone():
            continue
        if avisar(c, titulo[:120], texto[:300]):        # se nenhum recebeu, tenta de novo na próxima volta
            c.execute("INSERT OR IGNORE INTO avisados VALUES(?,?)", (chave, time.time()))
            c.commit()


# ---------- backup ----------
def pasta_backup():
    p = os.path.join(DADOS, "backups")
    os.makedirs(p, exist_ok=True)
    return p


def copia(c):
    """Cópia compacta do banco, sem sessões nem o que dá para baixar de novo."""
    tmp = os.path.join(pasta_backup(), f"tmp-{secrets.token_hex(4)}.db")
    try:
        d = sqlite3.connect(tmp)
        c.backup(d)
        d.executescript("DELETE FROM sessoes; DELETE FROM avisados; UPDATE agendas SET ics=NULL,lido=NULL,tentado=NULL;"
                        "DELETE FROM google_itens; DELETE FROM config WHERE chave='google' OR chave GLOB 'g*:*';")
        d.execute("PRAGMA journal_mode=DELETE")
        d.execute("VACUUM")
        d.close()
        with open(tmp, "rb") as f:
            return gzip.compress(f.read())
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


def fazer_backup(c):
    """Guarda na VPS e, se houver destino, também no armazenamento da Azure."""
    dados, nome = copia(c), datetime.now(FUSO).strftime("hub-%Y%m%d-%H%M%S.db.gz")
    pasta = pasta_backup()
    with open(os.path.join(pasta, nome), "wb") as f:
        f.write(dados)
    for n in os.listdir(pasta):                         # um por dia, para uma falha não apagar o histórico
        if n.startswith(nome[:12]) and n != nome:
            os.remove(os.path.join(pasta, n))
    for velho in sorted(n for n in os.listdir(pasta) if n.startswith("hub-"))[:-BACKUPS_LOCAIS]:
        os.remove(os.path.join(pasta, velho))
    gravar(c, "backup_local", str(time.time()))
    destino = config("backup_destino", c)
    if destino:
        base, sas = destino.split("?", 1)
        try:
            req = urllib.request.Request(f"{base}/{nome}?{sas}", data=dados, method="PUT", headers={
                "x-ms-blob-type": "BlockBlob", "Content-Type": "application/gzip"})
            urllib.request.urlopen(req, timeout=60).close()
            gravar(c, "backup_fora", str(time.time()))
            gravar(c, "backup_erro", "")
        except Exception as e:                          # nunca registra a URL: ela é secreta
            gravar(c, "backup_erro", f"erro {getattr(e, 'code', type(e).__name__)}")
    c.commit()


@app.get("/api/backup")
def ver_backup():
    num = lambda k: float(config(k) or 0) or None
    return jsonify(local=num("backup_local"), fora=num("backup_fora"),
                   temDestino=bool(config("backup_destino")), erro=config("backup_erro") or None)


@app.get("/api/versao")
def ver_versao():
    return jsonify(versao=os.environ.get("HUB_VERSAO", "")[:7], erro=config("atualizacao_erro") or None)


@app.get("/api/backup/arquivo")
def baixar_backup():
    return Response(copia(db()), mimetype="application/gzip", headers={
        "Content-Disposition": f'attachment; filename="hub-{hoje()}.db.gz"'})


def restaurar(arquivo):
    with open(arquivo, "rb") as f:
        dados = gzip.decompress(f.read())
    tmp = os.path.join(pasta_backup(), "tmp-restaurar.db")
    with open(tmp, "wb") as f:
        f.write(dados)
    try:
        o = sqlite3.connect(tmp)
        if o.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise SystemExit("ERRO: o arquivo está danificado. Nada foi mudado.")
        o.execute("SELECT 1 FROM eventos LIMIT 1")
        with conectar() as c:
            with open(os.path.join(pasta_backup(), f"antes-de-restaurar-{int(time.time())}.db.gz"), "wb") as f:
                f.write(copia(c))
            o.backup(c)
        o.close()
    finally:
        os.remove(tmp)
    criar_banco()


# ---------- trabalho de fundo ----------
def rotina():
    c, evs, versao, calculado = conectar(), [], None, 0
    while True:
        try:
            agora = datetime.now(FUSO).replace(tzinfo=None)
            tem = c.execute("SELECT 1 FROM aparelhos").fetchone()
            if tem:
                atualizar_velhas(c)
                adiantar(c)
                v = c.execute("PRAGMA data_version").fetchone()[0]
                if v != versao or time.time() - calculado > VALIDADE_CACHE:
                    evs, _ = juntar(c, agora.date(), agora.date() + timedelta(days=2))
                    versao, calculado = v, time.time()
                lembrar(c, evs, agora)
                c.execute("DELETE FROM avisados WHERE quando<?", (time.time() - 3 * 86400,))
                c.commit()
            limpar_lixeira(c)
            c.commit()
            ultimo = float(config("backup_local", c) or 0)
            espera = 3600 if config("backup_erro", c) else 86400
            if time.time() - ultimo > espera:
                fazer_backup(c)
        except Exception:
            app.logger.exception("rotina")
            c.rollback()
        time.sleep(20)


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
    esquecer_google(db(), id_)
    if not db().execute("SELECT 1 FROM agendas WHERE url LIKE 'google:%'").fetchone():
        db().execute("DELETE FROM config WHERE chave='google'")        # sem uso, a chave não fica guardada
    db().commit()
    lidos.pop(id_, None)
    return jsonify(ok=True)


@app.put("/api/cor")
def mudar_cor():
    cor = str(corpo().get("cor", "")).lower()
    if not re.fullmatch(r"#[0-9a-f]{6}", cor):
        return erro("Cor inválida.")
    tom = corpo().get("tom", "preto")
    if tom not in ("preto", "tingido"):
        return erro("Fundo inválido.")
    gravar(db(), "cor", cor)
    gravar(db(), "tom", tom)
    db().commit()
    return jsonify(cor=cor, tom=tom)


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
    elif sys.argv[1:2] == ["destino-backup"]:           # endereço secreto, em base64
        destino = base64.b64decode(sys.argv[2]).decode().strip()
        if not re.fullmatch(r"https://[a-z0-9]+\.blob\.core\.windows\.net/[a-z0-9-]+\?\S+", destino):
            sys.exit("ERRO: destino inválido.")
        with conectar() as c:
            gravar(c, "backup_destino", destino)
            fazer_backup(c)
            falha_ = config("backup_erro", c)
        sys.exit(f"ERRO: a cópia não chegou ao destino ({falha_})." if falha_ else print("OK: primeiro backup enviado."))
    elif sys.argv[1:] == ["atualizacao-erro"]:          # texto pela entrada padrão; vazio limpa
        with conectar() as c:
            gravar(c, "atualizacao_erro", sys.stdin.read().strip()[-900:])
    elif sys.argv[1:2] == ["restaurar"]:
        restaurar(sys.argv[2])
        print("OK: backup restaurado. Reinicie o app.")
    else:
        from waitress import serve
        threading.Thread(target=rotina, daemon=True).start()
        serve(app, host="0.0.0.0", port=int(os.environ.get("PORT", 8000)), threads=8)
