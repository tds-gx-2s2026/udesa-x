# Spec — #9 [E.1 H4] Eliminación de Cuenta

Estado: aceptado · Sprint 6 · Issue: tds-gx-2s2026/udesa-x#9
Alcance: transversal (identity-service, social-service, post-service)

Este spec es la fuente de verdad para implementación y review. Vive en `udesa-x` porque
atraviesa tres repos y ninguno es dueño del contrato.

---

## 1. Problema y resultado esperado

`identity-service` aplica soft-delete correctamente (`status=DELETED`, sesiones y refresh
revocados, imágenes borradas) pero **no notifica a nadie**. Como consecuencia, una cuenta
eliminada sigue apareciendo en el feed, en listas de seguidores y en hilos de conversación.

Al iniciar este trabajo, la lógica de destino **ya existía y estaba testeada** en
`post-service`: filtrado de feed y tombstone `[Usuario eliminado]`. El receptor
`UserDeletedConsumer` estaba registrado pero **nada invocaba `consume()`**, y
`social-service` todavía no tenía receptor. Los receptores quedaron integrados en
`post-service#32` y `social-service#16`; `identity-service#41` completa el transporte.

Resultado esperado: al confirmar la baja, la eliminación se propaga a social y post; si un
destino está caído, el sistema converge solo sin intervención manual.

---

## 2. Decisiones aceptadas

| # | Decisión | Descartado |
|---|---|---|
| D1 | Transporte HTTP interno directo identity → social/post con `X-Internal-Api-Key` | broker (no hay infra), outbox |
| D2 | La baja de identity se confirma siempre; nunca se revierte por un destino caído | rollback transaccional |
| D3 | Reconciliación por barrido periódico cada 60s, configurable | tabla de fallos, pull desde consumidores |
| D4 | CA.2 borra `follows` en ambas direcciones; **conserva `blocks`** | borrar blocks |
| D5 | Auth interna de post: `X-Internal-Api-Key` (convención dominante) | inventar un cuarto modelo |
| D6 | Backfill de DELETED históricos: `deleted_at = now()`, propagación en NULL | dejarlos no reconciliables |

**Refinamiento de D3 (explícito).** El estado de propagación se registra **por destino**
(`social_propagated_at`, `post_propagated_at`), no en una sola columna. Una sola columna no
puede representar "social OK, post falló": el barrido reenviaría para siempre o marcaría
completo con post desactualizado.

**Nota sobre D6.** El `deleted_at` asignado por backfill es un **baseline de reconciliación,
no la fecha histórica real de baja**. Debe documentarse así en la migración.

---

## 3. Contratos públicos

Ambos endpoints son **internos**, idempotentes, y exigen `X-Internal-Api-Key`.
Invocarlos dos veces con el mismo `userId` produce el mismo estado final.

### 3.1 social-service

```
POST /internal/users/{user_id}/deleted
Header: X-Internal-Api-Key: <clave>

200 {"deletedFollows": <int>}
401  clave ausente o inválida
503  clave no configurada en el servicio
```

Efecto: borra **todas** las filas de `follows` donde `follower_id = user_id` OR
`followee_id = user_id`, sin importar `status` (cubre ACCEPTED y PENDING).
**No toca `blocks`. No toca `follow_request_log`.**

Guard: `verify_internal_service` (ya existe en `app/auth.py:71`).

### 3.2 post-service

```
POST /internal/users/{userId}/deleted
Header: X-Internal-Api-Key: <clave>

200 {"ok": true}
401  clave ausente o inválida
503  clave no configurada en el servicio
```

Efecto: construye un `UserDeletedEvent` y lo pasa a `UserDeletedConsumer.consume()`.
**La lógica de dominio no se toca**: el consumer y `handleUserDeleted` ya existen.

Es el **primer** endpoint `/internal` de post-service. Requiere un guard **inbound** nuevo
(hoy post solo usa `INTERNAL_API_KEY` de forma saliente).

---

## 4. Arquitectura y mecanismo exigido

### 4.1 Fan-out post-commit (identity)

**El precedente `acceptPendingFollows` NO se copia.** Llama HTTP dentro de
`UserService.updatePrivacy`, que es `@Transactional`, y sin `try/catch`: si social está caído,
la excepción revierte el cambio. Reproducir ese patrón violaría D2.

Estructura exigida:

1. Un método transaccional hace **solo** la baja (validación de contraseña, `status=DELETED`,
   `deleted_at=now()`, revocación de sesiones y refresh, borrado de imágenes). Commitea.
2. Un orquestador **no transaccional** llama al anterior y, **después de que retorna**,
   ejecuta el fan-out.
3. El fan-out captura excepciones **por destino**: un fallo de social no impide intentar post.
4. Cada destino exitoso marca su timestamp en una transacción propia.
5. Ningún fallo de propagación se propaga al usuario: la respuesta HTTP sigue siendo 200.

No se acepta "última línea dentro del método transaccional".

### 4.2 Barrido de reconciliación (identity)

- `@EnableScheduling` **no existe hoy** en identity: es infraestructura nueva.
- La lógica de barrido vive en un método inyectable plano, invocable directamente por tests.
- `@Scheduled(fixedDelayString = "${app.deletion.reconcile-interval-ms:60000}")` es un
  **wrapper delgado** en un bean dedicado que solo delega.
- Ese bean se anula en tests vía `@ConditionalOnProperty(name="app.deletion.reconcile-enabled",
  havingValue="true", matchIfMissing=true)`. Surefire y Failsafe inyectan `false` como
  system property durante las suites.
  Sin esto los tests de integración quedan flaky.
- Selección del barrido: usuarios con `status=DELETED` **y** al menos un destino en NULL.
  Reenvía solo a los destinos pendientes.

### 4.3 Configuración

identity (`application.properties`), siguiendo el estilo existente:

```
app.post-service.base-url=${POST_SERVICE_URL:http://localhost:3000}
app.http-client.connect-timeout-ms=${HTTP_CLIENT_CONNECT_TIMEOUT_MS:1000}
app.http-client.read-timeout-ms=${HTTP_CLIENT_READ_TIMEOUT_MS:2000}
app.deletion.reconcile-interval-ms=${DELETION_RECONCILE_INTERVAL_MS:60000}
app.deletion.reconcile-enabled=${DELETION_RECONCILE_ENABLED:true}
```

Ya existen `internal.api-key` y `app.social-service.base-url`.

### 4.4 Migración (identity, Flyway `V7__add_user_deletion_propagation.sql`)

Agrega a `users`: `deleted_at`, `social_propagated_at`, `post_propagated_at` (todas nullable).

Backfill, en la misma migración:

```sql
UPDATE users SET deleted_at = now()
WHERE status = 'DELETED' AND deleted_at IS NULL;
```

Con comentario explicando que ese valor es baseline de reconciliación y no fecha histórica.
Los `*_propagated_at` quedan NULL para que el barrido los tome una vez.

Índice para el barrido sobre `status` + destinos pendientes.

---

## 5. Invariantes

1. La baja de identity **nunca** se revierte por un fallo de social o post.
2. **Toda transición a `DELETED` setea `deleted_at`**, garantizado en un solo lugar.
   Hoy el único escritor es `UserService.deleteAccount`; `changeAccountStatus` no tiene
   llamadores productivos pero es una segunda vía latente y hay trabajo de admin en curso
   (`identity-service#40` ya mergeado; los trackers #157 y #59 siguen abiertos). Sin esta
   invariante, un usuario quedaría
   invisible para el barrido de forma permanente.
3. Toda propagación es idempotente.
4. Los contadores **no se reparan a mano**: se derivan de `follows` ACCEPTED (social PR#13).
   Borrar las relaciones corrige los contadores por construcción.
5. Nunca se expone `authorId` de un autor eliminado.
6. `blocks` se conservan.
7. Un usuario eliminado no puede loguearse ni refrescar (ya cumplido, no regresionar).

---

## 6. Alcance

**identity-service**
- Migración V7 con backfill.
- Campos nuevos en `User`.
- Separación transaccional + orquestador con fan-out post-commit.
- Cliente HTTP a post (el de social ya existe).
- Servicio de barrido + wrapper `@Scheduled` + `@EnableScheduling`.

**social-service**
- `POST /internal/users/{user_id}/deleted` con `verify_internal_service`.
- Borrado de follows en ambas direcciones.
- Tests unit + integración.

**post-service**
- Guard interno inbound nuevo.
- `POST /internal/users/:userId/deleted` que invoca el consumer existente.
- Tests.

**No se toca mobile.** El tipo `VisiblePostAuthor` de `origin/main` ya es tombstone-aware
(`id?`, `displayName?`), verificado. No hace falta cambio ni issue.

---

## 7. Fuera de alcance

- Broker, outbox, RabbitMQ.
- Borrado de `blocks` y de `follow_request_log` (este último es un ledger de **rate limit**,
  `follows.py:41-66`, no un almacén de solicitudes pendientes).
- Resolver #192 (se le aporta un caso consolidado, no se decide).
- Hard delete / purga física.
- **Arreglar `acceptPendingFollows`** — es un bug latente conocido; se documenta, no se toca.
- Cerrar #201 (queda desbloqueado, no cerrado).

---

## 8. Dependencias y riesgos

- **#201 NO bloquea.** El arreglo de contadores se mergeó el 17/09 (social PR#13).
  La relación es inversa: #9 aporta el CA de eliminación que #201 necesita.
- El listado paginado de seguidores/seguidos **no está en social `main`** (va en PR#14,
  abierta). CA.2 se verifica por contadores e inspección directa, no contra ese listado.
- Riesgo: mientras un destino siga caído, su propagación permanece pendiente y genera un
  `WARN` en cada intento. No hay una ventana temporal ni un corte definitivo: el barrido
  reintenta todos los `DELETED` incompletos en ciclos posteriores. Los timeouts finitos del
  cliente HTTP evitan que un destino detenido bloquee la baja, el segundo destino o el barrido.
- Rollback: los tres cambios son aditivos. Revertir el fan-out deja el sistema en el estado
  actual; las columnas nuevas quedan inertes.

---

## 9. Criterios de aceptación

| ID | Criterio |
|---|---|
| AC.1 | Al eliminar la cuenta, social borra todas las relaciones del usuario en ambas direcciones (CA.2). |
| AC.2 | Los contadores de terceros reflejan el cambio al refrescar, sin reparación manual (CA.2). |
| AC.3 | Los posts originales del eliminado dejan de aparecer en feed y timeline (CA.4). |
| AC.4 | Respuestas y reposts muestran `[Usuario eliminado]` (CA.5). |
| AC.5 | Con un destino caído durante la baja, la respuesta al usuario sigue siendo exitosa y la baja persiste. |
| AC.6 | Cuando un destino vuelve a responder, un barrido posterior lo deja consistente **sin intervención manual**, sin límite temporal de reintentos. |
| AC.7 | Reenviar la notificación no altera el resultado (idempotencia verificada por test). |
| AC.8 | Los endpoints internos rechazan llamadas sin `X-Internal-Api-Key` válida. |
| AC.9 | `blocks` sobreviven a la eliminación. |
| AC.10 | Un usuario eliminado sigue sin poder loguearse ni refrescar (no regresión). |

---

## 10. Validación esperada

Determinística y ejecutable. Cada repo corre su suite propia y muestra output real.

- **identity**: `./mvnw clean verify`. Tests nuevos: fan-out post-commit (verificar que un fallo
  de destino no revierte la baja), timeouts HTTP reales, captura por destino, barrido que
  selecciona solo pendientes, idempotencia, migración aplicada desde base fresca y desde base
  con DELETED preexistentes.
- **social**: `pytest` unit + integración. Tests nuevos: borrado bidireccional, `blocks`
  intactos, idempotencia, guard 401/503.
- **post**: `npx jest` + `npm run test:integration`, `npm run lint`, `npm run build`. Tests
  nuevos: guard y endpoint delegando al consumer.
- **E2E coordinado**: identity + social + post. Si no entra en Sprint 6, se declara pendiente
  explícito, con el precedente de #23 en Sprint 5. No se cierra la historia en silencio.

---

## 11. Impacto en documentación

- README de cada servicio: variables de entorno nuevas (`POST_SERVICE_URL`,
  `DELETION_RECONCILE_INTERVAL_MS`, `DELETION_RECONCILE_ENABLED`) y endpoint interno.
- Registro de decisiones: D1, D2 y D3 quedan documentadas con sus alternativas
  descartadas en la **sección 2 de este spec**, que es el registro durable. No se crea
  un ADR en `identity-service/.ai/decisions.md` porque ese directorio no está bajo
  control de versiones: es estado local y no llegaría a quien revise. Al ser una
  decisión que cruza tres repos, este spec transversal es su lugar natural.
- Aporta un caso consolidado a #192 (contrato de autenticación entre servicios):
  post-service pasa a exponer su primer `/internal` usando `X-Internal-Api-Key`.
- #9 ya registra que #201 no bloquea esta historia y conserva la trazabilidad histórica.
