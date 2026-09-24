# Spec #68 - Continuous Deployment

Issue: tds-gx-2s2026/udesa-x#68 · Sprint 6
Sub-issues: #203 (manifests de K8s), #204 (media), #218 (infra en AWS), #219 (pipelines por repo)
Estado: borrador, falta definir el mail (ver "Pendientes")

En este documento dejamos lo que decidimos como equipo para desplegar UdeSA-X en AWS. Lo
pusimos en `udesa-x` porque el deploy toca todos los repos y no es de ninguno en particular.
Acá no hay contraseñas ni valores secretos, solo los nombres de las variables y dónde está
cada cosa.

## Qué pide la cátedra

- CD en todos los repos menos en el de la app mobile.
- Un pipeline independiente por microservicio.
- Variables de entorno y secretos fuera del código.

Seguimos la "Guía para Deployar Aplicaciones en AWS - TDS". Los servicios corren en el
cluster compartido `tds-cluster` (región us-east-2), el backoffice se sirve desde S3 +
CloudFront y los pipelines se conectan a AWS por OIDC, sin guardar access keys. Nosotros solo
tenemos permiso de lectura sobre el cluster: el namespace y el Ingress los aplica el tutor
después de revisar una PR, y el resto lo aplican los pipelines.

## Qué se despliega y dónde

| Componente | Repo | Dónde corre | Base de datos |
|---|---|---|---|
| api-gateway | `udesa-x` (carpeta `api-gateway/`) | EKS | no tiene |
| identity-service | `identity-service` | EKS | PostgreSQL en Neon |
| post-service | `post-service` | EKS | MongoDB en Atlas |
| social-service | `social-service` | EKS | PostgreSQL en Neon |
| backoffice-web | `backoffice-web` | S3 + CloudFront | no tiene |
| mobile | `udesa-x-mobile` | no se despliega | - |

Así llega una request:

```
Usuario → https://tds-group-X.tds-linar.udesa.edu.ar
            ├─ /api/*  → CloudFront → ALB → Ingress → api-gateway → identity / post / social
            └─ /*      → CloudFront → S3 (backoffice)
```

---

## Decisiones

### 1. Bases de datos: Neon y MongoDB Atlas

La cátedra no nos da bases de datos, así que usamos servicios gratuitos externos: **Neon**
para los dos Postgres (identity y social) y **MongoDB Atlas** para post.

Pensamos en correr las bases como pods dentro del cluster, pero no sabemos si hay discos
persistentes disponibles y, si no los hay, cada vez que se reinicia el pod se pierden los
datos. Además, el namespace tiene un límite de 8 pods y poca memoria. También miramos
Supabase, pero en el plan gratis solo se puede conectar por IPv6 y el cluster sale a
internet por IPv4.

**Neon**
- Proyecto `TS-udesax`, en AWS US East 2 (Ohio) como el cluster, con Postgres 18 (la misma
  versión que usamos en local).
- Una base y un usuario por servicio: `identity_db` con `identity_user` y `social_db` con
  `social_user`. Así un servicio no puede tocar la base del otro.
- Usamos la conexión directa (no la que dice `-pooler`) porque Flyway y Alembic la
  necesitan para migrar. Siempre con `sslmode=require`.
- Si la base no se usa por un rato se "duerme", y la primera request después tarda un poco
  más. No es un error del deploy.
- Neon permite volver la base a cualquier momento de las últimas 6 horas. Lo usamos si algo
  sale muy mal (ver "Qué hacer si...").

**Atlas**
- Cluster gratis M0 llamado `udesa-x-postservice`.
- Usuario propio de post con permiso `readWrite` solo sobre la base `post_service`.
- Atlas solo acepta conexiones de IPs que agreguemos a mano. Hay que agregar la IP de
  salida del cluster (la del NAT Gateway). No abrimos a todo internet (`0.0.0.0/0`).

**Cómo se conecta cada servicio** (los valores reales van como secretos de GitHub):

| Servicio | Variables |
|---|---|
| identity | `DATABASE_URL=jdbc:postgresql://<host>/identity_db?sslmode=require`, `DB_USERNAME`, `DB_PASSWORD` |
| social | `DATABASE_URL=postgresql://social_user:<pass>@<host>/social_db?sslmode=require&channel_binding=require` |
| post | `MONGODB_URI=mongodb+srv://<user>:<pass>@<host>/post_service?retryWrites=true&w=majority` |

En identity no ponemos `channel_binding` porque el driver de Java lo escribe distinto; lo
agregamos si lo probamos y anda.

### 2. Cada imagen se identifica con su commit

Cada vez que se mergea a `main`, el pipeline construye la imagen y la sube a ECR con el SHA
del commit como tag (por ejemplo `identity-service:a1b2c3`). Los repos de ECR se crean como
**Immutable**, así nadie puede pisar una imagen que ya existe.

La guía usa el tag `latest`, pero con eso no se puede saber qué commit está corriendo, y si
hacemos rollback se vuelve a bajar `latest`, que es justo la versión que falló.

Cómo funciona:
- **Deploy normal:** push a `main` → build → push de `:sha` → `kubectl apply` con ese tag →
  `kubectl rollout status`. Si los pods no quedan bien, el job falla y queda en rojo.
- **Rollback:** en GitHub, Actions → Deploy → *Run workflow* y completamos el campo `sha`
  con el último commit que andaba. No se vuelve a construir nada: se despliega la imagen que
  ya estaba en ECR.
- **Solo cambió un secreto:** se actualiza en GitHub y se corre *Run workflow* sin `sha`.
  En el pod guardamos un hash de la configuración, así que si cambia un secreto los pods se
  reinician aunque la imagen sea la misma.
- **Ver qué versión corre:**
  ```bash
  kubectl get deploy -n tds-group-X -L app.kubernetes.io/version
  ```
- En ECR configuramos que se guarden solo las últimas 15 imágenes de cada repo.

### 3. Migraciones de base de datos

Las migraciones corren solas, justo antes de que arranque cada versión nueva:
- **identity:** Flyway ya corre al arrancar la app, no hay que cambiar nada.
- **social:** un *initContainer* (un contenedor que corre antes que la app) ejecuta
  `alembic upgrade head` con la misma imagen del servicio.
- **post:** un initContainer con la imagen oficial de `mongo` corre los scripts de
  `migrations/`. Esos scripts se pueden correr varias veces sin romper nada.

Si una migración falla, la app no arranca y el pipeline queda en rojo. Como hay una sola
réplica, nunca corren dos migraciones al mismo tiempo.

No las corremos desde GitHub Actions porque Atlas solo acepta IPs conocidas, y las máquinas
de GitHub cambian de IP en cada ejecución.

**Regla para el equipo:** una migración solo puede agregar cosas (tablas, columnas,
índices). Si hay que borrar o renombrar algo, se hace en un deploy posterior, cuando ya ningún
código lo usa. Así, si hacemos rollback del código, la versión anterior sigue funcionando
con la base nueva. En un rollback las migraciones no se ejecutan, porque Alembic da error si
la base está en una versión que el código viejo no conoce.

### 4. Dónde van los archivos de Kubernetes

- Cada servicio tiene su carpeta `k8s/` en su propio repo, con `configmap.yaml`,
  `secret.template.yaml`, `deployment.yaml` y `service.yaml`. Los aplica su pipeline.
- El namespace y el Ingress van en `udesa-x/infra/k8s/`. Los aplica el tutor.
- El gateway vive en `udesa-x`, así que su pipeline solo se dispara cuando cambia algo
  dentro de `api-gateway/`.

**El Ingress expone solo el api-gateway.** identity, post y social quedan internos y el
gateway los llama por el DNS del cluster (`http://identity-service:8080`,
`http://post-service:3000`, `http://social-service:8000`). Si expusiéramos un servicio
directamente, alguien podría saltearse las rutas que permite el gateway.

El Ingress tiene que mandar el path completo (con `/api`) al gateway, como dice
`api-gateway/docs/public-routes.md`.

### 5. Secretos

Lo que se comparte entre varios repos lo cargamos **una sola vez como secreto de la
organización**, y lo que es de un solo servicio va como **secreto del repo**. Así, si
cambiamos por ejemplo `INTERNAL_API_KEY`, se cambia en un solo lugar y no hay riesgo de que
un repo quede con la clave vieja.

| Secreto | Dónde | Lo usan |
|---|---|---|
| `AWS_REGION`, `AWS_ACCOUNT_ID`, `EKS_CLUSTER_NAME`, `AWS_ROLE_ARN` | Organización | todos los repos que despliegan |
| `INTERNAL_API_KEY` | Organización | identity, post, social, gateway |
| `JWT_SECRET` | Organización | identity, gateway |
| `SMOKE_IDENTIFIER`, `SMOKE_PASSWORD` | Organización | todos los repos que despliegan |
| `DATABASE_URL`, `DB_USERNAME`, `DB_PASSWORD` | Repo | identity |
| `MAIL_USERNAME`, `MAIL_PASSWORD` | Repo | identity (falta definir, ver "Pendientes") |
| `DATABASE_URL` | Repo | social |
| `MONGODB_URI` | Repo | post |
| `CLOUDFRONT_DISTRIBUTION_ID` | Repo | backoffice |

- Los secretos de la organización se habilitan solo para los repos que los usan.
- En el repo solo está `secret.template.yaml` con `${VARIABLE}`. El pipeline lo completa con
  `envsubst` en la máquina de GitHub, y ese archivo no se imprime ni se guarda.
- Lo que no es secreto (URLs internas, puertos, CORS) va en `configmap.yaml`, dentro del repo.

### 6. Mobile

La app mobile no tiene CD. Cuando el entorno esté andando, solo hay que cambiar sus
variables `EXPO_PUBLIC_*` para que apunten a la URL pública.

### 7. Cómo verificamos que el deploy salió bien

Lo revisamos en tres niveles:

1. **Health check de cada servicio.** Kubernetes le consulta a cada servicio si está bien y,
   si no responde, no le manda tráfico.

   | Servicio | Endpoint |
   |---|---|
   | api-gateway | `/api/health` |
   | identity | `/actuator/health` |
   | social | `/health` (también revisa la base) |
   | post | `/health` (**hay que agregarlo**, y que revise la conexión a Mongo) |

2. **Cada pipeline** espera con `kubectl rollout status` a que los pods queden bien y, si
   no, falla. El del gateway además hace un `curl` a `https://tds-group-X.tds-linar.udesa.edu.ar/api/health`.

3. **Smoke tests (#186)** contra la URL pública. Los escribimos una sola vez en
   `udesa-x/.github/workflows/smoke.yml` y cada repo los llama al terminar su deploy:

   ```yaml
   smoke:
     needs: deploy
     uses: tds-gx-2s2026/udesa-x/.github/workflows/smoke.yml@main
     secrets: inherit
   ```

   Así, si un deploy rompe algo, el pipeline de ese repo queda en rojo. También se pueden
   correr a mano y una vez por día.

   Para que los otros repos puedan usar este workflow hay que habilitarlo en `udesa-x` →
   Settings → Actions → General → Access → *Accessible from repositories in the
   organization*. Los tests usan una cuenta de prueba ya verificada y sin permisos de admin.

Si los smoke tests fallan, el deploy **no** se revierte solo, porque podría revertirse por
algo que no es un error real (por ejemplo, que Neon tarde en "despertarse"). Lo revisamos y
hacemos rollback a mano si hace falta.

---

## Qué hacer si...

| Situación | Qué hacer |
|---|---|
| El pipeline falló en `rollout status` | Los pods anteriores siguen andando, así que el usuario no nota nada. Revisar con `kubectl get pods -n tds-group-X`, `kubectl describe pod <pod> -n tds-group-X` y `kubectl logs <pod> -n tds-group-X` (si falló la migración, agregar `-c <nombre del initContainer>`). Arreglar y volver a mergear. |
| El deploy pasó pero la app anda mal o fallaron los smoke tests | Rollback: Actions → Deploy → *Run workflow* con el `sha` del último commit que andaba. Después correr los smoke tests a mano. |
| Una migración rompió datos | En Postgres, restaurar el branch `production` de Neon a un momento anterior (hasta 6 horas atrás). En Mongo, escribir un script que lo corrija. |
| Queremos saber qué versión está corriendo | `kubectl get deploy -n tds-group-X -L app.kubernetes.io/version`, o mirar el último run en verde de Actions. |
| Hay que cambiar un secreto | Cambiarlo en GitHub y correr *Run workflow* sin `sha` en cada repo que lo usa. |
| Primer deploy | 1) el tutor aplica el namespace y el Ingress; 2) identity, post y social; 3) api-gateway; 4) backoffice. |

---

## Pendientes

- **Mail de identity.** Hoy manda los mails a un servidor local de prueba (`localhost:1025`).
  En el deploy necesita uno real para la verificación de cuenta y el reset de contraseña.
  Una opción es un Gmail del equipo con contraseña de aplicación (`smtp.gmail.com:587`). Lo
  tenemos que hablar con quien hizo ese flujo. También hay que poner la URL pública en
  `APP_BASE_URL` para que ande el link del mail.
- social-service no tiene Dockerfile para producción (solo `Dockerfile.test`).
- Agregar el `/health` en post-service.
- Agregar la IP del NAT Gateway del cluster en Atlas.
- Crear la cuenta de prueba para los smoke tests y cargar sus secretos.
- Habilitar en `udesa-x` que los otros repos puedan usar sus workflows.
