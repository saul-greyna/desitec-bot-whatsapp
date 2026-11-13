import type { ProveedorMensajeria } from '../../../whatsapp/domain/types/proveedor-mensajeria.js'

export type DestinoSeguimiento = {
  idConversacion: string
  idCuentaWhatsApp: string
  idNumeroTelefono: string
  tokenAcceso: string | null
  proveedor: ProveedorMensajeria
  credencialRef: string | null
  idWa: string
  nombreContacto: string | null
  nombreCuenta: string
  telefonoVisible: string
}

export interface RepositorioDestinoSeguimiento {
  obtenerDestino(idConversacion: string): Promise<DestinoSeguimiento | null>
}
