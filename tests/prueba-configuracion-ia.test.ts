import { describe, expect, it } from 'vitest'
import { configuracionIA, cargarVariablesEntorno } from '../src/shared/config/variables-entorno.js'

const CUENTA = {
  codigo: 'linea-comercial',
  nombreComercial: 'Línea Comercial',
  idNumeroTelefono: '111111111111111',
  telefonoVisible: '+5210000000000',
  proveedor: '360dialog',
}

const BASE = {
  DATABASE_URL: 'postgres://postgres:postgres@localhost:5432/desitec_bot_test',
  WHATSAPP_ACCOUNTS: JSON.stringify([CUENTA]),
}

describe('configuración de IA', () => {
  it('activa la IA por defecto en modo total sin exigir GEMINI_API_KEY', () => {
    const entorno = cargarVariablesEntorno(BASE)
    const configuracion = configuracionIA(entorno)

    expect(configuracion).toEqual({
      activa: true,
      proveedor: 'gemini',
      modelo: 'gemini-3.5-flash-lite',
      claveApi: null,
      timeoutMs: 4_000,
      modo: 'total',
      maxTokensSalida: 256,
      maxTokensDia: 100_000,
      maxSolicitudesDia: 250,
      historialMaximo: 6,
    })
  })

  it('acepta las variables del contrato de IA', () => {
    const entorno = cargarVariablesEntorno({
      ...BASE,
      IA_ACTIVA: 'true',
      IA_PROVEEDOR: 'gemini',
      IA_MODELO: 'gemini-3.5-flash-lite',
      GEMINI_API_KEY: 'clave-de-prueba',
      IA_TIMEOUT_MS: '2500',
      IA_MODO: 'sombra',
      IA_MAX_TOKENS_SALIDA: '256',
    })

    expect(configuracionIA(entorno)).toMatchObject({
      activa: true,
      claveApi: 'clave-de-prueba',
      timeoutMs: 2_500,
      modo: 'sombra',
      maxTokensSalida: 256,
    })
  })

  it('acepta el presupuesto diario y el tamaño del historial', () => {
    const entorno = cargarVariablesEntorno({
      ...BASE,
      IA_MAX_TOKENS_DIA: '50000',
      IA_MAX_SOLICITUDES_DIA: '120',
      IA_HISTORIAL_MENSAJES: '4',
    })

    expect(configuracionIA(entorno)).toMatchObject({
      maxTokensDia: 50_000,
      maxSolicitudesDia: 120,
      historialMaximo: 4,
    })
  })

  it('rechaza un presupuesto diario no positivo', () => {
    expect(() => cargarVariablesEntorno({ ...BASE, IA_MAX_TOKENS_DIA: '0' })).toThrow(
      /Configuración de entorno inválida/u,
    )
  })

  it('acepta el modo total para que la IA redacte todas las respuestas', () => {
    const entorno = cargarVariablesEntorno({
      ...BASE,
      IA_ACTIVA: 'true',
      GEMINI_API_KEY: 'clave-de-prueba',
      IA_MODO: 'total',
    })

    expect(configuracionIA(entorno).modo).toBe('total')
  })

  it('activa el bot y la IA por defecto, pero permite desactivarlos por separado', () => {
    const inicial = cargarVariablesEntorno(BASE)
    expect(inicial.IA_ACTIVA).toBe(true)
    expect(inicial.WHATSAPP_BOT_ACTIVO).toBe(true)

    const sinIA = cargarVariablesEntorno({ ...BASE, IA_ACTIVA: 'false' })
    expect(sinIA.IA_ACTIVA).toBe(false)
    expect(sinIA.WHATSAPP_BOT_ACTIVO).toBe(true)

    const sinBot = cargarVariablesEntorno({ ...BASE, WHATSAPP_BOT_ACTIVO: 'false' })
    expect(sinBot.WHATSAPP_BOT_ACTIVO).toBe(false)
    expect(sinBot.IA_ACTIVA).toBe(true)
  })

  it('rechaza proveedores distintos de Gemini', () => {
    expect(() => cargarVariablesEntorno({ ...BASE, IA_PROVEEDOR: 'openai' })).toThrow(
      /Configuración de entorno inválida/u,
    )
  })

  it('rechaza un tiempo de espera fuera del rango permitido', () => {
    expect(() => cargarVariablesEntorno({ ...BASE, IA_TIMEOUT_MS: '10' })).toThrow(
      /Configuración de entorno inválida/u,
    )
  })
})
