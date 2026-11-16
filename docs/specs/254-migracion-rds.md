# Spec — #254 Migrar PostgreSQL de Identity y Social de Neon a Amazon RDS

Estado: borrador, con decisiones pendientes del docente (ver §2) · Sprint 9 · Issue: tds-gx-2s2026/udesa-x#254
Depende de: tds-gx-2s2026/udesa-x#253 (credenciales separadas de Flyway y aplicación)
Alcance: transversal (identity-service, social-service). MongoDB Atlas de Post queda afuera.

Este spec es el procedimiento de la migración y la fuente de verdad para revisarla.
Vive en `udesa-x` porque toca dos servicios. Los scripts del ensayo están en
[`scripts/migracion-rds/`](../../scripts/migracion-rds/).

---

## 1. Qué cambia

Hoy las bases de Identity y Social están en Neon, un proveedor externo fuera de nuestra
cuenta de AWS ([spec #68](68-continuous-deployment.md)). Pasan a Amazon RDS dentro de la
cuenta del curso, en la misma VPC que el cluster EKS. La copia se hace con
`pg_dump`/`pg_restore` en una ventana sin escrituras. Neon no se borra: es el respaldo
para revertir.

## 1.1 Situación al 2026-10-25 y plan vigente

El proyecto TS-udesax de Neon está pausado por haber llegado al límite mensual del
plan gratuito ("Project TS-udesax is paused after reaching its monthly free plan
limit"). Identity y Social estaban en CrashLoopBackOff en producción (pods con 2 días y 17 horas
y más de 800 reinicios el 2026-10-25): Flyway y Alembic no pueden conectarse. Los datos siguen en Neon, pero no se pueden leer hasta
que la cuota se reinicie (≈ 2026-11-01) o se pague un plan.

Decisión (Ana, 2026-10-25): no volver a usar Neon y **no conservar sus datos**.
Identity y Social arrancan sobre RDS con las bases **vacías**. Flyway y Alembic crean
los esquemas, y el bootstrap del SUPERADMIN (#66) vuelve a crear el primer
administrador. Los usuarios tienen que registrarse de nuevo.

Consecuencias:

- Se apartan de la issue los criterios de copia de datos y de conservación de los
  registros de auditoría históricos. Hay que dejarlo acordado con el equipo en la
  #254, y probablemente con el docente. `copiar.sh` y `verificar.sh` quedan como
  procedimiento probado para una migración futura con datos.
- El rollback a Neon de §9 no aplica. Si RDS falla, se arregla hacia adelante.
- Las protecciones de auditoría se conservan igual: V13 crea los triggers de
  inmutabilidad sobre la base nueva.
- Los datos de Neon se pierden cuando se borre el proyecto. Hasta entonces, se
  pueden recuperar pagando un plan o esperando que se reinicie la cuota.

## 2. Decisiones

| # | Decisión | Estado |
|---|---|---|
| D1 | Motor PostgreSQL **18.3** (Neon usa 18; es la versión del curso), clase `db.t4g.micro`, 20 GB `gp3` | Propuesta |
| D2 | **Una instancia**, `tds-group-2-db`, con `identity_db` y `social_db`, dueños separados y `CONNECT` revocado a `PUBLIC`. Se eligió una para simplificar y por costo (~US$15/mes); dos instancias darían administradores y backups separados, pero el firewall y la clave de cifrado serían los mismos (§3) | Creada el 2026-10-25 |
| D3 | Reutilizar la infraestructura compartida del curso: subnet group `tds-db-subnets`, security group `tds-rds-sg`, parameter group `default.postgres18`, clave `aws/rds` | Impuesta por los permisos (§3) |
| D4 | TLS obligatorio en el servidor (`rds.force_ssl=1`, mínimo TLS 1.2) y `sslmode=verify-full` con el bundle de CA de RDS en los clientes | Propuesta |
| D5 | Las apps usan roles de mínimo privilegio; el administrador de RDS y el rol de migraciones nunca llegan a los contenedores de la app (#253). Identity usa `identity_app` y Flyway corre con `identity_owner` en el initContainer | Cubierta para Identity por #253; verificación desplegada pendiente (§7 de ese spec). Social pendiente |
| D6 | Corte con ventana de mantenimiento de **hasta 30 minutos**, con los dos servicios en 0 réplicas | Acordado en el equipo |
| D7 | Rollback = volver a apuntar los servicios a Neon, que queda intacto | Propuesta |
| D8 | En Social, `follow_request_log` se copia y se verifica como cualquier tabla, sin protección nueva de inmutabilidad. La única auditoría inmutable es `admin_audit_logs` de Identity (V13) | Acordado en el equipo |

Preguntas abiertas al docente:

1. ¿`tds-group-rds-policy` permite `rds:CreateDBInstance` con nombre `tds-group-2-*` sobre `tds-db-subnets` y `tds-rds-sg`?
2. ¿Cuántas instancias corresponden por grupo (D2)?
3. ¿Se puede usar `--manage-master-user-password` (Secrets Manager)? Si no, la contraseña del administrador se genera localmente y se guarda solo en un gestor de contraseñas.

## 3. Restricciones de la cuenta de AWS

La cuenta `172786533418` (us-east-2) es compartida por todos los grupos del curso. El
usuario `tds-group-2` recibe sus permisos del grupo IAM `tds-students-group`. Verificado
el 2026-10-25:

| Acción | Resultado |
|---|---|
| Listar RDS, EKS, KMS, subnet groups y security groups | Permitido (`ViewOnlyAccess`) |
| `ec2:CreateSecurityGroup` | Denegado |
| `rds:CreateDBParameterGroup` | Denegado |
| `kms:DescribeKey` (y por lo tanto crear claves propias) | Denegado |
| `rds:CreateDBInstance` con `--manage-master-user-password` (Secrets Manager) | Denegado |
| `rds:CreateDBInstance` con contraseña propia | Permitido. Así se creó `tds-group-2-db` el 2026-10-25 |
| Leer las políticas del grupo (`iam:GetPolicy`) | Denegado |

Consecuencias de seguridad:

- `tds-rds-sg` acepta el 5432 desde el security group del cluster, que es compartido.
  Cualquier pod del cluster, también de otros grupos, llega a la base por red. **La
  barrera real son las credenciales y los roles**, así que D5 no es opcional.
- El disco y los backups quedan cifrados con AES-256, pero con la clave administrada
  por AWS para toda la cuenta y no con una por servicio.
- No modificamos ni borramos ningún recurso sin el prefijo `tds-group-2-`.

## 4. Seguridad del destino

- Instancias privadas (`--no-publicly-accessible`), en `tds-db-subnets` (us-east-2a/2b).
- `--storage-encrypted`, `--deletion-protection`, `--backup-retention-period 7`, `--copy-tags-to-snapshot`.
- TLS: `rds.force_ssl=1` y `ssl_min_protocol_version=TLSv1.2` en `default.postgres18`.
  Java 17 y Python negocian TLS 1.3. La evidencia es `SELECT version FROM pg_stat_ssl WHERE pid = pg_backend_pid();`.
- Contraseñas con `scram-sha-256`, el default de PostgreSQL 18. Se verifica con `SHOW password_encryption;`.
- Roles de Identity (los define #253):
  - `identity_owner`: dueño de `identity_db`, del esquema `public` y de sus objetos; lo usa solo
    Flyway en el initContainer `migrate`. Sin `CREATEDB` ni `CREATEROLE`.
  - `identity_app`: conexiones de la aplicación, con `LOGIN`, límite de 30 conexiones y `CONNECT`
    solo a `identity_db`, sin `CREATEDB`, `CREATEROLE` ni `TEMP`. Lo crea el administrador de RDS
    en `preparar-bases.sql`; `identity_owner` no puede crear roles.
  - El callback `afterMigrate` de Flyway aplica los permisos de objetos: `USAGE` en `public`,
    `SELECT, INSERT, UPDATE, DELETE` sobre las tablas y `USAGE, SELECT` sobre las secuencias.
    Excepciones: `admin_audit_logs` solo `SELECT, INSERT` y `flyway_schema_history` solo `SELECT`.
    Sin DDL, `TRUNCATE`, `REFERENCES` ni `TRIGGER`.
  - `REVOKE ALL ON DATABASE identity_db FROM PUBLIC` y `REVOKE CREATE ON SCHEMA public FROM PUBLIC`.
- Social conserva `social_owner` como dueño y usuario de Alembic y de la aplicación; separar sus
  credenciales queda fuera del alcance de #253. Conserva `REVOKE ALL ON DATABASE social_db FROM PUBLIC`.
- `admin_audit_logs` conserva sus triggers de V13, que rechazan UPDATE, DELETE y TRUNCATE
  para cualquier rol. `verificar.sh` lo prueba en destino.

## 5. Aprovisionamiento

Una sola instancia, `tds-group-2-db`, con `identity_db` y `social_db` (D2). La política
no permite Secrets Manager, así que la contraseña del administrador se genera localmente
y se guarda solo en el gestor de contraseñas del equipo:

```bash
PW=$(openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | cut -c1-32)
aws rds create-db-instance --region us-east-2 \
  --db-instance-identifier tds-group-2-db \
  --engine postgres --engine-version 18.3 \
  --db-instance-class db.t4g.micro --allocated-storage 20 --storage-type gp3 \
  --storage-encrypted --deletion-protection \
  --backup-retention-period 7 --copy-tags-to-snapshot \
  --db-subnet-group-name tds-db-subnets --vpc-security-group-ids sg-0be628021e49b482e \
  --no-publicly-accessible \
  --master-username udesax_admin --master-user-password "$PW" \
  --ca-certificate-identifier rds-ca-rsa4096-g1 \
  --engine-lifecycle-support open-source-rds-extended-support-disabled \
  --db-name identity_db
```

### 5.1 Bases, roles y permisos

El usuario `tds-group-2` solo tiene permisos de lectura en el namespace: no puede
crear pods, jobs ni `exec`. Lo que corre dentro del cluster pasa por GitHub Actions,
con el mismo rol OIDC que usan los deploys.

El workflow [`rds-preparar.yml`](../../.github/workflows/rds-preparar.yml) (Actions →
RDS - preparar bases → Run workflow) corre
[`preparar-bases.sql`](../../scripts/migracion-rds/preparar-bases.sql) desde un Job
con `sslmode=verify-full`. Sus efectos:

- crea `social_db` y `messaging_db` (esta última, para los mensajes directos de #135);
- crea `identity_owner`, `social_owner` y `messaging_owner`, cada uno dueño solo de su base, sin
  superusuario, sin crear bases ni roles, y con límite de 30 conexiones;
- crea `identity_app` con `LOGIN`, sin crear bases ni roles y con límite de 30 conexiones
  (el pool usa 10); solo le da `CONNECT` a `identity_db`, sin permisos de tablas;
- revoca `CONNECT` y `TEMP` a `PUBLIC` en las dos bases: ni `identity_owner` ni
  `identity_app` pueden conectarse a `social_db`, y `social_owner` no puede conectarse a `identity_db`;
- imprime como evidencia los dueños, quién se conecta a cada base (incluido `identity_app`),
  los atributos de los tres roles, `password_encryption` y la versión de TLS.

Necesita los secrets `RDS_ADMIN_PASSWORD`, `IDENTITY_DB_PASSWORD`, `IDENTITY_APP_DB_PASSWORD`,
`SOCIAL_DB_PASSWORD` y `MESSAGING_DB_PASSWORD` en `udesa-x`. El workflow los valida y los pasa al Job mediante un Secret
temporal. Es idempotente, y también sirve para rotar las contraseñas.
`scripts/migracion-rds/test/probar-preparar.sh` lo prueba en Docker con
un administrador sin superusuario, como en RDS: aislamiento entre bases, contraseña
incorrecta rechazada, roles sin privilegios de administración e idempotencia. También verifica
que `identity_app` no cree bases, roles ni tablas y no tenga permisos de tablas antes del callback.

Identity migra con `identity_owner` y la aplicación usa `identity_app` (#253); los permisos de
objetos los aplica el callback de Flyway después de cada migración. Social sigue usando
`social_owner` para ambos papeles, y Messaging, `messaging_owner`. Nunca se usa el administrador de RDS en los pods de los servicios.

### 5.2 Conexión de los servicios

| Repo | Secret | Valor |
|---|---|---|
| identity-service | `DATABASE_URL` | `jdbc:postgresql://tds-group-2-db.cze2woweg3po.us-east-2.rds.amazonaws.com:5432/identity_db?sslmode=require` |
| identity-service | `DB_USERNAME` | `identity_app` |
| identity-service | `DB_PASSWORD` | la misma que `IDENTITY_APP_DB_PASSWORD` |
| identity-service | `DB_MIGRATION_USERNAME` | `identity_owner` |
| identity-service | `DB_MIGRATION_PASSWORD` | la misma que `IDENTITY_DB_PASSWORD` |
| social-service | `DATABASE_URL` | `postgresql://social_owner:<SOCIAL_DB_PASSWORD>@tds-group-2-db.cze2woweg3po.us-east-2.rds.amazonaws.com:5432/social_db?sslmode=require` |
| messaging-service | `DATABASE_URL` | `postgresql://messaging_owner:<MESSAGING_DB_PASSWORD>@tds-group-2-db.cze2woweg3po.us-east-2.rds.amazonaws.com:5432/messaging_db?sslmode=verify-full&sslrootcert=/app/certs/rds-us-east-2-bundle.pem` |

El Secret de Kubernetes de Identity separa `db-username`/`db-password` (aplicación) de
`db-migration-username`/`db-migration-password` (solo el initContainer `migrate`).

`sslmode=require` cifra la conexión, pero no verifica el certificado del servidor.
Pasar a `verify-full` (D4) requiere un PR en cada servicio que agregue el bundle de
CA de RDS a la imagen. Queda como siguiente paso.

Antes del deploy de Identity, cargar `IDENTITY_APP_DB_PASSWORD` en `udesa-x` y correr
`RDS - preparar bases` (§5.1).

Orden seguro de rollout para evitar caídas (si `DB_USERNAME` pasara a `identity_app` antes del merge, el código viejo correría Flyway en el proceso como `identity_app` sin permisos y fallaría):
1. Crear `identity_app` en RDS (correr `RDS - preparar bases`).
2. Cargar en Identity `DB_MIGRATION_USERNAME` (`identity_owner`) y `DB_MIGRATION_PASSWORD`; el código viejo los ignora y sigue funcionando.
3. Mergear el PR de Identity. El deploy automático frena en la validación previa porque `DB_USERNAME` todavía es igual al migrador, manteniendo el pod viejo arriba.
4. Cambiar `DB_USERNAME`/`DB_PASSWORD` a `identity_app` y disparar a mano el Deploy (`workflow_dispatch` con sha vacío): el initContainer migra como `identity_owner`, aplica permisos a `identity_app` y el contenedor de la aplicación arranca con `identity_app`.
5. Verificar los pods y la base.

El orden completo y la verificación están en §7 del
[spec #253](https://github.com/tds-gx-2s2026/identity-service/blob/main/docs/specs/253-credenciales-flyway-y-aplicacion.md).
Cada cambio en producción requiere autorización explícita.

## 6. Ensayo reproducible

Las bases son privadas, así que todo se corre desde un pod temporal en `tds-group-2`.
El LimitRange del namespace exige requests y limits entre 100m/128Mi y 500m/512Mi.

```bash
kubectl run pg-migracion -n tds-group-2 --image=postgres:18 --restart=Never \
  --overrides='{"spec":{"containers":[{"name":"pg-migracion","image":"postgres:18","command":["sleep","14400"],"resources":{"requests":{"cpu":"100m","memory":"256Mi"},"limits":{"cpu":"500m","memory":"512Mi"}}}]}}'
kubectl cp scripts/migracion-rds tds-group-2/pg-migracion:/scripts
kubectl exec -it -n tds-group-2 pg-migracion -- bash
```

Dentro del pod:

```bash
curl -fsSo /tmp/rds-ca.pem https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem
read -rs ORIGEN_URL && export ORIGEN_URL   # Neon: ...?sslmode=verify-full&sslrootcert=system
read -rs DESTINO_URL && export DESTINO_URL # RDS como <servicio>_migrator: ...?sslmode=verify-full&sslrootcert=/tmp/rds-ca.pem
bash /scripts/copiar.sh
bash /scripts/verificar.sh
```

Si `curl` no está en la imagen, el bundle se copia con `kubectl cp`. Las URLs se leen con
`read -s` para que no queden en el historial de la shell.

- `copiar.sh` solo escribe sobre un destino vacío, en una única transacción, y borra el
  dump al terminar.
- `verificar.sh` compara origen y destino y sale con error ante cualquier diferencia en:
  columnas, restricciones (y que estén validadas), índices, triggers (y que estén
  activos), funciones, extensiones, filas y checksum de cada tabla (incluidos
  `flyway_schema_history` y `alembic_version`), valores de secuencias, secuencias por
  debajo del máximo id, y rechazo de UPDATE, DELETE y TRUNCATE en `admin_audit_logs`.

Para repetir el ensayo, se recrea la base de destino vacía y se vuelve a correr. El
ensayo no frena Neon, así que los conteos pueden diferir si hubo escrituras durante la
copia. En el ensayo eso no importa; en el corte sí, y por eso se frenan las escrituras.

Los scripts se prueban localmente con `scripts/migracion-rds/test/probar-local.sh`
(Docker, dos PostgreSQL 18). La prueba confirma que una copia limpia pasa y que cada
daño (fila faltante, dato alterado, secuencia atrasada, trigger desactivado, historial
de Flyway incompleto, restricción faltante, destino con datos) hace fallar el
procedimiento por el control correspondiente.

## 7. Corte

Requisitos previos: #253 aplicado y verificado; ensayo completo en verde sobre las dos
bases; PRs de Identity y Social que agregan el bundle de CA de RDS a la imagen y aceptan
`sslmode=verify-full`, mergeados y desplegados todavía contra Neon.

1. Guardar en un gestor de contraseñas los valores actuales de `DATABASE_URL`,
   `DB_USERNAME` y `DB_PASSWORD` de los dos repos. Los GitHub Secrets no se pueden
   volver a leer, y sin esto no hay rollback.
2. Avisar al equipo e iniciar la ventana (máximo 30 minutos).
3. Frenar las escrituras: `kubectl scale deploy identity-service social-service -n tds-group-2 --replicas=0`.
   El Gateway responde 503 mientras tanto.
4. Recrear las bases de destino vacías, correr `copiar.sh` y `verificar.sh` para cada servicio.
5. Si todo está en verde, actualizar los GitHub Secrets con las URLs de RDS. En Identity,
   usar `DB_USERNAME=identity_app`, `DB_PASSWORD` igual a `IDENTITY_APP_DB_PASSWORD`,
   `DB_MIGRATION_USERNAME=identity_owner` y `DB_MIGRATION_PASSWORD` igual a `IDENTITY_DB_PASSWORD`
   (§5.2); `identity_app` ya debe existir (§5.1). Social conserva `social_owner` y su contraseña.
6. Correr Actions → Deploy → Run workflow en los dos repos.
7. Smoke/E2E (§8). Si pasa, cerrar la ventana.

## 8. Validación sobre RDS

- Smoke del entorno desplegado ([`smoke/`](../../smoke/README.md)).
- Manual o E2E: registro y login, refresh y logout (sesiones), editar perfil (escritura
  en Identity), follow, unfollow y bloqueo (Social), y una acción de admin que deje
  registro en `admin_audit_logs`.
- Con `psql` como `<servicio>_app`: `UPDATE` sobre `admin_audit_logs` rechazado; `CREATE TABLE` rechazado.
- `pg_stat_ssl` muestra TLS en las conexiones de los pods.

## 9. Rollback

Se decide durante la ventana, antes de reabrir el tráfico:

1. Volver a poner en los GitHub Secrets los valores guardados en el paso 1 de §7.
2. Redesplegar los dos servicios. Neon tiene exactamente los datos del momento en que se
   frenaron las escrituras.

Si el tráfico ya se reabrió sobre RDS, volver a Neon pierde las escrituras posteriores.
En ese caso se prefiere arreglar hacia adelante sobre RDS. Si aun así hay que volver,
primero se copian a Neon los cambios posteriores con el mismo procedimiento, en sentido
inverso.

Neon se conserva al menos hasta el cierre del sprint siguiente. La issue no exige borrarlo.

## 10. Criterios de aceptación y evidencia

| Criterio | Evidencia |
|---|---|
| Motor, versión, capacidad y conectividad definidos; conexiones con red y TLS acordados | §2, §4 y §5; salida de `describe-db-instances` y de `pg_stat_ssl` desde los pods |
| Ensayo reproducible de copia y restauración con controles de integridad | §6; salida de `verificar.sh` en el ensayo y en el corte; `probar-local.sh` en verde |
| Registros y protecciones de inmutabilidad de auditoría conservados | `verificar.sh`: checksum de `admin_audit_logs`, triggers activos, UPDATE, DELETE y TRUNCATE rechazados |
| Cuentas de aplicación con mínimo privilegio | §4 y #253; prueba con `psql` como `<servicio>_app` (§8) |
| Procedimiento de escrituras y reversión | §7 y §9 |
| Configuración y despliegues por revisión, con secretos fuera del repo | PRs de Identity y Social; valores solo en GitHub Secrets |
| Smoke/E2E sobre RDS | §8, con el resultado del run de smoke y las pruebas manuales |
| Evidencia y reversión documentadas | Este spec, completado con fecha, salidas y resultado del corte |

## 11. PRs

1. `udesa-x`: este spec y `scripts/migracion-rds/`.
2. `identity-service`: bundle de CA de RDS y `sslmode=verify-full`; separación de credenciales (#253).
3. `social-service`: lo mismo para Alembic y la app.
4. `udesa-x`: actualizar `arquitectura.md`, `datos.md` y el spec #68 (Neon pasa a RDS), con la evidencia del corte.
