import path from 'node:path'
import fs from 'node:fs'
import { base, root, sha, read, json, allFiles, enlaces, check } from './util.mjs'
// Los vínculos son privados de este usuario y se aplican únicamente a la biblioteca elegida.
export function fuentes() {
  const dir = root()
  const config = path.join(base, 'vinculos.json')
  if (fs.existsSync(config)) {
    const datos = json(config)
    if (path.resolve(datos.biblioteca).toLowerCase() === path.dirname(dir).toLowerCase())
      return datos
  }
  return { reels: path.join(dir, 'Reels'), notas: path.join(dir, 'Notas') }
}
export const folder = (name) => path.join(fuentes().reels, name)
export const indiceProyectos = () => path.join(fuentes().notas, 'Reels y versiones.md')

// HyperFrames agrega fecha y hora al exportar. No emparejar títulos por prefijo.
export function historiasLocales(nombres) {
  const proyectos = nombres.filter(
    (n) => n && n !== '.' && n !== '..' && path.basename(n) === n && !n.startsWith('Historia - '),
  )
  if (!proyectos.length) return []
  const { reels, proyectos: config } = fuentes()
  const resultado = []
  const archivo = (file) => {
    try {
      const stat = fs.statSync(file, { throwIfNoEntry: false })
      return stat?.isFile() && stat.size > 0 ? stat : null
    } catch {
      return null
    }
  }
  const buscados = new Set(proyectos.flatMap((n) => [n, 'Historia - ' + n]))
  const videos = new Map()
  const carpetas = ['', 'Subidos', 'Reels', 'Reels/Reels Subidos', 'Historias', 'Historias/Historias Subidas']
  for (const sub of carpetas) {
    const dir = path.join(reels, sub)
    let archivos
    try {
      archivos = allFiles(dir)
    } catch {
      continue // Una carpeta de exportación no disponible no debe bloquear la biblioteca.
    }
    for (const nombre of archivos) {
      if (!/\.mp4$/i.test(nombre)) continue
      const titulo = path.parse(nombre).name.replace(/ \d{4}-\d\d-\d\d \d\d\.\d\d(?:\.\d\d)?$/, '')
      if (!buscados.has(titulo) && !buscados.has(titulo.replace(/ - Con voz propia$/, ''))) continue
      const file = path.join(dir, nombre)
      const stat = archivo(file)
      if (stat && (!videos.has(titulo) || stat.mtimeMs > videos.get(titulo).fecha))
        videos.set(titulo, { file, fecha: stat.mtimeMs })
    }
  }
  const videoDe = (titulo) => {
    const medio = config?.[titulo]?.medio
    if (medio && /\.mp4$/i.test(medio) && archivo(medio)) return medio
    const local = path.join(reels, titulo, titulo + '.mp4')
    return (
      videos.get(titulo)?.file ||
      videos.get(titulo + ' - Con voz propia')?.file ||
      (archivo(local) ? local : null)
    )
  }
  for (const proyecto of proyectos) {
    const historia = 'Historia - ' + proyecto
    const editable = path.join(reels, historia, 'index.html')
    const video = videoDe(historia)
    const index = archivo(editable) ? editable : null
    if (index || video)
      resultado.push({ proyecto, historia, editable: index, video, reel: videoDe(proyecto) })
  }
  return resultado
}
export function accesoProyecto(name) {
  const dir = folder(name)
  check(
    path.basename(name) === name && fs.existsSync(path.join(dir, 'index.html')),
    'Falta el editable del proyecto.',
  )
  return { directorio: dir, acceso: dir, nombre: name }
}
function guion(dir, archivo) {
  if (archivo && fs.existsSync(archivo)) {
    if (/\.md$/i.test(archivo)) return storyboard(archivo)
    return textoGuion(archivo)
  }
  for (const sub of ['', 'fuentes', 'voces', 'assets']) {
    const base = path.join(dir, sub)
    const archivos = allFiles(base)
    const nombre =
      archivos.find((n) => /^(guion|narrac|locuci).*\.txt$/i.test(n)) ||
      archivos.find((n) => /\.srt$/i.test(n))
    if (nombre) return textoGuion(path.join(base, nombre))
  }
  return storyboard(path.join(dir, 'STORYBOARD.md'))
}
function textoGuion(file) {
  const texto = read(file)
  return /\.srt$/i.test(file)
    ? texto.split(/\r?\n/).filter((l) => l && !/^\d+$|-->/.test(l)).join(' ')
    : texto.trim()
}
function storyboard(story) {
  return fs.existsSync(story)
    ? read(story)
        .split('\n')
        .filter((l) => /^\| \d.*? s \|/.test(l))
        .map((l) => l.split('|')[2]?.trim())
        .join(' ')
    : ''
}
export function proyectos() {
  const { reels, proyectos: vinculos } = fuentes()
  const indice = indiceProyectos()
  const catalog = fs.existsSync(indice) ? read(indice) : null
  const movies = ['', 'Subidos', 'Historias', 'Historias/Historias Subidas'].flatMap((sub) => {
    const dir = path.join(reels, sub)
    return allFiles(dir)
      .filter((n) => /\.mp4$/i.test(n))
      .map((n) => path.join(dir, n))
  })
  const result = []
  for (const name of allFiles(reels)) {
    const dir = path.join(reels, name)
    if (!fs.existsSync(path.join(dir, 'index.html'))) continue
    const ficha =
      catalog === null
        ? name
        : catalog
            .split('\n')
            .find((l) => l.includes('../Reels/' + name + '/index.html'))
            ?.match(/\[\[([^\]|]+)/)?.[1] || (catalog.includes('[[' + name + ']]') ? name : null)
    const vinculo = vinculos?.[name]
    const texto = guion(dir, vinculo?.guion)
    const ruta = ['fuentes', 'referencia', '']
      .map((sub) => {
        const base = path.join(dir, sub)
        const n = allFiles(base).find((f) => /^carrusel.*\.(png|jpg|webp)$/i.test(f))
        return n && path.join(base, n)
      })
      .find(Boolean)
    const movie = movies
      .filter((f) => path.parse(f).name === name || path.basename(f).startsWith(name + ' '))
      .sort()
      .at(-1)
    const file = vinculo?.medio && fs.existsSync(vinculo.medio) ? vinculo.medio : ruta || movie
    const firma = sha([texto, ficha, file, file && fs.statSync(file).mtimeMs].join('|'))
    result.push({
      id: vinculo?.id || 'proyecto-' + sha(name).slice(0, 14),
      proyecto: name,
      titulo: name,
      ficha,
      guion: texto,
      fuente: file,
      origen: 'Catálogo',
      tipo: ruta ? 'Carrusel' : 'Proyecto',
      firma,
    })
  }
  return result
}
export function historicos() {
  const items = proyectos()
  const anteriores = path.join(root(), 'Referencias')
  for (const id of allFiles(anteriores)) {
    const dir = path.join(anteriores, id)
    if (/\.mp4$/i.test(id)) {
      items.push({
        id: 'local-' + sha(id).slice(0, 14),
        titulo: path.parse(id).name,
        tipo: 'Reel',
        origen: 'Archivo',
        fuente: dir,
      })
      continue
    }
    const f = path.join(dir, 'Publicacion.json')
    if (!fs.existsSync(f)) continue
    const info = json(f),
      ref = enlaces(info.source).links[0]
    if (!ref || ref.id !== id) continue
    items.push({
      ...ref,
      origen: 'Archivo',
      autor: info.author,
      descripcion: info.description,
      fuente: dir,
      fecha: info.upload_date || null,
    })
  }
  return items
}
export async function local(ref) {
  if (ref.origen === 'Archivo' && ref.url) {
    const files = allFiles(ref.fuente)
    const media = files
      .filter((f) => /^\d+\.(jpg|png|webp|mp4)$/i.test(f))
      .sort((a, b) => parseInt(a) - parseInt(b))
      .reduce((list, f) => {
        const i = Number(path.parse(f).name) - 1
        const obj = (list[i] ||= {})
        obj[f.endsWith('.mp4') ? 'video' : 'image'] = path.join(ref.fuente, f)
        return list
      }, [])
    check(
      media.length === json(path.join(ref.fuente, 'Publicacion.json')).count &&
        media.filter(Boolean).length === media.length,
      'Faltan archivos originales.',
    )
    return { media: media.map((x) => (x.video ? { video: x.video, cover: x.image } : x)) }
  }
  if (ref.tipo === 'Carrusel') {
    const { recortar } = await import('./imagen.mjs')
    return {
      ...(await recortar(ref.fuente)),
      nota: 'Texto de la descripción obtenido por OCR de la captura original.',
    }
  }
  if (!ref.fuente) return { media: [] }
  return { media: [{ video: ref.fuente }] }
}
