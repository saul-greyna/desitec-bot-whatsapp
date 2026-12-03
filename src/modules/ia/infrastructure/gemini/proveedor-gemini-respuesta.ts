import type {
  EntradaGenerarRespuestaIA,
  GeneradorRespuestaIA,
  RespuestaGeneradaIA,
} from '../../domain/ports/generador-respuesta-ia.js'
import type { RegistradorApp } from '../../../../shared/logging/registrador.js'
import { CortacircuitosIA } from './cortacircuitos.js'
import type { ClienteGenAI, InteraccionGemini } from './cliente-genai.js'
import { clasificarErrorIA, ErrorIA } from './errores-ia.js'
import {
  ESQUEMA_RESPUESTA_GEMINI_JSON,
  esquemaRespuestaGeneradaIA,
} from './esquema-respuesta-ia.js'

export type OpcionesProveedorGeminiRespuesta = {
  modelo: string
  timeoutMs: number
  maxTokensSalida: number
  registrador?: RegistradorApp
}

const ATRASO_REINTENTO_MS = 250

const INSTRUCCIONES_FORMATO = `Devuelve exclusivamente un objeto JSON válido con esta forma:
{"respuesta": string | null, "derivar_a_humano": boolean}
- "respuesta" es UNA sola frase en español, de máximo 160 caracteres, sin listas, emojis, saltos de línea, saludos ni despedidas.
- No repitas el saludo ni la pregunta anterior que aparezca en la conversación reciente; reformúlala si necesitas volver a pedir el mismo dato.
- Si el contexto incluye una "respuesta de respaldo", reescríbela conservando su intención y sus datos; no agregues ni omitas información.
- Si no hay respuesta de respaldo, redacta libremente la frase que haga avanzar la captura del lead, con una sola pregunta.
- "derivar_a_humano" es true solo cuando el cliente pide explícitamente hablar con una persona.
- No inventes productos, precios, existencias, plazos ni promesas comerciales.`

/**
 * Adaptador de Gemini para respuestas comerciales. Reutiliza el cliente, el
 * cortacircuitos y la clasificación de errores del módulo `ia`. No conoce el
 * modelo de leads: solo recibe instrucciones, contexto e historial ya
 * minimizados.
 */
export class ProveedorGeminiRespuesta implements GeneradorRespuestaIA {
  private readonly cortacircuitos: CortacircuitosIA

  constructor(
    private readonly cliente: ClienteGenAI,
    private readonly opciones: OpcionesProveedorGeminiRespuesta,
    cortacircuitos: CortacircuitosIA = new CortacircuitosIA(),
  ) {
    this.cortacircuitos = cortacircuitos
  }

  async generar(entrada: EntradaGenerarRespuestaIA): Promise<RespuestaGeneradaIA> {
    const motivoCorte = this.cortacircuitos.motivoActual()
    if (motivoCorte !== null) {
      this.registrador()?.debug(
        { evento: 'respuesta_ia_omitida', motivo: motivoCorte },
        'consulta de IA omitida por el cortacircuitos',
      )
      throw new ErrorIA(motivoCorte, 'El cortacircuitos de IA está abierto')
    }

    const inicio = Date.now()
    let ultimoError: ErrorIA | null = null
    let intentos = 0

    while (intentos < 2) {
      intentos += 1
      const restante = this.opciones.timeoutMs - (Date.now() - inicio)
      if (restante <= 0) {
        ultimoError = new ErrorIA('timeout', 'La IA no respondió dentro del tiempo disponible')
        break
      }
      try {
        const salida = await this.intentar(entrada, restante)
        this.cortacircuitos.registrarExito()
        this.registrador()?.info(
          {
            evento: 'respuesta_ia',
            proveedor: 'gemini',
            modelo: this.opciones.modelo,
            intentos,
            duracionMs: Date.now() - inicio,
            derivarAHumano: salida.derivarAHumano,
          },
          'respuesta de IA generada',
        )
        return salida
      } catch (error) {
        const clasificado = clasificarErrorIA(error)
        ultimoError = clasificado
        if (!clasificado.reintentable || intentos >= 2) {
          break
        }
        const disponible = this.opciones.timeoutMs - (Date.now() - inicio)
        if (disponible <= ATRASO_REINTENTO_MS) {
          break
        }
        await esperar(ATRASO_REINTENTO_MS)
      }
    }

    const errorFinal = ultimoError ?? new ErrorIA('proveedor', 'No se pudo generar una respuesta')
    this.cortacircuitos.registrarFallo(errorFinal.motivo)
    this.registrador()?.warn(
      {
        evento: 'respuesta_ia_fallo',
        proveedor: 'gemini',
        modelo: this.opciones.modelo,
        motivo: errorFinal.motivo,
        intentos,
        duracionMs: Date.now() - inicio,
      },
      'la IA no pudo generar la respuesta; se usa el respaldo determinista',
    )
    throw errorFinal
  }

  private async intentar(
    entrada: EntradaGenerarRespuestaIA,
    tiempoLimiteMs: number,
  ): Promise<RespuestaGeneradaIA> {
    const interaccion = await conTiempoLimite(
      this.cliente.crearInteraccion({
        model: this.opciones.modelo,
        input: [
          {
            type: 'user_input',
            content: [{ type: 'text', text: construirMensaje(entrada) }],
          },
        ],
        system_instruction: `${entrada.instrucciones}\n\n${INSTRUCCIONES_FORMATO}`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: ESQUEMA_RESPUESTA_GEMINI_JSON,
        },
        generation_config: {
          max_output_tokens: this.opciones.maxTokensSalida,
          thinking_level: 'minimal',
        },
        store: false,
      }),
      tiempoLimiteMs,
    )

    if (interaccion.status !== 'completed') {
      throw new ErrorIA('respuesta_invalida', 'La IA no completó la interacción')
    }
    const texto = interaccion.outputText
    if (texto === null || texto.trim().length === 0) {
      throw new ErrorIA('respuesta_invalida', 'La IA devolvió una respuesta vacía')
    }

    let json: unknown
    try {
      json = JSON.parse(texto)
    } catch {
      throw new ErrorIA('respuesta_invalida', 'La IA devolvió un JSON inválido')
    }
    const validacion = esquemaRespuestaGeneradaIA.safeParse(json)
    if (!validacion.success) {
      throw new ErrorIA('respuesta_invalida', 'La IA devolvió datos fuera del esquema')
    }

    const respuesta = validacion.data.respuesta?.trim() ?? ''
    const salida: RespuestaGeneradaIA = {
      texto: respuesta.length > 0 ? respuesta : null,
      derivarAHumano: validacion.data.derivar_a_humano,
      tokensEntrada: interaccion.tokensEntrada,
      tokensSalida: interaccion.tokensSalida,
    }
    this.registrarMetricas(salida, interaccion)
    return salida
  }

  private registrarMetricas(salida: RespuestaGeneradaIA, interaccion: InteraccionGemini): void {
    this.registrador()?.debug(
      {
        evento: 'respuesta_ia_metricas',
        modelo: this.opciones.modelo,
        tokensEntrada: interaccion.tokensEntrada,
        tokensSalida: interaccion.tokensSalida,
        derivarAHumano: salida.derivarAHumano,
      },
      'métricas de la respuesta de IA',
    )
  }

  private registrador(): RegistradorApp | undefined {
    return this.opciones.registrador
  }
}

function construirMensaje(entrada: EntradaGenerarRespuestaIA): string {
  const partes: string[] = []
  if (entrada.historial.length > 0) {
    partes.push('Conversación reciente:')
    for (const mensaje of entrada.historial) {
      partes.push(`- ${mensaje.autor}: ${mensaje.texto}`)
    }
    partes.push('')
  }
  partes.push('Contexto actual:', entrada.contexto)
  if (entrada.respuestaRespaldo !== null) {
    partes.push('', 'Respuesta de respaldo (reescríbela si aplica):', entrada.respuestaRespaldo)
  }
  return partes.join('\n')
}

function esperar(ms: number): Promise<void> {
  return new Promise((resolver) => setTimeout(resolver, ms))
}

async function conTiempoLimite<T>(promesa: Promise<T>, ms: number): Promise<T> {
  let temporizador: NodeJS.Timeout | undefined
  const limite = new Promise<never>((_, rechazar) => {
    temporizador = setTimeout(() => {
      rechazar(new ErrorIA('timeout', 'La IA excedió el tiempo límite'))
    }, ms)
  })
  try {
    return await Promise.race([promesa, limite])
  } finally {
    if (temporizador !== undefined) {
      clearTimeout(temporizador)
    }
  }
}
