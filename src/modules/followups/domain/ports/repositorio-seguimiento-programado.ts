import type { SeguimientoProgramado } from '../entities/seguimiento-programado.js'
import type { EstadoSeguimiento } from '../types/estado-seguimiento.js'

export type EntradaProgramarSeguimiento = {
  idConversacion: string
  idReglaSeguimiento: string
  programadoPara: Date
}

export interface RepositorioSeguimientoProgramado {
  programar(entrada: EntradaProgramarSeguimiento): Promise<SeguimientoProgramado>
  /**
   * Reclama de forma atomica los seguimientos vencidos y los deja en
   * `en_proceso`. Dos workers no pueden reclamar la misma fila.
   */
  reclamarPendientes(limite: number, ahora?: Date): Promise<SeguimientoProgramado[]>
  /** Devuelve a `pendiente` los seguimientos que quedaron colgados en `en_proceso`. */
  recuperarEnProceso(antesDe: Date): Promise<number>
  marcarEnviado(id: string, idMensajeMeta: string, enviadoEn: Date): Promise<void>
  /** Marca el fallo definitivo e incrementa el contador de intentos. */
  marcarFallido(id: string, error: string): Promise<void>
  /** Reagenda el seguimiento e incrementa el contador de intentos. */
  reprogramarParaReintento(id: string, error: string, programadoPara: Date): Promise<void>
  marcarCancelado(id: string, motivo: string): Promise<void>
  cancelarPendientesPorConversacion(idConversacion: string, motivo: string): Promise<number>
  obtenerPorId(id: string): Promise<SeguimientoProgramado | null>
  cambiarEstado(id: string, estado: EstadoSeguimiento): Promise<void>
}
