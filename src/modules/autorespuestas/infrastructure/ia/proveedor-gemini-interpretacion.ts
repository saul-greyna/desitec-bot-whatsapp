import type {
  EntradaInterpretacionIA,
  InterpreteConversacionalIA,
  SalidaInterpretacionIA,
} from '../../application/ports/interprete-conversacional-ia.js'
import type { SugerenciasInterpretacion } from '../../domain/services/interpretar-mensaje.js'
import type { RegistradorApp } from '../../../../shared/logging/registrador.js'
import { construirContextoIA } from './contexto-ia.js'
import { CortacircuitosIA } from './cortacircuitos.js'
import type { ClienteGenAI, InteraccionGemini } from './cliente-genai.js'
import { clasificarErrorIA, ErrorIA } from './errores-ia.js'
import {
  ESQUEMA_RESPUESTA_IA_JSON,
  esquemaInterpretacionIA,
  MAXIMO_CARACTERES_RESPUESTA,
  type InterpretacionIA,
} from './esquema-interpretacion-ia.js'

export type OpcionesProveedorGemini = {
  modelo: string
  timeoutMs: number
  maxTokensSalida: number
  registrador?: RegistradorApp
}

const ATRASO_REINTENTO_MS = 250

export class ProveedorGeminiInterpretacion implements InterpreteConversacionalIA {
  private readonly cortacircuitos: CortacircuitosIA

  constructor(
    private readonly cliente: ClienteGenAI,
    private readonly opciones: OpcionesProveedorGemini,
    cortacircuitos: CortacircuitosIA = new CortacircuitosIA(),
  ) {
    this.cortacircuitos = cortacircuitos
  }

  async interpretar(entrada: EntradaInterpretacionIA): Promise<SalidaInterpretacionIA> {
    const motivoCorte = this.cortacircuitos.motivoActual()
    if (motivoCorte !== null) {
      this.registrador()?.debug(
        { evento: 'interpretacion_ia_omitida', motivo: motivoCorte },
        'consulta de IA omitida por el cortacircuitos',
      )
      throw new ErrorIA(motivoCorte, 'El cortacircuitos de IA está abierto')
    }

    const inicio = Date.now()
    let ultimoError: ErrorIA | null = null
    let intentos = 0

    while (intentos < 2) {
      intentos += 1
      const restante = this.opciones.timeoutMs - (Date.now() - inicio)
      if (restante <= 0) {
        ultimoError = new ErrorIA('timeout', 'La IA no respondió dentro del tiempo disponible')
        break
      }
      try {
        const salida = await this.intentar(entrada, restante)
        this.cortacircuitos.registrarExito()
        this.registrador()?.info(
          {
            evento: 'interpretacion_ia',
            proveedor: 'gemini',
            modelo: this.opciones.modelo,
            intentos,
            duracionMs: Date.now() - inicio,
          },
          'interpretación asistida completada',
        )
        return salida
      } catch (error) {
        const clasificado = clasificarErrorIA(error)
        ultimoError = clasificado
        if (!clasificado.reintentable || intentos >= 2) {
          break
        }
        const disponible = this.opciones.timeoutMs - (Date.now() - inicio)
        if (disponible <= ATRASO_REINTENTO_MS) {
          break
        }
        await esperar(ATRASO_REINTENTO_MS)
      }
    }

    const errorFinal =
      ultimoError ?? new ErrorIA('proveedor', 'No se pudo obtener una interpretación de la IA')
    this.cortacircuitos.registrarFallo(errorFinal.motivo)
    this.registrador()?.warn(
      {
        evento: 'interpretacion_ia_fallo',
        proveedor: 'gemini',
        modelo: this.opciones.modelo,
        motivo: errorFinal.motivo,
        intentos,
        duracionMs: Date.now() - inicio,
      },
      'la IA no pudo interpretar el mensaje; se usa la regla determinista',
    )
    throw errorFinal
  }

  private async intentar(
    entrada: EntradaInterpretacionIA,
    tiempoLimiteMs: number,
  ): Promise<SalidaInterpretacionIA> {
    const contexto = construirContextoIA(entrada)
    const interaccion = await conTiempoLimite(
      this.cliente.crearInteraccion({
        model: this.opciones.modelo,
        input: [
          {
            type: 'user_input',
            content: [{ type: 'text', text: contexto.entrada }],
          },
        ],
        system_instruction: contexto.instrucciones,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: ESQUEMA_RESPUESTA_IA_JSON,
        },
        generation_config: {
          max_output_tokens: this.opciones.maxTokensSalida,
          thinking_level: 'minimal',
        },
        store: false,
      }),
      tiempoLimiteMs,
    )

    if (interaccion.status !== 'completed') {
      throw new ErrorIA('respuesta_invalida', 'La IA no completó la interacción')
    }
    const texto = interaccion.outputText
    if (texto === null || texto.trim().length === 0) {
      throw new ErrorIA('respuesta_invalida', 'La IA devolvió una respuesta vacía')
    }

    let json: unknown
    try {
      json = JSON.parse(texto)
    } catch {
      throw new ErrorIA('respuesta_invalida', 'La IA devolvió un JSON inválido')
    }
    const validacion = esquemaInterpretacionIA.safeParse(json)
    if (!validacion.success) {
      throw new ErrorIA('respuesta_invalida', 'La IA devolvió datos fuera del esquema')
    }

    const salida = mapearSalida(validacion.data)
    this.registrarMetricas(salida, interaccion)
    return salida
  }

  private registrarMetricas(salida: SalidaInterpretacionIA, interaccion: InteraccionGemini): void {
    this.registrador()?.debug(
      {
        evento: 'interpretacion_ia_metricas',
        modelo: this.opciones.modelo,
        tokensEntrada: interaccion.tokensEntrada,
        tokensSalida: interaccion.tokensSalida,
        requiereAclaracion: salida.requiereAclaracion,
        intencion: salida.intencion,
        claves: Object.keys(salida.sugerencias),
      },
      'métricas de la interpretación asistida',
    )
  }

  private registrador(): RegistradorApp | undefined {
    return this.opciones.registrador
  }
}

function mapearSalida(datos: InterpretacionIA): SalidaInterpretacionIA {
  const sugerencias: SugerenciasInterpretacion = {}
  const nombre = datos.nombre?.trim()
  if (nombre !== undefined && nombre !== null && nombre.length > 0) {
    sugerencias.nombre = nombre
  }
  const correo = datos.correo?.trim()
  if (correo !== undefined && correo !== null && correo.length > 0) {
    sugerencias.correo = correo
  }
  if (datos.productos.length > 0) {
    sugerencias.productos = datos.productos.map((producto) => ({
      nombre: producto.nombre,
      cantidad: producto.cantidad,
    }))
  }
  if (datos.operacionProductos !== null) {
    sugerencias.operacionProductos = datos.operacionProductos
  }
  if (datos.cantidadTotal !== null) {
    sugerencias.cantidad = datos.cantidadTotal
  }
  const ciudad = datos.ciudad?.trim()
  if (ciudad !== undefined && ciudad !== null && ciudad.length > 0) {
    sugerencias.ciudad = ciudad
  }

  const respuesta = limitarRespuesta(datos.respuesta)

  return {
    sugerencias,
    respuesta,
    requiereAclaracion: datos.requiereAclaracion,
    intencion: datos.intencion,
    referencias: datos.referencias ?? [],
  }
}

function limitarRespuesta(texto: string | null): string | null {
  if (texto === null) {
    return null
  }
  const limpio = texto.replace(/\s+/gu, ' ').trim()
  if (limpio.length === 0) {
    return null
  }
  if (limpio.length <= MAXIMO_CARACTERES_RESPUESTA) {
    return limpio
  }

  const recorte = limpio.slice(0, MAXIMO_CARACTERES_RESPUESTA)
  const finFrase = Math.max(
    recorte.lastIndexOf('.'),
    recorte.lastIndexOf('?'),
    recorte.lastIndexOf('!'),
  )
  if (finFrase >= 40) {
    return recorte.slice(0, finFrase + 1).trim()
  }
  const ultimoEspacio = recorte.lastIndexOf(' ')
  const corto = ultimoEspacio >= 40 ? recorte.slice(0, ultimoEspacio) : recorte
  return corto.replace(/[\s,;:.-]+$/u, '').trim()
}

function esperar(ms: number): Promise<void> {
  return new Promise((resolver) => setTimeout(resolver, ms))
}

async function conTiempoLimite<T>(promesa: Promise<T>, ms: number): Promise<T> {
  let temporizador: NodeJS.Timeout | undefined
  const limite = new Promise<never>((_, rechazar) => {
    temporizador = setTimeout(() => {
      rechazar(new ErrorIA('timeout', 'La IA excedió el tiempo límite'))
    }, ms)
  })
  try {
    return await Promise.race([promesa, limite])
  } finally {
    if (temporizador !== undefined) {
      clearTimeout(temporizador)
    }
  }
}
