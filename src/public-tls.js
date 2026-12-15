import { X509Certificate, createPrivateKey } from 'node:crypto';
import { createSecureContext } from 'node:tls';
import { isIPv4 } from 'node:net';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { issueCertificate, refreshAddress } from './dns-acme.js';

const hour = 3600_000;
const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function read(file) {
  try { return readFileSync(file, 'utf8'); }
  catch (err) {
    if (err.code !== 'ENOENT') throw err;
    return '';
  }
}

function save(file, value) {
  writeFileSync(file + '.new', value, { mode: 0o600, flush: true });
  renameSync(file + '.new', file);
}

function certificate({ key, cert }, host, now) {
  const leaf = new X509Certificate(cert);
  const from = Date.parse(leaf.validFrom);
  const to = Date.parse(leaf.validTo);
  if (!key || !leaf.checkPrivateKey(createPrivateKey(key)) || !(from <= now && now < to) ||
      !leaf.checkHost(host, { subject: 'never', wildcards: false })) {
    throw new Error('Certificado no válido para el panel.');
  }
  const context = createSecureContext({ key, cert, minVersion: 'TLSv1.2' });
  return { context, to, renew: to - (to - from) / 3 };
}

// En servidores compartidos el archivo privado evita pasar el token al
// entorno de procesos hijos, como el cliente nativo de WhatsApp.
export function directFromConfig({ dir, port, origin, env }) {
  const file = parseEnv(read(join(dir, 'directo.env')));
  const host = env.PUBLIC_HOST || file.PUBLIC_HOST;
  if (!host) return;
  if (!origin || new URL(origin).hostname === host ||
      (env.ACME_AGREE_TOS || file.ACME_AGREE_TOS) !== 'yes') throw new Error('Revisa la configuración HTTPS.');
  return createPublicTls({
    dir, port, host, target: env.PUBLIC_TARGET || file.PUBLIC_TARGET,
    tokenFile: env.PUBLIC_DNS_TOKEN_FILE, privateToken: file.PUBLIC_DNS_TOKEN
  });
}

// Funciona al margen de WhatsApp. Ningún fallo de DNS o de la CA debe
// sustituir un par válido, abrir el panel por HTTP ni reiniciar el bot.
export function createPublicTls({
  dir, port, host, target, tokenFile, privateToken, now = Date.now, log = console.log,
  refreshDns = refreshAddress, issue = issueCertificate
}) {
  const parts = host?.split('.');
  if (parts?.length !== 3 || !label.test(parts[0]) || !host.endsWith('.freemyip.com') ||
      !target || target.length > 253 || !target.includes('.') || !target.split('.').every(s => label.test(s)) ||
      host === target || (!isIPv4(target) && /^[\d.]+$/.test(target)) ||
      !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Configuración DNS no válida.');

  const publicOrigin = new URL('https://' + host + ':' + port).origin;
  const folder = join(dir, 'acme', host);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const bundle = join(folder, 'panel.json');
  const attempt = join(folder, 'attempt');
  let active, timer, pending, first = true;
  try {
    const saved = read(bundle);
    if (saved) active = certificate(JSON.parse(saved), host, now());
  } catch {
    log('HTTPS directo · certificado guardado caducado o no válido.');
  }

  async function check() {
    const due = !active || now() >= active.renew;
    const token = tokenFile ? read(tokenFile).trim() : privateToken || read(join(dir, 'dns.token')).trim();
    if (token === 'REEMPLAZAR' || !/^[\w.-]{8,256}$/.test(token)) throw new Error('Token DNS inválido.');
    const ip = await refreshDns({ host, target, token, first });
    first = false;
    if (!due) return;
    const previous = Number(read(attempt));
    if (previous && now() >= previous && now() - previous < 6 * hour) return;
    // Persiste entre reinicios para no agotar el límite de emisiones de la CA.
    save(attempt, String(now()));
    const { cert, key } = await issue({ host, ip, token, dir: folder, log });
    const data = { cert: cert.toString(), key: key.toString() };
    const next = certificate(data, host, now());
    if (active && next.to <= active.to) throw new Error('El nuevo certificado no amplía la vigencia.');
    save(bundle, JSON.stringify(data));
    active = next;
    log('HTTPS directo · certificado instalado.');
  }

  function refresh() {
    pending ??= check().catch(() => {
      log('HTTPS directo · revisión fallida. Comprueba los permisos, el token DNS y la conexión.');
    }).finally(() => { pending = undefined; });
    return pending;
  }
  return {
    publicOrigin, refresh,
    getPublicContext: () => active && now() < active.to ? active.context : null,
    start() {
      if (timer) return;
      timer = setInterval(refresh, hour);
      timer.unref();
      void refresh();
    },
    stop() {
      clearInterval(timer);
      timer = undefined;
    }
  };
}
