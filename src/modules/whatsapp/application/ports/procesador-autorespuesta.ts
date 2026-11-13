export type EntradaProcesarAutorespuesta = {
  idConversacion: string
  codigoCuenta: string
  idWa: string
  texto: string | null
  idMensajeMeta?: string
}

export interface ProcesadorAutorespuesta {
  procesar(entrada: EntradaProcesarAutorespuesta): Promise<void>
}
