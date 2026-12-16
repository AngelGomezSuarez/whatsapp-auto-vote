import { duration, icon, renderFeed } from './activity.js'

// Las dos vistas comparten controles y presentación. Cada una aporta su propio
// origen de datos. El cliente HTTP solo se importa en la aplicación privada.
export function createPanel(api, { isolated = false, theme, saveTheme } = {}) {
  const byId = id => document.getElementById(id)
  const show = (id, visible) => { if (byId(id)) byId(id).hidden = !visible }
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

  setTheme(theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'))
  byId('theme').onclick = () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
    setTheme(next)
    saveTheme?.(next)
  }

  function toast(message) {
    clearTimeout(toastTimer)
    text('toast', message)
    show('toast', true)
    toastTimer = setTimeout(() => show('toast', false), 4000)
  }

  function clearCode() {
    if (isolated) return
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
    if (!pairable && !isolated) {
      clearCode()
      text('pairError', '')
    }
    text('connectionTitle', demo ? 'Modo de demostración' : 'WhatsApp ' + state)
    let description = 'El servidor intentará restablecer la conexión automáticamente.'
    if (linked) description = 'La sesión está vinculada. Puedes cerrar esta ventana y el bot seguirá funcionando en el servidor.'
    if (pairable) description = 'Solicita un código para vincular tu cuenta de WhatsApp.'
    if (demo) description = 'Los grupos, encuestas y confirmaciones son ficticios. Puedes probar tus reglas desde el resumen sin vincular una cuenta.'
    if (isolated) description = 'Todo ocurre en esta pestaña. Los grupos, encuestas y recibos son ficticios. Pulsa «Simular encuesta» en el resumen para probar tus reglas o «Restablecer» para recuperar los datos de ejemplo.'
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
    if (isolated) {
      wa.textContent = 'WhatsApp simulado'
      text('server', 'Datos ficticios')
    }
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
      if (revision === current && !isolated) polling = setTimeout(refresh, 5000)
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearCode()
      clearTimeout(polling)
    } else if (status) refresh()
  })
  window.addEventListener('pageshow', event => { if (event.persisted) location.reload() })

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
    if (isolated && dirty) return toast('Guarda los cambios antes de simular la encuesta.')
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
      await refresh()
      if (isolated && matchMedia('(max-width: 880px)').matches) {
        byId('recent').closest('section').scrollIntoView({ block: 'start' })
      }
    } catch (error) {
      text('testError', error.message)
    } finally {
      submit.disabled = false
    }
  }

  if (isolated) {
    const timer = setInterval(() => {
      if (status && !document.hidden) text('uptime', uptime(++status.uptime))
    }, 1000)
    window.addEventListener('pagehide', () => clearInterval(timer), { once: true })
  }

  function resetView() {
    dirty = false
    groupNames.clear()
    limit = 25
    byId('filter').value = 'all'
    byId('search').value = ''
    byId('testForm').reset()
    text('configError', '')
    for (const id of ['recent', 'history']) byId(id).querySelectorAll('details').forEach(row => { row.open = false })
    if (location.hash !== '#resumen') location.hash = 'resumen'
    refresh()
    toast('Datos de demostración restablecidos')
  }

  function clearCodeAfter(ms) {
    clearTimeout(codeTimer)
    codeTimer = setTimeout(clearCode, ms)
  }

  return { refresh, resetView, clearCode, clearCodeAfter, toast, currentPage: () => page }
}
