"""Conversa com o Google Agenda por uma conta de serviço (o "robô") e traduz os eventos dele."""
import base64, json, os, re, threading, time, urllib.error, urllib.parse, urllib.request
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import icalendar
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa

FUSO = ZoneInfo("America/Sao_Paulo")
TESTE = os.environ.get("HUB_GOOGLE_TESTE") if os.environ.get("HUB_INSEGURO") == "1" else None
TOKEN = f"{TESTE}/token" if TESTE else "https://oauth2.googleapis.com/token"
API = f"{TESTE}/calendar/v3" if TESTE else "https://www.googleapis.com/calendar/v3"
ESCOPO = "https://www.googleapis.com/auth/calendar.events"
MANTER = "MANTER"                                       # repetição que o formulário do site não sabe representar


class Falha(Exception):
    def __init__(self, msg, codigo=0):
        super().__init__(msg)
        self.codigo = codigo


# ---------- acesso ----------
def ler_chave(txt):
    """Confere o arquivo JSON e devolve só o que é usado dele."""
    try:
        d = json.loads(txt)
        email, pem = d["client_email"], d["private_key"]
        k = serialization.load_pem_private_key(pem.encode(), None)
        if d["type"] != "service_account" or not isinstance(k, rsa.RSAPrivateKey):
            raise ValueError
        if not re.fullmatch(r"[a-z0-9.-]+@[a-z0-9.-]+\.gserviceaccount\.com", email):
            raise ValueError
    except Exception:
        raise Falha("Esse arquivo não é a chave do robô. É o .json baixado em Contas de serviço, na aba Chaves.")
    return json.dumps(dict(client_email=email, private_key=pem))


_token, _trava = {}, threading.Lock()


def _b64(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=")


def token(chave):
    d = json.loads(chave)
    with _trava:
        t = _token.get(d["private_key"])
        if t and t[1] > time.time():
            return t[0]
        agora = int(time.time())
        corpo = _b64(b'{"alg":"RS256","typ":"JWT"}') + b"." + _b64(json.dumps(dict(
            iss=d["client_email"], scope=ESCOPO, aud="https://oauth2.googleapis.com/token", iat=agora, exp=agora + 3600)).encode())
        k = serialization.load_pem_private_key(d["private_key"].encode(), None)
        jwt = corpo + b"." + _b64(k.sign(corpo, padding.PKCS1v15(), hashes.SHA256()))
        dados = urllib.parse.urlencode(dict(grant_type="urn:ietf:params:oauth:grant-type:jwt-bearer", assertion=jwt.decode()))
        try:
            with urllib.request.urlopen(urllib.request.Request(TOKEN, data=dados.encode()), timeout=15) as r:
                v = json.load(r)
        except urllib.error.HTTPError as e:
            raise Falha("O Google não aceitou a chave do robô. Crie outra chave JSON e envie de novo." if e.code in (400, 401)
                        else "O Google não respondeu agora. Tente de novo em um minuto.", e.code)
        except OSError:
            raise Falha("O Google não respondeu agora. Tente de novo em um minuto.")
        _token.clear()
        _token[d["private_key"]] = (v["access_token"], time.time() + int(v.get("expires_in", 3600)) - 120)
        return v["access_token"]


def chamar(chave, metodo, agenda, caminho="", params=None, corpo=None):
    url = f"{API}/calendars/{urllib.parse.quote(agenda, safe='')}/events{caminho}"
    if params:
        url += "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, method=metodo, data=None if corpo is None else json.dumps(corpo).encode(), headers={
        "Authorization": "Bearer " + token(chave), "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            txt = r.read()
            return json.loads(txt) if txt else {}
    except urllib.error.HTTPError as e:
        txt = e.read().decode("utf-8", "replace")
        robo = json.loads(chave)["client_email"]
        if "accessNotConfigured" in txt or "SERVICE_DISABLED" in txt:
            msg = "Falta ativar a Google Calendar API no seu projeto. Ative, espere 2 minutos e tente de novo."
        elif e.code == 429 or "ateLimitExceeded" in txt:
            msg = "O Google pediu uma pausa. Tente de novo em um minuto."
        elif e.code == 401:
            msg = "O Google não aceitou a chave do robô. Envie a chave de novo em Ajustes."
        elif e.code == 404 and not caminho:
            msg = f"O robô ainda não enxerga essa agenda. No Google Agenda, compartilhe com {robo} e espere alguns minutos."
        elif e.code in (404, 410):
            msg = "Esse evento não existe mais no Google."
        elif e.code == 403:
            msg = "O Google não deixou o robô mudar esse evento. Mude pelo Google Agenda."
        elif e.code == 400:
            msg = "O Google recusou esses dados. Confira a data, a hora e a repetição."
        else:
            msg = "O Google não respondeu agora. Tente de novo em um minuto."
        raise Falha(msg, e.code)
    except OSError:
        raise Falha("O Google não respondeu agora. Tente de novo em um minuto.")


def papel(chave, agenda):
    return chamar(chave, "GET", agenda, params=dict(maxResults=1)).get("accessRole", "")


def agenda_do_ical(url):
    """Descobre a agenda a partir do endereço secreto do Google."""
    m = re.match(r"https://(?:calendar|www)\.google\.com/calendar/ical/([^/]+)/", url)
    return m and urllib.parse.unquote(m[1])


# ---------- leitura ----------
def sincronizar(c, chave, id_, agenda, inteira=False):
    """Traz só o que mudou (ou tudo) e guarda em google_itens. Devolve se algo mudou."""
    marca = None if inteira else c.execute("SELECT valor FROM config WHERE chave=?", (f"gsync:{id_}",)).fetchone()
    marca, pagina, itens = marca and marca["valor"], None, []
    while True:
        p = dict(maxResults=2500)
        if marca:
            p["syncToken"] = marca
        if pagina:
            p["pageToken"] = pagina
        try:
            r = chamar(chave, "GET", agenda, params=p)
        except Falha as e:
            if e.codigo == 410 and marca:               # a marca venceu: recomeça do zero
                return sincronizar(c, chave, id_, agenda, True)
            raise
        itens += r.get("items", [])
        pagina = r.get("nextPageToken")
        if not pagina:
            break
    if not marca:
        c.execute("DELETE FROM google_itens WHERE agenda=?", (id_,))
    for i in itens:
        guardar(c, id_, i)
    for k, v in (("gsync", r.get("nextSyncToken", "")), ("gpapel", r.get("accessRole", ""))):
        c.execute("INSERT OR REPLACE INTO config VALUES(?,?)", (f"{k}:{id_}", v))
    if not marca:
        c.execute("INSERT OR REPLACE INTO config VALUES(?,?)", (f"gtudo:{id_}", str(time.time())))
    return bool(itens) or not marca


def guardar(c, id_, item):
    if item.get("status") == "cancelled" and not item.get("recurringEventId"):
        c.execute("DELETE FROM google_itens WHERE agenda=? AND (id=? OR serie=?)", (id_, item["id"], item["id"]))
    else:
        c.execute("INSERT OR REPLACE INTO google_itens VALUES(?,?,?,?)",
                  (id_, item["id"], item.get("recurringEventId"), json.dumps(item)))


def itens_de(c, id_):
    return {r["id"]: json.loads(r["json"]) for r in c.execute("SELECT id,json FROM google_itens WHERE agenda=?", (id_,))}


def instante(t, zona=None):
    """{date} ou {dateTime,timeZone} do Google -> date ou datetime com fuso."""
    if "dateTime" not in t or not t["dateTime"]:
        return date.fromisoformat(t["date"])
    d = datetime.fromisoformat(t["dateTime"])
    try:
        return d.astimezone(ZoneInfo(zona or t.get("timeZone") or "America/Sao_Paulo"))
    except Exception:
        return d.astimezone(timezone.utc)


def horario(item):
    """(dia inteiro, início, fim) no formato do site; o fim do dia inteiro é o último dia."""
    a, b = instante(item["start"]), instante(item["end"])
    if not isinstance(a, datetime):
        return True, a.isoformat(), max(a, b - timedelta(days=1)).isoformat()
    return False, *(x.astimezone(FUSO).replace(tzinfo=None).isoformat()[:16] for x in (a, b))


def para_ics(itens):
    cal = icalendar.Calendar()
    cal.add("prodid", "-//hub pessoal//google//pt-BR")
    cal.add("version", "2.0")
    canceladas = {}
    for i in itens.values():
        if i.get("status") == "cancelled" and "originalStartTime" in i:
            canceladas.setdefault(i["recurringEventId"], []).append(i["originalStartTime"])
    for i in itens.values():
        if i.get("status") == "cancelled" or "start" not in i or "end" not in i:
            continue
        mestre = itens.get(i.get("recurringEventId"))
        e = icalendar.Event()
        if i.get("recurrence"):
            try:
                e = icalendar.Event.from_ical("\r\n".join(["BEGIN:VEVENT", *i["recurrence"], "END:VEVENT"]))
            except ValueError:
                pass
        zona = (mestre or i)["start"].get("timeZone")
        e.add("uid", mestre["id"] if mestre else i["id"])
        e.add("x-hub-id", i["id"])
        e.add("dtstamp", datetime.now(timezone.utc))
        e.add("dtstart", instante(i["start"]))
        e.add("dtend", instante(i["end"]))
        if mestre and "originalStartTime" in i:
            e.add("recurrence-id", instante(i["originalStartTime"], zona))
        for o in canceladas.get(i["id"], []):
            e.add("exdate", instante(o, zona))
        e.add("summary", i.get("summary", ""))
        if i.get("location"):
            e.add("location", i["location"])
        if i.get("description"):
            e.add("description", i["description"])
        cal.add_component(e)
    return cal.to_ical()


def repeticao(item):
    """Traduz a regra do Google para as opções do formulário."""
    regras = [r for r in item.get("recurrence") or [] if not r.startswith("EXDATE")]
    if not regras:
        return ""
    if len(regras) > 1 or not regras[0].startswith("RRULE:"):
        return MANTER
    p = dict(x.split("=", 1) for x in regras[0][6:].split(";") if "=" in x)
    p.pop("WKST", None)
    if p.get("INTERVAL") == "1":
        p.pop("INTERVAL")
    ini = instante(item["start"])
    f = p.pop("FREQ", "")
    if f == "WEEKLY" and p.get("BYDAY") == ("MO", "TU", "WE", "TH", "FR", "SA", "SU")[ini.weekday()]:
        p.pop("BYDAY")
    if f == "MONTHLY" and p.get("BYMONTHDAY") == str(ini.day):
        p.pop("BYMONTHDAY")
    return f if f in ("DAILY", "WEEKLY", "MONTHLY", "YEARLY") and not p else MANTER


def editavel(item):
    if item.get("eventType", "default") != "default" or item.get("locked"):
        return False
    o = item.get("organizer")
    return not o or bool(o.get("self")) or bool(item.get("guestsCanModify"))


# ---------- escrita ----------
def tempos(inteiro, ini, fim):
    if inteiro:
        f = (date.fromisoformat(fim) + timedelta(days=1)).isoformat()
        return dict(start=dict(date=ini, dateTime=None, timeZone=None), end=dict(date=f, dateTime=None, timeZone=None))
    return {k: dict(dateTime=v + ":00", timeZone="America/Sao_Paulo", date=None) for k, v in (("start", ini), ("end", fim))}


def limpo(d):
    return {k: limpo(v) if isinstance(v, dict) else v for k, v in d.items() if v is not None}


def novo(v):
    titulo, inteiro, ini, fim, repete, local, notas, _ = v
    return limpo(dict(summary=titulo, location=local or None, description=notas or None, **tempos(inteiro, ini, fim),
                      recurrence=[f"RRULE:FREQ={repete}"] if repete else None))


def mudancas(item, v, limpar):
    """Só o que a pessoa mudou de verdade, para não mexer no resto do evento."""
    titulo, inteiro, ini, fim, repete, local, notas, _ = v
    m = {}
    if titulo != item.get("summary", ""):
        m["summary"] = titulo
    if local != item.get("location", "").strip():
        m["location"] = local
    if notas.replace("\r\n", "\n") != limpar(item.get("description")):
        m["description"] = notas
    antes = horario(item)
    if (bool(inteiro), ini, fim) != antes:
        m.update(tempos(inteiro, ini, fim))
    if item.get("recurringEventId"):                    # uma data só: a regra é da série
        return m
    atual = repeticao(item)
    if atual == MANTER and repete == MANTER:
        if ini[:10] != antes[1][:10]:
            raise Falha("Essa repetição é personalizada. Para mudar o dia da série, use o Google Agenda.")
    elif repete != atual or (repete and ini[:10] != antes[1][:10]):
        guardadas = [r for r in item.get("recurrence") or [] if r.startswith("EXDATE")]
        m["recurrence"] = [f"RRULE:FREQ={repete}", *guardadas] if repete else None
        m.update(tempos(inteiro, ini, fim))
    return m


def achar_data(chave, agenda, mestre, ocorrencia):
    """Encontra no Google a data escolhida de um evento que se repete."""
    try:
        o = datetime.fromisoformat(ocorrencia) if "T" in ocorrencia else date.fromisoformat(ocorrencia)
        if isinstance(o, datetime) and not o.tzinfo:
            raise ValueError
    except (TypeError, ValueError):
        raise Falha("Não entendi qual data mudar. Atualize a página e tente de novo.")
    com_hora = isinstance(o, datetime)
    base = o.astimezone(timezone.utc) if com_hora else datetime(o.year, o.month, o.day, tzinfo=timezone.utc)
    folga = timedelta(minutes=1) if com_hora else timedelta(days=1)
    r = chamar(chave, "GET", agenda, f"/{urllib.parse.quote(mestre, safe='')}/instances", dict(
        timeMin=(base - folga).isoformat(), timeMax=(base + 2 * folga).isoformat()))
    for i in r.get("items", []):
        if "originalStartTime" in i and instante(i["originalStartTime"]) == o:
            return i
    raise Falha("Essa data não existe mais no Google.", 404)
