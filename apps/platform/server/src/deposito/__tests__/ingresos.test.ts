import request from 'supertest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestApp } from './helpers/create-test-app'

vi.mock('@platform/db', () => ({
  EstadoProductoCatalogo: { ACTIVO: 'ACTIVO' },
  Mercado: { argentina: 'argentina' },
}))
vi.mock('@platform/core', () => {
  const { hasPermission } = require('@platform/core/permissions')
  return { eventBus: { emit: vi.fn() }, hasPermission }
})

const mocks = vi.hoisted(() => {
  const product = { id: '550e8400-e29b-41d4-a716-446655440000', categoria: 'droga', estado: 'ACTIVO', mercadosHabilitados: [], nombreCompleto: 'ATP' }
  const tx = {
    depositoProducto: { findMany: vi.fn(async () => [product]) },
    acta: { create: vi.fn(async () => ({ id: 'acta-1' })), update: vi.fn(async () => ({ id: 'acta-1' })) },
    actaItem: { create: vi.fn(async () => ({ id: 'item-1' })) },
    inventarioEstuche: { findUnique: vi.fn(async () => ({ id: 'stock-estuche' })), update: vi.fn(async () => ({})) },
    inventarioMaterialEmpaque: { findUnique: vi.fn(async () => ({ id: 'stock-material' })), update: vi.fn(async () => ({})), create: vi.fn(async () => ({})) },
    movimiento: { create: vi.fn(async () => ({})) },
  }
  const prisma = {
    depositoProducto: { findUnique: vi.fn(async () => product), findMany: vi.fn(async () => [product]) },
    inventarioDroga: { findFirst: vi.fn(async () => null as { id: string; lote: string | null; vencimiento: Date | null; cantidad: number } | null) },
    user: { findUnique: vi.fn(async () => ({ id: 'user-1', name: 'Encargado' })) },
    $transaction: vi.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
  }
  const addDrugLotInventory = vi.fn(async () => ({}))
  const acquireIdempotencyRecord = vi.fn(async (): Promise<
    { type: 'PROPRIETARY'; id: string } | { type: 'REPLAY'; status: number; body: { id: string; etiquetasCuarentena: unknown[] } }
  > => ({ type: 'PROPRIETARY', id: 'idem-1' }))
  const completeIdempotencyRecord = vi.fn(async () => {})
  return { prisma, tx, addDrugLotInventory, acquireIdempotencyRecord, completeIdempotencyRecord }
})

vi.mock('../lib/prisma', () => ({ prisma: mocks.prisma }))
vi.mock('../middleware/auth', () => ({ authenticate: (req: any, _res: any, next: any) => { req.depositoUser = { id: 'user-1', role: 'encargado' }; req.user = { sub: 'user-1', apps: { deposito: { rol: 'encargado', activo: true } } }; next() } }))
vi.mock('../middleware/require-role', () => ({ requireRole: () => (_req: any, _res: any, next: any) => next() }))
vi.mock('../lib/sse-manager', () => ({ sseManager: { broadcastGlobal: vi.fn() } }))
vi.mock('../lib/lote-generator', () => ({ generarLote: vi.fn(async () => 'generated') }))
vi.mock('../services/droga-inventory-service', async (importOriginal) => ({
  ...await importOriginal<typeof import('../services/droga-inventory-service')>(),
  addDrugLotInventory: mocks.addDrugLotInventory,
}))
vi.mock('../../utils/idempotency', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../utils/idempotency')>(),
  acquireIdempotencyRecord: mocks.acquireIdempotencyRecord,
  completeIdempotencyRecord: mocks.completeIdempotencyRecord,
}))

import ingresosRouter from '../routes/ingresos'
import { sseManager } from '../lib/sse-manager'

const app = createTestApp('/api/deposito/ingresos', ingresosRouter)
const validPayload = {
  fecha: '2026-08-13',
  productoId: '550e8400-e29b-41d4-a716-446655440000',
  lote: 'ATP-001',
  vencimientoMes: '2099-08',
  cantidad: 10,
}

describe('POST /api/deposito/ingresos', () => {
  beforeEach(() => vi.clearAllMocks())

  it('rejects the legacy drug route so its unprotected retry cannot duplicate stock', async () => {
    const response = await request(app).post('/api/deposito/ingresos').send(validPayload)
    expect(response.status).toBe(410)
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled()
  })

  it('returns 400 instead of reaching Prisma for an invalid expiry payload', async () => {
    const response = await request(app).post('/api/deposito/ingresos/drogas').set('Idempotency-Key', 'invalid-month').send({
      fecha: validPayload.fecha,
      items: [{ productoId: validPayload.productoId, lote: validPayload.lote, vencimientoMes: '2099-13', cantidad: 10 }],
    })
    expect(response.status).toBe(400)
    expect(mocks.prisma.$transaction).toHaveBeenCalledTimes(1)
    expect(mocks.tx.acta.create).not.toHaveBeenCalled()
  })

  it('returns a safe coherent message for an unexpected persistence error', async () => {
    mocks.prisma.depositoProducto.findUnique.mockResolvedValueOnce({
      id: validPayload.productoId, categoria: 'estuche', estado: 'ACTIVO', mercadosHabilitados: ['argentina'], nombreCompleto: 'ESTUCHE ATP',
    })
    mocks.prisma.$transaction.mockRejectedValueOnce(new Error('database unavailable'))
    const response = await request(app).post('/api/deposito/ingresos').send({
      fecha: validPayload.fecha, productoId: validPayload.productoId, mercado: 'argentina', cantidad: 10,
    })
    expect(response.status).toBe(500)
    expect(response.body.message).toBe('No se pudo registrar el ingreso. Intentá nuevamente.')
  })

  it('keeps an operator-defined packaging lot as the starting reference', async () => {
    mocks.prisma.depositoProducto.findUnique.mockResolvedValueOnce({
      id: validPayload.productoId,
      categoria: 'estuche',
      estado: 'ACTIVO',
      mercadosHabilitados: ['argentina'],
      nombreCompleto: 'ESTUCHE ATP',
    })

    const response = await request(app).post('/api/deposito/ingresos').send({
      fecha: validPayload.fecha,
      productoId: validPayload.productoId,
      lote: '500',
      mercado: 'argentina',
      cantidad: 10,
    })

    expect(response.status).toBe(201)
    expect(mocks.tx.actaItem.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ lote: '500' }),
    }))
  })

  it('adds material auxiliar by units without requiring market, expiry, or a user-entered lote', async () => {
    mocks.prisma.depositoProducto.findUnique.mockResolvedValueOnce({
      id: validPayload.productoId,
      categoria: 'material_empaque',
      estado: 'ACTIVO',
      mercadosHabilitados: [],
      nombreCompleto: 'CAJA N°1',
    })

    const response = await request(app).post('/api/deposito/ingresos').send({
      fecha: validPayload.fecha,
      productoId: validPayload.productoId,
      cantidad: 24,
    })

    expect(response.status).toBe(201)
    expect(mocks.tx.inventarioMaterialEmpaque.update).toHaveBeenCalledWith(expect.objectContaining({
      data: { cantidad: { increment: 24 } },
    }))
    expect(mocks.tx.actaItem.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ lote: 'SIN-LOTE', mercado: null, cantidadIngresada: 24 }),
    }))
  })

  it('requires and persists the lote for tapas and prospectos', async () => {
    mocks.prisma.depositoProducto.findUnique.mockResolvedValueOnce({
      id: validPayload.productoId,
      categoria: 'material_empaque', estado: 'ACTIVO', mercadosHabilitados: [], nombreCompleto: 'TAPA VERDE',
    })

    const missingLote = await request(app).post('/api/deposito/ingresos').send({ fecha: validPayload.fecha, productoId: validPayload.productoId, cantidad: 10 })
    expect(missingLote.status).toBe(400)
    expect(missingLote.body.message).toContain('lote')

    mocks.prisma.depositoProducto.findUnique.mockResolvedValueOnce({
      id: validPayload.productoId,
      categoria: 'material_empaque', estado: 'ACTIVO', mercadosHabilitados: [], nombreCompleto: 'TAPA VERDE',
    })
    const withLote = await request(app).post('/api/deposito/ingresos').send({ fecha: validPayload.fecha, productoId: validPayload.productoId, lote: '3500', cantidad: 10 })
    expect(withLote.status).toBe(201)
    expect(mocks.tx.actaItem.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ lote: '3500' }) }))
    expect(mocks.tx.movimiento.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ lote: '3500' }) }))
  })
})

describe('GET /api/deposito/ingresos/lote-existente', () => {
  beforeEach(() => vi.clearAllMocks())

  it('returns the stored expiry for the normalized product lot without changing inventory', async () => {
    mocks.prisma.inventarioDroga.findFirst.mockResolvedValueOnce({
      id: 'lot-1', lote: '606161', vencimiento: new Date('2028-02-29T00:00:00.000Z'), cantidad: 50,
    })
    const response = await request(app).get('/api/deposito/ingresos/lote-existente')
      .query({ productoId: validPayload.productoId, lote: ' 606161 ' })

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ id: 'lot-1', lote: '606161', vencimientoMes: '2028-02' })
    expect(mocks.prisma.inventarioDroga.findFirst).toHaveBeenCalledWith({
      where: { productoId: validPayload.productoId, lote: '606161' },
      select: { id: true, lote: true, vencimiento: true },
    })
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled()
  })

  it('returns null for another lot and rejects an invalid product id', async () => {
    const missing = await request(app).get('/api/deposito/ingresos/lote-existente')
      .query({ productoId: validPayload.productoId, lote: 'NEW' })
    expect(missing.status).toBe(200)
    expect(missing.body).toBeNull()

    const invalid = await request(app).get('/api/deposito/ingresos/lote-existente')
      .query({ productoId: 'bad', lote: '606161' })
    expect(invalid.status).toBe(400)
  })
})

describe('POST /api/deposito/ingresos/drogas', () => {
  beforeEach(() => vi.clearAllMocks())

  const key = 'acta-drogas-1'

  it('registers two drug lots in one acta and one movement per line', async () => {
    mocks.tx.actaItem.create
      .mockResolvedValueOnce({ id: 'item-existing' })
      .mockResolvedValueOnce({ id: 'item-new' })
    const response = await request(app).post('/api/deposito/ingresos/drogas').set('Idempotency-Key', key).send({
      fecha: '2026-11-11',
      items: [
        { productoId: validPayload.productoId, lote: '82160409T0', vencimientoMes: '2099-12', cantidad: 20 },
        { productoId: validPayload.productoId, lote: '82160409T1', vencimientoMes: '2099-12', cantidad: 80 },
      ],
    })

    expect(response.status).toBe(201)
    expect(mocks.prisma.$transaction).toHaveBeenCalledTimes(1)
    expect(mocks.acquireIdempotencyRecord).toHaveBeenCalledTimes(1)
    expect(mocks.completeIdempotencyRecord).toHaveBeenCalledTimes(1)
    expect(mocks.tx.acta.create).toHaveBeenCalledTimes(1)
    expect(mocks.tx.actaItem.create).toHaveBeenCalledTimes(2)
    expect(mocks.addDrugLotInventory).toHaveBeenCalledTimes(2)
    expect(mocks.addDrugLotInventory).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ lote: '82160409T0', cantidad: 20 }))
    expect(mocks.addDrugLotInventory).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ lote: '82160409T1', cantidad: 80 }))
    expect(mocks.tx.movimiento.create).toHaveBeenCalledTimes(2)
    expect(response.body.etiquetasCuarentena).toHaveLength(2)
  })

  it('rejects an invalid line before starting a transaction', async () => {
    const response = await request(app).post('/api/deposito/ingresos/drogas').set('Idempotency-Key', key).send({
      fecha: '2026-11-11', items: [{ productoId: validPayload.productoId, lote: 'A', vencimientoMes: '2099-12', cantidad: 0 }],
    })
    expect(response.status).toBe(400)
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled()
  })

  it('requires an operation key and rejects a second line with hidden decimal precision', async () => {
    const payload = { fecha: '2026-11-11', items: [
      { productoId: validPayload.productoId, lote: 'A', vencimientoMes: '2099-12', cantidad: 20 },
      { productoId: validPayload.productoId, lote: 'B', vencimientoMes: '2099-12', cantidad: 0.0001 },
    ] }
    const invalidPrecision = await request(app).post('/api/deposito/ingresos/drogas').set('Idempotency-Key', key).send(payload)
    expect(invalidPrecision.status).toBe(400)
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled()
    const missingKey = await request(app).post('/api/deposito/ingresos/drogas').send({ ...payload, items: payload.items.slice(0, 1) })
    expect(missingKey.status).toBe(400)
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled()
  })

  it('replays an acta without duplicating inventory or movements', async () => {
    mocks.acquireIdempotencyRecord.mockResolvedValueOnce({
      type: 'REPLAY', status: 201, body: { id: 'acta-existing', etiquetasCuarentena: [] },
    })
    const response = await request(app).post('/api/deposito/ingresos/drogas').set('Idempotency-Key', key).send({
      fecha: '2026-11-11', items: [{ productoId: validPayload.productoId, lote: 'A', vencimientoMes: '2099-12', cantidad: 20 }],
    })
    expect(response.status).toBe(201)
    expect(response.headers['idempotency-replayed']).toBe('true')
    expect(mocks.tx.acta.create).not.toHaveBeenCalled()
    expect(mocks.addDrugLotInventory).not.toHaveBeenCalled()
    expect(mocks.tx.movimiento.create).not.toHaveBeenCalled()
  })

  it('returns the committed acta even when an SSE listener fails', async () => {
    vi.mocked(sseManager.broadcastGlobal).mockImplementationOnce(() => { throw new Error('listener unavailable') })
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const response = await request(app).post('/api/deposito/ingresos/drogas').set('Idempotency-Key', key).send({
        fecha: '2026-11-11', items: [{ productoId: validPayload.productoId, lote: 'A', vencimientoMes: '2099-12', cantidad: 20 }],
      })
      expect(response.status).toBe(201)
      expect(mocks.completeIdempotencyRecord).toHaveBeenCalledTimes(1)
    } finally { logged.mockRestore() }
  })
})
