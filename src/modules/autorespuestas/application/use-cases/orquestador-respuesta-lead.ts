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
import type {
  GenerarRespuestaIA,
  MotivoOmisionIA,
} from '../../../ia/application/use-cases/generar-respuesta-ia.js'
import type { MensajeHistorialIA } from '../../../ia/domain/types/mensaje-historial.js'
import type { RepositorioMensaje } from '../../../conversations/domain/ports/repositorio-mensaje.js'
import type { RegistradorApp } from '../../../../shared/logging/registrador.js'
import { construirContextoRespuestaLead, historialMinimizado } from '../services/contexto-respuesta-lead.js'

export type ModoRespuestaLead = 'sombra' | 'asistido' | 'total'

export type OpcionesOrquestarRespuestaLead = {
  idConversacion: string
  codigoCuenta: string
}

export type MotivoRespuestaIA =
  | 'no_aplica'
  | MotivoOmisionIA
  | 'sombra'
  | 'derivar_a_humano_ia'

export type DiagnosticoRespuestaLead = {
  origen: 'ia' | 'determinista'
  consultada: boolean
  motivo: MotivoRespuestaIA | null
  motivoError: string | null
  claveDeterminista: string
}

export type ResultadoOrquestacionRespuestaLead = ResultadoFlujoLead & {
  /** Texto redactado por la IA; `null` cuando se usa el guion determinista. */
  respuestaIA: string | null
  diagnostico: DiagnosticoRespuestaLead
}

/** Claves en las que el motor determinista solo tiene un "no entendí" genérico. */
const CLAVES_AMBIGUAS = new Set([
  'nombre_invalido',
  'correo_invalido',
  'correo_ambiguo',
  'producto_invalido',
  'producto_referencia_vacia',
  'cantidad_invalida',
  'cantidad_ambigua',
  'cantidad_rango',
  'cantidad_tecnica',
  'ubicacion_invalida',
])

type DecisionIA = 'no' | 'si' | 'sombra'

/**
 * Orquesta la captura determinista del lead con la redacción de la respuesta.
 * El motor de reglas es la única fuente de datos, paso y estado; el modelo solo
 * propone el texto. Si la IA falla, se agota el presupuesto o pide pasar con un
 * asesor sin que el motor lo haya detectado, se conserva el guion y el estado
 * determinista. El handoff real se decide antes de llegar aquí.
 */
export class OrquestadorRespuestaLead {
  constructor(
    private readonly generarRespuesta: GenerarRespuestaIA,
    private readonly mensajes: RepositorioMensaje,
    private readonly modo: ModoRespuestaLead,
    private readonly historialMaximo: number,
    private readonly registrador?: RegistradorApp,
  ) {}

  async ejecutar(
    contexto: ContextoMensajeLead,
    opciones: OpcionesOrquestarRespuestaLead,
  ): Promise<ResultadoOrquestacionRespuestaLead> {
    const interpretacion = interpretarMensaje(contexto)
    const determinista = aplicarInterpretacion(contexto, interpretacion)
    const base: DiagnosticoRespuestaLead = {
      origen: 'determinista',
      consultada: false,
      motivo: 'no_aplica',
      motivoError: null,
      claveDeterminista: determinista.claveRespuesta,
    }

    const decision = this.decisionIA(contexto, interpretacion, determinista)
    if (decision === 'no') {
      return { ...determinista, respuestaIA: null, diagnostico: base }
    }

    const entrada = construirContextoRespuestaLead({
      lead: contexto.lead,
      resultado: determinista,
      interpretacion,
      texto: contexto.texto,
      esPrimerMensaje: contexto.esPrimerMensaje,
    })
    const historial = await this.historial(opciones.idConversacion)
    const generada = await this.generarRespuesta.ejecutar({
      instrucciones: entrada.instrucciones,
      contexto: entrada.contexto,
      historial,
      respuestaRespaldo: null,
    })

    if (!generada.usada) {
      this.registrador?.debug(
        {
          evento: 'respuesta_lead_ia_no_usada',
          motivo: generada.motivo,
          motivoError: generada.motivoError,
          claveDeterminista: determinista.claveRespuesta,
        },
        'se usa el guion determinista para responder',
      )
      return {
        ...determinista,
        respuestaIA: null,
        diagnostico: {
          ...base,
          consultada: true,
          motivo: generada.motivo,
          motivoError: generada.motivoError,
        },
      }
    }

    if (generada.derivarAHumano) {
      this.registrador?.warn(
        {
          evento: 'respuesta_lead_derivacion_ia_descartada',
          claveDeterminista: determinista.claveRespuesta,
          codigoCuenta: opciones.codigoCuenta,
        },
        'la IA pidió atención humana; el handoff solo lo decide el motor determinista',
      )
      return {
        ...determinista,
        respuestaIA: null,
        diagnostico: {
          ...base,
          consultada: true,
          motivo: 'derivar_a_humano_ia',
        },
      }
    }

    if (decision === 'sombra') {
      this.registrador?.debug(
        {
          evento: 'respuesta_lead_ia_sombra',
          claveDeterminista: determinista.claveRespuesta,
        },
        'respuesta de IA comparada en modo sombra (no se envía)',
      )
      return {
        ...determinista,
        respuestaIA: null,
        diagnostico: { ...base, consultada: true, motivo: 'sombra' },
      }
    }

    this.registrador?.info(
      {
        evento: 'respuesta_lead_ia_aplicada',
        claveDeterminista: determinista.claveRespuesta,
        modo: this.modo,
      },
      'se envía la respuesta redactada por la IA',
    )
    return {
      ...determinista,
      respuestaIA: generada.texto,
      diagnostico: {
        origen: 'ia',
        consultada: true,
        motivo: null,
        motivoError: null,
        claveDeterminista: determinista.claveRespuesta,
      },
    }
  }

  private async historial(idConversacion: string): Promise<readonly MensajeHistorialIA[]> {
    try {
      const recientes = await this.mensajes.buscarUltimosMensajes(
        idConversacion,
        this.historialMaximo,
      )
      return historialMinimizado(recientes)
    } catch (error) {
      this.registrador?.debug(
        {
          evento: 'respuesta_lead_historial_no_disponible',
          error: error instanceof Error ? error.message : 'desconocido',
        },
        'se continúa sin historial de la conversación',
      )
      return []
    }
  }

  private decisionIA(
    contexto: ContextoMensajeLead,
    interpretacion: InterpretacionMensaje,
    resultado: ResultadoFlujoLead,
  ): DecisionIA {
    if (
      resultado.cambios.estado === 'listo_pipedrive' ||
      resultado.cambios.estado === 'en_asesor'
    ) {
      return 'no'
    }
    if (interpretacion.intencion === 'solicitud_humano') {
      return 'no'
    }
    if (this.modo === 'sombra') {
      return 'sombra'
    }
    if (this.modo === 'total') {
      return 'si'
    }
    if (CLAVES_AMBIGUAS.has(resultado.claveRespuesta)) {
      return 'si'
    }
    if (
      interpretacion.intencion === 'correccion' &&
      !cambiaDatos(contexto.lead, resultado.cambios)
    ) {
      return 'si'
    }
    return 'no'
  }
}

function cambiaDatos(lead: Lead, cambios: ActualizacionLead): boolean {
  return instantanea(actualizacionDesdeLead(lead)) !== instantanea(cambios)
}

function instantanea(cambios: ActualizacionLead): string {
  return JSON.stringify({
    nombre: cambios.nombre,
    correo: cambios.correo,
    modelos: cambios.modelos,
    cantidad: cambios.cantidad,
    ciudad: cambios.ciudad,
    ubicacion: cambios.ubicacion,
    aclaracionPendiente: cambios.aclaracionPendiente,
    productos: cambios.productosCatalogo.map((producto) => producto.nombre),
    pasoActual: cambios.pasoActual,
    estado: cambios.estado,
  })
}
