import sharp from 'sharp'
import fs from 'node:fs'
import { modelos, sha, check } from './util.mjs'

// Los originales se procesan una sola vez. Evitar retener operaciones y píxeles entre lotes.
sharp.cache(false)

export function miniatura(file) {
  return sharp(file)
    .resize(560, 406, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 84, effort: 2 })
    .toBuffer()
}

const basis = Array.from({ length: 8 }, (_, k) =>
  Array.from({ length: 32 }, (_, x) => Math.cos(((x + 0.5) * k * Math.PI) / 32)),
)
export async function fingerprint(file) {
  const input = Buffer.isBuffer(file) ? file : fs.readFileSync(file)
  const gray = await sharp(input)
    .autoOrient()
    .resize(32, 32, { fit: 'fill' })
    .flatten({ background: '#fff' })
    .greyscale()
    .raw()
    .toBuffer()
  const dct = []
  for (const by of basis)
    for (const bx of basis) {
      let sum = 0
      for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) sum += gray[y * 32 + x] * bx[x] * by[y]
      dct.push(Math.round(sum * 100) / 100)
    }
  const median = dct.slice(1).sort((a, b) => a - b)[31]
  return {
    sha256: sha(input),
    phash: BigInt('0b' + dct.map((x) => +(x > median)).join(''))
      .toString(16)
      .padStart(16, '0'),
  }
}
let worker, lang
export async function stopOCR() {
  if (worker) await worker.terminate()
  worker = null
}
export async function ocr(file, language = 'spa', mode = '11') {
  if (!worker || lang !== language) {
    await stopOCR()
    const { createWorker } = await import('tesseract.js')
    worker = await createWorker(language, 1, {
      langPath: modelos,
      gzip: false,
      cacheMethod: 'none',
      errorHandler: () => {},
    })
    lang = language
  }
  await worker.setParameters({ tessedit_pageseg_mode: mode, user_defined_dpi: '180' })
  const input = await sharp(file)
    .autoOrient()
    .resize({ width: 1080, height: 1800, fit: 'inside' })
    .greyscale()
    .normalize()
    .sharpen()
    .png()
    .toBuffer()
  let { data } = await worker.recognize(input, {}, { text: true, tsv: true })
  const score = (d) => (d.text.match(/\p{L}{3,}/gu) || []).join('').length * (d.confidence + 35)
  if (mode === '11' && score(data) < 3600) {
    const mask = await sharp(input).threshold(228).negate().png().toBuffer()
    const second = await worker.recognize(mask, {}, { text: true, tsv: true })
    if (score(second.data) > score(data)) data = second.data
  }
  const heights = data.tsv
    .trim()
    .split('\n')
    .map((l) => l.split('\t'))
    .filter((c) => c[0] === '5' && Number(c[10]) > 55)
    .map((c) => Number(c[9]))
    .sort((a, b) => a - b)
  const text = data.text
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => /\p{L}{3}|\d|[%$€]|\b(?:sí|no|rg|iva)\b/iu.test(s))
    .join('\n')
  return { text, small: heights.length > 5 && heights[Math.floor(heights.length * 0.3)] < 32 }
}
function runs(values, min) {
  const result = []
  for (let i = 0; i < values.length; i++) {
    if (!values[i]) continue
    const start = i
    while (values[i]) i++
    if (i - start >= min) result.push([start, i])
  }
  return result
}
// Los originales antiguos son capturas de una grilla. Los botones azules delimitan las filas.
export async function recortar(file) {
  const {
    data,
    info: { width: w, height: h },
  } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const azul = (x, y) => {
    const i = (w * y + x) * 3
    return data[i] < 80 && data[i + 1] > 75 && data[i + 1] < 150 && data[i + 2] > 225
  }
  const rows = Array.from({ length: h }, (_, y) => {
    let count = 0
    for (let x = 0; x < w; x += 3) count += azul(x, y)
    return count > w * 0.045
  })
  const buttons = runs(rows, 24)
  const media = []
  let bottom = 0
  for (const [y, end] of buttons) {
    const cols = Array.from({ length: w }, (_, x) => azul(x, y + 8) && azul(x, end - 8))
    const spans = runs(cols, w * 0.2)
    if (!spans.length) continue
    const step = spans[0][1] - spans[0][0]
    const width = Math.min(Math.round(step * 1.11), w)
    const height = Math.min(y - bottom - 16, Math.round(width * 1.31))
    if (height < step * 0.8) continue
    for (const [a, b] of spans) {
      const left = Math.max(0, Math.min(w - width, Math.round((a + b - width) / 2)))
      const image = await sharp(file)
        .extract({ left, top: y - 10 - height, width, height })
        .png()
        .toBuffer()
      media.push({ image })
    }
    bottom = end
  }
  check(media.length >= 2, 'No se pudo separar la captura histórica ' + file)
  let descripcion = ''
  if (h - bottom > 50) {
    const crop = await sharp(file)
      .extract({ left: 0, top: bottom + 8, width: w, height: h - bottom - 8 })
      .negate()
      .png()
      .toBuffer()
    descripcion = (await ocr(crop, 'spa', '6')).text
  }
  return { media, descripcion }
}
export async function mosaico(frames, settings) {
  const count = frames.length
  check(count, 'No hay imágenes para el mosaico.')
  const cols = Math.ceil(Math.sqrt(count)),
    rows = Math.ceil(count / cols)
  const ratios = await Promise.all(
    frames.map(async (f) => {
      const m = await sharp(f.image).metadata()
      return (m.autoOrient?.height || m.height) / (m.autoOrient?.width || m.width)
    }),
  )
  const label = frames.some((f) => f.time != null)
  const ratio = Math.max(...ratios)
  const gap = 5
  const max = settings.maximo
  const width = Math.floor(
    Math.min(settings.ancho, max / cols - gap, (max / rows - gap) / (ratio + 0.103)),
  )
  const bar = Math.ceil(width * 0.1),
    height = Math.floor(width * ratio)
  const layers = []
  for (const [i, f] of frames.entries()) {
    const left = (i % cols) * (width + gap),
      top = Math.floor(i / cols) * (height + gap + bar)
    const input = await sharp(f.image)
      .autoOrient()
      .resize(width, height, { fit: 'contain', background: '#10283c' })
      .png()
      .toBuffer()
    const title = label ? f.label : String(i + 1).padStart(2, '0')
    const banner =
      '<svg width="' +
      width +
      '" height="' +
      bar +
      '"><text x="50%" y="74%" text-anchor="middle" font-family="Arial" font-size="' +
      Math.floor(bar * 0.69) +
      '" font-weight="bold" fill="#fff">' +
      title +
      '</text></svg>'
    layers.push({ input, left, top: top + bar }, { input: Buffer.from(banner), left, top })
  }
  const W = cols * (width + gap) - gap,
    H = rows * (height + bar + gap) - gap
  check(W <= max && H <= max, 'El mosaico excede el tamaño máximo.')
  const source = sharp({ create: { width: W, height: H, channels: 3, background: '#081d30' } }).composite(
    layers,
  )
  const small = frames.some((f) => f.small)
  let calidad = Math.min(96, settings.calidad + (small ? 7 : 0)),
    buffer
  do {
    buffer = await source.clone().webp({ quality: calidad, effort: 5, smartSubsample: true }).toBuffer()
    if (buffer.length <= 307200 || calidad <= Math.max(settings.calidad - 15, small ? 64 : 50)) break
    calidad -= 4
  } while (true)
  return {
    buffer,
    info: { ancho: W, alto: H, columnas: cols, calidad, bytes: buffer.length, sha256: sha(buffer) },
  }
}
