# Documentación de UdeSA-X

Este es el índice de la documentación del proyecto: las decisiones de arquitectura (ADRs), las specs y los demás documentos de los nueve repos.

Si recién llegás, leé en este orden:

1. [Funcionalidades](funcionalidades.md): qué puede hacer cada usuario y qué historia lo cubre.
2. [Arquitectura y despliegue](arquitectura.md): las piezas, cómo se llaman entre sí, cómo llega un request, cómo se despliega y qué atributos de calidad cubrimos.
3. [Bases de datos](datos.md): qué guarda cada servicio y por qué su base es relacional o de documentos.
4. Los [ADRs](#decisiones-de-arquitectura-adrs), en orden.
5. El README del repo en el que vayas a trabajar: cómo levantarlo, probarlo y qué necesita.

Los repos están listados en el [README principal](../README.md#repos-del-proyecto).

## Decisiones de arquitectura (ADRs)

Un ADR registra una decisión que afecta a más de un servicio o que cuesta revertir: qué se decidió, por qué y qué se descartó. Cada uno dice cuándo se tomó la decisión y de dónde sale. Para agregar uno, copiá la estructura del [0002](adr/0002-una-base-por-servicio.md) (Contexto, Decisión, Alternativas descartadas, Consecuencias) y usá el número siguiente.

| ADR | Decisión |
|---|---|
| [0001](adr/0001-tres-servicios-por-dominio.md) | Tres servicios de backend, uno por dominio, cada uno en su repo |
| [0002](adr/0002-una-base-por-servicio.md) | Cada servicio tiene su base: PostgreSQL para identity y social, MongoDB para post |
| [0003](adr/0003-gateway-unica-entrada-y-sesion-en-cada-request.md) | El Gateway es la única entrada y consulta la sesión en cada request autenticado |
| [0004](adr/0004-llamadas-internas-por-http-con-api-key.md) | Los servicios se llaman por HTTP, en rutas `/internal` con API key |
| [0005](adr/0005-baja-de-cuenta-con-reconciliacion.md) | La baja de cuenta se propaga con reintentos, no con una transacción entre servicios |
| [0006](adr/0006-media-en-s3-con-irsa.md) | Las imágenes se guardan en S3, y los pods reciben credenciales temporales de AWS (IRSA) |
| [0007](adr/0007-notificaciones-en-servicio-propio-con-outbox.md) | Las notificaciones viven en un servicio propio y reciben los eventos por HTTP con outbox |
| [0008](adr/0008-mensajes-directos-en-servicio-propio-con-websockets.md) | Los mensajes directos viven en un servicio propio y se entregan por WebSocket |
| [0009](adr/0009-observabilidad-en-grafana-cloud.md) | Observabilidad en Grafana Cloud, con exportación OTLP directa |
| [0010](adr/0010-feedback-en-identity-y-entrega-reintentable.md) | El feedback vive en identity y el mail se manda con reintentos |
| [0011](adr/0011-embeddings-por-sqs-con-irsa.md) | Los embeddings se generan desde una cola SQS |
| [0012](adr/0012-agente-explorar-de-lectura-y-limites.md) | El asistente Explorar solo lee, con el token del usuario y con límites de ejecución |
| [0013](adr/0013-cuotas-del-asistente-en-redis-persistente.md) | Las cuotas del asistente viven en un Redis propio, sin persistencia |
| [0014](adr/0014-verificar-con-modo-explicito-y-workers-aislados.md) | Verificar se pide con un modo explícito y corre en workers aislados que buscan con Tavily |
| [0015](adr/0015-notas-de-contexto-como-respuestas.md) | Las notas de contexto son respuestas del usuario, redactadas con IA a pedido y publicadas sólo por él |

## Specs

Cada spec dice qué se decidió en una issue, qué queda afuera y cómo se valida. Está en el repo del servicio que la implementa, o acá si atraviesa varios servicios.

**udesa-x** (transversales)
- [#9 Eliminación de cuenta](specs/9-eliminacion-de-cuenta.md)
- [#16 Feedback](specs/16-feedback.md) y [#61 Bandeja de feedback](specs/61-bandeja-de-feedback.md)
- [#27 Hashtags](specs/27-hashtags.md)
- [#30 Trending topics](specs/30-trending-topics.md)
- [#32 Citar post](specs/32-citar-post.md)
- [#34 Post con video](specs/34-post-con-video.md)
- [#42 Listas personalizadas](specs/42-listas-personalizadas.md)
- [#44 Silenciar usuario](specs/44-silenciar-usuario.md)
- [#53 Buscador y detalle de usuarios del backoffice](specs/53-buscador-de-usuarios.md)
- [#65 Base de notificaciones push e in-app](specs/65-base-de-notificaciones.md), [#47 Centro de notificaciones](specs/47-centro-de-notificaciones.md), [#48 Notificación de mención](specs/48-notificacion-de-mencion.md) y [#49 Preferencias de notificación](specs/49-preferencias-de-notificacion.md)
- [#68 Continuous Deployment](specs/68-continuous-deployment.md)
- [#135 Mensajes directos](specs/135-mensajes-directos.md)
- [#191 URL pública de media](specs/191-url-publica-de-media.md)
- [#254 Migración de PostgreSQL de Neon a RDS](specs/254-migracion-rds.md)
- [#268 Observabilidad](specs/268-observabilidad.md), [#287 Alineación con la clase 9](specs/287-alineacion-clase-9.md), [#290 Dashboard y validación en EKS](specs/290-dashboard-y-validacion-eks.md) y [#323 Feedback del asistente](specs/323-feedback-asistente.md)
- [#285 Notas de contexto](superpowers/specs/2026-11-27-notas-de-contexto-design.md)
- [Propuesta de IA (#255)](propuestas-ia.md)

**identity-service**
- [#50 Creación de administradores](https://github.com/tds-gx-2s2026/identity-service/blob/main/docs/specs/50-creacion-de-administradores.md)
- [#55 Logs de auditoría](https://github.com/tds-gx-2s2026/identity-service/blob/main/docs/specs/55-logs-de-auditoria.md)
- [#217 Propagación del cambio de privacidad a social](https://github.com/tds-gx-2s2026/identity-service/blob/main/docs/specs/217-privacy-propagation.md)
- [#222 Foto de perfil y portada en S3](https://github.com/tds-gx-2s2026/identity-service/blob/main/docs/specs/222-media-s3.md)
- [#253 Credenciales separadas para Flyway y la aplicación](https://github.com/tds-gx-2s2026/identity-service/blob/main/docs/specs/253-credenciales-flyway-y-aplicacion.md)
- [#288 Logs saneados](https://github.com/tds-gx-2s2026/identity-service/blob/main/docs/specs/288-logs-saneados.md)

**post-service**
- [#100 Responder a un post](https://github.com/tds-gx-2s2026/post-service/blob/main/docs/specs/100-reply.md)
- [#101 Repost](https://github.com/tds-gx-2s2026/post-service/blob/main/docs/specs/101-repost.md)
- [#105 Posts con imágenes](https://github.com/tds-gx-2s2026/post-service/blob/main/docs/specs/105-post-images.md)
- [#108 Menciones](https://github.com/tds-gx-2s2026/post-service/blob/main/docs/specs/108-menciones.md)
- [#121 Contrato de perfil de usuario](https://github.com/tds-gx-2s2026/post-service/blob/main/docs/specs/121-profile-back.md)
- [#180 Pipeline de calidad](https://github.com/tds-gx-2s2026/post-service/blob/main/docs/specs/180-ci-quality-pipeline.md)
- [#190 Feed escalable y estado de repost](https://github.com/tds-gx-2s2026/post-service/blob/main/docs/specs/190-feed-scale-viewer-repost.md)
- [#221 Imágenes de posts en S3](https://github.com/tds-gx-2s2026/post-service/blob/main/docs/specs/221-media-s3.md)
- [#241 Me gusta del que mira (`likedByMe`)](https://github.com/tds-gx-2s2026/post-service/blob/main/docs/specs/241-liked-by-me.md)
- [#279 Embeddings de posts](https://github.com/tds-gx-2s2026/post-service/blob/main/docs/specs/279-embeddings-posts.md) y [feed «Para vos»](https://github.com/tds-gx-2s2026/post-service/blob/main/docs/specs/279-feed-para-vos.md)
- [#288 Observabilidad](https://github.com/tds-gx-2s2026/post-service/blob/main/docs/specs/288-post-observability.md)
- [#294 Langfuse](https://github.com/tds-gx-2s2026/post-service/blob/main/docs/specs/294-langfuse.md)

**messaging-service**
- [WebSocket para la app mobile](https://github.com/tds-gx-2s2026/messaging-service/blob/main/docs/websocket-mobile.md)

**ai-service**
- [Infraestructura y deploy (#284)](https://github.com/tds-gx-2s2026/ai-service/blob/main/docs/deployment.md)
- [Agente Explorar (#284)](https://github.com/tds-gx-2s2026/ai-service/blob/main/docs/explorar.md)

**udesa-x-mobile**
- [E.1 H2 Restauración de sesión y refresco automático](https://github.com/tds-gx-2s2026/udesa-x-mobile/blob/main/docs/specs/h2-restauracion-de-sesion.md)
- [#15 Tema claro y oscuro](https://github.com/tds-gx-2s2026/udesa-x-mobile/blob/main/docs/specs/15-tema-mobile.md)
- [#99 Eliminar post](https://github.com/tds-gx-2s2026/udesa-x-mobile/blob/main/docs/specs/99-eliminar-post-mobile.md)
- [#104 Repost](https://github.com/tds-gx-2s2026/udesa-x-mobile/blob/main/docs/specs/104-repost-mobile.md)
- [#106 Responder a un post](https://github.com/tds-gx-2s2026/udesa-x-mobile/blob/main/docs/specs/106-reply-mobile.md) y [fixes de sesión y me gusta](https://github.com/tds-gx-2s2026/udesa-x-mobile/blob/main/docs/specs/106-fixes-sesion-y-me-gusta-mobile.md)
- [#109 Post con imagen](https://github.com/tds-gx-2s2026/udesa-x-mobile/blob/main/docs/specs/109-post-images-mobile.md)
- [#123 Perfil público](https://github.com/tds-gx-2s2026/udesa-x-mobile/blob/main/docs/specs/123-public-profile-mobile.md)
- [#148 Registro de dispositivos y navegación desde un push](https://github.com/tds-gx-2s2026/udesa-x-mobile/blob/main/docs/specs/148-push-mobile.md)
- [#279 Pestaña «Para vos»](https://github.com/tds-gx-2s2026/udesa-x-mobile/blob/main/docs/specs/279-para-vos-mobile.md)

## Decisiones registradas en issues

Algunas decisiones quedaron en la issue, en una sección «Decisiones»:

- [#192](https://github.com/tds-gx-2s2026/udesa-x/issues/192) Contrato de autenticación entre servicios
- [#198](https://github.com/tds-gx-2s2026/udesa-x/issues/198) Filtrado de usuarios bloqueados en la búsqueda
- [#204](https://github.com/tds-gx-2s2026/udesa-x/issues/204), [#221](https://github.com/tds-gx-2s2026/udesa-x/issues/221) y [#222](https://github.com/tds-gx-2s2026/udesa-x/issues/222) Media en S3
- [#220](https://github.com/tds-gx-2s2026/udesa-x/issues/220) Cobertura visible en cada repo

## Otros documentos

Operación:
- [Runner propio de GitHub Actions](../runner/README.md): cómo registrar tu máquina para correr los workflows
- [Smoke tests del entorno desplegado (#186)](../smoke/README.md)
- [Observabilidad: Grafana Cloud y dashboard](observabilidad-grafana-cloud.md)
- [Alertas de Grafana (#323)](observabilidad/alertas.md)
- [Redis del asistente](../assistant-redis/README.md)

API Gateway:
- [README](../api-gateway/README.md)
- [Rutas públicas](../api-gateway/docs/public-routes.md)
- [Asistente: SSE y cuotas](../api-gateway/docs/assistant.md)
- [Contrato Gateway–Identity](../api-gateway/docs/session-state-contract.md)
- [Inventario de autenticación interna](../api-gateway/docs/internal-auth-inventory.md)
- [Propuesta de autenticación del Sprint 6](../api-gateway/docs/sprint-6-auth-proposal.md)

Evidencia:
- [#45 y #148: push en Android contra producción](evidence/45-production-2026-11-02/README.md) y [en local con FCM real](evidence/45-android-2026-11-02/README.md)
- [#290: validación de la observabilidad en EKS](evidence/290-eks-2026-11-13/README.md)
- [#49: preferencias de notificación](evidence/49-preferencias-2026-11-25/README.md)
- [#284: Gateway del asistente](evidence/284-gateway-2026-11-24/README.md)
- [Benchmark del feed (#190)](https://github.com/tds-gx-2s2026/post-service/blob/main/benchmarks/results/issue-190-mongodb-8.0.29-macos-arm64.md)
