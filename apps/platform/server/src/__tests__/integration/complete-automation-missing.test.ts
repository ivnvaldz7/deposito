import crypto from 'node:crypto'
import express from 'express'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { platformDb as prisma } from '@platform/db'
import type { JwtPayload } from '@platform/core'
import { createAleBetRoutes } from '../../routes/ale-bet'
import { truncateDb } from '../utils/db-cleaner'
import { reserveSelectedLots, consumeActiveReservations } from '../../routes/ale-bet/reservas-service'
import { wrapRouterAsyncErrors } from '../../middlewares/async-errors'
import { httpErrorHandler } from '../../middlewares/http-error-handler'

vi.mock('../../routes/ale-bet/stock-projection/direct-sync', () => ({
  syncStockProjectionAfterCommit: vi.fn().mockResolvedValue(undefined),
  syncStockProjectionNow: vi.fn().mockResolvedValue(undefined),
}))

const app = express()
app.use(express.json())
app.use((req, _res, next) => {
  const value = req.headers.authorization?.split(' ')[1]
  if (value) req.user = jwt.verify(value, process.env.PLATFORM_JWT_SECRET ?? 'test-secret') as JwtPayload
  next()
})
app.use('/api/ale-bet', wrapRouterAsyncErrors(createAleBetRoutes()))
app.use(httpErrorHandler)

const token = `Bearer ${jwt.sign({ sub: 'missing-order-admin', apps: { 'ale-bet': { rol: 'admin', activo: true } } }, process.env.PLATFORM_JWT_SECRET ?? 'test-secret')}`

describe('complete pending Automation order without issuing a remito', () => {
  beforeAll(async () => { await prisma.$queryRaw`SELECT 1` })
  beforeEach(async () => { await truncateDb(prisma) })
  afterAll(async () => { await prisma.$disconnect() })

  it('deducts only the remaining units, marks the order dispatched, and replays idempotently', async () => {
    const suffix = crypto.randomUUID()
    const [customer, product, deposito] = await Promise.all([
      prisma.cliente.create({ data: { nombre: `Cliente ${suffix}` } }),
      prisma.producto.create({ data: { nombre: `Producto ${suffix}`, sku: `SKU-${suffix}`, unidadesPorCaja: 2 } }),
      prisma.ubicacionStock.create({ data: { codigo: 'DEPOSITO', nombre: 'Depósito' } }),
    ])
    const lote = await prisma.lote.create({ data: { productoId: product.id, numero: `LOTE-${suffix}`, cajas: 2, sueltos: 1, fechaVencimiento: new Date(Date.now() + 86_400_000) } })
    await prisma.saldoStock.create({ data: { productoId: product.id, loteId: lote.id, ubicacionId: deposito.id, cantidad: 5 } })
    const pedido = await prisma.pedido.create({
      data: {
        numero: `P-${suffix}`, clienteId: customer.id, origen: 'AUTOMATION', descuentoPorRemito: true,
        estado: 'PENDIENTE_PARCIAL', items: { create: { productoId: product.id, cantidad: 5, cantidadEntregada: 3 } },
      }, include: { items: true },
    })
    await prisma.$transaction(async (tx) => {
      await reserveSelectedLots(tx, pedido.id, [{ ...pedido.items[0]!, cantidad: 3 }], [{ itemPedidoId: pedido.items[0]!.id, productoId: product.id, loteId: lote.id, cantidad: 3 }])
      await consumeActiveReservations(tx, pedido.id, 'previous-admin')
    })
    await prisma.remito.create({
      data: {
        pedidoId: pedido.id, numero: `R-${suffix}`, transporteNombre: 'Entrega previa', transporteDireccion: 'Calle 1',
        clienteSnapshot: {}, transporteSnapshot: {}, itemsSnapshot: [{ productoId: product.id, nombre: product.nombre, cantidad: 3 }],
        descuentoAprobadoAt: new Date(), descuentoAprobadoPor: 'previous-admin', createdBy: 'previous-admin',
      },
    })

    const availability = await request(app).get(`/api/ale-bet/pedidos/${pedido.id}/faltantes-disponibilidad`)
      .set('Authorization', token).expect(200)
    expect(availability.body.allocations).toEqual([{ itemPedidoId: pedido.items[0]!.id, productoId: product.id, loteId: lote.id, cantidad: 2 }])
    const key = crypto.randomUUID()
    const complete = () => request(app).post(`/api/ale-bet/pedidos/${pedido.id}/completar-faltantes`)
      .set('Authorization', token)
      .set('Idempotency-Key', key)
      .send({ expectedVersion: pedido.version, fingerprint: availability.body.fingerprint, selecciones: availability.body.allocations, transferencias: availability.body.transferencias })

    const dispatched = await complete().expect(200)
    expect(dispatched.body).toMatchObject({ id: pedido.id, estado: 'DESPACHADO', version: 2 })
    expect(await prisma.itemPedido.findUniqueOrThrow({ where: { id: pedido.items[0]!.id } })).toMatchObject({ cantidad: 5, cantidadEntregada: 5, completado: true })
    expect(await prisma.saldoStock.findUniqueOrThrow({ where: { productoId_loteId_ubicacionId: { productoId: product.id, loteId: lote.id, ubicacionId: deposito.id } } })).toMatchObject({ cantidad: 0 })
    expect((await prisma.movimientoStock.findMany({ where: { pedidoId: pedido.id } })).map((movement) => movement.cantidad).sort((left, right) => left - right)).toEqual([-3, -2])
    expect(await prisma.reservaStock.count({ where: { itemPedidoId: pedido.items[0]!.id, loteId: lote.id, ubicacionId: deposito.id, estado: 'CONSUMIDA' } })).toBe(2)
    expect(await prisma.remito.count({ where: { pedidoId: pedido.id } })).toBe(1)

    const replay = await complete().expect(200)
    expect(replay.headers['idempotency-replayed']).toBe('true')
    expect(await prisma.movimientoStock.count({ where: { pedidoId: pedido.id } })).toBe(2)
    expect(await prisma.saldoStock.findUniqueOrThrow({ where: { productoId_loteId_ubicacionId: { productoId: product.id, loteId: lote.id, ubicacionId: deposito.id } } })).toMatchObject({ cantidad: 0 })
  })
})
