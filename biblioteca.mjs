import { guardar, preparar, medir, ruta, imagen, subtitulo, borrarFicha, grupos, anteriores } from './carpetas.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import sharp from 'sharp'
import { sha, atomic, check, mkdir, json, now, originales, enlaces } from './util.mjs'
import { comparar } from './similitud.mjs'
import { historicos, proyectos } from './catalogo.mjs'
import { procesar } from './procesar.mjs'
import { stopOCR } from './imagen.mjs'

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
const short = (r) => ({
  id: r.id,
  titulo: r.titulo,
  autor: r.autor,
  tipo: r.tipo,
  proyecto: r.proyecto,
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
const norm = (s) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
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
        'CREATE TABLE IF NOT EXISTS eventos(id TEXT,fecha TEXT,detalle TEXT);',
    )
    // La carpeta y el archivo son independientes del estado de producción.
    this.transaction(() => {
      const columns = this.all('PRAGMA table_info(refs)').map((c) => c.name)
      if (!columns.includes('archivada'))
        this.db.exec('ALTER TABLE refs ADD COLUMN archivada INTEGER NOT NULL DEFAULT 0')
      if (!columns.includes('propia')) {
        this.db.exec('ALTER TABLE refs ADD COLUMN propia INTEGER NOT NULL DEFAULT 0')
        this.run("UPDATE refs SET propia=1 WHERE json_extract(entrada,'$.origen')='Catálogo'")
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
      "INSERT OR IGNORE INTO refs(id,archivo,entrada,estado,tarea,progreso,paso,creada,actualizada,propia) VALUES(?,?,?,'Por utilizar','Pendiente',0,'En cola',?,?,?)",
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
      if (!row && guardar) this.add({ ...r, origen: 'Instagram' })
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
          "UPDATE refs SET entrada=?,tarea='Pendiente',paso='Actualizando catálogo',progreso=0 WHERE id=?",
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
    return this.all(`SELECT ${columnas} FROM refs r
      WHERE tarea IS NOT NULL OR (archivada=0 AND propia=0 AND json_extract(entrada,'$.origen')='Instagram')
      ORDER BY CASE tarea WHEN 'Procesando' THEN 0 WHEN 'Pendiente' THEN 1 WHEN 'Error' THEN 2 ELSE 3 END,actualizada DESC LIMIT 500`)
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
        "DELETE FROM refs WHERE id=? AND tarea='Error' AND datos IS NULL AND json_extract(entrada,'$.origen')='Instagram'",
        id,
      ).changes,
      'Solo se puede retirar una descarga fallida que no tenga material guardado.',
    )
  }
  retry(id) {
    check(
      this.run(
        "UPDATE refs SET tarea='Pendiente',paso='En cola',progreso=0,actualizada=? WHERE id=? AND tarea='Error'",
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
      let row
      while ((row = this.get("SELECT * FROM refs WHERE tarea='Pendiente' ORDER BY rowid LIMIT 1")))
        await this.work(row)
      await stopOCR()
    } while (this.get("SELECT 1 FROM refs WHERE tarea='Pendiente'"))
  }
  async work(row) {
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
      const { datos, webp, srt } = await procesar(
        parse(row.entrada),
        dir,
        this.settings,
        signal,
        progress,
        this.loader,
      )
      signal.throwIfAborted()
      progress(93, 'Comparando con la biblioteca')
      progress(96, 'Verificando archivos')
      if (webp) await sharp(webp).raw().toBuffer()
      signal.throwIfAborted()
      const estado = datos.proyecto ? 'Utilizado' : row.estado
      datos.carpeta = preparar(this.dir, {
        ...datos,
        archivo,
        estado,
        archivada: row.archivada,
        propia: row.propia,
        reservada: row.reservada,
        carpeta: parse(row.datos)?.carpeta,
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
      const anteriores = this.all('SELECT datos FROM refs WHERE datos IS NOT NULL AND id<>?', id)
        .map((r) => parse(r.datos))
        .filter((r) => datos.origen !== 'Catálogo' || r.origen !== 'Catálogo')
      const similar = comparar(vector(datos), anteriores.map(vector))
      const afectados = new Set([id])
      this.transaction(() => {
        this.run(
          "UPDATE refs SET datos=?,estado=?,tarea=NULL,paso='Lista',progreso=100,pendiente=1,actualizada=? WHERE id=?",
          asJson(datos),
          estado,
          now(),
          id,
        )
        for (const x of similar) {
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
  versionFicha(row) {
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
      if (cambio.estado === 'Utilizado')
        check(
          proyectos().some((r) => r.proyecto === cambio.proyecto),
          'Seleccioná el proyecto asociado.',
        )
    }
    const afectados = new Set()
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
        if (accion === 'producir' || accion === 'liberar') {
          check(
            !row.archivada &&
              !row.propia &&
              !row.tarea &&
              row.estado === 'Por utilizar' &&
              !datos.proyecto &&
              !!row.reservada === (accion === 'liberar'),
            'La selección cambió o incluye fichas que no están para utilizar.',
          )
          if (accion === 'producir')
            check(
              !this.get(
                "SELECT 1 FROM pares WHERE a=? AND (decision IS NULL OR decision='Repetida')",
                id,
              ),
              'Revisá primero los duplicados de ' + datos.titulo,
            )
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
          if (datos.origen !== 'Instagram')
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
            datos.proyecto = cambio.estado === 'Utilizado' ? cambio.proyecto : null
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
          afectados.add(id)
        }
      }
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
  detail(id) {
    const r = this.get('SELECT * FROM refs WHERE id=?', id)
    check(r?.datos, 'La referencia todavía no está lista.')
    const similares = this.all('SELECT a,b,detalle,decision FROM pares WHERE a=? OR b=?', id, id).map(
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
      ...parse(r.datos),
      ...organizacion(r),
      estado: r.estado,
      tarea: r.tarea,
      reservada: !!r.reservada,
      archivo: r.archivo,
      similares,
      versionFicha: this.versionFicha(r),
    }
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
        this.run('UPDATE pares SET decision=? WHERE a=? AND b=?', decision, a, b).changes,
        'No se encontró ese par.',
      )
      let cambio
      if (decision === 'Repetida')
        cambio = this.run(
          "UPDATE refs SET estado='Referencia',paso='Repetida' WHERE id=? AND estado='Por utilizar' AND reservada=0 AND tarea IS NULL",
          a,
        )
      else if (!this.get("SELECT 1 FROM pares WHERE a=? AND decision='Repetida'", a))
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
  estado(id, estado, proyecto, versionFicha = this.detail(id).versionFicha) {
    return this.organizar('estado', [{ id, versionFicha }], false, { estado, proyecto })
  }
  lista({
    buscar = '',
    estado = '',
    tipo = '',
    ocultos = [],
    carpeta = 'referencias',
    offset = 0,
    limit = 36,
  } = {}) {
    const q = norm(buscar.trim())
    const result = []
    const carpetas = contadores()
    if (carpeta === 'archivados') carpeta = 'utilizados'
    const recientes = carpeta === 'recientes'
    check((recientes || Object.hasOwn(carpetas, carpeta)) && Array.isArray(ocultos), 'Filtro inválido.')
    for (const r of this.all(
      'SELECT id,creada,actualizada,estado,tarea,reservada,archivada,propia,datos FROM refs WHERE datos IS NOT NULL ORDER BY rowid DESC',
    )) {
      const scope = ubicacion(r)
      carpetas[scope]++
      if (recientes ? r.archivada || r.propia : scope !== carpeta) continue
      if (estado && estado !== r.estado) continue
      const d = parse(r.datos)
      if ((tipo && tipo !== d.tipo) || ocultos.includes(d.tipo)) continue
      if (
        q &&
        !norm(
          [
            d.id,
            d.autor,
            d.proyecto,
            d.titulo,
            d.descripcion,
            d.guion,
            d.transcripcion,
            ...d.placas.map((x) => x.ocr),
          ].join(' '),
        ).includes(q)
      )
        continue
      result.push({
        ...short(d),
        ...organizacion(r),
        estado: r.estado,
        tarea: r.tarea,
        reservada: !!r.reservada,
        versionFicha: this.versionFicha(r),
      })
    }
    return { total: result.length, carpetas, items: result.slice(offset, offset + limit) }
  }
  cantidadPares() {
    return this.get('SELECT count(*) n FROM pares WHERE decision IS NULL AND ' + parVisible).n
  }
  pares(resueltos = false) {
    return this.all(
      'SELECT * FROM pares WHERE decision IS ' +
        (resueltos ? 'NOT ' : '') +
        'NULL AND ' +
        parVisible +
        ' ORDER BY rowid DESC',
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
