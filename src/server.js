import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

// Un único puerto de Enzonic. HTTP conserva /health, el resto del panel
// exige un socket TLS real. No se confía en cabeceras enviadas por el cliente.
export function createServer(app, tls) {
  const limits = { maxHeaderSize: 8192, headersTimeout: 10000, requestTimeout: 15000, keepAliveTimeout: 5000 };
  const plain = http.createServer(limits, app);
  if (!tls) return plain;
  const secure = https.createServer({ ...limits, ...tls, minVersion: 'TLSv1.2', handshakeTimeout: 10000 }, app);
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
