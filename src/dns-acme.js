import { resolve4, resolveTxt } from 'node:dns/promises';
import { isIPv4 } from 'node:net';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

// FreeMyIP asigna un TXT compartido a todos los subdominios de este nombre.
// Usa un token dedicado. El token nunca forma parte de la URL ni de un log.
export async function updateDns({ host, token }, fields, send = fetch) {
  const result = await send('https://freemyip.com/update', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    body: new URLSearchParams({ domain: host, token, ...fields })
  });
  if (!result.ok || (await result.text()).trim() !== 'OK') throw new Error('Actualización DNS rechazada.');
}

async function retryUpdate(config, fields) {
  try { await updateDns(config, fields); }
  catch { await sleep(5000); await updateDns(config, fields); }
}

export async function refreshAddress(config, lookup = resolve4, update = retryUpdate) {
  const { target } = config;
  const ips = isIPv4(target) ? [target] : [...new Set(await lookup(target))];
  if (ips.length !== 1 || !isIPv4(ips[0])) throw new Error('Se necesita una IPv4 de destino inequívoca.');
  const ip = ips[0];
  await update(config, { myip: ip });
  // El navegador que reservó el nombre pudo dejar una IPv6 ajena al nodo.
  if (config.first) await update(config, { aaaa_record: 'off' });
  return ip;
}

async function waitForTxt(name, value, lookup = resolveTxt, wait = sleep) {
  // Se deja pasar el TTL del registro anterior antes de pedir la validación.
  await wait(65000);
  for (let i = 0; i < 10; i++) {
    const rows = await lookup(name).catch(() => []);
    if (rows.some(parts => parts.join('') === value)) return;
    await wait(10000);
  }
  throw new Error('No se pudo confirmar la propagación DNS.');
}

export function dnsChallenge(config, { update = retryUpdate, lookup, wait } = {}) {
  let touched = false;
  return {
    challengePriority: ['dns-01'],
    // Verificación local con espera de propagación. La CA verifica por su cuenta.
    skipChallengeVerification: true,
    async challengeCreateFn(auth, challenge, value) {
      if (challenge.type !== 'dns-01' || auth.identifier.value !== config.host ||
          !/^[\w-]{43}$/.test(value)) throw new Error('Reto DNS no válido.');
      touched = true;
      await update(config, { txt: value });
      await waitForTxt('_acme-challenge.' + config.host, value, lookup, wait);
    },
    async challengeRemoveFn() {
      if (!touched) return;
      try {
        try { await update(config, { txt: '' }); }
        finally { await update(config, { myip: config.ip }); }
      } catch {
        // acme-client omite los fallos de limpieza al entregar el certificado.
        config.log?.('HTTPS directo · comprueba la limpieza del TXT y la dirección DNS.');
        throw new Error('Limpieza DNS incompleta.');
      }
    }
  };
}

export async function issueCertificate(config, library) {
  // Se carga solo al emitir o renovar. Una cuenta por nombre de panel.
  const acme = library ?? (await import('acme-client')).default;
  const file = join(config.dir, 'account.key');
  let accountKey;
  try { accountKey = readFileSync(file); }
  catch (err) {
    if (err.code !== 'ENOENT') throw err;
    accountKey = await acme.crypto.createPrivateEcdsaKey();
    writeFileSync(file, accountKey, { mode: 0o600, flag: 'wx', flush: true });
  }
  acme.axios.defaults.timeout = 20000;
  const client = new acme.Client({
    directoryUrl: acme.directory.letsencrypt.production, accountKey
  });
  const [key, csr] = await acme.crypto.createCsr({ commonName: config.host },
    await acme.crypto.createPrivateEcdsaKey());
  const cert = await client.auto({ csr, termsOfServiceAgreed: true, ...dnsChallenge(config) });
  return { key, cert };
}
