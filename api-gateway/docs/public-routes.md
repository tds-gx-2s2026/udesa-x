# Contrato de rutas públicas

Toda combinación de método y ruta que no aparece aquí responde `404 Route not exposed by API Gateway`. Se usa `404` también para rutas internas para no revelar su existencia.

Las rutas de producto requieren el prefijo `/api/`, sensible a mayúsculas. Los prefijos anteriores responden 404; no hay redirects ni aliases. El proxy elimina `/api` antes de reescribir el prefijo de servicio. `/api/health` es la ruta operativa de probes, alineada con #212. Express elimina `/api` una sola vez en el router; el matcher recibe paths de servicio. El Ingress debe conservar `/api` al reenviar al Gateway.

Las rutas aceptan una barra final opcional, pero el Gateway la saca antes de reenviar: `/api/identity/admin/users/?q=ana` llega a Identity como `/admin/users?q=ana`. Identity corre Spring Boot 4, que no hace coincidir rutas con barra final y respondería 404. El query string se reenvía sin cambios.

“Pública” significa accesible por el Gateway, no anónima: en esta etapa los servicios siguen autenticando y autorizando. Gateway valida JWT y estado conforme al [contrato #202/#192](session-state-contract.md); los servicios mantienen sus controles.

## Identity

| Método público | Ruta pública | Upstream |
|---|---|---|
| POST | `/api/identity/auth/register` | `/auth/register` |
| POST, GET | `/api/identity/auth/verify-email` | `/auth/verify-email` |
| POST | `/api/identity/auth/resend-verification` | `/auth/resend-verification` |
| POST | `/api/identity/auth/login` | `/auth/login` |
| POST | `/api/identity/auth/admin/login` | `/auth/admin/login` |
| POST | `/api/identity/auth/admin/first-password` | `/auth/admin/first-password` |
| POST | `/api/identity/auth/refresh` | `/auth/refresh` |
| POST | `/api/identity/auth/validate` | `/auth/validate` |
| POST | `/api/identity/auth/logout` | `/auth/logout` |
| POST | `/api/identity/auth/forgot-password` | `/auth/forgot-password` |
| POST, GET | `/api/identity/auth/reset-password` | `/auth/reset-password` |
| GET | `/api/identity/users/search` | `/users/search` |
| GET, PATCH, DELETE | `/api/identity/users/me` | `/users/me` |
| PATCH | `/api/identity/users/me/privacy` | `/users/me/privacy` |
| PUT | `/api/identity/users/me/password` | `/users/me/password` |
| PUT, DELETE | `/api/identity/users/me/avatar` | `/users/me/avatar` |
| PUT, DELETE | `/api/identity/users/me/header` | `/users/me/header` |
| GET | `/api/identity/media/**` | `/media/**` |
| GET | `/api/identity/admin/users` | `/admin/users` |
| GET | `/api/identity/admin/users/:id` | `/admin/users/:id` |
| GET | `/api/identity/admin/users/lookup` | `/admin/users/lookup` |
| POST | `/api/identity/admin/users/:id/suspend` | `/admin/users/:id/suspend` |
| POST | `/api/identity/admin/users/:id/reactivate` | `/admin/users/:id/reactivate` |
| GET | `/api/identity/admin/users/export` | `/admin/users/export` |
| GET | `/api/identity/admin/audit-logs` | `/admin/audit-logs` |
| GET | `/api/identity/admin/feedback` | `/admin/feedback` |
| POST | `/api/identity/admin/feedback/:id/read` | `/admin/feedback/:id/read` |
| POST | `/api/identity/admin/feedback/:id/resolve` | `/admin/feedback/:id/resolve` |
| GET, POST | `/api/identity/admin/admins` | `/admin/admins` |
| POST | `/api/identity/admin/admins/:uuid/temporary-password` | `/admin/admins/:uuid/temporary-password` |

Las rutas de bloqueo (`lookup`, `suspend`, `reactivate`) quedan restringidas a `MODERATOR` y `SUPERADMIN`, según el rol actual que devuelve `session-state`. Un `USER` recibe `403` sin que el request llegue a Identity. `:id` tiene que ser un UUID. Las reglas de quién puede suspender a quién las aplica Identity (#162).

El buscador (`GET /api/identity/admin/users`) y el detalle (`GET /api/identity/admin/users/:id`) del Backoffice (#160) tienen los mismos roles que el bloqueo: `MODERATOR` y `SUPERADMIN`. En el detalle `:id` tiene que ser un UUID, así que `lookup` y `export` no lo pisan. Los contadores de seguidores y posts los pide Identity a social y a post por `/internal`; esas rutas no se publican.

`/api/identity/admin/users/export` es exclusiva de `SUPERADMIN`, según el rol actual que devuelve `session-state` (#169). Un `USER` o `MODERATOR` recibe `403` sin que el request llegue a Identity, que igual vuelve a exigir el rol.

Las rutas `/api/identity/admin/admins/**` (#50) solo admiten el rol `SUPERADMIN`, leído del estado de sesión actual; con otro rol el Gateway responde `403` antes de llegar a Identity, que igual vuelve a validar al actor. `first-password` es anónima, como el login administrativo: es el cambio obligatorio de la contraseña temporal y todavía no hay sesión. `GET /api/identity/admin/audit-logs` (#55) es una consulta de solo lectura exclusiva de `SUPERADMIN`, según el rol actual que devuelve `session-state`. La bandeja de feedback (`/api/identity/admin/feedback`, `.../:id/read` y `.../:id/resolve`, #61) admite `MODERATOR` y `SUPERADMIN`; `:id` debe ser un UUID y el query (`status`, `page`) se reenvía sin cambios. Fuera de las rutas enumeradas, el resto de `/api/identity/admin/**` sigue sin publicarse.

`GET /api/identity/auth/verify-email` y `GET /api/identity/auth/reset-password` son anónimas: son los links del mail, que abren una página HTML servida por Identity. El formulario de nueva contraseña hace `POST` form-urlencoded a `/api/identity/auth/reset-password`; el Gateway no parsea bodies y reenvía el body y el `Content-Type` sin tocarlos.

## Post

| Método público | Ruta pública | Upstream |
|---|---|---|
| POST | `/api/posts` | `/posts` |
| GET | `/api/posts/search` | `/posts/search` |
| GET | `/api/posts/trending` | `/posts/trending` |
| GET, DELETE | `/api/posts/:id` | `/posts/:id` |
| GET | `/api/posts/feed` | `/posts/feed` |
| GET | `/api/posts/for-you` | `/posts/for-you` |
| POST, DELETE, GET | `/api/posts/:id/retweet` | `/posts/:id/retweet` |
| GET, POST | `/api/posts/:id/replies` | `/posts/:id/replies` |
| POST | `/api/posts/:id/context-notes/:draftId/publish` | `/posts/:id/context-notes/:draftId/publish` |
| PUT, DELETE | `/api/posts/:id/like` | `/posts/:id/like` |
| PUT, DELETE | `/api/posts/:id/bookmark` | `/posts/:id/bookmark` |
| GET | `/api/posts/bookmarks` | `/posts/bookmarks` |
| GET | `/api/posts/media/:identifier` | `/media/:identifier` |
| GET | `/api/profiles/:userId` | `/profiles/:userId` |

El prefijo `/api/posts/media` distingue las imágenes y videos de publicaciones de las imágenes de Identity. El Gateway reenvía `Range` y devuelve el `206` o el `416` de Post con sus headers ([#34](../../docs/specs/34-post-con-video.md)). `/api/profiles/:userId` compone identidad, grafo social y publicaciones, por eso su dueño público es Post.

## AI

| Método público | Ruta pública | Upstream |
|---|---|---|
| POST | `/api/ai/assistant` | `/ai/assistant` |
| POST | `/api/ai/assistant/feedback` | `/ai/assistant/feedback` |
| POST | `/api/ai/notes/draft` | `/ai/notes/draft` |

Explorar (#284) requiere `ASSISTANT_ENABLED=true`, un JWT válido y una sesión vigente. Con el flag
apagado, el POST y su preflight responden 404. El Gateway reenvía el Bearer y el JSON
`{ "pregunta": "…", "post_id": "opcional", "modo": "explorar" | "verificar" }` (`modo` es opcional y por
defecto `explorar`). El upstream recibe el path canónico.
Los parámetros de consulta se descartan porque el contrato del asistente usa el body.

La cuota es de 20 consultas por usuario y día UTC, compartidas mediante Redis. Las consultas con
`modo: "verificar"` (#285) además consumen la subcuota de 10 verificaciones, en la misma operación atómica
([ADR 0014](../../docs/adr/0014-verificar-con-modo-explicito-y-workers-aislados.md)). Al agotar cualquiera de las
dos, el Gateway responde 429 con un mensaje claro y `Retry-After`. La cuota general por IP se sigue aplicando.
La [configuración](assistant.md) describe el contador compartido: reiniciar sólo Gateway conserva las cuotas; reiniciar Redis las resetea.

El Gateway transmite los eventos SSE a medida que llegan, con `Cache-Control: no-store` y
`X-Accel-Buffering: no`. Cerrar la conexión del cliente cancela la conexión hacia AI.

`POST /api/ai/assistant/feedback` (#323, [spec](../../docs/specs/323-feedback-asistente.md)) registra el 👍/👎
de una respuesta. Comparte el flag, el JWT y la sesión vigente con el asistente, pero no consume su cuota.
El Gateway sólo acepta `{ "consulta_id": "<trace>.<modo>.<firma>", "valor": "positivo" | "negativo" }`, sin
otras claves y en hasta 1 KiB; si no, responde 400 sin llamar a AI. De AI reenvía el 204 y los 400, 401,
403, 404 y 429 con su JSON; cualquier otra respuesta pasa a 502.
La ruta tiene un timeout de inactividad de 50 s, separado del plazo de 45 s de AI.

Las notas de contexto (#285) (`POST /api/ai/notes/draft` y `POST /api/posts/:id/context-notes/:draftId/publish`) tienen su propio flag, `ASSISTANT_NOTES_ENABLED`, y sus propios límites; el contrato completo está en [assistant.md](assistant.md).

## Social

| Método público | Ruta pública | Upstream |
|---|---|---|
| POST, DELETE | `/api/social/follows/:userId` | `/follows/:userId` |
| GET | `/api/social/blocks` | `/blocks` |
| POST, DELETE | `/api/social/blocks/:userId` | `/blocks/:userId` |
| GET | `/api/social/follow-requests` | `/follow-requests` |
| POST | `/api/social/follow-requests/:userId/approve` | `/follow-requests/:userId/approve` |
| DELETE | `/api/social/follow-requests/:userId` | `/follow-requests/:userId` |
| GET | `/api/social/profiles/:userId/followers` | `/profiles/:userId/followers` |
| GET | `/api/social/profiles/:userId/following` | `/profiles/:userId/following` |
| POST | `/api/social/reports/:userId` | `/reports/:userId` |
| GET | `/api/social/admin/reports` | `/admin/reports` |
| GET | `/api/social/admin/reports/cases` | `/admin/reports/cases` |
| POST | `/api/social/admin/reports/:id/dismiss` | `/admin/reports/:id/dismiss` |
| POST | `/api/social/admin/reports/cases/:userId/resolve` | `/admin/reports/cases/:userId/resolve` |

En bloqueos, solicitudes de seguimiento, listados y denuncias, `:userId` y `:id` deben ser UUID canónicos; otro valor responde 404 sin llegar a Social. El query (`cursor`, `page`) se reenvía sin cambios.

Las rutas `/api/social/admin/reports/**` (#133 y #56) quedan restringidas a `MODERATOR` y `SUPERADMIN`, según el rol actual que devuelve `session-state`. Un `USER` recibe `403` sin que el request llegue a Social, que igual vuelve a exigir el rol. Denunciar (`POST /api/social/reports/:userId`, #133) admite cualquier rol.

## Notification

Las operaciones del [centro de notificaciones (#47)](../../docs/specs/47-centro-de-notificaciones.md)
se envían al servicio `notification`, configurado con `NOTIFICATION_SERVICE_URL` (default
`http://notification-service:8000`, también en el ConfigMap del Gateway).

| Método público | Ruta pública | Upstream |
|---|---|---|
| PUT | `/api/devices/:installationId` | `/devices/:installationId` |
| DELETE | `/api/devices/:installationId` | `/devices/:installationId` |
| GET | `/api/notifications?cursor=` | `/notifications?cursor=` |
| GET | `/api/notifications/unread-count` | `/notifications/unread-count` |
| PATCH | `/api/notifications/:id/read` | `/notifications/:id/read` |
| POST | `/api/notifications/read-all` | `/notifications/read-all` |
| DELETE | `/api/notifications/:id` | `/notifications/:id` |

Todas requieren JWT y sesión vigente, con los mismos roles admitidos que Post (`USER`, `MODERATOR`
y `SUPERADMIN`). `:id` debe ser un ObjectId de 24 caracteres hexadecimales, sin distinguir mayúsculas;
otro valor responde `404` sin llegar al servicio. El path se conserva y el query string se reenvía
sin cambios. Si notification-service no está disponible, se responde `502` con
`{"error":"Upstream service unavailable"}`, como con los demás upstreams.

Las dos operaciones de dispositivos (#148, spec #65) requieren JWT y sesión
vigente en cada request. `:installationId` acepta de 1 a 128 caracteres
alfanuméricos, punto, guion y guion bajo; los segmentos `.` y `..`, encodings
ambiguos y métodos diferentes se rechazan. El body de PUT y Authorization
se reenvían sin cambios; Notification deriva el usuario del JWT.
`POST /internal/events` sigue fuera de la allowlist.


## Messaging

Las operaciones de [mensajes directos (#135)](../../docs/specs/135-mensajes-directos.md) se envían al servicio `messaging`, configurado con `MESSAGING_SERVICE_URL` (default `http://messaging-service:8000`, también en el ConfigMap del Gateway).

| Método público | Ruta pública | Upstream |
|---|---|---|
| GET, POST | `/api/conversations` | `/conversations` |
| GET, POST | `/api/conversations/:id/messages` | `/conversations/:id/messages` |
| POST | `/api/conversations/:id/read` | `/conversations/:id/read` |
| GET (WebSocket) | `/api/ws/messages` | `/ws/messages` |

El handshake de WebSocket pasa por la misma app de Express que el resto: cuenta en el rate limit y aplica la allowlist, la autenticación y el borrado de headers. Otra ruta responde `404` a un handshake, y `/api/ws/messages` responde `426` a un request sin `Upgrade`. Una vez abierta, la conexión no pasa más por el Gateway: la sesión la revalida el servicio.

## Rutas deliberadamente no públicas

- Cualquier `/internal/**`, incluyendo los endpoints internos de perfiles, feed y aceptación de follows.
- `POST /internal/posts/:id/context-notes/drafts` de Post: la llama ai-service con la key dedicada `CONTEXT_NOTES_API_KEY` y el JWT del usuario ([ADR 0015](../../docs/adr/0015-notas-de-contexto-como-respuestas.md)).
- `/actuator/**` de Identity.
- `/health` directo de Social.
- `/profiles/:userId/social` de Social: lo consume Post internamente para componer el perfil; el cliente usa `/api/profiles/:userId`.
- Variantes con `/api/internal/**`, `/api/identity/internal/**`, `/api/social/internal/**` y `/api/notifications/internal/**`.
- Cualquier método no enumerado para una ruta pública.

El Gateway expone solamente su propio `GET /api/health`. Los healthchecks de los servicios quedan para la red interna y para la futura observabilidad.

## Headers

Se preservan los headers HTTP ordinarios y, en particular, `Authorization`, `Content-Type`, `Accept` y `User-Agent`. El proxy administra `Host`, `Connection`, longitud y headers hop-by-hop.

Antes de enviar al upstream se eliminan todos los valores enviados por el cliente para:

- `Origin` (CORS termina en Gateway; evita que el allowlist CORS de desarrollo de Identity rechace una llamada ya proxificada);
- `X-User-Id`, `X-Role`, `X-Session-Id`;
- `X-Internal-Api-Key`;
- `X-Forwarded-For`, `X-Forwarded-Host`, `X-Forwarded-Port`, `X-Forwarded-Proto`, `X-Forwarded-Server`;
- `X-Served-By`.

Luego el Gateway genera su propia cadena `X-Forwarded-*` y responde con un `X-Served-By` confiable.

## Normalización de rutas

Antes de buscar en la allowlist se rechazan segmentos `.` y `..`, porcentajes (incluidas codificaciones simples o múltiples), barras invertidas, punto y coma y caracteres de control/espacio. Los parámetros de query no se modifican. `feed`, `for-you`, `search`, `trending`, `media` y `bookmarks` son nombres reservados, no IDs de posts.

## URLs de media

La fuente de verdad de la emisión y la resolución de URLs de media, con prefijos exactos, variables de entorno y regla para clientes, es el [spec de #191](../../docs/specs/191-url-publica-de-media.md).

Contrato que cumplen los servicios (identity y post configuran el prefijo con `MEDIA_PUBLIC_PREFIX`):

- Identity debe emitir `/api/identity/media/default-avatar.svg` y `/api/identity/media/{key}` en `UserProfileResponse`.
- Post debe emitir `/api/posts/media/{storageKey}` en `post-image.ts` y `post-video.ts`.
- Los avatares de `feed-card.ts` deben usar `/api/identity/media/...`, incluso el avatar por defecto.
- Los endpoints privados de almacenamiento siguen atendiendo `/media/...`; el Gateway elimina el prefijo público.

Los servicios deben permitir configurar el prefijo público para conservar su uso directo en desarrollo. No se publica `/media/...` porque no permite identificar al servicio dueño.

## Migración coordinada

Base pública prevista: `http://localhost:8088/api` en desarrollo. Identity usa `/identity`, Social `/social` y Post conserva `/posts` y `/profiles` relativos a esa base. Mobile y Backoffice ya usan esta base única (`EXPO_PUBLIC_GATEWAY_URL` y `VITE_GATEWAY_URL`). Las URLs de media que comienzan con `/api/` se resuelven contra el origen del Gateway, sin volver a agregar `/api` ni el prefijo del servicio.

La búsqueda de usuarios se enruta sin composición ni cambios de resultados. Identity excluye a los usuarios bloqueados consultando a Social (#198).

El login administrativo es anónimo: Identity verifica credenciales, rol y lockout. Esta ruta exacta no publica el resto de `/auth/admin/**`. Backoffice usa `VITE_GATEWAY_URL=<origen>/api`; `VITE_API_BASE_URL` queda solo como opción de desarrollo directo contra identity.

Las listas de followers/following y de bloqueos se publican bajo `/api/social` (ver la tabla de arriba). Los endpoints de baja de Post #32 y Social #16 son internos y permanecen rechazados también con prefijos de servicio.

`GET /api/posts/semantic-search?q=&days=&limit=` comparte ese cupo y flag; ver el [contrato del asistente](assistant.md). Redis caído responde 503 antes de llamar al modelo, sin contador local de respaldo.
