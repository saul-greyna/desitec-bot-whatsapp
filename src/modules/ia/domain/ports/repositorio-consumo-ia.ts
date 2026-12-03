export type ConsumoIA = {
  /** Fecha en formato `YYYY-MM-DD` (UTC). */
  fecha: string
  solicitudes: number
  tokensEntrada: number
  tokensSalida: number
}

export type LimitesConsumoIA = {
  maxSolicitudes: number
  maxTokens: number
}

export type ResultadoReservaConsumoIA =
  { permitido: true; consumo: ConsumoIA } | { permitido: false; motivo: 'solicitudes' | 'tokens' }

/**
 * Presupuesto diario compartido por todos los procesos. La reserva de la
 * solicitud es atómica para que dos workers no puedan exceder el límite.
 */
export interface RepositorioConsumoIA {
  reservarSolicitud(fecha: string, limites: LimitesConsumoIA): Promise<ResultadoReservaConsumoIA>
  registrarTokens(
    fecha: string,
    tokens: { entrada: number | null; salida: number | null },
  ): Promise<void>
}
