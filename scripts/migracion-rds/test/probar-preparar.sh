#!/usr/bin/env bash
# Prueba local de preparar-bases.sql contra PostgreSQL 18 en Docker. El
# administrador no es superusuario (como udesax_admin en RDS): solo CREATEDB y
# CREATEROLE, y dueño de identity_db, como la deja create-db-instance.
#
#   scripts/migracion-rds/test/probar-preparar.sh
set -euo pipefail

DIR="$(cd "$(dirname "$0")/.." && pwd)"
CONTENEDOR=migracion-rds-preparar

limpiar() { docker rm -f "$CONTENEDOR" > /dev/null 2>&1 || true; }
trap limpiar EXIT
limpiar

# La imagen confía en las conexiones locales; como RDS, acá toda conexión pide contraseña.
docker run -d --name "$CONTENEDOR" -e POSTGRES_PASSWORD=super \
  -e POSTGRES_INITDB_ARGS="--auth-host=scram-sha-256 --auth-local=scram-sha-256" \
  -v "$DIR:/scripts:ro" postgres:18 > /dev/null
until docker exec "$CONTENEDOR" pg_isready -U postgres -q; do sleep 1; done
sleep 1

su() { docker exec -i -e PGPASSWORD=super "$CONTENEDOR" psql -X -q -v ON_ERROR_STOP=1 -U postgres "$@"; }
su -c "CREATE ROLE udesax_admin LOGIN CREATEDB CREATEROLE PASSWORD 'admin'" \
   -c "CREATE ROLE intruso LOGIN PASSWORD 'intruso'" \
   -c "CREATE DATABASE identity_db OWNER udesax_admin"

preparar() {
  docker exec -i -e PGPASSWORD=admin -e IDENTITY_DB_PASSWORD=pw-identity -e SOCIAL_DB_PASSWORD=pw-social \
    "$CONTENEDOR" psql -X -h localhost -U udesax_admin -d identity_db -f /scripts/preparar-bases.sql
}

# Devuelve 0 si el rol puede conectarse a la base con esa contraseña.
conecta() {
  docker exec -i -e PGPASSWORD="$3" "$CONTENEDOR" psql -X -q -h localhost -U "$1" -d "$2" \
    -c "SELECT 1" > /dev/null 2>&1
}

# Devuelve 0 si el rol puede conectarse a la base y crear una tabla.
puede() {
  docker exec -i -e PGPASSWORD="$3" "$CONTENEDOR" psql -X -q -h localhost -U "$1" -d "$2" \
    -c "CREATE TABLE prueba_$$ (id int); DROP TABLE prueba_$$" > /dev/null 2>&1
}

fallas=0
esperar() {
  local esperado="$1" caso="$2"; shift 2
  if "$@"; then resultado=pasa; else resultado=falla; fi
  if [ "$resultado" = "$esperado" ]; then echo "ok    $caso"; else echo "MAL   $caso ($resultado)"; fallas=$((fallas + 1)); fi
}

esperar pasa "primera corrida" preparar
esperar pasa "segunda corrida (idempotente)" preparar
esperar pasa "identity_owner usa identity_db" puede identity_owner identity_db pw-identity
esperar pasa "social_owner usa social_db" puede social_owner social_db pw-social
esperar pasa "el administrador sigue entrando a social_db" conecta udesax_admin social_db admin
esperar falla "identity_owner no se conecta a social_db" conecta identity_owner social_db pw-identity
esperar falla "social_owner no se conecta a identity_db" conecta social_owner identity_db pw-social
esperar falla "otro rol no se conecta a identity_db" conecta intruso identity_db intruso
esperar falla "otro rol no se conecta a social_db" conecta intruso social_db intruso
esperar falla "contraseña incorrecta rechazada" conecta identity_owner identity_db otra
crear_base() {
  docker exec -i -e PGPASSWORD=pw-identity "$CONTENEDOR" \
    psql -X -q -h localhost -U identity_owner -d identity_db -c "CREATE DATABASE otra" > /dev/null 2>&1
}
sin_contrasenas() {
  docker exec -i -e PGPASSWORD=admin "$CONTENEDOR" \
    psql -X -q -h localhost -U udesax_admin -d identity_db -f /scripts/preparar-bases.sql > /dev/null 2>&1
}
es_superusuario() {
  [ "$(su -A -t -d postgres -c "SELECT bool_or(rolsuper OR rolreplication OR rolcreatedb OR rolcreaterole)
        FROM pg_roles WHERE rolname IN ('identity_owner', 'social_owner')")" = t ]
}
esperar falla "identity_owner no crea bases" crear_base
esperar falla "sin contraseñas no corre" sin_contrasenas
esperar falla "los dueños no tienen privilegios de administración" es_superusuario

if [ "$fallas" -gt 0 ]; then echo "$fallas caso(s) fallaron."; exit 1; fi
echo "Todos los casos se comportaron como se esperaba."
