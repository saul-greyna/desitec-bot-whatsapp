export type AutorMensajeIA = 'cliente' | 'bot' | 'asesor'

/**
 * Mensaje reciente que se envía al proveedor de IA como contexto de la
 * conversación. El módulo consumidor es responsable de minimizarlo (enmascarar
 * correos y teléfonos) antes de entregarlo; el módulo `ia` no conoce el modelo
 * de negocio ni decide qué datos son sensibles.
 */
export type MensajeHistorialIA = {
  autor: AutorMensajeIA
  texto: string
}
