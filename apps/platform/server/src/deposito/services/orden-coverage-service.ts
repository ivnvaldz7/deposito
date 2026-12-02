import { prisma } from '../lib/prisma'
import { categoriaZerox } from './zerox-catalogo'

export type CategoriaCobertura = 'droga' | 'frasco' | 'estuche' | 'etiqueta' | 'material_empaque'

export type CoberturaInput = {
  categoria: CategoriaCobertura
  productoId: string
  mercado?: string
  ordenId?: string
}

export type CoberturaOrden = CoberturaInput & {
  stockLocal: number
  demandaPrevia: number
  disponibleEstimado: number
  saldoZerox: number | null
  pendienteEsteban: number | null
}

function key(item: { categoria: CategoriaCobertura; productoId: string | null; mercado?: string | null }): string {
  return `${item.categoria}:${item.productoId}:${item.mercado ?? ''}`
}

function pendiente(orden: { cantidad: number; cantidadEntregada: number }): number {
  return Math.max(0, Number((orden.cantidad - orden.cantidadEntregada).toFixed(9)))
}

/** Una cobertura es una estimación, no una reserva; la entrega vuelve a comprobar stock bajo bloqueo. */
export async function calcularCoberturasOrdenes(items: CoberturaInput[]): Promise<CoberturaOrden[]> {
  if (items.length === 0) return []
  const ids = [...new Set(items.map((item) => item.productoId))]
  const [productos, drogas, estuches, etiquetas, frascos, materiales, ordenes, zerox, pedidosEsteban] = await Promise.all([
    prisma.depositoProducto.findMany({ where: { id: { in: ids } }, select: { id: true, categoria: true, nombreCompleto: true } }),
    prisma.inventarioDroga.groupBy({ by: ['productoId'], where: { productoId: { in: ids } }, _sum: { cantidad: true } }),
    prisma.inventarioEstuche.findMany({ where: { productoId: { in: ids } }, select: { productoId: true, mercado: true, cantidad: true } }),
    prisma.inventarioEtiqueta.findMany({ where: { productoId: { in: ids } }, select: { productoId: true, mercado: true, cantidad: true } }),
    prisma.inventarioFrasco.findMany({ where: { productoId: { in: ids } }, select: { productoId: true, total: true } }),
    prisma.inventarioMaterialEmpaque.findMany({ where: { productoId: { in: ids } }, select: { productoId: true, cantidad: true } }),
    prisma.ordenProduccion.findMany({ where: { productoId: { in: ids }, estado: 'solicitada' }, select: { id: true, categoria: true, productoId: true, mercado: true, cantidad: true, cantidadEntregada: true, createdAt: true } }),
    prisma.zeroxMovimiento.groupBy({ by: ['productoId'], where: { productoId: { in: ids } }, _sum: { delta: true } }),
    prisma.pedidoProveedorEstucheItem.findMany({ where: { productoId: { in: ids }, pedido: { completadoAt: null } }, select: { productoId: true, mercado: true, cantidad: true, cantidadRecibida: true } }),
  ])

  const productosPorId = new Map(productos.map((producto) => [producto.id, producto]))
  const stock = new Map<string, number>()
  const addStock = (stockKey: string, amount: number) => stock.set(stockKey, (stock.get(stockKey) ?? 0) + amount)
  for (const row of drogas) if (row.productoId) addStock(key({ categoria: 'droga', productoId: row.productoId }), row._sum.cantidad ?? 0)
  for (const row of estuches) if (row.productoId) addStock(key({ categoria: 'estuche', productoId: row.productoId, mercado: row.mercado }), row.cantidad)
  for (const row of etiquetas) if (row.productoId) addStock(key({ categoria: 'etiqueta', productoId: row.productoId, mercado: row.mercado }), row.cantidad)
  for (const row of frascos) if (row.productoId) addStock(key({ categoria: 'frasco', productoId: row.productoId }), row.total)
  for (const row of materiales) if (row.productoId) addStock(key({ categoria: 'material_empaque', productoId: row.productoId }), row.cantidad)

  const zeroxPorProducto = new Map(zerox.map((row) => [row.productoId, row._sum.delta ?? 0]))
  const estebanPorProductoMercado = new Map<string, number>()
  for (const row of pedidosEsteban) {
    const itemKey = key({ categoria: 'estuche', productoId: row.productoId, mercado: row.mercado })
    estebanPorProductoMercado.set(itemKey, (estebanPorProductoMercado.get(itemKey) ?? 0) + Math.max(0, row.cantidad - row.cantidadRecibida))
  }
  const ordenPorId = new Map(ordenes.map((orden) => [orden.id, orden]))
  return items.map((item) => {
    const producto = productosPorId.get(item.productoId)
    if (!producto || producto.categoria !== item.categoria ||
      (item.categoria === 'material_empaque' && categoriaZerox(producto) !== 'tapa')) {
      throw new Error('PRODUCTO_NO_ELEGIBLE')
    }
    if ((item.categoria === 'estuche' || item.categoria === 'etiqueta') && !item.mercado) throw new Error('MERCADO_REQUERIDO')
    const ordenActual = item.ordenId ? ordenPorId.get(item.ordenId) : undefined
    if (item.ordenId && (!ordenActual || key(ordenActual) !== key(item))) throw new Error('ORDEN_NO_COINCIDE')
    const demandaPrevia = ordenes.reduce((sum, orden) => {
      if (key(orden) !== key(item) || orden.id === item.ordenId) return sum
      if (ordenActual && (orden.createdAt > ordenActual.createdAt ||
        (orden.createdAt.getTime() === ordenActual.createdAt.getTime() && orden.id > ordenActual.id))) return sum
      return sum + pendiente(orden)
    }, 0)
    const stockLocal = stock.get(key(item)) ?? 0
    const disponibleEstimado = Math.max(0, Number((stockLocal - demandaPrevia).toFixed(9)))
    return {
      ...item,
      stockLocal,
      demandaPrevia,
      disponibleEstimado,
      saldoZerox: categoriaZerox(producto) ? zeroxPorProducto.get(item.productoId) ?? 0 : null,
      pendienteEsteban: item.categoria === 'estuche' ? estebanPorProductoMercado.get(key(item)) ?? 0 : null,
    }
  })
}
