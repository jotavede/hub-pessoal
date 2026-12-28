#!/usr/bin/env bash
# Instala a versão mais nova da branch main, se ainda não for a que está no ar.
# Roda como o dono do site. Dentro de uma função porque o próprio arquivo é trocado durante a instalação.
principal() {
  set -uo pipefail
  local repo=jotavede/hub-pessoal estado="$HOME/.hub-atualizar" sha pasta saida codigo
  mkdir -p "$estado"
  exec 8>"$estado/trava"; flock -n 8 || exit 0
  sha="$(curl -fsS -m 20 -H 'Accept: application/vnd.github.sha' "https://api.github.com/repos/$repo/commits/main")" || { echo "GitHub nao respondeu."; exit "${1:-0}"; }
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "Resposta inesperada do GitHub."; exit "${1:-0}"; }
  if [ -z "${1:-}" ]; then
    [ "$sha" = "$(cat "$estado/instalada" 2>/dev/null)" ] && exit 0
    # versão que já falhou: tenta mais uma vez depois de 1 hora e então espera a próxima
    if [ "$sha" = "$(cat "$estado/falhou" 2>/dev/null)" ]; then
      [ -e "$estado/desisti" ] && exit 0
      [ -z "$(find "$estado/falhou" -mmin +60)" ] && exit 0
    else rm -f "$estado/desisti"; fi
  fi
  pasta="$(mktemp -d)"
  if ! curl -fsSL -m 120 "https://github.com/$repo/archive/$sha.tar.gz" | tar xz -C "$pasta" --strip-components=1; then
    rm -rf "$pasta"; echo "Nao consegui baixar a versao nova."; exit "${1:-0}"; fi
  echo "Instalando a versao ${sha:0:7}"
  saida="$estado/ultima.log"
  # 8>&-: o instalador não herda esta trava
  HUB_VERSAO="$sha" bash "$pasta/instalar.sh" 8>&- 2>&1 | tee "$saida"; codigo=${PIPESTATUS[0]}
  rm -rf "$pasta"
  if [ "$codigo" = 0 ]; then
    echo "$sha" > "$estado/instalada"; rm -f "$estado/falhou" "$estado/desisti"
    (cd "$HOME/hub" && docker compose exec -T app python app.py atualizacao-erro </dev/null) >/dev/null 2>&1
  else
    [ "$sha" = "$(cat "$estado/falhou" 2>/dev/null)" ] && touch "$estado/desisti"
    echo "$sha" > "$estado/falhou"
    { echo "Versão ${sha:0:7}:"; grep -A6 ERRO "$saida" | cut -c1-300; } > "$estado/erro"
    # o app da versão anterior pode levar uns segundos para voltar
    for _ in 1 2 3 4 5 6; do (cd "$HOME/hub" && docker compose exec -T app python app.py atualizacao-erro < "$estado/erro") >/dev/null 2>&1 && break; sleep 3; done
  fi
  exit "$codigo"
}
principal "$@"
