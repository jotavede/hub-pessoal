#!/usr/bin/env bash
# Primeira instalação pelo portal da Azure ou Cloud Shell (roda como root na VPS).
# Instala o site e liga a atualização automática pela branch main deste repositório.
# Tudo dentro de uma função: o arquivo chega por "curl | bash" e, sem isso, o docker compose exec
# lê o resto do script pela entrada padrão e as etapas depois da instalação nunca rodam.
principal() {
set -euo pipefail
DONO="${HUB_DONO:-joao}"
id "$DONO" >/dev/null
P="$(mktemp)"; trap "rm -f '$P'" EXIT
curl -fsSL https://raw.githubusercontent.com/jotavede/hub-pessoal/main/atualizar.sh -o "$P"; chmod 644 "$P"
sudo -u "$DONO" -H bash -c 'cd ~ && bash "$1" 1' _ "$P" </dev/null 2>&1
CASA="$(getent passwd "$DONO" | cut -d: -f6)"
cat > /etc/systemd/system/hub-atualizar.service <<U
[Unit]
Description=Atualiza o hub pelo GitHub
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=oneshot
User=$DONO
WorkingDirectory=$CASA
ExecStart=/bin/bash $CASA/hub/atualizar.sh
TimeoutStartSec=30min
U
cat > /etc/systemd/system/hub-atualizar.timer <<'U'
[Unit]
Description=Confere o GitHub a cada 5 minutos

[Timer]
OnActiveSec=5min
OnBootSec=2min
OnUnitInactiveSec=5min

[Install]
WantedBy=timers.target
U
systemctl daemon-reload
systemctl enable hub-atualizar.timer >/dev/null 2>&1
systemctl restart hub-atualizar.timer
echo; echo "Atualizacao automatica: $(systemctl is-active hub-atualizar.timer)"
}
principal
