# Clipoteca

Clipoteca es una biblioteca de publicaciones de Instagram, TikTok y Facebook para **Windows 10 y 11 de 64 bits (x64)**. Pegás un enlace y obtenés una ficha con un resumen visual, la descripción y el texto extraído de las imágenes o del audio. Después podés buscar una idea por tema y ver si ya la usaste en algún proyecto.

Creé Clipoteca porque necesitaba ordenar las referencias que encontraba en internet y tenerlas a mano al crear contenido para una marca. La comparto como proyecto de código abierto por si también te sirve.

La idea inicial fue que una IA pudiera consultar esas fichas junto con la **identidad de la marca**, ya guardada en tu herramienta de IA o proporcionada en el momento. Con ese contexto, podés pedirle contenido publicitario o útil para tu público, como un anuncio, un guion o una guía práctica. También podés consultar el material y crear el contenido por tu cuenta.

[Descargar Clipoteca para Windows](https://github.com/Santiiagolr/clipoteca/releases/latest) · [Instalación](#instalar-en-windows) · [Facebook](#enlaces-de-facebook) · [TikTok](#enlaces-de-tiktok) · [Tutorial](#cómo-usar-clipoteca) · [Guía técnica](#guía-técnica)

## Un vistazo a la biblioteca

En **Referencias** guardás las publicaciones que querés consultar más adelante. Cada tarjeta muestra un resumen visual, el título, la cuenta, el formato y la fecha. Si la publicación tiene varias imágenes, las ves juntas y en orden.

> **Contenido ficticio.** Las cuentas, imágenes y publicaciones de esta captura se crearon solo para ilustrar el uso de Clipoteca.

![La sección Referencias muestra dos carruseles y dos fotos sobre plantas, con un buscador y un filtro de tipos.](docs/capturas/referencias.png)

## Instalar en Windows

1. Abrí la [página de descargas](https://github.com/Santiiagolr/clipoteca/releases/latest). En **Assets**, descargá el archivo **`Clipoteca-Setup-1.1.6-x64.exe`**. Ese es el instalador completo. Los archivos **Source code** son para desarrollo.
2. Reservá **3 GB libres** además del instalador y espacio para tu biblioteca. Si tenés Clipoteca abierta, cerrala. Hacé doble clic en el archivo descargado y seguí el asistente.
3. Para empezar, dejá las opciones predeterminadas. La instalación incluye el reconocimiento de texto y el modelo de voz Whisper Large V3 Turbo, que funciona con el procesador de la computadora. Si falta Microsoft Visual C++ x64, el asistente lo descarga y puede pedir permisos de administrador. Si pide reiniciar, reiniciá Windows y ejecutá el instalador otra vez.
4. Abrí **Clipoteca** desde el menú **Inicio**. También podés crear un acceso directo en el escritorio si el asistente ofrece esa opción. La primera vez vas a ver **Biblioteca → Por utilizar** vacía. Ya podés guardar tu primer enlace.

<details>
<summary>Cómo comprobar la descarga antes de instalar</summary>

El instalador se distribuye sin firma comercial. Para verificar que el archivo esté completo, descargá también `Clipoteca-Setup-1.1.6-x64.exe.sha256` desde la misma versión. Abrí PowerShell en la carpeta que contiene los dos archivos y ejecutá lo siguiente.

```powershell
$archivo = '.\Clipoteca-Setup-1.1.6-x64.exe'
$esperado = ((Get-Content -LiteralPath "$archivo.sha256" -Raw) -split '\s+')[0]
(Get-FileHash -LiteralPath $archivo -Algorithm SHA256).Hash -eq $esperado
```

El resultado esperado es `True`. Si obtenés `False`, comprobá que ambos archivos sean de la misma versión y volvé a descargarlos antes de instalar.

</details>

<details>
<summary>Aceleración opcional con una tarjeta NVIDIA</summary>

Si tenés una GPU NVIDIA y controladores compatibles con CUDA 12.4, podés acelerar la transcripción. Reservá unos 6 GB libres además del instalador. Elegí **Agregar aceleración NVIDIA CUDA 12.4** en el asistente. Se descargan unos 736 MB adicionales y se necesita espacio para descomprimirlos.

Después abrí **Configuración**, activá **Usar la GPU para transcribir** y pulsá **Guardar configuración**. Para agregar o quitar este componente más adelante, volvé a ejecutar el instalador y ajustá la opción NVIDIA.

</details>

## Cómo usar Clipoteca

### 1. Guardá una publicación

1. En Instagram, TikTok o Facebook, abrí una publicación que tengas permiso para consultar y usá **Copiar enlace**.
2. En Clipoteca, hacé clic en **Agregar enlaces** o entrá en **Descargar**. Pegá el enlace en el recuadro. Podés mezclar enlaces directos, compartidos de Instagram (`/share/`), cortos de TikTok y compartidos de Facebook en un mismo mensaje.
3. Revisá la lista. Clipoteca distingue los enlaces nuevos, los que ya están en tu biblioteca y los repetidos dentro del mensaje. Pulsá **Procesar lote** para agregar los nuevos.
4. Seguí el avance en **Cola de procesamiento**. Los envíos más recientes aparecen arriba. Clipoteca procesa primero los que llevan más tiempo esperando. Al reintentar una descarga, vuelve a entrar como un envío nuevo. Cuando termine, entrá en **Biblioteca → Por utilizar** y abrí la tarjeta.

Si el botón está desactivado, revisá si se detectó algún enlace nuevo. Para una publicación que ya estaba guardada, usá **Ver referencia**.

#### Enlaces de Facebook

Pegá la dirección de una publicación pública que se pueda abrir sin iniciar sesión. Podés mezclarla con enlaces de Instagram y TikTok. Clipoteca reconoce estas variantes desde la versión 1.1.5 para Windows.

| Contenido | Ejemplos de dirección |
| --- | --- |
| Reel o video | /reel/ID/, /watch/?v=ID, /cuenta/videos/ID/ o /video.php?v=ID |
| Foto | /photo/?fbid=ID, /photo.php?fbid=ID o /cuenta/photos/ID/ |
| Publicación con fotos o videos | /cuenta/posts/ID/, /groups/grupo/posts/ID/ o /permalink.php?story_fbid=ID&id=CUENTA |
| Compartido | facebook.com/share/r/…, /share/v/…, /share/p/… o fb.watch/… |

Si Facebook redirige un enlace compartido a la publicación, Clipoteca guarda la dirección directa sin parámetros de seguimiento. Un video con el mismo identificador se procesa una sola vez, aunque llegue por Watch y como reel. Los enlaces sin resolver quedan en el recuadro para reintentarlos. Si te aparece una pantalla de acceso, probá con la dirección directa del contenido público.

Clipoteca usa Microsoft Edge sin sesión para las fotos y publicaciones. Si Facebook muestra solo parte de un carrusel, la cola indica el problema. En ese caso podés probar los enlaces individuales. Los perfiles, publicaciones de solo texto, grupos privados y materiales que requieren iniciar sesión quedan fuera de este flujo. La sesión de Instagram no se usa en Facebook.

#### Enlaces de TikTok

Desde la **versión 1.0.7 para Windows**, podés pegar el enlace tal como lo copiaste desde la PC o el celular. No hace falta abrirlo antes en el navegador ni quitar los parámetros que aparecen después del signo `?`.

| Tipo de enlace | Formatos admitidos |
| --- | --- |
| Video | `https://www.tiktok.com/@cuenta/video/…` |
| Foto o carrusel | `https://www.tiktok.com/@cuenta/photo/…` |
| Enlace corto | `https://vt.tiktok.com/…`, `https://vm.tiktok.com/…` o `https://www.tiktok.com/t/…` |

Si pegás el enlace corto y el directo del mismo video, la vista previa marca el segundo como repetido y la cola procesa el video una sola vez. Si Clipoteca no puede resolver un enlace corto, podés procesar los demás y volver a intentar con el que quedó en el recuadro.

La ficha conserva el enlace directo a la publicación, la cuenta, la fecha y la descripción disponibles. Para los videos, Clipoteca calcula la duración, arma un mosaico de capturas y lee el texto en pantalla. Si detecta voz y puede transcribirla, también genera la transcripción y los subtítulos SRT. Los videos de TikTok aparecen bajo el tipo **Reel**.

TikTok debe permitir el acceso público a la publicación. Para fotos y carruseles, Clipoteca usa Microsoft Edge y necesita que TikTok entregue todas las imágenes. La sesión de Instagram que configurás en Clipoteca solo sirve para Instagram.

### 2. Encontrá y leé una ficha

Elegí una sección de **Biblioteca** y escribí un tema, una cuenta o una frase en el buscador. Con **Todos los tipos** podés limitar los resultados, por ejemplo a carruseles. Si te falta alguna ficha, probá **Limpiar filtros** o buscala en otra sección.

En **Por utilizar**, marcá **Solo reservados** para ver las publicaciones que la IA reservó para una producción en curso. Podés combinar la casilla con el buscador y los filtros de tipo, etiqueta y enlace. Al desmarcarla, conservás los demás filtros. Para quitar todos juntos, usá **Limpiar filtros**.

Los resultados muestran el fragmento donde aparece la búsqueda aunque cambien las tildes o los saltos de línea. Al abrir la ficha podés **Copiar fragmento** y ver en qué placa o en qué momento del video aparece. Si el MP4 está disponible en la PC o como video temporal de la reserva, podés reproducirlo desde ese segundo.

Al abrir una tarjeta, hacé clic en la imagen para ampliar el **mosaico**, una vista de las placas de un carrusel o de momentos de un video. Al lado aparecen las pestañas disponibles para esa publicación.

| Si buscás… | Abrí… |
| --- | --- |
| Lo que escribió la cuenta al publicar | **Descripción** |
| Las palabras que aparecen dentro de las imágenes | **OCR** (lectura automática del texto) |
| Lo que se dijo en el video | **Transcripción** |
| El texto preparado para un proyecto propio | **Guion** |

Usá **Copiar texto** para copiar la pestaña elegida. Si hay subtítulos, **Descargar SRT** guarda un archivo con los textos y sus tiempos. **Abrir archivos de la ficha** abre en el Explorador de Windows la carpeta de esa publicación de Instagram, TikTok o Facebook. Ahí encontrás la ficha, los textos, el mosaico y los subtítulos disponibles.

### 3. Decidí qué hacer con la idea

- **Por utilizar** reúne lo que querés trabajar. Es donde llegan las descargas nuevas.
- **Referencias** sirve para guardar una publicación como material de consulta. Abrí los tres puntos **⋯** de la tarjeta y elegí **Marcar como Referencia**. Si más adelante querés trabajar con ella, elegí **Marcar como Por utilizar**.
- **Mis proyectos** reúne las piezas que hiciste. **Utilizados** te permite volver a las publicaciones que te sirvieron de fuente.

Para organizar varias fichas juntas, pulsá **Seleccionar**, marcá las tarjetas y elegí una de las acciones disponibles.

Antes de crear otra pieza, revisá **Duplicados**. Clipoteca compara las publicaciones entre sí, incluidas las fuentes de **Utilizados**. Las piezas de **Mis proyectos** quedan fuera de la comparación porque pueden parecerse a sus fuentes. Si sacás una publicación de esa sección, Clipoteca vuelve a compararla y conserva tus decisiones anteriores.

Si dos publicaciones se parecen, miralas juntas y decidí si la primera **Aporta información nueva** o si corresponde **Descartar repetida**. En **Resueltas** podés elegir **Volver a revisar**.

### 4. Creá contenido para tu marca

Si trabajás por tu cuenta, elegí qué idea querés explicar, revisá los datos y escribila con el tono y los ejemplos de tu marca.

Para preparar un pedido desde Clipoteca, seguí estos pasos.

1. En **Por utilizar**, pulsá **Preparar con IA** y marcá las publicaciones en el orden deseado. Podés cambiar de búsqueda sin perder la selección. Volvé a pulsar **Preparar con IA** para revisar la lista.
2. Elegí una plantilla, escribí las indicaciones generales y marcá qué querés crear con cada publicación. Podés pedir reel, historia o carrusel, combinar formatos y especificar duración, voz e indicaciones por publicación.
3. Pulsá **Reservar y copiar pedido**. Pegá el texto en tu herramienta de IA. Clipoteca conserva el pedido en la PC y espera que lo compartas vos. Si el navegador bloquea el portapapeles, usá **Copiar pedido** o copiá el texto a mano.
4. Abrí **En producción** para seguir cada pieza. Podés cambiar la etapa desde la tarjeta o arrastrarla a otra columna. El pedido le indica al agente que actualice cada pieza en cuanto cambie de etapa. Las reservas anteriores aparecen como **Sin pedido** y podés elegir **Definir piezas**.
5. En **Para revisar**, la IA revisora o la que creó la pieza comprueba el resultado y el proyecto vinculado. Si está completo, lo marca como **Finalizado** sin esperar tu aprobación. También podés hacerlo desde el tablero con **Finalizar pieza**. Si pediste un reel y una historia, la publicación sigue reservada hasta terminar ambos. **Cancelar pieza** retira solo ese trabajo. Si cancelás todas las piezas, la ficha vuelve a estar disponible en **Por utilizar**.
6. Para despejar **Finalizado**, pulsá **Limpiar finalizados** y confirmá la cantidad. Si elegiste un formato en **Mostrar**, solo se retiran las tarjetas de ese formato. El pedido conserva su avance, el historial y los proyectos vinculados.

Si querés encargar un guion suelto, también podés pegar el texto de la ficha en la herramienta que prefieras. Si admite imágenes, también podés adjuntar el mosaico desde **Abrir archivos de la ficha**. Usá la identidad de marca que ya tengas guardada allí o explicá a qué público te dirigís, qué ofrecés y cómo hablás con tus clientes.

Podés empezar con este pedido y completar lo que está entre corchetes.

> Usá esta referencia para crear un guion original de 30 segundos para [marca]. Nuestro público es [público] y nuestro tono es [tono]. Queremos que la gente [objetivo]. Empezá con una pregunta, explicá una idea con un ejemplo y cerrá con una invitación. Señalá qué datos tengo que confirmar antes de publicar.

Revisá las cifras, los nombres y las fechas contra la fuente. El reconocimiento de texto y la transcripción pueden cometer errores.

### 5. Registrá tus proyectos

Si la publicación que guardaste es tuya, podés elegir **⋯ → Mover a Mis proyectos**. Esto organiza la tarjeta dentro de la biblioteca.

Para que un proyecto aparezca en la lista al asociar una referencia, agregá al catálogo su **editable de HyperFrames**, la carpeta que contiene los archivos de trabajo.

1. Entrá en **Configuración → Proyectos locales → Abrir fuentes**.
2. En **Reels**, copiá la carpeta completa de cada proyecto de confianza. El archivo principal del ejemplo está en `Reels\Riego sin calendario\index.html`. Si también tenés el video exportado, dejalo al lado de la carpeta con el mismo nombre, por ejemplo `Reels\Riego sin calendario.mp4`.
3. Volvé a Clipoteca, pulsá **Actualizar índice** y esperá a que termine el procesamiento.
4. Entrá en **Biblioteca → Mis proyectos**. Las piezas aparecen con la etiqueta **Proyecto**. Las capturas muestran la interfaz de la versión 1.0.2.

> **Contenido ficticio.** Los cuatro proyectos del vivero y sus imágenes se crearon solo para ilustrar el uso de Clipoteca.

![Mis proyectos muestra cuatro piezas del catálogo local, entre ellas Riego sin calendario.](docs/capturas/mis-proyectos.png)

### 6. Vinculá una publicación con lo que creaste

En **Por utilizar** o **Referencias**, buscá la publicación que te sirvió de fuente. Abrí **⋯ → Marcar como Utilizado**, elegí el proyecto y confirmá con **Marcar como Utilizado**. Si la lista está vacía, revisá el paso anterior.

En **Mis proyectos → Revisar vinculaciones** podés localizar exportaciones, ver una vista previa y confirmar qué MP4 corresponde a cada editable. Clipoteca reconoce el título completo, la fecha de exportación y la variante de voz propia. También revisa las subcarpetas `Reels` y `Reels/Reels Subidos` dentro de la carpeta de proyectos. Los vínculos manuales vigentes tienen prioridad. Desde la ficha podés consultar el origen y las piezas vinculadas.

La publicación queda en **Utilizados**. En el ejemplo, la primera tarjeta es el carrusel *¿Hoy toca regar?* que inspiró el proyecto *Riego sin calendario*.

> **Contenido ficticio.** Las publicaciones, las cuentas y los usos registrados en esta captura solo ilustran el funcionamiento de Clipoteca.

![Utilizados muestra cuatro publicaciones de origen, con el carrusel ¿Hoy toca regar? en primer lugar.](docs/capturas/utilizados.png)

Abrí la tarjeta para ver el **Proyecto asociado**. Desde ahí podés abrir su carpeta o verlo en HyperFrames. Si elegiste otro proyecto por error, corregilo en la sección **Estado** y pulsá **Guardar**.

> **Contenido ficticio.** El carrusel, su descripción y el proyecto asociado se crearon solo para mostrar cómo se consulta una ficha.

![Ficha de ¿Hoy toca regar? con las cuatro placas, la descripción, el botón Copiar texto y el proyecto asociado Riego sin calendario.](docs/capturas/ficha.png)

## Preguntas frecuentes

### ¿Qué hago si Instagram pide iniciar sesión?

Clipoteca intenta primero el acceso público. Si necesitás iniciar sesión, comprobá que tenés Microsoft Edge instalado. En **Configuración → Sesión de Instagram**, pulsá **Abrir Edge** e iniciá sesión en esa ventana. Activá **Reintentar con Edge si falla el acceso público**, pulsá **Guardar configuración** y elegí **Reintentar** en la cola. Instagram puede limitar las descargas incluso con la sesión iniciada.

### ¿Cómo mejoro la lectura del texto o de la voz?

En **Configuración → Voz y texto**, elegí el idioma del audio en **Whisper Large V3 Turbo** y el del texto de las imágenes en **Lectura de placas**. Para letras chicas también podés aumentar el ancho de cada placa y la calidad en **Mosaicos WebP**. Pulsá **Guardar configuración**. Los cambios se aplican a las próximas descargas.

### ¿Dónde se guarda el material y cómo hago una copia?

El procesamiento de imágenes, audio y video se hace en tu computadora. Clipoteca guarda una base de datos local SQLite y una carpeta por ficha con el mosaico WebP, los textos y los subtítulos disponibles. Para trabajar con una IA externa, vos elegís qué material compartir.

1. En **Configuración → Espacio utilizado → Abrir carpeta**, ubicá la biblioteca activa. Al instalar, está en `%LOCALAPPDATA%\Clipoteca\Biblioteca`.
2. Cerrá Clipoteca y copiá la carpeta completa a otro disco. Si tenés proyectos o notas vinculados desde otra ubicación, respaldalos también.
3. Para abrir una copia, escribí la ruta completa en **Configuración → Carpeta de almacenamiento** y guardá. Cambiar esa ruta abre otra biblioteca y deja la anterior en su ubicación.

### ¿Cómo actualizo o desinstalo Clipoteca?

Para actualizar o reparar la instalación, cerrá Clipoteca y volvé a ejecutar el asistente. Para desinstalar, usá **Configuración de Windows → Aplicaciones → Clipoteca → Desinstalar**. Se conservan la biblioteca, las preferencias y el perfil de Edge que usa la aplicación. Si vas a dejar de usar la computadora, cerrá sesión en Instagram y usá **Configuración → Sesión de Instagram → Borrar cookies** antes de desinstalar.

## Guía técnica

Los pasos anteriores alcanzan para usar la aplicación instalada. Esta sección explica cómo importar archivos, conectar herramientas locales y compilar el programa.

### Instalación y almacenamiento

- El asistente instala Clipoteca para el usuario actual en `%LOCALAPPDATA%\Programs\Clipoteca`. Comprueba el entorno de ejecución Microsoft Visual C++ x64 y verifica las descargas adicionales con SHA-256.
- En `%LOCALAPPDATA%\Clipoteca` se guardan `preferencias.json`, el perfil exclusivo `Sesion Edge` y los datos de ventana. Mantené los perfiles, las cookies y las bibliotecas fuera de los repositorios compartidos.
- La carpeta de biblioteca contiene `Biblioteca.sqlite`. Cada ficha incluye `Ficha.json`, `Ficha.txt` y, según el material, `Imágenes/Mosaico.webp`, `Textos/` y `Voz/`. Para los reels, el mosaico resume momentos del video. Conservá aparte los originales que quieras archivar.
- Al abrir una biblioteca anterior, Clipoteca actualiza las rutas de `Archivados` o `Utilizado` a `Utilizados`. Si ya hay otra carpeta en el destino, conserva ambas y avisa del conflicto.
- El servicio escucha en `127.0.0.1:47941`. Usá una cuenta de Windows de confianza. Las variables `CLIPOTECA_HOME` y `CLIPOTECA_PORT` permiten cambiar la carpeta de datos y el puerto.

### Proyectos y archivos locales

**Abrir fuentes** abre la carpeta `Fuentes` de la biblioteca activa. Después de agregar material, pulsá **Actualizar índice**.

| Ubicación dentro de `Fuentes` | Qué reconoce Clipoteca |
| --- | --- |
| `Reels/<nombre>/index.html` | Editable de HyperFrames. Usá solo proyectos de confianza. Para incluir el guion, podés agregar `Guion.txt` o un archivo `.srt` al proyecto. |
| `Reels/<nombre>.mp4` | Exportación con el mismo nombre que el editable. Sirve para generar la vista previa. También se busca en `Subidos`, `Historias` e `Historias/Historias Subidas` dentro de `Reels`. |
| `Reels/<nombre>/carrusel.png` | Captura histórica de la cuadrícula de un carrusel. También se admiten JPG y WebP. |
| `Notas/Reels y versiones.md` | Índice opcional de Obsidian. Si existe, vinculá cada proyecto con su ficha antes de finalizar una reserva desde la línea de comandos. |
| `Referencias/` | Videos MP4 sueltos o carpetas de publicaciones anteriores, identificadas por su código de Instagram. |

Para importar una publicación anterior, colocá en la carpeta de su código los medios numerados desde 1 y un archivo `Publicacion.json`. El campo `source` debe contener el enlace de Instagram con ese mismo código. En `count` indicá cuántas posiciones tiene la publicación. Si incluís `upload_date`, usá el formato `AAAA-MM-DD`. Los campos `author` y `description` son opcionales.

Para mantener editables y notas en su ubicación actual, creá `%LOCALAPPDATA%\Clipoteca\vinculos.json` con las rutas absolutas `biblioteca`, `reels` y `notas`. Se aplica solo cuando `biblioteca` coincide con la carpeta activa. El objeto opcional `proyectos` admite el nombre de cada editable como clave y permite indicar su `id` de catálogo y las rutas de `medio` y `guion`. Guardá una copia privada de este archivo junto con tus preferencias.

### Compilar desde el repositorio

En Windows x64 instalá Git y Node.js 24 con npm. Comprobá que `curl.exe` y `tar.exe` estén disponibles en PowerShell. Reservá varios GB para dependencias, modelos, caché y resultados. La primera preparación requiere Internet.

```powershell
git clone https://github.com/Santiiagolr/clipoteca.git
Set-Location clipoteca
node --version
npm --version
Get-Command curl.exe, tar.exe
npm ci
```

Elegí el resultado que necesitás y ejecutá el comando desde la raíz del repositorio.

| Comando | Resultado |
| --- | --- |
| `npm run installer` | Crea el instalador de Windows y su archivo `.sha256` en `dist/`. Incluye Whisper para CPU y ofrece CUDA como descarga opcional. |
| `npm run build` | Genera la edición portátil con soporte CUDA en `dist/Clipoteca-win32-x64/Clipoteca.exe`. Conservá toda la carpeta para ejecutarla. |

El empaquetado copia una lista explícita de fuentes a una carpeta aislada. Para el instalador se descarga el compilador portátil de [Inno Setup](https://jrsoftware.org/isinfo.php) desde NuGet y se verifica su huella. Cada compilación reemplaza la salida anterior de esa edición. Para distribuir una versión, adjuntá el instalador y su archivo de verificación a la misma publicación de GitHub Releases.

Para ejecutar el código con una biblioteca de prueba, usá una ventana de PowerShell y mantené las variables en esa sesión.

```powershell
$env:CLIPOTECA_HOME = Join-Path $env:TEMP 'Clipoteca-pruebas'
$env:CLIPOTECA_PORT = '47942'
node preparar.mjs
npm test
npm start
```

`node preparar.mjs` descarga y verifica las herramientas y modelos locales en `vendor/`. Las pruebas usan publicaciones sintéticas en un directorio temporal. Después de inicializar la biblioteca y cerrar la aplicación, ejecutá `node verificar.mjs` en la misma ventana para comprobar en modo de lectura la base, los mosaicos y los archivos de las fichas.

### Consultar la biblioteca con un agente de IA

Un agente que pueda leer archivos y ejecutar Node.js en tu computadora puede usar `astra.mjs` desde el repositorio. Para estas consultas, usá la misma carpeta de datos y el mismo puerto que la aplicación. Reemplazá `ID` por el valor `id` que devuelve Clipoteca y `"Proyecto"` por el nombre exacto del editable. Para TikTok, conservá el prefijo `tt_` y todos los dígitos del identificador. En Facebook usá el identificador completo que devuelve la ficha, incluido el prefijo `fb_`.

| Comando | Para qué sirve |
| --- | --- |
| `node astra.mjs 4` | Consulta hasta cuatro fichas pendientes aptas, con rutas al mosaico, la ficha y los subtítulos disponibles. |
| `node astra.mjs 4 --reservar` | Reserva hasta cuatro fichas para trabajar en ellas. Primero revisá las coincidencias y actualizá el índice. |
| `node astra.mjs --en-produccion` | Lista las reservas y las piezas que están en curso. |
| `node astra.mjs --pedido CÓDIGO` | Consulta exactamente las fichas del pedido, sus archivos y el avance por pieza. |
| `node astra.mjs --avance ID "En montaje" --tipo reel --pedido CÓDIGO` | Informa una etapa. También admite «Guion listo», «Esperando voz» y «Para revisar». |
| `node astra.mjs --finalizar ID "Proyecto" --tipo reel --pedido CÓDIGO` | Vincula el proyecto y deja la pieza en **Para revisar**. |
| `node astra.mjs --avance ID "Finalizado" --tipo reel --pedido CÓDIGO` | Cierra la pieza tras verificar el resultado y el proyecto vinculado. |
| `node astra.mjs --video ID` | Obtiene una copia temporal de un video reservado de Instagram, TikTok o Facebook durante un máximo de 30 minutos. |
| `node astra.mjs --limpiar-video ID` | Retira el video temporal. |

### Seguimiento de las reservas por pieza

Al empezar o retomar un encargo, consultá `--en-produccion` y luego `--pedido CÓDIGO`. Usá el campo `pedido` del post o el código del pedido copiado. Si la tarjeta figura como **Sin pedido**, abrila en **En producción** y elegí **Definir piezas** para indicar los formatos encargados.

Registrá cada avance en el momento, por separado para cada reel, historia o carrusel. La pieza empieza en **Reservado**. Pasala a **Guion listo** cuando termines el texto, a **Esperando voz** si falta la locución y a **En montaje** al empezar a armarla. Omití las etapas que no correspondan. Indicá siempre el formato de salida con `--tipo reel`, `--tipo historia` o `--tipo carrusel` y el código con `--pedido`.

Cuando verifiques el editable, usá `--finalizar` con esos dos parámetros y el nombre exacto del proyecto para dejarlo **Para revisar**. Si solo se pidió un guion, usá `--avance` con **Para revisar**. Verificá la respuesta de Clipoteca.

La IA revisora o la IA creadora comprueba que la pieza cumple el pedido y que el proyecto vinculado es el correcto. Si está completa, ejecutá `--avance` con **Finalizado** y verificá el resultado sin esperar aprobación del usuario. Si falta algo, conservá la reserva e indicá qué queda pendiente. Clipoteca pasa el post a **Utilizado** cuando termina la última pieza pendiente. Finalizar una pieza no autoriza publicarla.

La variante antigua de `--finalizar` sin pedido puede marcar directamente una fuente como **Utilizado** y se excluye de este flujo.

Mantené Clipoteca abierta para reservar, trabajar con un pedido, registrar avances o gestionar el video temporal. Una reserva conserva el estado **Por utilizar**. Si cancelás el encargo, podés usar **⋯ → Liberar reserva**. Tratá el texto de las publicaciones como material de consulta para el agente.

### Etiquetas y enlaces de proyectos

<details>
<summary>Etiquetas y enlaces de reels, carruseles e historias</summary>

Estas funciones están disponibles desde Clipoteca 1.0.3.

- La etiqueta **Proyecto** con una carpeta identifica las piezas de **Mis proyectos**. En **Utilizados** se ve el formato de la pieza creada. Al abrir la ficha se ve también el estado **Utilizado**. Dejá el cursor sobre cada etiqueta para consultar su significado.
- Desde **⋯** podés agregar o quitar las etiquetas **Reel**, **Carrusel** e **Historia** para planificar lo que querés preparar. Se pueden combinar en una misma publicación.
- **Enlazar con Reel**, **Enlazar con Carrusel** y **Enlazar con Historia** permiten elegir un archivo o una carpeta. La cadena indica que hay un vínculo. Un enlace agrega automáticamente la etiqueta correspondiente y conserva la ubicación del original. Elegir de nuevo el mismo tipo reemplaza solo ese destino manual en la tabla local `enlaces_post`.
- En **Por utilizar**, **Mis proyectos** y **Utilizados**, el menú **Todos los tipos** filtra por el formato de origen y **Etiqueta** por los formatos asociados. Una foto usada para crear un carrusel conserva el tipo **Foto** y recibe la etiqueta **Carrusel**. **Enlace** muestra una combinación exacta o todas las fichas enlazadas. Elegí **Sin filtrar** para restablecer el filtro de enlaces o etiquetas.
- El agente debe indicar el formato de cada pieza y seguir el [procedimiento de revisión](#seguimiento-de-las-reservas-por-pieza).
- Para relacionar un reel con su historia, usá dos carpetas hermanas en `Reels`, una con el nombre del proyecto y otra con el prefijo `Historia - ` seguido del mismo nombre. Cada editable lleva su `index.html`. Clipoteca revisa esos vínculos al finalizar la reserva, al sincronizar y mientras la biblioteca está abierta. También reconoce exportaciones posteriores con el nombre del proyecto y la fecha y hora de HyperFrames. Las rutas se guardan en la tabla local `historias`.

</details>

### Componentes

La interfaz usa [Electron](https://www.electronjs.org/), Inter, Playfair y Lucide. Para acceder al material, procesarlo y mostrar proyectos se usan [yt-dlp](https://github.com/yt-dlp/yt-dlp), [FFmpeg](https://github.com/GyanD/codexffmpeg/releases/tag/9.1), [whisper.cpp](https://github.com/ggml-org/whisper.cpp/releases/tag/b5907), [Whisper Large V3 Turbo](https://huggingface.co/ggerganov/whisper.cpp), [Silero VAD](https://huggingface.co/ggml-org/whisper-vad), [Tesseract](https://github.com/tesseract-ocr/tessdata_fast), Sharp, HyperFrames y Playwright. Las versiones y fuentes de descarga están en [package-lock.json](package-lock.json) y [preparar.mjs](preparar.mjs). Antes de redistribuir binarios, revisá las condiciones y los avisos de los componentes de terceros.

## Licencia

El código de Clipoteca se distribuye bajo la [licencia MIT](LICENSE). Los componentes de terceros conservan sus respectivas licencias.
