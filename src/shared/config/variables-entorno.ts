import { z } from 'zod'

const booleanoDeCadena = z
  .union([z.boolean(), z.string()])
  .transform((valor) =>
    typeof valor === 'boolean' ? valor : valor.trim().toLowerCase() === 'true',
  )

const cadenaNoVacia = z
  .string()
  .optional()
  .transform((valor) => (valor && valor.length > 0 ? valor : undefined))

const listaDeNumeros = z
  .string()
  .optional()
  .transform((valor) =>
    (valor ?? '')
      .split(',')
      .map((numero) => numero.trim())
      .filter((numero) => numero.length > 0),
  )

const proveedorMensajeria = z.enum(['meta', '360dialog'])

const esquemaConfiguracionCuenta = z.object({
  codigo: z.string().min(1),
  nombreComercial: z.string().min(1),
  idNumeroTelefono: z.string().min(1),
  telefonoVisible: z.string().min(1),
  tokenAcceso: cadenaNoVacia,
  proveedor: proveedorMensajeria.optional(),
  credencialRef: cadenaNoVacia,
  webhookSecretRef: cadenaNoVacia,
  activa: z.boolean().default(true),
})

export type ConfiguracionCuenta = Omit<z.infer<typeof esquemaConfiguracionCuenta>, 'proveedor'> & {
  proveedor: z.infer<typeof proveedorMensajeria>
}

const esquemaCuentas = z.array(esquemaConfiguracionCuenta).min(1)

const esquemaEntorno = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  SIMULADOR_PORT: z.coerce.number().int().positive().default(3001),
  LOG_LEVEL: z.string().default('info'),
  DATABASE_URL: z.string().min(1),
  PROVEEDOR_MENSAJERIA_DEFECTO: proveedorMensajeria.default('360dialog'),
  D360_API_BASE_URL: z.string().url().default('https://waba-v2.360dialog.io'),
  META_APP_SECRET: cadenaNoVacia,
  META_VERIFY_TOKEN: cadenaNoVacia,
  META_API_VERSION: z.string().default('v21.0'),
  WHATSAPP_DRY_RUN: booleanoDeCadena.default(true),
  WHATSAPP_VENTANA_ATENCION_ACTIVA: booleanoDeCadena.default(true),
  WHATSAPP_SEGUIMIENTOS_ACTIVOS: booleanoDeCadena.default(false),
  WHATSAPP_SEGUIMIENTOS_INTERVALO_MS: z.coerce.number().int().positive().default(30_000),
  WHATSAPP_SEGUIMIENTOS_LOTE: z.coerce.number().int().positive().default(50),
  WHATSAPP_PAUSAR_SEGUIMIENTOS_POR_RESPUESTA: booleanoDeCadena.default(false),
  WHATSAPP_BOT_ACTIVO: booleanoDeCadena.default(true),
  WHATSAPP_BOT_NUMEROS_PERMITIDOS: listaDeNumeros,
  IA_ACTIVA: booleanoDeCadena.default(true),
  IA_PROVEEDOR: z.enum(['gemini']).default('gemini'),
  IA_MODELO: z.string().trim().min(1).default('gemini-3.5-flash-lite'),
  GEMINI_API_KEY: cadenaNoVacia,
  IA_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(4_000),
  IA_MODO: z.enum(['sombra', 'asistido', 'total']).default('total'),
  IA_MAX_TOKENS_SALIDA: z.coerce.number().int().min(64).max(4_096).default(256),
  IA_MAX_TOKENS_DIA: z.coerce.number().int().positive().max(10_000_000).default(100_000),
  IA_MAX_SOLICITUDES_DIA: z.coerce.number().int().positive().max(100_000).default(250),
  IA_HISTORIAL_MENSAJES: z.coerce.number().int().min(0).max(20).default(6),
  API_INTERNAL_KEY: cadenaNoVacia,
  WEBHOOK_BODY_LIMIT: z.coerce.number().int().positive().default(1_048_576),
  WHATSAPP_ACCOUNTS: z
    .string()
    .default('[]')
    .transform((valor, contexto) => {
      try {
        return esquemaCuentas.parse(JSON.parse(valor))
      } catch {
        contexto.addIssue({
          code: 'custom',
          message: 'WHATSAPP_ACCOUNTS debe ser un arreglo JSON no vacío de cuentas',
        })
        return z.NEVER
      }
    }),
})

type EntornoParseado = z.infer<typeof esquemaEntorno>

export type VariablesEntorno = Omit<EntornoParseado, 'WHATSAPP_ACCOUNTS'> & {
  WHATSAPP_ACCOUNTS: ConfiguracionCuenta[]
}

export type ConfiguracionIA = {
  activa: boolean
  proveedor: 'gemini'
  modelo: string
  claveApi: string | null
  timeoutMs: number
  modo: 'sombra' | 'asistido' | 'total'
  maxTokensSalida: number
  maxTokensDia: number
  maxSolicitudesDia: number
  historialMaximo: number
}

/**
 * Traduce las variables de entorno ya validadas a una configuración tipada.
 * El adaptador recibe este objeto; nunca lee `process.env` por su cuenta.
 */
export function configuracionIA(entorno: VariablesEntorno): ConfiguracionIA {
  return {
    activa: entorno.IA_ACTIVA,
    proveedor: entorno.IA_PROVEEDOR,
    modelo: entorno.IA_MODELO,
    claveApi: entorno.GEMINI_API_KEY ?? null,
    timeoutMs: entorno.IA_TIMEOUT_MS,
    modo: entorno.IA_MODO,
    maxTokensSalida: entorno.IA_MAX_TOKENS_SALIDA,
    maxTokensDia: entorno.IA_MAX_TOKENS_DIA,
    maxSolicitudesDia: entorno.IA_MAX_SOLICITUDES_DIA,
    historialMaximo: entorno.IA_HISTORIAL_MENSAJES,
  }
}

export function cargarVariablesEntorno(fuente: NodeJS.ProcessEnv = process.env): VariablesEntorno {
  const resultado = esquemaEntorno.safeParse(fuente)
  if (!resultado.success) {
    throw new Error(
      `Configuración de entorno inválida: ${JSON.stringify(resultado.error.flatten().fieldErrors)}`,
    )
  }

  const cuentas: ConfiguracionCuenta[] = resultado.data.WHATSAPP_ACCOUNTS.map((cuenta) => ({
    ...cuenta,
    proveedor: cuenta.proveedor ?? resultado.data.PROVEEDOR_MENSAJERIA_DEFECTO,
  }))

  const usaMeta = cuentas.some((cuenta) => cuenta.proveedor === 'meta')
  if (usaMeta && !resultado.data.META_APP_SECRET) {
    throw new Error(
      'Configuración de entorno inválida: META_APP_SECRET es obligatorio cuando hay cuentas con proveedor meta',
    )
  }
  if (usaMeta && !resultado.data.META_VERIFY_TOKEN) {
    throw new Error(
      'Configuración de entorno inválida: META_VERIFY_TOKEN es obligatorio cuando hay cuentas con proveedor meta',
    )
  }

  return { ...resultado.data, WHATSAPP_ACCOUNTS: cuentas }
}
