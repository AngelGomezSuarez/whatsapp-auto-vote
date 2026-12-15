import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const derive = promisify(scrypt)
const params = { N: 65536, r: 8, p: 2, maxmem: 80 * 1024 * 1024 }
const prefix = `scrypt:${params.N}:${params.r}:${params.p}:`
const minute = 60_000
const idle = 30 * minute
const lifetime = 8 * 60 * minute
const windowMs = 15 * minute

function validLength(value, min) {
  if (typeof value !== 'string' || value.length > 256) return false
  const length = [...value].length
  return length >= min && length <= 128 && value.isWellFormed() && !/\p{Cc}/u.test(value)
}

export async function hashPassword(password) {
  if (!validLength(password, 15) || !password.trim()) {
    throw new Error('Usa entre 15 y 128 caracteres, sin caracteres de control.')
  }
  const salt = randomBytes(16)
  const key = await derive(password, salt, 32, params)
  return prefix + salt.toString('base64url') + ':' + key.toString('base64url')
}

function parseHash(value) {
  const encoded = typeof value === 'string' ? value.trim() : ''
  if (encoded.startsWith(prefix) && encoded.length === prefix.length + 66) {
    const [salt, key] = encoded.slice(prefix.length).split(':').map(s => Buffer.from(s, 'base64url'))
    if (salt.length === 16 && key?.length === 32 &&
        encoded === prefix + salt.toString('base64url') + ':' + key.toString('base64url')) {
      return { salt, key }
    }
  }
  throw new Error('Hash de administrador ausente o inválido. Ejecuta npm run password.')
}

// Host ya se ha validado en web.js. Una cookie del móvil no sirve para
// autenticar ni cerrar una sesión desde el otro nombre del panel.
const digest = (req, token) => createHash('sha256')
  .update(req.headers.host || '').update('\0').update(token).digest('hex')

export function createAuth({ passwordHash, secure = true, now = Date.now }) {
  const { salt, key } = parseHash(passwordHash)
  const name = secure ? '__Host-wav' : 'wav-local'
  const cookie = { httpOnly: true, secure, sameSite: 'strict', path: '/' }
  const sessions = new Map()
  let failures = []
  let busy = false

  function sessionId(req) {
    const entries = (req.headers.cookie || '').split(';')
      .map(s => s.trim()).filter(s => s.startsWith(name + '='))
    if (entries.length !== 1) return
    const token = entries[0].slice(name.length + 1)
    if (/^[A-Za-z0-9_-]{43}$/.test(token)) return digest(req, token)
  }

  function pruneSessions(time) {
    for (const [id, session] of sessions) {
      if (time >= session.until || time - session.last >= idle) sessions.delete(id)
    }
  }

  function authenticated(req) {
    const time = now()
    pruneSessions(time)
    const session = sessions.get(sessionId(req))
    if (!session) return false
    // Los sondeos en segundo plano no deben mantener abierta la sesión.
    if (req.headers['x-panel-poll'] !== '1') session.last = time
    return true
  }

  function requireAuth(req, res, next) {
    if (authenticated(req)) return next()
    return res.status(401).json({ error: 'Inicia sesión para acceder al panel.' })
  }

  function limited(res, seconds) {
    return res.set('Retry-After', String(seconds)).status(429)
      .json({ error: 'Demasiados intentos. Espera antes de volver a intentarlo.' })
  }

  async function login(req, res) {
    const password = req.body?.password
    if (!validLength(password, 1) || !Object.hasOwn(req.body, 'password') || Object.keys(req.body).length !== 1) {
      return res.status(400).json({ error: 'Formato de contraseña incorrecto.' })
    }
    const time = now()
    const ip = req.ip
    // La lista nunca supera el límite global. No se crea una entrada por cada IP nueva.
    failures = failures.filter(f => time - f.at < windowMs)
    const local = failures.filter(f => f.ip === ip)
    const blocked = local.length >= 5 ? local[0] : failures.length >= 30 && failures[0]
    if (blocked) return limited(res, Math.ceil((blocked.at + windowMs - time) / 1000))
    // Un solo scrypt a la vez para acotar la memoria, incluso con peticiones en paralelo.
    if (busy) return limited(res, 1)
    busy = true
    let candidate
    try {
      candidate = await derive(password, salt, 32, params)
    } catch {
      return res.status(503).json({ error: 'No se pudo verificar la contraseña.' })
    } finally {
      busy = false
    }
    const at = now()
    if (!timingSafeEqual(candidate, key)) {
      failures.push({ at, ip })
      return res.status(401).json({ error: 'Contraseña incorrecta.' })
    }
    failures = failures.filter(f => f.ip !== ip)
    sessions.delete(sessionId(req))
    pruneSessions(at)
    if (sessions.size >= 8) sessions.delete(sessions.keys().next().value)
    const token = randomBytes(32).toString('base64url')
    sessions.set(digest(req, token), { last: at, until: at + lifetime })
    return res.cookie(name, token, { ...cookie, maxAge: lifetime }).json({ ok: true })
  }

  function logout(req, res) {
    sessions.delete(sessionId(req))
    return res.clearCookie(name, cookie).json({ ok: true })
  }

  return { login, logout, requireAuth, authenticated }
}
