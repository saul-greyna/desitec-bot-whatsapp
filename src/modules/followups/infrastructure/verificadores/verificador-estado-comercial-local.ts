import { eq } from 'drizzle-orm'
import { conversaciones, leads } from '../../../../shared/db/schema/index.js'
import type { BaseDeDatos } from '../../../../shared/db/tipos.js'
import type { EstadoLead } from '../../../autorespuestas/domain/types/estado-lead.js'
import type { VerificadorEstadoComercial } from '../../domain/ports/verificador-estado-comercial.js'

/**
 * Estados en los que el lead ya no debe recibir seguimientos automaticos:
 * el asesor tomo la conversacion, el lead ya se entrego a Pipedrive o esta
 * fuera de cobertura.
 */
const ESTADOS_LEAD_SIN_SEGUIMIENTO: readonly EstadoLead[] = [
  'en_asesor',
  'listo_pipedrive',
  'fuera_de_cobertura',
]

// Los ids locales son UUID; evita enviar un valor arbitrario a PostgreSQL.
const PATRON_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export class VerificadorEstadoComercialLocal implements VerificadorEstadoComercial {
  constructor(private readonly baseDeDatos: BaseDeDatos) {}

  async puedeSeguir(idConversacion: string): Promise<boolean> {
    if (!PATRON_UUID.test(idConversacion)) {
      return false
    }

    const filas = await this.baseDeDatos
      .select({
        estadoConversacion: conversaciones.estado,
        estadoLead: leads.estado,
        completadoEn: leads.completadoEn,
      })
      .from(conversaciones)
      .leftJoin(leads, eq(leads.idConversacion, conversaciones.id))
      .where(eq(conversaciones.id, idConversacion))
      .limit(1)

    const fila = filas[0]
    if (!fila || fila.estadoConversacion !== 'abierta') {
      return false
    }
    if (fila.estadoLead === null || fila.estadoLead === undefined) {
      return true
    }
    if (fila.completadoEn !== null) {
      return false
    }
    return !ESTADOS_LEAD_SIN_SEGUIMIENTO.includes(fila.estadoLead)
  }
}
