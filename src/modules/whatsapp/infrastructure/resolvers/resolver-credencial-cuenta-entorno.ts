import type {
  CredencialesCuenta,
  ResolverCredencialCuenta,
} from '../../domain/ports/resolver-credencial-cuenta.js'

export type FuenteCredenciales = Record<string, string | undefined>

export class ResolverCredencialCuentaEntorno implements ResolverCredencialCuenta {
  constructor(private readonly fuente: FuenteCredenciales = process.env) {}

  resolver(cuenta: CredencialesCuenta): string | null {
    const referencia = cuenta.credencialRef
    if (referencia) {
      const valor = this.fuente[referencia]
      return valor && valor.length > 0 ? valor : null
    }
    return cuenta.tokenAcceso
  }
}
