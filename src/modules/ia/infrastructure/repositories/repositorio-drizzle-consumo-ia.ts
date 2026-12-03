import { eq, sql } from 'drizzle-orm'
import { consumoIaDiario } from '../../../../shared/db/schema/index.js'
import type { BaseDeDatos, Transaccion } from '../../../../shared/db/tipos.js'
import type {
  ConsumoIA,
  LimitesConsumoIA,
  RepositorioConsumoIA,
  ResultadoReservaConsumoIA,
} from '../../domain/ports/repositorio-consumo-ia.js'

type FilaConsumo = typeof consumoIaDiario.$inferSelect

export class RepositorioDrizzleConsumoIA implements RepositorioConsumoIA {
  constructor(private readonly baseDeDatos: Transaccion | BaseDeDatos) {}

  async reservarSolicitud(
    fecha: string,
    limites: LimitesConsumoIA,
  ): Promise<ResultadoReservaConsumoIA> {
    const actual = await this.buscar(fecha)
    if ((actual?.solicitudes ?? 0) >= limites.maxSolicitudes) {
      return { permitido: false, motivo: 'solicitudes' }
    }
    if (tokensConsumidos(actual) >= limites.maxTokens) {
      return { permitido: false, motivo: 'tokens' }
    }

    const filas = await this.baseDeDatos
      .insert(consumoIaDiario)
      .values({ fecha, solicitudes: 1 })
      .onConflictDoUpdate({
        target: consumoIaDiario.fecha,
        set: {
          solicitudes: sql`${consumoIaDiario.solicitudes} + 1`,
          actualizadoEn: sql`now()`,
        },
        setWhere: sql`${consumoIaDiario.solicitudes} < ${limites.maxSolicitudes}
          AND ${consumoIaDiario.tokensEntrada} + ${consumoIaDiario.tokensSalida} < ${limites.maxTokens}`,
      })
      .returning()

    const fila = filas[0]
    if (!fila) {
      // Otra ejecución consumió el último cupo entre la lectura y la reserva.
      const competido = await this.buscar(fecha)
      return {
        permitido: false,
        motivo: tokensConsumidos(competido) >= limites.maxTokens ? 'tokens' : 'solicitudes',
      }
    }
    return { permitido: true, consumo: mapear(fila) }
  }

  async registrarTokens(
    fecha: string,
    tokens: { entrada: number | null; salida: number | null },
  ): Promise<void> {
    const entrada = tokens.entrada ?? 0
    const salida = tokens.salida ?? 0
    if (entrada <= 0 && salida <= 0) {
      return
    }
    await this.baseDeDatos
      .insert(consumoIaDiario)
      .values({
        fecha,
        solicitudes: 0,
        tokensEntrada: entrada,
        tokensSalida: salida,
      })
      .onConflictDoUpdate({
        target: consumoIaDiario.fecha,
        set: {
          tokensEntrada: sql`${consumoIaDiario.tokensEntrada} + ${entrada}`,
          tokensSalida: sql`${consumoIaDiario.tokensSalida} + ${salida}`,
          actualizadoEn: sql`now()`,
        },
      })
  }

  private async buscar(fecha: string): Promise<ConsumoIA | null> {
    const filas = await this.baseDeDatos
      .select()
      .from(consumoIaDiario)
      .where(eq(consumoIaDiario.fecha, fecha))
      .limit(1)
    return filas[0] ? mapear(filas[0]) : null
  }
}

function mapear(fila: FilaConsumo): ConsumoIA {
  return {
    fecha: fila.fecha,
    solicitudes: fila.solicitudes,
    tokensEntrada: fila.tokensEntrada,
    tokensSalida: fila.tokensSalida,
  }
}

function tokensConsumidos(consumo: ConsumoIA | null): number {
  if (!consumo) {
    return 0
  }
  return consumo.tokensEntrada + consumo.tokensSalida
}
