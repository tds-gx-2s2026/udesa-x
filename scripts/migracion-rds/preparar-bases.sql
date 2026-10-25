-- Prepara la instancia RDS para Identity y Social. Se corre como el usuario
-- administrador de RDS, conectado a identity_db (la base inicial de la instancia).
-- Es idempotente: correrlo de nuevo solo vuelve a fijar contraseñas y permisos.
--
-- Cada servicio tiene un rol dueño de su base y de nada más. Ese rol no es
-- superusuario, no crea bases ni roles, y no puede conectarse a la base del otro
-- servicio. La separación entre migraciones y aplicación dentro de cada base es
-- la de udesa-x#253; mientras tanto el dueño cumple los dos papeles.
--
-- Las contraseñas llegan por variables de entorno para no quedar en la línea de comandos:
--   IDENTITY_DB_PASSWORD, SOCIAL_DB_PASSWORD

\set ON_ERROR_STOP on
\getenv identity_pw IDENTITY_DB_PASSWORD
\getenv social_pw SOCIAL_DB_PASSWORD

SELECT :'identity_pw' <> '' AND :'social_pw' <> '' AS contrasenas_presentes \gset
\if :contrasenas_presentes
\else
  \echo 'Faltan IDENTITY_DB_PASSWORD o SOCIAL_DB_PASSWORD.'
  \quit 1
\endif

SELECT 'CREATE ROLE identity_owner' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'identity_owner') \gexec
SELECT 'CREATE ROLE social_owner' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'social_owner') \gexec

-- Sin SUPERUSER ni REPLICATION por defecto (en RDS el administrador no puede
-- ni nombrarlos); la consulta de evidencia del final lo confirma.
ALTER ROLE identity_owner WITH LOGIN NOCREATEDB NOCREATEROLE
    CONNECTION LIMIT 30 PASSWORD :'identity_pw';
ALTER ROLE social_owner WITH LOGIN NOCREATEDB NOCREATEROLE
    CONNECTION LIMIT 30 PASSWORD :'social_pw';

-- Para ceder la propiedad de una base, el administrador tiene que poder actuar
-- como el nuevo dueño (PostgreSQL 16+). Sin INHERIT: no recibe sus permisos por defecto.
GRANT identity_owner TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
GRANT social_owner TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;

SELECT 'CREATE DATABASE social_db' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'social_db') \gexec

ALTER DATABASE identity_db OWNER TO identity_owner;
ALTER DATABASE social_db OWNER TO social_owner;

-- Nadie más puede conectarse ni crear objetos temporales. El administrador
-- conserva CONNECT para operar (ensayos, verificación, este mismo script).
-- Se hace como el dueño: un REVOKE de quien no es dueño no revoca nada, solo avisa.
SET ROLE identity_owner;
REVOKE ALL ON DATABASE identity_db FROM PUBLIC;
GRANT CONNECT ON DATABASE identity_db TO SESSION_USER;
SET ROLE social_owner;
REVOKE ALL ON DATABASE social_db FROM PUBLIC;
GRANT CONNECT ON DATABASE social_db TO SESSION_USER;
RESET ROLE;

-- Evidencia: dueños, quién puede conectarse a cada base y la conexión actual.
SELECT datname AS base, pg_get_userbyid(datdba) AS dueno,
       has_database_privilege('identity_owner', datname, 'CONNECT') AS identity_conecta,
       has_database_privilege('social_owner', datname, 'CONNECT') AS social_conecta
FROM pg_database WHERE datname IN ('identity_db', 'social_db') ORDER BY 1;

SELECT rolname AS rol, rolsuper AS superusuario, rolcreatedb AS crea_bases,
       rolcreaterole AS crea_roles, rolconnlimit AS limite_conexiones
FROM pg_roles WHERE rolname IN ('identity_owner', 'social_owner') ORDER BY 1;

SELECT current_setting('password_encryption') AS password_encryption,
       (SELECT version FROM pg_stat_ssl WHERE pid = pg_backend_pid()) AS tls;
