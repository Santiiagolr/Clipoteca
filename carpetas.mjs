import fs from 'node:fs'
import path from 'node:path'
import { atomic, check, json, mkdir, sha } from './util.mjs'

export const grupos = ['Por utilizar', 'En producción', 'Utilizados', 'Referencia', 'Mis proyectos']
export const anteriores = ['Archivados', 'Utilizado']
export const imagen = 'Imágenes/Mosaico.webp'
export const subtitulo = 'Voz/Subtítulos.srt'
const ficha = 'Ficha.json'
const textos = [
  'Ficha.txt',
  'Textos/Título.txt',
  'Textos/Descripción.txt',
  'Textos/Texto en pantalla.txt',
  'Voz/Transcripción.txt',
  'Voz/Guion.txt',
]
const existe = (p) => fs.lstatSync(p, { throwIfNoEntry: false })
function grupo(r) {
  if (r.propia && !r.archivada) return 'Mis proyectos'
  if (r.estado === 'Utilizado') return 'Utilizados'
  return r.reservada ? 'En producción' : r.estado
}

function nombre(r) {
  const ocr = r.placas?.[0]?.ocr?.split(/\r?\n/).find((l) => (l.match(/\p{L}{3,}/gu) || []).length >= 3)
  const primera = r.descripcion?.split(/\r?\n/).find((l) => (l.match(/\p{L}{3,}/gu) || []).length >= 2)
  const frase =
    [
      r.origen === 'Catálogo' ? r.titulo : null,
      primera,
      r.transcripcion,
      ocr,
      r.titulo,
      r.guion,
      r.tipo,
    ].find((x) => x?.trim() && x !== r.id) || 'Publicación'
  const limpio = frase
    .normalize('NFC')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/(\d)\/(?=\d)/g, '$1-')
    .replace(/[?!:]+\s+/g, ' - ')
    .replace(/[^\p{L}\p{N} .,_+%$()°-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const corto = limpio.length > 56 ? limpio.slice(0, 57).replace(/\s+\S*$/, '') : limpio
  return (
    (corto
      .slice(0, 56)
      .replace(/[. -]+$/, '')
      .replace(/^(con|prn|aux|nul|com\d|lpt\d)\./i, '$1 ') || 'Publicación') +
    ' - ' +
    r.archivo
  )
}

// Trabajar únicamente sobre los hijos directos previstos. Nunca atravesar un enlace o junction.
export function ruta(dir, rel, parte = '') {
  const [zona, hoja, ...resto] = rel.split('/')
  check(
    (grupos.includes(zona) || anteriores.includes(zona)) &&
      hoja && !resto.length && !/[\\:<>"/|?*\x00-\x1f]|[. ]$/.test(hoja),
    'Carpeta de ficha inválida.',
  )
  check(!parte || [ficha, imagen, subtitulo, ...textos].includes(parte), 'Archivo de ficha inválido.')
  let p = path.resolve(dir)
  for (const segmento of [zona, hoja, ...(parte ? parte.split('/') : [])]) {
    p = path.join(p, segmento)
    check(!existe(p)?.isSymbolicLink(), 'Hay un enlace de archivos en la ruta de la ficha.')
  }
  return p
}
function vacia(p) {
  try {
    fs.rmdirSync(p)
  } catch (e) {
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(e.code)) throw e
  }
}
function propia(dir, rel, r) {
  const f = ruta(dir, rel, ficha)
  check(
    rel.endsWith(' - ' + r.archivo) && existe(f)?.isFile() && json(f).id === r.id,
    'La carpeta está ocupada o falta su Ficha.json. Revisá ' + rel,
  )
}
export function preparar(dir, r) {
  const antes = r.carpeta
  const destino = grupo(r) + '/' + (antes ? antes.split('/')[1] : nombre(r))
  const base = ruta(dir, destino)
  mkdir(path.dirname(base))
  if (antes && antes !== destino && existe(ruta(dir, antes))) {
    propia(dir, antes, r)
    check(!existe(base), 'Ya existe una carpeta con ese nombre en ' + grupo(r))
    fs.renameSync(ruta(dir, antes), base)
  }
  if (existe(base)) propia(dir, destino, r)
  else {
    check(!antes, 'No se encuentra ' + antes + '. Si la moviste manualmente, devolvela a su ubicación.')
    fs.mkdirSync(base)
    atomic(ruta(dir, destino, ficha), JSON.stringify({ id: r.id, archivo: r.archivo }))
  }
  return destino
}

export function documentos(r) {
  const meta = [
    r.titulo,
    r.tipo,
    r.autor && 'Cuenta · ' + r.autor,
    r.fecha && 'Fecha · ' + r.fecha,
    r.url,
    'Código · ' + r.id,
    'Estado · ' + r.estado,
    r.reel && 'Etiqueta · Reel',
    r.carrusel && 'Etiqueta · Carrusel',
    r.historia && 'Etiqueta · Historia',
    r.reservada && 'En producción',
    r.proyecto && 'Proyecto · ' + r.proyecto,
    r.duracion && 'Duración · ' + r.duracion + ' s',
    r.tipo === 'Carrusel' && 'Placas · ' + r.cantidad,
    ...r.similares.map((s) => 'Coincidencia · ' + s.titulo + ' · ' + (s.decision || 'Revisar')),
  ]
  const ocr = r.placas
    .filter((p) => p.ocr?.trim())
    .map((p) => [p.etiqueta || p.numero, p.ocr.trim()].join('\r\n'))
    .join('\r\n\r\n')
  const valores = [
    meta.filter(Boolean).join('\r\n'),
    r.titulo,
    r.descripcion,
    ocr,
    r.transcripcion,
    r.guion,
  ]
  return textos.flatMap((f, i) => (valores[i]?.trim() ? [[f, valores[i].trim() + '\r\n']] : []))
}

export function guardar(dir, r) {
  const rel = preparar(dir, r)
  const anterior = json(ruta(dir, rel, ficha))
  const viejos = []
  const assets = []
  if (r.mosaico) assets.push([imagen, 'Mosaicos/' + r.archivo + '.webp'])
  if (r.srt) assets.push([subtitulo, 'Textos/' + r.archivo + '.srt'])
  for (const [parte, original] of assets) {
    const destino = ruta(dir, rel, parte)
    if (!r.carpeta) {
      const origen = legado(dir, original)
      const bytes = fs.readFileSync(origen)
      if (parte === imagen && r.mosaico.sha256)
        check(sha(bytes) === r.mosaico.sha256, 'Mosaico dañado en ' + original)
      mkdir(path.dirname(destino))
      if (!existe(destino)) atomic(destino, bytes)
      check(fs.readFileSync(destino).equals(bytes), 'No se pudo verificar ' + original)
      viejos.push(origen)
    }
    check(existe(destino)?.isFile(), 'Falta ' + parte + ' en ' + rel)
  }
  if (!r.carpeta) {
    const viejo = legado(dir, 'Textos/' + r.archivo + '.json')
    if (existe(viejo) && json(viejo).id === r.id) viejos.push(viejo)
  }
  if (r.mosaico) r.mosaico.archivo = rel + '/' + imagen
  if (r.srt) r.srt = rel + '/' + subtitulo
  r.carpeta = rel
  const archivos = {}
  for (const [parte, contenido] of documentos(r)) {
    const p = ruta(dir, rel, parte)
    mkdir(path.dirname(p))
    const hash = sha(contenido)
    const previo = existe(p) && sha(fs.readFileSync(p))
    // Un texto editado manualmente se conserva aunque se actualice la ficha.
    if (previo && previo !== hash && previo !== anterior.documentos?.[parte]) continue
    if (hash !== previo) atomic(p, contenido)
    archivos[parte] = hash
  }
  const { huellas, segmentos, versionFicha, tarea, reelEnlazado, carruselEnlazado, ...info } = r
  const huellaSRT = r.srt
    ? anterior.huellaSRT || sha(fs.readFileSync(ruta(dir, rel, subtitulo)))
    : undefined
  const data = JSON.stringify({
    ...info,
    huellas,
    marcas: r.srt ? undefined : segmentos,
    documentos: archivos,
    huellaSRT,
  })
  const file = ruta(dir, rel, ficha)
  atomic(file, data)
  check(fs.readFileSync(file, 'utf8') === data, 'Falló la verificación de ' + rel)
  return viejos
}

function legado(dir, archivo) {
  check(
    /^(Mosaicos\/[\w-]+\.webp|Textos\/[\w-]+\.(json|srt))$/.test(archivo),
    'Nombre de archivo inválido.',
  )
  const p = path.join(dir, archivo)
  check(
    !existe(path.dirname(p))?.isSymbolicLink() && (!existe(p) || existe(p).isFile()),
    'Archivo antiguo inválido.',
  )
  return p
}

export function borrarFicha(dir, rel, archivo) {
  const base = ruta(dir, rel)
  if (!existe(base)) return
  const file = ruta(dir, rel, ficha)
  if (!existe(file)) {
    vacia(base)
    return
  }
  const info = json(file)
  check(
    info.archivo === archivo && rel.endsWith(' - ' + archivo),
    'La carpeta pertenece a otra referencia.',
  )
  const files = [
    ...textos.filter((f) => info.documentos?.[f]),
    ...(info.mosaico ? [imagen] : []),
    ...(info.srt ? [subtitulo] : []),
  ]
  for (const f of files) {
    const p = ruta(dir, rel, f)
    if (!existe(p)) continue
    const hash = info.documentos?.[f] || (f === imagen ? info.mosaico.sha256 : info.huellaSRT)
    if (!hash || sha(fs.readFileSync(p)) === hash) fs.unlinkSync(p)
  }
  for (const sub of [imagen, subtitulo, textos[1]]) vacia(path.dirname(ruta(dir, rel, sub)))
  fs.unlinkSync(file)
  vacia(base)
}

export function medir(dir, rel) {
  let mosaicos = 0,
    textosBytes = 0
  for (const f of [imagen, subtitulo, ficha, ...textos]) {
    const stat = existe(ruta(dir, rel, f))
    if (!stat?.isFile()) continue
    if (f === imagen) mosaicos += stat.size
    else textosBytes += stat.size
  }
  return { mosaicos, textos: textosBytes }
}
