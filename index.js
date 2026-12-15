import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { Store } from './src/store.js';
import { Engine } from './src/engine.js';
import { Demo } from './src/demo.js';
import { WhatsApp } from './src/whatsapp.js';
import { createApp } from './src/web.js';
import { createServer } from './src/server.js';
import { directFromConfig } from './src/public-tls.js';

process.umask(0o077);
async function main() {
  const demo = process.argv.includes('--demo');
  if (!demo && fs.existsSync('.env')) process.loadEnvFile();
  const env = process.env;
  const port = Number(env.SERVER_PORT || env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error();
  const dir = path.resolve(env.DATA_DIR || 'data');
  const origin = demo ? undefined : env.PANEL_ORIGIN || undefined;
  if (!demo && env.SERVER_PORT && !origin) {
    console.error('Configura PANEL_ORIGIN y los certificados TLS antes de arrancar en Enzonic.');
    throw new Error();
  }
  const tls = !origin ? null : env.TLS_PFX_FILE ? {
    pfx: fs.readFileSync(env.TLS_PFX_FILE), passphrase: env.TLS_PFX_PASSWORD || ''
  } : {
    cert: fs.readFileSync(env.TLS_CERT_FILE || path.join(dir, 'panel.crt')),
    key: fs.readFileSync(env.TLS_KEY_FILE || path.join(dir, 'panel.key'))
  };
  let passwordHash;
  if (!demo) {
    const publicPath = path.resolve('public');
    if (dir === path.parse(dir).root || dir === process.cwd() || dir === publicPath ||
        dir.startsWith(publicPath + path.sep)) throw new Error();
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, 'admin.hash');
    passwordHash = env.ADMIN_PASSWORD_HASH || (fs.existsSync(file) && fs.readFileSync(file, 'utf8'));
    if (!passwordHash) {
      console.error('Configura la contraseña con npm run password antes de iniciar.');
      throw new Error();
    }
  }
  let direct;
  if (!demo && origin) {
    try {
      direct = directFromConfig({ dir, port, origin, env });
    } catch {
      console.error('HTTPS directo desactivado. Revisa dominios, permisos y ACME_AGREE_TOS.');
    }
  }
  const store = new Store(demo ? null : dir);
  const wa = demo ? new Demo(store) : new WhatsApp({ store: path.join(dir, 'whatsmeow-session.db') });
  const engine = new Engine(wa, store);
  const app = createApp({ wa, engine, store, demo, passwordHash, origin, publicOrigin: direct?.publicOrigin });
  const server = createServer(app, tls, direct);
  server.listen(port, origin ? '0.0.0.0' : '127.0.0.1');
  await once(server, 'listening');
  direct?.start();
  console.log('WhatsApp Auto Vote · ' + (demo ? 'Demo local' : 'Panel privado') + ' · puerto ' + port);
  const prune = setInterval(() => engine.safe(() => store.prune()), 86400_000);
  prune.unref();
  let ending = false;
  async function stop() {
    if (ending) return;
    ending = true;
    direct?.stop();
    engine.close();
    server.close();
    clearInterval(prune);
    setTimeout(() => process.exit(1), 8000).unref();
    await wa.close();
    store.close();
    process.exit(0);
  }
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  await wa.start();
}

main().catch(() => {
  console.error('No se pudo iniciar. Comprueba puerto, credenciales, TLS y permisos de datos.');
  process.exit(1);
});
