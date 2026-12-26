import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

export const app = import.meta.dirname
export const base = path.resolve(
  process.env.CLIPOTECA_HOME || path.join(process.env.LOCALAPPDATA || os.homedir(), 'Clipoteca'),
)
export const deps = path.join(app, 'vendor')
export const modelos = deps
export const originales = path.join(base, 'Biblioteca')
export const root = () => {
  const cfg = path.join(base, 'preferencias.json')
  return path.join(fs.existsSync(cfg) ? json(cfg).carpeta : originales, 'Fuentes')
}
export const sha = (b) => createHash('sha256').update(b).digest('hex')
export const read = (f) => fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')
export const json = (f) => JSON.parse(read(f))
export const now = () => new Date().toISOString()
export const mkdir = (p) => fs.mkdirSync(p, { recursive: true })
export const allFiles = (p) => (fs.existsSync(p) ? fs.readdirSync(p) : [])
export const check = (ok, msg) => {
  if (!ok) throw Error(msg)
}
export function atomic(file, data) {
  const tmp = file + '.' + randomUUID() + '.tmp'
  try {
    fs.writeFileSync(tmp, data, { flag: 'wx', flush: true })
    fs.renameSync(tmp, file)
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}
export function run(bin, args, cwd, signal, timeout = 600000) {
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    if (bin === 'ffmpeg' || bin === 'ffprobe') bin = path.join(deps, bin + '.exe')
    const proc = spawn(bin, args, {
      cwd,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      signal,
      timeout,
      env: { ...process.env, OMP_THREAD_LIMIT: '3' },
    })
    let out = '',
      err = ''
    for (const [stream, fn] of [
      [proc.stdout, (t) => (out = (out + t).slice(-3000000))],
      [proc.stderr, (t) => (err = (err + t).slice(-3000000))],
    ])
      stream.setEncoding('utf8').on('data', fn)
    proc.once('error', reject)
    proc.once('close', (code) =>
      code === 0
        ? resolve({ out, err })
        : reject(
            Error(
              path.basename(bin) +
                ' · ' +
                (err.trim().split('\n').slice(-2).join(' ').slice(-420) ||
                  'Proceso interrumpido o sin respuesta'),
            ),
          ),
    )
  })
}
// Un segundo enlace puede empezar dentro de los parámetros o pegado al código anterior.
const separar = (texto) =>
  String(texto).replace(/https?:\/\/(?:(?:(?:www|m|mobile|web|mbasic)\.)?(?:instagram|tiktok|facebook)\.com|v[tm]\.tiktok\.com|(?:www\.)?fb\.watch)\//gi, '\n$&')
const compartido = /(?<![\w.@/-])(?:https?:\/\/)?(?:(?:www|m)\.)?instagram\.com\/share\/((?:(?:p|reels?|tv)\/)?[\w-]{3,128})(?![\w-]|\/[\w-])\/?(?:\?[^\s<>"',;|()[\]{}\u200b]*)?/gi

const cortoTikTok = /(?<![\w.@/-])(?:https?:\/\/)?(v[tm]\.tiktok\.com\/|(?:www\.)?tiktok\.com\/t\/)([\w-]{4,128})(?![\w-]|\/[\w-])\/?(?:\?[^\s<>"',;|()[\]{}\u200b]*)?/gi
const candidatosFB = /(?<![\w.@/-])(?:https?:\/\/)?(?:(?:(?:www|m|mobile|web|mbasic)\.)?facebook\.com|(?:www\.)?fb\.watch)\/[^\s<>"',;|()[\]{}\u200b]+/gi
const hostFB = /^(?:(?:(?:www|m|mobile|web|mbasic)\.)?facebook\.com|(?:www\.)?fb\.watch)$/i
const numeroFB = /^\d{5,22}$/
const codigoFB = /^(?:\d{5,22}|pfbid[A-Za-z0-9]{5,180})$/

// Facebook usa tanto rutas como parámetros para identificar contenido. Nunca persistir
// los demás parámetros (seguimiento, enlaces anidados o identificadores de sesión).
export function enlaceFacebook(input) {
  let url
  try { url = new URL(input) } catch { return null }
  if (!hostFB.test(url.hostname) || url.protocol !== 'https:' || url.username || url.password || url.port)
    return null
  const base = 'https://www.facebook.com'
  const ruta = url.pathname.replace(/\/$/, '')
  const param = key => url.searchParams.getAll(key).length === 1 ? url.searchParams.get(key) : ''
  if (url.hostname.endsWith('fb.watch'))
    return /^\/[\w-]{3,128}$/.test(ruta) ? { corto: 'https://fb.watch' + ruta + '/' } : null
  if (/^\/share\/(?:(?:v|r|p)\/)?[\w-]{3,128}$/i.test(ruta)) return { corto: base + ruta + '/' }
  const video = ruta.match(/^\/reels?\/(\d+)$/i)?.[1] ||
    ruta.match(/^\/[\w.-]{1,100}\/videos\/(?:[^/]{1,240}\/)?(\d+)$/i)?.[1] ||
    (/^\/(?:watch(?:\/live)?|(?:video\/)?video\.php|video\/embed|photo\.php)$/i.test(ruta) &&
      (param('v') || param('video_id')))
  if (numeroFB.test(video)) return { id: 'fb_' + video, url: base + '/reel/' + video + '/', tipo: 'Reel' }
  const foto = /^\/photo(?:\.php)?$/i.test(ruta) ? param('fbid') :
    ruta.match(/^\/[\w.-]{1,100}\/photos\/(?:[^/]{1,240}\/)?(\d+)$/i)?.[1]
  if (numeroFB.test(foto)) return { id: 'fb_f_' + foto, url: base + '/photo/?fbid=' + foto, tipo: 'Publicación' }
  const grupo = ruta.match(/^\/groups\/([\w-][\w.-]{0,99})\/(?:permalink|posts)\/([\w]+)$/i)
  const post = ruta.match(/^\/([\w-][\w.-]{0,99})\/posts\/(?:[^/]{1,240}\/)?(\w+)$/i)
  let codigo = grupo?.[2] || post?.[2], destino
  if (grupo) destino = '/groups/' + grupo[1] + '/posts/' + codigo + '/'
  else if (post) destino = '/' + post[1] + '/posts/' + codigo + '/'
  else if (/^\/(?:permalink|story)\.php$/i.test(ruta) && numeroFB.test(param('id'))) {
    codigo = param('story_fbid')
    destino = '/permalink.php?story_fbid=' + codigo + '&id=' + param('id')
  }
  if (!destino || !codigoFB.test(codigo)) return null
  // Un pfbid puede superar el límite de 64 caracteres de la biblioteca.
  const id = 'fb_p_' + (numeroFB.test(codigo) ? codigo : sha(codigo).slice(0, 32))
  return { id, url: base + destino, tipo: 'Publicación' }
}

function* facebookEn(texto) {
  for (const m of texto.matchAll(candidatosFB)) {
    const original = m[0].replace(/[.!?…]+$/, '')
    const ref = enlaceFacebook('https://' + original.replace(/^https?:\/\//i, '').replaceAll('&amp;', '&'))
    yield { inicio: m.index, original, ref }
  }
}

// Resolver cada enlace corto exclusivamente dentro de su plataforma.
async function destinoShare(url, solicitar) {
  const facebook = hostFB.test(new URL(url).hostname)
  const tiktok = /(^|\.)tiktok\.com$/.test(new URL(url).hostname)
  const hosts = tiktok ? /^(?:(?:www|m|vt|vm)\.)?tiktok\.com$/i : /^(?:(?:www|m)\.)?instagram\.com$/i
  const signal = AbortSignal.timeout(10000)
  for (let salto = 0; salto < 4; salto++) {
    const res = await solicitar(url, { redirect: 'manual', signal })
    await res.body?.cancel()
    const location = res.headers.get('location')
    if (res.status < 300 || res.status >= 400 || !location) return null
    const destino = new URL(location, url)
    if (facebook) {
      const ref = enlaceFacebook(destino)
      if (!ref?.corto) return ref?.url || null
      url = ref.corto
      continue
    }
    if (
      destino.protocol !== 'https:' || destino.username || destino.password || destino.port ||
      !hosts.test(destino.hostname)
    ) return null
    url = destino.origin + destino.pathname
    const corto = tiktok
      ? /^v[tm]\./.test(destino.hostname) || /^\/t\//.test(destino.pathname)
      : /^\/share\//i.test(destino.pathname)
    if (corto) continue
    const ref = enlaces(url).links[0]
    return ref && ref.original === url ? ref.url : null
  }
  return null
}

// Reutilizar la resolución entre la vista previa y Agregar, sin guardar tokens en disco.
export function crearResolver(solicitar = fetch) {
  const cache = new Map()
  function consultar(url) {
    const previo = cache.get(url)
    if (previo?.vence > Date.now()) return previo.promesa
    const promesa = destinoShare(url, solicitar).catch(() => null)
    if (cache.size >= 500) cache.delete(cache.keys().next().value)
    cache.set(url, { promesa, vence: Date.now() + 300000 })
    promesa.then((valor) => {
      if (!valor && cache.get(url)?.promesa === promesa) cache.delete(url)
    })
    return promesa
  }
  return async (texto) => {
    const separado = separar(texto)
    const destinos = new Map()
    const cortes = []
    for (const { inicio, original, ref } of facebookEn(separado)) {
      if (ref?.url) continue
      if (ref?.corto) destinos.set(ref.corto, null)
      cortes.push({ inicio, original, url: ref?.corto })
    }
    for (const patron of [compartido, cortoTikTok]) {
      for (const m of separado.matchAll(patron)) {
        const url = patron === compartido
          ? 'https://www.instagram.com/share/' + m[1] + '/'
          : 'https://' + m[1].toLowerCase() + m[2] + '/'
        destinos.set(url, null)
        cortes.push({ inicio: m.index, original: m[0], url })
      }
    }
    check(destinos.size <= 500, 'Procesá hasta 500 enlaces compartidos por lote.')
    const pendientes = destinos.keys()
    async function resolver() {
      for (const url of pendientes) destinos.set(url, await consultar(url))
    }
    await Promise.all(Array.from({ length: Math.min(4, destinos.size) }, resolver))
    const fallidos = []
    let directos = '', pos = 0
    for (const { inicio, original, url } of cortes.sort((a, b) => a.inicio - b.inicio)) {
      const destino = destinos.get(url)
      if (!destino) fallidos.push(original)
      directos += separado.slice(pos, inicio) + (destino || '\n')
      pos = inicio + original.length
    }
    return { directos: directos + separado.slice(pos), fallidos }
  }
}

export function enlaces(texto) {
  const links = [],
    orden = []
  const indice = new Map()
  const separado = separar(texto)
  const encontrados = []
  for (const { inicio, ref } of facebookEn(separado)) {
    if (ref?.url) encontrados.push({ inicio, ...ref, original: ref.url, origen: 'Facebook' })
  }
  for (const m of separado.matchAll(
    /(?<![\w.@/-])(?:https?:\/\/)?(?:(?:www|m)\.)?(?:instagram\.com\/(?:(?!share\/)[\w.]+\/)?(p|reels?|tv)\/([\w-]{3,64})|tiktok\.com\/@([\w.]{1,32})\/(video|photo)\/(\d{15,22}))(?![\w-])\/?(?:\?[^\s<>"',;|()[\]{}\u200b]*)?/gi,
  )) {
    const id = m[3] ? 'tt_' + m[5] : m[2],
      type = (m[1] || m[4]).toLowerCase().replace('reels', 'reel')
    const url = m[3] ? 'https://www.tiktok.com/@' + m[3] + '/' + type + '/' + m[5]
      : 'https://www.instagram.com/' + type + '/' + id + '/'
    encontrados.push({
      inicio: m.index,
      id,
      url,
      original: m[0].replace(/[.,;!\])]+$/, ''),
      origen: m[3] ? 'TikTok' : 'Instagram',
      tipo: type === 'p' || type === 'photo' ? 'Publicación' : 'Reel',
    })
  }
  // La vista previa respeta todas las apariciones. La cola usa solo los códigos únicos.
  for (const { inicio, ...ref } of encontrados.sort((a, b) => a.inicio - b.inicio)) {
    if (!indice.has(ref.id)) {
      indice.set(ref.id, links.length)
      links.push(ref)
    }
    orden.push(indice.get(ref.id))
  }
  return { links, orden, repetidos: orden.length - links.length }
}
export const isoDate = (v) =>
  v?.match(/^\d{8}$/) ? v.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3') : null
export const stamp = (seconds) =>
  new Date(Math.floor(seconds * 1000)).toISOString().slice(seconds >= 3600 ? 11 : 14, 19)
