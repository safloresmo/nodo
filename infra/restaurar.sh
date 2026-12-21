#!/usr/bin/env bash
# Restaura un respaldo cifrado en una base vacía.
# Uso: infra/restaurar.sh <respaldo.dump.age> <identidad-age> <url-admin-de-la-base-destino>
# La URL apunta a una base ya creada y vacía (p. ej. postgres://postgres:...@127.0.0.1:5432/nodo).
# Opcional: NODO_APP_CLAVE y NODO_AUTH_CLAVE fijan las contraseñas de los roles.
# Necesita age, pg_restore y psql (versión 18) en el PATH.
set -euo pipefail
umask 077
archivo=${1:?falta el respaldo .dump.age}; identidad=${2:?falta la identidad de age}; url=${3:?falta la URL de administrador}
aqui=$(cd "$(dirname "$0")" && pwd)

tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
age -d -i "$identidad" -o "$tmp/nodo.dump" "$archivo"

# Los roles son del servidor, no de la base: el volcado solo los nombra en GRANT y políticas.
psql "$url" -v ON_ERROR_STOP=1 -q <<SQL
do \$\$ begin
  if not exists (select from pg_roles where rolname = 'nodo_app') then
    create role nodo_app login nosuperuser nobypassrls nocreatedb nocreaterole; end if;
  if not exists (select from pg_roles where rolname = 'nodo_auth') then
    create role nodo_auth login nosuperuser nobypassrls nocreatedb nocreaterole; end if;
end \$\$;
SQL
[[ -z ${NODO_APP_CLAVE:-} ]] || psql "$url" -v ON_ERROR_STOP=1 -qc "alter role nodo_app password '${NODO_APP_CLAVE//\'/\'\'}'"
[[ -z ${NODO_AUTH_CLAVE:-} ]] || psql "$url" -v ON_ERROR_STOP=1 -qc "alter role nodo_auth password '${NODO_AUTH_CLAVE//\'/\'\'}'"

pg_restore --no-owner --exit-on-error -1 -d "$url" "$tmp/nodo.dump"

# Lo eliminado a propósito después del respaldo (áreas, cuentas y los espacios que se fueron con ellas) se vuelve a borrar
# antes de abrir el servicio. La lista viene del propio respaldo (tabla purges) y de purgas.txt, que respaldo.sh deja junto
# a los respaldos y que sí trae las de después.
purgas=${NODO_PURGAS:-$(dirname "$archivo")/purgas.txt}
lista=""
if [[ -f $purgas ]]; then
  lista=$(grep -E '^(area|persona|espacio)\|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\|[0-9]{4}-[0-9]{2}-[0-9]{2}[ T][0-9:.]+([+-][0-9:]+|Z)?$' "$purgas" || true)
  # una línea que no se entiende no se descarta en silencio: sería dejar algo sin purgar
  [[ $(grep -c . "$purgas") == $(printf '%s' "$lista" | grep -c .) ]] || { echo "ERROR: $purgas tiene líneas que no se entienden; no abras el servicio" >&2; exit 1; }
else
  echo "AVISO: no hay $purgas; solo se reaplican las purgas que trae el propio respaldo" >&2
fi
# purgas.txt vive junto a los respaldos y quien escriba ahí podría hacer que se borren áreas: antes de aplicarlo se dice
# cuántas áreas, cuentas y espacios de la base restaurada se llevaría y hace falta que una persona lo confirme con ese número.
if [[ -n $lista ]]; then
  ids=$(printf '%s\n' "$lista" | cut -d'|' -f2 | sed "s/.*/'&'/" | paste -sd, -)
  existentes=$(psql "$url" -v ON_ERROR_STOP=1 -tAc "select (select count(*) from areas where id::text in ($ids)) + (select count(*) from profiles where user_id::text in ($ids)) + (select count(*) from workspaces where id::text in ($ids))")
  echo "purgas.txt pide volver a borrar $(printf '%s\n' "$lista" | grep -c .) elemento(s) (áreas, cuentas, espacios); $existentes existen en la base restaurada." >&2
  if [[ $existentes != 0 && ${NODO_CONFIRMO_PURGAS:-} != "$existentes" ]]; then
    if [[ -t 0 ]]; then
      read -r -p "Para borrarlas escribe $existentes: " respuesta
      [[ $respuesta == "$existentes" ]] || { echo "ERROR: sin confirmar; no abras el servicio" >&2; exit 1; }
    else
      echo "ERROR: sin confirmar; repite con NODO_CONFIRMO_PURGAS=$existentes si es lo que quieres (no abras el servicio antes)" >&2
      exit 1
    fi
  fi
fi
psql "$url" -v ON_ERROR_STOP=1 -q -1 -v "lista=$lista" -f "$aqui/purgas.sql"
echo "restaurado"
