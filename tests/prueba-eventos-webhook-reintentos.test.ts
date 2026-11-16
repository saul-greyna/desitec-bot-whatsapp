import { describe, expect, it } from 'vitest'
import { AlmacenEnMemoria, RepositorioEventoWebhookEnMemoria } from './helpers/en-memoria.js'
import { ProcesarEventosWebhookPendientes } from '../src/modules/whatsapp/application/use-cases/procesar-eventos-webhook-pendientes.js'
import type { ProcesarPayloadWhatsApp } from '../src/modules/whatsapp/application/use-cases/procesar-payload-whatsapp.js'
import { crearRegistrador } from '../src/shared/logging/registrador.js'

const REGISTRADOR = crearRegistrador('silent')

function crearProcesadorQueFalla(veces = Number.POSITIVE_INFINITY): {
  procesador: ProcesarPayloadWhatsApp
  llamadas: () => number
} {
  let llamadas = 0
  const procesador = {
    procesarPayload: async () => {
      llamadas += 1
      if (llamadas <= veces) {
        throw new Error('boom')
      }
      return 'procesado'
    },
  } as unknown as ProcesarPayloadWhatsApp
  return { procesador, llamadas: () => llamadas }
}

async function sembrarEvento(almacen: AlmacenEnMemoria): Promise<void> {
  await new RepositorioEventoWebhookEnMemoria(almacen).intentarRegistrar({
    claveEvento: 'evento-1',
    tipoObjeto: 'whatsapp_business_account',
    cargaUtilOriginal: { object: 'whatsapp_business_account', entry: [] },
    fuente: '360dialog',
  })
}

describe('ProcesarEventosWebhookPendientes: reintentos', () => {
  it('reintenta con backoff y deja de intentar al agotar el máximo', async () => {
    const almacen = new AlmacenEnMemoria()
    await sembrarEvento(almacen)
    const { procesador, llamadas } = crearProcesadorQueFalla()
    const procesar = new ProcesarEventosWebhookPendientes(
      new RepositorioEventoWebhookEnMemoria(almacen),
      procesador,
      REGISTRADOR,
    )
    const ahora = new Date('2026-01-01T00:00:00.000Z')

    const primero = await procesar.ejecutar({
      ahora,
      maximoIntentos: 2,
      esperaBaseReintentoMs: 60_000,
    })

    expect(primero).toEqual({ procesados: 0, ignorados: 0, fallidos: 1 })
    expect(almacen.eventos[0]).toMatchObject({
      estado: 'fallido',
      intentos: 1,
      proximoIntentoEn: new Date(ahora.getTime() + 60_000),
    })

    const antesDelReintento = await procesar.ejecutar({ ahora })
    expect(antesDelReintento).toEqual({ procesados: 0, ignorados: 0, fallidos: 0 })

    const segundo = await procesar.ejecutar({
      ahora: new Date(ahora.getTime() + 60_000),
      maximoIntentos: 2,
    })

    expect(segundo).toEqual({ procesados: 0, ignorados: 0, fallidos: 1 })
    expect(almacen.eventos[0]).toMatchObject({
      estado: 'fallido',
      intentos: 2,
      proximoIntentoEn: null,
    })

    const definitivo = await procesar.ejecutar({
      ahora: new Date(ahora.getTime() + 86_400_000),
      maximoIntentos: 2,
    })

    expect(definitivo).toEqual({ procesados: 0, ignorados: 0, fallidos: 0 })
    expect(llamadas()).toBe(2)
  })

  it('marca procesado si un reintento tiene éxito', async () => {
    const almacen = new AlmacenEnMemoria()
    await sembrarEvento(almacen)
    const { procesador } = crearProcesadorQueFalla(1)
    const procesar = new ProcesarEventosWebhookPendientes(
      new RepositorioEventoWebhookEnMemoria(almacen),
      procesador,
      REGISTRADOR,
    )
    const ahora = new Date('2026-01-01T00:00:00.000Z')

    await procesar.ejecutar({ ahora, esperaBaseReintentoMs: 60_000 })
    const segundo = await procesar.ejecutar({
      ahora: new Date(ahora.getTime() + 60_000),
    })

    expect(segundo).toEqual({ procesados: 1, ignorados: 0, fallidos: 0 })
    expect(almacen.eventos[0]).toMatchObject({
      estado: 'procesado',
      intentos: 1,
      proximoIntentoEn: null,
    })
  })
})
