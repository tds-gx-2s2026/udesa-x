# #44 Silenciar usuario — propuesta de implementación

Estado: alcance aprobado por Fran el 14/11/2026; implementación en PRs de trabajo, pendiente de integración y validación desplegada.

## Alcance definido en la historia

Relación unilateral y privada; no rompe follows ni bloquea perfiles. Excluye del feed los posts del silenciado y los reposts que él realiza. No notifica al silenciado. Lista de silenciados en Ajustes, con acción para deshacer. No enviar push de su actividad.

## Contrato acordado

Social posee la relación. POST /mutes/:userId, DELETE /mutes/:userId y GET /mutes con paginación como la lista de bloqueados. Actor derivado de sesión. La lista es privada. Sin autocensura, duplicados idempotentes, integridad y no self-mute en PostgreSQL.

El feed necesita excluir tanto al publicador de un repost como al autor del original silenciado. No basta con quitar seguidos: un repost de un tercero podría volver a introducir el original. No aplicar el filtro a perfil, búsqueda ni detalle.

Social expone una consulta interna de supresión de push por par recipient/actor, con API key. Notification consulta inmediatamente antes del envío. Ante indisponibilidad no envía push; el registro in-app se conserva. Silenciar no borra notificaciones ni revoca push ya entregados. Documentar esa carrera.

## Evidencia necesaria

- Relación persistente/unilateral; follow y acceso al perfil intactos; actor no falsificable.
- Mute idempotente y listado paginado; IDs inválidos y self-mute.
- Feed sin originales ni reposts del silenciado, incluso reintroducidos por terceros; unmute restaura contenido.
- Push real/fake suprimido solo para el destinatario que silenció, y registro in-app intacto.
- UI nativa: silenciar, lista, deshacer, carga/error/reintento.
- Migración nueva, CI y cobertura; integración desplegada antes de cerrar.

## Implementación y despliegue

Social migra primero (tabla mutes); Post consume mutedAuthorIds de /internal/feed-authors. La ausencia de ese campo admite compatibilidad con versiones anteriores, pero el mute solo se considera activo tras desplegar Social. El filtro de original de repost ocurre en Mongo antes de limit; no afecta al timeline de perfil. Las citas de terceros no se consideran reposts de la historia.

La política de push es GET /internal/users/:recipientId/muted/:actorId, solo API key. Notification recibe SOCIAL_SERVICE_URL y SOCIAL_SERVICE_TIMEOUT_MS en su ConfigMap/Deployment; sin configuración o respuesta fiable se omite el push, sin borrar el registro in-app. Desplegar Notification después de Social; nunca añadir esta ruta interna al Gateway.

Gateway expone /api/social/mutes (GET) y /api/social/mutes/:id (POST/DELETE) autenticadas. Mobile agrega la acción de silenciar en perfiles y la lista en Ajustes; unmute se realiza desde esa lista. Los cambios confirmados invalidan el feed montado. No se modifican follows ni bloqueos.

POST /mutes/:userId responde 201 con `{ "muted": true }` incluso si ya existía. DELETE responde 200 con `{ "muted": false }` incluso sin relación previa: es idempotente, a diferencia del 404 por ausencia de DELETE /blocks/:userId.
