import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import https from 'node:https';
import { createPanel } from '../scripts/panel.js';

async function start(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  return '127.0.0.1:' + server.address().port;
}

function certificate(t) {
  const dir = mkdtempSync(join(tmpdir(), 'wav-private-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-keyout', 'key.pem', '-out', 'cert.pem', '-subj', '/CN=panel.autovote.test',
    '-addext', 'subjectAltName=DNS:panel.autovote.test'], { cwd: dir, stdio: 'ignore' });
  return { cert: readFileSync(join(dir, 'cert.pem')), key: readFileSync(join(dir, 'key.pem')) };
}

test('el cliente local fija el certificado y aísla la sesión y la API privadas', {
  skip: spawnSync('openssl', ['version']).status !== 0 && 'Requiere OpenSSL'
}, async t => {
  const tls = certificate(t);
  const remoteToken = randomBytes(32).toString('base64url');
  const cookie = '__Host-wav=' + remoteToken;
  const calls = [];
  const target = await start(t, https.createServer(tls, (req, res) => {
    req.resume();
    calls.push({ ...req.headers, sni: req.socket.servername });
    if (req.url === '/api/login') res.setHeader('Set-Cookie', cookie + '; HttpOnly; Secure; Path=/');
    if (req.url === '/api/groups') res.writeHead(302, { Location: '/api/login' });
    else res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, authenticated: req.headers.cookie === cookie }));
  }));
  for (const bad of [target + '/api', 'user@host:443', 'test:65536', 'test:0']) {
    assert.throws(() => createPanel(bad, tls.cert));
  }
  const base = 'http://' + await start(t, createPanel(target, tls.cert));
  const headers = { 'X-Requested-With': 'WhatsAppAutoVote', Authorization: 'ignored' };
  const post = (url, patch = {}, body = '{}', address = base) => fetch(address + url, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', Origin: address, ...patch }, body
  });
  const page = await fetch(base);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(await page.text(), /WhatsApp Auto Vote/);
  const demo = await fetch(base + '/demo');
  assert.equal(demo.status, 200);
  assert.match(demo.headers.get('content-security-policy'), /connect-src 'none'/);
  assert.equal((await fetch(base, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 200);
  assert.equal((await fetch(base + '/data/panel.crt')).status, 404);
  assert.equal((await fetch(base + '/api/session', { headers })).status, 200);
  assert.equal((await fetch(base + '/api/status', { headers })).status, 401);
  assert.equal((await post('/api/simulate')).status, 404);
  assert.equal((await post('/api/login', { Origin: 'null' })).status, 403);
  assert.equal((await post('/api/login', { 'X-Requested-With': '' })).status, 403);
  assert.equal((await post('/api/login', {}, ' '.repeat(13000) + '{}')).status, 400);
  const other = 'http://' + await start(t, createPanel(target, certificate(t).cert));
  assert.equal((await post('/api/login', {}, '{}', other)).status, 502);
  assert.equal(calls.length, 0);
  const login = await post('/api/login');
  assert.equal(login.status, 200);
  const local = login.headers.get('set-cookie');
  assert.match(local, /^wav-desktop=[\w-]{43}; Path=\/api; HttpOnly; SameSite=Strict$/);
  assert.ok(!local.includes(remoteToken));
  const host = 'panel.autovote.test:' + target.split(':')[1];
  assert.equal(calls[0].sni, 'panel.autovote.test');
  assert.equal(calls[0].host, host);
  assert.equal(calls[0].origin, 'https://' + host);
  assert.equal(calls[0].authorization, undefined);
  const active = { ...headers, cookie: local.split(';')[0] + '; unrelated=unused' };
  const reply = await fetch(base + '/api/session', { headers: active });
  assert.equal((await reply.json()).authenticated, true);
  assert.equal(calls[1].cookie, cookie);
  assert.equal((await fetch(base + '/api/groups', { headers: active })).status, 502);
  assert.equal((await post('/api/logout', active)).status, 200);
  assert.equal((await fetch(base + '/api/status', { headers: active })).status, 401);
  assert.equal(calls.length, 4);
});
