#!/usr/bin/env bash
# Na VPS, como root: gera um link novo para criar ou trocar a senha.
cd /home/joao/hub 2>/dev/null && HOST="$(sed -n 's/^HUB_HOST=//p' .env 2>/dev/null)"
if [ -z "${HOST:-}" ]; then echo "ERRO: o site novo ainda nao esta instalado."; exit 1; fi
COD="$(docker compose exec -T app python - <<'P'
import secrets
from app import conectar, gravar, resumo
cod = "".join(secrets.choice("abcdefghjkmnpqrstuvwxyz23456789") for _ in range(12))
with conectar() as c:
    gravar(c, "codigo", resumo(cod))
print(cod)
P
)"
if [ -z "$COD" ]; then echo "ERRO: o site nao respondeu."; docker compose ps; exit 1; fi
echo "Abra este link e crie a senha (vale uma vez so):"
echo "https://$HOST/#codigo=$COD"
