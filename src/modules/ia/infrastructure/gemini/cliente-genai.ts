import { GoogleGenAI } from '@google/genai'
import type { Interactions } from '@google/genai'

export type ParametrosInteraccionGemini =
  Interactions.InteractionCreateParams.CreateModelInteractionParamsNonStreaming

export type InteraccionGemini = {
  status: string | null
  outputText: string | null
  tokensEntrada: number | null
  tokensSalida: number | null
}

export interface ClienteGenAI {
  crearInteraccion(parametros: ParametrosInteraccionGemini): Promise<InteraccionGemini>
}

/**
 * Envoltura fina del SDK oficial. Permite inyectar un cliente falso en las
 * pruebas sin consumir cuota real. No crea conexiones al importar el módulo:
 * el cliente de Google se construye únicamente al llamar a esta función.
 */
export function crearClienteGenAI(claveApi: string, timeoutMs: number): ClienteGenAI {
  const cliente = new GoogleGenAI({
    apiKey: claveApi,
    httpOptions: { timeout: timeoutMs },
  })

  return {
    async crearInteraccion(parametros) {
      const interaccion = await cliente.interactions.create(parametros)
      return {
        status: interaccion.status ?? null,
        outputText: interaccion.output_text ?? null,
        tokensEntrada: interaccion.usage?.total_input_tokens ?? null,
        tokensSalida: interaccion.usage?.total_output_tokens ?? null,
      }
    },
  }
}
