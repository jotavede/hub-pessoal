#!/usr/bin/env bash
# Instala o hub pelo portal da Azure (Executar comando > RunShellScript), que roda como root.
set -euo pipefail
DONO="${HUB_DONO:-joao}"
id "$DONO" >/dev/null
P="$(mktemp -d)"; trap 'rm -rf "$P"' EXIT
curl -fsSL https://github.com/jotavede/hub-pessoal/archive/refs/heads/main.tar.gz | tar xz -C "$P" --strip-components=1
chown -R "$DONO:" "$P"
sudo -u "$DONO" -H bash -c 'cd ~ && bash "$1/instalar.sh"' _ "$P" 2>&1
