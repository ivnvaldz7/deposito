import request from 'supertest'
import jwt from 'jsonwebtoken'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const secret = 'test-secret-for-logistics-permissions'
const db = vi.hoisted(() => ({
  pedido: { findUnique: vi.fn(), update: vi.fn() },
  remito: { findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
  configuracionRemito: { upsert: vi.fn(), findUniqueOrThrow: vi.fn(), update: vi.fn() },
  transportista: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  pedidoAuditoria: { create: vi.fn() },
  movimientoStock: { groupBy: vi.fn() },
  saldoStock: { findMany: vi.fn() },
  reservaStock: { groupBy: vi.fn(), count: vi.fn() },
  $queryRaw: vi.fn(),
  $transaction: vi.fn(),
}))

vi.mock('@platform/core', () => {
  const { hasPermission } = require('@platform/core/permissions')
  return {
    getAppAccess: (user: { apps?: Record<string, unknown> }, app: string) => user.apps?.[app],
    hasPermission,
    verifyAccessToken: (value: string) => {
      try { return jwt.verify(value, process.env.PLATFORM_JWT_SECRET ?? secret) } catch { return null }
    },
  }
})
vi.mock('@platform/db', () => ({
  platformDb: db,
  Prisma: { sql: (parts: TemplateStringsArray) => parts.join('?') },
}))

type Role = 'admin' | 'vendedor' | 'armador' | 'encargado' | 'facturacion' | 'observador'
const roles: Role[] = ['admin', 'vendedor', 'armador', 'encargado', 'facturacion', 'observador']

function token(role?: string, active = true, subject = `${role ?? 'none'}-1`) {
  const apps = role === undefined ? {} : { 'ale-bet': { rol: role, activo: active } }
  return jwt.sign({ sub: subject, apps }, secret, { expiresIn: '15m' })
}

async function app() {
  const express = await import('express')
  const remitos = (await import('../remitos')).default
  const transportistas = (await import('../transportistas')).default
  const server = express.default()
  server.use(express.json())
  server.use('/api/ale-bet/pedidos', remitos)
  server.use('/api/ale-bet/transportistas', transportistas)
  return server
}

function auth(value: string) { return { Authorization: `Bearer ${value}` } }

describe('Remitos and Transportistas HTTP permission contract', () => {
  beforeEach(() => {
    process.env.PLATFORM_JWT_SECRET = secret
    vi.resetAllMocks()
    db.$transaction.mockImplementation(async (work: (tx: typeof db) => Promise<unknown>) => work(db))
    db.$queryRaw.mockResolvedValue([])
    db.remito.updateMany.mockResolvedValue({ count: 0 })
    const remitoConfiguration = { id: 'DEFAULT', puntoVenta: '00001', proximoCorrelativo: 13216, numeracionInicializadaAt: new Date(), cai: '52166218186464', caiVencimiento: new Date('2027-04-17T00:00:00.000Z') }
    db.configuracionRemito.upsert.mockResolvedValue(remitoConfiguration)
    db.configuracionRemito.findUniqueOrThrow.mockResolvedValue(remitoConfiguration)
    db.configuracionRemito.update.mockResolvedValue({ ...remitoConfiguration, proximoCorrelativo: 13217 })
    db.pedido.update.mockResolvedValue({ id: 'pedido-1', version: 2 })
    db.pedidoAuditoria.create.mockResolvedValue({})
  })

  it('enforces the six-role matrix for remito creation without mutations on deny', async () => {
    const server = await app()
    for (const role of roles) {
      const response = await request(server).post('/api/ale-bet/pedidos/pedido-1/remitos').set(auth(token(role)))
        .send({ expectedVersion: 1, transporteOcasional: { nombre: 'Flete Norte', direccion: 'Ruta 2 km 50' } })
      expect(response.status).toBe(['admin', 'facturacion'].includes(role) ? 404 : 403)
    }
    expect(db.$transaction).toHaveBeenCalledTimes(2)
    expect(db.remito.create).not.toHaveBeenCalled()
  })

  it('denies missing, inactive, unknown and Platform Admin access before Remitos or Transportistas mutate', async () => {
    const server = await app()
    const denied = [token(), token('facturacion', false), token('desconocido'), jwt.sign({ sub: 'platform-admin', isPlatformAdmin: true, apps: {} }, secret)]
    for (const value of denied) {
      await request(server).post('/api/ale-bet/pedidos/pedido-1/remitos').set(auth(value))
        .send({ expectedVersion: 1, transporteOcasional: { nombre: 'Flete Norte', direccion: 'Ruta 2 km 50' } }).expect(403)
      await request(server).post('/api/ale-bet/transportistas').set(auth(value))
        .send({ nombre: 'Transporte Sur', direccion: 'Calle 123' }).expect(403)
    }
    expect(db.$transaction).not.toHaveBeenCalled()
    expect(db.remito.create).not.toHaveBeenCalled()
    expect(db.transportista.create).not.toHaveBeenCalled()
  })

  it('emits a document for fully discounted Automation stock without discounting again', async () => {
    const server = await app()
    db.pedido.findUnique.mockResolvedValue({ id: 'pedido-1', origen: 'AUTOMATION', descuentoPorRemito: true, estado: 'DESPACHADO', version: 1, cliente: { id: 'c1', direccion: 'Calle 1' }, items: [{ productoId: 'p1', cantidad: 5, cantidadEntregada: 5, producto: { nombre: 'Producto' } }] })
    db.remito.findFirst.mockResolvedValue(null)
    db.movimientoStock.groupBy.mockResolvedValue([{ productoId: 'p1', _sum: { cantidad: -5 } }])
    db.remito.create.mockResolvedValue({ id: 'r1', numero: 'R-1' })
    await request(server).post('/api/ale-bet/pedidos/pedido-1/remitos').set(auth(token('facturacion'))).send({ expectedVersion: 1 }).expect(201)
    expect(db.remito.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ descuentoAprobadoAt: expect.any(Date), descuentoAprobadoPor: 'facturacion-1', itemsSnapshot: [{ productoId: 'p1', nombre: 'Producto', cantidad: 5 }] }) }))
    expect(db.pedido.update).toHaveBeenCalledWith(expect.objectContaining({ data: { version: { increment: 1 } } }))
  })

  it('rejects a historical document if stock movements do not prove the full deduction', async () => {
    const server = await app()
    db.pedido.findUnique.mockResolvedValue({ id: 'pedido-1', origen: 'AUTOMATION', descuentoPorRemito: true, estado: 'DESPACHADO', version: 1, cliente: { id: 'c1', direccion: 'Calle 1' }, items: [{ productoId: 'p1', cantidad: 5, cantidadEntregada: 5, producto: { nombre: 'Producto' } }] })
    db.remito.findFirst.mockResolvedValue(null)
    db.movimientoStock.groupBy.mockResolvedValue([{ productoId: 'p1', _sum: { cantidad: -4 } }])
    await request(server).post('/api/ale-bet/pedidos/pedido-1/remitos').set(auth(token('facturacion'))).send({ expectedVersion: 1 }).expect(409)
    expect(db.remito.create).not.toHaveBeenCalled()
  })

  it('rejects a historical document if there are no stock movements', async () => {
    const server = await app()
    db.pedido.findUnique.mockResolvedValue({ id: 'pedido-1', origen: 'AUTOMATION', descuentoPorRemito: true, estado: 'DESPACHADO', version: 1, cliente: { id: 'c1', direccion: 'Calle 1' }, items: [{ productoId: 'p1', cantidad: 5, cantidadEntregada: 5, producto: { nombre: 'Producto' } }] })
    db.remito.findFirst.mockResolvedValue(null)
    db.movimientoStock.groupBy.mockResolvedValue([])
    await request(server).post('/api/ale-bet/pedidos/pedido-1/remitos').set(auth(token('facturacion'))).send({ expectedVersion: 1 }).expect(409)
    expect(db.remito.create).not.toHaveBeenCalled()
  })

  it('scopes pending-stock availability to Admin and Encargado', async () => {
    const server = await app()
    const pedido = {
      id: 'pedido-1', origen: 'AUTOMATION', descuentoPorRemito: true, estado: 'PENDIENTE_PARCIAL',
      items: [{ id: 'item-1', productoId: 'p1', cantidad: 5, cantidadEntregada: 3 }],
    }
    db.pedido.findUnique.mockResolvedValue(pedido)
    const lote = { id: 'l1', numero: 'L-001', activo: true, fechaVencimiento: null, fechaProduccion: null, createdAt: new Date('2026-01-01T00:00:00.000Z') }
    const deposito = { id: 'deposito-1', codigo: 'DEPOSITO' }
    db.saldoStock.findMany.mockResolvedValue([{ productoId: 'p1', loteId: 'l1', ubicacionId: deposito.id, cantidad: 2, lote, ubicacion: deposito }])
    db.reservaStock.groupBy.mockResolvedValue([])

    await request(server).get('/api/ale-bet/pedidos/pedido-1/faltantes-disponibilidad').set(auth(token('armador'))).expect(403)
    await request(server).get('/api/ale-bet/pedidos/pedido-1/faltantes-disponibilidad').set(auth(token('encargado'))).expect(200)
    await request(server).get('/api/ale-bet/pedidos/pedido-1/faltantes-disponibilidad').set(auth(token('admin'))).expect(200)
    expect(db.pedido.findUnique).toHaveBeenCalledTimes(2)
  })

  it('requires Admin or Encargado and an idempotency key to complete pending units', async () => {
    const server = await app()
    const body = {
      expectedVersion: 2, fingerprint: 'a'.repeat(64), transferencias: [],
      selecciones: [{ itemPedidoId: 'item-1', productoId: 'p1', loteId: 'l1', cantidad: 2 }],
    }
    await request(server).post('/api/ale-bet/pedidos/pedido-1/completar-faltantes').set(auth(token('armador'))).send(body).expect(403)
    await request(server).post('/api/ale-bet/pedidos/pedido-1/completar-faltantes').set(auth(token('admin'))).send(body).expect(400)
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it('rejects another discount for a document marked as already discounted', async () => {
    const server = await app()
    db.pedido.findUnique.mockResolvedValue({ id: 'pedido-1', descuentoPorRemito: true, version: 1, items: [] })
    db.remito.findFirst.mockResolvedValue({ id: 'r1', pedidoId: 'pedido-1', estado: 'VIGENTE', descuentoAprobadoAt: new Date() })
    await request(server).post('/api/ale-bet/pedidos/pedido-1/remitos/r1/aprobar-descuento').set(auth(token('encargado'))).send({ expectedVersion: 1, selecciones: [{ itemPedidoId: 'i1', productoId: 'p1', loteId: 'l1', cantidad: 1 }] }).expect(409)
    expect(db.movimientoStock.groupBy).not.toHaveBeenCalled()
  })

  it('rejects a second historical document even when the earlier one was invalidated', async () => {
    const server = await app()
    db.pedido.findUnique.mockResolvedValue({ id: 'pedido-1', origen: 'AUTOMATION', descuentoPorRemito: true, estado: 'DESPACHADO', version: 1, cliente: { id: 'c1', direccion: 'Calle 1' }, items: [{ productoId: 'p1', cantidad: 5, cantidadEntregada: 5, producto: { nombre: 'Producto' } }] })
    db.remito.findFirst.mockResolvedValue({ id: 'anterior' })
    await request(server).post('/api/ale-bet/pedidos/pedido-1/remitos').set(auth(token('facturacion'))).send({ expectedVersion: 1 }).expect(409)
    expect(db.remito.create).not.toHaveBeenCalled()
  })

  it('creates and voids remitos only for permitted roles and preserves business validations', async () => {
    const server = await app()
    db.pedido.findUnique.mockResolvedValue({ id: 'pedido-1', estado: 'APROBADO', version: 1, cliente: { id: 'cliente-1' }, items: [{ productoId: 'p1', cantidad: 2, producto: { nombre: 'Producto' } }] })
    db.remito.create.mockResolvedValue({ id: 'remito-1', numero: 'R-1' })
    const created = await request(server).post('/api/ale-bet/pedidos/pedido-1/remitos').set(auth(token('facturacion')))
      .send({ expectedVersion: 1, transporteOcasional: { nombre: 'Flete Norte', direccion: 'Ruta 2 km 50' } }).expect(201)
    expect(created.body.id).toBe('remito-1')
    expect(db.remito.create).toHaveBeenCalledOnce()

    db.remito.findFirst.mockResolvedValue({ id: 'remito-1', pedidoId: 'pedido-1', pedido: { descuentoPorRemito: false, items: [] } })
    db.remito.update.mockResolvedValue({ id: 'remito-1', estado: 'INVALIDADO' })
    await request(server).put('/api/ale-bet/pedidos/pedido-1/remitos/remito-1/anular').set(auth(token('admin')))
      .send({ motivo: 'Documento emitido por error' }).expect(200)
    expect(db.remito.update).toHaveBeenCalledOnce()

    await request(server).put('/api/ale-bet/pedidos/pedido-1/remitos/remito-1/anular').set(auth(token('vendedor')))
      .send({ motivo: 'Documento emitido por error' }).expect(403)
    expect(db.remito.update).toHaveBeenCalledOnce()
  })

  it('enforces the six-role matrix for remito voiding without updating denied requests', async () => {
    const server = await app()
    db.remito.findFirst.mockResolvedValue({ id: 'remito-1', pedidoId: 'pedido-1', pedido: { descuentoPorRemito: false, items: [] } })
    db.remito.update.mockResolvedValue({ id: 'remito-1', estado: 'INVALIDADO' })
    for (const role of roles) {
      const status = ['admin', 'facturacion'].includes(role) ? 200 : 403
      await request(server).put('/api/ale-bet/pedidos/pedido-1/remitos/remito-1/anular').set(auth(token(role)))
        .send({ motivo: 'Documento emitido por error' }).expect(status)
    }
    expect(db.remito.update).toHaveBeenCalledTimes(2)
  })

  it('enforces the six-role transportistas matrix and never mutates denied requests', async () => {
    const server = await app()
    db.transportista.findMany.mockResolvedValue([])
    for (const role of roles) {
      const status = ['admin', 'facturacion'].includes(role) ? 200 : 403
      await request(server).get('/api/ale-bet/transportistas').set(auth(token(role))).expect(status)
    }
    for (const role of roles) {
      const status = ['admin', 'facturacion'].includes(role) ? 201 : 403
      db.transportista.create.mockResolvedValue({ id: 'transportista-1', nombre: 'Transporte Sur', direccion: 'Calle 123', activo: true })
      await request(server).post('/api/ale-bet/transportistas').set(auth(token(role)))
        .send({ nombre: 'Transporte Sur', direccion: 'Calle 123' }).expect(status)
    }
    expect(db.transportista.create).toHaveBeenCalledTimes(2)
    for (const role of roles) {
      const status = ['admin', 'facturacion'].includes(role) ? 200 : 403
      db.transportista.update.mockResolvedValue({ id: 'transportista-1', nombre: 'Transporte Sur', direccion: 'Ruta 3', activo: false })
      await request(server).patch('/api/ale-bet/transportistas/transportista-1').set(auth(token(role)))
        .send({ activo: false }).expect(status)
    }
    expect(db.transportista.update).toHaveBeenCalledTimes(2)
  })

  it('allows PDF permission but keeps vendedor remito ownership enforcement', async () => {
    const server = await app()
    db.remito.findFirst.mockResolvedValue({ id: 'remito-1', numero: 'R-1', pedido: { vendedorId: 'other-vendedor' } })
    await request(server).get('/api/ale-bet/pedidos/pedido-1/remito.pdf').set(auth(token('vendedor'))).expect(403)
    expect(db.remito.findFirst).toHaveBeenCalledOnce()
  })
})
