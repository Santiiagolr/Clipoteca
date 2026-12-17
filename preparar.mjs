import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const home = import.meta.dirname
const cache = path.join(home, '.cache')
const desde = (url, sha, file) => ({ url, sha: sha.toLowerCase(), file })
const files = [
  desde(
    'https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/yt-dlp.exe',
    '4ecf269cf8d492df9a1e5c8b52658a2b531bb18cb7739045229707fa3d8c76b6',
    'yt-dlp.exe',
  ),
  desde(
    'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin',
    '1FC70F774D38EB169993AC391EEA357EF47C88757EF72EE5943879B7E8E2BC69',
    'ggml-large-v3-turbo.bin',
  ),
  desde(
    'https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v6.2.0.bin',
    '2AA269B785EEB53A82983A20501DDF7C1D9C48E33AB63A41391AC6C9F7FB6987',
    'ggml-silero-v6.2.0.bin',
  ),
  ...Object.entries({
    spa: '6F2E04D02774A18F01BED44B1111F2CD7F3BA7AC9DC4373CD3F898A40EA6B464',
    eng: '7D4322BD2A7749724879683FC3912CB542F19906C83BCC1A52132556427170B2',
    cat: '250DB73CD5B380D2798581295DC12F20D0828CDB335A65D833D12DFDBF57117D',
  }).map(([lang, sha]) =>
    desde(
      'https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/main/' + lang + '.traineddata',
      sha,
      lang + '.traineddata',
    ),
  ),
  desde(
    'https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip',
    'b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd',
    'ffmpeg.zip',
  ),
  desde(
    'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-win-cuda-12.4.0-x64.zip',
    '34f872ce724ca1ff0a4afca481853e5ee74250f8cb22153e499f953562846039',
    'whisper.zip',
  ),
]
export const cuda = files.find((f) => f.file === 'whisper.zip')
const cpu = desde(
  'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip',
  'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b',
  'whisper-cpu.zip',
)
export async function hash(file) {
  const digest = createHash('sha256')
  for await (const part of fs.createReadStream(file)) digest.update(part)
  return digest.digest('hex')
}
export async function preparar(out, soloCPU = false) {
  fs.mkdirSync(cache, { recursive: true })
  fs.mkdirSync(out, { recursive: true })
  for (const recurso of files) {
    const { file, url, sha } = soloCPU && recurso === cuda ? cpu : recurso
    const src = path.join(cache, file)
    if (!fs.existsSync(src)) {
      console.log('Descargando', file)
      const tmp = src + '.part'
      execFileSync(
        'curl.exe',
        [
          '--fail',
          '--location',
          '--silent',
          '--show-error',
          '--proto',
          '=https',
          '--retry',
          '3',
          '--output',
          tmp,
          url,
        ],
        { stdio: 'inherit' },
      )
      if ((await hash(tmp)) !== sha) throw Error('Descarga inválida de ' + file)
      fs.renameSync(tmp, src)
    } else if ((await hash(src)) !== sha) throw Error('SHA-256 incorrecto. Revisá ' + src)
    console.log('SHA-256 OK', file)
    if (file === 'ffmpeg.zip') {
      execFileSync('tar.exe', [
        '-xf',
        src,
        '-C',
        out,
        '--strip-components',
        '2',
        '*/bin/ffmpeg.exe',
        '*/bin/ffprobe.exe',
      ])
      execFileSync('tar.exe', ['-xf', src, '-C', out, '--strip-components', '1', '*/LICENSE'])
    } else if (recurso === cuda) {
      execFileSync('tar.exe', ['-xf', src, '-C', out, 'Release/whisper-cli.exe', 'Release/*.dll'])
    } else fs.copyFileSync(src, path.join(out, file))
  }
  for (const name of ['ffmpeg.exe', 'ffprobe.exe', 'Release/whisper-cli.exe']) {
    if (!fs.existsSync(path.join(out, name))) throw Error('Falta ' + name)
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]))
  await preparar(path.join(home, 'vendor'))
