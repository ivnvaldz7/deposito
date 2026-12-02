import crypto from 'node:crypto'
import express from 'express'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { platformDb as prisma } from '@platform/db'
import duplicateOrderRoutes from '../../routes/ale-bet/duplicate-order-routes'
import { reserveSelectedLots, consumeActiveReservations, returnConsumedReservations } from '../../routes/ale-bet/reservas-service'
import { truncateDb } from '../utils/db-cleaner'
import { httpErrorHandler } from '../../middlewares/http-error-handler'

vi.mock('../../routes/ale-bet/stock-projection/direct-sync', () => ({ syncStockProjectionAfterCommit: vi.fn().mockResolvedValue(undefined) }))

const app = express()
app.use(express.json())
app.use('/pedidos', duplicateOrderRoutes)
app.use(httpErrorHandler)
function auth(role = 'admin') { return `Bearer ${jwt.sign({ sub: 'duplicate-admin', email: 'duplicate@test.local', apps: { 'ale-bet': { rol: role, activo: true } } }, process.env.PLATFORM_JWT_SECRET ?? 'test-secret')}` }

describe('native duplicate order cancellation', () => {
  beforeEach(async () => { await truncateDb(prisma) })
  afterAll(async () => { await prisma.$disconnect() })

  async function fixture(options: { consumed?: boolean; returned?: number; active?: boolean } = { consumed: true }) {
    const location = await prisma.ubicacionStock.create({ data: { codigo: 'DEPOSITO', nombre: 'Depósito' } })
    const product = await prisma.producto.create({ data: { nombre: 'Producto', sku: crypto.randomUUID(), unidadesPorCaja: 12 } })
    const lot = await prisma.lote.create({ data: { productoId: product.id, numero: 'AB001', cajas: 2, sueltos: 0 } })
    await prisma.saldoStock.create({ data: { productoId: product.id, loteId: lot.id, ubicacionId: location.id, cantidad: 24 } })
    const customer = await prisma.cliente.create({ data: { nombre: 'Cliente', estado: 'VALIDADO' } })
    const data = { clienteId: customer.id, origen: 'AUTOMATION' as const, descuentoPorRemito: true, estado: 'DESPACHADO' as const, items: { create: { productoId: product.id, cantidad: 8, cantidadEntregada: 8 } } }
    const original = await prisma.pedido.create({ data: { ...data, numero: 'ORIGINAL' }, include: { items: true } })
    const duplicate = await prisma.pedido.create({ data: { ...data, numero: 'DUPLICADO' }, include: { items: true } })
    if (options.consumed || options.active) {
      await prisma.$transaction(async (tx) => {
        await reserveSelectedLots(tx, duplicate.id, duplicate.items, [{ itemPedidoId: duplicate.items[0]!.id, productoId: product.id, loteId: lot.id, cantidad: 8 }])
        if (options.consumed) await consumeActiveReservations(tx, duplicate.id, 'duplicate-admin')
        if (options.returned) await returnConsumedReservations(tx, duplicate.id, 'duplicate-admin', [{ productoId: product.id, cantidad: options.returned }], 'Devolución previa')
      })
    }
    const url = `/pedidos/${duplicate.id}/anular-duplicado`
    return { original, duplicate, customer, product, lot, location, url }
  }

  async function payload(f: Awaited<ReturnType<typeof fixture>>) {
    const preview = await request(app).get(f.url).set('Authorization', auth()).expect(200)
    return { originalId: f.original.id, expectedVersion: preview.body.version as number, fingerprint: preview.body.fingerprint as string, motivo: 'Pedido cargado por duplicado', sinSegundaEntregaFisica: true }
  }

  it('returns the consumed units to the original lot, preserves original/history and records actor and reason', async () => {
    const f = await fixture()
    const before = await prisma.pedido.findUnique({ where: { id: f.original.id }, include: { items: true } })
    const body = await payload(f)
    const response = await request(app).post(f.url).set('Authorization', auth('encargado')).set('Idempotency-Key', 'cancel-1').send(body).expect(200)
    expect(response.body).toMatchObject({ unidadesRepuestas: 8, pedido: { estado: 'CANCELADO', version: 2 }, original: { id: f.original.id } })
    expect(await prisma.pedido.findUnique({ where: { id: f.original.id }, include: { items: true } })).toEqual(before)
    expect((await prisma.saldoStock.findFirstOrThrow()).cantidad).toBe(24)
    expect(await prisma.lote.findUnique({ where: { id: f.lot.id } })).toMatchObject({ cajas: 2, sueltos: 0 })
    expect(await prisma.reservaStock.findFirst()).toMatchObject({ estado: 'CONSUMIDA', cantidad: 8 })
    const movements = await prisma.movimientoStock.findMany({ where: { pedidoId: f.duplicate.id }, orderBy: { cantidad: 'asc' } })
    expect(movements.map((movement) => movement.cantidad)).toEqual([-8, 8])
    expect(movements[0]?.reservaId).toBe(movements[1]?.reservaId)
    expect(await prisma.itemPedido.findFirst({ where: { pedidoId: f.duplicate.id } })).toMatchObject({ cantidad: 8, cantidadEntregada: 0 })
    expect(await prisma.pedidoAuditoria.findFirst()).toMatchObject({ actorId: 'duplicate-admin', accion: 'PEDIDO_DUPLICADO_ANULADO', motivo: body.motivo, nuevo: expect.objectContaining({ pedidoOriginalId: f.original.id, unidadesRepuestas: 8 }) })
    expect(await prisma.stockProjectionOutbox.count({ where: { causeType: 'DEVOLUCION_PEDIDO', causeId: f.duplicate.id } })).toBe(1)
    const replay = await request(app).post(f.url).set('Authorization', auth('encargado')).set('Idempotency-Key', 'cancel-1').send(body).expect(200)
    expect(replay.headers['idempotency-replayed']).toBe('true')
    expect(replay.body).toEqual(response.body)
    await request(app).post(f.url).set('Authorization', auth('encargado')).set('Idempotency-Key', 'cancel-1').send({ ...body, motivo: 'Motivo diferente' }).expect(409)
    await request(app).post(f.url).set('Authorization', auth('encargado')).set('Idempotency-Key', 'cancel-2').send(body).expect(409)
    expect(await prisma.movimientoStock.count({ where: { tipo: 'DEVOLUCION_PEDIDO' } })).toBe(1)
  })

  it('returns only the outstanding balance after an earlier partial return', async () => {
    const f = await fixture({ consumed: true, returned: 3 })
    const preview = await request(app).get(f.url).set('Authorization', auth()).expect(200)
    expect(preview.body.totalUnidades).toBe(5)
    await request(app).post(f.url).set('Authorization', auth()).set('Idempotency-Key', 'net').send(await payload(f)).expect(200)
    expect((await prisma.saldoStock.findFirstOrThrow()).cantidad).toBe(24)
    expect((await prisma.movimientoStock.aggregate({ where: { pedidoId: f.duplicate.id }, _sum: { cantidad: true } }))._sum.cantidad).toBe(0)
  })

  it.each(['vendedor', 'armador', 'facturacion', 'observador'])('denies %s before reading or mutating', async (role) => {
    const f = await fixture()
    await request(app).get(f.url).set('Authorization', auth(role)).expect(403)
    await request(app).post(f.url).set('Authorization', auth(role)).set('Idempotency-Key', 'denied').send({}).expect(403)
    expect((await prisma.pedido.findUniqueOrThrow({ where: { id: f.duplicate.id } })).estado).toBe('DESPACHADO')
    expect(await prisma.pedidoAuditoria.count()).toBe(0)
  })

  it('releases active reservations without inventing a stock return', async () => {
    const f = await fixture({ active: true })
    await prisma.pedido.update({ where: { id: f.duplicate.id }, data: { estado: 'APROBADO', origen: 'MANUAL' } })
    const response = await request(app).post(f.url).set('Authorization', auth()).set('Idempotency-Key', 'active').send(await payload(f)).expect(200)
    expect(response.body.unidadesRepuestas).toBe(0)
    expect((await prisma.saldoStock.findFirstOrThrow()).cantidad).toBe(24)
    expect(await prisma.reservaStock.findFirst()).toMatchObject({ estado: 'LIBERADA' })
    expect(await prisma.movimientoStock.count()).toBe(0)
  })

  it('rejects a live remito, an unrelated original, stale previews and missing confirmation without changes', async () => {
    const f = await fixture()
    const body = await payload(f)
    await request(app).post(f.url).set('Authorization', auth()).set('Idempotency-Key', 'self').send({ ...body, originalId: f.duplicate.id }).expect(409)
    await request(app).post(f.url).set('Authorization', auth()).set('Idempotency-Key', 'stale').send({ ...body, fingerprint: '0'.repeat(64) }).expect(409)
    await request(app).post(f.url).set('Authorization', auth()).set('Idempotency-Key', 'version').send({ ...body, expectedVersion: 2 }).expect(409)
    await request(app).post(f.url).set('Authorization', auth()).send(body).expect(400)
    await request(app).post(f.url).set('Authorization', auth()).set('Idempotency-Key', 'x'.repeat(256)).send(body).expect(400)
    await request(app).post(f.url).set('Authorization', auth()).set('Idempotency-Key', 'no-confirm').send({ ...body, sinSegundaEntregaFisica: false }).expect(400)
    const another = await prisma.cliente.create({ data: { nombre: 'Otro cliente' } })
    await prisma.pedido.update({ where: { id: f.original.id }, data: { clienteId: another.id } })
    await request(app).post(f.url).set('Authorization', auth()).set('Idempotency-Key', 'client').send(body).expect(409)
    await prisma.pedido.update({ where: { id: f.original.id }, data: { clienteId: f.customer.id } })
    await prisma.remito.create({ data: { pedidoId: f.duplicate.id, numero: 'R-1', transporteNombre: 'Flete', transporteDireccion: 'Ruta 1', clienteSnapshot: {}, transporteSnapshot: {}, itemsSnapshot: [], createdBy: 'duplicate-admin' } })
    await request(app).post(f.url).set('Authorization', auth()).set('Idempotency-Key', 'remito').send(body).expect(409)
    expect((await prisma.saldoStock.findFirstOrThrow()).cantidad).toBe(16)
    expect(await prisma.movimientoStock.count({ where: { tipo: 'DEVOLUCION_PEDIDO' } })).toBe(0)
    expect(await prisma.pedidoAuditoria.count()).toBe(0)
  })

  it('serializes concurrent cancellation keys so stock is restored once', async () => {
    const f = await fixture()
    const body = await payload(f)
    const results = await Promise.all(['one', 'two'].map((key) => request(app).post(f.url).set('Authorization', auth()).set('Idempotency-Key', key).send(body)))
    expect(results.map((response) => response.status).sort()).toEqual([200, 409])
    expect((await prisma.saldoStock.findFirstOrThrow()).cantidad).toBe(24)
    expect(await prisma.movimientoStock.count({ where: { tipo: 'DEVOLUCION_PEDIDO' } })).toBe(1)
    expect(await prisma.pedidoAuditoria.count()).toBe(1)
  })

  it('rejects corrupt location evidence and a return made after the preview', async () => {
    const f = await fixture()
    const body = await payload(f)
    await prisma.movimientoStock.updateMany({ where: { pedidoId: f.duplicate.id }, data: { origenUbicacionId: null } })
    await request(app).get(f.url).set('Authorization', auth()).expect(409)
    await request(app).post(f.url).set('Authorization', auth()).set('Idempotency-Key', 'corrupt').send(body).expect(409)
    await prisma.movimientoStock.updateMany({ where: { pedidoId: f.duplicate.id }, data: { origenUbicacionId: f.location.id } })
    await prisma.$transaction((tx) => returnConsumedReservations(tx, f.duplicate.id, 'duplicate-admin', [{ productoId: f.product.id, cantidad: 3 }], 'Devolución concurrente'))
    await request(app).post(f.url).set('Authorization', auth()).set('Idempotency-Key', 'stale-net').send(body).expect(409)
    expect((await prisma.saldoStock.findFirstOrThrow()).cantidad).toBe(19)
    expect((await prisma.pedido.findUniqueOrThrow({ where: { id: f.duplicate.id } })).estado).toBe('DESPACHADO')
    expect(await prisma.pedidoAuditoria.count()).toBe(0)
  })

  it('returns multiple consumed lots separately and never allocates a new lot', async () => {
    const f = await fixture({})
    const second = await prisma.lote.create({ data: { productoId: f.product.id, numero: 'AB002', cajas: 0, sueltos: 5 } })
    await prisma.saldoStock.create({ data: { productoId: f.product.id, loteId: second.id, ubicacionId: f.location.id, cantidad: 5 } })
    await prisma.$transaction(async (tx) => {
      await reserveSelectedLots(tx, f.duplicate.id, f.duplicate.items, [
        { itemPedidoId: f.duplicate.items[0]!.id, productoId: f.product.id, loteId: f.lot.id, cantidad: 3 },
        { itemPedidoId: f.duplicate.items[0]!.id, productoId: f.product.id, loteId: second.id, cantidad: 5 },
      ])
      await consumeActiveReservations(tx, f.duplicate.id, 'duplicate-admin')
    })
    await request(app).post(f.url).set('Authorization', auth()).set('Idempotency-Key', 'multilot').send(await payload(f)).expect(200)
    expect(await prisma.saldoStock.findMany({ orderBy: { cantidad: 'desc' }, select: { cantidad: true } })).toEqual([{ cantidad: 24 }, { cantidad: 5 }])
    expect((await prisma.movimientoStock.findMany({ where: { tipo: 'DEVOLUCION_PEDIDO' }, orderBy: { cantidad: 'asc' } })).map((entry) => ({ loteId: entry.loteId, cantidad: entry.cantidad }))).toEqual([{ loteId: f.lot.id, cantidad: 3 }, { loteId: second.id, cantidad: 5 }])
  })

  it('rolls back the return, cancellation and idempotency record if audit persistence fails', async () => {
    const f = await fixture()
    const body = await payload(f)
    await prisma.$executeRawUnsafe(`CREATE FUNCTION ale_bet.fail_duplicate_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test audit failure'; END $$`)
    await prisma.$executeRawUnsafe(`CREATE TRIGGER fail_duplicate_audit BEFORE INSERT ON ale_bet."PedidoAuditoria" FOR EACH ROW EXECUTE FUNCTION ale_bet.fail_duplicate_audit()`)
    try {
      await request(app).post(f.url).set('Authorization', auth()).set('Idempotency-Key', 'rollback').send(body).expect(500)
      expect((await prisma.saldoStock.findFirstOrThrow()).cantidad).toBe(16)
      expect((await prisma.pedido.findUniqueOrThrow({ where: { id: f.duplicate.id } })).estado).toBe('DESPACHADO')
      expect(await prisma.movimientoStock.count({ where: { tipo: 'DEVOLUCION_PEDIDO' } })).toBe(0)
    } finally {
      await prisma.$executeRawUnsafe('DROP TRIGGER fail_duplicate_audit ON ale_bet."PedidoAuditoria"')
      await prisma.$executeRawUnsafe('DROP FUNCTION ale_bet.fail_duplicate_audit()')
    }
    await request(app).post(f.url).set('Authorization', auth()).set('Idempotency-Key', 'rollback').send(body).expect(200)
  })
})
