import { fork } from 'node:child_process'
import { descargarRed, esRed } from './redes.mjs'

// Un único proceso por lote. Al salir libera también la memoria nativa de imágenes y OCR.
// La sesión de Edge y los cargadores personalizados permanecen en el servidor.
export class Lote {
  async procesar(ref, dir, settings, signal, progress, loader) {
    const cargar = loader || (esRed(ref.origen) ? descargarRed : null)
    const entrada = cargar ? await cargar(ref, dir, settings, signal, progress) : null
    signal.throwIfAborted()
    if (!this.hijo?.connected) {
      this.hijo = fork(import.meta.filename, ['--medios'], {
        windowsHide: true,
        execArgv: [],
        serialization: 'advanced',
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      })
    }
    const hijo = this.hijo
    return new Promise((resolve, reject) => {
      let fallo
      const cancelar = () => {
        if (hijo.connected) hijo.send({ cancelar: true })
      }
      const fin = (error, resultado) => {
        signal.removeEventListener('abort', cancelar)
        hijo.off('message', recibir)
        hijo.off('exit', salida)
        hijo.off('error', fin)
        if (fallo || error) reject(fallo || error)
        else resolve(resultado)
      }
      const salida = () => {
        this.hijo = null
        fin(Error('Se interrumpió el procesamiento de medios.'))
      }
      const recibir = ({ avance, error, resultado }) => {
        if (!avance) return fin(error ? Error(error) : null, resultado)
        try {
          progress(...avance)
        } catch (e) {
          fallo = e
          cancelar()
        }
      }
      hijo.once('exit', salida)
      hijo.once('error', fin)
      hijo.on('message', recibir)
      signal.addEventListener('abort', cancelar, { once: true })
      try {
        hijo.send({ ref, dir, settings, entrada })
      } catch (e) {
        fin(e)
      }
    })
  }
  async cerrar() {
    const hijo = this.hijo
    if (!hijo?.connected) return
    await new Promise((resolve) => {
      hijo.once('exit', resolve)
      hijo.disconnect()
    })
  }
}

if (process.send && process.argv[2] === '--medios') {
  const { procesar } = await import('./procesar.mjs')
  const { stopOCR } = await import('./imagen.mjs')
  const { default: sharp } = await import('sharp')
  let activo
  process.on('disconnect', async () => {
    activo?.abort()
    await stopOCR()
    process.exit()
  })
  process.on('message', async ({ cancelar, ref, dir, settings, entrada }) => {
    if (cancelar) return activo?.abort()
    activo = new AbortController()
    const progress = (...avance) => process.send({ avance })
    try {
      const resultado = await procesar(
        ref, dir, settings, activo.signal, progress, entrada ? () => entrada : undefined,
      )
      progress(96, 'Verificando archivos')
      if (resultado.webp) await sharp(resultado.webp).raw().toBuffer()
      process.send({ resultado })
    } catch (e) {
      process.send({ error: e.message || String(e) })
    } finally {
      activo = null
    }
  })
}
