import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'
import express from 'express'
import { createAuth, hashPassword } from '../src/auth.js'

const password = randomBytes(24).toString('base64url')
const passwordHash = await hashPassword(password)
const minute = 60_000

async function fixture(t, secure = true) {
  let time = Date.now()
  const app = express()
  const auth = createAuth({ passwordHash, secure, now: () => time })
  app.use(express.json())
  app.post('/login', auth.login)
  app.post('/logout', auth.logout)
  app.get('/private', auth.requireAuth, (_req, res) => res.json({ ok: true }))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + server.address().port
  const post = (url, body, headers = {}) => fetch(base + url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body)
  })
  return {
    advance(ms) { time += ms },
    login: (body = { password }, headers) => post('/login', body, headers),
    logout: cookie => post('/logout', {}, { cookie }),
    status: async (cookie, headers) => (await fetch(base + '/private', { headers: { cookie, ...headers } })).status
  }
}

test('scrypt tiene sal aleatoria, valida parámetros y rechaza contraseñas inválidas', async () => {
  assert.notEqual(await hashPassword(password), passwordHash)
  assert.doesNotThrow(() => createAuth({ passwordHash: passwordHash + '\n' }))
  for (const invalid of [null, password, passwordHash + '!', passwordHash.replace('65536', '1')]) {
    assert.throws(() => createAuth({ passwordHash: invalid }), /Hash de administrador/)
  }
  for (const value of ['corta', ' '.repeat(17), 'x'.repeat(129), password + '\n', {}, null]) {
    await assert.rejects(hashPassword(value), /15 y 128/)
  }
})

test('cookie segura y opaca, revocación, rotación y rechazo de sesiones ajenas', async t => {
  const { login, status, logout } = await fixture(t)
  assert.equal(await status(''), 401)
  for (const body of [{}, { password: 1 }, { password: [] }, { password, admin: true }]) {
    assert.equal((await login(body)).status, 400)
  }
  const res = await login()
  assert.deepEqual(await res.json(), { ok: true })
  const header = res.headers.get('set-cookie')
  assert.match(header, /^__Host-wav=[A-Za-z0-9_-]{43};/)
  for (const attr of ['HttpOnly', 'SameSite=Strict', 'Secure', 'Path=/', 'Max-Age=28800']) {
    assert.ok(header.includes(attr))
  }
  assert.doesNotMatch(header, /Domain=/i)
  const cookie = header.split(';')[0]
  assert.equal(await status(cookie), 200)
  assert.equal(await status(cookie + '; ' + cookie), 401)
  assert.equal(await status(cookie + 'x'), 401)
  const newProcess = createAuth({ passwordHash })
  assert.equal(newProcess.authenticated({ headers: { cookie } }), false)
  const next = await login({ password }, { cookie })
  const rotated = next.headers.get('set-cookie').split(';')[0]
  assert.notEqual(rotated, cookie)
  assert.equal(await status(cookie), 401)
  assert.equal(await status(rotated), 200)
  assert.equal((await logout(rotated)).status, 200)
  assert.equal(await status(rotated), 401)
})

test('sesión local con caducidad por inactividad y límite absoluto', async t => {
  const { login, status, advance } = await fixture(t, false)
  const header = (await login()).headers.get('set-cookie')
  assert.match(header, /^wav-local=/)
  assert.doesNotMatch(header, /Secure/)
  const cookie = header.split(';')[0]
  advance(20 * minute)
  assert.equal(await status(cookie, { 'X-Panel-Poll': '1' }), 200)
  advance(10 * minute)
  assert.equal(await status(cookie), 401)
  const next = (await login()).headers.get('set-cookie').split(';')[0]
  for (let i = 0; i < 23; i++) {
    advance(20 * minute)
    assert.equal(await status(next), 200)
  }
  advance(20 * minute)
  assert.equal(await status(next), 401)
})

test('límite de fallos por IP sin confiar en X-Forwarded-For y desbloqueo', async t => {
  const { login, advance } = await fixture(t)
  for (let i = 0; i < 5; i++) {
    const res = await login({ password: password + 'x' }, { 'X-Forwarded-For': '192.0.2.' + i })
    assert.equal(res.status, 401)
    assert.equal(res.headers.has('set-cookie'), false)
  }
  const blocked = await login()
  assert.equal(blocked.status, 429)
  assert.equal(blocked.headers.get('retry-after'), '900')
  advance(15 * minute)
  assert.equal((await login()).status, 200)
})
