import { guardar, preparar, medir, ruta, imagen, subtitulo, borrarFicha, grupos, anteriores } from './carpetas.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { sha, atomic, check, mkdir, json, now, originales, enlaces } from './util.mjs'
import { comparar } from './similitud.mjs'
import { historicos, proyectos, historiasLocales } from './catalogo.mjs'
import { instalarProduccion, abandonar, colecciones } from './produccion.mjs'
import { buscar as buscarTexto, normalizar } from './busqueda.mjs'
import { Lote } from './lote.mjs'

// La posición cambia solo al encolar. El progreso, las ediciones y la recuperación la conservan.
const siguienteTurno = '(SELECT COALESCE(MAX(turno), 0) + 1 FROM refs)'

export const defaults = {
  carpeta: originales,
  ancho: 480,
  calidad: 68,
  maximo: 2560,
  idioma: 'es',
  gpu: false,
  ocr: 'spa',
  edge: false,
}
export const estados = ['Utilizado', 'Por utilizar', 'Referencia']
export const accionesEtiqueta = new Map([
  ['historia', 'historia'], ['quitarHistoria', 'historia'],
  ['reel', 'reel'], ['quitarReel', 'reel'],
  ['carrusel', 'carrusel'], ['quitarCarrusel', 'carrusel'],
])
const short = (r) => ({
  id: r.id,
  titulo: r.titulo,
  autor: r.autor,
  tipo: r.tipo,
  proyecto: r.proyecto,
  historia: !!r.historia,
  reel: !!r.reel,
  carrusel: !!r.carrusel,
  fecha: r.fecha,
  descarga: r.descarga,
  duracion: r.duracion,
  cantidad: r.cantidad,
  origen: r.origen,
  imagen: !!r.mosaico,
  bytes: r.mosaico?.bytes,
})
const vector = (r) => ({
  id: r.id,
  titulo: r.titulo,
  descripcion: r.descripcion || '',
  transcripcion: [r.transcripcion, r.guion].filter(Boolean).join(' '),
  ocr: r.placas.map((p) => p.ocr).join('\n'),
  huellas: r.huellas,
})
const parse = (s) => (s ? JSON.parse(s) : null)
const asJson = JSON.stringify
// La reserva de Astra sólo distingue quién está trabajando en una ficha.
const porEstado = { Referencia: 'referencias', 'Por utilizar': 'produccion', Utilizado: 'utilizados' }
export const contadores = () => ({
  referencias: 0,
  produccion: 0,
  proyectos: 0,
  utilizados: 0,
})
export const ubicacion = (row) => (row.propia && !row.archivada ? 'proyectos' : porEstado[row.estado])
const organizacion = (row) => ({ archivada: !!row.archivada, propia: !!row.propia })
// El catálogo también contiene material de origen guardado en Utilizados.
export const esProyecto = (row) => ubicacion(row) === 'proyectos'
function tipoPorNombre(proyecto) {
  if (proyecto.startsWith('Historia - ')) return 'historia'
  if (proyecto.startsWith('Carrusel - ')) return 'carrusel'
  return 'reel'
}
function enlacesFicha(row, datos, manuales, conHistoria) {
  // El tipo del post de origen no determina qué pieza se creó a partir de él.
  const post = !esProyecto(row)
  const resultado =
    post && row.estado === 'Utilizado' && datos.proyecto
      ? datos.tipoResultado ?? tipoPorNombre(datos.proyecto)
      : null
  const enlazado = (tipo) => post && (resultado === tipo || !!datos.resultados?.[tipo] || manuales.includes(tipo))
  return {
    reelEnlazado: enlazado('reel'),
    carruselEnlazado: enlazado('carrusel'),
    historiaEnlazada: conHistoria || enlazado('historia'),
  }
}
const filtrosEnlace = {
  alguno: (r, c, h) => r || c || h,
  reel: (r, c, h) => r && !c && !h,
  carrusel: (r, c, h) => !r && c && !h,
  historia: (r, c, h) => !r && !c && h,
  ambos: (r, c, h) => r && !c && h,
  'reel-carrusel': (r, c, h) => r && c && !h,
  'carrusel-historia': (r, c, h) => !r && c && h,
  todos: (r, c, h) => r && c && h,
}
const enMisProyectos = 'propia=1 AND archivada=0'
export const paresReferenciasSQL = `SELECT rowid AS orden, * FROM pares
  WHERE NOT EXISTS (SELECT 1 FROM refs WHERE id IN (pares.a, pares.b) AND ${enMisProyectos})`
const parVisible = 'a IN (SELECT id FROM refs WHERE archivada=0)'

export class Biblioteca {
  constructor(settings, loader) {
    this.settings = settings
    this.loader = loader
    this.dir = path.resolve(settings.carpeta)
    this.temp = path.join(this.dir, 'Temporales')
    this.img = path.join(this.dir, 'Mosaicos')
    this.txt = path.join(this.dir, 'Textos')
    mkdir(this.temp)
    for (const grupo of grupos) {
      const dir = path.join(this.dir, grupo)
      check(!fs.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink(), 'Carpeta no válida.')
      mkdir(dir)
    }
    this.db = new DatabaseSync(path.join(this.dir, 'Biblioteca.sqlite'))
    this.db.exec(
      'PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=4000; PRAGMA foreign_keys=ON;',
    )
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS refs(id TEXT PRIMARY KEY,archivo TEXT UNIQUE COLLATE NOCASE, entrada TEXT NOT NULL,estado TEXT NOT NULL,paso TEXT,progreso INTEGER,datos TEXT,creada TEXT,actualizada TEXT,pendiente INTEGER DEFAULT 0);' +
        'CREATE TABLE IF NOT EXISTS pares(a TEXT REFERENCES refs(id),b TEXT REFERENCES refs(id),detalle TEXT,decision TEXT,PRIMARY KEY(a,b));CREATE INDEX IF NOT EXISTS inverso ON pares(b);CREATE INDEX IF NOT EXISTS cola ON refs(estado);' +
        'CREATE TABLE IF NOT EXISTS eventos(id TEXT,fecha TEXT,detalle TEXT);' +
        'CREATE TABLE IF NOT EXISTS historias(proyecto TEXT PRIMARY KEY, historia TEXT NOT NULL, editable TEXT, video TEXT, reel TEXT, CHECK(editable IS NOT NULL OR video IS NOT NULL));',
    )
    // La carpeta y el archivo son independientes del estado de producción.
    this.transaction(() => {
      // SQLite requiere reconstruir la tabla para ampliar el CHECK de tipos.
      const enlaces = this.get("SELECT sql FROM sqlite_master WHERE type='table' AND name='enlaces_post'")
      const migrarEnlaces = enlaces && !enlaces.sql.includes("'carrusel'")
      if (migrarEnlaces) this.db.exec('ALTER TABLE enlaces_post RENAME TO enlaces_post_anterior')
      this.db.exec(`CREATE TABLE IF NOT EXISTS enlaces_post(
        post TEXT NOT NULL REFERENCES refs(id) ON DELETE CASCADE,
        tipo TEXT NOT NULL CHECK(tipo IN ('reel','historia','carrusel')),
        ruta TEXT NOT NULL, PRIMARY KEY(post,tipo)
      )`)
      if (migrarEnlaces)
        this.db.exec(`INSERT INTO enlaces_post(post,tipo,ruta) SELECT post,tipo,ruta FROM enlaces_post_anterior;
          DROP TABLE enlaces_post_anterior;`)
      instalarProduccion(this.db)
      const columns = this.all('PRAGMA table_info(refs)').map((c) => c.name)
      if (!columns.includes('turno')) {
        this.db.exec(`ALTER TABLE refs ADD COLUMN turno INTEGER;
          UPDATE refs SET turno=rowid;
          CREATE INDEX orden_cola ON refs(turno);`)
      }
      if (!columns.includes('archivada'))
        this.db.exec('ALTER TABLE refs ADD COLUMN archivada INTEGER NOT NULL DEFAULT 0')
      if (!columns.includes('propia')) {
        this.db.exec('ALTER TABLE refs ADD COLUMN propia INTEGER NOT NULL DEFAULT 0')
        this.run("UPDATE refs SET propia=1 WHERE json_extract(entrada,'$.origen')='Catálogo'")
      }
      // Mantener las decisiones si una ficha vuelve a salir de Mis proyectos.
      if (!this.get("SELECT 1 FROM sqlite_master WHERE type='view' AND name='pares_referencias'")) {
        this.db.exec('CREATE VIEW pares_referencias AS ' + paresReferenciasSQL)
        // Las fichas de versiones anteriores todavía incluyen esas coincidencias.
        for (const { a, b } of this.all('SELECT a,b FROM pares EXCEPT SELECT a,b FROM pares_referencias'))
          this.run('UPDATE refs SET pendiente=1 WHERE id IN (?,?)', a, b)
      }
      // El trabajo de descarga y la reserva de Astra son independientes del uso de la ficha.
      if (!columns.includes('tarea')) {
        this.db.exec(`ALTER TABLE refs ADD COLUMN tarea TEXT;
          ALTER TABLE refs ADD COLUMN reservada INTEGER NOT NULL DEFAULT 0;
          CREATE INDEX tareas ON refs(tarea);
          UPDATE refs SET
            tarea=CASE WHEN estado IN ('Pendiente','Procesando','Error') THEN estado END,
            reservada=(estado='En producción'),
            estado=CASE
              WHEN estado IN ('Utilizada','Utilizado') OR json_extract(datos,'$.proyecto') IS NOT NULL THEN 'Utilizado'
              WHEN estado IN ('Descartada','Referencia') THEN 'Referencia'
              ELSE 'Por utilizar' END,
            pendiente=(datos IS NOT NULL);`)
      }
      this.db.exec(
        'CREATE TABLE IF NOT EXISTS exclusiones(id TEXT PRIMARY KEY); CREATE TABLE IF NOT EXISTS purgas(archivo TEXT PRIMARY KEY COLLATE NOCASE, webp INTEGER NOT NULL, srt INTEGER NOT NULL)',
      )
      if (!this.all('PRAGMA table_info(purgas)').some((c) => c.name === 'carpeta'))
        this.db.exec('ALTER TABLE purgas ADD COLUMN carpeta TEXT')
      this.run(
        "UPDATE refs SET pendiente=1 WHERE datos IS NOT NULL AND json_extract(datos,'$.carpeta') IS NULL",
      )
      // Reutilizar la sincronización recuperable de carpetas sin tocar el estado ni el proyecto.
      for (const grupo of anteriores)
        this.run("UPDATE refs SET pendiente=1 WHERE json_extract(datos,'$.carpeta') GLOB ?", grupo + '/*')
    })
    this.run(
      "UPDATE refs SET tarea='Pendiente',paso='Recuperada tras interrupción',progreso=0 WHERE tarea='Procesando'",
    )
    this.run(
      "UPDATE refs SET paso='Instagram limitó el acceso. Verificá el enlace o iniciá sesión en Edge desde Configuración.' WHERE tarea='Error' AND paso LIKE '%cookies-from-browser%'",
    )
    this.limpiar()
    this.sincronizar()
  }
  sincronizar() {
    const errores = []
    this.actualizarHistorias()
    for (const r of this.all('SELECT id FROM refs WHERE pendiente=1 AND datos IS NOT NULL')) {
      try {
        this.exportar(r.id)
      } catch (e) {
        errores.push(r.id + ' · ' + e.message)
      }
    }
    // Admitir el traslado manual de la carpeta completa entre estas dos bandejas.
    for (const row of this.all(
      "SELECT id,reservada,json_extract(datos,'$.carpeta') carpeta FROM refs WHERE estado='Por utilizar' AND datos IS NOT NULL AND archivada=0 AND propia=0 AND tarea IS NULL AND pendiente=0",
    )) {
      try {
        if (fs.existsSync(ruta(this.dir, row.carpeta))) continue
        const destino =
          (row.reservada ? 'Por utilizar' : 'En producción') + '/' + row.carpeta.split('/')[1]
        const actual = this.detail(row.id)
        const f = ruta(this.dir, destino, 'Ficha.json')
        check(fs.existsSync(f), 'Falta la carpeta ' + row.carpeta)
        const traslado = json(f)
        check(
          traslado.id === row.id &&
            traslado.archivo === actual.archivo &&
            traslado.huellaTextual === actual.huellaTextual,
          'La ficha trasladada es diferente.',
        )
        if (actual.mosaico)
          check(
            sha(fs.readFileSync(ruta(this.dir, destino, imagen))) === actual.mosaico.sha256,
            'Mosaico incompleto.',
          )
        if (actual.srt) check(fs.existsSync(ruta(this.dir, destino, subtitulo)), 'Faltan los subtítulos.')
        this.organizar(row.reservada ? 'liberar' : 'producir', [actual])
      } catch (e) {
        errores.push(row.id + ' · ' + e.message)
      }
    }
    this.errorCarpetas = errores.length ? 'Revisá las carpetas pendientes. ' + errores[0] : null
    for (const dir of [this.img, this.txt, ...anteriores.map((g) => path.join(this.dir, g))]) {
      const st = fs.lstatSync(dir, { throwIfNoEntry: false })
      if (st?.isDirectory() && !st.isSymbolicLink() && !fs.readdirSync(dir).length) {
        try {
          fs.rmdirSync(dir)
        } catch {}
      }
    }
    return errores.length
  }
  run(q, ...p) {
    return this.db.prepare(q).run(...p)
  }
  all(q, ...p) {
    return this.db.prepare(q).all(...p)
  }
  get(q, ...p) {
    return this.db.prepare(q).get(...p)
  }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const x = fn()
      this.db.exec('COMMIT')
      return x
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  limpiar() {
    let n = this.vaciarPurgas()
    for (const item of fs.readdirSync(this.temp, { withFileTypes: true })) {
      const dir = path.resolve(this.temp, item.name)
      if (
        dir === this.activo?.dir ||
        path.dirname(dir) !== this.temp ||
        !item.isDirectory() ||
        item.isSymbolicLink() ||
        !/^clipoteca-[a-f0-9-]{36}$/.test(item.name)
      )
        continue
      if (fs.existsSync(path.join(dir, '.clipoteca'))) {
        this.borrar(dir)
        n++
      }
    }
    return n
  }
  borrar(dir) {
    check(
      path.dirname(dir) === this.temp &&
        /^clipoteca-[a-f0-9-]{36}$/.test(path.basename(dir)) &&
        !fs.lstatSync(dir).isSymbolicLink(),
      'Directorio temporal inválido.',
    )
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 })
  }
  add(ref) {
    check(/^[\w-]{3,64}$/.test(ref.id), 'Identificador inválido.')
    let stem = ref.id
    if (
      /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(stem) ||
      this.get('SELECT id FROM refs WHERE archivo=?', stem) ||
      this.get('SELECT 1 FROM purgas WHERE archivo=?', stem) ||
      fs.existsSync(path.join(this.img, stem + '.webp')) ||
      fs.existsSync(path.join(this.txt, stem + '.json')) ||
      fs.existsSync(path.join(this.txt, stem + '.srt'))
    )
      stem += '-' + randomUUID().slice(0, 8)
    return this.run(
      `INSERT OR IGNORE INTO refs(id,archivo,entrada,estado,tarea,progreso,paso,creada,actualizada,propia,turno)
       VALUES(?,?,?,'Por utilizar','Pendiente',0,'En cola',?,?,?,${siguienteTurno})`,
      ref.id,
      stem,
      asJson(ref),
      now(),
      now(),
      Number(ref.origen === 'Catálogo'),
    ).changes
  }
  links(texto, guardar = false) {
    const { links, repetidos, orden } = enlaces(texto)
    check(links.length <= 500, 'Procesá hasta 500 enlaces por lote.')
    const items = links.map((r) => {
      const row = this.get('SELECT tarea,estado,archivada,propia FROM refs WHERE id=?', r.id)
      if (!row && guardar) this.add(r)
      return {
        ...r,
        existente: row?.tarea || row?.estado,
        carpeta: row && !row.tarea ? ubicacion(row) : null,
      }
    })
    if (guardar) this.start()
    return { items, repetidos, orden, total: orden.length }
  }
  importar(fuentes = historicos()) {
    if (fuentes.some((ref) => ref.proyecto?.startsWith('Historia - '))) this.actualizarHistorias()
    let total = 0
    for (const ref of fuentes) {
      const row = this.get('SELECT entrada,tarea FROM refs WHERE id=?', ref.id)
      if (!row) {
        if (this.get('SELECT 1 FROM exclusiones WHERE id=?', ref.id)) continue
        total += this.add(ref)
        continue
      }
      if (ref.firma && ref.firma !== parse(row.entrada).firma && row.tarea !== 'Procesando') {
        this.run(
          `UPDATE refs SET entrada=?,tarea='Pendiente',paso='Actualizando catálogo',progreso=0,turno=${siguienteTurno} WHERE id=?`,
          asJson(ref),
          ref.id,
        )
        total++
      }
    }
    this.start()
    return total
  }
  queue(ids) {
    const columnas = `r.id, COALESCE(r.tarea,r.estado) estado, r.paso, r.progreso, r.actualizada,
      json_extract(r.entrada,'$.url') url,
      json_extract(r.entrada,'$.titulo') titulo,
      json_extract(r.datos,'$.tipo') tipo,
      json_extract(r.datos,'$.cantidad') cantidad,
      length(json_extract(r.datos,'$.transcripcion'))>0 transcrita`
    // Una consulta por los códigos pegados conserva el orden aunque la cola general esté llena.
    if (ids) {
      check(
        Array.isArray(ids) &&
          ids.length <= 500 &&
          ids.every((id) => typeof id === 'string' && /^[\w-]{3,64}$/.test(id)),
        'Lote inválido.',
      )
      return this.all(
        `SELECT ${columnas} FROM json_each(?) l JOIN refs r ON r.id=l.value
        WHERE r.archivada=0 AND r.propia=0 ORDER BY l.key`,
        asJson(ids),
      )
    }
    // Conservar el historial limitado sin ocultar trabajos activos si hay más de 500 envíos.
    return this.all(`SELECT ${columnas} FROM refs r
      WHERE r.tarea IN ('Pendiente','Procesando') OR r.rowid IN (
        SELECT rowid FROM refs
        WHERE tarea IS NOT NULL OR (archivada=0 AND propia=0 AND json_extract(entrada,'$.origen') IN ('Instagram','TikTok'))
        ORDER BY turno DESC LIMIT 500
      )
      ORDER BY r.turno DESC`)
  }
  cancelar(id) {
    if (this.activo?.id === id) this.activo.controller.abort()
    else
      check(
        this.run(
          "UPDATE refs SET tarea='Error',paso='Cancelada',actualizada=? WHERE id=? AND tarea='Pendiente'",
          now(),
          id,
        ).changes,
        'La publicación ya terminó.',
      )
  }
  retirar(id) {
    check(
      this.run(
        "DELETE FROM refs WHERE id=? AND tarea='Error' AND datos IS NULL AND json_extract(entrada,'$.origen') IN ('Instagram','TikTok')",
        id,
      ).changes,
      'Solo se puede retirar una descarga fallida que no tenga material guardado.',
    )
  }
  retry(id) {
    check(
      this.run(
        `UPDATE refs SET tarea='Pendiente',paso='En cola',progreso=0,actualizada=?,turno=${siguienteTurno} WHERE id=? AND tarea='Error'`,
        now(),
        id,
      ).changes,
      'No hay un error pendiente.',
    )
    this.start()
  }
  start() {
    if (!this.running) {
      this.fallo = null
      if (!this.get("SELECT 1 FROM refs WHERE tarea='Pendiente'")) return
      this.running = this.drain()
        .catch((e) => {
          console.error(e)
          this.fallo = e.message
        })
        .finally(() => {
          this.running = null
        })
    }
    return this.running
  }
  async drain() {
    do {
      const lote = new Lote()
      try {
        let row
        while ((row = this.get("SELECT * FROM refs WHERE tarea='Pendiente' ORDER BY turno ASC LIMIT 1")))
          await this.work(row, lote)
      } finally {
        await lote.cerrar()
      }
    } while (this.get("SELECT 1 FROM refs WHERE tarea='Pendiente'"))
  }
  compararFuentes(row, datos) {
    if (esProyecto(row)) return []
    // Filtrar antes de calcular la frecuencia de las palabras en la biblioteca.
    const indice = this.db.prepare(
      `SELECT datos FROM refs WHERE datos IS NOT NULL AND id<>? AND NOT (${enMisProyectos})`,
    )
    const anteriores = []
    for (const r of indice.iterate(datos.id)) {
      const previo = parse(r.datos)
      if (datos.origen !== 'Catálogo' || previo.origen !== 'Catálogo') anteriores.push(vector(previo))
    }
    return comparar(vector(datos), anteriores)
  }
  guardarPares(datos, similares, afectados) {
    const { id } = datos
    for (const x of similares) {
      const [a, b] = datos.origen === 'Catálogo' ? [x.id, id] : [id, x.id]
      if (this.get('SELECT 1 FROM pares WHERE a=? AND b=?', b, a)) continue
      this.run(
        'INSERT INTO pares VALUES(?,?,?,NULL) ON CONFLICT(a,b) DO UPDATE SET detalle=excluded.detalle',
        a,
        b,
        asJson({ ...x, comparado: id }),
      )
      afectados.add(x.id)
    }
  }
  async work(row, lote) {
    const { id, archivo } = row,
      controller = new AbortController(),
      { signal } = controller
    const dir = path.join(this.temp, 'clipoteca-' + randomUUID())
    this.activo = { id, controller, dir }
    const progress = (n, msg) =>
      this.run(
        "UPDATE refs SET tarea='Procesando',progreso=?,paso=?,actualizada=? WHERE id=?",
        n,
        msg,
        now(),
        id,
      )
    try {
      progress(1, 'Preparando archivos')
      mkdir(dir)
      fs.writeFileSync(path.join(dir, '.clipoteca'), '1')
      const { datos, webp, srt } = await lote.procesar(
        parse(row.entrada),
        dir,
        this.settings,
        signal,
        progress,
        this.loader,
      )
      signal.throwIfAborted()
      progress(97, esProyecto(row) ? 'Guardando proyecto' : 'Comparando con la biblioteca')
      const estado = datos.proyecto ? 'Utilizado' : row.estado
      const previa = parse(row.datos)
      if (estado==='Utilizado' && previa?.proyecto && !datos.proyecto) {
        datos.proyecto=previa.proyecto
        datos.tipoResultado=previa.tipoResultado
        datos.resultados=previa.resultados
      }
      for (const etiqueta of ['historia', 'reel', 'carrusel']) {
        if (previa?.[etiqueta]) datos[etiqueta] = true
      }
      datos.carpeta = preparar(this.dir, {
        ...datos,
        archivo,
        estado,
        archivada: row.archivada,
        propia: row.propia,
        reservada: row.reservada,
        carpeta: previa?.carpeta,
      })
      if (webp) {
        const file = ruta(this.dir, datos.carpeta, imagen)
        mkdir(path.dirname(file))
        atomic(file, webp)
        check(sha(fs.readFileSync(file)) === datos.mosaico.sha256, 'Error al verificar el mosaico.')
        datos.mosaico.archivo = datos.carpeta + '/' + imagen
      }
      if (srt !== null) {
        const file = ruta(this.dir, datos.carpeta, subtitulo)
        mkdir(path.dirname(file))
        atomic(file, srt)
        check(fs.readFileSync(file, 'utf8') === srt, 'Error al verificar los subtítulos.')
        datos.srt = datos.carpeta + '/' + subtitulo
      }
      // Leer el índice después del último await evita volver a vincular una ficha recién eliminada.
      const similares = this.compararFuentes(row, datos)
      const afectados = new Set([id])
      this.transaction(() => {
        this.run(
          "UPDATE refs SET datos=?,estado=?,tarea=NULL,paso='Lista',progreso=100,pendiente=1,actualizada=? WHERE id=?",
          asJson(datos),
          estado,
          now(),
          id,
        )
        if (datos.proyecto) this.vincularHistoria(datos.proyecto, afectados)
        this.guardarPares(datos, similares, afectados)
        for (const key of afectados) this.run('UPDATE refs SET pendiente=1 WHERE id=?', key)
      })
      for (const key of afectados) this.exportar(key)
      check(
        json(ruta(this.dir, datos.carpeta, 'Ficha.json')).huellaTextual === datos.huellaTextual,
        'Error al verificar los textos.',
      )
    } catch (e) {
      const detalle = String(e.message || e)
        .replace(/https?:\/\/\S+/g, '[enlace]')
        .slice(0, 700)
      const motivo = signal.aborted
        ? 'Cancelada'
        : /cookies-from-browser|login required|authentication|rate.limit/i.test(detalle)
          ? 'Instagram limitó el acceso. Verificá el enlace o iniciá sesión en Edge desde Configuración.'
          : detalle
      this.run("UPDATE refs SET tarea='Error',paso=?,actualizada=? WHERE id=?", motivo, now(), id)
      this.run('INSERT INTO eventos VALUES(?,?,?)', id, now(), signal.aborted ? motivo : detalle)
      console.error(id, motivo)
    } finally {
      try {
        if (fs.existsSync(dir)) this.borrar(dir)
      } catch (e) {
        this.run('INSERT INTO eventos VALUES(?,?,?)', id, now(), 'Limpieza pendiente · ' + e.message)
      }
      this.activo = null
    }
  }
  // Las ubicaciones quedan en SQLite. Las fichas sólo comparten la marca y el vínculo.
  registrarHistoria(vinculo) {
    const { proyecto, historia, editable, video, reel } = vinculo
    const previo = this.get('SELECT * FROM historias WHERE proyecto=?', proyecto)
    if (previo && previo.editable === editable && previo.video === video && previo.reel === reel)
      return false
    this.run(
      `INSERT INTO historias(proyecto,historia,editable,video,reel) VALUES(?,?,?,?,?)
       ON CONFLICT(proyecto) DO UPDATE SET editable=excluded.editable,video=excluded.video,reel=excluded.reel`,
      proyecto,
      historia,
      editable,
      video,
      reel,
    )
    return !previo
  }
  vincularHistoria(proyecto, afectados) {
    const [vinculo] = historiasLocales([proyecto])
    const nueva = vinculo && this.registrarHistoria(vinculo)
    this.sincronizarHistoria(proyecto, afectados, nueva ? true : undefined, nueva)
  }
  actualizarHistorias() {
    const nombres = this.all(
      "SELECT DISTINCT json_extract(datos,'$.proyecto') proyecto FROM refs WHERE estado='Utilizado' AND datos IS NOT NULL",
    ).map((r) => r.proyecto)
    if (!nombres.length) return
    const vinculos = historiasLocales(nombres)
    if (!vinculos.length) return
    const afectados = new Set()
    this.transaction(() => {
      for (const vinculo of vinculos) {
        if (this.registrarHistoria(vinculo))
          this.sincronizarHistoria(vinculo.proyecto, afectados, true, true)
      }
      for (const id of afectados) this.run('UPDATE refs SET pendiente=1 WHERE id=?', id)
    })
    // sincronizar() reintenta los archivos pendientes si están en uso.
    for (const id of afectados) {
      try {
        this.exportar(id)
      } catch {
        this.errorCarpetas = 'No se pudo actualizar una ficha de Historia. Usá Sincronizar carpetas.'
      }
    }
  }
  sincronizarHistoria(proyecto, afectados, valor, nuevoEnlace = false) {
    const fichas = this.all(
      "SELECT id,datos FROM refs WHERE json_extract(datos,'$.proyecto')=?",
      proyecto,
    ).map(({ id, datos }) => ({ id, datos: parse(datos) }))
    // Al vincular una ficha, conservar la marca de cualquiera de las dos partes.
    const historia = valor ?? fichas.some((f) => f.datos.historia)
    for (const { id, datos } of fichas) {
      // Actualizar Ficha.json también cuando ya tenía la marca manual.
      if (nuevoEnlace) afectados.add(id)
      if (!!datos.historia === historia) continue
      datos.historia = historia
      this.run('UPDATE refs SET datos=? WHERE id=?', asJson(datos), id)
      afectados.add(id)
    }
  }
  versionFicha(row, datos = parse(row.datos)) {
    // No aceptar una selección de otra biblioteca, ni una ficha que haya cambiado en otra pestaña.
    return sha(
      asJson([
        this.dir,
        row.id,
        row.creada,
        row.actualizada,
        row.estado,
        row.tarea,
        row.reservada,
        !!datos?.historia,
        !!datos?.reel,
        !!datos?.carrusel,
        datos?.proyecto,
        datos?.tipoResultado,
        row.archivada,
        row.propia,
      ]),
    )
  }
  archivosGenerados({ archivo, webp, srt }) {
    check(/^[\w-]{3,80}$/.test(archivo), 'Nombre de archivo inválido.')
    const files = [path.join(this.txt, archivo + '.json')]
    if (webp) files.push(path.join(this.img, archivo + '.webp'))
    if (srt) files.push(path.join(this.txt, archivo + '.srt'))
    for (const file of files) {
      const stat = fs.lstatSync(file, { throwIfNoEntry: false })
      check(
        !fs.lstatSync(path.dirname(file), { throwIfNoEntry: false })?.isSymbolicLink() &&
          (!stat || stat.isFile()),
        'La ruta no pertenece a un archivo generado por la biblioteca.',
      )
    }
    return files
  }
  vaciarPurgas() {
    // Una interrupción entre el COMMIT y la limpieza se recupera al abrir la biblioteca.
    let limpiadas = 0
    this.pendientesLimpieza = 0
    for (const row of this.all('SELECT * FROM purgas')) {
      try {
        check(!this.get('SELECT 1 FROM refs WHERE archivo=?', row.archivo), 'El archivo está en uso.')
        if (row.carpeta) borrarFicha(this.dir, row.carpeta, row.archivo)
        else for (const file of this.archivosGenerados(row)) fs.rmSync(file, { force: true })
        this.run('DELETE FROM purgas WHERE archivo=?', row.archivo)
        limpiadas++
      } catch {
        this.pendientesLimpieza++
      }
    }
    return limpiadas
  }
  organizar(accion, fichas, confirmar = false, cambio = {}) {
    check(
      [
        'estado',
        'archivar',
        ...accionesEtiqueta.keys(),
        'utilizados',
        'restaurar',
        'proyectos',
        'referencias',
        'eliminar',
        'producir',
        'liberar',
      ].includes(accion),
      'Acción desconocida.',
    )
    const eliminar = accion === 'eliminar'
    check(!eliminar || confirmar === true, 'Confirmá la eliminación.')
    check(
      Array.isArray(fichas) && fichas.length > 0 && fichas.length <= 500,
      'Seleccioná de 1 a 500 elementos.',
    )
    const ids = new Set(fichas.map((f) => f.id))
    check(ids.size === fichas.length, 'La selección contiene fichas repetidas.')
    if (accion === 'estado') {
      check(estados.includes(cambio.estado), 'Estado inválido.')
      if (cambio.tipoResultado !== undefined && !cambio.terminar)
        check(
          cambio.estado === 'Utilizado' && ['reel', 'carrusel'].includes(cambio.tipoResultado),
          'Indicá reel o carrusel como tipo de resultado.',
        )
      if (cambio.estado === 'Utilizado')
        check(
          proyectos().some((r) => r.proyecto === cambio.proyecto),
          'Seleccioná el proyecto asociado.',
        )
    }
    const afectados = new Set()
    const etiqueta = accionesEtiqueta.get(accion)
    if (etiqueta) check(ids.size === 1, 'Elegí una ficha para cambiar la etiqueta.')
    this.transaction(() => {
      for (const { id, versionFicha } of fichas) {
        const row = this.get('SELECT * FROM refs WHERE id=?', id)
        check(
          row?.datos && this.versionFicha(row) === versionFicha,
          'La selección cambió. Volvé a elegir las fichas.',
        )
        check(
          !['Pendiente', 'Procesando'].includes(row.tarea),
          'Esperá a que termine el procesamiento de esta ficha.',
        )
        const datos = parse(row.datos)
        check(
          !row.pendiente,
          'Hay archivos pendientes de sincronización. Revisá la carpeta y reintentá desde Configuración.',
        )
        if (etiqueta) {
          const agregar = accion === etiqueta
          check(!agregar || ubicacion(row) !== 'referencias', 'Elegí una ficha en producción o utilizada.')
          if (etiqueta === 'historia' && datos.proyecto)
            this.sincronizarHistoria(datos.proyecto, afectados, agregar)
          else {
            datos[etiqueta] = agregar
            this.run('UPDATE refs SET datos=? WHERE id=?', asJson(datos), id)
            afectados.add(id)
          }
          continue
        }
        const activa = () => this.get('SELECT 1 FROM piezas WHERE post=? AND activa=1', id)
        if (row.reservada && !eliminar && accion !== 'liberar' && !cambio.terminar)
          check(!activa(), 'Esta ficha tiene un pedido activo. Revisá las piezas en En producción.')
        if (accion === 'producir' || accion === 'liberar') {
          check(
            !row.archivada &&
              !row.propia &&
              !row.tarea &&
              row.estado === 'Por utilizar' &&
              !datos.proyecto &&
              !!row.reservada === (accion === 'liberar' || cambio.adoptar === true),
            'La selección cambió o incluye fichas que no están para utilizar.',
          )
          if (accion === 'producir')
            check(
              !this.get(
                "SELECT 1 FROM pares_referencias WHERE a=? AND (decision IS NULL OR decision='Repetida')",
                id,
              ),
              'Revisá primero los duplicados de ' + datos.titulo,
            )
          if (accion === 'liberar' && !cambio.terminar) abandonar(this,id)
          this.run('UPDATE refs SET reservada=? WHERE id=?', Number(accion === 'producir'), id)
          afectados.add(id)
          continue
        }
        for (const par of this.all('SELECT a,b FROM pares WHERE a=? OR b=?', id, id)) {
          const otro = id === par.a ? par.b : par.a
          if (!ids.has(otro)) afectados.add(otro)
        }
        if (eliminar) {
          const webp = Number(!!datos.mosaico),
            srt = Number(!!datos.srt)
          check(
            datos.carpeta && fs.existsSync(ruta(this.dir, datos.carpeta, 'Ficha.json')),
            'No está la carpeta original. Usá Sincronizar carpetas antes de eliminar.',
          )
          this.run(
            'INSERT INTO purgas(archivo,webp,srt,carpeta) VALUES(?,?,?,?)',
            row.archivo,
            webp,
            srt,
            datos.carpeta,
          )
          if (!['Instagram', 'TikTok'].includes(datos.origen))
            this.run('INSERT OR IGNORE INTO exclusiones(id) VALUES(?)', id)
          this.run('DELETE FROM pares WHERE a=? OR b=?', id, id)
          this.run('DELETE FROM eventos WHERE id=?', id)
          this.run('DELETE FROM refs WHERE id=?', id)
        } else {
          if (accion === 'estado') {
            check(datos.origen !== 'Catálogo' && !row.tarea, 'No se puede modificar este registro.')
            check(
              datos.carpeta && fs.existsSync(ruta(this.dir, datos.carpeta, 'Ficha.json')),
              'Usá Sincronizar carpetas antes de cambiar el estado.',
            )
            if (cambio.resultados) datos.resultados = cambio.resultados
            else if (cambio.estado !== 'Utilizado' || datos.proyecto !== cambio.proyecto) delete datos.resultados
            if (cambio.estado === 'Utilizado') {
              const previo = datos.proyecto === cambio.proyecto ? datos.tipoResultado : undefined
              datos.tipoResultado = cambio.tipoResultado ?? previo ?? tipoPorNombre(cambio.proyecto)
              datos.proyecto = cambio.proyecto
            } else {
              datos.proyecto = null
              delete datos.tipoResultado
            }
            this.run(
              "UPDATE refs SET datos=?,estado=?,paso='Lista',propia=?,archivada=0,reservada=0 WHERE id=?",
              asJson(datos),
              cambio.estado,
              Number(row.propia && !row.archivada && row.estado === cambio.estado),
              id,
            )
          } else if (['archivar', 'restaurar', 'utilizados'].includes(accion)) {
            // Los proyectos del catálogo ya tienen uso y proyecto. Sólo se cambia su ubicación.
            if (accion === 'utilizados')
              check(
                row.propia && row.estado === 'Utilizado' && datos.proyecto,
                'Se requiere un proyecto utilizado.',
              )
            this.run(
              'UPDATE refs SET archivada=?,reservada=0 WHERE id=?',
              Number(accion !== 'restaurar'),
              id,
            )
          } else {
            check(
              !row.archivada && datos.origen !== 'Catálogo',
              'Los proyectos del catálogo permanecen en Mis proyectos.',
            )
            this.run(
              'UPDATE refs SET propia=?,reservada=0 WHERE id=?',
              Number(accion === 'proyectos'),
              id,
            )
          }
          // Puede haber publicaciones nuevas desde que la ficha pasó a Mis proyectos.
          if (esProyecto(row)) {
            const actual = this.get('SELECT propia,archivada FROM refs WHERE id=?', id)
            this.guardarPares(datos, this.compararFuentes(actual, datos), afectados)
          }
          afectados.add(id)
        }
      }
      cambio.guardarPedido?.()
      cambio.terminar?.()
      if (accion === 'estado' && cambio.estado === 'Utilizado')
        this.vincularHistoria(cambio.proyecto, afectados)
      for (const key of afectados) this.run('UPDATE refs SET pendiente=1 WHERE id=?', key)
    })
    if (eliminar) this.vaciarPurgas()
    const errores = []
    for (const key of afectados) {
      try {
        this.exportar(key)
      } catch (e) {
        errores.push(e.message)
      }
    }
    check(
      !errores.length,
      'Cambios guardados. Cerrá los archivos en uso y usá Sincronizar carpetas. ' + errores[0],
    )
    return { total: ids.size, limpiezaPendiente: this.pendientesLimpieza }
  }
  verificarEnlace({ id, versionFicha, tipo, clase }) {
    check(['reel', 'historia', 'carrusel'].includes(tipo), 'Tipo de enlace inválido.')
    check(['archivo', 'carpeta'].includes(clase), 'Elegí archivo o carpeta.')
    const row = this.get('SELECT * FROM refs WHERE id=?', id)
    check(row?.datos && this.versionFicha(row) === versionFicha, 'La ficha cambió. Volvé a elegirla.')
    check(!esProyecto(row), 'Elegí un post para enlazar.')
    check(!['Pendiente', 'Procesando'].includes(row.tarea), 'Esperá a que termine el procesamiento.')
    check(!row.pendiente, 'Usá Sincronizar carpetas antes de enlazar.')
  }
  enlazar(solicitud, destino) {
    const { id, tipo, clase } = solicitud
    check(typeof destino === 'string' && path.isAbsolute(destino), 'Ubicación inválida.')
    let stat
    try {
      stat = fs.statSync(destino)
    } catch {
      throw Error('No se puede acceder a la ubicación seleccionada.')
    }
    check(
      clase === 'archivo' ? stat.isFile() : stat.isDirectory(),
      'La ubicación no corresponde al tipo seleccionado.',
    )
    this.transaction(() => {
      // La ficha puede cambiar mientras el explorador está abierto.
      this.verificarEnlace(solicitud)
      this.run(
        `INSERT INTO enlaces_post(post,tipo,ruta) VALUES(?,?,?)
         ON CONFLICT(post,tipo) DO UPDATE SET ruta=excluded.ruta`,
        id, tipo, path.normalize(destino),
      )
      this.run('UPDATE refs SET actualizada=?,pendiente=1 WHERE id=?', now(), id)
    })
    try {
      this.exportar(id)
    } catch {
      throw Error('Enlace guardado. Usá Sincronizar carpetas para actualizar la ficha.')
    }
  }
  detail(id) {
    const r = this.get('SELECT * FROM refs WHERE id=?', id)
    check(r?.datos, 'La referencia todavía no está lista.')
    const datos = parse(r.datos)
    const similares = this.all('SELECT * FROM pares_referencias WHERE a=? OR b=?', id, id).map(
      (p) => {
        const other = p.a === id ? p.b : p.a
        const t = this.get('SELECT datos,estado,propia,archivada FROM refs WHERE id=?', other)
        return {
          ...parse(p.detalle),
          ...short(parse(t.datos)),
          ...organizacion(t),
          estado: t.estado,
          a: p.a,
          b: p.b,
          decision: p.decision,
        }
      },
    )
    return {
      ...datos,
      ...enlacesFicha(
        r,
        datos,
        this.all('SELECT tipo FROM enlaces_post WHERE post=?', id).map((e) => e.tipo),
        !!datos.proyecto && !!this.get('SELECT 1 FROM historias WHERE proyecto=?', datos.proyecto),
      ),
      ...organizacion(r),
      estado: r.estado,
      tarea: r.tarea,
      reservada: !!r.reservada,
      archivo: r.archivo,
      similares,
      versionFicha: this.versionFicha(r),
    }
  }
  carpetaFicha(id) {
    const { carpeta } = this.detail(id)
    check(carpeta, 'La ficha aún no tiene carpeta. Usá Sincronizar carpetas.')
    const destino = ruta(this.dir, carpeta)
    check(
      fs.lstatSync(destino, { throwIfNoEntry: false })?.isDirectory(),
      'No se encontró la carpeta de la ficha. Si la moviste, devolvela a su ubicación.',
    )
    return destino
  }
  exportar(id) {
    const r = this.detail(id)
    const viejos = guardar(this.dir, r)
    const datos = parse(this.get('SELECT datos FROM refs WHERE id=?', id).datos)
    Object.assign(datos, { carpeta: r.carpeta, mosaico: r.mosaico, srt: r.srt })
    this.run('UPDATE refs SET datos=?,pendiente=0 WHERE id=?', asJson(datos), id)
    for (const file of viejos) fs.unlinkSync(file)
  }
  resolver(a, b, decision) {
    check(['Nueva', 'Repetida', null].includes(decision), 'Decisión inválida.')
    const afectados = new Set([a, b])
    this.transaction(() => {
      check(
        this.get('SELECT 1 FROM pares_referencias WHERE a=? AND b=?', a, b),
        'No se encontró ese par.',
      )
      this.run('UPDATE pares SET decision=? WHERE a=? AND b=?', decision, a, b)
      let cambio
      if (decision === 'Repetida')
        cambio = this.run(
          "UPDATE refs SET estado='Referencia',paso='Repetida' WHERE id=? AND estado='Por utilizar' AND reservada=0 AND tarea IS NULL",
          a,
        )
      else if (!this.get("SELECT 1 FROM pares_referencias WHERE a=? AND decision='Repetida'", a))
        cambio = this.run(
          "UPDATE refs SET estado='Por utilizar',paso='Lista' WHERE id=? AND paso='Repetida' AND estado='Referencia'",
          a,
        )
      if (cambio?.changes) {
        for (const par of this.all('SELECT a,b FROM pares WHERE a=? OR b=?', a, a)) {
          afectados.add(par.a)
          afectados.add(par.b)
        }
      }
      for (const id of afectados) this.run('UPDATE refs SET pendiente=1 WHERE id=?', id)
    })
    for (const id of afectados) this.exportar(id)
  }
  estado(id, estado, proyecto, versionFicha = this.detail(id).versionFicha, tipoResultado) {
    return this.organizar('estado', [{ id, versionFicha }], false, { estado, proyecto, tipoResultado })
  }
  lista({
    buscar = '',
    soloHistoria = false,
    soloReservadas = false, favoritos = false, coleccion = '',
    etiqueta = '',
    enlace = '',
    estado = '',
    tipo = '',
    ocultos = [],
    carpeta = 'referencias',
    offset = 0,
    limit = 36,
  } = {}) {
    const q = normalizar(buscar)
    const result = []
    const carpetas = contadores()
    if (carpeta === 'archivados') carpeta = 'utilizados'
    const recientes = carpeta === 'recientes'
    const filtrarReservas = carpeta === 'produccion' && soloReservadas === true
    check(enlace === '' || Object.hasOwn(filtrosEnlace, enlace), 'Filtro de enlace inválido.')
    check(['', 'Historia', 'Reel', 'Carrusel'].includes(etiqueta), 'Filtro de etiqueta inválido.')
    check((recientes || Object.hasOwn(carpetas, carpeta)) && Array.isArray(ocultos), 'Filtro inválido.')
    check(
      Number.isSafeInteger(offset) && offset >= 0 && Number.isSafeInteger(limit) && limit >= 0,
      'Paginación inválida.',
    )
    // Contar sin trasladar los textos de todas las fichas a JavaScript.
    const grupos = this.all(`SELECT estado,propia,archivada,count(*) n,sum(reservada) reservadas FROM refs
      WHERE datos IS NOT NULL GROUP BY estado,propia,archivada`)
    let total = 0
    for (const r of grupos) {
      const scope = ubicacion(r)
      carpetas[scope] += r.n
      if ((recientes ? !r.archivada && !r.propia : scope === carpeta) && (!estado || estado === r.estado))
        total += filtrarReservas ? r.reservadas : r.n
    }
    const where = ['datos IS NOT NULL']
    const params = []
    if (recientes) where.push('archivada=0 AND propia=0')
    else if (carpeta === 'proyectos') where.push(enMisProyectos)
    else {
      where.push('(propia=0 OR archivada=1) AND estado=?')
      params.push(estados.find((e) => porEstado[e] === carpeta))
    }
    if (estado) {
      where.push('estado=?')
      params.push(estado)
    }
    if (filtrarReservas) where.push('reservada=1')
    if (favoritos) where.push('id IN (SELECT post FROM favoritos)')
    if (coleccion) {
      where.push('id IN (SELECT post FROM coleccion_refs WHERE coleccion=?)')
      params.push(coleccion)
    }
    // Sin filtros de contenido SQLite puede traer directamente la página solicitada.
    const filtrar = q || favoritos || coleccion || soloHistoria || etiqueta || tipo || ocultos.length || enlace
    if (filtrar) total = 0
    else params.push(limit, offset)
    const consulta = this.db.prepare(`SELECT id,creada,actualizada,estado,tarea,reservada,archivada,propia,datos,
      EXISTS(SELECT 1 FROM favoritos WHERE post=r.id) favorito,
      (SELECT json_group_array(tipo) FROM enlaces_post WHERE post=r.id) manuales,
      EXISTS(SELECT 1 FROM historias WHERE proyecto=json_extract(r.datos,'$.proyecto')) vinculada
      FROM refs r WHERE ${where.join(' AND ')} ORDER BY rowid DESC ${filtrar ? '' : 'LIMIT ? OFFSET ?'}`)
    for (const r of consulta.iterate(...params)) {
      const d = parse(r.datos)
      if ((soloHistoria || etiqueta === 'Historia') && !d.historia) continue
      if ((tipo && tipo !== d.tipo) || ocultos.includes(d.tipo)) continue
      const { reelEnlazado, carruselEnlazado, historiaEnlazada } = enlacesFicha(
        r, d, parse(r.manuales), !!r.vinculada,
      )
      if (etiqueta === 'Reel' && !d.reel && !reelEnlazado) continue
      if (etiqueta === 'Carrusel' && !d.carrusel && !carruselEnlazado) continue
      if (enlace && !filtrosEnlace[enlace](reelEnlazado, carruselEnlazado, historiaEnlazada)) continue
      const coincidencia = buscarTexto(d,q)
      if (q && !coincidencia) continue
      if (filtrar) {
        total++
        if (total <= offset || result.length >= limit) continue
      }
      result.push({
        ...short(d), favorito:!!r.favorito, coincidencia,
        reelEnlazado,
        carruselEnlazado,
        historiaEnlazada,
        ...organizacion(r),
        estado: r.estado,
        tarea: r.tarea,
        reservada: !!r.reservada,
        versionFicha: this.versionFicha(r, d),
      })
    }
    return { total, carpetas, items: result, colecciones:colecciones(this) }
  }
  cantidadPares() {
    return this.get('SELECT count(*) n FROM pares_referencias WHERE decision IS NULL AND ' + parVisible).n
  }
  pares(resueltos = false) {
    return this.all(
      'SELECT a,b,detalle,decision FROM pares_referencias WHERE decision IS ' +
        (resueltos ? 'NOT ' : '') +
        'NULL AND ' +
        parVisible +
        ' ORDER BY orden DESC',
    ).map((p) => ({ ...p, ...parse(p.detalle), detalle: undefined }))
  }
  espacio() {
    let mosaicos = 0,
      textos = 0
    for (const { carpeta } of this.all(
      "SELECT json_extract(datos,'$.carpeta') carpeta FROM refs WHERE datos IS NOT NULL",
    )) {
      if (!carpeta) continue
      const info = medir(this.dir, carpeta)
      mosaicos += info.mosaicos
      textos += info.textos
    }
    return {
      mosaicos,
      textos,
      base: ['', '-wal', '-shm'].reduce(
        (n, s) =>
          n +
          (fs.statSync(path.join(this.dir, 'Biblioteca.sqlite' + s), { throwIfNoEntry: false })?.size ||
            0),
        0,
      ),
    }
  }
}
