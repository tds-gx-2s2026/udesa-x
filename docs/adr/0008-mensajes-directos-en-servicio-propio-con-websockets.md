# ADR 0008: Los mensajes directos viven en un servicio propio y se entregan por WebSocket

- Estado: aceptado
- Aprobación: Fran, 2026-11-16. Confirma servicio propio, una réplica, REST para envío y WebSocket de recepción, bloqueo que impide enviar y push sin texto ni entrada in-app.
- Propuesta: 2026-11-05, en [#135](https://github.com/tds-gx-2s2026/udesa-x/issues/135)
- Escrita: 2026-11-05

## Contexto

La historia [#40](https://github.com/tds-gx-2s2026/udesa-x/issues/40) pide conversaciones privadas con reglas de permiso, historial persistente, push si el receptor no está conectado y paginación. Ningún servicio actual es dueño de ese dominio: social es dueño del grafo, post de los posts y notification de las notificaciones, no de los hechos que las disparan ([ADR 0007](0007-notificaciones-en-servicio-propio-con-outbox.md)).

Todos los criterios de la historia se podían cumplir con polling. El tutor indicó que WebSocket es la mejor opción para este caso, evaluando el costo. El costo principal está en el Gateway: valida cada request ([ADR 0003](0003-gateway-unica-entrada-y-sesion-en-cada-request.md)), pero Node emite el `upgrade` fuera de Express, así que un proxy suscripto a ese evento se saltea el rate limit, la allowlist, la autenticación y el borrado de headers.

## Decisión

- Un servicio nuevo, `messaging-service`, en su propio repo, con Python y FastAPI. Es dueño de conversaciones, mensajes y estado de lectura.
- Su base es `messaging_db` en la instancia RDS que ya usan identity y social, con un usuario propio. Es PostgreSQL porque RDS no ofrece MongoDB y el modelo necesita unicidad por par de usuarios y orden por conversación ([ADR 0002](0002-una-base-por-servicio.md)).
- **Enviar es un `POST`; el WebSocket es sólo de bajada.** Cada envío pasa por el Gateway como cualquier request. Un mensaje recibido por el socket cierra la conexión.
- **La base es la fuente de verdad y el WebSocket es un aviso que se puede perder.** Al reconectar, la app pide con un `GET` los mensajes posteriores al último `seq` que vio. Cada conversación numera sus mensajes con la fila bloqueada, para que el orden de `seq` coincida con el de los commits y ese `GET` no se saltee ninguno.
- **El handshake atraviesa la app de Express del Gateway.** Aplica los mismos controles que cualquier request y cuenta en el mismo rate limit. Sólo las rutas marcadas `websocket` lo aceptan.
- **El servicio revalida la sesión de cada conexión cada 60 segundos** con identity, y la cierra si falla o si identity no responde. Una conexión abierta ya no pasa por el Gateway.
- **El push sale por outbox**, en la misma transacción que el mensaje ([ADR 0007](0007-notificaciones-en-servicio-propio-con-outbox.md)), y sólo si el receptor no tiene una conexión abierta. No lleva el texto del mensaje, ni crea una entrada en el centro de notificaciones.
- **Las conexiones viven en memoria, con una réplica**, detrás de la interfaz `ConnectionRegistry`. Hasta 5 por usuario: la sexta cierra la más vieja.

## Alternativas descartadas

- **Polling con REST y push:** cumple los criterios y sin tocar el Gateway, pero los mensajes tardan segundos y descarta funciones como "escribiendo…". Es lo que queda si el WebSocket se cae: la app igual trae los mensajes con el `GET`.
- **Enviar por el WebSocket:** habría que reimplementar por mensaje el rate limit, las confirmaciones y los errores que el `POST` ya tiene.
- **SSE:** también necesita soporte en el Gateway para una conexión larga, sin las ventajas de un estándar bidireccional si después se suman más eventos.
- **Suscribir el proxy con `ws: true`:** es lo más corto, pero deja el handshake fuera de todos los controles.
- **Dentro de social-service:** simplifica verificar los follows, pero mezcla dominios y un deploy o una falla de mensajes cortaría también follows y bloqueos, de los que depende el feed.
- **Postgres `LISTEN/NOTIFY` o Redis pub/sub para varias réplicas:** hoy corre una réplica por servicio. Si hiciera falta escalar, `LISTEN/NOTIFY` es el siguiente paso porque no suma infraestructura.

## Consecuencias

- Pasamos a cinco servicios de backend: hay que crear el pipeline de CI/CD, el repo de ECR y los manifiestos, y consume un pod más de la cuota del namespace.
- `messaging-service` no puede tener más de una réplica sin reemplazar el registro de conexiones.
- Cada deploy del Gateway o del servicio corta todas las conexiones (estrategia `Recreate`). La app tiene que reconectar con espera creciente y recuperar con el `GET`.
- Una sesión revocada puede seguir recibiendo mensajes hasta 60 segundos, y una conexión perdida sin aviso puede tardar hasta unos 40 segundos en detectarse. En ese lapso puede faltar un push; el mensaje no se pierde.
- Si identity no responde, se cierran las conexiones al revalidar: se elige no entregar contenido privado sin verificar la sesión.
- Identity tiene que sumar a messaging a los servicios que avisa en una baja ([ADR 0005](0005-baja-de-cuenta-con-reconciliacion.md)).

Fuentes: issue [#135](https://github.com/tds-gx-2s2026/udesa-x/issues/135) y la [spec #135](../specs/135-mensajes-directos.md).
