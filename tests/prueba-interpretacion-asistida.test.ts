import { describe, expect, it } from 'vitest'
import { InterpretarMensajeLead } from '../src/modules/autorespuestas/application/use-cases/interpretar-mensaje-lead.js'
import type { Lead } from '../src/modules/autorespuestas/domain/entities/lead.js'
import { contextoProductoVacio } from '../src/modules/autorespuestas/domain/types/datos-lead.js'
import { InterpreteIAFalso, salidaIA } from './helpers/ia-falsa.js'
import { ErrorIA } from '../src/modules/autorespuestas/infrastructure/ia/errores-ia.js'

const UBICACION = {
  tipo: 'entidad' as const,
  nombreMostrado: 'Baja California',
  pais: 'México',
  entidad: 'Baja California',
  municipio: null,
  localidad: null,
  cvegeo: '02',
  completa: true,
}

const PRODUCTO = {
  nombre: 'Notifier Detector de Humo FSP-951',
  url: null,
  cantidad: 3,
}

function crearLead(overrides: Partial<Lead> = {}): Lead {
  return {
    id: 'lead-1',
    idConversacion: 'conversacion-1',
    nombre: null,
    nombreRechazado: false,
    correo: null,
    modelos: null,
    cantidad: null,
    cantidadAproximada: null,
    ciudad: null,
    ubicacion: null,
    productosCatalogo: [],
    solicitudProductoTexto: null,
    contextoProducto: contextoProductoVacio(),
    aclaracionPendiente: null,
    pasoActual: 'nombre',
    estado: 'capturando',
    completadoEn: null,
    ...overrides,
  }
}

function contexto(lead: Lead, texto: string) {
  return { lead, texto, esPrimerMensaje: false }
}

describe('InterpretarMensajeLead', () => {
  it('no consulta a la IA cuando la regla determinista ya entendió el mensaje', async () => {
    const interprete = new InterpreteIAFalso(salidaIA())
    const orquestador = new InterpretarMensajeLead(interprete, 'asistido')

    const resultado = await orquestador.ejecutar(contexto(crearLead(), 'Hola'))

    expect(interprete.entradas).toHaveLength(0)
    expect(resultado.diagnostico).toMatchObject({ consultada: false, motivo: 'no_aplica' })
  })

  it('aplica un nombre sugerido por la IA cuando el determinista no pudo validarlo', async () => {
    const interprete = new InterpreteIAFalso(salidaIA({ sugerencias: { nombre: 'Ana' } }))
    const orquestador = new InterpretarMensajeLead(interprete, 'asistido')

    const resultado = await orquestador.ejecutar(contexto(crearLead(), 'Ana 123'))

    expect(interprete.entradas).toHaveLength(1)
    expect(resultado.diagnostico).toMatchObject({ consultada: true, aplicada: true })
    expect(resultado.cambios.nombre).toBe('Ana')
    expect(resultado.cambios.pasoActual).toBe('correo')
  })

  it('en modo sombra consulta pero conserva la interpretación determinista', async () => {
    const interprete = new InterpreteIAFalso(salidaIA({ sugerencias: { nombre: 'Ana' } }))
    const orquestador = new InterpretarMensajeLead(interprete, 'sombra')

    const resultado = await orquestador.ejecutar(contexto(crearLead(), 'Ana 123'))

    expect(interprete.entradas).toHaveLength(1)
    expect(resultado.diagnostico).toMatchObject({
      consultada: true,
      aplicada: false,
      motivo: 'sombra',
    })
    expect(resultado.cambios.nombre).toBeNull()
  })

  it('conserva el determinista cuando la IA no aporta cambios', async () => {
    const interprete = new InterpreteIAFalso(salidaIA())
    const orquestador = new InterpretarMensajeLead(interprete, 'asistido')

    const resultado = await orquestador.ejecutar(contexto(crearLead(), 'Ana 123'))

    expect(resultado.diagnostico).toMatchObject({
      consultada: true,
      aplicada: false,
      motivo: 'sin_mejora',
    })
    expect(resultado.cambios.nombre).toBeNull()
  })

  it('nunca deja que la IA apruebe el paso a listo_pipedrive', async () => {
    const lead = crearLead({
      correo: 'ana@example.com',
      productosCatalogo: [PRODUCTO],
      modelos: PRODUCTO.nombre,
      cantidad: 3,
      cantidadAproximada: null,
      ciudad: UBICACION.nombreMostrado,
      ubicacion: UBICACION,
      pasoActual: 'nombre',
    })
    const interprete = new InterpreteIAFalso(salidaIA({ sugerencias: { nombre: 'Ana' } }))
    const orquestador = new InterpretarMensajeLead(interprete, 'asistido')

    const resultado = await orquestador.ejecutar(contexto(lead, 'Ana 123'))

    expect(resultado.cambios.estado).toBe('capturando')
    expect(resultado.diagnostico).toMatchObject({ consultada: true, aplicada: false })
    expect(['riesgo_completado', 'aclaracion_completaria']).toContain(resultado.diagnostico.motivo)
  })

  it('marca la aclaración cuando la IA completa el lead pero pidió aclarar', async () => {
    const lead = crearLead({
      correo: 'ana@example.com',
      productosCatalogo: [PRODUCTO],
      modelos: PRODUCTO.nombre,
      cantidad: 3,
      ciudad: UBICACION.nombreMostrado,
      ubicacion: UBICACION,
      pasoActual: 'nombre',
    })
    const interprete = new InterpreteIAFalso(
      salidaIA({ sugerencias: { nombre: 'Ana' }, requiereAclaracion: true }),
    )
    const orquestador = new InterpretarMensajeLead(interprete, 'asistido')

    const resultado = await orquestador.ejecutar(contexto(lead, 'Ana 123'))

    expect(resultado.cambios.estado).toBe('capturando')
    expect(resultado.diagnostico.motivo).toBe('aclaracion_completaria')
  })

  it('conserva el determinista cuando la IA perdería datos ya capturados', async () => {
    const lead = crearLead({
      nombre: 'Ana',
      cantidad: 10,
      pasoActual: 'correo',
    })
    const interprete = new InterpreteIAFalso(
      salidaIA({ sugerencias: { productos: [{ nombre: PRODUCTO.nombre, cantidad: null }] } }),
    )
    const orquestador = new InterpretarMensajeLead(interprete, 'asistido')

    const resultado = await orquestador.ejecutar(contexto(lead, 'FSP-951'))

    expect(interprete.entradas).toHaveLength(1)
    expect(resultado.diagnostico).toMatchObject({ aplicada: false, motivo: 'regresion' })
    expect(resultado.cambios.cantidad).toBe(10)
  })

  it('usa la respuesta de rescate cuando el determinista no puede responder', async () => {
    const rescate = 'No estoy seguro de haber entendido. ¿Me compartes tu nombre?'
    const interprete = new InterpreteIAFalso(salidaIA({ respuesta: rescate }))
    const orquestador = new InterpretarMensajeLead(interprete, 'asistido')

    const resultado = await orquestador.ejecutar(contexto(crearLead(), 'Ana 123'))

    expect(resultado.claveRespuesta).toBe('nombre_invalido')
    expect(resultado.diagnostico).toMatchObject({
      consultada: true,
      aplicada: false,
      motivo: 'sin_mejora',
    })
    expect(resultado.respuestaIA).toBe(rescate)
  })

  it('no usa la respuesta de rescate si las sugerencias permiten avanzar al determinista', async () => {
    const interprete = new InterpreteIAFalso(
      salidaIA({ sugerencias: { nombre: 'Ana' }, respuesta: 'Texto de rescate' }),
    )
    const orquestador = new InterpretarMensajeLead(interprete, 'asistido')

    const resultado = await orquestador.ejecutar(contexto(crearLead(), 'Ana 123'))

    expect(resultado.claveRespuesta).toBe('pedir_correo')
    expect(resultado.diagnostico.aplicada).toBe(true)
    expect(resultado.respuestaIA).toBeNull()
  })

  it('no usa la respuesta de rescate en modo sombra', async () => {
    const interprete = new InterpreteIAFalso(salidaIA({ respuesta: 'Texto de rescate' }))
    const orquestador = new InterpretarMensajeLead(interprete, 'sombra')

    const resultado = await orquestador.ejecutar(contexto(crearLead(), 'Ana 123'))

    expect(resultado.diagnostico.motivo).toBe('sombra')
    expect(resultado.respuestaIA).toBeNull()
  })

  it('no usa la respuesta de rescate cuando el determinista ya respondió', async () => {
    const interprete = new InterpreteIAFalso(salidaIA({ respuesta: 'Texto de rescate' }))
    const orquestador = new InterpretarMensajeLead(interprete, 'asistido')

    const resultado = await orquestador.ejecutar(contexto(crearLead(), 'Hola'))

    expect(resultado.diagnostico.motivo).toBe('no_aplica')
    expect(resultado.respuestaIA).toBeNull()
  })

  it('vuelve al determinista cuando el adaptador de IA falla', async () => {
    const interprete = new InterpreteIAFalso(new ErrorIA('cuota', 'sin cuota'))
    const orquestador = new InterpretarMensajeLead(interprete, 'asistido')

    const resultado = await orquestador.ejecutar(contexto(crearLead(), 'Ana 123'))

    expect(resultado.cambios.nombre).toBeNull()
    expect(resultado.respuestaIA).toBeNull()
    expect(resultado.diagnostico).toMatchObject({
      consultada: true,
      aplicada: false,
      motivo: 'error',
      motivoError: 'cuota',
    })
  })

  it('en modo total consulta siempre y usa la respuesta redactada por la IA', async () => {
    const respuesta = '¿Me compartes tu correo electrónico?'
    const interprete = new InterpreteIAFalso(salidaIA({ respuesta }))
    const orquestador = new InterpretarMensajeLead(interprete, 'total')
    const respuestaGuion = 'Gracias. ¿Me compartes tu correo electrónico?'

    const resultado = await orquestador.ejecutar(contexto(crearLead(), 'Ana'), {
      resolverRespuestaGuion: async () => respuestaGuion,
    })

    expect(interprete.entradas).toHaveLength(1)
    expect(interprete.entradas[0]?.respuestaGuion).toBe(respuestaGuion)
    expect(resultado.claveRespuesta).toBe('pedir_correo')
    expect(resultado.respuestaIA).toBe(respuesta)
  })

  it('en modo total reescribe también la bienvenida', async () => {
    const respuesta = 'Hola, soy el asistente de Desitec. ¿Me compartes tu nombre?'
    const interprete = new InterpreteIAFalso(salidaIA({ respuesta }))
    const orquestador = new InterpretarMensajeLead(interprete, 'total')

    const resultado = await orquestador.ejecutar(
      { ...contexto(crearLead(), 'Hola'), esPrimerMensaje: true },
      { resolverRespuestaGuion: async () => 'Hola, gracias por escribir a Desitec.' },
    )

    expect(resultado.claveRespuesta).toBe('bienvenida')
    expect(resultado.respuestaIA).toBe(respuesta)
  })

  it('en modo total descarta el texto si las sugerencias cambian la acción final', async () => {
    const interprete = new InterpreteIAFalso(
      salidaIA({
        sugerencias: { nombre: 'Ana' },
        respuesta: 'No entendí tu nombre, ¿me lo compartes?',
      }),
    )
    const orquestador = new InterpretarMensajeLead(interprete, 'total')

    const resultado = await orquestador.ejecutar(contexto(crearLead(), 'Ana 123'), {
      resolverRespuestaGuion: async () => 'No pude reconocer un nombre válido.',
    })

    expect(resultado.claveRespuesta).toBe('pedir_correo')
    expect(resultado.diagnostico.aplicada).toBe(true)
    expect(resultado.respuestaIA).toBeNull()
  })

  it('en modo total vuelve al guion cuando la IA falla', async () => {
    const interprete = new InterpreteIAFalso(new ErrorIA('cuota', 'sin cuota'))
    const orquestador = new InterpretarMensajeLead(interprete, 'total')

    const resultado = await orquestador.ejecutar(contexto(crearLead(), 'Ana'), {
      resolverRespuestaGuion: async () => '¿Me compartes tu correo?',
    })

    expect(resultado.claveRespuesta).toBe('pedir_correo')
    expect(resultado.respuestaIA).toBeNull()
    expect(resultado.diagnostico).toMatchObject({
      consultada: true,
      aplicada: false,
      motivo: 'error',
    })
  })

  it('en modo total no consulta cuando el lead queda completo', async () => {
    const lead = crearLead({
      nombre: 'Ana',
      correo: 'ana@example.com',
      productosCatalogo: [PRODUCTO],
      modelos: PRODUCTO.nombre,
      cantidad: 3,
      ciudad: UBICACION.nombreMostrado,
      ubicacion: UBICACION,
      pasoActual: 'ciudad',
    })
    const interprete = new InterpreteIAFalso(salidaIA({ respuesta: 'Texto de IA' }))
    const orquestador = new InterpretarMensajeLead(interprete, 'total')

    const resultado = await orquestador.ejecutar(contexto(lead, 'gracias'))

    expect(resultado.cambios.estado).toBe('listo_pipedrive')
    expect(interprete.entradas).toHaveLength(0)
    expect(resultado.respuestaIA).toBeNull()
  })

  it('en modo total no envía a la IA un guion con nombre o correo', async () => {
    const interprete = new InterpreteIAFalso(salidaIA({ respuesta: 'Hola' }))
    const orquestador = new InterpretarMensajeLead(interprete, 'total')

    await orquestador.ejecutar(contexto(crearLead(), 'Ana'), {
      resolverRespuestaGuion: async () => 'Hola {{nombre}}, ¿me compartes tu correo?',
    })

    expect(interprete.entradas).toHaveLength(1)
    expect(interprete.entradas[0]?.respuestaGuion).toBeNull()
  })
})
