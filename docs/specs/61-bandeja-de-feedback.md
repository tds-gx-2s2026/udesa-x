# #61 Bandeja de feedback del backoffice

Estado: implementado en ramas `feat/177-bandeja-feedback` (identity-service),
`feat/177-rutas-feedback` (udesa-x, Gateway) y `feat/178-bandeja-feedback`
(backoffice-web). Pendiente de review y de la verificación E2E en el entorno.

## Decisiones

- **Dueño:** identity-service, sobre la tabla `feedback_reports` de #16. No hay
  un segundo almacenamiento: la app sigue mandando a `POST /users/me/feedback`.
- **Metadata (CA.1):** la que define #16, plataforma (`ios`/`android`) y versión
  de la app. No se agregan modelo ni datos de hardware, que #16 excluye.
- **Estados (CA.2):** `NEW` → `READ` → `RESOLVED` (o `NEW` → `RESOLVED`). La
  bandeja principal (`status=OPEN`) muestra `NEW` y `READ`; solo resolver saca
  un reporte de ahí. Los resueltos se consultan con `status=RESOLVED` o `ALL`.
  Un resuelto no se reabre (`409`).
- **Conservación (CA.3):** los reportes nunca se borran; `user_id` no tiene
  foreign key y la baja de cuenta es lógica. La bandeja muestra el estado de la
  cuenta del autor y, si se eliminó, solo su ID.
- **Autorización:** `MODERATOR` y `SUPERADMIN`, en el Gateway y otra vez en
  Identity (rol y cuenta activa, ADR 0003).

## Contrato

| Método | Gateway | Identity |
|---|---|---|
| GET | `/api/identity/admin/feedback?status=OPEN\|RESOLVED\|ALL&page=` | `/admin/feedback` |
| POST | `/api/identity/admin/feedback/:id/read` | `/admin/feedback/:id/read` |
| POST | `/api/identity/admin/feedback/:id/resolve` | `/admin/feedback/:id/resolve` |

Página `{items, page, size, totalElements, totalPages}`, de a 20 y del más
nuevo al más viejo. Cada item: `id`, `userId`, `username`, `userStatus`,
`content`, `platform`, `appVersion`, `status`, `createdAt`, `readAt`,
`resolvedAt`, `resolvedBy`. Errores `{"error": ...}`: `400` parámetros
inválidos, `403` rol o cuenta, `404` reporte inexistente, `409` ya resuelto.

## Evidencia

- identity-service: tests de controller, servicio e integración con PostgreSQL
  (migración V16, UPDATE condicionales, filtro, conservación con autor
  bloqueado o eliminado).
- Gateway: tests de rutas (mapeo, UUID, métodos y roles).
- backoffice-web: tests de cliente y pantalla, y `e2e/feedback-inbox.e2e.ts`
  (manual, contra el entorno desplegado).
