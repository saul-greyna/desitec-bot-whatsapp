import { actualizacionDesdeLead } from '../../domain/services/aplicar-interpretacion.js'
import { clavePedirPaso, procesarMensajeLead } from '../../domain/services/maquina-flujo-lead.js'
import { esSolicitudDeHumano } from '../../domain/services/detectar-solicitud-humano.js'
import { extraerUbicacionMensaje } from '../../domain/services/extraer-datos-lead.js'
import type { EntradaGuion } from '../../domain/entities/entrada-guion.js'
import type { Lead } from '../../domain/entities/lead.js'
import type { RepositorioLead } from '../../domain/ports/repositorio-lead.js'
import type { RepositorioGuionLead } from '../../domain/ports/repositorio-guion-lead.js'
import type { EnviarMensajeSaliente } from '../../../whatsapp/application/use-cases/enviar-mensaje-saliente.js'
import type { EntradaProcesarAutorespuesta } from '../../../whatsapp/application/ports/procesador-autorespuesta.js'
import type { PausadorSeguimientos } from '../../../whatsapp/application/ports/pausador-seguimientos.js'
import type { RegistradorApp } from '../../../../shared/logging/registrador.js'
import { interpolarVariables } from '../../../../shared/texto/interpolar-variables.js'
import { coincideNumeroWhatsApp } from '../../../../shared/security/validadores.js'
import type { InterpretarMensajeLead } from './interpretar-mensaje-lead.js'
import type { OrquestadorRespuestaLead } from './orquestador-respuesta-lead.js'

export class ErrorGuionLeadNoEncontrado extends Error {
  constructor(clave: string) {
    super(`No hay una entrada activa del guion para la clave ${clave}`)
    this.name = 'ErrorGuionLeadNoEncontrado'
  }
}

export class ProcesarMensajeAutorespuesta {
  constructor(
    private readonly leads: RepositorioLead,
    private readonly guion: RepositorioGuionLead,
    private readonly enviarMensaje: EnviarMensajeSaliente,
    private readonly numerosPermitidos: readonly string[] = [],
    private readonly pausador?: PausadorSeguimientos,
    private readonly registrador?: RegistradorApp,
    /** Intérprete antiguo; se conserva solo para llamadas existentes. */
    private readonly interpretarLead?: InterpretarMensajeLead,
    /** Nueva orquestación: el motor decide los datos y la IA redacta el texto. */
    private readonly orquestador?: OrquestadorRespuestaLead,
  ) {}

  async procesar(entrada: EntradaProcesarAutorespuesta): Promise<void> {
    if (!this.numeroPermitido(entrada.idWa)) {
      return
    }

    const lead = await this.leads.buscarPorConversacion(entrada.idConversacion)
    if (lead?.estado === 'en_asesor') {
      return
    }

    if (entrada.texto !== null && esSolicitudDeHumano(entrada.texto)) {
      await this.derivarAHumano(entrada, lead)
      return
    }

    if (!lead) {
      const creado = await this.leads.crear({ idConversacion: entrada.idConversacion })
      if (entrada.texto === null) {
        await this.responder(entrada, 'bienvenida')
        return
      }
      await this.procesarTexto(entrada, creado, true)
      return
    }

    if (lead.estado !== 'capturando' && lead.estado !== 'fuera_de_cobertura') {
      return
    }

    if (entrada.texto === null) {
      if (lead.estado === 'capturando') {
        await this.responder(entrada, clavePedirPaso(lead.pasoActual))
      }
      return
    }

    if (lead.estado === 'fuera_de_cobertura') {
      const ubicacion = extraerUbicacionMensaje(entrada.texto, {
        aceptarTextoSimple: true,
        buscarEnTexto: true,
      })
      if (ubicacion.tipo === 'incompleta') {
        await this.responder(entrada, 'ubicacion_incompleta', {
          ciudad: ubicacion.ubicacion.nombreMostrado,
        })
        return
      }
      if (ubicacion.tipo === 'ambigua') {
        await this.responder(entrada, 'ubicacion_ambigua', {
          candidatos: ubicacion.candidatos.map((candidato) => candidato.nombreMostrado).join('; '),
        })
        return
      }
      if (ubicacion.tipo === 'extranjera') {
        await this.responder(entrada, 'fuera_de_cobertura')
        return
      }
      if (ubicacion.tipo !== 'mexicana') {
        return
      }
    }

    await this.procesarTexto(entrada, lead, false)
  }

  private async procesarTexto(
    entrada: EntradaProcesarAutorespuesta,
    lead: Lead,
    esPrimerMensaje: boolean,
  ): Promise<void> {
    if (entrada.texto === null) {
      return
    }

    const resultado = this.orquestador
      ? await this.orquestador.ejecutar(
          {
            lead,
            texto: entrada.texto,
            esPrimerMensaje,
          },
          {
            idConversacion: entrada.idConversacion,
            codigoCuenta: entrada.codigoCuenta,
          },
        )
      : this.interpretarLead
        ? await this.interpretarLead.ejecutar(
            {
              lead,
              texto: entrada.texto,
              esPrimerMensaje,
            },
            {
              resolverRespuestaGuion: async (clave, variables) => {
                const guion = await this.buscarGuion(clave)
                if (!guion) {
                  return null
                }
                return interpolarVariables(guion.texto, variables)
              },
            },
          )
        : procesarMensajeLead({
            lead,
            texto: entrada.texto,
            esPrimerMensaje,
          })

    await this.leads.actualizar(lead.id, resultado.cambios)
    const respuestaIA =
      'respuestaIA' in resultado && typeof resultado.respuestaIA === 'string'
        ? resultado.respuestaIA
        : null
    await this.responder(entrada, resultado.claveRespuesta, resultado.variables, respuestaIA)
  }

  private async derivarAHumano(
    entrada: EntradaProcesarAutorespuesta,
    lead: Lead | null,
  ): Promise<void> {
    const actual = lead ?? (await this.leads.crear({ idConversacion: entrada.idConversacion }))
    await this.leads.actualizar(actual.id, {
      ...actualizacionDesdeLead(actual),
      estado: 'en_asesor',
    })
    await this.pausarSeguimientos(entrada.idConversacion)
    this.registrador?.info(
      {
        idConversacion: entrada.idConversacion,
        codigoCuenta: entrada.codigoCuenta,
        pasoActual: actual.pasoActual,
      },
      'lead derivado a asesor',
    )
    await this.responder(entrada, 'paso_a_asesor')
  }

  private async pausarSeguimientos(idConversacion: string): Promise<void> {
    if (!this.pausador) {
      return
    }
    try {
      await this.pausador.pausarPorRespuesta(idConversacion, 'cliente')
    } catch (error) {
      this.registrador?.error(
        { idConversacion, error: mensajeError(error) },
        'no se pudieron pausar los seguimientos al derivar a asesor',
      )
    }
  }

  private numeroPermitido(idWa: string): boolean {
    if (this.numerosPermitidos.length === 0) {
      return true
    }
    return this.numerosPermitidos.some((numero) => coincideNumeroWhatsApp(numero, idWa))
  }

  private async buscarGuion(clave: string): Promise<EntradaGuion | null> {
    const guion = await this.guion.buscarActivaPorClave(clave)
    if (guion || clave !== 'productos_agregados') {
      return guion
    }
    return this.guion.buscarActivaPorClave('producto_agregado')
  }

  private async responder(
    entrada: EntradaProcesarAutorespuesta,
    clave: string,
    variables: Record<string, string> = {},
    respuestaIA: string | null = null,
  ): Promise<void> {
    const guion = await this.buscarGuion(clave)
    const redactada = respuestaIA?.trim()
    const usarRedactada = redactada !== undefined && redactada.length > 0
    if (!guion && !usarRedactada) {
      throw new ErrorGuionLeadNoEncontrado(clave)
    }
    const cuerpo = usarRedactada
      ? redactada
      : guion
        ? interpolarVariables(guion.texto, variables)
        : ''
    if (usarRedactada) {
      this.registrador?.info(
        {
          idConversacion: entrada.idConversacion,
          codigoCuenta: entrada.codigoCuenta,
          clave,
          origen: 'ia',
        },
        'se usa una respuesta redactada por la IA',
      )
    }
    await this.enviarMensaje.ejecutar({
      codigoCuenta: entrada.codigoCuenta,
      idWa: entrada.idWa,
      cuerpo,
    })
  }
}

function mensajeError(error: unknown): string {
  return error instanceof Error ? error.message : 'Error desconocido'
}
