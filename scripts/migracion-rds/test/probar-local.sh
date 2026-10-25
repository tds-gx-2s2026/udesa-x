#!/usr/bin/env bash
# Ensayo local de copiar.sh y verificar.sh entre dos PostgreSQL 18 en Docker.
# Comprueba que una copia correcta pasa todos los controles y que cada tipo de
# daño (fila faltante, dato alterado, secuencia atrasada, trigger de auditoría
# desactivado, destino con datos) hace fallar el procedimiento.
#
#   scripts/migracion-rds/test/probar-local.sh
set -euo pipefail

DIR="$(cd "$(dirname "$0")/.." && pwd)"
IMAGEN=postgres:18
RED=migracion-rds-test
CLAVE=ensayo-local

limpiar() {
  docker rm -f migracion-rds-origen migracion-rds-destino migracion-rds-cliente > /dev/null 2>&1 || true
  docker network rm "$RED" > /dev/null 2>&1 || true
}
trap limpiar EXIT
limpiar

docker network create "$RED" > /dev/null
for nombre in origen destino; do
  docker run -d --name "migracion-rds-$nombre" --network "$RED" \
    -e POSTGRES_PASSWORD="$CLAVE" -e POSTGRES_DB=app "$IMAGEN" > /dev/null
done
for nombre in origen destino; do
  until docker exec "migracion-rds-$nombre" pg_isready -U postgres -d app -q; do sleep 1; done
done

ORIGEN_URL="postgresql://postgres:$CLAVE@migracion-rds-origen:5432/app"
DESTINO_URL="postgresql://postgres:$CLAVE@migracion-rds-destino:5432/app"
ADMIN_DESTINO_URL="postgresql://postgres:$CLAVE@migracion-rds-destino:5432/postgres"

# Contenedor cliente con los scripts montados en /scripts, como el pod temporal del runbook.
docker run -d --name migracion-rds-cliente --network "$RED" -v "$DIR:/scripts:ro" \
  -e ORIGEN_URL="$ORIGEN_URL" -e DESTINO_URL="$DESTINO_URL" "$IMAGEN" sleep infinity > /dev/null
cliente() { docker exec -i migracion-rds-cliente "$@"; }

sql() { cliente psql -X -q -v ON_ERROR_STOP=1 "$1" -c "$2" > /dev/null; }

reiniciar_destino() {
  sql "$ADMIN_DESTINO_URL" "DROP DATABASE app WITH (FORCE)"
  sql "$ADMIN_DESTINO_URL" "CREATE DATABASE app"
}

fallas=0
esperar() {
  local esperado="$1" caso="$2"; shift 2
  if "$@" > "/tmp/migracion-rds-$$.log" 2>&1; then resultado=pasa; else resultado=falla; fi
  # Un daño tiene que detectarlo un control, no un error de SQL del propio script.
  if [ "$resultado" = falla ] && [ "$1" = verificar ] \
    && { grep -q 'ERROR' "/tmp/migracion-rds-$$.log" || ! grep -q '^FALLA' "/tmp/migracion-rds-$$.log"; }; then
    resultado="falla por un error del script"
  fi
  if [ "$resultado" = "$esperado" ]; then
    echo "ok    $caso ($resultado, como se esperaba)"
  else
    echo "MAL   $caso: se esperaba que $esperado y $resultado"
    sed 's/^/      /' "/tmp/migracion-rds-$$.log"
    fallas=$((fallas + 1))
  fi
  rm -f "/tmp/migracion-rds-$$.log"
}

cliente psql -X -q -v ON_ERROR_STOP=1 "$ORIGEN_URL" < "$DIR/test/fixture.sql" > /dev/null

copiar() { cliente bash /scripts/copiar.sh; }
verificar() { cliente bash /scripts/verificar.sh; }

esperar pasa "copia limpia: copiar.sh" copiar
esperar pasa "copia limpia: verificar.sh" verificar
esperar falla "copiar.sh sobre un destino con datos" copiar

# Cada caso parte de una copia limpia y aplica un único daño en el destino.
caso_danado() {
  local caso="$1" danio="$2"
  reiniciar_destino
  if ! copiar > /dev/null 2>&1; then
    echo "MAL   $caso: la copia previa al daño falló"
    fallas=$((fallas + 1))
    return
  fi
  sql "$DESTINO_URL" "$danio"
  esperar falla "$caso" verificar
}

caso_danado "fila faltante" \
  "DELETE FROM auth_sessions WHERE id = '10000000-0000-0000-0000-000000000002'"
caso_danado "dato alterado con la misma cantidad de filas" \
  "UPDATE users SET display_name = 'Ana Nandu' WHERE username = 'ana'"
caso_danado "secuencia atrasada" \
  "SELECT setval('follow_request_log_id_seq', 1)"
caso_danado "trigger de auditoría desactivado" \
  "ALTER TABLE admin_audit_logs DISABLE TRIGGER admin_audit_logs_reject_update_delete"
caso_danado "historial de Flyway incompleto" \
  "DELETE FROM flyway_schema_history WHERE installed_rank = 2"
caso_danado "restricción faltante" \
  "ALTER TABLE follow_request_log DROP CONSTRAINT follow_request_log_check"

if [ "$fallas" -gt 0 ]; then
  echo "$fallas caso(s) no se comportaron como se esperaba."
  exit 1
fi
echo "Todos los casos se comportaron como se esperaba."
