import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const groups = [
  { id: '10@g.us', name: 'Fútbol 7' },
  { id: '20@g.us', name: 'Liga del barrio' },
  { id: '30@g.us', name: 'Pádel del jueves' },
  { id: '40@g.us', name: 'Club de montaña' }
];

export class Demo extends EventEmitter {
  state = 'conectado';
  client = this;

  constructor(store) {
    super();
    store.save({ ...store.config, enabled: true, keywords: 'partido, fútbol, entrenamiento',
      mode: 'match', answer: 'Sí', groups: ['10@g.us', '20@g.us'] }, groups.slice(0, 2));
    const titles = ['¿Quién juega el sábado?', 'Entrenamiento del jueves', 'Partido de liga · Jornada 8',
      'Fútbol el domingo', '¿Partido este viernes?', 'Entrenamiento de tarde', 'Convocatoria de copa'];
    for (let i = 26; i >= 0; i--) {
      const row = { at: Date.now() - (i * 43 + 4) * 60_000, text: titles[i % titles.length],
        group: groups[i % 2].name, option: 'Sí', delayMs: 2500 };
      if (i === 4) store.add({ ...row, tipo: 'unknown', detail: 'No llegó la respuesta del envío.' });
      else if (i === 10) store.add({ ...row, tipo: 'error', detail: 'Error al preparar el voto.' });
      else {
        const sendMs = 820 + i * 31;
        store.add({ ...row, sendMs, ...(i === 1 ? { tipo: 'sent' } : i === 3 ? { tipo: 'sync', syncMs: sendMs + 65 }
          : { tipo: i % 4 === 2 ? 'read' : 'delivered', syncMs: sendMs + 70, deliveryMs: sendMs + 530,
            ...(i % 4 === 2 ? { readMs: sendMs + 8300 } : {}) }) });
      }
    }
  }

  async groups() { return groups; }
  async start() {}
  async close() {}
  async classifySender() { return 'other'; }

  event({ group, title, options }) {
    return {
      info: { chat: group, id: randomUUID(), sender: '31@lid', timestamp: Math.ceil(Date.now() / 1000),
        isFromMe: false, isGroup: true },
      message: { pollCreationMessageV3: { name: title, options: options.map(optionName => ({ optionName })) } }
    };
  }

  async encryptPollVote({ chat, sender, id }) {
    return { pollCreationMessageKey: { remoteJID: chat, participant: sender, ID: id, fromMe: false },
      vote: { encPayload: 'demo', encIV: 'demo' } };
  }

  async sendRawMessage(chat) {
    await sleep(350);
    const id = randomUUID();
    for (const [type, ms] of [['sender', 200], ['', 1600], ['read', 5500]]) {
      setTimeout(() => this.emit('receipt', { type, chat, ids: [id], isGroup: true, sender: '32@lid' }), ms).unref();
    }
    return { id };
  }
}
