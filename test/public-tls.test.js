import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes, X509Certificate } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPublicTls } from '../src/public-tls.js';

const openssl = { skip: spawnSync('openssl', ['version']).status !== 0 && 'Requiere OpenSSL' };
const host = 'ejemplo.freemyip.com';
const target = 'node.example.org';
const ip = '192.0.2.10';
const hour = 3600_000;
const day = 24 * hour;

function fixture(t) {
  const tmp = mkdtempSync(join(tmpdir(), 'wav-acme-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const dir = join(tmp, 'data');
  mkdirSync(dir, { mode: 0o700 });
  const tokenFile = join(tmp, 'dns.token');
  const token = randomBytes(16).toString('hex');
  writeFileSync(tokenFile, token + '\n', { mode: 0o600 });
  const logs = [];
  const options = { dir, port: 8443, host, target, tokenFile, log: (...args) => logs.push(args.join(' ')),
    refreshDns: async () => ip };
  function pair(days = 30, name = host) {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1',
      '-nodes', '-days', String(days), '-keyout', 'key.pem', '-out', 'cert.pem', '-subj', '/CN=' + name,
      '-addext', 'subjectAltName=DNS:' + name], { cwd: tmp, stdio: 'ignore' });
    return { key: readFileSync(join(tmp, 'key.pem'), 'utf8'), cert: readFileSync(join(tmp, 'cert.pem'), 'utf8') };
  }
  return { options, pair, token, logs };
}

test('HTTPS directo emite una sola vez, recupera el certificado y lo renueva en el último tercio', openssl, async t => {
  const { options, pair, token } = fixture(t);
  const initial = pair();
  const renewed = pair(90);
  const start = Date.parse(new X509Certificate(initial.cert).validFrom);
  let time = start + hour;
  const calls = [];
  const setup = () => createPublicTls({ ...options, now: () => time, issue: async req => {
    calls.push(req);
    return calls.length === 1 ? initial : renewed;
  } });
  const first = setup();
  assert.equal(first.publicOrigin, 'https://' + host + ':8443');
  assert.equal(first.getPublicContext(), null);
  await Promise.all([first.refresh(), first.refresh(), first.refresh()]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].host, host);
  assert.equal(calls[0].token, token);
  assert.equal(calls[0].ip, ip);
  assert.ok(first.getPublicContext());
  first.stop();
  const files = readdirSync(options.dir, { recursive: true });
  assert.ok(files.length);
  for (const file of files) {
    const stat = statSync(join(options.dir, file));
    if (stat.isFile() && process.platform !== 'win32') assert.equal(stat.mode & 0o777, 0o600);
  }
  time = start + 19 * day;
  const next = setup();
  const old = next.getPublicContext();
  assert.ok(old);
  await next.refresh();
  assert.equal(calls.length, 1);
  time = start + 21 * day;
  await next.refresh();
  assert.equal(calls.length, 2);
  assert.notEqual(next.getPublicContext(), old);
  time = start + 31 * day;
  assert.ok(next.getPublicContext());
  next.stop();
  assert.ok(setup().getPublicContext());
});

test('una renovación fallida conserva el certificado válido y respeta la espera incluso tras reiniciar', openssl, async t => {
  const { options, pair, logs, token } = fixture(t);
  const initial = pair();
  const start = Date.parse(new X509Certificate(initial.cert).validFrom);
  let time = start + hour;
  let calls = 0;
  const setup = () => createPublicTls({ ...options, now: () => time, issue: async () => {
    if (++calls === 1) return initial;
    throw new Error('Error de prueba ' + token);
  } });
  const first = setup();
  await first.refresh();
  time = start + 21 * day;
  await first.refresh();
  assert.equal(calls, 2);
  assert.ok(first.getPublicContext());
  first.stop();
  time += 5 * hour;
  const restarted = setup();
  await restarted.refresh();
  assert.equal(calls, 2);
  assert.ok(restarted.getPublicContext());
  time += 2 * hour;
  await restarted.refresh();
  assert.equal(calls, 3);
  assert.ok(!logs.join('\n').includes(token));
  time = start + 31 * day;
  assert.equal(restarted.getPublicContext(), null);
  assert.equal(setup().getPublicContext(), null);
});

test('el gestor rechaza otros nombres, claves vacías y pares incompatibles', openssl, async t => {
  const { options, pair } = fixture(t);
  const other = pair(30, 'otro.example.org');
  const mismatch = { cert: pair().cert, key: other.key };
  let time = Date.now();
  const queue = [other, mismatch, { cert: mismatch.cert, key: '' }];
  const setup = () => createPublicTls({ ...options, now: () => time, issue: async () => queue.shift() });
  const manager = setup();
  for (let i = 0; i < 3; i++) {
    await manager.refresh();
    assert.equal(manager.getPublicContext(), null);
    time += day;
  }
  assert.equal(queue.length, 0);
  assert.equal(setup().getPublicContext(), null);
});

test('si falla el DNS no se solicita un certificado ni se registra el token', async t => {
  const { options, token, logs } = fixture(t);
  let issued = false;
  let attempted = false;
  const manager = createPublicTls({ ...options, port: 443,
    refreshDns: async () => { attempted = true; throw new Error('DNS ' + token); },
    issue: async () => { issued = true; }
  });
  assert.equal(manager.publicOrigin, 'https://' + host);
  await manager.refresh();
  assert.ok(attempted);
  assert.equal(issued, false);
  assert.equal(manager.getPublicContext(), null);
  assert.ok(!logs.join('\n').includes(token));
});

test('HTTPS directo exige un único subdominio, destino sin URL y puerto válido', t => {
  const { options } = fixture(t);
  for (const bad of [
    { host: 'otro.example.org' }, { host: 'a.b.freemyip.com' }, { host: '../ruta.freemyip.com' },
    { target: host }, { target: 'https://' + target }, { target: target + ':443' }, { target: '300.0.0.1' },
    { port: 0 }, { port: 8443.5 }, { port: 65536 }
  ]) assert.throws(() => createPublicTls({ ...options, ...bad }));
});

test('el archivo privado exige consentimiento ACME y no importa otras variables al proceso', async t => {
  const { directFromConfig } = await import('../src/public-tls.js');
  const { options, token } = fixture(t);
  const input = { dir: options.dir, env: {}, port: options.port, origin: 'https://panel.autovote.test:8443' };
  const path = join(input.dir, 'directo.env');
  assert.equal(directFromConfig(input), undefined);
  const settings = ['PUBLIC_HOST=' + host, 'PUBLIC_TARGET=' + target, 'PUBLIC_DNS_TOKEN=' + token, 'EXTRA_VAR_PRIVATE=1'];
  writeFileSync(path, settings.join('\n'));
  assert.throws(() => directFromConfig(input));
  writeFileSync(path, [...settings, 'ACME_AGREE_TOS=yes'].join('\n'));
  const tls = directFromConfig(input);
  assert.equal(tls.publicOrigin, 'https://' + host + ':8443');
  assert.throws(() => directFromConfig({ ...input, origin: tls.publicOrigin }));
  assert.throws(() => directFromConfig({ ...input, env: { ACME_AGREE_TOS: 'no' } }));
  assert.equal(process.env.EXTRA_VAR_PRIVATE, undefined);
  assert.equal(process.env.PUBLIC_DNS_TOKEN === token, false);
  assert.deepEqual(input.env, {});
});
