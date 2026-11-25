import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SignJWT } from 'jose';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createAuthenticator } from '../../src/auth.js';
import { loadConfig } from '../../src/config.js';
import { matchPublicRoute } from '../../src/routes.js';

const sub = '550e8400-e29b-41d4-a716-446655440000';
const sid = '550e8400-e29b-41d4-a716-446655440001';
const secret = 's'.repeat(32);
const configs = () => loadConfig({JWT_SECRET: secret, INTERNAL_API_KEY: 'internal-test', IDENTITY_STATE_TIMEOUT_MS: '500', CORS_ORIGINS: 'http://app'});
const claims = () => ({sub, sid, role: 'USER', iat: Math.floor(Date.now()/1000), exp: Math.floor(Date.now()/1000)+60});
async function token(payload = claims(), key = secret, alg = 'HS256') {
  return new SignJWT(payload).setProtectedHeader({alg}).sign(new TextEncoder().encode(key));
}
const servers: ReturnType<typeof createServer>[] = [];
afterEach(async () => { for (const server of servers.splice(0)) { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); } });
async function setup() {
  const state = { body: {active: true, sub, sid, role: 'USER'} as unknown, status: 200, delay: false, lookups: 0, writes: 0, headers: {} as Record<string, unknown>, url: '' };
  const server = createServer(async (req, res) => {
    if (req.url === '/internal/auth/session-state') {
      state.lookups++;
      expect(req.headers['x-internal-api-key']).toBe('internal-test');
      expect(req.headers.authorization).toBeUndefined();
      let body = ''; for await (const chunk of req) body += chunk;
      expect(JSON.parse(body)).toEqual({sub, sid});
      if (state.delay) return;
      res.writeHead(state.status, {'Content-Type':'application/json'});
      res.end(JSON.stringify(state.body));
    } else { state.writes++; state.headers = req.headers; state.url = req.url ?? ''; res.end('ok'); }
  });
  servers.push(server); await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const config = {...configs(), identityUrl: base, postUrl: base, socialUrl: base, notificationUrl: base};
  return { state, config, app: createApp(config) };
}

describe('JWT and session boundary', () => {
  const notificationRoutes = [
    ['get', '/api/notifications'],
    ['get', '/api/notifications/unread-count'],
    ['patch', '/api/notifications/507f1f77bcf86cd799439011/read'],
    ['post', '/api/notifications/read-all'],
    ['delete', '/api/notifications/507f1f77bcf86cd799439011'],
    ['get', '/api/notifications/preferences'],
    ['patch', '/api/notifications/preferences'],
    ['put', '/api/devices/installation-1'],
    ['delete', '/api/devices/installation-1'],
  ] as const;

  it.each(notificationRoutes)('requires a valid JWT and live session for %s %s (#47)', async (method, path) => {
    const {app,state} = await setup(); const jwt = await token();
    expect((await request(app)[method](path)).status).toBe(401);
    expect((await request(app)[method](path).set('Authorization', 'Bearer invalid-token')).status).toBe(401);
    expect(state.lookups).toBe(0); expect(state.writes).toBe(0);
    expect((await request(app)[method](path).set('Authorization', `Bearer ${jwt}`)).status).toBe(200);
    expect(state.headers.authorization).toBe(`Bearer ${jwt}`);
    expect(state.url).toBe(path.slice('/api'.length));
    state.body = {active:false};
    expect((await request(app)[method](path).set('Authorization', `Bearer ${jwt}`)).status).toBe(401);
    state.status = 503;
    expect((await request(app)[method](path).set('Authorization', `Bearer ${jwt}`)).status).toBe(503);
    expect(state.lookups).toBe(3); expect(state.writes).toBe(1);
  });

  it.each(['USER', 'MODERATOR', 'SUPERADMIN'])('admits current role %s on all notification routes (#47)', async (role) => {
    const {app,state} = await setup(); const jwt = await token();
    state.body = {active:true,sub,sid,role};
    for (const [method, path] of notificationRoutes) {
      expect((await request(app)[method](path).set('Authorization', `Bearer ${jwt}`)).status).toBe(200);
    }
    expect(state.lookups).toBe(notificationRoutes.length); expect(state.writes).toBe(notificationRoutes.length);
  });

  it.each([
    ['get', '/api/api/notifications'],
    ['post', '/api/devices'],
    ['put', '/api/devices'],
    ['delete', '/api/devices'],
    ['get', `/api/devices/${sub}`],
    ['post', `/api/devices/${sub}`],
  ] as const)('rejects non-allowlisted %s %s with a valid JWT before contacting services (#47)', async (method, path) => {
    const {app,state} = await setup(); const jwt = await token();
    const response = await request(app)[method](path).set('Authorization', `Bearer ${jwt}`);
    expect(response.status).toBe(404);
    expect(response.body).toEqual({error:'Route not exposed by API Gateway'});
    expect(state.lookups).toBe(0); expect(state.writes).toBe(0);
  });

  it.each(['/api/posts/feed', '/api/notifications'])('verifies JWT, checks live state every time and strips forged context before proxying %s', async (path) => {
    const {app, state} = await setup(); const jwt = await token();
    expect((await request(app).get(path).set({
      Authorization: `Bearer ${jwt}`,
      Origin: 'http://app',
      'X-Internal-Api-Key': 'evil',
      'X-User-Id': 'evil',
      'X-Role': 'SUPERADMIN',
      'X-Session-Id': 'evil',
      'X-Served-By': 'evil',
      'X-Forwarded-For': 'spoofed',
      'X-Forwarded-Host': 'spoofed',
      'X-Forwarded-Port': 'spoofed',
      'X-Forwarded-Proto': 'spoofed',
      'X-Forwarded-Server': 'spoofed',
    })).status).toBe(200);
    for (const header of ['x-internal-api-key', 'origin', 'x-user-id', 'x-role', 'x-session-id', 'x-served-by', 'x-forwarded-server']) {
      expect(state.headers[header], header).toBeUndefined();
    }
    for (const header of ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-port', 'x-forwarded-proto']) {
      expect(state.headers[header], header).not.toContain('spoofed');
    }
    expect(state.headers.authorization).toBe(`Bearer ${jwt}`);
    state.body = {active:false};
    expect((await request(app).get(path).set('Authorization', `Bearer ${jwt}`)).status).toBe(401);
    expect(state.lookups).toBe(2); expect(state.writes).toBe(1);
  });
  it('rejects absent, forged, expired, missing-claim and wrong-algorithm tokens before Identity', async () => {
    const {app,state} = await setup();
    const invalid = ['bad', await token(claims(), 'x'.repeat(32)), await token({...claims(), exp:1}), await token({...claims(), sid:''}), await token({...claims(), role:'SERVICE'}), await token({...claims(), sub:'not-uuid'}), await token({...claims(), exp:undefined} as never), await token(claims(), 's'.repeat(64), 'HS512')];
    expect((await request(app).get('/api/posts/feed')).status).toBe(401);
    for (const jwt of invalid) expect((await request(app).get('/api/posts/feed').set('Authorization', `Bearer ${jwt}`)).status).toBe(401);
    expect(state.lookups).toBe(0); expect(state.writes).toBe(0);
  });
  it.each([401,403,500,503,302,204])('maps internal status %s to 503, not user logout', async status => {
    const {app,state} = await setup(); state.status=status;
    expect((await request(app).post('/api/posts').set('Authorization',`Bearer ${await token()}`).send({content:'hi'})).status).toBe(503);
    expect(state.writes).toBe(0);
  });
  it.each([null, {}, {active:'true'}, {active:true,sub,sid,role:'SERVICE'}, {active:true,sub,sid:sub,role:'USER'}])('fails closed on malformed state %j', async body => {
    const {app,state} = await setup(); state.body=body;
    expect((await request(app).get('/api/posts/feed').set('Authorization',`Bearer ${await token()}`)).status).toBe(503);
    expect(state.writes).toBe(0);
  });
  it('times out without writing to the destination', async () => {
    const {app,state} = await setup(); state.delay=true;
    expect((await request(app).post('/api/posts').set('Authorization',`Bearer ${await token()}`).send('body')).status).toBe(503);
    expect(state.writes).toBe(0);
  });
  it('user export returns 403 for USER and MODERATOR without proxying and passes for SUPERADMIN (#169)', async () => {
    const {app,state} = await setup(); const jwt = await token();
    const exportCsv = () => request(app).get('/api/identity/admin/users/export?q=ana&status=ACTIVE').set('Authorization',`Bearer ${jwt}`);
    for (const role of ['USER','MODERATOR']) {
      state.body={active:true,sub,sid,role};
      expect((await exportCsv()).status).toBe(403);
    }
    expect(state.writes).toBe(0);
    state.body={active:true,sub,sid,role:'SUPERADMIN'};
    expect((await exportCsv()).status).toBe(200);
    expect(state.writes).toBe(1);
  });
  it('admin user search and detail return 403 for USER without proxying and pass for MODERATOR and SUPERADMIN (#160)', async () => {
    const {app,state} = await setup(); const jwt = await token();
    const search = () => request(app).get('/api/identity/admin/users?q=ana&page=1').set('Authorization',`Bearer ${jwt}`);
    const detail = () => request(app).get(`/api/identity/admin/users/${sub}`).set('Authorization',`Bearer ${jwt}`);
    expect((await search()).status).toBe(403);
    expect((await detail()).status).toBe(403);
    expect(state.writes).toBe(0);
    for (const role of ['MODERATOR','SUPERADMIN']) {
      state.body={active:true,sub,sid,role};
      expect((await search()).status).toBe(200);
      // Identity recibe el path sin /identity y el query string intacto.
      expect(state.url).toBe('/admin/users?q=ana&page=1');
      expect((await detail()).status).toBe(200);
      expect(state.url).toBe(`/admin/users/${sub}`);
    }
    expect(state.writes).toBe(4);
  });
  it('strips the trailing slash before proxying, keeping the query string', async () => {
    const {app,state} = await setup(); const jwt = await token();
    state.body={active:true,sub,sid,role:'MODERATOR'};
    // Spring Boot 4 no hace coincidir rutas con barra final: sin normalizar, Identity daria 404.
    expect((await request(app).get('/api/identity/admin/users/?q=ana').set('Authorization',`Bearer ${jwt}`)).status).toBe(200);
    expect(state.url).toBe('/admin/users?q=ana');
    expect((await request(app).get('/api/posts/feed/').set('Authorization',`Bearer ${jwt}`)).status).toBe(200);
    expect(state.url).toBe('/posts/feed');
  });
  it('checks the current role, not the JWT role, for restricted policies', async () => {
    const {config,state} = await setup(); const authenticate=createAuthenticator(config);
    const route={...matchPublicRoute('GET','/posts/feed')!,roles:['SUPERADMIN'] as const};
    await expect(authenticate(`Bearer ${await token({...claims(),role:'SUPERADMIN'})}`,route)).rejects.toMatchObject({status:403});
    state.body={active:true,sub,sid,role:'SUPERADMIN'};
    await expect(authenticate(`Bearer ${await token()}`,route)).resolves.toBeUndefined();
  });
  it.each(['USER','MODERATOR'])('audit logs return 403 for %s without proxying (#55)', async role => {
    const {app,state} = await setup(); state.body={active:true,sub,sid,role};
    const jwt = await token({...claims(),role:'SUPERADMIN'});
    const response = await request(app).get('/api/identity/admin/audit-logs').set('Authorization',`Bearer ${jwt}`);
    expect(response.status).toBe(403);
    expect(response.body).toEqual({error:'Forbidden'});
    expect(response.headers['cache-control']).toBe('no-store');
    expect(state.lookups).toBe(1); expect(state.writes).toBe(0);
  });
  it.each([
    ['/api/identity/admin/audit-logs','/admin/audit-logs?page=1'],
    ['/api/identity/admin/audit-logs/','/admin/audit-logs?page=1'],
  ])('proxies GET %s for SUPERADMIN to %s (#55)', async (path, upstream) => {
    const {app,state} = await setup(); state.body={active:true,sub,sid,role:'SUPERADMIN'};
    const response = await request(app).get(`${path}?page=1`).set('Authorization',`Bearer ${await token()}`);
    expect(response.status).toBe(200);
    expect(response.text).toBe('ok');
    expect(state.lookups).toBe(1); expect(state.writes).toBe(1);
    expect(state.url).toBe(upstream);
  });
  it('requires a live session for audit logs (#55)', async () => {
    const {app,state} = await setup();
    expect((await request(app).get('/api/identity/admin/audit-logs')).status).toBe(401);
    expect(state.lookups).toBe(0); expect(state.writes).toBe(0);
    state.body={active:false};
    expect((await request(app).get('/api/identity/admin/audit-logs').set('Authorization',`Bearer ${await token({...claims(),role:'SUPERADMIN'})}`)).status).toBe(401);
    expect(state.lookups).toBe(1); expect(state.writes).toBe(0);
  });
  it.each(['post','put','patch','delete','head'] as const)('does not expose %s on audit logs (#55)', async method => {
    const {app,state} = await setup(); state.body={active:true,sub,sid,role:'SUPERADMIN'};
    const response = await request(app)[method]('/api/identity/admin/audit-logs').set('Authorization',`Bearer ${await token({...claims(),role:'SUPERADMIN'})}`);
    expect(response.status).toBe(404);
    if (method !== 'head') expect(response.body).toEqual({error:'Route not exposed by API Gateway'});
    expect(state.lookups).toBe(0); expect(state.writes).toBe(0);
  });
  it('admin block routes return 403 for USER without proxying and pass for MODERATOR and SUPERADMIN', async () => {
    const {app,state} = await setup(); const jwt = await token();
    const suspend = () => request(app).post(`/api/identity/admin/users/${sub}/suspend`).set('Authorization',`Bearer ${jwt}`).send({reason:'Spam'});
    expect((await suspend()).status).toBe(403);
    expect((await request(app).get('/api/identity/admin/users/lookup?q=@ana').set('Authorization',`Bearer ${jwt}`)).status).toBe(403);
    expect(state.writes).toBe(0);
    for (const role of ['MODERATOR','SUPERADMIN']) {
      state.body={active:true,sub,sid,role};
      expect((await suspend()).status).toBe(200);
    }
    expect(state.writes).toBe(2);
    state.body={active:false};
    expect((await suspend()).status).toBe(401);
    expect(state.writes).toBe(2);
  });
  it('allows login, media and valid preflight without state lookup; blocks internal and unknown routes', async () => {
    const {app,state}=await setup();
    expect((await request(app).post('/api/identity/auth/admin/login').send({})).status).toBe(200);
    expect((await request(app).get('/api/posts/media/avatar.png')).status).toBe(200);
    expect((await request(app).get('/api/identity/auth/reset-password?token=abc')).status).toBe(200);
    expect((await request(app).post('/api/identity/auth/reset-password').type('form').send('token=abc&password=x')).status).toBe(200);
    expect((await request(app).options('/api/posts').set('Access-Control-Request-Method','POST').set('Origin','http://app')).status).toBe(204);
    expect((await request(app).post('/api/identity/internal/auth/session-state')).status).toBe(404);
    expect((await request(app).post('/api/identity/auth/logout')).status).toBe(401);
    expect(state.lookups).toBe(0);
  });
  it.each([
    ['get', '/api/social/blocks'],
    ['post', `/api/social/blocks/${sub}`],
    ['delete', `/api/social/blocks/${sub}`],
    ['get', '/api/social/follow-requests'],
    ['post', `/api/social/follow-requests/${sub}/approve`],
    ['delete', `/api/social/follow-requests/${sub}`],
    ['get', `/api/social/profiles/${sub}/followers`],
    ['get', `/api/social/profiles/${sub}/following`],
  ] as const)('requires a live session for %s %s', async (method, path) => {
    const {app,state}=await setup();
    expect((await request(app)[method](path)).status).toBe(401);
    expect(state.writes).toBe(0);
    expect((await request(app)[method](path).set('Authorization',`Bearer ${await token()}`)).status).toBe(200);
    state.body={active:false};
    expect((await request(app)[method](path).set('Authorization',`Bearer ${await token()}`)).status).toBe(401);
    expect(state.lookups).toBe(2); expect(state.writes).toBe(1);
  });
  it.each([[32,'HS256'],[48,'HS384'],[64,'HS512']] as const)('accepts existing JJWT algorithm for %s-byte keys', async (bytes,alg) => {
    const {config}=await setup(); const key='s'.repeat(bytes);
    await expect(createAuthenticator({...config,jwtSecret:key})(`Bearer ${await token(claims(),key,alg)}`,matchPublicRoute('GET','/posts/feed')!)).resolves.toBeUndefined();
  });
});
