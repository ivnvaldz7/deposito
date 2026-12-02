import crypto from 'crypto'
import express from 'express'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { platformDb as prisma, TipoReglaTransferenciaProducto } from '@platform/db'
import type { JwtPayload } from '@platform/core'
import { createAleBetRoutes } from '../../routes/ale-bet/index'
import { truncateDb } from '../utils/db-cleaner'

const { syncAfterCommit } = vi.hoisted(() => ({ syncAfterCommit: vi.fn<() => Promise<void>>().mockResolvedValue(undefined) }))
vi.mock('../../routes/ale-bet/stock-projection/direct-sync', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../routes/ale-bet/stock-projection/direct-sync')>()
  return { ...actual, syncStockProjectionAfterCommit: syncAfterCommit }
})

declare module 'express-serve-static-core' {
  interface Request { user?: JwtPayload }
}

const app = express()
app.use(express.json())
app.use((req, _res, next) => {
  const token = req.headers.authorization?.split(' ')[1]
  if (token) req.user = jwt.verify(token, process.env.PLATFORM_JWT_SECRET ?? 'test-secret') as JwtPayload
  next()
})
app.use('/api/ale-bet', createAleBetRoutes())

function auth(role: 'admin' | 'encargado' | 'vendedor'): string {
  return `Bearer ${jwt.sign({ sub: 'archive-admin-test', email: 'archive@test.local', apps: { 'ale-bet': { rol: role, activo: true } } }, process.env.PLATFORM_JWT_SECRET ?? 'test-secret')}`
}

describe('manual lot archive', () => {
  beforeAll(async () => { await prisma.$queryRaw`SELECT 1` })
  beforeEach(async () => {
    await truncateDb(prisma)
    syncAfterCommit.mockReset().mockResolvedValue(undefined)
  })
  afterAll(async () => { await prisma.$disconnect() })

  async function fixture() {
    const id = crypto.randomUUID()
    const location = await prisma.ubicacionStock.create({ data: { codigo: 'DEPOSITO', nombre: 'Depósito' } })
    const product = await prisma.producto.create({ data: { nombre: `Producto ${id}`, sku: `SKU-${id}`, unidadesPorCaja: 1 } })
    const lot = await prisma.lote.create({ data: { numero: `LA${id.slice(0, 6)}`, productoId: product.id } })
    await prisma.platformUser.create({ data: { id: 'archive-admin-test', email: 'archive@test.local', nombre: 'Administrador de prueba', password: 'test' } })
    return { location, product, lot }
  }

  function archiveUrl(productId: string, lotId: string): string {
    return `/api/ale-bet/productos/${productId}/stock/lotes/${lotId}/archivar`
  }

  it('archives once, audits actor and time, and preserves zero balance and history', async () => {
    const { product, lot } = await fixture()
    const url = archiveUrl(product.id, lot.id)
    const response = await request(app).patch(url).set('Authorization', auth('encargado')).set('Idempotency-Key', 'archive-1').send({})
    expect(response.status).toBe(200)
    expect(response.body).toMatchObject({ loteId: lot.id, numero: lot.numero, archivadoPorId: 'archive-admin-test' })
    expect(new Date(response.body.archivadoAt).getTime()).toBeGreaterThan(0)
    expect((await prisma.lote.findUniqueOrThrow({ where: { id: lot.id } })).activo).toBe(false)
    expect(await prisma.saldoStock.count({ where: { loteId: lot.id } })).toBe(0)
    expect(await prisma.movimientoStock.count({ where: { loteId: lot.id } })).toBe(0)

    const audit = await prisma.platformAuditoria.findMany({ where: { action: 'ALEBET_LOTE_ARCHIVADO' } })
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ actorId: 'archive-admin-test', app: 'ale_bet' })
    expect(await prisma.stockProjectionOutbox.count({ where: { productId: product.id, causeType: 'LOT_ARCHIVED' } })).toBe(1)

    const history = await request(app).get(`/api/ale-bet/productos/${product.id}/lotes/historial`).set('Authorization', auth('admin'))
    expect(history.status).toBe(200)
    expect(history.body[0]).toMatchObject({ id: lot.id, activo: false, stockTotal: 0, archivadoPor: 'Administrador de prueba' })
    expect(history.body[0].archivadoAt).toBe(response.body.archivadoAt)

    const replay = await request(app).patch(url).set('Authorization', auth('encargado')).set('Idempotency-Key', 'archive-1').send({})
    expect(replay.status).toBe(200)
    expect(replay.body).toEqual(response.body)
    const repeat = await request(app).patch(url).set('Authorization', auth('encargado')).set('Idempotency-Key', 'archive-2').send({})
    expect(repeat.status).toBe(409)
    expect(repeat.body.code).toBe('ALREADY_ARCHIVED')
    expect(await prisma.platformAuditoria.count({ where: { action: 'ALEBET_LOTE_ARCHIVADO' } })).toBe(1)
  })

  it('searches a lot number across products and returns the complete movement ledger with a declared cancellation return', async () => {
    const { product, lot, location } = await fixture()
    const otherProduct = await prisma.producto.create({ data: { nombre: 'Otra presentación', sku: `OTHER-${crypto.randomUUID()}`, unidadesPorCaja: 1 } })
    const otherLot = await prisma.lote.create({ data: { numero: lot.numero, productoId: otherProduct.id } })
    const customer = await prisma.cliente.create({ data: { nombre: 'Veterinaria de prueba' } })
    const cancelledAt = new Date('2026-11-18T16:16:25.418Z')
    const order = await prisma.pedido.create({ data: {
      numero: 'P-RETURN-TEST', clienteId: customer.id, estado: 'CANCELADO', canceladoAt: cancelledAt,
      motivoCancelacion: 'Pedido duplicado: carga duplicada',
    } })
    await prisma.saldoStock.create({ data: { productoId: product.id, loteId: lot.id, ubicacionId: location.id, cantidad: 15 } })
    for (let index = 0; index < 11; index += 1) {
      await prisma.movimientoStock.create({ data: {
        productoId: product.id, loteId: lot.id, usuarioId: 'archive-admin-test', tipo: 'SALIDA_PEDIDO',
        cantidad: -1, destinoUbicacionId: location.id, createdAt: new Date(cancelledAt.getTime() - (12 - index) * 60_000),
      } })
    }
    await prisma.movimientoStock.create({ data: {
      productoId: product.id, loteId: lot.id, usuarioId: 'archive-admin-test', tipo: 'DEVOLUCION_PEDIDO',
      cantidad: 4, pedidoId: order.id, reservaId: 'return-reservation-reference', referencia: 'DEVOLUCION_PEDIDO:P-RETURN-TEST',
      destinoUbicacionId: location.id, createdAt: cancelledAt,
    } })

    const response = await request(app)
      .get(`/api/ale-bet/productos/lotes/historial?numero=${encodeURIComponent(lot.numero)}`)
      .set('Authorization', auth('admin'))

    expect(response.status).toBe(200)
    expect(response.body).toHaveLength(2)
    const result = response.body.find((entry: { productoId: string }) => entry.productoId === product.id)
    expect(result).toMatchObject({ numero: lot.numero, productoNombre: product.nombre, movimientos: expect.any(Array) })
    expect(result.movimientos).toHaveLength(12)
    expect(result.movimientos[0]).toMatchObject({
      tipo: 'DEVOLUCION_PEDIDO', cantidad: 4, saldoPosterior: 15,
      motivoVisible: expect.stringContaining('Pedido duplicado: carga duplicada'),
    })
  })

  it('refuses lots with physical stock and callers without adjust permission', async () => {
    const { product, lot, location } = await fixture()
    await prisma.saldoStock.create({ data: { productoId: product.id, loteId: lot.id, ubicacionId: location.id, cantidad: 3 } })
    const url = archiveUrl(product.id, lot.id)
    const denied = await request(app).patch(url).set('Authorization', auth('vendedor')).set('Idempotency-Key', 'archive-denied').send({})
    expect(denied.status).toBe(403)
    const stocked = await request(app).patch(url).set('Authorization', auth('admin')).set('Idempotency-Key', 'archive-stocked').send({})
    expect(stocked.status).toBe(409)
    expect(stocked.body.code).toBe('HAS_STOCK')
    expect((await prisma.lote.findUniqueOrThrow({ where: { id: lot.id } })).activo).toBe(true)
    expect(await prisma.platformAuditoria.count({ where: { action: 'ALEBET_LOTE_ARCHIVADO' } })).toBe(0)
  })

  it('rejects the legacy active flag update so it cannot bypass archive checks', async () => {
    const { product, lot, location } = await fixture()
    await prisma.saldoStock.create({ data: { productoId: product.id, loteId: lot.id, ubicacionId: location.id, cantidad: 3 } })
    const response = await request(app)
      .put(`/api/ale-bet/productos/${product.id}/lotes/${lot.id}`)
      .set('Authorization', auth('admin'))
      .send({ activo: false })
    expect(response.status).toBe(400)
    const reactivate = await request(app)
      .put(`/api/ale-bet/productos/${product.id}/lotes/${lot.id}`)
      .set('Authorization', auth('admin'))
      .send({ activo: true })
    expect(reactivate.status).toBe(400)
    expect((await prisma.lote.findUniqueOrThrow({ where: { id: lot.id } })).activo).toBe(true)
    expect(await prisma.saldoStock.findFirst({ where: { loteId: lot.id }, select: { cantidad: true } })).toEqual({ cantidad: 3 })
    expect(await prisma.platformAuditoria.count({ where: { action: 'ALEBET_LOTE_ARCHIVADO' } })).toBe(0)
  })

  it('refuses an active reservation even when the physical balance is zero', async () => {
    const { product, lot, location } = await fixture()
    const customer = await prisma.cliente.create({ data: { nombre: 'Cliente de prueba' } })
    const order = await prisma.pedido.create({ data: { numero: 'P-ARCHIVE-TEST', clienteId: customer.id } })
    await prisma.reservaStock.create({ data: { pedidoId: order.id, loteId: lot.id, ubicacionId: location.id, cantidad: 1 } })
    const response = await request(app).patch(archiveUrl(product.id, lot.id)).set('Authorization', auth('admin')).set('Idempotency-Key', 'archive-reserved').send({})
    expect(response.status).toBe(409)
    expect(response.body.code).toBe('RESERVED')
    expect((await prisma.lote.findUniqueOrThrow({ where: { id: lot.id } })).activo).toBe(true)
  })

  it('reactivates an archived lot when a new authorized stock ingreso arrives', async () => {
    const { product, lot, location } = await fixture()
    const archived = await request(app).patch(archiveUrl(product.id, lot.id)).set('Authorization', auth('admin')).set('Idempotency-Key', 'archive-before-ingreso').send({})
    expect(archived.status).toBe(200)

    const ingreso = await request(app)
      .patch(`/api/ale-bet/productos/${product.id}/stock/lotes/${lot.id}/ingreso`)
      .set('Authorization', auth('admin'))
      .set('Idempotency-Key', 'archive-ingreso')
      .send({ ubicacionId: location.id, cantidad: 7 })
    expect(ingreso.status).toBe(200)
    expect((await prisma.lote.findUniqueOrThrow({ where: { id: lot.id } })).activo).toBe(true)
    expect(await prisma.saldoStock.findFirst({ where: { loteId: lot.id }, select: { cantidad: true } })).toEqual({ cantidad: 7 })
    expect(await prisma.platformAuditoria.count({ where: { action: 'ALEBET_LOTE_ARCHIVADO' } })).toBe(1)
  })

  it('never leaves a credited presentation lot archived when archive and transfer overlap', async () => {
    const { product: sourceProduct, lot: sourceLot } = await fixture()
    const acondicionado = await prisma.ubicacionStock.create({ data: { codigo: 'ACONDICIONADO', nombre: 'Acondicionado' } })
    const deposito = await prisma.ubicacionStock.findUniqueOrThrow({ where: { codigo: 'DEPOSITO' } })
    const targetProduct = await prisma.producto.create({ data: { nombre: 'Presentación destino', sku: `TARGET-${crypto.randomUUID()}`, unidadesPorCaja: 1 } })
    const targetLot = await prisma.lote.create({ data: { numero: sourceLot.numero, productoId: targetProduct.id, derivedFromLoteId: sourceLot.id } })
    await prisma.saldoStock.create({ data: { productoId: sourceProduct.id, loteId: sourceLot.id, ubicacionId: acondicionado.id, cantidad: 10 } })
    const rule = await prisma.productoTransferRule.create({ data: { sourceProductId: sourceProduct.id, targetProductId: targetProduct.id, label: 'Destino', tipo: TipoReglaTransferenciaProducto.PRESENTATION } })

    const [archive, transfer] = await Promise.all([
      request(app).patch(archiveUrl(targetProduct.id, targetLot.id)).set('Authorization', auth('admin')).set('Idempotency-Key', 'archive-concurrent').send({}),
      request(app).post('/api/ale-bet/stock/transferencias').set('Authorization', auth('admin')).set('Idempotency-Key', 'transfer-concurrent').send({
        productoId: sourceProduct.id, loteId: sourceLot.id, origen: 'ACONDICIONADO', destino: 'DEPOSITO', cantidad: 4, transferRuleId: rule.id,
      }),
    ])
    expect([200, 409]).toContain(archive.status)
    expect(transfer.status).toBe(201)
    expect(await prisma.saldoStock.findUnique({ where: { productoId_loteId_ubicacionId: { productoId: targetProduct.id, loteId: targetLot.id, ubicacionId: deposito.id } }, select: { cantidad: true } })).toEqual({ cantidad: 4 })
    expect((await prisma.lote.findUniqueOrThrow({ where: { id: targetLot.id } })).activo).toBe(true)
  })
})
