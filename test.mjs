import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { execFileSync } from 'node:child_process'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'clipoteca-test-'))
process.env.CLIPOTECA_HOME = home
const { Biblioteca, defaults } = await import('./biblioteca.mjs')
const { originales, root, enlaces, deps } = await import('./util.mjs')
const { historicos, proyectos, indiceProyectos } = await import('./catalogo.mjs')

test('Enlaces contiguos y repetidos', () => {
  const a = 'https://www.instagram.com/p/Ejemplo_1/?x=abc=='
  const r = enlaces(a + a + 'https://www.instagram.com/reel/Ejemplo_2/')
  assert.deepEqual(r.orden, [0, 0, 1])
  assert.equal(r.repetidos, 1)
})

test('Biblioteca nueva, proyectos opcionales, estados, OCR, vídeo y limpieza', async (t) => {
  const lib = new Biblioteca(defaults)
  t.after(async () => {
    await lib.running
    lib.db.close()
    if (
      path.dirname(home) === path.resolve(os.tmpdir()) &&
      path.basename(home).startsWith('clipoteca-test-')
    )
      fs.rmSync(home, { recursive: true, force: true, maxRetries: 4 })
  })
  assert.deepEqual(lib.lista().carpetas, { referencias: 0, proyectos: 0, utilizados: 0, produccion: 0 })
  assert.equal(historicos().length, 0)
  const project = path.join(root(), 'Reels', 'Demo')
  fs.mkdirSync(project, { recursive: true })
  fs.writeFileSync(path.join(project, 'index.html'), '<title>Demo</title>')
  fs.writeFileSync(path.join(project, 'Guion.txt'), 'Aprender a organizar un proyecto')
  const dir = path.join(root(), 'Referencias')
  fs.mkdirSync(dir, { recursive: true })
  execFileSync(path.join(deps, 'ffmpeg.exe'), [
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=s=320x320:r=12:d=2',
    '-f',
    'lavfi',
    '-i',
    'anullsrc=r=16000:cl=mono',
    '-t',
    '2',
    '-c:v',
    'libx264',
    '-c:a',
    'aac',
    path.join(dir, 'prueba.mp4'),
  ])
  const foto = path.join(dir, 'Ejemplo_1')
  fs.mkdirSync(foto)
  fs.writeFileSync(
    path.join(foto, 'Publicacion.json'),
    JSON.stringify({ source: 'https://www.instagram.com/p/Ejemplo_1/', count: 2 }),
  )
  for (const n of [1, 2])
    await sharp(
      Buffer.from(
        '<svg width="700" height="350" xmlns="http://www.w3.org/2000/svg"><rect width="700" height="350" fill="white"/><text x="50" y="160" font-size="85">PRUEBA ' +
          n +
          '</text></svg>',
      ),
    )
      .png()
      .toFile(path.join(foto, n + '.png'))
  assert.equal(lib.importar(), 3)
  await lib.running
  assert.equal(lib.lista({ carpeta: 'proyectos' }).total, 1)
  assert.equal(lib.lista({ carpeta: 'produccion' }).total, 2)
  const r = lib.detail('Ejemplo_1')
  assert.equal(r.tipo, 'Carrusel')
  assert.match(r.placas[0].ocr, /PRUEBA/i)
  assert.equal(r.placas.length, 2)
  assert.ok(fs.existsSync(path.join(originales, r.mosaico.archivo)))
  const reel = lib.lista({ carpeta: 'produccion', tipo: 'Reel' }).items[0]
  assert.ok(lib.detail(reel.id).placas.length >= 6)
  assert.ok(lib.detail(reel.id).srt)
  lib.estado(r.id, 'Referencia')
  assert.equal(lib.lista().total, 1)
  lib.estado(r.id, 'Por utilizar')
  assert.throws(() => lib.estado(r.id, 'Utilizado'), /proyecto asociado/)
  lib.estado(r.id, 'Utilizado', 'Demo')
  assert.equal(lib.lista({ carpeta: 'utilizados' }).items[0].proyecto, 'Demo')
  const usada = lib.detail(r.id)
  assert.match(usada.carpeta, /^Utilizados\//)
  // Simular una ficha anterior, incluida una interrupción entre el traslado y la sincronización.
  for (const anterior of ['Archivados', 'Utilizado']) {
    const rel = usada.carpeta.replace('Utilizados/', anterior + '/')
    const origen = path.join(originales, usada.carpeta)
    const destino = path.join(originales, rel)
    fs.mkdirSync(path.dirname(destino), { recursive: true })
    if (anterior === 'Archivados') fs.renameSync(origen, destino)
    const file = path.join(anterior === 'Archivados' ? destino : origen, 'Ficha.json')
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replaceAll('Utilizados/', anterior + '/'))
    lib.run("UPDATE refs SET datos=replace(datos,'Utilizados/',?) WHERE id=?", anterior + '/', r.id)
    const migrada = new Biblioteca(defaults)
    try {
      assert.equal(migrada.errorCarpetas, null)
      const ficha = migrada.detail(r.id)
      assert.equal(ficha.carpeta, usada.carpeta)
      assert.equal(ficha.estado, 'Utilizado')
      assert.equal(ficha.proyecto, 'Demo')
      assert.equal(ficha.mosaico.sha256, usada.mosaico.sha256)
      assert.ok(fs.existsSync(path.join(originales, ficha.mosaico.archivo)))
      assert.ok(!fs.existsSync(path.dirname(destino)))
      assert.equal(JSON.parse(fs.readFileSync(path.join(origen, 'Ficha.json'))).carpeta, ficha.carpeta)
    } finally {
      migrada.db.close()
    }
  }
  assert.deepEqual(fs.readdirSync(lib.temp), [])
  assert.equal(lib.get('PRAGMA integrity_check').integrity_check, 'ok')
  // La configuración local mantiene el identificador del proyecto al cambiar de ubicación.
  const previo = proyectos()[0]
  const externo = path.join(home, 'Editables')
  const notas = path.join(home, 'Notas externas')
  fs.mkdirSync(externo)
  fs.renameSync(project, path.join(externo, 'Demo'))
  const config = path.join(home, 'vinculos.json')
  const vinculo = {
    biblioteca: originales,
    reels: externo,
    notas,
    proyectos: { Demo: { id: previo.id } },
  }
  fs.writeFileSync(config, JSON.stringify(vinculo))
  assert.equal(indiceProyectos(), path.join(notas, 'Reels y versiones.md'))
  assert.deepEqual(proyectos(), [previo])
  assert.equal(lib.importar(), 0)
  await lib.running
  fs.writeFileSync(config, JSON.stringify({ ...vinculo, biblioteca: path.join(home, 'Otra') }))
  assert.deepEqual(proyectos(), [])
})
