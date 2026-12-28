# hub-pessoal

Página inicial com calendário pessoal: login por senha, eventos próprios, leitura de agendas iCal (Google, iCloud) e link para assinar no celular.

- `app/`: servidor (Flask + SQLite) e página
- `caddy/`: HTTPS
- `instalar.sh`: instala em `~/hub`, guarda o site antigo e volta para ele se falhar
- `azure.sh`: primeira instalação pelo portal da Azure; também liga a atualização automática
- `atualizar.sh`: a VPS roda a cada 5 minutos e instala o que houver de novo na branch `main`

**Tudo que entra na `main` vai para o ar em até 5 minutos.** Para pausar, na VPS: `sudo systemctl disable --now hub-atualizar.timer`.

Senha, eventos e agendas ficam só na VPS, nunca aqui. Esqueceu a senha? No Azure Cloud Shell, rode `bash link` neste repositório para criar outra.

Pelo Azure Cloud Shell, com este repositório clonado em `x`:

| Comando | O que faz |
|---|---|
| `bash x/ir` | instala ou atualiza o site (os dados ficam) |
| `bash x/link` | cria uma senha nova |
| `bash x/backup` | liga a cópia diária para uma conta de armazenamento da Azure |

Restaurar uma cópia, na VPS: `cd ~/hub && docker compose cp ARQUIVO.db.gz app:/tmp/b.gz && docker compose exec app python app.py restaurar /tmp/b.gz && docker compose restart app`.

Testes: `node testes/rapida.test.js` e `node testes/icones.test.js`.

Ícones: [Pixelarticons](https://github.com/halfmage/pixelarticons), licença MIT, em `app/static/icones.svg`.
