import { fields, normalize, shouldVote, validate, validText } from '../vote-rules.mjs';

const groups = [
  { id: '10@g.us', name: 'Fútbol 7' },
  { id: '20@g.us', name: 'Liga del barrio' },
  { id: '30@g.us', name: 'Pádel del jueves' },
  { id: '40@g.us', name: 'Club de montaña' }
];

function sampleActivity(now) {
  const titles = ['Partido del sábado', 'Entrenamiento del jueves', 'Fútbol en el parque',
    'Partido de liga · Jornada 8', '¿Partido este viernes?', 'Entrenamiento de tarde', 'Fútbol del domingo'];
  return Array.from({ length: 27 }, (_, i) => {
    const row = { at: now - (i * 43 + 4) * 60_000, text: titles[i % titles.length],
      group: groups[i % 2].name, option: 'Sí', delayMs: 2500 };
    if (i === 4) return { ...row, tipo: 'unknown', detail: 'No llegó la respuesta del envío.' };
    if (i === 10) return { ...row, tipo: 'error', detail: 'Error al preparar el voto.' };
    const sendMs = 820 + i * 31;
    if (i === 1) return { ...row, tipo: 'sent', sendMs };
    const synced = { ...row, sendMs, syncMs: sendMs + 70 };
    if (i === 3) return { ...synced, tipo: 'sync' };
    const delivered = { ...synced, tipo: 'delivered', deliveryMs: sendMs + 530 };
    return i % 4 === 2 ? { ...delivered, tipo: 'read', readMs: sendMs + 8300 } : delivered;
  });
}

// El texto explica el descarte. Solo shouldVote decide si se programa un voto.
function explain(config, group, title, options) {
  if (!config.enabled) return 'La votación automática está desactivada.';
  if (!config.groups.includes(group)) return 'El grupo no está seleccionado.';
  if (!config.keywords.split(',').some(word => normalize(title).includes(normalize(word)))) {
    return 'La pregunta no contiene ninguna palabra clave.';
  }
  if (!options.some(option => normalize(option) === normalize(config.answer))) {
    return 'La respuesta elegida no figura entre las opciones.';
  }
  return 'Varias opciones coinciden con la respuesta elegida.';
}

// Cada instancia pertenece a una sola página. No hay transporte de red,
// persistencia, credenciales ni un cliente de WhatsApp detrás de esta interfaz.
export function createSimulation(onChange = () => {}) {
  let config, rows, started, disposed = false;
  const jobs = new Map();

  function cancel(pendingOnly = false) {
    for (const [row, timers] of jobs) {
      if (pendingOnly && row.tipo !== 'pending') continue;
      for (const timer of timers) clearTimeout(timer);
      jobs.delete(row);
      row.tipo = 'info';
      row.detail = 'Voto cancelado al cambiar la configuración.';
    }
  }

  function reset() {
    if (disposed) return;
    cancel();
    started = Date.now();
    config = validate({ enabled: true, groups: groups.slice(0, 2).map(group => group.id),
      keywords: 'Partido, fútbol, entrenamiento', answer: 'Sí', mode: 'match', delayMs: 2500 });
    rows = sampleActivity(started);
  }
  reset();

  function add(row) {
    rows.unshift(row);
    if (rows.length > 500) rows.pop();
  }

  function status() {
    const sent = rows.filter(row => row.sendMs != null);
    const stats = {
      sent: sent.length,
      delivered: sent.filter(row => row.deliveryMs != null || row.readMs != null).length,
      errors: rows.filter(row => row.tipo === 'error').length,
      unknown: rows.filter(row => row.tipo === 'unknown').length,
      avgSendMs: sent.length ? Math.round(sent.reduce((sum, row) => sum + row.sendMs, 0) / sent.length) : null
    };
    return structuredClone({ demo: true, state: 'conectado', uptime: Math.floor((Date.now() - started) / 1000),
      config, selected: config.groups.map(id => groups.find(group => group.id === id)), stats, activity: rows.slice(0, 100) });
  }

  function save(body, toggle) {
    if (toggle && !fields(body, ['enabled'])) throw new Error('Interruptor incorrecto.');
    const next = validate(toggle ? { ...config, enabled: body.enabled } : body);
    if (!toggle && next.enabled !== config.enabled) throw new Error('Usa el interruptor para activar o pausar la votación.');
    if (next.groups.some(id => !groups.some(group => group.id === id))) throw new Error('Elige un grupo de la demo.');
    cancel(true);
    config = structuredClone(next);
    add({ at: Date.now(), tipo: 'info',
      text: toggle ? (config.enabled ? 'Votación activada' : 'Votación desactivada') : 'Reglas actualizadas' });
    return { config: structuredClone(config) };
  }

  function simulate(body) {
    const { group, title, options } = body ?? {};
    const target = groups.find(item => item.id === group);
    if (!fields(body, ['group', 'title', 'options']) || !target || !validText(title, 160) ||
        !Array.isArray(options) || options.length < 2 || options.length > 12 ||
        !options.every(option => validText(option, 100)) || options.length !== new Set(options).size) {
      throw new Error('Indica grupo, título y entre 2 y 12 opciones distintas.');
    }
    const now = Date.now();
    const vote = shouldVote({
      config, now, since: started,
      info: { chat: group, id: 'demo-' + now, sender: '31@lid', timestamp: Math.ceil(now / 1000),
        isFromMe: false, isGroup: true },
      message: { pollCreationMessageV3: { name: title, options } }
    });
    const row = { at: now, text: title.trim(), group: target.name };
    if (!vote) {
      const detail = explain(config, group, title, options);
      add({ ...row, tipo: 'info', detail });
      return { ok: true, message: 'Sin voto. ' + detail };
    }
    if (jobs.size >= 32) throw new Error('Espera a que terminen las simulaciones en curso.');
    Object.assign(row, { tipo: 'pending', option: vote.option, delayMs: config.delayMs });
    add(row);
    // Todos los tiempos son ficticios y se miden desde el final del retraso.
    const steps = [['sent', 'sendMs', 350], ['sync', 'syncMs', 800],
      ['delivered', 'deliveryMs', 1950], ['read', 'readMs', 5850]];
    const timers = steps.map(([tipo, field, ms]) => setTimeout(() => {
      Object.assign(row, { tipo, [field]: ms });
      if (tipo === 'read') jobs.delete(row);
      onChange();
    }, row.delayMs + ms));
    jobs.set(row, timers);
    return { ok: true, message: 'Voto simulado en espera · «' + vote.option + '»' };
  }

  async function api(path, body) {
    if (disposed) throw new Error('La demo ha terminado.');
    switch (path) {
      case 'status': return status();
      case 'groups': return structuredClone(groups);
      case 'config': return save(body, false);
      case 'enabled': return save(body, true);
      case 'simulate': return simulate(body);
      default: throw new Error('Acción no disponible en la demo.');
    }
  }

  return { api, reset, dispose() { disposed = true; cancel(); } };
}
