import { duration, icon, renderFeed } from './activity.js'

const byId = id => document.getElementById(id)
const show = (id, visible) => { byId(id).hidden = !visible }
const text = (id, value) => { byId(id).textContent = value }
const normalize = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('es').trim()
const configForm = byId('configForm')
const enabled = byId('enabled')
const pages = { resumen: 'Panel de control', actividad: 'Actividad', conexion: 'Conexión' }
let status
let page
let dirty = false
let saving = false
let selectedIds = []
let groupNames = new Map()
let limit = 25
let toastTimer
let codeTimer
let polling
let revision = 0
let interacted = false

document.querySelectorAll('[data-icon]').forEach(node => node.replaceWith(icon(node.dataset.icon)))

function setTheme(theme) {
  document.documentElement.dataset.theme = theme
  const dark = theme === 'dark'
  const toggle = byId('theme')
  toggle.replaceChildren(icon(dark ? 'sun' : 'moon'))
  toggle.title = dark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'
  toggle.setAttribute('aria-label', toggle.title)
}

let savedTheme
try { savedTheme = localStorage.getItem('theme') } catch {}
setTheme(savedTheme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'))
byId('theme').onclick = () => {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
  setTheme(theme)
  try { localStorage.setItem('theme', theme) } catch {}
}

function toast(message) {
  clearTimeout(toastTimer)
  text('toast', message)
  show('toast', true)
  toastTimer = setTimeout(() => show('toast', false), 4000)
}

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

function clearCode() {
  clearTimeout(codeTimer)
  text('code', '')
  byId('phone').value = ''
  show('pairResult', false)
}

function renderConnection() {
  const { state, demo } = status
  const pairable = ['sin vincular', 'sesión cerrada'].includes(state) && !demo
  const linked = state === 'conectado'
  const needHelp = pairable || ['error', 'desconectado'].includes(state)
  show('pairForm', pairable)
  show('reconnect', !demo && !linked && !['iniciando', 'reconectando', 'sin vincular'].includes(state))
  show('linkNotice', needHelp && page !== 'conexion')
  if (!pairable) {
    clearCode()
    text('pairError', '')
  }
  text('connectionTitle', demo ? 'Modo de demostración' : 'WhatsApp ' + state)
  let description = 'El servidor intentará restablecer la conexión automáticamente.'
  if (linked) description = 'La sesión está vinculada. Puedes cerrar esta ventana y el bot seguirá funcionando en el servidor.'
  if (pairable) description = 'Solicita un código para vincular tu cuenta de WhatsApp.'
  if (demo) description = 'Los grupos, encuestas y confirmaciones son ficticios. Puedes probar tus reglas desde el resumen sin vincular una cuenta.'
  text('connectionText', description)
}

function renderActivity() {
  if (page === 'resumen') {
    renderFeed(byId('recent'), status.activity.slice(0, 6))
  } else if (page === 'actividad') {
    const filter = byId('filter').value
    const list = status.activity.filter(item => filter === 'all' || item.tipo === filter)
    renderFeed(byId('history'), list.slice(0, limit))
    show('paging', limit < list.length)
  }
}

function navigate() {
  if (!status) return
  const route = location.hash.slice(1)
  page = Object.hasOwn(pages, route) ? route : 'resumen'
  for (const id of Object.keys(pages)) show(id, id === page)
  for (const link of byId('nav').children) {
    if (link.hash === '#' + page) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  }
  text('pageTitle', pages[page])
  document.title = pages[page] + ' · WhatsApp Auto Vote'
  show('simulate', status.demo && page === 'resumen')
  if (page !== 'conexion') clearCode()
  renderConnection()
  renderActivity()
  window.scrollTo(0, 0)
}
window.addEventListener('hashchange', navigate)
byId('filter').onchange = () => { limit = 25; renderActivity() }
byId('more').onclick = () => { limit += 25; renderActivity() }

function uptime(seconds) {
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor(seconds / 3600) % 24
  const minutes = Math.floor(seconds / 60) % 60
  if (days) return days + ' d ' + hours + ' h ' + minutes + ' min'
  if (hours) return hours + ' h ' + minutes + ' min'
  return minutes + ' min ' + Math.floor(seconds % 60) + ' s'
}

function renderSelection() {
  const names = selectedIds.map(id => groupNames.get(id) || 'Grupo guardado')
  text('selection', names.length > 2 ? names[0] + ' y ' + (names.length - 1) + ' más' : names.join(', ') || 'Seleccionar grupos')
}

function renderAnswer() {
  const match = configForm.elements.mode.value === 'match'
  show('answer', match)
  byId('answer').required = match
}

function renderConfig(config) {
  enabled.setAttribute('aria-checked', String(config.enabled))
  enabled.firstElementChild.textContent = config.enabled ? 'Activado' : 'Desactivado'
  if (!dirty) {
    selectedIds = [...config.groups]
    byId('keywords').value = config.keywords
    byId('answer').value = config.answer
    configForm.elements.mode.value = config.mode
    byId('delay').value = config.delayMs / 1000
    byId('slider').value = config.delayMs
    renderSelection()
    renderAnswer()
  }
}

function connectionAvailable(online) {
  text('server', online ? 'Servidor en línea' : 'Servidor sin conexión')
  byId('server').dataset.state = online ? 'ok' : 'bad'
  const wa = byId('waStatus')
  wa.textContent = 'WhatsApp ' + (online ? status.state : 'sin datos')
  wa.dataset.state = online && status.state === 'conectado' ? 'ok' : 'warn'
  show('offline', !online)
  enabled.disabled = byId('save').disabled = saving || !online
  byId('simulate').disabled = !online
  byId('choose').disabled = !online
  if (!online) clearCode()
}

function render(data) {
  const first = !status
  status = data
  for (const group of data.selected) groupNames.set(group.id, group.name)
  connectionAvailable(true)
  text('uptime', uptime(data.uptime))
  for (const field of ['sent', 'delivered', 'unknown', 'errors']) text(field, data.stats[field])
  text('avgSendMs', duration(data.stats.avgSendMs))
  renderConfig(data.config)
  if (first) {
    show('startup', false)
    show('login', false)
    show('dashboard', true)
    show('nav', true)
    show('demo', data.demo)
    show('logout', !data.demo)
    navigate()
  } else {
    renderActivity()
    renderConnection()
  }
}

// Las consultas periódicas no prolongan una sesión inactiva ni pisan cambios locales.
for (const name of ['pointerdown', 'keydown']) {
  document.addEventListener(name, () => { interacted = true }, { passive: true })
}
async function refresh() {
  clearTimeout(polling)
  if (document.hidden && status) return
  const current = ++revision
  try {
    const data = await api('status', undefined, Boolean(status) && !interacted)
    if (revision !== current) return
    interacted = false
    render(data)
  } catch {
    if (revision !== current) return
    if (status) connectionAvailable(false)
    else byId('startup').querySelector('p').textContent = 'No se pudo abrir el panel. Reintentando…'
  } finally {
    if (revision === current) polling = setTimeout(refresh, 5000)
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    clearCode()
    clearTimeout(polling)
  } else if (status) refresh()
})
window.addEventListener('pageshow', event => { if (event.persisted) location.reload() })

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

configForm.oninput = () => {
  dirty = true
  text('configError', '')
  renderAnswer()
}
byId('delay').oninput = () => { byId('slider').value = Math.round(byId('delay').valueAsNumber * 1000) }
byId('slider').oninput = () => { byId('delay').value = byId('slider').valueAsNumber / 1000 }

async function saveConfig(toggle) {
  if (saving) return
  text('configError', '')
  if (toggle && !status.config.enabled && dirty) {
    text('configError', 'Guarda los cambios antes de activar la votación.')
    return
  }
  const payload = toggle ? { enabled: !status.config.enabled } : {
    enabled: status.config.enabled,
    groups: selectedIds,
    keywords: byId('keywords').value.trim(),
    mode: configForm.elements.mode.value,
    answer: byId('answer').value.trim(),
    delayMs: Math.round(byId('delay').valueAsNumber * 1000)
  }
  saving = true
  enabled.disabled = true
  configForm.inert = true
  byId('save').disabled = true
  try {
    const { config } = await api(toggle ? 'enabled' : 'config', payload)
    if (!toggle) dirty = false
    status.config = config
    renderConfig(config)
    toast(toggle ? (config.enabled ? 'Votación activada' : 'Votación desactivada') : 'Cambios guardados')
  } catch (error) {
    text('configError', error.message)
  } finally {
    saving = false
    configForm.inert = false
    enabled.disabled = byId('save').disabled = false
    refresh()
  }
}
enabled.onclick = () => saveConfig(true)
configForm.onsubmit = event => { event.preventDefault(); saveConfig(false) }

for (const button of document.querySelectorAll('.close')) {
  button.onclick = () => button.closest('dialog').close()
}
async function groups() {
  const list = await api('groups')
  for (const { id, name } of list) groupNames.set(id, name)
  return list
}

byId('choose').onclick = async () => {
  const box = byId('groupsDialog')
  const list = byId('groupList')
  const confirm = byId('acceptGroups')
  byId('search').value = ''
  confirm.disabled = true
  text('groupError', '')
  text('groupList', 'Cargando grupos…')
  box.showModal()
  try {
    const available = await groups()
    const ids = new Set([...selectedIds, ...available.map(group => group.id)])
    list.replaceChildren()
    const fragment = document.createDocumentFragment()
    for (const id of ids) {
      const row = document.createElement('label')
      const input = document.createElement('input')
      input.type = 'checkbox'
      input.value = id
      input.checked = selectedIds.includes(id)
      row.append(input, groupNames.get(id) || 'Grupo guardado')
      fragment.append(row)
    }
    list.append(fragment)
    if (!ids.size) text('groupList', 'No se encontraron grupos.')
    confirm.disabled = false
    byId('search').oninput()
  } catch (error) {
    text('groupList', '')
    text('groupError', error.message)
  }
}
byId('search').oninput = () => {
  const query = normalize(byId('search').value)
  for (const row of byId('groupList').children) row.hidden = !normalize(row.textContent).includes(query)
}
byId('acceptGroups').onclick = () => {
  const chosen = Array.from(byId('groupList').querySelectorAll('input:checked'), item => item.value)
  if (chosen.length > 50) return text('groupError', 'Puedes elegir hasta 50 grupos.')
  selectedIds = chosen
  dirty = true
  renderSelection()
  text('configError', '')
  byId('groupsDialog').close()
}

byId('simulate').onclick = async () => {
  if (!status.demo) return
  const selector = byId('testGroup')
  const submit = byId('testForm').querySelector('button')
  submit.disabled = true
  selector.replaceChildren()
  text('testError', '')
  byId('testDialog').showModal()
  try {
    const { config } = status
    for (const { id, name } of await groups()) selector.add(new Option(name, id))
    if (config.groups.length) selector.value = config.groups[0]
    byId('testTitle').value = config.keywords.split(',')[0].trim() + ' del sábado'
    const answer = config.mode === 'match' ? config.answer : 'Sí'
    byId('options').value = normalize(answer) === 'no' ? 'Sí, ' + answer : answer + ', No'
    submit.disabled = false
  } catch (error) {
    text('testError', error.message)
  }
}

byId('testForm').onsubmit = async event => {
  event.preventDefault()
  if (!status.demo) return
  const submit = byId('testForm').querySelector('button')
  submit.disabled = true
  const payload = {
    title: byId('testTitle').value.trim(),
    options: byId('options').value.split(',').map(s => s.trim()),
    group: byId('testGroup').value
  }
  try {
    const result = await api('simulate', payload)
    byId('testDialog').close()
    toast(result.message)
    refresh()
  } catch (error) {
    text('testError', error.message)
  } finally {
    submit.disabled = false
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
    if (page !== 'conexion' || byId('pairForm').hidden || document.hidden) return
    text('code', code)
    show('pairResult', true)
    codeTimer = setTimeout(clearCode, Math.min(60, expiresIn) * 1000)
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
