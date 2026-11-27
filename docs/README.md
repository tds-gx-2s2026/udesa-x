# Documentación de UdeSA-X

Este es el índice de la documentación técnica del proyecto. Junta en un solo lugar las decisiones de arquitectura (ADRs), las specs y los demás documentos de los seis repos.

Si recién llegás, leé en este orden:

1. [Arquitectura y despliegue](arquitectura.md): qué piezas hay y qué rol cumple cada una, cómo llega un request, cómo se despliega y qué atributos de calidad cubrimos.
2. [Bases de datos](datos.md): qué guarda cada servicio y por qué su base es relacional o de documentos.
3. Los [ADRs](#decisiones-de-arquitectura-adrs), en orden.
4. El README del repo en el que vayas a trabajar, que explica cómo levantarlo y testearlo.

Los seis repos del proyecto están listados en el [README principal](../README.md#repos-del-proyecto).

## Decisiones de arquitectura (ADRs)

Un ADR registra una decisión que afecta a más de un servicio o que cuesta revertir: qué se decidió, por qué y qué se descartó. Los escribimos el 2 de octubre a partir de las issues, specs y propuestas donde se tomó cada decisión. En cada uno figura cuándo se decidió y de dónde sale.

| ADR | Decisión |
|---|---|
| [0001](adr/0001-tres-servicios-por-dominio.md) | Tres servicios de backend, uno por dominio, cada uno en su repo |
| [0002](adr/0002-una-base-por-servicio.md) | Cada servicio tiene su base: PostgreSQL para identity y social, MongoDB para post |
| [0003](adr/0003-gateway-unica-entrada-y-sesion-en-cada-request.md) | El Gateway es la única entrada y consulta la sesión en cada request autenticado |
| [0004](adr/0004-llamadas-internas-por-http-con-api-key.md) | Los servicios se llaman por HTTP, en rutas `/internal` con API key |
| [0005](adr/0005-baja-de-cuenta-con-reconciliacion.md) | La baja de cuenta se propaga con reintentos, no con una transacción entre servicios |
| [0006](adr/0006-media-en-s3-con-irsa.md) | Las imágenes se guardan en S3, y los pods reciben credenciales temporales de AWS (IRSA) |
| [0007](adr/0007-notificaciones-en-servicio-propio-con-outbox.md) | Las notificaciones viven en un servicio propio y reciben los eventos por HTTP con outbox |
| [0008](adr/0008-mensajes-directos-en-servicio-propio-con-websockets.md) | Los mensajes directos viven en un servicio propio y se entregan por WebSocket *(propuesta)* |
| [0010](adr/0010-feedback-en-identity-y-entrega-reintentable.md) | Feedback en Identity y correo con reintentos |

- [0011](adr/0011-embeddings-por-sqs-con-irsa.md): cola SQS/IRSA para generación de embeddings, rollout y garantías.
- [0012](adr/0012-agente-explorar-de-lectura-y-limites.md): Explorar de lectura con JWT del usuario, citas validadas y límites confirmados.

Para agregar uno, copiá la estructura del [0002](adr/0002-una-base-por-servicio.md) (Contexto, Decisión, Alternativas descartadas, Consecuencias) y usá el número siguiente.

- [0009](adr/0009-observabilidad-en-grafana-cloud.md): Grafana Cloud, exportación directa y contrato de señales (primer corte en revisión)

## Specs

Cada spec dice qué se decidió en una issue, qué queda afuera y cómo se valida. Vive en el repo del servicio que la implementa. Si atraviesa varios servicios, vive acá.

udesa-x (transversales)
- [#27 Hashtags](specs/27-hashtags.md): regla de detección, guardado normalizado, búsqueda por hashtag y links en la app
- [#32 Citar post (Quote Tweet)](specs/32-citar-post.md): tipo `QUOTE`, post original embebido, contador de citas y tombstone del original *(borrador)*
- [#45/#148 Evidencia Android local con FCM real](evidence/45-android-2026-11-02/README.md): foreground, background, arranque en frío, rotación, token inválido y logout.
- [#44 Silenciar usuario](specs/44-silenciar-usuario.md): relación privada, feed y supresión de push
- [#42 Listas personalizadas](specs/42-listas-personalizadas.md): listas privadas en Social, limpieza en unfollow/block y feed por lista *(implementada, en revisión)*
- [#16 Feedback](specs/16-feedback.md): persistencia, límite por usuario y entrega SMTP reintentable
- [#61 Bandeja de feedback](specs/61-bandeja-de-feedback.md): estados Leído/Resuelto, rutas admin y conservación del reporte
- [#34 Post con Video](specs/34-post-con-video.md): subida, validación de MP4, lectura con `Range` y reproducción en la app
- [#30 Trending Topics](specs/30-trending-topics.md): contrato, privacidad y evidencia de implementación local
- [#268 Observabilidad](specs/268-observabilidad.md): Grafana Cloud acordado, entrega incremental y decisiones restantes
- [#290 Dashboard y validación en EKS](specs/290-dashboard-y-validacion-eks.md): dashboard público, log → trace y casos de error
- [#65 Base de notificaciones push e in-app](specs/65-base-de-notificaciones.md)
- [#9 Eliminación de cuenta](specs/9-eliminacion-de-cuenta.md)
- [#191 Contrato de URL pública de media](specs/191-url-publica-de-media.md)
- [#68 Continuous Deployment](specs/68-continuous-deployment.md): pipelines de deploy por repo, versión por SHA y rollback
- [#186 Smoke tests del entorno desplegado](../smoke/README.md): qué chequea cada caso y cómo leer un fallo
- [#53 Buscador y detalle de usuarios del Backoffice](specs/53-buscador-de-usuarios.md): búsqueda parcial paginada y contadores que aporta cada servicio
- [#254 Migración de PostgreSQL de Neon a RDS](specs/254-migracion-rds.md): destino, ensayo con controles de integridad, corte y rollback (borrador)
- [#255 Propuesta de IA](propuestas-ia.md): versión v2 elegida, estado por sprint, cola y pendientes de infraestructura
- [#284 Base desplegable de ai-service](https://github.com/tds-gx-2s2026/ai-service/pull/1): runtime, CI y runbook de ECR/EKS (en revisión; asistente pendiente)
- [#284 Agente Explorar](https://github.com/tds-gx-2s2026/ai-service/pull/2): herramientas de lectura, Bedrock, citas y SSE privado (en revisión; Gateway/IRSA pendientes)
- [#286 Interfaz Explorar](https://github.com/tds-gx-2s2026/udesa-x-mobile/pull/65): entrada desde Buscar, progreso SSE y citas (Draft; validación visual/nativa pendiente)
- [#47 Centro de notificaciones in-app](specs/47-centro-de-notificaciones.md): recepción de eventos, API del centro, rutas del Gateway y pantalla de la app
- [#48 Notificación de mención](specs/48-notificacion-de-mencion.md): evento `post.mentioned`, preview, una vez por autor e hilo, y lo que tiene que mandar el emisor (#108)
- [#49 Preferencias de notificación](specs/49-preferencias-de-notificacion.md): un toggle de push por tipo, consultado antes de cada envío
- [#27 Hashtags](specs/27-hashtags.md): regla de detección, guardado normalizado, búsqueda por hashtag y links en la app
- [#32 Citar post (Quote Tweet)](specs/32-citar-post.md): tipo `QUOTE`, post original embebido, contador de citas y tombstone del original *(borrador)*
- [#135 Mensajes directos](specs/135-mensajes-directos.md): reglas de envío, API, WebSocket, contratos internos y estado del despliegue *(borrador)*

identity-service
- [#50 Creación de administradores](https://github.com/tds-gx-2s2026/identity-service/blob/main/docs/specs/50-creacion-de-administradores.md)
- [#55 Logs de auditoría](https://github.com/tds-gx-2s2026/identity-service/blob/main/docs/specs/55-logs-de-auditoria.md)
- [#217 Propagación del cambio de privacidad a social](https://github.com/tds-gx-2s2026/identity-service/blob/main/docs/specs/217-privacy-propagation.md)
- [#222 Storage S3 de foto de perfil y portada](https://github.com/tds-gx-2s2026/identity-service/blob/main/docs/specs/222-media-s3.md)
- [#253 Credenciales separadas para Flyway y la aplicación](https://github.com/tds-gx-2s2026/identity-service/blob/main/docs/specs/253-credenciales-flyway-y-aplicacion.md): migrador y usuario de la app con mínimo privilegio, Flyway en initContainer

post-service
- [#100 Responder a un post](https://github.com/tds-gx-2s2026/post-service/blob/main/docs/specs/100-reply.md)
- [#101 Repost](https://github.com/tds-gx-2s2026/post-service/blob/main/docs/specs/101-repost.md)
- [#105 Posts con imágenes](https://github.com/tds-gx-2s2026/post-service/blob/main/docs/specs/105-post-images.md)
- [#121 Contrato de perfil de usuario](https://github.com/tds-gx-2s2026/post-service/blob/main/docs/specs/121-profile-back.md)
- [#180 Pipeline de calidad](https://github.com/tds-gx-2s2026/post-service/blob/main/docs/specs/180-ci-quality-pipeline.md)
- [#190 Feed escalable y estado de repost](https://github.com/tds-gx-2s2026/post-service/blob/main/docs/specs/190-feed-scale-viewer-repost.md)
- [#221 Storage S3 de imágenes de posts](https://github.com/tds-gx-2s2026/post-service/blob/main/docs/specs/221-media-s3.md)

udesa-x-mobile
- [E.1 H2 Restauración de sesión y refresco automático](https://github.com/tds-gx-2s2026/udesa-x-mobile/blob/main/docs/specs/h2-restauracion-de-sesion.md)
- [#99 Eliminar post](https://github.com/tds-gx-2s2026/udesa-x-mobile/blob/main/docs/specs/99-eliminar-post-mobile.md)
- [#104 Repost](https://github.com/tds-gx-2s2026/udesa-x-mobile/blob/main/docs/specs/104-repost-mobile.md)
- [#106 Responder a un post](https://github.com/tds-gx-2s2026/udesa-x-mobile/blob/main/docs/specs/106-reply-mobile.md)
- [Fixes de sesión y me gusta (durante #106)](https://github.com/tds-gx-2s2026/udesa-x-mobile/blob/main/docs/specs/106-fixes-sesion-y-me-gusta-mobile.md)
- [#109 Post con imagen](https://github.com/tds-gx-2s2026/udesa-x-mobile/blob/main/docs/specs/109-post-images-mobile.md)
- [#123 Perfil público](https://github.com/tds-gx-2s2026/udesa-x-mobile/blob/main/docs/specs/123-public-profile-mobile.md)

## Decisiones registradas en issues

Algunas decisiones quedaron directamente en la issue, en una sección "Decisiones":

- [#192](https://github.com/tds-gx-2s2026/udesa-x/issues/192) Contrato de autenticación entre servicios
- [#198](https://github.com/tds-gx-2s2026/udesa-x/issues/198) Filtrado de usuarios bloqueados en la búsqueda
- [#204](https://github.com/tds-gx-2s2026/udesa-x/issues/204), [#221](https://github.com/tds-gx-2s2026/udesa-x/issues/221) y [#222](https://github.com/tds-gx-2s2026/udesa-x/issues/222) Media en S3
- [#220](https://github.com/tds-gx-2s2026/udesa-x/issues/220) Cobertura visible en cada repo

## Otros documentos

CI/CD:
- [Runner propio de GitHub Actions](../runner/README.md): cómo registrar tu máquina para correr los workflows

API Gateway:
- [README](../api-gateway/README.md)
- [Rutas públicas](../api-gateway/docs/public-routes.md)
- [Contrato Gateway–Identity](../api-gateway/docs/session-state-contract.md)
- [Inventario de autenticación interna](../api-gateway/docs/internal-auth-inventory.md)
- [Propuesta de autenticación del Sprint 6](../api-gateway/docs/sprint-6-auth-proposal.md)

post-service:
- [Benchmark del feed (#190)](https://github.com/tds-gx-2s2026/post-service/blob/main/benchmarks/results/issue-190-mongodb-8.0.29-macos-arm64.md)

- [#45 / #148: validación Android contra producción (02/11/2026)](evidence/45-production-2026-11-02/README.md): FCM real, perfil del seguidor, lectura, rotación y logout.

- [Observabilidad: Grafana Cloud, dashboard y cómo cuenta (#287, #290)](observabilidad-grafana-cloud.md): secrets, activación, dashboard versionado y consultas.
- [#290: validación en EKS (13/11/2026)](evidence/290-eks-2026-11-13/README.md): dashboard público, log → trace, 401/403/404/429/502, diagnóstico de pods, timeout local y revisión de datos sensibles.

- [#287: alineación con la Clase 9](specs/287-alineacion-clase-9.md): herramientas usadas, recomendaciones y alcance pendiente de la entrega.

- [ADR 0013: cuotas del asistente en Redis sin persistencia](adr/0013-cuotas-del-asistente-en-redis-persistente.md)
- [Gateway del asistente: SSE y cuotas](../api-gateway/docs/assistant.md)
