import { z } from 'zod'

const MAXIMO_CARACTERES_ESQUEMA = 200

/**
 * Contrato estricto de la respuesta de Gemini. Solo contiene el texto para el
 * cliente y la señal de handoff: el módulo `ia` no extrae ni decide datos del
 * negocio. Cualquier campo desconocido o tipo incorrecto provoca el respaldo
 * determinista.
 */
export const esquemaRespuestaGeneradaIA = z.strictObject({
  respuesta: z.string().trim().max(MAXIMO_CARACTERES_ESQUEMA).nullable(),
  derivar_a_humano: z.boolean(),
})

export type RespuestaGeneradaGemini = z.infer<typeof esquemaRespuestaGeneradaIA>

/**
 * JSON Schema que se envía en `response_format`. Se mantiene alineado con el
 * esquema Zod; no se usa para validar, solo para restringir la salida del modelo.
 */
export const ESQUEMA_RESPUESTA_GEMINI_JSON = {
  type: 'object',
  properties: {
    respuesta: { type: ['string', 'null'], maxLength: MAXIMO_CARACTERES_ESQUEMA },
    derivar_a_humano: { type: 'boolean' },
  },
  required: ['respuesta', 'derivar_a_humano'],
}
