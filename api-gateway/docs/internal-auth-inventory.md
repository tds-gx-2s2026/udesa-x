# Autenticación interna: inventario para #192

Relevamiento del 21/09/2026, posterior al merge de Post #32 y Social #16.

> Actualización del 02/10: lo que acá figura como pendiente ya está en `main`: Identity #45, Social #17, Identity #42, Identity #39 y Gateway #212. Cómo quedaron las llamadas internas está en el [ADR 0004](../../docs/adr/0004-llamadas-internas-por-http-con-api-key.md).

La tabla distingue el código integrado del nuevo endpoint implementado en Identity #45; el contrato aprobado de #202 se enlaza al final.

| Servicio destino | Método y ruta privada | Credencial actual | Uso |
|---|---|---|---|
| Identity | `GET /internal/users/{id}` | `X-Internal-Api-Key`, autenticado como `ROLE_SERVICE` | Estado/privacidad para consumidores internos |
| Identity | `GET /internal/users/{id}/profile` | `X-Internal-Api-Key` | Perfil público consultado entre servicios |
| Identity | `POST /internal/users/profiles` | `X-Internal-Api-Key` | Hidratación por lote |
| Social | `POST /internal/users/{id}/accept-pending-follows` | `X-Internal-Api-Key` mediante `verify_internal_service` | Cambio de privacidad en Identity |
| Social | `GET /internal/feed-authors` | Bearer del usuario, validado por Identity | Post consulta audiencia del actor |
| Social | `POST /internal/users/{id}/deleted` | `X-Internal-Api-Key` mediante `verify_internal_service` | Receptor de baja, integrado en [PR #16](https://github.com/tds-gx-2s2026/social-service/pull/16) |
| Post | `POST /internal/users/{id}/deleted` | `X-Internal-Api-Key` mediante `InternalApiKeyGuard` | Receptor de baja, integrado en [PR #32](https://github.com/tds-gx-2s2026/post-service/pull/32) |

La tabla histórica del issue quedó desactualizada: `accept-pending-follows` ya no es anónimo y Post sí expone un receptor interno. El productor de baja en [Identity #41](https://github.com/tds-gx-2s2026/identity-service/pull/41) ya está integrado; integrar receptores no prueba todavía el flujo completo.

Social también atiende `GET /profiles/{id}/social` para composición desde Post con el Bearer del actor. Aunque no está bajo `/internal`, tampoco pertenece a la allowlist pública del Gateway. Un nombre de namespace no sustituye el inventario de exposición.

## Evidencia

- [Identity: filtro de credencial interna](https://github.com/tds-gx-2s2026/identity-service/tree/main/src/main/java/com/udesax/identity_service/config) y [controladores](https://github.com/tds-gx-2s2026/identity-service/tree/main/src/main/java/com/udesax/identity_service/controller).
- [Social: endpoints internos](https://github.com/tds-gx-2s2026/social-service/blob/main/app/routers/internal.py), [autenticación](https://github.com/tds-gx-2s2026/social-service/blob/main/app/auth.py) y [tests HTTP internos](https://github.com/tds-gx-2s2026/social-service/blob/main/tests/integration/test_internal_auth.py).
- [Post: guard interno](https://github.com/tds-gx-2s2026/post-service/blob/main/src/auth/internal-api-key.guard.ts) y [cliente de Social](https://github.com/tds-gx-2s2026/post-service/blob/main/src/posts/feed/social-feed.client.ts).
- Gateway: `test/unit/routes.test.ts` y `test/unit/app.test.ts` comprueban que tampoco se publican los receptores de baja mediante `/api/posts/internal/...` ni `/api/social/internal/...`; los rechazos no invocan al proxy.

## Estado del acuerdo y la integración

1. Acordado: `/internal` define visibilidad privada. Las llamadas sin actor usan credencial de servicio; feed-authors conserva identidad de usuario propagada. Ver el [contrato aprobado](session-state-contract.md).
2. API de estado implementada en [Identity #45](https://github.com/tds-gx-2s2026/identity-service/pull/45), pendiente de revisión/merge. Verifica `sub`/`sid` y rol vigente; los endpoints de perfil no reemplazan esa consulta ni `/auth/validate`.
3. Mantener fuera del contrato integrado `GET /internal/users/{id}/blocked-ids` de Social #17 y su consumidor Identity #42 hasta corregirlos y mergearlos.
4. Garantizar aislamiento de los servicios en la infraestructura (#203): la allowlist es protección de superficie, no sustituye las validaciones de cada backend. Los PRs K8s requieren aprobación de Mati.
5. Configurar las claves internas sólo en servidores. No usar JWT_SECRET como credencial de servicio ni entregar las claves internas a Mobile/Backoffice. Identity #39 ya incorpora INTERNAL_API_KEY y SOCIAL_SERVICE_URL; Gateway #212 incluye JWT_SECRET e INTERNAL_API_KEY. Ambos requieren revisión de Mati antes del merge.

El avance cubre el relevamiento y pruebas de no exposición de #192; no cierra el issue ni da por terminado JWT/authz de #202.

## Contrato aprobado para #192

El [contrato de estado](session-state-contract.md) ratifica credencial de servicio versus identidad delegada y agrega `POST /internal/auth/session-state` con API key. No se renombra feed-authors. Fran aprobó HMAC compartido sólo entre Identity y Gateway; el resto conserva `/auth/validate`.
