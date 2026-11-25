# UdeSA-X API Gateway

Punto de entrada público y delgado para Identity, Post, Social y Notification. Vive dentro de `udesa-x` por recomendación del tutor, pero se construye, prueba y ejecuta como un componente independiente.

## Responsabilidades

- Exponer bajo `/api/*` únicamente la allowlist de [rutas públicas](docs/public-routes.md).
- Reescribir los prefijos públicos antes de enviar la solicitud al servicio dueño.
- Preservar `Authorization`, `Content-Type`, `Accept` y el cuerpo de la solicitud.
- Descartar headers privilegiados provistos por el cliente (`X-Internal-Api-Key`, `X-Forwarded-*`, `X-Served-By`).
- Aplicar CORS configurable, rate limiting por IP y timeout de upstream.
- Responder `GET /api/health` sin depender de los backends.

El Gateway **no autoriza reglas de negocio**. Identity, Post, Social y Notification continúan autenticando y autorizando cada operación. La allowlist reduce la superficie publicada, pero no protege un backend que también sea accesible directamente.

## Estado de Sprint 6

Este cambio cubre ruteo de #202: prefijo obligatorio `/api`, búsqueda de usuarios, login administrativo y contrato de rutas. JWT y consulta de estado se implementan según el contrato enlazado abajo. Está desplegado en el cluster desde el Sprint 7 (udesa-x#219). Los backends conservan su propia validación del token.

Ejemplos: `/api/identity/auth/login`, `/api/identity/users/search`, `/api/posts/feed` y `/api/social/follows/:userId`. Las rutas anteriores sin `/api` responden 404. `/api/health` sigue disponible para probes. El Ingress debe enviar el path completo, sin quitar `/api`.

La migración es incompatible con las URLs anteriores: coordinar clientes y emisión de media antes del despliegue. Véase [migración coordinada](docs/public-routes.md#migración-coordinada).

## Desarrollo

```bash
cp .env.example .env
npm install
npm run dev
```

Validación:

```bash
npm run lint
npm run build
npm run test:unit         # unit tests + gate de cobertura del 85%
npm run test:integration  # proxy real contra upstreams HTTP locales
docker build -t udesa-x-api-gateway .
```

Los tests están separados en dos carpetas:

- `test/unit/`: rutas, configuración, la app con proxies y autenticador falsos, y `auth.ts` con `fetch` simulado. No abren conexiones a ningún upstream. El 85% de cobertura se mide sólo sobre estos tests.
- `test/integration/`: el `http-proxy-middleware` real reenviando a servidores HTTP en `127.0.0.1` que hacen de Identity, Post y Social, y el flujo JWT + consulta de estado contra un Identity de prueba.

En CI, `quality` corre lint, build y `test:unit`; el job `integration` corre `test:integration` después, como en los otros backends.

Con los tres servicios ejecutándose localmente en sus puertos habituales, también puede iniciarse el Gateway mediante:

```bash
docker compose up --build
```

El compose usa `host.docker.internal` para alcanzar esos procesos sin acoplar sus repositorios ni sus bases de datos al Gateway.

## Configuración

| Variable | Default | Uso |
|---|---|---|
| `PORT` | `8088` | Puerto HTTP del Gateway. |
| `IDENTITY_SERVICE_URL` | `http://identity-service:8080` | Origen privado de Identity. |
| `POST_SERVICE_URL` | `http://post-service:3000` | Origen privado de Post. |
| `SOCIAL_SERVICE_URL` | `http://social-service:8000` | Origen privado de Social. |
| `NOTIFICATION_SERVICE_URL` | `http://notification-service:8000` | Origen privado de Notification. |
| `MESSAGING_SERVICE_URL` | `http://messaging-service:8000` | Origen privado de Messaging. |
| `CORS_ORIGINS` | vacío | Lista CSV de orígenes web permitidos. Las apps nativas no dependen de CORS. |
| `RATE_LIMIT_WINDOW_MS` | `900000` | Ventana del límite global. |
| `RATE_LIMIT_MAX` | `300` | Solicitudes máximas por IP y ventana. |
| `MEDIA_RATE_LIMIT_MAX` | `1000` | Cuota separada, por IP y ventana, para `GET` de media (`/api/identity/media/**`, `/api/posts/media/*`). |
| `UPSTREAM_TIMEOUT_MS` | `30000` | Timeout de inactividad del socket hacia el servicio; si vence antes de que el servicio responda, el Gateway contesta 502. No es un plazo total ni garantiza que una escritura fallida no se haya persistido. |
| `HTTP_REQUEST_TIMEOUT_MS` | `900000` | Plazo total para recibir un request (`server.requestTimeout` de Node, que por defecto es 5 minutos). Son 15 minutos para que entre la subida de un video de hasta 512 MiB desde un celular ([#34](../docs/specs/34-post-con-video.md)). Un valor inválido impide arrancar. |
| `TRUST_PROXY_HOPS` | `0` | Cantidad de proxies confiables entre cliente y Gateway; 0 para acceso directo. |

El Gateway se despliega en EKS (`tds-group-2`) con los manifiestos de [`api-gateway/k8s/`](k8s/); el Ingress que lo expone bajo `/api` vive en [`k8s/`](../k8s/).

En el cluster el tráfico llega por CloudFront y después por el ALB (dos proxies), así que el deploy usa `TRUST_PROXY_HOPS=2` y el Gateway solo es accesible a través de esa cadena. Todas las rutas de acceso deben tener la misma cantidad de saltos; el balanceador debe administrar `X-Forwarded-For`. El Gateway usa esa IP para la cuota antes de eliminar los headers de forwarding al enviar al backend.

Los preflights CORS y OPTIONS inválidos consumen cuota. `GET /api/health` y `OPTIONS /api/health` quedan exentos. Las lecturas de media usan su propia cuota (`MEDIA_RATE_LIMIT_MAX`): una página del feed carga muchas imágenes y, con la cuota general, agotaría el límite de la API para todos los clientes detrás de la misma IP. Las subidas de media siguen en la cuota general. Al agotar cualquiera de las dos cuotas el Gateway responde `429` con `{"error":"Too many requests, please try again later"}` y los headers `RateLimit`, `RateLimit-Policy` y `Retry-After`.

**URLs de media:** identity y post emiten URLs públicas con los prefijos documentados en [el contrato](docs/public-routes.md#urls-de-media). El prefijo se configura por entorno con `MEDIA_PUBLIC_PREFIX`.

El [inventario de autenticación interna](docs/internal-auth-inventory.md) es el relevamiento de #192 del 21/09. La [propuesta JWT del Sprint 6](docs/sprint-6-auth-proposal.md) queda como antecedente; la decisión que se tomó está en el [ADR 0003](../docs/adr/0003-gateway-unica-entrada-y-sesion-en-cada-request.md).

## JWT y sesiones (#202/#192)

Configurar `JWT_SECRET` (misma cadena UTF-8 que Identity, mínimo 32 bytes), `INTERNAL_API_KEY` e `IDENTITY_STATE_TIMEOUT_MS` (default 2000). El arranque falla sin claves; no hay bypass por entorno. Gateway verifica firma, expiración y claims con jose y consulta estado en cada request, sin caché ni reintentos.

[Contrato y orden de despliegue](docs/session-state-contract.md): integrar Identity primero; hasta entonces las rutas protegidas dan 503. Se conserva validación Bearer en los servicios. 401 significa JWT/sesión inválida; 403 rol actual no permitido; 503 imposibilidad de validar estado, incluso credencial interna rechazada. Login administrativo es anónimo y autoriza las credenciales en Identity. Las rutas de gestión administrativa (`/api/identity/admin/...`) están en `routes.ts` y en [rutas públicas](docs/public-routes.md), cada una con los roles que admite.

## Observabilidad (#287)

Soporte optativo de OpenTelemetry (`NodeSDK`) y Pino como en Clase 9: métricas, logs JSON en stdout/OTLP y trazas HTTP del Gateway, consulta a Identity y proxy. Deshabilitado por defecto; exportación OTLP directa por HTTPS al configurar el stack de Grafana Cloud. Muestreo inicial 100% aprobado tras revisar Clase 9, colas acotadas y rutas plantilla. No exporta cuerpos, headers ni URLs dinámicas.

[Configuración, secretos y validación](../docs/observabilidad-grafana-cloud.md). El primer corte todavía requiere conexión al stack, revisión y validación en EKS.

## Asistente (implementación deshabilitada por defecto)

[Contrato, SSE, cuota Redis y habilitación](docs/assistant.md). Requiere revisión y dependencias; no se habilita por merge ni se despliega Redis desde el pipeline del Gateway.

Integración con #306: se incorporan sus pruebas de JWT/Identity y SSE incremental/cancelación en el proxy real, manteniendo una sola implementación, flag ASSISTANT_ENABLED y cuota Redis acordados en ADR 0013. Los tests del transporte inyectan una cuota sintética; las suites Redis separadas prueban el contador real.

### Correcciones de revisión del asistente — 25/11
Las variantes no canónicas de semantic-search (incluidas mayúsculas) no pueden caer en /posts/:id: reciben 404 sin upstream ni consumo de cuota. El transporte SSE propaga traceparent/X-Request-Id mediante telemetry.proxyStart y cierra el span con proxyEnd, conservando X-Served-By.
