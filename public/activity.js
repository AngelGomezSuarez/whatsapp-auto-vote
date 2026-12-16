const types = {
  sent: ['Enviado', 'send', 'blue'],
  delivered: ['Con entrega', 'double', 'green'],
  read: ['Leído', 'double', 'green'],
  sync: ['Sincronizado', 'phone', 'blue'],
  pending: ['Pendiente', 'clock', 'amber'],
  unknown: ['Desconocido', 'unknown', 'amber'],
  error: ['Error', 'error', 'red'],
  info: ['Sistema', 'info', '']
}
const timings = {
  delayMs: 'Espera y cifrado',
  sendMs: 'Envío',
  syncMs: 'Sincronización propia',
  deliveryMs: 'Primera entrega',
  readMs: 'Primera lectura'
}
const milliseconds = new Intl.NumberFormat('es-ES', { useGrouping: 'always' })
const seconds = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 })
const date = new Intl.DateTimeFormat('es-ES', { dateStyle: 'medium', timeStyle: 'medium' })
const shortDate = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short' })
const shortTime = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' })

export function duration(ms) {
  if (!Number.isFinite(ms)) return '—'
  return ms < 1000 ? Math.round(ms) + ' ms' : seconds.format(ms / 1000) + ' s'
}

export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  const use = document.createElementNS(ns, 'use')
  use.setAttribute('href', (document.getElementById('glyphs') ? '#glyph-' : '/icons.svg#') + name)
  svg.append(use)
  svg.setAttribute('aria-hidden', 'true')
  return svg
}

function element(tag, style = '', text = '') {
  const el = document.createElement(tag)
  el.className = style
  el.textContent = text
  return el
}

function eventRow(item) {
  const [label, glyph, tone] = types[item.tipo] ?? types.info
  const details = element('details')
  const row = element('summary')
  const badge = element('span', 'icon-box ' + tone)
  badge.append(icon(glyph))
  const main = element('span', 'main-event')
  const extra = [item.group, item.option && '«' + item.option + '»']
  if (Number.isFinite(item.sendMs)) extra.push('Envío ' + duration(item.sendMs))
  const subtitle = extra.filter(Boolean).join(' · ')
  main.append(element('span', 'title', item.text))
  if (subtitle) main.append(element('span', 'subtitle', subtitle))
  const when = new Date(item.at)
  const today = new Date().toDateString() === when.toDateString()
  const time = element('time', '', (today ? shortTime : shortDate).format(when))
  time.dateTime = when.toISOString()
  time.title = date.format(when)
  row.append(badge, main, element('span', 'pill ' + tone, label), time, icon('down'))
  const metadata = element('div', 'metadata')
  metadata.append(element('span', '', time.title))
  for (const [field, title] of Object.entries(timings)) {
    if (Number.isFinite(item[field])) {
      metadata.append(element('span', '', title + ' ' + milliseconds.format(item[field]) + ' ms'))
    }
  }
  if (item.detail) metadata.append(element('p', '', item.detail))
  details.append(row, metadata)
  return details
}

// Conservar los detalles abiertos y el foco durante las actualizaciones.
const snapshots = new WeakMap()
export function renderFeed(feed, items) {
  const previous = snapshots.get(feed)
  const day = new Date().toDateString()
  const serialized = JSON.stringify(items)
  if (previous?.day === day && previous.serialized === serialized) return
  const next = new Map()
  const fragment = document.createDocumentFragment()
  const focus = feed.contains(document.activeElement) && document.activeElement
  for (const item of items) {
    const key = JSON.stringify([item.at, item.text, item.group, item.option])
    const old = previous?.rows.get(key)
    const row = eventRow(item)
    row.open = old?.open ?? false
    next.set(key, row)
    fragment.append(row)
    if (focus && old?.contains(focus)) row.firstElementChild.setAttribute('data-refocus', 'true')
  }
  if (items.length === 0) {
    const empty = element('p', 'empty')
    empty.append(icon('history'), 'Sin actividad para mostrar')
    fragment.append(empty)
  }
  feed.replaceChildren(fragment)
  feed.querySelector('[data-refocus]')?.focus({ preventScroll: true })
  snapshots.set(feed, { day, serialized, rows: next })
}
