import type { RegistradorApp } from '../../../../shared/logging/registrador.js'
import type {
  EventoWebhookPendiente,
  RepositorioEventoWebhook,
} from '../../domain/ports/repositorio-evento-webhook.js'
import type { EstadoEventoWebhook } from '../../domain/types/estado-evento-webhook.js'
import {
  calcularProximoIntento,
  ESPERA_BASE_REINTENTO_EVENTO_MS,
  MAXIMO_INTENTOS_EVENTO_WEBHOOK,
} from '../../domain/types/reintentos-evento-webhook.js'
import { esquemaSync360Dialog } from '../../domain/types/payload-webhook-360dialog.js'
import { esquemaPayloadWebhookMeta } from '../../domain/types/payload-webhook.js'
import type { ProcesarPayloadWhatsApp } from './procesar-payload-whatsapp.js'

export type ResultadoProcesarEventosPendientes = {
  procesados: number
  ignorados: number
  fallidos: number
}

export type OpcionesProcesarEventosPendientes = {
  limite?: number
  ahora?: Date
  maximoIntentos?: number
  esperaBaseReintentoMs?: number
}

const LIMITE_POR_DEFECTO = 20

export class ProcesarEventosWebhookPendientes {
  constructor(
    private readonly eventos: RepositorioEventoWebhook,
    private readonly procesador: ProcesarPayloadWhatsApp,
    private readonly registrador: RegistradorApp,
  ) {}

  async ejecutar(
    opciones: OpcionesProcesarEventosPendientes = {},
  ): Promise<ResultadoProcesarEventosPendientes> {
    const ahora = opciones.ahora ?? new Date()
    const limite = opciones.limite ?? LIMITE_POR_DEFECTO
    const maximoIntentos = opciones.maximoIntentos ?? MAXIMO_INTENTOS_EVENTO_WEBHOOK
    const pendientes = await this.eventos.obtenerPendientesDeProcesar(limite, ahora)
    const resultado: ResultadoProcesarEventosPendientes = {
      procesados: 0,
      ignorados: 0,
      fallidos: 0,
    }

    for (const evento of pendientes) {
      try {
        const estado = await this.procesarEvento(evento)
        await this.eventos.marcarEstado(evento.claveEvento, estado, null)
        if (estado === 'procesado') {
          resultado.procesados += 1
        } else if (estado === 'ignorado') {
          resultado.ignorados += 1
        } else {
          resultado.fallidos += 1
        }
      } catch (error) {
        resultado.fallidos += 1
        await this.registrarFallo(evento, error, ahora, maximoIntentos, opciones)
      }
    }

    return resultado
  }

  private async registrarFallo(
    evento: EventoWebhookPendiente,
    error: unknown,
    ahora: Date,
    maximoIntentos: number,
    opciones: OpcionesProcesarEventosPendientes,
  ): Promise<void> {
    const mensaje = mensajeError(error)
    const intentos = evento.intentos + 1
    const agotoIntentos = intentos >= maximoIntentos
    const proximoIntentoEn = agotoIntentos
      ? null
      : calcularProximoIntento(
          intentos,
          ahora,
          opciones.esperaBaseReintentoMs ?? ESPERA_BASE_REINTENTO_EVENTO_MS,
        )

    await this.eventos.registrarFallo(evento.claveEvento, mensaje, proximoIntentoEn)
    this.registrador.error(
      {
        claveEvento: evento.claveEvento,
        error: mensaje,
        intentos,
        maximoIntentos,
        proximoIntentoEn: proximoIntentoEn?.toISOString() ?? null,
      },
      agotoIntentos
        ? 'evento de webhook agoto los reintentos y queda fallido'
        : 'fallo al procesar un evento de webhook; se reintentara',
    )
  }

  private async procesarEvento(evento: EventoWebhookPendiente): Promise<EstadoEventoWebhook> {
    const payload = esquemaPayloadWebhookMeta.safeParse(evento.cargaUtilOriginal)
    if (payload.success) {
      return this.procesador.procesarPayload(payload.data)
    }

    const sync = esquemaSync360Dialog.safeParse(evento.cargaUtilOriginal)
    if (sync.success) {
      this.registrador.info(
        { claveEvento: evento.claveEvento, evento: sync.data.event },
        'evento de sincronizacion de coexistencia ignorado en el procesamiento',
      )
      return 'ignorado'
    }

    this.registrador.warn(
      { claveEvento: evento.claveEvento, fuente: evento.fuente },
      'evento de webhook pendiente con carga util no reconocida',
    )
    return 'ignorado'
  }
}

function mensajeError(error: unknown): string {
  return error instanceof Error ? error.message : 'Error desconocido'
}
