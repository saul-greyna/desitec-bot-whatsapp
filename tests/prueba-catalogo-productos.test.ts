import { describe, expect, it } from 'vitest'
import { buscarProductosLocal } from '../src/shared/catalogos/consultas.js'
import {
  confianzaCoincidencia,
  buscarProductos,
  normalizarMarcasTexto,
} from '../src/shared/catalogos/productos/index.js'
import type {
  CoincidenciaProducto,
  ProductoCatalogo,
} from '../src/shared/catalogos/productos/index.js'

const PRODUCTO: ProductoCatalogo = {
  id: 'producto-1',
  nombre: 'Notifier Detector de Humo FSP-951',
  url: 'https://www.desitec.com.mx/detector-fsp-951/',
  variantes: [],
}

function coincidencia(
  motivo: CoincidenciaProducto['motivo'],
  puntuacion: number,
): CoincidenciaProducto {
  return { producto: PRODUCTO, motivo, puntuacion }
}

describe('normalizarMarcasTexto', () => {
  it('prioriza paneles de control y mantiene la consulta generica sin confirmar un SKU', () => {
    const resultado = buscarProductosLocal('quiero paneles', { limite: 3 })
    expect(resultado.tipo).toBe('ambiguo')
    if (resultado.tipo !== 'ambiguo') throw new Error('Se esperaba una seleccion de paneles')
    expect(resultado.candidatos.length).toBeGreaterThan(0)
    expect(resultado.candidatos[0]?.producto.nombre).toMatch(/panel/iu)
    expect(resultado.candidatos[0]?.producto.nombre).not.toMatch(/anunciador|fuente|accesorio/iu)
  })
  it('corrige erratas inequivocas de marcas conocidas', () => {
    expect(normalizarMarcasTexto('panel hochicki')).toBe('panel hochiki')
    expect(normalizarMarcasTexto('detector notifer')).toBe('detector notifier')
  })

  it('conserva las marcas correctas y las palabras comunes', () => {
    expect(normalizarMarcasTexto('panel hochiki')).toBe('panel hochiki')
    expect(normalizarMarcasTexto('necesito dos detectores')).toBe('necesito dos detectores')
  })
})

describe('confianzaCoincidencia', () => {
  it('no confirma un SKU por una coincidencia parcial, aunque sea la unica o haya empate', () => {
    for (const productos of [
      [PRODUCTO],
      [PRODUCTO, { ...PRODUCTO, id: 'otro', nombre: 'Notifier Detector de Humo FSP-952' }],
    ]) {
      const catalogo = {
        fuente: 'ficticio',
        productos,
        conteos: {
          filas: productos.length,
          productos: productos.length,
          variantes: 0,
          descartados: 0,
        },
      }
      expect(buscarProductos(catalogo, 'detector humo notifier')).toMatchObject({ tipo: 'ambiguo' })
      expect(buscarProductos(catalogo, 'FSP-95').tipo).not.toBe('confirmado')
    }
  })
  it('marca como alta una coincidencia por nombre exacto o modelo', () => {
    expect(confianzaCoincidencia(coincidencia('nombre_exacto', 10))).toBe('alta')
    expect(confianzaCoincidencia(coincidencia('modelo', 10))).toBe('alta')
  })

  it('usa la relevancia interna para las coincidencias parciales', () => {
    expect(confianzaCoincidencia(coincidencia('parcial', 60))).toBe('media')
    expect(confianzaCoincidencia(coincidencia('parcial', 20))).toBe('baja')
    expect(confianzaCoincidencia(coincidencia('categoria', 50))).toBe('media')
  })
})
