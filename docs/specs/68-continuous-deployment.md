# Continuous Deployment de UdeSA-X

Issue: tds-gx-2s2026/udesa-x#68 · Sprint 6
Sub-issues: #203 (manifests de Kubernetes), #204 (media), #218 (infraestructura AWS),
#219 (pipelines por repositorio)

## 1. Objetivo y alcance

Este documento describe el modelo de despliegue continuo de UdeSA-X: las decisiones tomadas,
las alternativas evaluadas y la forma en que se implementó cada parte. Se ubica en `udesa-x`
porque el despliegue involucra a todos los repositorios del sistema.

El documento no contiene credenciales ni identificadores de la infraestructura. Los valores
sensibles (contraseñas, cadenas de conexión, identificadores de cuenta y de recursos) se
guardan exclusivamente como secretos de GitHub y en las consolas de cada proveedor.

Requisitos de la cátedra:

- Despliegue continuo en todos los repositorios, excepto el de la aplicación mobile.
- Un pipeline independiente por microservicio.
- Variables de entorno y secretos gestionados fuera del código.

La implementación sigue la "Guía para Deployar Aplicaciones en AWS - TDS", con las
diferencias que se justifican en cada sección.

## 2. Arquitectura de despliegue

| Componente | Repositorio | Destino | Persistencia |
|---|---|---|---|
| api-gateway | `udesa-x` (`api-gateway/`) | EKS | - |
| identity-service | `identity-service` | EKS | PostgreSQL (Neon) |
| post-service | `post-service` | EKS | MongoDB (Atlas) |
| social-service | `social-service` | EKS | PostgreSQL (Neon) |
| backoffice-web | `backoffice-web` | S3 + CloudFront | - |
| mobile | `udesa-x-mobile` | fuera del alcance del CD | - |

Flujo de una request:

```
Cliente → https://tds-group-2.tds-linar.udesa.edu.ar
            ├─ /api/*  → CloudFront → ALB compartido → Ingress → api-gateway → identity / post / social
            └─ /*      → CloudFront → S3 (backoffice)
```

La cátedra provee el cluster EKS `tds-cluster` (región us-east-2), la red, el balanceador
compartido, los certificados y la zona DNS. Cada grupo tiene permisos de solo lectura sobre
el cluster: el namespace y el Ingress los aplica el tutor a partir de una PR revisada, y el
resto de los recursos de Kubernetes los aplican los pipelines del grupo.

---

## 3. Decisiones

### 3.1. Bases de datos administradas externas

**Decisión.** Los dos PostgreSQL (identity y social) se alojan en **Neon** y el MongoDB
(post) en **MongoDB Atlas**, ambos en sus planes gratuitos.

**Alternativas evaluadas.**
- *Bases dentro del cluster.* No hay garantía de volúmenes persistentes disponibles para el
  grupo; sin ellos, los datos se pierden en cada reinicio del pod. Además, la cuota del
  namespace (8 pods, 512 MiB por contenedor) resulta insuficiente para tres motores de base
  de datos junto a los servicios.
- *Supabase.* En el plan gratuito la conexión directa es solo IPv6, mientras que el tráfico
  de salida del cluster es IPv4.

**Configuración.**
- Neon: un proyecto en AWS us-east-2 (misma región que el cluster), con PostgreSQL 18 (la
  versión usada en desarrollo). Se crea una base y un rol propietario por servicio, de modo
  que ningún servicio pueda acceder a los datos de otro. Se usa el endpoint directo (no el
  *pooler*), requerido por Flyway y Alembic, siempre con TLS (`sslmode=require`).
- Atlas: un cluster M0 con un usuario de base de datos con permiso `readWrite` restringido a
  la base `post_service`. La lista de acceso por IP incluye únicamente la IP pública de
  salida del cluster (NAT Gateway); no se habilita el acceso desde cualquier dirección.
- Neon suspende el cómputo tras un período sin uso, por lo que la primera request posterior
  tiene mayor latencia. Además, permite restaurar la base a cualquier momento de las últimas
  6 horas, lo que se usa como mecanismo de recuperación ante fallas de datos.

Formato de las variables de conexión (los valores se guardan como secretos):

| Servicio | Variables |
|---|---|
| identity | `DATABASE_URL` (`jdbc:postgresql://<host>/identity_db?sslmode=require`), `DB_USERNAME`, `DB_PASSWORD` |
| social | `DATABASE_URL` (`postgresql://<usuario>:<contraseña>@<host>/social_db?sslmode=require&channel_binding=require`) |
| post | `MONGODB_URI` (`mongodb+srv://<usuario>:<contraseña>@<host>/post_service?retryWrites=true&w=majority`) |

En identity no se incluye `channel_binding` porque el driver JDBC usa otra sintaxis para ese
parámetro; se incorporará una vez verificado.

### 3.2. Versionado de imágenes por commit y rollback

**Decisión.** Cada imagen se publica en ECR con un único tag, el SHA del commit, y los
repositorios de ECR son **inmutables**. El Deployment referencia ese tag.

**Alternativa evaluada.** La guía utiliza el tag `latest`. Con ese esquema no es posible
identificar qué commit está desplegado, y un rollback vuelve a descargar `latest`, es decir,
la versión que falló. Tampoco es posible revertir manualmente con `kubectl`, porque el grupo
no tiene permisos de escritura sobre el cluster.

**Funcionamiento.**
- *Despliegue:* un push a `main` construye la imagen, la publica como `:<sha>`, aplica los
  manifests con ese tag y espera `kubectl rollout status`. Si los pods no quedan listos, el
  job falla.
- *Rollback:* el workflow acepta una ejecución manual con el parámetro `sha`. En ese caso no
  se construye una imagen nueva: se hace checkout de ese commit y se redespliega la imagen
  existente en ECR.
- *Cambio de configuración:* el pod lleva una anotación con el hash del ConfigMap y del
  Secret, de modo que un cambio de configuración provoca el reinicio de los pods aunque la
  imagen no cambie.
- *Versión desplegada:* cada Deployment tiene la etiqueta `app.kubernetes.io/version` con el
  SHA, consultable con permisos de lectura:
  ```bash
  kubectl get deploy -n tds-group-2 -L app.kubernetes.io/version
  ```
- Cada repositorio de ECR tiene una regla de ciclo de vida que conserva las últimas 15
  imágenes.

### 3.3. Migraciones de base de datos

**Decisión.** Las migraciones se ejecutan dentro del cluster, inmediatamente antes de que
arranque cada nueva versión:
- identity: Flyway se ejecuta al iniciar la aplicación (comportamiento existente).
- social: un *initContainer* con la misma imagen del servicio ejecuta `alembic upgrade head`.
- post: un *initContainer* con la imagen oficial de `mongo` ejecuta los scripts de
  `migrations/`, que son idempotentes.

Si una migración falla, el pod no arranca y el pipeline falla. Con una sola réplica y
estrategia `Recreate` no hay ejecuciones concurrentes.

**Alternativa evaluada.** Ejecutarlas desde GitHub Actions no es viable porque Atlas solo
acepta direcciones IP conocidas y los runners de GitHub cambian de IP en cada ejecución.

**Regla de compatibilidad.** Una migración solo agrega elementos (tablas, columnas, índices).
Las eliminaciones y los renombres se realizan en un despliegue posterior, cuando ningún código
desplegado los utiliza. De este modo, la versión anterior del código sigue funcionando con el
esquema nuevo y el rollback no requiere revertir la base. En un rollback los initContainers
no ejecutan migraciones (`RUN_MIGRATIONS=false`), ya que Alembic falla si la base se encuentra
en una revisión que el código anterior no conoce.

### 3.4. Manifests de Kubernetes y exposición

**Decisión.**
- Cada servicio mantiene su carpeta `k8s/` en su propio repositorio (`configmap.yaml`,
  `secret.template.yaml`, `deployment.yaml`, `service.yaml`), aplicada por su pipeline.
- El namespace y el Ingress se ubican en `udesa-x/infra/k8s/` y los aplica el tutor.
- El pipeline del gateway se dispara solo ante cambios en `api-gateway/`.

**Alternativa evaluada.** Centralizar todos los manifests en `udesa-x` acoplaría los
pipelines entre repositorios, en contra del requisito de pipelines independientes.

**Exposición.** El Ingress expone únicamente el api-gateway. identity, post y social son
servicios `ClusterIP` internos a los que el gateway accede por el DNS del cluster. Exponer un
servicio directamente permitiría eludir la lista de rutas permitidas del gateway. El Ingress
reenvía el path completo (con `/api`), como establece `api-gateway/docs/public-routes.md`, y
configura el health check del balanceador en `/api/health`, ya que el gateway responde 404 en
`/`.

### 3.5. Secretos y configuración

**Decisión.** Cada repositorio tiene sus propios secretos de GitHub Actions. Los valores
compartidos (por ejemplo `INTERNAL_API_KEY`) se cargan con el mismo valor en cada
repositorio que los usa.

**Alternativa evaluada.** Se consideraron los secretos de organización para cargar una sola
vez los valores compartidos, pero en el plan gratuito de GitHub solo están disponibles para
repositorios públicos.

| Secreto | Repositorios |
|---|---|
| `AWS_REGION`, `AWS_ACCOUNT_ID`, `AWS_ROLE_ARN` | udesa-x, identity, post, social, backoffice |
| `EKS_CLUSTER_NAME` | udesa-x, identity, post, social |
| `INTERNAL_API_KEY` (valor compartido) | udesa-x, identity, post, social |
| `JWT_SECRET` (valor compartido) | udesa-x, identity |
| `DATABASE_URL`, `DB_USERNAME`, `DB_PASSWORD` | identity |
| `MAIL_USERNAME`, `MAIL_PASSWORD` | identity |
| `DATABASE_URL` | social |
| `MONGODB_URI` | post |
| `CLOUDFRONT_DISTRIBUTION_ID` | backoffice |
| `SMOKE_IDENTIFIER`, `SMOKE_PASSWORD` | repositorios que despliegan (pendiente, #186) |

- Las claves compartidas se generan con `openssl rand -hex 32`.
- En los repositorios solo existe `secret.template.yaml` con variables `${...}`. El pipeline
  lo completa con `envsubst` en el runner; el archivo resultante no se imprime ni se conserva.
- La configuración no sensible (URLs internas, puertos, CORS) se versiona en
  `configmap.yaml`.
- Para rotar un secreto se actualiza en cada repositorio de la tabla y se re-ejecuta su
  pipeline.

### 3.6. Correo transaccional

**Decisión.** identity envía los correos de verificación de cuenta y de restablecimiento de
contraseña a través de una cuenta de Gmail del equipo, por SMTP (`smtp.gmail.com:587` con
STARTTLS). La autenticación usa una contraseña de aplicación de Google, nunca la contraseña de
la cuenta, y se guarda como secreto.

**Motivación.** En desarrollo identity usa un servidor SMTP local de prueba que no existe en el
entorno desplegado. Como el registro envía el correo dentro de la misma operación que crea el
usuario, sin un servidor real ningún registro podría completarse.

**Alternativas evaluadas.** Proveedores transaccionales que requieren verificar un dominio
propio (el grupo no administra el dominio de la universidad) y servicios gratuitos con cuenta
adicional, que no aportan ventajas a esta escala.

**Configuración.** `MAIL_HOST`, `MAIL_PORT`, `MAIL_SMTP_AUTH` y `MAIL_STARTTLS` en el
ConfigMap; `MAIL_USERNAME` y `MAIL_PASSWORD` en el Secret. `APP_BASE_URL` apunta a la URL
pública del gateway (`/api/identity`) para que el enlace del correo funcione. El health check
de identity no depende del servidor de correo, de modo que una falla de Gmail no deja al
servicio fuera de servicio.

### 3.7. Aplicación mobile

La aplicación mobile queda fuera del despliegue continuo, según el requisito de la cátedra.
Una vez disponible el entorno, solo se actualizan sus variables `EXPO_PUBLIC_*` para apuntar
a la URL pública.

### 3.8. Verificación del despliegue

La verificación se organiza en tres niveles:

1. **Probes de Kubernetes** por servicio: `/api/health` (gateway),
   `/actuator/health/liveness` y `/actuator/health/readiness` (identity), `/health` en social
   (verifica Postgres) y `/health` en post (verifica la conexión a MongoDB; incorporado para el
   despliegue con TDD).
2. **Pipeline:** `kubectl rollout status` con timeout hace fallar el job si los pods no
   quedan listos. El pipeline del gateway verifica además `/api/health` en la URL pública.
3. **Smoke tests (#186)** contra la URL pública, definidos una vez como *reusable workflow*
   en `udesa-x` e invocados por cada pipeline al terminar su despliegue. También pueden
   ejecutarse manualmente y de forma programada.

Un fallo de los smoke tests deja el pipeline en rojo pero no revierte automáticamente, para
evitar rollbacks por falsos positivos (por ejemplo, la latencia inicial de Neon).

---

## 4. Implementación

### 4.1. Recursos en AWS (#218)

Todos los recursos se crearon en us-east-2 con el prefijo `tds-group-2`:

| Recurso | Configuración |
|---|---|
| ECR | Repositorios `tds-group-2/api-gateway`, `identity-service`, `post-service` y `social-service`, con tags inmutables, cifrado AES-256 y regla de ciclo de vida de 15 imágenes |
| S3 | Bucket `tds-group-2-frontend`, con acceso público bloqueado; solo CloudFront puede leerlo |
| IAM policy | `tds-group-2-deploy-policy`: push a los repositorios ECR del grupo, escritura en el bucket, invalidación de la distribución CloudFront del grupo y `eks:DescribeCluster` |
| IAM role | `GitHubActions-tds-group-2-Deploy`, asumible por OIDC solo desde la organización de GitHub del proyecto y la rama `main`, con el permissions boundary de la cátedra |
| EKS access entry | El rol anterior con `AmazonEKSEditPolicy` limitada al namespace `tds-group-2` |
| CloudFront | Distribución con dos orígenes: el bucket S3 (con Origin Access Control) y el ALB compartido (HTTPS). El comportamiento `/api/*` va al ALB sin caché (`CachingDisabled`, `AllViewer`); el comportamiento por defecto va a S3 |
| CloudFront Function | `tds-group-2-spa-rewrite`, asociada solo al comportamiento por defecto, que reescribe a `/index.html` las rutas sin extensión del backoffice |
| Route 53 | Registro A (alias) `tds-group-2.tds-linar.udesa.edu.ar` hacia la distribución, con el certificado wildcard de la cátedra |

El acceso a la consola se realiza con el usuario IAM del grupo y MFA obligatorio.

### 4.2. Kubernetes (#203)

`infra/k8s/namespace.yaml` define el namespace con su ResourceQuota y LimitRange (valores de
la guía). `infra/k8s/ingress.yaml` define la regla del grupo en el ALB compartido. Ambos se
aplican por el tutor tras revisar la PR.

### 4.3. Pipelines (#219)

Cada repositorio tiene su propio workflow de despliegue. Los servicios en EKS comparten la
misma estructura: autenticación en AWS por OIDC, build y push de la imagen (salvo en
rollback), completado de las plantillas, `kubectl apply`, `kubectl rollout status` y, si
falla, impresión de los logs del pod. La invocación de los smoke tests se habilitará cuando
exista #186.

| Componente | Workflow | Particularidades |
|---|---|---|
| api-gateway | `udesa-x/.github/workflows/api-gateway-deploy.yml` | Se dispara solo ante cambios en `api-gateway/`. Estrategia `RollingUpdate` (sin estado ni migraciones). Verifica `/api/health` en la URL pública |
| identity-service | `.github/workflows/deploy.yml` | Flyway migra al arrancar. Hasta 3 minutos de margen de arranque (JVM con límite de 512 MiB y `MaxRAMPercentage=75`) |
| post-service | `.github/workflows/deploy.yml` | initContainer con la imagen oficial de `mongo`, obtenida del mirror público de ECR para evitar el límite de descargas de Docker Hub (la salida del cluster usa una IP compartida por todos los grupos). Los scripts de `migrations/` se envían al pod como ConfigMap |
| social-service | `.github/workflows/deploy.yml` | Se incorporó un `Dockerfile` productivo (uvicorn, usuario sin privilegios). initContainer con la misma imagen que ejecuta `alembic upgrade head`; verificado localmente contra PostgreSQL 18 |
| backoffice-web | `.github/workflows/deploy.yml` | Tests, build con la URL pública del gateway, `aws s3 sync` e invalidación de CloudFront. Los assets con hash se cachean de forma permanente e `index.html` sin caché. Publica `version.txt` con el commit y verifica que la URL pública lo sirva. El rollback reconstruye el commit indicado |

**Media.** identity y post guardan las imágenes subidas en el filesystem del pod, montado como
volumen temporal (`emptyDir`). Las imágenes se pierden al reiniciarse el pod; la persistencia
fuera del pod corresponde a #204.

---

## 5. Procedimientos operativos

| Situación | Procedimiento |
|---|---|
| El pipeline falla en `rollout status` | Los pods anteriores siguen sirviendo tráfico. Diagnóstico con permisos de lectura: `kubectl get pods`, `kubectl describe pod <pod>` y `kubectl logs <pod>` (con `-c <initContainer>` si falló una migración), en el namespace `tds-group-2`. Se corrige y se vuelve a integrar. |
| El despliegue termina pero la aplicación falla | Rollback: ejecución manual del workflow con el `sha` del último commit estable y posterior ejecución de los smoke tests. |
| Una migración daña datos | PostgreSQL: restauración point-in-time del branch en Neon (ventana de 6 horas). MongoDB: script correctivo idempotente. |
| Consultar la versión desplegada | `kubectl get deploy -n tds-group-2 -L app.kubernetes.io/version`, o el último run exitoso en GitHub Actions. |
| Rotar un secreto | Actualizarlo en cada repositorio que lo usa y re-ejecutar su pipeline sin `sha`. |
| Primer despliegue | 1) aplicación del namespace y el Ingress; 2) identity, post y social; 3) api-gateway; 4) backoffice. |

---

## 6. Pendientes

- Aplicación del namespace y el Ingress por el tutor, requisito para el primer despliegue en
  EKS.
- Persistencia de media fuera del filesystem de los pods (#204).
- Cuenta de prueba y secretos para los smoke tests (#186).
- Verificar que el plan gratuito de GitHub permita compartir workflows entre repositorios
  privados; en caso contrario, cada repositorio incluirá su propia copia del workflow de
  smoke tests.
- Actualizar las variables `EXPO_PUBLIC_*` de la aplicación mobile a la URL pública.
- En social-service, `requirements.txt` incluye dependencias de testing que también se instalan
  en la imagen productiva; separarlas requiere ajustar el CI.
- Los workflows de despliegue corren en paralelo con el CI y no dependen de su resultado.
