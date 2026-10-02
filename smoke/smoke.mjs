// Smoke tests del entorno desplegado (#186). Ver smoke/README.md.
// Node >= 20, sin dependencias. Nunca imprime credenciales ni tokens.
import { randomUUID } from 'node:crypto';
import { appendFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import console from 'node:console';

const env = process.env;
const BASE_URL = requiredUrl(env.SMOKE_BASE_URL);
const IDENTIFIER = env.SMOKE_IDENTIFIER;
const PASSWORD = env.SMOKE_PASSWORD;
const TIMEOUT_MS = positiveInt(env.SMOKE_TIMEOUT_MS, 10_000);
// Neon suspende el cómputo sin uso: la primera request que toca la base puede tardar más.
const COLD_TIMEOUT_MS = positiveInt(env.SMOKE_COLD_TIMEOUT_MS, 30_000);
const RETRY_DELAY_MS = 5_000;
const RUN_ID = env.SMOKE_RUN_ID || randomUUID().slice(0, 8);
const STARTED_AT = new Date().toISOString();

if (!IDENTIFIER || !PASSWORD) {
  console.error('Faltan SMOKE_IDENTIFIER y/o SMOKE_PASSWORD (cuenta de prueba verificada).');
  process.exit(2);
}

// Estado compartido entre pasos. El token solo vive en memoria.
let lastRequestInfo = {};
const ctx = { token: null, userId: null, avatarUrl: null, postId: null, postContent: null, backofficeSha: null };

// needs: datos de ctx que el paso necesita; si faltan, el paso se omite (y cuenta como fallo).
// cleanup: si falta el dato no hay nada que limpiar, así que el paso no aplica (no es fallo).
// Un fallo no corta la suite: la limpieza (borrar el post, logout) corre siempre que haya con qué.
const steps = [
  {
    name: 'Gateway responde /api/health',
    run: async () => {
      const res = await http('GET', '/api/health');
      expectStatus(res, 200);
      expectJson(res);
      check(res.json?.status === 'ok', 'el body no tiene status "ok"', res);
    },
  },
  {
    name: 'Ruta SPA directa /login devuelve la app',
    run: async () => {
      const res = await http('GET', '/login');
      expectStatus(res, 200);
      check(contentType(res).includes('text/html'), 'no devolvió text/html', res);
    },
  },
  {
    name: 'Backoffice publica version.txt',
    run: async () => {
      const res = await http('GET', '/version.txt');
      expectStatus(res, 200);
      const sha = res.text.trim();
      check(/^[0-9a-f]{40}$/.test(sha), 'version.txt no contiene un SHA de 40 caracteres', res);
      ctx.backofficeSha = sha;
    },
  },
  {
    name: '/api/no-existe da 404 del gateway (no index.html)',
    run: async () => {
      const res = await http('GET', '/api/no-existe');
      expectStatus(res, 404);
      expectJson(res);
    },
  },
  // Aislamiento (#192/#202): lo interno no se publica, ni con el prefijo de un servicio.
  {
    name: 'Ruta interna de identity no es pública (404)',
    run: async () => {
      const res = await http('GET', '/api/identity/internal/users/00000000-0000-0000-0000-000000000000');
      expectStatus(res, 404);
      expectJson(res);
    },
  },
  {
    name: 'Ruta interna de social no es pública (404)',
    run: async () => {
      const res = await http('GET', '/api/social/internal/feed-authors');
      expectStatus(res, 404);
      expectJson(res);
    },
  },
  {
    name: 'Ruta protegida sin token da 401 JSON',
    run: async () => {
      const res = await http('GET', '/api/identity/users/me');
      expectStatus(res, 401);
      expectJson(res);
    },
  },
  {
    name: 'Ruta protegida con token inválido da 401 JSON',
    run: async () => {
      const res = await http('GET', '/api/identity/users/me', { token: 'no-es-un-jwt' });
      expectStatus(res, 401);
      expectJson(res);
    },
  },
  {
    name: 'Login con la cuenta de prueba',
    run: async () => {
      const res = await http('POST', '/api/identity/auth/login', {
        body: { identifier: IDENTIFIER, password: PASSWORD },
        timeoutMs: COLD_TIMEOUT_MS,
        retries: 2,
      });
      expectStatus(res, 200);
      check(typeof res.json?.accessToken === 'string', 'la respuesta no trae accessToken', res);
      ctx.token = res.json.accessToken;
    },
  },
  {
    name: 'Ruta protegida con JWT válido (users/me)',
    needs: ['token'],
    run: async () => {
      const res = await http('GET', '/api/identity/users/me', { token: ctx.token });
      expectStatus(res, 200);
      check(typeof res.json?.id === 'string', 'la respuesta no trae id', res);
      ctx.userId = res.json.id;
      ctx.avatarUrl = res.json.avatarUrl ?? null;
    },
  },
  {
    name: 'Ruta de admin con usuario común da 403 JSON',
    needs: ['token'],
    run: async () => {
      const res = await http('GET', '/api/identity/admin/users/lookup?q=%40x', { token: ctx.token });
      expectStatus(res, 403);
      expectJson(res);
    },
  },
  {
    name: 'Escritura: crear post descartable',
    needs: ['token'],
    run: async () => {
      const content = `smoke ${RUN_ID} ${STARTED_AT}`;
      const res = await http('POST', '/api/posts', {
        token: ctx.token,
        body: { content },
        timeoutMs: COLD_TIMEOUT_MS,
        retries: 2,
      });
      expectStatus(res, 201);
      check(typeof res.json?.id === 'string', 'la respuesta no trae id', res);
      ctx.postId = res.json.id;
      ctx.postContent = content;
    },
  },
  {
    name: 'Lectura: leer el post creado',
    needs: ['token', 'postId'],
    run: async () => {
      const res = await http('GET', `/api/posts/${ctx.postId}`, { token: ctx.token });
      expectStatus(res, 200);
      check(res.json?.content === ctx.postContent, 'el contenido leído no coincide con el escrito', res);
    },
  },
  {
    name: 'Integración: perfil compuesto (post + identity + social)',
    needs: ['token', 'userId'],
    run: async () => {
      const res = await http('GET', `/api/profiles/${ctx.userId}`, { token: ctx.token });
      expectStatus(res, 200);
      expectJson(res);
    },
  },
  {
    name: 'Media: avatar del usuario',
    needs: ['avatarUrl'],
    run: async () => {
      const res = await http('GET', mediaPath(ctx.avatarUrl));
      expectStatus(res, 200);
      check(contentType(res).startsWith('image/'), 'no devolvió una imagen', res);
    },
  },
  {
    name: 'Limpieza: borrar el post creado',
    needs: ['token', 'postId'],
    cleanup: true,
    run: async () => {
      const res = await http('DELETE', `/api/posts/${ctx.postId}`, { token: ctx.token });
      expectStatus(res, 204);
      ctx.postId = null;
    },
  },
  {
    name: 'Logout',
    needs: ['token'],
    run: async () => {
      const res = await http('POST', '/api/identity/auth/logout', { token: ctx.token });
      expectStatus(res, 204);
    },
  },
  {
    name: 'El mismo JWT queda rechazado después del logout',
    needs: ['token'],
    run: async () => {
      const res = await http('GET', '/api/identity/users/me', { token: ctx.token });
      expectStatus(res, 401);
    },
  },
];

const results = [];
let failed = false;
for (const step of steps) {
  const missing = (step.needs ?? []).filter((key) => !ctx[key]);
  if (missing.length > 0 && step.cleanup) {
    results.push({ name: step.name, outcome: 'no aplica', reason: 'no hay nada que limpiar' });
    continue;
  }
  if (missing.length > 0) {
    results.push({ name: step.name, outcome: 'omitido', reason: `falta ${missing.join(', ')} de un paso anterior` });
    failed = true;
    continue;
  }
  const started = Date.now();
  try {
    await step.run();
    results.push({ name: step.name, outcome: 'ok', ...lastRequest(), durationMs: Date.now() - started });
  } catch (error) {
    failed = true;
    results.push({
      name: step.name,
      outcome: 'falló',
      reason: error.message,
      ...lastRequest(),
      durationMs: Date.now() - started,
      evidence: error.evidence,
    });
  }
}

writeReport(results, failed);
process.exit(failed ? 1 : 0);

// ---------------------------------------------------------------------------

function lastRequest() {
  const info = lastRequestInfo;
  lastRequestInfo = {};
  return info;
}

async function http(method, path, { token, body, timeoutMs = TIMEOUT_MS, retries = 0 } = {}) {
  const url = new URL(path, BASE_URL);
  const headers = { Accept: 'application/json, text/html;q=0.9, */*;q=0.8', 'User-Agent': 'udesa-x-smoke' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';

  for (let attempt = 1; ; attempt++) {
    const started = Date.now();
    let res;
    try {
      const response = await fetch(url, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await response.text();
      res = { method, url: url.pathname, status: response.status, headers: response.headers, text, json: parseJson(text) };
    } catch (error) {
      const timedOut = error.name === 'TimeoutError';
      res = { method, url: url.pathname, status: null, error: timedOut ? `timeout de ${timeoutMs} ms` : error.cause?.code ?? error.message };
    }
    res.attempts = attempt;
    res.durationMs = Date.now() - started;
    lastRequestInfo = { request: `${method} ${url.pathname}`, status: res.status, attempts: attempt };

    const transient = res.status === null || [502, 503, 504].includes(res.status);
    if (!transient || attempt > retries) {
      if (res.status === null) fail(`sin respuesta: ${res.error}`, res);
      return res;
    }
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
  }
}

function expectStatus(res, expected) {
  check(res.status === expected, `se esperaba ${expected} y llegó ${res.status}`, res);
}

function expectJson(res) {
  check(contentType(res).includes('application/json') && res.json !== undefined, 'no devolvió JSON', res);
}

function check(condition, message, res) {
  if (!condition) fail(message, res);
}

function fail(message, res) {
  const error = new Error(message);
  error.evidence = evidence(res);
  throw error;
}

// Lo necesario para distinguir quién respondió (CloudFront, ALB o gateway) sin exponer secretos.
function evidence(res) {
  if (!res) return undefined;
  const header = (name) => res.headers?.get(name) ?? undefined;
  return {
    request: `${res.method} ${res.url}`,
    status: res.status,
    attempts: res.attempts,
    durationMs: res.durationMs,
    error: res.error,
    contentType: header('content-type'),
    xServedBy: header('x-served-by'),
    xCache: header('x-cache'),
    xAmzCfId: header('x-amz-cf-id'),
    location: header('location'),
    body: res.text === undefined ? undefined : redact(res.text).slice(0, 500),
  };
}

function redact(text) {
  return text
    .replace(/"(accessToken|refreshToken|token|password)"\s*:\s*"[^"]*"/gi, '"$1":"[redactado]"')
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[jwt redactado]');
}

function contentType(res) {
  return res.headers?.get('content-type') ?? '';
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

// Contrato #191: las URLs de media empiezan con /api/ y se resuelven contra el origen del gateway.
function mediaPath(avatarUrl) {
  if (/^https?:\/\//.test(avatarUrl)) return avatarUrl;
  if (avatarUrl.startsWith('/api/')) return avatarUrl;
  fail(`users/me devolvió avatarUrl "${avatarUrl}", que no es una URL pública (contrato #191)`);
}

function writeReport(results, failed) {
  const versions = parseVersions(env.SMOKE_VERSIONS);
  if (ctx.backofficeSha) versions['backoffice-web'] = ctx.backofficeSha;
  const report = {
    result: failed ? 'FALLÓ' : 'OK',
    baseUrl: BASE_URL.origin,
    runId: RUN_ID,
    startedAt: STARTED_AT,
    finishedAt: new Date().toISOString(),
    trigger: env.SMOKE_TRIGGER || 'manual',
    versions,
    steps: results,
  };

  const icon = { ok: '✅', 'falló': '❌', omitido: '⏭️', 'no aplica': '➖' };
  const lines = [
    `## Smoke tests: ${report.result}`,
    '',
    `Entorno: ${report.baseUrl} · run \`${RUN_ID}\` · ${report.startedAt} · disparado por: ${report.trigger}`,
    '',
    '| | Paso | Request | Status | Intentos | ms | Detalle |',
    '|---|---|---|---|---|---|---|',
    ...results.map((r) =>
      `| ${icon[r.outcome]} | ${r.name} | ${r.request ?? ''} | ${r.status ?? ''} | ${r.attempts ?? ''} | ${r.durationMs ?? ''} | ${r.reason ?? ''} |`),
    '',
    '### Versiones desplegadas',
    '',
    ...(Object.keys(versions).length > 0
      ? Object.entries(versions).map(([name, sha]) => `- ${name}: \`${sha}\``)
      : ['- No disponibles (correr `kubectl get deploy -n tds-group-2 -L app.kubernetes.io/version`).']),
  ];
  const failures = results.filter((r) => r.evidence);
  if (failures.length > 0) {
    lines.push('', '### Evidencia de los fallos', '');
    for (const r of failures) {
      lines.push(`**${r.name}**`, '', '```json', JSON.stringify(r.evidence, null, 2), '```', '');
    }
  }
  const markdown = lines.join('\n');

  console.log(markdown);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  if (env.SMOKE_REPORT_FILE) writeFileSync(env.SMOKE_REPORT_FILE, `${JSON.stringify(report, null, 2)}\n`);
}

// Formato "componente=sha" por línea, como lo arma el workflow con kubectl.
function parseVersions(text) {
  const versions = {};
  for (const line of (text ?? '').split('\n')) {
    const [name, sha] = line.trim().split('=');
    if (name && sha) versions[name] = sha;
  }
  return versions;
}

function requiredUrl(value) {
  if (!value) {
    console.error('Falta SMOKE_BASE_URL (por ejemplo https://tds-group-2.tds-linar.udesa.edu.ar).');
    process.exit(2);
  }
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error(`SMOKE_BASE_URL inválida: ${value}`);
  return new URL(url.origin);
}

function positiveInt(value, fallback) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}
