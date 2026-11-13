export type OrigenPausa = 'cliente' | 'asesor'

export interface PausadorSeguimientos {
  pausarPorRespuesta(idConversacion: string, origen?: OrigenPausa): Promise<number>
}
