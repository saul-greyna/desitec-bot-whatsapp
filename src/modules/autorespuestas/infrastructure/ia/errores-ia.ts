import { ErrorIA as ErrorIAConcreta } from '../../application/ports/interprete-conversacional-ia.js'

export { ErrorIA } from '../../application/ports/interprete-conversacional-ia.js'
export type { MotivoErrorIA } from '../../application/ports/interprete-conversacional-ia.js'

type ErrorConEstado = {
  status?: unknown
  code?: unknown
  response?: { status?: unknown }
}

function estadoHttp(error: Error): number | null {
  const candidato = error as ErrorConEstado
  const bruto = candidato.status ?? candidato.response?.status ?? candidato.code
  return typeof bruto === 'number' && Number.isInteger(bruto) ? bruto : null
}

function codigoSistema(error: Error): string | null {
  const candidato = error as ErrorConEstado
  return typeof candidato.code === 'string' ? candidato.code : null
}

const CODIGOS_RED = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'EPIPE',
  'UND_ERR_SOCKET',
])

/**
 * Traduce cualquier error del SDK a un motivo estable. Las respuestas 5xx y los
 * fallos de red son los únicos reintentables.
 */
export function clasificarErrorIA(error: unknown): ErrorIAConcreta {
  if (error instanceof ErrorIAConcreta) {
    return error
  }
  if (!(error instanceof Error)) {
    return new ErrorIAConcreta('proveedor', 'Error desconocido del proveedor de IA')
  }

  const estado = estadoHttp(error)
  if (estado === 401) {
    return new ErrorIAConcreta('autenticacion', 'Credencial de IA rechazada')
  }
  if (estado === 403) {
    return new ErrorIAConcreta('permisos', 'Sin permisos para usar el modelo de IA')
  }
  if (estado === 404) {
    return new ErrorIAConcreta('modelo', 'Modelo de IA no disponible')
  }
  if (estado === 429) {
    return new ErrorIAConcreta('cuota', 'Cuota del proveedor de IA agotada')
  }
  if (estado !== null && estado >= 500) {
    return new ErrorIAConcreta('proveedor', 'El proveedor de IA devolvió un error temporal', true)
  }
  if (estado === 400) {
    return new ErrorIAConcreta('proveedor', 'El proveedor de IA rechazó la solicitud')
  }

  const codigo = codigoSistema(error)
  if (codigo !== null && CODIGOS_RED.has(codigo)) {
    return new ErrorIAConcreta('red', 'No se pudo conectar con el proveedor de IA', true)
  }
  if (error.name === 'AbortError' || error.name === 'TimeoutError') {
    return new ErrorIAConcreta('timeout', 'El proveedor de IA excedió el tiempo disponible')
  }
  return new ErrorIAConcreta('proveedor', 'Error desconocido del proveedor de IA')
}
