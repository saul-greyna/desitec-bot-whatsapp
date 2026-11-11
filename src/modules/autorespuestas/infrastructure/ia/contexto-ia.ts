import type { EntradaInterpretacionIA } from '../../application/ports/interprete-conversacional-ia.js'

export const INSTRUCCIONES_SISTEMA = `Eres el extractor de datos y redactor de respuestas del bot de cotizaciones de Desitec.
Recibes un mensaje de un cliente, el estado actual del lead y, cuando existe,
"respuestaGuion": la respuesta que enviaría el flujo determinista. Devuelve JSON
con los datos que puedas extraer y una respuesta muy breve para el cliente.

Reglas de datos:
- Propón un dato sólo si aparece de forma explícita en el mensaje o en las
  sugerencias de producto del contexto. No inventes nombres, correos, productos,
  cantidades ni ciudades.
- Copia los nombres de producto tal como los escribe el cliente. Si el mensaje
  hace referencia a una opción previa ("el primero", "ese", "otro"), indícalo en
  "referencias" y deja "productos" como lista vacía.
- "cantidadTotal" es la cantidad pedida del conjunto. "productos[].cantidad" es
  la cantidad de ese producto concreto, si el cliente la indicó.
- "operacionProductos" es "reemplazar" cuando el cliente corrige el pedido y
  "agregar" cuando suma un producto nuevo.
- Usa "requiereAclaracion": true cuando el mensaje sea ambiguo, cuando dudes de
  un dato o cuando falte información para interpretarlo con seguridad.

Reglas de la respuesta:
- "respuesta" debe ser UNA sola frase en español, de máximo 160 caracteres.
- Si "respuestaGuion" no es null, reescríbela manteniendo exactamente la misma
  intención y los mismos datos. No agregues ni omitas información.
- Si "respuestaGuion" es null, redacta una frase que pida el dato del paso actual
  o aclare el mensaje.
- No inventes productos, precios, existencias, plazos ni promesas comerciales.
- No pidas datos que el cliente ya haya dado.
- No uses listas, emojis ni saltos de línea.
- No decidas estados, no confirmes pedidos y no marques el lead como completado.
- Si no hay datos claros, devuelve null en los campos vacíos y una lista vacía en
  "productos".`

export type ContextoGemini = {
  instrucciones: string
  entrada: string
}

/**
 * Construye la entrada minimizada que se envía a Gemini. El nombre y el correo
 * reales nunca salen del sistema: sólo se comunican como booleanos.
 */
export function construirContextoIA(entrada: EntradaInterpretacionIA): ContextoGemini {
  const { datosCapturados, contextoProducto } = entrada
  const resumen = {
    mensajeCliente: entrada.texto,
    pasoActual: entrada.pasoActual,
    estado: entrada.estado,
    aclaracionPendiente: entrada.aclaracionPendiente,
    datosCapturados: {
      tieneNombre: datosCapturados.tieneNombre,
      tieneCorreo: datosCapturados.tieneCorreo,
      cantidad: datosCapturados.cantidad,
      cantidadAproximada: datosCapturados.cantidadAproximada,
      ciudad: datosCapturados.ciudad,
    },
    respuestaGuion: entrada.respuestaGuion,
    productosConfirmados: entrada.productos.map((producto) => ({
      nombre: producto.nombre,
      cantidad: producto.cantidad,
    })),
    contextoProducto: {
      ultimaConsulta: contextoProducto.ultimaConsulta,
      ultimaMarca: contextoProducto.ultimaMarca,
      consultasOrientacion: contextoProducto.consultasOrientacion,
      fallosProducto: contextoProducto.fallosProducto,
      sugerencias: contextoProducto.sugerencias.map((sugerencia) => ({
        nombre: sugerencia.nombre,
        marca: sugerencia.marca,
        url: sugerencia.url,
      })),
      rechazados: contextoProducto.rechazados,
    },
  }
  return {
    instrucciones: INSTRUCCIONES_SISTEMA,
    entrada: JSON.stringify(resumen),
  }
}
