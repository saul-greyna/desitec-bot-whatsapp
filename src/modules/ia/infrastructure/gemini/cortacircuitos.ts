import type { MotivoErrorIA } from '../../domain/ports/generador-respuesta-ia.js'

/**
 * Duraciones de apertura del cortacircuitos en memoria. Evitan martillar al
 * proveedor cuando falla por credenciales, cuota o red. No se persiste: cada
 * proceso (servidor o worker) mantiene su propio estado.
 */
const DURACIONES_MS: Partial<Record<MotivoErrorIA, number>> = {
  autenticacion: 5 * 60_000,
  permisos: 5 * 60_000,
  modelo: 5 * 60_000,
  configuracion: 5 * 60_000,
  cuota: 60_000,
  red: 15_000,
  timeout: 15_000,
  proveedor: 15_000,
}

export class CortacircuitosIA {
  private abiertoHasta = 0
  private motivo: MotivoErrorIA | null = null

  constructor(private readonly ahora: () => number = Date.now) {}

  disponible(): boolean {
    if (this.motivo === null) {
      return true
    }
    if (this.ahora() >= this.abiertoHasta) {
      this.motivo = null
      this.abiertoHasta = 0
      return true
    }
    return false
  }

  motivoActual(): MotivoErrorIA | null {
    return this.disponible() ? null : this.motivo
  }

  registrarFallo(motivo: MotivoErrorIA): void {
    const duracion = DURACIONES_MS[motivo]
    if (duracion === undefined) {
      // Una respuesta inválida es un problema del contenido, no una caída del
      // proveedor: no justifica bloquear las siguientes consultas.
      return
    }
    this.motivo = motivo
    this.abiertoHasta = this.ahora() + duracion
  }

  registrarExito(): void {
    this.motivo = null
    this.abiertoHasta = 0
  }
}
