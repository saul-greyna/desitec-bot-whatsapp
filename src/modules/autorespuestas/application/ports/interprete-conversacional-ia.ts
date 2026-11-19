import type { SugerenciasInterpretacion } from '../../domain/services/interpretar-mensaje.js'
import type { AclaracionPendiente, ContextoProductoLead } from '../../domain/types/datos-lead.js'
import type { EstadoLead } from '../../domain/types/estado-lead.js'
import type { PasoLead } from '../../domain/types/paso-lead.js'

/**
 * Datos ya persistidos que se envían al proveedor de IA con minimización:
 * nunca se incluyen el nombre ni el correo reales, solo si existen.
 */
export type DatosCapturadosIA = {
  tieneNombre: boolean
  tieneCorreo: boolean
  cantidad: number | null
  cantidadAproximada: string | null
  ciudad: string | null
}

export type EntradaInterpretacionIA = {
  texto: string
  pasoActual: PasoLead
  estado: EstadoLead
  aclaracionPendiente: AclaracionPendiente | null
  datosCapturados: DatosCapturadosIA
  productos: readonly { nombre: string; cantidad: number | null }[]
  contextoProducto: ContextoProductoLead
  /**
   * Texto que enviaría el flujo determinista para este mensaje, ya interpolado
   * y sin datos personales. Se usa como base para que la IA lo reescriba corto
   * en modo `total`; `null` cuando el guion no está disponible.
   */
  respuestaGuion: string | null
}

/**
 * Salida ya validada del proveedor. `sugerencias` usa el mismo contrato que el
 * intérprete determinista, de modo que las reglas de negocio existentes son
 * quienes aceptan o rechazan cada campo.
 */
export type SalidaInterpretacionIA = {
  sugerencias: SugerenciasInterpretacion
  /**
   * Respuesta breve redactada por la IA. En modo `asistido` solo se usa como
   * rescate cuando el motor determinista no puede responder; en modo `total`
   * reemplaza el cuerpo del mensaje cuando el resultado final es coherente con
   * el determinista. Es solo texto: no cambia datos, paso ni estado.
   */
  respuesta: string | null
  requiereAclaracion: boolean
  intencion: string | null
  referencias: readonly string[]
}

export interface InterpreteConversacionalIA {
  interpretar(entrada: EntradaInterpretacionIA): Promise<SalidaInterpretacionIA>
}

/**
 * El módulo genérico `ia` es el dueño del error para que el cortacircuitos, el
 * clasificador y ambos adaptadores compartan la misma clase. Este puerto lo
 * reexporta mientras el intérprete determinista sigue vigente.
 */
export { ErrorIA } from '../../../ia/domain/ports/generador-respuesta-ia.js'
export type { MotivoErrorIA } from '../../../ia/domain/ports/generador-respuesta-ia.js'
