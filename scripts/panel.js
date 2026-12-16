// Cliente opcional para el equipo del administrador. Solo usa el certificado
// público y habla con la API de una única instalación de WhatsApp Auto Vote.
import { serveDemo } from '../src/demo-page.js';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import { X509Certificate, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const servername = 'panel.autovote.test';
const files = new Map(['index.html', 'style.css', 'app.js', 'panel.js', 'activity.js', 'icons.svg', 'mark.svg']
  .map(name => ['/' + name, readFileSync(new URL('../public/' + name, import.meta.url))]));
const mime = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' };
const api = new Set(['GET /api/session', 'GET /api/status', 'GET /api/groups',
  'POST /api/login', 'POST /api/logout', 'POST /api/enabled', 'POST /api/config',
  'POST /api/pair', 'POST /api/reconnect']);
const sessionCookie = '; Path=/api; HttpOnly; SameSite=Strict';
const minute = 60_000;

async function json(stream, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) throw new Error('Tamaño excedido');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export function createPanel(target, certificate) {
  const match = /^([a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?):([1-9]\d{0,4})$/i.exec(target);
  if (!match || Number(match[2]) > 65535) throw new Error('Indica HOST:PUERTO.');
  const [, hostname, port] = match;
  const host = port === '443' ? servername : servername + ':' + port;
  const cert = new X509Certificate(certificate);
  const remote = {
    hostname, port, servername, agent: false, ca: cert.toString(), rejectUnauthorized: true,
    checkServerIdentity(name, peer) {
      if (peer.fingerprint256 !== cert.fingerprint256) return new Error('Certificado distinto al esperado.');
      return tls.checkServerIdentity(name, peer);
    }
  };
  const sessions = new Map();

  const server = http.createServer({ maxHeaderSize: 8192, requestTimeout: 15000 }, async (req, res) => {
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    function reject(status) {
      res.writeHead(status, { Connection: 'close' });
      res.end(JSON.stringify({ error: status === 502 ? 'Comprueba la conexión y el certificado del servidor.'
        : status === 401 ? 'Vuelve a iniciar sesión.' : 'Petición no admitida.' }));
    }

    const { method, url, headers } = req;
    const local = '127.0.0.1:' + req.socket.localPort;
    const navigation = method === 'GET' && ['/', '/demo', '/demo/'].includes(url);
    if (req.socket.remoteAddress !== '127.0.0.1' || headers.host !== local ||
        ((headers.origin !== undefined || method === 'POST') && headers.origin !== 'http://' + local) ||
        (!navigation && headers['sec-fetch-site'] && !['same-origin', 'none'].includes(headers['sec-fetch-site']))) return reject(403);
    if (method === 'GET' && (url === '/demo' || url === '/demo/')) return serveDemo(req, res);
    const file = url === '/' ? '/index.html' : url;
    if (method === 'GET' && files.has(file)) {
      res.setHeader('Content-Type', mime[file.split('.').at(-1)] + '; charset=utf-8');
      return res.end(files.get(file));
    }
    if (!api.has(method + ' ' + url)) return reject(404);
    if (headers['x-requested-with'] !== 'WhatsAppAutoVote') return reject(403);
    const outgoing = { Host: host, Origin: 'https://' + host, 'X-Requested-With': 'WhatsAppAutoVote' };
    let body;
    if (method === 'POST') {
      if (headers['content-type'] !== 'application/json' || headers['content-encoding']) return reject(415);
      try { body = JSON.stringify(await json(req, 12288)); } catch { return reject(400); }
      outgoing['Content-Type'] = 'application/json';
    }

    const now = Date.now();
    const poll = headers['x-panel-poll'] === '1';
    if (poll) outgoing['X-Panel-Poll'] = '1';
    for (const [id, session] of sessions) {
      if (now >= session.until || now - session.last >= 30 * minute) sessions.delete(id);
    }
    const key = /(?:^|;\s*)wav-desktop=([\w-]{43})(?:;|$)/.exec(headers.cookie || '')?.[1];
    const current = sessions.get(key);
    const login = url === '/api/login';
    const logout = url === '/api/logout';
    if (current) {
      outgoing.Cookie = current.cookie;
      if (!poll) current.last = now;
    } else if (url === '/api/session') {
      return res.end('{"demo":false,"authenticated":false}');
    } else if (!login) return reject(401);
    if (logout) {
      sessions.delete(key);
      res.setHeader('Set-Cookie', 'wav-desktop=; Max-Age=0' + sessionCookie);
    }

    try {
      const response = await new Promise((resolve, fail) => {
        const request = https.request({ ...remote, method, path: url, headers: outgoing,
          signal: AbortSignal.timeout(60000) }, resolve);
        request.on('error', fail);
        res.once('close', () => request.destroy());
        request.end(body);
      });
      const status = response.statusCode;
      if ((status !== 200 && status < 400) || !response.headers['content-type']?.startsWith('application/json')) {
        response.destroy();
        return reject(502);
      }
      const result = await json(response, 2 * 1024 * 1024);
      if (login && status === 200) {
        const raw = response.headers['set-cookie']?.[0] ?? '';
        const token = /^__Host-wav=[\w-]{43}(?=;)/.exec(raw)?.[0];
        if (!token || !/;\s*Secure(?:;|$)/i.test(raw) || !result.ok) return reject(502);
        sessions.delete(key);
        if (sessions.size >= 8) sessions.delete(sessions.keys().next().value);
        const id = randomBytes(32).toString('base64url');
        sessions.set(id, { cookie: token, last: now, until: now + 480 * minute });
        res.setHeader('Set-Cookie', 'wav-desktop=' + id + sessionCookie);
      } else if (!login && !logout && !sessions.has(key)) return reject(401);
      if ((!login && status === 401) || (url === '/api/session' && !result.authenticated)) sessions.delete(key);
      res.writeHead(status);
      res.end(JSON.stringify(result));
    } catch { if (!res.destroyed) reject(502); }
  });
  server.maxConnections = 32;
  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const panel = createPanel(process.argv[2], readFileSync('data/panel.crt'));
    panel.on('error', () => { console.error('No se pudo abrir el puerto local.'); process.exitCode = 1; });
    panel.listen(3099, '127.0.0.1', () => console.log('Abre http://127.0.0.1:3099 en este equipo.'));
  } catch {
    console.error('Usa node scripts/panel.js HOST:PUERTO y comprueba data/panel.crt.');
    process.exitCode = 1;
  }
}
