# ADR 0004: Los servicios se llaman por HTTP, en rutas `/internal` protegidas con API key

- Estado: aceptada
- Decidida: septiembre de 2026, en el contrato de autenticación entre servicios y en la spec de baja de cuenta
- Escrita: 2026-10-02

## Contexto

Los servicios se necesitan entre sí:
- post le pide perfiles a identity;
- social le pregunta a identity si una cuenta es privada;
- identity les avisa a social y a post cuando se borra una cuenta.

En septiembre convivían tres formas de autenticar esas llamadas: API key en identity, el token del usuario en una ruta de social y ninguna credencial en otra. Eso ya había producido dos bugs ([#193](https://github.com/tds-gx-2s2026/udesa-x/issues/193) y [#196](https://github.com/tds-gx-2s2026/udesa-x/issues/196)).

## Decisión

- Las llamadas entre servicios son sincrónicas: HTTP con JSON, directo de un servicio al otro y con timeout.
- Las rutas que solo usan otros servicios van bajo `/internal/...` y exigen el header `X-Internal-Api-Key`. La clave sale de la variable `INTERNAL_API_KEY`. El Gateway nunca expone `/internal/**` ([ADR 0003](0003-gateway-unica-entrada-y-sesion-en-cada-request.md)).
- Hay dos excepciones, las dos de post a social: `GET /internal/feed-authors` y `GET /profiles/{id}/social`. Post les reenvía el token del usuario y no la API key, porque la respuesta depende de quién mira. Social saca al usuario del token validado, nunca de la URL.

## Alternativas descartadas

- gRPC: HTTP con JSON es simple de depurar y alcanza para el volumen que tenemos.
- Un broker de mensajes, como RabbitMQ, que la propuesta de agosto usaba para los efectos secundarios: no teníamos esa infraestructura (decisión D1 de la spec de baja de cuenta). Si sumamos notificaciones, es el siguiente paso.

## Consecuencias

- Todas las rutas `/internal` piden API key, salvo `/internal/feed-authors` de social, que recibe el token del usuario. Ya no depende de qué servicio atiende la llamada.
- Como las llamadas son sincrónicas, si el servicio llamado está caído o tarda, quien llama recibe el error o el timeout y tiene que decidir qué hacer. Por eso la baja de cuenta necesita reconciliación ([ADR 0005](0005-baja-de-cuenta-con-reconciliacion.md)).

Fuentes: [#192](https://github.com/tds-gx-2s2026/udesa-x/issues/192), [#193](https://github.com/tds-gx-2s2026/udesa-x/issues/193), [#196](https://github.com/tds-gx-2s2026/udesa-x/issues/196), la spec [#9](../specs/9-eliminacion-de-cuenta.md) (decisiones D1 y D5) y la propuesta de arquitectura del 8 de agosto (sección 9).
