# Spec — #65 [SPIKE] Base técnica de notificaciones push e in-app

Estado: propuesta para acordar con el equipo y el tutor · Sprint 9 · Issue: tds-gx-2s2026/udesa-x#65
Alcance: transversal (notification-service nuevo, social-service, post-service, API Gateway, udesa-x-mobile)

La decisión de arquitectura está en el [ADR 0007](../adr/0007-notificaciones-en-servicio-propio-con-outbox.md). Esta spec baja esa decisión a contratos, datos, configuración y pruebas, para que H1 ([#45](https://github.com/tds-gx-2s2026/udesa-x/issues/45)), H2 ([#46](https://github.com/tds-gx-2s2026/udesa-x/issues/46)) y H3 ([#47](https://github.com/tds-gx-2s2026/udesa-x/issues/47)) se puedan implementar sin volver a decidir la base.

Actualiza la propuesta del 29/08 en #65, que usaba RabbitMQ: no tenemos broker ([ADR 0004](../adr/0004-llamadas-internas-por-http-con-api-key.md)).

---

## 1. Recorrido

```mermaid
sequenceDiagram
    participant S as social / post
    participant O as outbox (misma base)
    participant N as notification-service
    participant DB as notification_db (Atlas)
    participant F as FCM
    participant M as App mobile

    S->>O: follow / like + evento, en la misma transacción
    S->>N: POST /internal/events (API key), cada pocos segundos
    N->>DB: guarda la notificación (eventId único)
    N-->>S: 202
    S->>O: marca el evento como enviado
    N->>F: push a los dispositivos activos del destinatario
    F-->>M: notificación del sistema
    M->>N: GET /api/notifications (vía Gateway)
```

## 2. Eventos

Social y post los escriben en su `outbox`. Notificaciones los recibe en `POST /internal/events`.

```json
{
  "eventId": "uuid",
  "type": "social.follow.accepted",
  "occurredAt": "2026-10-22T15:04:05Z",
  "actorId": "uuid",
  "actorUsername": "@juan",
  "recipientId": "uuid",
  "target": { "type": "PROFILE", "id": "uuid" }
}
```

| Tipo | Productor | Cuándo | `target` | Historia |
|---|---|---|---|---|
| `social.follow.accepted` | social | Follow a una cuenta pública, o solicitud aprobada | `PROFILE` del seguidor | H1 |
| `post.liked` | post | Like a un post de otro | `POST` | H2 |
| `post.replied` | post | Respuesta a un post de otro | `POST` (la respuesta) | H2 |
| `post.reposted` | post | Repost de un post de otro | `POST` (el original) | H2 |

Reglas para los productores:

- No se emite si el actor y el destinatario son la misma persona.
- No se emite si el destinatario bloqueó al actor. Social lo sabe directo; post ya chequea la visibilidad antes de aceptar la interacción.
- `actorUsername` lo completa el productor **al mandar** el evento, no al guardarlo en el outbox: social no conoce el handle, y así el follow no suma una llamada a identity. El proceso del outbox lo pide a identity en lote justo antes de enviar; si identity no responde, reintenta, y si no devuelve al actor (cuenta eliminada o suspendida), descarta el evento. Notificaciones guarda ese valor: un cambio de handle posterior no cambia las notificaciones ya creadas.
- La navegación usa `target`, nunca una URL que mande el productor.

## 3. Outbox en social y post

| Servicio | Dónde | Campos |
|---|---|---|
| social | Tabla `notification_outbox` (Alembic) | `event_id` (PK), `payload` (JSONB), `created_at`, `sent_at`, `attempts`, `next_attempt_at` |
| post | Colección `notificationOutbox` | Los mismos, con índice por `sentAt` y `nextAttemptAt` |

- El evento se escribe en la **misma transacción** que el follow o el like. En post, el like y su evento van en una transacción de Mongo (Atlas lo soporta).
- Un proceso del servicio toma hasta 50 pendientes cada 5 segundos y los manda de a uno. Con `2xx` marca `sent_at`. Si falla, espera más en cada intento (5 s, 30 s, 2 min y después cada 10 min), sin tope de intentos.
- Los enviados se borran a los 7 días.

## 4. Datos de notification-service (`notification_db`)

```text
notifications
  _id, eventId (único), recipientId, actorId, actorUsername,
  type, target { type, id }, createdAt, readAt?, deletedAt?
  índices: (recipientId, deletedAt, createdAt desc, _id), (recipientId, readAt)

devices
  _id, userId, installationId, token (único), platform (ANDROID | IOS),
  active, lastSeenAt, createdAt
  único: (userId, installationId)
```

## 5. Contratos

**Internos** (API key, no se publican en el Gateway):

| Método | Ruta | Respuesta |
|---|---|---|
| POST | `/internal/events` | `202`. Un `eventId` repetido también devuelve `202`, sin duplicar |

**Públicos** (Bearer validado con identity, a través de `/api/notifications/...`):

| Método | Ruta | Qué hace | Historia |
|---|---|---|---|
| PUT | `/devices/{installationId}` | Alta o actualización del token de FCM (rotación) | H1 CA.3 |
| DELETE | `/devices/{installationId}` | Desactiva el dispositivo al cerrar sesión | H1 |
| GET | `/notifications?cursor=` | Páginas de 20, de la más reciente a la más vieja | H3 CA.3 |
| GET | `/notifications/unread-count` | Para el indicador de la campanita | H3 CA.1 |
| PATCH | `/notifications/{id}/read` | Marca una como leída (también al tocar el push) | H3 |
| POST | `/notifications/read-all` | Marca todas como leídas | H3 CA.2 |
| DELETE | `/notifications/{id}` | Borrado lógico (`deletedAt`) | H3 CA.4 y CA.5 |

## 6. Push con FCM

- El backend usa Firebase Admin para Python (FCM HTTP v1). La credencial de la cuenta de servicio va en un Secret de Kubernetes, completado desde GitHub Secrets como los demás.
- El push lleva `title`, `body` (por ejemplo, "@juan le dio Me gusta a tu post") y en `data` el `target` para el deep link (H1 CA.2 y H2 CA.2).
- Si FCM responde `UNREGISTERED`, o `INVALID_ARGUMENT` por el token, el dispositivo se desactiva (H1 CA.4). Ante errores transitorios (`UNAVAILABLE`, `INTERNAL` o cuota) se reintenta y el dispositivo queda activo.
- `PUSH_GATEWAY=fake` reemplaza FCM por un registro en memoria para desarrollo y CI: permite simular un envío exitoso, un token inválido o un error transitorio sin credenciales.

## 7. Mobile

- `expo-notifications` en una **development build**: Expo Go no recibe push remoto (lo mismo que ya pasaba con el link de reseteo de #234).
- Después del login pide el permiso, obtiene el token nativo de FCM y hace `PUT /devices/{installationId}`. Repite al abrir la app y cuando el token rota (H1 CA.3). Al cerrar sesión hace `DELETE`.
- Tocar el push abre el perfil (`PROFILE`) o el post (`POST`) y marca la notificación como leída.

## 8. Desarrollo local y pruebas

- El `docker compose` de notification-service levanta el servicio y un MongoDB, con `PUSH_GATEWAY=fake`.
- **Unitarios:** mapeo de evento a notificación, textos por tipo, leída y borrado, clasificación de errores de FCM.
- **Integración (Mongo real):** `eventId` duplicado, páginas de 20 con cursor estable, contador de no leídas, rotación de token.
- **Outbox (social y post):** el evento se guarda con el cambio o no se guarda; reintentos con notificaciones caído.
- **E2E local:** follow o like → outbox → `/internal/events` → notificación en el centro → registro del push fake.
- **E2E real:** development build de Android, follow y like reales, push recibido con la app abierta, en segundo plano y cerrada, y deep link correcto.

## 9. Issues de implementación propuestos

1. Scaffold de `notification-service`: repo, FastAPI, Mongo, auth con identity, CI con cobertura del 85%, Dockerfile y manifiestos.
2. `POST /internal/events` idempotente, y la API del centro (H3).
3. Dispositivos y adaptador de FCM, con el fake (H1 CA.3 y CA.4).
4. Outbox y evento de follow en social (H1).
5. Outbox y eventos de like, respuesta y repost en post (H2).
6. Rutas del Gateway.
7. Mobile: development build, registro del token, deep links y centro (H1, H2 y H3).

## 10. Preguntas abiertas para el equipo y el tutor

1. **¿Aprobamos el ADR 0007** (servicio nuevo, HTTP con outbox) o preferimos SQS?
2. **Firebase:** ¿quién crea el proyecto y carga la credencial en GitHub Secrets?
3. **iOS:** el push en iOS necesita una cuenta paga de Apple Developer. ¿Validamos el push real sólo en Android?
4. **Deshacer:** si alguien saca el like o deja de seguir, ¿se borra la notificación? La propuesta es no borrarla (MVP).
5. **Citas:** H2 menciona "Cita", pero post no tiene citas. ¿Queda fuera hasta que exista esa historia?
6. **Reparto con H3:** Martín tiene el centro (#47). La propuesta es que Fran haga los issues 1, 3, 4, 5 y 6, y Martín el 2 y la parte del centro del 7. Los dos trabajan sobre el mismo repo nuevo.
7. **Infraestructura del grupo:** ¿quién puede crear el repo en la organización, el repo de ECR `tds-group-2/notification-service` y el usuario de la base en Atlas?

## 11. Criterio de cierre de #65

Se cierra cuando el equipo acepta el ADR 0007, responde las preguntas de la sección 10 y se crean los issues de la sección 9. No implica que H1, H2 o H3 estén hechas.
