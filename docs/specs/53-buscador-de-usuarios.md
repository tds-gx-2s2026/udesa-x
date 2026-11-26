# Spec — #53 [E.5 H4] Buscador y Detalles de Usuarios

Estado: aceptado · Sprint 8 · Issues: tds-gx-2s2026/udesa-x#53 (historia), #160 (back), #161 (front)
Alcance: transversal (identity-service, social-service, post-service, API Gateway, backoffice-web)

Vive en `udesa-x` porque el detalle junta datos de tres servicios y ninguno es dueño de todos.
Las decisiones se acordaron en el equipo y quedaron en
[el comentario de #53](https://github.com/tds-gx-2s2026/udesa-x/issues/53#issuecomment-6180384171).

---

## 1. Problema y resultado esperado

Un administrador necesita encontrar una cuenta sin saber su email o handle exacto, y ver de
un vistazo en qué estado está y cuánta actividad tiene, para dar soporte o auditarla. Hasta
ahora el Backoffice solo tenía la búsqueda exacta de #54 (`/admin/users/lookup`).

Resultado: en la pantalla "Usuarios" del Backoffice se busca por parte del email o del
handle. Los resultados aparecen en una tabla paginada y, al elegir uno, un panel muestra el
estado, la fecha de registro, los seguidores y los posts, junto con las acciones de bloqueo
de #54.

---

## 2. Decisiones aceptadas

| # | Decisión | Descartado |
|---|---|---|
| D1 | Identity compone el detalle: pide los contadores a social y a post por `/internal` con API key ([ADR 0004](../adr/0004-llamadas-internas-por-http-con-api-key.md)). El Backoffice solo habla con `/api/identity` | Que componga el Backoffice (rutas admin nuevas en social y post y en el Gateway, más superficie de autorización); que componga el Gateway (va contra el [ADR 0003](../adr/0003-gateway-unica-entrada-y-sesion-en-cada-request.md)) |
| D2 | Si social o post no responden, el detalle llega igual con ese contador en `null` y el Backoffice muestra "No disponible" | Fallar cerrado con 503: un contador no filtra nada sensible, a diferencia de los bloqueos en la búsqueda de la app |
| D3 | "Posts" = originales y respuestas sin borrar. Los reposts no cuentan | Todo lo publicado, incluidos reposts (es contenido de otro); solo originales |
| D4 | El estado "En revisión" lo crea #39 como `UNDER_REVIEW`, propuesto a Ana en [#39](https://github.com/tds-gx-2s2026/udesa-x/issues/39#issuecomment-6180384511). Backend y Backoffice muestran el estado que venga, con la etiqueta lista | Agregar el valor en este trabajo (pisa a #39); esperar a #39 para arrancar |
| D5 | Búsqueda parcial y sin mayúsculas sobre email o handle, con los comodines de `LIKE` escapados. Entran todos los roles y estados menos `DELETED`. Sin texto lista todo | Buscar también en el nombre visible (la historia pide email o handle); excluir moderadores y superadmins |
| D6 | Páginas numeradas de 20, con el total de resultados y de páginas | Cursor opaco como la búsqueda de la app (sin total ni salto de página) |
| D7 | Orden: registro más reciente primero, con desempate por id | Handle A-Z; relevancia |
| D8 | La pantalla `/usuarios` pasa a ser buscador, tabla y panel de detalle con las acciones de bloqueo de #54. El endpoint `lookup` se mantiene | Una página aparte (dos buscadores en el panel) |
| D9 | Pueden buscar `MODERATOR` y `SUPERADMIN`, como en el lookup de #54. Identity relee rol y estado del actor desde la base, como en el export | Solo `SUPERADMIN` |
| D10 | Si el texto es un UUID, se busca esa cuenta por id exacto (agregado en la review de identity-service#67), para pegar un id sacado de un log o de una denuncia | Solo email o handle (se perdía lo que permitía el lookup de #54) |
| D11 | Última conexión ([#58](https://github.com/tds-gx-2s2026/udesa-x/issues/58), back #172, front #173): Identity guarda `last_login_at` en cada inicio de sesión exitoso de `/auth/login`, `/auth/admin/login` y el cambio de la contraseña temporal (#50), que también abre una sesión. No la tocan los intentos fallidos, las respuestas `403` ni `/auth/refresh`. Sin backfill: `null` hasta el próximo login | Contar solo `/auth/login` (un admin que solo usa el Backoffice figuraría sin conexión); contar también el refresh (no es un inicio de sesión) |

---

## 3. Contrato

### 3.1 Públicas (a través del Gateway)

Las dos exigen sesión con rol `MODERATOR` o `SUPERADMIN`, verificado por el Gateway y de
nuevo por Identity.

**`GET /api/identity/admin/users?q=&page=0`** → identity `GET /admin/users`

```json
{
  "items": [
    {
      "id": "uuid",
      "username": "@ana",
      "email": "ana@udesa.edu.ar",
      "displayName": "Ana",
      "role": "USER",
      "status": "ACTIVE",
      "createdAt": "2026-08-13T15:04:05Z",
      "lastLoginAt": "2026-11-20T18:30:00Z"
    }
  ],
  "page": 0,
  "size": 20,
  "totalElements": 134,
  "totalPages": 7
}
```

- `lastLoginAt` es el último inicio de sesión exitoso en ISO-8601, o `null` si la cuenta no
  entró desde que se empezó a registrar (D11). La tabla lo muestra con fecha y hora, o "Nunca".
- `q` es opcional; vacío o ausente no filtra. Un UUID busca esa cuenta por id (D10). Más de
  320 caracteres → `400`.
- `page` empieza en 0 y llega hasta 499. Negativo, de 500 en adelante o no numérico → `400`.
  El tope es el mismo offset máximo (10.000 filas) que la búsqueda de la app.
- El Gateway saca la barra final antes de reenviar: `/admin/users/?q=ana` funciona igual.

**`GET /api/identity/admin/users/{id}`** → identity `GET /admin/users/{id}`

```json
{
  "id": "uuid",
  "username": "@ana",
  "email": "ana@udesa.edu.ar",
  "displayName": "Ana",
  "role": "USER",
  "status": "SUSPENDED",
  "createdAt": "2026-08-13T15:04:05Z",
  "lastLoginAt": "2026-11-20T18:30:00Z",
  "suspensionReason": "Spam",
  "suspendedAt": "2026-10-01T12:00:00Z",
  "suspendedBy": "uuid",
  "followersCount": 7,
  "postsCount": null
}
```

- `id` tiene que ser un UUID; si no, el Gateway responde `404` sin llegar a Identity.
- Cuenta inexistente o `DELETED` → `404`.
- `followersCount` o `postsCount` en `null` = ese servicio no respondió (D2).

### 3.2 Internas (Identity → social y post)

Con `X-Internal-Api-Key`. No se publican en el Gateway.

| Servicio | Ruta | Respuesta | Qué cuenta |
|---|---|---|---|
| social | `GET /internal/users/{id}/follow-counts` | `{ "followers": 7, "following": 3 }` | Follows `ACCEPTED`, la misma fuente que el perfil público |
| post | `GET /internal/users/{id}/posts-count` | `{ "postsCount": 12 }` | `ORIGINAL` y `REPLY` con `deleted != true` (D3) |

Un id sin datos devuelve ceros: si el usuario existe lo decide Identity. Identity pide los
dos en paralelo, con los timeouts de su `RestTemplate` (1 s de conexión, 2 s de lectura), y
no reintenta. Solo acepta contadores enteros y no negativos; cualquier otra cosa cuenta
como "no respondió".

---

## 4. Fuera de alcance

- Lógica del estado "En revisión" (5 denuncias, revocar sesiones): es #39.
- Filtrar por estado o por rol en el buscador: la historia no lo pide. El export de #57 sí
  filtra por estado.
- Contadores en la tabla de resultados: se muestran solo en el detalle (CA.1), para no hacer
  dos llamadas por fila.
- Historial de suspensiones: lo cubren los audit logs (#55).

---

## 5. Criterios de aceptación y evidencia

| CA | Evidencia automatizada |
|---|---|
| CA.1 Detalle con estado, fecha de registro, seguidores y posts | identity `AdminUserServiceTest`, `AdminUserControllerTest`, `AdminUserCountsClientTest`, `AdminUserSearchIntegrationTest`; social `test_internal_follow_counts`; post `internal.controller.spec`, `posts.authored-count.int-spec`; backoffice `UsersPage.test` |
| CA.2 Coincidencias parciales | `AdminUserSearchIntegrationTest` (sin mayúsculas, por email o handle, `_` literal, sin eliminadas) |
| #58 CA.1 Login exitoso actualiza la última conexión; fallido, `403` y refresh no | identity `AuthServiceTest`, `AdminUserSearchIntegrationTest` |
| #58 CA.2 La tabla muestra fecha y hora del último login, o "Nunca" | identity `AdminUserControllerTest`; backoffice `UsersPage.test`, `adminUsersClient.test`, E2E `admin-block.e2e` |
| CA.3 Paginación | `AdminUserSearchIntegrationTest` (21 cuentas, dos páginas sin repetir); gateway `routes.test` y `auth.test`; backoffice `UsersPage.test` (Anterior y Siguiente) |

El estado "En revisión" del CA.1 queda cubierto cuando entre #39 (D4).
