import type { EstadoEventoWebhook } from '../types/estado-evento-webhook.js'

export type EntradaRegistrarEventoWebhook = {
  claveEvento: string
  tipoObjeto: string | null
  cargaUtilOriginal: unknown
  fuente?: string
}

export type ResumenEventoWebhook = {
  id: string
  estado: EstadoEventoWebhook
}

export type EventoWebhookPendiente = {
  claveEvento: string
  fuente: string
  cargaUtilOriginal: unknown
  intentos: number
}

export interface RepositorioEventoWebhook {
  intentarRegistrar(
    entrada: EntradaRegistrarEventoWebhook,
  ): Promise<{ insertado: boolean; id: string }>
  buscarPorClaveEvento(claveEvento: string): Promise<ResumenEventoWebhook | null>
  marcarEstado(
    claveEvento: string,
    estado: EstadoEventoWebhook,
    error: string | null,
  ): Promise<void>
  /**
   * Registra un fallo e incrementa el contador de intentos. Un
   * `proximoIntentoEn` nulo marca el fallo como definitivo y deja de reintentarse.
   */
  registrarFallo(claveEvento: string, error: string, proximoIntentoEn: Date | null): Promise<void>
  obtenerPendientesDeProcesar(limite: number, ahora?: Date): Promise<EventoWebhookPendiente[]>
}
