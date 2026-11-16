# Spec #135: Mensajes directos (backend)

Estado: decisiones del ADR 0008 confirmadas por Fran el 16/11/2026; implementación integrada pendiente de los PRs y validaciones indicados abajo. Las decisiones de arquitectura están en el [ADR 0008](../adr/0008-mensajes-directos-en-servicio-propio-con-websockets.md).

## Reglas

- **Permiso para enviar (CA.1):** ambos se siguen mutuamente, o el receptor habilitó "Permitir DMs de cualquiera". Se revalida al abrir una conversación y en cada envío.
- **Bloqueos:** un bloqueo en cualquier sentido impide enviar, aunque se cumpla CA.1. Esta regla no está en la historia y se agregó por decisión de esta spec.
- **Historial:** perder el permiso impide enviar, no leer lo que ya existe.
- **Contenido:** sólo texto, de 1 a 1000 caracteres. No se puede editar ni borrar.
- **No leídos:** cada participante guarda hasta qué `seq` leyó. El otro no ve esa información.
- **Baja de cuenta:** se borran todos los mensajes del usuario. El otro participante conserva los suyos. Una conversación sin mensajes se elimina.

## API pública (a través del Gateway)

Todas las rutas requieren `Authorization: Bearer`. El usuario sale siempre del token validado.

| Método | Ruta | Respuesta |
|---|---|---|
| `POST` | `/api/conversations` | Body `{recipientId}`. Abre o devuelve la conversación. `200`, `403` sin permiso, `422` consigo mismo |
| `GET` | `/api/conversations?limit&cursor` | `{items, nextCursor}`, por actividad reciente. Omite las conversaciones sin mensajes |
| `GET` | `/api/conversations/:id/messages?limit&before&after` | `{items, hasMore}`, siempre por `seq` ascendente |
| `POST` | `/api/conversations/:id/messages` | Body `{clientMessageId, text}`. `201` creado, `200` reintento, `403` sin permiso |
| `POST` | `/api/conversations/:id/read` | Body `{lastReadSeq}`. `204`. Nunca retrocede ni pasa del último mensaje |
| `GET` (WebSocket) | `/api/ws/messages` | Ver la [guía del protocolo](https://github.com/tds-gx-2s2026/messaging-service/blob/main/docs/websocket-mobile.md) |

- Una conversación inexistente o ajena responde siempre el mismo `404`.
- Si no se pueden verificar los permisos, o identity o la base no responden, se responde `503`.
- **Paginación (CA.4):** sin cursor devuelve los últimos 50, el máximo por página. `before=<seq>` trae los anteriores; `after=<seq>`, los posteriores, para recuperar al reconectar.
- **Reintentos:** `clientMessageId` lo genera la app. Reintentar con el mismo id devuelve el mensaje original y no publica ni genera otro push.

## Contratos internos

`messaging-service` usa estas rutas de sus servicios dueños. Están implementadas en PRs de la #135 de cada repo; qué falta desplegar está en [Estado de las dependencias](#estado-de-las-dependencias).

### social-service

`GET /internal/users/:a/relationship/:b`, con API key.

```json
{ "mutualFollow": true, "blocked": false }
```

`blocked` es verdadero si existe un bloqueo en cualquiera de los dos sentidos. `mutualFollow` sólo cuenta follows aceptados en ambos sentidos.

### identity-service

`GET /internal/users/:id/dm-preferences`, con API key. Depende de [#81](https://github.com/tds-gx-2s2026/udesa-x/issues/81).

```json
{ "allowDmsFromAnyone": false }
```

`404` si la cuenta no existe o está eliminada. messaging lo trata como "no permite". Hasta que se implemente #81, la ruta responde siempre `false`: sólo se puede escribir con follow mutuo.

Identity también tiene que agregar a messaging a los servicios que avisa en una baja: `POST /internal/users/:id/deleted`, con API key. La ruta ya existe y es idempotente ([ADR 0005](../adr/0005-baja-de-cuenta-con-reconciliacion.md)).

### notification-service

`POST /internal/push-events`, con API key. Envía el push sin crear una notificación in-app.

```json
{
  "eventId": "uuid",
  "type": "dm.message.created",
  "occurredAt": "2026-11-05T12:00:00+00:00",
  "actorId": "uuid",
  "actorUsername": "ana",
  "recipientId": "uuid",
  "target": { "type": "CONVERSATION", "id": "uuid" }
}
```

Tiene que deduplicar por `eventId`, porque el outbox reintenta. El texto del push sería "`actorUsername` te envió un mensaje"; el contenido del mensaje nunca se manda a FCM.

## Estado de las dependencias

Al 16/11/2026, `messaging-service` está desplegado en EKS con `messaging_db` en RDS (creada por "RDS - preparar bases", #254) y la migración inicial aplicada. Para usarlo desde la app falta mergear y desplegar:

| Pieza | Dónde | Mientras no se despliega |
|---|---|---|
| Rutas REST y WebSocket, y su telemetría | Gateway, este PR (#274) | La app recibe `404` |
| `GET /internal/users/:a/relationship/:b` | social-service, `feat/135-relacion-dm` | Abrir una conversación o enviar responde `503` |
| `dm-preferences` y aviso de baja a messaging | identity-service, `feat/135-dm-identity` | Abrir o enviar responde `503`, y una baja no borra los mensajes |
| `POST /internal/push-events` | notification-service, `feat/135-push-mensajes` | Los pushes quedan en el outbox y se reintentan cada 10 minutos |
| Pantallas de mensajes y conexión al WebSocket | udesa-x-mobile, `feat/135-mensajes-directos` | No hay forma de usarlo desde la app |

## Fuera de alcance

- Imágenes, "visto", "escribiendo…", grupos y borrado de mensajes por parte del usuario.
- "Permitir DMs de cualquiera" como preferencia editable: es #81.

## Cómo se valida

| Criterio | Evidencia | Falta |
|---|---|---|
| CA.1 | `tests/unit/test_permissions.py` y `tests/integration/test_conversations_api.py`, con social e identity falsos. Prueba local de punta a punta con identity, social y notification reales (31 de 31 comprobaciones) | Probarlo en EKS. "Cualquiera" depende de #81 |
| CA.2 | Tests de integración contra PostgreSQL, y la migración inicial aplicada en RDS | Enviar un mensaje en EKS |
| CA.3 | `tests/integration/test_websocket.py` y `test_outbox.py`. Prueba local con la app en un emulador de Android: recepción en tiempo real, reconexión tras una caída de messaging y push entregado después de una caída de notification | El push en un build de Android contra EKS |
| CA.4 | `test_ca4_loads_latest_50_and_paginates_older` y la pantalla de conversación de la app | — |
| Gateway | `api-gateway/test/integration/websocket.test.ts` y `websocket-telemetry.test.ts` | Probarlo detrás del ALB |
