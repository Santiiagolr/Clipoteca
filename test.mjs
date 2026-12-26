import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { execFileSync } from 'node:child_process'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'clipoteca-test-'))
process.env.CLIPOTECA_HOME = home
const { Biblioteca, defaults } = await import('./biblioteca.mjs')
const { originales, root, enlaces, deps, crearResolver } = await import('./util.mjs')
const { historicos, proyectos, indiceProyectos } = await import('./catalogo.mjs')

const { crearPedido, avanzar, tablero, leerPedido, limpiarFinalizados } = await import('./produccion.mjs')
const { buscar, normalizar } = await import('./busqueda.mjs')
const { fuentes, revisarMedios, elegirMedio } = await import('./catalogo.mjs')

test('Enlaces contiguos y repetidos', () => {
  const a = 'https://www.instagram.com/p/Ejemplo_1/?x=abc=='
  const r = enlaces(a + a + 'https://www.instagram.com/reel/Ejemplo_2/')
  assert.deepEqual(r.orden, [0, 0, 1])
  assert.equal(r.repetidos, 1)
})

test('Compartidos y directos conservan el orden y llegan a la cola con el ID real', async (t) => {
  const consultas = []
  const resolver = crearResolver(async (url, opciones) => {
    consultas.push([url, opciones.redirect])
    const location = url.includes('/share/reel/') ? '/cuenta/reels/Video_1/' : '/p/Foto_1/?utm_source=test'
    return new Response(null, { status: 302, headers: { location } })
  })
  const share = 'https://www.instagram.com/share/Token_1'
  const texto = share + '?igsh=abc' + share + ' instagram.com/share/reel/Token_2/ instagram.com/p/Foto_1/'
  const lib = new Biblioteca({ ...defaults, carpeta: fs.mkdtempSync(path.join(home, 'share-')) })
  t.after(() => lib.db.close())
  lib.start = () => {}
  const previa = await resolver(texto)
  assert.deepEqual(previa.fallidos, [])
  assert.deepEqual(lib.links(previa.directos).orden, [0, 0, 1, 0])
  const lote = lib.links((await resolver(texto)).directos, true)
  assert.equal(lote.repetidos, 2)
  assert.deepEqual(lib.queue(['Foto_1', 'Video_1']).map((r) => r.url), [
    'https://www.instagram.com/p/Foto_1/', 'https://www.instagram.com/reel/Video_1/',
  ])
  assert.deepEqual(consultas, [
    [share + '/', 'manual'], ['https://www.instagram.com/share/reel/Token_2/', 'manual'],
  ])
})

test('Un share fallido se puede reintentar sin perder directos ni seguir destinos ajenos', async () => {
  const share = 'https://www.instagram.com/share/p/Token_1/'
  const directos = 'instagram.com/tv/Normal_1/'
  const consultas = []
  const resolver = crearResolver(async (url) => {
    consultas.push(url)
    const location = consultas.length === 1 ? 'https://instagram.com.ejemplo.com/share/abc/' : '/p/Real_1/'
    return new Response(null, { status: 302, headers: { location } })
  })
  assert.equal(enlaces(share).links.length, 0)
  const lote = await resolver(share + ' ' + directos)
  assert.deepEqual(lote.fallidos, [share])
  assert.deepEqual(enlaces(lote.directos).links.map((r) => r.id), ['Normal_1'])
  assert.equal(enlaces((await resolver(share)).directos).links[0].id, 'Real_1')
  assert.deepEqual(consultas, [share, share])
})

test('No se toman publicaciones desde parámetros de login ni se siguen bucles', async () => {
  for (const location of ['/accounts/login/?next=/p/Falso/', '/share/Loop/']) {
    let visitas = 0
    const resolver = crearResolver(async () => {
      visitas++
      return new Response(null, { status: 302, headers: { location } })
    })
    const { directos, fallidos } = await resolver('instagram.com/share/Loop/')
    assert.equal(fallidos.length, 1)
    assert.equal(enlaces(directos).links.length, 0)
    assert.ok(visitas <= 4)
  }
})

test('La cola muestra el envío más reciente arriba y procesa primero el más antiguo', async (t) => {
  const settings = { ...defaults, carpeta: fs.mkdtempSync(path.join(home, 'cola-')) }
  let lib = new Biblioteca(settings)
  t.after(() => lib.db.close())
  lib.start = () => {}
  const enviar = (...ids) => lib.links(ids.map((id) => 'instagram.com/p/' + id).join(' '), true)
  const vista = () => lib.queue().map((r) => r.id)
  enviar('Uno')
  enviar('Dos', 'Tres')
  lib.run("UPDATE refs SET tarea='Procesando', actualizada='2099' WHERE id='Uno'")
  lib.cancelar('Dos')
  enviar('Cuatro', 'Uno')
  assert.deepEqual(vista(), ['Cuatro', 'Tres', 'Dos', 'Uno'])

  // Simular una biblioteca anterior con una descarga interrumpida.
  lib.db.exec('DROP INDEX orden_cola; ALTER TABLE refs DROP COLUMN turno')
  lib.db.close()
  lib = new Biblioteca(settings)
  lib.start = () => {}
  assert.deepEqual(vista(), ['Cuatro', 'Tres', 'Dos', 'Uno'])
  lib.retry('Dos')
  enviar('Cinco')
  const esperado = ['Cinco', 'Dos', 'Cuatro', 'Tres', 'Uno']
  assert.deepEqual(vista(), esperado)
  lib.db.close()
  lib = new Biblioteca(settings)
  const procesadas = []
  lib.work = async ({ id }) => {
    procesadas.push(id)
    lib.run("UPDATE refs SET tarea=NULL, paso='Lista' WHERE id=?", id)
    assert.deepEqual(vista(), esperado)
  }
  await lib.drain()
  assert.deepEqual(procesadas, [...esperado].reverse())
})

test('Los trabajos activos siguen accesibles debajo de 500 envíos más recientes', (t) => {
  const lib = new Biblioteca({ ...defaults, carpeta: fs.mkdtempSync(path.join(home, 'larga-')) })
  t.after(() => lib.db.close())
  lib.start = () => {}
  lib.links('instagram.com/p/Primera', true)
  lib.db.exec(`WITH RECURSIVE serie(n) AS (VALUES(2) UNION ALL SELECT n+1 FROM serie WHERE n<501)
    INSERT INTO refs(id,entrada,estado,tarea,turno)
    SELECT 'Post' || n, '{}', 'Por utilizar', 'Error', n FROM serie`)
  const cola = lib.queue()
  assert.equal(cola.length, 501)
  assert.equal(cola[0].id, 'Post501')
  assert.equal(cola.at(-1).id, 'Primera')
})

test('TikTok conserva el ID completo, mezcla con Instagram y deduplica los enlaces cortos', async (t) => {
  const id = '7123456789012345678'
  const url = 'https://www.tiktok.com/@cuenta.demo/video/' + id
  const resolver = crearResolver(async (corto, options) => {
    assert.equal(options.redirect, 'manual')
    return new Response(null, { status: 301, headers: { location: url + '?tracking=1' } })
  })
  const { directos, fallidos } = await resolver('https://vt.tiktok.com/Abc_12/' +
    'https://instagram.com/p/' + id + '/ ' + url + '?a=2 https://vm.tiktok.com/Z1234/ tiktok.com/t/Z1234/')
  assert.deepEqual(fallidos, [])
  const lib = new Biblioteca({ ...defaults, carpeta: fs.mkdtempSync(path.join(home, 'tiktok-')) })
  t.after(() => lib.db.close())
  lib.start = () => {}
  const lote = lib.links(directos, true)
  assert.deepEqual(lote.orden, [0, 1, 0, 0, 0])
  assert.deepEqual(lote.items.map((x) => x.origen), ['TikTok', 'Instagram'])
  assert.equal(lote.items[0].url, url)
  assert.equal(lote.items[0].id, 'tt_' + id)
  lib.cancelar('tt_' + id)
  lib.retirar('tt_' + id)
  assert.equal(lib.queue().length, 1)
})

test('TikTok descarta destinos ajenos y entradas inválidas sin contaminar el resto', async () => {
  const resolver = crearResolver(async () => new Response(null, {
    status: 302, headers: { location: 'https://www.instagram.com/reel/Test_1/' },
  }))
  const { directos, fallidos } = await resolver('vt.tiktok.com/abc123/ instagram.com/p/Sigue/')
  assert.equal(fallidos.length, 1)
  assert.deepEqual(enlaces(directos).links.map((r) => r.id), ['Sigue'])
  assert.equal(enlaces('https://falso.tiktok.com/@ejemplo/video/7123456789012345678').links.length, 0)
  assert.equal(enlaces('tiktok.com/@ejemplo/video/123').links.length, 0)
})

test('TikTok valida el ID y todas las imágenes en orden para las publicaciones de fotos', async () => {
  const { datosFotos } = await import('./redes.mjs')
  const id = '7123456789012345678'
  const urls = ['https://p.tiktokcdn.com/1.jpg', 'https://p.tiktokcdn.com/2.jpg']
  const images = urls.map((url) => ({ imageURL: { urlList: [url] } }))
  const item = { id, imagePost: { images }, author: { uniqueId: 'ejemplo' }, desc: 'dos placas' }
  assert.equal(enlaces('https://www.tiktok.com/@ejemplo/photo/' + id).links[0].tipo, 'Publicación')
  assert.deepEqual(datosFotos(item, id).urls, urls)
  assert.throws(() => datosFotos(item, 'otro'))
  images.push({ imageURL: { urlList: ['https://p.tiktokcdn.com.example.org/x'] } })
  assert.throws(() => datosFotos(item, id))
})

test('Facebook reúne variantes de video, conserva parámetros de identidad y mezcla redes', async t => {
  const n = '7123456789012345678'
  const base = 'https://www.facebook.com/'
  const video = base + 'reel/' + n + '/'
  const foto = base + 'photo/?fbid=' + n
  const texto = 'Mirá ' + video + '?mibextid=privado' + 'https://www.instagram.com/p/' + n + '/' +
    'https://m.facebook.com/watch/?ref=perfil&v=' + n + '&t=20' +
    'https://www.tiktok.com/@demo/video/' + n + ' facebook.com/pagina/videos/nota/' + n + '/' +
    ' facebook.com/photo.php?fbid=' + n + '&set=grupo ' + base + 'perfil/photos/a.100/' + n +
    ' facebook.com/video.php?v=' + n + ' facebook.com/watch/live/?v=' + n
  const lib = new Biblioteca({ ...defaults, carpeta: fs.mkdtempSync(path.join(home, 'facebook-')) })
  t.after(() => lib.db.close())
  lib.start = () => {}
  const lote = lib.links(texto, true)
  assert.deepEqual(lote.orden, [0, 1, 0, 2, 0, 3, 3, 0, 0])
  assert.deepEqual(lote.items.map(r => r.id), ['fb_' + n, n, 'tt_' + n, 'fb_f_' + n])
  assert.equal(lote.items[0].url, video)
  assert.equal(lote.items[3].url, foto)
  assert.equal(lote.items[0].origen, 'Facebook')
  assert(!lib.get('SELECT entrada FROM refs WHERE id=?', 'fb_' + n).entrada.includes('privado'))
  assert.equal(lib.links(video).items[0].existente, 'Pendiente')
  lib.cancelar('fb_' + n)
  lib.retry('fb_' + n)
  lib.cancelar('fb_' + n)
  lib.retirar('fb_' + n)
  lib.run('UPDATE refs SET tarea=NULL WHERE id=?', 'fb_f_' + n)
  assert(lib.queue().some(r => r.url === foto))
})

test('Facebook resuelve compartidos con límites, caché y claves de publicación estables', async () => {
  const pfbid = 'pfbid' + 'XyZ12'.repeat(20)
  const destinos = { foto: '/photo.php?fbid=123456&ref=perfil', reel: '/watch?v=654321&fbclid=test',
    publicacion: '/pagina/posts/' + pfbid + '?tracking=1', corto: 'https://www.facebook.com/share/r/reel/' }
  let visitas = 0
  const resolver = crearResolver(async (url, options) => {
    assert.equal(options.redirect, 'manual')
    assert(!url.includes('mibextid'))
    visitas++
    return new Response(null, { status: 302, headers: { location: destinos[url.split('/').at(-2)] } })
  })
  const texto = 'facebook.com/share/p/publicacion/?mibextid=A https://fb.watch/corto/ ' +
    'https://facebook.com/share/foto/ https://facebook.com/share/r/reel/ https://facebook.com/reel/654321/'
  const previa = await resolver(texto)
  const { links, orden } = enlaces(previa.directos)
  assert.deepEqual(previa.fallidos, [])
  assert.deepEqual(orden, [0, 1, 2, 1, 1])
  assert(links[0].id.length <= 64)
  assert.equal(links[0].url, 'https://www.facebook.com/pagina/posts/' + pfbid + '/')
  assert.equal(links[0].id, enlaces('facebook.com/story.php?id=123456&story_fbid=' + pfbid).links[0].id)
  assert.equal(links[1].id, 'fb_654321')
  assert.equal(links[2].id, 'fb_f_123456')
  assert.equal(enlaces('facebook.com/groups/grupo/permalink/543210/').links[0].url,
    'https://www.facebook.com/groups/grupo/posts/543210/')
  const consultas = visitas
  assert.deepEqual(await resolver(texto), previa)
  assert.equal(visitas, consultas)
})

test('Facebook descarta perfiles, destinos externos y bucles, y permite reintentar', async () => {
  for (const url of ['falso.facebook.com/reel/123456', 'facebook.com.ajeno.org/reel/123456',
    'facebook.com/login/?next=/reel/123456', 'facebook.com/watch/?v=123456&v=654321',
    'facebook.com/photo/?fbid=123abc', 'facebook.com/pagina/', 'facebook.com/share/p/Ejemplo/'])
    assert.equal(enlaces(url).links.length, 0)
  const share = 'https://www.facebook.com/share/v/Ejemplo/'
  for (const location of [share, 'https://www.instagram.com/p/Otro/', 'http://facebook.com/reel/123456',
    'https://www.facebook.com.ajeno.org/reel/123456', 'https://a@www.facebook.com/reel/123456',
    'https://www.facebook.com:9000/reel/123456', '/login/?next=/reel/123456']) {
    let visitas = 0, valido = false
    const resolver = crearResolver(async () => {
      visitas++
      return new Response(null, { status: 302, headers: { location: valido ? '/reel/123456/' : location } })
    })
    const { directos, fallidos } = await resolver(share + ' instagram.com/p/Normal/')
    assert.deepEqual(fallidos, [share])
    assert(visitas <= 4)
    assert.deepEqual(enlaces(directos).links.map(r => r.id), ['Normal'])
    valido = true
    assert.equal(enlaces((await resolver(share)).directos).links[0].id, 'fb_123456')
  }
})

test('Facebook exige la publicación correcta y todas las placas de un origen válido', async () => {
  const { validarPublicacion } = await import('./facebook.mjs')
  const { descargarRed, esRed } = await import('./redes.mjs')
  const ref = enlaces('facebook.com/pagina/posts/123456/').links[0]
  const datos = { id: '123456', total: 2, items: [
    { tipo: 'Photo', id: '123457', url: 'https://scontent.example.fbcdn.net/a.jpg' },
    { tipo: 'Video', id: '123458' },
  ] }
  assert(esRed('Facebook'))
  validarPublicacion(ref, datos)
  assert.throws(() => validarPublicacion(ref, { ...datos, total: 3 }), /no mostró todas/)
  assert.throws(() => validarPublicacion(ref, { ...datos, id: '123457' }), /otra publicación/)
  datos.items[0].url = 'https://scontent.fbcdn.net.ajeno.org/a.jpg'
  assert.throws(() => validarPublicacion(ref, datos))
  await assert.rejects(descargarRed({ ...ref, id: 'fb_123458' }, home, {}, new AbortController().signal, () => {}), /inválido/)
  await assert.rejects(descargarRed(ref, home, {}, AbortSignal.abort(), () => {}), { name: 'AbortError' })
})

test('Abrir archivos sigue la carpeta actual de cada ficha de Instagram, TikTok y Facebook', (t) => {
  const carpeta = fs.mkdtempSync(path.join(home, 'Biblioteca con espacios - '))
  const lib = new Biblioteca({ ...defaults, carpeta })
  t.after(() => lib.db.close())
  for (const [origen, id] of [['Instagram', 'Ejemplo_1'], ['TikTok', 'tt_7123456789012345678'], ['Facebook', 'fb_123456']]) {
    const datos = { id, origen, tipo: 'Reel', titulo: 'Café, azúcar y té', placas: [] }
    lib.run(
      "INSERT INTO refs (id,archivo,entrada,estado,datos) VALUES(?,?,'{}','Por utilizar',?)",
      id, id, JSON.stringify(datos),
    )
    lib.exportar(id)
    const inicial = lib.carpetaFicha(id)
    assert.equal(inicial, path.join(carpeta, 'Por utilizar', datos.titulo + ' - ' + id))
    lib.organizar('producir', [lib.detail(id)])
    const actual = lib.carpetaFicha(id)
    assert.equal(actual, path.join(carpeta, 'En producción', path.basename(inicial)))
    assert.equal(JSON.parse(fs.readFileSync(path.join(actual, 'Ficha.json'), 'utf8')).id, id)
    fs.renameSync(actual, actual + ' movida')
    assert.throws(() => lib.carpetaFicha(id), /No se encontró la carpeta/)
  }
})

test('Los enlaces manuales son privados, independientes por post y se conservan al reabrir', (t) => {
  const carpeta = fs.mkdtempSync(path.join(home, 'manual-'))
  const settings = { ...defaults, carpeta }
  let lib = new Biblioteca(settings)
  t.after(() => lib.db.close())
  const video = path.join(home, 'Historia de prueba á.mp4')
  const editable = path.join(home, 'Carpeta del reel')
  fs.writeFileSync(video, 'ejemplo')
  fs.mkdirSync(editable)
  for (const id of ['PostA', 'PostB', 'Proyecto']) {
    const propia = id === 'Proyecto'
    const datos = { id, titulo: id, tipo: 'Foto', placas: [], origen: propia ? 'Catálogo' : 'Instagram' }
    lib.run(
      "INSERT INTO refs (id,archivo,entrada,estado,datos,propia) VALUES(?,?,'{}','Por utilizar',?,?)",
      id, id, JSON.stringify(datos), Number(propia),
    )
    lib.exportar(id)
  }
  const solicitud = (id, tipo, clase) => ({ id, versionFicha: lib.detail(id).versionFicha, tipo, clase })
  const primera = solicitud('PostA', 'historia', 'archivo')
  assert.throws(() => lib.enlazar(primera, editable), /tipo seleccionado/)
  assert.throws(() => lib.enlazar(primera, 'relativo.mp4'), /Ubicación inválida/)
  assert.throws(() => lib.enlazar(solicitud('Proyecto', 'reel', 'carpeta'), editable), /post/)
  assert.throws(() => lib.enlazar(solicitud('PostA', 'otro', 'archivo'), video), /Tipo de enlace/)
  lib.enlazar(primera, video)
  assert.throws(() => lib.enlazar(primera, video), /ficha cambió/)
  const filtrados = (enlace) => lib.lista({ carpeta: 'produccion', enlace }).items.map((x) => x.id)
  assert.deepEqual(filtrados('historia'), ['PostA'])
  assert.deepEqual(filtrados('reel'), [])
  lib.enlazar(solicitud('PostA', 'reel', 'carpeta'), editable)
  assert.deepEqual(filtrados('ambos'), ['PostA'])
  assert.equal(lib.detail('PostA').estado, 'Por utilizar')
  lib.db.close()
  lib = new Biblioteca(settings)
  assert.deepEqual(filtrados('ambos'), ['PostA'])
  const destino = (tipo) => lib.get('SELECT ruta FROM enlaces_post WHERE post=? AND tipo=?', 'PostA', tipo).ruta
  assert.equal(destino('historia'), video)
  assert.equal(destino('reel'), editable)
  const ficha = lib.detail('PostA')
  const publico = JSON.stringify([ficha, lib.lista({ carpeta: 'produccion' })]) +
    fs.readFileSync(path.join(carpeta, ficha.carpeta, 'Ficha.json'), 'utf8')
  for (const ruta of [video, editable]) assert.ok(!publico.includes(path.basename(ruta)))
  lib.enlazar(solicitud('PostA', 'historia', 'carpeta'), home)
  assert.equal(destino('historia'), home)
  assert.equal(destino('reel'), editable)
  lib.organizar('eliminar', [lib.detail('PostA')], true)
  assert.equal(lib.get('SELECT count(*) n FROM enlaces_post').n, 0)
  assert.ok(fs.existsSync(video) && fs.existsSync(editable))
})

test('Las etiquetas Reel y Carrusel se combinan sin crear enlaces ni cambiar el estado', (t) => {
  const settings = { ...defaults, carpeta: fs.mkdtempSync(path.join(home, 'marcas-')) }
  let lib = new Biblioteca(settings)
  t.after(() => lib.db.close())
  for (const id of ['Post', 'Proyecto', 'Usado']) {
    const proyecto = id === 'Post' ? null : 'Demo'
    const datos = { id, titulo: id, tipo: 'Foto', placas: [], proyecto, historia: true }
    lib.run(
      "INSERT INTO refs (id,archivo,entrada,estado,datos,propia) VALUES(?,?,'{}',?,?,?)",
      id, id, proyecto ? 'Utilizado' : 'Por utilizar', JSON.stringify(datos), Number(id === 'Proyecto'),
    )
    lib.exportar(id)
  }
  const marcar = (accion, id = 'Post') => lib.organizar(accion, [lib.detail(id)])
  const filtrar = (etiqueta, carpeta = 'produccion', enlace = '') =>
    lib.lista({ carpeta, etiqueta, enlace }).total
  const anterior = lib.detail('Post')
  marcar('reel')
  assert.throws(() => lib.organizar('carrusel', [anterior]), /selección cambió/)
  marcar('carrusel')
  assert.equal(lib.get('SELECT count(*) n FROM enlaces_post').n, 0)
  assert.equal(filtrar('', 'produccion', 'alguno'), 0)
  const ficha = path.join(settings.carpeta, anterior.carpeta)
  const info = JSON.parse(fs.readFileSync(path.join(ficha, 'Ficha.json')))
  assert.ok(info.reel && info.carrusel && info.historia)
  assert.match(fs.readFileSync(path.join(ficha, 'Ficha.txt'), 'utf8'), /Etiqueta · Reel\s+Etiqueta · Carrusel/)
  lib.db.close()
  lib = new Biblioteca(settings)
  for (const nombre of ['Reel', 'Carrusel', 'Historia']) assert.equal(filtrar(nombre), 1)
  const post = lib.detail('Post')
  assert.equal(post.estado, 'Por utilizar')
  assert.equal(post.tipo, 'Foto')
  assert.ok(post.reel && post.carrusel && !post.reelEnlazado && !post.carruselEnlazado)
  marcar('quitarReel')
  assert.equal(filtrar('Reel'), 0)
  assert.equal(filtrar('Carrusel'), 1)
  marcar('quitarCarrusel')
  assert.equal(filtrar('Carrusel'), 0)
  assert.equal(filtrar('Historia'), 1)
  marcar('reel', 'Proyecto')
  assert.equal(filtrar('Reel', 'proyectos'), 1)
  assert.equal(filtrar('', 'proyectos', 'alguno'), 0)
  marcar('carrusel', 'Usado')
  assert.equal(filtrar('Carrusel', 'proyectos'), 0)
  assert.equal(filtrar('Carrusel', 'utilizados', 'reel'), 1)
  assert.equal(filtrar('', 'utilizados', 'reel-carrusel'), 0)
  marcar('quitarCarrusel', 'Usado')
  assert.equal(filtrar('Reel', 'utilizados', 'reel'), 1)
})

test('La migración conserva enlaces y las etiquetas filtran las piezas creadas', (t) => {
  const settings = { ...defaults, carpeta: fs.mkdtempSync(path.join(home, 'etiquetas-')) }
  let lib = new Biblioteca(settings)
  t.after(() => lib.db.close())
  // Reproducir la restricción anterior en una biblioteca de prueba vacía.
  lib.db.exec(`DROP TABLE enlaces_post;
    CREATE TABLE enlaces_post(
      post TEXT NOT NULL REFERENCES refs(id) ON DELETE CASCADE,
      tipo TEXT NOT NULL CHECK(tipo IN ('reel','historia')),
      ruta TEXT NOT NULL, PRIMARY KEY(post,tipo)
    );`)
  const piezas = [
    [], ['reel'], ['historia'], ['reel', 'historia'], ['carrusel'],
    ['reel', 'carrusel'], ['carrusel', 'historia'], ['reel', 'carrusel', 'historia'],
  ]
  for (const [i, tipos] of piezas.entries()) {
    const id = 'Post' + i
    const datos = { id, titulo: id, tipo: i ? 'Foto' : 'Carrusel', historia: i === 0, placas: [] }
    lib.run(
      "INSERT INTO refs (id,archivo,entrada,estado,datos) VALUES(?,?,'{}','Por utilizar',?)",
      id, id, JSON.stringify(datos),
    )
    for (const tipo of tipos.filter((x) => x !== 'carrusel'))
      lib.run('INSERT INTO enlaces_post VALUES(?,?,?)', id, tipo, path.join(home, tipo + '.mp4'))
    lib.exportar(id)
  }
  const rutas = () => lib.all('SELECT * FROM enlaces_post ORDER BY post,tipo')
  const anteriores = rutas()
  lib.db.close()
  lib = new Biblioteca(settings)
  assert.deepEqual(rutas(), anteriores)
  const destino = path.join(home, 'Placas privadas')
  fs.mkdirSync(destino)
  for (const [i, tipos] of piezas.entries()) {
    if (!tipos.includes('carrusel')) continue
    const { id, versionFicha } = lib.detail('Post' + i)
    lib.enlazar({ id, versionFicha, tipo: 'carrusel', clase: 'carpeta' }, destino)
  }
  const filtro = (etiqueta, opciones) => lib.lista({ carpeta: 'produccion', etiqueta, ...opciones })
  assert.equal(filtro('Historia').total, 1)
  assert.equal(filtro('Reel').total, 4)
  assert.equal(filtro('Carrusel').total, 4)
  assert.equal(filtro('Carrusel', { tipo: 'Carrusel' }).total, 0)
  assert.equal(filtro('Carrusel', { buscar: 'Post6', enlace: 'carrusel-historia' }).total, 1)
  assert.equal(filtro('Reel', { enlace: 'reel-carrusel' }).total, 1)
  assert.equal(filtro('Carrusel', { enlace: 'carrusel' }).items[0].id, 'Post4')
  assert.equal(filtro('', { enlace: 'alguno' }).total, 7)
  assert.equal(filtro('', { enlace: 'todos' }).items[0].id, 'Post7')
  assert.equal(filtro('Carrusel', { limit: 1, offset: 3 }).items[0].id, 'Post4')
  assert.throws(() => filtro('otra'), /Filtro de etiqueta inválido/)
  assert.ok(!JSON.stringify(filtro('Carrusel')).includes('Placas privadas'))
  lib.db.close()
  lib = new Biblioteca(settings)
  assert.equal(lib.detail('Post7').carruselEnlazado, true)
  assert.deepEqual(rutas().filter((r) => r.tipo !== 'carrusel'), anteriores)
  assert.ok(rutas().filter((r) => r.tipo === 'carrusel').every((r) => r.ruta === destino))
  assert.deepEqual(lib.all('PRAGMA foreign_key_check'), [])
  assert.equal(lib.get('PRAGMA integrity_check').integrity_check, 'ok')
})

test('Duplicados compara fuentes, incluso utilizadas, y excluye Mis proyectos en ambos sentidos', async (t) => {
  const carpeta = fs.mkdtempSync(path.join(home, 'duplicados-'))
  const lib = new Biblioteca({ ...defaults, carpeta })
  t.after(() => lib.db.close())
  const agregar = async (id, origen, proyecto) => {
    const datos = {
      id, titulo: id, origen, proyecto, tipo: 'Carrusel', huellas: [],
      placas: [{ ocr: 'Cómo elegir macetas profundas para cultivar tomates en balcones pequeños' }],
    }
    lib.add(datos)
    await lib.work(lib.get('SELECT * FROM refs WHERE id=?', id), {
      procesar: async () => ({ datos, srt: null }),
    })
    assert.equal(lib.detail(id).tarea, null)
  }
  await agregar('Fuente', 'Instagram', 'Huerta')
  await agregar('Editable', 'Catálogo', 'Huerta')
  assert.deepEqual(lib.detail('Fuente').similares, [])
  await agregar('Copia', 'TikTok')
  assert.deepEqual(lib.pares().map(({ a, b }) => [a, b]), [['Copia', 'Fuente']])
  assert.equal(lib.get('SELECT count(*) n FROM pares').n, 1)
  assert.equal(lib.detail('Fuente').estado, 'Utilizado')
  assert.equal(lib.detail('Fuente').proyecto, 'Huerta')
  assert.throws(() => lib.organizar('producir', [lib.detail('Copia')]), /duplicados/)
  lib.resolver('Copia', 'Fuente', 'Nueva')
  lib.organizar('proyectos', [lib.detail('Fuente')])
  assert.deepEqual(lib.pares(true), [])
  assert.deepEqual(lib.detail('Copia').similares, [])
  assert.throws(() => lib.resolver('Copia', 'Fuente', 'Repetida'), /par/)
  await agregar('Otra', 'Instagram')
  assert.deepEqual(lib.pares().map(({ a, b }) => [a, b]), [['Otra', 'Copia']])
  assert.equal(lib.get('SELECT count(*) n FROM pares').n, 2)
  lib.organizar('proyectos', [lib.detail('Otra')])
  assert.equal(lib.cantidadPares(), 0)
  lib.organizar('referencias', [lib.detail('Fuente')])
  assert.equal(lib.pares(true)[0].decision, 'Nueva')
  lib.organizar('referencias', [lib.detail('Otra')])
  assert.equal(lib.cantidadPares(), 2)
  assert.deepEqual(lib.detail('Otra').similares.map((r) => r.id).sort(), ['Copia', 'Fuente'])
  assert.deepEqual(lib.detail('Editable').similares, [])
})

test('Las coincidencias antiguas con proyectos dejan de figurar en las fichas y de bloquear reservas', (t) => {
  const perfil = fs.mkdtempSync(path.join(home, 'pares-'))
  const settings = { ...defaults, carpeta: path.join(perfil, 'Biblioteca') }
  let lib = new Biblioteca(settings)
  t.after(() => lib.db.close())
  // Simular dos fichas exportadas antes de excluir los proyectos.
  for (const id of ['Post', 'Propio']) {
    const datos = { id, titulo: id, tipo: 'Foto', origen: 'Instagram', placas: [] }
    lib.run(
      "INSERT INTO refs(id,archivo,entrada,estado,datos) VALUES(?,?,'{}','Por utilizar',?)",
      id, id, JSON.stringify(datos),
    )
  }
  lib.run("INSERT INTO pares VALUES('Post','Propio','{}',NULL)")
  const ficha = (id) => JSON.parse(fs.readFileSync(path.join(lib.carpetaFicha(id), 'Ficha.json')))
  for (const id of ['Post', 'Propio']) {
    lib.exportar(id)
    assert.equal(ficha(id).similares.length, 1)
  }
  const rutaPost = lib.carpetaFicha('Post')
  const post = ficha('Post')
  lib.db.exec("DROP VIEW pares_referencias; UPDATE refs SET propia=1 WHERE id='Propio'")
  post.similares[0].propia = true
  fs.writeFileSync(path.join(rutaPost, 'Ficha.json'), JSON.stringify(post))
  fs.mkdirSync(path.join(rutaPost, 'Imágenes'))
  fs.writeFileSync(path.join(rutaPost, 'Imágenes', 'Mosaico.webp'), 'prueba')
  const astra = () => JSON.parse(execFileSync(process.execPath, [path.join(import.meta.dirname, 'astra.mjs')], {
    env: { ...process.env, CLIPOTECA_HOME: perfil },
    windowsHide: true,
  })).seleccion
  const [seleccionada] = astra()
  assert.equal(seleccionada.id, 'Post')
  assert.equal(seleccionada.revisarAntesDeProducir, false)
  assert.deepEqual(seleccionada.coincidencias, [])
  lib.db.close()
  lib = new Biblioteca(settings)
  assert.equal(lib.cantidadPares(), 0)
  assert.deepEqual(lib.pares(), [])
  assert.deepEqual(astra(), [seleccionada])
  for (const id of ['Post', 'Propio']) {
    assert.deepEqual(lib.detail(id).similares, [])
    assert.deepEqual(ficha(id).similares, [])
    assert.doesNotMatch(fs.readFileSync(path.join(lib.carpetaFicha(id), 'Ficha.txt'), 'utf8'), /Coincidencia/)
  }
  lib.organizar('producir', [lib.detail('Post')])
  assert.equal(lib.detail('Post').reservada, true)
})

test('El material del catálogo en Utilizados muestra la pieza creada y conserva su historia', (t) => {
  const carpeta = fs.mkdtempSync(path.join(home, 'catalogo-'))
  const lib = new Biblioteca({ ...defaults, carpeta })
  t.after(() => lib.db.close())
  const id = 'Fuente'
  const datos = {
    id, origen: 'Catálogo', titulo: 'Demo', proyecto: 'Demo', tipo: 'Carrusel', historia: true, placas: [],
  }
  lib.run(
    "INSERT INTO refs (id,archivo,entrada,estado,datos,propia,archivada) VALUES(?,?,'{}','Utilizado',?,1,1)",
    id, id, JSON.stringify(datos),
  )
  lib.run(
    "INSERT INTO historias(proyecto,historia,video) VALUES('Demo','Historia - Demo',?)",
    path.join(home, 'Historia - Demo.mp4'),
  )
  lib.exportar(id)
  const usadas = (etiqueta) => lib.lista({ carpeta: 'utilizados', etiqueta, enlace: 'ambos' })
  assert.equal(usadas('Reel').items[0].tipo, 'Carrusel')
  assert.equal(usadas('Historia').total, 1)
  assert.equal(usadas('Carrusel').total, 0)
  assert.equal(lib.detail(id).reelEnlazado, true)
  assert.equal(lib.detail(id).historiaEnlazada, true)
  lib.organizar('restaurar', [lib.detail(id)])
  assert.equal(lib.lista({ carpeta: 'proyectos', enlace: 'historia' }).total, 1)
  assert.equal(lib.detail(id).reelEnlazado, false)
  lib.organizar('utilizados', [lib.detail(id)])
  assert.equal(usadas('Reel').total, 1)
})

test('Solo reservados en Por utilizar combina filtros antes de paginar y respeta las liberaciones', (t) => {
  const carpeta = fs.mkdtempSync(path.join(home, 'reservadas-'))
  const lib = new Biblioteca({ ...defaults, carpeta })
  t.after(() => lib.db.close())
  for (const id of ['A', 'B', 'C', 'D', 'E']) {
    const datos = {
      id, titulo: id === 'C' ? 'Huerta' : 'Jardín', origen: 'Instagram',
      tipo: id === 'B' ? 'Reel' : 'Foto', historia: id !== 'D', placas: [],
    }
    lib.run(
      "INSERT INTO refs(id,archivo,entrada,estado,datos) VALUES(?,?,'{}','Por utilizar',?)",
      id, id, JSON.stringify(datos),
    )
    if (id !== 'B') lib.run("INSERT INTO enlaces_post VALUES(?,'reel',?)", id, path.join(home, id + '.mp4'))
    lib.exportar(id)
  }
  const lista = (opciones) => lib.lista({ carpeta: 'produccion', soloReservadas: true, ...opciones })
  assert.equal(lista().total, 0)
  lib.organizar('producir', ['A', 'B', 'C', 'D'].map((id) => lib.detail(id)))
  const pagina = lista({ limit: 2, offset: 2 })
  assert.equal(pagina.total, 4)
  assert.equal(pagina.carpetas.produccion, 5)
  assert.deepEqual(pagina.items.map((r) => r.id), ['B', 'A'])
  assert.ok(pagina.items.every((r) => r.reservada))
  assert.equal(lista({ soloReservadas: false }).total, 5)
  assert.equal(lista({ carpeta: 'recientes' }).total, 5)
  assert.equal(lista({ ocultos: ['Foto'] }).total, 1)
  assert.equal(lista({ etiqueta: 'Historia' }).total, 3)
  assert.equal(lista({ enlace: 'reel' }).total, 3)
  const filtros = { buscar: 'jardin', tipo: 'Foto', etiqueta: 'Historia', enlace: 'reel' }
  assert.deepEqual(lista(filtros).items.map((r) => r.id), ['A'])
  lib.organizar('liberar', [lib.detail('A')])
  assert.equal(lista(filtros).total, 0)
  assert.equal(lista({ ...filtros, soloReservadas: false }).total, 2)
})

test('La paginación mantiene el orden, los totales, las búsquedas y las versiones de las fichas', (t) => {
  const carpeta = fs.mkdtempSync(path.join(home, 'paginas-'))
  const lib = new Biblioteca({ ...defaults, carpeta })
  t.after(() => lib.db.close())
  for (let i = 0; i < 52; i++) {
    const id = 'Post' + i
    const datos = {
      id, titulo: id, tipo: 'Foto', historia: i % 2 === 0,
      placas: [{ ocr: 'Información' }], origen: 'Instagram',
    }
    lib.run(
      `INSERT INTO refs(id,archivo,entrada,estado,datos,propia,archivada)
       VALUES(?,?,'{}',?,?,?,?)`,
      id, id, i < 50 ? 'Referencia' : 'Utilizado', JSON.stringify(datos),
      Number(i >= 50), Number(i === 51),
    )
  }
  const pagina = lib.lista({ offset: 36 })
  assert.equal(pagina.total, 50)
  assert.equal(pagina.items.length, 14)
  assert.deepEqual(pagina.carpetas, { referencias: 50, proyectos: 1, utilizados: 1, produccion: 0 })
  assert.equal(pagina.items[0].id, 'Post13')
  assert.equal(pagina.items[0].versionFicha, lib.detail('Post13').versionFicha)
  assert.equal(lib.lista({ carpeta: 'recientes', limit: 4 }).total, 50)
  assert.equal(lib.lista({ carpeta: 'archivados' }).items[0].id, 'Post51')
  assert.equal(lib.lista({ carpeta: 'proyectos', estado: 'Referencia' }).total, 0)
  const filtro = { buscar: 'informacion', etiqueta: 'Historia', offset: 2, limit: 3 }
  const filtrada = lib.lista(filtro)
  assert.equal(filtrada.total, 25)
  assert.deepEqual(filtrada.items.map((r) => r.id), ['Post44', 'Post42', 'Post40'])
  assert.deepEqual(lib.lista({ ...filtro, offset: 25 }).items, [])
  assert.equal(lib.lista({ ...filtro, ocultos: ['Foto'] }).total, 0)
})

test('Las miniaturas conservan la proporción sin ampliar ni modificar el original', async () => {
  const { miniatura } = await import('./imagen.mjs')
  for (const [ancho, alto, w, h] of [[1600, 800, 560, 280], [800, 1600, 203, 406], [80, 40, 80, 40]]) {
    const archivo = path.join(home, 'prueba-' + ancho + '.webp')
    await sharp({ create: { width: ancho, height: alto, channels: 3, background: '#064789' } })
      .webp().toFile(archivo)
    const original = fs.readFileSync(archivo)
    const info = await sharp(await miniatura(archivo)).metadata()
    assert.deepEqual([info.format, info.width, info.height], ['webp', w, h])
    assert.deepEqual(fs.readFileSync(archivo), original)
  }
})

test('Cancelar una ficha permite continuar el lote y libera el proceso al terminar', async (t) => {
  const { Lote } = await import('./lote.mjs')
  const lote = new Lote()
  t.after(() => lote.cerrar())
  const control = new AbortController()
  const image = await sharp({ create: { width: 400, height: 400, channels: 3, background: 'white' } })
    .png().toBuffer()
  const cargar = () => ({ media: [{ image }, { image }] })
  await assert.rejects(lote.procesar(
    { id: 'Cancelar' }, home, defaults, control.signal,
    (n) => { if (n === 50) control.abort() }, cargar,
  ), /aborted/i)
  const { datos } = await lote.procesar(
    { id: 'Siguiente', tipo: 'Proyecto' }, home, defaults, new AbortController().signal,
    () => {}, () => ({ media: [] }),
  )
  assert.equal(datos.id, 'Siguiente')
  await lote.cerrar()
  assert.equal(lote.hijo.exitCode, 0)
})

test('Biblioteca nueva, proyectos opcionales, estados, OCR, vídeo y limpieza', async (t) => {
  const lib = new Biblioteca(defaults)
  t.after(async () => {
    await lib.running
    lib.db.close()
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
  assert.equal(lib.lista({ carpeta: 'proyectos' }).items[0].reelEnlazado, false)
  assert.equal(lib.lista({ carpeta: 'produccion' }).total, 2)
  const r = lib.detail('Ejemplo_1')
  assert.equal(r.tipo, 'Carrusel')
  assert.match(r.placas[0].ocr, /PRUEBA/i)
  assert.equal(r.placas.length, 2)
  assert.ok(fs.existsSync(path.join(originales, r.mosaico.archivo)))
  const reel = lib.lista({ carpeta: 'produccion', tipo: 'Reel' }).items[0]
  assert.equal(reel.reelEnlazado, false)
  assert.ok(lib.detail(reel.id).placas.length >= 6)
  assert.ok(lib.detail(reel.id).srt)
  lib.estado(r.id, 'Referencia')
  assert.equal(lib.lista().total, 1)
  lib.estado(r.id, 'Por utilizar')
  assert.throws(() => lib.estado(r.id, 'Utilizado'), /proyecto asociado/)
  const marcar = (id, accion) => lib.organizar(accion, [lib.detail(id)])
  marcar(reel.id, 'historia')
  assert.equal(lib.detail(reel.id).historia, true)
  marcar(reel.id, 'quitarHistoria')
  const anteriorMarca = lib.detail(r.id)
  marcar(r.id, 'historia')
  assert.throws(() => lib.organizar('historia', [anteriorMarca]), /selección cambió/)
  const historias = (carpeta, filtros = {}) => lib.lista({ carpeta, soloHistoria: true, ...filtros })
  assert.deepEqual(historias('produccion').items.map((x) => x.id), [r.id])
  assert.equal(historias('produccion', { ocultos: ['Carrusel'] }).total, 0)
  assert.equal(historias('produccion', { limit: 0 }).total, 1)
  assert.equal(historias('produccion').items[0].historiaEnlazada, false)
  const porEnlace = (carpeta, enlace, filtros = {}) => lib.lista({ carpeta, enlace, ...filtros })
  assert.equal(porEnlace('produccion', 'alguno').total, 0)
  assert.throws(() => porEnlace('produccion', 'otro'), /Filtro de enlace inválido/)
  lib.estado(r.id, 'Utilizado', 'Demo')
  const demo = lib.lista({ carpeta: 'proyectos' }).items[0]
  assert.equal(demo.reelEnlazado, false)
  assert.equal(lib.detail(r.id).reelEnlazado, true)
  assert.equal(lib.detail(r.id).historiaEnlazada, false)
  assert.equal(porEnlace('utilizados', 'reel').total, 1)
  assert.equal(porEnlace('proyectos', 'alguno').total, 0)
  assert.equal(porEnlace('proyectos', 'historia').total, 0)
  assert.equal(porEnlace('utilizados', 'ambos').total, 0)
  assert.equal(demo.historia, true)
  assert.equal(lib.lista({ carpeta: 'utilizados' }).items[0].historia, true)
  marcar(demo.id, 'quitarHistoria')
  assert.equal(lib.lista({ carpeta: 'proyectos' }).total, 1)
  assert.equal(lib.detail(r.id).historia, false)
  assert.equal(historias('proyectos').total, 0)
  assert.equal(historias('utilizados').total, 0)
  marcar(r.id, 'historia')
  assert.equal(lib.detail(demo.id).historia, true)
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
  // La historia puede crearse al finalizar, y el MP4 exportarse o trasladarse después.
  marcar(r.id, 'quitarHistoria')
  const salida = path.join(externo, 'Historias')
  fs.mkdirSync(salida)
  const original = path.join(dir, 'prueba.mp4')
  fs.copyFileSync(original, path.join(salida, 'Historia - Demo ampliada.mp4'))
  lib.actualizarHistorias()
  assert.equal(lib.detail(r.id).historiaEnlazada, false)
  const story = path.join(externo, 'Historia - Demo')
  fs.mkdirSync(story)
  fs.writeFileSync(path.join(story, 'index.html'), '<title>Historia</title>')
  lib.estado(reel.id, 'Utilizado', 'Demo')
  const registro = () => lib.get('SELECT * FROM historias WHERE proyecto=?', 'Demo')
  assert.equal(registro().editable, path.join(story, 'index.html'))
  assert.equal(registro().video, null)
  assert.equal(historias('proyectos', { buscar: 'demo', estado: 'Utilizado' }).total, 1)
  assert.equal(historias('utilizados').total, 2)
  assert.ok(historias('utilizados').items.every((x) => x.reelEnlazado && x.historiaEnlazada))
  const ambos = porEnlace('utilizados', 'ambos', { buscar: 'demo', limit: 1 })
  assert.equal(ambos.total, 2)
  assert.equal(ambos.items.length, 1)
  assert.equal(porEnlace('utilizados', 'alguno', { tipo: 'Carrusel' }).total, 1)
  assert.equal(porEnlace('utilizados', 'reel').total, 0)
  assert.equal(porEnlace('utilizados', 'historia').total, 0)
  assert.ok(lib.detail(demo.id).historiaEnlazada)
  const fichaProyecto = path.join(originales, lib.detail(demo.id).carpeta, 'Ficha.json')
  assert.equal(JSON.parse(fs.readFileSync(fichaProyecto)).historiaEnlazada, true)
  const video = path.join(salida, 'Historia - Demo 2026-12-18 10.15.mp4')
  fs.copyFileSync(original, video)
  lib.sincronizar()
  assert.equal(registro().video, video)
  const subidas = path.join(salida, 'Historias Subidas')
  fs.mkdirSync(subidas)
  const publicado = path.join(subidas, path.basename(video))
  fs.renameSync(video, publicado)
  lib.actualizarHistorias()
  assert.equal(registro().video, publicado)
  const cambios = lib.get('SELECT total_changes() n').n
  lib.actualizarHistorias()
  assert.equal(lib.get('SELECT total_changes() n').n, cambios)
  for (const obj of [lib.detail(r.id), historias('proyectos'), historias('utilizados')])
    assert.ok(!JSON.stringify(obj).includes(path.basename(video)))
  marcar(r.id, 'quitarHistoria')
  const reabierta = new Biblioteca(defaults)
  try {
    assert.equal(reabierta.detail(r.id).historiaEnlazada, true)
    assert.equal(reabierta.lista({ carpeta: 'utilizados', soloHistoria: true }).total, 0)
    assert.equal(reabierta.get('SELECT video FROM historias WHERE proyecto=?', 'Demo').video, publicado)
  } finally {
    reabierta.db.close()
  }
  // La cadena de la historia permanece aunque el último post deje de usar el reel.
  lib.estado(r.id, 'Referencia')
  assert.equal(lib.detail(r.id).reelEnlazado, false)
  assert.equal(lib.detail(demo.id).reelEnlazado, false)
  lib.estado(reel.id, 'Por utilizar')
  assert.equal(lib.detail(demo.id).reelEnlazado, false)
  assert.equal(lib.detail(demo.id).historiaEnlazada, true)
  assert.equal(porEnlace('proyectos', 'historia').total, 1)
  assert.equal(porEnlace('proyectos', 'alguno').total, 1)
  assert.equal(porEnlace('proyectos', 'ambos').total, 0)
  assert.equal(porEnlace('proyectos', 'historia', { soloHistoria: true }).total, 0)
  // El agente puede producir un carrusel a partir de un reel aunque el nombre no tenga prefijo.
  const finalizar = (tipo) =>
    lib.estado(reel.id, 'Utilizado', 'Demo', lib.detail(reel.id).versionFicha, tipo)
  assert.throws(() => finalizar('foto'), /reel o carrusel/)
  finalizar('carrusel')
  assert.equal(lib.detail(reel.id).tipo, 'Reel')
  assert.equal(lib.detail(reel.id).reelEnlazado, false)
  assert.equal(lib.detail(demo.id).carruselEnlazado, false)
  assert.equal(porEnlace('utilizados', 'carrusel-historia', { etiqueta: 'Carrusel' }).total, 1)
  const previa = lib.detail(reel.id)
  const fichaUsada = JSON.parse(fs.readFileSync(path.join(originales, previa.carpeta, 'Ficha.json')))
  assert.equal(fichaUsada.tipoResultado, 'carrusel')
  finalizar()
  assert.equal(lib.detail(reel.id).tipoResultado, 'carrusel')
  finalizar('reel')
  assert.equal(lib.detail(reel.id).carruselEnlazado, false)
  assert.equal(lib.detail(reel.id).reelEnlazado, true)
  assert.throws(() => lib.organizar('historia', [previa]), /selección cambió/)
  lib.estado(reel.id, 'Por utilizar')
  assert.equal(lib.detail(reel.id).tipoResultado, undefined)
  assert.equal(lib.get('PRAGMA integrity_check').integrity_check, 'ok')
  fs.writeFileSync(config, JSON.stringify({ ...vinculo, biblioteca: path.join(home, 'Otra') }))
  assert.deepEqual(proyectos(), [])
})

function bibliotecaDePrueba(t) {
  const lib = new Biblioteca({ ...defaults, carpeta: fs.mkdtempSync(path.join(home, 'produccion-')) })
  t.after(() => lib.db.close())
  for (const id of ['Uno','Dos','Tres']) {
    const datos = { id, titulo:'Ejemplo ' + id, origen:'Instagram', tipo:'Foto', placas:[] }
    lib.run("INSERT INTO refs(id,archivo,entrada,estado,datos) VALUES(?,?,'{}','Por utilizar',?)",
      id,id,JSON.stringify(datos))
    lib.exportar(id)
  }
  return lib
}
function proyectoDePrueba(nombre) {
  const dir = path.join(fuentes().reels,nombre)
  fs.mkdirSync(dir,{recursive:true})
  fs.writeFileSync(path.join(dir,'index.html'),'<title>Demo</title>')
}
const solicitar = (lib, id, tipos=['reel']) => ({ ...lib.detail(id), tipos, voz:'A definir' })

test('Un pedido es atómico y sólo reserva la selección exacta en el orden elegido', t => {
  const lib=bibliotecaDePrueba(t)
  const fichas=[solicitar(lib,'Tres'), solicitar(lib,'Uno')]
  assert.throws(()=>crearPedido(lib,{fichas:[fichas[0],{...fichas[1],versionFicha:'otra'}]}),/selección cambió/)
  assert.throws(()=>crearPedido(lib,{fichas:[fichas[0],{...fichas[1],tipos:[]}]}),/una pieza/)
  assert.equal(lib.get('SELECT COUNT(*) n FROM pedidos').n,0)
  assert.equal(lib.detail('Tres').reservada,false)
  const {id}=crearPedido(lib,{fichas})
  assert.equal(lib.detail('Dos').reservada,false)
  assert.deepEqual(leerPedido(lib,id).fichas.map(f=>f.post),['Tres','Uno'])
  assert.throws(()=>crearPedido(lib,{fichas:[solicitar(lib,'Uno')],adoptar:true}),/pedido activo/)
  assert.throws(()=>lib.estado('Uno','Referencia',null,lib.detail('Uno').versionFicha),/pedido activo/)
  lib.organizar('liberar',[lib.detail('Tres')])
  assert.equal(lib.detail('Tres').reservada,false)
  assert.equal(lib.detail('Uno').reservada,true)
  assert.equal(tablero(lib).grupos.length,1)
})

test('El pedido y Astra indican cómo actualizar y finalizar cada pieza tras la revisión de la IA', t => {
  const lib = bibliotecaDePrueba(t)
  const perfil = fs.mkdtempSync(path.join(home, 'agente-'))
  fs.writeFileSync(path.join(perfil, 'preferencias.json'), JSON.stringify({ carpeta: lib.dir }))
  const imagenes = path.join(lib.carpetaFicha('Uno'), 'Imágenes')
  fs.mkdirSync(imagenes, { recursive: true })
  fs.writeFileSync(path.join(imagenes, 'Mosaico.webp'), 'prueba')
  const { id, texto } = crearPedido(lib, { fichas:[solicitar(lib, 'Uno', ['reel','historia'])] })
  const { seguimiento, finalizar, antesDeProducir, seleccion } = JSON.parse(execFileSync(process.execPath,
    [path.join(import.meta.dirname, 'astra.mjs'), '--en-produccion'], {
      env: { ...process.env, CLIPOTECA_HOME: perfil }, windowsHide: true,
    }))
  assert.equal(seleccion[0].pedido, id)
  assert.match(antesDeProducir, /Sin pedido.*Definir piezas/)
  const guia = [...seguimiento, finalizar].join('\n')
  assert(texto.includes(guia.replaceAll('CÓDIGO', id)))
  for (const etapa of tablero(lib).etapas) assert(guia.includes(etapa), etapa)
  assert.match(guia, /por separado/)
  assert.match(guia, /--avance ID "Guion listo" --tipo TIPO --pedido CÓDIGO/)
  assert.match(finalizar, /--finalizar ID "Proyecto" --tipo TIPO --pedido CÓDIGO/)
  assert.match(finalizar, /IA revisora.*IA creadora/)
  assert.match(finalizar, /--avance ID "Finalizado" --tipo TIPO --pedido CÓDIGO/)
  assert.doesNotMatch(finalizar, /Aprobar y finalizar/)
  assert.deepEqual(leerPedido(lib,id).fichas[0].piezas.map(p=>p.etapa),['Reservado','Reservado'])
})

test('La IA finaliza cada pieza revisada y el post se libera al terminar la última', t => {
  const lib=bibliotecaDePrueba(t)
  proyectoDePrueba('Producto A')
  proyectoDePrueba('Otra historia')
  const pedido=crearPedido(lib,{fichas:[solicitar(lib,'Uno',['reel','historia','carrusel'])]}).id
  const paso=(tipo,etapa,proyecto,revision)=>avanzar(lib,{id:'Uno',tipo,pedido,etapa,proyecto,revision},revision!=null)
  assert.throws(()=>paso('reel','Finalizado','Producto A'),/revisión/)
  assert.throws(()=>paso('reel','Finalizado','Producto A',0),/revisión/)
  paso('reel','En montaje')
  assert.throws(()=>paso('reel','Guion listo'),/manual/)
  paso('reel','Para revisar')
  assert.throws(()=>paso('reel','Finalizado'),/proyecto/)
  paso('reel','Para revisar','Producto A')
  assert.throws(()=>paso('reel','Finalizado',null,1),/cambió/)
  assert.throws(()=>paso('reel','Finalizado','Otra historia'),/proyecto/)
  const reel=paso('reel','Finalizado')
  assert.equal(reel.etapa,'Finalizado')
  assert.equal(reel.reservada,true)
  assert.throws(()=>paso('reel','Finalizado'),/cerró/)
  assert.equal(lib.detail('Uno').reservada,true)
  paso('carrusel','Cancelado',null,0)
  assert.equal(lib.detail('Uno').reservada,true)
  paso('historia','Para revisar','Otra historia')
  const historia=paso('historia','Finalizado')
  assert.equal(historia.etapa,'Finalizado')
  assert.equal(historia.reservada,false)
  const f=lib.detail('Uno')
  assert.equal(f.estado,'Utilizado')
  assert.equal(f.reservada,false)
  assert.equal(f.historiaEnlazada && f.reelEnlazado,true)
  assert.equal(f.carruselEnlazado,false)
  assert.deepEqual(f.resultados,{reel:'Producto A',historia:'Otra historia'})
  assert.equal(lib.lista({carpeta:'utilizados',enlace:'ambos'}).total,1)
  assert.throws(()=>paso('reel','En montaje'),/cerró/)
  assert.deepEqual(lib.all('PRAGMA foreign_key_check'),[])
})

test('El tablero también permite finalizar una pieza en revisión con un proyecto elegido', t => {
  const lib = bibliotecaDePrueba(t)
  proyectoDePrueba('Ejemplo manual')
  const { id: pedido } = crearPedido(lib, { fichas: [solicitar(lib,'Uno')] })
  const pieza = { id:'Uno', tipo:'reel', pedido }
  avanzar(lib, { ...pieza, etapa:'Para revisar' })
  const cierre = avanzar(lib, { ...pieza, etapa:'Finalizado', proyecto:'Ejemplo manual', revision:1 }, true)
  assert.equal(cierre.estado, 'Utilizado')
  assert.equal(cierre.reservada, false)
})

test('Limpiar Finalizado respeta el filtro y conserva el avance, los enlaces y el historial', t => {
  const lib = bibliotecaDePrueba(t)
  proyectoDePrueba('Reel terminado')
  proyectoDePrueba('Historia terminada')
  const { id:pedido } = crearPedido(lib, { fichas:[
    solicitar(lib,'Uno',['reel','historia']), solicitar(lib,'Dos',['historia']),
  ] })
  const terminar = (id,tipo,proyecto) => {
    avanzar(lib,{id,tipo,pedido,etapa:'Para revisar',proyecto})
    avanzar(lib,{id,tipo,pedido,etapa:'Finalizado'})
  }
  terminar('Uno','reel','Reel terminado')
  terminar('Dos','historia','Historia terminada')
  const original = leerPedido(lib,pedido)
  const historial = () => lib.all('SELECT * FROM historial_produccion ORDER BY rowid')
  const antes = historial()
  assert.throws(()=>limpiarFinalizados(lib,{tipo:'otro',cantidad:2}),/formato/)
  assert.throws(()=>limpiarFinalizados(lib,{tipo:'',cantidad:1}),/cambió/)
  assert.equal(limpiarFinalizados(lib,{tipo:'reel',cantidad:1}).total,1)
  const [uno,dos] = tablero(lib).grupos
  assert.deepEqual(uno.piezas.map(p=>p.etapa),['Reservado'])
  assert.deepEqual(uno.ocultas,['reel'])
  assert.equal(lib.detail('Uno').reservada,true)
  assert.equal(dos.piezas[0].etapa,'Finalizado')
  assert.deepEqual(leerPedido(lib,pedido),original)
  assert.deepEqual(historial(),antes)

  terminar('Uno','historia','Historia terminada')
  assert.deepEqual(lib.detail('Uno').resultados,{reel:'Reel terminado',historia:'Historia terminada'})
  const reabierta = new Biblioteca(lib.settings)
  t.after(()=>reabierta.db.close())
  const grupos = tablero(reabierta).grupos
  assert.deepEqual(grupos.flatMap(g=>g.piezas.map(p=>p.tipo)),['historia','historia'])
  assert.deepEqual(grupos[0].ocultas,['reel'])
  assert.equal(limpiarFinalizados(reabierta,{tipo:'',cantidad:2}).total,2)
  assert.deepEqual(tablero(reabierta).grupos,[])
  assert.equal(reabierta.lista({carpeta:'utilizados'}).total,2)
  assert.equal(leerPedido(reabierta,pedido).fichas[0].piezas[0].proyecto,'Reel terminado')
  reabierta.organizar('eliminar',[reabierta.detail('Uno')],true)
  assert.deepEqual(reabierta.all('PRAGMA foreign_key_check'),[])
})

test('Reservas anteriores, filtros acumulables y eliminación directa con limpieza de dependencias', t => {
  const lib=bibliotecaDePrueba(t)
  lib.organizar('producir',[lib.detail('Uno')])
  assert.equal(tablero(lib).grupos[0].piezas[0].tipo,'Sin pedido')
  const consulta={carpeta:'produccion',soloReservadas:true,tipo:'Foto',buscar:'ejémplo'}
  assert.deepEqual(lib.lista(consulta).items.map(x=>x.id),['Uno'])
  const {id:pedido}=crearPedido(lib,{fichas:[solicitar(lib,'Uno',['historia'])],adoptar:true})
  avanzar(lib,{id:'Uno',tipo:'historia',pedido,etapa:'Cancelado',revision:0},true)
  assert.equal(lib.lista(consulta).total,0)
  assert.equal(lib.detail('Uno').estado,'Por utilizar')
  crearPedido(lib,{fichas:[solicitar(lib,'Uno')]})
  const f=lib.detail('Uno')
  const carpeta=lib.carpetaFicha(f.id)
  assert.throws(()=>lib.organizar('eliminar',[f]),/Confirmá/)
  lib.organizar('eliminar',[f],true)
  assert(!fs.existsSync(carpeta))
  for(const tabla of ['piezas','historial_produccion'])
    assert.equal(lib.get('SELECT count(*) n FROM '+tabla+' WHERE post=?','Uno').n,0)
  assert.equal(lib.get('SELECT count(*) n FROM pedidos').n,0)
  assert.equal(lib.lista({carpeta:'produccion'}).total,2)
  assert.deepEqual(lib.all('PRAGMA foreign_key_check'),[])
})

test('El buscador conserva la placa y el segundo de una coincidencia con tildes y saltos', () => {
  const ficha={placas:[{etiqueta:'1'},{etiqueta:'2',ocr:'El limón\nmaduro'}],
    transcripcion:'Primera parte. Otro ejemplo.',
    segmentos:[{inicio:0,texto:'Primera parte.'},{inicio:66.3,texto:'Otro ejemplo.'}]}
  const r=buscar(ficha,normalizar('limon  MADURO'))
  assert.equal(r.ubicacion,'Placa 2 de 2')
  assert.equal(r.texto,'limón maduro')
  const v=buscar(ficha,'otro ejemplo')
  assert.equal(v.ubicacion,'Reel · 1:06')
  assert.equal(v.segundo,66.3)
})

test('Una exportación nueva requiere confirmación y un título más largo no se vincula por prefijo', () => {
  const nombre='Huerta en casa'
  proyectoDePrueba(nombre)
  const dir=path.join(fuentes().reels,'Reels','Reels Subidos')
  fs.mkdirSync(dir,{recursive:true})
  fs.writeFileSync(path.join(dir,nombre+' y jardín.mp4'),'otro')
  const video=path.join(dir,nombre+' - Con voz propia 2026-01-04 12.34.56.mp4')
  fs.writeFileSync(video,'demo')
  const revisar=()=>revisarMedios().find(p=>p.titulo===nombre)
  const p=revisar()
  assert.equal(p.opciones.length,1)
  assert.equal(p.actual,undefined)
  assert.throws(()=>elegirMedio(p.id,'sin-clave'),/archivo cambió/)
  assert.equal(elegirMedio(p.id,p.opciones[0].clave).fuente,video)
  assert.equal(revisar().actual,path.basename(video))
})

after(() => {
  if (path.dirname(home) === path.resolve(os.tmpdir()) && path.basename(home).startsWith('clipoteca-test-'))
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 4 })
})
