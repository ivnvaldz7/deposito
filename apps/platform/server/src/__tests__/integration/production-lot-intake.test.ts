import express from 'express'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { platformDb as db } from '@platform/db'
import { createAleBetRoutes } from '../../routes/ale-bet'
import { truncateDb } from '../utils/db-cleaner'

vi.mock('../../routes/ale-bet/stock-projection/direct-sync', async (original) => ({
  ...await original<typeof import('../../routes/ale-bet/stock-projection/direct-sync')>(),
  syncStockProjectionAfterCommit: vi.fn().mockResolvedValue(undefined),
}))

const app = express()
app.use(express.json())
app.use('/api/ale-bet', createAleBetRoutes())
const authorize = (role = 'admin') => 'Bearer ' + jwt.sign({
  sub: 'production-lot-test', email: 'production-lot@test.local', apps: { 'ale-bet': { rol: role, activo: true } },
}, process.env.PLATFORM_JWT_SECRET ?? 'test-secret')
const base = '/api/ale-bet/productos/produccion'
const month = new Date().toISOString().slice(0, 7)
type Line = { productoId: string; numero: string; real: number; prevista?: number; ubicacion: 'ACONDICIONADO' | 'DEPOSITO' }
const line = (productoId: string, real: number, ubicacion: Line['ubicacion'] = 'ACONDICIONADO'): Line =>
  ({ productoId, real, ubicacion, numero: 'AM0142', prevista: 2400 })
const intake = (lineas: Line[], key = 'intake', role = 'admin') =>
  request(app).post(base + '/altas').set('Idempotency-Key', key).set('Authorization', authorize(role)).send({ mes: month, lineas })
const recount = (id: string, anterior: number, real: number, key: string) =>
  request(app).post(base + '/lotes/' + id + '/recuento').set('Idempotency-Key', key).set('Authorization', authorize())
    .send({ anterior, real, motivo: 'Recuento al cierre del envasado' })
const product = (id: string) => db.producto.create({ data: { id, nombre: id, sku: id, unidadesPorCaja: 1 } })
const readProduction = (id: string) => request(app).get(base + '/lotes/' + id).set('Authorization', authorize())
const lotFor = (productoId: string) => db.lote.findUniqueOrThrow({ where: { numero_productoId: { numero: 'AM0142', productoId } } })

describe('Alta de lotes de producción', () => {
  beforeEach(async () => {
    await truncateDb(db)
    await db.ubicacionStock.createMany({ data: [
      { codigo: 'DEPOSITO', nombre: 'Depósito' },
      { codigo: 'ACONDICIONADO', nombre: 'Acondicionado' },
    ] })
  })
  afterAll(async () => { await db.$disconnect() })

  it('confirma la cantidad real por producto y ubicación y un reintento simultáneo recibe los mismos lotes', async () => {
    const [chico, grande] = await Promise.all([product('AM-250'), product('AM-500')])
    const lines = [line(chico.id, 2380), line(grande.id, 2460, 'DEPOSITO')]
    const [first, retry] = await Promise.all([intake(lines), intake(lines)])
    expect([first.status, retry.status]).toEqual([201, 201])
    expect(retry.body).toEqual(first.body)
    expect(first.body.lotes).toHaveLength(2)
    const lots = await db.lote.findMany({ where: { numero: 'AM0142' }, orderBy: { productoId: 'asc' }, include: { saldos: { include: { ubicacion: true } } } })
    expect(lots.map(l => l.saldos.map(s => [s.ubicacion.codigo, s.cantidad]))).toEqual([[['ACONDICIONADO', 2380]], [['DEPOSITO', 2460]]])
    for (const [index, lot] of lots.entries()) {
      const result = await readProduction(lot.id)
      expect(result.status).toBe(200)
      expect(result.body.produccion).toMatchObject({ real: lines[index].real, prevista: 2400, ubicacion: lines[index].ubicacion })
    }
    expect(await db.movimientoStock.count()).toBe(2)
    expect(await db.stockProjectionOutbox.count()).toBe(2)
  })

  it('revierte todos los renglones cuando un lote ya existe', async () => {
    const [first, last] = await Promise.all([product('A-nuevo'), product('Z-existe')])
    await db.lote.create({ data: { numero: 'AM0142', productoId: last.id } })
    const result = await intake([line(first.id, 2380), line(last.id, 2460)])
    expect(result.status).toBe(409)
    expect(await db.lote.count()).toBe(1)
    expect(await db.saldoStock.count()).toBe(0)
    expect(await db.movimientoStock.count()).toBe(0)
    expect(await db.stockProjectionOutbox.count()).toBe(0)
    expect((await db.producto.findUniqueOrThrow({ where: { id: first.id } })).prefijoLote).toBeNull()
  })

  it('devuelve errores HTTP para una clave inválida o reaprovechada con otro contenido y preserva el ingreso original', async () => {
    const source = await product('Base')
    const original = [line(source.id, 2380)]
    const invalid = await intake(original, 'a'.repeat(256))
    expect(invalid.status).toBe(400)
    expect(invalid.body.error).toMatch(/Idempotency-Key/i)
    expect(await db.lote.count()).toBe(0)
    expect((await intake(original, 'intento-1')).status).toBe(201)
    const changed = await intake([line(source.id, 2460)], 'intento-1')
    expect(changed.status).toBe(409)
    expect(changed.body.error).toMatch(/distinto payload/i)
    expect(await db.lote.count()).toBe(1)
    expect((await db.saldoStock.findFirstOrThrow()).cantidad).toBe(2380)
    expect(await db.movimientoStock.count()).toBe(1)
  })

  it('rechaza altas directas de variantes y peticiones de un vendedor', async () => {
    const source = await product('Base')
    const variant = await product('Vacas')
    await db.productoTransferRule.create({ data: { sourceProductId: source.id, targetProductId: variant.id, tipo: 'PRESENTATION', label: 'Vacas' } })
    expect([400,409]).toContain((await intake([line(variant.id, 2460)])).status)
    expect((await intake([line(source.id, 2380)], 'vendedor', 'vendedor')).status).toBe(403)
    expect(await db.lote.count()).toBe(0)
  })

  it('respeta reservas del lote, admite producción sin previsión y conserva los lotes históricos', async () => {
    const source = await product('Base')
    const legacy = await db.lote.create({ data: { productoId: source.id, numero: 'AM0141' } })
    expect((await readProduction(legacy.id)).body).toMatchObject({ produccion: null })
    expect((await recount(legacy.id, 0, 120, 'legacy')).status).toBe(409)
    const received: Line = { productoId: source.id, numero: 'AM0142', real: 50, ubicacion: 'DEPOSITO' }
    expect((await intake([received])).status).toBe(201)
    const lot = await lotFor(source.id)
    expect((await readProduction(lot.id)).body.produccion).toMatchObject({ prevista: null, real: 50 })
    const order = await db.pedido.create({ data: {
      numero: 'P-RES', cliente: { create: { nombre: 'ResElab' } },
      items: { create: { cantidad: 30, producto: { connect: { id: source.id } } } },
    }, include: { items: true } })
    const location = await db.ubicacionStock.findUniqueOrThrow({ where: { codigo: 'DEPOSITO' } })
    await db.reservaStock.create({ data: {
      pedidoId: order.id, itemPedidoId: order.items[0].id, cantidad: 30, loteId: lot.id, ubicacionId: location.id,
    } })
    expect((await recount(lot.id, 50, 29, 'disminucion')).status).toBe(409)
    expect((await readProduction(lot.id)).body.produccion).toMatchObject({ real: 50 })
    expect((await db.saldoStock.findFirstOrThrow({ where: { loteId: lot.id } })).cantidad).toBe(50)
    expect(await db.movimientoStock.count({ where: { tipo: 'AJUSTE' } })).toBe(0)
  })

  it('aplica solo la diferencia en origen después de preparar la variante y conserva el historial', async () => {
    const source = await product('Base')
    const variant = await product('Vacas')
    const rule = await db.productoTransferRule.create({ data: { sourceProductId: source.id, targetProductId: variant.id, tipo: 'PRESENTATION', label: 'Vacas' } })
    expect((await intake([line(source.id, 2400)])).status).toBe(201)
    const lot = await lotFor(source.id)
    const moved = await request(app).post('/api/ale-bet/stock/transferencias').set('Idempotency-Key', 'variant-transfer').set('Authorization', authorize())
      .send({ productoId: source.id, loteId: lot.id, origen: 'ACONDICIONADO', destino: 'DEPOSITO', cantidad: 100, transferRuleId: rule.id })
    expect(moved.status).toBe(201)
    const first = await recount(lot.id, 2400, 2380, 'recount-minus')
    expect(first.status).toBe(200)
    expect((await recount(lot.id, 2400, 2380, 'recount-minus')).body).toEqual(first.body)
    expect((await recount(lot.id, 2400, 2460, 'stale-count')).status).toBe(409)
    expect((await recount(lot.id, 2380, 5, 'overdraw')).status).toBe(409)
    const updated = await db.saldoStock.findMany({ include: { ubicacion: true }, orderBy: { productoId: 'asc' } })
    expect(updated.map(s => [s.productoId, s.ubicacion.codigo, s.cantidad])).toEqual([[source.id, 'ACONDICIONADO', 2280], [variant.id, 'DEPOSITO', 100]])
    expect((await readProduction(lot.id)).body.produccion).toMatchObject({ real: 2380, prevista: 2400 })
    expect(await db.movimientoStock.count({ where: { tipo: 'AJUSTE', cantidad: -20, loteId: lot.id } })).toBe(1)
    expect((await recount(lot.id, 2380, 2460, 'recount-plus')).status).toBe(200)
    expect((await db.saldoStock.findFirstOrThrow({ where: { loteId: lot.id } })).cantidad).toBe(2360)
  })
})
