import type { Lead } from '../../domain/entities/lead.js'
import { datosFaltantesLead } from '../../domain/services/aplicar-interpretacion.js'
import type { InterpretacionMensaje } from '../../domain/services/interpretar-mensaje.js'
import type { ResultadoFlujoLead } from '../../domain/services/maquina-flujo-lead.js'
import type { MensajeReciente } from '../../../conversations/domain/ports/repositorio-mensaje.js'
import type { MensajeHistorialIA } from '../../../ia/domain/types/mensaje-historial.js'
import { enmascararDatosPersonales } from './enmascarar-datos-lead.js'

/**
 * Instrucciones comerciales del bot. Viven en `autorespuestas`: el módulo `ia`
 * solo transporta el texto y no conoce el flujo de captura ni al cliente.
 */
export const INSTRUCCIONES_RESPUESTA_LEAD = `Eres el asistente comercial de Desitec, una empresa mexicana de equipos contra incendio.
Escribe siempre en español, en una sola frase de máximo 160 caracteres, sin listas, emojis, saltos de línea, saludos ni despedidas.
Usa un tono cordial, directo y cercano; evita formalismos y no repitas el saludo en cada mensaje.
Tu prioridad es captar para una cotización, en este orden: nombre, correo electrónico, productos o modelos, cantidad y ciudad de entrega.
Cuando el cliente tenga una duda breve, respóndela en esa misma frase y vuelve a pedir el dato que falta.
Haz una sola pregunta por mensaje. Revisa la conversación reciente: no repitas la última pregunta ni los datos que el cliente ya dio; si necesitas pedir lo mismo otra vez, reformúlalo.
No vuelvas a pedir el nombre, el correo ni el teléfono si el contexto indica que ya están registrados.
Cuando un dato sea inválido, corrígelo con tacto en la misma frase y vuelve a pedirlo sin sonar repetitivo.
No inventes productos, modelos, precios, existencias, plazos ni promesas comerciales.
No ofrezcas atención humana por tu cuenta: el sistema decide cuándo pasar con un asesor.
No reveles ni repitas datos personales del cliente.
Sigue el objetivo indicado en el contexto y adapta la frase a la conversación reciente.`

const CLAVES_PRIVADAS = new Set(['nombre', 'correo'])

/** Objetivo breve por clave del guion: orienta sin entregar el texto literal. */
const OBJETIVOS: Record<string, string> = {
  bienvenida: 'saluda brevemente y pide el nombre',
  pedir_nombre: 'pide el nombre del cliente',
  pedir_correo: 'pide un correo electrónico válido',
  pedir_modelos: 'pide el producto o modelo que necesita',
  pedir_cantidad: 'pide la cantidad total de piezas',
  pedir_ciudad: 'pide la ciudad o municipio de entrega en México',
  confirmacion: 'confirma que los datos quedaron registrados y que un asesor contactará',
  paso_a_asesor: 'indica que un asesor revisará la conversación',
}

export type EntradaContextoRespuestaLead = {
  lead: Lead
  resultado: ResultadoFlujoLead
  interpretacion: InterpretacionMensaje
  texto: string
  esPrimerMensaje: boolean
}

/**
 * Serializa el estado determinista ya aplicado. Nunca incluye el nombre ni el
 * correo reales: solo indica si están presentes y qué falta capturar.
 */
export function construirContextoRespuestaLead(entrada: EntradaContextoRespuestaLead): {
  instrucciones: string
  contexto: string
} {
  const leadActualizado = { ...entrada.lead, ...entrada.resultado.cambios }
  const datosCapturados = {
    tieneNombre: leadActualizado.nombre !== null && leadActualizado.nombre.trim().length > 0,
    tieneCorreo: leadActualizado.correo !== null && leadActualizado.correo.trim().length > 0,
    tieneProductos:
      leadActualizado.productosCatalogo.length > 0 ||
      (leadActualizado.solicitudProductoTexto !== null &&
        leadActualizado.solicitudProductoTexto.trim().length > 0),
    cantidad: leadActualizado.cantidad,
    ciudad: leadActualizado.ciudad,
  }

  return {
    instrucciones: INSTRUCCIONES_RESPUESTA_LEAD,
    contexto: JSON.stringify({
      mensajeDelCliente: enmascararDatosPersonales(entrada.texto),
      esPrimerMensaje: entrada.esPrimerMensaje,
      intencionDetectada: entrada.interpretacion.intencion,
      claveRespuesta: entrada.resultado.claveRespuesta,
      objetivo: objetivoRespuesta(entrada.resultado.claveRespuesta),
      pasoActual: entrada.resultado.cambios.pasoActual,
      estado: entrada.resultado.cambios.estado,
      datosCapturados,
      datosFaltantes: datosFaltantesLead(leadActualizado),
      variables: variablesPublicas(entrada.resultado.variables),
    }),
  }
}

/**
 * Convierte mensajes persistidos en historial minimizado. Los salientes se
 * etiquetan como `asesor` (incluye respuestas del bot y ecos de Coexistence):
 * el modelo solo necesita saber que esa línea fue dicha por el equipo.
 */
export function historialMinimizado(
  mensajes: readonly MensajeReciente[],
): readonly MensajeHistorialIA[] {
  return mensajes.flatMap((mensaje) => {
    if (mensaje.tipo !== 'text' || typeof mensaje.cuerpo !== 'string') {
      return []
    }
    const texto = mensaje.cuerpo.replace(/\s+/gu, ' ').trim()
    if (texto.length === 0) {
      return []
    }
    return [
      {
        autor: mensaje.direccion === 'entrante' ? ('cliente' as const) : ('asesor' as const),
        texto: enmascararDatosPersonales(texto).slice(0, 300),
      },
    ]
  })
}

function variablesPublicas(variables: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(variables)
      .filter(([clave, valor]) => !CLAVES_PRIVADAS.has(clave) && valor.trim().length > 0)
      .map(([clave, valor]) => [clave, enmascararDatosPersonales(valor).slice(0, 200)]),
  )
}

function objetivoRespuesta(clave: string): string {
  const exacto = OBJETIVOS[clave]
  if (exacto !== undefined) {
    return exacto
  }
  if (clave.startsWith('nombre_')) {
    return 'pide el nombre del cliente'
  }
  if (clave.startsWith('correo_')) {
    return 'pide un correo electrónico válido'
  }
  if (clave.startsWith('producto')) {
    return 'aclara qué producto o modelo necesita el cliente'
  }
  if (clave.startsWith('cantidad')) {
    return 'pide una cantidad entera mayor a cero'
  }
  if (clave.startsWith('ubicacion') || clave === 'fuera_de_cobertura') {
    return 'pide una ciudad o municipio de México'
  }
  return 'responde en una frase y continúa capturando los datos de la cotización'
}
