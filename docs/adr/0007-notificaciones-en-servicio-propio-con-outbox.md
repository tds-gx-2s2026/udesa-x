# ADR 0007: Las notificaciones viven en un servicio propio y reciben los eventos por HTTP con outbox

- Estado: aceptada
- Propuesta: 2026-10-22, en el spike [#65](https://github.com/tds-gx-2s2026/udesa-x/issues/65)
- Decidida: 2026-10-26, al aprobar el spike en [#256](https://github.com/tds-gx-2s2026/udesa-x/pull/256)
- Escrita: 2026-10-22

## Contexto

La épica E.4 pide avisarle a un usuario cuando alguien lo sigue (H1) o interactúa con un post suyo (H2), por push con FCM y en un centro dentro de la app (H3). Los hechos que disparan una notificación pasan en social (follows) y en post (likes, respuestas y reposts), pero ninguno de los dos es dueño de las notificaciones.

La propuesta de arquitectura del 8 de agosto planteaba un `notification-service` en Python que recibiera mensajes de los otros servicios por RabbitMQ. Después decidimos no sumar un broker: hoy los servicios se llaman por HTTP en rutas `/internal` con API key ([ADR 0004](0004-llamadas-internas-por-http-con-api-key.md)), y la baja de cuenta se propaga con reintentos ([ADR 0005](0005-baja-de-cuenta-con-reconciliacion.md)).

El problema de fondo es no perder ni duplicar una notificación: si social registra un follow y notificaciones está caído, el aviso tiene que llegar igual, y una sola vez.

## Decisión

- Un servicio nuevo, `notification-service`, en su propio repo, con Python y FastAPI. Es dueño de las notificaciones in-app (leída, no leída y borrado lógico), de los dispositivos registrados para push y del envío a FCM.
- Su base es `notification_db` en el cluster de MongoDB Atlas que ya usa post. Es una base aparte: post no la lee y notificaciones no lee la de post ([ADR 0002](0002-una-base-por-servicio.md)).
- Social y post siguen siendo dueños de los hechos. Cuando pasa algo que se notifica, guardan un evento en una tabla o colección `outbox`, **en la misma transacción** que el cambio. Un proceso del mismo servicio manda los pendientes a `POST /internal/events` de notificaciones, con API key, y los marca como enviados cuando recibe un `2xx`. Si falla, reintenta con espera creciente, como la reconciliación del ADR 0005.
- Cada evento tiene un `eventId` único. Notificaciones lo guarda con un índice único, así un reintento no crea la notificación dos veces.
- Primero se guarda la notificación in-app y después se intenta el push. Si FCM falla, la notificación no se pierde.
- Mobile registra el token de FCM del dispositivo en notificaciones y lee el centro a través del Gateway. El usuario siempre sale del token validado por identity.

## Alternativas descartadas

- **RabbitMQ en el cluster:** habría que levantar y operar un broker con estado en un cluster compartido, dentro de la quota del namespace, sólo para cuatro tipos de evento.
- **SQS con IRSA**, como el ejemplo de la Clase 6: es el paso siguiente natural si los eventos crecen (por ejemplo, con mensajes directos). Hoy suma la duda de si el boundary de IAM del grupo permite crear colas, y en local necesita ElasticMQ o LocalStack. Con el outbox, migrar después sólo cambia quién manda el evento: social y post siguen escribiendo en el outbox.
- **Llamar a notificaciones desde el controller, sin outbox:** si notificaciones está caído, el evento se pierde.
- **Notificaciones dentro de social-service:** mezcla dominios, porque likes y respuestas son de post, y va contra el [ADR 0001](0001-tres-servicios-por-dominio.md).

## Consecuencias

- Pasamos a cuatro servicios de backend: hay que crear el repo, el pipeline de CI/CD, el repo de ECR, los manifiestos en el namespace y las rutas del Gateway.
- Es consistencia eventual: la notificación aparece unos segundos después del follow o del like, no en la misma respuesta.
- Social y post suman una tabla o colección `outbox` y un proceso que la vacía.
- Si notificaciones está caído, social y post siguen funcionando: sólo se acumulan eventos pendientes.
- El push real necesita un proyecto de Firebase y una development build de la app. Expo Go no recibe push remoto.

Fuentes: spike [#65](https://github.com/tds-gx-2s2026/udesa-x/issues/65) y su propuesta del 29/08, la [spec #65](../specs/65-base-de-notificaciones.md), el documento "UdeSA-X — Arquitectura y repositorios" (secciones 3 y 6) y la Clase 6 (SQS con IRSA).
