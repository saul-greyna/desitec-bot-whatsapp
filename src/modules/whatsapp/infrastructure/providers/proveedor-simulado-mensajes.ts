import { randomUUID } from 'node:crypto'
import type { RegistradorApp } from '../../../../shared/logging/registrador.js'
import type {
  EntradaEnviarMensaje,
  ProveedorMensajes,
  ResultadoEnviarMensaje,
} from '../../domain/ports/proveedor-mensajes.js'

export type OpcionesProveedorSimuladoMensajes = {
  registrador: RegistradorApp
}

export class ProveedorSimuladoMensajes implements ProveedorMensajes {
  constructor(private readonly opciones: OpcionesProveedorSimuladoMensajes) {}

  async enviar(entrada: EntradaEnviarMensaje): Promise<ResultadoEnviarMensaje> {
    const idMensajeMeta = `sim-${randomUUID()}`
    this.opciones.registrador.info(
      { idNumeroTelefono: entrada.idNumeroTelefono, idWa: entrada.idWa, tipo: entrada.tipo },
      'envio simulado local, sin llamada externa',
    )
    return { idMensajeMeta }
  }
}
