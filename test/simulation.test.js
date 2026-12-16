import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation } from '../src/simulation.js';

const poll = { group: '10@g.us', title: '¿FUTBOL el jueves?', options: ['No', 'SÍ'] };

function setup(t) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 0, 5) });
  let updates = 0;
  const demo = createSimulation(() => { updates++; });
  t.after(() => demo.dispose());
  return { ...demo, status: () => demo.api('status'), updates: () => updates, tick: ms => t.mock.timers.tick(ms) };
}

test('la simulación usa el retraso guardado y distingue envío, sincronización, entrega y lectura', async t => {
  const { api, status, tick, updates } = setup(t);
  const { config, stats } = await status();
  await api('config', { ...config, delayMs: 1200, answer: 'si', keywords: 'Pádel, Fútbol' });
  await api('simulate', poll);
  tick(1200 + 349);
  const waiting = await status();
  assert.equal(waiting.activity[0].tipo, 'pending');
  assert.equal(waiting.activity[0].option, 'SÍ');
  assert.deepEqual(waiting.stats, stats);
  tick(1);
  const sent = await status();
  assert.equal(sent.activity[0].tipo, 'sent');
  assert.equal(sent.activity[0].delayMs, 1200);
  assert.equal(sent.stats.sent, stats.sent + 1);
  assert.equal(sent.stats.delivered, stats.delivered);
  tick(450);
  assert.equal((await status()).activity[0].tipo, 'sync');
  assert.equal((await status()).stats.delivered, stats.delivered);
  tick(1150);
  assert.equal((await status()).activity[0].tipo, 'delivered');
  assert.equal((await status()).stats.delivered, stats.delivered + 1);
  tick(3900);
  const read = await status();
  assert.equal(read.activity[0].tipo, 'read');
  assert.equal(read.stats.sent, stats.sent + 1);
  assert.equal(read.stats.delivered, stats.delivered + 1);
  assert.equal(read.activity[0].readMs, 5850);
  assert.equal(updates(), 4);
});

test('la primera opción respeta su posición y los descartes explican por qué no se votó', async t => {
  const { api, status, tick } = setup(t);
  const { config, stats } = await status();
  for (const [changes, reason] of [
    [{ title: '¿Cena el jueves?' }, /palabra clave/],
    [{ group: '30@g.us' }, /grupo/],
    [{ options: ['Voy', 'No'] }, /respuesta/],
    [{ options: ['Si', 'Sí'] }, /Varias opciones/]
  ]) {
    const { message } = await api('simulate', { ...poll, ...changes });
    assert.match(message, reason);
    assert.equal((await status()).activity[0].tipo, 'info');
    assert.match((await status()).activity[0].detail, reason);
  }
  await api('enabled', { enabled: false });
  assert.match((await api('simulate', poll)).message, /desactivada/);
  tick(60_000);
  assert.deepEqual((await status()).stats, stats);
  await api('enabled', { enabled: true });
  await api('config', { ...config, mode: 'first', delayMs: 0 });
  await api('simulate', poll);
  tick(350);
  assert.equal((await status()).activity[0].option, 'No');
  assert.equal((await status()).stats.sent, stats.sent + 1);
});

test('dos demos no comparten grupos, reglas, temporizadores, actividad ni estadísticas', async t => {
  const { api, status, tick } = setup(t);
  const other = createSimulation();
  t.after(() => other.dispose());
  const initial = await other.api('status');
  const groups = await api('groups');
  const chosen = groups[2].id;
  groups[2].name = 'Cambio externo';
  const changes = { ...(await status()).config, keywords: 'Prueba', groups: [chosen] };
  const saved = await api('config', changes);
  changes.groups.length = 0;
  saved.config.groups.length = 0;
  const snapshot = await status();
  snapshot.selected[0].name = 'Cambio externo';
  snapshot.activity[0].tipo = 'unknown';
  await api('simulate', { ...poll, title: 'Prueba', group: chosen });
  tick(12_000);
  const changed = await status();
  assert.equal(changed.selected[0].name, 'Pádel del jueves');
  assert.equal(changed.activity[0].tipo, 'read');
  assert.equal(changed.activity[1].tipo, 'info');
  assert.equal(changed.stats.sent, initial.stats.sent + 1);
  assert.deepEqual(await other.api('status'), { ...initial, uptime: 12 });
  assert.equal((await other.api('groups'))[2].name, 'Pádel del jueves');
});

test('pausar cancela solo pendientes, restablecer y salir cancelan incluso los recibos pendientes', async t => {
  const { api, status, tick, reset, dispose, updates } = setup(t);
  const initial = await status();
  await api('simulate', poll);
  tick(2850);
  await api('simulate', { ...poll, title: 'Partido de vuelta' });
  await api('enabled', { enabled: false });
  tick(3300);
  const stopped = await status();
  assert.match(stopped.activity[1].detail, /cancelado/);
  assert.equal(stopped.activity[2].tipo, 'delivered');
  reset();
  const after = await status();
  assert.deepEqual(after.config, initial.config);
  assert.deepEqual(after.stats, initial.stats);
  assert.equal(after.activity.length, initial.activity.length);
  assert.equal(after.uptime, 0);
  await api('simulate', poll);
  reset();
  tick(40_000);
  assert.equal(updates(), 3);
  assert.deepEqual((await status()).stats, initial.stats);
  await api('simulate', poll);
  dispose();
  tick(40_000);
  assert.equal(updates(), 3);
  await assert.rejects(status(), /terminado/);
});

test('solo acepta grupos ficticios y operaciones de simulación, sin llamadas de red', async t => {
  const { api, status, tick } = setup(t);
  const network = t.mock.method(globalThis, 'fetch', () => { throw new Error('Red inesperada'); });
  const initial = await status();
  for (const action of ['session', 'login', 'logout', 'pair', 'reconnect', '/api/groups', 'constructor', '__proto__']) {
    await assert.rejects(api(action, {}), /no disponible/);
  }
  await assert.rejects(api('config', { ...initial.config, groups: ['888@g.us'] }), /grupo de la demo/);
  await assert.rejects(api('config', { ...initial.config, delayMs: 30_001 }), /retraso/);
  await assert.rejects(api('enabled', { enabled: 'sí' }));
  for (const invalid of [{ group: '888@g.us' }, { title: '' }, { options: ['Sí'] }, { options: ['Sí', 'Sí'] }]) {
    await assert.rejects(api('simulate', { ...poll, ...invalid }));
  }
  assert.deepEqual(await status(), initial);
  for (let i = 0; i < 32; i++) await api('simulate', poll);
  await assert.rejects(api('simulate', poll), /en curso/);
  tick(10_000);
  assert.equal((await status()).stats.sent, initial.stats.sent + 32);
  for (let i = 0; i < 500; i++) await api('simulate', { ...poll, title: 'Sin coincidencia' });
  assert.equal((await status()).activity.length, 100);
  assert.equal((await status()).stats.sent, 0);
  assert.equal(network.mock.callCount(), 0);
});
