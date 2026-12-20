export const normalizar = s => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '')
  .toLowerCase().replace(/\s+/g, ' ').trim()

// Mantener la posición en el texto original para resaltar incluso si el OCR partió una frase.
function fragmento(texto, q, tab, ubicacion, segundo, desde = 0) {
  if (!texto) return
  const limpio = texto.replace(/\s+/g, ' ').trim()
  const i = normalizar(limpio).indexOf(q)
  if (i < 0) return
  const inicio = Math.max(0, i - 42), fin = Math.min(limpio.length, i + q.length + 72)
  return { tab, ubicacion, segundo, desde, antes:(inicio ? '…' : '') + limpio.slice(inicio,i),
    texto:limpio.slice(i,i+q.length), despues:limpio.slice(i+q.length,fin) + (fin < limpio.length ? '…' : '') }
}
export function buscar(d, q) {
  if (!q) return
  for (const [texto, tab, lugar] of [[d.titulo,'','Título'], [d.autor,'','Cuenta'],[d.id,'','Código'],
    [d.proyecto,'','Proyecto'],[d.descripcion,'Descripción','Descripción'],[d.guion,'Guion','Guion']]) {
    const r = fragmento(texto,q,tab,lugar)
    if (r) return r
  }
  if (d.transcripcion) {
    const r = fragmento(d.transcripcion,q,'Transcripción','Transcripción')
    if (r) {
      let pos = 0
      const indice = normalizar(d.transcripcion).indexOf(q)
      for (const seg of d.segmentos || []) {
        pos += normalizar(seg.texto).length + 1
        if (pos > indice && Number.isFinite(seg.inicio)) {
          r.segundo = seg.inicio
          r.ubicacion = 'Reel · ' + Math.floor(seg.inicio / 60) + ':' + String(Math.floor(seg.inicio % 60)).padStart(2,'0')
          break
        }
      }
      return r
    }
  }
  let desde = 0
  for (const [i,p] of d.placas.entries()) {
    const lugar = d.duracion ? 'Fotograma · ' + p.etiqueta : 'Placa ' + (i+1) + ' de ' + d.placas.length
    const r = fragmento(p.ocr,q,'OCR',lugar,undefined,desde + String(p.etiqueta).length + 1)
    if (r) return r
    desde += (p.etiqueta + '\n' + (p.ocr || 'Sin texto reconocido') + '\n\n').length
  }
}
