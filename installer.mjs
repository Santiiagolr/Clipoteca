import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { cuda, hash } from './preparar.mjs'

const home = import.meta.dirname
const pkg = JSON.parse(fs.readFileSync(path.join(home, 'package.json'), 'utf8'))
const cache = path.join(home, '.cache')
const payload = path.join(cache, 'setup', 'Clipoteca-win32-x64')
const out = path.join(home, 'dist', 'Clipoteca-Setup-' + pkg.version + '-x64.exe')
const archive = path.join(cache, 'tools.innosetup.6.7.3.nupkg')
const compilerHash = 'f780898e402ff80612cc8d9fcb8c6e02932bd1cb4c900ffdaa31f9341cfb49f4'
const toolUrl = 'https://api.nuget.org/v3-flatcontainer/tools.innosetup/6.7.3/tools.innosetup.6.7.3.nupkg'
const run = (cmd, args) => execFileSync(cmd, args, { cwd: home, stdio: 'inherit', windowsHide: true })

// El directorio de entrada se crea de cero con npm run installer, separado de la aplicación en uso.
if (!fs.existsSync(path.join(payload, 'Clipoteca.exe'))) throw Error('Ejecutá npm run installer.')
for (const file of fs.readdirSync(payload, { recursive: true, withFileTypes: true })) {
  const rel = path.relative(payload, path.join(file.parentPath, file.name)).replaceAll('\\', '/')
  if (
    file.isSymbolicLink() ||
    /^(?:Referencias|Videos|Fuentes|Reels)$/i.test(file.name) ||
    /^(?:vinculos\.json|.*\.lnk)$/i.test(file.name) ||
    (file.isFile() && /^cookies$/i.test(file.name)) ||
    /(^|\/)(?:\.git|\.cache|\.env.*|cookies\.txt|sesion(?:\.txt| Edge)|preferencias\.json|Biblioteca|Temporales|Mosaicos|Ficha\.json|.*\.sqlite.*|.*\.pfx|.*\.pem)$/i.test(
      rel,
    )
  )
    throw Error('Revisá el archivo antes de compilar: ' + rel)
}
const app = path.join(payload, 'resources', 'app')
if (JSON.parse(fs.readFileSync(path.join(app, 'package.json'), 'utf8')).version !== pkg.version)
  throw Error('La versión de la aplicación no coincide.')
for (const file of fs.readdirSync(app, { withFileTypes: true })) {
  if (file.isDirectory() && ['node_modules', 'vendor'].includes(file.name)) continue
  if (file.name === 'package.json') continue
  if ((await hash(path.join(app, file.name))) !== (await hash(path.join(home, file.name))))
    throw Error('Volvé a compilar la aplicación. Cambió ' + file.name)
}
if (!fs.existsSync(archive))
  run('curl.exe', [
    '--fail',
    '--location',
    '--proto',
    '=https',
    '--retry',
    '3',
    '--output',
    archive,
    toolUrl,
  ])
if ((await hash(archive)) !== compilerHash) throw Error('Revisá el SHA-256 del compilador portátil.')
const dir = fs.mkdtempSync(path.join(cache, 'iscc-'))
try {
  run('tar.exe', ['-xf', archive, '-C', dir])
  fs.mkdirSync(path.dirname(out), { recursive: true })
  run(path.join(dir, 'tools', 'ISCC.exe'), [
    '/Q',
    '/DAppVersion=' + pkg.version,
    '/DCudaUrl=' + cuda.url,
    '/DCudaHash=' + cuda.sha,
    'clipoteca.iss',
  ])
  const size = fs.statSync(out).size
  if (size >= 2 ** 31) throw Error('El instalador supera el límite por archivo de GitHub Releases.')
  const sha = await hash(out)
  fs.writeFileSync(out + '.sha256', sha + '  ' + path.basename(out) + '\n')
  console.log(path.basename(out), size, 'bytes', sha)
} finally {
  if (path.dirname(dir) === cache && path.basename(dir).startsWith('iscc-'))
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
}
