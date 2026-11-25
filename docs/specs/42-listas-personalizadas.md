# #42 Listas Personalizadas — diseño

Estado: implementada en ramas `feat/42-listas-personalizadas` (social, post, udesa-x, mobile), pendiente de revisión del equipo. El E2E `e2e/lists.e2e.ts` está escrito pero se corre recién después del deploy. Issues: [#42](https://github.com/tds-gx-2s2026/udesa-x/issues/42)
(padre, 3 SP), [#139](https://github.com/tds-gx-2s2026/udesa-x/issues/139) (BACK) y
[#140](https://github.com/tds-gx-2s2026/udesa-x/issues/140) (FRONT). Sprint 13.

## 1. Qué y por qué

El usuario arma listas privadas de cuentas que sigue (ej. «Compañeros de carrera», «Noticias») y abre un feed
que muestra sólo los posts de los miembros de una lista. Sirve para leer por tema o grupo sin perder el feed
«Siguiendo».

Criterios de aceptación (#42):

- CA.1: un usuario puede pertenecer a más de una lista.
- CA.2: hay un feed filtrado que muestra exclusivamente posts de los miembros de la lista elegida.
- CA.3: si el dueño deja de seguir o bloquea a un miembro, el backend lo saca automáticamente de sus listas.
- CA.4: borrar una lista no afecta los follows: esos autores siguen en «Siguiendo».

### Objetivos

- Crear, renombrar y borrar listas; agregar y sacar miembros.
- Feed por lista con la misma forma, paginación y reglas de visibilidad que «Siguiendo».
- Limpieza automática y atómica en unfollow, block y baja de cuenta.

### Fuera de alcance

- Listas públicas, compartidas o seguibles por otros; descripción o imagen de la lista.
- Notificar a alguien que lo agregaron a una lista (las listas son privadas: el miembro nunca se entera).
- Listas como chips o pestañas en Home (se descartó, ver §3).
- Fijar listas, ordenarlas a mano o buscar dentro de una lista.

### Anti-objetivos

- Que una lista muestre posts que «Siguiendo» no mostraría (bloqueos, cuentas privadas no seguidas).
- Que alguien siga en una lista después de que el dueño lo dejó de seguir o lo bloqueó, aunque sea por
  un instante o por un fallo entre servicios.
- Que se pueda averiguar si existe una lista ajena.

## 2. Decisiones acordadas con el equipo

- **Sólo cuentas seguidas (acordada):** un miembro tiene que ser alguien a quien el dueño sigue con follow
  `ACCEPTED`. Es lo que le da sentido al CA.3.
- **Privadas (acordada):** sólo el dueño ve sus listas y sus miembros.
- **UI: pantalla propia de Listas (acordada, opción A):** se entra desde un ícono en el encabezado de Home,
  como Buscar y Ajustes. No depende del PR de «Para vos» (udesa-x-mobile#61).
- **Arquitectura (acordada, opción 1):** las listas viven en social-service; el feed lo arma post-service.
- **Nombres únicos por usuario (acordada):** un usuario no puede tener dos listas con el mismo nombre, sin
  distinguir mayúsculas. Evita ver dos «Amigos» en la pantalla de Listas.
- **Reposts incluidos (acordada):** el feed de una lista muestra lo que publican los miembros, incluidos sus
  reposts, igual que «Siguiendo» y que las listas de Twitter. Un repost es una publicación del miembro, así
  que no contradice el CA.2 («posts de los miembros»): lo que entra al feed es siempre una acción de un
  miembro. El post original de un repost se muestra con las mismas reglas de visibilidad que en «Siguiendo».

## 3. Alternativas consideradas

| Opción | Qué es | Por qué no / por qué sí |
|---|---|---|
| **1. Listas en social, feed en post** (elegida) | Tablas en Postgres de social; post pide a social los miembros y reutiliza el armado de «Siguiendo». | La limpieza del CA.3 es una transacción local junto al unfollow/block. El feed reutiliza `findFeedPage`, cursor y cards ya probados. |
| 2. Listas en post-service (Mongo) | Todo junto al feed. | Post no se entera de unfollows ni blocks: haría falta un evento o llamada desde social, y si falla, el miembro queda en la lista. Rompe el anti-objetivo de §1. |
| 3. Mobile pide posts por ids | `GET /posts?authorIds=…` | Expone un endpoint para leer posts de autores arbitrarios y deja la visibilidad en el cliente. |

En UI se descartó **chips en Home** (`[Siguiendo] [Para vos] [Lista…]`): se cruza con el PR #61 y con muchas
listas el encabezado no escala.

## 4. Diseño

### 4.1 social-service — modelo (migración Alembic nueva)

```
lists
  id          uuid pk
  owner_id    uuid not null
  name        varchar(25) not null
  created_at  timestamptz not null default now()
  updated_at  timestamptz not null default now()
  index (owner_id, created_at desc)
  unique index (owner_id, lower(name))   -- uq_lists_owner_name

list_members
  list_id     uuid not null fk -> lists.id on delete cascade
  member_id   uuid not null
  added_at    timestamptz not null default now()
  pk (list_id, member_id)
  index (member_id)
```

`owner_id` no se repite en `list_members`: la limpieza filtra por `lists.owner_id` con un join/subquery.

### 4.2 social-service — API pública (detrás del gateway en `/social/...`)

Todas con Bearer; el dueño sale de `current_user.sub`, nunca del body ni de la URL. Una lista que no existe
o es de otro responde **404** (no se distingue).

| Método y ruta | Comportamiento |
|---|---|
| `GET /lists` | Listas del viewer, `createdAt` desc, sin paginar (tope en §4.6): `{items: [{id, name, memberCount, createdAt}]}`. Con `?member={userId}` agrega `containsMember: bool` a cada una (para la hoja «Agregar a lista…» del perfil). |
| `POST /lists` `{name}` | `201` con la lista. Nombre recortado, 1–25 caracteres. Tope de listas excedido → `409 LIST_LIMIT_REACHED`. Nombre ya usado por el viewer (sin distinguir mayúsculas) → `409 LIST_NAME_TAKEN`; la unicidad la garantiza el índice, y una carrera entre dos `POST` iguales termina en ese mismo 409. |
| `PATCH /lists/{id}` `{name}` | Renombrar. Mismas validaciones; renombrar a su propio nombre actual (aunque cambie mayúsculas) no es conflicto. |
| `DELETE /lists/{id}` | `204`. Borra la lista y sus miembros (cascade). No toca `follows` (CA.4). |
| `GET /lists/{id}/members?cursor=` | Perfiles hidratados de los miembros, `added_at` desc, reutilizando `fill_hydrated_page` (como `GET /mutes`). |
| `PUT /lists/{id}/members/{userId}` | Agrega. Idempotente: `200` si ya estaba, `201` si se agregó. Si el viewer no sigue a `userId` con follow `ACCEPTED` → `409 NOT_FOLLOWING`. A sí mismo → `400`. Tope de miembros excedido → `409 LIST_MEMBER_LIMIT_REACHED`. |
| `DELETE /lists/{id}/members/{userId}` | `204`; idempotente (`204` aunque no estuviera). |

El chequeo de follow en `PUT` y el insert van en la misma transacción usando `lock_user_pair(viewer, userId)`.
Hoy ese lock lo toman `POST /follows`, `POST /blocks` y aprobar/rechazar solicitudes, pero **no**
`DELETE /follows/{userId}` ni la baja de cuenta. Por eso este trabajo **agrega `lock_user_pair` al unfollow**
(antes de leer el follow); sin eso, un unfollow que confirma entre el chequeo y el insert del `PUT` deja un
miembro huérfano. En la baja de cuenta no se toma el lock por par: después de borrar listas y membresías,
el `PUT` posterior falla igual el chequeo de follow, y un huérfano en ese caso queda filtrado por §4.4.

### 4.3 social-service — limpieza (CA.3) y baja

En la **misma transacción** que ya borra el follow:

- `DELETE /follows/{userId}`: borrar `list_members` con `member_id = userId` de las listas cuyo
  `owner_id = viewer`.
- `POST /blocks/{userId}`: borrar en ambas direcciones — `userId` de las listas del bloqueador y el bloqueador
  de las listas de `userId` (porque el block rompe los follows en ambos sentidos). Corre también cuando el
  block ya existía, igual que el borrado de follows actual.
- `POST /internal/users/{id}/deleted` (baja de cuenta): borrar las listas del usuario y todas sus
  membresías en listas ajenas. Sigue siendo idempotente.

Si en el futuro aparece otro camino que borra un follow `ACCEPTED` (p. ej. «eliminar seguidor»), tiene que
hacer la misma limpieza; se deja un helper único `remove_from_owner_lists(db, owner_id, member_id)` para eso.

### 4.4 social-service — endpoint interno para el feed

`GET /internal/lists/{id}/feed-authors`, con el Bearer del viewer reenviado (mismo patrón que
`/internal/feed-authors`, no API key: el viewer sale del token). Respuesta:

```
{ "authorIds": [...], "mutedAuthorIds": [...] }
```

- `404` si la lista no existe o no es del viewer.
- `authorIds`: miembros que el viewer sigue con follow `ACCEPTED` y sin block en ninguna dirección. La
  condición de follow se vuelve a verificar acá como defensa, aunque §4.3 ya los limpie.
- Los silenciados **no se sacan de la lista** (silenciar es «no quiero ver», no «sacalo de mis listas») pero no
  entran en `authorIds`. `mutedAuthorIds` trae **todos** los silenciados del viewer, no sólo los miembros, igual
  que `/internal/feed-authors`: post lo usa también para descartar reposts cuyo original es de un silenciado, así
  que con sólo los miembros un repost de un silenciado ajeno a la lista se vería en la lista y no en «Siguiendo».

### 4.5 post-service — feed de una lista

`GET /posts/feed/lists/:listId?cursor=`, con `BearerAuthGuard`. Registrarlo antes de `GET /posts/:id` y
extender `posts.routing.spec.ts`.

- Pide `GET /internal/lists/{id}/feed-authors` en `SocialFeedClient` (método nuevo `listAudience`).
- Arma la página con `findFeedPage(authorIds, cursor, PAGE_SIZE + 1, mutedAuthorIds)` y
  `FeedCardsBuilder`, igual que `FeedService.page`. Misma forma de respuesta que `GET /posts/feed`, con
  `suggestions: []` siempre.
- Cursor: el mismo formato del feed (`decodePostCursor(…, 'feed')`); es posicional y no lleva datos de la
  lista, así que reutilizarlo entre listas no expone nada.
- Errores: `404` de social → `404`; social caído o timeout → `503` (como «Siguiendo»); cursor inválido →
  `400` sin consultar a social. Lista sin miembros → `200` con `items: []`, `nextCursor: null`.

### 4.6 Topes (confirmados por Fran el 25/11/2026)

Fran confirmó estos límites durante la revisión del PR #309.

- Hasta **20 listas** por usuario y **100 miembros** por lista. Alcanzan para el caso de uso y mantienen
  acotado el `$in` de `findFeedPage`.
- Nombre de 1 a 25 caracteres después de recortar espacios.

### 4.7 udesa-x — gateway y documentación

- `api-gateway/src/routes.ts`: rutas públicas `GET|POST /social/lists`, `PATCH|DELETE /social/lists/{uuid}`,
  `GET /social/lists/{uuid}/members`, `PUT|DELETE /social/lists/{uuid}/members/{uuid}` (servicio `social`,
  `stripSocial`) y `GET /posts/feed/lists/{uuid}` (servicio `post`, `keep`). `/internal/...` no se expone.
- Actualizar `docs/datos.md` con las tablas nuevas.

### 4.8 udesa-x-mobile

```
Home  [👤] … [🔍] [☰] [⚙]        ☰ → /lists (junto a los íconos actuales: mensajes, notificaciones, buscar, ajustes)

/lists                         /lists/[listId]                 /lists/[listId]/edit
┌─────────────────────────┐   ┌─────────────────────────┐    ┌─────────────────────────┐
│ Listas          [+ Nueva]│   │ Compañeros    [Editar]  │    │ Nombre [Compañeros    ] │
│ Compañeros · 4 miembros >│   │ (posts de los miembros) │    │ Miembros                │
│ Noticias   · 7 miembros >│   │ …                       │    │ @ana            [Quitar]│
│                          │   │ Vacío: «Agregá cuentas  │    │ [+ Agregar miembros]    │
└─────────────────────────┘   │  a esta lista»          │    │ [Borrar lista]          │
                               └─────────────────────────┘    └─────────────────────────┘
```

- **/lists:** las listas del usuario; «Nueva» abre un campo de nombre. Estado vacío explicando para qué sirven.
- **/lists/[listId]:** feed con el mismo componente de posts y scroll infinito que Home. Vacío o sin miembros:
  mensaje con acceso a Editar.
- **/lists/[listId]/edit:** renombrar, ver y quitar miembros, «Agregar miembros» (elige entre la gente que
  sigue, con `GET /social/profiles/{me}/following`) y «Borrar lista» con confirmación que aclara que no deja
  de seguir a nadie (CA.4).
- **Perfil ajeno:** un botón «Listas» junto a la acción de Silenciar (`ProfileMuteAction`), visible sólo si lo
  sigue. No va en el menú «Más acciones»: es un `Alert` que ya usa los 3 botones que admite Android. Abre una
  hoja con `GET /social/lists?member={id}` y un check por lista que llama `PUT`/`DELETE` de miembros.
- Errores `409` con mensaje claro (límite, nombre ya usado, ya no lo seguís); `404` al abrir una lista borrada vuelve a /lists.

## 5. Evidencia necesaria para Done

- **social (pytest, integración):** CRUD y validaciones; nombre repetido (también con otras mayúsculas) → 409 en crear y renombrar, pero dos usuarios sí pueden usar el mismo nombre; 404 para listas ajenas en todas las rutas; un usuario
  en dos listas (CA.1); `PUT` sin follow → 409; unfollow saca de las listas del dueño y sólo de esas (CA.3);
  block saca en ambas direcciones (CA.3); borrar lista no toca follows (CA.4); baja de cuenta limpia; carrera
  `PUT` miembro vs unfollow no deja huérfanos; `feed-authors` de lista excluye bloqueados y devuelve
  silenciados.
- **post (Jest + int-spec):** el feed de lista trae sólo posts y reposts de miembros, y nada de no miembros que no haya sido reposteado por uno (CA.2); excluye silenciados;
  404/503/400 según §4.5; ruteo antes de `/posts/:id`.
- **gateway:** tests de rutas nuevas y que `/internal/lists` no sea público.
- **mobile:** tests de pantallas y de la hoja del perfil; E2E de punta a punta: crear lista, agregar dos
  cuentas, ver su feed, dejar de seguir a una y comprobar que sale de la lista y del feed, borrar la lista y
  comprobar que «Siguiendo» sigue igual.

## 6. Orden de entrega sugerido

1. social-service (modelo, API, limpieza, interno) — desbloquea todo.
2. post-service (feed de lista) y udesa-x (gateway) en paralelo.
3. udesa-x-mobile.

Cada repo en su rama y PR propios, con referencia a #139/#140.

## 7. Queda a criterio de quien implementa

Nombres internos de clases y funciones, estructura de componentes en mobile, textos exactos de la UI y de los
mensajes de error, y el detalle de los tests mientras cubran §5.
