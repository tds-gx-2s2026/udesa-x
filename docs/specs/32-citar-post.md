# Spec — #32 [E.2 H13] Citar Post (Quote Tweet)

Estado: borrador · Issues: tds-gx-2s2026/udesa-x#32 (historia), #119 (back), #120 (front)
Alcance: transversal (post-service, udesa-x-mobile; el API Gateway no cambia)

Vive en `udesa-x` porque la historia toca post-service y la app, y ninguno de los dos alcanza
para validarla solo.

---

## 1. Problema y resultado esperado

Hoy un usuario puede repostear un post tal cual o responderlo dentro del hilo, pero no puede
compartirlo en su propio perfil y feed sumándole su opinión. La historia pide el "quote tweet"
de Twitter.

Resultado, igual que en Twitter:

1. Al tocar el botón de repost de un post se abre una **hoja desde abajo** con
   "Repostear" (o "Deshacer repost" si ya lo reposteó), "Citar" y "Cancelar".
2. "Citar" abre una **pantalla de post nuevo** con el post citado como tarjeta debajo del
   campo de texto. El comentario se escribe y valida igual que un post normal y puede llevar
   imágenes.
3. Al publicar, la cita aparece en los feeds como **un post del usuario con el original
   embebido adentro**. Si el original se borra, la cita sigue y la tarjeta embebida muestra
   `[Post original eliminado]`.
4. El post original muestra un **contador de citas** en su barra de acciones.

Mockup (boceto validado en la sesión de diseño): hoja con Repostear / Citar / Cancelar,
pantalla "Citar" con la tarjeta del citado abajo, y feed con una cita normal y una con el
original borrado. El contador de citas usa un ícono de comillas (❝) al lado del de repost.

### Criterios de aceptación (de la historia)

- CA.1: el quote tweet muestra el post original embebido dentro del nuevo post.
- CA.2: el comentario cumple las mismas validaciones que un post regular (máx. 280 caracteres).
- CA.3: el post original citado incrementa un contador de "citas" visible.
- CA.4: si el original se elimina, el quote tweet sigue existiendo y muestra
  `[Post original eliminado]` en lugar del contenido embebido.

> La issue dice "sobre #20". #20 es "Crear Post": la cita se construye sobre la creación de
> posts, no sobre el repost (#24 / #101), aunque reutiliza sus guardas.

---

## 2. Decisiones aceptadas

Las marcadas *(propuesta)* las tomó el diseño sin consulta explícita; el resto las acordó el
equipo en la sesión de diseño.

| # | Decisión | Descartado |
|---|---|---|
| D1 | Flujo como Twitter: **hoja desde abajo** al tocar repost, con "Repostear"/"Deshacer repost", "Citar" y "Cancelar" | `Alert.alert` nativo (se ve distinto en iOS, Android y web; en web es pobre); un botón de citar aparte en la barra |
| D2 | **Citar una cita no anida**: la tarjeta embebida de una cita citada muestra sólo su texto e imágenes, sin su propia tarjeta embebida | Anidar recursivamente |
| D3 | El comentario **puede llevar hasta 4 imágenes**, como un post normal. El texto es obligatorio (1–280, máx. 10 hashtags), igual que `POST /posts` hoy | Cita sólo de texto; permitir cita sin texto (eso es un repost) |
| D4 | El contador de citas **sólo muestra el número**; tocarlo no hace nada | Lista de quienes citaron (fuera de alcance) |
| D5 | Mismas guardas que el repost para lo que se cita: no se puede citar un tombstone, un `ORIGINAL` de autor dado de baja, un post no visible para el viewer (`assertVisible`) ni uno bloqueado por `repostPrivacy.assertCanRepost`. Se puede citar un post propio | Reglas propias para citas |
| D6 | **Citar un repost cita su original** (`resolveActionableTarget`) | Citar el wrapper del repost |
| D7 | La cita **cuenta para el límite de 30 posts por hora**: es contenido propio | Excluirla como al repost |
| D8 | Si el **autor del original da de baja su cuenta**, la cita sigue y la tarjeta embebida muestra el tombstone, igual que si lo hubiera borrado | Ocultar la cita, como pasa con el repost |
| D9 | La cita es **un post más**: tipo nuevo **`PostType.QUOTE`**, con `referencedPostId` apuntando al citado. Se puede responder, likear, repostear, guardar, citar y borrar como un `ORIGINAL`; tiene sus propios contadores y aparece en feed, perfil, búsqueda, hashtags y guardados *(propuesta)* | Un campo `quotedPostId` en un `ORIGINAL` (las consultas existentes ya filtran `referencedPostId` junto con `type`, así que un tipo nuevo es lo coherente); una colección aparte |
| D10 | Se crea con el **mismo `POST /posts`** sumando un campo opcional `quotedPostId` (JSON y multipart). No hace falta ruta nueva ni cambio en el Gateway *(propuesta)* | `POST /posts/:id/quote` (ruta nueva en el Gateway, duplicar la subida de imágenes) |
| D11 | `quotesCount` es **derivado**, nunca guardado, como `retweetsCount` (spec 101, D2): cuenta los `QUOTE` no borrados que apuntan al post. Lo sostiene el índice existente `repost_count_idx` `{ referencedPostId, type }`, así que **no hay migración** *(propuesta)* | Contador guardado con `$inc` (sin transacciones en Mongo standalone, se desincroniza al borrar) |
| D12 | Borrar el original **no toca las citas** (`deleteRepostsOf` sólo borra `RETWEET`). Borrar una cita la deja como tombstone como cualquier post y deja de contarse en `quotesCount` del original *(propuesta)* | — |
| D13 | **La visibilidad del original se controla sólo al citar**, igual que el repost: `assertVisible` + `assertCanRepost` exigen que sea propio o de una cuenta pública. Las lecturas **no** vuelven a consultar a social por el autor citado: si después hay un bloqueo o la cuenta pasa a privada, la cita sigue mostrando el original embebido, como hoy el `repostOf` de un repost | Revisar la visibilidad en cada lectura y mostrar el tombstone (una llamada a social por autor citado en cada página, y definir qué hacer si social no responde) |
| D14 | Si el **autor de la cita** da de baja su cuenta, sus `QUOTE` se tratan como sus `ORIGINAL` (ADR 0005) **en todas las reglas de autor dado de baja**: el filtro de listado `$or: [{ authorDeleted: false }, { type: { $ne: ORIGINAL } }]`, `assertRepostable`, `RepliesService.create`, `BookmarksService.bookmark` / `isListable`, el filtro `$elemMatch` de `repostOf` en el feed y la guarda de D5. Así una cita oculta no se puede repostear, responder, guardar ni citar *(propuesta)* | Aplicarlo sólo al listado (la cita oculta seguiría alcanzable por repost, respuesta o guardado); dejarlas visibles con `[Usuario eliminado]` como las respuestas |
| D16 | **Repostear una cita** muestra la cita con su tarjeta embebida, como en Twitter: el `repostOf` de un `RETWEET` cuyo objetivo es una `QUOTE` lleva su propio `quoteOf`. La cita original de ese repost se hidrata con el mismo `findByIds` por página (§4), con las mismas reglas de tombstone *(propuesta)* | Mostrar el repost de una cita sin el embebido |
| D17 | **Búsqueda y hashtags** suman sólo `type` y `quoteOf` a cada resultado (para que `PostResultCard` muestre la tarjeta embebida, CA.1). No suman contadores, imágenes ni estado del viewer que hoy no tienen *(propuesta)* | Igualar los resultados de búsqueda a los items del feed (otra historia) |
| D18 | El autor de `quoteOf` va **con la misma forma que el autor del item en cada lectura**: perfil completo donde ya se enriquece (feed, perfil, guardados, búsqueda) y sólo `{ id }` en `GET /posts/:id`, que hoy no llama a identity. La app reusa los datos que ya tiene (store de hilo y de citar); el fallback por deep link puede mostrar la tarjeta sin nombre *(propuesta)* | Sumar una llamada a identity en `GET /posts/:id` |
| D15 | La tarjeta embebida **no tiene barra de acciones ni contadores**; tocarla abre el hilo del original (`src/app/post/[postId].tsx`). En tombstone no es tocable *(propuesta)* | Acciones dentro del embebido |

---

## 3. Contrato

### 3.1 Crear una cita — `POST /api/posts` → post `POST /posts`

Body JSON (o los mismos campos en multipart, junto a `images`):

```json
{ "content": "Suerte a todos 🍀", "quotedPostId": "6650…" }
```

- `quotedPostId` es opcional. Sin él, `POST /posts` se comporta exactamente como hoy.
- Con él: `content` pasa por `parsePostContent` (D3), aplica el rate limit (D7), se resuelve el
  objetivo con `resolveActionableTarget` (D6) y se aplican las guardas de D5. Post
  inexistente, tombstone, no visible u `ORIGINAL`/`QUOTE` de autor dado de baja → `404`
  genérico, como el repost. `assertCanRepost` también responde `404` (`PostNotFoundError`) y
  rechaza autores privados aunque el viewer los siga: sólo se citan posts de cuentas públicas o
  propios, igual que el repost.
- `quotedPostId` con formato inválido → `400`.
- Se guarda un post `type: QUOTE`, `referencedPostId: <id resuelto>`.
- Respuesta `201`: la misma forma que hoy para un post creado, más `type: "QUOTE"`,
  `quotesCount: 0` y `quoteOf` (ver 3.2).
- `CreatePostDto` suma `@IsOptional() @IsMongoId() quotedPostId`. El controller valida con
  `forbidNonWhitelisted`, así que el campo tiene que estar en el DTO.

### 3.2 La cita en las lecturas

Todo item `QUOTE` que devuelva una lectura (feed, `GET /profiles/:userId`, `GET /posts/:id`,
guardados, y búsqueda y hashtags según D17) lleva un campo **`quoteOf`**:

Original disponible:

```json
"quoteOf": {
  "id": "6650…",
  "type": "ORIGINAL",
  "author": { "id": "…", "username": "ana", "displayName": "Ana", "avatarUrl": "…" },
  "content": "Mañana hay parcial de Taller 😬",
  "images": [ { "url": "…" } ],
  "createdAt": "2026-11-01T12:00:00.000Z"
}
```

Original no disponible (borrado o de autor dado de baja — D8, D12):

```json
"quoteOf": { "deleted": true }
```

- El tombstone **no lleva `id`** ni ningún otro dato del original.
- Una `QUOTE` borrada (tombstone `[Post eliminado]`) que devuelve `GET /posts/:id` o un hilo
  **no lleva `quoteOf`**: el embebido sólo aparece en citas vivas.
- Los items `QUOTE` conservan `referencedPostId` (el id citado) igual que las respuestas; el
  objeto tombstone `{ "deleted": true }` en sí no lleva ningún dato.
- `quoteOf` no tiene contadores ni estado del viewer (D15) y nunca tiene su propio `quoteOf`
  (D2): si el citado es una `QUOTE`, `quoteOf.type` es `"QUOTE"` y trae sólo su texto e
  imágenes.
- El autor de `quoteOf` sigue D18: en feed, perfil y guardados sus autores se suman al mismo batch
  de identidades de la página (`quotedAuthorIdsOf`); en búsqueda, en el batch propio de `SearchService`; en `GET /posts/:id` es
  sólo `{ id }`.
- En un `RETWEET` cuyo objetivo es una `QUOTE`, `repostOf` lleva su `quoteOf` (D16).
- Los contadores, `likedByMe`, `repostedByMe` y `bookmarkedByMe` del item `QUOTE` son **de la
  cita misma**, en el nivel del item (no como en `RETWEET`, donde viven en `repostOf`).
- Una respuesta (`REPLY`) no es una cita: `GET /posts/:id/replies` no cambia salvo sumar
  `quotesCount`. Si una `QUOTE` se muestra como padre de un hilo, lleva `quoteOf`.

### 3.3 `quotesCount`

Todo post devuelto por feed, perfil, `GET /posts/:id`, respuestas y guardados (`ORIGINAL`,
`REPLY`, `QUOTE`, y el `repostOf` de un `RETWEET`) lleva `quotesCount: number`, calculado por página en paralelo con los demás conteos, igual que
`retweetsCount` (D11). Tombstone → `0`.

### 3.4 Otras lecturas y reglas que cambian por el tipo nuevo

- Rate limit (`countByAuthorSince`) y `countAuthoredBy`: `$in` suma `QUOTE`.
- Feed, perfil, búsqueda, hashtags y backfill de hashtags: la cita es contenido indexable y
  listable, como un `ORIGINAL`.
- Guardados: una `QUOTE` se puede guardar; `ListablePost` y `isListable` la aceptan.
- `deleteRepostsOf` sigue filtrando sólo `RETWEET` (D12).
- Filtro de autor dado de baja: la `QUOTE` se trata como `ORIGINAL` (D14).
- El filtro `$elemMatch` de `buildFeedBatchPipeline` que descarta reposts colgantes no debe
  descartar una `QUOTE` aunque su original falte: en ese caso lleva el tombstone. (En la app, el
  equivalente es `isRenderableCard`, ver §5.)

### 3.5 Gateway

Sin cambios de rutas: `POST /posts` ya está expuesto. Si `api-gateway/docs/public-routes.md`
describe el body de `POST /posts`, se suma `quotedPostId`.

---

## 4. Persistencia (post-service, MongoDB)

- `PostType` y el `enum` del schema suman `QUOTE`.
- No hay campos nuevos: `referencedPostId` apunta al citado.
- No hay índices ni migración nuevos: `repost_count_idx` `{ referencedPostId: 1, type: 1 }`
  cubre el conteo de citas.
- El citado se hidrata con **una sola** consulta `findByIds` por página (`loadQuotedPosts` en
  `post-service/src/posts/quotes/quote-of.ts`), compartida por feed, perfil, guardados, búsqueda y
  `GET /posts/:id`; el `$lookup` del feed (`buildFeedBatchPipeline`) sigue siendo sólo para
  `RETWEET`. Una `QUOTE` **nunca** se descarta por un original faltante, borrado o de un autor dado
  de baja: en esos casos se emite el tombstone. El filtro de reposts del pipeline sigue tratando
  `QUOTE` como `ORIGINAL` (D14).

---

## 5. App (udesa-x-mobile)

- **`ShareSheet`** (nuevo, `src/shared/components/ui/`): hoja desde abajo sobre `Modal`, con
  fondo atenuado, opciones "Repostear"/"Deshacer repost", "Citar" y "Cancelar". Se cierra
  tocando afuera o con el gesto/botón atrás. Accesible (roles y etiquetas).
- **`RepostButton`**: el tap deja de alternar directo y abre la hoja. "Repostear"/"Deshacer
  repost" ejecutan el toggle actual sin cambios (optimista, sincronización entre tarjetas).
  "Citar" navega a la pantalla de citar.
- **Pantalla `src/app/compose.tsx`** (ruta nueva, registrada en `_layout.tsx`, con guarda de
  sesión), con param `quotedPostId`. La tarjeta del citado se pasa por un store en memoria como
  `saveThreadEntry`; si no está (deep link, recarga), se pide con `GET /posts/:id`. Usa
  `CreatePostForm` con una prop opcional `quotedPost` que muestra la tarjeta embebida debajo del
  texto y manda `quotedPostId` en `createPost` (JSON y multipart). Al publicar vuelve a la
  pantalla anterior; si es Home, la cita aparece arriba como `lastPost`.
- **`QuotedPostCard`** (nuevo): la tarjeta embebida, con borde redondeado, autor, fecha, texto e
  imágenes; sin acciones (D15). Tap → `/post/[postId]`. Con `quoteOf.deleted` muestra
  `[Post original eliminado]` y no es tocable.
- **`PostCard`**: para `type: QUOTE` muestra el contenido y las acciones de la cita y debajo
  del texto la `QuotedPostCard`. Suma el contador de citas (ícono de comillas, nuevo en
  `icon.tsx`) al lado del de repost, sólo lectura (D4). `PostResultCard` de la búsqueda
  también muestra la `QuotedPostCard`.
- **Al citar**, el `quotesCount` del original sube en la tarjeta de origen sin recargar, con un
  pub/sub como `reply-count-sync` (`subscribeReplyCount`), que Home ya usa para las respuestas.
- `threadEntry()` (`thread.ts`) hoy fuerza `repostOf.type` a `ORIGINAL` salvo `REPLY`: tiene que
  conservar `QUOTE` y su `quoteOf`. `isRenderableCard` (`feed-cards.ts`) acepta toda `QUOTE`.
- **Al borrar un post en la sesión** (`removeDeletedPost`): las `QUOTE` que lo citan **no** se
  quitan; su `quoteOf` pasa a `{ deleted: true }`.
- **Tipos**: `PostType` suma `QUOTE`; `FeedPost` suma la rama `QUOTE` con
  `quoteOf: QuotedPost | { deleted: true }`; `Post` suma `quotesCount`.
- Textos y tokens de `src/shared/theme/tokens.ts`; nada de HTTP en pantallas.

---

## 6. Fuera de alcance

- Lista de quienes citaron un post (D4).
- Notificar al autor del original que lo citaron.
- Citas sin texto o con encuestas, video u otro medio que no sea imagen.
- Editar una cita.
- Sincronizar el contador de citas en tarjetas de otras pantallas que no sean la de origen
  (se refleja al recargar).

---

## 7. Riesgos

- **Privacidad posterior a la cita (D13).** Si el autor del original bloquea al que citó o pasa
  su cuenta a privada, la cita sigue mostrando el original. Es la misma limitación que ya tiene
  el repost y se aceptó para no sumar llamadas a social en cada lectura.
- **Feed más pesado.** Los citados suman un `findByIds` por página (también el de la cita
  original de un repost de cita, D16), que corre antes del batch de identidades: es una ida y
  vuelta secuencial más. Los benchmarks de `post-service/benchmarks` deberían correrse antes y
  después.
- **Rollback.** No hay migración: revertir el código deja los posts `QUOTE` en la base sin que
  las lecturas viejas los entiendan. Antes de revertir en un entorno con citas, borrarlas o
  ocultarlas.

---

## 8. Validación

- **post-service, unit:** crear cita JSON y multipart; validaciones de contenido (vacío, 281,
  11 hashtags) con `quotedPostId`; 404 al citar tombstone, no visible, inexistente u
  `ORIGINAL` de autor dado de baja; error de privacidad como el repost; citar un repost guarda
  el original; rate limit cuenta citas; `quotesCount` sube al citar y baja al borrar la cita;
  `quoteOf` disponible, tombstone por borrado y por baja del autor (sin `id`); cita de cita sin anidar; borrar el original no borra las citas; cita de autor dado de
  baja se oculta.
- **post-service, integración contra MongoDB:** A cita un post de B y la cita aparece en el feed
  y el perfil de A con `quoteOf`; `quotesCount` del post de B es 1; B borra su post y la cita
  sigue con `{ deleted: true }`; búsqueda y hashtags encuentran la cita por su texto.
- **Mobile:** `ShareSheet` (opciones, cancelar, estado "Deshacer repost"); `RepostButton` abre la
  hoja y el repost sigue igual; pantalla de citar (tarjeta, límite 280, imágenes, envía
  `quotedPostId`, fallback a `GET /posts/:id`); `PostCard` con cita, con tombstone y contador;
  `removeDeletedPost` convierte en tombstone. Cobertura ≥ 85%.
- **E2E (#120):** citar un post desde el feed y verlo embebido con el contador en 1; borrar el
  original y ver `[Post original eliminado]` en la cita.
