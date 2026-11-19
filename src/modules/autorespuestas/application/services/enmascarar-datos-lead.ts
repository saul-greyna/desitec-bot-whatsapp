const CORREO_ELECTRONICO = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/giu
const TELEFONO = /(?<!\d)(?:\+?52[\s.-]?)?(?:\d[\s().-]?){9,14}\d(?!\d)/gu

/**
 * Elimina del texto los datos personales que no deben llegar al proveedor de
 * IA. Se enmascaran correos y secuencias largas de dígitos (teléfonos), sin
 * tocar cantidades cortas como "100 piezas" ni códigos de producto breves.
 */
export function enmascararDatosPersonales(texto: string): string {
  return texto.replace(CORREO_ELECTRONICO, '[correo]').replace(TELEFONO, '[telefono]')
}
