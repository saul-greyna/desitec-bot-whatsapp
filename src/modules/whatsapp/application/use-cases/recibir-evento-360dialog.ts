import { comparacionSegura } from '../../../../shared/security/firma.js'
import { hashSha256 } from '../../../../shared/security/hash.js'
import { ErrorDeValidacion, ErrorNoAutorizado } from '../../../../shared/errors/error-de-app.js'
import { enmascararTelefono } from '../../../../shared/logging/registrador.js'
import type { RegistradorApp } from '../../../../shared/logging/registrador.js'
import type { RepositorioEventoWebhook } from '../../domain/ports/repositorio-evento-webhook.js'
import type { ResolverSecretoWebhookCuenta } from '../../domain/ports/resolver-secreto-webhook.js'
import {
  esquemaSync360Dialog,
  type Sync360Dialog,
} from '../../domain/types/payload-webhook-360dialog.js'
import {
  esquemaPayloadWebhookMeta,
  type PayloadWebhookMeta,
} from '../../domain/types/payload-webhook.js'

export const FUENTE_WEBHOOK_360DIALOG = '360dialog'

export type EntradaRecibirEvento360Dialog = {
  cuerpoCrudo: Buffer
  cargaUtil: unknown
  tokenCabecera: string | undefined
}

export type ResultadoRecibirEvento360Dialog = 'registrado' | 'ignorado' | 'duplicado'

type CargaUtilReconocida =
  { tipo: 'eventos'; payload: PayloadWebhookMeta } | { tipo: 'sync'; payload: Sync360Dialog }

export class RecibirEvento360Dialog {
  constructor(
    private readonly eventos: RepositorioEventoWebhook,
    private readonly secretos: ResolverSecretoWebhookCuenta,
    private readonly registrador: RegistradorApp,
  ) {}

  async ejecutar(entrada: EntradaRecibirEvento360Dialog): Promise<ResultadoRecibirEvento360Dialog> {
    const reconocida = reconocerCargaUtil(entrada.cargaUtil)
    if (!reconocida) {
      throw new ErrorDeValidacion('Carga útil de webhook de 360dialog malformada')
    }

    await this.verificarToken(reconocida, entrada.tokenCabecera)

    const claveEvento = hashSha256(entrada.cuerpoCrudo)
    const conocido = await this.eventos.buscarPorClaveEvento(claveEvento)
    if (conocido) {
      this.registrador.info({ claveEvento }, 'evento de webhook de 360dialog duplicado ignorado')
      return 'duplicado'
    }

    const tipoObjeto =
      reconocida.tipo === 'eventos'
        ? reconocida.payload.object
        : `360dialog.${reconocida.payload.event}`

    const registro = await this.eventos.intentarRegistrar({
      claveEvento,
      tipoObjeto,
      cargaUtilOriginal: entrada.cargaUtil,
      fuente: FUENTE_WEBHOOK_360DIALOG,
    })
    if (!registro.insertado) {
      this.registrador.info({ claveEvento }, 'evento de webhook de 360dialog ya registrado')
      return 'duplicado'
    }

    if (reconocida.tipo === 'sync') {
      await this.eventos.marcarEstado(claveEvento, 'ignorado', null)
      this.registrador.info(
        { claveEvento, evento: reconocida.payload.event },
        'evento de sincronizacion de coexistencia reconocido y no importado',
      )
      return 'ignorado'
    }

    this.registrador.info(
      { claveEvento, tipoObjeto },
      'evento de webhook de 360dialog persistido para procesamiento asincrono',
    )
    return 'registrado'
  }

  private async verificarToken(
    reconocida: CargaUtilReconocida,
    tokenCabecera: string | undefined,
  ): Promise<void> {
    const identificadores = extraerIdentificadores(reconocida)
    if (identificadores.length === 0) {
      throw new ErrorDeValidacion('Webhook de 360dialog sin phone_number_id')
    }

    for (const idNumeroTelefono of identificadores) {
      const secreto = await this.secretos.obtener(idNumeroTelefono)
      if (!secreto || !tokenCabecera || !comparacionSegura(tokenCabecera, secreto)) {
        this.registrador.warn(
          { idNumeroTelefono: enmascararTelefono(idNumeroTelefono) },
          'webhook de 360dialog rechazado por token de webhook invalido',
        )
        throw new ErrorNoAutorizado()
      }
    }
  }
}

function reconocerCargaUtil(cargaUtil: unknown): CargaUtilReconocida | null {
  const eventos = esquemaPayloadWebhookMeta.safeParse(cargaUtil)
  if (eventos.success) {
    return { tipo: 'eventos', payload: eventos.data }
  }
  const sync = esquemaSync360Dialog.safeParse(cargaUtil)
  if (sync.success) {
    return { tipo: 'sync', payload: sync.data }
  }
  return null
}

function extraerIdentificadores(reconocida: CargaUtilReconocida): string[] {
  const identificadores = new Set<string>()
  if (reconocida.tipo === 'sync') {
    identificadores.add(reconocida.payload.data.metadata.phone_number_id)
    return [...identificadores]
  }
  for (const entrada of reconocida.payload.entry) {
    for (const cambio of entrada.changes) {
      identificadores.add(cambio.value.metadata.phone_number_id)
    }
  }
  return [...identificadores]
}
