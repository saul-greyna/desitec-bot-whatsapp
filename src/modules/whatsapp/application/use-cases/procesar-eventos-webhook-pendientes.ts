import type { RegistradorApp } from '../../../../shared/logging/registrador.js'
import type {
  EventoWebhookPendiente,
  RepositorioEventoWebhook,
} from '../../domain/ports/repositorio-evento-webhook.js'
import type { EstadoEventoWebhook } from '../../domain/types/estado-evento-webhook.js'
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
    const pendientes = await this.eventos.obtenerRecibidos(opciones.limite ?? LIMITE_POR_DEFECTO)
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
        await this.eventos.marcarEstado(evento.claveEvento, 'fallido', mensajeError(error))
        this.registrador.error(
          { claveEvento: evento.claveEvento, error: mensajeError(error) },
          'fallo al procesar un evento de webhook pendiente',
        )
      }
    }

    return resultado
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
