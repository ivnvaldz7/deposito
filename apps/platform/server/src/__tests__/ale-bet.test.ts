import request from 'supertest'
import type { Express } from 'express'
import jwt from 'jsonwebtoken'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const JWT_SECRET = 'test-secret-for-jwt-min-32-chars!!'

const {
  acquireIdempotencyRecord,
  completeIdempotencyRecord,
  mockDb,
  pdfDocuments,
  releaseActiveReservations,
  reserveFefo,
  reserveSelectedLots,
  consumeActiveReservations,
  returnConsumedReservations,
  syncStockProjectionAfterCommit,
} = vi.hoisted(() => ({
  acquireIdempotencyRecord: vi.fn(),
  completeIdempotencyRecord: vi.fn(),
  pdfDocuments: [] as Array<{ texts: string[] }>,
  releaseActiveReservations: vi.fn(),
  reserveFefo: vi.fn(),
  reserveSelectedLots: vi.fn(),
  consumeActiveReservations: vi.fn(),
  returnConsumedReservations: vi.fn(),
  syncStockProjectionAfterCommit: vi.fn(),
  mockDb: {
    producto: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), count: vi.fn() },
    lote: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), count: vi.fn() },
    itemPedido: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), deleteMany: vi.fn() },
    pedido: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
    cliente: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), createMany: vi.fn() },
    reservaStock: { findMany: vi.fn(), updateMany: vi.fn(), create: vi.fn(), aggregate: vi.fn() },
    movimientoStock: { create: vi.fn() },
    pedidoAuditoria: { create: vi.fn() },
    remito: { findFirst: vi.fn(), updateMany: vi.fn(), create: vi.fn(), update: vi.fn() },
    configuracionRemito: { upsert: vi.fn(), findUniqueOrThrow: vi.fn(), update: vi.fn() },
    transportista: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
  },
}))

vi.mock('pdfkit', () => {
  class TestPdfDocument {
    readonly texts: string[] = []
    private destination: { end: () => void } | undefined

    pipe(destination: { end: () => void }): this { this.destination = destination; return this }
    fontSize(_size: number): this { return this }
    font(_name: string): this { return this }
    fillColor(_color: string): this { return this }
    lineWidth(_width: number): this { return this }
    text(value: string): this { this.texts.push(value); return this }
    rect(_x: number, _y: number, _width: number, _height: number): this { return this }
    moveTo(_x: number, _y: number): this { return this }
    lineTo(_x: number, _y: number): this { return this }
    stroke(): this { return this }
    addPage(): this { return this }
    end(): void { this.destination?.end() }
  }

  return {
    default: class extends TestPdfDocument {
      constructor() {
        super()
        pdfDocuments.push(this)
      }
    },
  }
})

vi.mock('@platform/core', () => {
  const jsonwebtoken = require('jsonwebtoken')
  const { hasPermission } = require('@platform/core/permissions')
  const { hasFixedLotPrefix } = require('@platform/core/lot-prefix')
  return {
    getAppAccess: (user: { apps?: Record<string, unknown> }, app: string) => user.apps?.[app],
    hasPermission,
    hasFixedLotPrefix,
    verifyAccessToken: (token: string) => {
      try { return jsonwebtoken.verify(token, process.env.PLATFORM_JWT_SECRET ?? JWT_SECRET) } catch { return null }
    },
    eventBus: { emit: vi.fn(), on: vi.fn() },
  }
})

vi.mock('@platform/db', () => ({
  platformDb: mockDb,
  TipoMovimiento: { ENTRADA_MANUAL: 'ENTRADA_MANUAL', SALIDA_PEDIDO: 'SALIDA_PEDIDO', AJUSTE: 'AJUSTE' },
  Prisma: { sql: (strings: TemplateStringsArray) => strings.join('?') },
}))

vi.mock('../routes/ale-bet/sse-manager', () => ({ sseManager: { emitToRole: vi.fn(), emitToUser: vi.fn() } }))
vi.mock('../routes/ale-bet/reservas-service', () => ({
  StockConflictError: class StockConflictError extends Error {},
  releaseActiveReservations,
  reserveFefo,
  reserveSelectedLots,
  consumeActiveReservations,
  returnConsumedReservations,
}))
vi.mock('../routes/ale-bet/inventory-service', () => ({
  InventoryConflictError: class InventoryConflictError extends Error {},
  transferInternal: vi.fn(),
  getOrderAvailability: vi.fn(),
}))
vi.mock('../routes/ale-bet/stock-projection/direct-sync', () => ({
  syncStockProjectionAfterCommit,
  syncStockProjectionNow: vi.fn(),
}))
import { getOrderAvailability } from '../routes/ale-bet/inventory-service'
vi.mock('../utils/idempotency', () => ({
  calculateFingerprint: () => 'fingerprint',
  getSingleIdempotencyKey: (headers: string[]) => {
    const index = headers.findIndex((value) => value.toLowerCase() === 'idempotency-key')
    return index < 0 ? undefined : headers[index + 1]
  },
  acquireIdempotencyRecord,
  completeIdempotencyRecord,
  toPersistableResponseBody: <T>(body: T) => body,
}))

function token(role: 'admin' | 'encargado' | 'vendedor' | 'armador' | 'facturacion', subject = `${role}-1`): string {
  return jwt.sign({ sub: subject, apps: { 'ale-bet': { rol: role, activo: true } } }, JWT_SECRET, { expiresIn: '15m' })
}

function pedido(overrides: Record<string, unknown> = {}) {
  return {
    id: 'pedido-1', numero: 'P-1', vendedorId: 'vendedor-1', origen: 'MANUAL', estado: 'BORRADOR', version: 1,
    clienteId: 'cliente-1', cliente: { id: 'cliente-1', nombre: 'Cliente', estado: 'VALIDADO' },
    items: [{ id: 'item-1', productoId: 'producto-1', cantidad: 3, completado: false, producto: { id: 'producto-1', nombre: 'Producto' } }],
    ...overrides,
  }
}

async function app(): Promise<Express> {
  const express = await import('express')
  const { createAleBetRoutes } = await import('../routes/ale-bet')
  const { verifyToken } = await import('../middlewares/verify-token')
  const server = express.default()
  server.use(express.json())
  server.use('/api/ale-bet', verifyToken, createAleBetRoutes())
  return server
}

describe('ALEBET-01 HTTP contracts', () => {
  beforeEach(() => {
    process.env.PLATFORM_JWT_SECRET = JWT_SECRET
    vi.clearAllMocks()
    pdfDocuments.length = 0
    mockDb.$transaction.mockImplementation(async (work: (tx: typeof mockDb) => Promise<unknown>) => work(mockDb))
    mockDb.cliente.findMany.mockResolvedValue([])
    mockDb.$queryRaw.mockResolvedValue([])
    acquireIdempotencyRecord.mockResolvedValue({ type: 'PROPRIETARY', id: 'idem-1' })
    completeIdempotencyRecord.mockResolvedValue(undefined)
    mockDb.remito.updateMany.mockResolvedValue({ count: 0 })
    const remitoConfiguration = { id: 'DEFAULT', puntoVenta: '00001', proximoCorrelativo: 13216, numeracionInicializadaAt: new Date(), cai: '52166218186464', caiVencimiento: new Date('2027-04-17T00:00:00.000Z') }
    mockDb.configuracionRemito.upsert.mockResolvedValue(remitoConfiguration)
    mockDb.configuracionRemito.findUniqueOrThrow.mockResolvedValue(remitoConfiguration)
    mockDb.configuracionRemito.update.mockResolvedValue({ ...remitoConfiguration, proximoCorrelativo: 13217 })
    mockDb.pedidoAuditoria.create.mockResolvedValue({})
    vi.mocked(getOrderAvailability).mockResolvedValue({
      status: 'DISPONIBLE',
      stockTotal: 10,
      stockDeposito: 10,
      stockAcondicionado: 0,
      stockDisponiblePedido: 10,
      allocations: [],
      transferencias: [],
      shortfall: 0,
      fingerprint: 'a'.repeat(64),
    })
  })

  it('synchronizes the Sheets snapshot after committing a lot expiration edit', async () => {
    const server = await app()
    const fecha = '2028-08-31T12:00:00.000Z'
    mockDb.$queryRaw.mockResolvedValue([{ id: 'lote-1', productoId: 'producto-1', cajas: 2, sueltos: 0, unidadesPorCaja: 10 }])
    mockDb.reservaStock.aggregate.mockResolvedValue({ _sum: { cantidad: 0 } })
    mockDb.lote.update.mockResolvedValue({ id: 'lote-1', cajas: 2, sueltos: 0, fechaVencimiento: new Date(fecha) })
    let committed = false
    mockDb.$transaction.mockImplementation(async (work: (tx: typeof mockDb) => Promise<unknown>) => {
      const result = await work(mockDb)
      committed = true
      return result
    })
    syncStockProjectionAfterCommit.mockImplementationOnce(async () => { expect(committed).toBe(true) })
    await request(server).put('/api/ale-bet/productos/producto-1/lotes/lote-1')
      .set('Authorization', `Bearer ${token('admin')}`).send({ fechaVencimiento: fecha }).expect(200)
    expect(mockDb.lote.update).toHaveBeenCalledWith(expect.objectContaining({ data: { fechaVencimiento: new Date(fecha) } }))
    expect(syncStockProjectionAfterCommit).toHaveBeenCalledOnce()
    expect(mockDb.movimientoStock.create).not.toHaveBeenCalled()
  }, 20_000)

  it('does not synchronize an expiration edit when the lot is missing', async () => {
    const server = await app()
    mockDb.$queryRaw.mockResolvedValue([])
    await request(server).put('/api/ale-bet/productos/producto-1/lotes/lote-inexistente')
      .set('Authorization', `Bearer ${token('admin')}`).send({ fechaVencimiento: null }).expect(404)
    expect(syncStockProjectionAfterCommit).not.toHaveBeenCalled()
  })

  it.each([
    ['', true],
    ['?estado=invalido', true],
    ['?estado=CANCELADO', false],
  ] as const)('respeta la visibilidad de cargas erróneas para el listado %s', async (query, ocultar) => {
    mockDb.pedido.findMany.mockResolvedValue([])
    const server = await app()
    await request(server).get('/api/ale-bet/pedidos' + query)
      .set('Authorization', `Bearer ${token('vendedor')}`).expect(200)
    const where = ocultar
      ? { vendedorId: 'vendedor-1', auditorias: { none: { accion: 'PEDIDO_ANULADO_POR_CARGA_ERRONEA' } } }
      : { vendedorId: 'vendedor-1', estado: 'CANCELADO' }
    expect(mockDb.pedido.findMany).toHaveBeenCalledWith(expect.objectContaining({ where }))
  })

  it('returns a lightweight cursor page for the operational tray', async () => {
    mockDb.pedido.findMany.mockResolvedValue([
      pedido({ id: 'pedido-2' }),
      pedido({ id: 'pedido-1' }),
    ])
    const server = await app()

    const response = await request(server)
      .get('/api/ale-bet/pedidos/bandeja?limit=1')
      .set('Authorization', `Bearer ${token('vendedor')}`)
      .expect(200)

    expect(response.body).toEqual({
      items: [expect.objectContaining({ id: 'pedido-2' })],
      nextCursor: 'pedido-2',
    })
    expect(mockDb.pedido.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { vendedorId: 'vendedor-1', auditorias: { none: { accion: 'PEDIDO_ANULADO_POR_CARGA_ERRONEA' } } },
      take: 2,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: expect.objectContaining({
        cliente: expect.any(Object),
        items: expect.any(Object),
        remitos: expect.any(Object),
      }),
    }))
  })

  it('creates a validated customer order as BORRADOR without a reservation', async () => {
    mockDb.cliente.findUnique.mockResolvedValue({ id: 'cliente-1', estado: 'VALIDADO' })
    mockDb.pedido.create.mockResolvedValue(pedido())
    const server = await app()
    const response = await request(server).post('/api/ale-bet/pedidos').set('Authorization', `Bearer ${token('vendedor')}`)
      .send({ clienteId: 'cliente-1', items: [{ productoId: 'producto-1', cantidad: 3 }] }).expect(201)

    expect(response.body.estado).toBe('BORRADOR')
    expect(reserveSelectedLots).not.toHaveBeenCalled()
  })

  it('lets Facturación issue a manual remito without reserving or deducting stock', async () => {
    const manualPedido = pedido({ id: 'manual-1', numero: 'RM-1', vendedorId: null, estado: 'PREPARADO', esRemitoManual: true })
    mockDb.producto.findMany.mockResolvedValue([{ id: 'producto-1', nombre: 'Producto', activo: true }])
    mockDb.cliente.findUnique.mockResolvedValue({ id: 'cliente-1', nombre: 'Cliente', activo: true, direccion: 'Calle 123', transportistaPredeterminadoId: null })
    mockDb.pedido.create.mockResolvedValue(manualPedido)
    mockDb.remito.create.mockResolvedValue({ id: 'remito-manual-1', pedidoId: 'manual-1', numero: '00001-00013216', estado: 'VIGENTE' })
    const server = await app()

    const response = await request(server).post('/api/ale-bet/remitos/manuales').set('Authorization', `Bearer ${token('facturacion')}`).set('Idempotency-Key', 'manual-remito-key')
      .send({ clienteId: 'cliente-1', items: [{ productoId: 'producto-1', cantidad: 3 }] }).expect(201)

    expect(response.body.pedido).toEqual({ id: 'manual-1' })
    expect(response.body.remito.id).toBe('remito-manual-1')
    expect(response.body.remito.numero).toBe('00001-00013216')
    expect(completeIdempotencyRecord).toHaveBeenCalledWith(mockDb, 'idem-1', 201, {
      pedido: { id: 'manual-1' },
      remito: { id: 'remito-manual-1', numero: '00001-00013216' },
    })
    expect(reserveSelectedLots).not.toHaveBeenCalled()
    expect(consumeActiveReservations).not.toHaveBeenCalled()
  })

  it('keeps a one-off direct delivery address on the document snapshot', async () => {
    const manualPedido = pedido({ id: 'manual-1', numero: 'RM-1', vendedorId: null, estado: 'PREPARADO', esRemitoManual: true })
    mockDb.producto.findMany.mockResolvedValue([{ id: 'producto-1', nombre: 'Producto', activo: true }])
    mockDb.cliente.findUnique.mockResolvedValue({ id: 'cliente-1', nombre: 'FARMVET', activo: true, direccion: null, transportistaPredeterminadoId: null })
    mockDb.pedido.create.mockResolvedValue(manualPedido)
    mockDb.remito.create.mockResolvedValue({ id: 'remito-manual-1', pedidoId: 'manual-1', numero: '00001-00013216' })
    const server = await app()
    await request(server).post('/api/ale-bet/remitos/manuales').set('Authorization', `Bearer ${token('facturacion')}`)
      .send({ clienteId: 'cliente-1', items: [{ productoId: 'producto-1', cantidad: 3 }], transporteOcasional: { nombre: 'ENTREGA DIRECTA AL CLIENTE', direccion: 'Calle 123' } }).expect(201)
    expect(mockDb.remito.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ clienteSnapshot: expect.objectContaining({ nombre: 'FARMVET', direccion: 'Calle 123' }) }) }))
    expect(mockDb.cliente.update).not.toHaveBeenCalled()
  })

  it('blocks Facturación from approving a manual remito and lets Encargado deduct it atomically', async () => {
    const pending = pedido({ id: 'manual-1', vendedorId: null, estado: 'PREPARADO', esRemitoManual: true })
    mockDb.pedido.findUnique.mockResolvedValue(pending)
    const server = await app()
    await request(server).post('/api/ale-bet/remitos/manuales/manual-1/aprobar-descuento').set('Authorization', `Bearer ${token('facturacion')}`)
      .send({ expectedVersion: 1, selecciones: [{ itemPedidoId: 'item-1', productoId: 'producto-1', loteId: 'lote-1', cantidad: 3 }] }).expect(403)
    expect(reserveSelectedLots).not.toHaveBeenCalled()

    mockDb.remito.findFirst.mockResolvedValue({ id: 'remito-manual-1', estado: 'VIGENTE' })
    mockDb.pedido.update.mockResolvedValue(pedido({ id: 'manual-1', vendedorId: null, estado: 'DESPACHADO', version: 2, esRemitoManual: true }))
    const approved = await request(server).post('/api/ale-bet/remitos/manuales/manual-1/aprobar-descuento').set('Authorization', `Bearer ${token('encargado')}`)
      .send({ expectedVersion: 1, selecciones: [{ itemPedidoId: 'item-1', productoId: 'producto-1', loteId: 'lote-1', cantidad: 3 }] }).expect(200)
    expect(approved.body.estado).toBe('DESPACHADO')
    expect(reserveSelectedLots).toHaveBeenCalledWith(mockDb, 'manual-1', expect.any(Array), expect.any(Array))
    expect(consumeActiveReservations).toHaveBeenCalledWith(mockDb, 'manual-1', 'encargado-1')
  })

  it('rejects approval for PENDIENTE_CLIENTE before reserving stock', async () => {
    mockDb.pedido.findUnique.mockResolvedValue(pedido({ cliente: { id: 'cliente-1', estado: 'PENDIENTE_CLIENTE' } }))
    const server = await app()
    await request(server).put('/api/ale-bet/pedidos/pedido-1/aprobar').set('Authorization', `Bearer ${token('vendedor')}`)
      .send({ expectedVersion: 1, fingerprint: 'a'.repeat(64), transferencias: [], selecciones: [{ itemPedidoId: 'item-1', productoId: 'producto-1', loteId: 'lote-1', cantidad: 3 }] }).expect(409)
    expect(reserveSelectedLots).not.toHaveBeenCalled()
  })

  it('approves the owner order with expectedVersion and reserves it', async () => {
    mockDb.pedido.findUnique.mockResolvedValue(pedido())
    mockDb.pedido.update.mockResolvedValue(pedido({ estado: 'APROBADO', version: 2 }))
    const server = await app()
    const response = await request(server).put('/api/ale-bet/pedidos/pedido-1/aprobar').set('Authorization', `Bearer ${token('vendedor')}`)
      .send({ expectedVersion: 1, fingerprint: 'a'.repeat(64), transferencias: [], selecciones: [{ itemPedidoId: 'item-1', productoId: 'producto-1', loteId: 'lote-1', cantidad: 3 }] }).expect(200)
    expect(response.body.estado).toBe('APROBADO')
    expect(reserveSelectedLots).toHaveBeenCalledWith(mockDb, 'pedido-1', expect.any(Array), expect.any(Array))
  })

  it('returns 409 on stale expectedVersion before modifying an approved order', async () => {
    mockDb.pedido.findUnique.mockResolvedValue(pedido({ estado: 'APROBADO', version: 2 }))
    const server = await app()
    await request(server).patch('/api/ale-bet/pedidos/pedido-1').set('Authorization', `Bearer ${token('vendedor')}`)
      .send({ clienteId: 'cliente-1', items: [{ productoId: 'producto-1', cantidad: 4 }], expectedVersion: 1 }).expect(409)
    expect(releaseActiveReservations).not.toHaveBeenCalled()
    expect(mockDb.itemPedido.deleteMany).not.toHaveBeenCalled()
  })

  it('releases the reservation and returns an edited approved order to BORRADOR', async () => {
    mockDb.pedido.findUnique.mockResolvedValue(pedido({ estado: 'APROBADO' }))
    mockDb.cliente.findUnique.mockResolvedValue({ id: 'cliente-1', estado: 'VALIDADO' })
    mockDb.pedido.update.mockResolvedValue(pedido({ estado: 'BORRADOR', version: 2, items: [{ id: 'item-2', productoId: 'producto-1', cantidad: 4, producto: {} }] }))
    const server = await app()
    const response = await request(server).patch('/api/ale-bet/pedidos/pedido-1').set('Authorization', `Bearer ${token('vendedor')}`)
      .send({ clienteId: 'cliente-1', items: [{ productoId: 'producto-1', cantidad: 4 }], expectedVersion: 1 }).expect(200)
    expect(response.body.estado).toBe('BORRADOR')
    expect(releaseActiveReservations).toHaveBeenCalledWith(mockDb, 'pedido-1')
    expect(reserveSelectedLots).not.toHaveBeenCalled()
    expect(mockDb.pedido.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ estado: 'BORRADOR', aprobadoAt: null }) }))
  })

  it('lets a vendor request, but not execute, EN_ARMADO cancellation', async () => {
    mockDb.pedido.findUnique.mockResolvedValue(pedido({ estado: 'EN_ARMADO' }))
    mockDb.pedido.update.mockResolvedValue(pedido({ estado: 'EN_ARMADO', version: 2, cancelacionSolicitadaAt: new Date() }))
    const server = await app()
    const response = await request(server).put('/api/ale-bet/pedidos/pedido-1/cancelar').set('Authorization', `Bearer ${token('vendedor')}`)
      .send({ expectedVersion: 1, motivo: 'Cliente pidió detener el armado' }).expect(202)
    expect(response.body.requested).toBe(true)
    expect(releaseActiveReservations).not.toHaveBeenCalled()
  })

  it('discards a BORRADOR by deleting its items and order without releasing stock', async () => {
    mockDb.pedido.findUnique.mockResolvedValue(pedido({ estado: 'BORRADOR' }))
    mockDb.itemPedido.deleteMany.mockResolvedValue({ count: 1 })
    mockDb.pedido.delete.mockResolvedValue(pedido({ estado: 'BORRADOR' }))
    const server = await app()

    const response = await request(server).put('/api/ale-bet/pedidos/pedido-1/cancelar').set('Authorization', `Bearer ${token('vendedor')}`)
      .send({ expectedVersion: 1 }).expect(200)

    expect(response.body).toEqual({ discarded: true, requested: false, pedidoId: 'pedido-1' })
    expect(mockDb.itemPedido.deleteMany).toHaveBeenCalledWith({ where: { pedidoId: 'pedido-1' } })
    expect(mockDb.pedido.delete).toHaveBeenCalledWith({ where: { id: 'pedido-1' } })
    expect(releaseActiveReservations).not.toHaveBeenCalled()
    expect(mockDb.movimientoStock.create).not.toHaveBeenCalled()
    expect(mockDb.pedidoAuditoria.create).not.toHaveBeenCalled()
  })

  it('only armador or admin can confirm an EN_ARMADO cancellation', async () => {
    const server = await app()
    await request(server).put('/api/ale-bet/pedidos/pedido-1/confirmar-cancelacion').set('Authorization', `Bearer ${token('facturacion')}`)
      .send({ expectedVersion: 1, motivo: 'Cliente pidió detener el armado' }).expect(403)

    mockDb.pedido.findUnique.mockResolvedValue(pedido({ estado: 'EN_ARMADO', armadorId: 'armador-1', cancelacionSolicitadaAt: new Date() }))
    mockDb.pedido.update.mockResolvedValue(pedido({ estado: 'CANCELADO', version: 2 }))
    await request(server).put('/api/ale-bet/pedidos/pedido-1/confirmar-cancelacion').set('Authorization', `Bearer ${token('armador')}`)
      .send({ expectedVersion: 1, motivo: 'Cancelación confirmada en armado' }).expect(200)
    expect(releaseActiveReservations).toHaveBeenCalledWith(mockDb, 'pedido-1')
  })

  it('does not double-release an already cancelled order', async () => {
    mockDb.pedido.findUnique.mockResolvedValue(pedido({ estado: 'CANCELADO' }))
    const server = await app()
    await request(server).put('/api/ale-bet/pedidos/pedido-1/cancelar').set('Authorization', `Bearer ${token('vendedor')}`)
      .send({ expectedVersion: 1, motivo: 'Cancelación' }).expect(409)
    expect(releaseActiveReservations).not.toHaveBeenCalled()
  })

  it('requires every item completed before armador can mark PREPARADO', async () => {
    mockDb.pedido.findUnique.mockResolvedValue(pedido({ estado: 'EN_ARMADO', armadorId: 'armador-1' }))
    const server = await app()
    await request(server).put('/api/ale-bet/pedidos/pedido-1/preparar').set('Authorization', `Bearer ${token('armador')}`)
      .send({ expectedVersion: 1 }).expect(409)
  })

  it('rejects an unassigned armador before returning an idempotent PREPARADO response', async () => {
    mockDb.pedido.findUnique.mockResolvedValue(pedido({ estado: 'PREPARADO', armadorId: 'another-armador' }))
    const server = await app()
    await request(server).put('/api/ale-bet/pedidos/pedido-1/preparar').set('Authorization', `Bearer ${token('armador')}`)
      .send({ expectedVersion: 1 }).expect(403)
  })

  it('requires the current expectedVersion before returning an idempotent PREPARADO response', async () => {
    mockDb.pedido.findUnique.mockResolvedValue(pedido({ estado: 'PREPARADO', armadorId: 'armador-1', version: 2 }))
    const server = await app()
    await request(server).put('/api/ale-bet/pedidos/pedido-1/preparar').set('Authorization', `Bearer ${token('armador')}`)
      .send({ expectedVersion: 1 }).expect(409)
  })

  it('replays PREPARADO only after verifying the assigned armador, preserving the original expectedVersion contract', async () => {
    acquireIdempotencyRecord.mockResolvedValue({ type: 'REPLAY', status: 200, body: pedido({ estado: 'PREPARADO', version: 2 }) })
    mockDb.pedido.findUnique.mockResolvedValue(pedido({ estado: 'PREPARADO', armadorId: 'armador-1', version: 2 }))
    const server = await app()
    const response = await request(server).put('/api/ale-bet/pedidos/pedido-1/preparar').set('Authorization', `Bearer ${token('armador')}`)
      .set('Idempotency-Key', 'prepare-1').send({ expectedVersion: 1 }).expect(200)
    expect(response.headers['idempotency-replayed']).toBe('true')

    mockDb.pedido.findUnique.mockResolvedValue(pedido({ estado: 'PREPARADO', armadorId: 'other-armador', version: 2 }))
    await request(server).put('/api/ale-bet/pedidos/pedido-1/preparar').set('Authorization', `Bearer ${token('armador')}`)
      .set('Idempotency-Key', 'prepare-1').send({ expectedVersion: 1 }).expect(403)
  })

  it('replays item completion without applying the mutation twice', async () => {
    acquireIdempotencyRecord.mockResolvedValue({ type: 'REPLAY', status: 200, body: pedido({ estado: 'EN_ARMADO', version: 2 }) })
    mockDb.pedido.findUnique.mockResolvedValue(pedido({ estado: 'EN_ARMADO', armadorId: 'armador-1', version: 2, items: [{ id: 'item-1', productoId: 'producto-1', cantidad: 3, completado: true, producto: {} }] }))
    const server = await app()
    const response = await request(server).put('/api/ale-bet/pedidos/pedido-1/items/item-1/completar').set('Authorization', `Bearer ${token('armador')}`)
      .set('Idempotency-Key', 'complete-item-1').send({ expectedVersion: 1 }).expect(200)
    expect(response.headers['idempotency-replayed']).toBe('true')
    expect(mockDb.itemPedido.update).not.toHaveBeenCalled()
  })

  it('rejects facturacion dispatch and lets armador dispatch a PREPARADO order with remito', async () => {
    const server = await app()
    await request(server).post('/api/ale-bet/pedidos/pedido-1/despachar').set('Authorization', `Bearer ${token('facturacion')}`)
      .send({ expectedVersion: 1 }).expect(403)

    mockDb.pedido.findUnique.mockResolvedValue(pedido({ estado: 'PREPARADO', armadorId: 'armador-1' }))
    mockDb.remito.findFirst.mockResolvedValue({ id: 'remito-1', estado: 'VIGENTE' })
    mockDb.pedido.update.mockResolvedValue(pedido({ estado: 'DESPACHADO', version: 2 }))
    const response = await request(server).post('/api/ale-bet/pedidos/pedido-1/despachar').set('Authorization', `Bearer ${token('armador')}`)
      .send({ expectedVersion: 1 }).expect(200)
    expect(response.body.estado).toBe('DESPACHADO')
    expect(consumeActiveReservations).toHaveBeenCalledWith(mockDb, 'pedido-1', 'armador-1')
  })

  it('replays an idempotent dispatch without consuming reservations again', async () => {
    acquireIdempotencyRecord.mockResolvedValue({ type: 'REPLAY', status: 200, body: pedido({ estado: 'DESPACHADO', version: 2 }) })
    const server = await app()
    const response = await request(server).post('/api/ale-bet/pedidos/pedido-1/despachar').set('Authorization', `Bearer ${token('armador')}`)
      .set('Idempotency-Key', 'dispatch-1').send({ expectedVersion: 1 }).expect(200)
    expect(response.headers['idempotency-replayed']).toBe('true')
    expect(consumeActiveReservations).not.toHaveBeenCalled()
  })

  it('lets the assigned armador return dispatched items to their original stock', async () => {
    mockDb.pedido.findUnique.mockResolvedValue(pedido({ estado: 'DESPACHADO', armadorId: 'armador-1' }))
    mockDb.pedido.update.mockResolvedValue(pedido({ estado: 'DESPACHADO', armadorId: 'armador-1', version: 2 }))
    const server = await app()
    const response = await request(server).post('/api/ale-bet/pedidos/pedido-1/devoluciones').set('Authorization', `Bearer ${token('armador')}`)
      .send({ expectedVersion: 1, items: [{ productoId: 'producto-1', cantidad: 2 }], motivo: 'Devuelto por el cliente' }).expect(200)

    expect(response.body.estado).toBe('DESPACHADO')
    expect(returnConsumedReservations).toHaveBeenCalledWith(mockDb, 'pedido-1', 'armador-1', [{ productoId: 'producto-1', cantidad: 2 }], 'Devuelto por el cliente')
  })

  it('adjusts a confirmed Automation order from 25 to 24 and returns one consumed unit', async () => {
    const automationOrder = pedido({
      origen: 'AUTOMATION',
      estado: 'APROBADO',
      items: [{ id: 'item-1', productoId: 'producto-1', cantidad: 25, cantidadEntregada: 1, completado: false, producto: { id: 'producto-1', nombre: 'Producto' } }],
      remitos: [],
    })
    mockDb.pedido.findUnique.mockResolvedValue(automationOrder)
    mockDb.itemPedido.update.mockResolvedValue({ ...automationOrder.items[0], cantidad: 24 })
    mockDb.pedido.update.mockResolvedValue(pedido({ ...automationOrder, version: 2, items: [{ ...automationOrder.items[0], cantidad: 24 }] }))
    const server = await app()

    const response = await request(server).post('/api/ale-bet/pedidos/pedido-1/ajustes').set('Authorization', `Bearer ${token('admin')}`)
      .send({ expectedVersion: 1, items: [{ productoId: 'producto-1', cantidad: 24 }], motivo: 'Corrección de carga' }).expect(200)

    expect(response.body.version).toBe(2)
    expect(returnConsumedReservations).toHaveBeenCalledWith(mockDb, 'pedido-1', 'admin-1', [{ itemPedidoId: 'item-1', productoId: 'producto-1', cantidad: 1 }], 'Corrección de carga')
    expect(mockDb.itemPedido.update).toHaveBeenCalledWith({ where: { id: 'item-1' }, data: { cantidad: { decrement: 1 } } })
    expect(reserveFefo).not.toHaveBeenCalled()
    expect(consumeActiveReservations).not.toHaveBeenCalled()
  })

  it('adjusts a confirmed Automation order upward by consuming only the additional units', async () => {
    const automationOrder = pedido({ origen: 'AUTOMATION', estado: 'APROBADO', remitos: [] })
    mockDb.pedido.findUnique.mockResolvedValue(automationOrder)
    mockDb.producto.findMany.mockResolvedValue([{ id: 'producto-1' }])
    mockDb.itemPedido.create.mockResolvedValue({ id: 'item-2', productoId: 'producto-1', cantidad: 2 })
    mockDb.pedido.update.mockResolvedValue(pedido({ ...automationOrder, version: 2 }))
    const server = await app()

    await request(server).post('/api/ale-bet/pedidos/pedido-1/ajustes').set('Authorization', `Bearer ${token('admin')}`)
      .send({ expectedVersion: 1, items: [{ productoId: 'producto-1', cantidad: 5 }] }).expect(200)

    expect(mockDb.itemPedido.create).toHaveBeenCalledWith({
      data: { pedidoId: 'pedido-1', productoId: 'producto-1', cantidad: 2 },
      select: { id: true, productoId: true, cantidad: true },
    })
    expect(reserveFefo).toHaveBeenCalledWith(mockDb, 'pedido-1', [{ id: 'item-2', productoId: 'producto-1', cantidad: 2 }])
    expect(consumeActiveReservations).toHaveBeenCalledWith(mockDb, 'pedido-1', 'admin-1')
    expect(returnConsumedReservations).not.toHaveBeenCalled()
  })

  it('returns physical, reserved and available stock to a vendedor', async () => {
    mockDb.producto.findMany.mockResolvedValue([{ id: 'producto-1', nombre: 'Producto', sku: 'SKU', unidadesPorCaja: 15, lotes: [{ saldos: [{ cantidad: 17, ubicacion: { codigo: 'DEPOSITO' } }], reservas: [{ cantidad: 4 }] }] }])
    const server = await app()
    const response = await request(server).get('/api/ale-bet/productos/search?q=pro').set('Authorization', `Bearer ${token('vendedor')}`).expect(200)
    expect(response.body[0]).toMatchObject({ fisico: 17, reservado: 4, disponible: 13 })
    expect(mockDb.producto.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { activo: true },
    }))
  })

  it('finds a product when the query omits accents or has a small typo', async () => {
    mockDb.producto.findMany.mockResolvedValue([{ id: 'producto-1', nombre: 'CÓNICO CRISTAL', sku: 'CON-300', unidadesPorCaja: 24, lotes: [] }])
    const server = await app()

    const accentless = await request(server).get('/api/ale-bet/productos/search?q=conico').set('Authorization', `Bearer ${token('vendedor')}`).expect(200)
    const typo = await request(server).get('/api/ale-bet/productos/search?q=cristla').set('Authorization', `Bearer ${token('vendedor')}`).expect(200)

    expect(accentless.body).toHaveLength(1)
    expect(typo.body).toHaveLength(1)
  })

  it('excludes exhausted lots from the operational product listing while keeping them persisted', async () => {
    mockDb.producto.findMany.mockResolvedValue([{
      id: 'olivitasan-plus', nombre: 'OLIVITASAN PLUS 500 ML', sku: 'OLI-PLUS-500', activo: true, stockMinimo: 10, unidadesPorCaja: 20,
      lotes: [
        { id: 'pl0618', numero: 'PL0618', activo: true, saldos: [{ cantidad: 0, ubicacion: { codigo: 'DEPOSITO' } }], reservas: [] },
        { id: 'pl0614', numero: 'PL0614', activo: true, saldos: [{ cantidad: 0, ubicacion: { codigo: 'ACONDICIONADO' } }], reservas: [] },
        { id: 'pl0620', numero: 'PL0620', activo: true, saldos: [{ cantidad: 380, ubicacion: { codigo: 'DEPOSITO' } }], reservas: [] },
        { id: 'pl0621', numero: 'PL0621', activo: true, saldos: [{ cantidad: 400, ubicacion: { codigo: 'DEPOSITO' } }], reservas: [] },
        { id: 'pl0617', numero: 'PL0617', activo: true, saldos: [], reservas: [] },
      ],
    }])
    const server = await app()

    const response = await request(server)
      .get('/api/ale-bet/productos')
      .set('Authorization', `Bearer ${token('vendedor')}`)
      .expect(200)

    expect(response.body[0]).toMatchObject({ stockTotal: 780, stockDeposito: 780, stockAcondicionado: 0 })
    expect(response.body[0].lotes).toEqual([
      expect.objectContaining({ id: 'pl0620', stockTotal: 380 }),
      expect.objectContaining({ id: 'pl0621', stockTotal: 400 }),
    ])
  })

  it('rejects deactivating a lot while it has active reservations', async () => {
    mockDb.$queryRaw.mockResolvedValue([{ id: 'lote-1', productoId: 'producto-1', cajas: 1, sueltos: 0, unidadesPorCaja: 15 }])
    mockDb.reservaStock.aggregate.mockResolvedValue({ _sum: { cantidad: 3 } })
    const server = await app()
    await request(server).put('/api/ale-bet/productos/producto-1/lotes/lote-1').set('Authorization', `Bearer ${token('admin')}`)
      .send({ activo: false }).expect(400)
    expect(mockDb.lote.update).not.toHaveBeenCalled()
  })

  it('creates a lot using the product presentation and rejects overflowing loose units', async () => {
    mockDb.producto.findUnique.mockResolvedValue({ id: 'producto-20', sku: 'P20', unidadesPorCaja: 20, prefijoLote: 'CB' })
    mockDb.lote.count.mockResolvedValue(0)
    mockDb.lote.create.mockResolvedValue({ id: 'lote-20', numero: 'CB0001', cajas: 2, sueltos: 7 })
    mockDb.movimientoStock.create.mockResolvedValue({})
    const server = await app()

    const created = await request(server).post('/api/ale-bet/productos/producto-20/lotes').set('Authorization', `Bearer ${token('admin')}`)
      .send({ numero: 'CB0001', cajas: 2, sueltos: 7, fechaProduccion: '2026-01-01T00:00:00.000Z' }).expect(201)
    expect(created.body).toMatchObject({ unidades: 47, unidadesPorCaja: 20 })

    mockDb.producto.findUnique.mockResolvedValue({ id: 'producto-4', sku: 'P4', unidadesPorCaja: 4 })
    await request(server).post('/api/ale-bet/productos/producto-4/lotes').set('Authorization', `Bearer ${token('admin')}`)
      .send({ cajas: 2, sueltos: 4, fechaProduccion: '2026-01-01T00:00:00.000Z' }).expect(400)
  })

  it('rechaza una sigla distinta de la guardada para el producto', async () => {
    mockDb.producto.findUnique.mockResolvedValue({ id: 'producto-amino', nombre: 'AMINOÁCIDOS 1 L', prefijoLote: 'AO' })
    const server = await app()
    await request(server)
      .post('/api/ale-bet/productos/producto-amino/stock/lotes')
      .set('Authorization', `Bearer ${token('admin')}`)
      .send({ numero: 'AM0300', prefijo: 'AM' })
      .expect(409)
    expect(mockDb.lote.create).not.toHaveBeenCalled()
  })

  it('rejects a lot edit whose loose units reach the product presentation', async () => {
    mockDb.$queryRaw.mockResolvedValue([{ id: 'lote-4', productoId: 'producto-4', cajas: 2, sueltos: 3, unidadesPorCaja: 4 }])
    const server = await app()
    await request(server).put('/api/ale-bet/productos/producto-4/lotes/lote-4').set('Authorization', `Bearer ${token('admin')}`)
      .send({ sueltos: 4 }).expect(400)
    expect(mockDb.lote.update).not.toHaveBeenCalled()
  })

  it('creates pending customers for vendedor and only facturacion can validate them', async () => {
    mockDb.cliente.create.mockResolvedValue({ id: 'cliente-1', nombre: 'Nuevo', estado: 'PENDIENTE_CLIENTE' })
    const server = await app()
    await request(server).post('/api/ale-bet/clientes').set('Authorization', `Bearer ${token('vendedor')}`).send({ nombre: 'Nuevo' }).expect(400)
    await request(server).post('/api/ale-bet/clientes').set('Authorization', `Bearer ${token('vendedor')}`).send({ nombre: 'Nuevo', referencia: 'Pedido por WhatsApp' }).expect(201)
    expect(mockDb.cliente.create).toHaveBeenCalledWith({ data: expect.objectContaining({ estado: 'PENDIENTE_CLIENTE', referencia: 'Pedido por WhatsApp' }) })
    await request(server).put('/api/ale-bet/clientes/cliente-1').set('Authorization', `Bearer ${token('vendedor')}`).send({ estado: 'VALIDADO' }).expect(403)
  })

  it('lets facturacion emit a remito snapshot and invalidates it when an approved order changes', async () => {
    mockDb.pedido.findUnique.mockResolvedValue(pedido({ estado: 'APROBADO' }))
    mockDb.transportista.findUnique.mockResolvedValue({ id: 'transportista-1', nombre: 'Transporte', direccion: 'Ruta 1', activo: true })
    mockDb.remito.create.mockResolvedValue({ id: 'remito-1', numero: 'R-1', estado: 'VIGENTE' })
    const server = await app()
    await request(server).post('/api/ale-bet/pedidos/pedido-1/remitos').set('Authorization', `Bearer ${token('facturacion')}`)
      .send({ expectedVersion: 1, transportistaId: 'transportista-1' }).expect(201)
    expect(mockDb.remito.create).toHaveBeenCalledWith({ data: expect.objectContaining({ clienteSnapshot: expect.any(Object), itemsSnapshot: expect.any(Array) }) })

    mockDb.cliente.findUnique.mockResolvedValue({ id: 'cliente-1', estado: 'VALIDADO' })
    mockDb.pedido.update.mockResolvedValue(pedido({ estado: 'APROBADO', version: 2, items: [{ id: 'item-2', productoId: 'producto-1', cantidad: 4, producto: {} }] }))
    await request(server).patch('/api/ale-bet/pedidos/pedido-1').set('Authorization', `Bearer ${token('vendedor')}`)
      .send({ clienteId: 'cliente-1', items: [{ productoId: 'producto-1', cantidad: 4 }], expectedVersion: 1 }).expect(200)
    expect(mockDb.remito.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ estado: 'INVALIDADO' }) }))
  })

  it('uses the client address for direct delivery when no transporter is selected', async () => {
    mockDb.pedido.findUnique.mockResolvedValue(pedido({
      estado: 'APROBADO',
      cliente: { id: 'cliente-1', nombre: 'Cliente', direccion: 'Condarco 3071', estado: 'VALIDADO' },
    }))
    mockDb.remito.create.mockResolvedValue({ id: 'remito-1', numero: '00001-00013216', estado: 'VIGENTE' })
    const server = await app()

    await request(server).post('/api/ale-bet/pedidos/pedido-1/remitos')
      .set('Authorization', `Bearer ${token('facturacion')}`)
      .send({ expectedVersion: 1 })
      .expect(201)

    expect(mockDb.remito.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      transportistaId: undefined,
      transporteNombre: 'ENTREGA DIRECTA AL CLIENTE',
      transporteDireccion: 'Condarco 3071',
    }) })
  })

  it('downloads a complete habitual-transport remito from historical snapshots without technical JSON', async () => {
    mockDb.remito.findFirst.mockResolvedValue({
      id: 'remito-1',
      numero: 'R-20260805-AB12CD34',
      fecha: new Date('2026-08-05T12:00:00.000Z'),
      pedido: { vendedorId: 'vendedor-1' },
      clienteSnapshot: {
        id: 'old-client-id',
        nombre: 'Cliente histórico',
        direccion: 'Av. Histórica 123',
        localidad: 'Rosario',
        provincia: 'Santa Fe',
        cuit: '30-71234567-9',
        condicionIva: 'Responsable Inscripto',
        condicionVenta: 'Cuenta corriente',
        estado: 'VALIDADO',
        createdAt: '2025-01-01T00:00:00.000Z',
        updatedAt: '2025-02-01T00:00:00.000Z',
      },
      transporteSnapshot: {
        id: 'old-transport-id',
        nombre: 'Transporte histórico',
        direccion: 'Ruta 2',
        activo: false,
        createdAt: '2025-01-01T00:00:00.000Z',
      },
      transporteNombre: 'Transporte histórico',
      transporteDireccion: 'Ruta 2',
      itemsSnapshot: [{ productoId: 'old-product-id', nombre: 'Producto histórico', cantidad: 9, stock: 45, reservado: 9 }],
    })
    mockDb.cliente.findUnique.mockResolvedValue({ nombre: 'Cliente maestro cambiado' })
    mockDb.transportista.findUnique.mockResolvedValue({ nombre: 'Transporte maestro cambiado' })
    const server = await app()

    await request(server).get('/api/ale-bet/pedidos/pedido-1/remito.pdf').set('Authorization', `Bearer ${token('vendedor')}`).expect('Content-Type', /application\/pdf/).expect(200)

    const content = pdfDocuments[0]?.texts.join('\n') ?? ''
    expect(content).toContain('Cliente histórico')
    expect(content).toContain('Av. Histórica 123')
    expect(content).toContain('Rosario / Santa Fe')
    expect(content).toContain('30-71234567-9')
    expect(content).toContain('Responsable Inscripto')
    expect(content).toContain('Cuenta corriente')
    expect(content).toContain('Transporte histórico')
    expect(content).toContain('Ruta 2')
    expect(content).toContain('Producto histórico')
    expect(content).toContain('9')
    expect(content).toContain('R-20260805-AB12CD34')
    expect(content).toContain('Fecha: 05/08/2026')
    expect(content).toContain('BULTOS:')
    expect(content).toContain('PESO:')
    expect(content).not.toContain('old-client-id')
    expect(content).not.toContain('old-transport-id')
    expect(content).not.toContain('old-product-id')
    expect(content).not.toContain('VALIDADO')
    expect(content).not.toContain('productoId')
    expect(content).not.toContain('createdAt')
    expect(content).not.toContain('updatedAt')
    expect(content).not.toContain('Cliente maestro cambiado')
    expect(content).not.toContain('Transporte maestro cambiado')
    expect(content).not.toContain('{')
    expect(content).not.toContain('}')
    expect(mockDb.cliente.findUnique).not.toHaveBeenCalled()
    expect(mockDb.transportista.findUnique).not.toHaveBeenCalled()
  })

  it('downloads an occasional-transport remito with absent optional snapshot values left blank', async () => {
    mockDb.remito.findFirst.mockResolvedValue({
      id: 'remito-2',
      numero: 'R-20260805-EF56GH78',
      fecha: new Date('2026-08-05T12:00:00.000Z'),
      pedido: { vendedorId: 'vendedor-1' },
      clienteSnapshot: {
        id: 'occasional-client-id',
        nombre: 'Cliente ocasional',
        direccion: null,
        localidad: null,
        provincia: null,
        cuit: null,
        condicionIva: null,
        condicionVenta: null,
        updatedAt: null,
      },
      transporteSnapshot: { nombre: 'Flete ocasional', direccion: 'Calle Ocasional 456', activo: null },
      transporteNombre: 'Fallback no utilizado',
      transporteDireccion: 'Fallback no utilizado',
      itemsSnapshot: [{ productoId: 'occasional-product-id', nombre: 'Mercadería ocasional', cantidad: 2, createdAt: null }],
    })
    const server = await app()

    await request(server).get('/api/ale-bet/pedidos/pedido-1/remito.pdf').set('Authorization', `Bearer ${token('vendedor')}`).expect('Content-Type', /application\/pdf/).expect(200)

    const content = pdfDocuments[0]?.texts.join('\n') ?? ''
    expect(content).toContain('Cliente ocasional')
    expect(content).toContain('Flete ocasional')
    expect(content).toContain('Calle Ocasional 456')
    expect(content).toContain('Mercadería ocasional')
    expect(content).toContain('R-20260805-EF56GH78')
    expect(content).toContain('Fecha: 05/08/2026')
    expect(content).not.toContain('Fallback no utilizado')
    expect(content).not.toContain('occasional-client-id')
    expect(content).not.toContain('occasional-product-id')
    expect(content).not.toContain('activo')
    expect(content).not.toContain('null')
    expect(content).not.toContain('undefined')
    expect(content).not.toContain('{')
    expect(content).not.toContain('}')
  })
})
