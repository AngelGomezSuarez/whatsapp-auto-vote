import { EventEmitter } from 'node:events';
import { setImmediate as flush } from 'node:timers/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import { WhatsApp } from '../src/whatsapp.js';

const own = '11:3@s.whatsapp.net';
const group = '10@g.us';
const store = 'simulado.db';

class FakeClient extends EventEmitter {
  calls = [];
  async init() { return { jid: own }; }
  async connect() { this.calls.push('connect'); }
  async getQRChannel() { this.calls.push('qr'); }
  async pairCode() { this.calls.push('pair'); return 'TEST-DEMO'; }
  async isConnected() { return true; }
  async isLoggedIn() { return true; }
  async resetConnection() { this.calls.push('reset'); }
  close() { this.calls.push('close'); this.emit('exit', {}); }
}

function setup(t, overrides = {}) {
  const clients = [];
  const warnings = [];
  const wa = new WhatsApp({ store, createClient(options) {
    const client = Object.assign(new FakeClient(), { options }, overrides);
    clients.push(client);
    return client;
  } });
  wa.on('warning', message => warnings.push(message));
  t.after(() => wa.close());
  return { wa, clients, warnings };
}

test('un inicio, misma sesión y solo mensajes en vivo de la conexión activa', async t => {
  const { wa, clients } = setup(t);
  const events = [];
  wa.on('message', data => events.push(data));
  wa.on('receipt', data => events.push(data));
  await Promise.all([wa.start(), wa.start(), wa.reconnect()]);
  assert.equal(clients.length, 1);
  assert.deepEqual(wa.client.options, { store, commandTimeout: 100_000 });
  assert.equal(wa.state, 'reconectando');
  const message = { info: { chat: group, sender: '22:3@lid' }, message: {} };
  const receipt = { ids: ['VOTE'], type: '', chat: group };
  wa.client.emit('message', message);
  wa.client.emit('connected', { jid: own });
  wa.client.emit('history_sync', message);
  wa.client.emit('message', message);
  wa.client.emit('message:receipt', receipt);
  wa.client.emit('disconnected');
  wa.client.emit('message', message);
  await Promise.all([wa.reconnect(), wa.reconnect()]);
  assert.deepEqual(wa.client.calls, ['connect', 'reset']);
  assert.deepEqual(events, [message, receipt]);
  assert.equal(events[0], message);
  await wa.close();
  clients[0].emit('connected');
  clients[0].emit('message:receipt', receipt);
  assert.equal(events.length, 2);
  assert.equal(wa.state, 'desconectado');
});

test('distingue el dispositivo propio, LID, terceros y resultados sin evidencia', async t => {
  const { wa } = setup(t);
  await wa.start();
  wa.client.emit('connected', { jid: own });
  assert.equal(wa.isOwn('11.1:2@s.whatsapp.net'), true);
  assert.equal(wa.isOwn('11@lid'), false);
  assert.equal(await wa.classifySender(group, own, 'VOTE'), 'own');
  wa.client.buildMessageKey = async (remoteJID, sender, ID) => ({
    remoteJID, ID, fromMe: sender === '12@lid', participant: '22@lid'
  });
  assert.equal(await wa.classifySender(group, '12@lid', 'VOTE'), 'own');
  assert.equal(await wa.classifySender(group, '22:9@lid', 'VOTE'), 'other');
  for (const sender of ['', '22@g.us', '33@lid', undefined]) {
    assert.equal(await wa.classifySender(group, sender, 'VOTE'), 'unknown');
  }
  const result = wa.classifySender(group, '22@lid', 'VOTE');
  wa.client.emit('logged_out');
  assert.equal(await result, 'unknown');
  assert.equal(wa.isOwn(own), false);
});

test('filtra grupos, ordena y no entrega datos de participantes', async t => {
  const { wa } = setup(t);
  await wa.start();
  await assert.rejects(wa.groups(), { status: 409 });
  wa.client.emit('connected', { jid: own });
  wa.client.getJoinedGroups = async () => [
    { jid: group, name: 'Tenis', participants: [{ jid: own }] },
    { JID: { user: '42-3', server: 'g.us' }, Name: 'Árbol' },
    { jid: own }, null, { id: 'basura@g.us' }, { jid: group, name: 'Tenis' }
  ];
  assert.deepEqual(await wa.groups(), [
    { id: '42-3@g.us', name: 'Árbol' }, { id: group, name: 'Tenis' }
  ]);
  wa.client.getJoinedGroups = async () => { throw Error(own); };
  await assert.rejects(wa.groups(), e => e.status === 503 && !e.message.includes(own));
});

test('la vinculación se inicia bajo petición y espera el primer QR', async t => {
  const { wa } = setup(t, { init: async () => ({}) });
  await wa.start();
  assert.equal(wa.state, 'sin vincular');
  assert.deepEqual(wa.client.calls, []);
  await assert.rejects(wa.pair('00abc'), { status: 400 });
  const result = wa.pair('+1000000');
  await flush();
  assert.deepEqual(wa.client.calls, ['qr', 'connect']);
  wa.client.emit('qr', { code: 'simulado' });
  assert.equal(await result, 'TEST-DEMO');
  await assert.rejects(wa.pair('+1000000'), { status: 429 });
  wa.client.emit('connected', { jid: own });
  await assert.rejects(wa.pair('+1000000'), { status: 409 });
});

test('un canal QR caducado nunca pide ni registra un código', async t => {
  const { wa, clients, warnings } = setup(t, { init: async () => ({}) });
  await wa.start();
  const result = wa.pair('+1000000');
  await flush();
  wa.client.emit('qr:timeout');
  await assert.rejects(result, { status: 503 });
  assert.deepEqual(clients[0].calls, ['qr', 'connect', 'close']);
  assert.equal(warnings.length, 1);
  assert.equal(wa.state, 'sin vincular');
});

test('deja reconectar al proceso Go y recupera una desconexión prolongada', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { wa, clients } = setup(t);
  await wa.start();
  wa.client.emit('connected');
  wa.client.emit('keep_alive_timeout');
  assert.equal(wa.state, 'desconectado');
  wa.client.emit('keep_alive_restored');
  assert.equal(wa.state, 'conectado');
  wa.client.emit('disconnected');
  wa.client.emit('keep_alive_restored');
  assert.equal(wa.state, 'desconectado');
  t.mock.timers.tick(50_000);
  assert.equal(clients.length, 1);
  wa.client.emit('connected');
  t.mock.timers.tick(60_000);
  await flush();
  assert.equal(wa.state, 'conectado');
  wa.client.isLoggedIn = async () => false;
  t.mock.timers.tick(60_000);
  await flush();
  assert.equal(wa.state, 'desconectado');
  t.mock.timers.tick(60_000);
  assert.equal(wa.state, 'error');
  t.mock.timers.tick(6_000);
  await flush();
  clients[0].emit('connected');
  assert.equal(clients.length, 2);
  assert.equal(wa.state, 'reconectando');
  assert.equal(wa.client, clients[1]);
});

test('una conexión inicial bloqueada no impide un nuevo intento tras el plazo', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { promise, reject } = Promise.withResolvers();
  const { wa, clients } = setup(t, {
    connect() { if (this === clients[0]) return promise; }
  });
  const pending = wa.start();
  await flush();
  t.mock.timers.tick(60_000);
  t.mock.timers.tick(6_000);
  await flush();
  assert.equal(clients.length, 2);
  wa.client.emit('connected');
  reject(Error('Anterior'));
  await pending;
  assert.equal(wa.state, 'conectado');
  assert.equal(wa.client, clients[1]);
});

test('fallos de inicio aplican espera exponencial sin exponer errores privados', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { wa, clients, warnings } = setup(t, { init: async () => { throw Error(own); } });
  await wa.start();
  for (const seconds of [6, 12, 24, 48, 96, 120, 120]) {
    const previous = clients.length;
    t.mock.timers.tick(seconds * 1000 - 1);
    assert.equal(clients.length, previous);
    t.mock.timers.tick(1);
    await flush();
    assert.equal(clients.length, previous + 1);
  }
  await wa.close();
  t.mock.timers.tick(200_000);
  assert.equal(clients.length, 8);
  assert.equal(warnings.some(text => text.includes(own)), false);
});

test('no reintenta tras cierre de sesión, sustitución o rechazo de WhatsApp', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const event of ['logged_out', 'stream_replaced', 'connect_failure', 'client_outdated', 'temporary_ban']) {
    const { wa, clients, warnings } = setup(t);
    await wa.start();
    wa.client.emit(event, { reason: own });
    t.mock.timers.tick(300_000);
    await wa.start();
    assert.equal(clients.length, 1);
    assert.equal(wa.state, event === 'logged_out' ? 'sesión cerrada' : 'error');
    assert.equal(warnings[0].includes(own), false);
  }
});
