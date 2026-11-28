# Notas de contexto (#285): Gateway y docs. Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Exponer en el API Gateway las dos rutas públicas de notas de contexto (borrador en ai-service, publicación en post-service) detrás de `ASSISTANT_NOTES_ENABLED`, sin exponer la ruta interna de borradores, y registrar las decisiones en ADR 0015 y en la documentación.

**Architecture:** Dos reglas nuevas en el allowlist (`routes.ts`) y una compuerta temprana en `app.ts` que responde 404 con el flag apagado. El borrador pasa por una admisión propia (JSON ≤ 1 KiB, `{verificacion_id}`, sin cuota del asistente) y por un proxy JSON nuevo (`notes-draft-proxy.ts`) que reenvía los códigos del contrato. La publicación usa el proxy común a post-service, con un `rateLimit` propio por `sub` verificado (10 por hora) aplicado después de autenticar.

**Tech Stack:** Node 20.19/24, Express 5, TypeScript, express-rate-limit 8, http-proxy-middleware 3, Vitest 4 + supertest, GitHub Actions + envsubst/yq, Kubernetes.

**Spec:** `docs/superpowers/specs/2026-11-27-notas-de-contexto-design.md` (autoridad vinculante; la sección «Contratos entre repos» es fija).

## Global Constraints

- Commits de una línea, estilo convencional (`feat:`, `fix:`, `test:`, `ci:`, `docs:`), **sin** trailer `Co-Authored-By`.
- TDD: cada cambio de código empieza con un test que falla y se ve fallar.
- Flags apagados por defecto: `ASSISTANT_NOTES_ENABLED` vale `false` si no está definido, en `config.ts`, en el workflow (`vars.ASSISTANT_NOTES_ENABLED || 'false'`) y en el Deployment (`optional: true`).
- Contrato fijo (no cambiar rutas, campos, status ni códigos): `POST /api/ai/notes/draft` → `POST /ai/notes/draft`, body `{"verificacion_id":"<uuid>"}` sin campos extra; respuestas 201/400 `invalid_request`/401 `invalid_token`/403 `private_account`/404 `verification_not_found`/404 `notes_disabled`/409 `draft_already_created`/502 `draft_failed`/503 `post_unavailable`. `POST /api/posts/:id/context-notes/:draftId/publish` → `POST /posts/:id/context-notes/:draftId/publish`, body `{"text":"…","sources":["https://…"]}`, ids de 24 hex.
- Nunca agregar `/internal/**` al allowlist (AGENTS.md). `POST /internal/posts/:id/context-notes/drafts` no se expone.
- El borrador **no** cobra cuota del asistente (`assistantQuota.consume` nunca se llama en esa ruta).
- Timeout del borrador: `NOTES_DRAFT_TIMEOUT_MS = 40_000` propio del proxy (no `config.upstreamTimeoutMs`). Regla: el tiempo total de ai-service para un borrador (tope 28 s) queda siempre por debajo de este valor.
- Body del borrador ≤ 1 KiB (`express.json({ limit: '1kb', strict: true })`). JSON, no SSE.
- Rate limit de publicación: 10 por usuario (`sub` verificado) por hora, con `express-rate-limit` (store en memoria: el Deployment tiene `replicas: 1`).
- `ASSISTANT_NOTES_ENABLED=true` requiere `ASSISTANT_VERIFY_ENABLED=true` (que ya requiere `ASSISTANT_ENABLED=true`).
- Cada `description` de `PUBLIC_ROUTES` es única: la telemetría busca el `telemetryPath` por descripción (`observability/telemetry.ts:23`).
- Gate de CI: `npm run lint`, `npm run build`, `npm run test:unit` con cobertura ≥ 85 % en statements, branches, functions y lines, en Node 20.19 y 24.
- Docs en español, código y nombres de tests en inglés (convención del repo).
- Orden de activación en producción: post-service → ai-service → Gateway → app. Este plan no activa nada.

## Review Focus

1. **Variantes de path:** `/api/ai/notes/draft/` y `/api/posts/<id>/context-notes/<draft>/publish/` deben funcionar y llegar sin barra final; `/api/AI/notes/draft`, ids no hex y `.../context-notes/drafts` deben dar 404 sin autenticar ni proxear. Test en Task 3.
2. **Header de API key falsificado:** un cliente que manda `X-Internal-Api-Key` (o `X-User-Id`) en el borrador o la publicación no debe hacer que llegue upstream. Tests en Task 3 (publicación) y Task 5 (borrador); el proxy del borrador arma sus headers desde cero (Task 4).
3. **Respuestas raras de ai-service:** 500, 200, HTML, JSON inválido, array, código de error con caracteres raros o más de 16 KiB deben dar 502 `draft_failed` sin filtrar el cuerpo. Test en Task 4.
4. **Cliente que cierra la vista mientras se redacta:** el fetch a ai-service se cancela (no queda trabajo huérfano). Test en Task 4.
5. **Rate limit por usuario, no por IP, y sólo tras autenticar:** dos usuarios detrás de la misma IP tienen cupos separados, y un 401 no consume cupo. Tests en Task 6.

---

## Mapa de archivos

| Archivo | Cambio | Responsabilidad |
|---|---|---|
| `docs/superpowers/specs/2026-11-27-notas-de-contexto-design.md` | commit (ya existe sin commitear) | Spec |
| `docs/adr/0015-notas-de-contexto-como-respuestas.md` | crear | Decisiones |
| `docs/README.md` | modificar | Índice: ADR 0015 y spec |
| `api-gateway/src/config.ts` | modificar | Flag `notes` |
| `.github/workflows/api-gateway-deploy.yml`, `api-gateway/k8s/secret.template.yaml`, `api-gateway/k8s/deployment.yaml` | modificar | Cableado del flag |
| `api-gateway/src/routes.ts` | modificar | Dos reglas y helpers de notas |
| `api-gateway/src/notes-draft-proxy.ts` | crear | Transporte JSON hacia `/ai/notes/draft` |
| `api-gateway/src/app.ts` | modificar | Compuerta del flag, admisión del borrador, rate limit de publicación |
| `api-gateway/test/unit/context-notes-deploy.test.ts` | crear | Config y cableado del flag |
| `api-gateway/test/unit/context-notes.test.ts` | crear | Rutas, compuerta, admisión, rate limit |
| `api-gateway/test/unit/notes-draft-proxy.test.ts` | crear | Proxy del borrador |
| `api-gateway/docs/assistant.md`, `api-gateway/docs/public-routes.md`, `docs/propuestas-ia.md` | modificar | Docs del Gateway y estado |

---

### Task 1: Spec, ADR 0015 e índice

**Files:**
- Commit: `docs/superpowers/specs/2026-11-27-notas-de-contexto-design.md` (sin cambios de contenido)
- Create: `docs/adr/0015-notas-de-contexto-como-respuestas.md`
- Modify: `docs/README.md` (tabla de ADRs, después de la fila 0014; lista «udesa-x (transversales)», después de la línea de #268/#287/#290)

**Interfaces:**
- Produces: la ruta `docs/adr/0015-notas-de-contexto-como-respuestas.md`, que Task 7 enlaza.

- [ ] **Step 1: Commitear la spec tal cual**

```bash
git add docs/superpowers/specs/2026-11-27-notas-de-contexto-design.md
git commit -m "docs: spec de notas de contexto (#285)"
```

- [ ] **Step 2: Escribir ADR 0015**

Estructura de ADR 0014: título `# ADR 0015: Notas de contexto como respuestas redactadas con IA`, líneas `Estado` («acordado por Fede el 27/11/2026. Implementación en curso con flags apagados»), `Issue` (#285, parte de #279), `Implementación` (rama `feat/285-notas-contexto` en udesa-x y las ramas homónimas de post-service, ai-service y udesa-x-mobile); secciones Contexto, Decisión, Alternativas descartadas, Consecuencias y validación. Enlaza la spec y ADR 0014. La sección Decisión registra, una viñeta cada una:
  - La nota es una **respuesta común** (`REPLY`) del usuario que verificó, con campo `aiNote: {sources, edited}`; no hay nota pegada al post ni «una nota activa por post». Quien publica es responsable; la moderación es la de cualquier respuesta.
  - Borrador **a pedido** (botón «Sugerir respuesta»), no automático, coherente con el modo explícito de ADR 0014.
  - La verificación vive **en memoria de ai-service** 30 min, un borrador por `verificacion_id`; el texto base y las fuentes nunca vienen de la app. Deja de servir con más de una réplica; entonces se pasa a resultado firmado (HMAC).
  - La ruta `POST /internal/posts/:id/context-notes/drafts` exige **una API key dedicada, `CONTEXT_NOTES_API_KEY`, y el JWT del usuario**, porque el cluster es compartido y no hay NetworkPolicy. post-service acepta esa key sólo en la ruta de borradores; ai-service tiene sólo esa key, no la `INTERNAL_API_KEY` compartida. La ruta nunca entra al allowlist del Gateway. ai-service no tiene cliente de publicación.
  - **Origen de las afirmaciones:** con `post_id`, Verificar extrae afirmaciones **sólo del post** (la pregunta del usuario no aporta afirmaciones), así ninguna afirmación ajena al post termina en una respuesta «Redactada con IA» a ese post. Sin `post_id` no cambia.
  - Marca «Redactada con IA» y, si el texto cambió (`edited = text !== draft.text` tras `trim`), «Redactada con IA · editada por @usuario». Nunca hay marca sin al menos una fuente.
  - **Sólo cuentas públicas** proponen notas (403 `private_account`).
  - Límites: 5 publicadas por usuario por día en post-service; en el Gateway, borrador sin cuota del asistente (cada verificación da un borrador y ya tiene tope de 10/día) y publicación con 10 por usuario por hora.
  - Flags apagados: `CONTEXT_NOTES_ENABLED`, `NOTES_ENABLED` (`AI_NOTES_ENABLED`), `ASSISTANT_NOTES_ENABLED`, `EXPO_PUBLIC_ASSISTANT_NOTES_ENABLED`; activación post-service → ai-service → Gateway → app.
  Alternativas descartadas: nota pegada al post; respuesta precargada sin borrador en servidor; HMAC; guardar cada verificación en post-service (motivos de la spec, «Enfoques considerados»).

- [ ] **Step 3: Enlazar en `docs/README.md`**

Fila nueva: `| [0015](adr/0015-notas-de-contexto-como-respuestas.md) | Las notas de contexto son respuestas del usuario, redactadas con IA a pedido y publicadas sólo por él |`. Viñeta nueva en udesa-x (transversales): `- [#285 Notas de contexto](superpowers/specs/2026-11-27-notas-de-contexto-design.md)`.

- [ ] **Step 4: Verificar enlaces**

Run: `test -f docs/adr/0015-notas-de-contexto-como-respuestas.md && grep -c "0015-notas-de-contexto-como-respuestas.md\|2026-11-27-notas-de-contexto-design.md" docs/README.md`
Expected: `2`

- [ ] **Step 5: Commit**

```bash
git add docs/adr/0015-notas-de-contexto-como-respuestas.md docs/README.md
git commit -m "docs: ADR 0015 de notas de contexto como respuestas (#285)"
```

---

### Task 2: Flag `ASSISTANT_NOTES_ENABLED` en config y deploy

**Files:**
- Modify: `api-gateway/src/config.ts:1-37`
- Modify: `.github/workflows/api-gateway-deploy.yml:98-110`, `api-gateway/k8s/secret.template.yaml`, `api-gateway/k8s/deployment.yaml:34-39`
- Test: `api-gateway/test/unit/context-notes-deploy.test.ts`

**Interfaces:**
- Produces: `GatewayConfig['assistant']` pasa a `{ aiUrl: string; redisUrl: string; verify: boolean; notes: boolean }`. Tasks 3–6 leen `config.assistant?.notes`.

- [ ] **Step 1: Write the failing tests**

En `context-notes-deploy.test.ts` (patrón de `redis-deploy.test.ts`, `read(path)` relativo a `api-gateway/`):

```ts
const base = { JWT_SECRET: 'x'.repeat(32), INTERNAL_API_KEY: 'test' };
const verifyOn = { ...base, ASSISTANT_ENABLED: 'true', ASSISTANT_VERIFY_ENABLED: 'true', ASSISTANT_REDIS_URL: 'redis://localhost' };
describe('context notes flag', () => {
  it('defaults to false and accepts only true or false', () => {
    expect(loadConfig(verifyOn).assistant?.notes).toBe(false);
    expect(loadConfig({ ...verifyOn, ASSISTANT_NOTES_ENABLED: 'true' }).assistant?.notes).toBe(true);
    expect(() => loadConfig({ ...verifyOn, ASSISTANT_NOTES_ENABLED: 'yes' })).toThrow('ASSISTANT_NOTES_ENABLED must be true or false');
  });
  it('requires verification to be enabled', () => {
    expect(() => loadConfig({ ...verifyOn, ASSISTANT_VERIFY_ENABLED: 'false', ASSISTANT_NOTES_ENABLED: 'true' })).toThrow('ASSISTANT_NOTES_ENABLED requires ASSISTANT_VERIFY_ENABLED=true');
    expect(() => loadConfig({ ...base, ASSISTANT_NOTES_ENABLED: 'true' })).toThrow('requires ASSISTANT_VERIFY_ENABLED');
  });
  it('is wired from the repo variable to the pod, off by default', () => {
    const workflow = read('../.github/workflows/api-gateway-deploy.yml');
    expect(workflow).toContain("ASSISTANT_NOTES_ENABLED: ${{ vars.ASSISTANT_NOTES_ENABLED || 'false' }}");
    expect(workflow).toMatch(/envsubst '[^']*\$\{ASSISTANT_NOTES_ENABLED\}[^']*'/);
    expect(read('k8s/secret.template.yaml')).toContain('assistant-notes-enabled: "${ASSISTANT_NOTES_ENABLED}"');
    expect(read('k8s/deployment.yaml')).toMatch(/- name: ASSISTANT_NOTES_ENABLED\s+valueFrom:\s+secretKeyRef:\s+name: api-gateway-secret\s+key: assistant-notes-enabled\s+optional: true/);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd api-gateway && npx vitest run test/unit/context-notes-deploy.test.ts`
Expected: FAIL (3 tests; `notes` undefined, no throw, strings ausentes)

- [ ] **Step 3: Implement**

`config.ts`: leer `env.ASSISTANT_NOTES_ENABLED ?? 'false'`, validar con los mensajes exactos de los tests, rechazar `true` si `verifyFlag !== 'true'` (antes de construir `assistant`), y agregar `notes: notesFlag === 'true'`. Actualizar el comentario JSDoc del tipo con una línea para `notes` (#285, apagado → ambas rutas 404). Workflow: variable de entorno en el paso «Completar el Secret y el Deployment» después de `ASSISTANT_VERIFY_ENABLED`, y `${ASSISTANT_NOTES_ENABLED}` en la lista de `envsubst` después de `${ASSISTANT_VERIFY_ENABLED}`. Secret: `assistant-notes-enabled: "${ASSISTANT_NOTES_ENABLED}"` después de `assistant-verify-enabled`. Deployment: entrada `ASSISTANT_NOTES_ENABLED` después de `ASSISTANT_VERIFY_ENABLED`, misma forma (`secretKeyRef`, `optional: true`).

- [ ] **Step 4: Run to verify it passes**

Run: `cd api-gateway && npx vitest run test/unit/context-notes-deploy.test.ts test/unit/assistant.test.ts test/unit/config.test.ts && npm run build`
Expected: PASS, build sin errores

- [ ] **Step 5: Commit**

```bash
git add api-gateway/src/config.ts api-gateway/test/unit/context-notes-deploy.test.ts .github/workflows/api-gateway-deploy.yml api-gateway/k8s/secret.template.yaml api-gateway/k8s/deployment.yaml
git commit -m "feat: flag ASSISTANT_NOTES_ENABLED apagado para notas de contexto (#285)"
```

---

### Task 3: Rutas en el allowlist, compuerta del flag y ruta interna cerrada

**Files:**
- Modify: `api-gateway/src/routes.ts` (dos entradas en `PUBLIC_ROUTES`, junto a `/ai/assistant`; helpers al final)
- Modify: `api-gateway/src/app.ts:107-108` (compuerta temprana)
- Test: `api-gateway/test/unit/context-notes.test.ts`

**Interfaces:**
- Consumes: `config.assistant?.notes` (Task 2).
- Produces (en `routes.ts`):
  - `export const NOTES_DRAFT_PATH = '/ai/notes/draft';`
  - `export function isNoteDraft(path: string): boolean` — `/^\/ai\/notes\/draft\/?$/`.
  - `export function isNotePublish(path: string): boolean` — `/^\/posts\/[0-9a-fA-F]{24}\/context-notes\/[0-9a-fA-F]{24}\/publish\/?$/`.
  - Reglas: `{ methods: ['POST'], telemetryPath: '/api/ai/notes/draft', service: 'ai', rewrite: keep, description: 'Draft an AI context note from a verification (#285)' }` y `{ methods: ['POST'], telemetryPath: '/api/posts/:id/context-notes/:draftId/publish', service: 'post', rewrite: keep, description: 'Publish a reviewed context note as a reply (#285)' }`, con `publicPattern` igual a las regex de los helpers.
  - Fixture compartido de `context-notes.test.ts` (Tasks 5 y 6 lo extienden): constantes `subject = '11111111-1111-4111-8111-111111111111'`, `other = '22222222-2222-4222-8222-222222222222'`, `POST_ID = 'a'.repeat(24)`, `DRAFT_ID = 'b'.repeat(24)`, `VERIFICATION = '33333333-3333-4333-8333-333333333333'`, `PUBLISH = \`/api/posts/${POST_ID}/context-notes/${DRAFT_ID}/publish\``; `setup(notes = 'true')` que arma `loadConfig` con `ASSISTANT_ENABLED`, `ASSISTANT_VERIFY_ENABLED` en `'true'`, `ASSISTANT_NOTES_ENABLED: notes`, `ASSISTANT_REDIS_URL: 'redis://localhost:16379'`; `consume` mock que admite; `proxied = vi.fn()` que cada proxy fake llama con `(service, req.url, req.headers)` y responde `201 {ok:true}`; `authenticate = vi.fn(async (authorization?: string) => authorization === 'Bearer other' ? other : subject)`; devuelve `{ app, consume, proxied, authenticate }`.

- [ ] **Step 1: Write the failing tests**

```ts
describe('context note routes', () => {
  it('exposes the publish route only for POST with 24-hex ids', () => {
    const path = `/posts/${POST_ID}/context-notes/${DRAFT_ID}/publish`;
    expect(matchPublicRoute('POST', path)).toMatchObject({ service: 'post', upstreamPath: path, anonymous: false });
    expect(matchPublicRoute('POST', `${path}/`)).toMatchObject({ upstreamPath: path });
    expect(matchPublicRoute('GET', path)).toBeNull();
    expect(matchPublicRoute('POST', `/posts/${POST_ID}/context-notes/drafts/publish`)).toBeNull();
    expect(matchPublicRoute('POST', `/posts/xyz/context-notes/${DRAFT_ID}/publish`)).toBeNull();
  });
  it('exposes the draft route only for POST', () => {
    expect(matchPublicRoute('POST', '/ai/notes/draft/')).toMatchObject({ service: 'ai', upstreamPath: '/ai/notes/draft', anonymous: false });
    expect(matchPublicRoute('GET', '/ai/notes/draft')).toBeNull();
    expect(matchPublicRoute('POST', '/ai/notes/draft/x')).toBeNull();
    expect(matchPublicRoute('POST', '/AI/notes/draft')).toBeNull();
  });
  it('never exposes the internal drafts route', async () => {
    const internal = `/internal/posts/${POST_ID}/context-notes/drafts`;
    expect(matchPublicRoute('POST', internal)).toBeNull();
    expect(PUBLIC_ROUTES.some((route) => route.publicPattern.test(internal) || route.telemetryPath.includes('/internal'))).toBe(false);
    const { app, proxied, authenticate } = setup();
    for (const path of [`/api${internal}`, `/api/posts/${POST_ID}/context-notes/drafts`, `/api/posts/internal/${POST_ID}/context-notes/drafts`]) {
      const response = await request(app).post(path).set('Authorization', 'Bearer jwt').send({ text: 'x', sources: [] });
      expect(response.status).toBe(404);
      expect(response.body).toEqual({ error: 'Route not exposed by API Gateway' });
    }
    expect(authenticate).not.toHaveBeenCalled(); expect(proxied).not.toHaveBeenCalled();
  });
  it('returns 404 for both note routes while ASSISTANT_NOTES_ENABLED is off', async () => {
    const disabledApps = [setup('false'), { app: createApp(loadConfig({ JWT_SECRET: 'x'.repeat(32), INTERNAL_API_KEY: 'test' })) }];
    for (const { app } of disabledApps) for (const path of ['/api/ai/notes/draft', PUBLISH]) {
      expect((await request(app).post(path).send({ verificacion_id: VERIFICATION })).status).toBe(404);
      expect((await request(app).options(path).set('Access-Control-Request-Method', 'POST')).status).toBe(404);
    }
    const { authenticate, proxied, consume } = disabledApps[0] as ReturnType<typeof setup>;
    expect(authenticate).not.toHaveBeenCalled(); expect(proxied).not.toHaveBeenCalled(); expect(consume).not.toHaveBeenCalled();
  });
  it('forwards publish to post-service on the canonical path and strips forged headers', async () => {
    const { app, proxied, consume } = setup();
    const response = await request(app).post(`${PUBLISH}/`).set('Authorization', 'Bearer jwt')
      .set('X-Internal-Api-Key', 'forged').set('X-User-Id', 'attacker').send({ text: 'Aclaración', sources: ['https://chequeado.com/x'] });
    expect(response.status).toBe(201);
    const [service, url, headers] = proxied.mock.calls[0]!;
    expect(service).toBe('post'); expect(url).toBe(PUBLISH.replace(/^\/api/, ''));
    expect(headers['x-internal-api-key']).toBeUndefined(); expect(headers['x-user-id']).toBeUndefined();
    expect(consume).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd api-gateway && npx vitest run test/unit/context-notes.test.ts`
Expected: FAIL (`matchPublicRoute` devuelve `null` para ambas rutas; la publicación responde 404)

- [ ] **Step 3: Implement**

Agregar las dos reglas y los tres exports a `routes.ts`. En la primera `router.use` de `app.ts` (línea 108), antes del chequeo de `OPTIONS`: `if ((isNoteDraft(request.path) || isNotePublish(request.path)) && !config.assistant?.notes) return notFound(response);`. No tocar el chequeo de `/internal` (línea 137).

- [ ] **Step 4: Run to verify it passes**

Run: `cd api-gateway && npx vitest run test/unit/context-notes.test.ts test/unit/routes.test.ts test/unit/app.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add api-gateway/src/routes.ts api-gateway/src/app.ts api-gateway/test/unit/context-notes.test.ts
git commit -m "feat: rutas de notas de contexto en el Gateway detrás del flag (#285)"
```

---

### Task 4: Proxy JSON del borrador

**Files:**
- Create: `api-gateway/src/notes-draft-proxy.ts`
- Test: `api-gateway/test/unit/notes-draft-proxy.test.ts`

**Interfaces:**
- Produces:
  - `export const NOTE_DRAFT_RELAYED_STATUSES: readonly number[] = [201, 400, 401, 403, 404, 409, 502, 503];`
  - `export const MAX_DRAFT_RESPONSE_BYTES = 16_384;`
  - `export const NOTES_DRAFT_TIMEOUT_MS = 40_000;` (ai-service tiene un tope total de 28 s; este valor queda siempre por encima).
  - `export function notesDraftProxy(target: string, fetcher: typeof fetch = fetch, stopping?: AbortSignal, telemetry?: Telemetry, timeoutMs = NOTES_DRAFT_TIMEOUT_MS): RequestHandler` (Express). Espera `request.body` ya validado (Task 5).
- Comportamiento: un solo `POST ${target}/ai/notes/draft` (sin reintentos, sin query), `redirect: 'error'`, headers armados desde cero: `authorization` del request, `content-type: application/json`, `accept: application/json` más los de `telemetry.proxyStart`; body `JSON.stringify(request.body)`. Señal = `AbortSignal.any([desconexión del cliente, stopping, timer])`, donde `timer` es un `AbortController` que aborta un `setTimeout(…, timeoutMs)` limpiado en `finally` (no `AbortSignal.timeout`, para que los fake timers de Vitest lo controlen). Responde con `Cache-Control: no-store`. Si el status está en la lista, el `content-type` es `application/json`, el cuerpo leído es ≤ `MAX_DRAFT_RESPONSE_BYTES` y parsea a un objeto no array: con 201 reenvía el objeto; con error reenvía sólo `{ error }` si `error` cumple `/^[a-z_]{1,64}$/`. Cualquier otro caso, error de red o timeout → `502 { error: 'draft_failed' }`. Si el cliente se desconectó, no escribe nada. Siempre llama `telemetry?.proxyEnd(request, status)` con el status upstream (502 si falló).

- [ ] **Step 1: Write the failing tests**

Helper `mount(fetcher: typeof fetch, timeoutMs?: number, telemetry?: Telemetry)` (con `undefined` rige el default `NOTES_DRAFT_TIMEOUT_MS`) que monta el handler en una app mínima: `express().use(express.json()).post('/draft', notesDraftProxy('http://ai-service:3000', fetcher, undefined, telemetry, timeoutMs))`. `VERIFICATION = '33333333-3333-4333-8333-333333333333'`. `json(status, body)` = `new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })`.

```ts
it('posts only the JWT and body to /ai/notes/draft and relays the 201 JSON', async () => {
  const draft = { draft_id: 'b'.repeat(24), post_id: 'a'.repeat(24), texto: 'Aclaración', fuentes: [{ url: 'https://chequeado.com/x', titulo: 'T' }], expira_en: '2026-11-28T00:00:00.000Z' };
  const fetcher = vi.fn().mockResolvedValue(json(201, draft));
  const response = await request(mount(fetcher)).post('/draft').set('Authorization', 'Bearer jwt').set('X-Internal-Api-Key', 'forged').send({ verificacion_id: VERIFICATION });
  expect(response.status).toBe(201); expect(response.body).toEqual(draft); expect(response.headers['cache-control']).toBe('no-store');
  const [url, init] = fetcher.mock.calls[0]!;
  expect(url).toBe('http://ai-service:3000/ai/notes/draft');
  expect(init).toMatchObject({ method: 'POST', redirect: 'error' });
  expect(init.headers).toEqual({ authorization: 'Bearer jwt', 'content-type': 'application/json', accept: 'application/json' });
  expect(JSON.parse(init.body)).toEqual({ verificacion_id: VERIFICATION });
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it.each([[400, 'invalid_request'], [401, 'invalid_token'], [403, 'private_account'], [404, 'verification_not_found'], [404, 'notes_disabled'], [409, 'draft_already_created'], [502, 'draft_failed'], [503, 'post_unavailable']])('relays contract error %s %s', async (status, code) => {
  const response = await request(mount(vi.fn().mockResolvedValue(json(status, { error: code, detail: 'secret' })))).post('/draft').send({ verificacion_id: VERIFICATION });
  expect(response.status).toBe(status); expect(response.body).toEqual({ error: code });
});
it.each([
  ['500', () => json(500, { error: 'secret' })],
  ['200', () => json(200, { draft_id: 'secret' })],
  ['html', () => new Response('<p>secret</p>', { status: 201, headers: { 'Content-Type': 'text/html' } })],
  ['invalid json', () => new Response('{secret', { status: 201, headers: { 'Content-Type': 'application/json' } })],
  ['array', () => json(201, ['secret'])],
  ['bad code', () => json(404, { error: 'Not Found <secret>' })],
  ['oversized', () => json(201, { texto: 'secret'.repeat(3000) })],
])('answers 502 draft_failed for an unexpected upstream answer (%s)', async (_name, make) => {
  const response = await request(mount(vi.fn().mockResolvedValue(make()))).post('/draft').send({ verificacion_id: VERIFICATION });
  expect(response.status).toBe(502); expect(response.body).toEqual({ error: 'draft_failed' }); expect(response.text).not.toContain('secret');
});
it('answers 502 draft_failed on network errors and timeouts, aborting the upstream', async () => {
  let signal: AbortSignal | undefined;
  const hanging = vi.fn((_url, init) => { signal = init.signal; return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('secret')))); });
  expect((await request(mount(hanging, 25)).post('/draft').send({ verificacion_id: VERIFICATION })).body).toEqual({ error: 'draft_failed' });
  expect(signal?.aborted).toBe(true);
  expect((await request(mount(vi.fn().mockRejectedValue(new Error('secret')))).post('/draft').send({ verificacion_id: VERIFICATION })).status).toBe(502);
});
it('does not abort a 35 s upstream and aborts at NOTES_DRAFT_TIMEOUT_MS', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    expect(NOTES_DRAFT_TIMEOUT_MS).toBe(40_000);
    let signal: AbortSignal | undefined; let finish!: (r: Response) => void;
    const slow = vi.fn((_url, init) => { signal = init.signal; return new Promise<Response>((resolve) => { finish = resolve; }); });
    const pending = request(mount(slow)).post('/draft').send({ verificacion_id: VERIFICATION }).then((r) => r);
    await vi.waitFor(() => expect(slow).toHaveBeenCalled());
    await vi.advanceTimersByTimeAsync(35_000);
    expect(signal?.aborted).toBe(false);
    finish(json(201, { draft_id: 'b'.repeat(24) }));
    expect((await pending).status).toBe(201);
    // Segundo pedido colgado: a los 40 000 ms la señal se aborta y responde 502 draft_failed.
    const hanging = vi.fn((_url, init) => { signal = init.signal; return new Promise<Response>((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('timeout')))); });
    const late = request(mount(hanging)).post('/draft').send({ verificacion_id: VERIFICATION }).then((r) => r);
    await vi.waitFor(() => expect(hanging).toHaveBeenCalled());
    await vi.advanceTimersByTimeAsync(39_999); expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1); expect(signal?.aborted).toBe(true);
    expect((await late).body).toEqual({ error: 'draft_failed' });
  } finally { vi.useRealTimers(); }
});
it('cancels the upstream when the client disconnects', async () => {
  // App real en 127.0.0.1:0; http.request con body JSON; destruir el request apenas el fetcher fue llamado.
  // expect: await vi.waitFor(() => expect(signal?.aborted).toBe(true)); el fetcher se llamó una vez.
});
it('reports the upstream status to telemetry', async () => {
  // telemetry = { proxyStart: vi.fn((_r, set) => set('traceparent', 'server-trace')), proxyEnd: vi.fn() }
  // 201 → headers del fetch incluyen traceparent 'server-trace'; proxyEnd llamado con (expect.anything(), 201).
  // fetch rechazado → proxyEnd con (expect.anything(), 502).
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd api-gateway && npx vitest run test/unit/notes-draft-proxy.test.ts`
Expected: FAIL con «Cannot find module '../../src/notes-draft-proxy.js'»

- [ ] **Step 3: Implement `notesDraftProxy` en `src/notes-draft-proxy.ts`**

Seguir la estructura de `assistant-proxy.ts` (listener `close`, `AbortSignal.any`, `finally` con `proxyEnd` y `off('close')`). Leer el cuerpo con `upstream.body.getReader()` sumando bytes y cancelando al pasar `MAX_DRAFT_RESPONSE_BYTES`; cancelar el body en los casos que no se reenvían.

- [ ] **Step 4: Run to verify it passes**

Run: `cd api-gateway && npx vitest run test/unit/notes-draft-proxy.test.ts --coverage.enabled --coverage.include=src/notes-draft-proxy.ts`
Expected: PASS; cobertura del archivo ≥ 85 % en las cuatro métricas

- [ ] **Step 5: Commit**

```bash
git add api-gateway/src/notes-draft-proxy.ts api-gateway/test/unit/notes-draft-proxy.test.ts
git commit -m "feat: proxy JSON del borrador de notas hacia ai-service (#285)"
```

---

### Task 5: Admisión del borrador en `app.ts`

**Files:**
- Modify: `api-gateway/src/app.ts` (`AppDependencies`; rama nueva antes de `if (match.service === 'ai')`, línea 165)
- Test: `api-gateway/test/unit/context-notes.test.ts`

**Interfaces:**
- Consumes: `NOTES_DRAFT_PATH` (Task 3), `notesDraftProxy` (Task 4), `config.assistant?.notes` (Task 2).
- Produces: `AppDependencies.notesDraft?: ExpressRequestHandler`. Sin inyectar, `createApp` usa `notesDraftProxy(config.assistant?.aiUrl ?? 'http://ai-service:3000', fetch, stopping.signal, dependencies.telemetry)` (timeout por defecto `NOTES_DRAFT_TIMEOUT_MS`, nunca `config.upstreamTimeoutMs`). El `setup()` de Task 3 suma `notesDraft = vi.fn((req, res) => { draftHeaders(req.headers); draftBody(req.body); res.status(201).json({ draft_id: DRAFT_ID }); })` y lo devuelve junto con `draftHeaders` y `draftBody`.
- Rama: si `match.upstreamPath === NOTES_DRAFT_PATH`: `Cache-Control: no-store`; `express.json({ limit: '1kb', strict: true })`; error de parseo → 413 si `status === 413`, si no 400, ambos con `{ error: 'invalid_request' }`; body que no sea exactamente `{ verificacion_id: <UUID canónico, sin distinguir mayúsculas> }` → 400 `{ error: 'invalid_request' }`; después borrar `CLIENT_CONTROLLED_HEADERS`, poner `X-Served-By` y llamar `notesDraft`. Nunca llama `admitAssistant`.

- [ ] **Step 1: Write the failing tests**

```ts
describe('context note draft admission', () => {
  it('forwards a valid draft request without charging the assistant quota', async () => {
    const { app, notesDraft, consume, proxied, authenticate, draftBody } = setup();
    const response = await request(app).post('/api/ai/notes/draft').set('Authorization', 'Bearer jwt').send({ verificacion_id: VERIFICATION });
    expect(response.status).toBe(201); expect(response.headers['cache-control']).toBe('no-store');
    expect(notesDraft).toHaveBeenCalledTimes(1); expect(draftBody).toHaveBeenCalledWith({ verificacion_id: VERIFICATION });
    expect(consume).not.toHaveBeenCalled(); expect(proxied).not.toHaveBeenCalled();
    expect(authenticate).toHaveBeenCalledWith('Bearer jwt', expect.objectContaining({ service: 'ai', upstreamPath: '/ai/notes/draft' }));
  });
  it('strips client-controlled headers before drafting', async () => {
    const { app, draftHeaders } = setup();
    await request(app).post('/api/ai/notes/draft').set('X-Internal-Api-Key', 'forged').set('X-User-Id', 'attacker').set('traceparent', 'forged').send({ verificacion_id: VERIFICATION });
    const headers = draftHeaders.mock.calls[0]![0];
    expect(headers['x-internal-api-key']).toBeUndefined(); expect(headers['x-user-id']).toBeUndefined(); expect(headers.traceparent).toBeUndefined();
  });
  it.each([null, [], {}, { verificacion_id: 'abc' }, { verificacion_id: 123 }, { verificacion_id: VERIFICATION, post_id: POST_ID }, { pregunta: 'hola' }])('rejects %j with 400 invalid_request before ai-service', async (input) => {
    const { app, notesDraft } = setup();
    const response = await request(app).post('/api/ai/notes/draft').set('Content-Type', 'application/json').send(JSON.stringify(input));
    expect(response.status).toBe(400); expect(response.body).toEqual({ error: 'invalid_request' }); expect(notesDraft).not.toHaveBeenCalled();
  });
  it('rejects malformed JSON, non-JSON bodies and bodies over 1 KiB', async () => {
    const { app, notesDraft } = setup();
    expect((await request(app).post('/api/ai/notes/draft').set('Content-Type', 'application/json').send('{')).body).toEqual({ error: 'invalid_request' });
    expect((await request(app).post('/api/ai/notes/draft').set('Content-Type', 'text/plain').send(VERIFICATION)).status).toBe(400);
    const big = await request(app).post('/api/ai/notes/draft').send({ verificacion_id: VERIFICATION, pad: 'x'.repeat(1100) });
    expect(big.status).toBe(413); expect(big.body).toEqual({ error: 'invalid_request' });
    expect(notesDraft).not.toHaveBeenCalled();
  });
  it('rejects revoked sessions and fails closed when Identity is down, before drafting', async () => {
    const { app, authenticate, notesDraft } = setup();
    authenticate.mockRejectedValueOnce(new AuthenticationError(401)).mockRejectedValueOnce(new Error('down'));
    expect((await request(app).post('/api/ai/notes/draft').send({ verificacion_id: VERIFICATION })).status).toBe(401);
    expect((await request(app).post('/api/ai/notes/draft').send({ verificacion_id: VERIFICATION })).status).toBe(503);
    expect(notesDraft).not.toHaveBeenCalled();
  });
  it('keeps the assistant body contract unchanged', async () => {
    const { app, notesDraft, consume } = setup();
    expect((await request(app).post('/api/ai/assistant').send({ verificacion_id: VERIFICATION })).status).toBe(400);
    expect(notesDraft).not.toHaveBeenCalled(); expect(consume).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd api-gateway && npx vitest run test/unit/context-notes.test.ts -t "draft admission"`
Expected: FAIL (TS: `notesDraft` no existe en `AppDependencies`; en runtime, la rama `ai` responde 400 `Invalid assistant request`)

- [ ] **Step 3: Implement** la dependencia y la rama descriptas en Interfaces.

- [ ] **Step 4: Run to verify it passes**

Run: `cd api-gateway && npx vitest run test/unit/context-notes.test.ts test/unit/assistant.test.ts && npm run build`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add api-gateway/src/app.ts api-gateway/test/unit/context-notes.test.ts
git commit -m "feat: admisión del borrador de notas sin cuota del asistente (#285)"
```

---

### Task 6: Rate limit de publicación por usuario

**Files:**
- Modify: `api-gateway/src/app.ts` (constantes exportadas, limitador en `createApp`, rama de publicación después de autenticar; extraer la cola común de reenvío, líneas 190–202, a una función local `forward()` que usan la rama nueva y el camino general)
- Test: `api-gateway/test/unit/context-notes.test.ts`

**Interfaces:**
- Consumes: `isNotePublish` (Task 3).
- Produces: `export const NOTE_PUBLISH_LIMIT = 10;` y `export const NOTE_PUBLISH_WINDOW_MS = 60 * 60 * 1000;` en `app.ts`. Limitador: `rateLimit({ windowMs: NOTE_PUBLISH_WINDOW_MS, limit: NOTE_PUBLISH_LIMIT, standardHeaders: 'draft-8', legacyHeaders: false, message: RATE_LIMITED, keyGenerator: (_request, response) => \`note-publish:${response.locals.noteSubject}\` })`, creado una vez por `createApp`. Rama: si `isNotePublish(match.upstreamPath)` y `typeof subject !== 'string'` → `503 { error: 'Identity service unavailable' }`; si no, `response.locals.noteSubject = subject` y `notePublishLimit(request, response, (error?) => error ? next(error) : forward())`.

- [ ] **Step 1: Write the failing tests**

```ts
describe('context note publish rate limit', () => {
  const publish = (app: Express, token = 'Bearer jwt') => request(app).post(PUBLISH).set('Authorization', token).send({ text: 'Aclaración', sources: ['https://chequeado.com/x'] });
  it('limits note publications to 10 per user per hour', async () => {
    const { app, proxied } = setup();
    for (let i = 0; i < 10; i += 1) expect((await publish(app)).status).toBe(201);
    const limited = await publish(app);
    expect(limited.status).toBe(429); expect(limited.body).toEqual({ error: 'Too many requests, please try again later' });
    expect(limited.headers['retry-after']).toBeDefined(); expect(limited.headers['ratelimit-policy']).toMatch(/q=10; w=3600/);
    expect(proxied).toHaveBeenCalledTimes(10);
  });
  it('counts per verified user, not per IP, and leaves replies alone', async () => {
    const { app } = setup();
    for (let i = 0; i < 11; i += 1) await publish(app);
    expect((await publish(app, 'Bearer other')).status).toBe(201);
    expect((await request(app).post(`/api/posts/${POST_ID}/replies`).set('Authorization', 'Bearer jwt').send({ content: 'hola' })).status).toBe(201);
  });
  it('does not count rejected authentications', async () => {
    const { app, authenticate } = setup();
    for (let i = 0; i < 5; i += 1) authenticate.mockRejectedValueOnce(new AuthenticationError(401));
    for (let i = 0; i < 5; i += 1) expect((await publish(app)).status).toBe(401);
    for (let i = 0; i < 10; i += 1) expect((await publish(app)).status).toBe(201);
    expect((await publish(app)).status).toBe(429);
  });
  it('fails closed without a verified subject', async () => {
    const { app, authenticate, proxied } = setup(); authenticate.mockResolvedValueOnce(undefined);
    const response = await publish(app);
    expect(response.status).toBe(503); expect(response.body).toEqual({ error: 'Identity service unavailable' }); expect(proxied).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd api-gateway && npx vitest run test/unit/context-notes.test.ts -t "publish rate limit"`
Expected: FAIL (la 11.ª publicación responde 201; sin sujeto responde 201)

- [ ] **Step 3: Implement** el limitador, la rama y `forward()` como dice Interfaces. Si express-rate-limit emite advertencias de validación (`ERR_ERL_*`) en la salida del test, corregir la configuración; no desactivar `validate` en bloque.

- [ ] **Step 4: Run the whole gate**

Run: `cd api-gateway && npm run lint && npm run build && npm run test:unit`
Expected: todo PASS; tabla de cobertura con «All files» ≥ 85 en las cuatro columnas; sin advertencias `ERR_ERL_`

- [ ] **Step 5: Commit**

```bash
git add api-gateway/src/app.ts api-gateway/test/unit/context-notes.test.ts
git commit -m "feat: límite de 10 publicaciones de notas por usuario por hora (#285)"
```

---

### Task 7: Docs del Gateway y estado de #285

**Files:**
- Modify: `api-gateway/docs/assistant.md`, `api-gateway/docs/public-routes.md` (tabla `## AI`, tabla `## Post` y `## Rutas deliberadamente no públicas`), `docs/propuestas-ia.md:27`

**Interfaces:**
- Consumes: valores de Tasks 2–6 y la ruta del ADR de Task 1.

- [ ] **Step 1: `api-gateway/docs/assistant.md`**

Sección nueva `## Notas de contexto (#285)` antes de «Variables»: las dos rutas; flag `ASSISTANT_NOTES_ENABLED` (variable de repo homónima, apagada, requiere `ASSISTANT_VERIFY_ENABLED=true`; apagado → 404 en ambas rutas y su preflight, antes de autenticar); borrador: JWT + sesión, body `{verificacion_id}` ≤ 1 KiB, 400/413 `{"error":"invalid_request"}`, JSON sin SSE, sin cuota del asistente (por qué: un borrador por verificación, 10 verificaciones/día), un solo intento con timeout propio de 40 s (`NOTES_DRAFT_TIMEOUT_MS`, por encima del tope de 28 s de ai-service; no usa `UPSTREAM_TIMEOUT_MS`), reenvía los códigos del contrato y responde 502 `draft_failed` ante cualquier otra respuesta; publicación: 10 por usuario por hora en memoria del Gateway (una réplica; reiniciar el pod la resetea), sumado al límite por IP y a los 5 por día de post-service; la ruta interna de borradores no se expone. Orden de activación. Sumar `ASSISTANT_NOTES_ENABLED` a «Variables» y enlazar la spec y ADR 0015.

- [ ] **Step 2: `api-gateway/docs/public-routes.md`**

Filas `| POST | \`/api/ai/notes/draft\` | \`/ai/notes/draft\` |` (tabla AI) y `| POST | \`/api/posts/:id/context-notes/:draftId/publish\` | \`/posts/:id/context-notes/:draftId/publish\` |` (tabla Post), con un párrafo bajo AI que remite a `assistant.md`. En «Rutas deliberadamente no públicas», `POST /internal/posts/:id/context-notes/drafts` (la llama ai-service con la key dedicada `CONTEXT_NOTES_API_KEY` y el JWT del usuario, ADR 0015).

- [ ] **Step 3: Fila #285 de `docs/propuestas-ia.md`**

Reemplazar la columna «Hecho / pendiente» por: Verificar en producción desde el 27/11 (ADR 0014). Notas de contexto: diseño en la [spec](superpowers/specs/2026-11-27-notas-de-contexto-design.md) y [ADR 0015](adr/0015-notas-de-contexto-como-respuestas.md); implementación en curso en post-service, ai-service, Gateway y app con flags apagados (`CONTEXT_NOTES_ENABLED`, `AI_NOTES_ENABLED`, `ASSISTANT_NOTES_ENABLED`, `EXPO_PUBLIC_ASSISTANT_NOTES_ENABLED`). Pendientes: merge de los cuatro PRs, evals del redactor, smoke en el pod y activación. La caché de verificaciones sigue fuera (ver abajo).

- [ ] **Step 4: Verificar enlaces y gate final**

Run: `for f in docs/superpowers/specs/2026-11-27-notas-de-contexto-design.md docs/adr/0015-notas-de-contexto-como-respuestas.md; do test -f "$f" || echo "falta $f"; done; grep -c "ASSISTANT_NOTES_ENABLED" api-gateway/docs/assistant.md; grep -c "context-notes" api-gateway/docs/public-routes.md; cd api-gateway && npm run lint && npm run build && npm run test:unit`
Expected: ningún «falta», conteos ≥ 1 y ≥ 3, gate en verde con cobertura ≥ 85 %

- [ ] **Step 5: Commit**

```bash
git add api-gateway/docs/assistant.md api-gateway/docs/public-routes.md docs/propuestas-ia.md
git commit -m "docs: notas de contexto en el Gateway y estado de #285"
```
