#!/usr/bin/env bash
# Publica la versión actual en el servidor: compila la web aquí (el servidor es pequeño),
# copia el código, instala dependencias, respalda, migra y reinicia. Si la migración falla, no reinicia.
# Uso: infra/desplegar.sh ubuntu@<ip>
set -euo pipefail
destino=${1:?falta el servidor, por ejemplo ubuntu@1.2.3.4}
cd "$(dirname "$0")/.."

npm run build
# H: las carpetas ocultas de esta máquina no viaja y, si ya estaba allá, se quita
rsync -az --delete --filter="H /.*/" \
  --exclude node_modules --exclude .git --exclude .datos --exclude docs --exclude tests \
  --exclude '*.test.ts' --exclude .github --exclude .env.local \
  ./ "$destino":/opt/nodo/

ssh "$destino" 'set -euo pipefail
cd /opt/nodo
npm ci --omit=dev --no-audit --no-fund >/dev/null
# las migraciones solo van hacia adelante: antes, un respaldo fresco
sudo systemctl start nodo-respaldo
sudo -u postgres env $(sudo cat /etc/nodo/env | xargs) node apps/api/migrar.ts
sudo systemctl restart nodo
for i in $(seq 1 30); do curl -fs http://127.0.0.1:3000/estado && break; sleep 1; done; echo
systemctl is-active nodo'
