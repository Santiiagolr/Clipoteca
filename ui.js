'use strict'
const $ = (s) => document.querySelector(s)
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
const ico = (n) => `<img class="ico" src="/icons/${n}.svg" alt="">`
const themeKey = 'clipoteca:tema'
const themeToggle = $('#themeToggle')
function applyTheme(dark) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  themeToggle.innerHTML = ico(dark ? 'sun' : 'moon')
  themeToggle.title = dark ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'
  themeToggle.setAttribute('aria-label', themeToggle.title)
}
let savedTheme
try {
  savedTheme = localStorage.getItem(themeKey)
} catch {}
applyTheme(savedTheme !== 'light')
themeToggle.onclick = () => {
  applyTheme(document.documentElement.dataset.theme !== 'dark')
  try {
    localStorage.setItem(themeKey, document.documentElement.dataset.theme)
  } catch {}
}
const bytes = (n) =>
  new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 }).format(
    n >= 1e9 ? n / 1e9 : n >= 1e6 ? n / 1e6 : n / 1000,
  ) + (n >= 1e9 ? ' GB' : n >= 1e6 ? ' MB' : ' KB')
function date(s) {
  if (!s) return ''
  const iso = String(s).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3')
  const fecha = new Date(iso.length === 10 ? iso + 'T12:00' : iso)
  return Number.isNaN(+fecha) ? '' : new Intl.DateTimeFormat('es-AR', { dateStyle: 'medium' }).format(fecha)
}
const explicacion = {
  Proyecto: 'Contenido propio que puede usarse como destino de un enlace.',
  Reel: 'Se creó un reel a partir de este post.',
  Carrusel: 'Se creó un carrusel a partir de este post.',
  Historia: 'Ficha marcada para preparar una historia o que ya tiene una asociada.',
  Utilizado: 'Esta publicación ya se usó en un proyecto.',
  'Por utilizar': 'Publicación pendiente de usar en una producción.',
  Referencia: 'Publicación guardada para consultar.',
  Reservado: 'Publicación reservada para una producción en curso.',
}
const tag = (s, descripcion = explicacion[s] || s) =>
  `<span class="tag" data-state="${esc(s)}" title="${esc(descripcion)}">${s === 'Proyecto' ? ico('folder') : ''}${esc(s)}</span>`
const esProyecto = (r) => r.propia && !r.archivada
const empty = (icon, title, desc, html = '') =>
  `<div class="empty">${ico(icon)}<h2>${esc(title)}</h2><p>${esc(desc)}</p>${html}</div>`
const button = (id, txt = 'Ver referencia') => `<button data-id="${esc(id)}">${esc(txt)}</button>`
let timer,
  view,
  last,
  limit = 36,
  version = 0,
  previewNum = 0,
  actual,
  activeTab,
  texts,
  closed = false
function notify(msg) {
  const toast = $('#toast')
  const parent = $('dialog#herramientas[open]') || document.querySelector('dialog[open]') || document.body
  parent.append(toast)
  toast.textContent = msg
  toast.hidden = false
  clearTimeout(timer)
  timer = setTimeout(() => (toast.hidden = true), 4500)
}
async function api(key, data = {}) {
  const res = await fetch('/api/' + key, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Clipoteca': 'local' },
    body: JSON.stringify(data),
  })
  const r = await res.json()
  if (!res.ok) throw Error(r.error)
  return r
}
window.addEventListener('unhandledrejection', (ev) => notify(ev.reason.message || String(ev.reason)))
const cuenta = (r) =>
  r.autor
    ? (/^[\w.]+$/.test(r.autor) ? '@' : '') + r.autor
    : r.origen === 'Catálogo'
      ? 'Catálogo local'
      : 'Archivo local'
const tipo = (r) =>
  r.tipo === 'Carrusel'
    ? r.cantidad + ' placas'
    : r.duracion
      ? Math.floor(r.duracion / 60) + ':' + String(Math.floor(r.duracion % 60)).padStart(2, '0')
      : r.tipo
const resumen = (r) =>
  `<span class="sub">${ico(r.tipo === 'Carrusel' ? 'layers' : r.tipo === 'Foto' ? 'image' : 'clapperboard')}${esc(cuenta(r))} · ${esc(tipo(r))}</span>`
const names = {
  referencias: 'Referencias',
  proyectos: 'Mis proyectos',
  utilizados: 'Utilizados',
  produccion: 'Por utilizar',
}
const tipos = ['Carrusel', 'Reel', 'Foto', 'Proyecto']
const defaultShelf = $('.folders [data-shelf]').dataset.shelf
let shelf = defaultShelf,
  hiddenTypes = [],
  selecting = false,
  visible = [],
  recent = [],
  pendingDelete = [],
  busy = false
const selected = new Map()
const destinos = {
  enlazarHistoria: { tipo: 'historia', campo: 'historiaEnlazada', mensaje: 'Historia enlazada' },
  enlazarReel: { tipo: 'reel', campo: 'reelEnlazado', mensaje: 'Reel enlazado' },
  enlazarCarrusel: { tipo: 'carrusel', campo: 'carruselEnlazado', mensaje: 'Carrusel enlazado' },
}
const commands = {
  enlazarHistoria: ['link-2', 'Enlazar con Historia'],
  enlazarReel: ['link-2', 'Enlazar con Reel'],
  enlazarCarrusel: ['link-2', 'Enlazar con Carrusel'],
  historia: ['tag', 'Agregar etiqueta Historia'],
  quitarHistoria: ['tag', 'Quitar etiqueta Historia'],
  reel: ['tag', 'Agregar etiqueta Reel'],
  quitarReel: ['tag', 'Quitar etiqueta Reel'],
  carrusel: ['tag', 'Agregar etiqueta Carrusel'],
  quitarCarrusel: ['tag', 'Quitar etiqueta Carrusel'],
  utilizar: ['clapperboard', 'Marcar como Por utilizar'],
  consulta: ['images', 'Marcar como Referencia'],
  utilizado: ['check', 'Marcar como Utilizado'],
  liberar: ['undo-2', 'Liberar reserva'],
  utilizados: ['check', 'Mover a Utilizados'],
  restaurar: ['folder-input', 'Volver a Mis proyectos'],
  proyectos: ['folder-input', 'Mover a Mis proyectos'],
  referencias: ['folder-output', 'Sacar de Mis proyectos'],
  eliminar: ['trash-2', 'Eliminar'],
}
const cambios = { utilizar: 'Por utilizar', consulta: 'Referencia', utilizado: 'Utilizado' }
function actions(rows, source) {
  const own = rows.every(esProyecto)
  const canMove = rows.every((x) => !x.archivada && x.origen !== 'Catálogo' && !x.reservada)
  const actions = []
  if (
    source !== 'detail' &&
    !own &&
    rows.length &&
    rows.every((x) => x.origen !== 'Catálogo' && !x.tarea && x.estado !== 'Utilizado')
  ) {
    for (const [key, state] of Object.entries(cambios)) {
      if (rows.every((x) => x.estado !== state)) actions.push(key)
    }
  }
  if (source !== 'bulk' && rows.length === 1) {
    const [r] = rows
    const puedeMarcar = own || ['Por utilizar', 'Utilizado'].includes(r.estado)
    for (const nombre of ['Historia', 'Reel', 'Carrusel']) {
      const campo = nombre.toLowerCase()
      // Reel y Carrusel ya tienen etiqueta automática cuando existe el enlace.
      if (nombre !== 'Historia' && r[campo + 'Enlazado']) continue
      if (r[campo]) actions.push('quitar' + nombre)
      else if (puedeMarcar) actions.push(campo)
    }
    if (!esProyecto(r)) actions.push(...Object.keys(destinos))
  }
  if (rows.length && rows.every((x) => x.reservada)) actions.push('liberar')
  if (rows.length && rows.every((x) => x.propia && x.archivada)) actions.push('restaurar')
  if (rows.length && own && rows.every((x) => x.estado === 'Utilizado' && x.proyecto))
    actions.push('utilizados')
  else if (rows.length && canMove) actions.push(own ? 'referencias' : 'proyectos')
  actions.push('eliminar')
  return actions
    .map((key) => {
      const [icon, name] = commands[key]
      return `<button data-org="${key}" data-source="${source}" class="${key === 'eliminar' ? 'remove' : ''}" ${rows.length ? '' : 'disabled'}>${ico(icon)}${name}</button>`
    })
    .join('')
}
const editable = (r) => !['Pendiente', 'Procesando'].includes(r.tarea)
const insigniaEnlace = (tipo, texto) =>
  `<span class="enlace-${tipo}" role="img" aria-label="${texto}" title="${texto}"></span>`
function etiquetas(r, tarjeta = false) {
  const proyecto = esProyecto(r)
  const ocultarEstado = tarjeta && r.estado === 'Utilizado' && shelf === 'utilizados' && view === 'biblioteca'
  const enlaces =
    (r.reelEnlazado ? insigniaEnlace('reel', 'Este post está enlazado con su reel.') : '') +
    (r.carruselEnlazado ? insigniaEnlace('carrusel', 'Este post está enlazado con su carrusel.') : '') +
    (r.historiaEnlazada ? insigniaEnlace('historia', 'Esta ficha está enlazada con su historia.') : '')
  return (
    (proyecto ? tag('Proyecto') : ocultarEstado ? '' : tag(r.estado)) +
    (r.reelEnlazado ? tag('Reel') : r.reel ? tag('Reel', 'Marcada para crear un reel.') : '') +
    (r.carruselEnlazado ? tag('Carrusel') : r.carrusel ? tag('Carrusel', 'Marcada para crear un carrusel.') : '') +
    (r.historia ? tag('Historia') : '') +
    (enlaces ? `<span class="enlaces">${enlaces}</span>` : '') +
    (r.reservada ? tag('Reservado') : '')
  )
}
function card(r, selection = false) {
  const pick = selection && selecting,
    chosen = selected.has(r.id)
  const mode = pick
    ? `data-pick="${r.id}" aria-pressed="${chosen}" ${editable(r) ? '' : 'disabled'}`
    : `data-id="${r.id}"`
  return `<article class="entry">
  <button class="card" ${mode} title="${esc(r.titulo)}">
   <span class="media">${r.imagen ? `<img loading="lazy" decoding="async" alt="" src="/miniatura/${r.id}">` : ico('book-open')}
   ${pick ? `<span class="pickmark">${ico('check')}</span>` : ''}</span>
   <span class="cardbody"><strong>${esc(r.titulo)}</strong>${resumen(r)}${selection ? extracto(r.coincidencia) : ''}
   <span class="row">${etiquetas(r, true)}<time title="${r.fecha ? 'Publicación' : 'Ingreso a la biblioteca'}">${date(r.fecha || r.descarga)}</time></span></span>
  </button>
  ${
    pick || !editable(r)
      ? ''
      : `<details class="dropdown cardActions"><summary title="Opciones" aria-label="Opciones de ${esc(r.titulo)}">${ico('ellipsis')}</summary>
    <div class="popup">${accionesExtra(r)}${actions([r], 'card:' + r.id)}</div></details>`
  }
  </article>`
}
function filterChoice(name, value, text, colors, checked = false) {
  const type = name === 'tipo' ? 'checkbox' : 'radio'
  const dots = colors.map((color) => `<span class="swatch" data-state="${color}"></span>`).join('')
  return `<label class="tick"><input type="${type}" name="${name}" value="${value}" ${checked ? 'checked' : ''}>${text}${
    dots ? `<span class="swatches" aria-hidden="true">${dots}</span>` : ''
  }</label>`
}
function closeFilter(menu) {
  menu.open = false
  menu.querySelector('summary').focus()
}
function singleFilter(name, choices) {
  const menu = $('#' + name)
  const group = menu.querySelector('[role="radiogroup"]')
  const output = $(`output[for="${name}"]`)
  group.innerHTML = choices
    .map(([value, text, ...colors]) => filterChoice(name, value, text, colors))
    .join('')
  const current = () => group.querySelector('input:checked')
  function update() {
    const choice = current()
    output.value = choice ? choice.parentElement.textContent : output.defaultValue
    menu.classList.toggle('filtered', !!choice)
  }
  function clear() {
    const choice = current()
    if (choice) choice.checked = false
    update()
  }
  group.onchange = () => {
    update()
    filterChange()
  }
  group.onclick = (e) => {
    // Las flechas también generan clics, pero deben permitir recorrer el grupo.
    if (e.target.matches('input') && e.detail) closeFilter(menu)
  }
  group.onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      e.target.click()
      closeFilter(menu)
    }
  }
  menu.querySelector('.filterReset').onclick = () => {
    clear()
    closeFilter(menu)
    filterChange()
  }
  return { clear, value: () => current()?.value || '' }
}
const linkFilter = singleFilter('enlace', [
  ['alguno', 'Con algún enlace'],
  ['reel', 'Solo con reel', 'Reel'],
  ['carrusel', 'Solo con carrusel', 'Carrusel'],
  ['historia', 'Solo con historia', 'Historia'],
  ['ambos', 'Reel e historia', 'Reel', 'Historia'],
  ['reel-carrusel', 'Reel y carrusel', 'Reel', 'Carrusel'],
  ['carrusel-historia', 'Carrusel e historia', 'Carrusel', 'Historia'],
  ['todos', 'Los tres enlaces', 'Reel', 'Carrusel', 'Historia'],
])
const tagFilter = singleFilter('etiqueta', ['Historia', 'Reel', 'Carrusel'].map((t) => [t, t, t]))
function readTypes() {
  try {
    hiddenTypes = JSON.parse(localStorage.getItem('clipoteca:ocultos:' + shelf) || '[]').filter((x) =>
      tipos.includes(x),
    )
  } catch {
    hiddenTypes = []
  }
  typeControls()
}
function typeControls() {
  const shown = tipos.filter((t) => !hiddenTypes.includes(t))
  $('#tiposVisibles').value =
    shown.length === 4 ? 'Todos los tipos' : shown.length === 1 ? shown[0] : shown.length + ' de 4 tipos'
  $('#tipo').classList.toggle('filtered', shown.length !== 4)
  $('#typeChoices').innerHTML = tipos
    .map((t) => {
      const colors = ['Reel', 'Carrusel'].includes(t) ? [t] : []
      return `<div class="row">${filterChoice('tipo', t, t, colors, shown.includes(t))}
        <button class="plain" data-only="${t}" aria-label="Mostrar solo ${t}">Solo</button></div>`
    })
    .join('')
}
function filterChange() {
  limit = 36
  library()
}
function applyTypes(hidden) {
  hiddenTypes = hidden
  try {
    localStorage.setItem('clipoteca:ocultos:' + shelf, JSON.stringify(hiddenTypes))
  } catch {}
  typeControls()
  filterChange()
}
$('#typeChoices').onchange = (e) => {
  const t = e.target.value
  applyTypes(e.target.checked ? hiddenTypes.filter((x) => x !== t) : [...hiddenTypes, t])
  $('#typeChoices input[value="' + t + '"]').focus()
}
$('#allTypes').onclick = () => {
  applyTypes([])
  closeFilter($('#tipo'))
}
function clearFilters() {
  $('#buscar').value = ''
  $('#estado').value = ''
  $('#soloReservadas').checked = false
  linkFilter.clear()
  tagFilter.clear()
}
$('#reset').onclick = () => {
  clearFilters()
  applyTypes([])
}
for (const e of ['#buscar', '#estado', '#soloReservadas']) $(e).oninput = filterChange
function selectedRows() {
  return [...selected.values()]
}
function updateSelection() {
  $('#selection').hidden = !selecting
  $('#select').setAttribute('aria-pressed', String(selecting))
  $('#select').innerHTML = selecting ? ico('x') + 'Cancelar' : ico('square-check') + 'Seleccionar'
  $('#select').disabled = !selecting && !visible.some(editable)
  $('#iniciarPedido').hidden = shelf !== 'produccion' || selecting
  $('#vinculaciones').hidden = shelf !== 'proyectos'
  if (!selecting) return
  const rows = selectedRows()
  $('#picked').textContent = rows.length === 1 ? '1 elemento' : rows.length + ' elementos'
  const available = visible.filter(editable).length
  const marcadas = visible.filter(x => selected.has(x.id)).length
  const ocultas = rows.length - marcadas
  if (ocultas) $('#picked').textContent += ' · ' + ocultas + ' fuera del filtro'
  $('#pickAll').checked = available > 0 && available === marcadas
  $('#pickAll').indeterminate = marcadas > 0 && marcadas < available
  $('#pickAll').disabled = !available
  $('#bulk').innerHTML = accionesSeleccion(rows) + (ocultas ? '' : actions(rows, 'bulk'))
  for (const btn of document.querySelectorAll('#grid [data-pick]'))
    btn.setAttribute('aria-pressed', String(selected.has(btn.dataset.pick)))
}
function drawGrid() {
  $('#productionNote').hidden = shelf !== 'produccion'
  if (visible.length) $('#grid').innerHTML = visible.map((r) => card(r, true)).join('')
  else if (!$('#filtered').hidden)
    $('#grid').innerHTML = empty(
      'search',
      'Sin resultados',
      'Probá con otra búsqueda o limpiá los filtros de esta carpeta.',
    )
  else if (shelf === 'produccion')
    $('#grid').innerHTML = empty(
      'clapperboard',
      'No hay publicaciones por utilizar',
      'Agregá enlaces o marcá una ficha como «Por utilizar».',
      '<a href="#biblioteca/referencias">Ver referencias</a>',
    )
  else if (shelf === 'utilizados')
    $('#grid').innerHTML = empty(
      'check',
      'Todavía no hay publicaciones utilizadas',
      'Cuando uses una publicación, marcala como «Utilizado» y elegí el proyecto.',
    )
  else if (shelf === 'proyectos')
    $('#grid').innerHTML = empty(
      'folder',
      'Todavía no hay proyectos',
      'Podés mover tus publicaciones a esta carpeta o actualizar el catálogo desde Configuración.',
    )
  else
    $('#grid').innerHTML = empty(
      'images',
      'Todavía no hay fichas de consulta',
      'Marcá una publicación como «Referencia» para guardarla acá.',
      '<a href="#biblioteca/produccion">Ver Por utilizar</a>',
    )
  updateSelection()
}
function selectMode(on) {
  selecting = on
  selected.clear()
  drawGrid()
}
$('#select').onclick = () => selectMode(!selecting)
$('#pickAll').onchange = (e) => {
  for (const r of visible.filter(editable)) {
    if (!e.target.checked) selected.delete(r.id)
    else if (selected.size < 500) selected.set(r.id,r)
  }
  updateSelection()
}
async function library() {
  const seq = ++version
  const buscar = $('#buscar').value,
    estado = $('#estado').value,
    soloReservadas = shelf === 'produccion' && $('#soloReservadas').checked,
    enlace = linkFilter.value(),
    etiqueta = tagFilter.value()
  const r = await api('lista', {
    buscar, estado, enlace, etiqueta, soloReservadas, carpeta: shelf, ocultos: hiddenTypes, limit,
  })
  if (seq !== version) return
  for (const a of document.querySelectorAll('[data-shelf]')) {
    const key = a.dataset.shelf
    a.querySelector('span').textContent = r.carpetas[key]
    if (key === shelf) a.setAttribute('aria-current', 'page')
    else a.removeAttribute('aria-current')
  }
  $('#filtered').hidden = !buscar.trim() && !estado && !enlace && !etiqueta && !soloReservadas && !hiddenTypes.length
  $('#total').textContent = r.total === 1 ? '1 resultado' : r.total + ' resultados'
  visible = r.items
  for (const row of visible) {
    if (!selected.has(row.id)) continue
    if (selected.get(row.id).versionFicha === row.versionFicha) selected.set(row.id,row)
    else selected.delete(row.id)
  }
  drawGrid()
  $('#more').hidden = r.items.length >= r.total
}
$('#more').onclick = () => {
  limit += 36
  library()
}
function closeMenus(except) {
  for (const menu of document.querySelectorAll('details[open]')) if (menu !== except) menu.open = false
}
document.addEventListener('toggle', (event) => {
  const menu = event.target
  if (menu.matches('.filterControl details[open]')) {
    menu.querySelector('.popup').scrollIntoView({ block: 'nearest' })
    return
  }
  if (!menu.matches('.cardActions[open]')) return
  const popup = menu.querySelector('.popup')
  const rect = menu.getBoundingClientRect()
  const arriba = rect.top
  const abajo = innerHeight - rect.bottom
  menu.classList.toggle('abajo', arriba < popup.scrollHeight + 14 && abajo > arriba)
  popup.style.maxHeight = `${Math.max(arriba, abajo) - 12}px`
}, true)
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return
  const open = document.querySelector('details[open]')
  if (open) {
    closeMenus()
    open.querySelector('summary').focus()
  } else if (selecting) selectMode(false)
})
async function chooseAction(btn) {
  if (busy) return
  const { org, source } = btn.dataset
  const rows =
    source === 'bulk'
      ? selectedRows()
      : source === 'detail'
        ? [actual]
        : (view === 'descargar' ? recent : visible).filter((x) => 'card:' + x.id === source)
  closeMenus()
  if (!rows.length) return
  if (Object.hasOwn(destinos, org)) {
    const { id, versionFicha } = rows[0]
    const { tipo, campo, mensaje } = destinos[org]
    $('#tituloDestino').textContent = commands[org][1]
    $('#avisoDestino').hidden = !rows[0][campo]
    for (const opcion of document.querySelectorAll('#destino [data-clase]')) {
      opcion.onclick = async () => {
        $('#destino').close()
        busy = true
        try {
          const result = await api('enlazar', { id, versionFicha, tipo, clase: opcion.dataset.clase })
          if (result.cancelado) return
          if (tabs.open && actual?.id === id) await detail(id)
          await poll(true)
          notify(mensaje)
        } catch (e) {
          notify(e.message)
          await poll(true)
        } finally {
          busy = false
        }
      }
    }
    $('#destino').showModal()
    return
  }
  if (org === 'utilizado') {
    const { proyectos } = await api('detalle', { id: rows[0].id })
    $('#usageLabel').textContent =
      rows.length === 1
        ? 'Proyecto para «' + rows[0].titulo + '»'
        : 'Proyecto para las ' + rows.length + ' fichas'
    $('#usageProject').innerHTML = '<option value="">Elegí un proyecto</option>' + options(proyectos)
    $('#usage form').onsubmit = (event) => {
      event.preventDefault()
      $('#usage').close()
      organize(org, rows, $('#usageProject').value)
    }
    $('#usage').showModal()
    return
  }
  if (org !== 'eliminar') return organize(org, rows)
  pendingDelete = rows
  $('#deleteTitle').textContent =
    rows.length === 1 ? '¿Eliminar este elemento?' : '¿Eliminar estos ' + rows.length + ' elementos?'
  $('#deleteList').innerHTML = rows
    .map((r) => `<li>${esc(r.titulo)}<small>${esc(r.tipo)} · ${esc(r.id)}</small></li>`)
    .join('')
  $('#deletion').showModal()
}
$('#cancelUsage').onclick = () => $('#usage').close()
$('#cancelDelete').onclick = () => $('#deletion').close()
$('#confirmDelete').onclick = () => organize('eliminar', pendingDelete)
async function organize(accion, rows, proyecto) {
  if (busy || !rows.length) return
  busy = true
  const eliminar = accion === 'eliminar'
  if (eliminar) $('#deletion').close()
  try {
    const fichas = rows.map(({ id, versionFicha }) => ({ id, versionFicha }))
    const estado = cambios[accion]
    const result = await api('organizar', {
      accion: estado ? 'estado' : accion,
      fichas,
      estado,
      proyecto,
      confirmar: eliminar,
    })
    if (tabs.open) tabs.close()
    selecting = false
    selected.clear()
    await poll(true)
    if (view === 'descargar') await preview()
    const plural = result.total === 1 ? '' : 's'
    const msg = {
      historia: 'con etiqueta Historia',
      quitarHistoria: 'sin etiqueta Historia',
      reel: 'con etiqueta Reel',
      quitarReel: 'sin etiqueta Reel',
      carrusel: 'con etiqueta Carrusel',
      quitarCarrusel: 'sin etiqueta Carrusel',
      liberar: 'sin reserva',
      utilizados: 'en Utilizados',
      restaurar: 'en Mis proyectos',
      proyectos: 'en Mis proyectos',
      referencias: 'fuera de Mis proyectos',
      eliminar: 'eliminado' + plural + ' de la biblioteca',
    }
    notify(
      result.limpiezaPendiente
        ? 'Quedaron archivos en uso. Reintentá la limpieza desde Configuración.'
        : result.total +
            ' elemento' +
            plural +
            ' ' +
            (estado ? 'con estado «' + estado + '»' : msg[accion]),
    )
  } catch (e) {
    notify(e.message)
    await poll(true)
  } finally {
    busy = false
    pendingDelete = []
  }
}
let registradas = new Set()
let carpetaActiva
const plural = (n, txt) => n + ' ' + txt + (n === 1 ? '' : 's')
function linkLabel(r) {
  if (!/^https:\/\/www\.(?:instagram\.com\/(p|reel|tv)\/[\w-]+\/|tiktok\.com\/@[\w.]+\/(?:video|photo)\/\d{15,22}|facebook\.com\/[^\s]+)$/i.test(r.url)) return esc(r.titulo || r.id)
  const label = r.url.slice('https://www.'.length).replace(/\/$/, '')
  return `<a class="postLink" href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${esc(label)} ${ico('external-link')}</a>`
}
async function preview() {
  const num = ++previewNum,
    texto = $('#texto').value
  $('#start').disabled = true
  $('#pre').replaceChildren()
  if (!texto.trim()) return
  if (/instagram\.com\/share\/|v[tm]\.tiktok\.com\/|tiktok\.com\/t\/|facebook\.com\/share\/|fb\.watch\//i.test(texto)) {
    $('#pre').textContent = 'Consultando enlaces compartidos…'
    await new Promise((resolve) => setTimeout(resolve, 300))
    if (num !== previewNum) return
  }
  let data
  try {
    data = await api('previa', { texto })
  } catch (e) {
    if (num === previewNum) $('#pre').textContent = e.message
    return
  }
  if (num !== previewNum) return
  const { items, repetidos, orden = items.map((_, i) => i) } = data
  const n = items.filter((x) => !x.existente).length
  $('#start').disabled = !n
  const counts = [
    orden.length === 1 ? '1 enlace detectado' : orden.length + ' enlaces detectados',
    n && plural(n, 'nuevo'),
    items.length > n && plural(items.length - n, 'ya registrado'),
    repetidos && plural(repetidos, 'repetido'),
  ].filter(Boolean)
  const primero = new Map()
  $('#pre').innerHTML =
    `<p>${items.length ? counts.join(' · ') : 'Pegá un enlace de Instagram, TikTok o Facebook.'}</p>` +
    (data.fallidos.length
      ? '<p>No se pudieron reconocer estos enlaces. Probá con el enlace directo de cada publicación.</p>' +
        (data.fallidos.some(url => /facebook\.com|fb\.watch/i.test(url))
          ? '<p>Si Facebook pide iniciar sesión, copiá la dirección del video o la publicación pública desde el navegador.</p>' : '') +
        data.fallidos.map((url) => `<div class="line">${esc(url)}</div>`).join('')
      : '') +
    orden
      .map((pos, i) => {
        const r = items[pos]
        const anterior = primero.get(pos)
        if (!anterior) primero.set(pos, i + 1)
        const estado = anterior
          ? 'Repetido del enlace ' + anterior
          : (r.existente || r.tipo) + (r.carpeta ? ' · ' + names[r.carpeta] : '')
        const ver =
          !anterior && r.existente && !['Error', 'Pendiente', 'Procesando'].includes(r.existente)
        return `<div class="line"><div>${i + 1}. ${linkLabel(r)}<span>${esc(estado)}</span></div>${ver ? button(r.id) : ''}</div>`
      })
      .join('')
}
// Buscar el inicio sin consumir el código. Puede terminar justo antes del siguiente «https».
function separarEnlaces() {
  const campo = $('#texto')
  const texto = campo.value
  const inicio =
    /(?:https?:\/\/)?(?:(?:(?:www|m)\.)?instagram\.com\/(?:share\/(?:(?:p|reels?|tv)\/)?|(?:[\w.]+\/)?(?:p|reels?|tv)\/)|v[tm]\.tiktok\.com\/|(?:(?:www|m)\.)?tiktok\.com\/(?:t\/|@[\w.]+\/(?:video|photo)\/))(?=[\w-]{3})|(?:https?:\/\/)?(?:(?:www|m|mobile|web|mbasic)\.)?(?:facebook\.com|fb\.watch)\//gi
  let anterior = -1, facebook = false
  const cortes = []
  for (const m of texto.matchAll(inicio)) {
    const tramo = texto.slice(anterior, m.index)
    const completo = facebook ? /^[^\s<>"',;|]+[,;| \t\u200b]*$/ : /^[\w-]{3,128}\/?(?:[?#][^\s<>"']*)?[,;| \t\u200b]*$/
    if (anterior >= 0 && completo.test(tramo)) {
      const separador = tramo.match(/[,;| \t\u200b]*$/)[0]
      cortes.push([m.index - separador.length, m.index])
    } else if (m.index && /[\w.@/-]/.test(texto[m.index - 1])) {
      anterior = -1
      continue
    }
    facebook = /facebook\.com|fb\.watch/i.test(m[0])
    anterior = m.index + m[0].length
  }
  // Insertar desde el final conserva las posiciones y el cursor del pegado.
  for (const [desde, hasta] of cortes.reverse()) campo.setRangeText('\n', desde, hasta, 'preserve')
  // Los enlaces largos se desplazan horizontalmente. Los mensajes conservan el ajuste de texto.
  const lineas = campo.value
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
  const lista =
    lineas.length > 1 &&
    lineas.every((s) => /^(?:https?:\/\/)?(?:(?:www|m|mobile|web|mbasic|vt|vm)\.)?(?:(?:instagram|tiktok|facebook)\.com|fb\.watch)\/\S+$/i.test(s))
  campo.wrap = lista ? 'off' : 'soft'
  if (lista) campo.scrollLeft = 0
}
$('#texto').oninput = (e) => {
  if (e.inputType === 'insertFromPaste' || e.inputType === 'insertFromDrop' || e.data?.length > 1)
    separarEnlaces()
  preview()
}
$('#paste').onclick = async () => {
  let t
  try {
    t = await navigator.clipboard.readText()
  } catch {
    $('#texto').focus()
    notify('El navegador bloqueó la lectura. Pegá los enlaces con Ctrl + V.')
    return
  }
  if (!t.trim()) return notify('El portapapeles está vacío.')
  const campo = $('#texto')
  campo.value += (campo.value && !campo.value.endsWith('\n') && !/^[\r\n]/.test(t) ? '\n' : '') + t
  separarEnlaces()
  await preview()
}
$('#clear').onclick = () => {
  $('#texto').value = ''
  $('#texto').wrap = 'soft'
  preview()
}
$('#start').onclick = async () => {
  $('#start').disabled = true
  const texto = $('#texto').value
  try {
    const { items, fallidos } = await api('agregar', { texto })
    registradas = new Set(
      items
        .filter((r) => r.existente && !active({ estado: r.existente }) && r.existente !== 'Error')
        .map((r) => r.id),
    )
    const n = items.filter((r) => !r.existente).length
    notify(n === 1 ? 'Se agregó 1 referencia a la cola.' : `Se agregaron ${n} referencias a la cola.`)
    if ($('#texto').value === texto) {
      if (fallidos.length) $('#texto').value = fallidos.join('\n')
      else $('#clear').click()
    }
    $('#queue').scrollTop = 0
    await poll(true)
  } finally {
    if ($('#texto').value) preview()
  }
}
const active = (r) => ['Procesando', 'Pendiente'].includes(r.estado)
function queueRow(r) {
  const pending = active(r),
    error = r.estado === 'Error'
  const format = r.tipo === 'Carrusel' ? `Carrusel · ${r.cantidad} placas` : r.tipo
  const result = pending
    ? r.paso
    : error
      ? 'Error · ' + r.paso
      : [
          registradas.has(r.id) ? 'Ya registrada' : '',
          format || r.paso,
          r.transcrita ? 'Transcripción lista' : '',
        ]
          .filter(Boolean)
          .join(' · ')
  const remove =
    error && r.url && !r.tipo
      ? `<button class="plain" data-task="retirar" data-key="${esc(r.id)}">Retirar</button>`
      : ''
  const action =
    pending || error
      ? `<button data-task="${pending ? 'cancelar' : 'reintentar'}" data-key="${esc(r.id)}">${pending ? 'Cancelar' : 'Reintentar'}</button>`
      : button(r.id, r.estado)
  return `<div class="line" data-post="${esc(r.id)}" data-status="${esc(r.estado)}">
    <div>${linkLabel(r)}<span>${esc(result)}</span>${pending ? `<progress aria-label="Progreso de ${esc(r.id)}" value="${r.progreso}" max="100"></progress>` : ''}</div>
    <div class="queueActions">${remove}${action}</div></div>`
}
function queue(s) {
  $('#progreso').textContent = s.pendientes + ' en curso'
  $('#queue').innerHTML =
    s.cola.map(queueRow).join('') ||
    empty('inbox', 'La cola está vacía', 'Acá vas a ver el avance de cada publicación.')
}
async function poll(force = false) {
  if (closed) return
  const status = $('#status')
  let s
  try {
    s = await api('inicio', view === 'descargar' ? {} : { resumen: true })
    if (view === 'descargar' && !s.cola) return
  } catch {
    status.textContent = 'Sin conexión'
    status.classList.add('off')
    status.hidden = false
    return
  }
  status.hidden = !s.ocupada
  status.textContent = s.ocupada ? 'Procesando' : ''
  status.classList.remove('off')
  if (s.fallo) notify(s.fallo)
  $('#nq').textContent = s.pendientes || ''
  $('#np').textContent = s.pares || ''
  const change =
    force ||
    !last ||
    last.total !== s.total ||
    last.ocupada !== s.ocupada ||
    last.pares !== s.pares ||
    (!s.ocupada && last.revision !== s.revision)
  if (view === 'descargar') {
    if (change || JSON.stringify(last.cola) !== JSON.stringify(s.cola)) queue(s)
    if (change) {
      recent = (await api('lista', { carpeta: 'recientes', limit: 4 })).items
      $('#recent').innerHTML = recent.map((r) => card(r)).join('')
    }
  }
  last = s
  if (change && view === 'biblioteca') await library()
  if (change && view === 'tablero') await mostrarTablero()
  if (change && view === 'duplicados') await pairs()
}
const big = (r) =>
  r.mosaico
    ? `<button class="big" data-zoom="${r.id}" aria-label="Ampliar mosaico"><img alt="Mosaico de ${esc(r.titulo)}" src="/imagen/${r.id}"><span class="zoom">${ico('maximize-2')}</span></button>`
    : ''
const tabs = $('#detail')
function tab(name) {
  activeTab = name
  const barra = $('#tabs')
  if (!barra.children.length) barra.innerHTML = Object.keys(texts)
    .map(k => '<button data-tab="' + k + '">' + k + '</button>').join('')
  for (const btn of barra.children) {
    btn.classList.toggle('active',btn.dataset.tab === name)
    btn.setAttribute('aria-pressed',String(btn.dataset.tab === name))
  }
  mostrarTexto(name)
  $('#copy').disabled = !texts[name]
}
function projectLinks(r) {
  return r.proyecto
    ? `<div class="assign"><strong>${esProyecto(r) ? 'Proyecto de HyperFrames' : 'Proyecto asociado'}</strong><p>${esc(r.proyecto)}</p><div class="row"><button data-project="${r.id}">${ico('external-link')}Abrir en HyperFrames</button><button data-folder="${r.id}">${ico('folder-open')}Carpeta</button></div></div>`
    : ''
}
function options(arr, value) {
  return arr.map((x) => `<option ${x === value ? 'selected' : ''}>${esc(x)}</option>`).join('')
}
async function detail(id) {
  const r = await api('detalle', { id })
  actual = r
  r.coincidencia = view === 'biblioteca' ? visible.find(x=>x.id===id)?.coincidencia : null
  texts = {}
  if (r.descripcion) texts['Descripción'] = r.descripcion
  if (r.transcripcion) texts['Transcripción'] = r.transcripcion
  if (r.guion) texts['Guion'] = r.guion
  texts['OCR'] = r.placas.map((x) => x.etiqueta + '\n' + (x.ocr || 'Sin texto reconocido')).join('\n\n')
  if (r.clips?.length && r.tipo !== 'Proyecto')
    texts['Audio'] =
      r.clips.map((v) => [v.voz, v.motor].filter(Boolean).join(' · ')).join('\n') +
      '\n\nPausas sin voz de al menos 0,25 s\n' +
      (r.silencios.map((s) => s.inicio + ' – ' + s.fin + ' s').join('\n') || 'Ninguna detectada')
  if (tabs.contains($('#toast'))) document.body.append($('#toast'))
  tabs.innerHTML = `<div class="top"><h2>${esc(r.titulo)}</h2><button class="close" aria-label="Cerrar">×</button></div>
 <div class="modal"><div>${big(r)}
 <div class="meta">${etiquetas(r)}${resumen(r)}${r.mosaico ? bytes(r.mosaico.bytes) : ''}</div>
 <p>${r.fecha ? 'Publicación del ' + date(r.fecha) + ' · ' : ''}Guardada el ${date(r.descarga)}</p>
 <div class="meta">${r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${r.url.startsWith('https://www.facebook.com/') ? 'Facebook' : r.url.startsWith('https://www.tiktok.com/') ? 'TikTok' : 'Instagram'} ${ico('arrow-up-right')}</a>` : ''}
 ${r.srt ? `<a href="/srt/${r.id}" download="${r.archivo}.srt">Descargar SRT ${ico('download')}</a>` : ''}</div>
 <button data-material="${r.id}">${ico('folder-open')}Abrir archivos de la ficha</button>
 ${projectLinks(r)}${otrasFichas(r)}</div>
 <div><div id="hallazgo"></div><div id="tabs" class="tabs"></div><div id="content" class="prose"></div><button id="copy">${ico('copy')}Copiar texto</button>
 ${r.nota ? `<p>${esc(r.nota)}</p>` : ''}
 ${
   r.origen !== 'Catálogo' && !r.tarea
     ? `<div class="assign"><strong>Estado</strong>
 ${r.reservada ? '<p>Reservada para producción. Podés liberar la reserva sin cambiar el estado.</p>' : ''}
 ${esProyecto(r) ? '<p>Si cambiás el estado, la ficha saldrá de Mis proyectos y pasará a la categoría elegida.</p>' : ''}
 <div class="row"><select id="nuevo" aria-label="Estado de la ficha">${options(Array.from($('#estado').options, (o) => o.value).filter(Boolean), r.estado)}</select><button id="save">Guardar</button></div>
 <div class="row"><select id="project" aria-label="Proyecto asociado"><option value="">Elegí un proyecto</option>${options(r.proyectos, r.proyecto)}</select></div></div>`
     : ''
 }
 <div class="similar"><strong>Referencias similares (${r.similares.length})</strong>${r.similares.map((x) => button(x.id, x.titulo + ' · ' + x.nivel + ' · ' + (x.decision || x.estado))).join('')}
 ${r.similares.some((x) => !x.decision && !(x.a === r.id ? r.archivada : x.archivada)) ? '<p><a id="goPairs" href="#duplicados">Revisar coincidencias</a></p>' : ''}</div>
 ${editable(r) ? `<div class="detailActions">${accionesExtra(r)}${actions([r], 'detail')}</div>` : ''}</div></div>`
  tab(r.coincidencia?.tab && texts[r.coincidencia.tab] ? r.coincidencia.tab : Object.keys(texts)[0])
  $('#copy').onclick = async () => {
    await navigator.clipboard.writeText(texts[activeTab])
    notify('Texto copiado')
  }
  if ($('#nuevo')) {
    const change = () => {
      $('#project').hidden = $('#nuevo').value !== 'Utilizado'
      $('#save').disabled =
        (r.reservada && $('#nuevo').value === 'Por utilizar') ||
        (!$('#project').hidden && !$('#project').value)
    }
    $('#nuevo').onchange = change
    $('#project').onchange = change
    change()
    $('#save').onclick = async () => {
      await api('estado', {
        id,
        estado: $('#nuevo').value,
        proyecto: $('#project').value,
        versionFicha: r.versionFicha,
      })
      await detail(id)
      notify('Estado guardado')
      await poll(true)
      if (view === 'descargar') await preview()
    }
  }
  if ($('#goPairs'))
    $('#goPairs').onclick = () => {
      tabs.close()
      $('#revision').value = ''
      pairs()
    }
  if (!tabs.open) tabs.showModal()
  tabs.scrollTop = 0
}
function compareCard(r) {
  return `<div>${big(r)}<div class="row">${button(r.id, r.titulo)}${tag(esProyecto(r) ? 'Proyecto' : r.estado)}</div><p>${esc(r.proyecto ? 'Proyecto · ' + r.proyecto : cuenta(r))}</p>
 <div class="prose">${esc([r.descripcion, r.guion, r.transcripcion, ...r.placas.map((x) => x.ocr)].filter(Boolean).join('\n\n'))}</div></div>`
}
let position = 0
async function pairs() {
  const resueltos = !!$('#revision').value
  const list = await api('pares', { resueltos })
  const el = $('#pares')
  if (!list.length) {
    el.innerHTML = empty(
      'columns-2',
      resueltos ? 'Todavía no hay decisiones' : 'No hay coincidencias pendientes',
      'Acá vas a poder comparar textos y mosaicos de publicaciones similares.',
    )
    return
  }
  position = Math.min(list.length - 1, Math.max(0, position))
  const p = list[position]
  const [a, b] = await Promise.all([api('detalle', { id: p.a }), api('detalle', { id: p.b })])
  const pct = (n) => Math.round(n * 100) + ' %'
  el.innerHTML = `<div class="row"><div class="row"><button data-next="-1" ${position === 0 ? 'disabled' : ''}>Anterior</button>${position + 1} de ${list.length}<button data-next="1" ${position + 1 === list.length ? 'disabled' : ''}>Siguiente</button></div><strong>Coincidencia ${esc(p.nivel.toLowerCase())} · Imagen ${pct(p.visual)} · Texto ${pct(p.texto)}</strong></div>
 <div class="panel compare"><h2>${esc(p.motivo)}</h2>${p.diferencias.length ? `<div class="warning">${p.comparado === a.id ? 'Derecha → izquierda' : 'Izquierda → derecha'}<br>${p.diferencias.map(esc).join('<br>')}</div>` : ''}
 <div class="split">${compareCard(a)}${compareCard(b)}</div>
 <footer class="row"><strong>${resueltos ? 'Decisión · ' + esc(p.decision) : '¿Qué hacemos con la primera referencia?'}</strong>
 <div class="row">${resueltos ? '<button data-resolve="">Volver a revisar</button>' : '<button data-resolve="Repetida">Descartar repetida</button><button class="primary" data-resolve="Nueva">Aporta información nueva</button>'}</div></footer></div>`
  el.querySelectorAll('[data-resolve]').forEach(
    (btn) =>
      (btn.onclick = async () => {
        await api('resolver', { a: p.a, b: p.b, decision: btn.dataset.resolve || null })
        await poll(true)
        notify('Decisión guardada')
      }),
  )
}
$('#revision').onchange = () => {
  position = 0
  pairs()
}
async function config(reset = true) {
  const { ajustes, espacio, modelos, acceso, cuda } = await api('config')
  $('#config [name=gpu]').disabled = !cuda
  $('#gpuInfo').hidden = cuda
  if (carpetaActiva && carpetaActiva !== ajustes.carpeta) {
    registradas.clear()
  }
  carpetaActiva = ajustes.carpeta
  if (reset)
    for (const [name, v] of Object.entries(ajustes)) {
      const e = $('#config').elements.namedItem(name)
      if (e.type === 'checkbox') e.checked = v
      else e.value = v
    }
  const total = Object.values(espacio).reduce((n, x) => n + x, 0)
  $('#space').innerHTML = [
    ['Biblioteca', total],
    ['Mosaicos', espacio.mosaicos],
    ['JSON y subtítulos', espacio.textos],
    ['SQLite y registro de escritura', espacio.base],
    ['Modelos aparte', modelos],
  ]
    .map(([k, n]) => `<div class="line"><span>${k}</span><strong>${bytes(n)}</strong></div>`)
    .join('')
  $('#edge').textContent =
    (acceso.abierta ? 'Ventana abierta. ' : acceso.perfil ? 'Perfil creado. ' : '') +
    'Iniciá sesión en el perfil exclusivo de Edge y activá el reintento en la configuración. Siempre probamos primero el acceso público.'
}
$('#config').onsubmit = async (e) => {
  e.preventDefault()
  const b = {}
  for (const field of e.target.elements)
    if (field.name)
      b[field.name] =
        field.type === 'checkbox'
          ? field.checked
          : field.type === 'number'
            ? field.valueAsNumber
            : field.value
  await api('guardar', b)
  notify('Configuración guardada')
  await config()
  poll(true)
}
$('#exit').onclick = async () => {
  await api('cerrar')
  closed = true
  document.body.innerHTML = empty(
    'circle-check',
    'Aplicación cerrada',
    'Para volver a abrirla, hacé doble clic en Clipoteca.exe.',
  )
}
document.addEventListener('click', async (ev) => {
  closeMenus(ev.target.closest('details'))
  const btn = ev.target.closest('button')
  if (!btn) return
  const d = btn.dataset
  if (d.only) {
    applyTypes(tipos.filter((t) => t !== d.only))
    closeFilter($('#tipo'))
    return
  }
  if (d.pick) {
    if (selected.has(d.pick)) selected.delete(d.pick)
    else if (selected.size < 500) selected.set(d.pick,visible.find(x=>x.id===d.pick))
    else notify('Podés seleccionar hasta 500 elementos a la vez.')
    updateSelection()
    return
  }
  if (d.org) return chooseAction(btn)
  if (d.material || d.production) return api('carpeta', { id: d.material, produccion: !!d.production })
  if (btn.classList.contains('close')) btn.closest('dialog').close()
  if (d.id) await detail(d.id)
  if (d.tab) tab(d.tab)
  if (d.task) {
    await api(d.task, { id: d.key })
    await poll(true)
  }
  if (d.zoom) {
    $('#zoom img').src = '/imagen/' + d.zoom
    $('#zoom img').className = ''
    $('#zoom').showModal()
  }
  if (d.next) {
    position += Number(d.next)
    await pairs()
  }
  if (d.act) {
    const r = await api(d.act)
    if (d.act === 'limpiar')
      notify(
        r.limpiezaPendiente
          ? 'Hay archivos en uso. Cerrá las aplicaciones que los usan y volvé a intentar.'
          : 'Temporales retirados · ' + r.total,
      )
    if (d.act === 'importar') notify('Referencias encoladas · ' + r.total)
    if (d.act === 'sincronizar') notify('Carpetas sincronizadas')
    if (d.act === 'fuentes') notify('Ubicación de los proyectos y las referencias locales')
    if (view === 'configuracion') await config(false)
    poll(true)
  }
  if (d.edge) {
    await api('sesion', { accion: d.edge })
    await config(false)
    notify(d.edge === 'olvidar' ? 'Cookies borradas' : 'Sesión actualizada')
  }
  if (d.project || d.folder) {
    btn.disabled = true
    try {
      if (d.project) notify('Abriendo HyperFrames…')
      await api('proyecto', { id: d.project || d.folder, carpeta: !!d.folder })
    } finally {
      btn.disabled = false
    }
  }
})
$('#zoom img').onclick = (e) => e.target.classList.toggle('natural')
for (const dlg of document.querySelectorAll('dialog')) {
  dlg.onclose = () => {
    if (dlg.open) return
    if (dlg.id === 'deletion') pendingDelete = []
    if (dlg.contains($('#toast'))) document.body.append($('#toast'))
    if (dlg.id === 'zoom') $('#zoom img').removeAttribute('src')
    if (dlg === tabs) {
      dlg.replaceChildren()
      actual = texts = null
    }
  }
  dlg.onclick = (e) => {
    if (e.target === dlg) dlg.close()
  }
}
async function route() {
  const [name, folder] = location.hash.slice(1).split('/')
  view = ['biblioteca', 'descargar', 'duplicados', 'configuracion', 'tablero'].includes(name) ? name : 'biblioteca'
  ++version
  closeMenus()
  selecting = false
  selected.clear()
  if (view === 'biblioteca') {
    const next =
      folder === 'archivados' ? 'utilizados' : Object.hasOwn(names, folder) ? folder : defaultShelf
    $('#filtroEstado').hidden = next !== 'proyectos'
    $('#filtroReserva').hidden = next !== 'produccion'
    $('#filtroEtiqueta').hidden = next === 'referencias'
    $('#filtroEnlace').hidden = next === 'referencias'
    if (shelf !== next) {
      clearFilters()
      limit = 36
    }
    shelf = next
    readTypes()
  }
  for (const s of document.querySelectorAll('main section')) s.hidden = s.id !== view
  for (const a of document.querySelectorAll('nav a'))
    if (a.hash === '#' + view) a.setAttribute('aria-current', 'page')
    else a.removeAttribute('aria-current')
  window.scrollTo(0, 0)
  if (view === 'configuracion') await config()
  await poll(true)
}
iniciarTablero()
window.onhashchange = route
route()
setInterval(() => {
  if (!document.hidden || last?.ocupada) poll()
}, 1800)
