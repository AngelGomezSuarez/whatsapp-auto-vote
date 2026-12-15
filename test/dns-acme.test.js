import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { updateDns, refreshAddress, dnsChallenge, issueCertificate } from '../src/dns-acme.js';

const host = 'ejemplo.freemyip.com';
const config = { host, ip: '192.0.2.48', token: randomBytes(18).toString('hex'), target: 'nodo.example.org' };
const auth = { identifier: { value: host } };
const challenge = { type: 'dns-01' };
const value = randomBytes(32).toString('base64url');

test('el token DNS solo viaja en el cuerpo a la URL HTTPS fija, sin redirecciones', async () => {
  await updateDns(config, { myip: config.ip }, async (url, opts) => {
    assert.equal(url, 'https://freemyip.com/update');
    assert.equal(opts.redirect, 'error');
    const req = new Request(url, opts);
    assert.equal(req.method, 'POST');
    assert.match(req.headers.get('content-type'), /^application\/x-www-form-urlencoded/);
    assert.deepEqual(Object.fromEntries(await req.formData()), { domain: host, token: config.token, myip: config.ip });
    return new Response('OK\n');
  });
  for (const r of [new Response('OK', { status: 500 }), new Response('ERROR ' + config.token)]) {
    await assert.rejects(updateDns(config, {}, async () => r), e => !e.message.includes(config.token));
  }
});

test('la dirección publicada pertenece al nodo y una respuesta ambigua detiene la actualización', async () => {
  const calls = [];
  const update = async (_, args) => calls.push(args);
  const lookup = async target => {
    assert.equal(target, config.target);
    return [config.ip];
  };
  assert.equal(await refreshAddress({ ...config, first: true }, lookup, update), config.ip);
  assert.equal(await refreshAddress({ ...config, target: config.ip }, lookup, update), config.ip);
  for (const ips of [[], [config.ip, '192.0.2.29'], ['::1']]) {
    await assert.rejects(refreshAddress(config, async () => ips, update));
  }
  assert.deepEqual(calls, [{ myip: config.ip }, { aaaa_record: 'off' }, { myip: config.ip }]);
});

test('DNS-01 espera la propagación exacta, borra el TXT y restablece la dirección del nodo', async () => {
  const calls = [];
  const rows = [[], [['anterior']], [[value.slice(0, 9), value.slice(9)]]];
  const dns = dnsChallenge(config, {
    update: async (_, args) => calls.push(args),
    wait: async ms => calls.push(ms),
    lookup: async name => {
      assert.equal(name, '_acme-challenge.' + host);
      return rows.shift();
    }
  });
  assert.deepEqual(dns.challengePriority, ['dns-01']);
  await assert.rejects(dns.challengeCreateFn(auth, { type: 'http-01' }, value));
  await assert.rejects(dns.challengeCreateFn({ identifier: { value: 'otro.example.org' } }, challenge, value));
  await assert.rejects(dns.challengeCreateFn(auth, challenge, ''));
  await dns.challengeRemoveFn();
  assert.equal(calls.length, 0);
  await dns.challengeCreateFn(auth, challenge, value);
  await dns.challengeRemoveFn();
  assert.deepEqual(calls, [{ txt: value }, 65000, 10000, 10000, { txt: '' }, { myip: config.ip }]);
});

test('un TXT ausente impide finalizar el reto y la limpieza intenta recuperar el registro A', async () => {
  const calls = [];
  const dns = dnsChallenge(config, {
    update: async (_, args) => {
      calls.push(args);
      if (args.txt === '') throw new Error();
    },
    wait: async () => {},
    lookup: async () => { throw new Error(); }
  });
  await assert.rejects(dns.challengeCreateFn(auth, challenge, value));
  await assert.rejects(dns.challengeRemoveFn());
  assert.deepEqual(calls, [{ txt: value }, { txt: '' }, { myip: config.ip }]);
});

test('el CSR real incluye un solo nombre y reutiliza la cuenta al rotar la clave TLS, con CA simulada', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'wav-csr-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const acme = (await import('acme-client')).default;
  const accounts = [];
  class LocalClient {
    constructor(opts) {
      accounts.push(opts.accountKey);
      assert.equal(opts.directoryUrl, acme.directory.letsencrypt.production);
    }
    async auto(opts) {
      const { commonName, altNames } = acme.crypto.readCsrDomains(opts.csr);
      assert.equal(commonName, host);
      assert.deepEqual(altNames, [host]);
      assert.deepEqual(opts.challengePriority, ['dns-01']);
      return 'certificado simulado';
    }
  }
  const issue = () => issueCertificate({ ...config, dir }, { ...acme, Client: LocalClient });
  const a = await issue(), b = await issue();
  assert.equal(accounts.length, 2);
  assert.ok(accounts[0].equals(accounts[1]));
  assert.ok(!a.key.equals(b.key));
  if (process.platform !== 'win32') assert.equal(statSync(join(dir, 'account.key')).mode & 0o777, 0o600);
});
