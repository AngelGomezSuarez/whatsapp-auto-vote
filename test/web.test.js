import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { hashPassword } from '../src/auth.js';
import { Demo } from '../src/demo.js';
import { Engine } from '../src/engine.js';
import { createServer } from '../src/server.js';
import { Store } from '../src/store.js';
import { createApp } from '../src/web.js';

const password = randomBytes(24).toString('base64url');
const passwordHash = await hashPassword(password);
const groups = [{ id: '10@g.us', name: 'Fútbol 7' }, { id: '20@g.us', name: 'Liga' }];
const rules = {
  groups: groups.map(group => group.id), mode: 'match', answer: 'Sí',
  keywords: 'partido, fútbol', delayMs: 2500, enabled: false
};
const form = { 'Content-Type': 'application/json', 'X-Requested-With': 'WhatsAppAutoVote' };

async function setup(t, { demo = false, origin } = {}) {
  const store = new Store();
  const wa = demo ? new Demo(store) : Object.assign(new EventEmitter(), {
    state: 'conectado', groups: async () => groups
  });
  const engine = new Engine(wa, store);
  const app = createApp({ wa, engine, store, demo, passwordHash, origin });
  const server = createServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    engine.close();
    server.close();
    server.closeAllConnections();
    store.close();
  });
  const url = 'http://127.0.0.1:' + server.address().port;
  let cookie = '';
  const get = (path, headers) => fetch(url + path, { headers: { cookie, ...headers } });
  const post = (path, body = {}, headers) => fetch(url + path, {
    method: 'POST', headers: { cookie, origin: url, ...form, ...headers }, body: JSON.stringify(body)
  });
  async function login() {
    const response = await post('/api/login', { password });
    assert.equal(response.status, 200);
    cookie = response.headers.get('set-cookie').split(';')[0];
    assert.deepEqual(await response.json(), { ok: true });
  }
  const status = async () => (await get('/api/status')).json();
  return { wa, get, post, status, login, url };
}

// Detener una operación para cerrar la sesión o cambiar las reglas durante la espera.
function defer(wa, method) {
  const started = Promise.withResolvers();
  const result = Promise.withResolvers();
  wa[method] = async () => {
    started.resolve();
    return result.promise;
  };
  return { started: started.promise, finish: result.resolve };
}

test('la página de acceso y sus recursos públicos no exponen el estado privado', async t => {
  const { get, post } = await setup(t);
  const page = await get('/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /WhatsApp Auto Vote/);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.equal(page.headers.get('x-powered-by'), null);
  for (const resource of ['app.js', 'activity.js', 'style.css', 'icons.svg', 'mark.svg']) {
    assert.equal((await get('/' + resource)).status, 200);
  }
  for (const path of ['/.env', '/data/admin.hash', '/data/whatsmeow-session.db', '/src/auth.js']) {
    assert.equal((await get(path)).status, 404);
  }
  assert.deepEqual(await (await get('/health')).json(), { ok: true, wa: 'conectado' });
  assert.deepEqual(await (await get('/api/session')).json(), { authenticated: false, demo: false });
  for (const path of ['/api/groups', '/api/status']) assert.equal((await get(path)).status, 401);
  for (const name of ['pair', 'config', 'enabled', 'logout', 'reconnect', 'simulate']) {
    assert.equal((await post('/api/' + name)).status, 401);
  }
});

test('en remoto el puerto HTTP solo conserva el estado de /health', async t => {
  const origin = 'https://panel.example';
  const { get, post } = await setup(t, { origin });
  const headers = { origin, 'X-Forwarded-Proto': 'https' };
  assert.deepEqual(await (await get('/health')).json(), { ok: true, wa: 'conectado' });
  for (const path of ['/', '/app.js', '/api/session', '/api/status', '/api/groups']) {
    assert.equal((await get(path, headers)).status, 403);
  }
  assert.equal((await post('/api/login', { password }, headers)).status, 403);
  assert.throws(() => createApp({ passwordHash, origin: 'http://panel.example' }));
  assert.throws(() => createApp({ demo: true, origin }));
});

test('el panel comprueba origen, cabeceras, tipo y tamaño del cuerpo', async t => {
  const { post, url } = await setup(t);
  for (const headers of [
    { origin: 'https://otro.example' }, { 'Sec-Fetch-Site': 'cross-site' },
    { 'X-Requested-With': '' }, { 'Content-Type': 'text/plain' }
  ]) {
    assert.equal((await post('/api/login', { password }, headers)).status, 403);
  }
  for (const body of ['{"password":' + password, JSON.stringify({ password: password.repeat(512) })]) {
    const response = await fetch(url + '/api/login', { method: 'POST', headers: form, body });
    assert.ok([400, 413].includes(response.status));
    assert.equal((await response.text()).includes(password), false);
  }
});

test('solo el administrador accede a sus datos, vincula y controla el cliente simulado', async t => {
  const { get, post, login, wa, status } = await setup(t);
  const phone = '1' + '0'.repeat(8);
  const code = randomBytes(4).toString('hex');
  wa.pair = async input => {
    assert.equal(input, phone);
    return code;
  };
  let reconnects = 0;
  wa.reconnect = async () => { reconnects++; };
  await login();
  assert.deepEqual(await (await get('/api/session')).json(), { authenticated: true, demo: false });
  assert.equal((await get('/api/status', { cookie: '' })).status, 401);
  assert.equal((await post('/api/simulate')).status, 404);
  assert.equal((await post('/api/reconnect', { unexpected: true })).status, 400);
  assert.equal((await post('/api/reconnect')).status, 200);
  assert.equal(reconnects, 1);
  assert.equal((await post('/api/pair', { phone: 'sin prefijo' })).status, 400);
  assert.deepEqual(await (await post('/api/pair', { phone })).json(), { code, expiresIn: 60 });
  for (const secret of [phone, code, password, passwordHash]) {
    assert.equal(JSON.stringify(await status()).includes(secret), false);
  }
  assert.equal((await post('/api/logout')).status, 200);
  assert.equal((await get('/api/status')).status, 401);
});

test('comprueba los grupos antes de activar y permite desactivar sin conexión', async t => {
  const { get, post, login, wa, status } = await setup(t);
  await login();
  assert.deepEqual(await (await get('/api/groups')).json(), groups);
  assert.equal((await post('/api/enabled', { enabled: true })).status, 400);
  const initial = await status();
  for (const patch of [{ groups: ['99@g.us'] }, { delayMs: -1 }, { enabled: 1 }, { other: true }]) {
    assert.equal((await post('/api/config', { ...rules, ...patch })).status, 400);
  }
  assert.deepEqual((await status()).config, initial.config);
  assert.deepEqual(await (await post('/api/config', rules)).json(), { config: rules });
  assert.deepEqual((await status()).selected, groups);
  wa.groups = async () => groups.slice(1);
  assert.equal((await post('/api/enabled', { enabled: true })).status, 400);
  wa.groups = async () => groups;
  assert.equal((await post('/api/enabled', { enabled: true })).status, 200);
  const stale = (await status()).config;
  assert.equal(stale.enabled, true);
  wa.groups = async () => { throw new Error('Cliente desconectado'); };
  assert.equal((await post('/api/enabled', { enabled: false })).status, 200);
  assert.equal((await post('/api/config', stale)).status, 409);
  assert.deepEqual((await status()).config, rules);
});

test('rechaza una activación lenta o concurrente con otra configuración', { timeout: 5000 }, async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { post, login, wa, status } = await setup(t);
  await login();
  assert.equal((await post('/api/config', rules)).status, 200);
  for (const cause of ['timeout', 'cambio', 'caducidad']) {
    const gate = defer(wa, 'groups');
    const pending = post('/api/enabled', { enabled: true });
    await gate.started;
    if (cause === 'timeout') now += 13_000;
    if (cause === 'cambio') assert.equal((await post('/api/enabled', { enabled: false })).status, 200);
    if (cause === 'caducidad') now += 31 * 60_000;
    gate.finish(groups);
    assert.equal((await pending).status, { timeout: 503, cambio: 409, caducidad: 401 }[cause]);
    if (cause === 'caducidad') await login();
    assert.equal((await status()).config.enabled, false);
  }
});

test('cerrar sesión durante una consulta deja privados los grupos y el código', { timeout: 5000 }, async t => {
  const { login, wa, get, post } = await setup(t);
  await login();
  const list = defer(wa, 'groups');
  const pair = defer(wa, 'pair');
  const pendingGroups = get('/api/groups');
  const pendingCode = post('/api/pair', { phone: '1' + '0'.repeat(8) });
  await Promise.all([list.started, pair.started]);
  assert.equal((await post('/api/logout')).status, 200);
  list.finish(groups);
  pair.finish(randomBytes(4).toString('hex'));
  assert.equal((await pendingCode).status, 401);
  assert.equal((await pendingGroups).status, 401);
});

test('la demo aislada filtra una encuesta y registra el voto sin vincular una cuenta', async t => {
  const { post, get, status } = await setup(t, { demo: true });
  assert.deepEqual(await (await get('/api/session')).json(), { authenticated: true, demo: true });
  for (const path of ['/api/pair', '/api/reconnect', '/api/login']) {
    assert.equal((await post(path)).status, 404);
  }
  const initial = await status();
  const config = { ...rules, enabled: true, delayMs: 0 };
  assert.equal((await post('/api/config', config)).status, 200);
  const event = { title: 'FUTBOL el lunes', group: groups[0].id, options: ['No', 'SÍ'] };
  for (const patch of [{ options: ['Sí'] }, { options: ['No', 'No'] }, { group: '99@g.us' }]) {
    assert.equal((await post('/api/simulate', { ...event, ...patch })).status, 400);
  }
  assert.equal((await post('/api/simulate', { ...event, title: 'Otro tema' })).status, 200);
  assert.equal((await status()).activity[0].tipo, 'info');
  assert.equal((await post('/api/simulate', event)).status, 200);
  let result = await status();
  for (let i = 0; i < 50 && result.activity[0].tipo === 'pending'; i++) {
    await sleep(20);
    result = await status();
  }
  assert.equal(result.stats.sent, initial.stats.sent + 1);
  assert.equal(result.activity[0].text, event.title);
  assert.equal(result.activity[0].option, event.options[1]);
  assert.equal(result.stats.delivered, initial.stats.delivered);
});
