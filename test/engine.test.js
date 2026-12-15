import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setImmediate as flush } from 'node:timers/promises';
import { Engine } from '../src/engine.js';
import { Store } from '../src/store.js';

const chat = '10@g.us';
const selected = [{ id: chat, name: 'Fútbol 7' }, { id: '20@g.us', name: 'Liga' }];
const config = {
  enabled: true, groups: selected.map(g => g.id), keywords: 'partido, fútbol',
  mode: 'match', answer: 'si', delayMs: 0
};
const option = ' SÍ ';
const poll = (id = 'POLL', group = chat) => ({
  info: { chat: group, id, sender: '21:3@lid', timestamp: Math.ceil(Date.now() / 1000),
    isGroup: true, isFromMe: false },
  message: { pollCreationMessageV3: { name: 'Partido', options: ['No', option] } }
});
const receipt = (patch = {}) => ({
  chat, ids: ['VOTE-1'], sender: '22@lid', type: '', isGroup: true, ...patch
});

class FakeConnection extends EventEmitter {
  state = 'conectado';
  client = this;
  encrypted = [];
  sent = [];

  async classifySender(_chat, sender) {
    return sender === '11@lid' ? 'own' : sender === '22@lid' ? 'other' : 'unknown';
  }

  async encryptPollVote(info, vote) {
    this.encrypted.push({ info, vote });
    return {
      pollCreationMessageKey: { ID: info.id, participant: info.sender, remoteJID: info.chat, fromMe: false },
      vote: { encPayload: 'demo', encIV: 'demo' }
    };
  }

  async sendRawMessage(group, payload) {
    this.sent.push({ group, payload });
    return { id: 'VOTE-' + this.sent.length };
  }
}

function setup(t, overrides = {}) {
  let now = 100_000;
  t.mock.method(Date, 'now', () => now);
  const store = new Store();
  store.save({ ...config, ...overrides }, selected);
  const wa = new FakeConnection();
  const engine = new Engine(wa, store);
  t.after(() => { engine.close(); store.close(); });
  return { wa, engine, store, latest: () => store.report().activity[0], tick: ms => { now += ms; } };
}

function directory(t) {
  const dir = mkdtempSync(join(tmpdir(), 'auto-vote-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

test('reserva una vez por grupo y encuesta incluso ante eventos simultáneos', async t => {
  const { engine, wa, store } = setup(t);
  const attempts = await Promise.all(Array.from({ length: 10 }, () => engine.handle(poll())));
  assert.equal(attempts.filter(Boolean).length, 1);
  assert.equal(await engine.handle(poll()), false);
  assert.equal(wa.encrypted.length, 1);
  assert.deepEqual(wa.encrypted[0], {
    info: poll().info,
    vote: { selectedOptions: [createHash('sha256').update(option).digest('base64')] }
  });
  assert.equal(wa.sent.length, 1);
  assert.equal(wa.sent[0].group, chat);
  assert.equal(wa.sent[0].payload.pollUpdateMessage.pollCreationMessageKey.participant, '21:3@lid');
  assert.equal(await engine.handle(poll('POLL', '20@g.us')), true);
  assert.equal(wa.sent.length, 2);
  assert.deepEqual(store.report().activity.map(row => row.group), ['Liga', 'Fútbol 7']);
});

test('el retardo se aplica antes de cifrar y se mide aparte de la respuesta', async t => {
  const { engine, wa, latest, tick } = setup(t, { delayMs: 20 });
  const reply = Promise.withResolvers();
  wa.sendRawMessage = () => { tick(430); return reply.promise; };
  const pending = engine.handle(poll());
  assert.equal(latest().tipo, 'pending');
  assert.equal(wa.encrypted.length, 0);
  tick(20);
  reply.resolve({ id: 'VOTE-1' });
  assert.equal(await pending, true);
  assert.equal(latest().delayMs, 20);
  assert.equal(latest().sendMs, 430);
  assert.equal(latest().tipo, 'sent');
  assert.equal(latest().deliveryMs, undefined);
});

test('invalidar reglas durante la espera cancela el voto y conserva la reserva', async t => {
  const { engine, wa, latest } = setup(t, { delayMs: 10 });
  const pending = engine.handle(poll());
  engine.invalidate();
  await pending;
  assert.equal(latest().tipo, 'info');
  assert.equal(await engine.handle(poll()), false);
  assert.equal(wa.encrypted.length, 0);
  assert.equal(wa.sent.length, 0);
});

test('tras cifrar vuelve a comprobar conexión, cliente, antigüedad y cierre de la encuesta', async t => {
  const { engine, wa, tick } = setup(t);
  const encrypt = wa.encryptPollVote.bind(wa);
  for (const [id, change] of [
    ['connection', () => wa.emit('state', 'desconectado')],
    ['client', () => { wa.client = new FakeConnection(); }],
    ['expired', () => tick(61_000)],
    ['closed', () => tick(1000)]
  ]) {
    const event = poll(id);
    if (id === 'closed') event.message.pollCreationMessageV3.endTime = event.info.timestamp + 1;
    wa.client = wa;
    wa.encryptPollVote = async (...args) => { change(); return encrypt(...args); };
    await engine.handle(event);
  }
  assert.equal(wa.encrypted.length, 4);
  assert.equal(wa.sent.length, 0);
});

test('al reconectar descarta mensajes anteriores y exige reactivar tras un cierre de sesión', async t => {
  const { engine, wa, tick, store } = setup(t);
  const old = poll();
  wa.state = 'desconectado';
  assert.equal(await engine.handle(old), false);
  tick(2500);
  wa.state = 'conectado';
  wa.emit('state', wa.state);
  wa.emit('message', old);
  wa.emit('message', poll('NEW'));
  await flush();
  assert.equal(wa.sent.length, 1);
  assert.equal(wa.encrypted[0].info.id, 'NEW');
  wa.emit('state', 'sesión cerrada');
  assert.equal(store.config.enabled, false);
  assert.deepEqual(store.selected, []);
  assert.equal(await engine.handle(poll('OTHER')), false);
});

test('sin cifrado íntegro o con autor incorrecto queda un error anterior al envío', async t => {
  const { engine, wa, store } = setup(t);
  const encrypt = wa.encryptPollVote.bind(wa);
  wa.encryptPollVote = async (...args) => {
    const update = await encrypt(...args);
    if (args[0].id === 'A') throw new Error('detalle-privado');
    if (args[0].id === 'B') delete update.vote.encIV;
    if (args[0].id === 'C') update.pollCreationMessageKey.participant = '31@lid';
    return update;
  };
  for (const id of ['A', 'B', 'C']) assert.equal(await engine.handle(poll(id)), false);
  assert.equal(wa.sent.length, 0);
  assert.equal(store.report().stats.errors, 3);
  assert.doesNotMatch(JSON.stringify(store.report()), /detalle-privado|@lid/);
});

test('timeout o respuesta sin ID queda desconocido y nunca se repite el envío', async t => {
  const { engine, wa, store } = setup(t);
  let attempts = 0;
  wa.sendRawMessage = async () => {
    if (++attempts === 1) throw new Error('timeout privado');
    return { id: ' ' };
  };
  for (const id of ['A', 'A', 'B', 'B']) assert.equal(await engine.handle(poll(id)), false);
  assert.equal(attempts, 2);
  assert.deepEqual(store.report().stats, { sent: 0, delivered: 0, errors: 0, unknown: 2, avgSendMs: null });
  assert.doesNotMatch(JSON.stringify(store.report()), /timeout privado/);
});

test('los recibos previos a la respuesta se asocian al voto saliente y al chat', async t => {
  const { wa, engine, store, latest, tick } = setup(t);
  wa.sendRawMessage = async () => {
    tick(10);
    await engine.receipt(receipt({ ids: ['POLL'] }));
    await engine.receipt(receipt({ chat: '20@g.us' }));
    tick(10);
    wa.emit('receipt', receipt({ type: 'sender' }));
    tick(10);
    await engine.receipt(receipt({ ids: ['OTHER', 'VOTE-1', 'VOTE-1'] }));
    assert.equal(latest().tipo, 'pending');
    tick(10);
    return { id: 'VOTE-1' };
  };
  await engine.handle(poll());
  assert.equal(latest().sendMs, 40);
  assert.equal(latest().syncMs, 20);
  assert.equal(latest().deliveryMs, 30);
  assert.equal(latest().tipo, 'delivered');
  assert.equal(store.report().stats.delivered, 1);
});

test('sin evidencia externa no interpreta sincronización, recuperación ni datos inválidos como entrega', async t => {
  const { engine, wa, latest, store, tick } = setup(t);
  await engine.handle(poll());
  for (const patch of [
    { type: undefined }, { type: 'other' }, { isGroup: 'false' }, { sender: '33@lid' },
    { sender: 'inválido' }, { ids: null }, { ids: [null, 'OTHER', ''] }, { chat: '20@g.us' }
  ]) await engine.receipt(receipt(patch));
  assert.equal(latest().tipo, 'sent');
  tick(123);
  await engine.receipt(receipt({ sender: '11@lid' }));
  tick(100);
  await engine.receipt(receipt({ type: 'read-self' }));
  await engine.receipt(receipt({ type: 'retry' }));
  wa.classifySender = async () => { throw Error('sin conexión'); };
  await engine.receipt(receipt({ type: 'read' }));
  assert.equal(latest().syncMs, 123);
  assert.equal(latest().tipo, 'sync');
  assert.match(latest().detail, /recuperar/);
  assert.equal(store.report().stats.delivered, 0);
});

test('conserva el primer tiempo de cada señal, incluso con clasificación fuera de orden', async t => {
  const { engine, wa, latest, store, tick } = setup(t);
  await engine.handle(poll());
  const identity = Promise.withResolvers();
  wa.classifySender = () => identity.promise;
  tick(140);
  const delayed = engine.receipt(receipt());
  wa.classifySender = async () => 'other';
  tick(200);
  await engine.receipt(receipt({ type: 'read' }));
  assert.equal(store.report().stats.delivered, 1);
  assert.equal(latest().deliveryMs, undefined);
  tick(200);
  await engine.receipt(receipt());
  identity.resolve('other');
  await delayed;
  await engine.receipt(receipt({ type: 'sender' }));
  assert.equal(latest().tipo, 'read');
  assert.equal(latest().deliveryMs, 140);
  assert.equal(latest().readMs, 340);
  assert.equal(store.report().stats.delivered, 1);
});

test('si falla la reserva persistente se suspende la votación sin revelar el error', async t => {
  const { engine, wa, store } = setup(t);
  const log = t.mock.method(console, 'error', () => {});
  store.reserve = () => { throw new Error('ruta privada'); };
  assert.equal(await engine.handle(poll()), false);
  assert.equal(engine.failed, true);
  assert.equal(await engine.handle(poll('B')), false);
  assert.equal(wa.sent.length, 0);
  assert.equal(log.mock.callCount(), 1);
  assert.doesNotMatch(String(log.mock.calls[0].arguments), /ruta privada/);
});

test('importa la configuración y las reservas anteriores una vez, sin modificar los originales', t => {
  const dir = directory(t);
  const file = join(dir, 'config.json');
  const original = JSON.stringify({ enabled: true, groupId: chat, keyword: 'Partido, , Fútbol,' });
  writeFileSync(file, original);
  writeFileSync(join(dir, 'voted-polls.json'), JSON.stringify(['OLD', 'OLD']));
  const first = new Store(dir);
  try {
    assert.equal(first.config.enabled, false);
    assert.deepEqual(first.config.groups, [chat]);
    assert.equal(first.config.keywords, 'Partido, Fútbol');
    assert.equal(first.reserve(poll('OLD').info), null);
    first.save(config, selected);
  } finally { first.close(); }
  assert.equal(readFileSync(file, 'utf8'), original);
  const second = new Store(dir);
  try {
    assert.deepEqual(second.config, config);
    assert.deepEqual(second.selected, selected);
    assert.equal(second.reserve(poll('OLD').info), null);
  } finally { second.close(); }
});

test('una migración inválida se puede recuperar sin perder reservas', t => {
  const dir = directory(t);
  const path = join(dir, 'voted-polls.json');
  writeFileSync(path, '[42]');
  assert.throws(() => new Store(dir));
  writeFileSync(path, '["OLD"]');
  const store = new Store(dir);
  try { assert.equal(store.reserve(poll('OLD').info), null); }
  finally { store.close(); }
});

test('un reinicio conserva la reserva pendiente y permite correlacionar recibos tardíos', async t => {
  const dir = directory(t);
  let now = 100_000;
  t.mock.method(Date, 'now', () => now);
  const store = new Store(dir);
  const first = new Engine(new FakeConnection(), store);
  store.save(config, selected);
  await first.handle(poll('OK'));
  const interrupted = Promise.withResolvers();
  first.wa.sendRawMessage = () => interrupted.promise;
  const pending = first.handle(poll('PENDING'));
  await flush();
  first.close();
  store.close();
  interrupted.resolve({ id: 'UNOBSERVED' });
  await pending;

  const reopened = new Store(dir);
  const second = new Engine(new FakeConnection(), reopened);
  try {
    assert.equal(await second.handle(poll('OK')), false);
    assert.equal(await second.handle(poll('PENDING')), false);
    assert.equal(second.wa.sent.length, 0);
    now += 90_000;
    await second.receipt(receipt());
    const { activity, stats } = reopened.report();
    assert.equal(activity[0].tipo, 'unknown');
    assert.equal(activity[1].deliveryMs, 90_000);
    assert.deepEqual(stats, { sent: 1, delivered: 1, errors: 0, unknown: 1, avgSendMs: 0 });
  } finally { second.close(); reopened.close(); }
});

test('el historial rotativo conserva las reservas separadas de las últimas 500 entradas', t => {
  const { store, tick } = setup(t);
  const id = poll().info;
  store.add({ tipo: 'error', text: 'Primera' }, store.reserve(id));
  for (let i = 0; i < 500; i++) store.add({ tipo: 'info', text: String(i) });
  const { activity, stats } = store.report();
  assert.equal(activity.length, 100);
  assert.equal(activity[0].text, '499');
  assert.equal(stats.errors, 0);
  assert.equal(store.reserve(id), null);
  tick(31 * 86400_000);
  store.prune();
  assert.ok(store.reserve(id));
});

test('un voto manual propio antes o durante la espera cancela el envío automático', async t => {
  const { wa, engine } = setup(t, { delayMs: 10 });
  const manual = id => ({
    info: { chat, isGroup: true, isFromMe: true },
    message: { pollUpdateMessage: { pollCreationMessageKey: { ID: id, remoteJID: chat } } }
  });
  const pending = engine.handle(poll());
  await engine.handle(manual('POLL'));
  await pending;
  await engine.handle(manual('SECOND'));
  assert.equal(await engine.handle(poll('SECOND')), false);
  assert.equal(wa.sent.length, 0);
});
