import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { hashPassword } from '../src/auth.js';
import { createServer } from '../src/server.js';
import { createApp } from '../src/web.js';

const password = randomBytes(24).toString('base64url');
const passwordHash = await hashPassword(password);

async function setup(t, remote = false) {
  const accesses = [];
  function trap(name) {
    function reject() {
      accesses.push(name);
      throw new Error('La demo intentó usar datos privados.');
    }
    return new Proxy({}, { get: reject, set: reject, ownKeys: reject, has: reject });
  }
  const app = createApp({
    passwordHash, wa: trap('WhatsApp'), engine: trap('motor'), store: trap('almacenamiento'),
    origin: remote ? 'https://panel.example' : undefined,
    publicOrigin: remote ? 'https://mobile.example' : undefined
  });
  const server = createServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
    assert.deepEqual(accesses, []);
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const get = (path, headers) => fetch(origin + path, { headers });
  const post = (path, body, headers) => fetch(origin + path, {
    method: 'POST', body: JSON.stringify(body),
    headers: { origin, 'Content-Type': 'application/json', 'X-Requested-With': 'WhatsAppAutoVote', ...headers }
  });
  return { get, post };
}

test('la portada enlaza una demo autónoma sin credenciales ni código de acceso a la API', async t => {
  const { get } = await setup(t);
  const home = await (await get('/')).text();
  assert.match(home, /href=["']\/demo["']/);
  assert.match(home, /Probar aplicación/);
  const res = await get('/demo', { 'Sec-Fetch-Site': 'cross-site' });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/html/);
  assert.equal(res.headers.get('set-cookie'), null);
  const html = await res.text();
  assert.match(html, /WhatsApp Auto Vote/);
  assert.doesNotMatch(html, /\/api\/|\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon/);
  assert.doesNotMatch(html, /localStorage|sessionStorage|indexedDB|document\.cookie/i);
  assert.doesNotMatch(html, /<form\b[^>]*\bid=["']?(?:loginForm|pairForm)\b/i);
  assert.doesNotMatch(html, /<script\b[^>]*\bsrc\s*=/i);
  const csp = res.headers.get('content-security-policy');
  const directives = Object.fromEntries(csp.split(';').map(part => {
    const [key, ...values] = part.trim().split(/\s+/);
    return [key, values];
  }));
  assert.ok(directives.sandbox.includes('allow-scripts'));
  assert.ok(!directives.sandbox.includes('allow-same-origin'));
  for (const key of ['default-src', 'connect-src', 'form-action', 'frame-ancestors', 'base-uri']) {
    assert.deepEqual(directives[key], ["'none'"]);
  }
  assert.deepEqual(directives['img-src'], ['data:']);
  // El navegador debe poder ejecutar solo los bloques que se entregaron en esta página.
  for (const tag of ['script', 'style']) {
    const hashes = [];
    for (const [, body] of html.matchAll(new RegExp('<' + tag + '\\b[^>]*>([\\s\\S]*?)</' + tag + '>', 'gi'))) {
      const digest = createHash('sha256').update(body.replace(/\r\n?/g, '\n')).digest('base64');
      hashes.push("'sha256-" + digest + "'");
    }
    assert.ok(hashes.length > 0);
    assert.deepEqual(new Set(directives[tag + '-src']), new Set(hashes));
  }
});

test('la demo no consulta ni modifica la sesión privada, incluso con una cookie válida', async t => {
  const { get, post } = await setup(t);
  const anonymous = await (await get('/demo')).text();
  for (const path of ['status', 'groups']) assert.equal((await get('/api/' + path)).status, 401);
  for (const path of ['pair', 'reconnect', 'config', 'enabled', 'simulate', 'logout']) {
    assert.equal((await post('/api/' + path, {})).status, 401);
  }
  assert.equal((await post('/api/login', { password }, { origin: 'null' })).status, 403);
  const login = await post('/api/login', { password });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const res = await get('/demo', { cookie });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('set-cookie'), null);
  const html = await res.text();
  assert.ok(html === anonymous);
  for (const value of [password, passwordHash, cookie.split('=')[1]]) assert.ok(!html.includes(value));
  // Una página de origen opaco tampoco puede usar la cookie de otra pestaña.
  const opaque = { cookie, origin: 'null' };
  assert.equal((await get('/api/status', opaque)).status, 403);
  assert.equal((await post('/api/enabled', { enabled: false }, opaque)).status, 403);
  assert.equal((await post('/api/simulate', {}, { cookie })).status, 404);
  assert.deepEqual(await (await get('/api/session', { cookie })).json(), { authenticated: true, demo: false });
  assert.deepEqual(await (await get('/api/session')).json(), { authenticated: false, demo: false });
});

test('el acceso público a la demo mantiene el requisito de HTTPS en el servidor remoto', async t => {
  const { get } = await setup(t, true);
  assert.equal((await get('/demo', { 'X-Forwarded-Proto': 'https' })).status, 403);
});
