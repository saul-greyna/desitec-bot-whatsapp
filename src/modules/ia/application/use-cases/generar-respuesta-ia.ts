import type {
  EntradaGenerarRespuestaIA,
  GeneradorRespuestaIA,
  MotivoErrorIA,
} from '../../domain/ports/generador-respuesta-ia.js'
import { ErrorIA } from '../../domain/ports/generador-respuesta-ia.js'
import type {
  RepositorioConsumoIA,
  ResultadoReservaConsumoIA,
} from '../../domain/ports/repositorio-consumo-ia.js'
import { normalizarRespuestaIA } from '../../domain/services/normalizar-respuesta.js'
import type { MensajeHistorialIA } from '../../domain/types/mensaje-historial.js'
import type { RegistradorApp } from '../../../../shared/logging/registrador.js'

export type MotivoOmisionIA =
  'inactiva' | 'presupuesto_solicitudes' | 'presupuesto_tokens' | 'error'

export type ResultadoGenerarRespuestaIA =
  | {
      usada: true
      /** Texto final, ya normalizado. `null` cuando solo hay handoff. */
      texto: string | null
      derivarAHumano: boolean
      tokensEntrada: number | null
      tokensSalida: number | null
    }
  | {
      usada: false
      motivo: MotivoOmisionIA
      motivoError: MotivoErrorIA | null
    }

export type OpcionesGenerarRespuestaIA = {
  activa: boolean
  maxSolicitudesDia: number
  maxTokensDia: number
  historialMaximo: number
  ahora?: () => Date
}

/**
 * Caso de uso genérico de generación de respuestas. Antes de llamar al
 * proveedor reserva una solicitud del presupuesto diario compartido; después
 * registra los tokens reales. Cualquier fallo o respuesta vacía devuelve
 * `usada: false` para que el consumidor use su respaldo determinista.
 */
export class GenerarRespuestaIA {
  constructor(
    private readonly generador: GeneradorRespuestaIA,
    private readonly consumo: RepositorioConsumoIA,
    private readonly opciones: OpcionesGenerarRespuestaIA,
    private readonly registrador?: RegistradorApp,
  ) {}

  async ejecutar(entrada: EntradaGenerarRespuestaIA): Promise<ResultadoGenerarRespuestaIA> {
    if (!this.opciones.activa) {
      return { usada: false, motivo: 'inactiva', motivoError: null }
    }

    const fecha = fechaConsumoIA(this.ahora())

    let reserva: ResultadoReservaConsumoIA
    try {
      reserva = await this.consumo.reservarSolicitud(fecha, {
        maxSolicitudes: this.opciones.maxSolicitudesDia,
        maxTokens: this.opciones.maxTokensDia,
      })
    } catch (error) {
      this.registrador?.error(
        { evento: 'respuesta_ia_presupuesto', error: mensajeError(error) },
        'no se pudo consultar el presupuesto de IA',
      )
      return { usada: false, motivo: 'error', motivoError: 'configuracion' }
    }

    if (!reserva.permitido) {
      const motivo: MotivoOmisionIA =
        reserva.motivo === 'tokens' ? 'presupuesto_tokens' : 'presupuesto_solicitudes'
      this.registrador?.warn(
        {
          evento: 'respuesta_ia_presupuesto_agotado',
          motivo,
          fecha,
          maxSolicitudes: this.opciones.maxSolicitudesDia,
          maxTokens: this.opciones.maxTokensDia,
        },
        'presupuesto diario de IA agotado; se usa el flujo determinista',
      )
      return { usada: false, motivo, motivoError: null }
    }

    try {
      const generada = await this.generador.generar({
        ...entrada,
        historial: limitarHistorial(entrada.historial, this.opciones.historialMaximo),
      })
      const texto = normalizarRespuestaIA(generada.texto)
      if (texto === null && !generada.derivarAHumano) {
        throw new ErrorIA('respuesta_invalida', 'La IA devolvió una respuesta vacía')
      }

      await this.registrarTokens(fecha, generada.tokensEntrada, generada.tokensSalida)

      return {
        usada: true,
        texto,
        derivarAHumano: generada.derivarAHumano,
        tokensEntrada: generada.tokensEntrada,
        tokensSalida: generada.tokensSalida,
      }
    } catch (error) {
      const motivoError = error instanceof ErrorIA ? error.motivo : 'proveedor'
      this.registrador?.warn(
        { evento: 'respuesta_ia_descartada', motivoError, fecha },
        'la IA no pudo generar la respuesta; se usa el flujo determinista',
      )
      return { usada: false, motivo: 'error', motivoError }
    }
  }

  private async registrarTokens(
    fecha: string,
    tokensEntrada: number | null,
    tokensSalida: number | null,
  ): Promise<void> {
    if ((tokensEntrada ?? 0) <= 0 && (tokensSalida ?? 0) <= 0) {
      return
    }
    try {
      await this.consumo.registrarTokens(fecha, { entrada: tokensEntrada, salida: tokensSalida })
    } catch (error) {
      this.registrador?.error(
        { evento: 'respuesta_ia_tokens', error: mensajeError(error), fecha },
        'no se pudieron registrar los tokens de IA',
      )
    }
  }

  private ahora(): Date {
    return this.opciones.ahora ? this.opciones.ahora() : new Date()
  }
}

export function fechaConsumoIA(fecha: Date): string {
  return fecha.toISOString().slice(0, 10)
}

function limitarHistorial(
  historial: readonly MensajeHistorialIA[],
  maximo: number,
): readonly MensajeHistorialIA[] {
  if (maximo <= 0) {
    return []
  }
  return historial.slice(-maximo)
}

function mensajeError(error: unknown): string {
  return error instanceof Error ? error.message : 'Error desconocido'
}
