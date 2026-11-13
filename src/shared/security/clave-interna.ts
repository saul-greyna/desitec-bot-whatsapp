import { timingSafeEqual } from 'node:crypto'

/**
 * Compara en tiempo constante la clave interna de los endpoints privados.
 * Una clave ausente o de longitud distinta se rechaza sin filtrar el motivo.
 */
export function claveInternaValida(recibida: string | undefined, esperada: string): boolean {
  if (!recibida) {
    return false
  }
  const a = Buffer.from(recibida)
  const b = Buffer.from(esperada)
  if (a.length !== b.length) {
    return false
  }
  return timingSafeEqual(a, b)
}
