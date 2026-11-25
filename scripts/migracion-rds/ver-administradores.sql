-- Lista las cuentas MODERATOR y SUPERADMIN de identity_db, sin modificar nada.
-- Sirve para recuperar el acceso al backoffice cuando nadie recuerda con qué
-- email se creó el SUPERADMIN del bootstrap (#66) después de pasar a RDS (#254).
-- Lo corre .github/workflows/rds-ver-administradores.yml como udesax_admin.
\set ON_ERROR_STOP on

-- udesax_admin no hereda los permisos de identity_owner, pero puede asumir el rol
-- (GRANT ... WITH SET TRUE en preparar-bases.sql). Las tablas son de identity_owner.
SET ROLE identity_owner;

BEGIN READ ONLY;

SELECT role, email, username, status, created_at
FROM users
WHERE role IN ('SUPERADMIN', 'MODERATOR')
ORDER BY role DESC, created_at;

ROLLBACK;
