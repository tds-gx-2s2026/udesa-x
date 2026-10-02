# ADR 0001: Tres servicios de backend, uno por dominio, cada uno en su repo

- Estado: aceptada
- Decidida: 2026-08-08, en la propuesta de arquitectura, y ajustada al implementar
- Escrita: 2026-10-02

## Contexto

El enunciado pide una arquitectura de microservicios con al menos dos tipos de base de datos.

La propuesta de arquitectura del 8 de agosto tenía ocho repos:
- cinco servicios: identity, content, social, notification y admin;
- RabbitMQ para eventos;
- Redis para rate limiting y cachés.

## Decisión

El backend quedó en tres servicios. Cada uno es dueño de un dominio y vive en su propio repo:

| Servicio | Dominio | Stack |
|---|---|---|
| identity-service | Cuentas, perfiles, roles, sesiones y administradores | Java 17, Spring Boot |
| post-service | Posts, respuestas, reposts, likes, feed y búsqueda | TypeScript, NestJS |
| social-service | Seguir, solicitudes de seguimiento y bloqueos | Python, FastAPI |

Además:
- El API Gateway vive en `udesa-x/api-gateway`, junto con los manifiestos compartidos del cluster (`udesa-x/k8s`).
- Los clientes son `udesa-x-mobile` (app de estudiantes) y `backoffice-web` (web de administradores).
- Cada servicio tiene su Dockerfile, sus tests, su CI y su pipeline de deploy.

## Qué cambió respecto de la propuesta

- content-service pasó a llamarse post-service.
- notification-service no se creó. Las historias de notificaciones ([#152](https://github.com/tds-gx-2s2026/udesa-x/issues/152), [#153](https://github.com/tds-gx-2s2026/udesa-x/issues/153) y [#155](https://github.com/tds-gx-2s2026/udesa-x/issues/155)) siguen abiertas.
- admin-service no se creó. Las funciones de administración están en identity-service, bajo `/api/identity/admin/...`.
- No hay RabbitMQ: los servicios se hablan por HTTP (ver [ADR 0004](0004-llamadas-internas-por-http-con-api-key.md)).
- No hay Redis: el rate limiting lo hace el Gateway en memoria, con `express-rate-limit`.
- No existe un repo platform-infrastructure. Lo compartido vive en `udesa-x`.

## Consecuencias

- Cada servicio se despliega solo, sin coordinar con los demás.
- Hay tres stacks distintos, así que hay tres formas de testear, de medir cobertura y de armar el CI.

Fuentes: la propuesta "UdeSA-X: propuesta de arquitectura y repositorios" (8 de agosto) y el código de cada repo.
