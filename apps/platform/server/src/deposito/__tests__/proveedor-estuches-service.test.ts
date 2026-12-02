import { describe, expect, it, vi } from 'vitest'

vi.mock('@platform/db', () => ({ Prisma: {} }))
vi.mock('../lib/prisma', () => ({ prisma: {} }))

import { prepararEntregaProveedor, ProveedorEstuchesError } from '../services/proveedor-estuches-service'

describe('diferencias de entrega de Esteban', () => {
  it('conserva el pedido original cuando la entrega es parcial', () => {
    expect(prepararEntregaProveedor(
      { cantidad: 6000, cantidadRecibida: 0 },
      { cantidad: 5800, aceptarExcedente: false },
    )).toEqual({ cantidadObjetivo: 6000, observacion: null })
  })

  it('requiere confirmar y audita un excedente antes de ajustar el pedido', () => {
    expect(() => prepararEntregaProveedor(
      { cantidad: 6000, cantidadRecibida: 0 },
      { cantidad: 6700, aceptarExcedente: false },
    )).toThrow(ProveedorEstuchesError)

    expect(prepararEntregaProveedor(
      { cantidad: 6000, cantidadRecibida: 0 },
      { cantidad: 6700, aceptarExcedente: true, observacion: 'Remito 72' },
    )).toEqual({
      cantidadObjetivo: 6700,
      observacion: 'Remito 72\nExcedente autorizado: +700 unidades sobre el pendiente de 6000.',
    })
  })
})
