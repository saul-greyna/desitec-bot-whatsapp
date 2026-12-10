import { bigint, date, integer, pgTable, timestamp } from 'drizzle-orm/pg-core'

/**
 * Consumo diario del proveedor de IA. Se comparte entre procesos y se reserva
 * antes de cada llamada para respetar el presupuesto aunque haya varios
 * workers. La fecha se guarda en UTC (`YYYY-MM-DD`).
 */
export const consumoIaDiario = pgTable('consumo_ia_diario', {
  fecha: date('fecha', { mode: 'string' }).primaryKey(),
  solicitudes: integer('solicitudes').notNull().default(0),
  tokensEntrada: bigint('tokens_entrada', { mode: 'number' }).notNull().default(0),
  tokensSalida: bigint('tokens_salida', { mode: 'number' }).notNull().default(0),
  actualizadoEn: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
})
