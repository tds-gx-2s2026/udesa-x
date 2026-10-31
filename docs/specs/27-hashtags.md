# Spec #27 — Hashtags

- **Historia:** `tds-gx-2s2026/udesa-x#27` ([E.2 H8], optativa, 3 SP). Sub-issues: back `#113` y front `#110`.
- **Repos afectados:**
  - `post-service`: detección, guardado, límite, consulta y completado de posts viejos (#113);
  - `udesa-x-mobile`: hashtags clickeables, pantalla de resultados y aviso en el composer (#110).
- **Sin cambios:** el Gateway (`/api/posts/search` ya está publicado y los query params pasan sin tocar), los demás servicios y el Backoffice.
- **Sin ADR:** el cambio queda dentro de post-service y se puede revertir. Ninguna decisión cruza servicios ni es difícil de deshacer.

## 1. Problema y resultado esperado

Hoy un post es texto libre. El buscador (`GET /posts/search?q=`) hace un `$regex` sobre el contenido, así que buscar `#udesa` también trae `#udesax` y no hay una noción de «hashtag».

Resultado esperado:
- los hashtags de un post se detectan al publicarlo y se guardan normalizados;
- en la app se ven distintos y se pueden tocar;
- al tocarlos se abre una pantalla con todos los posts visibles que los contienen, del más nuevo al más viejo;
- un post con más de 10 hashtags se rechaza.

## 2. Criterios de aceptación (de #27)

- CA.1: el sistema detecta las palabras precedidas por `#` y las guarda como entidades asociadas al post.
- CA.2: los hashtags se ven con un estilo diferenciado y se pueden tocar.
- CA.3: al tocar un hashtag se abre una pantalla de búsqueda con todos los posts que lo contienen, en orden cronológico.
- CA.4: un post no puede tener más de 10 hashtags. Si los supera, el backend rechaza la publicación.
- CA.5: los hashtags no distinguen mayúsculas: `#UdeSA` y `#udesa` son el mismo.

**Reparto:**
- **#113 (back):** CA.1, CA.4 (rechazo), CA.5 y la consulta de CA.3.
- **#110 (front):** CA.2, la navegación y la pantalla de CA.3, y el aviso de CA.4 en el composer.
- **Integración:** agrupación sin distinguir mayúsculas y navegación por hashtag (checklist de #27).

## 3. Decisiones

Las tomó el responsable de la historia, a partir del enunciado, el código actual y las convenciones de los repos.

| # | Decisión | Por qué |
|---|---|---|
| D1 | **Regla de hashtag (§4)**, idéntica en back y front y probada con la misma tabla de casos (§4.3) | Si la app pinta como hashtag algo que el back no guardó, el link lleva a una pantalla vacía |
| D2 | **La normalización es NFC + `toLowerCase()`.** No se sacan acentos: `#educacion` y `#educación` son distintos | CA.5 sólo pide no distinguir mayúsculas. NFC hace que una «é» compuesta y una descompuesta sean iguales |
| D3 | **El límite de 10 cuenta hashtags distintos ya normalizados** (`#a #A` es 1) | CA.1 habla de entidades. El post guarda un conjunto, no ocurrencias |
| D4 | **Se guarda en un campo `hashtags: string[]` del documento del post**, sin `#`, sin repetidos y en orden de aparición, con el índice multikey `hashtag_created_at_idx` `{ hashtags: 1, createdAt: -1, _id: -1 }` | Es el dato de CA.1 y sostiene la consulta paginada de CA.3. Sirve después para Trending Topics (#30) sin rediseño |
| D5 | **La extracción corre sobre el texto ya recortado y antes del escape HTML** | post-service guarda el contenido escapado (`'` → `&#39;`). Extraer después crearía hashtags falsos como `#39` |
| D6 | **Tienen hashtags los originales y las respuestas.** Los reposts no tienen texto propio y quedan con `[]` | Las respuestas también son posts que «contienen» el hashtag |
| D7 | **La consulta es `GET /posts/search?hashtag=<tag>`**, con la misma respuesta, paginación, privacidad y orden que la búsqueda de texto | El Gateway ya publica `/posts/search` y no toca los query params: no hace falta una ruta nueva. Se reutilizan la privacidad y el cursor ya probados |
| D8 | **El orden es del más nuevo al más viejo** (`createdAt` desc, `_id` desc) | Es el orden del feed y de la búsqueda |
| D9 | **Los posts que ya existen se completan solos.** Al arrancar, post-service calcula `hashtags` en segundo plano para los documentos que no tienen el campo | La imagen productiva no trae `mongosh` (README). Así no hay pasos manuales en producción y se usa el mismo código de extracción. Los posts viejos con más de 10 hashtags se guardan completos: el límite se aplica al publicar |
| D10 | **El borrado lógico vacía `hashtags`** igual que `content` | Un tombstone no conserva datos del contenido |
| D11 | **En mobile hay una pantalla propia `/hashtag/[tag]`** que reutiliza `ResultsList`, `PostResultCard` y `useCursorSearch` | Es la «pantalla de búsqueda» de CA.3 sin mezclar un modo nuevo en el estado del buscador |
| D12 | **Los hashtags se pintan en `PostCard`** (feed, perfil, hilo y guardados) **y en `PostResultCard`** (búsqueda y pantalla de hashtag), con un componente nuevo `PostText` | Son las únicas dos superficies que muestran el texto de un post |
| D13 | **El composer** (post y respuesta) cuenta los hashtags distintos con la misma regla, avisa y deshabilita el envío si pasan de 10. Si igual llega un 400, muestra su mensaje | CA.4 en el front: prevenir y comunicar. El backend sigue siendo la autoridad |

## 4. Regla de hashtag

### 4.1 Algoritmo (back y front, el mismo)

`BODY_CHAR` es la clase `[\p{L}\p{M}\p{N}_]` con el flag `u`. No se usan lookbehinds.

1. Recorrer el texto con `/#([\p{L}\p{M}\p{N}_]+)/gu`. El cuerpo es la secuencia más larga de `BODY_CHAR` después de `#`.
2. Descartar la coincidencia si el code point anterior al `#` es un `BODY_CHAR`. El code point anterior se obtiene con `Array.from(texto.slice(0, índice)).pop()`, que respeta los pares sustitutos. Al principio del texto no hay anterior y la coincidencia vale.
3. Descartar la coincidencia si el cuerpo no tiene al menos una letra (`/\p{L}/u`). `#2026` no es hashtag.
4. Normalizar el cuerpo con `cuerpo.normalize('NFC').toLowerCase()`.
5. Devolver los cuerpos normalizados sin repetidos, en el orden de la primera aparición.

La regla se aplica sobre el texto tal como lo escribió el usuario, sin escapar y sin normalizar. Sólo se normaliza cada cuerpo.

En la app, la segmentación para pintar usa las mismas coincidencias sobre el texto recibido, que mobile ya decodifica en `apiRequest`. El segmento conserva el texto original (`#UdeSA`) y lleva el valor normalizado (`udesa`) para navegar.

### 4.2 Constantes y mensajes

- `MAX_HASHTAGS_PER_POST = 10`.
- Error del backend (400): `Un post puede tener hasta 10 hashtags`.
- Aviso del composer: `Podés usar hasta 10 hashtags (tenés N).`, con N la cantidad de hashtags distintos.

### 4.3 Tabla de casos (obligatoria en los tests de los dos repos)

| Texto | Hashtags |
|---|---|
| `Hola #UdeSA` | `["udesa"]` |
| `#udesa y #UdeSA y #UDESA` | `["udesa"]` |
| `#Educación #educación` | `["educación"]` |
| `#Educación` (é descompuesta) | `["educación"]` |
| `#ñandú #日本` | `["ñandú", "日本"]` |
| `C# y a#b` | `[]` |
| `#2026` | `[]` |
| `#2026udesa` | `["2026udesa"]` |
| `#udesa_2026!` | `["udesa_2026"]` |
| `#hola-mundo` | `["hola"]` |
| `##udesa` | `["udesa"]` |
| `(#udesa)` | `["udesa"]` |
| `🎉#fiesta` | `["fiesta"]` |
| `it's #great` | `["great"]` |
| `# udesa` y `#` | `[]` |
| `#b #a #b` | `["b", "a"]` |

Límite:
- 10 distintos se aceptan;
- 11 distintos se rechazan;
- `#a #A #a` repetido muchas veces cuenta 1.

## 5. Back — post-service (#113)

### 5.1 Contratos

**`POST /posts` y las respuestas** (`POST /posts/:id/replies` y la ruta de respuestas de `PostsController`):
- Con más de 10 hashtags distintos responden **400**, con `message: "Un post puede tener hasta 10 hashtags"`, y no escriben nada.
- El resto del contrato no cambia. La respuesta no agrega campos.

**`GET /posts/search?hashtag=<tag>[&cursor=<cursor>]`** (Bearer, como hoy):
- `tag` es el cuerpo con o sin `#` adelante, en cualquier mayúscula. Se valida con la regla de §4: un solo hashtag completo, al menos una letra, hasta 280 code points. Se normaliza igual.
- Si es inválido, o si no es un string, responde **400** `Invalid hashtag`.
- Si vienen `q` y `hashtag` a la vez (los dos distintos de `undefined`), responde **400** `Invalid search query`.
- Respuesta: el mismo `SearchPage` de la búsqueda de texto, con `items`, `nextCursor` y `query`. `query` devuelve `#<tag normalizado>`.
- Visibilidad, autor dado de baja, tombstones, tope de 20, `MAX_REFILL_PASSES` y cursor: iguales a `q`. Se reutiliza el mismo recorrido.
- Sin `q` y sin `hashtag`, el comportamiento sigue igual que hoy (400).

### 5.2 Plan de implementación (obligatorio)

1. **`src/posts/hashtags.ts`:** `MAX_HASHTAGS_PER_POST`, `normalizeHashtag(body)` y `extractHashtags(text): string[]` según §4.1.
2. **`src/posts/errors/too-many-hashtags.error.ts`:** `TooManyHashtagsError extends InvalidPostContentError`, con el mensaje de §4.2 y `name = TooManyHashtagsError.name`. Por herencia, los `catch` actuales de `PostsController` y `RepliesController` ya lo convierten en 400.
3. **`src/posts/post-content.ts`:** agregar `parsePostContent(content: unknown): { content: string; hashtags: string[] }`.
   - Llama primero a `sanitizePostContent`: valida y escapa, sin cambios.
   - Después extrae de `(content as string).trim()`.
   - Si hay más de 10, lanza `TooManyHashtagsError`.
   - `sanitizePostContent` queda como está.
4. **`src/posts/post.ts`:** `NewPost = Omit<Post, 'id' | 'deleted'> & { hashtags: string[] }`. `Post` no cambia.
5. **`posts.service.ts`** (`createPost` y `createReply`) y **`replies/replies.service.ts`:** usar `parsePostContent` y pasar `hashtags` a `create`. La validación ocurre antes de cualquier escritura y antes de contar el rate limit, como hoy con el contenido.
6. **`persistence/post.schema.ts`:**
   - `@Prop({ type: [String], default: [] }) hashtags!: string[];`
   - el índice `PostSchema.index({ hashtags: 1, createdAt: -1, _id: -1 }, { name: 'hashtag_created_at_idx' })`.
7. **`PostsRepository` y `MongoosePostsRepository`:**
   - `findHashtagPage(hashtag, cursor, limit): Promise<Post[]>`: igual que `searchContentPage`, pero filtra `hashtags: hashtag` en lugar del `$regex`.
   - `softDelete` suma `hashtags: []` al `$set`.
   - `findPostsMissingHashtags(afterId: string | undefined, limit): Promise<{ id: string; type: PostType; deleted: boolean; content: string }[]>`: documentos con `hashtags: { $exists: false }` y `_id > afterId`, ordenados por `_id` ascendente.
   - `setHashtagsIfMissing(updates: { id: string; hashtags: string[] }[]): Promise<void>`: `bulkWrite` de `updateOne`, con filtro `{ _id, hashtags: { $exists: false } }` y `$set: { hashtags }`. Si la lista está vacía, no hace nada.
8. **`search/search.query.ts`:** `parseHashtagQuery(raw: unknown): string`.
   - Si no es un string, 400 `Invalid hashtag`.
   - Hace `trim`, saca un `#` inicial y valida que todo el resto sea `BODY_CHAR`, tenga una letra y mida entre 1 y 280 code points.
   - Devuelve `normalizeHashtag(...)`.
9. **`search/search.service.ts`:** `SearchInput` suma `rawHashtag?: unknown`.
   - Elegir la fuente de páginas: `findHashtagPage(tag, …)` o `searchContentPage(pattern, …)`.
   - El eco: `#tag` o la query normalizada.
   - El resto del algoritmo (refill, visibilidad, cursor, perfiles, likes) no cambia y se comparte, sin duplicar el bucle.
   - Las reglas de 400 son las de §5.1.
10. **`search/search.controller.ts`:** `@Query('hashtag') hashtag?: string`, que se pasa como `rawHashtag`.
11. **`src/posts/hashtags-backfill.service.ts`:** `HashtagsBackfillService`, que implementa `OnApplicationBootstrap` y se registra en `PostsModule`.
    - **`onApplicationBootstrap()`:**
      - si `process.env.NODE_ENV === 'test'`, no hace nada;
      - si no, lanza `run()` sin esperarlo (`void this.run().catch(...)`) y loguea el error con `Logger`. Un error nunca tumba el arranque.
    - **`run(batchSize = 500): Promise<number>`:**
      - recorre `findPostsMissingHashtags` por lotes;
      - calcula `[]` para reposts y borrados, y `extractHashtags(unescape(content))` para el resto (`unescape` de `html-escaper`), sin el tope de 10;
      - llama a `setHashtagsIfMissing` y avanza `afterId` al último id del lote;
      - termina cuando un lote trae menos que `batchSize` o viene vacío;
      - si actualizó algo, loguea `Hashtags completados en N posts`;
      - devuelve la cantidad de documentos procesados.
12. **`migrations/006-hashtags-index.js`:** crea `hashtag_created_at_idx`, igual que 004 y 005. Sumarlo al script `migrate` de `package.json` y a la lista del README.
13. **README:** documentar `GET /posts/search?hashtag=`, la regla de §4, el 400 del límite, el completado al arrancar y la migración 006.

### 5.3 Pruebas (post-service)

**Unitarias:**
- `hashtags.spec.ts`: la tabla de §4.3 completa.
- `post-content.spec.ts`:
  - `it's #great` devuelve el contenido escapado y `["great"]`, sin `39`;
  - con 10 distintos pasa;
  - con 11 lanza `TooManyHashtagsError`, que también es `InvalidPostContentError`;
  - los repetidos cuentan una vez.
- `posts.service.spec.ts` y `replies.service.spec.ts`:
  - `create` recibe `hashtags`;
  - con 11 no se llama a `create` ni a `countByAuthorSince`.
- Specs de controllers: el 400 con el mensaje exacto, en `POST /posts` y en las dos rutas de respuesta.
- `search.query.spec.ts`: `parseHashtagQuery`.
  - Válidos: `udesa`, `#UdeSA`, `ñandú`.
  - Inválidos: vacío, `#`, `2026`, `ude sa`, `a#b`, un número o un array, y 281 code points.
- `search.service.spec.ts`:
  - el modo hashtag usa `findHashtagPage` y nunca `searchContentPage`;
  - el eco es `#udesa`;
  - la visibilidad y el cursor son los mismos;
  - `q` + `hashtag` da 400.
- `search.controller.spec.ts`: pasa `hashtag`.
- `hashtags-backfill.service.spec.ts`:
  - lotes y avance de `afterId`;
  - reposts y borrados quedan en `[]`;
  - `unescape` (contenido `it&#39;s #great` da `["great"]`);
  - no aplica el tope;
  - log y devolución;
  - con `NODE_ENV=test`, `onApplicationBootstrap` no corre;
  - fuera de test, lo lanza y un rechazo se loguea sin propagarse.

**Integración** (`test/posts.hashtags.int-spec.ts`, con MongoDB real, siguiendo `test/posts.search-repo.int-spec.ts`):
- posts de distintos autores con `#UdeSA`, `#udesa` y `#UDESA`: `findHashtagPage('udesa')` devuelve todos, del más nuevo al más viejo, y pagina con cursor sin repetir;
- un post borrado con `softDelete` queda con `hashtags: []` y no aparece;
- `HashtagsBackfillService.run()`:
  - sobre documentos insertados sin el campo, con contenido escapado y un repost, deja los valores correctos;
  - una segunda corrida devuelve 0;
  - no pisa un documento que ya tiene `hashtags`;
- existe el índice `hashtag_created_at_idx`.

**Gates:**
- `npm run lint`, `npm run format:check`, `npm run build`;
- `npm run test:cov` con los umbrales globales del 85 %;
- `npm run test:integration` (`docker compose -f docker-compose.ci.yml run --rm --build integration` o con un Mongo local en `MONGODB_TEST_URI`).

## 6. Front — udesa-x-mobile (#110)

### 6.1 Plan de implementación (obligatorio)

1. **`src/features/posts/lib/hashtags.ts`:**
   - `MAX_HASHTAGS_PER_POST`, `normalizeHashtag`, `extractHashtags` y `countHashtags(text)`, según §4;
   - `splitHashtags(text): { text: string; hashtag?: string }[]`. Los segmentos concatenados reconstruyen el texto exacto; `hashtag` es el valor normalizado.
2. **`src/features/posts/components/post-text.tsx`:** `PostText({ text, style, highlightTerm?, testID? })`.
   - Un `<Text style testID>` con los segmentos.
   - **Segmento hashtag:**
     - `<Text accessibilityRole="link" accessibilityLabel={`Ver posts con #${tag}`} style={{ color: colors.primary, fontWeight: '600' }} onPress={() => router.push(`/hashtag/${encodeURIComponent(tag)}`)} testID={`${testID}-hashtag-${n}`}>`, con `n` = índice del hashtag dentro del texto;
     - adentro, el texto original.
   - **Resaltado:** si hay `highlightTerm`, las coincidencias se calculan con `splitHighlight` sobre el texto completo, no segmento por segmento. Así se sigue resaltando una coincidencia que cae dentro de un hashtag (`udesa` en `Juan #UdeSA`) o que cruza su borde (`Hola #UdeSA` en `Hola #UdeSA fin`).
     - Cada tramo resaltado lleva el mismo estilo de resaltado que `HighlightedText`.
     - Si cae dentro de un hashtag, va anidado dentro del link de ese hashtag. Cada hashtag sigue siendo un solo link, con su texto original completo.
     - Sin `highlightTerm`, el texto común va plano.
3. **`PostCard`:** reemplazar `<Text style={[styles.content, …]}>{source.content}</Text>` por `<PostText text={source.content} style={[styles.content, …]} testID="post-content" />`.
4. **`PostResultCard`:** reemplazar `HighlightedText` por `<PostText text={post.content} highlightTerm={term} style={styles.content} testID="post-content" />`. `HighlightedText` queda para quien más la use; si no la usa nadie, se borra junto con sus tests.
5. **`src/features/search/api/search-posts.ts`:** `searchPostsByHashtag(tag, cursor)` hacia `/posts/search?hashtag=<encodeURIComponent(tag)>[&cursor=…]`, con el mismo `authenticatedRequest` y la misma `baseUrl`.
6. **`src/app/hashtag/[tag].tsx`:**
   - Sesión, como `search.tsx`: `restoring` devuelve `null` y sin sesión hace `Redirect` a `/auth/login`.
   - Toma `tag` con `useLocalSearchParams` y lo normaliza. Si no cumple la regla (como `parseHashtagQuery`), muestra `Hashtag inválido.` y no llama a la API.
   - El título es `#<tag>`.
   - Usa `useCursorSearch(tag, searchPostsByHashtag)` con `ResultsList` (`query = #tag`, `emptyLabel = "posts"`) y `PostResultCard` (`term = #tag`).
   - Tocar un resultado abre el hilo igual que en `search.tsx` (`saveThreadEntry(threadEntry(item))` y `router.push('/post/…')`). Tocar el autor abre el perfil.
7. **Composer** (`create-post-form.tsx` y `reply-composer.tsx`):
   - `const hashtagCount = countHashtags(content)` y `tooManyHashtags = hashtagCount > MAX_HASHTAGS_PER_POST`;
   - con `tooManyHashtags`, el botón queda deshabilitado y se ve el aviso de §4.2 con `testID="hashtag-limit-error"`;
   - `submit` también lo corta y fija ese mensaje;
   - el mensaje de un 400 del backend se sigue mostrando como hoy.

### 6.2 Pruebas (mobile)

- `__tests__/hashtags.test.ts`:
  - la tabla de §4.3 completa con `extractHashtags`;
  - `splitHashtags` reconstruye el texto y marca los segmentos;
  - `countHashtags` y el límite.
- `__tests__/post-text.test.tsx`:
  - pinta los hashtags como link con el estilo, y tocar `#UdeSA` hace `router.push('/hashtag/udesa')`;
  - tocar `#Educación` navega a `/hashtag/educaci%C3%B3n`, codificado una sola vez;
  - `C#` no es link;
  - el resaltado sigue en el texto común, dentro de un hashtag (`udesa` en `Juan #UdeSA`) y cuando cruza su borde (`Hola #UdeSA` en `Hola #UdeSA fin`), y el hashtag sigue siendo un link.
- `post-card.test.tsx` y `post-result-card.test.tsx`: el contenido con un hashtag lo muestra tocable. Los tests que ya buscan el texto completo siguen pasando. `PostResultCard` resalta el término buscado.
- `__tests__/hashtag-screen.test.tsx`:
  - pide `hashtag=udesa`;
  - el título es `#<tag normalizado>`;
  - muestra resultados en el orden del servidor y pagina;
  - estado vacío;
  - hashtag inválido sin llamada;
  - redirección sin sesión;
  - tocar un resultado abre el hilo.
- `search-posts` API: arma la URL de `searchPostsByHashtag` con y sin cursor y codifica `ñ`.
- `create-post-form.test.tsx` y el test del composer de respuestas:
  - con 11 hashtags distintos, aviso y botón deshabilitado;
  - con 10 publica;
  - repetidos cuentan 1;
  - en los dos composers, un 400 del backend muestra su mensaje.

**Gates:** `npm run lint`, `npm run typecheck`, `npm test` y `npm run test:coverage` (umbrales de `jest.config.js`).

## 7. Fuera de alcance

- Trending Topics (#30), menciones (#28) y notificaciones por hashtag.
- Que el buscador de texto pase solo al modo hashtag cuando se escribe `#algo`.
- Plegar acentos, `＃` de ancho completo y detectar URLs: `https://x.com/#seccion` cuenta `#seccion`. Es una limitación conocida.
- Casos especiales de `toLowerCase()` (D2). Back y front aplican la misma regla, así que coinciden entre sí. Son limitaciones conocidas:
  - convierte la sigma griega final en `ς`, así que `#ΟΣ` da `ος` y `#οσ` da `οσ`, y son dos hashtags distintos;
  - al pasar a minúscula una letra con marcas combinantes, como `İ` seguida de `◌̖`, el resultado puede quedar en un orden distinto del de su forma canónica, y las dos variantes cuentan como hashtags distintos.
- Hashtags que crecen al normalizarse: algunos caracteres precompuestos que NFC descompone, como `क़` (U+0958), ocupan un code point al escribirlos y dos después de normalizar. Un hashtag con más de 140 de ellos se guarda, pero su valor normalizado pasa los 280 code points de la búsqueda. Tocarlo muestra `Hashtag inválido.` y la API respondería 400. Los teclados escriben esos caracteres en su forma descompuesta, que no crece. Es una limitación conocida: arreglarla cambiaría el contrato de búsqueda en los dos repos.
- Cambios en el Gateway, el Backoffice o los otros servicios.
- Devolver `hashtags` en las respuestas de posts: la app los calcula con la misma regla.

## 8. Riesgos y rollback

- **Divergencia entre back y front:** se mitiga con la regla de §4 y la misma tabla de casos en los dos repos.
- **Completado al arrancar:** recorre la colección una vez y después sólo los documentos sin el campo. Con varias réplicas, las escrituras con filtro `$exists: false` son idempotentes.
- **Rollback de post-service:** el código anterior ignora el campo `hashtags` y el índice extra. No hace falta limpiar nada.
- **Rollback de mobile:** desaparecen la pantalla y los links. No hay datos locales.

## 9. Validación de punta a punta (checklist de #27)

Con los dos PRs desplegados:

1. publicar `#UdeSA`, `#udesa` y `#UDESA` desde cuentas visibles para quien prueba;
2. tocar cualquiera de los tres y ver los tres posts en `/hashtag/udesa`, del más nuevo al más viejo;
3. intentar publicar 11 hashtags distintos y ver el aviso. Con la API directa, el 400.

Evidencia en un comentario en #27.
