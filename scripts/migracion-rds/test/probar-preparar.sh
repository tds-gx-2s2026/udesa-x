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
  docker exec -i -e PGPASSWORD=admin -e IDENTITY_DB_PASSWORD=pw-identity \
    -e IDENTITY_APP_DB_PASSWORD="${1-pw-identity-app}" -e SOCIAL_DB_PASSWORD=pw-social \
    -e MESSAGING_DB_PASSWORD=pw-messaging "$CONTENEDOR" psql -X -h localhost -U udesax_admin -d identity_db -f /scripts/preparar-bases.sql
}

sin_contrasena_app() {
  docker exec -i -e PGPASSWORD=admin -e IDENTITY_DB_PASSWORD=pw-identity -e SOCIAL_DB_PASSWORD=pw-social \
    -e MESSAGING_DB_PASSWORD=pw-messaging "$CONTENEDOR" psql -X -h localhost -U udesax_admin -d identity_db -f /scripts/preparar-bases.sql
}

sin_contrasena_owner() {
  docker exec -i -e PGPASSWORD=admin -e IDENTITY_APP_DB_PASSWORD=pw-identity-app -e SOCIAL_DB_PASSWORD=pw-social \
    -e MESSAGING_DB_PASSWORD=pw-messaging "$CONTENEDOR" psql -X -h localhost -U udesax_admin -d identity_db -f /scripts/preparar-bases.sql
}

sin_contrasena_social() {
  docker exec -i -e PGPASSWORD=admin -e IDENTITY_DB_PASSWORD=pw-identity -e IDENTITY_APP_DB_PASSWORD=pw-identity-app \
    -e MESSAGING_DB_PASSWORD=pw-messaging "$CONTENEDOR" psql -X -h localhost -U udesax_admin -d identity_db -f /scripts/preparar-bases.sql
}

sin_contrasena_messaging() {
  docker exec -i -e PGPASSWORD=admin -e IDENTITY_DB_PASSWORD=pw-identity -e IDENTITY_APP_DB_PASSWORD=pw-identity-app \
    -e SOCIAL_DB_PASSWORD=pw-social "$CONTENEDOR" psql -X -h localhost -U udesax_admin -d identity_db -f /scripts/preparar-bases.sql
}

rechazo_sin_contrasena_app_seguro() {
  local salida
  if salida=$(sin_contrasena_app 2>&1); then return 1; fi
  [[ "$salida" == *"Faltan IDENTITY_DB_PASSWORD, IDENTITY_APP_DB_PASSWORD, SOCIAL_DB_PASSWORD o MESSAGING_DB_PASSWORD."* \
    && "$salida" != *"pw-identity"* && "$salida" != *"pw-social"* && "$salida" != *"pw-messaging"* ]]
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

esperar falla "sin IDENTITY_APP_DB_PASSWORD no corre" sin_contrasena_app
esperar falla "sin IDENTITY_DB_PASSWORD no corre" sin_contrasena_owner
esperar falla "sin SOCIAL_DB_PASSWORD no corre" sin_contrasena_social
esperar falla "sin MESSAGING_DB_PASSWORD no corre" sin_contrasena_messaging
esperar pasa "contraseña ausente informa el requisito sin exponer las otras" rechazo_sin_contrasena_app_seguro
esperar falla "con IDENTITY_APP_DB_PASSWORD vacía no corre" preparar ""
rol_existe() { [ "$(su -A -t -d identity_db -c "SELECT count(*) FROM pg_roles WHERE rolname = '$1'")" = "1" ]; }
esperar falla "sin contraseñas requeridas identity_app no se crea" rol_existe identity_app
esperar pasa "primera corrida" preparar
esperar pasa "segunda corrida (idempotente)" preparar
esperar pasa "identity_owner usa identity_db" puede identity_owner identity_db pw-identity
esperar pasa "identity_app usa identity_db después de repetir el script" conecta identity_app identity_db pw-identity-app
esperar pasa "social_owner usa social_db" puede social_owner social_db pw-social
esperar pasa "el administrador sigue entrando a social_db" conecta udesax_admin social_db admin
esperar pasa "messaging_owner usa messaging_db" puede messaging_owner messaging_db pw-messaging
esperar pasa "el administrador sigue entrando a messaging_db" conecta udesax_admin messaging_db admin
esperar falla "messaging_owner no se conecta a identity_db" conecta messaging_owner identity_db pw-messaging
esperar falla "messaging_owner no se conecta a social_db" conecta messaging_owner social_db pw-messaging
esperar falla "social_owner no se conecta a messaging_db" conecta social_owner messaging_db pw-social
esperar falla "identity_app no se conecta a messaging_db" conecta identity_app messaging_db pw-identity-app
esperar falla "otro rol no se conecta a messaging_db" conecta intruso messaging_db intruso
esperar falla "identity_owner no se conecta a social_db" conecta identity_owner social_db pw-identity
esperar falla "identity_app no se conecta a social_db" conecta identity_app social_db pw-identity-app
esperar falla "social_owner no se conecta a identity_db" conecta social_owner identity_db pw-social
esperar falla "otro rol no se conecta a identity_db" conecta intruso identity_db intruso
esperar falla "otro rol no se conecta a social_db" conecta intruso social_db intruso
esperar falla "contraseña incorrecta rechazada" conecta identity_owner identity_db otra
esperar falla "contraseña incorrecta de identity_app rechazada" conecta identity_app identity_db otra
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
        FROM pg_roles WHERE rolname IN ('identity_owner', 'identity_app', 'social_owner', 'messaging_owner')")" = t ]
}
configuracion_app() {
  [ "$(su -A -t -d identity_db -c "SELECT rolcanlogin AND rolconnlimit > 10
        AND NOT rolsuper AND NOT rolreplication AND NOT rolcreatedb AND NOT rolcreaterole
        AND has_database_privilege(oid, 'identity_db', 'CONNECT')
        AND NOT has_database_privilege(oid, 'identity_db', 'CREATE')
        AND NOT has_database_privilege(oid, 'identity_db', 'TEMP')
        AND NOT has_database_privilege(oid, 'social_db', 'CONNECT')
        AND NOT has_database_privilege(oid, 'messaging_db', 'CONNECT')
        FROM pg_roles WHERE rolname = 'identity_app'")" = t ]
}
# Una falla de conexión o de sintaxis no cuenta como un rechazo por privilegios.
deniega_app() {
  local salida
  if salida=$(docker exec -i -e PGPASSWORD=pw-identity-app "$CONTENEDOR" \
    psql -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -h localhost \
      -U identity_app -d identity_db -c "$1" 2>&1); then
    return 1
  fi
  [[ "$salida" == *"ERROR:  42501:"* ]]
}
crear_tabla_identity() {
  docker exec -i -e PGPASSWORD=pw-identity "$CONTENEDOR" \
    psql -X -q -v ON_ERROR_STOP=1 -h localhost -U identity_owner -d identity_db \
      -c "CREATE TABLE prueba_permisos (id int)"
}
esperar falla "identity_owner no crea bases" crear_base
esperar falla "sin contraseñas no corre" sin_contrasenas
esperar falla "los roles de los servicios no tienen privilegios de administración" es_superusuario
esperar pasa "identity_app tiene LOGIN, margen para el pool de 10 y solo CONNECT a identity_db" configuracion_app
esperar pasa "identity_app no crea bases (42501)" deniega_app "CREATE DATABASE otra_app"
esperar pasa "identity_app no crea roles (42501)" deniega_app "CREATE ROLE otro_app"
esperar pasa "identity_app no crea tablas (42501)" deniega_app "CREATE TABLE prueba_app (id int)"
esperar pasa "identity_app no crea tablas temporales (42501)" deniega_app "CREATE TEMP TABLE prueba_app (id int)"
esperar pasa "el dueño crea una tabla sin dar permisos a la aplicación" crear_tabla_identity
for operacion in "SELECT * FROM prueba_permisos" "INSERT INTO prueba_permisos VALUES (1)" \
  "UPDATE prueba_permisos SET id = 2" "DELETE FROM prueba_permisos" "TRUNCATE prueba_permisos"; do
  esperar pasa "identity_app sin permisos de tablas: $operacion (42501)" deniega_app "$operacion"
done
esperar pasa "rotación de contraseña de identity_app" preparar pw-identity-app-rotada
esperar pasa "identity_app usa la contraseña nueva" conecta identity_app identity_db pw-identity-app-rotada
esperar falla "identity_app rechaza la contraseña anterior" conecta identity_app identity_db pw-identity-app
esperar pasa "identity_owner sigue usando su contraseña" conecta identity_owner identity_db pw-identity
esperar pasa "social_owner sigue usando su contraseña" conecta social_owner social_db pw-social
esperar pasa "messaging_owner sigue usando su contraseña" conecta messaging_owner messaging_db pw-messaging

desnormalizar_app() {
  su -c "ALTER ROLE identity_app CREATEDB CREATEROLE NOLOGIN"
}
desnormalizar_app
esperar pasa "reparar atributos de identity_app al re-ejecutar tras deriva" preparar pw-identity-app-rotada
esperar pasa "identity_app recupera LOGIN, margen y pierde CREATEDB/CREATEROLE" configuracion_app

if [ "$fallas" -gt 0 ]; then echo "$fallas caso(s) fallaron."; exit 1; fi
echo "Todos los casos se comportaron como se esperaba."
