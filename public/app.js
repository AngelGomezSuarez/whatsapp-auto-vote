import { icon } from './activity.js'
import { createPanel } from './panel.js'

const byId = id => document.getElementById(id)
const show = (id, visible) => { byId(id).hidden = !visible }
const text = (id, value) => { byId(id).textContent = value }

let theme
try { theme = localStorage.getItem('theme') } catch {}
const { refresh, clearCode, clearCodeAfter, toast, currentPage } = createPanel(api, {
  theme,
  saveTheme(value) { try { localStorage.setItem('theme', value) } catch {} }
})

async function api(path, body, automatic = false) {
  const headers = { 'X-Requested-With': 'WhatsAppAutoVote' }
  if (body) headers['Content-Type'] = 'application/json'
  if (automatic) headers['X-Panel-Poll'] = '1'
  let response, result
  try {
    response = await fetch('/api/' + path, {
      method: body ? 'POST' : 'GET',
      cache: 'no-store',
      credentials: 'same-origin',
      mode: 'same-origin',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(path === 'pair' || path === 'groups' ? 60000 : 15000)
    })
    result = await response.json()
  } catch {
    throw new Error('No se pudo confirmar la operación. Comprueba la conexión.')
  }
  if (response.status === 401 && path !== 'login') {
    // Recargar elimina los datos privados del panel y comprueba la sesión.
    byId('dashboard').hidden = true
    document.querySelector('dialog[open]')?.close()
    location.reload()
  }
  if (!response.ok) throw new Error(result.error || 'No se pudo completar la operación.')
  return result
}

async function boot() {
  try {
    const session = await api('session')
    if (session.authenticated || session.demo) return refresh()
    show('startup', false)
    show('login', true)
  } catch {
    byId('startup').querySelector('p').textContent = 'No se pudo conectar al servidor. Reintentando…'
    setTimeout(boot, 5000)
  }
}

byId('reveal').onclick = () => {
  const input = byId('password')
  const reveal = input.type === 'password'
  input.type = reveal ? 'text' : 'password'
  byId('reveal').setAttribute('aria-label', reveal ? 'Ocultar contraseña' : 'Mostrar contraseña')
  byId('reveal').replaceChildren(icon(reveal ? 'eye-off' : 'eye'))
}

byId('loginForm').onsubmit = async event => {
  event.preventDefault()
  const button = byId('loginForm').querySelector('.primary')
  button.disabled = true
  text('loginError', '')
  try {
    await api('login', { password: byId('password').value })
    byId('loginForm').reset()
    show('login', false)
    show('startup', true)
    await refresh()
  } catch (error) {
    text('loginError', error.message)
  } finally {
    button.disabled = false
  }
}

byId('logout').onclick = async () => {
  try {
    await api('logout', {})
    location.reload()
  } catch (error) {
    toast(error.message)
  }
}

byId('pairForm').onsubmit = async event => {
  event.preventDefault()
  const phone = byId('phone').value.trim().replace(/^\+/, '')
  if (!/^[1-9]\d{8,14}$/.test(phone)) return text('pairError', 'Escribe entre 9 y 15 dígitos, incluido el prefijo.')
  const submit = byId('pairForm').querySelector('button')
  submit.disabled = true
  text('pairError', '')
  clearCode()
  try {
    const { code, expiresIn } = await api('pair', { phone })
    if (currentPage() !== 'conexion' || byId('pairForm').hidden || document.hidden) return
    text('code', code)
    show('pairResult', true)
    clearCodeAfter(Math.min(60, expiresIn) * 1000)
  } catch (error) {
    text('pairError', error.message)
  } finally {
    submit.disabled = false
  }
}

byId('reconnect').onclick = async () => {
  byId('reconnect').disabled = true
  text('pairError', '')
  try {
    await api('reconnect', {})
    refresh()
  } catch (error) {
    text('pairError', error.message)
  } finally {
    byId('reconnect').disabled = false
  }
}

boot()
