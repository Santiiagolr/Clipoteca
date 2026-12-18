import path from 'node:path'
import { mkdir, sha, now, check, stamp } from './util.mjs'
import { fingerprint, ocr, mosaico } from './imagen.mjs'
import { descargarRed, esRed } from './redes.mjs'
import { video, subtitulos } from './video.mjs'
import { local } from './catalogo.mjs'

export async function procesar(ref, tmp, settings, signal, progress, loader) {
  const { media, ...info } = await (loader
    ? loader(ref, tmp, settings, signal, progress)
    : esRed(ref.origen)
      ? descargarRed(ref, tmp, settings, signal, progress)
      : local(ref))
  const mixto = media.length > 1,
    frames = [],
    clips = [],
    segmentos = [],
    silencios = []
  let duracion = 0
  for (const [i, item] of media.entries()) {
    signal.throwIfAborted()
    if (item.video) {
      const dir = path.join(tmp, 'clip' + i)
      mkdir(dir)
      const { frames: captures, ...v } = await video(
        item,
        dir,
        { ...settings, soloGuion: ref.tipo === 'Proyecto' && !!ref.guion },
        signal,
        progress,
      )
      for (const s of v.segmentos)
        segmentos.push({ ...s, inicio: s.inicio + duracion, fin: s.fin + duracion })
      for (const s of v.silencios) silencios.push({ inicio: s.inicio + duracion, fin: s.fin + duracion })
      clips.push({
        placa: i + 1,
        inicio: duracion,
        duracion: v.duracion,
        motor: v.motor,
        voz: v.voz,
        idioma: v.idioma,
      })
      duracion += v.duracion
      for (const c of mixto ? [captures[0]] : captures) {
        frames.push({
          ...c,
          placa: i + 1,
          label: mixto ? String(i + 1).padStart(2, '0') + ' · Video' : c.label,
        })
      }
    } else frames.push({ ...item, placa: i + 1, label: String(i + 1).padStart(2, '0') })
  }
  const tipo = ref.tipo === 'Proyecto' ? 'Proyecto' : mixto ? 'Carrusel' : clips.length ? 'Reel' : 'Foto'
  const huellas = [],
    placas = []
  for (const [i, f] of frames.entries()) {
    signal.throwIfAborted()
    progress(
      50 + Math.floor((i / frames.length) * 36),
      'Reconociendo texto · ' + (i + 1) + ' de ' + frames.length,
    )
    const { text, small } = await ocr(f.image, settings.ocr)
    f.small = small
    const hash = f.hash || (await fingerprint(f.image))
    huellas.push(hash)
    placas.push({ numero: i + 1, etiqueta: f.label, segundo: f.time, ocr: text })
  }
  const transcripcion = segmentos.map((s) => s.texto).join(' ')
  const srt = subtitulos(segmentos)
  check(!transcripcion || srt.includes('-->'), 'Faltan los subtítulos.')
  const ocrText = placas.map((x) => x.ocr).join('\n')
  const descripcion = info.descripcion ?? ref.descripcion ?? ''
  const titulo =
    ref.titulo ||
    descripcion.split('\n')[0].slice(0, 90) ||
    transcripcion.split(/[.!?]/)[0].trim().slice(0, 90) ||
    placas
      .find((x) => x.ocr.length > 5)
      ?.ocr.split('\n')[0]
      .slice(0, 90) ||
    info.titulo ||
    ref.id
  progress(89, 'Comprimiendo mosaico WebP')
  const webp = frames.length ? await mosaico(frames, settings) : null
  const datos = {
    ...ref,
    ...info,
    titulo,
    descripcion,
    tipo,
    fecha: info.fecha || ref.fecha || null,
    descarga: now(),
    cantidad: media.length,
    duracion: duracion || null,
    transcripcion,
    segmentos,
    silencios,
    clips,
    placas,
    huellas,
    huellaTextual: sha(
      [titulo, descripcion, transcripcion, ref.guion, ocrText]
        .join(' ')
        .normalize('NFC')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim(),
    ),
    mosaico: webp?.info || null,
  }
  return { datos, webp: webp?.buffer, srt: clips.length && tipo !== 'Proyecto' ? srt : null }
}
