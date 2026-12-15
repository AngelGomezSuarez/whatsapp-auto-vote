import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { constants } from 'node:crypto';

// Un único puerto de Enzonic. HTTP conserva /health, el resto del panel
// exige un socket TLS real. No se confía en cabeceras enviadas por el cliente.
export function createServer(app, tls, { publicOrigin, getPublicContext } = {}) {
  const limits = { maxHeaderSize: 8192, headersTimeout: 10000, requestTimeout: 15000, keepAliveTimeout: 5000 };
  const options = { ...limits, ...tls, minVersion: 'TLSv1.2', handshakeTimeout: 10000 };
  if (publicOrigin) {
    const url = new URL(publicOrigin);
    if (!tls || url.protocol !== 'https:' || url.origin !== publicOrigin || typeof getPublicContext !== 'function') {
      throw new Error('Configuración TLS pública incompleta.');
    }
    // Reanudar una sesión con un ticket omite SNICallback, incluso después
    // de retirar el certificado público. Reutilizamos las conexiones HTTP.
    options.secureOptions = (tls.secureOptions ?? 0) | constants.SSL_OP_NO_TICKET;
    options.keepAliveTimeout = 10000;
    // El escritorio conserva su certificado mientras se renueva el público.
    options.SNICallback = (name, done) => {
      if (name.toLowerCase() !== url.hostname) return done(null, null);
      let context;
      try { context = getPublicContext(); } catch { context = null; }
      if (!context) return done(new Error('Certificado público no disponible.'));
      done(null, context);
    };
  }
  const plain = http.createServer(limits, app);
  if (!tls) return plain;
  const secure = https.createServer(options, app);
  const listener = net.createServer(socket => {
    socket.on('error', () => socket.destroy());
    const initial = () => socket.destroy();
    socket.setTimeout(10000, initial);
    socket.once('data', chunk => {
      socket.setTimeout(0);
      socket.off('timeout', initial);
      socket.pause();
      socket.unshift(chunk);
      const server = chunk[0] === 22 ? secure : plain;
      server.emit('connection', socket);
      if (server === plain) socket.resume();
    });
  });
  for (const server of [plain, secure]) {
    server.setTimeout(120000);
    // Node inicia el seguimiento de plazos al recibir el evento listening.
    listener.once('listening', () => server.emit('listening'));
    listener.once('close', () => server.emit('close'));
  }
  listener.maxConnections = 80;
  return listener;
}
