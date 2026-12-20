import fs from 'node:fs'
import path from 'node:path'
import { proyectos, revisarMedios } from './catalogo.mjs'
import { check } from './util.mjs'

export function relacionados(lib, ficha) {
  const propios = new Set([ficha.proyecto,...Object.values(ficha.resultados || {})].filter(Boolean))
  if (!propios.size) return []
  for (const h of lib.all('SELECT proyecto,historia FROM historias')) {
    if (propios.has(h.proyecto) || propios.has(h.historia)) {
      propios.add(h.proyecto)
      propios.add(h.historia)
    }
  }
  return lib.all("SELECT id,propia,archivada,json_extract(datos,'$.titulo') titulo,json_extract(datos,'$.proyecto') proyecto,json_extract(datos,'$.resultados') resultados FROM refs WHERE datos IS NOT NULL AND id<>?",ficha.id)
    .filter(r=>propios.has(r.proyecto) || Object.values(JSON.parse(r.resultados || '{}')).some(n=>propios.has(n)))
    .map(r=>({ id:r.id,titulo:r.titulo,origen:!(r.propia && !r.archivada) }))
}

export function medioFicha(lib, videos, id) {
  const temp = videos.get(id)
  if (temp && temp.biblioteca === lib && lib.detail(id).reservada) return temp.video
  const info = lib.get('SELECT entrada,propia,datos FROM refs WHERE id=?',id)
  if (!info) return
  const d = JSON.parse(info.datos)
  const entrada = JSON.parse(info.entrada)
  const file = info.propia && d?.proyecto ? proyectos().find(p=>p.proyecto===d.proyecto)?.fuente :
    entrada.origen === 'Archivo' ? entrada.fuente : null
  if (file && /\.mp4$/i.test(file) && fs.existsSync(file)) return file
}

// El navegador sólo puede pedir vídeos identificados por el catálogo o la ficha.
export function servirVideo(req,res,route,lib,videos) {
  const m = route.match(/^\/(fragmento|candidato)\/([\w-]+)$/)
  if (!m) return false
  const file = m[1] === 'fragmento' ? medioFicha(lib,videos,m[2]) :
    revisarMedios().flatMap(p=>p.opciones).find(v=>v.clave === m[2])?.archivo
  check(file && path.extname(file).toLowerCase()==='.mp4', 'Video no disponible.')
  const stat = fs.lstatSync(file)
  check(stat.isFile() && stat.size,'Video no disponible.')
  const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/)
  const start = Number(range?.[1] || 0), end = Math.min(Number(range?.[2] || stat.size-1),stat.size-1)
  if (start > end) {
    res.writeHead(416,{'Content-Range':'bytes */'+stat.size})
    res.end()
    return true
  }
  res.setHeader('Accept-Ranges','bytes')
  res.setHeader('Content-Type','video/mp4')
  res.setHeader('Content-Length',end-start+1)
  if (range) res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+stat.size)
  res.statusCode = range ? 206 : 200
  const stream = fs.createReadStream(file,{start,end})
  res.on('close',()=>stream.destroy())
  stream.on('error',()=>res.destroy()).pipe(res)
  return true
}
