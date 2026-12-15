import { EventEmitter, once } from 'node:events';
import { groupId } from '../vote-rules.mjs';

const terminal = {
  logged_out: 'La sesión se ha cerrado. Vuelve a vincular el dispositivo.',
  temporary_ban: 'WhatsApp ha suspendido temporalmente el acceso. Espera a que termine la suspensión.',
  stream_replaced: 'Otra conexión usa esta sesión. Comprueba que solo haya una instancia.',
  client_outdated: 'WhatsApp exige actualizar la librería.',
  connect_failure: 'WhatsApp rechazó la conexión. Revisa la cuenta antes de reconectar.'
};

function failure(status, message) {
  return Object.assign(new Error(message), { status });
}

function account(jid) {
  if (typeof jid !== 'string') return null;
  const parsed = /^(\d{1,24})(?:\.\d{1,3})?(?::\d{1,5})?@(s\.whatsapp\.net|lid)$/.exec(jid);
  return parsed ? `${parsed[1]}@${parsed[2]}` : null;
}

function groupList(raw) {
  const groups = new Map();
  for (const g of Object.values(raw ?? {})) {
    const jid = g?.jid ?? g?.JID ?? g?.id;
    const id = typeof jid === 'string' ? jid : `${jid?.user}@${jid?.server}`;
    if (!groupId(id)) continue;
    const name = g.name ?? g.Name ?? g.groupName;
    groups.set(id, { id, name: typeof name === 'string' && name.trim() ? name.trim() : 'Grupo' });
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

export class WhatsApp extends EventEmitter {
  #store;
  #factory;
  #client = null;
  #own = null;
  #state = 'desconectado';
  #closed = false;
  #paused = false;
  #opening;
  #draining;
  #timer;
  #failures = 0;
  #pairing;
  #nextCodeAt = 0;

  constructor({ store, createClient }) {
    super();
    this.#store = store;
    this.#factory = createClient;
  }

  get state() { return this.#state; }
  get client() { return this.#client; }

  isOwn(sender) {
    return this.#own !== null && this.#own === account(sender);
  }

  // Consultar solo para recibos de votos ya identificados. BuildMessageKey
  // compara localmente el teléfono y el LID propios sin leer la base desde JS.
  async classifySender(chat, sender, id) {
    const client = this.#client;
    const normalized = account(sender);
    if (!client || !normalized || !groupId(chat) ||
        typeof id !== 'string' || !id || id.length > 256) return 'unknown';
    if (this.isOwn(sender)) return 'own';
    try {
      const key = await client.buildMessageKey(chat, sender, id);
      if (client !== this.#client || key?.remoteJID !== chat || key.ID !== id) return 'unknown';
      if (key.fromMe === true) return 'own';
      if (key.fromMe === false && key.participant === normalized) return 'other';
    } catch { /* No hay evidencia suficiente para clasificar el recibo. */ }
    return 'unknown';
  }

  #set(state) {
    if (this.#state === state) return;
    this.#state = state;
    this.emit('state', state);
  }

  #release(exited = false) {
    clearTimeout(this.#timer);
    this.#pairing?.abort();
    this.#opening = null;
    this.#own = null;
    const client = this.#client;
    this.#client = null; // Ignorar incluso un exit emitido durante close().
    if (!client || exited) return;
    // close() envía SIGTERM y programa SIGKILL a los 5 s. Antes de abrir otra
    // sesión en la misma base, esperar la salida o agotar ese margen.
    const signal = AbortSignal.timeout(5_500);
    this.#draining = once(client, 'exit', { signal }).catch(() => {});
    try { client.close(); } catch { /* Proceso ya terminado. */ }
  }

  #retry(exited = false) {
    this.#release(exited);
    this.#set('error');
    this.emit('warning', 'Se perdió la conexión con WhatsApp. Se volverá a intentar.');
    // El proceso Go dispone de 5 s para terminar antes del primer reintento.
    const delay = Math.min(120_000, 6_000 * 2 ** Math.min(this.#failures++, 5));
    this.#timer = setTimeout(() => this.start(), delay);
    this.#timer.unref();
  }

  #watch(client) {
    // Whatsmeow se reconecta por sí mismo. Solo intervenir si no se recupera.
    clearTimeout(this.#timer);
    const timer = this.#timer = setTimeout(async () => {
      if (client !== this.#client) return;
      if (this.#state !== 'conectado') return this.#retry();
      let ok = false;
      try { ok = await client.isConnected() && await client.isLoggedIn(); } catch {}
      if (timer !== this.#timer || client !== this.#client || this.#state !== 'conectado') return;
      if (ok) this.#watch(client);
      else this.#lost(client);
    }, 60_000);
    this.#timer.unref();
  }

  #lost(client) {
    if (this.#state !== 'conectado') return;
    this.#set('desconectado');
    this.#watch(client);
  }

  #listen(client) {
    const on = (event, handle) => client.on(event, data => {
      if (this.#client === client) handle(data);
    });
    let keepAliveLost = false;
    const connected = data => {
      keepAliveLost = false;
      this.#own = account(data?.jid) ?? this.#own;
      this.#failures = 0;
      this.#set('conectado');
      this.#watch(client);
    };
    on('connected', connected);
    on('keep_alive_timeout', () => {
      if (this.#state === 'conectado') keepAliveLost = true;
      this.#lost(client);
    });
    on('keep_alive_restored', () => {
      if (keepAliveLost && this.#state === 'desconectado') connected();
    });
    for (const event of ['disconnected', 'stream_error']) {
      on(event, () => {
        keepAliveLost = false;
        this.#lost(client);
      });
    }
    for (const [event, message] of Object.entries(terminal)) {
      on(event, () => {
        this.#paused = true;
        this.#release();
        this.#set(event === 'logged_out' ? 'sesión cerrada' : 'error');
        this.emit('warning', message);
      });
    }
    // Los eventos «log» contienen stderr del binario, incluidos datos privados.
    on('error', () => this.#retry());
    on('exit', () => this.#retry(true));
    for (const event of ['qr:error', 'qr:timeout']) {
      on(event, () => {
        if (this.#state !== 'sin vincular') return;
        this.#release();
        this.emit('warning', 'Ha finalizado la vinculación. Solicita un nuevo código.');
      });
    }
    on('message', data => {
      if (this.#state === 'conectado') this.emit('message', data);
    });
    on('message:receipt', data => this.emit('receipt', data));
    // No se escuchan history_sync ni mensajes de una cuenta anterior.
  }

  async start() {
    if (this.#closed || this.#paused) return;
    if (this.#opening) return this.#opening;
    if (this.#client) return;
    clearTimeout(this.#timer);
    const pending = this.#opening = this.#open();
    try { await pending; }
    finally { if (this.#opening === pending) this.#opening = null; }
  }

  async #open() {
    let client = null;
    try {
      this.#set('iniciando');
      if (this.#draining) await this.#draining;
      const create = this.#factory ?? (await import('@whatsmeow-node/whatsmeow-node')).createClient;
      if (this.#closed) return;
      client = create({ store: this.#store, commandTimeout: 100_000 });
      this.#client = client;
      this.#listen(client);
      const { jid } = await client.init();
      if (client !== this.#client) return;
      // La ventana de vinculación es corta. Se abre bajo petición desde pair().
      if (!jid) return this.#set('sin vincular');
      this.#own = account(jid);
      this.#set('reconectando');
      this.#watch(client);
      await client.connect();
    } catch {
      if (!this.#closed && client === this.#client) this.#retry();
    }
  }

  async reconnect() {
    if (this.#closed || this.#pairing) return;
    this.#paused = false;
    if (!this.#client) return this.start();
    if (this.#state !== 'desconectado') return;
    const client = this.#client;
    this.#set('reconectando');
    this.#watch(client);
    try { await client.resetConnection(); } catch {
      if (client === this.#client && this.#state !== 'conectado') this.#retry();
    }
  }

  async pair(phone) {
    if (typeof phone !== 'string' || !/^\+?[1-9]\d{6,14}$/.test(phone)) {
      throw failure(400, 'Introduce el número internacional con prefijo de país.');
    }
    if (this.#closed || !['sin vincular', 'sesión cerrada'].includes(this.#state)) {
      throw failure(409, 'La sesión no admite una nueva vinculación.');
    }
    if (this.#pairing || Date.now() < this.#nextCodeAt) {
      throw failure(429, 'Espera un minuto antes de solicitar otro código.');
    }
    // Tras un intento previo hay que renovar el canal de vinculación.
    if (this.#nextCodeAt) this.#release();
    this.#nextCodeAt = Date.now() + 60_000;
    const controller = this.#pairing = new AbortController();
    try {
      this.#paused = false;
      await this.start();
      const client = this.#client;
      if (!client || this.#state !== 'sin vincular') throw failure(409, 'Sesión no disponible.');
      // PairPhone requiere una conexión lista. Esperar al primer QR sin exponerlo.
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
      const ready = once(client, 'qr', { signal }).then(() => true, () => false);
      await client.getQRChannel();
      if (client !== this.#client) throw failure(503, 'Canal no disponible.');
      await client.connect();
      if (!await ready || client !== this.#client) throw failure(503, 'Canal no disponible.');
      const code = await client.pairCode(phone.replace(/^\+/, ''));
      if (client === this.#client && this.#state === 'sin vincular' &&
          typeof code === 'string' && /^[A-Z0-9]{4}-?[A-Z0-9]{4}$/i.test(code)) return code;
    } catch { /* No propagar mensajes nativos que puedan contener el teléfono. */ }
    finally {
      controller.abort();
      this.#pairing = null;
    }
    throw failure(503, 'No se pudo generar el código de vinculación.');
  }

  async groups() {
    if (this.#state !== 'conectado') throw failure(409, 'Primero vincula WhatsApp.');
    const client = this.#client;
    try {
      const raw = await client.getJoinedGroups();
      if (this.#client === client && this.#state === 'conectado') return groupList(raw);
    } catch { /* No exponer datos del grupo a través de los errores. */ }
    throw failure(503, 'No se pudieron cargar los grupos.');
  }

  async close() {
    this.#closed = true;
    this.#release();
    this.#set('desconectado');
    await this.#draining;
  }
}
