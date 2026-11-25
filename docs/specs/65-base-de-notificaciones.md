# Spec — #65 [SPIKE] Base técnica de notificaciones push e in-app

Estado: aceptada con el ADR 0007 (2026-10-26) · actualizada en Sprint 10 · Issue: tds-gx-2s2026/udesa-x#65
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
| `post.mentioned` | post (#108) | Mención con `@handle` en un post, respuesta o cita. Lleva `threadId` y `preview`: ver [spec 48](48-notificacion-de-mencion.md) | `POST` (el que menciona) | E.4 H4 |

Reglas para los productores:

- No se emite si el actor y el destinatario son la misma persona.
- No se emite si el destinatario bloqueó al actor. Social lo sabe directo; post ya chequea la visibilidad antes de aceptar la interacción.
- No se manda si la acción se deshizo antes del envío: social descarta el evento cuando el follow `ACCEPTED` ya no existe (dejó de seguir o hubo un bloqueo, que borra los follows).
- `actorUsername` lo completa el productor **al mandar** el evento, no al guardarlo en el outbox: social no conoce el handle, y así el follow no suma una llamada a identity. El proceso del outbox lo pide a identity en lote justo antes de enviar; si identity no responde, reintenta, y si no devuelve al actor (cuenta eliminada o suspendida), descarta el evento. Notificaciones guarda ese valor: un cambio de handle posterior no cambia las notificaciones ya creadas.
- La navegación usa `target`, nunca una URL que mande el productor.

## 3. Outbox en social y post

| Servicio | Dónde | Campos |
|---|---|---|
| social | Tabla `notification_outbox` (Alembic) | `event_id` (PK), `payload` (JSONB), `created_at`, `sent_at`, `attempts`, `next_attempt_at` |
| post | Colección `notificationOutbox` | Los mismos, con índice por `sentAt` y `nextAttemptAt` |

- El evento se escribe en la **misma transacción** que el follow o el like. En post, el like y su evento van en una transacción de Mongo (Atlas lo soporta).
- Un proceso del servicio toma hasta 50 pendientes cada 5 segundos y los manda de a uno. La transacción que los toma (`FOR UPDATE SKIP LOCKED`) se cierra antes de las llamadas por red: los deja reservados unos minutos y el resultado se guarda en otra transacción corta. Con `2xx` marca `sent_at`. Si falla, espera más en cada intento (5 s, 30 s, 2 min y después cada 10 min), sin tope de intentos.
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
| POST | `/internal/events` | `202`. Un `eventId` repetido también devuelve `202`, sin duplicar. Un evento del mismo actor, tipo y `target` dentro de las 24 h se agrupa en la notificación existente, sin push (#263) |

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
| GET | `/notifications/preferences` | Preferencias de push por tipo; todas `true` por defecto ([spec 49](49-preferencias-de-notificacion.md)) | E.4 H5 |
| PATCH | `/notifications/preferences` | Cambia una o más preferencias de push | E.4 H5 |

## 6. Push con FCM

- El backend usa Firebase Admin para Python (FCM HTTP v1). La credencial de la cuenta de servicio va en un Secret de Kubernetes, completado desde GitHub Secrets como los demás.
- El push lleva `title`, `body` (por ejemplo, "@juan le dio Me gusta a tu post") y en `data` el `target` para el deep link (H1 CA.2 y H2 CA.2).
- Si FCM responde `UNREGISTERED` o `SENDER_ID_MISMATCH`, el token se borra (H1 CA.4). `INVALID_ARGUMENT` indica un mensaje mal armado, no un token inválido: se registra en el log y el token queda. Ante errores transitorios (`UNAVAILABLE`, `INTERNAL` o cuota) se reintenta y el dispositivo queda activo.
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

| # | Trabajo | Historia | PR |
|---|---|---|---|
| 1 | Scaffold de `notification-service`: repo, FastAPI, Mongo, auth con identity, CI con cobertura del 85% y Dockerfile. Los manifiestos van aparte | Base | notification-service#1 |
| 2 | `POST /internal/events` idempotente: guarda la notificación y manda el push | H1 (#145) | notification-service#3 |
| 3 | Dispositivos y adaptador de FCM, con el fake (H1 CA.3 y CA.4) | H1 (#145) | notification-service#2 |
| 4 | Outbox y evento de follow en social | H1 (#145) | social-service#27 |
| 5 | API del centro sobre la colección `notifications`: listar de a 20, contador de no leídas, marcar leídas y borrar | H3 (#146) | |
| 6 | Outbox y eventos de like, respuesta y repost en post, y sus textos en `/internal/events` | H2 (#144) | |
| 7 | Rutas del Gateway | H1 y H3 | |
| 8 | Mobile: development build, registro del token, deep links y pantalla del centro | H1 (#148), H2 (#151) y H3 (#152) | |

## 10. Preguntas abiertas para el equipo y el tutor

1. **¿Aprobamos el ADR 0007** (servicio nuevo, HTTP con outbox) o preferimos SQS? Resuelta: se aprobó el 2026-10-26.
2. **Firebase:** Fran crea el proyecto UdeSA-X con su cuenta personal o una cuenta del equipo. Se registra la app Android `ar.edu.udesa.udesax`. `google-services.json` configura mobile; la clave de cuenta de servicio pertenece exclusivamente al backend y se carga como Secret en el despliegue #267. Fran creó el proyecto y proporcionó localmente ambos JSON el 02/11/2026; se verificó que corresponden al mismo proyecto y al package Android acordado, sin publicar sus contenidos. La credencial ya se cargó en GitHub Secrets con autorización explícita de Fran; su montaje en el pod sigue pendiente en #267; no se usan cuentas de SWL Consulting.
3. **Plataforma de validación:** primera entrega y prueba real en Android, según autorización de Fran del 02/11/2026 para avanzar ante la falta de respuestas. iOS queda pendiente: `expo-notifications` entrega APNs en esa plataforma y no se registra ese token como si fuera FCM.
4. **Deshacer:** para el MVP no se borra una notificación ya creada al sacar un like o dejar de seguir. Se mantiene el descarte de eventos deshechos antes del envío (sección 2). Se adopta la propuesta existente con la autorización de Fran del 02/11/2026; no implica una nueva aprobación colectiva.
5. **Citas:** el Sprint 10 incluye #32 (BACK #119, FRONT #120). H2 mantiene ese criterio; no se da por cumplido sin la integración de citas. Si no llega, debe resolverse explícitamente con el tutor antes de cerrar #46.
6. **Reparto:** cada fila de la tabla de la sección 9 va con su historia. La recepción de eventos (fila 2) quedó con H1 porque es la que conecta el outbox con el push; la API y la pantalla del centro (filas 5 y 8) van con H3, sobre la misma colección `notifications` y sus índices.
7. **Infraestructura del grupo:** repo y ECR `tds-group-2/notification-service` creados. El rol OIDC existente admite ese repositorio y hay capacidad en la cuota del namespace. Se cargaron en GitHub Secrets los parámetros AWS, Firebase y la clave interna, con autorización explícita de Fran. Fran creó `notification_service` en el Atlas existente para `notification_db`; `MONGODB_URI` se cargó con autorización explícita de Fran. El despliegue productivo del 02/11/2026 conecta a Atlas desde EKS: pod 1/1, `/health` 200, registro de dispositivos y persistencia de eventos verificados. El timeout local no se reproduce en EKS. El permiso exclusivo `readWrite` sobre `notification_db` se configuró en Atlas; no se inspeccionaron privilegios efectivos con `connectionStatus` desde el host. La configuración y el despliegue se integraron mediante notification-service#8; evidencia productiva en [el informe](../evidence/45-production-2026-11-02/README.md). El usuario AWS del grupo tiene lectura en EKS: aplica el workflow de deploy después de revisión e integración en main.

## 11. Criterio de cierre de #65

Se cierra cuando el equipo acepta el ADR 0007, responde las preguntas de la sección 10 y cada trabajo de la sección 9 tiene un tracker de implementación (se reutilizan los existentes). No implica que H1, H2 o H3 estén hechas.


## 12. Seguimiento del Sprint 10 (02/11/2026)

Fran autorizó avanzar con las opciones más adecuadas ante la falta de respuestas
en las issues. Las decisiones anteriores registran esa autorización, sin
atribuirle al equipo respuestas que no existen.

Los trabajos de la sección 9 tienen trackers existentes; no se crean duplicados:

| Filas | Tracker | Evidencia / pendiente |
|---|---|---|
| 1 | #65 | notification-service#1 mergeado |
| 2–3 | #145 | notification-service#2 y #3 mergeados |
| 4 | #145 | social-service#27 mergeado |
| 5 | #146 | notification-service#4 y #6 mergeados |
| 6 | #144 | notification-service#7 mergeado; #5 cerrado como reemplazado; integración de post fuera de la validación de follow |
| 7 | #146 / #47 | udesa-x#261 mergeado |
| 8 | #148 / #151 / #152 | #148 integrado y validado con FCM real contra producción; centro #152 implementado |
| Despliegue | #267 | notification-service#8 y social-service#29 integrados; deploy productivo, health y follow verificados |

Las decisiones se integraron mediante #271. La evidencia local y productiva de
#45/#148 está enlazada en el índice; el cierre de los trackers debe conservar
la distinción entre invalidez inspeccionada en local y entrega validada en EKS.

### Preparación manual de Firebase

1. Crear el proyecto **UdeSA-X** en Firebase Console con cuenta personal/equipo.
2. Registrar la app Android con package **`ar.edu.udesa.udesax`** y descargar
   `google-services.json` fuera de Git. La build usa `GOOGLE_SERVICES_JSON` con
   la ruta absoluta a ese archivo.
3. En Configuración del proyecto → Cuentas de servicio, generar la clave JSON
   para el backend. Guardarla fuera del repo y del chat; la carga de GitHub
   Secrets y el montaje de `FIREBASE_CREDENTIALS_PATH` corresponden a #267.
   La clave privada nunca se incluye en mobile ni en `EXPO_PUBLIC_*`.
4. Usar un Android físico o emulador con Google Play Services, instalar la build
   nativa y verificar el recorrido descrito en la sección 8 cuando #267 esté listo.

Referencias oficiales: [alta Android](https://firebase.google.com/docs/android/setup),
[credencial del servidor](https://firebase.google.com/docs/admin/setup),
[Expo Notifications SDK 57](https://docs.expo.dev/versions/v57.0.0/sdk/notifications/).

La evidencia Android local de #45/#148 se registra [aquí](../evidence/45-android-2026-11-02/README.md): foreground, background, arranque sin proceso, rotación real, rechazo del token anterior y logout. No reemplaza la validación productiva.
