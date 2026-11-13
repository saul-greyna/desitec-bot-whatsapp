import { BuscarOCrearContacto } from '../../../contacts/application/use-cases/buscar-o-crear-contacto.js'
import { BuscarOCrearConversacion } from '../../../conversations/application/use-cases/buscar-o-crear-conversacion.js'
import type { MensajeNormalizado } from '../../domain/types/mensaje-normalizado.js'
import type { TransaccionMensajeEntrante } from '../ports/transaccion-mensaje-entrante.js'

export type EntradaRegistrarMensajeSalienteHumano = {
  idCuentaWhatsApp: string
  mensaje: MensajeNormalizado
  registradoEn: Date
}

export type ResultadoRegistrarMensajeSalienteHumano = {
  idConversacion: string
  mensajeInsertado: boolean
}

export class RegistrarMensajeSalienteHumano {
  constructor(private readonly transaccion: TransaccionMensajeEntrante) {}

  async ejecutar(
    entrada: EntradaRegistrarMensajeSalienteHumano,
  ): Promise<ResultadoRegistrarMensajeSalienteHumano> {
    return this.transaccion.ejecutar(async (contexto) => {
      const contacto = await new BuscarOCrearContacto(contexto.contactos).ejecutar({
        idWa: entrada.mensaje.idWa,
        nombrePerfil: null,
      })

      const conversacion = await new BuscarOCrearConversacion(contexto.conversaciones).ejecutar({
        idCuentaWhatsApp: entrada.idCuentaWhatsApp,
        idContacto: contacto.id,
        en: entrada.registradoEn,
      })

      const resultado = await contexto.mensajes.insertarSalienteHumano({
        idConversacion: conversacion.id,
        idCuentaWhatsApp: entrada.idCuentaWhatsApp,
        idMensajeMeta: entrada.mensaje.idMensajeMeta,
        tipo: entrada.mensaje.tipo,
        cuerpo: entrada.mensaje.cuerpo,
        estado: 'enviado',
        cargaUtil: entrada.mensaje.cargaUtil,
        marcaTiempoMeta: entrada.mensaje.marcaTiempoMeta,
      })

      return { idConversacion: conversacion.id, mensajeInsertado: resultado.insertado }
    })
  }
}
