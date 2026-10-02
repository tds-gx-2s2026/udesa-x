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

- Las llamadas entre servicios son HTTP directo, con timeout. No usamos un broker de mensajes, como RabbitMQ, porque no teníamos esa infraestructura (decisión D1 de la spec de baja de cuenta).
- Las rutas que solo usan otros servicios van bajo `/internal/...` y exigen el header `X-Internal-Api-Key`. La clave sale de la variable `INTERNAL_API_KEY`.
- El Gateway nunca expone `/internal/**` (ver [ADR 0003](0003-gateway-unica-entrada-y-sesion-en-cada-request.md)).
- Hay dos excepciones, las dos de post a social: `GET /internal/feed-authors` y `GET /profiles/{id}/social`. Post les reenvía el token del usuario y no la API key, porque la respuesta depende de quién mira, y social saca al usuario del token validado.

## Consecuencias

- Las llamadas de servicio a servicio se autentican de la misma forma. Cuando la respuesta depende del usuario, se reenvía su token.
- Si un servicio está caído, quien lo llama tiene que manejarlo: reintentar o rechazar el request. Por eso la baja de cuenta necesita reconciliación (ver [ADR 0005](0005-baja-de-cuenta-con-reconciliacion.md)).

Fuentes: [#192](https://github.com/tds-gx-2s2026/udesa-x/issues/192), [#193](https://github.com/tds-gx-2s2026/udesa-x/issues/193), [#196](https://github.com/tds-gx-2s2026/udesa-x/issues/196) y la spec [#9](../specs/9-eliminacion-de-cuenta.md) (decisiones D1 y D5).
