// Run against an isolated Identity with an existing verified test account.
// Build first; never prints credentials or tokens.
import assert from 'node:assert/strict';
import process from 'node:process';
import console from 'node:console';
import { createApp } from '../dist/app.js';
import { loadConfig } from '../dist/config.js';
const { SMOKE_IDENTIFIER, SMOKE_PASSWORD } = process.env;
assert(SMOKE_IDENTIFIER && SMOKE_PASSWORD, 'Set test-account credentials');
const app = createApp(loadConfig());
const server = app.listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api/identity`;
try {
  const login = await globalThis.fetch(`${base}/auth/login`, {method:'POST', headers:{'Content-Type':'application/json',Origin:'http://localhost:5173'}, body:JSON.stringify({identifier:SMOKE_IDENTIFIER,password:SMOKE_PASSWORD})});
  assert.equal(login.status,200,'login');
  const tokens = await login.json();
  const headers = {Authorization:`Bearer ${tokens.accessToken}`};
  assert.equal((await globalThis.fetch(`${base}/users/me`, {headers})).status,200,'protected request');
  assert.equal((await globalThis.fetch(`${base}/auth/logout`, {method:'POST',headers})).status,204,'logout');
  assert.equal((await globalThis.fetch(`${base}/users/me`, {headers})).status,401,'revoked JWT');
  assert.equal((await globalThis.fetch(`${base}/internal/auth/session-state`, {method:'POST'})).status,404,'internal route');
  console.log('PASS: Java JWT -> Gateway verification -> live Identity state -> protected request -> logout -> same JWT rejected; internal route hidden');
} finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
