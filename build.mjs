import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { packager } from '@electron/packager'
import { preparar } from './preparar.mjs'
import { crearIconoWindows } from './icon-windows.mjs'

const home = import.meta.dirname
const pkg = JSON.parse(fs.readFileSync(path.join(home, 'package.json'), 'utf8'))
if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('Compilá en Windows x64.')
const cache = path.join(home, '.cache')
const installer = process.argv.includes('--installer')
const output = installer ? path.join(cache, 'setup') : path.join(home, 'dist')
fs.mkdirSync(cache, { recursive: true })
const stage = fs.mkdtempSync(path.join(cache, 'build-'))
const source = path.join(stage, 'app')
fs.mkdirSync(source)
try {
  // No recorrer el árbol de trabajo. Sólo se copian los módulos del programa.
  const archivos = [
    'LICENSE',
    'desktop.cjs',
    'index.html',
    'icon.svg',
    'ui.js',
    'tablero.js',
    'tablero.css',
    'produccion.mjs',
    'medios.mjs',
    'busqueda.mjs',
    'estilo.css',
    'package.json',
    'package-lock.json',
    'servidor.mjs',
    'catalogo.mjs',
    'biblioteca.mjs',
    'carpetas.mjs',
    'imagen.mjs',
    'video.mjs',
    'util.mjs',
    'instagram.mjs',
    'facebook.mjs',
    'redes.mjs',
    'procesar.mjs',
    'lote.mjs',
    'similitud.mjs',
    'astra.mjs',
    'verificar.mjs',
  ]
  for (const file of archivos) {
    const src = path.join(home, file)
    if (!fs.lstatSync(src).isFile()) throw Error('Archivo no válido: ' + file)
    fs.copyFileSync(src, path.join(source, file))
  }
  execFileSync(
    process.execPath,
    [process.env.npm_execpath, 'ci', '--omit=dev', '--ignore-scripts', '--no-fund', '--no-audit'],
    { cwd: source, stdio: 'inherit' },
  )
  fs.unlinkSync(path.join(source, 'package-lock.json'))
  const icon = path.join(stage, 'Clipoteca.ico')
  fs.writeFileSync(icon, await crearIconoWindows())
  const [out] = await packager({
    dir: source,
    tmpdir: stage,
    name: 'Clipoteca',
    out: output,
    platform: 'win32',
    arch: 'x64',
    icon,
    asar: false,
    prune: false,
    overwrite: true,
    electronVersion: pkg.devDependencies.electron,
    win32metadata: {
      CompanyName: 'Clipoteca',
      ProductName: 'Clipoteca',
      FileDescription: pkg.productName,
    },
  })
  // Los accesos directos pueden usar el mismo ícono que lleva el ejecutable.
  fs.copyFileSync(icon, path.join(out, 'resources', 'Clipoteca.ico'))
  await preparar(path.join(out, 'resources', 'app', 'vendor'), installer)
  if (installer) fs.copyFileSync(icon, path.join(output, 'Clipoteca.ico'))
  console.log('Listo', path.join(out, 'Clipoteca.exe'))
} finally {
  if (path.dirname(stage) === cache && path.basename(stage).startsWith('build-'))
    fs.rmSync(stage, { recursive: true, force: true, maxRetries: 3 })
}
