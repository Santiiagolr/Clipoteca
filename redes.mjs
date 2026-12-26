import fs from 'node:fs'
import path from 'node:path'
import { facebook } from './facebook.mjs'
import { instagram } from './instagram.mjs'
import { check, deps, isoDate, json, run, enlaces } from './util.mjs'

export const esRed = (origen) => origen === 'Instagram' || origen === 'TikTok' || origen === 'Facebook'

// Las publicaciones /photo/ pueden tener música. La pista de audio sola no representa las placas.
export function datosFotos(item, id) {
  check(item?.id === id && item.imagePost?.images?.length, 'TikTok no entregó las fotos de la publicación.')
  const urls = item.imagePost.images.map((foto) => {
    const url = foto.imageURL?.urlList?.find((s) =>
      /^https:\/\/[\w.-]+\.(?:tiktokcdn(?:-us|-eu)?|tiktokv|tiktok|byteoversea)\.com\//i.test(s))
    check(url, 'TikTok no entregó todas las placas del carrusel.')
    return url
  })
  return {
    urls,
    autor: item.author?.uniqueId || '',
    fecha: item.createTime ? new Date(Number(item.createTime) * 1000).toISOString().slice(0, 10) : null,
    descripcion: item.desc || '',
  }
}

async function fotos(ref, tmp, signal, progress) {
  const { chromium } = await import('playwright-core')
  const browser = await chromium.launch({ channel: 'msedge', headless: true })
  const cerrar = () => browser.close().catch(() => {})
  signal.addEventListener('abort', cerrar, { once: true })
  try {
    signal.throwIfAborted()
    const page = await browser.newPage()
    await page.goto(ref.url, { waitUntil: 'domcontentloaded', timeout: 30000 })
    const item = await page.evaluate((id) => {
      const read = (key) => JSON.parse(document.getElementById(key)?.textContent || '{}')
      return read('__UNIVERSAL_DATA_FOR_REHYDRATION__').__DEFAULT_SCOPE__?.['webapp.video-detail']
        ?.itemInfo?.itemStruct || read('SIGI_STATE').ItemModule?.[id]
    }, ref.id.slice(3))
    const { urls, ...info } = datosFotos(item, ref.id.slice(3))
    const media = []
    for (const [i, url] of urls.entries()) {
      signal.throwIfAborted()
      progress(10 + Math.floor(25 * i / urls.length), 'Descargando placa ' + (i + 1))
      const res = await fetch(url, {
        redirect: 'error', headers: { Referer: 'https://www.tiktok.com/' },
        signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
      })
      check(res.ok && res.headers.get('content-type')?.startsWith('image/'), 'No se pudo descargar la placa ' + (i + 1))
      const image = path.join(tmp, 'placa-' + i + '.jpg')
      fs.writeFileSync(image, Buffer.from(await res.arrayBuffer()))
      media.push({ image })
    }
    return { ...info, media }
  } finally {
    signal.removeEventListener('abort', cerrar)
    await cerrar()
  }
}

export async function descargarRed(ref, tmp, settings, signal, progress) {
  if (ref.origen === 'Facebook') return facebook(ref, tmp, signal, progress)
  if (ref.origen === 'Instagram') return instagram(ref, tmp, settings, signal, progress)
  const post = enlaces(ref.url).links[0]
  check(post?.origen === 'TikTok' && post.id === ref.id && post.url === ref.url, 'Enlace de TikTok inválido.')
  progress(4, 'Consultando TikTok')
  if (ref.url.includes('/photo/')) return fotos(ref, tmp, signal, progress)
  progress(14, 'Descargando video de TikTok')
  await run(path.join(deps, 'yt-dlp.exe'), [
    '--ignore-config', '--no-cache-dir', '--no-playlist', '--no-progress',
    '--socket-timeout', '30', '--retries', '2', '--write-info-json',
    '--ffmpeg-location', deps, '-f', 'b[ext=mp4]/b', '-o', 'post.%(ext)s', ref.url,
  ], tmp, signal, 240000)
  const info = json(path.join(tmp, 'post.info.json'))
  check('tt_' + info.id === ref.id, 'TikTok no devolvió la publicación solicitada.')
  const video = path.join(tmp, 'post.' + info.ext)
  check(['mp4', 'webm', 'mkv'].includes(info.ext) && fs.statSync(video).size, 'Video de TikTok incompleto.')
  return {
    media: [{ video }],
    autor: info.uploader || post.url.split('@')[1].split('/')[0],
    fecha: isoDate(info.upload_date),
    descripcion: info.description || '',
    titulo: info.title || '',
  }
}
