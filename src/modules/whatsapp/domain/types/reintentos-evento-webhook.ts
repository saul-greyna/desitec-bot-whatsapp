export const MAXIMO_INTENTOS_EVENTO_WEBHOOK = 5
export const ESPERA_BASE_REINTENTO_EVENTO_MS = 60_000
export const ESPERA_MAXIMA_REINTENTO_EVENTO_MS = 3_600_000

export function calcularProximoIntento(
  intentos: number,
  ahora: Date,
  esperaBaseMs = ESPERA_BASE_REINTENTO_EVENTO_MS,
): Date {
  const exponente = Math.min(Math.max(intentos - 1, 0), 10)
  const espera = Math.min(esperaBaseMs * 2 ** exponente, ESPERA_MAXIMA_REINTENTO_EVENTO_MS)
  return new Date(ahora.getTime() + espera)
}
