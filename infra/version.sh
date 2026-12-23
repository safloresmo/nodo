#!/usr/bin/env bash
# La parte de infra/desplegar.sh que corre en el servidor; llega por la entrada de ssh, no hace falta tenerla allá.
# Uso: version.sh <raíz> preparar|publicar <sello>  ·  version.sh <raíz> volver
set -euo pipefail
export LC_ALL=C   # los sellos se comparan como texto: el orden es el de las fechas
raiz=$1 orden=$2 sello=${3:-}
enlace=$raiz/nodo versiones=$raiz/nodo-versiones

en_uso() { if [[ -L $enlace ]]; then basename "$(readlink "$enlace")"; fi; }

# Todo dentro de una función: bash la lee entera antes de correrla y ninguna orden se come el resto del guion por la entrada
principal() {
  case $orden in preparar) preparar ;; publicar) publicar ;; volver) volver ;; *) echo "orden desconocida: $orden" >&2; exit 2 ;; esac
}

preparar() {
  sudo install -d -o "$(id -un)" -g "$(id -gn)" "$versiones"
  # lo posterior a la versión en uso quedó de una publicación que no terminó o de la que se volvió atrás. Sin enlace todavía, lo es
  # todo menos la carpeta original («0-…», que ordena antes que cualquier fecha)
  local v desde; desde=$(en_uso)
  for v in $(ls "$versiones"); do
    if [[ $v > ${desde:-1} ]]; then sudo rm -rf "${versiones:?}/$v"; fi
  done
  mkdir "$versiones/$sello"
}

publicar() {
  cd "$versiones/$sello"
  trap 'echo "NO se publicó: sigue corriendo la versión de antes" >&2; cd /; rm -rf "${versiones:?}/$sello"' EXIT
  npm ci --omit=dev --no-audit --no-fund >/dev/null </dev/null
  # las migraciones solo van hacia adelante: antes, un respaldo fresco. En una máquina nueva aún no hay con qué ni de qué
  if [[ -e $enlace/infra/respaldo.sh ]]; then sudo systemctl start nodo-respaldo; else echo "primera instalación: sin respaldo previo"; fi
  # systemd lee las claves del archivo: no pasan por la línea de órdenes, que cualquiera en la máquina puede ver
  sudo systemd-run --quiet --wait --pipe --collect -p User=postgres -p EnvironmentFile=/etc/nodo/env \
    -p WorkingDirectory="$versiones/$sello" "$(command -v node)" apps/api/migrar.ts </dev/null
  apuntar "$sello"
  trap - EXIT
  reiniciar
  # se conservan la nueva y las 2 anteriores
  local v
  for v in $(ls "$versiones" | head -n -3); do sudo rm -rf "${versiones:?}/$v"; done
  echo "publicada: $sello"
}

# Cambia el enlace de un solo paso. La primera vez, /opt/nodo es una carpeta de verdad: se guarda entera entre las versiones.
apuntar() {
  local original="$versiones/0-original-$sello"
  sudo ln -sfn "$versiones/$1" "$enlace.nuevo"
  if [[ -d $enlace && ! -L $enlace ]]; then
    sudo mv -T "$enlace" "$original"
    sudo mv -T "$enlace.nuevo" "$enlace" || { sudo mv -T "$original" "$enlace"; exit 1; }
  else
    sudo mv -Tf "$enlace.nuevo" "$enlace"
  fi
}

volver() {
  local actual previa; actual=$(en_uso)
  previa=$({ ls "$versiones" 2>/dev/null || true; } | awk -v a="$actual" '$0 "" < a ""' | tail -n 1)
  [[ -n $actual && -n $previa ]] || { echo "no hay una versión anterior a la que volver" >&2; exit 1; }
  apuntar "$previa"
  reiniciar
  echo "de vuelta en $previa (estaba $actual)"
}

reiniciar() {
  sudo systemctl restart nodo
  for _ in $(seq 1 30); do
    if curl -fs http://127.0.0.1:3000/estado; then echo; return; fi
    sleep 1
  done
  echo "la versión ya se cambió pero nodo no responde bien: mira journalctl -u nodo -n 50 o vuelve atrás con infra/desplegar.sh <servidor> --volver" >&2
  exit 1
}

principal
exit
