// Arranque del paquete de actualización en paralelo para instalaciones wav3.
// El archivo se distribuye junto a wav32/, en el mismo nivel que wav3.js.
import { chmodSync, existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createSecureContext } from 'node:tls';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
process.umask(0o077);
const port = Number(process.env.SERVER_PORT || process.env.PORT);
const pfx = 'wav3/private/panel.pfx';
const hash = 'wav3/private/admin.hash';
if (![pfx, hash, 'wav3.js', 'data/whatsmeow-session.db'].every(existsSync) ||
    !Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('Esta actualización requiere la instalación previa de wav3 y su sesión.');
}

let ready = false;
try {
  createSecureContext({ pfx: readFileSync(pfx), passphrase: '' });
  if (existsSync('data/directo.env')) chmodSync('data/directo.env', 0o600);
  if (!existsSync('wav32/node_modules/.package-lock.json')) {
    console.log('Preparando WhatsApp Auto Vote en una carpeta independiente.');
    execFileSync('npm', ['ci', '--omit=dev', '--include=optional', '--ignore-scripts', '--no-fund', '--no-audit'], {
      cwd: resolve('wav32'), timeout: 110000, stdio: 'ignore',
      env: { ...process.env, ADMIN_PASSWORD_HASH: '', TLS_PFX_PASSWORD: '' }
    });
  }
  for (const file of ['index.js', 'vote-rules.mjs', 'public/index.html', 'public/panel.js', 'src/public-tls.js', 'dist/demo.html']) {
    if (!existsSync(resolve('wav32', file))) throw new Error();
  }
  await import('./wav32/src/web.js');
  await import('./wav32/src/whatsapp.js');
  await import('./wav32/src/engine.js');
  await import('./wav32/src/public-tls.js');
  ready = true;
} catch {
  console.error('Preparación incompleta. Se conserva el arranque anterior.');
}

if (!ready) {
  if (existsSync('wav31.js')) await import('./wav31.js');
  else await import('./wav3.js');
} else {
  process.env.DATA_DIR = resolve('data');
  process.env.PANEL_ORIGIN = new URL('https://panel.autovote.test:' + port).origin;
  process.env.TLS_PFX_FILE = resolve(pfx);
  process.env.ADMIN_PASSWORD_HASH = readFileSync(hash, 'utf8').trim();
  await import('./wav32/index.js');
}
