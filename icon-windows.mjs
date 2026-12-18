import sharp from 'sharp'
import { fileURLToPath } from 'node:url'

export async function crearIconoWindows() {
  const svg = fileURLToPath(new URL('./icon-windows.svg', import.meta.url))
  const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]
  const head = Buffer.alloc(6 + 16 * sizes.length)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(sizes.length, 4)
  const parts = [head]
  let offset = head.length
  for (const [index, size] of sizes.entries()) {
    // Renderizar desde el vector con muestras adicionales para suavizar los bordes.
    const png = await sharp(svg, { density: size * 4.5 }).resize(size).png().toBuffer()
    const pos = 6 + 16 * index
    head[pos] = head[pos + 1] = size % 256
    head.writeUInt16LE(1, pos + 4)
    head.writeUInt16LE(32, pos + 6)
    head.writeUInt32LE(png.length, pos + 8)
    head.writeUInt32LE(offset, pos + 12)
    parts.push(png)
    offset += png.length
  }
  return Buffer.concat(parts)
}
