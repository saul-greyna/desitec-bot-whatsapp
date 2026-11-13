import type { RegistradorApp } from '../../../../shared/logging/registrador.js'
import type { RepositorioReglaSeguimiento } from '../../domain/ports/repositorio-regla-seguimiento.js'
import type { RepositorioSeguimientoProgramado } from '../../domain/ports/repositorio-seguimiento-programado.js'

export type EntradaProgramarSeguimientos = {
  idConversacion: string
}

export type ResultadoProgramarSeguimientos = {
  programados: number
  fallidos: number
}

export class ProgramarSeguimientos {
  constructor(
    private readonly reglas: RepositorioReglaSeguimiento,
    private readonly seguimientos: RepositorioSeguimientoProgramado,
    private readonly registrador?: RegistradorApp,
  ) {}

  async ejecutar(entrada: EntradaProgramarSeguimientos): Promise<ResultadoProgramarSeguimientos> {
    const reglasActivas = await this.reglas.buscarActivas()
    let programados = 0
    let fallidos = 0
    for (const regla of reglasActivas) {
      try {
        const programadoPara = new Date(Date.now() + regla.demoraHoras * 3600 * 1000)
        await this.seguimientos.programar({
          idConversacion: entrada.idConversacion,
          idReglaSeguimiento: regla.id,
          programadoPara,
        })
        programados++
      } catch (error) {
        fallidos++
        this.registrador?.warn(
          {
            idConversacion: entrada.idConversacion,
            idReglaSeguimiento: regla.id,
            error: error instanceof Error ? error.message : 'Error desconocido',
          },
          'no se pudo programar un seguimiento',
        )
      }
    }
    return { programados, fallidos }
  }
}
