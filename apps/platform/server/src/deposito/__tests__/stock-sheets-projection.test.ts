import { describe, expect, it, vi } from 'vitest'

vi.mock('@platform/db', () => ({
  Mercado: {
    argentina: 'argentina', colombia: 'colombia', no_exportable: 'no_exportable', mexico: 'mexico',
    ecuador: 'ecuador', bolivia: 'bolivia', paraguay: 'paraguay', VENEZUELA: 'VENEZUELA',
  },
}))

import { buildEstebanPendingRows, buildZeroxPendingRows } from '../services/stock-sheets-projection'

describe('proyección de pendientes de Esteban en Sheets', () => {
  it('incluye solo saldos abiertos y ordena por pedido', () => {
    const rows = buildEstebanPendingRows([
      { nombreProducto: 'Estuche terminado', mercado: 'argentina', cantidad: 100, cantidadRecibida: 100, pedido: { referencia: 'OC-3', fechaPedido: new Date('2026-11-04T00:00:00.000Z') } },
      { nombreProducto: 'Estuche B', mercado: 'colombia', cantidad: 80, cantidadRecibida: 20, pedido: { referencia: '  OC-2  ', fechaPedido: new Date('2026-11-03T00:00:00.000Z') } },
      { nombreProducto: 'Estuche A', mercado: 'argentina', cantidad: 50, cantidadRecibida: 0, pedido: { referencia: null, fechaPedido: new Date('2026-11-02T00:00:00.000Z') } },
    ])

    expect(rows).toEqual([
      { fechaPedido: new Date('2026-11-02T00:00:00.000Z'), articulo: 'Estuche A', mercado: 'argentina', pedido: 50, entregado: 0, pendiente: 50 },
      { fechaPedido: new Date('2026-11-03T00:00:00.000Z'), articulo: 'Estuche B', mercado: 'colombia', pedido: 80, entregado: 20, pendiente: 60 },
    ])
  })

  it('asigna las salidas de ZEROX a los ingresos pendientes por antigüedad', () => {
    const rows = buildZeroxPendingRows([
      { id: 'a', productoId: 'frasco-a', nombreProducto: 'Frasco A', tipo: 'ingreso', cantidad: 100, fechaMovimiento: new Date('2026-11-01T00:00:00.000Z'), registradoAt: new Date('2026-11-01T10:00:00.000Z') },
      { id: 'b', productoId: 'frasco-a', nombreProducto: 'Frasco A', tipo: 'ingreso', cantidad: 80, fechaMovimiento: new Date('2026-11-02T00:00:00.000Z'), registradoAt: new Date('2026-11-02T10:00:00.000Z') },
      { id: 'c', productoId: 'frasco-a', nombreProducto: 'Frasco A renombrado', tipo: 'salida', cantidad: 120, fechaMovimiento: new Date('2026-11-03T00:00:00.000Z'), registradoAt: new Date('2026-11-03T10:00:00.000Z') },
      { id: 'd', productoId: 'frasco-b', nombreProducto: 'Frasco B', tipo: 'ingreso', cantidad: 30, fechaMovimiento: new Date('2026-11-04T00:00:00.000Z'), registradoAt: new Date('2026-11-04T10:00:00.000Z') },
    ])

    expect(rows).toEqual([
      { fechaPedido: new Date('2026-11-02T00:00:00.000Z'), articulo: 'Frasco A', pedido: 80, entregado: 20, pendiente: 60 },
      { fechaPedido: new Date('2026-11-04T00:00:00.000Z'), articulo: 'Frasco B', pedido: 30, entregado: 0, pendiente: 30 },
    ])
  })
})
