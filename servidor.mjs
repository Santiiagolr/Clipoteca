import { ruta, imagen, subtitulo } from './carpetas.mjs'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { app, base, root, modelos, atomic, check, json, allFiles, run, read, crearResolver } from './util.mjs'
import { Biblioteca, defaults, accionesEtiqueta } from './biblioteca.mjs'
import { accesoProyecto, proyectos, fuentes } from './catalogo.mjs'
import { sesion, acceso } from './instagram.mjs'
import { descargarRed, esRed } from './redes.mjs'
import { crearPedido, leerPedido, tablero, avanzar, organizarColeccion } from './produccion.mjs'
import { revisarMedios, elegirMedio } from './catalogo.mjs'
import { servirVideo, relacionados, medioFicha } from './medios.mjs'
import { randomUUID } from 'node:crypto'

const port = Number(process.env.CLIPOTECA_PORT || 47941)
process.on('uncaughtExceptionMonitor', (err) =>
  fs.writeFileSync(path.join(base, 'ultimo-error.log'), new Date().toISOString() + ' ' + err.stack),
)
const host = '127.0.0.1:' + port,
  url = 'http://' + host
fs.mkdirSync(base, { recursive: true })
const config = path.join(base, 'preferencias.json')
const cuda = fs.existsSync(path.join(modelos, 'Release', 'ggml-cuda.dll'))
const settings = {
  ...defaults,
  ...(fs.existsSync(config) ? json(config) : {}),
}
if (!cuda) settings.gpu = false
let lib
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.srt': 'application/x-subrip',
}
const files = new Map([
  ['/', path.join(app, 'index.html')],
  ['/tablero.js',path.join(app,'tablero.js')],
  ['/tablero.css',path.join(app,'tablero.css')],
  ['/ui.js', path.join(app, 'ui.js')],
  ['/estilo.css', path.join(app, 'estilo.css')],
  ['/icon.svg', path.join(app, 'icon.svg')],
])
for (const name of ['inter', 'playfair-display'])
  files.set(
    '/' + name + '.woff2',
    path.join(
      app,
      'node_modules',
      '@fontsource-variable',
      name,
      'files',
      name + '-latin-wght-normal.woff2',
    ),
  )
function abrir(dest) {
  const child = spawn('explorer.exe', [dest], { detached: true, stdio: 'ignore' })
  child.unref()
}
function solicitarEscritorio(datos, fallo) {
  const solicitud = randomUUID()
  return new Promise((resolve, reject) => {
    const recibir = (respuesta) => {
      if (respuesta.solicitud !== solicitud) return
      process.off('message', recibir)
      if (respuesta.error) reject(Error(fallo))
      else resolve(respuesta.destino)
    }
    process.on('message', recibir)
    process.send({ solicitud, ...datos })
  })
}
// El navegador sólo indica qué elegir. La ruta va del selector nativo a SQLite.
async function seleccionarDestino(tipo, clase) {
  if (process.send) return solicitarEscritorio({ tipo, clase }, 'No se pudo abrir el selector.')
  // Inicio independiente con node servidor.mjs en Windows, sin proceso padre Electron.
  const elegir = clase === 'carpeta'
    ? '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog; $prop = "SelectedPath"'
    : '$dlg = New-Object System.Windows.Forms.OpenFileDialog; $prop = "FileName"'
  const script = `Add-Type -AssemblyName System.Windows.Forms
    [Console]::OutputEncoding = [Text.Encoding]::UTF8
    ${elegir}
    if ($dlg.ShowDialog() -eq 'OK') { [Console]::Write($dlg.$prop) }`
  const { out } = await run('powershell.exe', ['-NoProfile', '-STA', '-Command', script], app)
  return out || null
}
let seleccionando = false
// Sólo conservar WebP pequeños y comprimidos. Nunca escribir copias en las fichas.
const miniaturas = new Map()
let colaMiniaturas = Promise.resolve()
function vistaPrevia(file, huella) {
  const key = huella || file + ':' + fs.statSync(file).mtimeMs
  if (miniaturas.has(key)) {
    const previa = miniaturas.get(key)
    miniaturas.delete(key)
    miniaturas.set(key, previa)
    return previa
  }
  // Una sola decodificación a la vez, incluso al desplazarse rápidamente.
  const trabajo = colaMiniaturas.then(async () => {
    const { miniatura } = await import('./imagen.mjs')
    return miniatura(file)
  })
  colaMiniaturas = trabajo.then(() => {}, () => {
    if (miniaturas.get(key) === trabajo) miniaturas.delete(key)
  })
  miniaturas.set(key, trabajo)
  if (miniaturas.size > 64) miniaturas.delete(miniaturas.keys().next().value)
  return trabajo
}
function validar(body) {
  const cfg = { ...settings }
  for (const [key, min, max] of [
    ['calidad', 35, 95],
    ['ancho', 240, 900],
    ['maximo', 1280, 4096],
  ]) {
    check(
      Number.isInteger(body[key]) && body[key] >= min && body[key] <= max,
      'Revisá el valor de ' + key + '.',
    )
    cfg[key] = body[key]
  }
  check(
    ['es', 'auto', 'en', 'pt', 'ca'].includes(body.idioma) &&
      ['spa', 'spa+eng', 'eng', 'cat'].includes(body.ocr),
    'Idioma no disponible.',
  )
  check(
    typeof body.carpeta === 'string' &&
      /^[a-z]:[\\/]/i.test(body.carpeta) &&
      !body.carpeta.slice(2).includes(':'),
    'Elegí una carpeta local con la ruta completa.',
  )
  const carpeta = path.resolve(body.carpeta)
  check(carpeta.length > 3, 'Elegí una subcarpeta.')
  return {
    ...cfg,
    carpeta,
    idioma: body.idioma,
    ocr: body.ocr,
    gpu: cuda && !!body.gpu,
    edge: !!body.edge,
  }
}
// El video de consulta dura como máximo una sesión de revisión, fuera de la carpeta de la ficha.
const videos = new Map()
function quitarVideo(id) {
  const entrada = videos.get(id)
  if (!entrada) return
  if (fs.existsSync(entrada.tmp)) entrada.biblioteca.borrar(entrada.tmp)
  clearTimeout(entrada.timer)
  videos.delete(id)
}
let consultando = false
let proximaRevisionHistorias = 0
const resolverEnlaces = crearResolver()
async function api(name, b) {
  switch (name) {
    case 'inicio':
      // La exportación puede llegar después de que Astra finalice el reel.
      if (!lib.running && !consultando && Date.now() >= proximaRevisionHistorias) {
        proximaRevisionHistorias = Date.now() + 30000
        lib.actualizarHistorias()
      }
      return {
        cola: b.resumen ? undefined : lib.queue(),
        pendientes: lib.get("SELECT count(*) n FROM refs WHERE tarea IN ('Procesando','Pendiente')").n,
        lote: b.lote?.length ? lib.queue(b.lote) : [],
        ocupada: !!lib.running || consultando,
        fallo: lib.errorCarpetas || lib.fallo,
        revision: lib.get('SELECT total_changes() n').n,
        pares: lib.cantidadPares(),
        total: lib.get('SELECT count(*) n FROM refs WHERE datos IS NOT NULL').n,
      }
    case 'previa':
    case 'agregar': {
      const { directos, fallidos } = await resolverEnlaces(b.texto)
      const guardar = name === 'agregar'
      if (guardar && !lib.running) lib.importar()
      return { ...lib.links(directos, guardar), fallidos }
    }
    case 'cancelar':
      lib.cancelar(b.id)
      break
    case 'reintentar':
      lib.retry(b.id)
      break
    case 'retirar':
      lib.retirar(b.id)
      break
    case 'colecciones':
      return organizarColeccion(lib,b)
    case 'crear-pedido':
      return crearPedido(lib,b)
    case 'tablero':
      return tablero(lib)
    case 'texto-pedido':
      return {texto:leerPedido(lib,b.pedido).texto}
    case 'pedido': {
      check(lib.dir===b.dir,'Biblioteca incorrecta.')
      const pedido = leerPedido(lib,b.pedido)
      pedido.fichas = pedido.fichas.map(f=>{
        const info=lib.detail(f.post)
        const carpeta=lib.carpetaFicha(f.post)
        return { ...f, carpeta, archivo:path.join(carpeta,'Ficha.json'), url:info.url,
          imagen:info.mosaico && path.join(carpeta,imagen), subtitulos:info.srt && path.join(carpeta,subtitulo),
          reservada:info.reservada, coincidencias:info.similares, tipo:info.tipo }
      })
      return {ok:true, ...pedido}
    }
    case 'avance':
      check(lib.dir===b.dir,'Biblioteca incorrecta.')
      return avanzar(lib,b)
    case 'pieza': {
      const result=avanzar(lib,b,true)
      if (!result.reservada) quitarVideo(b.id)
      return result
    }
    case 'vinculaciones':
      return revisarMedios().map(p=>({...p,opciones:p.opciones.map(({archivo,...op})=>op)}))
    case 'elegir-medio': {
      check(!lib.running,'Esperá a que termine la cola.')
      const p=elegirMedio(b.id,b.clave)
      const total=lib.importar([p])
      lib.actualizarHistorias()
      return { total }
    }
    case 'lista':
      return lib.lista(b)
    case 'enlazar': {
      check(!seleccionando, 'Ya hay un selector abierto.')
      const biblioteca = lib
      biblioteca.verificarEnlace(b)
      seleccionando = true
      try {
        const destino = await seleccionarDestino(b.tipo, b.clase)
        if (!destino) return { ok: true, cancelado: true }
        check(biblioteca === lib, 'Cambió la biblioteca. Volvé a elegir la ficha.')
        biblioteca.enlazar(b, destino)
        return { ok: true }
      } finally {
        seleccionando = false
      }
    }
    case 'organizar': {
      const result = lib.organizar(b.accion, b.fichas, b.confirmar, { estado:b.estado, proyecto:b.proyecto, tipoResultado:b.tipoResultado })
      if (b.accion !== 'producir' && !accionesEtiqueta.has(b.accion))
        for (const { id } of b.fichas) quitarVideo(id)
      return result
    }
    case 'detalle': {
      const { fuente, ...ficha } = lib.detail(b.id)
      return { ...ficha, relacionados:relacionados(lib,ficha), videoDisponible:!!medioFicha(lib,videos,b.id),
        favorito:!!lib.get('SELECT 1 FROM favoritos WHERE post=?',b.id),
        enColecciones:lib.all('SELECT coleccion FROM coleccion_refs WHERE post=?',b.id).map(x=>x.coleccion),
        proyectos: proyectos().map((p) => p.proyecto) }
    }
    case 'estado':
      lib.estado(b.id, b.estado, b.proyecto, b.versionFicha)
      quitarVideo(b.id)
      break
    case 'reservar': {
      check(
        !lib.running && lib.dir === b.dir && Array.isArray(b.ids) && b.ids.length <= 100,
        'Esperá a que termine la cola y comprobá la carpeta de trabajo.',
      )
      lib.organizar(
        'producir',
        b.ids.map((id) => lib.detail(id)),
      )
      break
    }
    case 'limpiar-video':
      check(lib.dir === b.dir, 'Biblioteca incorrecta.')
      quitarVideo(b.id)
      break
    case 'video': {
      check(
        lib.dir === b.dir && !lib.running && !consultando,
        'Esperá a que termine la descarga y comprobá la biblioteca.',
      )
      const registro = lib.detail(b.id)
      check(
        registro.reservada && esRed(registro.origen) && registro.tipo === 'Reel',
        'Seleccioná un video de Instagram o TikTok en producción.',
      )
      quitarVideo(b.id)
      const tmp = path.join(lib.temp, 'clipoteca-' + randomUUID())
      fs.mkdirSync(tmp)
      consultando = true
      try {
        fs.writeFileSync(path.join(tmp, '.clipoteca'), '1')
        const result = await descargarRed(
          registro,
          tmp,
          lib.settings,
          new AbortController().signal,
          () => {},
        )
        const video = result.media.find((x) => x.video)?.video
        check(
          video && fs.statSync(video).size && lib.detail(b.id).reservada,
          'No se pudo obtener el reel en producción.',
        )
        const timer = setTimeout(() => {
          try {
            quitarVideo(b.id)
          } catch {}
        }, 30 * 60000)
        videos.set(b.id, { tmp, timer, video, biblioteca: lib })
        return { ok: true, id: b.id, video, temporalMinutos: 30 }
      } catch (err) {
        lib.borrar(tmp)
        throw err
      } finally {
        consultando = false
      }
    }
    case 'finalizar': {
      const actual = lib.detail(b.id)
      check(
        lib.dir === b.dir && actual.reservada && !actual.tarea && !actual.archivada && !actual.propia,
        'La ficha no está en producción en esta biblioteca.',
      )
      const p = proyectos().find((x) => x.proyecto === b.proyecto)
      check(p?.ficha, 'Verificá el editable de HyperFrames y su ficha en Reels y versiones.')
      const { directorio } = accesoProyecto(p.proyecto)
      if (b.pedido) {
        const result=avanzar(lib,{id:b.id,pedido:b.pedido,tipo:b.tipoResultado,proyecto:p.proyecto,etapa:'Para revisar'})
        return {...result,directorio}
      }
      lib.estado(b.id, 'Utilizado', p.proyecto, actual.versionFicha, b.tipoResultado)
      quitarVideo(b.id)
      const finalizada = lib.detail(b.id)
      return {
        ok: true,
        id: b.id,
        estado: 'Utilizado',
        proyecto: p.proyecto,
        tipoResultado: finalizada.tipoResultado,
        historiaEnlazada: finalizada.historiaEnlazada,
        directorio,
        carpeta: ruta(lib.dir, finalizada.carpeta),
      }
    }
    case 'pares':
      return lib.pares(b.resueltos)
    case 'resolver':
      lib.resolver(b.a, b.b, b.decision)
      break
    case 'sincronizar':
      check(!lib.running, 'Esperá a que finalice la cola.')
      lib.sincronizar()
      check(!lib.errorCarpetas, lib.errorCarpetas)
      break
    case 'importar':
      return { total: lib.importar() }
    case 'limpiar':
      check(!consultando, 'Hay un video en descarga.')
      return { total: lib.limpiar(), limpiezaPendiente: lib.pendientesLimpieza }
    case 'sesion':
      check(!lib.running, 'Esperá a que termine la cola para gestionar la sesión.')
      return sesion(b.accion)
    case 'config':
      return {
        cuda,
        ajustes: lib.settings,
        espacio: lib.espacio(),
        acceso: acceso(),
        modelos: allFiles(modelos)
          .filter((f) => /\.(bin|traineddata)$/.test(f))
          .reduce((n, f) => n + fs.statSync(path.join(modelos, f)).size, 0),
      }
    case 'guardar': {
      check(!lib.running && !consultando, 'Esperá a que termine la cola para cambiar los ajustes.')
      const cfg = validar(b)
      if (cfg.carpeta.toLowerCase() !== lib.dir.toLowerCase()) {
        for (const id of videos.keys()) quitarVideo(id)
        const next = new Biblioteca(cfg)
        atomic(config, JSON.stringify(cfg))
        lib.db.close()
        lib = next
        miniaturas.clear()
        lib.importar()
      } else {
        atomic(config, JSON.stringify(cfg))
        lib.settings = cfg
      }
      break
    }
    case 'fuentes':
      for (const folder of fuentes().biblioteca ? ['Referencias'] : ['Reels', 'Notas', 'Referencias'])
        fs.mkdirSync(path.join(root(), folder), { recursive: true })
      abrir(root())
      break
    case 'carpeta': {
      const carpeta = b.id
        ? lib.carpetaFicha(b.id)
        : b.produccion ? path.join(lib.dir, 'Por utilizar') : lib.dir
      if (process.send)
        await solicitarEscritorio({ carpeta }, 'No se pudo abrir la carpeta en el Explorador de archivos.')
      else abrir(carpeta)
      break
    }
    case 'proyecto': {
      const p = lib.detail(b.id).proyecto
      check(p && proyectos().some((t) => t.proyecto === p), 'El proyecto ya no está disponible.')
      const { directorio, acceso } = accesoProyecto(p)
      if (b.carpeta) {
        abrir(acceso)
        break
      }
      const cli = path.join(app, 'node_modules', 'hyperframes', 'bin', 'hyperframes.mjs')
      check(fs.existsSync(cli), 'No se encontró HyperFrames. Podés abrir la carpeta del proyecto.')
      const { out, err } = await run(
        process.execPath,
        [cli, 'preview', '--background', '--no-open', '--no-proxy'],
        directorio,
        undefined,
        80000,
      )
      const link = (out + ' ' + err).match(
        /http:\/\/(?:localhost|127\.0\.0\.1):\d+(?:\/[^\s\x1b]*)?/,
      )?.[0]
      check(link, 'No se pudo abrir HyperFrames. Probá con la carpeta del proyecto.')
      abrir(link)
      return { link }
    }
    case 'cerrar':
      check(
        !lib.running && !consultando,
        'La cola sigue activa. Cancelá los elementos o esperá a que termine.',
      )
      for (const id of videos.keys()) quitarVideo(id)
      await sesion('cerrar')
      setTimeout(
        () =>
          server.close(() => {
            lib.db.close()
            process.exit()
          }),
        150,
      )
      break
    default:
      throw Error('Acción desconocida.')
  }
  return { ok: true }
}
const server = http.createServer(async (req, res) => {
  const send = (status, obj) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(obj))
  }
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
  )
  res.setHeader('Referrer-Policy', 'no-referrer')
  try {
    check(
      req.headers.host === host && (!req.headers.origin || req.headers.origin === url),
      'Origen inválido.',
    )
    const route = new URL(req.url, url).pathname
    if (req.method === 'GET') {
      if (route === '/salud') return send(200, { app: 'clipoteca', version: 1 })
      if (servirVideo(req,res,route,lib,videos)) return
      let file = files.get(route)
      const media = route.match(/^\/(imagen|miniatura|srt)\/([\w-]+)$/)
      if (media) {
        const r = lib.get(
          `SELECT json_extract(datos,'$.carpeta') carpeta, json_extract(datos,'$.mosaico.sha256') huella
           FROM refs WHERE id=? AND datos IS NOT NULL`,
          media[2],
        )
        if (r?.carpeta) file = ruta(lib.dir, r.carpeta, media[1] === 'srt' ? subtitulo : imagen)
        if (media[1] === 'miniatura' && file && fs.existsSync(file)) {
          const preview = await vistaPrevia(file, r.huella).catch(() => null)
          if (preview) {
            res.setHeader('Content-Type', MIME['.webp'])
            return res.end(preview)
          }
          // Si falla la reducción, seguir mostrando el mosaico original.
        }
      }
      const icon = route.match(/^\/icons\/([a-z0-9-]+)\.svg$/)
      if (icon) file = path.join(app, 'node_modules', 'lucide-static', 'icons', icon[1] + '.svg')
      if (!file || !fs.existsSync(file)) return send(404, { error: 'Archivo no encontrado.' })
      res.setHeader('Content-Type', MIME[path.extname(file)])
      fs.createReadStream(file)
        .on('error', () => res.destroy())
        .pipe(res)
      return
    }
    check(
      req.method === 'POST' &&
        route.startsWith('/api/') &&
        req.headers['content-type'] === 'application/json' &&
        req.headers['x-clipoteca'] === 'local',
      'Petición inválida.',
    )
    let body = ''
    req.setEncoding('utf8')
    for await (const part of req) {
      body += part
      check(body.length < 200000, 'El mensaje es demasiado largo.')
    }
    send(200, await api(route.slice(5), JSON.parse(body)))
  } catch (e) {
    send(400, { error: e.message })
  }
})
if (process.send) process.on('disconnect', () => process.exit(0))
server.on('error', async (e) => {
  if (e.code === 'EADDRINUSE') {
    try {
      const info = await (await fetch(url + '/salud', { signal: AbortSignal.timeout(4000) })).json()
      if (info.app === 'clipoteca') {
        if (process.send) throw Error('Ya hay un servicio en el puerto de Clipoteca.')
        if (!process.env.CLIPOTECA_NO_OPEN) abrir(url)
        return
      }
    } catch {}
  }
  console.error(e)
  process.exit(1)
})
server.listen(port, '127.0.0.1', () => {
  lib = new Biblioteca(settings)
  lib.importar()
  if (process.send) process.send({ url })
  else if (!process.env.CLIPOTECA_NO_OPEN) abrir(url)
})
