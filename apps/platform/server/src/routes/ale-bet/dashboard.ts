import { Router } from 'express'
import { platformDb as prisma } from '@platform/db'
import { getAppAccess, hasPermission, type JwtPayload } from '@platform/core'
import { requirePermission } from '../../middlewares/require-permission'
import { aggregateProductAvailability } from './stock-aggregation'
import { automationDocumentTrayWhere, visibleEnOperacion } from './automation-document-tray'

const router = Router()

async function getPlatformUserNames(): Promise<Map<string, string>> {
  try {
    const users = await prisma.platformUser.findMany({
      select: { id: true, nombre: true },
    })

    return new Map(users.map((user) => [user.id, user.nombre]))
  } catch {
    return new Map()
  }
}

router.get('/', requirePermission('ale-bet', 'dashboard.read'), async (req, res) => {
  const role = req.user ? getAppAccess(req.user as JwtPayload, 'ale-bet')?.rol : undefined
  const isArmador = role === 'armador'
  const canReadStock = req.user ? hasPermission(req.user as JwtPayload, 'ale-bet', 'stock.read') : false
  // La lista de recientes conserva los pedidos despachados y excluye cargas erróneas anuladas.
  const operationalVisibility = isArmador
    ? { origen: 'MANUAL' as const }
    : automationDocumentTrayWhere()
  const recentVisibility = isArmador
    ? { origen: 'MANUAL' as const }
    : role === 'vendedor'
      ? { vendedorId: (req.user as JwtPayload).sub }
      : {}

  const [productos, pedidosHoy, pendientesTomar, preparados, enArmado, pedidosRecientes, movimientosRecientes, users] = await Promise.all([
    prisma.producto.findMany({
      where: { activo: true },
      include: {
        lotes: {
          where: { activo: true },
          include: {
            saldos: { include: { ubicacion: { select: { codigo: true } } } },
            reservas: { where: { estado: 'ACTIVA' }, select: { cantidad: true } },
          },
        },
      },
    }),
    prisma.pedido.count({
      where: {
        ...operationalVisibility,
      },
    }),
    isArmador ? prisma.pedido.count({ where: { estado: 'APROBADO', origen: 'MANUAL' } }) : Promise.resolve(0),
    isArmador ? prisma.pedido.count({ where: { estado: 'PREPARADO', origen: 'MANUAL' } }) : Promise.resolve(0),
    isArmador ? prisma.pedido.count({ where: { estado: 'EN_ARMADO', origen: 'MANUAL' } }) : Promise.resolve(0),
    prisma.pedido.findMany({
      where: { ...recentVisibility, ...visibleEnOperacion },
      take: 10,
      orderBy: { createdAt: 'desc' },
      include: {
        cliente: true,
        items: true,
      },
    }),
    canReadStock ? prisma.movimientoStock.findMany({
      take: 10,
      orderBy: { createdAt: 'desc' },
    }) : Promise.resolve([]),
    getPlatformUserNames(),
  ])

  const userMap = users
  const movimientoProductoIds = [...new Set(movimientosRecientes.map((movimiento) => movimiento.productoId))]
  const productosDeMovimientos = movimientoProductoIds.length > 0
    ? await prisma.producto.findMany({
      where: { id: { in: movimientoProductoIds } },
      select: { id: true, nombre: true },
    })
    : []
  const productoNombrePorId = new Map(productosDeMovimientos.map((producto) => [producto.id, producto.nombre]))

  const productosCriticos = productos.flatMap((producto) => {
    const disponibilidad = aggregateProductAvailability(producto)
    if (!disponibilidad.stockBajo || producto.stockMinimo === null) return []

    return [{
      id: producto.id,
      nombre: producto.nombre,
      stockActual: disponibilidad.stockTotal,
      stockMinimo: producto.stockMinimo,
    }]
  })
  const stockCritico = productosCriticos.length

  res.json({
    stockCritico,
    productosCriticos,
    pedidosHoy,
    pendientesRemito: isArmador ? 0 : pedidosHoy,
    enArmado,
    pendientesTomar,
    preparados,
    esperandoProduccion: 0, // BACKEND PENDIENTE: schema actual no soporta ItemPedido.estado = ESPERA_PRODUCCION
    totalProductos: productos.length,
    pedidosRecientes: pedidosRecientes.map((pedido) => ({
      id: pedido.id,
      numero: pedido.numero,
      estado: pedido.estado,
      origen: pedido.origen,
      clienteNombre: pedido.cliente.nombre,
      vendedorNombre: pedido.origen === 'AUTOMATION' ? 'Automation' : userMap.get(pedido.vendedorId ?? '') ?? 'Sin vendedor',
      armadorNombre: pedido.armadorId ? (userMap.get(pedido.armadorId) ?? 'Sin armador') : null,
      cantidadItems: pedido.items.length,
      createdAt: pedido.createdAt,
    })),
    movimientosRecientes: movimientosRecientes.map((movimiento) => ({
      id: movimiento.id,
      productoNombre: productoNombrePorId.get(movimiento.productoId) ?? 'Producto no disponible',
      tipo: movimiento.tipo,
      cantidad: movimiento.cantidad,
      referencia: movimiento.referencia,
      createdAt: movimiento.createdAt,
    })),
  })
})

export default router
