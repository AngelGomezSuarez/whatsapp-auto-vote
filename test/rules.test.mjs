import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldVote, extractPoll, validate, groupId, personId } from '../vote-rules.mjs';

const config = {
  enabled: true, groups: ['10@g.us', '11-2@g.us'], keywords: 'Partido, fútbol',
  mode: 'first', answer: '', delayMs: 2500
};
const info = {
  chat: '10@g.us', id: 'abc', sender: '21@s.whatsapp.net',
  timestamp: 100, isGroup: true, isFromMe: false
};
const poll = { name: 'Partido', options: [{ optionName: 'Sí' }, { optionName: 'No' }] };
const message = { pollCreationMessage: poll };
const vote = (overrides = {}) => shouldVote({ config, info, message, since: 99_000, now: 101_000, ...overrides });

test('vota la primera opción en partido del sábado', () => {
  const msg = { pollCreationMessageV3: { name: 'partido sabado', options: [{ optionName: 'si' }, { optionName: 'no' }] } };
  assert.equal(vote({ message: msg }).option, 'si');
});

test('vota en una encuesta multirrespuesta con título correcto', () => {
  const msg = { pollCreationMessage: { ...poll, name: 'Partido finde q viene', selectableOptionsCount: 2 } };
  assert.equal(vote({ message: msg }).option, 'Sí');
});

test('ignora otros títulos, grupos y envíos propios', () => {
  const msg = { pollCreationMessage: { ...poll, name: '¿Quién trae balón?' } };
  assert.equal(vote({ message: msg }), null);
  assert.equal(vote({ info: { ...info, chat: '99@g.us' } }), null);
  assert.equal(vote({ info: { ...info, isFromMe: true } }), null);
});

test('ignora encuestas sin opciones y configuración desactivada', () => {
  assert.equal(extractPoll({ pollCreationMessage: { name: 'Partido' } }), null);
  assert.equal(vote({ config: { ...config, enabled: false } }), null);
});

test('admite las variantes de creación y el envoltorio V4', () => {
  for (const suffix of ['', 'V2', 'V3', 'V5', 'V6']) {
    const value = { ['pollCreationMessage' + suffix]: poll };
    assert.deepEqual(extractPoll(value), { title: 'Partido', options: ['Sí', 'No'], endTime: 0 });
    assert.deepEqual(extractPoll({ pollCreationMessageV4: { message: value } }), extractPoll(value));
  }
  assert.equal(extractPoll({ pollCreationMessageV4: poll }), null);
  assert.equal(extractPoll({ ...message, pollCreationMessageV2: poll }), null);
  assert.equal(extractPoll({ ...message, pollCreationMessageV4: { message } }), null);
});

test('las actualizaciones, citas, ediciones y cuestionarios no crean una encuesta', () => {
  for (const key of ['pollUpdateMessage', 'editedMessage', 'protocolMessage', 'secretEncryptedMessage']) {
    const mixed = { ...message, [key]: {} };
    assert.equal(extractPoll(mixed), null);
    assert.equal(extractPoll({ pollCreationMessageV4: { message: mixed } }), null);
  }
  assert.equal(extractPoll({ extendedTextMessage: { contextInfo: { quotedMessage: message } } }), null);
  for (const patch of [{ pollType: 'QUIZ' }, { pollType: 1 }, { correctAnswer: { optionName: 'Sí' } }]) {
    assert.equal(extractPoll({ pollCreationMessage: { ...poll, ...patch } }), null);
  }
});

test('rechaza títulos, opciones y fechas de cierre sin formato válido', () => {
  for (const name of ['', ' ', null, {}, 'x'.repeat(1025)]) {
    assert.equal(extractPoll({ pollCreationMessage: { ...poll, name } }), null);
  }
  for (const options of [null, [], ['Sí'], ['Sí', 'Sí'], ['Sí', ' '], ['Sí', {}], [null, 'No'],
    ['Sí', { optionName: 1 }], ['x'.repeat(1025), 'No'], Array.from({ length: 101 }, (_, i) => String(i))]) {
    assert.equal(extractPoll({ pollCreationMessage: { ...poll, options } }), null);
  }
  for (const endTime of ['ayer', 100, '101', 102.5, -1]) {
    assert.equal(vote({ message: { pollCreationMessage: { ...poll, endTime } } }), null);
  }
  assert.equal(vote({ message: { pollCreationMessage: { ...poll, endTime: '102' } } }).endTime, 102);
});

test('cualquier palabra clave y grupo seleccionados sirven, sin distinguir acentos ni caja', () => {
  const sender = '24:3@lid';
  const chat = '11-2@g.us';
  const msg = { pollCreationMessage: { ...poll, name: '¿Jugamos a FUTBOL mañana?' } };
  assert.deepEqual(vote({ message: msg, info: { ...info, chat, sender } }), {
    chat, sender, id: info.id, timestamp: info.timestamp, title: msg.pollCreationMessage.name,
    option: 'Sí', endTime: 0
  });
});

test('la respuesta debe coincidir por completo y conservar sus bytes originales', () => {
  for (const [answer, original] of [['si', '  SI\u0301 '], ['yes', 'YES'], ['YO', 'yo'], ['Voy', 'VOY']]) {
    const matched = { ...config, mode: 'match', answer };
    const msg = { pollCreationMessage: { ...poll, options: ['No', original] } };
    assert.equal(vote({ config: matched, message: msg }).option, original);
  }
  for (const options of [['Yo no', 'No'], ['Yó', 'yo']]) {
    const match = { ...config, mode: 'match', answer: 'Yo' };
    assert.equal(vote({ config: match, message: { pollCreationMessage: { ...poll, options } } }), null);
  }
});

test('solo mensajes de grupo nuevos, con autor, fecha en segundos e identificador', () => {
  for (const patch of [{ isGroup: false }, { isGroup: 1 }, { isFromMe: undefined }, { isFromMe: 'false' },
    { chat: '10@lid' }, { sender: '10@g.us' }, { sender: '' }, { id: null }, { id: ' ' }, { id: 'x\n' },
    { timestamp: undefined }, { timestamp: '100' }, { timestamp: 100.1 }, { timestamp: 100_000 }]) {
    assert.equal(vote({ info: { ...info, ...patch } }), null);
  }
  assert.equal(vote({ since: 100_001 }), null);
  assert.equal(vote({ since: undefined }), null);
  assert.equal(vote({ now: 160_001 }), null);
  assert.equal(vote({ now: 94_999, since: 90_000 }), null);
  assert.ok(vote({ since: 100_000, now: 160_000 }));
});

test('los identificadores distinguen grupos, usuarios y dispositivos', () => {
  for (const id of ['10@g.us', '11-2@g.us']) assert.ok(groupId(id));
  for (const id of ['21:3@s.whatsapp.net', '22@lid', '22:3@lid']) assert.ok(personId(id));
  for (const id of [null, {}, 3, '', '2@broadcast', 'a:3@lid', '1@lid.extra', '1@g.us/']) {
    assert.equal(groupId(id), false);
    assert.equal(personId(id), false);
  }
});

test('valida la configuración antes de activarla', () => {
  assert.deepEqual(validate(config), config);
  assert.equal(validate({ ...config, enabled: false, groups: [], delayMs: 0 }).delayMs, 0);
  assert.equal(validate({ ...config, delayMs: 30_000 }).delayMs, 30_000);
  assert.equal(validate({ ...config, mode: 'match', answer: ' Voy ' }).answer, 'Voy');
  assert.equal(validate({ ...config, answer: 'descartada' }).answer, '');
  for (const patch of [{ enabled: 'true' }, { groups: [] }, { groups: ['21@lid'] }, { groups: '10@g.us' },
    { groups: [info.chat, info.chat] }, { groups: Array.from({ length: 51 }, (_, i) => i + '@g.us') },
    { keywords: ' ' }, { keywords: 'Sí,,No' }, { keywords: 'Sí,' }, { keywords: '\u0301' },
    { keywords: 'x'.repeat(61) }, { keywords: Array(21).fill('a').join(',') }, { keywords: 'x\ny' },
    { delayMs: -1 }, { delayMs: 30_001 }, { delayMs: 0.1 }, { delayMs: '2500' }, { delayMs: NaN },
    { mode: 'match', answer: '' }, { mode: 'match', answer: 'x'.repeat(101) }, { mode: 'any' }, { extra: true }]) {
    assert.throws(() => validate({ ...config, ...patch }), { status: 400 });
  }
  for (const malformed of [null, [], 'x', {}, Object.create(config)]) {
    assert.throws(() => validate(malformed), { status: 400 });
  }
});
