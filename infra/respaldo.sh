#!/usr/bin/env bash
# Respalda la base «nodo» (corre en el servidor, como root desde el timer). Cifra con la clave
# pública de /etc/nodo/respaldo.pub: el servidor no puede leer sus propios respaldos.
# Escribe a un temporal y renombra al final, así nunca queda un archivo a medias.
set -euo pipefail
umask 077
destino=${NODO_RESPALDOS:-/var/backups/nodo}
publica=${NODO_RESPALDO_PUB:-/etc/nodo/respaldo.pub}
install -d -m 700 "$destino"
[[ -s $publica ]] || { echo "falta la clave pública $publica" >&2; exit 1; }

sello=$(date -u +%Y%m%dT%H%M%SZ)
tmp=$(mktemp "$destino/.tmp-XXXXXX")
trap 'rm -f "$tmp"' EXIT

# pipefail hace fallar todo si pg_dump o age fallan
runuser -u postgres -- pg_dump -Fc --no-sync nodo | age -R "$publica" -o "$tmp"
[[ -s $tmp ]] || { echo "respaldo vacío" >&2; exit 1; }
mv "$tmp" "$destino/nodo-$sello.dump.age"
echo "respaldo: nodo-$sello.dump.age ($(stat -c %s "$destino/nodo-$sello.dump.age") bytes)"
# El latido para /estado: solo la hora del último respaldo bueno, legible por el servicio (los respaldos no lo son)
install -d -m 755 /var/lib/nodo-latido
escribir_latido() {   # la hora UTC en segundos, atómico y legible por el servicio
  date -u +%s > "/var/lib/nodo-latido/.$1" && chmod 644 "/var/lib/nodo-latido/.$1" && mv "/var/lib/nodo-latido/.$1" "/var/lib/nodo-latido/$1"
}
escribir_latido respaldo

# La lista de purgas (solo tipo, id y fecha) también va fuera de la base: un respaldo viejo no sabe lo que se eliminó
# después. Se acumula y la rotación no la toca; restaurar.sh la lee junto al respaldo.
if [[ $(runuser -u postgres -- psql -tAX -d nodo -c "select to_regclass('public.purges') is not null") == t ]]; then
  lista=$(mktemp "$destino/.tmp-XXXXXX"); trap 'rm -f "$tmp" "$lista"' EXIT
  { cat "$destino/purgas.txt" 2>/dev/null || true; runuser -u postgres -- psql -tAX -d nodo -c "select kind || '|' || target_id || '|' || at from purges"; } | sort -u > "$lista"
  mv "$lista" "$destino/purgas.txt"
fi

# Rotación (ADR 0003): todos los de 7 días, el último de cada día hasta 30 días y los 3 meses más recientes.
ahora=$(date -u +%s)
declare -A dia mes conservar
for f in "$destino"/nodo-*.dump.age; do
  n=${f##*/nodo-}; d=${n:0:8}
  edad=$(( (ahora - $(date -u -d "${d} ${n:9:2}:${n:11:2}:${n:13:2}" +%s)) / 86400 ))
  (( edad < 7 )) && conservar[$f]=1
  dia[$d]=$f; mes[${d:0:6}]=$f   # los nombres ordenan por fecha: el último gana
done
for d in "${!dia[@]}"; do
  f=${dia[$d]}; n=${f##*/nodo-}
  (( (ahora - $(date -u -d "$d" +%s)) / 86400 < 30 )) && conservar[$f]=1
done
for m in $(printf '%s\n' "${!mes[@]}" | sort | tail -3); do conservar[${mes[$m]}]=1; done
for f in "$destino"/nodo-*.dump.age; do
  [[ -n ${conservar[$f]:-} ]] || rm -f "$f"
done

# Copia fuera del servidor, ya cifrada. Va en ranuras que se pisan (una por día de la semana y hora, y una por mes):
# allá no hay nada que purgar. Si falla, el respaldo local ya quedó y la unidad avisa del fallo.
remoto=${NODO_RESPALDO_REMOTO:-/etc/nodo/respaldo-remoto}
if [[ -s $remoto ]]; then
  # shellcheck disable=SC1090
  . "$remoto"   # R2_URL (https://<cuenta>.r2.cloudflarestorage.com/<cubo>/<prefijo>), R2_KEY, R2_SECRET
  subir() {   # la credencial va por un archivo de opciones, no en la línea de órdenes
    curl -fsS -m 300 --retry 2 --aws-sigv4 "aws:amz:auto:s3" -K <(printf 'user = "%s:%s"\n' "$R2_KEY" "$R2_SECRET") -T "$1" "$R2_URL/$2" >/dev/null
  }
  # «desde» marca cuándo se empezó a exigir la copia remota (la primera vez que corre con la configuración puesta): /estado no
  # falla por ella hasta pasadas 13 h de ese momento, aunque todavía no haya un latido remoto.
  [[ -e /var/lib/nodo-latido/respaldo-remoto-desde ]] || escribir_latido respaldo-remoto-desde
  subir "$destino/nodo-$sello.dump.age" "semana-$(date -u +%u-%H).dump.age"
  subir "$destino/nodo-$sello.dump.age" "mes-${sello:0:6}.dump.age"
  [[ -s $destino/purgas.txt ]] && subir "$destino/purgas.txt" purgas.txt
  # el latido remoto solo se escribe aquí, tras subir bien: el de arriba dice que hay respaldo local, no que haya copia fuera
  escribir_latido respaldo-remoto
  echo "copia remota: hecha"
else
  # sin configuración remota no se exige nada: si la había y se quitó, desaparecen sus latidos
  rm -f /var/lib/nodo-latido/respaldo-remoto /var/lib/nodo-latido/respaldo-remoto-desde
fi
