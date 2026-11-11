import type { ConfiguracionIA } from '../../../../shared/config/variables-entorno.js'
import type { RegistradorApp } from '../../../../shared/logging/registrador.js'
import type { InterpreteConversacionalIA } from '../../application/ports/interprete-conversacional-ia.js'
import type { ClienteGenAI } from './cliente-genai.js'
import { crearClienteGenAI } from './cliente-genai.js'
import { ProveedorGeminiInterpretacion } from './proveedor-gemini-interpretacion.js'

export type OpcionesCrearInterpreteIA = {
  configuracion: ConfiguracionIA
  registrador: RegistradorApp
  cliente?: ClienteGenAI
}

/**
 * Construye el adaptador de IA o devuelve `null` cuando la función está
 * desactivada o falta la credencial. La falta de `GEMINI_API_KEY` no impide
 * arrancar: se registra un aviso sin secretos y el bot sigue determinista.
 */
export function crearInterpreteIA({
  configuracion,
  registrador,
  cliente,
}: OpcionesCrearInterpreteIA): InterpreteConversacionalIA | null {
  if (!configuracion.activa) {
    if (configuracion.modo === 'total') {
      registrador.warn(
        { proveedor: 'gemini', modo: configuracion.modo },
        'IA_MODO=total con IA_ACTIVA=false; se usa el flujo determinista',
      )
    }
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
    return new ProveedorGeminiInterpretacion(clienteGenAI, {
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
