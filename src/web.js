import { serveDemo } from './demo-page.js';
import express from 'express';
import { fileURLToPath } from 'node:url';
import { createAuth } from './auth.js';
import { validate, validText, fields, groupId, shouldVote } from '../vote-rules.mjs';

const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const deny = (res, status, error) => res.status(status).json({ error });
const route = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

export function createApp({ wa, engine, store, demo = false, passwordHash, origin, publicOrigin }) {
  const app = express();
  const remote = !!origin;
  const auth = demo ? null : createAuth({ passwordHash, secure: remote });
  const expected = remote && new URL(origin);
  const secondary = publicOrigin && new URL(publicOrigin);
  if (remote && (expected.origin !== origin || expected.protocol !== 'https:' || demo)) {
    throw new Error('Origen HTTPS no válido.');
  }
  if (secondary && (!remote || secondary.origin !== publicOrigin || secondary.protocol !== 'https:' ||
      secondary.hostname === expected.hostname)) {
    throw new Error('El segundo origen requiere otro nombre de servidor HTTPS.');
  }
  app.disable('x-powered-by');
  app.disable('etag');
  app.set('query parser', false);
  app.use((req, res, next) => {
    res.set({
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'X-Frame-Options': 'DENY',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
    });
    next();
  });
  app.use((req, res, next) => {
    // El monitor externo consulta /health por HTTP sin pasar por el panel.
    if (req.path === '/health' && ['GET', 'HEAD'].includes(req.method) &&
        (!secondary || !req.socket.encrypted)) return next();
    const host = req.get('host') ?? '';
    const target = secondary && host === secondary.host ? secondary : expected;
    const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) &&
      /^(localhost|127\.0\.0\.1|\[::1\])(:[0-9]{1,5})?$/.test(host);
    if (remote ? (!req.socket.encrypted || host !== target.host || req.headersDistinct.host?.length !== 1 ||
        (secondary && req.socket.servername !== target.hostname)) : !local) {
      return deny(res, 403, 'Acceso privado. Usa la dirección HTTPS del panel.');
    }
    const source = req.get('origin');
    const site = req.get('sec-fetch-site');
    const navigation = ['GET', 'HEAD'].includes(req.method) && (!secondary || ['/', '/index.html', '/demo', '/demo/'].includes(req.path));
    if (((source !== undefined || (secondary && req.method === 'POST')) &&
        source !== (remote ? target.origin : 'http://' + host)) ||
        (site && !['same-origin', 'none'].includes(site) && !navigation)) return deny(res, 403, 'Origen no permitido.');
    next();
  });
  app.get('/demo', serveDemo);
  app.get('/health', (_req, res) => res.status(engine.failed ? 503 : 200).json({
    ok: !engine.failed, wa: wa.state
  }));
  app.use('/api', (req, res, next) => {
    if (req.method === 'POST' && (!req.is('application/json') ||
        req.get('x-requested-with') !== 'WhatsAppAutoVote')) return deny(res, 403, 'Petición no admitida.');
    next();
  }, express.json({ limit: '12kb', inflate: false }));
  app.get('/api/session', (req, res) => res.json({ demo, authenticated: demo || auth.authenticated(req) }));
  if (!demo) {
    app.post('/api/login', route(auth.login));
    app.use('/api', auth.requireAuth);
    app.post('/api/logout', auth.logout);
  }
  app.get('/api/status', (_req, res) => {
    if (engine.failed) return deny(res, 503, 'Votación suspendida por error de almacenamiento.');
    res.json({ demo, state: wa.state, uptime: Math.floor(process.uptime()),
      config: store.config, selected: store.selected, ...store.report() });
  });

  let groupsPending;
  async function loadGroups() {
    if (!groupsPending) groupsPending = wa.groups().finally(() => { groupsPending = null; });
    return groupsPending;
  }
  app.get('/api/groups', route(async (req, res) => {
    const groups = await loadGroups();
    if (!active(req, res)) return deny(res, 401, 'Vuelve a iniciar sesión.');
    res.json(groups);
  }));

  const active = (req, res) => !res.destroyed && (demo || auth.authenticated(req));
  const save = toggle => route(async (req, res) => {
    if (engine.failed) return deny(res, 503, 'Votación suspendida.');
    const previous = store.config;
    if (toggle && !fields(req.body, ['enabled'])) return deny(res, 400, 'Interruptor incorrecto.');
    const config = validate(toggle ? { ...previous, enabled: req.body.enabled } : req.body);
    if (!toggle && config.enabled !== previous.enabled) {
      return deny(res, 409, 'El interruptor cambió. Actualiza el panel antes de guardar.');
    }
    const deadline = Date.now() + 12000;
    let selected = store.selected;
    if (!toggle || config.enabled) {
      const current = config.groups.length ? await loadGroups() : [];
      selected = config.groups.map(id => current.find(g => g.id === id));

    }
    if (!active(req, res)) return deny(res, 401, 'Vuelve a iniciar sesión.');
    if (selected.some(g => !g)) return deny(res, 400, 'Revisa los grupos de la cuenta vinculada.');
    if (Date.now() > deadline) return deny(res, 503, 'No se pudieron validar los grupos a tiempo.');
    if (store.config !== previous) return deny(res, 409, 'La configuración cambió. Vuelve a intentarlo.');
    engine.invalidate();
    engine.safe(() => store.save(config, selected));
    if (engine.failed) return deny(res, 503, 'No se pudo guardar la configuración.');
    engine.record('info', toggle ? (config.enabled ? 'Votación activada' : 'Votación desactivada') : 'Reglas actualizadas');
    res.json({ config });
  });
  app.post('/api/enabled', save(true));
  app.post('/api/config', save(false));

  if (demo) {
    app.post('/api/simulate', route(async (req, res) => {
      const { group, title, options } = req.body ?? {};
      if (!fields(req.body, ['group', 'title', 'options']) || !groupId(group) ||
          !(await loadGroups()).some(g => g.id === group) || !validText(title, 160) ||
          !Array.isArray(options) || options.length < 2 || options.length > 12 ||
          !options.every(o => validText(o, 100)) || options.length !== new Set(options).size) {
        return deny(res, 400, 'Indica grupo, título y entre 2 y 12 opciones distintas.');
      }
      const event = wa.event(req.body);
      const match = shouldVote({ ...event, since: engine.since, config: store.config });
      if (match) wa.emit('message', event);
      else engine.record('info', 'Simulación sin coincidencia');
      res.json({ ok: true, message: match ? 'Encuesta simulada. Consulta la actividad.' : 'La encuesta no cumple las reglas activas.' });
    }));
  } else {
    app.post('/api/pair', route(async (req, res) => {
      if (!fields(req.body, ['phone']) || typeof req.body.phone !== 'string' ||
          !/^\+?[1-9]\d{6,14}$/.test(req.body.phone)) return deny(res, 400, 'Número internacional no válido.');
      const code = await wa.pair(req.body.phone);
      if (!active(req, res)) return deny(res, 401, 'Vuelve a iniciar sesión.');
      res.json({ code, expiresIn: 60 });
    }));
    app.post('/api/reconnect', route(async (req, res) => {
      if (!fields(req.body, [])) return deny(res, 400, 'Petición incorrecta.');
      await wa.reconnect();
      res.json({ ok: true });
    }));
  }
  app.use('/api', (_req, res) => deny(res, 404, 'Ruta no disponible.'));
  const assets = ['/', '/index.html', '/style.css', '/app.js', '/panel.js', '/activity.js', '/icons.svg', '/mark.svg'];
  app.get(assets, express.static(publicDir, { dotfiles: 'deny', etag: false, lastModified: false, redirect: false }));
  app.use((_req, res) => res.sendStatus(404));
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed' || err.type === 'request.aborted') return deny(res, 400, 'JSON incorrecto.');
    if (err.type || err.body) return deny(res, 400, 'Cuerpo no admitido.');
    if ([400, 409, 429, 503].includes(err.status)) return deny(res, err.status, err.message);
    deny(res, 500, 'No se pudo completar la operación.');
  });
  return app;
}
