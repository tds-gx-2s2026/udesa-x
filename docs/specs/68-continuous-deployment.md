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

**Dónde está implementado cada parte.**

| Parte | Dónde |
|---|---|
| Namespace, Ingress y ServiceAccount | `udesa-x/k8s/` (#212), aplicados por el tutor |
| Manifests de cada servicio | `k8s/` de cada repo (`udesa-x/api-gateway/k8s/` para el gateway), PRs de #203 |
| Pipelines de deploy | `.github/workflows/` de cada repo, PRs de #219 |
| Recursos de AWS | consola de AWS (#218) |

Los mecanismos descritos en §3.2 y §3.3 (imagen por SHA, etiqueta de versión, rollback sin
migraciones) viven en los pipelines de #219. Los manifests del repositorio no cambian.

## 2. Arquitectura de despliegue

| Componente | Repositorio | Destino | Persistencia |
|---|---|---|---|
| api-gateway | `udesa-x` (`api-gateway/`) | EKS | - |
| identity-service | `identity-service` | EKS | PostgreSQL (Neon) |
| post-service | `post-service` | EKS | MongoDB (Atlas) e imágenes en S3 |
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
el cluster: los recursos de `udesa-x/k8s/` los aplica el tutor a partir de una PR revisada, y
los recursos de cada servicio los aplica su pipeline.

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

**Decisión.** Cada versión se publica en ECR con el tag del SHA del commit y el cluster corre
exactamente esa imagen. Los manifests del repositorio usan `:latest` con
`imagePullPolicy: Always`, como la guía; el pipeline reemplaza esa imagen por `:<sha>` en una
copia temporal del `deployment.yaml` antes de aplicarla.

**Alternativas evaluadas.**
- *Desplegar `:latest` con `rollout restart`* (la guía). No permite identificar qué commit
  corre ni volver atrás de forma confiable: un rollback volvería a descargar `latest`. Además
  `:latest` cambia de contenido en cada deploy.
- *Escribir el SHA en los manifests del repositorio.* Obligaría a modificar el repositorio en
  cada deploy. Al completarlo en una copia, los manifests quedan iguales a los de la guía.
- *Revertir con `kubectl rollout undo`.* El grupo no tiene permisos de escritura sobre el
  cluster; todo cambio pasa por el pipeline.

**Funcionamiento.** El pipeline genera la copia del Deployment con `yq`:
- todas las imágenes (contenedor principal e initContainers) pasan a `:<sha>`;
- se agrega la etiqueta `app.kubernetes.io/version: <sha>` al Deployment y a los pods;
- se agrega la anotación `checksum/config` con el hash del ConfigMap y del Secret
  completados, de modo que un cambio de configuración reinicia el pod aunque la imagen no
  cambie;
- en un rollback se eliminan los initContainers (§3.3).

Como cada SHA cambia la especificación del pod, Kubernetes lo recrea sin necesidad de
`rollout restart`.

- *Despliegue:* un push a `main` construye la imagen y la publica como `:<sha>`. Si esa
  imagen ya existe en ECR (por ejemplo al re-ejecutar el mismo commit), no se reconstruye.
- *Rollback:* el workflow acepta una ejecución manual con el parámetro `sha`. No se construye
  una imagen nueva: se verifica que exista en ECR, se hace checkout de ese commit y se aplica
  esa versión.
- *Versión desplegada:* consultable con permisos de lectura y en el resumen de cada ejecución
  del workflow:
  ```bash
  kubectl get deploy -n tds-group-2 -L app.kubernetes.io/version
  ```
- Los repositorios de ECR son *mutables* (necesario mientras exista `:latest` en ECR) y
  tienen una regla de ciclo de vida que conserva las últimas 15 imágenes. El pipeline nunca
  vuelve a publicar un tag de SHA existente.

**Disponibilidad durante el deploy.** Los Deployments tienen una réplica y estrategia
`Recreate`: el pod anterior se elimina antes de crear el nuevo. Cada deploy implica una
interrupción breve del servicio y, si el pod nuevo no queda listo, el servicio queda sin pods
hasta corregir o hacer rollback (§5).

### 3.3. Migraciones de base de datos

**Estado por servicio.**
- identity: Flyway se ejecuta al iniciar la aplicación. Ignora por defecto las migraciones
  que el código no conoce, por lo que un rollback no requiere nada adicional.
- social: un initContainer (`migrate`) con la misma imagen del servicio ejecuta
  `alembic upgrade head` antes de que arranque la aplicación.
- post: los manifests actuales **no** ejecutan los scripts de `migrations/` (creación de
  índices, incluido el de búsqueda). Queda pendiente (§6).

Si una migración falla, el pod no arranca y el pipeline falla. Con una sola réplica y
estrategia `Recreate` no hay ejecuciones concurrentes.

**Alternativa evaluada.** Ejecutarlas desde GitHub Actions no es viable porque Atlas solo
acepta direcciones IP conocidas y los runners de GitHub cambian de IP en cada ejecución.

**Rollback.** Al desplegar un `sha` anterior, el pipeline elimina los initContainers de la
copia del Deployment, de modo que no se ejecuta `alembic upgrade head` con código que no
conoce la revisión actual de la base.

**Regla de compatibilidad.** Una migración solo agrega elementos (tablas, columnas, índices).
Las eliminaciones y los renombres se realizan en un despliegue posterior, cuando ningún código
desplegado los utiliza. De este modo, la versión anterior del código sigue funcionando con el
esquema nuevo y el rollback no requiere revertir la base.

### 3.4. Manifests de Kubernetes y exposición

**Decisión.**
- Cada servicio mantiene su carpeta `k8s/` en su propio repositorio (`configmap.yaml`,
  `secret.template.yaml`, `deployment.yaml`, `service.yaml`), aplicada por su pipeline.
- `udesa-x/k8s/` contiene el namespace (con ResourceQuota y LimitRange), el Ingress y la
  ServiceAccount `tds-group-2-s3-sa`. Ningún pipeline los aplica: requieren permisos de
  administración y los aplica el tutor tras revisar la PR.
- El pipeline del gateway se dispara solo ante cambios en `api-gateway/`.

**Alternativa evaluada.** Centralizar todos los manifests en `udesa-x` acoplaría los
pipelines entre repositorios, en contra del requisito de pipelines independientes.

**Exposición.** El Ingress expone únicamente el api-gateway. identity, post y social son
servicios `ClusterIP` internos a los que el gateway accede por el DNS del cluster. Exponer un
servicio directamente permitiría eludir la lista de rutas permitidas del gateway. El Ingress
reenvía el path completo (con `/api`), como establece `api-gateway/docs/public-routes.md`, y
configura el health check del balanceador en `/api/health`.

**ServiceAccount e IRSA.** identity y post usan `tds-group-2-s3-sa`, asociada al rol de AWS
`tds-group-2-s3-role` (con permisos sobre el bucket `tds-group-2-assets`), para guardar
imágenes en S3 sin credenciales estáticas (#204). Si la ServiceAccount no existiera, los pods
no se crearían; si faltara el rol, los pods arrancarían igual y solo fallaría la subida de
imágenes.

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
| `DATABASE_URL`, `DB_USERNAME`, `DB_PASSWORD`, `MAIL_PASSWORD` | identity |
| `DATABASE_URL` | social |
| `MONGODB_URI` | post |
| `CLOUDFRONT_DISTRIBUTION_ID` | backoffice |
| `SMOKE_IDENTIFIER`, `SMOKE_PASSWORD` | repositorios que despliegan (pendiente, #186) |

- Las claves compartidas se generan con `openssl rand -hex 32`.
- En los repositorios solo existe `secret.template.yaml` con variables `${...}`. El pipeline
  lo completa con `envsubst` en el runner; el archivo resultante no se imprime ni se conserva.
- La configuración no sensible (URLs internas, CORS, servidor de correo, bucket de media) se
  versiona en `configmap.yaml`.
- Para rotar un secreto se actualiza en cada repositorio de la tabla y se re-ejecuta su
  pipeline; el cambio de hash de configuración reinicia el pod.

### 3.6. Correo transaccional

**Decisión.** identity envía los correos de verificación de cuenta y de restablecimiento de
contraseña a través de una cuenta de Gmail del equipo, por SMTP (`smtp.gmail.com:587` con
STARTTLS). La autenticación usa una contraseña de aplicación de Google, nunca la contraseña de
la cuenta.

**Motivación.** En desarrollo identity usa un servidor SMTP local de prueba que no existe en el
entorno desplegado. Como el registro envía el correo dentro de la misma operación que crea el
usuario, sin un servidor real ningún registro podría completarse.

**Alternativas evaluadas.** Proveedores transaccionales que requieren verificar un dominio
propio (el grupo no administra el dominio de la universidad) y servicios gratuitos con cuenta
adicional, que no aportan ventajas a esta escala.

**Configuración.** Servidor, puerto, autenticación, STARTTLS y usuario en el ConfigMap;
`MAIL_PASSWORD` en el Secret. `APP_BASE_URL` apunta a la URL pública del gateway
(`/api/identity`) para que el enlace del correo funcione. El indicador de correo está excluido
del health check, de modo que una falla de Gmail no saca al pod del Service.

### 3.7. Aplicación mobile

La aplicación mobile queda fuera del despliegue continuo, según el requisito de la cátedra.
Una vez disponible el entorno, solo se actualizan sus variables `EXPO_PUBLIC_*` para apuntar
a la URL pública.

### 3.8. Verificación del despliegue

La verificación se organiza en tres niveles:

1. **Probes de Kubernetes**, definidas en cada `deployment.yaml`:

   | Servicio | startup | readiness | liveness |
   |---|---|---|---|
   | api-gateway | TCP | `/api/health` | `/api/health` |
   | identity | TCP | `/actuator/health` | TCP |
   | post | TCP | `/health` (verifica MongoDB) | TCP |
   | social | TCP | `/health` (verifica PostgreSQL) | TCP |

   La liveness es TCP donde el health consulta la base, para no reiniciar el pod en bucle si
   la base externa no responde.
2. **Pipeline:** `kubectl rollout status` con timeout hace fallar el job si el pod nuevo no
   queda listo; en ese caso se imprimen los logs del pod (y del initContainer en social). El
   pipeline del gateway verifica además `/api/health` en la URL pública, y el del backoffice
   que la URL pública sirva el `version.txt` del commit.
3. **Smoke tests (#186)** contra la URL pública. La invocación desde cada pipeline está
   preparada y se habilita cuando se integre #186.

Un fallo de los smoke tests deja el pipeline en rojo pero no revierte automáticamente, para
evitar rollbacks por falsos positivos (por ejemplo, la latencia inicial de Neon).

---

## 4. Implementación

### 4.1. Recursos en AWS (#218)

Todos los recursos se crearon en us-east-2 con el prefijo `tds-group-2`:

| Recurso | Configuración |
|---|---|
| ECR | Repositorios `tds-group-2/api-gateway`, `identity-service`, `post-service` y `social-service`, mutables, cifrado AES-256 y regla de ciclo de vida de 15 imágenes |
| S3 (frontend) | Bucket `tds-group-2-frontend`, de uso exclusivo del backoffice, con acceso público bloqueado; solo CloudFront puede leerlo. El pipeline sincroniza con `--delete`, por lo que no debe guardarse otro contenido en él |
| S3 (media) | Bucket `tds-group-2-assets` para imágenes de identity (`identity/`) y post (`posts/`), accedido por IRSA (#204) |
| IAM policy de deploy | `tds-group-2-deploy-policy`: push a los repositorios ECR del grupo, escritura en el bucket del frontend, invalidación de la distribución CloudFront del grupo y `eks:DescribeCluster` |
| IAM role de deploy | `GitHubActions-tds-group-2-Deploy`, asumible por OIDC solo desde la organización de GitHub del proyecto y la rama `main`, con el permissions boundary de la cátedra |
| IAM role de media | `tds-group-2-s3-role`, asociado a la ServiceAccount `tds-group-2-s3-sa` |
| EKS access entry | El rol de deploy con `AmazonEKSEditPolicy` limitada al namespace `tds-group-2`. Sin este entry el pipeline se autentica en AWS pero el cluster lo rechaza (`the server has asked for the client to provide credentials`) |
| CloudFront | Distribución con dos orígenes: el bucket del frontend (con Origin Access Control) y el ALB compartido (HTTPS). El comportamiento `/api/*` va al ALB sin caché (`CachingDisabled`, `AllViewer`); el comportamiento por defecto va a S3 |
| CloudFront Function | `tds-group-2-spa-rewrite`, asociada solo al comportamiento por defecto, que reescribe a `/index.html` las rutas sin extensión del backoffice |
| Route 53 | Registro A (alias) `tds-group-2.tds-linar.udesa.edu.ar` hacia la distribución, con el certificado wildcard de la cátedra |

**Relación de confianza del rol de deploy.** GitHub envía el `sub` del token OIDC con los IDs
numéricos de la organización y del repositorio
(`repo:<org>@<id-org>/<repo>@<id-repo>:ref:refs/heads/main`). La condición del rol acepta ese
formato y el formato sin IDs, ambos restringidos a `refs/heads/main`. Con solo
`repo:<org>/*`, AWS rechaza la autenticación (`Not authorized to perform
sts:AssumeRoleWithWebIdentity`).

El acceso a la consola se realiza con el usuario IAM del grupo y MFA obligatorio.

### 4.2. Kubernetes (#203)

- `udesa-x/k8s/`: namespace `tds-group-2` con su ResourceQuota y LimitRange (valores de la
  guía), Ingress del grupo en el ALB compartido y ServiceAccount `tds-group-2-s3-sa`. Aplicados
  por el tutor.
- `k8s/` de cada servicio: un Deployment de una réplica con estrategia `Recreate`, Service
  `ClusterIP`, ConfigMap y plantilla del Secret. Las probes están detalladas en §3.8.

### 4.3. Pipelines (#219)

Cada repositorio tiene su propio workflow de despliegue. Los servicios en EKS comparten la
misma estructura:

1. Autenticación en AWS por OIDC y login a ECR.
2. Build y push de `:<sha>` si no existe (en rollback, verificación de que exista).
3. Completado del Secret con `envsubst` y generación de la copia del Deployment con `yq`
   (§3.2).
4. `kubectl apply` de ConfigMap, Secret, Deployment y Service.
5. `kubectl rollout status` con timeout; si falla, impresión de los logs.
6. Resumen de la ejecución con la versión desplegada y si fue rollback.

| Componente | Workflow | Particularidades |
|---|---|---|
| api-gateway | `udesa-x/.github/workflows/api-gateway-deploy.yml` | Se dispara solo ante cambios en `api-gateway/`. Verifica `/api/health` en la URL pública |
| identity-service | `.github/workflows/deploy.yml` | Flyway migra al arrancar; timeout de rollout de 5 minutos por el arranque de la JVM |
| post-service | `.github/workflows/deploy.yml` | Build del target `runtime` del Dockerfile |
| social-service | `.github/workflows/deploy.yml` | Imprime también los logs del initContainer `migrate` |
| backoffice-web | `.github/workflows/deploy.yml` | Tests, build con la URL pública del gateway, `aws s3 sync --delete` e invalidación de CloudFront. Los assets con hash se cachean de forma permanente e `index.html` sin caché. Publica `version.txt` con el commit y verifica que la URL pública lo sirva. El rollback reconstruye el commit indicado |

**Primer despliegue verificado** contra la URL pública, con los cinco componentes desplegados
por sus pipelines:

| Verificación | Resultado |
|---|---|
| `/login` | 200, sirve el backoffice; `/version.txt` coincide con el commit desplegado |
| `/api/health` | 200 `{"status":"ok","service":"api-gateway"}` |
| `/api/no-existe` | 404 `{"error":"Route not exposed by API Gateway"}`, respuesta del gateway en JSON |
| `POST /api/identity/auth/login` con credenciales inválidas | 401, respondido por identity a través del gateway |
| `GET /api/posts/feed` sin token | 401 |

---

## 5. Procedimientos operativos

| Situación | Procedimiento |
|---|---|
| El pipeline falla en `rollout status` | Con `Recreate` y una réplica, el pod anterior ya fue eliminado: **el servicio queda sin pods**. Revisar los logs que imprime el pipeline (o, con permisos de lectura, `kubectl get pods`, `kubectl describe pod <pod>` y `kubectl logs <pod>` en `tds-group-2`, con `-c migrate` si falló la migración de social). Si la causa no se corrige de inmediato, hacer rollback al último `sha` estable. |
| El despliegue termina pero la aplicación falla | Rollback: ejecución manual del workflow con el `sha` del último commit estable y posterior ejecución de los smoke tests. |
| Una migración daña datos | PostgreSQL: restauración point-in-time del branch en Neon (ventana de 6 horas). MongoDB: script correctivo idempotente. |
| Consultar la versión desplegada | `kubectl get deploy -n tds-group-2 -L app.kubernetes.io/version`, o el resumen del último run exitoso en GitHub Actions. En el backoffice, `/version.txt`. |
| Rotar un secreto | Actualizarlo en cada repositorio que lo usa y re-ejecutar su pipeline sin `sha`. |
| Primer despliegue | 1) aplicación de `udesa-x/k8s/` por el tutor; 2) manifests de cada servicio; 3) pipelines de identity, post y social; 4) pipeline del gateway. El backoffice es independiente. |

---

## 6. Pendientes

- **Migraciones de post:** los manifests no ejecutan `migrations/`. Agregar un initContainer
  (por ejemplo con la imagen oficial de `mongo` y los scripts montados desde un ConfigMap) o
  definir otro mecanismo; mientras tanto, los índices deben crearse manualmente.
- **Disponibilidad durante el deploy:** con `Recreate` y una réplica hay una interrupción en
  cada despliegue. Evaluar `RollingUpdate` en los servicios sin migraciones (gateway, post),
  dentro de la cuota del namespace.
- **Media de identity:** el adaptador S3 de identity (#46) está pendiente; hasta integrarlo,
  identity guarda las imágenes en el filesystem del pod y se pierden al reiniciarse.
- Cuenta de prueba, secretos y activación de los smoke tests en cada pipeline (#186).
- Actualizar las variables `EXPO_PUBLIC_*` de la aplicación mobile a la URL pública.
- Los workflows de despliegue corren en paralelo con el CI y no dependen de su resultado.
