import type { RepositorioCuentaWhatsApp } from '../../domain/ports/repositorio-cuenta-whatsapp.js'
import type { ResolverSecretoWebhookCuenta } from '../../domain/ports/resolver-secreto-webhook.js'

export type FuenteSecretos = Record<string, string | undefined>

export class ResolverSecretoWebhookEntorno implements ResolverSecretoWebhookCuenta {
  constructor(
    private readonly cuentas: RepositorioCuentaWhatsApp,
    private readonly fuente: FuenteSecretos = process.env,
  ) {}

  async obtener(idNumeroTelefono: string): Promise<string | null> {
    const cuenta = await this.cuentas.buscarPorIdNumeroTelefono(idNumeroTelefono)
    if (!cuenta?.webhookSecretRef) {
      return null
    }
    const valor = this.fuente[cuenta.webhookSecretRef]
    return valor && valor.length > 0 ? valor : null
  }
}
