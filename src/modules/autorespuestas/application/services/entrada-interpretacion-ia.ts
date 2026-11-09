import type { EntradaInterpretacionIA } from '../ports/interprete-conversacional-ia.js'
import type { ContextoMensajeLead } from '../../domain/types/contexto-mensaje-lead.js'

/**
 * Reduce el `Lead` persistido al contrato del puerto aplicando minimización de
 * datos personales: nombre y correo viajan sólo como booleanos.
 */
export function construirEntradaIA(
  contexto: ContextoMensajeLead,
  respuestaGuion: string | null = null,
): EntradaInterpretacionIA {
  const { lead } = contexto
  return {
    texto: contexto.texto,
    pasoActual: lead.pasoActual,
    estado: lead.estado,
    aclaracionPendiente: lead.aclaracionPendiente,
    datosCapturados: {
      tieneNombre: lead.nombre !== null,
      tieneCorreo: lead.correo !== null,
      cantidad: lead.cantidad,
      cantidadAproximada: lead.cantidadAproximada,
      ciudad: lead.ciudad,
    },
    productos: lead.productosCatalogo.map((producto) => ({
      nombre: producto.nombre,
      cantidad: producto.cantidad,
    })),
    contextoProducto: lead.contextoProducto,
    respuestaGuion,
  }
}
