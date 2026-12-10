import { describe, expect, it } from 'vitest'
import {
  GenerarRespuestaIA,
  type OpcionesGenerarRespuestaIA,
} from '../src/modules/ia/application/use-cases/generar-respuesta-ia.js'
import { ErrorIA } from '../src/modules/ia/domain/ports/generador-respuesta-ia.js'
import type { EntradaGenerarRespuestaIA } from '../src/modules/ia/domain/ports/generador-respuesta-ia.js'
import {
  ConsumoIAFalso,
  GeneradorRespuestaFalso,
  respuestaGenerada,
} from './helpers/ia-respuesta-falsa.js'

const FECHA = '2026-11-17'

const ENTRADA: EntradaGenerarRespuestaIA = {
  instrucciones: 'Eres el bot de Desitec.',
  contexto: '{"mensaje":"quiero cotizar"}',
  historial: [
    { autor: 'cliente', texto: 'Hola' },
    { autor: 'bot', texto: '¿Qué equipo necesitas?' },
    { autor: 'cliente', texto: 'Detectores de humo' },
  ],
  respuestaRespaldo: '¿Cuántos detectores necesitas?',
}

function opciones(overrides: Partial<OpcionesGenerarRespuestaIA> = {}): OpcionesGenerarRespuestaIA {
  return {
    activa: true,
    maxSolicitudesDia: 250,
    maxTokensDia: 100_000,
    historialMaximo: 2,
    ahora: () => new Date('2026-11-17T20:00:00.000Z'),
    ...overrides,
  }
}

function crearCaso(
  generador: GeneradorRespuestaFalso,
  consumo: ConsumoIAFalso,
  overrides: Partial<OpcionesGenerarRespuestaIA> = {},
): GenerarRespuestaIA {
  return new GenerarRespuestaIA(generador, consumo, opciones(overrides))
}

describe('GenerarRespuestaIA', () => {
  it('no consulta al proveedor ni al presupuesto cuando la IA está inactiva', async () => {
    const generador = new GeneradorRespuestaFalso(respuestaGenerada())
    const consumo = new ConsumoIAFalso({ permitido: false, motivo: 'solicitudes' })

    const resultado = await crearCaso(generador, consumo, { activa: false }).ejecutar(ENTRADA)

    expect(resultado).toEqual({ usada: false, motivo: 'inactiva', motivoError: null })
    expect(generador.entradas).toHaveLength(0)
    expect(consumo.reservas).toHaveLength(0)
  })

  it('genera la respuesta y registra los tokens reales', async () => {
    const generador = new GeneradorRespuestaFalso(respuestaGenerada())
    const consumo = new ConsumoIAFalso({
      permitido: true,
      consumo: { fecha: FECHA, solicitudes: 1, tokensEntrada: 0, tokensSalida: 0 },
    })

    const resultado = await crearCaso(generador, consumo).ejecutar(ENTRADA)

    expect(resultado).toMatchObject({
      usada: true,
      texto: '¿Me compartes tu nombre completo?',
      derivarAHumano: false,
    })
    expect(consumo.reservas).toEqual([
      { fecha: FECHA, limites: { maxSolicitudes: 250, maxTokens: 100_000 } },
    ])
    expect(consumo.tokens).toEqual([{ fecha: FECHA, entrada: 120, salida: 30 }])
  })

  it('envía solo los últimos mensajes del historial', async () => {
    const generador = new GeneradorRespuestaFalso(respuestaGenerada())
    const consumo = new ConsumoIAFalso({
      permitido: true,
      consumo: { fecha: FECHA, solicitudes: 1, tokensEntrada: 0, tokensSalida: 0 },
    })

    await crearCaso(generador, consumo).ejecutar(ENTRADA)

    expect(generador.entradas[0]?.historial).toEqual([
      { autor: 'bot', texto: '¿Qué equipo necesitas?' },
      { autor: 'cliente', texto: 'Detectores de humo' },
    ])
  })

  it('no consulta al proveedor cuando se agotaron las solicitudes del día', async () => {
    const generador = new GeneradorRespuestaFalso(respuestaGenerada())
    const consumo = new ConsumoIAFalso({ permitido: false, motivo: 'solicitudes' })

    const resultado = await crearCaso(generador, consumo).ejecutar(ENTRADA)

    expect(resultado).toEqual({
      usada: false,
      motivo: 'presupuesto_solicitudes',
      motivoError: null,
    })
    expect(generador.entradas).toHaveLength(0)
  })

  it('no consulta al proveedor cuando se agotaron los tokens del día', async () => {
    const generador = new GeneradorRespuestaFalso(respuestaGenerada())
    const consumo = new ConsumoIAFalso({ permitido: false, motivo: 'tokens' })

    const resultado = await crearCaso(generador, consumo).ejecutar(ENTRADA)

    expect(resultado).toEqual({ usada: false, motivo: 'presupuesto_tokens', motivoError: null })
    expect(generador.entradas).toHaveLength(0)
  })

  it('devuelve el motivo del error del proveedor', async () => {
    const generador = new GeneradorRespuestaFalso(new ErrorIA('timeout', 'sin respuesta'))
    const consumo = new ConsumoIAFalso({
      permitido: true,
      consumo: { fecha: FECHA, solicitudes: 1, tokensEntrada: 0, tokensSalida: 0 },
    })

    const resultado = await crearCaso(generador, consumo).ejecutar(ENTRADA)

    expect(resultado).toEqual({ usada: false, motivo: 'error', motivoError: 'timeout' })
  })

  it('descarta una respuesta vacía sin handoff y no registra tokens', async () => {
    const generador = new GeneradorRespuestaFalso(
      respuestaGenerada({ texto: '   ', derivarAHumano: false }),
    )
    const consumo = new ConsumoIAFalso({
      permitido: true,
      consumo: { fecha: FECHA, solicitudes: 1, tokensEntrada: 0, tokensSalida: 0 },
    })

    const resultado = await crearCaso(generador, consumo).ejecutar(ENTRADA)

    expect(resultado).toEqual({
      usada: false,
      motivo: 'error',
      motivoError: 'respuesta_invalida',
    })
    expect(consumo.tokens).toHaveLength(0)
  })

  it('acepta un handoff sin texto para que el consumidor use su mensaje de derivación', async () => {
    const generador = new GeneradorRespuestaFalso(
      respuestaGenerada({ texto: null, derivarAHumano: true, tokensEntrada: 10, tokensSalida: 2 }),
    )
    const consumo = new ConsumoIAFalso({
      permitido: true,
      consumo: { fecha: FECHA, solicitudes: 1, tokensEntrada: 0, tokensSalida: 0 },
    })

    const resultado = await crearCaso(generador, consumo).ejecutar(ENTRADA)

    expect(resultado).toMatchObject({ usada: true, texto: null, derivarAHumano: true })
    expect(consumo.tokens).toEqual([{ fecha: FECHA, entrada: 10, salida: 2 }])
  })

  it('normaliza el texto antes de devolverlo', async () => {
    const generador = new GeneradorRespuestaFalso(
      respuestaGenerada({ texto: '  ¿Cuántos   detectores\n necesitas?  ' }),
    )
    const consumo = new ConsumoIAFalso({
      permitido: true,
      consumo: { fecha: FECHA, solicitudes: 1, tokensEntrada: 0, tokensSalida: 0 },
    })

    const resultado = await crearCaso(generador, consumo).ejecutar(ENTRADA)

    expect(resultado).toMatchObject({ usada: true, texto: '¿Cuántos detectores necesitas?' })
  })

  it('no falla si no se pudo consultar el presupuesto', async () => {
    const generador = new GeneradorRespuestaFalso(respuestaGenerada())
    const consumo = new ConsumoIAFalso(new Error('sin conexión'))

    const resultado = await crearCaso(generador, consumo).ejecutar(ENTRADA)

    expect(resultado).toEqual({ usada: false, motivo: 'error', motivoError: 'configuracion' })
    expect(generador.entradas).toHaveLength(0)
  })

  it('conserva la respuesta válida si falla el registro de tokens', async () => {
    const generador = new GeneradorRespuestaFalso(respuestaGenerada())
    const consumo = new ConsumoIAFalso(
      {
        permitido: true,
        consumo: { fecha: FECHA, solicitudes: 1, tokensEntrada: 0, tokensSalida: 0 },
      },
      { fallarTokens: true },
    )

    const resultado = await crearCaso(generador, consumo).ejecutar(ENTRADA)

    expect(resultado).toMatchObject({ usada: true })
  })
})
