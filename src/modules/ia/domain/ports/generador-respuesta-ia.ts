import type { MensajeHistorialIA } from '../types/mensaje-historial.js'

/**
 * Entrada genérica del generador. El módulo consumidor arma las instrucciones,
 * el contexto de negocio y el historial; el módulo `ia` no conoce leads, pasos
 * ni estados.
 */
export type EntradaGenerarRespuestaIA = {
  /** Instrucciones de sistema del flujo comercial. */
  instrucciones: string
  /** Contexto de negocio ya serializado y minimizado. */
  contexto: string
  /** Mensajes recientes ya minimizados, del más antiguo al más nuevo. */
  historial: readonly MensajeHistorialIA[]
  /**
   * Texto que enviaría el motor determinista. La IA puede reescribirlo para
   * sonar natural; si es `null`, debe redactar una respuesta propia.
   */
  respuestaRespaldo: string | null
}

export type RespuestaGeneradaIA = {
  /**
   * Texto redactado por la IA. Puede ser `null` cuando solo solicita el paso a
   * un asesor humano y el consumidor usará su propio mensaje de derivación.
   */
  texto: string | null
  /**
   * La IA detectó una petición explícita de atención humana. El consumidor
   * decide y ejecuta el handoff; el módulo `ia` no cambia estados.
   */
  derivarAHumano: boolean
  tokensEntrada: number | null
  tokensSalida: number | null
}

export interface GeneradorRespuestaIA {
  generar(entrada: EntradaGenerarRespuestaIA): Promise<RespuestaGeneradaIA>
}

export type MotivoErrorIA =
  | 'configuracion'
  | 'autenticacion'
  | 'permisos'
  | 'modelo'
  | 'cuota'
  | 'red'
  | 'timeout'
  | 'respuesta_invalida'
  | 'proveedor'

/**
 * Error controlado del puerto de IA. El adaptador lo lanza para que el
 * consumidor registre un motivo estable sin exponer detalles del proveedor ni
 * del mensaje del cliente.
 */
export class ErrorIA extends Error {
  constructor(
    readonly motivo: MotivoErrorIA,
    mensaje: string,
    readonly reintentable = false,
  ) {
    super(mensaje)
    this.name = 'ErrorIA'
  }
}
