import { ruta, medir } from './carpetas.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import sharp from 'sharp'
import { base, originales, json, sha, check, read, allFiles } from './util.mjs'
import { subtitulos } from './video.mjs'
import { estados, contadores, ubicacion } from './biblioteca.mjs'

const cfg = path.join(base, 'preferencias.json')
const dir = fs.existsSync(cfg) ? json(cfg).carpeta : originales
const db = new DatabaseSync(path.join(dir, 'Biblioteca.sqlite'), { readOnly: true })
const size = (file) => fs.statSync(path.join(dir, file)).size
const report = {
  integridad: db.prepare('PRAGMA integrity_check').get().integrity_check,
  registros: 0,
  mosaicos: 0,
  bytesWebP: 0,
  bytesTextos: 0,
  bytesSQLite: size('Biblioteca.sqlite'),
  srt: 0,
  temporales: allFiles(path.join(dir, 'Temporales')).length,
  carpetas: contadores(),
  estados: {},
}
check(report.integridad === 'ok', 'Error de integridad SQLite')
check(!db.prepare('PRAGMA foreign_key_check').get(), 'Hay relaciones incompletas.')
check(
  !db.prepare('SELECT 1 FROM purgas').get(),
  'Hay archivos de fichas eliminadas pendientes de limpieza.',
)
for (const r of db.prepare('SELECT * FROM refs WHERE datos IS NOT NULL').iterate()) {
  const d = JSON.parse(r.datos)
  const backup = json(ruta(dir, d.carpeta, 'Ficha.json'))
  for (const [file, hash] of Object.entries(backup.documentos || {}))
    check(
      sha(fs.readFileSync(ruta(dir, d.carpeta, file))) === hash,
      'Texto modificado · ' + r.id + ' ' + file,
    )
  report.carpetas[ubicacion(r)]++
  check(
    backup.id === r.id &&
      backup.carpeta === d.carpeta &&
      estados.includes(r.estado) &&
      !!backup.reservada === !!r.reservada &&
      backup.estado === r.estado &&
      !!backup.archivada === !!r.archivada &&
      (backup.propia ?? d.origen === 'Catálogo') === !!r.propia &&
      backup.huellaTextual === d.huellaTextual &&
      !r.pendiente,
    'JSON no sincronizado · ' + r.id,
  )
  check(backup.placas.length === backup.huellas.length, 'Faltan huellas · ' + r.id)
  report.estados[r.estado] = (report.estados[r.estado] || 0) + 1
  report.bytesTextos += medir(dir, d.carpeta).textos
  if (d.mosaico) {
    const buffer = fs.readFileSync(path.join(dir, d.mosaico.archivo))
    check(sha(buffer) === d.mosaico.sha256, 'Mosaico dañado · ' + r.id)
    const { format, width, height } = await sharp(buffer).metadata()
    check(
      format === 'webp' && width === d.mosaico.ancho && height === d.mosaico.alto,
      'Formato o dimensiones incorrectas · ' + r.id,
    )
    await sharp(buffer).raw().toBuffer()
    report.mosaicos++
    report.bytesWebP += buffer.length
  }
  if (d.srt) {
    check(read(path.join(dir, d.srt)) === subtitulos(d.segmentos), 'SRT dañado · ' + r.id)
    report.srt++
  }
  report.registros++
}
report.total = report.bytesSQLite + report.bytesTextos + report.bytesWebP
db.close()
console.log(JSON.stringify(report, null, 2))
