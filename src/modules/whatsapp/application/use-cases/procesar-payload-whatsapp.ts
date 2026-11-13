import { esIdMetaValido, esIdWaValido } from '../../../../shared/security/validadores.js'
import { enmascararTelefono } from '../../../../shared/logging/registrador.js'
import type { RegistradorApp } from '../../../../shared/logging/registrador.js'
import type { RepositorioEstadoMensaje } from '../../domain/ports/repositorio-estado-mensaje.js'
import type { OrigenPausa, PausadorSeguimientos } from '../ports/pausador-seguimientos.js'
import type {
  EntradaProcesarAutorespuesta,
  ProcesadorAutorespuesta,
} from '../ports/procesador-autorespuesta.js'
import type { MensajeNormalizado } from '../../domain/types/mensaje-normalizado.js'
import type { EstadoEventoWebhook } from '../../domain/types/estado-evento-webhook.js'
import type {
  EchoMeta,
  MensajeMeta,
  PayloadWebhookMeta,
  ValorMeta,
} from '../../domain/types/payload-webhook.js'
import type { RegistrarMensajeEntrante } from './registrar-mensaje-entrante.js'
import type { RegistrarMensajeSalienteHumano } from './registrar-mensaje-saliente-humano.js'
import type { ResolverCuentaWhatsApp } from './resolver-cuenta-whatsapp.js'

const CAMPOS_SOPORTADOS = new Set(['messages', 'smb_message_echoes'])

type ResultadoProcesarValor = {
  huboEntrante: boolean
  huboEstado: boolean
  huboEcho: boolean
  cuentaNoResuelta: boolean
}

export class ProcesarPayloadWhatsApp {
  constructor(
    private readonly resolverCuenta: ResolverCuentaWhatsApp,
    private readonly registrarMensajeEntrante: RegistrarMensajeEntrante,
    private readonly estadosMensaje: RepositorioEstadoMensaje,
    private readonly registrador: RegistradorApp,
    private readonly registrarSalienteHumano?: RegistrarMensajeSalienteHumano,
    private readonly pausador?: PausadorSeguimientos,
    private readonly procesadorAutorespuesta?: ProcesadorAutorespuesta,
  ) {}

  async procesarPayload(payload: PayloadWebhookMeta): Promise<EstadoEventoWebhook> {
    let huboEntrante = false
    let huboEstado = false
    let huboEcho = false
    let cuentaNoResuelta = false

    for (const entrada of payload.entry) {
      for (const cambio of entrada.changes) {
        if (!CAMPOS_SOPORTADOS.has(cambio.field)) {
          this.registrador.info({ campo: cambio.field }, 'ignorando campo de webhook no soportado')
          continue
        }

        const resultado = await this.procesarValor(cambio.value)
        huboEntrante = huboEntrante || resultado.huboEntrante
        huboEstado = huboEstado || resultado.huboEstado
        huboEcho = huboEcho || resultado.huboEcho
        cuentaNoResuelta = cuentaNoResuelta || resultado.cuentaNoResuelta
      }
    }

    if (huboEntrante || huboEstado || huboEcho) {
      return 'procesado'
    }

    return 'ignorado'
  }

  private async procesarValor(valor: ValorMeta): Promise<ResultadoProcesarValor> {
    const cuenta = await this.resolverCuenta.ejecutar(valor.metadata.phone_number_id)

    if (!cuenta) {
      this.registrador.warn(
        { idNumeroTelefono: enmascararTelefono(valor.metadata.phone_number_id) },
        'webhook recibido para una cuenta de whatsapp desconocida o inactiva',
      )
      return { huboEntrante: false, huboEstado: false, huboEcho: false, cuentaNoResuelta: true }
    }

    const huboEstado = await this.procesarEstados(valor)

    const nombresPerfil = new Map<string, string>()
    for (const contacto of valor.contacts ?? []) {
      const nombre = contacto.profile?.name
      if (nombre) {
        nombresPerfil.set(contacto.wa_id, nombre)
      }
    }

    const recibidoEn = new Date()
    let huboEntrante = false

    for (const mensaje of valor.messages ?? []) {
      if (!esIdWaValido(mensaje.from)) {
        this.registrador.warn({ idMensaje: mensaje.id }, 'descartando mensaje con idWa inválido')
        continue
      }

      huboEntrante = true
      const normalizado = normalizarMensaje(mensaje)
      const resultado = await this.registrarMensajeEntrante.ejecutar({
        cuenta,
        mensaje: normalizado,
        nombrePerfil: nombresPerfil.get(mensaje.from) ?? null,
        recibidoEn,
      })

      this.registrador.info(
        {
          codigoCuenta: cuenta.codigo,
          idWa: enmascararTelefono(mensaje.from),
          tipo: normalizado.tipo,
          soportado: normalizado.soportado,
          insertado: resultado.mensajeInsertado,
        },
        'mensaje entrante de whatsapp registrado',
      )

      if (resultado.mensajeInsertado) {
        await this.pausarSeguimientos(resultado.idConversacion, cuenta.codigo, 'cliente')
        await this.procesarAutorespuesta({
          idConversacion: resultado.idConversacion,
          codigoCuenta: cuenta.codigo,
          idWa: mensaje.from,
          texto: normalizado.cuerpo,
          idMensajeMeta: normalizado.idMensajeMeta,
        })
      }
    }

    const huboEcho = await this.procesarEchoes(valor, cuenta.id, cuenta.codigo, recibidoEn)

    return { huboEntrante, huboEstado, huboEcho, cuentaNoResuelta: false }
  }

  private async procesarEchoes(
    valor: ValorMeta,
    idCuentaWhatsApp: string,
    codigoCuenta: string,
    recibidoEn: Date,
  ): Promise<boolean> {
    const echoes = valor.message_echoes ?? []
    const registrar = this.registrarSalienteHumano
    if (echoes.length === 0 || !registrar) {
      return false
    }

    for (const echo of echoes) {
      if (!esIdWaValido(echo.to)) {
        this.registrador.warn({ idMensaje: echo.id }, 'descartando eco con idWa inválido')
        continue
      }

      const normalizado = normalizarEcho(echo)
      const resultado = await registrar.ejecutar({
        idCuentaWhatsApp,
        mensaje: normalizado,
        registradoEn: recibidoEn,
      })

      this.registrador.info(
        {
          codigoCuenta,
          idWa: enmascararTelefono(echo.to),
          insertado: resultado.mensajeInsertado,
          origen: 'smb_message_echoes',
        },
        'mensaje saliente humano (eco de coexistencia) registrado',
      )

      if (resultado.mensajeInsertado) {
        await this.pausarSeguimientos(resultado.idConversacion, codigoCuenta, 'asesor')
      }
    }

    return true
  }

  private async procesarAutorespuesta(entrada: EntradaProcesarAutorespuesta): Promise<void> {
    const procesador = this.procesadorAutorespuesta
    if (!procesador) {
      return
    }
    try {
      await procesador.procesar(entrada)
    } catch (error) {
      this.registrador.error(
        { idConversacion: entrada.idConversacion, error: mensajeError(error) },
        'no se pudo procesar la autorespuesta',
      )
    }
  }

  private async pausarSeguimientos(
    idConversacion: string,
    codigoCuenta: string,
    origen: OrigenPausa,
  ): Promise<void> {
    const pausador = this.pausador
    if (!pausador) {
      return
    }
    try {
      const pausados = await pausador.pausarPorRespuesta(idConversacion, origen)
      if (pausados > 0) {
        this.registrador.info(
          { codigoCuenta, idConversacion, pausados, origen },
          'seguimientos pausados por respuesta',
        )
      }
    } catch (error) {
      this.registrador.error(
        { codigoCuenta, idConversacion, error: mensajeError(error) },
        'no se pudieron pausar los seguimientos',
      )
    }
  }

  private async procesarEstados(valor: ValorMeta): Promise<boolean> {
    const estados = valor.statuses ?? []
    for (const estado of estados) {
      if (!esIdMetaValido(estado.id)) {
        this.registrador.warn({}, 'descartando evento de estado con id de mensaje inválido')
        continue
      }
      const actualizado = await this.estadosMensaje.actualizarEstado(estado.id, estado.status)
      this.registrador.info(
        { idMensajeMeta: estado.id, estado: estado.status, actualizado },
        'estado de entrega de whatsapp recibido',
      )
    }
    return estados.length > 0
  }
}

function normalizarMensaje(mensaje: MensajeMeta): MensajeNormalizado {
  const soportado = mensaje.type === 'text'
  return {
    idMensajeMeta: mensaje.id,
    idWa: mensaje.from,
    tipo: mensaje.type,
    cuerpo: soportado ? (mensaje.text?.body ?? null) : null,
    cargaUtil: mensaje,
    marcaTiempoMeta: parsearMarcaTiempoMeta(mensaje.timestamp),
    soportado,
  }
}

function normalizarEcho(echo: EchoMeta): MensajeNormalizado {
  const soportado = echo.type === 'text'
  return {
    idMensajeMeta: echo.id,
    idWa: echo.to,
    tipo: echo.type,
    cuerpo: soportado ? (echo.text?.body ?? null) : null,
    cargaUtil: echo,
    marcaTiempoMeta: parsearMarcaTiempoMeta(echo.timestamp),
    soportado,
  }
}

function parsearMarcaTiempoMeta(valor: string | undefined): Date | null {
  if (!valor) {
    return null
  }
  const segundos = Number(valor)
  if (!Number.isFinite(segundos)) {
    return null
  }
  return new Date(segundos * 1000)
}

function mensajeError(error: unknown): string {
  return error instanceof Error ? error.message : 'Error desconocido'
}
