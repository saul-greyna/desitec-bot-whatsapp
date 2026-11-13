import { z } from 'zod'

export const INTENCIONES_IA = [
  'saludo',
  'cotizacion',
  'informacion',
  'solicitud_humano',
  'correccion',
  'referencia',
  'confirmacion',
  'negacion',
  'otro',
] as const

export const REFERENCIAS_IA = [
  'primero',
  'segundo',
  'tercero',
  'ese',
  'otro',
  'misma_marca',
] as const

const MAXIMO_PRODUCTOS = 20
const MAXIMO_REFERENCIAS = 10
const MAXIMO_RESPUESTA_ESQUEMA = 200

/**
 * Límite final del texto que se envía al cliente. El esquema admite hasta 200
 * caracteres para no descartar respuestas válidas por un margen pequeño; el
 * adaptador recorta a este valor antes de devolver la salida.
 */
export const MAXIMO_CARACTERES_RESPUESTA = 160

/**
 * Contrato estricto de la respuesta de Gemini. Se valida con Zod antes de
 * entrar al motor de negocio; cualquier campo desconocido o tipo incorrecto
 * provoca el fallback determinista.
 */
export const esquemaInterpretacionIA = z.strictObject({
  intencion: z.enum(INTENCIONES_IA).nullable(),
  nombre: z.string().trim().max(120).nullable(),
  correo: z.string().trim().max(254).nullable(),
  respuesta: z.string().trim().max(MAXIMO_RESPUESTA_ESQUEMA).nullable(),
  productos: z
    .array(
      z.strictObject({
        nombre: z.string().trim().min(1).max(200),
        cantidad: z.number().int().positive().max(999_999).nullable(),
      }),
    )
    .max(MAXIMO_PRODUCTOS),
  cantidadTotal: z.number().int().positive().max(999_999).nullable(),
  operacionProductos: z.enum(['agregar', 'reemplazar']).nullable(),
  ciudad: z.string().trim().max(120).nullable(),
  requiereAclaracion: z.boolean(),
  referencias: z.array(z.enum(REFERENCIAS_IA)).max(MAXIMO_REFERENCIAS).nullable(),
})

export type InterpretacionIA = z.infer<typeof esquemaInterpretacionIA>

const CADENA_NULA = { type: ['string', 'null'], maxLength: 200 }
const NUMERO_NULO = { type: ['integer', 'null'], minimum: 1, maximum: 999_999 }

/**
 * JSON Schema que se envía en `response_format`. Se mantiene alineado con el
 * esquema Zod; no se usa para validar, solo para restringir la salida del modelo.
 */
export const ESQUEMA_RESPUESTA_IA_JSON = {
  type: 'object',
  properties: {
    intencion: {
      type: ['string', 'null'],
      enum: [...INTENCIONES_IA, null],
    },
    nombre: CADENA_NULA,
    correo: { type: ['string', 'null'], maxLength: 254 },
    respuesta: { type: ['string', 'null'], maxLength: MAXIMO_RESPUESTA_ESQUEMA },
    productos: {
      type: 'array',
      maxItems: MAXIMO_PRODUCTOS,
      items: {
        type: 'object',
        properties: {
          nombre: { type: 'string', minLength: 1, maxLength: 200 },
          cantidad: NUMERO_NULO,
        },
        required: ['nombre', 'cantidad'],
      },
    },
    cantidadTotal: NUMERO_NULO,
    operacionProductos: {
      type: ['string', 'null'],
      enum: ['agregar', 'reemplazar', null],
    },
    ciudad: CADENA_NULA,
    requiereAclaracion: { type: 'boolean' },
    referencias: {
      type: ['array', 'null'],
      maxItems: MAXIMO_REFERENCIAS,
      items: { type: 'string', enum: [...REFERENCIAS_IA] },
    },
  },
  required: [
    'intencion',
    'nombre',
    'correo',
    'respuesta',
    'productos',
    'cantidadTotal',
    'operacionProductos',
    'ciudad',
    'requiereAclaracion',
    'referencias',
  ],
}
