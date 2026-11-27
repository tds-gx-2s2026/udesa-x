# Arquitectura y despliegue

UdeSA-X tiene dos clientes: la app mobile para estudiantes y el backoffice web para administradores. Los dos hablan con un API Gateway, que reparte los pedidos entre seis servicios de backend. Cada servicio es dueño de sus datos ([ADR 0001](adr/0001-tres-servicios-por-dominio.md), [ADR 0002](adr/0002-una-base-por-servicio.md)).

Todo corre en AWS, en el cluster EKS que comparte la materia. Las bases relacionales están en RDS y las de documentos en MongoDB Atlas.

## Contexto

Quién usa el sistema y con qué servicios externos habla (nivel 1 del modelo C4).

```mermaid
flowchart LR
    E([Estudiante]) -- "app mobile" --> X[UdeSA-X]
    A([Administrador]) -- "backoffice web" --> X
    X --> BR[Amazon Bedrock<br/>embeddings y asistente]
    X --> FCM[Firebase Cloud Messaging<br/>push]
    X --> SMTP[Gmail SMTP<br/>mails de cuenta y feedback]
    X --> ATL[(MongoDB Atlas)]
    X -.-> GR[Grafana Cloud<br/>métricas, logs y trazas]
```

## Contenedores

Las piezas que desplegamos y cómo se llaman entre sí (nivel 2).

```mermaid
flowchart LR
    APP[App mobile<br/>React Native] --> GW
    BO[Backoffice<br/>React] --> GW
    subgraph EKS ["EKS · namespace tds-group-2"]
        GW[API Gateway<br/>Node, Express]
        RD[(Redis<br/>cuotas del asistente)]
        ID[identity-service<br/>Java, Spring Boot]
        SO[social-service<br/>FastAPI]
        ME[messaging-service<br/>FastAPI, WebSocket]
        PO[post-service<br/>NestJS]
        AI[ai-service<br/>Node]
        NO[notification-service<br/>FastAPI]
    end
    GW --> RD
    GW --> ID & SO & ME & PO & NO
    GW -- "SSE" --> AI
    AI --> PO
    SO -. "outbox" .-> NO
    ME -. "outbox" .-> NO
    PO -. "outbox" .-> NO
    ID --> RDS[(RDS PostgreSQL<br/>identity_db · social_db<br/>messaging_db)]
    SO --> RDS
    ME --> RDS
    ID --> S3[(S3<br/>imágenes y videos)]
    PO --> S3
    PO --> ATL[(MongoDB Atlas<br/>post_service<br/>notification_db)]
    NO --> ATL
    PO --> BR[Bedrock<br/>Cohere Embed, Claude Haiku]
    AI --> BR
    NO --> FCM[FCM<br/>push]
```

Las flechas punteadas son entregas asíncronas. Las llamadas a identity para validar tokens y leer perfiles no están dibujadas, para que se lea el diagrama: las detalla la tabla de [llamadas entre servicios](#llamadas-entre-servicios).

| Componente | Repo | Stack | Base | Puerto |
|---|---|---|---|---|
| App mobile | `udesa-x-mobile` | React Native, Expo | — | — |
| Backoffice | `backoffice-web` | React, Vite | — | — |
| API Gateway | `udesa-x` (`api-gateway/`) | Node, Express | Redis para las cuotas del asistente | 8088 |
| identity-service | `identity-service` | Java 17, Spring Boot | PostgreSQL en RDS | 8080 |
| post-service | `post-service` | Node 24, NestJS | MongoDB Atlas | 3000 |
| social-service | `social-service` | Python 3.11, FastAPI | PostgreSQL en RDS | 8000 |
| notification-service | `notification-service` | Python 3.11, FastAPI | MongoDB Atlas | 8000 |
| messaging-service | `messaging-service` | Python 3.11, FastAPI | PostgreSQL en RDS | 8000 |
| ai-service | `ai-service` | Node 24, TypeScript | No tiene | 3000 |

## Cómo llega un request

Todo entra por un solo dominio: `https://tds-group-2.tds-linar.udesa.edu.ar`.

```mermaid
flowchart LR
    U[App mobile / navegador] --> R53[Route 53]
    R53 --> CF[CloudFront]
    CF -- "resto de las rutas" --> S3F[(S3<br/>backoffice)]
    CF -- "/api/*" --> ALB[ALB compartido]
    ALB --> ING[Ingress /api]
    ING --> GW[API Gateway]
```

| Pieza | Rol |
|---|---|
| Route 53 | Resuelve el dominio a la distribución de CloudFront |
| CloudFront | Sirve el backoffice desde el bucket `tds-group-2-frontend`, con caché. Lo que empieza con `/api/` lo manda al ALB, sin caché |
| ALB | Balanceador de capa 7: termina HTTPS y decide por host y path. Lo comparten todos los grupos |
| Ingress | Las reglas del grupo dentro del ALB (`k8s/ingress.yaml`): solo `/api`, hacia el Gateway |
| API Gateway | Ruteo por prefijo, autenticación y autorización, rate limiting, CORS, timeouts y cuotas del asistente ([ADR 0003](adr/0003-gateway-unica-entrada-y-sesion-en-cada-request.md)) |
| Services de Kubernetes | Un nombre DNS estable por servicio, que reparte entre sus pods |

El Gateway valida el token y la sesión, y reenvía según el prefijo. Una ruta que no está en su lista (`api-gateway/src/routes.ts`) no existe para afuera, y las `/internal` nunca se publican.

| Prefijo | Servicio | Detalle |
|---|---|---|
| `/api/identity` | identity | Registro, login, recuperación de contraseña y fotos de perfil sin sesión. El resto pide sesión, y las rutas de administración, además, rol |
| `/api/posts`, `/api/profiles` | post | Con sesión, salvo leer imágenes y videos |
| `/api/social` | social | Con sesión; las denuncias del backoffice piden rol de moderador |
| `/api/notifications`, `/api/devices` | notification | Centro de notificaciones, preferencias y registro del dispositivo para push |
| `/api/conversations`, `/api/ws/messages` | messaging | Los mensajes se mandan por REST y llegan en vivo por WebSocket ([ADR 0008](adr/0008-mensajes-directos-en-servicio-propio-con-websockets.md)) |
| `/api/ai/assistant`, `/api/posts/semantic-search` | ai, post | Con sesión y cuota diaria. El asistente responde por SSE ([ADR 0012](adr/0012-agente-explorar-de-lectura-y-limites.md)) |

La app usa una sola URL base, la del Gateway (`EXPO_PUBLIC_GATEWAY_URL`). Ningún cliente llama directo a un servicio.

## Llamadas entre servicios

### Síncronas

Por HTTP, con el nombre del Service (`http://identity-service:8080`). Las rutas `/internal` piden API key. Cuando el resultado depende de quién mira, se reenvía el token del usuario ([ADR 0004](adr/0004-llamadas-internas-por-http-con-api-key.md)).

| Quién llama | A quién | Para qué |
|---|---|---|
| Gateway | identity | Estado de la sesión, en cada request autenticado |
| post, social, notification, messaging, ai | identity | Validar el token del usuario |
| post, social, messaging | identity | Con API key: perfiles y privacidad. post además resuelve las menciones, y social avisa cuando una cuenta pasa a revisión por denuncias |
| post | social | Con el token del usuario: autores del feed general y del feed de una lista, y el perfil social. Con API key: la relación entre dos cuentas |
| notification | social | Si el destinatario silenció al autor, antes de mandar un push |
| messaging | social | Follows y bloqueos, para saber quién le puede escribir a quién |
| identity | social, post, messaging | La baja de cuenta ([ADR 0005](adr/0005-baja-de-cuenta-con-reconciliacion.md)). A social también: bloqueados y follows pendientes cuando una cuenta pasa a pública. A social y post: contadores del backoffice |
| ai | post | Búsqueda semántica, búsqueda por texto y respuestas de un hilo, siempre con el token del usuario |

### Asíncronas

Las notificaciones salen con un outbox ([ADR 0007](adr/0007-notificaciones-en-servicio-propio-con-outbox.md)). El servicio que produce el evento lo guarda en su base en la misma operación que el cambio, y un proceso lo entrega a notification-service cada 5 segundos, con reintentos. Si notification está caído, el evento espera; no se pierde.

| Productor | Dónde lo guarda | Eventos |
|---|---|---|
| post | colección `notificationOutbox` | me gusta, respuesta, repost, cita y mención |
| social | tabla `notification_outbox` | nuevo seguidor |
| messaging | tabla `push_outbox` | mensaje nuevo para alguien desconectado (solo push, no va al centro) |

Los embeddings de los posts para «Para vos» y la búsqueda semántica los genera un job de post-service. Cada 60 segundos busca posts pendientes, los manda en lotes a Cohere Embed en Bedrock y guarda el vector en el mismo post. En el [ADR 0011](adr/0011-embeddings-por-sqs-con-irsa.md) decidimos pasar ese trabajo a una cola SQS; la integración está en un PR y todavía no entró a `main`.

## Qué es compartido y qué es del grupo

| Compartido con la materia | Propio del grupo `tds-group-2` |
|---|---|
| Cuenta de AWS y región `us-east-2` | Namespace `tds-group-2`, con su quota (`k8s/namespace.yaml`) |
| Cluster EKS | Deployments, Services, ConfigMaps y Secrets de cada servicio |
| ALB, compartido con `group.name: tds-shared` | Ingress `tds-group-2-ingress` |
| Zona DNS `tds-linar.udesa.edu.ar` y certificado | Registro `tds-group-2` en Route 53 y la distribución de CloudFront |
| Permissions boundary `tds-group-boundary` | Repos de ECR `tds-group-2/<servicio>` |
| | Instancia RDS `tds-group-2-db`, con una base por servicio |
| | Buckets `tds-group-2-frontend` (backoffice) y `tds-group-2-assets` (imágenes y videos) |
| | Perfiles de inferencia de Bedrock para embeddings y para el asistente |
| | Role de GitHub Actions (OIDC) y ServiceAccounts con role de AWS (IRSA): `tds-group-2-s3-sa` para identity y post, `ai-service-sa` para ai ([ADR 0006](adr/0006-media-en-s3-con-irsa.md)) |

MongoDB Atlas está fuera de AWS y lo comparten post y notification. Si filtra por IP, tiene que aceptar la IP de salida del cluster, que es la del NAT Gateway.

## Cómo se despliega

Cada servicio y el backoffice tienen un workflow de CI, que corre en cada PR y push a `main`, y uno de deploy, que corre cuando el CI de un push a `main` termina bien. Desde noviembre corren en runners propios del equipo, porque se agotaron los minutos gratis de Actions ([runner/README.md](../runner/README.md)).

```mermaid
flowchart LR
    P[push a main] --> CI[CI<br/>lint, tests, cobertura]
    CI -- "verde" --> D[Deploy]
    D --> OIDC[Role de AWS<br/>por OIDC]
    OIDC --> B[Imagen con tag = SHA]
    B --> ECR[(ECR)]
    ECR --> K[kubectl apply<br/>ConfigMap, Secret,<br/>Deployment, Service]
    K --> RS[Espera el rollout]
```

- Servicios y Gateway: la imagen lleva el SHA del commit. Si el servicio necesita credenciales, su Secret se arma en el deploy desde los GitHub Secrets, con su `secret.template.yaml`. No hay access keys de AWS guardadas: GitHub entra por OIDC y los pods por IRSA.
- Cada Deployment tiene una réplica y estrategia `Recreate`. Las migraciones (Flyway en identity, Alembic en social y messaging) corren en un init container antes de la app.
- Rollback: se corre el deploy a mano con el SHA anterior.
- Backoffice: build con la URL pública del Gateway, `dist/` al bucket, invalidación de CloudFront.
- Redis del asistente: deploy manual desde `main`, sin disco ([ADR 0013](adr/0013-cuotas-del-asistente-en-redis-persistente.md)).
- App mobile: solo CI, no tiene deploy automático.
- Smoke tests ([smoke/README.md](../smoke/README.md)): todos los días a las 12 UTC y a mano, contra el entorno desplegado.

## Observabilidad

Los siete servicios desplegados (Gateway, identity, post, social, notification, messaging y ai-service) mandan métricas, logs y trazas por OTLP a Grafana Cloud ([ADR 0009](adr/0009-observabilidad-en-grafana-cloud.md)). Un request se sigue de punta a punta: del log de un error se salta a su traza y se ve en qué servicio falló. El dashboard y cómo se validó en EKS están en [observabilidad-grafana-cloud.md](observabilidad-grafana-cloud.md) y en la [evidencia de #290](evidence/290-eks-2026-11-13/README.md).

En messaging, el handshake del WebSocket cuenta como un request más y se suman dos métricas propias: conexiones abiertas y despachos del outbox de push.

Langfuse guarda las llamadas a modelos. De post-service, los embeddings, sin el texto de los posts ([#294](https://github.com/tds-gx-2s2026/post-service/blob/main/docs/specs/294-langfuse.md)). De ai-service, cada consulta al asistente como un trace: las llamadas al modelo con sus tokens, costo y versión del prompt, las tools, y en Verificar cada worker con sus búsquedas web. Las preguntas y respuestas llegan con emails y @usuarios enmascarados. Cada consulta recibe el score `citas_validas` y una muestra del 10% pasa por un juez que puntúa la `fidelidad` del resumen a sus fuentes ([observabilidad de ai-service](https://github.com/tds-gx-2s2026/ai-service/blob/main/docs/observabilidad.md)). El trace de Langfuse tiene el mismo ID que en Grafana.

El dashboard tiene una fila para el asistente: consultas, costo estimado, p95, tokens, 429 de Bedrock, tools por consulta, veredictos y scores. Las alertas de costo, errores y citas inválidas están en [observabilidad/alertas.md](observabilidad/alertas.md).

## Atributos de calidad

| Atributo | Cómo lo cubrimos | Qué falta o qué cuesta |
|---|---|---|
| Seguridad | Una sola entrada pública. El Gateway valida token, sesión y rol, y si no puede verificar, rechaza (503). Cada servicio vuelve a validar. Las rutas internas no se publican y piden credencial. Ni el pipeline ni los pods tienen access keys de AWS. El asistente solo lee, con los permisos del usuario que pregunta | El Gateway tiene la clave de firma del JWT ([ADR 0003](adr/0003-gateway-unica-entrada-y-sesion-en-cada-request.md)) |
| Disponibilidad | Probes en cada Deployment. Las notificaciones pasan por outbox, así que una caída de notification no pierde eventos | Una réplica por servicio y `Recreate`: en cada deploy el servicio no responde hasta que el pod nuevo está listo. Si identity se cae, no anda nada que pida sesión |
| Rendimiento | Feed paginado por cursor, con los perfiles de una página en un solo request. Benchmark del feed ([#190](https://github.com/tds-gx-2s2026/post-service/blob/main/benchmarks/results/issue-190-mongodb-8.0.29-macos-arm64.md)) | Las pruebas de carga con datos en volumen están pendientes ([#314](https://github.com/tds-gx-2s2026/udesa-x/issues/314)) |
| Escalabilidad | Los servicios REST no guardan estado en el pod, así que admiten más réplicas. Las cuotas del asistente ya están en Redis, no en memoria | Tres cosas atan a una réplica: el rate limit general del Gateway, que está en memoria; las conexiones WebSocket de messaging, que también ([ADR 0008](adr/0008-mensajes-directos-en-servicio-propio-con-websockets.md)); y el job de embeddings de post |
| Protección ante abuso | Rate limit por IP en el Gateway (300 requests cada 15 minutos, con un cupo aparte para leer imágenes y videos). 20 consultas por día al asistente por usuario. 50 solicitudes de follow por hora | |
| Testeabilidad | Cada repo corta el CI si la cobertura baja del 85% (en la app, 80% en branches). Los tests de integración corren contra PostgreSQL y MongoDB reales en contenedores. El asistente tiene evals propias | |
| Observabilidad | Métricas, logs y trazas en Grafana Cloud, con dashboard | Faltan messaging y ai-service |
