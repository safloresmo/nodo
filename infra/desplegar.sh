#!/usr/bin/env bash
# Publica la versión actual en el servidor: compila la web aquí (el servidor es pequeño) y copia el código a una carpeta
# nueva, /opt/nodo-versiones/<sello>. Allá, infra/version.sh instala, respalda y migra en esa carpeta, y solo si todo sale bien
# cambia el enlace /opt/nodo y reinicia. Un fallo antes de eso deja sirviendo la versión de siempre.
# Uso: infra/desplegar.sh ubuntu@<ip>            publica
#      infra/desplegar.sh ubuntu@<ip> --volver   regresa a la versión anterior (el código; la base no retrocede)
set -euo pipefail
destino=${1:?falta el servidor, por ejemplo ubuntu@1.2.3.4}
cd "$(dirname "$0")/.."
raiz=${NODO_RAIZ:-/opt}   # solo la cambia el ensayo (tests/desplegar.test.ts)
remoto() { ssh "$destino" bash -s -- "$raiz" "$@" < infra/version.sh; }

case ${2:-} in
  "") ;;
  --volver) remoto volver; exit ;;
  *) echo "no entiendo «$2»: solo hay --volver" >&2; exit 2 ;;
esac

npm run build
sello=$(date -u +%Y%m%dT%H%M%SZ)-$(git rev-parse --short HEAD)
remoto preparar "$sello"
# H: las carpetas ocultas de esta máquina no viajan. link-dest: lo que no cambió es un enlace duro a la versión en uso, no otra copia.
# checksum: comparar por contenido, porque dos archivos distintos con el mismo tamaño y la misma hora pasarían por iguales
rsync -az --checksum --filter="H /.*/" --link-dest="$raiz/nodo/" \
  --exclude node_modules --exclude .git --exclude apps/movil/android --exclude apps/movil/ios --exclude .datos --exclude docs --exclude tests \
  --exclude '*.test.ts' --exclude .github --exclude .env.local \
  ./ "$destino:$raiz/nodo-versiones/$sello/"
remoto publicar "$sello"
