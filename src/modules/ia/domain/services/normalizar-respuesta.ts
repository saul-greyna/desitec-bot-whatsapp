/**
 * Límite del texto que se envía al cliente. Una sola frase corta reduce el
 * consumo de tokens y mantiene el tono del bot.
 */
export const MAXIMO_CARACTERES_RESPUESTA_IA = 160

/**
 * Normaliza la respuesta de la IA: colapsa espacios y saltos de línea, se queda
 * con una sola frase útil, recorta a 160 caracteres y devuelve `null` si no
 * queda texto. El recorte prefiere el final de una frase completa.
 */
export function normalizarRespuestaIA(texto: string | null | undefined): string | null {
  if (texto === null || texto === undefined) {
    return null
  }
  const limpio = texto.replace(/\s+/gu, ' ').trim()
  if (limpio.length === 0) {
    return null
  }

  const frase = primeraFraseUtil(limpio)
  if (frase.length <= MAXIMO_CARACTERES_RESPUESTA_IA) {
    return frase
  }

  const recorte = frase.slice(0, MAXIMO_CARACTERES_RESPUESTA_IA)
  const finFrase = Math.max(
    recorte.lastIndexOf('.'),
    recorte.lastIndexOf('?'),
    recorte.lastIndexOf('!'),
  )
  if (finFrase >= 40) {
    return recorte.slice(0, finFrase + 1).trim()
  }
  const ultimoEspacio = recorte.lastIndexOf(' ')
  const corto = ultimoEspacio >= 40 ? recorte.slice(0, ultimoEspacio) : recorte
  const resultado = corto.replace(/[\s,;:.-]+$/u, '').trim()
  return resultado.length > 0 ? resultado : null
}

/**
 * El modelo debe responder con una sola frase. Si devuelve varias, se prefiere
 * la última pregunta (o exclamación) para no perder el dato que se está pidiendo;
 * si no hay ninguna, se conserva la primera frase informativa o, en su defecto,
 * la más larga.
 */
function primeraFraseUtil(texto: string): string {
  const coincidencias = texto.match(/[^.!?]+[.!?]*/gu)
  if (coincidencias === null) {
    return texto
  }
  const frases = coincidencias.map((frase) => frase.trim()).filter((frase) => frase.length > 0)
  const primera = frases[0]
  if (primera === undefined || frases.length === 1) {
    return texto
  }

  const ultimaPregunta = frases.filter((frase) => frase.endsWith('?')).at(-1)
  if (ultimaPregunta !== undefined) {
    return ultimaPregunta
  }
  const ultimaExclamacion = frases.filter((frase) => frase.endsWith('!')).at(-1)
  if (ultimaExclamacion !== undefined) {
    return ultimaExclamacion
  }
  if (primera.length >= 20) {
    return primera
  }
  return frases.reduce((mejor, frase) => (frase.length > mejor.length ? frase : mejor), primera)
}
