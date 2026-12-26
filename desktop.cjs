const { app, BrowserWindow, dialog, shell } = require('electron')
const { fork } = require('node:child_process')
const path = require('node:path')
const fs = require('node:fs')

const home = path.resolve(process.env.CLIPOTECA_HOME || path.join(process.env.LOCALAPPDATA, 'Clipoteca'))
const origin = 'http://127.0.0.1:' + Number(process.env.CLIPOTECA_PORT || 47941)
app.setPath('userData', path.join(home, 'Ventana'))
app.setAppUserModelId('Clipoteca.Desktop')
let win,
  backend,
  closing = false,
  checking = false

async function close(event) {
  if (closing) return
  event.preventDefault()
  if (checking) return
  checking = true
  try {
    const result = await fetch(origin + '/api/cerrar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Clipoteca': 'local' },
      body: '{}',
      signal: AbortSignal.timeout(10000),
    })
    if (!result.ok) {
      const { error } = await result.json()
      dialog.showMessageBoxSync(win, {
        type: 'info',
        message: error,
        detail: 'Podés minimizar la ventana mientras termina el procesamiento.',
      })
      return
    }
    closing = true
  } catch {
    if (!closing) {
      const choice = dialog.showMessageBoxSync(win, {
        type: 'warning',
        buttons: ['Cancelar', 'Cerrar'],
        message: 'El servicio local no responde. ¿Cerrar Clipoteca?',
      })
      if (choice === 1) app.quit()
    }
  } finally {
    checking = false
  }
}

async function start() {
  fs.mkdirSync(home, { recursive: true })
  backend = fork(path.join(__dirname, 'servidor.mjs'), [], {
    cwd: __dirname,
    windowsHide: true,
    execArgv: [],
    env: { ...process.env, CLIPOTECA_HOME: home, ELECTRON_RUN_AS_NODE: '1' },
  })
  backend.once('exit', (code) => {
    if (code !== 0 && !closing)
      dialog.showErrorBox(
        'Clipoteca',
        'No se pudo mantener el servicio local. Revisá el puerto y la carpeta de datos.\n' + home,
      )
    closing = true
    app.quit()
  })
  backend.once('error', (e) => {
    dialog.showErrorBox('Clipoteca', e.message)
    app.quit()
  })
  backend.once('message', async (message) => {
    if (message.url !== origin) return app.quit()
    win = new BrowserWindow({
      name: 'clipoteca-main',
      windowStatePersistence: true,
      width: 1370,
      height: 910,
      minWidth: 700,
      minHeight: 560,
      title: 'Clipoteca',
      show: false,
      backgroundColor: '#f5f7f9',
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    })
    win.setMenu(null)
    backend.on('message', async ({ solicitud, carpeta, clase, tipo }) => {
      if (!solicitud || !win || win.isDestroyed()) return
      try {
        if (carpeta) {
          const error = await shell.openPath(carpeta)
          if (backend.connected) backend.send({ solicitud, error: !!error })
          return
        }
        const { canceled, filePaths } = await dialog.showOpenDialog(win, {
          title: 'Enlazar con ' + tipo[0].toUpperCase() + tipo.slice(1),
          buttonLabel: 'Enlazar',
          properties: [clase === 'carpeta' ? 'openDirectory' : 'openFile'],
        })
        if (backend.connected) backend.send({ solicitud, destino: canceled ? null : filePaths[0] })
      } catch {
        if (backend.connected) backend.send({ solicitud, error: true })
      }
    })
    win.webContents.on('will-navigate', (event, url) => {
      if (new URL(url).origin !== origin) event.preventDefault()
    })
    win.webContents.setWindowOpenHandler(({ url }) => {
      const target = new URL(url)
      if (['https://www.instagram.com', 'https://www.tiktok.com', 'https://www.facebook.com'].includes(target.origin)) shell.openExternal(target.href)
      return { action: 'deny' }
    })
    win.webContents.session.setPermissionRequestHandler((contents, permission, cb) => {
      cb(
        contents === win.webContents &&
          new URL(contents.getURL()).origin === origin &&
          ['clipboard-read', 'clipboard-sanitized-write'].includes(permission),
      )
    })
    win.once('ready-to-show', () => win.show())
    win.on('close', close)
    try {
      await win.loadURL(origin)
    } catch (e) {
      dialog.showErrorBox('Clipoteca', e.message)
      app.quit()
    }
  })
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (win) {
      win.restore()
      win.show()
      win.focus()
    }
  })
  app.on('before-quit', () => {
    closing = true
    if (backend && backend.exitCode === null) backend.kill()
  })
  app
    .whenReady()
    .then(start)
    .catch((e) => {
      dialog.showErrorBox('Clipoteca', e.message)
      app.quit()
    })
}
