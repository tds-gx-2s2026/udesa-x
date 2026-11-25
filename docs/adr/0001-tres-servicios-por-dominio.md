# ADR 0001: Tres servicios de backend, uno por dominio, cada uno en su repo

- Estado: aceptada
- Decidida: 2026-08-08, en la propuesta de arquitectura, y ajustada al implementar
- Escrita: 2026-10-02

## Contexto

El enunciado pide microservicios, al menos dos tipos de base de datos y más de un lenguaje en el backend. Lo que quedaba por decidir era cómo dividir el sistema y en cuántos servicios.

La propuesta de arquitectura del 8 de agosto dividía por capacidad del negocio, no por integrante ni por épica del enunciado. Tenía cinco servicios (identity, content, social, notification y admin), RabbitMQ para eventos y Redis para rate limiting y cachés.

## Decisión

El backend quedó en tres servicios. Cada uno es dueño de un dominio y de sus datos:

| Servicio | Dominio | Stack |
|---|---|---|
| identity-service | Cuentas, perfiles, roles, sesiones y administradores | Java 17, Spring Boot |
| post-service | Posts, respuestas, reposts, likes, feed y búsqueda | TypeScript, NestJS |
| social-service | Seguir, solicitudes de seguimiento y bloqueos | Python, FastAPI |

- Desde afuera solo se entra por el API Gateway ([ADR 0003](0003-gateway-unica-entrada-y-sesion-en-cada-request.md)).
- Cada servicio vive en su propio repo, con su Dockerfile, sus dependencias, sus tests, su cobertura y su pipeline. Así no se mezclan las dependencias de cada lenguaje y cada servicio se despliega solo.
- El Gateway y los manifiestos compartidos del cluster viven en `udesa-x`.

## Qué cambió respecto de la propuesta

- content-service pasó a llamarse post-service.
- admin-service no se creó. Las funciones de administración están en identity-service, bajo `/api/identity/admin/...`. Ya en la propuesta, admin tenía que pedirle a identity cualquier cambio sobre una cuenta, porque identity es el dueño del estado del usuario y de sus sesiones.
- notification-service todavía no existe. Las historias de notificaciones ([#152](https://github.com/tds-gx-2s2026/udesa-x/issues/152), [#153](https://github.com/tds-gx-2s2026/udesa-x/issues/153) y [#155](https://github.com/tds-gx-2s2026/udesa-x/issues/155)) siguen abiertas.
- No hay RabbitMQ: los servicios se hablan por HTTP ([ADR 0004](0004-llamadas-internas-por-http-con-api-key.md)).
- No hay Redis: el rate limiting del Gateway vive en memoria, y los límites de social y de identity (follows por hora, bloqueo de login) se guardan en sus propias bases.
- No existe un repo platform-infrastructure. Lo compartido vive en `udesa-x`.

## Consecuencias

- Cada servicio se despliega solo, sin coordinar con los demás.
- Pagamos los costos de distribuir el sistema:
  - las llamadas entre servicios pasan por la red y necesitan timeouts ([ADR 0004](0004-llamadas-internas-por-http-con-api-key.md));
  - no hay transacciones entre bases ([ADR 0005](0005-baja-de-cuenta-con-reconciliacion.md));
  - seguir un request que cruza servicios es más difícil, y todavía no tenemos trazas.
- Hay tres stacks distintos, así que hay tres formas de testear, de medir cobertura y de armar el CI.
- Identity concentra varias responsabilidades: cuentas, perfiles, sesiones y administración.

Fuentes: la propuesta "UdeSA-X: propuesta de arquitectura y repositorios" del 8 de agosto (secciones 6, 7 y 13) y el código de cada repo.

Actualización 24/11/2026: [ADR 0013](0013-cuotas-del-asistente-en-redis-persistente.md) registra Redis dedicado para las cuotas del asistente; la actualización del 25/11 elimina persistencia por indicación de la cátedra. El rate limiting general por IP conserva su implementación existente.
