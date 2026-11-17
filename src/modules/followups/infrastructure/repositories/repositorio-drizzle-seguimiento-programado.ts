import type { Transaccion } from '../../../../shared/db/tipos.js'
import type { BaseDeDatos } from '../../../../shared/db/tipos.js'
import type {
  RepositorioSeguimientoProgramado,
  EntradaProgramarSeguimiento,
} from '../../domain/ports/repositorio-seguimiento-programado.js'
import type { SeguimientoProgramado } from '../../domain/entities/seguimiento-programado.js'
import { seguimientosProgramados, reglasSeguimiento } from '../../../../shared/db/schema/index.js'
import { eq, and, asc, lt, lte, sql } from 'drizzle-orm'
import type { EstadoSeguimiento } from '../../domain/types/estado-seguimiento.js'
import { randomUUID } from 'node:crypto'

type FilaSeguimiento = typeof seguimientosProgramados.$inferSelect

export class RepositorioDrizzleSeguimientoProgramado implements RepositorioSeguimientoProgramado {
  constructor(private readonly baseDeDatos: Transaccion | BaseDeDatos) {}

  async programar(entrada: EntradaProgramarSeguimiento): Promise<SeguimientoProgramado> {
    const regla = await this.baseDeDatos
      .select()
      .from(reglasSeguimiento)
      .where(eq(reglasSeguimiento.id, entrada.idReglaSeguimiento))
      .limit(1)
    if (!regla[0]) {
      throw new Error('Regla de seguimiento no encontrada')
    }
    const seguimiento: SeguimientoProgramado = {
      id: randomUUID(),
      idConversacion: entrada.idConversacion,
      idReglaSeguimiento: regla[0].id,
      programadoPara: entrada.programadoPara,
      estado: 'pendiente',
      intentos: 0,
      idMensajeMeta: null,
      error: null,
      motivoCancelacion: null,
      enviadoEn: null,
    }
    await this.baseDeDatos.insert(seguimientosProgramados).values({
      id: seguimiento.id,
      idConversacion: seguimiento.idConversacion,
      idReglaSeguimiento: seguimiento.idReglaSeguimiento,
      programadoPara: seguimiento.programadoPara,
      estado: seguimiento.estado as EstadoSeguimiento,
      intentos: seguimiento.intentos,
    })
    return seguimiento
  }

  async reclamarPendientes(
    limite: number,
    ahora: Date = new Date(),
  ): Promise<SeguimientoProgramado[]> {
    const candidatos = await this.baseDeDatos
      .select({ id: seguimientosProgramados.id })
      .from(seguimientosProgramados)
      .where(
        and(
          eq(seguimientosProgramados.estado, 'pendiente'),
          lte(seguimientosProgramados.programadoPara, ahora),
        ),
      )
      .orderBy(asc(seguimientosProgramados.programadoPara))
      .limit(limite)

    const reclamados: SeguimientoProgramado[] = []
    for (const candidato of candidatos) {
      // El UPDATE condicionado al estado garantiza que solo un worker gane la fila.
      const filas = await this.baseDeDatos
        .update(seguimientosProgramados)
        .set({ estado: 'en_proceso', actualizadoEn: new Date() })
        .where(
          and(
            eq(seguimientosProgramados.id, candidato.id),
            eq(seguimientosProgramados.estado, 'pendiente'),
          ),
        )
        .returning()
      const fila = filas[0]
      if (fila) {
        reclamados.push(mapearSeguimiento(fila))
      }
    }
    return reclamados
  }

  async recuperarEnProceso(antesDe: Date): Promise<number> {
    const filas = await this.baseDeDatos
      .update(seguimientosProgramados)
      .set({ estado: 'pendiente', actualizadoEn: new Date() })
      .where(
        and(
          eq(seguimientosProgramados.estado, 'en_proceso'),
          lt(seguimientosProgramados.actualizadoEn, antesDe),
        ),
      )
      .returning({ id: seguimientosProgramados.id })
    return filas.length
  }

  async marcarEnviado(id: string, idMensajeMeta: string, enviadoEn: Date): Promise<void> {
    await this.baseDeDatos
      .update(seguimientosProgramados)
      .set({
        estado: 'enviado',
        enviadoEn: enviadoEn ?? null,
        idMensajeMeta: idMensajeMeta ?? null,
        actualizadoEn: new Date(),
      })
      .where(eq(seguimientosProgramados.id, id))
  }

  async marcarFallido(id: string, error: string): Promise<void> {
    await this.baseDeDatos
      .update(seguimientosProgramados)
      .set({
        estado: 'fallido',
        error: error ?? null,
        intentos: sql`${seguimientosProgramados.intentos} + 1`,
        actualizadoEn: new Date(),
      })
      .where(eq(seguimientosProgramados.id, id))
  }

  async reprogramarParaReintento(id: string, error: string, programadoPara: Date): Promise<void> {
    await this.baseDeDatos
      .update(seguimientosProgramados)
      .set({
        estado: 'pendiente',
        error: error ?? null,
        intentos: sql`${seguimientosProgramados.intentos} + 1`,
        programadoPara,
        actualizadoEn: new Date(),
      })
      .where(eq(seguimientosProgramados.id, id))
  }

  async marcarCancelado(id: string, motivo: string): Promise<void> {
    await this.baseDeDatos
      .update(seguimientosProgramados)
      .set({
        estado: 'cancelado',
        motivoCancelacion: motivo ?? null,
        actualizadoEn: new Date(),
      })
      .where(eq(seguimientosProgramados.id, id))
  }

  async cancelarPendientesPorConversacion(idConversacion: string, motivo: string): Promise<number> {
    const resultado = await this.baseDeDatos
      .update(seguimientosProgramados)
      .set({
        estado: 'cancelado',
        motivoCancelacion: motivo ?? null,
        actualizadoEn: new Date(),
      })
      .where(
        and(
          eq(seguimientosProgramados.idConversacion, idConversacion),
          eq(seguimientosProgramados.estado, 'pendiente'),
        ),
      )
      .returning({ id: seguimientosProgramados.id })
    return resultado.length
  }

  async obtenerPorId(id: string): Promise<SeguimientoProgramado | null> {
    const filas = await this.baseDeDatos
      .select()
      .from(seguimientosProgramados)
      .where(eq(seguimientosProgramados.id, id))
      .limit(1)
    return filas[0] ? mapearSeguimiento(filas[0]) : null
  }

  async cambiarEstado(id: string, estado: EstadoSeguimiento): Promise<void> {
    await this.baseDeDatos
      .update(seguimientosProgramados)
      .set({
        estado,
        actualizadoEn: new Date(),
      })
      .where(eq(seguimientosProgramados.id, id))
  }
}

function mapearSeguimiento(fila: FilaSeguimiento): SeguimientoProgramado {
  return {
    id: fila.id,
    idConversacion: fila.idConversacion,
    idReglaSeguimiento: fila.idReglaSeguimiento,
    programadoPara: fila.programadoPara,
    estado: fila.estado as EstadoSeguimiento,
    intentos: fila.intentos,
    idMensajeMeta: fila.idMensajeMeta ?? null,
    error: fila.error ?? null,
    motivoCancelacion: fila.motivoCancelacion ?? null,
    enviadoEn: fila.enviadoEn ?? null,
  }
}
