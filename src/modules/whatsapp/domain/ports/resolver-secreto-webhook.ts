export interface ResolverSecretoWebhookCuenta {
  obtener(idNumeroTelefono: string): Promise<string | null>
}
