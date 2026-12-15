import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import https from 'node:https';
import { createApp } from '../src/web.js';
import { createServer } from '../src/server.js';
import { hashPassword } from '../src/auth.js';

test('TLS y vigilancia HTTP comparten puerto sin confiar en cabeceras reenviadas', {
  skip: spawnSync('openssl', ['version']).status !== 0 && 'Requiere OpenSSL'
}, async t => {
  const tmp = mkdtempSync(join(tmpdir(), 'wav-tls-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const password = randomBytes(24).toString('base64url');
  const hash = await hashPassword(password);
  const cert = join(tmp, 'cert.pem');
  const key = join(tmp, 'key.pem');
  execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-days','1',
    '-keyout',key,'-out',cert,'-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost'], { stdio: 'ignore' });
  const ca = readFileSync(cert);
  const server = createServer(createApp({ wa: {state: 'conectado'}, engine: {}, passwordHash: hash,
    origin: 'https://localhost' }), { cert: ca, key: readFileSync(key) });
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
