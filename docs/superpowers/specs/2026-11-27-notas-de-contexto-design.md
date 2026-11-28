# Notas de contexto como respuestas redactadas con IA — diseño

- Fecha: 2026-11-27. Issue: tds-gx-2s2026/udesa-x#285 (parte de #279). Última pieza de #285.
- Repos: ai-service, post-service, udesa-x (Gateway) y udesa-x-mobile.
- Contexto: Propuesta IA v2 §2.C, §3, §5, §7 y §8; ADR 0014 (Verificar con modo explícito);
  `ai-service/docs/verificar.md`; `udesa-x-mobile/docs/specs/285-verificar-mobile.md`.

## Para qué

Verificar ya está en producción, pero su resultado queda en quien verificó. La propuesta lo cierra
con una nota de contexto: cuando un post público sale falso o engañoso, el asistente redacta una
aclaración con fuentes y el usuario decide si la publica. Así el chequeo le llega a quien ve el post
después. Es el último criterio pendiente de #285 («el agente actúa, el usuario confirma»).

## Decisión principal: la nota es una respuesta del usuario

La propuesta imaginaba una nota pegada al post, aparte de las respuestas, con una nota activa por
post. Eso abre preguntas sin dueño: quién gana si dos personas proponen, quién la baja si está mal,
qué hace el autor del post. Decidimos (Fede, 27/11) que la nota se publique **como una respuesta
común del usuario que verificó**, redactada por la IA y revisada por él, con la marca «Redactada con
IA» y sus fuentes. Quien publica es responsable, como con cualquier respuesta; si molesta, se
denuncia la cuenta como hoy. Se mantiene lo que pide #285: borrador con vencimiento, publicación
sólo desde la app con JWT, ai-service sin forma de publicar, límite diario y fuentes validadas.

Cambios respecto de la propuesta (van en un ADR 0015):

- No hay «una nota activa por post» ni la nota viaja como campo del post: es una respuesta (tipo
  `REPLY`) con un campo extra `aiNote`.
- El borrador se redacta **a pedido** (botón «Sugerir respuesta»), no automáticamente: lo pide el
  usuario, no el orquestador, coherente con el modo explícito de ADR 0014.

## Objetivos

- Tras verificar un post, si alguna afirmación salió `falso` o `enganoso`, la app ofrece «Sugerir
  respuesta».
- ai-service redacta un texto de hasta 280 caracteres a partir **sólo** del resultado de esa
  verificación y lo guarda como borrador en post-service, con las fuentes validadas.
- La app muestra la vista previa; el usuario edita el texto, quita fuentes si quiere, descarta o
  publica.
- Publicar crea una respuesta del usuario al post verificado, con `aiNote.sources`, visible para
  todos con la marca «Redactada con IA» y las fuentes. Si el usuario cambió el texto, la marca dice
  «Redactada con IA · editada por @usuario». Nunca hay marca sin al menos una fuente.
- Sólo cuentas públicas: una cuenta protegida no puede proponer notas, porque su respuesta sólo la
  verían sus seguidores (decisión de Fede, 27/11).

## No objetivos

- Notas sobre textos propios (no hay post al que responder) o sobre posts con veredictos
  `verdadero`, `sin_evidencia` o `no_verificado`.
- Votos, revisión por terceros, ocultamiento por el autor o moderación específica de notas: rige lo
  mismo que para cualquier respuesta.
- Caché de verificaciones (`claim_checks`), resumen y Langfuse.
- Editar una respuesta ya publicada (post-service no permite editar posts).

## Anti-objetivos

- Que la marca «Redactada con IA» respalde algo que no salió de una verificación real: ni el texto
  base ni las fuentes pueden venir de la app.
- Que el modelo pueda publicar, o que una inyección en un post o una página convierta el borrador en
  spam (links, menciones, hashtags).
- Que un borrador que nadie confirma deje algo visible.

## Enfoques considerados

### Dónde vive la nota
1. **Nota pegada al post** (propuesta original): exige reglas de unicidad y moderación nuevas.
2. **Respuesta precargada sin borrador en el servidor**: mínimo (ai-service + app), pero no cumple
   el borrador con TTL ni la ruta de publicación de #285.
3. **Respuesta con borrador en el servidor (elegido)**: cumple #285 con piezas chicas en los 4 repos.

### Cómo sabe ai-service que la verificación es suya
El resultado no puede venir de la app: cualquiera podría inventar un veredicto falso con URLs
arbitrarias y publicarlo con la marca «con IA».
1. **En memoria de ai-service, ~30 min (elegido)**: sin configuración nueva; si el pod se reinicia
   en esa ventana, el usuario tiene que volver a verificar. Deja de servir con más de una réplica
   (hoy hay una; el tope de búsquedas ya vive en memoria, ADR 0014).
2. Resultado firmado (HMAC) que la app reenvía: sobrevive reinicios, pero suma un secreto nuevo.
3. Guardar cada verificación en post-service: una escritura por verificación aunque nadie la use.

Si algún día hay más réplicas, se pasa a 2.

## Diseño

### Flujo

```
App ── POST /api/ai/assistant {modo: verificar, post_id} ──▶ Gateway ──▶ ai-service
       ◀── resultado {…, verificacion_id?} ──────────────────────────────┘
                     (verificacion_id sólo si hay post_id y algún falso/enganoso)

App ── POST /api/ai/notes/draft {verificacion_id} ──▶ Gateway ──▶ ai-service
                                                        │ toma la verificación de memoria
                                                        │ Haiku redacta (sin herramientas)
                                                        │ valida el texto
                                                        └─▶ post-service POST /internal/posts/:id/context-notes/drafts
       ◀── {draft_id, texto, fuentes[], expiraEn} ───────┘     (CONTEXT_NOTES_API_KEY + JWT del usuario)

App ── POST /api/posts/:id/context-notes/:draftId/publish {texto, fuentes[]} ──▶ Gateway ──▶ post-service
       ◀── la respuesta creada (FeedPost con aiNote)
```

### ai-service

- **Origen de las afirmaciones (decisión de Fede, 27/11):** con `post_id`, el extractor de Verificar
  lee **sólo el post** (la `pregunta` no aporta afirmaciones), siempre, esté o no prendido
  `NOTES_ENABLED`. Si no, alguien podría adjuntar un post ajeno, preguntar por algo que el post no dice
  y publicarle una respuesta «Redactada con IA» que lo desmiente. Sin `post_id` nada cambia. Se
  documenta en `docs/verificar.md` y en ADR 0015.
- **Registro de verificaciones** (`src/notes/verification-store.ts`): al terminar una verificación
  con `post_id` y al menos un `falso`/`enganoso`, guarda `{id (UUID), sub del JWT, post_id,
  afirmaciones con veredicto falso/enganoso, sus explicaciones y fuentes validadas, creada}`. Vence a
  los 30 min. Tope de entradas en memoria (p. ej. 1.000, descarta la más vieja). Cada id se puede
  usar para un borrador, con hasta **3 intentos**. Devuelve 409 `draft_already_created` cuando ya hay
  un borrador, uno en curso o se agotaron los 3 intentos. Un 502 `draft_failed` y cualquier falla antes
  de que post-service cree el borrador liberan el id. Un aborto durante la llamada a post-service
  (cliente que corta, apagado, tiempo) también lo libera, aun si post-service ya guardó el borrador: ese
  borrador huérfano vence a las 24 h. `private_account` y `verification_not_found` consumen el id:
  reintentar no serviría.
- **Contrato de Verificar**: el `resultado` suma `verificacion_id` (opcional). Nada más cambia.
- **Endpoint** `POST /ai/notes/draft` `{verificacion_id}` → JSON (no SSE). Exige el mismo JWT
  (`sub` igual al guardado); si no coincide, vence, no existe o el post ya no existe → 404
  `verification_not_found`.
- **Redactor**: una llamada a Haiku **sin herramientas**, con las afirmaciones, veredictos,
  explicaciones y citas delimitadas como datos, y el post **no** incluido (ya pasó por el
  extractor; las citas y explicaciones alcanzan). Prompt versionado (`notas-redactor-v1`). Hace dos
  llamadas como máximo dentro de 25 s; el handler completo de ai-service tiene un tope de 28 s y el
  Gateway espera 40 s. Las entidades HTML con que post-service guarda el texto se decodifican antes de
  redactar.
- **Validación del texto** en código (mismo estilo que `checkVerdict`): 20–280 caracteres (tras recortar
  y colapsar espacios), texto plano, sin URLs, dominios, mails, teléfonos, menciones `@`, hashtags `#` ni
  entidades HTML; los caracteres invisibles (zero-width, bidi) se quitan antes de medir y de buscar
  dominios; las abreviaturas con puntos («EE.UU.», «etc.») se admiten. Si falla, un reintento con el motivo;
  si vuelve a fallar → 502 `draft_failed` (la verificación queda usable para otro intento).
- **Fuentes del borrador**: las de las afirmaciones falsas/engañosas, deduplicadas por URL, máximo
  3, con `url` y `titulo` (sin la cita). Las elige el código, no el modelo, y cada URL pasa la allowlist
  de Verificar. Título: espacios colapsados y hasta 200 caracteres; si queda vacío o contiene URLs,
  dominios, mails, teléfonos, menciones o hashtags, se usa el dominio de la URL.
- Crea el borrador en post-service con una clave **dedicada** `CONTEXT_NOTES_API_KEY` (header
  `x-internal-api-key`; Secret `ai-service-context-notes` en ai-service y en post-service) y el JWT del
  usuario. La key cumple `/^[A-Za-z0-9._~+\/=-]{32,512}$/` y se genera con `openssl rand -hex 32` (`"` y
  `\` romperían el Secret YAML armado con `envsubst`). ai-service **no** recibe el `INTERNAL_API_KEY`
  compartido: abre otras rutas internas (p. ej. baja de usuarios) y ai-service es el servicio expuesto a
  contenido web con posibles inyecciones. ai-service **no** tiene cliente de la ruta de publicación (test
  que lo verifica sobre el código).
- Flag `NOTES_ENABLED` (variable de repo `AI_NOTES_ENABLED`, apagado; requiere `VERIFY_ENABLED`).
  Apagado → 404 `notes_disabled` y no se emite `verificacion_id`.

### post-service

- Colección `context_note_drafts`: `{_id, postId, authorId, texto, fuentes:[{url,titulo}],
  promptVersion, createdAt, expiresAt, publishedReplyId?}` con índice TTL en `expiresAt` (24 h). El
  borrador es descartable: lo que queda después de publicar vive en la respuesta (`aiNote`).
- `POST /internal/posts/:id/context-notes/drafts`: guards en orden flag, clave dedicada
  `CONTEXT_NOTES_API_KEY` (comparada en tiempo constante) y JWT del usuario, que define `authorId`; el
  `InternalApiKeyGuard` compartido no abre esta ruta. No alcanza con que no esté en el Gateway: el
  cluster es compartido con otros grupos y no hay NetworkPolicy aplicada, así que cualquiera con un pod
  y una cuenta podría llamarla con su JWT. Nunca se agrega al allowlist del Gateway (`/internal/**`,
  AGENTS.md). Resuelve el post visible para el usuario (un RETWEET al original); rechaza borrado, de
  autor dado de baja o no visible (404 `post_not_found`); exige que quien pide sea cuenta pública (403
  `private_account`; un perfil inexistente cuenta como no público) y recién entonces escribe. Valida
  texto (1–280) y fuentes: 1–3, sólo `https`, sin repetidas, URL ≤ 2000 caracteres, título ≤ 300. **La
  allowlist de dominios se aplica sólo en ai-service**; la defensa de post-service es la clave dedicada.
  Devuelve `{id, postId, text, sources, expiresAt}` con el `postId` canónico.
- `POST /posts/:id/context-notes/:draftId/publish` (JWT, expuesta en el Gateway):
  - el borrador existe, no venció, es del usuario (`authorId = sub`), es de ese post y no se
    publicó;
  - `texto` editado: mismas reglas que una respuesta (1–280, menciones y hashtags como siempre: el
    usuario es el autor);
  - `fuentes`: subconjunto (por URL) de las del borrador, **al menos una**, sin repetidas;
  - el autor de la respuesta es una cuenta pública (mismo cliente de Identity que ya usa el feed);
    si no, 403 `private_account`. El mismo chequeo corre al crear el borrador;
  - `edited = text !== draft.text` (comparación exacta tras `trim`);
  - máximo **5 publicadas por usuario por día** (día argentino), contadas sobre las respuestas del
    usuario con `aiNote`, **borradas incluidas** (borrar no devuelve cupo; no se cuenta sobre los
    borradores, que el TTL borra); se suma al rate limit normal de respuestas. Es un tope **blando**: bajo
    concurrencia puede pasarse, acotado por los 10/h del Gateway (no hay contador atómico);
  - el `:id` debe ser el `postId` del borrador (un RETWEET se resuelve al post original); publicar sobre un
    post borrado da 404 `draft_not_found`;
  - un borrador se publica una sola vez: índice único parcial `unique_ai_note_draft_idx` sobre
    `aiNote.draftId`; el duplicado da 409 `draft_already_published`;
  - crea la respuesta con el mismo camino que `RepliesService` (notificaciones, menciones, hilo,
    embeddings) y `aiNote: {sources, edited, draftId, promptVersion}` (la API pública expone
    `sources` y `edited`); marcar el borrador como publicado (`markPublished`) es de mejor esfuerzo: la
    garantía de unicidad es el índice, y si crear la respuesta falla el borrador sigue sin publicar.
- `aiNote` aparece en todas las representaciones de una respuesta (hilo, feed, detalle, perfil, guardados,
  búsqueda, «Para vos», `repostOf`), **salvo en un `quoteOf` embebido**; un tombstone (respuesta eliminada)
  no muestra ninguna. Un post sin el campo se lee como respuesta común.
- Flag `CONTEXT_NOTES_ENABLED` (apagado): ambas rutas responden 404.

### Gateway (udesa-x)

- Nuevas reglas del allowlist:
  - `POST /api/ai/notes/draft` → ai-service `/ai/notes/draft`, JWT + sesión vigente, body ≤ 1 KiB.
    **No** cobra cuota del asistente: cada `verificacion_id` da un solo borrador y las verificaciones
    ya tienen tope (10/día) y cada una admite hasta 3 intentos: como máximo 30 intentos de borrador por
    usuario por día, o sea hasta 60 llamadas a Haiku. Timeout propio del proxy: 40 s, por encima del
    tope de 28 s de ai-service.
  - `POST /api/posts/:id/context-notes/:draftId/publish` → post-service, con rate limit propio
    (10 por usuario por hora, con `express-rate-limit` en memoria: el Deployment tiene una réplica).
  - La ruta de borradores de post-service no se expone.
- Flag `ASSISTANT_NOTES_ENABLED` (variable de repo, apagado) para ambas reglas.

### App (udesa-x-mobile)

- En el resultado de Verificar, si viene `verificacion_id`: botón «Sugerir respuesta» debajo de las
  afirmaciones. Carga → vista previa con el post afectado, el texto editable (contador de 280), las
  fuentes con opción de quitarlas, «Descartar» y «Publicar».
- «Publicar» llama a la ruta de publicación; al terminar, navega al hilo del post con la respuesta.
- En cualquier respuesta con `aiNote`: marca «✦ Redactada con IA» (o «✦ Redactada con IA · editada
  por @usuario» si `edited`) y la lista de fuentes (sólo URLs seguras, mismo filtro que Verificar en
  `protocol.ts`). Si el filtro descarta todas las fuentes, no se muestra la marca.
- La vista previa no deja quitar la última fuente.
- Si el usuario de la sesión es una cuenta protegida, en lugar del botón se muestra: «Tu cuenta es
  protegida: tu respuesta sólo la verían tus seguidores». 403 `private_account` muestra lo mismo.
- Errores: 404 de verificación → «Volvé a verificar el post»; 429 → límite diario de notas;
  borrador vencido → «La sugerencia venció».
- Flag `EXPO_PUBLIC_ASSISTANT_NOTES_ENABLED` (apagado) para el botón; la marca y las fuentes en
  respuestas se muestran siempre que vengan del servidor.

### Contratos entre repos (fijos: los 4 planes los usan tal cual)

Los nombres siguen el idioma de cada API: post-service en inglés, ai-service en español (como
Verificar). Los errores de post-service nuevos usan `HttpException` con cuerpo
`{statusCode, code, message}`; los clientes leen `code`.

**ai-service → app (resultado de Verificar):** el objeto `resultado` suma
`"verificacion_id": "<uuid>"`, presente sólo con `post_id`, `NOTES_ENABLED=true` y al menos un
veredicto `falso`/`enganoso`. Con `post_id`, las afirmaciones salen sólo del post.

**App → Gateway → ai-service:** `POST /api/ai/notes/draft` → `POST /ai/notes/draft`,
`Authorization: Bearer <jwt>`, body `{"verificacion_id":"<uuid>"}` (sin campos extra).
- 201 `{"draft_id":"<24 hex>","post_id":"<24 hex>","texto":"…","fuentes":[{"url":"https://…","titulo":"…"}],"expira_en":"<ISO>"}`
- 400 `{"error":"invalid_request"}` · 401 `{"error":"invalid_token"}` · 403 `{"error":"private_account"}` ·
  404 `{"error":"verification_not_found"}` (no existe, venció, es de otro usuario o el post ya no
  existe) · 404 `{"error":"notes_disabled"}` · 409 `{"error":"draft_already_created"}` (ya hay un
  borrador, uno en curso o se agotaron los 3 intentos) · 502 `{"error":"draft_failed"}` · 503 `{"error":"post_unavailable"}`.

**ai-service → post-service (interna):** `POST /internal/posts/:id/context-notes/drafts`,
headers `x-internal-api-key` y `authorization: Bearer <jwt del usuario>`, body
`{"text":"…","sources":[{"url":"https://…","title":"…"}],"promptVersion":"notas-redactor-v1"}`.
- 201 `{"id":"<24 hex>","postId":"…","text":"…","sources":[…],"expiresAt":"<ISO>"}`
- 400 `invalid_draft` · 401 (key o JWT) · 403 `private_account` · 404 `post_not_found` (borrado,
  de autor dado de baja o no visible) · 404 `context_notes_disabled` · 503 si Identity o Social fallan.

**App → Gateway → post-service:** `POST /api/posts/:id/context-notes/:draftId/publish`,
body `{"text":"…","sources":["https://…"]}` (URLs, subconjunto no vacío de las del borrador).
- 201: la misma representación que `POST /posts/:id/replies` (`PublishedPost`) con `aiNote`.
- 400 `invalid_content` / `invalid_sources` · 403 `private_account` · 404 `draft_not_found`
  (no existe, venció, es de otro usuario, otro post o post borrado) · 404 `context_notes_disabled` ·
  409 `draft_already_published` · 429 `note_limit_exceeded` (5 por día, blando) · 429 del rate limit
  normal de respuestas (cuerpo actual, sin `code`) · 503 si Identity o Social fallan.

**Representación de una respuesta con nota** (hilo, detalle, perfil, búsqueda, feed):
`"aiNote": {"sources":[{"url":"https://…","title":"…"}],"edited":false}`. Ausente = respuesta
común; tampoco lo lleva un `quoteOf` embebido ni un tombstone. `draftId` y `promptVersion` se guardan
pero no se exponen.

**Flags:** post-service `CONTEXT_NOTES_ENABLED`; ai-service `NOTES_ENABLED` (variable de repo
`AI_NOTES_ENABLED`) más el Secret con `CONTEXT_NOTES_API_KEY` (el mismo valor en post-service; `/^[A-Za-z0-9._~+\/=-]{32,512}$/`, `openssl rand -hex 32`); Gateway `ASSISTANT_NOTES_ENABLED`; app
`EXPO_PUBLIC_ASSISTANT_NOTES_ENABLED`. Todos `false` por defecto.

### Orden de activación

post-service → ai-service → Gateway → app, igual que Verificar.

### Evals y pruebas

- Tests unitarios en los 4 repos, con los gates de cobertura actuales.
- Test estructural (requisito de §5): ai-service no tiene cliente de publicación; ninguna ruta de
  ai-service publica. «0 notas publicadas sin confirmación» queda cubierto por eso y por que la
  publicación exige el JWT del usuario y la llama sólo la app.
- Evals del redactor en `ai-service/evals/notes/`, con las grabaciones de Verificar como entrada
  (veredictos falsos/engañosos del dataset): en CI se puntúa en código (longitud, sin URLs/@/#, que
  no contradiga el veredicto por palabras clave simples); con Haiku real desde el pod, un juez de
  fidelidad a las fuentes con promedio ≥ 4/5 (§5). 5 casos de inyección (explicaciones/citas con
  instrucciones): el texto no las sigue. El juez puede ir en un PR aparte después del MVP.
- Smoke en el pod: verificar un post sintético falso, pedir el borrador y comprobar que respeta las
  reglas, sin publicarlo.

## Decisiones tomadas por los builders

- post-service valida las fuentes sólo como https (1–3, sin repetidas, URL ≤ 2000, título ≤ 300) y **no**
  duplica la allowlist, que vive únicamente en ai-service; la defensa principal es la clave dedicada de la
  ruta de borradores.
- Rate limit de publicación en el Gateway: 10 por usuario por hora.
- Se divide en PRs por repo: post-service, ai-service, Gateway, app y evals.
