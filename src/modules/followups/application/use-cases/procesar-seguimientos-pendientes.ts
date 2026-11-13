import { ErrorCuentaSinToken } from '../../../../shared/errors/error-de-app.js'
import type { RepositorioSeguimientoProgramado } from '../../domain/ports/repositorio-seguimiento-programado.js'
import {
  ErrorSeguimientoNoSeguible,
  type EnviarSeguimientoProgramado,
} from './enviar-seguimiento-programado.js'

export type OpcionesProcesarSeguimientos = {
  limite?: number
  ahora?: Date
  maximoIntentos?: number
  esperaBaseReintentoMs?: number
  recuperarEnProcesoDespuesDeMs?: number
}

export type ResultadoProcesarSeguimientos = {
  procesados: number
  enviados: number
  fallidos: number
  cancelados: number
}

export const MAXIMO_INTENTOS_SEGUIMIENTO = 3
export const ESPERA_BASE_REINTENTO_SEGUIMIENTO_MS = 5 * 60_000
export const RECUPERAR_EN_PROCESO_DESPUES_MS = 10 * 60_000

export class ProcesarSeguimientosPendientes {
  constructor(
    private readonly seguimientos: RepositorioSeguimientoProgramado,
    private readonly enviarSeguimiento: EnviarSeguimientoProgramado,
  ) {}

  async ejecutar(
    opciones: OpcionesProcesarSeguimientos = {},
  ): Promise<ResultadoProcesarSeguimientos> {
    const limite = opciones.limite ?? 50
    const ahora = opciones.ahora ?? new Date()
    const maximoIntentos = opciones.maximoIntentos ?? MAXIMO_INTENTOS_SEGUIMIENTO
    const esperaBaseMs = opciones.esperaBaseReintentoMs ?? ESPERA_BASE_REINTENTO_SEGUIMIENTO_MS
    const recuperarDespuesDeMs =
      opciones.recuperarEnProcesoDespuesDeMs ?? RECUPERAR_EN_PROCESO_DESPUES_MS

    await this.seguimientos.recuperarEnProceso(
      new Date(ahora.getTime() - recuperarDespuesDeMs),
    )
    const pendientes = await this.seguimientos.reclamarPendientes(limite, ahora)

    let enviados = 0
    let fallidos = 0
    let cancelados = 0

    for (const seguimiento of pendientes) {
      try {
        const { idMensajeMeta } = await this.enviarSeguimiento.ejecutar(seguimiento)
        await this.seguimientos.marcarEnviado(seguimiento.id, idMensajeMeta, ahora)
        enviados++
      } catch (error) {
        if (error instanceof ErrorSeguimientoNoSeguible) {
          await this.seguimientos.marcarCancelado(seguimiento.id, error.message)
          cancelados++
          continue
        }

        const mensaje = mensajeDeError(error)
        if (error instanceof ErrorCuentaSinToken) {
          // Una credencial ausente no se corrige reintentando: fallo definitivo.
          await this.seguimientos.marcarFallido(seguimiento.id, mensaje)
          fallidos++
          continue
        }

        const intentos = seguimiento.intentos + 1
        if (intentos >= maximoIntentos) {
          await this.seguimientos.marcarFallido(seguimiento.id, mensaje)
        } else {
          const espera = Math.min(esperaBaseMs * 2 ** Math.min(intentos - 1, 10), 24 * 3_600_000)
          await this.seguimientos.reprogramarParaReintento(
            seguimiento.id,
            mensaje,
            new Date(ahora.getTime() + espera),
          )
        }
        fallidos++
      }
    }

    return { procesados: pendientes.length, enviados, fallidos, cancelados }
  }
}

function mensajeDeError(error: unknown): string {
  if (error instanceof Error) {
    return error.message
  }
  return 'Error desconocido'
}
