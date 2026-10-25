#!/usr/bin/env bash
# Copia esquema y datos de ORIGEN_URL (Neon) a DESTINO_URL (RDS) con
# pg_dump/pg_restore. Solo escribe sobre una base vacía, en una única
# transacción: si algo falla, el destino queda como estaba.
#
# Las URLs van por variables de entorno (no como argumentos) para que las
# contraseñas no aparezcan en la lista de procesos. El dump vive en un
# directorio temporal privado y se borra al terminar, también si falla.
#
#   ORIGEN_URL=... DESTINO_URL=... bash copiar.sh
set -euo pipefail

: "${ORIGEN_URL:?Falta ORIGEN_URL}"
: "${DESTINO_URL:?Falta DESTINO_URL}"

objetos=$(psql -X -A -t -v ON_ERROR_STOP=1 -d "$DESTINO_URL" -c "
  SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\_%'")
if [ "$objetos" != 0 ]; then
  echo "El destino ya tiene $objetos objetos: copiar.sh solo escribe sobre una base vacía." >&2
  exit 1
fi

umask 077
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

# --no-owner: los objetos quedan a nombre del usuario que restaura (el de migraciones).
# --no-privileges: los GRANT de Neon no se copian; los permisos de destino se aplican aparte.
pg_dump --format=custom --no-owner --no-privileges --dbname="$ORIGEN_URL" --file="$TMP/origen.dump"
pg_restore --no-owner --no-privileges --exit-on-error --single-transaction \
  --dbname="$DESTINO_URL" "$TMP/origen.dump"

echo "Copia terminada. Siguiente paso: verificar.sh con las mismas variables."
