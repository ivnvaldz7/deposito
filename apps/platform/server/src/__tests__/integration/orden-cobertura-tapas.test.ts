import crypto from 'node:crypto'
import express from 'express'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { platformDb as db } from '@platform/db'
import type { JwtPayload } from '@platform/core'
import { createDepositoRoutes } from '../../deposito/routes'

vi.mock('../../deposito/services/stock-sheets-projection', () => ({
  syncDepositoStockSheetsAfterCommit: vi.fn().mockResolvedValue(undefined),
}))

const app = express()
app.use(express.json())
app.use((req, _res, next) => {
  const token = req.headers.authorization?.split(' ')[1]
  if (token) {
    const payload = jwt.verify(token, process.env.PLATFORM_JWT_SECRET ?? 'test-secret') as JwtPayload
    req.user = payload
    req.depositoUser = { id: payload.sub, email: payload.email ?? '', name: payload.name ?? '', role: 'encargado' }
  }
  next()
})
app.use('/api/deposito', createDepositoRoutes())

const productIds: string[] = []
const orderIds: string[] = []
let actorId = ''
let authorization = ''

describe('cobertura de órdenes y entrega parcial de tapas — PostgreSQL', () => {
  beforeAll(async () => {
    const result = await db.$queryRaw<Array<{ database: string }>>`SELECT current_database() AS database`
    if (result[0]?.database !== 'platform_test_automation') throw new Error('Base de pruebas insegura')
    const actor = await db.user.create({ data: { email: `tapas-${crypto.randomUUID()}@test.local`, name: 'Orden Tapas Test', passwordHash: 'integration-only', role: 'encargado' } })
    actorId = actor.id
    authorization = `Bearer ${jwt.sign({ sub: actor.id, email: actor.email, name: actor.name, apps: { deposito: { rol: 'encargado', activo: true } } }, process.env.PLATFORM_JWT_SECRET ?? 'test-secret')}`
  })

  afterEach(async () => {
    await db.movimiento.deleteMany({ where: { referenciaId: { in: orderIds } } })
    await db.ordenProduccion.deleteMany({ where: { id: { in: orderIds } } })
    await db.zeroxMovimiento.deleteMany({ where: { productoId: { in: productIds } } })
    await db.inventarioMaterialEmpaque.deleteMany({ where: { productoId: { in: productIds } } })
    await db.depositoProducto.deleteMany({ where: { id: { in: productIds } } })
    orderIds.length = 0
    productIds.length = 0
  })

  afterAll(async () => {
    if (actorId) await db.user.deleteMany({ where: { id: actorId } })
    await db.$disconnect()
  })

  it('separa el saldo Zerox, confirma la parcialidad exacta y conserva movimientos', async () => {
    const product = await db.depositoProducto.create({ data: { nombreBase: 'TAPA DORADO', nombreCompleto: `TAPA DORADO ${crypto.randomUUID()}`, categoria: 'material_empaque' } })
    productIds.push(product.id)
    const inventory = await db.inventarioMaterialEmpaque.create({ data: { productoId: product.id, articulo: product.nombreCompleto, cantidad: 400 } })
    await db.zeroxMovimiento.create({ data: {
      claveOperacion: crypto.randomUUID(), productoId: product.id, nombreProducto: product.nombreCompleto,
      categoria: 'tapa', tipo: 'ingreso', cantidad: 120, delta: 120, saldoResultante: 120,
      fechaMovimiento: new Date('2026-11-04T00:00:00.000Z'), usuarioId: actorId,
    } })
    const created = await request(app).post('/api/deposito/ordenes').set('Authorization', authorization)
      .send({ categoria: 'material_empaque', productoId: product.id, cantidad: 600 }).expect(201)
    orderIds.push(created.body.id as string)

    const coverage = await request(app).post('/api/deposito/ordenes/coberturas').set('Authorization', authorization)
      .send({ items: [{ categoria: 'material_empaque', productoId: product.id, ordenId: created.body.id }] }).expect(200)
    expect(coverage.body[0]).toMatchObject({ stockLocal: 400, demandaPrevia: 0, disponibleEstimado: 400, saldoZerox: 120 })

    const url = `/api/deposito/ordenes/${created.body.id}/aprobar`
    await request(app).post(url).set('Authorization', authorization).expect(409)
    await request(app).post(url).set('Authorization', authorization).send({ cantidadParcialConfirmada: 399 }).expect(409)
    expect((await db.inventarioMaterialEmpaque.findUniqueOrThrow({ where: { id: inventory.id } })).cantidad).toBe(400)
    expect(await db.movimiento.count({ where: { referenciaId: created.body.id } })).toBe(0)
    expect((await db.ordenProduccion.findUniqueOrThrow({ where: { id: created.body.id } })).cantidadEntregada).toBe(0)

    const approved = await request(app).post(url).set('Authorization', authorization)
      .send({ cantidadParcialConfirmada: 400 }).expect(200)
    expect(approved.body).toMatchObject({ cantidadDescontada: 400, pendiente: 200 })
    expect((await db.inventarioMaterialEmpaque.findUniqueOrThrow({ where: { id: inventory.id } })).cantidad).toBe(0)
    expect(await db.movimiento.findMany({ where: { referenciaId: created.body.id }, select: { categoria: true, cantidad: true } })).toEqual([{ categoria: 'material_empaque', cantidad: -400 }])
    expect((await db.zeroxMovimiento.aggregate({ where: { productoId: product.id }, _sum: { delta: true } }))._sum.delta).toBe(120)
  })
})
