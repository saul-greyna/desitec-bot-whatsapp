import type {
  EntradaGenerarRespuestaIA,
  GeneradorRespuestaIA,
  RespuestaGeneradaIA,
} from '../../src/modules/ia/domain/ports/generador-respuesta-ia.js'
import type {
  LimitesConsumoIA,
  RepositorioConsumoIA,
  ResultadoReservaConsumoIA,
} from '../../src/modules/ia/domain/ports/repositorio-consumo-ia.js'

export class GeneradorRespuestaFalso implements GeneradorRespuestaIA {
  readonly entradas: EntradaGenerarRespuestaIA[] = []

  constructor(private readonly respuesta: RespuestaGeneradaIA | Error) {}

  async generar(entrada: EntradaGenerarRespuestaIA): Promise<RespuestaGeneradaIA> {
    this.entradas.push(entrada)
    if (this.respuesta instanceof Error) {
      throw this.respuesta
    }
    return this.respuesta
  }
}

type RespuestaGeneracion = {
  guardarTokens?: boolean
  fallarTokens?: boolean
}

export class ConsumoIAFalso implements RepositorioConsumoIA {
  readonly reservas: Array<{ fecha: string; limites: LimitesConsumoIA }> = []
  readonly tokens: Array<{ fecha: string; entrada: number | null; salida: number | null }> = []

  constructor(
    private readonly resultado: ResultadoReservaConsumoIA | Error,
    private readonly opciones: RespuestaGeneracion = {},
  ) {}

  async reservarSolicitud(
    fecha: string,
    limites: LimitesConsumoIA,
  ): Promise<ResultadoReservaConsumoIA> {
    this.reservas.push({ fecha, limites })
    if (this.resultado instanceof Error) {
      throw this.resultado
    }
    return this.resultado
  }

  async registrarTokens(
    fecha: string,
    tokens: { entrada: number | null; salida: number | null },
  ): Promise<void> {
    if (this.opciones.fallarTokens) {
      throw new Error('base de datos no disponible')
    }
    if (this.opciones.guardarTokens === false) {
      return
    }
    this.tokens.push({ fecha, ...tokens })
  }
}

export function respuestaGenerada(
  overrides: Partial<RespuestaGeneradaIA> = {},
): RespuestaGeneradaIA {
  return {
    texto: '¿Me compartes tu nombre completo?',
    derivarAHumano: false,
    tokensEntrada: 120,
    tokensSalida: 30,
    ...overrides,
  }
}
