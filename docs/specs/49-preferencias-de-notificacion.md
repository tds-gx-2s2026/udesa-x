# Spec — #49 [E.4 H5] Preferencias de notificación

Estado: aceptada (2026-11-25) · Issues: tds-gx-2s2026/udesa-x#49 (historia), #149 (back), #153 (front)
Alcance: notification-service, API Gateway (udesa-x) y udesa-x-mobile.
Base revisada: notification-service `03655dc`, udesa-x `64817c2` (origin/main), udesa-x-mobile `4d2ae5a`.

Vive en `udesa-x` porque define un contrato público nuevo (rutas del Gateway) y toca tres repos.

---

## 1. Problema y resultado esperado

La historia pide que cada usuario elija qué tipos de notificaciones recibe, para no recibir las que no le interesan:

- CA.1: un toggle individual por tipo (Likes, Retweets, Respuestas, Menciones, Nuevos seguidores y Mensajes directos).
- CA.2: consultar siempre esas preferencias antes de mandar el push.

Hoy no hay preferencias. notification-service manda push por dos caminos:

- `_send_push` (`app/notifications/router.py`), para las notificaciones in-app: seguidor, like, respuesta, repost, cita y mención. Antes de enviar consulta a Social si el destinatario silenció al actor (`is_muted`), y si Social no responde, no manda el push.
- `_send_push_only`, para los mensajes directos (`/internal/push-events`). No hace ningún chequeo previo.

Resultado de este corte: el usuario ve en Mi cuenta → Notificaciones seis switches. Si apaga uno, deja de recibir el push de ese tipo, pero la notificación sigue apareciendo en la campanita.

## 2. Decisiones aceptadas

| ID | Decisión | Origen |
|---|---|---|
| D1 | El toggle apagado corta **solo el push**. La notificación in-app se crea, agrupa, cuenta y lista igual que hoy. Los DMs no tienen notificación in-app, así que apagarlos corta su único aviso (el mensaje igual llega a la conversación). | Equipo (opción A) |
| D2 | Las preferencias viven en notification-service, en `notification_db`, y se leen dentro del mismo proceso antes de cada push. Se descartó guardarlas en identity (suma una llamada de red por push) y filtrar en los productores (repite la lógica en tres servicios y también suprimiría la notificación in-app, lo que contradice D1). | Equipo (opción 1) |
| D3 | Las citas (`post.quoted`) dependen del toggle **Retweets**: una cita es un repost con comentario. No se agrega un séptimo toggle. | Equipo |
| D4 | Por defecto todo está prendido. Un usuario sin documento de preferencias, o al que le falta un campo, recibe el push. Así los usuarios que ya existen siguen recibiendo lo mismo que hoy, sin migración. | Propuesta, aceptada en la conversación |
| D5 | Si no se pueden leer las preferencias (falla de Mongo), el push no sale y se registra en el log. Es la misma regla que el silenciado. La notificación in-app no se ve afectada. | Propuesta, aceptada en la conversación |
| D6 | La preferencia se lee **al momento de enviar** (en la tarea de fondo), no al recibir el evento. Un cambio aplica a los pushes que se manden después. | Propuesta del diseño |

### Tipo de evento → preferencia

| Evento | Campo | Toggle en la app |
|---|---|---|
| `post.liked` | `likes` | Me gusta |
| `post.reposted`, `post.quoted` | `reposts` | Reposts y citas |
| `post.replied` | `replies` | Respuestas |
| `post.mentioned` | `mentions` | Menciones |
| `social.follow.accepted` | `follows` | Nuevos seguidores |
| `dm.message.created` | `directMessages` | Mensajes directos |

El mapeo vive en un solo lugar (por ejemplo, `app/preferences/types.py`). Un tipo de push que no está en la tabla es un error de programación, no un permiso para mandarlo: el test tiene que fallar si se agrega un tipo con push y sin preferencia.

## 3. Datos

Colección nueva `notification_preferences` en `notification_db`:

```text
notification_preferences
  _id: userId (UUID string, de Identity)
  likes, reposts, replies, mentions, follows, directMessages: bool (todos opcionales)
  updatedAt: datetime UTC
```

- Un documento por usuario, con `_id` = id del usuario. No hace falta un índice nuevo: alcanza con el de `_id`.
- El documento se crea en el primer cambio (upsert). Si no existe, todo vale `true` (D4).
- Solo se guardan los campos que el usuario cambió alguna vez. Al leer, cada campo que falta vale `true`.

## 4. Contrato público

Bearer validado con Identity, como el resto de `/notifications`. El usuario siempre sale del `sub` validado, nunca de la URL ni del body.

### 4.1 `GET /notifications/preferences`

`200`, siempre con los seis campos, incluso para un usuario sin documento:

```json
{
  "likes": true,
  "reposts": false,
  "replies": true,
  "mentions": true,
  "follows": true,
  "directMessages": true
}
```

`503` si Mongo no responde.

### 4.2 `PATCH /notifications/preferences`

Cambio parcial: el body lleva uno o más de los seis campos.

```json
{ "reposts": false }
```

- Responde `200` con las seis preferencias ya actualizadas, en el mismo formato que el `GET`.
- `$set` solo de los campos que llegan, más `updatedAt`, con upsert. Dos cambios casi simultáneos de switches distintos no se pisan.
- `422` con un mensaje fijo si el body está vacío, trae un campo desconocido o un valor que no es booleano estricto (`"false"` o `0` no se aceptan). Se usa un mensaje fijo como en `/internal/events`.
- `503` si Mongo no responde.

Se eligió `PATCH` parcial en lugar de `PUT` completo: la app guarda cada switch al tocarlo, y con un `PUT` un cambio fallido seguido de uno exitoso podía dejar guardado un estado que el usuario nunca eligió.

### 4.3 Rutas en FastAPI

`/notifications/preferences` tiene que declararse antes que las rutas con `/{id}`. Hoy no hay ningún `GET` ni `PATCH /notifications/{id}`, pero el orden evita que "preferences" se lea como un id en el futuro. El `DELETE /notifications/{id}` ya valida un ObjectId, así que "preferences" responde `404` ahí.

### 4.4 Gateway (`api-gateway/src/routes.ts`)

Dos entradas nuevas con `service: 'notification'`, `rewrite: keep` y la misma autenticación que las demás rutas de `/notifications`:

| Métodos | `telemetryPath` | `publicPattern` |
|---|---|---|
| `GET`, `PATCH` | `/api/notifications/preferences` | `/^\/notifications\/preferences\/?$/` |

El patrón de borrado (`/^\/notifications\/[0-9a-fA-F]{24}\/?$/`) no matchea "preferences", así que no hay ambigüedad. Hay que sumar tests del allowlist: que la ruta esté, que exija token y que `DELETE /notifications/preferences` no pase.

## 5. Chequeo antes del push (CA.2)

### 5.1 Notificaciones in-app (`_send_push`)

Orden dentro de la tarea de fondo:

1. Leer la preferencia del destinatario para el tipo de la notificación.
   - Si falla, se registra `"No se pudo leer las preferencias: %s"` con `type(error).__name__` y no se manda el push (D5).
   - Si está apagada, se registra `"Push omitido por preferencia"` y no se manda el push.
2. Recién después, el chequeo de silenciado que existe hoy (`is_muted`). Va primero la preferencia porque es una lectura local y evita una llamada a Social cuando el push no va a salir.
3. Envío por `PushService`, igual que hoy.

Nada de esto cambia el `202`, el guardado, el agrupado (#263), la regla de menciones por hilo ni la deduplicación por `eventId`. Una notificación cuyo push se suprimió por preferencia queda guardada y no se reenvía si después el usuario prende el toggle.

### 5.2 Mensajes directos (`_send_push_only`)

Antes de enviar se lee la preferencia `directMessages` del destinatario, con las mismas reglas de 5.1 (falla o apagado → sin push, con log). El evento sigue registrado en `push_events`, así que un reintento del mismo `eventId` no lo manda después.

Los DMs hoy no consultan el silenciado, y esta historia no cambia eso (ver §7).

### 5.3 Logs

Mismas reglas que el resto del servicio (ADR 0009): plantillas con `%s`, sin valores del usuario. El log de un push omitido no incluye ids de usuario ni el tipo de preferencia en el mensaje. El `event_id` puede ir como argumento, igual que en los logs actuales.

## 6. Mobile (udesa-x-mobile)

- **Entrada:** nueva fila "Notificaciones" en `src/app/settings/index.tsx`, en la lista `options`, después de "Cuentas silenciadas", con un ícono de campana si existe en `Icon` (si no, el más parecido) y chevron.
- **Pantalla:** `src/app/settings/notifications.tsx`, con `AccountScreen` como las demás sub-pantallas de ajustes. Título "Notificaciones" y subtítulo "Elegí qué notificaciones push recibís. Siguen apareciendo en la campanita."
- **Switches:** seis filas con `Switch`, con el mismo estilo que la fila de "Tema oscuro", en este orden: Me gusta, Reposts y citas, Respuestas, Menciones, Nuevos seguidores, Mensajes directos. Cada `Switch` tiene un `accessibilityLabel` igual a su texto.
- **API:** `src/features/notifications/api/preferences.ts` con `getNotificationPreferences()` y `updateNotificationPreferences(partial)`, sobre `authenticatedRequest` y `getNotificationsApiUrl()`, con el mismo mapeo de errores que `api/notifications.ts` (401 → sesión expirada, 5xx → servicio no disponible). Los tipos van en `features/notifications/types.ts`.
- **Comportamiento:**
  - Al entrar se hace el `GET`. Mientras carga, los switches están deshabilitados o se muestra un indicador de carga. Si falla, se muestra el error con un botón "Reintentar".
  - Al tocar un switch, cambia enseguida (optimista) y se manda `PATCH` con solo ese campo. Ese switch queda deshabilitado hasta que llega la respuesta; los demás se pueden seguir tocando.
  - Si el `PATCH` falla, ese switch vuelve a su valor anterior y se muestra el mensaje de error. Si responde bien, la pantalla toma el valor de la respuesta para ese campo.
  - 401 sigue el flujo de sesión expirada que ya usa la app.
- La pantalla no depende del permiso de notificaciones del sistema: las preferencias se guardan aunque el usuario haya negado el permiso.

## 7. Fuera de alcance

- Suprimir la notificación in-app (D1).
- Preferencias por dispositivo, horarios de silencio o "pausar todo".
- Aplicar el silenciado de #44 a los DMs: hoy `_send_push_only` no lo consulta. Es un hueco aparte de esta historia.
- Borrar las preferencias cuando se elimina una cuenta: notification-service no participa hoy de la baja (#9), igual que pasa con sus dispositivos y notificaciones.
- iOS, como en el resto de E.4.

## 8. Dependencias, riesgos y rollback

- **Productores:** follow (social), interacciones y citas (post) y DMs (messaging) ya emiten eventos. Las menciones dependen de #108: hasta que esté, el toggle de Menciones se valida mandando `post.mentioned` directo a `/internal/events`.
- **Riesgo:** con D5, una caída de Mongo corta todos los pushes. Ya pasa hoy, porque los dispositivos están en la misma base.
- **Rollback:** revertir el código en los tres repos. La colección `notification_preferences` puede quedar: una versión anterior la ignora y vuelve a mandar todos los pushes. El Gateway anterior responde `404` a las rutas nuevas, y la pantalla de la app muestra el error.

## 9. Criterios de aceptación

| ID | Criterio | Origen |
|---|---|---|
| AC.1 | `GET /notifications/preferences` de un usuario sin documento devuelve los seis campos en `true`. | CA.1, D4 |
| AC.2 | `PATCH` con un campo lo guarda, responde las seis preferencias y un `GET` posterior lo refleja. Los otros campos no cambian. Dos `PATCH` de campos distintos dejan los dos cambios. | CA.1 |
| AC.3 | `PATCH` con body vacío, un campo desconocido o un valor no booleano responde `422` con un mensaje fijo y no guarda nada. Sin token, o con token inválido, responde `401`. Un usuario no puede leer ni cambiar las preferencias de otro. | 4.2 |
| AC.4 | Para cada fila de la tabla de §2: con el toggle apagado, un evento nuevo de ese tipo crea la notificación in-app (salvo DMs) y no manda push. Con el toggle prendido, el push sale como hoy. Apagar `reposts` suprime tanto `post.reposted` como `post.quoted`. | CA.2, D1, D3 |
| AC.5 | Si falla la lectura de preferencias, no hay push, la notificación queda guardada y el evento responde `202`. | D5 |
| AC.6 | Con la preferencia apagada no se consulta a Social (`is_muted` no se llama). Con la preferencia prendida, el silenciado sigue suprimiendo el push. | 5.1 |
| AC.7 | Hay un test que falla si existe un tipo con mensaje push en `messages.py` sin preferencia asociada. | §2 |
| AC.8 | El Gateway expone `GET` y `PATCH /api/notifications/preferences` con autenticación y rechaza otros métodos. | 4.4 |
| AC.9 | En la app, Mi cuenta → Notificaciones muestra los seis switches con el estado del servidor. Tocar uno lo guarda; si el guardado falla, vuelve a su valor y muestra el error. | CA.1, #153 |
| AC.10 | E2E: con la app y el backend, apagar cada toggle suprime su push y prenderlo lo vuelve a habilitar (ver §10). | #49 "Integración / E2E" |
| AC.11 | Las suites y los gates de cobertura de los tres repos quedan en verde. | DoD |

## 10. Validación

- **notification-service:** `ruff check app tests`, `ruff format --check app tests`, `pytest tests/unit --cov=app --cov-fail-under=85` y `pytest tests/integration`. AC.4 se prueba en integración con Mongo real y `PUSH_GATEWAY=fake`, recorriendo los siete tipos de evento con el toggle apagado y prendido.
- **udesa-x (Gateway):** `npm run lint`, `npm run build` y `npm run test:coverage` en `api-gateway/`.
- **udesa-x-mobile:** `npm run lint`, `npm run typecheck`, `npm run test:coverage` y `npm run test:component`, con tests de la pantalla para carga, error con reintento, cambio exitoso y reversión ante una falla.
- **E2E local:** stack levantado con push fake. Para cada toggle: apagarlo desde la app, disparar el evento (acción real o `curl` a `/internal/events` / `/internal/push-events`) y verificar que el registro del push fake no lo tiene y la campanita sí. Prenderlo, repetir y verificar que el push aparece.
- **E2E real (Android, development build):** como mínimo un tipo de post (like), follow y DM con el toggle apagado y prendido, con push real recibido o ausente. Se registra como evidencia en `docs/evidence/49-…/`. Las menciones quedan con la validación local hasta #108.

## 11. Impacto en documentación

- notification-service: `README.md` (colección, rutas y regla de preferencias) y `AGENTS.md` (orden preferencia → silenciado → envío, D5 y el test de AC.7).
- udesa-x: índice de specs en `docs/README.md`, y en `65-base-de-notificaciones.md` las dos rutas públicas nuevas en la tabla de §5.
- udesa-x-mobile: `README.md`, si lista las pantallas de ajustes.
