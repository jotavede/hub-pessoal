# hub-pessoal

Página inicial com calendário pessoal: login por senha, eventos próprios, leitura de agendas iCal (Google, iCloud) e link para assinar no celular.

- `app/`: servidor (Flask + SQLite) e página
- `caddy/`: HTTPS
- `instalar.sh`: instala em `~/hub`, guarda o site antigo e volta para ele se falhar
- `azure.sh`: chama o instalador pelo portal da Azure

Senha, eventos e agendas ficam só na VPS, nunca aqui. Esqueceu a senha? No Azure Cloud Shell, rode `bash link` neste repositório para criar outra.
