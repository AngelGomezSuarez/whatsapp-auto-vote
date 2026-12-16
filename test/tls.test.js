import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import https from 'node:https';
import { createSecureContext, checkServerIdentity } from 'node:tls';
import { createApp } from '../src/web.js';
import { createServer } from '../src/server.js';
import { hashPassword } from '../src/auth.js';

const openssl = {
  skip: spawnSync('openssl', ['version']).status !== 0 && 'Requiere OpenSSL'
};

function certificate(t, name) {
  const tmp = mkdtempSync(join(tmpdir(), 'wav-tls-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const cert = join(tmp, 'cert.pem');
  const key = join(tmp, 'key.pem');
  execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-days','1',
    '-keyout',key,'-out',cert,'-subj','/CN=' + name,'-addext','subjectAltName=DNS:' + name], { stdio: 'ignore' });
  return { cert: readFileSync(cert), key: readFileSync(key) };
}

test('TLS y vigilancia HTTP comparten puerto sin confiar en cabeceras reenviadas', openssl, async t => {
  const password = randomBytes(24).toString('base64url');
  const hash = await hashPassword(password);
  const tls = certificate(t, 'localhost');
  const ca = tls.cert;
  const server = createServer(createApp({ wa: {state: 'conectado'}, engine: {}, passwordHash: hash,
    origin: 'https://localhost' }), tls);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const port = server.address().port;
  const url = 'http://127.0.0.1:' + port;
  const publicHealth = await fetch(url + '/health', { headers: { connection: 'close' } });
  assert.deepEqual(await publicHealth.json(), { ok: true, wa: 'conectado' });
  const insecure = await fetch(url + '/api/session', { headers: { 'x-forwarded-proto': 'https', connection: 'close' } });
  assert.equal(insecure.status, 403);
  const request = (host, body) => new Promise((resolve, reject) => {
    const req = https.request({ ca, servername: 'localhost', host: '127.0.0.1', port,
      path: '/api/login', method: 'POST', agent: false, headers: {
        host, 'Content-Type': 'application/json', 'X-Requested-With': 'WhatsAppAutoVote',
        Origin: 'https://localhost'
      } }, res => { res.resume(); resolve(res); });
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
  assert.equal((await request('incorrecto.invalid', { password })).statusCode, 403);
  const response = await request('localhost', { password });
  assert.equal(response.statusCode, 200);
  assert.match(response.headers['set-cookie'][0], /^__Host-wav=.*Secure/);
});

test('dos nombres TLS comparten puerto y limitador, con rotación y acceso privado independiente', openssl, async t => {
  const password = randomBytes(24).toString('base64url');
  const passwordHash = await hashPassword(password);
  const desktop = 'panel.autovote.test';
  const mobile = 'panel.example.test';
  const origin = 'https://' + desktop + ':8443';
  const publicOrigin = 'https://' + mobile + ':8443';
  const privateTLS = certificate(t, desktop);
  const first = certificate(t, mobile);
  const renewed = certificate(t, mobile);
  let context = null;
  const create = (local, remote) => createApp({ wa: { state: 'conectado' }, engine: {}, passwordHash,
    origin: local, publicOrigin: remote });
  assert.throws(() => create(undefined, publicOrigin));
  for (const invalid of [origin, 'https://' + desktop, 'http://' + mobile, publicOrigin + '/ruta']) {
    assert.throws(() => create(origin, invalid));
  }
  const app = create(origin, publicOrigin);
  const options = { publicOrigin, getPublicContext: () => context };
  assert.throws(() => createServer(app, null, options));
  assert.throws(() => createServer(app, privateTLS, { publicOrigin }));
  const server = createServer(app, privateTLS, options);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const port = server.address().port;
  const request = (name, { path = '/api/session', body, headers, ca, servername = name, agent = false } = {}) =>
    new Promise((resolve, reject) => {
      const req = https.request({
        host: '127.0.0.1', port, agent, servername, path, method: body ? 'POST' : 'GET',
        ca: ca ?? (name === desktop ? privateTLS.cert : first.cert),
        checkServerIdentity: (_, peer) => checkServerIdentity(servername || desktop, peer),
        headers: { Host: name + ':8443', ...headers }
      }, res => {
        let text = '';
        res.on('error', reject);
        res.on('data', chunk => { text += chunk; });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
      });
      req.on('error', reject);
      req.end(body && JSON.stringify(body));
    });
  const form = { 'Content-Type': 'application/json', 'X-Requested-With': 'WhatsAppAutoVote' };
  const login = (name, value, headers = {}) => request(name, {
    path: '/api/login', body: { password: value }, headers: { ...form, Origin: 'https://' + name + ':8443', ...headers }
  });
  const missingCert = err => ['ECONNRESET', 'EPROTO'].includes(err.code);
  await assert.rejects(request(mobile), missingCert);
  assert.equal((await request(desktop)).status, 200);
  const health = await fetch('http://127.0.0.1:' + port + '/health', { headers: { connection: 'close' } });
  assert.deepEqual(await health.json(), { ok: true, wa: 'conectado' });

  context = createSecureContext(first);
  assert.equal((await request(mobile, { path: '/', headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 200);
  const demo = await request(mobile, { path: '/demo', headers: { 'Sec-Fetch-Site': 'cross-site' } });
  assert.equal(demo.status, 200);
  assert.match(demo.headers['content-security-policy'], /sandbox allow-scripts/);
  assert.equal((await request(mobile, { servername: '', ca: privateTLS.cert })).status, 403);
  for (const [name, other] of [[desktop, mobile], [mobile, desktop]]) {
    for (const headers of [{ Host: other + ':8443' }, { Host: name }, { Origin: 'https://' + other + ':8443' },
      { Origin: 'null' }, { Origin: 'https://otro.example' }, { 'Sec-Fetch-Site': 'cross-site' }]) {
      assert.equal((await request(name, { headers })).status, 403);
    }
    assert.equal((await request(name, { path: '/api/login', body: { password }, headers: form })).status, 403);
    assert.equal((await login(name, password, { 'Sec-Fetch-Site': 'same-site' })).status, 403);
    const response = await login(name, password);
    assert.equal(response.status, 200);
    const raw = response.headers['set-cookie'][0];
    assert.match(raw, /^__Host-wav=[\w-]{43};.*Path=\/;.*HttpOnly; Secure; SameSite=Strict/);
    assert.doesNotMatch(raw, /Domain=/i);
    const headers = { Cookie: raw.split(';')[0] };
    assert.equal(JSON.parse((await request(name, { headers })).text).authenticated, true);
    assert.equal(JSON.parse((await request(other, { headers })).text).authenticated, false);
  }
  for (let i = 0; i < 5; i++) {
    assert.equal((await login(i % 2 ? desktop : mobile, password + 'x')).status, 401);
  }
  assert.equal((await login(desktop, password)).status, 429);
  context = createSecureContext(renewed);
  const agent = new https.Agent({ keepAlive: false });
  t.after(() => agent.destroy());
  const afterRenewal = () => request(mobile, { ca: renewed.cert, agent });
  assert.equal((await afterRenewal()).status, 200);
  await assert.rejects(request(mobile), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' });
  context = null;
  // El cliente puede intentar reanudar la sesión TLS con un ticket anterior.
  await assert.rejects(afterRenewal(), missingCert);
  assert.equal((await request(desktop)).status, 200);
});
