#!/usr/bin/env bash
# Compara ORIGEN_URL (Neon) con DESTINO_URL (RDS) después de copiar.sh y sale
# con error si encuentra cualquier diferencia:
#
#   - esquema: columnas, restricciones (y que estén validadas), índices,
#     triggers (y que estén activos), funciones y extensiones;
#   - datos: cantidad de filas y checksum de cada tabla, incluidos los
#     historiales flyway_schema_history y alembic_version;
#   - secuencias: mismo valor que en origen y nunca por debajo del máximo id;
#   - auditoría: en cada tabla de TABLAS_INMUTABLES, UPDATE, DELETE y TRUNCATE
#     son rechazados. Se prueba dentro de una transacción que se revierte.
#
# Solo lee origen. En destino, lo único que escribe es la prueba de auditoría,
# que siempre termina en ROLLBACK. Nunca imprime datos: solo nombres, conteos y
# checksums.
#
#   ORIGEN_URL=... DESTINO_URL=... bash verificar.sh
set -euo pipefail

: "${ORIGEN_URL:?Falta ORIGEN_URL}"
: "${DESTINO_URL:?Falta DESTINO_URL}"
TABLAS_INMUTABLES="${TABLAS_INMUTABLES:-public.admin_audit_logs}"

USUARIO="n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\_%'"
# El mismo formato de fechas y números en las dos bases, para que los checksums sean comparables.
PREAMBULO="SET TimeZone = 'UTC'; SET DateStyle = 'ISO, MDY'; SET IntervalStyle = 'postgres'; SET extra_float_digits = 3;"

consulta() {
  printf '%s\n%s\n' "$PREAMBULO" "$2" | psql -X -q -A -t -F $'\t' -v ON_ERROR_STOP=1 -d "$1"
}

fallas=0
ok() { echo "ok     $1"; }
falla() { echo "FALLA  $1"; fallas=$((fallas + 1)); }

# Compara el resultado de la misma consulta en las dos bases.
comparar() {
  local nombre="$1" sql="$2" origen destino
  origen=$(consulta "$ORIGEN_URL" "$sql" | LC_ALL=C sort)
  destino=$(consulta "$DESTINO_URL" "$sql" | LC_ALL=C sort)
  if [ "$origen" = "$destino" ]; then
    ok "$nombre"
  else
    falla "$nombre (< origen, > destino)"
    diff <(echo "$origen") <(echo "$destino") | grep '^[<>]' | sed 's/^/       /' || true
  fi
}

echo "== Esquema"
comparar "columnas" "
  SELECT table_schema, table_name, column_name, data_type, is_nullable,
         coalesce(column_default, ''), is_identity, coalesce(identity_generation, '')
  FROM information_schema.columns
  WHERE table_schema NOT IN ('pg_catalog', 'information_schema') AND table_schema NOT LIKE 'pg\_%'"
comparar "restricciones" "
  SELECT n.nspname, c.conrelid::regclass::text, c.conname, c.contype,
         pg_get_constraintdef(c.oid), c.convalidated
  FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE $USUARIO"
comparar "índices" "
  SELECT schemaname, tablename, indexname, indexdef FROM pg_indexes n
  WHERE schemaname NOT IN ('pg_catalog', 'information_schema') AND schemaname NOT LIKE 'pg\_%'"
comparar "triggers" "
  SELECT n.nspname, c.relname, t.tgname, t.tgenabled, pg_get_triggerdef(t.oid)
  FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE NOT t.tgisinternal AND $USUARIO"
comparar "funciones" "
  SELECT n.nspname, p.proname, pg_get_function_identity_arguments(p.oid), md5(pg_get_functiondef(p.oid))
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE p.prokind IN ('f', 'p') AND $USUARIO"
comparar "extensiones" "SELECT extname FROM pg_extension"

echo "== Datos (filas y checksum por tabla)"
# La consulta arma, para cada tabla del origen, la consulta que la resume.
while IFS=$'\t' read -r tabla sql; do
  comparar "$tabla" "$sql"
done < <(consulta "$ORIGEN_URL" "
  SELECT format('%I.%I', n.nspname, c.relname),
         format('SELECT count(*), md5(coalesce(string_agg(t::text, E''\\n'' ORDER BY t::text), '''')) FROM %I.%I t',
                n.nspname, c.relname)
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p') AND $USUARIO ORDER BY 1")

echo "== Secuencias"
comparar "valores iguales al origen" "
  SELECT schemaname, sequencename, coalesce(last_value::text, 'sin usar')
  FROM pg_sequences n
  WHERE schemaname NOT IN ('pg_catalog', 'information_schema') AND schemaname NOT LIKE 'pg\_%'"
while IFS=$'\t' read -r secuencia sql; do
  resultado=$(consulta "$DESTINO_URL" "$sql")
  if [ "$resultado" = ok ]; then ok "$secuencia por encima del máximo"; else falla "$secuencia: $resultado"; fi
done < <(consulta "$DESTINO_URL" "
  SELECT s.seq,
         format('SELECT CASE WHEN x.m IS NULL OR (s.is_called AND s.last_value >= x.m) THEN ''ok'' '
                || 'ELSE ''atrasada: último valor '' || s.last_value || '', máximo '' || x.m END '
                || 'FROM (SELECT max(%I) AS m FROM %I.%I) x, %s s', a.attname, n.nspname, c.relname, s.seq)
  FROM pg_attribute a
  JOIN pg_class c ON c.oid = a.attrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  CROSS JOIN LATERAL (SELECT pg_get_serial_sequence(format('%I.%I', n.nspname, c.relname), a.attname) AS seq) s
  WHERE c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped AND s.seq IS NOT NULL AND $USUARIO")

echo "== Auditoría inmutable"
for tabla in $TABLAS_INMUTABLES; do
  existe=$(consulta "$ORIGEN_URL" "SELECT to_regclass('$tabla') IS NOT NULL")
  if [ "$existe" != t ]; then
    echo "--     $tabla no existe en origen; no aplica"
    continue
  fi
  filas=$(consulta "$DESTINO_URL" "SELECT count(*) FROM $tabla")
  if [ "$filas" = 0 ]; then
    echo "AVISO  $tabla está vacía: solo se verificaron los triggers en el catálogo"
    continue
  fi
  # Una columna común (no identity ni generada), para que el UPDATE llegue al trigger.
  columna=$(consulta "$DESTINO_URL" "
    SELECT quote_ident(attname) FROM pg_attribute
    WHERE attrelid = '$tabla'::regclass AND attnum > 0 AND NOT attisdropped
      AND attidentity = '' AND attgenerated = '' ORDER BY attnum LIMIT 1")
  resultado=$(consulta "$DESTINO_URL" "
    BEGIN;
    CREATE FUNCTION pg_temp.intentar(sentencia text) RETURNS text LANGUAGE plpgsql AS \$f\$
    BEGIN EXECUTE sentencia; RETURN 'permitido'; EXCEPTION WHEN OTHERS THEN RETURN 'rechazado'; END
    \$f\$;
    SELECT 'UPDATE ' || pg_temp.intentar('UPDATE $tabla SET $columna = $columna WHERE ctid = (SELECT ctid FROM $tabla LIMIT 1)'),
           'DELETE ' || pg_temp.intentar('DELETE FROM $tabla WHERE ctid = (SELECT ctid FROM $tabla LIMIT 1)'),
           'TRUNCATE ' || pg_temp.intentar('TRUNCATE $tabla');
    ROLLBACK;")
  if [ "$resultado" = $'UPDATE rechazado\tDELETE rechazado\tTRUNCATE rechazado' ]; then
    ok "$tabla rechaza UPDATE, DELETE y TRUNCATE"
  else
    falla "$tabla: ${resultado//$'\t'/, }"
  fi
done

echo
if [ "$fallas" -gt 0 ]; then
  echo "$fallas control(es) fallaron: no hacer el cambio de conexión."
  exit 1
fi
echo "Todos los controles pasaron."
