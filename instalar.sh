#!/usr/bin/env bash
# Instala o hub em ~/hub. Guarda o site antigo e volta para ele se algo falhar.
set -uo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"; HUB="$HOME/hub"
IP="${HUB_IP:-68.211.148.200}"; T="${IP//./-}"
exec 9>"$HOME/.hub-trava"; flock -w 900 9 || { echo "ERRO: outra instalacao esta em andamento."; exit 1; }
passo(){ printf '\n>> %s\n' "$*"; }
passo "1/4 Preparando (leva 1 ou 2 minutos)"
if ! { docker build -q -t hub-app "$AQUI/app" && docker pull -q caddy:2; } >/dev/null; then
  echo "ERRO: a preparacao falhou. O site antigo continua no ar, nada mudou."; exit 1; fi
passo "2/4 Guardando o site antigo"
ANTIGO=""; ENV=""
[ -f "$HUB/.env" ] && ENV="$(cat "$HUB/.env")"
if [ -d "$HUB" ]; then ANTIGO="$HOME/hub-antigo-$(date +%Y%m%d-%H%M%S)"; cp -a "$HUB" "$ANTIGO" || exit 1; echo "Copia em $ANTIGO"; fi
voltar(){
  echo "Voltando para o site antigo..."
  (cd "$HUB" && docker compose down) >/dev/null 2>&1
  if [ -n "$ANTIGO" ]; then rm -rf "$HUB"; cp -a "$ANTIGO" "$HUB"; (cd "$HUB" && docker compose up -d --build) >/dev/null 2>&1; fi
}
# cópia do banco antes de atualizar (fica no volume de dados, como antes-de-atualizar.db)
[ -d "$HUB/app" ] && (cd "$HUB" && docker compose exec -T app python -c "import sqlite3; d=sqlite3.connect('/data/antes-de-atualizar.db'); sqlite3.connect('/data/hub.db').backup(d)" </dev/null) >/dev/null 2>&1
[ -d "$HUB" ] && (cd "$HUB" && docker compose down 2>&1 | tail -3)
mkdir -p "$HUB"; rm -rf "$HUB/app" "$HUB/caddy"
cp -a "$AQUI/app" "$AQUI/caddy" "$AQUI/docker-compose.yml" "$AQUI/atualizar.sh" "$HUB/"
rm -f "$HUB/compose.yml" "$HUB/compose.yaml" "$HUB/docker-compose.yaml"
cd "$HUB"
passo "3/4 Ligando com cadeado (HTTPS). Pode levar uns minutos"
HOSTS=("$T.sslip.io" "$T.nip.io")
SALVO="$(sed -n 's/^HUB_HOST=//p' <<<"$ENV")"; [ -n "$SALVO" ] && HOSTS=("$SALVO")
OK=""
for H in "${HOSTS[@]}"; do
  printf 'HUB_IP=%s\nHUB_HOST=%s\nHUB_VERSAO=%s\n' "$IP" "$H" "${HUB_VERSAO:-}" > .env
  docker compose up -d --build --remove-orphans >/tmp/hub-instalar.log 2>&1 || { tail -20 /tmp/hub-instalar.log; break; }
  for _ in $(seq 1 24); do
    if curl -fsS --noproxy '*' -m 5 --resolve "$H:443:127.0.0.1" "https://$H/api/estado" >/dev/null 2>&1; then OK=1; break 2; fi
    printf '.'; sleep 5
  done
  echo " $H nao funcionou"
done
if [ -z "$OK" ]; then
  echo; echo "ERRO: copie as linhas abaixo e mande para o Claude."
  docker compose logs --tail 15 app; docker compose logs caddy 2>&1 | grep -iE 'error|rate' | tail -4 | cut -c1-500
  voltar; exit 1
fi
# limpeza: guarda as 3 últimas versões do hub (o site original nunca é apagado) e tira imagens velhas dele
ls -d "$HOME"/hub-antigo-*/app 2>/dev/null | sort -r | tail -n +4 | while read -r p; do rm -rf "${p%/app}"; done
docker image prune -f --filter label=hub=1 >/dev/null 2>&1
passo "4/4 Pronto, o site novo esta no ar"
if docker compose exec -T app python app.py tem-senha </dev/null; then
  echo "Abra: https://$H"
else
  echo "Abra este link para criar a sua senha (nao mostre para ninguem):"
  echo; echo "https://$H/#codigo=$(docker compose exec -T app python app.py codigo </dev/null)"
fi
