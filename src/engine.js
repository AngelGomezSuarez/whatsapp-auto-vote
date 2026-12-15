import { setTimeout as sleep } from 'node:timers/promises';
import { shouldVote, groupId, personId, validText } from '../vote-rules.mjs';
import { encryptVote } from './poll.js';
import { digest } from './store.js';

export class Engine {
  #epoch = 0;
  #waiting = new Set();
  #sending = 0;
  #early = [];
  #closed = false;
  #fault = false;

  constructor(wa, store) {
    this.wa = wa;
    this.store = store;
    this.since = Date.now();
    wa.on('state', state => {
      this.invalidate();
      if (state === 'sin vincular' || state === 'sesión cerrada') {
        // Una nueva cuenta debe revisar sus reglas antes de emitir votos.
        this.safe(() => store.save({ ...store.config, enabled: false }, []));
      }
      this.record('info', 'WhatsApp · ' + state);
    });
    wa.on('warning', text => this.record('error', text));
    wa.on('message', event => this.handle(event).catch(() => this.fault()));
    wa.on('receipt', event => this.receipt(event).catch(() => this.fault()));
  }

  get failed() { return this.#fault; }

  invalidate() {
    this.since = Date.now();
    this.#epoch++;
  }

  close() {
    this.#closed = true;
    this.invalidate();
  }

  fault() {
    if (!this.#fault && !this.#closed) console.error('Error de almacenamiento. Votación suspendida.');
    this.#fault = true;
    this.invalidate();
  }

  safe(action) {
    if (this.#closed || this.#fault) return;
    try { return action(); } catch { this.fault(); }
  }

  record(tipo, text) { this.safe(() => this.store.add({ tipo, text })); }

  async handle(event) {
    if (this.#closed || this.#fault || this.wa.state !== 'conectado') return false;
    const { config, selected } = this.store;
    const info = event?.info;
    const manual = event?.message?.pollUpdateMessage?.pollCreationMessageKey;
    // Si llega un cambio propio antes de enviar, respetar la elección del móvil.
    if (info?.isFromMe === true && info.isGroup === true && config.groups.includes(info.chat) &&
        manual?.remoteJID === info.chat && validText(manual?.ID, 180)) {
      this.#waiting.delete(digest(info.chat, manual.ID));
      this.safe(() => this.store.reserve({ chat: info.chat, id: manual.ID }));
      return false;
    }
    if (this.#waiting.size >= 32) return false;
    const poll = shouldVote({ config, info: event?.info, message: event?.message, since: this.since });
    if (!poll) return false;
    const detected = Date.now();
    const ref = this.safe(() => this.store.reserve(poll));
    if (!ref) return false;
    const group = selected.find(g => g.id === poll.chat)?.name ?? 'Grupo seleccionado';
    this.safe(() => this.store.add({ tipo: 'pending', text: poll.title.slice(0, 200),
      group, option: poll.option.slice(0, 100) }, ref));
    const epoch = this.#epoch;
    const client = this.wa.client;
    const cancelled = () => !this.#waiting.has(ref) || this.#closed || this.#fault || epoch !== this.#epoch ||
      this.wa.state !== 'conectado' || client !== this.wa.client ||
      Date.now() - poll.timestamp * 1000 > 60_000 || (poll.endTime && Date.now() >= poll.endTime * 1000);
    const cancel = () => this.safe(() => this.store.update(ref, {
      tipo: 'info', detail: 'Voto cancelado antes de enviar.'
    }));
    this.#waiting.add(ref);
    try {
      if (config.delayMs) await sleep(config.delayMs);
      if (cancelled()) return cancel();
      let payload;
      try {
        payload = await encryptVote(client, poll);
      } catch {
        this.safe(() => this.store.update(ref, {
          tipo: 'error', detail: 'No se pudo preparar el voto cifrado. Sin envío.'
        }));
        return false;
      }
      if (cancelled()) return cancel();
      // La reserva ya está confirmada en disco. A partir de aquí un error puede
      // ocurrir después de que WhatsApp acepte el voto. No volver a intentarlo.
      this.#sending++;
      const started = Date.now();
      try {
        const response = await client.sendRawMessage(poll.chat, payload);
        if (!validText(response?.id, 180)) throw new Error('Falta el identificador de salida.');
        const outgoing = digest(poll.chat, response.id);
        this.safe(() => this.store.update(ref, { started, delayMs: started - detected, sendMs: Date.now() - started, tipo: 'sent' }, outgoing));
        for (const receipt of this.#early.filter(r => r.outgoing === outgoing && r.at >= started)) {
          await this.applyReceipt(receipt);
        }
        return true;
      } catch {
        this.safe(() => this.store.update(ref, {
          tipo: 'unknown', detail: 'Sin respuesta concluyente del envío. No se repite.'
        }));
        return false;
      } finally {
        if (!--this.#sending) this.#early = [];
      }
    } finally { this.#waiting.delete(ref); }
  }

  async receipt(event) {
    if (event?.isGroup !== true || !groupId(event.chat) || !Array.isArray(event.ids) ||
        !['', 'read', 'read-self', 'sender', 'retry', 'server-error'].includes(event.type)) return;
    const { chat, sender, type } = event;
    const at = Date.now();
    for (const id of new Set(event.ids.slice(0, 500))) {
      if (!validText(id, 180)) continue;
      const outgoing = digest(chat, id);
      const signal = { outgoing, id, type, chat, sender, at };
      if (this.safe(() => this.store.find(outgoing))) await this.applyReceipt(signal);
      else if (this.#sending) {
        this.#early.push(signal);
        if (this.#early.length > 256) this.#early.shift();
      }
    }
  }

  async applyReceipt({ outgoing, at, chat, sender, id, type }) {
    let own = type === 'sender' || type === 'read-self';
    if (!own && !['retry', 'server-error'].includes(type)) {
      if (!personId(sender)) return;
      const source = await this.wa.classifySender(chat, sender, id).catch(() => 'unknown');
      if (!['own', 'other'].includes(source)) return;
      own = source === 'own';
    }
    this.safe(() => {
      const row = this.store.find(outgoing);
      if (!row || at < row.started) return;
      if (type === 'server-error') {
        return this.store.update(row.ref, { detail: 'WhatsApp avisó de un error del servidor. Sin reenvío.' });
      }
      if (type === 'retry') {
        return this.store.update(row.ref, { detail: 'Un dispositivo solicitó recuperar el mensaje cifrado.' });
      }
      const metric = own ? 'syncMs' : type === 'read' ? 'readMs' : 'deliveryMs';
      const ms = at - row.started;
      if (row[metric] != null && row[metric] <= ms) return;
      const tipo = metric === 'readMs' || row.readMs != null ? 'read'
        : metric === 'deliveryMs' || row.deliveryMs != null ? 'delivered' : 'sync';
      this.store.update(row.ref, { [metric]: ms, tipo });
    });
  }
}
