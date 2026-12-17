// Comparación local. La biblioteca decide qué hacer con cada candidato.
const CAMPOS = {
  titulo: 'título',
  descripcion: 'descripción',
  transcripcion: 'transcripción',
  ocr: 'OCR',
}
const VACIAS = new Set(
  (
    'al ante bajo como con contra cual cuando de del desde donde el ella en entre es esa ese ' +
    'esta este esto hasta hay la las le lo los mas me mi para por que se si sin sobre son ' +
    'su sus te tu tus un una uno unos unas vos ya seguinos comparti guarda guardalo'
  ).split(' '),
)

// Extraer antes de separar palabras para no confundir el año de una RG con una fecha.
const MESES =
  'enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre'.split(' ')
const MES = new RegExp([...MESES, 'setiembre'].join('|'))
const NUMERO = /\d+(?:[.,]\d+)*/.source
const IMPORTE = NUMERO + /(?:\s+(?:mil|millon(?:es)?)\b(?:\s+de\b)?)?/.source
const TIPOS_NORMA = ['Resolución', 'Fecha', 'Monto', 'Porcentaje']
const DATOS = new RegExp(
  [
    /(?<resolucion>\b(?:r\.?\s*g\.?|res(?:olucion)?\.?(?:\s+(?:general|gral\.?))?)\s*(?:\(?\s*(?:arca|afip|arba)\s*\)?\s*)?(?:n(?:ro|umero|o)?[.°º]*\s*)?\d+(?:\.\d{3})*(?:\s*[/-]\s*\d{2,4})?)/
      .source,
    /(?<fecha>\b(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{4}|\d{1,2}[-/]\d{1,2}(?:[-/]\d{2,4})?|\d{1,2}\.\d{1,2}\.\d{2,4})\b)/
      .source,
    String.raw`(?<calendario>\b(?:\d{1,2}\s+(?:de\s+)?)?(?:${MES.source})\b(?:\s+(?:del?\s+)?\d{4}\b)?)`,
    String.raw`(?<monto>(?:u\$s|us\$|usd|ars|\$)\s*${IMPORTE}(?:\s*(?:pesos|dolares)\b)?|${IMPORTE}\s*(?:pesos|dolares|ars|usd)\b)`,
    String.raw`(?<porcentaje>${NUMERO}\s*(?:%|por\s+ciento\b))`,
    '(?<numero>' + NUMERO + ')',
  ].join('|'),
  'gu',
)

function decimal(valor, escala = 0) {
  // Formato argentino. Se mantiene la precisión aun con importes muy grandes.
  const [entero, fraccion = ''] = valor.replace(/\.(?=\d{3}(?:[.,]|$))/g, '').split(/[.,]/)
  const unidades = entero + fraccion.padEnd(escala, '0').slice(0, escala)
  const decimales = fraccion.slice(escala).replace(/0+$/, '')
  return unidades.replace(/^0+(?=\d)/, '') + (decimales ? ',' + decimales : '')
}

function fecha(dia, mes, anio) {
  const partes = [dia, mes].filter(Boolean).map((n) => String(n).padStart(2, '0'))
  if (anio) partes.push(anio.length === 2 ? '20' + anio : anio)
  return partes.join('/')
}

function clasificar(valor, grupo) {
  if (grupo.resolucion) {
    return ['Resolución', valor.replace(/^\D+/, '').replace(/[.\s]/g, '').replace('-', '/')]
  }
  if (grupo.fecha) {
    const partes = valor.split(/[-/.]/)
    if (partes[0].length === 4) partes.reverse()
    if (partes[1].length === 4) return ['Fecha', fecha(null, ...partes)]
    return ['Fecha', fecha(...partes)]
  }
  if (grupo.calendario) {
    const mes = valor.match(MES)[0].replace('setiembre', 'septiembre')
    const dia = valor.match(/^\d+/)?.[0]
    const anio = valor.match(/\d{4}$/)?.[0]
    if (!dia && !anio) return null
    return ['Fecha', fecha(dia, MESES.indexOf(mes) + 1, anio)]
  }
  const escala = valor.includes('millon') ? 6 : valor.includes('mil') ? 3 : 0
  const cifra = decimal(valor.match(/[\d.,]+/)[0], escala)
  if (grupo.monto) return ['Monto', (/usd|us\$|u\$s|dolares/.test(valor) ? 'USD ' : '$') + cifra]
  if (grupo.porcentaje) return ['Porcentaje', cifra + '%']
  return [/^(19|20)\d{2}$/.test(cifra) ? 'Año' : 'Número', cifra]
}

function palabras(texto, datos, tipos) {
  const limpio = (texto ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/https?:\/\/\S+|@[\w.]+|\b\d{1,2}:\d\d(?::\d\d)?\b|\b(?:placa|fotograma)\s*\d+\b/g, ' ')
    .replace(DATOS, (valor, ...args) => {
      const dato = clasificar(valor, args.at(-1))
      if (!dato) return valor
      const [tipo, clave] = dato
      tipos.add(tipo)
      if (!datos.has(tipo)) datos.set(tipo, new Set())
      datos.get(tipo).add(clave)
      return ' '
    })
  return (limpio.match(/[a-z]{2,}/g) ?? []).filter((p) => !VACIAS.has(p))
}

function preparar(entrada, frecuencia) {
  const datos = new Map()
  const campos = []
  const total = []
  for (const [campo, nombre] of Object.entries(CAMPOS)) {
    const tipos = new Set()
    const tokens = palabras(entrada[campo], datos, tipos)
    if (!tokens.length) continue
    campos.push({ nombre, tokens, tipos })
    for (const token of tokens) total.push(token)
  }
  // Una publicación cuenta una sola vez para IDF, aunque se repita el guion en el OCR.
  for (const p of new Set(total)) frecuencia.set(p, (frecuencia.get(p) ?? 0) + 1)
  if (campos.length > 1)
    campos.push({ nombre: 'texto completo', tokens: total, tipos: new Set(datos.keys()) })
  return { id: entrada.id, campos, datos, imagenes: huellas(entrada.huellas) }
}

function vectorizar(documento, idf) {
  return documento.campos.map((campo) => {
    const pesos = new Map()
    for (const p of campo.tokens) pesos.set(p, (pesos.get(p) ?? 0) + 1)
    let suma = 0
    for (const [p, cantidad] of pesos) {
      const peso = (1 + Math.log(cantidad)) * idf.get(p)
      pesos.set(p, peso)
      suma += peso * peso
    }
    return { nombre: campo.nombre, tipos: campo.tipos, pesos, norma: Math.sqrt(suma) }
  })
}

function minimoTexto(comunes, x, y) {
  // El dato numérico debe estar en los mismos campos que las palabras compartidas.
  const contexto = TIPOS_NORMA.some((t) => x.tipos.has(t) && y.tipos.has(t))
  if (comunes === 1) return contexto ? 0.9 : Infinity
  if (contexto) return 0.4
  if (comunes >= 5) return 0.45
  return comunes >= 3 ? 0.58 : 0.7
}

function compararTexto(campos, previos) {
  let mejor = { texto: 0, alta: false, motivo: '' }
  for (const x of campos) {
    for (const y of previos) {
      let producto = 0
      let comunes = 0
      for (const [p, peso] of x.pesos) {
        if (!y.pesos.has(p)) continue
        producto += peso * y.pesos.get(p)
        comunes++
      }
      if (!comunes) continue
      const coseno = Math.min(1, producto / (x.norma * y.norma))
      // Evitar que un título genérico o una palabra aislada tapen una coincidencia sustancial.
      if (coseno < minimoTexto(comunes, x, y)) continue
      const texto = coseno * Math.min(1, 0.4 + 0.15 * comunes)
      const alta = comunes >= 4 && texto >= 0.8
      if (texto > mejor.texto) {
        const fuente = x.nombre === y.nombre ? x.nombre : x.nombre + ' y ' + y.nombre
        mejor = { texto, alta, motivo: 'Texto similar en ' + fuente }
      }
    }
  }
  return mejor
}

function compararNormas(a, b) {
  const coincide = (tipo) => [...(a.get(tipo) ?? [])].some((n) => b.get(tipo)?.has(n))
  if (coincide('Resolución')) return { texto: 0.5, motivo: 'Misma resolución' }
  if (coincide('Fecha') && coincide('Monto')) return { texto: 0.4, motivo: 'Misma fecha e importe' }
  return null
}

function cambios(antes, ahora) {
  const diferencias = []
  for (const tipo of new Set([...antes.keys(), ...ahora.keys()])) {
    const a = antes.get(tipo) ?? new Set()
    const b = ahora.get(tipo) ?? new Set()
    const salen = [...a].filter((n) => !b.has(n))
    const entran = [...b].filter((n) => !a.has(n))
    if (salen.length || entran.length) {
      diferencias.push(tipo + ' ' + (salen.join(' · ') || '—') + ' → ' + (entran.join(' · ') || '—'))
    }
  }
  return diferencias
}

function huellas(lista = []) {
  const resultado = []
  for (const item of lista ?? []) {
    const sha = item?.sha256?.trim().toLowerCase()
    const phash = item?.phash?.trim()
    const bits = /^[a-f\d]{16}$/i.test(phash) ? BigInt('0x' + phash) : null
    if (sha || bits !== null) resultado.push({ sha, bits })
  }
  return resultado
}

function distancia(x, y) {
  if (x.sha && x.sha === y.sha) return -1
  if (x.bits === null || y.bits === null) return Infinity
  let distintos = x.bits ^ y.bits
  let n = 0
  while (distintos && n <= 10) {
    distintos &= distintos - 1n
    n++
  }
  return n
}

function compararImagenes(a, b) {
  const pares = []
  for (const x of a) {
    for (const y of b) {
      const d = distancia(x, y)
      if (d <= 10) pares.push({ x, y, d })
    }
  }
  // Priorizar SHA idéntico y luego la menor distancia de Hamming. Cada placa se usa una vez.
  const usadas = new Set()
  let suma = 0
  let exactas = 0
  for (const { x, y, d } of pares.sort((p, q) => p.d - q.d)) {
    if (usadas.has(x) || usadas.has(y)) continue
    usadas.add(x)
    usadas.add(y)
    if (d < 0) exactas++
    suma += 1 - Math.max(0, d) / 64
  }
  const cantidad = usadas.size / 2
  const maximo = Math.max(a.length, b.length)
  const visual = suma / (maximo || 1)
  const relevante = visual >= 0.4 || (cantidad === 1 && Math.min(a.length, b.length) === 1)
  const motivo = cantidad === 1 ? 'Una imagen' : cantidad + ' imágenes'
  const tipo =
    exactas === cantidad
      ? cantidad === 1
        ? ' idéntica'
        : ' idénticas'
      : cantidad === 1
        ? ' similar'
        : ' similares'
  return { visual, relevante, motivo: motivo + tipo }
}

/** Devuelve candidatos para revisión, con diferencias en sentido anterior → actual. */
export function comparar(actual, anteriores) {
  const idf = new Map()
  const consulta = preparar(actual, idf)
  const biblioteca = anteriores.filter((e) => e.id !== actual.id).map((e) => preparar(e, idf))
  for (const [p, df] of idf) idf.set(p, 1 + Math.log((biblioteca.length + 2) / (df + 1)))
  const campos = vectorizar(consulta, idf)
  const resultados = []
  for (const previo of biblioteca) {
    let letras = compararTexto(campos, vectorizar(previo, idf))
    if (!letras.motivo) letras = compararNormas(consulta.datos, previo.datos) ?? letras
    const imagen = compararImagenes(consulta.imagenes, previo.imagenes)
    if (!letras.motivo && !imagen.relevante) continue
    const diferencias = cambios(previo.datos, consulta.datos)
    const alta = !diferencias.length && (imagen.visual >= 0.9 || letras.alta)
    const motivos = [imagen.relevante && imagen.motivo, letras.motivo]
    if (diferencias.length) motivos.push('Revisar cambios numéricos')
    resultados.push({
      id: previo.id,
      visual: imagen.visual,
      texto: letras.texto,
      nivel: alta ? 'Alta' : 'Media',
      diferencias,
      motivo: motivos.filter(Boolean).join(' · '),
    })
  }
  return resultados.sort(
    (a, b) =>
      (b.nivel === 'Alta') - (a.nivel === 'Alta') ||
      Math.max(b.visual, b.texto) - Math.max(a.visual, a.texto),
  )
}
