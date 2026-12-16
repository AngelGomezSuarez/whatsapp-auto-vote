import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// Un solo documento estático. No usa cookies, sesión, almacén ni cliente de WhatsApp.
let cached;
function load() {
  const html = readFileSync(new URL('../dist/demo.html', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
  const hash = tag => {
    const body = html.split('<' + tag + '>')[1].split('</' + tag + '>')[0];
    return "'sha256-" + createHash('sha256').update(body).digest('base64') + "'";
  };
  // El origen opaco de sandbox impide compartir almacenamiento con el panel.
  // Los formularios se manejan en JavaScript y form-action bloquea el envío.
  const policy = [
    'sandbox allow-scripts allow-forms', "default-src 'none'", "connect-src 'none'",
    'script-src ' + hash('script'), 'style-src ' + hash('style'), 'img-src data:',
    "form-action 'none'", "frame-ancestors 'none'", "base-uri 'none'"
  ].join('; ');
  return { html: Buffer.from(html), policy };
}

export function serveDemo(req, res) {
  try { cached ??= load(); } catch {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('La demostración no está disponible.');
  }
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': cached.policy,
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cache-Control': 'no-store'
  });
  res.end(cached.html);
}
