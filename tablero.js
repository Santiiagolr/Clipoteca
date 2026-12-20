'use strict'
// Se carga antes de ui.js. La vista comparte el cliente local y sus diálogos.
let listas = [], boardData, boardSeq = 0
const formato = tipo => tipo[0].toUpperCase() + tipo.slice(1)
const htmlOpciones = (items, valor) => items.map(s =>
  `<option value="${esc(s)}" ${s === valor ? 'selected' : ''}>${esc(s)}</option>`).join('')
function abrirPanel(titulo, html) {
  const d = $('#herramientas')
  if (d.contains($('#toast'))) document.body.append($('#toast'))
  d.innerHTML = `<div class="top"><h2 id="tituloHerramientas">${esc(titulo)}</h2><button class="close" aria-label="Cerrar">×</button></div><div class="interior">${html}</div>`
  if (!d.open) d.showModal()
  d.scrollTop = 0
  return d
}
function estrella(r) {
  const label = (r.favorito ? 'Quitar de favoritos' : 'Agregar a favoritos') + ' · ' + r.titulo
  return `<button class="favorito" data-star="${esc(r.id)}" aria-pressed="${!!r.favorito}" aria-label="${esc(label)}" title="${esc(label)}">${r.favorito ? '★' : '☆'}</button>`
}
function accionesExtra(r) {
  const listo = r.estado === 'Por utilizar' && !r.reservada && !r.tarea && !esProyecto(r)
  return (listo ? `<button data-pedir="${esc(r.id)}">${ico('sparkles')}Preparar con IA</button>` : '') +
    `<button data-listas="${esc(r.id)}">${ico('folder-plus')}Colecciones</button>`
}
function accionesSeleccion(rows) {
  if (!rows.length) return ''
  return (shelf === 'produccion' ? `<button class="primary" data-pedir="lote">${ico('sparkles')}Preparar con IA</button>` : '') +
    `<button data-listas="lote">${ico('folder-plus')}Colecciones</button>`
}
function extracto(m) {
  if (!m) return ''
  return `<span class="fragmento"><b>${esc(m.ubicacion)}</b>${esc(m.antes)}<mark>${esc(m.texto)}</mark>${esc(m.despues)}</span>`
}
function otrasFichas(r) {
  if (!r.relacionados?.length) return ''
  return `<div class="assign"><strong>Origen y piezas vinculadas</strong><div class="row">${r.relacionados.map(x=>button(x.id,(x.origen?'Post · ':'Proyecto · ')+x.titulo)).join('')}</div></div>`
}
function mostrarTexto(name) {
  const content = $('#content'), m = actual.coincidencia
  const texto = texts[name] || 'Sin texto disponible.'
  content.textContent = texto
  content.scrollTop = 0
  $('#hallazgo').replaceChildren()
  if (!m || (m.tab && m.tab !== name)) return
  const segundo = Number.isFinite(m.segundo)
  $('#hallazgo').innerHTML = extracto(m) +
    '<button id="copiarParte">Copiar fragmento</button>' +
    (segundo && actual.videoDisponible ? `<video controls preload="metadata" src="/fragmento/${esc(actual.id)}#t=${m.segundo}"></video>` : '')
  $('#copiarParte').onclick = async () => {
    await navigator.clipboard.writeText(m.antes + m.texto + m.despues)
    notify('Fragmento copiado')
  }
  if (!m.tab) return
  const fold = s=>s.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'')
  const regex = new RegExp(fold(m.texto).replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replace(/\s+/g,'\\s+'))
  const hit = regex.exec(fold(texto.slice(m.desde)))
  if (!hit) return
  const i = hit.index + m.desde
  const mark = document.createElement('mark')
  mark.textContent = texto.slice(i,i+hit[0].length)
  content.replaceChildren(texto.slice(0,i),mark,texto.slice(i+hit[0].length))
  requestAnimationFrame(()=>{ if (mark.isConnected) content.scrollTop = mark.getBoundingClientRect().top - content.getBoundingClientRect().top - 34 })
}
function refrescarColecciones(arr,id) {
  listas = arr
  const filtro = $('#coleccion')
  filtro.innerHTML = '<option value="">Todas las colecciones</option>' + arr.map(c=>
    `<option value="${c.id}">${esc(c.nombre)}</option>`).join('')
  filtro.value = listas.some(c=>c.id===id) ? id : ''
}
async function editarListas(ids = []) {
  const r = await api('lista',{carpeta:shelf,limit:0})
  refrescarColecciones(r.colecciones,$('#coleccion').value)
  const actuales = ids.length===1 ? (await api('detalle',{id:ids[0]})).enColecciones : []
  const pintar = (editar = '')=>{
    const panel = abrirPanel(ids.length ? 'Colecciones · '+ids.length+' seleccionados' : 'Gestionar colecciones', `
      <form id="crearLista" class="row"><input required maxlength="64" placeholder="Nombre de la colección" aria-label="Nombre de la colección" value="${esc(listas.find(x=>x.id===editar)?.nombre)}">
        <button class="primary">${editar?'Guardar nombre':'Crear colección'}</button></form>
      ${listas.map(c=>`<div class="filaLista"><strong>${esc(c.nombre)}</strong><div class="row">${
        ids.length ? (ids.length>1 || !actuales.includes(c.id) ? `<button data-lista="agregar" data-ref="${c.id}">Agregar</button>` : '') +
          (ids.length>1 || actuales.includes(c.id) ? `<button data-lista="quitar" data-ref="${c.id}">Quitar</button>` : '') :
          `<button data-lista="nombre" data-ref="${c.id}">Renombrar</button><button data-lista="borrar" data-ref="${c.id}">Eliminar colección</button>`
      }</div></div>`).join('') || '<p>Creá una colección para agrupar publicaciones sin moverlas de carpeta.</p>'}`)
    $('#crearLista').onsubmit = async e=>{
      e.preventDefault()
      const res = await api('colecciones',{accion:editar?'renombrar':'crear',coleccion:editar,nombre:e.target.querySelector('input').value})
      if (ids.length && !editar) await api('colecciones',{accion:'asignar',coleccion:res.id,ids,valor:true})
      await poll(true)
      await editarListas(ids)
    }
    panel.querySelectorAll('[data-lista]').forEach(btn=>btn.onclick=async()=>{
      const { lista,ref }=btn.dataset
      if (lista==='nombre') return pintar(ref)
      if (lista==='borrar' && !confirm('¿Eliminar esta colección? Se conservarán todas las fichas.')) return
      await api('colecciones',{accion:lista==='borrar'?'borrar':'asignar',coleccion:ref,ids,valor:lista==='agregar'})
      if ($('#coleccion').value===ref && lista==='borrar') $('#coleccion').value=''
      await poll(true)
      await editarListas(ids)
      notify(lista==='borrar'?'Colección eliminada':'Colección actualizada')
    })
  }
  pintar()
}

function presentarPedido(texto, copiar = false) {
  abrirPanel('Pedido de producción',`<p>${copiar?'Las referencias ya están reservadas. Pegá el pedido en tu herramienta de IA.':'Consultá las piezas y sus estados antes de retomar el trabajo.'}</p>
    <textarea aria-label="Pedido" rows="10" readonly id="textoPedido">${esc(texto)}</textarea>
    <div class="row"><button class="primary" id="copiarPedido">${ico('copy')}Copiar pedido</button>
    <button id="irTablero">Ver producción</button></div>`)
  $('#copiarPedido').onclick = async () => {
    try { await navigator.clipboard.writeText(texto); notify('Pedido copiado') }
    catch { $('#textoPedido').select(); notify('Presioná Ctrl + C para copiar el pedido.') }
  }
  $('#irTablero').onclick = ()=>{ $('#herramientas').close(); location.hash='tablero' }
  if (copiar) $('#copiarPedido').click()
}
async function prepararPedido(rows, adoptar=false) {
  if (!rows.length || rows.length>100) return notify('Seleccioná de 1 a 100 publicaciones.')
  if (!adoptar && rows.some(r=>r.reservada || r.tarea || r.estado!=='Por utilizar'))
    return notify('Quitá de la selección las publicaciones ya reservadas o con tareas pendientes.')
  const voces = ['A definir','Propia','Generada','Sin narración']
  const vinculos = r=>['reel','carrusel','historia'].filter(t=>r[t+(t==='historia'?'Enlazada':'Enlazado')])
  abrirPanel('Preparar con IA', `<form id="crearPedido">
    <div id="perfilesPedido" class="row"><label>Plantilla<select id="basePedido"><option>Producción completa</option><option>Solo guion</option><option>Personalizada</option></select></label></div>
    <label>Instrucciones generales<textarea rows="2" maxlength="5000" id="instrucciones">Creá piezas originales a partir de las referencias. Prepará el guion, la producción y la entrega para revisión.</textarea></label>
    ${rows.map((r,i)=>`<fieldset class="encargo" data-indice="${i}"><legend>${i+1}. ${esc(r.titulo)}</legend>
      <div class="row formatos">${['reel','carrusel','historia'].map(t=>`<label class="tick"><input type="checkbox" value="${t}" ${r[t] || (t==='reel' && !r.carrusel && !r.historia)?'checked':''}>${formato(t)}</label>`).join('')}</div>
      <div class="camposPedido"><label>Duración (s)<input type="number" min="1" max="3600" placeholder="Libre"></label>
      <label>Voz<select>${htmlOpciones(voces,'A definir')}</select></label>
      <label>Indicaciones<input type="text" maxlength="1000" placeholder="Opcional"></label></div>
      ${vinculos(r).length ? `<label class="tick aviso"><input type="checkbox" class="validar" required>Ya tiene ${vinculos(r).join(', ')}. Confirmo que quiero crear otra pieza.</label>` : ''}</fieldset>`).join('')}
    <div class="row"><span>${rows.length} referencias</span><button class="primary" id="reservarPedido">${ico('copy')}${adoptar?'Crear pedido y copiar':'Reservar y copiar pedido'}</button></div>
    </form>`)
  const inicial = $('#instrucciones').value
  $('#basePedido').onchange = e=>{ $('#instrucciones').value=[inicial,'Prepará únicamente los guiones y dejalos para revisar.',''][e.target.selectedIndex] }
  $('#crearPedido').onsubmit = async ev=>{
    ev.preventDefault()
    const fichas = [...ev.target.querySelectorAll('fieldset')].map(el=>{
      const r=rows[el.dataset.indice]
      return { id:r.id,versionFicha:r.versionFicha,tipos:[...el.querySelectorAll('.formatos input:checked')].map(x=>x.value),
        segundos:Number(el.querySelector('input[type=number]').value)||null,voz:el.querySelector('select').value,
        nota:el.querySelector('input[type=text]').value,confirmarEnlaces:!!el.querySelector('.validar:checked') }
    })
    const enviar=$('#reservarPedido')
    enviar.disabled=true
    try {
      const result=await api('crear-pedido',{fichas,adoptar,instrucciones:$('#instrucciones').value})
      if (tabs.open) tabs.close()
      selected.clear()
      selecting=false
      presentarPedido(result.texto,true)
      await poll(true)
    } finally { enviar.disabled=false }
  }
}

async function mostrarTablero() {
  const seq = ++boardSeq
  const result = await api('tablero')
  if (seq!==boardSeq || view!=='tablero') return
  boardData = result
  const tipo = $('#verPiezas').value
  const activas = result.grupos.filter(g=>g.piezas.some(p=>p.etapa!=='Finalizado' && p.etapa!=='Cancelado'))
  $('#balance').textContent = activas.length + ' publicaciones en curso · ' + result.grupos.reduce((n,g)=>n+g.piezas.filter(p=>p.etapa==='Finalizado').length,0)+' piezas aprobadas'
  if (!result.grupos.length) {
    $('#columnas').innerHTML = empty('clapperboard','Todavía no hay pedidos','Elegí publicaciones en Por utilizar y pulsá Preparar con IA.')
    return
  }
  $('#columnas').innerHTML=result.etapas.map((etapa,n)=>{
    const cards = []
    result.grupos.forEach((g,i)=>{
      const piezas = g.piezas.filter(p=>p.etapa!=='Cancelado')
      const hechas = piezas.filter(p=>p.etapa==='Finalizado').length
      g.piezas.forEach((p,j)=>{
        if (p.etapa!==etapa || (tipo && tipo!==p.tipo)) return
        cards.push(`<article class="pieza" data-clave="${i}-${j}" draggable="${!!g.pedido && n<5}">
          <button data-verpieza="${i}-${j}">${g.imagen ? `<img class="piezaImg" alt="" src="/miniatura/${esc(g.id)}">` : ''}
            <span class="tipoPieza">${esc(formato(p.tipo))}</span><strong>${esc(g.titulo)}</strong>
            <span>${g.fecha ? date(g.fecha) : 'Reserva anterior'}</span>
            <progress value="${hechas}" max="${piezas.length}" aria-label="Piezas aprobadas"></progress>
            <span>${hechas} de ${piezas.length} · ${Math.round(100*hechas/piezas.length)} %</span></button>
        </article>`)
      })
    })
    return `<div class="columna" data-etapa="${n}"><h3>${esc(etapa)} <span>${cards.length}</span></h3>${cards.join('') || '<p>Sin piezas</p>'}</div>`
  }).join('')
}
function piezaActual(clave) {
  const [i,j] = clave.split('-').map(Number)
  const grupo=boardData.grupos[i]
  return [grupo,grupo.piezas[j]]
}
async function cambiarEtapa(p,etapa,proyecto) {
  const result = await api('pieza',{id:p.post,tipo:p.tipo,pedido:p.pedido,revision:p.revision,etapa,proyecto})
  $('#herramientas').close()
  await poll(true)
  notify(result.estado==='Utilizado' ? 'Pedido terminado · Publicación en Utilizados' : 'Etapa actualizada')
}
async function verPieza(clave) {
  const [g,p]=piezaActual(clave)
  const final = p.etapa==='Finalizado'
  const panel=abrirPanel(g.titulo, `<div class="fichaPieza"><div>${g.imagen?`<img src="/imagen/${esc(g.id)}" alt="Mosaico">`:''}
    <button data-id="${esc(g.id)}">Ver publicación</button></div><div>
    <h3>${esc(formato(p.tipo))} · ${esc(p.etapa)}</h3>
    ${g.pedido ? `<p>${esc(p.voz)}${p.segundos ? ' · '+p.segundos+' s':''} · Actualizado el ${date(p.actualizada)}</p>
    <p>${esc(p.nota)}</p>
    <ul>${g.piezas.map(x=>`<li>${esc(formato(x.tipo))} · ${esc(x.etapa)}</li>`).join('')}</ul>
    ${final?`<p>Proyecto · ${esc(p.proyecto)}</p>`:`
      <label>Etapa<select id="etapaPieza">${htmlOpciones(boardData.etapas.slice(0,5),p.etapa)}</select></label>
      <label>Proyecto<select id="proyectoPieza"><option value="">Sin asignar</option>${htmlOpciones(boardData.proyectos,p.proyecto)}</select></label>
      <div class="row"><button id="guardarEtapa">Guardar avance</button>
      ${p.etapa==='Para revisar' ? '<button class="primary" id="aprobarPieza">Aprobar y finalizar</button>' : ''}</div>`}
    <div class="row"><button id="releerPedido">Ver pedido</button>
      ${!final?'<button class="plain" id="cancelarPieza">Cancelar pieza</button><button class="plain" id="liberarPost">Liberar reserva</button>':''}</div>` :
    '<p>Esta reserva se hizo antes de crear un pedido. Elegí las piezas para empezar a registrar avances.</p><button id="adoptar" class="primary">Definir piezas</button>'}
    </div></div>`)
  panel.querySelector('[data-id]').onclick=()=>panel.close()
  if (!g.pedido) {
    $('#adoptar').onclick=async()=>prepararPedido([await api('detalle',{id:g.id})],true)
    return
  }
  $('#releerPedido').onclick=async()=>presentarPedido((await api('texto-pedido',{pedido:g.pedido})).texto)
  if (final) return
  $('#guardarEtapa').onclick=()=>cambiarEtapa(p,$('#etapaPieza').value,$('#proyectoPieza').value)
  if ($('#aprobarPieza')) $('#aprobarPieza').onclick=()=>cambiarEtapa(p,'Finalizado',$('#proyectoPieza').value)
  $('#cancelarPieza').onclick=()=>{
    if (confirm('¿Cancelar esta pieza? Las demás conservarán su avance.')) return cambiarEtapa(p,'Cancelado')
  }
  $('#liberarPost').onclick=async()=>{
    if (!confirm('¿Liberar la publicación y cancelar sus piezas pendientes?')) return
    const f=await api('detalle',{id:g.id})
    panel.close()
    await organize('liberar',[f])
  }
}
async function revisarArchivos() {
  const vinculaciones=await api('vinculaciones')
  const pendientes=vinculaciones.filter(p=>p.pendiente).length
  const panel=abrirPanel('Revisar vinculaciones',`<p>${pendientes} proyectos para revisar · ${vinculaciones.length} proyectos de video</p>
    ${vinculaciones.map((p,i)=>`<details class="revisionMedio">
      <summary>${esc(p.titulo)} <span>${p.falta?'Archivo movido':p.manual?'Enlace manual':p.opciones.length>1?'Varias versiones':p.actual?'Vinculado':p.opciones.length?'Nueva exportación':'Falta el MP4'}</span></summary>
      ${p.actual?`<p>Actual · ${esc(p.actual)}</p>`:''}
      ${p.opciones.map((op,j)=>`<div class="filaLista"><span>${esc(op.nombre)}</span><div class="row">
        <button data-preview="${op.clave}">Vista previa</button>
        ${!p.manual && !op.actual ? `<button class="primary" data-elegir="${i}-${j}">Vincular</button>`:''}</div></div>`).join('') ||
      '<p>Sin coincidencias por título. Revisá la ubicación en las carpetas de exportación.</p>'}</details>`).join('')}`)
  panel.querySelectorAll('[data-preview]').forEach(b=>b.onclick=()=>{
    panel.querySelector('video')?.remove()
    b.closest('.filaLista').insertAdjacentHTML('afterend',`<video src="/candidato/${b.dataset.preview}" controls preload="metadata"></video>`)
  })
  panel.querySelectorAll('[data-elegir]').forEach(b=>b.onclick=async()=>{
    const [i,j]=b.dataset.elegir.split('-'), p=vinculaciones[i], op=p.opciones[j]
    if (!confirm('¿Asociar «'+op.nombre+'» con «'+p.titulo+'» y actualizar el mosaico?')) return
    await api('elegir-medio',{id:p.id,clave:op.clave})
    await revisarArchivos()
    notify('Vínculo guardado. Actualizando el proyecto.')
  })
}
function iniciarTablero() {
  const panel=$('#herramientas')
  panel.addEventListener('close',()=>{if (!panel.open) panel.querySelectorAll('video').forEach(v=>v.remove())})
  $('#favoritos').onchange=$('#coleccion').onchange=filterChange
  $('#colecciones').onclick=()=>editarListas()
  $('#vinculaciones').onclick=revisarArchivos
  $('#verPiezas').onchange=mostrarTablero
  $('#iniciarPedido').onclick=()=>{
    selectMode(true)
    notify('Marcá las publicaciones que querés preparar.')
  }
  document.addEventListener('click',async ev=>{
    const b=ev.target.closest('button')
    if (!b) return
    const {star,pedir,listas:lista,verpieza}=b.dataset
    if (star) {
      await api('colecciones',{accion:'favorito',ids:[star],valor:b.getAttribute('aria-pressed')!=='true'})
      await library()
    }
    if (pedir || lista) {
      const id=pedir || lista
      const rows = id==='lote' && b.closest('#bulk') ? selectedRows() : [actual?.id===id ? actual : (visible.find(x=>x.id===id) || await api('detalle',{id}))]
      closeMenus()
      if (lista) return editarListas(rows.map(x=>x.id))
      await prepararPedido(rows)
    }
    if (verpieza) await verPieza(verpieza)
  })
  const area=$('#columnas')
  let origen
  area.ondragstart=e=>{
    const card=e.target.closest('.pieza[draggable=true]')
    if (!card) return e.preventDefault()
    origen=piezaActual(card.dataset.clave)[1]
    e.dataTransfer.setData('text/plain',origen.tipo)
  }
  area.ondragend=()=>{ origen=null }
  area.ondragover=e=>{if(origen && e.target.closest('.columna')) e.preventDefault()}
  area.ondrop=e=>{
    e.preventDefault()
    const to=e.target.closest('.columna')
    if (!origen || !to) return
    const etapa=boardData.etapas[to.dataset.etapa]
    if (etapa==='Finalizado') return notify('Abrí la pieza en Para revisar para aprobarla y elegir el proyecto.')
    if (etapa!==origen.etapa) return cambiarEtapa(origen,etapa)
  }
}
