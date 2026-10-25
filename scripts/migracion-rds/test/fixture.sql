-- Base de origen para el ensayo local. Reproduce lo que importa de Identity y
-- Social: UUID e IDENTITY, una secuencia serial, claves foráneas, el historial
-- de Flyway y de Alembic, y una tabla de auditoría con triggers de inmutabilidad
-- como admin_audit_logs (Identity V13).

CREATE TABLE users (
    id UUID PRIMARY KEY,
    username VARCHAR(50) NOT NULL UNIQUE,
    display_name VARCHAR(100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE auth_sessions (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users (id),
    revoked_at TIMESTAMPTZ
);

CREATE TABLE follow_request_log (
    id SERIAL PRIMARY KEY,
    follower_id UUID NOT NULL REFERENCES users (id),
    followed_id UUID NOT NULL REFERENCES users (id),
    CHECK (follower_id <> followed_id)
);

CREATE TABLE admin_audit_logs (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    actor_id UUID NOT NULL,
    action VARCHAR(64) NOT NULL,
    detail TEXT
);

CREATE FUNCTION reject_admin_audit_log_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Los logs de auditoría son inmutables';
END;
$$;

CREATE TRIGGER admin_audit_logs_reject_update_delete
    BEFORE UPDATE OR DELETE ON admin_audit_logs
    FOR EACH ROW EXECUTE FUNCTION reject_admin_audit_log_mutation();

CREATE TRIGGER admin_audit_logs_reject_truncate
    BEFORE TRUNCATE ON admin_audit_logs
    FOR EACH STATEMENT EXECUTE FUNCTION reject_admin_audit_log_mutation();

CREATE TABLE flyway_schema_history (
    installed_rank INT PRIMARY KEY,
    version VARCHAR(50),
    description VARCHAR(200) NOT NULL,
    checksum INT,
    success BOOLEAN NOT NULL
);

CREATE TABLE alembic_version (
    version_num VARCHAR(32) PRIMARY KEY
);

INSERT INTO users (id, username, display_name, created_at) VALUES
    ('00000000-0000-0000-0000-000000000001', 'ana', 'Ana Ñandú', '2026-09-01 12:00:00.123456+00'),
    ('00000000-0000-0000-0000-000000000002', 'fran', 'Fran 🚀', '2026-09-02 08:30:00+00'),
    ('00000000-0000-0000-0000-000000000003', 'martin', NULL, '2026-09-03 23:59:59+00');

INSERT INTO auth_sessions (id, user_id, revoked_at) VALUES
    ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', NULL),
    ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000002', '2026-10-01 10:00:00+00');

INSERT INTO follow_request_log (follower_id, followed_id) VALUES
    ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002'),
    ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000003'),
    ('00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001');

INSERT INTO admin_audit_logs (actor_id, action, detail) VALUES
    ('00000000-0000-0000-0000-000000000001', 'USER_SUSPENDED', 'motivo: spam'),
    ('00000000-0000-0000-0000-000000000001', 'USER_REACTIVATED', NULL);

INSERT INTO flyway_schema_history VALUES
    (1, '1', 'create identity schema', 123456, TRUE),
    (2, '13', 'create admin audit logs', -98765, TRUE);

INSERT INTO alembic_version VALUES ('7c3a9d5e1b84');
