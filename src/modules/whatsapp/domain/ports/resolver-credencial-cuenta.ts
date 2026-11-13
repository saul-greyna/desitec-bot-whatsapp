import type { ProveedorMensajeria } from '../types/proveedor-mensajeria.js'

export type CredencialesCuenta = {
  proveedor: ProveedorMensajeria
  credencialRef: string | null
  tokenAcceso: string | null
}

export interface ResolverCredencialCuenta {
  resolver(cuenta: CredencialesCuenta): string | null
}
