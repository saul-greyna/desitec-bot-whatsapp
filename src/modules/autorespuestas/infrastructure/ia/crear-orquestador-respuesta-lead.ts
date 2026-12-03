import type { ConfiguracionIA } from '../../../../shared/config/variables-entorno.js'
import type { RegistradorApp } from '../../../../shared/logging/registrador.js'
import type { BaseDeDatos } from '../../../../shared/db/tipos.js'
import type { RepositorioMensaje } from '../../../conversations/domain/ports/repositorio-mensaje.js'
import {
  GenerarRespuestaIA,
  RepositorioDrizzleConsumoIA,
  crearGeneradorRespuestaIA,
} from '../../../ia/index.js'
import { OrquestadorRespuestaLead } from '../../application/use-cases/orquestador-respuesta-lead.js'

export type OpcionesCrearOrquestadorRespuestaLead = {
  configuracion: ConfiguracionIA
  baseDeDatos: BaseDeDatos
  mensajes: RepositorioMensaje
  registrador: RegistradorApp
}

/**
 * Compone el orquestador con el presupuesto compartido y el generador de
 * Gemini. Devuelve `undefined` cuando la IA está desactivada o falta la
 * credencial: en ese caso el bot sigue funcionando solo con el motor
 * determinista.
 */
export function crearOrquestadorRespuestaLead({
  configuracion,
  baseDeDatos,
  mensajes,
  registrador,
}: OpcionesCrearOrquestadorRespuestaLead): OrquestadorRespuestaLead | undefined {
  const generador = crearGeneradorRespuestaIA({ configuracion, registrador })
  if (!generador) {
    return undefined
  }

  const generarRespuesta = new GenerarRespuestaIA(
    generador,
    new RepositorioDrizzleConsumoIA(baseDeDatos),
    {
      activa: configuracion.activa,
      maxSolicitudesDia: configuracion.maxSolicitudesDia,
      maxTokensDia: configuracion.maxTokensDia,
      historialMaximo: configuracion.historialMaximo,
    },
    registrador,
  )

  return new OrquestadorRespuestaLead(
    generarRespuesta,
    mensajes,
    configuracion.modo,
    configuracion.historialMaximo,
    registrador,
  )
}
