# Contrato de rutas públicas

Toda combinación de método y ruta que no aparece aquí responde `404 Route not exposed by API Gateway`. Se usa `404` también para rutas internas para no revelar su existencia.

Todo el contrato público cuelga del prefijo `/api`, porque el Ingress de la cátedra rutea `/api` hacia el Gateway y el ALB no reescribe el path. El prefijo se remueve antes de llamar al upstream: la columna *Upstream* es lo que recibe el microservicio.

## Identity

| Método público | Ruta pública | Upstream |
|---|---|---|
| POST | `/api/identity/auth/register` | `/auth/register` |
| POST, GET | `/api/identity/auth/verify-email` | `/auth/verify-email` |
| POST | `/api/identity/auth/resend-verification` | `/auth/resend-verification` |
| POST | `/api/identity/auth/login` | `/auth/login` |
| POST | `/api/identity/auth/refresh` | `/auth/refresh` |
| POST | `/api/identity/auth/validate` | `/auth/validate` |
| POST | `/api/identity/auth/logout` | `/auth/logout` |
| POST | `/api/identity/auth/forgot-password` | `/auth/forgot-password` |
| POST | `/api/identity/auth/reset-password` | `/auth/reset-password` |
| GET, PATCH, DELETE | `/api/identity/users/me` | `/users/me` |
| PATCH | `/api/identity/users/me/privacy` | `/users/me/privacy` |
| PUT | `/api/identity/users/me/password` | `/users/me/password` |
| PUT, DELETE | `/api/identity/users/me/avatar` | `/users/me/avatar` |
| PUT, DELETE | `/api/identity/users/me/header` | `/users/me/header` |
| GET | `/api/identity/media/**` | `/media/**` |

## Post

| Método público | Ruta pública | Upstream |
|---|---|---|
| POST | `/api/posts` | `/posts` |
| GET | `/api/posts/search` | Igual |
| GET, DELETE | `/api/posts/:id` | Igual |
| GET | `/api/posts/feed` | `/posts/feed` |
| POST, DELETE, GET | `/api/posts/:id/retweet` | Igual |
| GET, POST | `/api/posts/:id/replies` | Igual |
| PUT, DELETE | `/api/posts/:id/like` | Igual |
| GET | `/api/posts/media/:identifier` | `/media/:identifier` |
| GET | `/api/profiles/:userId` | Igual |

El prefijo `/posts/media` distingue las imágenes de publicaciones de las imágenes de Identity. `/profiles/:userId` compone identidad, grafo social y publicaciones, por eso su dueño público es Post.

## Social

| Método público | Ruta pública | Upstream |
|---|---|---|
| POST, DELETE | `/api/social/follows/:userId` | `/follows/:userId` |

## Rutas deliberadamente no públicas

- Cualquier `/internal/**`, incluyendo los endpoints internos de perfiles, feed y aceptación de follows.
- `/actuator/**` de Identity.
- `/health` directo de Social.
- Cualquier método no enumerado para una ruta pública.

El Gateway expone solamente su propio `GET /health`. Los healthchecks de los servicios quedan para la red interna y para la futura observabilidad.

## Headers

Se preservan los headers HTTP ordinarios y, en particular, `Authorization`, `Content-Type`, `Accept` y `User-Agent`. El proxy administra `Host`, `Connection`, longitud y headers hop-by-hop.

Antes de enviar al upstream se eliminan todos los valores enviados por el cliente para:

- `X-Internal-Api-Key`;
- `X-Forwarded-For`, `X-Forwarded-Host`, `X-Forwarded-Port`, `X-Forwarded-Proto`, `X-Forwarded-Server`;
- `X-Served-By`.

Luego el Gateway genera su propia cadena `X-Forwarded-*` y responde con un `X-Served-By` confiable.

## Normalización de rutas

Antes de buscar en la allowlist se rechazan segmentos `.` y `..`, porcentajes (incluidas codificaciones simples o múltiples), barras invertidas, punto y coma y caracteres de control/espacio. Los parámetros de query no se modifican. `feed`, `search` y `media` son nombres reservados, no IDs de posts.

## URLs de media

Contrato requerido para integrar el frontend (pendiente en los repositorios de servicios):

- Identity debe emitir `/identity/media/default-avatar.svg` y `/identity/media/{key}` en `UserProfileResponse`.
- Post debe emitir `/posts/media/{storageKey}` en `post-image.ts`.
- Los avatares de `feed-card.ts` deben usar `/identity/media/...`, incluso el avatar por defecto.
- Los endpoints privados de almacenamiento siguen atendiendo `/media/...`; el Gateway elimina el prefijo público.

Los servicios deben permitir configurar el prefijo público para conservar su uso directo en desarrollo. No se publica `/media/...` porque no permite identificar al servicio dueño. Antes de mergear, coordinar los cambios de servicios y verificar desde el frontend que las URLs devueltas por perfil/feed, uploads y defaults responden 200 a través del Gateway.
