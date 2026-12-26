import fs from 'node:fs'
import path from 'node:path'
import { check, deps, enlaceFacebook, isoDate, json, run } from './util.mjs'

const acceso = 'Facebook no entregó el contenido. Verificá que sea público y se pueda abrir sin iniciar sesión.'

// Sólo se lee el objeto principal de la publicación o la foto que se abrió.
// Ignorar recomendaciones, fotos de perfil, comentarios y el resto del álbum.
function publicacionVisible(foto) {
  const datos = []
  function buscar(obj) {
    if (!obj || typeof obj !== 'object') return
    const data = obj.__bbox?.result?.data
    if (data) {
      datos.push(data)
      return
    }
    for (const valor of Object.values(obj)) buscar(valor)
  }
  for (const script of document.querySelectorAll('script[type="application/json"]')) {
    if (!/currMedia|creation_story|node_v2|container_story/.test(script.textContent)) continue
    try { buscar(JSON.parse(script.textContent)) } catch {}
  }
  const post = datos.find(d => d.node_v2?.post_id && d.node_v2.attachments)?.node_v2
  const fotoActual = datos.find(d => d.currMedia?.id)?.currMedia
  if (foto ? !fotoActual : !post) return false
  const historia = foto ? datos.find(d => d.creation_story?.actors)?.creation_story ||
    datos.find(d => d.container_story?.actors)?.container_story : post
  const contenido = historia?.comet_sections?.content?.story
  const items = []
  let total = 0
  function agregar(m) {
    items.push({ tipo: m?.__typename, id: m?.id,
      url: m?.viewer_image?.uri || m?.photo_image?.uri || m?.image?.uri })
  }
  if (foto) {
    agregar(fotoActual)
    total = 1
  } else {
    for (const item of post.attachments) {
      const adjunto = item.styles?.attachment || item
      const galeria = adjunto.all_subattachments || adjunto.subattachments
      if (galeria) {
        total += galeria.count ?? -1
        for (const nodo of galeria.nodes || []) agregar(nodo.media)
      } else {
        total++
        agregar(adjunto.media)
      }
    }
  }
  return {
    id: foto ? fotoActual.id : post.post_id, total, items,
    autor: historia?.actors?.[0]?.name || fotoActual?.owner?.name || '',
    descripcion: contenido?.message?.text || contenido?.comet_sections?.message?.story?.message?.text ||
      historia?.message?.text || '',
    fecha: historia?.creation_time || fotoActual?.created_time,
  }
}

export function validarPublicacion(ref, datos) {
  const codigo = new URL(ref.url).searchParams.get('story_fbid') || ref.url.split('/').at(-2)
  const foto = ref.id.startsWith('fb_f_')
  const id = foto ? ref.id.slice(5) : codigo
  check(/^\d{5,22}$/.test(datos.id) && (id.startsWith('pfbid') || datos.id === id),
    'Facebook devolvió otra publicación.')
  check(datos.items.length, 'La publicación de Facebook no contiene fotos o videos compatibles.')
  check(datos.total === datos.items.length,
    'Facebook no mostró todas las imágenes o videos. Probá con los enlaces individuales.')
  for (const m of datos.items) {
    check(/^\d{5,22}$/.test(m.id), acceso)
    if (m.tipo === 'Video' && !foto) continue
    check(m.tipo === 'Photo' && (!foto || m.id === id) &&
      /^https:\/\/[a-z0-9.-]+\.fbcdn\.net\//i.test(m.url), 'Facebook no entregó una foto compatible.')
  }
}

async function leerPublicacion(ref, signal) {
  const { chromium } = await import('playwright-core')
  const browser = await chromium.launch({ channel: 'msedge', headless: true })
    .catch(() => { throw Error('Para leer las fotos y publicaciones de Facebook necesitás Microsoft Edge.') })
  const cerrar = () => browser.close().catch(() => {})
  signal.addEventListener('abort', cerrar, { once: true })
  try {
    signal.throwIfAborted()
    const page = await browser.newPage({ serviceWorkers: 'block' })
    await page.route('**/*', route => {
      const req = route.request()
      const permitido = /^https:\/\/(?:[\w-]+\.)*(?:facebook\.com|fbcdn\.net)\//i.test(req.url())
      return permitido && !['media', 'font', 'image'].includes(req.resourceType()) ?
        route.continue() : route.abort()
    })
    const respuesta = await page.goto(ref.url, { waitUntil: 'domcontentloaded', timeout: 30000 })
    check(respuesta?.ok() && enlaceFacebook(page.url())?.id === ref.id, acceso)
    const handle = await page.waitForFunction(publicacionVisible, ref.id.startsWith('fb_f_'),
      { polling: 500, timeout: 15000 })
    check(enlaceFacebook(page.url())?.id === ref.id, acceso)
    return await handle.jsonValue()
  } catch {
    signal.throwIfAborted()
    throw Error(acceso)
  } finally {
    signal.removeEventListener('abort', cerrar)
    await cerrar()
  }
}

async function video(id, dir, signal) {
  // Watch permite tratar un Reel y una URL de video como una misma publicación.
  try {
    await run(path.join(deps, 'yt-dlp.exe'), [
      '--ignore-config', '--no-cache-dir', '--no-playlist', '--no-progress',
      '--socket-timeout', '30', '--retries', '2', '--write-info-json', '--ffmpeg-location', deps,
      '-f', 'bv[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv[ext=mp4]', '--merge-output-format', 'mp4',
      '-o', 'video.%(ext)s', 'https://www.facebook.com/watch/?v=' + id,
    ], dir, signal, 240000)
  } catch (e) {
    signal.throwIfAborted()
    if (/login|log in|private|unavailable|authentication|rate.limit|cannot parse|unable to extract|403|429/i.test(e.message))
      throw Error(acceso)
    throw Error('No se pudo descargar el video de Facebook. ' + e.message)
  }
  const info = json(path.join(dir, 'video.info.json'))
  check(info.id === id && info.extractor === 'facebook' && !info.playlist_id,
    'Facebook no devolvió el video solicitado.')
  const archivo = path.join(dir, 'video.mp4')
  check(fs.existsSync(archivo) && fs.statSync(archivo).size, 'Video de Facebook incompleto.')
  return { media: [{ video: archivo }], autor: info.uploader || info.channel || '',
    fecha: isoDate(info.upload_date), descripcion: info.description || '', titulo: info.title || '' }
}

export async function facebook(ref, tmp, signal, progress) {
  const post = enlaceFacebook(ref.url)
  check(post?.id && post.id === ref.id && post.url === ref.url, 'Enlace de Facebook inválido.')
  signal.throwIfAborted()
  if (post.tipo === 'Reel') {
    progress(12, 'Descargando video de Facebook')
    return video(post.id.slice(3), tmp, signal)
  }
  progress(4, 'Consultando Facebook')
  const datos = await leerPublicacion(post, signal)
  validarPublicacion(post, datos)
  const media = []
  for (const [i, m] of datos.items.entries()) {
    signal.throwIfAborted()
    progress(10 + Math.floor(25 * i / datos.total), 'Descargando de Facebook · ' + (i + 1) + ' de ' + datos.total)
    if (m.tipo === 'Video') {
      const dir = path.join(tmp, 'video-' + i)
      fs.mkdirSync(dir)
      media.push(...(await video(m.id, dir, signal)).media)
    } else {
      const res = await fetch(m.url, {
        redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
      })
      check(res.ok && res.headers.get('content-type')?.startsWith('image/'), 'No se pudo descargar la foto ' + (i + 1))
      const image = path.join(tmp, 'placa-' + i + '.jpg')
      fs.writeFileSync(image, Buffer.from(await res.arrayBuffer()))
      media.push({ image })
    }
  }
  return { media, autor: datos.autor, descripcion: datos.descripcion,
    fecha: datos.fecha ? new Date(datos.fecha * 1000).toISOString().slice(0, 10) : null }
}
