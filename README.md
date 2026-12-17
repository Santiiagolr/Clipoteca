# Clipoteca

Biblioteca de publicaciones de Instagram para Windows x64. Guarda un mosaico WebP por publicación, texto de las placas, descripciones, transcripción y subtítulos cuando corresponde. Compara enlaces, huellas visuales y texto para detectar repeticiones. El procesamiento de medios y la base SQLite son locales.

## Abrir la aplicación

Si recibiste el ZIP, extraé la carpeta completa en una ruta corta de Windows y abrí **Clipoteca.exe**. Conservá los archivos de soporte junto al ejecutable. La aplicación tiene ventana propia y arranca en **Por utilizar**. El paquete ocupa aproximadamente 3,8 GB descomprimido e incluye el modelo de voz. La compilación local carece de firma comercial.

1. En **Descargar**, pegá enlaces o un mensaje. Revisá los elementos detectados y pulsá **Procesar lote**. Dos apariciones del mismo código generan una sola descarga.
2. En **Biblioteca**, abrí el mosaico o usá **⋯** para cambiar el estado. **Por utilizar** reúne las pendientes, **Utilizados** exige un proyecto asociado, **Mis proyectos** agrupa tus piezas y **Referencias** conserva material para consulta. En **Duplicados** revisá las coincidencias antes de producir.
3. En **Configuración** podés elegir otra carpeta de biblioteca, calidad, idioma y OCR. Whisper usa CPU de forma predeterminada. Activá GPU si tenés una tarjeta y controladores compatibles con CUDA 12.4.
4. El acceso público se intenta primero. Para el reintento autenticado instalá Microsoft Edge, iniciá sesión desde **Abrir Edge** y habilitá la opción correspondiente. Usá contenido al que tengas acceso autorizado. Instagram puede limitar las descargas. Las cookies se guardan en un perfil exclusivo del usuario de Windows.

## Datos personales y proyectos

La instalación empieza vacía. Los datos viven en `%LOCALAPPDATA%\Clipoteca`. La biblioteca inicial es `Biblioteca`. La sesión, las preferencias y los datos de ventana son independientes del directorio del ejecutable. Para hacer un respaldo, cerrá la aplicación y copiá la carpeta de biblioteca activa. No compartas tu perfil ni tu carpeta de datos. El servicio de la aplicación se limita a la interfaz de bucle local en el puerto 47941. Utilizalo con una cuenta de Windows de confianza.

En **Configuración → Abrir fuentes** podés agregar material a la biblioteca activa. Después pulsá **Actualizar índice**.

- `Fuentes/Reels/<nombre>/index.html` identifica cada proyecto de HyperFrames. Se pueden incluir un guion de texto, subtítulos o una captura histórica de la cuadrícula del carrusel. Para vista previa usá proyectos de confianza.
- `Fuentes/Notas/Reels y versiones.md` es un índice opcional de Obsidian. Si existe, vinculá cada pieza con su ficha antes de completar la reserva desde la línea de comandos.
- `Fuentes/Referencias/` admite MP4 y carpetas de publicaciones anteriores con el código de Instagram como nombre, `Publicacion.json` con los campos `source` y `count`, y medios numerados desde 1.

Con Node.js, `node astra.mjs 4` consulta las últimas entradas aptas. Con la aplicación abierta, `--reservar` las reserva, `--en-produccion` lista las reservadas, `--video ID` y `--limpiar-video ID` gestionan el original temporal y `--finalizar ID "Proyecto"` registra el uso. La reserva conserva el estado hasta que se vincula el proyecto. Revisá siempre los importes, fechas y textos reconocidos automáticamente.

## Compilar desde el repositorio

En Windows x64 usá Node.js 24 con npm, curl.exe y tar.exe. Hace falta conexión para obtener dependencias y varios GB libres para caché, pruebas y compilación. Desde la raíz ejecutá

```console
npm ci
npm run build
```

La salida está en `dist/Clipoteca-win32-x64/Clipoteca.exe`. Para distribuir, comprimí esa carpeta completa. Los binarios, modelos, datos y perfiles quedan fuera del repositorio. La compilación toma una lista explícita de fuentes, instala las dependencias de ejecución en una carpeta temporal y comprueba las descargas multimedia con SHA-256. Cada compilación reemplaza la salida anterior.

Para desarrollar y probar en una carpeta de datos aislada se admite la variable `CLIPOTECA_HOME`. Para cambiar el puerto se admite `CLIPOTECA_PORT`. Prepará los recursos de desarrollo y ejecutá las pruebas con

```console
node preparar.mjs
npm test
npm start
```

Las pruebas generan publicaciones sintéticas en el directorio temporal. `node verificar.mjs` controla en lectura la integridad de una biblioteca inicializada. Antes de publicar, revisá `git diff --cached` y escaneá los secretos. El archivo `.gitignore` admite únicamente los nombres de fuentes previstos.

## Componentes

La interfaz usa [Electron](https://www.electronjs.org/docs/latest/tutorial/application-distribution), Inter, Playfair y Lucide. La aplicación utiliza [yt-dlp](https://github.com/yt-dlp/yt-dlp), [FFmpeg](https://github.com/GyanD/codexffmpeg/releases/tag/9.1), [whisper.cpp](https://github.com/ggml-org/whisper.cpp/releases/tag/b5907), [Whisper Large V3 Turbo](https://huggingface.co/ggerganov/whisper.cpp), [Silero VAD](https://huggingface.co/ggml-org/whisper-vad), [Tesseract](https://github.com/tesseract-ocr/tessdata_fast), Sharp, HyperFrames y Playwright. Las versiones y las fuentes de descarga están en `package-lock.json` y `preparar.mjs`. Conservá los avisos y verificá las condiciones de redistribución de los componentes de terceros antes de entregar binarios a otras personas.
