import fs from 'node:fs'
import path from 'node:path'
import { deps, base, run, allFiles, check, json, isoDate, mkdir } from './util.mjs'

const yt = path.join(deps, 'yt-dlp.exe')
const profile = path.join(base, 'Sesion Edge')
let context, opening
export function acceso() {
  return { abierta: !!context, perfil: fs.existsSync(path.join(profile, 'Default')) }
}
async function edge(visible) {
  if (context) return context
  if (!opening)
    opening = import('playwright-core')
      .then(({ chromium }) => chromium.launchPersistentContext(profile, {
        channel: 'msedge',
        headless: !visible,
        args: ['--no-first-run', '--disable-background-networking', '--disk-cache-size=10485760'],
      }))
      .then((ctx) => {
        context = ctx
        ctx.once('close', () => {
          if (context === ctx) context = null
        })
        return ctx
      })
      .finally(() => {
        opening = null
      })
  return opening
}
export async function sesion(accion) {
  if (accion === 'abrir') {
    const ctx = await edge(true)
    const page = ctx.pages()[0] || (await ctx.newPage())
    await page.goto('https://www.instagram.com/accounts/login/', {
      waitUntil: 'domcontentloaded',
      timeout: 45000,
    })
    await page.bringToFront()
  } else if (accion === 'cerrar') {
    await context?.close()
  } else if (accion === 'olvidar' && acceso().perfil) {
    const ctx = await edge(false)
    await ctx.clearCookies()
    await ctx.close()
  }
  return acceso()
}
async function cookieFile(dir) {
  const visible = !!context,
    ctx = await edge(false)
  try {
    const cookies = await ctx.cookies('https://www.instagram.com/')
    check(
      cookies.some((c) => c.name === 'sessionid' && c.value),
      'Iniciá sesión en Edge desde Configuración y reintentá.',
    )
    const lines = cookies.map((c) =>
      [
        c.domain,
        c.domain.startsWith('.') ? 'TRUE' : 'FALSE',
        c.path,
        c.secure ? 'TRUE' : 'FALSE',
        Math.max(0, Math.floor(c.expires)),
        c.name,
        c.value,
      ].join('\t'),
    )
    fs.writeFileSync(
      path.join(dir, 'sesion.txt'),
      '# Netscape HTTP Cookie File\n' + lines.join('\n') + '\n',
      { mode: 0o600 },
    )
  } finally {
    if (!visible) await ctx.close()
  }
}
async function descarga(ref, tmp, auth, signal, progress) {
  const dir = path.join(tmp, auth ? 'privado' : 'publico')
  mkdir(dir)
  const args = [
    '--ignore-config',
    '--ffmpeg-location',
    deps,
    '--no-cache-dir',
    '--no-progress',
    '--socket-timeout',
    '30',
    '--retries',
    '2',
    '--abort-on-error',
    '--no-warnings',
  ]
  if (auth) {
    await cookieFile(dir)
    args.push('--cookies', 'sesion.txt')
  }
  try {
    await run(
      yt,
      [
        ...args,
        '--ignore-no-formats-error',
        '--skip-download',
        '--write-info-json',
        '--write-thumbnail',
        '-o',
        '%(playlist_index|1)s.%(ext)s',
        ref.url,
      ],
      dir,
      signal,
      240000,
    )
    const files = allFiles(dir)
    const items = files
      .filter((f) => /^\d+\.info\.json$/.test(f))
      .map((f) => ({ file: f, n: parseInt(f), data: json(path.join(dir, f)) }))
      .sort((a, b) => a.n - b.n)
    const info = items[0]?.data
    check(info?.id === ref.id, 'Instagram no devolvió la publicación solicitada.')
    const posts = items.filter((x) => x.data._type !== 'playlist')
    check(
      posts.length > 0 && posts.length === (info.playlist_count || posts[0].data.playlist_count || 1),
      'Descarga incompleta. Volvé a intentar.',
    )
    const media = []
    for (const { file, n, data } of posts) {
      const img = files.find((f) => /^\d+\.(jpe?g|png|webp|avif)$/i.test(f) && parseInt(f) === n)
      const cover = img && path.join(dir, img)
      if (data.formats?.length || data.url) {
        progress(14, 'Descargando video ' + (media.length + 1))
        await run(
          yt,
          [
            ...args,
            '--load-info-json',
            file,
            '-f',
            'b[ext=mp4]/bv*+ba/b/bv',
            '--merge-output-format',
            'mp4',
            '-o',
            'video' + n + '.%(ext)s',
          ],
          dir,
          signal,
        )
        const v = allFiles(dir).find(
          (f) => f.startsWith('video' + n + '.') && /\.(mp4|mkv|webm|mov)$/i.test(f),
        )
        check(v, 'Falta el video de la publicación.')
        media.push({ video: path.join(dir, v), cover })
      } else {
        check(
          cover && ref.tipo !== 'Reel',
          'Instagram no entregó el contenido completo. Probá con la sesión de Edge.',
        )
        media.push({ image: cover })
      }
    }
    return {
      media,
      autor: info.channel || info.uploader || '',
      fecha: isoDate(info.upload_date),
      descripcion: info.description || posts[0].data.description || '',
      titulo: info.title || '',
    }
  } finally {
    if (auth) fs.rmSync(path.join(dir, 'sesion.txt'), { force: true })
  }
}
export async function instagram(ref, tmp, settings, signal, progress) {
  progress(4, 'Consultando Instagram')
  try {
    return await descarga(ref, tmp, false, signal, progress)
  } catch (e) {
    signal.throwIfAborted()
    if (!settings.edge || !acceso().perfil)
      throw Error(e.message + ' · Si Instagram pide acceso, abrí Edge desde Configuración.')
    progress(8, 'Reintentando con tu sesión de Edge')
    return descarga(ref, tmp, true, signal, progress)
  }
}
