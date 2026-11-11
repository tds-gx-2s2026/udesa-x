# Spec #47 — Centro de notificaciones in-app

- Historia: `tds-gx-2s2026/udesa-x#47` ([E.4 H3]). Sub-issues: back `#146`, front `#152`.
- Repos afectados:
  - `notification-service`: API del centro sobre la recepción de eventos existente;
  - `udesa-x/api-gateway`: rutas públicas del centro;
  - `udesa-x-mobile`: campanita y pantalla.
- Depende de la base técnica del spike `#65`: ADR 0007 y spec #65, los dos aceptados en
  `udesa-x#256`. Si el equipo cambia esa base (por ejemplo, a SQS), cambia la forma de recibir los
  eventos (§4), no la API del centro (§5).
- Reparto: §9 y pregunta 6 de #65. #146 reutiliza la recepción `POST /internal/events` y la colección
  de #145, y suma la API del centro (§5). Este trabajo también cubre las rutas del centro en el
  Gateway y la pantalla mobile (#152).
  Dispositivos, FCM, push, outboxes y rutas de dispositivos quedan en H1 y H2.

## 1. Problema y resultado esperado

notification-service ya recibe eventos en `POST /internal/events`, guarda una sola notificación por
`eventId`, manda el push de nuevo seguidor y registra dispositivos FCM. Esa base de #145
(`notification-service#2` y `notification-service#3`) ya está en `main`. Falta la API del centro y la
pantalla de la app. Resultado: cada usuario ve su historial, distingue cuáles no leyó, puede
marcarlas todas como leídas y puede borrar una.

## 2. Criterios de aceptación (de #47)

- CA.1: las no leídas tienen un indicador visual distinto al de las leídas.
- CA.2: el usuario marca todas como leídas con un solo botón.
- CA.3: el backend devuelve como máximo 20 notificaciones por página, de la más reciente a la más
  antigua.
- CA.4: el usuario borra una notificación deslizándola o con un ícono de tacho.
- CA.5: la notificación se elimina lógicamente en la base de datos.

Reparto:

- **#146 (back, `notification-service#4`):** reutiliza la recepción y la colección de #145 y agrega
  la API de §5: CA.3, CA.5 y la parte back de CA.1, CA.2 y CA.4 (guardar y devolver el estado,
  marcar todas, borrar).
- **#152 (front):** la parte front de CA.1, CA.2 y CA.4.
- **Validación de punta a punta (#47 y #152):** orden, paginación y persistencia de estados contra
  el entorno desplegado. Queda abierta hasta que notification-service esté desplegado, que está
  fuera de este alcance.

## 3. Decisiones

| # | Decisión | Descartado |
|---|---|---|
| D1 | El orden y el cursor usan la hora de recepción (`createdAt`) con desempate por `_id`. El outbox reintenta y puede entregar tarde un evento viejo: ordenar por la hora del evento lo metería en páginas ya leídas. `occurredAt` se guarda y se devuelve igual. | Ordenar por `occurredAt` |
| D2 | Cursor opaco, páginas fijas de 20. | Páginas numeradas (una notificación nueva corre los offsets); tamaño elegido por el cliente |
| D3 | Una notificación de otro usuario, inexistente o con id mal formado responde `404`, sin distinguir. | `403` para la ajena (confirma que existe) |
| D4 | Borrar es idempotente para el dueño. Marcar como leída una notificación borrada responde `404`, porque ya no se ve. | — |
| D5 | Un evento de tipo desconocido pero bien formado se acepta con `202` y no se guarda (queda en el log). Un payload mal formado responde `422`, incluidos `actorUsername`, `target.id` o `type` compuestos solo por espacios. El outbox de social reintenta para siempre ante cualquier no-2xx, así que un tipo nuevo de otro productor no debe quedar reintentándose. | `422` para tipos desconocidos |
| D6 | Borrar se hace con el ícono de tacho en cada fila. El CA.4 acepta deslizar o el ícono; el ícono es accesible para lectores de pantalla y se prueba sin gestos. | Solo swipe |
| D7 | La campanita va en el header del home, junto a buscar y configuración, con un contador de no leídas. | Una pestaña nueva (la app no tiene tabs) |

## 4. Recepción de eventos (`POST /internal/events`)

Recepción ya implementada en #145, reutilizada por #146. Ruta interna con `X-Internal-Api-Key`
(ADR 0004), igual que las rutas `/internal` de los demás servicios. No se publica en el Gateway.

Cuerpo, según la spec #65 §2 y lo que manda `social-service#27`:

```json
{
  "eventId": "uuid",
  "type": "social.follow.accepted",
  "occurredAt": "2026-10-26T15:04:05+00:00",
  "actorId": "uuid",
  "actorUsername": "@juan",
  "recipientId": "uuid",
  "target": { "type": "PROFILE", "id": "uuid" }
}
```

Validación (si algo no cumple, `422`):

- `eventId`, `actorId` y `recipientId`: UUID.
- `occurredAt`: fecha ISO 8601 con zona. Acepta `Z` y `+00:00`; se guarda en UTC. Sin zona es
  inválida.
- `actorUsername`: texto no vacío, de hasta 100 caracteres.
- `target.type`: `PROFILE` o `POST`; `target.id`: texto no vacío, de hasta 64 caracteres.
- `type`: texto no vacío, sin límite de longitud.
- `actorUsername`, `target.id` y `type` compuestos solo por espacios son inválidos. No se recortan
  ni se normalizan los textos válidos.
- Tipos conocidos y su `target`:
  - `social.follow.accepted` → `PROFILE`;
  - `post.liked` → `POST`;
  - `post.replied` → `POST`;
  - `post.reposted` → `POST`.

  Un tipo conocido con otro `target` es inválido.
- Se ignoran los campos de más.

Respuestas:

| Caso | Respuesta | Se guarda |
|---|---|---|
| Evento válido nuevo | `202` | sí |
| `eventId` ya guardado, también en una carrera entre dos envíos simultáneos | `202` | no (sigue una sola) |
| Mismo destinatario, actor, tipo y `target` que una notificación cuyo `occurredAt` no es anterior en más de 24 h (#263) | `202` | no: se actualiza la existente, sin push |
| `actorId` igual a `recipientId` | `202` | no |
| Tipo desconocido bien formado (D5) | `202` | no |
| Payload inválido | `422` | no |
| Sin API key o con una incorrecta | `401`; sin key configurada, `503` | no |
| MongoDB no responde o no se pudo asegurar el índice único | `503` (el productor reintenta) | no |

La unicidad de `eventId` la garantiza un índice único. Un `DuplicateKeyError` es un duplicado
(`202`), nunca un `500`. El índice tiene que existir antes de aceptar el primer evento: si no se pudo
crear al arrancar, se reintenta antes de guardar, y mientras falle se responde `503`.

Hay un solo flujo: se guarda una vez por `eventId` y, después de responder `202`, se intenta el push
del nuevo seguidor. Un duplicado no vuelve a guardarse ni reenvía el push, incluso tras un borrado
lógico o un push fallido. Si el push falla, queda en el log y la notificación sigue guardada.

Agrupamiento (#263): si ya hay una notificación con el mismo destinatario, actor, tipo y `target`
cuyo `occurredAt` no es anterior en más de 24 h al del evento, no se crea otra ni se manda push. Se
actualiza la existente: `occurredAt` queda en el mayor de los dos y `actorUsername` en el del evento.
No cambian su orden (`createdAt`), su lectura ni su borrado. Así seguir y dejar de seguir en vuelta,
o likear y sacar el like, no generan una notificación por vuelta. Las respuestas no se agrupan porque
cada una tiene su propio `target`. Dos eventos de la misma clave procesados a la vez, sin una
notificación previa, todavía pueden crear dos: hoy los productores despachan en serie.

## 5. API del centro

Bearer validado con identity (`get_current_user` del scaffold). El destinatario es siempre el `sub`
del token, nunca un valor de la URL o del body.

| Método | Ruta | Respuesta |
|---|---|---|
| GET | `/notifications?cursor=` | `200` `{ "items": [...], "nextCursor": "..." \| null }`. Hasta 20, de la más nueva a la más vieja (D1), sin las borradas. Cursor inválido: `400` |
| GET | `/notifications/unread-count` | `200` `{ "count": n }`. No leídas y no borradas |
| PATCH | `/notifications/{id}/read` | `204`. Idempotente. Ajena, inexistente o borrada: `404` |
| POST | `/notifications/read-all` | `200` `{ "updated": n }`. Marca las no leídas y no borradas del usuario |
| DELETE | `/notifications/{id}` | `204`. Pone `deletedAt` si no estaba (CA.5). Ajena o inexistente: `404` |

Cada item:

```json
{
  "id": "<ObjectId>",
  "type": "social.follow.accepted",
  "actorId": "uuid",
  "actorUsername": "@juan",
  "target": { "type": "PROFILE", "id": "uuid" },
  "occurredAt": "2026-10-26T15:04:05Z",
  "createdAt": "2026-10-26T15:04:07Z",
  "read": false
}
```

Errores comunes: sin Bearer o con uno inválido, `401`; identity no responde, `503`; MongoDB no
responde, `503`.

## 6. Datos (`notification_db.notifications`)

| Campo | Notas |
|---|---|
| `_id` | ObjectId, id público |
| `eventId` | Único |
| `recipientId`, `actorId` | UUID de identity, sin FK |
| `actorUsername` | Foto del handle que mandó el productor |
| `type`, `target {type, id}` | Como en §4 |
| `occurredAt` | UTC |
| `createdAt` | UTC, hora de recepción (D1) |
| `readAt` | `null` = no leída |
| `deletedAt` | `null` = visible; borrado lógico (CA.5) |

Índices:

- único `eventId`;
- `(recipientId, deletedAt, createdAt desc, _id desc)` para el listado;
- `(recipientId, readAt)` para el contador.

## 7. Gateway

- Servicio nuevo `notification` con `NOTIFICATION_SERVICE_URL`, default
  `http://notification-service:8000`. La URL va en el ConfigMap del Gateway.
- Las cinco rutas de §5, autenticadas como las de posts. El path se mantiene (`/api/notifications...`
  → `/notifications...`) y el id es un ObjectId (24 hexadecimales).
- Mientras notification-service no esté desplegado, las rutas responden con el error del proxy del
  Gateway, como cualquier servicio caído.
- Las rutas de dispositivos quedan para H1.
- Se actualiza `api-gateway/docs/public-routes.md`.

## 8. Mobile

- **URL:** `getNotificationsApiUrl()`, con el mismo patrón que `getPostsApiUrl()`. Si no, usa
  `EXPO_PUBLIC_NOTIFICATIONS_API_URL`.
- **Campanita (D7):** en el header del home, con un badge que muestra la cantidad de no leídas
  (`99+` si hay más). Sin no leídas no hay badge.
  - Se actualiza al volver a la pantalla.
  - Etiqueta accesible: "Notificaciones" o "Notificaciones, N sin leer".
  - Si el contador falla, no se muestra el badge y no hay error.
- **Pantalla `/notifications`:**
  - Lista con scroll infinito (de a 20, `nextCursor`) y pull-to-refresh.
  - Estado vacío, carga, y error con "Reintentar".
  - Textos por tipo:
    - `social.follow.accepted`: "@juan te empezó a seguir";
    - `post.liked`: "@juan le dio Me gusta a tu post";
    - `post.replied`: "@juan respondió tu post";
    - `post.reposted`: "@juan reposteó tu post".

    Con un tipo desconocido no se muestra la fila.
  - No leída (CA.1): punto y fondo distintos, y etiqueta accesible "sin leer".
  - Tocar una fila la marca como leída y navega: `PROFILE` → `/profile/[id]`, `POST` → `/post/[id]`.
    Si falla marcarla, navega igual.
  - "Marcar todas como leídas" (CA.2): deshabilitado sin no leídas; al confirmar, todas quedan
    leídas en la lista.
  - Tacho por fila (CA.4, D6): saca la fila. Si falla, la fila vuelve y aparece un error.
- Los mensajes de error del servicio se traducen al español, como en `blocks.ts` y `reports.ts`.

## 9. Fuera de alcance

- Push, dispositivos, FCM, deep links desde el push y la development build (H1).
- Outboxes y eventos de post (H2).
- Manifiestos de Kubernetes, ECR, usuario de Atlas y deploy de notification-service. Por eso la
  validación desplegada de #47 y #152 queda abierta.
- Preferencias por tipo (H5).
- Borrar notificaciones cuando se deshace un like o un follow (pregunta 4 de #65; MVP: no).
- Retención o purga.

## 10. Riesgos

- La integración de #146 con la recepción de #145 debe conservar un solo guardado por `eventId`
  y no reenviar el push ante duplicados.
- `social-service#27` resuelve `actorUsername` al enviar, no al ocurrir el follow, como indica la
  spec #65 §2. Este servicio guarda lo que recibe.

## 11. Validación

notification-service:

- `ruff check app tests`;
- `ruff format --check app tests`;
- `pytest tests/unit --cov=app --cov-fail-under=85`;
- integración contra MongoDB real (`TEST_MONGODB_URI`):
  - `eventId` duplicado, también en concurrencia;
  - orden y cursor estable con inserciones en el medio;
  - páginas de 20;
  - contador;
  - leída, marcar todas y borrado lógico persistidos;
  - aislamiento entre usuarios.
- unitarias de cada fila de las tablas de §4 y §5.

Gateway:

- los gates de `api-gateway` (lint, typecheck, unitarias e integración, según su README);
- tests de las cinco rutas: método, patrón de id, autenticación y reescritura.

Mobile:

- los gates de su README (lint, typecheck, unitarias y componentes con cobertura);
- pruebas de la API del centro y de las traducciones;
- pruebas de la pantalla: lista, indicador, paginación, marcar todas, borrar con reversión, tocar y
  navegar, error y reintento;
- pruebas del badge de la campanita.

## 12. Documentación

- **notification-service:** README (endpoints, variables, cómo mandar un evento de prueba) y la
  sección de arquitectura de `AGENTS.md`.
- **Gateway:** `public-routes.md`.
- **Índice:** `docs/README.md` suma este spec.
