import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { createPgConfig, type PglitePgConnection } from '@electric-sql/pglite/node-postgres'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Pool } from 'pg'
import type { ConexionBaseDeDatos } from './cliente-bd.js'
import * as esquema from './schema/index.js'

export type ConexionBaseDeDatosLocal = ConexionBaseDeDatos & { pglite: PGlite }

const CARPETA_MIGRACIONES = fileURLToPath(new URL('../../../drizzle/', import.meta.url))

type ConsultaParse = { types?: unknown }

/**
 * `drizzle-orm` entrega `types` como un objeto `{ getTypeParser }` (válido para
 * `pg-protocol`), pero el `pg-protocol` embebido en PGlite exige un array de OID
 * y llama a `types.forEach`. Sin este ajuste, toda consulta parametrizada —y por
 * tanto el migrador— falla en el simulador. Quitar el campo hace que Postgres
 * infiera los tipos de los parámetros, igual que hace `pg` cuando no hay
 * `types`. Solo afecta a la conexión local; producción sigue usando `pg`.
 */
function adaptarConexionPGlite(conexion: PglitePgConnection): void {
  const parseOriginal = conexion.parse.bind(conexion)
  conexion.parse = (consulta: ConsultaParse): void => {
    if (consulta.types !== undefined && !Array.isArray(consulta.types)) {
      const consultaSinTipos: ConsultaParse = { ...consulta }
      delete consultaSinTipos.types
      parseOriginal(consultaSinTipos)
      return
    }
    parseOriginal(consulta)
  }
}

/**
 * Base PostgreSQL embebida para el simulador y las pruebas locales. Reutiliza
 * el driver `node-postgres` de Drizzle gracias al adaptador oficial de PGlite:
 * el código de aplicación es idéntico al de producción y no hace falta Docker.
 *
 * Cada llamada crea una instancia aislada en memoria. No es un servidor: solo
 * puede usarla un proceso, con un único cliente de `pg` a la vez.
 */
export async function crearBaseDeDatosLocal(
  carpetaMigraciones: string = CARPETA_MIGRACIONES,
): Promise<ConexionBaseDeDatosLocal> {
  const pglite = new PGlite()
  const configuracionPg = createPgConfig(pglite)
  adaptarConexionPGlite(configuracionPg.connection)
  const pool = new Pool({ ...configuracionPg, max: 1 })
  const baseDeDatos = drizzle(pool, { schema: esquema })

  try {
    await migrate(baseDeDatos, { migrationsFolder: carpetaMigraciones })
  } catch (error) {
    await pool.end().catch(() => undefined)
    await pglite.close().catch(() => undefined)
    throw error
  }

  return {
    baseDeDatos,
    pool,
    pglite,
    cerrar: async () => {
      await pool.end()
      await pglite.close()
    },
  }
}
