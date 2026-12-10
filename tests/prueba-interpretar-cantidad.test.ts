import { describe, expect, it } from 'vitest'
import { interpretarCantidad } from '../src/modules/autorespuestas/domain/services/interpretar-cantidad.js'

describe('interpretarCantidad', () => {
  it.each([
    ['6', 6],
    ['3.', 3],
    ['6!', 6],
    ['seis', 6],
    ['unas 6', 6],
    ['7 piezas', 7],
    ['dieciséis', 16],
    ['6 estaciones de 500 GPM', 6],
  ])('acepta la cantidad %s', (texto, valor) => {
    expect(interpretarCantidad(texto)).toMatchObject({ tipo: 'valida', valor })
  })

  it('devuelve todas las cantidades cuando hay varias', () => {
    expect(interpretarCantidad('2 gabinetes y 6 estaciones')).toEqual({
      tipo: 'multiple',
      valores: [2, 6],
    })
  })

  it.each(['0', '-2', 'muchas', '1e3', 'ana6@example.com'])(
    'no encuentra una cantidad valida en %s',
    (texto) => {
      expect(interpretarCantidad(texto)).toEqual({ tipo: 'ausente' })
    },
  )

  it.each(['2.5', '3,5'])('marca como ambigua la cantidad %s', (texto) => {
    expect(interpretarCantidad(texto)).toEqual({ tipo: 'ambigua' })
  })

  it.each(['3-5', 'entre 3 y 5', 'de 3 a 5', '4 o 5'])(
    'marca como rango la cantidad %s',
    (texto) => {
      expect(interpretarCantidad(texto)).toEqual({ tipo: 'rango' })
    },
  )

  it.each(['500 GPM', 'modelo 500', 'modelo: 500', '10 kW', '8 ton'])(
    'marca como tecnica la cantidad %s',
    (texto) => {
      expect(interpretarCantidad(texto)).toEqual({ tipo: 'tecnica' })
    },
  )
})
