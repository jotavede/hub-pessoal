#!/usr/bin/env bash
# Na VPS, como root: cria uma senha nova e mostra na tela. A senha anterior deixa de valer.
cd /home/joao/hub 2>/dev/null && HOST="$(sed -n 's/^HUB_HOST=//p' .env 2>/dev/null)"
if [ -z "${HOST:-}" ]; then echo "ERRO: o site novo ainda nao esta instalado."; exit 1; fi
SENHA="$(docker compose exec -T app python - <<'P'
import secrets
from werkzeug.security import generate_password_hash
from app import conectar, gravar
letras = "abcdefghjkmnpqrstuvwxyz23456789"
senha = "-".join("".join(secrets.choice(letras) for _ in range(4)) for _ in range(3))
with conectar() as c:
    gravar(c, "senha", generate_password_hash(senha))
    c.execute("DELETE FROM config WHERE chave='codigo'")
    c.execute("DELETE FROM sessoes")
print(senha)
P
)"
if [ -z "$SENHA" ]; then echo "ERRO: o site nao respondeu."; docker compose ps; exit 1; fi
docker compose restart app >/dev/null 2>&1   # zera o bloqueio por tentativas erradas
echo "SENHA NOVA (digite com os tracos):"
echo
echo "    $SENHA"
echo
echo "Entre em https://$HOST"
