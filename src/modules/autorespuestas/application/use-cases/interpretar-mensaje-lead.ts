import type { Lead } from '../../domain/entities/lead.js'
import type { ActualizacionLead } from '../../domain/ports/repositorio-lead.js'
import type { ContextoMensajeLead } from '../../domain/types/contexto-mensaje-lead.js'
import {
  actualizacionDesdeLead,
  aplicarInterpretacion,
} from '../../domain/services/aplicar-interpretacion.js'
import {
  interpretarMensaje,
  type InterpretacionMensaje,
} from '../../domain/services/interpretar-mensaje.js'
import type { ResultadoFlujoLead } from '../../domain/services/maquina-flujo-lead.js'
import type { RegistradorApp } from '../../../../shared/logging/registrador.js'
import type {
  InterpreteConversacionalIA,
  SalidaInterpretacionIA,
} from '../ports/interprete-conversacional-ia.js'
import { ErrorIA } from '../ports/interprete-conversacional-ia.js'
import { construirEntradaIA } from '../services/entrada-interpretacion-ia.js'

export type ModoInterpretacionIA = 'sombra' | 'asistido' | 'total'

export type OpcionesEjecutarInterpretacion = {
  /**
   * Resuelve el texto que enviaría el flujo determinista para una clave. Se usa
   * solo en modo `total` como base para que la IA lo reescriba. Debe interpolar
   * únicamente variables sin datos personales.
   */
  resolverRespuestaGuion?: (
    clave: string,
    variables: Record<string, string>,
  ) => Promise<string | null>
}

export type MotivoIA =
  | 'no_aplica'
  | 'error'
  | 'sombra'
  | 'sin_mejora'
  | 'regresion'
  | 'cambio_estado'
  | 'riesgo_completado'
  | 'aclaracion_completaria'

export type DiagnosticoIA = {
  consultada: boolean
  aplicada: boolean
  motivo: MotivoIA | null
  motivoError: string | null
  intencionIA: string | null
  requiereAclaracion: boolean
  claveDeterminista: string
  claveAsistida: string | null
}

export type ResultadoInterpretacionLead = ResultadoFlujoLead & {
  diagnostico: DiagnosticoIA
  /**
   * Texto redactado por la IA para este mensaje: reescritura en modo `total`,
   * rescate en `asistido`. Es sólo el cuerpo de la respuesta: no cambia datos,
   * paso ni estado. Cuando es `null` se usa el guion determinista.
   */
  respuestaIA: string | null
}

/**
 * Claves deterministas que indican que el mensaje no se entendió o no aportó el
 * dato esperado. Sólo en esos casos se consulta a la IA.
 */
const CLAVES_QUE_JUSTIFICAN_IA = new Set([
  'nombre_invalido',
  'correo_invalido',
  'correo_ambiguo',
  'producto_invalido',
  'producto_referencia',
  'producto_referencia_vacia',
  'cantidad_invalida',
  'ubicacion_invalida',
])

/**
 * Subconjunto de claves cuyo guion determinista es un "no entendí" genérico.
 * La IA puede reemplazar ese texto, pero se excluyen las respuestas que ya
 * aportan candidatos concretos (por ejemplo `producto_referencia`).
 */
const CLAVES_SIN_RESPUESTA_DETERMINISTA = new Set([
  'nombre_invalido',
  'correo_invalido',
  'correo_ambiguo',
  'producto_invalido',
  'producto_referencia_vacia',
  'cantidad_invalida',
  'ubicacion_invalida',
])

/**
 * Orquesta interpretación determinista + IA. La IA aporta sugerencias que el
 * motor determinista vuelve a validar y redacta un texto breve para el mensaje:
 * en modo `total` reescribe la respuesta determinista; en `asistido` sólo actúa
 * como rescate cuando ese motor no puede responder. Nunca persiste, nunca envía
 * mensajes por sí misma y nunca cambia el estado del lead.
 */
export class InterpretarMensajeLead {
  constructor(
    private readonly interprete: InterpreteConversacionalIA,
    private readonly modo: ModoInterpretacionIA,
    private readonly registrador?: RegistradorApp,
  ) {}

  async ejecutar(
    contexto: ContextoMensajeLead,
    opciones: OpcionesEjecutarInterpretacion = {},
  ): Promise<ResultadoInterpretacionLead> {
    const interpretacionDeterminista = interpretarMensaje(contexto)
    const determinista = aplicarInterpretacion(contexto, interpretacionDeterminista)

    if (!debeConsultarIA(this.modo, contexto.lead, interpretacionDeterminista, determinista)) {
      return {
        ...determinista,
        respuestaIA: null,
        diagnostico: diagnosticoBase(determinista, 'no_aplica'),
      }
    }

    const respuestaGuion = await this.respuestaGuionParaIA(opciones, determinista)

    let salida: SalidaInterpretacionIA
    try {
      salida = await this.interprete.interpretar(construirEntradaIA(contexto, respuestaGuion))
    } catch (error) {
      const motivoError = error instanceof ErrorIA ? error.motivo : 'proveedor'
      this.registrador?.debug(
        {
          evento: 'interpretacion_ia_descartada',
          motivo: 'error',
          motivoError,
          claveDeterminista: determinista.claveRespuesta,
        },
        'la IA falló; se conserva la interpretación determinista',
      )
      return {
        ...determinista,
        respuestaIA: null,
        diagnostico: diagnosticoBase(determinista, 'error', {
          consultada: true,
          motivoError,
        }),
      }
    }

    const interpretacionAsistida = interpretarMensaje(contexto, salida.sugerencias)
    const asistida = aplicarInterpretacion(contexto, interpretacionAsistida)
    const base = {
      intencionIA: salida.intencion,
      requiereAclaracion: salida.requiereAclaracion,
      claveDeterminista: determinista.claveRespuesta,
      claveAsistida: asistida.claveRespuesta,
    }

    const respuesta = (resultado: ResultadoFlujoLead): string | null =>
      this.respuestaPermitida(resultado, determinista.claveRespuesta, salida)

    if (this.modo === 'sombra') {
      this.registrador?.debug(
        {
          evento: 'interpretacion_ia_sombra',
          claveDeterminista: determinista.claveRespuesta,
          claveAsistida: asistida.claveRespuesta,
          estadoDeterminista: determinista.cambios.estado,
          estadoAsistido: asistida.cambios.estado,
          intencionIA: salida.intencion,
          requiereAclaracion: salida.requiereAclaracion,
        },
        'comparación de IA en modo sombra (no se aplica)',
      )
      return {
        ...determinista,
        respuestaIA: null,
        diagnostico: {
          consultada: true,
          aplicada: false,
          motivo: 'sombra',
          motivoError: null,
          ...base,
        },
      }
    }

    if (!hayCambioRelevante(determinista.cambios, asistida.cambios)) {
      return {
        ...determinista,
        respuestaIA: respuesta(asistida),
        diagnostico: {
          consultada: true,
          aplicada: false,
          motivo: 'sin_mejora',
          motivoError: null,
          ...base,
        },
      }
    }

    if (asistida.cambios.estado !== determinista.cambios.estado) {
      const motivo: MotivoIA =
        asistida.cambios.estado === 'listo_pipedrive'
          ? salida.requiereAclaracion
            ? 'aclaracion_completaria'
            : 'riesgo_completado'
          : 'cambio_estado'
      this.registrador?.debug(
        {
          evento: 'interpretacion_ia_descartada',
          motivo,
          estadoDeterminista: determinista.cambios.estado,
          estadoAsistido: asistida.cambios.estado,
          claveDeterminista: determinista.claveRespuesta,
          claveAsistida: asistida.claveRespuesta,
        },
        'la IA intentó cambiar el estado; se conserva la interpretación determinista',
      )
      return {
        ...determinista,
        respuestaIA: respuesta(determinista),
        diagnostico: {
          consultada: true,
          aplicada: false,
          motivo,
          motivoError: null,
          ...base,
        },
      }
    }

    if (pierdeDatos(determinista.cambios, asistida.cambios)) {
      this.registrador?.debug(
        {
          evento: 'interpretacion_ia_descartada',
          motivo: 'regresion',
          claveDeterminista: determinista.claveRespuesta,
          claveAsistida: asistida.claveRespuesta,
        },
        'la IA perdería datos ya capturados; se conserva la interpretación determinista',
      )
      return {
        ...determinista,
        respuestaIA: respuesta(determinista),
        diagnostico: {
          consultada: true,
          aplicada: false,
          motivo: 'regresion',
          motivoError: null,
          ...base,
        },
      }
    }

    this.registrador?.info(
      {
        evento: 'interpretacion_ia_aplicada',
        claveDeterminista: determinista.claveRespuesta,
        claveAsistida: asistida.claveRespuesta,
        pasoActual: asistida.cambios.pasoActual,
        intencionIA: salida.intencion,
        requiereAclaracion: salida.requiereAclaracion,
      },
      'se aplicó una interpretación asistida por IA',
    )
    return {
      ...asistida,
      respuestaIA: respuesta(asistida),
      diagnostico: {
        consultada: true,
        aplicada: true,
        motivo: null,
        motivoError: null,
        ...base,
      },
    }
  }

  /**
   * Prepara el texto determinista que la IA reescribirá en modo `total`. Se
   * eliminan nombre y correo de las variables: si el guion los usa, no se envía
   * a la IA y se responderá con el guion normal para no exponer datos personales.
   */
  private async respuestaGuionParaIA(
    opciones: OpcionesEjecutarInterpretacion,
    resultado: ResultadoFlujoLead,
  ): Promise<string | null> {
    if (this.modo !== 'total' || !opciones.resolverRespuestaGuion) {
      return null
    }
    try {
      const variables = Object.fromEntries(
        Object.entries(resultado.variables).filter(
          ([clave]) => clave !== 'nombre' && clave !== 'correo',
        ),
      )
      const texto = await opciones.resolverRespuestaGuion(resultado.claveRespuesta, variables)
      const limpio = texto?.replace(/\s+/gu, ' ').trim() ?? ''
      if (limpio.length === 0) {
        return null
      }
      if (/\{\{\s*(?:nombre|correo)\s*\}\}/iu.test(limpio)) {
        return null
      }
      return limpio
    } catch (error) {
      this.registrador?.debug(
        {
          evento: 'interpretacion_ia_guion_no_disponible',
          error: error instanceof Error ? error.message : 'desconocido',
        },
        'no se pudo preparar la respuesta del guion para la IA',
      )
      return null
    }
  }

  /**
   * Decide si el texto de la IA reemplaza el cuerpo del mensaje. En `total` se
   * exige que la acción final coincida con la determinista usada para redactar
   * el texto; si las sugerencias cambiaron el resultado, el texto quedaría
   * desfasado y se usa el guion.
   */
  private respuestaPermitida(
    resultado: ResultadoFlujoLead,
    claveDeterminista: string,
    salida: SalidaInterpretacionIA,
  ): string | null {
    const texto = salida.respuesta?.trim()
    if (texto === undefined || texto.length === 0) {
      return null
    }
    if (this.modo === 'total') {
      return resultado.claveRespuesta === claveDeterminista ? texto : null
    }
    if (
      this.modo === 'asistido' &&
      CLAVES_SIN_RESPUESTA_DETERMINISTA.has(resultado.claveRespuesta)
    ) {
      return texto
    }
    return null
  }
}

function debeConsultarIA(
  modo: ModoInterpretacionIA,
  lead: Lead,
  interpretacion: InterpretacionMensaje,
  resultado: ResultadoFlujoLead,
): boolean {
  if (resultado.cambios.estado === 'listo_pipedrive') {
    return false
  }
  if (interpretacion.intencion === 'solicitud_humano') {
    return false
  }
  if (modo === 'total') {
    return true
  }
  if (interpretacion.intencion === 'saludo' || interpretacion.intencion === 'agradecimiento') {
    return false
  }
  if (CLAVES_QUE_JUSTIFICAN_IA.has(resultado.claveRespuesta)) {
    return true
  }
  return (
    interpretacion.intencion === 'correccion' &&
    !hayCambioRelevante(actualizacionDesdeLead(lead), resultado.cambios)
  )
}

function diagnosticoBase(
  resultado: ResultadoFlujoLead,
  motivo: MotivoIA,
  extra: Partial<DiagnosticoIA> = {},
): DiagnosticoIA {
  return {
    consultada: false,
    aplicada: false,
    motivo,
    motivoError: null,
    intencionIA: null,
    requiereAclaracion: false,
    claveDeterminista: resultado.claveRespuesta,
    claveAsistida: null,
    ...extra,
  }
}

type InstantaneaLead = {
  nombre: string | null
  nombreRechazado: boolean
  correo: string | null
  modelos: string | null
  cantidad: number | null
  cantidadAproximada: string | null
  ciudad: string | null
  ubicacion: ActualizacionLead['ubicacion']
  productos: ActualizacionLead['productosCatalogo']
  solicitud: string | null
  aclaracion: ActualizacionLead['aclaracionPendiente']
  paso: ActualizacionLead['pasoActual']
  estado: ActualizacionLead['estado']
}

function instantanea(cambios: ActualizacionLead): string {
  const resumen: InstantaneaLead = {
    nombre: cambios.nombre,
    nombreRechazado: cambios.nombreRechazado,
    correo: cambios.correo,
    modelos: cambios.modelos,
    cantidad: cambios.cantidad,
    cantidadAproximada: cambios.cantidadAproximada,
    ciudad: cambios.ciudad,
    ubicacion: cambios.ubicacion,
    productos: cambios.productosCatalogo,
    solicitud: cambios.solicitudProductoTexto,
    aclaracion: cambios.aclaracionPendiente,
    paso: cambios.pasoActual,
    estado: cambios.estado,
  }
  return JSON.stringify(resumen)
}

function hayCambioRelevante(anterior: ActualizacionLead, siguiente: ActualizacionLead): boolean {
  return instantanea(anterior) !== instantanea(siguiente)
}

function pierdeDatos(anterior: ActualizacionLead, siguiente: ActualizacionLead): boolean {
  if (anterior.nombre !== null && siguiente.nombre === null) {
    return true
  }
  if (anterior.correo !== null && siguiente.correo === null) {
    return true
  }
  if (anterior.modelos !== null && siguiente.modelos === null) {
    return true
  }
  if (anterior.cantidad !== null && siguiente.cantidad === null) {
    return true
  }
  if (anterior.ubicacion !== null && siguiente.ubicacion === null) {
    return true
  }
  if (anterior.solicitudProductoTexto !== null && siguiente.solicitudProductoTexto === null) {
    return true
  }
  return anterior.productosCatalogo.length > siguiente.productosCatalogo.length
}
