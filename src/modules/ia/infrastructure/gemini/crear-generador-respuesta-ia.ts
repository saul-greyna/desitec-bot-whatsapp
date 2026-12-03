import type { ConfiguracionIA } from '../../../../shared/config/variables-entorno.js'
import type { RegistradorApp } from '../../../../shared/logging/registrador.js'
import type { GeneradorRespuestaIA } from '../../domain/ports/generador-respuesta-ia.js'
import { crearClienteGenAI, type ClienteGenAI } from './cliente-genai.js'
import { ProveedorGeminiRespuesta } from './proveedor-gemini-respuesta.js'

export type OpcionesCrearGeneradorIA = {
  configuracion: ConfiguracionIA
  registrador: RegistradorApp
  cliente?: ClienteGenAI
}

/**
 * Construye el generador de respuestas o devuelve `null` cuando la función está
 * desactivada o falta la credencial. La falta de `GEMINI_API_KEY` no impide
 * arrancar: se registra un aviso sin secretos y el bot sigue determinista.
 */
export function crearGeneradorRespuestaIA({
  configuracion,
  registrador,
  cliente,
}: OpcionesCrearGeneradorIA): GeneradorRespuestaIA | null {
  if (!configuracion.activa) {
    return null
  }
  if (configuracion.proveedor !== 'gemini') {
    registrador.warn(
      { proveedor: configuracion.proveedor },
      'proveedor de IA no soportado; se usa el flujo determinista',
    )
    return null
  }
  if (!configuracion.claveApi) {
    registrador.warn(
      { proveedor: 'gemini', modelo: configuracion.modelo },
      'IA activa sin GEMINI_API_KEY; se usa el flujo determinista',
    )
    return null
  }

  try {
    const clienteGenAI =
      cliente ?? crearClienteGenAI(configuracion.claveApi, configuracion.timeoutMs)
    return new ProveedorGeminiRespuesta(clienteGenAI, {
      modelo: configuracion.modelo,
      timeoutMs: configuracion.timeoutMs,
      maxTokensSalida: configuracion.maxTokensSalida,
      registrador,
    })
  } catch {
    registrador.warn(
      { proveedor: 'gemini', modelo: configuracion.modelo },
      'no se pudo inicializar el cliente de IA; se usa el flujo determinista',
    )
    return null
  }
}
