import { hashSha256 } from '../../../../shared/security/hash.js'
import type { RegistradorApp } from '../../../../shared/logging/registrador.js'
import type { RepositorioEventoWebhook } from '../../domain/ports/repositorio-evento-webhook.js'
import type { RepositorioEstadoMensaje } from '../../domain/ports/repositorio-estado-mensaje.js'
import type { PausadorSeguimientos } from '../ports/pausador-seguimientos.js'
import type { ProcesadorAutorespuesta } from '../ports/procesador-autorespuesta.js'
import type { EstadoEventoWebhook } from '../../domain/types/estado-evento-webhook.js'
import type { PayloadWebhookMeta } from '../../domain/types/payload-webhook.js'
import { calcularProximoIntento } from '../../domain/types/reintentos-evento-webhook.js'
import { ProcesarPayloadWhatsApp } from './procesar-payload-whatsapp.js'
import type { RegistrarMensajeEntrante } from './registrar-mensaje-entrante.js'
import type { RegistrarMensajeSalienteHumano } from './registrar-mensaje-saliente-humano.js'
import type { ResolverCuentaWhatsApp } from './resolver-cuenta-whatsapp.js'

export type EntradaRecibirEventoWhatsApp = {
  cuerpoCrudo: Buffer
  payload: PayloadWebhookMeta
}

export class RecibirEventoWhatsApp {
  private readonly procesador: ProcesarPayloadWhatsApp

  constructor(
    private readonly eventos: RepositorioEventoWebhook,
    resolverCuenta: ResolverCuentaWhatsApp,
    registrarMensajeEntrante: RegistrarMensajeEntrante,
    estadosMensaje: RepositorioEstadoMensaje,
    private readonly registrador: RegistradorApp,
    pausador?: PausadorSeguimientos,
    procesadorAutorespuesta?: ProcesadorAutorespuesta,
    registrarSalienteHumano?: RegistrarMensajeSalienteHumano,
  ) {
    this.procesador = new ProcesarPayloadWhatsApp(
      resolverCuenta,
      registrarMensajeEntrante,
      estadosMensaje,
      registrador,
      registrarSalienteHumano,
      pausador,
      procesadorAutorespuesta,
    )
  }

  async ejecutar(entrada: EntradaRecibirEventoWhatsApp): Promise<void> {
    const claveEvento = hashSha256(entrada.cuerpoCrudo)

    const conocido = await this.eventos.buscarPorClaveEvento(claveEvento)
    if (conocido && (conocido.estado === 'procesado' || conocido.estado === 'ignorado')) {
      this.registrador.info({ claveEvento }, 'evento de webhook duplicado ignorado')
      return
    }

    if (!conocido) {
      const registro = await this.eventos.intentarRegistrar({
        claveEvento,
        tipoObjeto: entrada.payload.object,
        cargaUtilOriginal: entrada.payload,
      })
      if (!registro.insertado) {
        this.registrador.info({ claveEvento }, 'evento de webhook ya registrado')
        return
      }
    }

    try {
      const estado = await this.procesar(entrada.payload)
      await this.eventos.marcarEstado(claveEvento, estado, null)
    } catch (error) {
      // El evento queda registrado con el primer reintento programado para que el
      // worker lo reprocese aunque Meta no vuelva a entregarlo.
      await this.eventos.registrarFallo(
        claveEvento,
        mensajeError(error),
        calcularProximoIntento(1, new Date()),
      )
      throw error
    }
  }

  private async procesar(payload: PayloadWebhookMeta): Promise<EstadoEventoWebhook> {
    return this.procesador.procesarPayload(payload)
  }
}

function mensajeError(error: unknown): string {
  return error instanceof Error ? error.message : 'Error desconocido'
}
