import { crearBaseDeDatosLocal } from '../src/shared/db/cliente-bd-local.js'
import { consumoIaDiario } from '../src/shared/db/schema/index.js'

async function principal(): Promise<void> {
  console.info('creando base PGlite con migraciones')
  const conexion = await crearBaseDeDatosLocal()
  try {
    const tablas = await conexion.pglite.query<{ tabla: string }>(
      `select tablename as tabla from pg_tables where schemaname = 'public' order by tablename`,
    )
    console.info(
      `tablas aplicadas (${tablas.rows.length}):`,
      tablas.rows.map((f) => f.tabla).join(', '),
    )

    const filas = await conexion.baseDeDatos
      .insert(consumoIaDiario)
      .values({ fecha: '2026-11-17', solicitudes: 1, tokensEntrada: 10, tokensSalida: 2 })
      .returning()
    console.info('consulta parametrizada OK:', filas[0])
  } finally {
    await conexion.cerrar()
  }
  console.info('diagnóstico completado')
}

principal().catch((error) => {
  console.error('diagnóstico fallido', error)
  process.exitCode = 1
})
