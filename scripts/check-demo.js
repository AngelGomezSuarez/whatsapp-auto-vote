// Prueba de navegador contra una instancia efímera sin WhatsApp ni base de datos.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright-core';
import { createApp } from '../src/web.js';
import { createServer } from '../src/server.js';
import { hashPassword } from '../src/auth.js';

const password = randomBytes(32).toString('base64url');
const errors = [];
const trap = new Proxy({}, { get() { errors.push('Acceso al bot'); throw new Error('Operación privada'); } });
const app = createApp({ wa: trap, store: trap, engine: trap, passwordHash: await hashPassword(password) });
const server = createServer(app);
const hits = [];
server.on('request', req => hits.push(req.url));
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const executablePath = process.env.CHROME_BIN || ['/usr/bin/chromium', '/usr/bin/google-chrome'].find(existsSync);
let browser;
try {
  browser = await chromium.launch({ executablePath });
  const context = await browser.newContext({ colorScheme: 'dark', locale: 'es-ES' });
  context.setDefaultTimeout(6000);
  context.on('page', p => p.on('pageerror', err => errors.push(err.message)));
  const one = await context.newPage();
  const two = await context.newPage();
  await one.goto(origin);
  await one.locator('#loginForm').waitFor();
  await one.getByRole('link', { name: 'Probar aplicación' }).click();
  await one.locator('#dashboard').waitFor();
  // La segunda pestaña ya tiene una sesión privada válida al abrir la demo.
  const login = await context.request.post(origin + '/api/login', {
    headers: { Origin: origin, 'X-Requested-With': 'WhatsAppAutoVote' }, data: { password }
  });
  assert.equal(login.status(), 200);
  hits.length = 0;
  await two.goto(origin + '/demo');
  await two.locator('#dashboard').waitFor();
  for (const p of [one, two]) {
    assert.equal(await p.evaluate(() => window.origin), 'null');
    assert.equal(await p.locator('#pairForm,#loginForm').count(), 0);
    const blocked = await p.evaluate(async () => {
      const denied = [];
      try { void document.cookie; } catch { denied.push('cookie'); }
      try { void localStorage; } catch { denied.push('storage'); }
      try { await fetch('/api/status', { credentials: 'include' }); } catch { denied.push('network'); }
      return denied;
    });
    assert.deepEqual(blocked, ['cookie', 'storage', 'network']);
  }
  for (const width of [320, 375, 390, 430, 768, 881, 1024, 1150, 1440]) {
    await one.setViewportSize({ width, height: 900 });
    assert.ok(await one.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Ancho ' + width);
  }
  await one.click('#theme');
  await one.click('#enabled');
  await one.waitForSelector('#enabled[aria-checked=false]');
  await one.click('#choose');
  await one.fill('#search', 'padel');
  await one.locator('#groupList input:visible').check();
  await one.click('#acceptGroups');
  await one.fill('#keywords', 'pádel, jugar');
  await one.fill('#answer', 'Voy');
  await one.fill('#delay', '0.1');
  await one.click('#save');
  await one.click('#enabled');
  await one.waitForSelector('#enabled[aria-checked=true]');
  const total = Number(await two.innerText('#sent'));
  await one.click('#simulate');
  await one.selectOption('#testGroup', { label: 'Pádel del jueves' });
  await one.fill('#testTitle', '¿PADEL hoy? <b>Prueba</b>');
  await one.fill('#options', 'No, VOY');
  await one.click('#testForm button');
  const row = one.locator('#recent details').first();
  assert.match(await row.innerText(), /«VOY»/);
  assert.equal(await row.locator('.title b').count(), 0);
  await one.waitForSelector('#recent details:first-child .pill:text("Con entrega")');
  assert.equal(Number(await one.innerText('#sent')), total + 1);
  assert.equal(Number(await two.innerText('#sent')), total);
  assert.equal(await two.inputValue('#answer'), 'Sí');
  assert.equal(await two.locator('html').getAttribute('data-theme'), 'dark');
  await one.click('nav [href="#actividad"]');
  await one.selectOption('#filter', 'delivered');
  await one.click('#history summary');
  assert.match(await one.innerText('#history'), /Primera entrega/);
  await one.click('nav [href="#conexion"]');
  await one.locator('#connectionText').waitFor();
  await one.click('#resetDemo');
  await one.locator('#resumen').waitFor();
  assert.equal(await one.inputValue('#answer'), 'Sí');
  assert.equal(Number(await one.innerText('#sent')), total);
  assert.deepEqual(hits, ['/demo']);
  assert.ok((await (await context.request.get(origin + '/api/session')).json()).authenticated);
  await context.clearCookies();
  await one.click('.exit');
  await one.locator('#loginForm').waitFor();
  assert.deepEqual(errors, []);
  console.log('Demo aislada en Chromium. Dos pestañas, sesión privada, simulación, reinicio y regreso verificados.');
} finally {
  await browser?.close();
  server.close();
  server.closeAllConnections();
}
