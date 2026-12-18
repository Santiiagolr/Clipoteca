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
  String(texto).replace(/https?:\/\/(?:(?:www|m)\.)?instagram\.com\//gi, '\n$&')
const compartido = /(?<![\w.@/-])(?:https?:\/\/)?(?:(?:www|m)\.)?instagram\.com\/share\/((?:(?:p|reels?|tv)\/)?[\w-]{3,128})(?![\w-]|\/[\w-])\/?(?:\?[^\s<>"',;|()[\]{}\u200b]*)?/gi

// El token de share no es el ID de la publicación. Solo seguir redirecciones de Instagram.
async function destinoShare(url, solicitar) {
  const signal = AbortSignal.timeout(10000)
  for (let salto = 0; salto < 4; salto++) {
    const res = await solicitar(url, { redirect: 'manual', signal })
    await res.body?.cancel()
    const location = res.headers.get('location')
    if (res.status < 300 || res.status >= 400 || !location) return null
    const destino = new URL(location, url)
    if (
      destino.protocol !== 'https:' || destino.username || destino.password || destino.port ||
      !/^(?:(?:www|m)\.)?instagram\.com$/i.test(destino.hostname)
    ) return null
    url = destino.origin + destino.pathname
    if (/^\/share\//i.test(destino.pathname)) continue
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
    for (const m of separado.matchAll(compartido)) destinos.set(m[1], null)
    check(destinos.size <= 500, 'Procesá hasta 500 enlaces compartidos por lote.')
    const pendientes = destinos.keys()
    async function resolver() {
      for (const token of pendientes) {
        destinos.set(token, await consultar('https://www.instagram.com/share/' + token + '/'))
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, destinos.size) }, resolver))
    const fallidos = []
    const directos = separado.replace(compartido, (original, token) => {
      const url = destinos.get(token)
      if (url) return url
      fallidos.push(original)
      return ''
    })
    return { directos, fallidos }
  }
}

export function enlaces(texto) {
  const links = [],
    orden = []
  const indice = new Map()
  const separado = separar(texto)
  for (const m of separado.matchAll(
    /(?<![\w.@/-])(?:https?:\/\/)?(?:(?:www|m)\.)?instagram\.com\/(?:(?!share\/)[\w.]+\/)?(p|reels?|tv)\/([A-Za-z0-9_-]{3,64})(?![\w-])\/?(?:\?[^\s<>"',;|()[\]{}\u200b]*)?/gi,
  )) {
    const id = m[2],
      type = m[1].toLowerCase().replace('reels', 'reel')
    // La vista previa respeta todas las apariciones. La cola usa solo los códigos únicos.
    if (!indice.has(id)) indice.set(id, links.length)
    const posicion = indice.get(id)
    orden.push(posicion)
    if (posicion < links.length) continue
    const url = 'https://www.instagram.com/' + type + '/' + id + '/'
    links.push({
      id,
      url,
      original: m[0].replace(/[.,;!\])]+$/, ''),
      tipo: type === 'p' ? 'Publicación' : 'Reel',
    })
  }
  return { links, orden, repetidos: orden.length - links.length }
}
export const isoDate = (v) =>
  v?.match(/^\d{8}$/) ? v.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3') : null
export const stamp = (seconds) =>
  new Date(Math.floor(seconds * 1000)).toISOString().slice(seconds >= 3600 ? 11 : 14, 19)
