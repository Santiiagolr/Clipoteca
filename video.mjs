import path from 'node:path'
import fs from 'node:fs'
import { deps, modelos, run, stamp, json, check, allFiles } from './util.mjs'
import { fingerprint } from './imagen.mjs'
const whisper = path.join(deps, 'Release', 'whisper-cli.exe')
const model = path.join(modelos, 'ggml-large-v3-turbo.bin')
const vad = path.join(modelos, 'ggml-silero-v6.2.0.bin')
const srtTime = (t) => new Date(Math.round(t * 1000)).toISOString().slice(11, 23).replace('.', ',')
export const subtitulos = (segments) =>
  segments
    .map(
      ({ inicio, fin, texto }, i) =>
        i + 1 + '\n' + srtTime(inicio) + ' --> ' + srtTime(fin) + '\n' + texto + '\n',
    )
    .join('\n')

async function transcribe(input, dir, duration, settings, signal) {
  await run(
    'ffmpeg',
    ['-nostdin', '-v', 'error', '-i', input, '-vn', '-ar', '16000', '-ac', '1', 'voz.wav'],
    dir,
    signal,
  )
  const args = [
    '-m',
    model,
    '-l',
    settings.idioma,
    '--vad',
    '-vm',
    vad,
    '-oj',
    '-of',
    'voz',
    '-f',
    'voz.wav',
  ]
  if (!settings.gpu) args.push('-ng')
  const { err } = await run(whisper, args, dir, signal, 1800000)
  const spoken = [...err.matchAll(/VAD segment \d+: start = ([\d.]+), end = ([\d.]+)/g)]
  const silencios = []
  let last = 0
  for (const [, a, b] of spoken) {
    if (+a - last >= 0.25) silencios.push({ inicio: last, fin: Math.min(+a, duration) })
    last = +b
  }
  if (duration - last >= 0.25) silencios.push({ inicio: last, fin: duration })
  const raw = json(path.join(dir, 'voz.json'))
  const segmentos = []
  for (const item of raw.transcription) {
    const inicio = Math.max(0, item.offsets.from / 1000),
      fin = Math.min(duration, item.offsets.to / 1000)
    const texto = item.text.trim()
    if (!texto) continue
    check(
      Number.isFinite(inicio) && fin > inicio && inicio >= (segmentos.at(-1)?.inicio ?? 0),
      'Whisper produjo tiempos inválidos.',
    )
    segmentos.push({ inicio, fin, texto })
  }
  const sinVoz = /Final speech segments after filtering: 0\b/.test(err)
  check(
    (spoken.length && segmentos.some((s) => /\p{L}/u.test(s.texto))) || sinVoz,
    'No se pudo validar la transcripción. Reintentá con otro idioma.',
  )
  return {
    segmentos,
    silencios,
    voz: sinVoz ? 'Sin voz detectada' : 'Transcrita',
    motor: /using CUDA/.test(err) ? 'Whisper Large V3 Turbo · CUDA' : 'Whisper Large V3 Turbo · CPU',
    idioma: raw.result?.language,
  }
}
function distance(a, b) {
  let v = BigInt('0x' + a.hash.phash) ^ BigInt('0x' + b.hash.phash),
    n = 0
  while (v) {
    n++
    v &= v - 1n
  }
  return n
}
async function capturas(input, dir, duration, cover, signal) {
  // Combinar cortes con muestras regulares para conservar cambios de texto en tomas fijas.
  const step = duration / 30
  const filter =
    "scale=540:-2,select='isnan(prev_selected_t)+gte(t-prev_selected_t," +
    step +
    ')+gt(scene,0.16)*gte(t-prev_selected_t,' +
    step / 3 +
    ")',showinfo"
  const { err } = await run(
    'ffmpeg',
    [
      '-nostdin',
      '-hide_banner',
      '-i',
      input,
      '-an',
      '-vf',
      filter,
      '-fps_mode',
      'vfr',
      '-q:v',
      '2',
      'f%03d.jpg',
    ],
    dir,
    signal,
  )
  const times = [...err.matchAll(/showinfo[^\n]+?\bpts_time:\s*([0-9.e+-]+)/g)].map((m) => +m[1])
  const files = allFiles(dir)
    .filter((f) => /^f\d+\.jpg$/.test(f))
    .sort()
  check(files.length && times.length === files.length, 'No se pudieron validar las marcas de tiempo.')
  const candidates = []
  for (const [i, f] of files.entries()) {
    const image = path.join(dir, f),
      time = times[i]
    candidates.push({ image, time, label: stamp(time), hash: await fingerprint(image) })
  }
  const first = cover
    ? { image: cover, time: 0, label: 'Portada · 00:00', hash: await fingerprint(cover) }
    : candidates.shift()
  const chosen = [first]
  if (candidates.length) chosen.push(candidates.pop())
  const target = Math.min(12, Math.max(7, Math.ceil(duration / 4) + 1))
  while (candidates.length && chosen.length < target) {
    let best = -1,
      score = -1
    for (const [j, f] of candidates.entries()) {
      const gap = Math.min(...chosen.map((x) => Math.abs(f.time - x.time))) / duration
      const diff = Math.min(...chosen.map((x) => distance(x, f)))
      if (diff < 7 && chosen.length >= 6) continue
      const weight = gap * 70 + Math.min(24, diff) + (diff < 7 ? -20 : 0)
      if (weight > score) {
        best = j
        score = weight
      }
    }
    if (best < 0) break
    chosen.push(candidates.splice(best, 1)[0])
  }
  return chosen.sort((a, b) => a.time - b.time)
}
export async function video({ video, cover }, dir, settings, signal, progress) {
  const ascii = path.join(dir, 'entrada' + path.extname(video))
  // Los ejecutables usan rutas simples dentro del directorio de trabajo.
  try {
    fs.linkSync(video, ascii)
  } catch {
    fs.copyFileSync(video, ascii)
  }
  const { out } = await run(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type', '-of', 'json', ascii],
    dir,
    signal,
  )
  const meta = JSON.parse(out),
    duracion = Number(meta.format.duration)
  check(duracion > 0 && meta.streams.some((s) => s.codec_type === 'video'), 'El video está incompleto.')
  progress(26, 'Seleccionando fotogramas')
  const frames = await capturas(ascii, dir, duracion, cover, signal)
  if (settings.soloGuion)
    return { frames, duracion, segmentos: [], silencios: [], voz: 'Guion de producción' }
  progress(44, 'Transcribiendo con Whisper')
  const audio = meta.streams.some((s) => s.codec_type === 'audio')
  const speech = audio
    ? await transcribe(ascii, dir, duracion, settings, signal)
    : { segmentos: [], silencios: [{ inicio: 0, fin: duracion }], voz: 'Sin pista de audio' }
  return { frames, duracion, ...speech }
}
