import { describe, expect, it } from 'vitest'
import { RepositorioDrizzleConsumoIA } from '../src/modules/ia/infrastructure/repositories/repositorio-drizzle-consumo-ia.js'
import { crearBaseDeDatosLocal } from '../src/shared/db/cliente-bd-local.js'
import { consumoIaDiario } from '../src/shared/db/schema/index.js'

describe('base de datos local del simulador', () => {
  it('aplica las migraciones sin Docker y respeta el presupuesto de IA', async () => {
    const conexion = await crearBaseDeDatosLocal()

    try {
      const repositorio = new RepositorioDrizzleConsumoIA(conexion.baseDeDatos)
      const fecha = '2026-11-17'
      const limites = { maxSolicitudes: 2, maxTokens: 500 }

      const primera = await repositorio.reservarSolicitud(fecha, limites)
      const segunda = await repositorio.reservarSolicitud(fecha, limites)
      const tercera = await repositorio.reservarSolicitud(fecha, limites)

      expect(primera).toMatchObject({ permitido: true })
      expect(segunda).toMatchObject({ permitido: true })
      expect(tercera).toEqual({ permitido: false, motivo: 'solicitudes' })

      await repositorio.registrarTokens(fecha, { entrada: 120, salida: 30 })
      // La migración 0010 crea esta tabla; la consulta con Drizzle comprueba
      // que el esquema y el mapeo de tipos funcionan de extremo a extremo.
      const filas = await conexion.baseDeDatos.select().from(consumoIaDiario)
      expect(filas).toHaveLength(1)
      expect(filas[0]).toMatchObject({
        fecha,
        solicitudes: 2,
        tokensEntrada: 120,
        tokensSalida: 30,
      })

      await repositorio.registrarTokens('2026-11-18', { entrada: 90, salida: 10 })
      const agotadaPorTokens = await repositorio.reservarSolicitud('2026-11-18', {
        maxSolicitudes: 5,
        maxTokens: 100,
      })
      expect(agotadaPorTokens).toEqual({ permitido: false, motivo: 'tokens' })
    } finally {
      await conexion.cerrar()
    }
  }, 30_000)
})
