import crypto from 'node:crypto'
import express from 'express'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { platformDb as db, type Mercado } from '@platform/db'
import { createDepositoRoutes } from '../../deposito/routes'

vi.mock('../../deposito/services/stock-sheets-projection', () => ({
  syncDepositoStockSheetsAfterCommit: vi.fn().mockResolvedValue(undefined),
}))

const app = express()
app.use(express.json())
app.use('/api/deposito', createDepositoRoutes())

const baseUrl = '/api/deposito/proveedor-estuches/pedidos'
const productIds: string[] = []
const actorIds: string[] = []
let authorization = ''
let otherAuthorization = ''
let observerAuthorization = ''
let actorId = ''

async function createActor(role: 'encargado' | 'observador') {
  const platformUserId = crypto.randomUUID()
  const user = await db.user.create({ data: {
    platformUserId, email: `esteban-${crypto.randomUUID()}@test.local`,
    name: `Proveedor test ${role}`, role, passwordHash: 'integration-only',
  } })
  actorIds.push(user.id)
  return {
    id: user.id,
    authorization: `Bearer ${jwt.sign({
      sub: platformUserId, email: user.email, name: user.name,
      apps: { deposito: { rol: role, activo: true } },
    }, process.env.PLATFORM_JWT_SECRET ?? 'test-secret')}`,
  }
}

async function createProduct(categoria: 'estuche' | 'etiqueta' = 'estuche', mercado: Mercado = 'argentina') {
  const suffix = crypto.randomUUID()
  const product = await db.depositoProducto.create({ data: {
    nombreBase: 'ESTUCHE TEST', nombreCompleto: `ESTUCHE TEST ${suffix}`,
    categoria, activo: true, estado: 'ACTIVO', codigo: `EST-${suffix}`,
    mercado, mercadosHabilitados: [mercado],
  } })
  productIds.push(product.id)
  return product
}

function pedidoBody(productoId: string, cantidad = 100, mercado: Mercado = 'argentina') {
  return {
    claveOperacion: crypto.randomUUID(), referencia: 'OC-ESTEBAN-TEST',
    fechaPedido: '2026-11-04', observacion: 'Pedido de integración',
    items: [{ productoId, mercado, cantidad }],
  }
}

async function createPedido(productoId: string, cantidad = 100) {
  return request(app).post(baseUrl).set('Authorization', authorization)
    .send(pedidoBody(productoId, cantidad)).expect(201)
}

function entregaBody(itemId: string, cantidad: number) {
  return {
    claveOperacion: crypto.randomUUID(), itemId, cantidad,
    fechaEntrega: '2026-11-05', observacion: 'Remito de integración',
  }
}

describe('pedidos de estuches a Esteban — PostgreSQL', () => {
  beforeAll(async () => {
    const result = await db.$queryRaw<Array<{ database: string }>>`SELECT current_database() AS database`
    if (result[0]?.database !== 'platform_test_automation') throw new Error('Base de pruebas insegura')
    const actor = await createActor('encargado')
    actorId = actor.id
    authorization = actor.authorization
    otherAuthorization = (await createActor('encargado')).authorization
    observerAuthorization = (await createActor('observador')).authorization
  })

  afterEach(async () => {
    if (actorIds.length === 0) return
    const pedidos = { usuarioId: { in: actorIds } }
    await db.entregaProveedorEstuche.deleteMany({ where: { item: { pedido: pedidos } } })
    await db.pedidoProveedorEstucheItem.deleteMany({ where: { pedido: pedidos } })
    await db.pedidoProveedorEstuche.deleteMany({ where: pedidos })
    await db.inventarioEstuche.deleteMany({ where: { productoId: { in: productIds } } })
    await db.depositoProducto.deleteMany({ where: { id: { in: productIds } } })
    productIds.length = 0
  })

  afterAll(async () => {
    if (actorIds.length > 0) await db.user.deleteMany({ where: { id: { in: actorIds } } })
    await db.$disconnect()
  })

  it('registra parciales, completa todas las líneas y conserva historia sin ingresar stock', async () => {
    const product = await createProduct()
    const productColombia = await createProduct('estuche', 'colombia')
    const inventory = await db.inventarioEstuche.create({ data: {
      productoId: product.id, articulo: product.nombreCompleto, mercado: 'argentina', cantidad: 7,
    } })
    const body = pedidoBody(product.id)
    body.items.push({ productoId: productColombia.id, mercado: 'colombia', cantidad: 40 })
    const created = await request(app).post(baseUrl).set('Authorization', authorization).send(body).expect(201)
    expect(created.body).toMatchObject({ referencia: body.referencia, completadoAt: null, usuario: { name: 'Proveedor test encargado' } })
    expect(created.body.items).toHaveLength(2)
    const argentina = created.body.items.find((item: { mercado: string }) => item.mercado === 'argentina')
    const colombia = created.body.items.find((item: { mercado: string }) => item.mercado === 'colombia')
    const url = `${baseUrl}/${created.body.id}/entregas`

    const partial = await request(app).post(url).set('Authorization', authorization).send(entregaBody(argentina.id, 35)).expect(201)
    expect(partial.body.completadoAt).toBeNull()
    expect(partial.body.items.find((item: { id: string }) => item.id === argentina.id)).toMatchObject({
      cantidad: 100, cantidadRecibida: 35, entregas: [expect.objectContaining({
        cantidad: 35, fechaEntrega: '2026-11-05T00:00:00.000Z', observacion: 'Remito de integración',
        usuario: { name: 'Proveedor test encargado' },
      })],
    })
    await request(app).post(url).set('Authorization', authorization).send(entregaBody(argentina.id, 65)).expect(201)
    const stillOpen = await request(app).get(baseUrl).set('Authorization', authorization).expect(200)
    expect(stillOpen.body.items.some((pedido: { id: string }) => pedido.id === created.body.id)).toBe(true)
    const completed = await request(app).post(url).set('Authorization', authorization).send(entregaBody(colombia.id, 40)).expect(201)
    expect(completed.body.completadoAt).toEqual(expect.any(String))
    const active = await request(app).get(`${baseUrl}?completados=false`).set('Authorization', authorization).expect(200)
    expect(active.body.items.some((pedido: { id: string }) => pedido.id === created.body.id)).toBe(false)
    const history = await request(app).get(`${baseUrl}?completados=true&pagina=1`).set('Authorization', authorization).expect(200)
    expect(history.body.items.find((pedido: { id: string }) => pedido.id === created.body.id)).toMatchObject({
      completadoAt: completed.body.completadoAt, items: expect.arrayContaining([
        expect.objectContaining({ id: argentina.id, cantidadRecibida: 100, entregas: expect.any(Array) }),
        expect.objectContaining({ id: colombia.id, cantidadRecibida: 40 }),
      ]),
    })
    expect((await db.inventarioEstuche.findUniqueOrThrow({ where: { id: inventory.id } })).cantidad).toBe(7)
    expect(await db.movimiento.count({ where: { createdBy: actorId, productoId: product.id } })).toBe(0)
    expect(await db.acta.count({ where: { createdBy: actorId } })).toBe(0)
  })

  it('mantiene pendientes por producto y mercado separados del stock local en Órdenes', async () => {
    const product = await createProduct()
    const productColombia = await createProduct('estuche', 'colombia')
    await db.inventarioEstuche.create({ data: { productoId: product.id, articulo: product.nombreCompleto, mercado: 'argentina', cantidad: 12 } })
    const first = await createPedido(product.id, 100)
    await createPedido(product.id, 50)
    await request(app).post(baseUrl).set('Authorization', authorization).send(pedidoBody(productColombia.id, 60, 'colombia')).expect(201)
    await request(app).post(`${baseUrl}/${first.body.id}/entregas`).set('Authorization', authorization)
      .send(entregaBody(first.body.items[0].id, 25)).expect(201)

    const coverage = await request(app).post('/api/deposito/ordenes/coberturas').set('Authorization', authorization).send({ items: [
      { categoria: 'estuche', productoId: product.id, mercado: 'argentina' },
      { categoria: 'estuche', productoId: product.id, mercado: 'colombia' },
      { categoria: 'estuche', productoId: productColombia.id, mercado: 'colombia' },
    ] }).expect(200)
    expect(coverage.body).toEqual([
      expect.objectContaining({ stockLocal: 12, disponibleEstimado: 12, pendienteEsteban: 125, saldoZerox: null }),
      expect.objectContaining({ stockLocal: 0, disponibleEstimado: 0, pendienteEsteban: 0, saldoZerox: null }),
      expect.objectContaining({ stockLocal: 0, disponibleEstimado: 0, pendienteEsteban: 60, saldoZerox: null }),
    ])
    await request(app).post(`${baseUrl}/${first.body.id}/entregas`).set('Authorization', authorization)
      .send(entregaBody(first.body.items[0].id, 75)).expect(201)
    const updated = await request(app).post('/api/deposito/ordenes/coberturas').set('Authorization', authorization)
      .send({ items: [{ categoria: 'estuche', productoId: product.id, mercado: 'argentina' }] }).expect(200)
    expect(updated.body[0]).toMatchObject({ stockLocal: 12, disponibleEstimado: 12, pendienteEsteban: 50 })
  })

  it('repite creación y entrega sin duplicar y rechaza cambios de contenido o actor', async () => {
    const product = await createProduct()
    const body = pedidoBody(product.id)
    const created = await request(app).post(baseUrl).set('Authorization', authorization).send(body).expect(201)
    const replay = await request(app).post(baseUrl).set('Authorization', authorization).send(body).expect(200)
    expect(replay.body.id).toBe(created.body.id)
    await request(app).post(baseUrl).set('Authorization', authorization).send({ ...body, referencia: 'OTRA' }).expect(409)
    await request(app).post(baseUrl).set('Authorization', otherAuthorization).send(body).expect(409)

    const url = `${baseUrl}/${created.body.id}/entregas`
    const delivery = entregaBody(created.body.items[0].id, 100)
    await request(app).post(url).set('Authorization', authorization).send(delivery).expect(201)
    const repeated = await request(app).post(url).set('Authorization', authorization).send(delivery).expect(200)
    expect(repeated.body.items[0]).toMatchObject({ cantidadRecibida: 100, entregas: [expect.objectContaining({ cantidad: 100 })] })
    await request(app).post(url).set('Authorization', authorization).send({ ...delivery, cantidad: 99 }).expect(409)
    await request(app).post(url).set('Authorization', otherAuthorization).send(delivery).expect(409)
    expect(await db.pedidoProveedorEstuche.count({ where: { usuarioId: actorId } })).toBe(1)
    expect(await db.entregaProveedorEstuche.count({ where: { itemId: created.body.items[0].id } })).toBe(1)
  })

  it('serializa entregas simultáneas con una misma clave y un solo efecto', async () => {
    const product = await createProduct()
    const created = await createPedido(product.id)
    const url = `${baseUrl}/${created.body.id}/entregas`
    const body = entregaBody(created.body.items[0].id, 100)
    const results = await Promise.all([
      request(app).post(url).set('Authorization', authorization).send(body),
      request(app).post(url).set('Authorization', authorization).send(body),
    ])
    expect(results.map((result) => result.status).sort()).toEqual([200, 201])
    expect(await db.entregaProveedorEstuche.count({ where: { itemId: body.itemId } })).toBe(1)
    expect((await db.pedidoProveedorEstucheItem.findUniqueOrThrow({ where: { id: body.itemId } })).cantidadRecibida).toBe(100)
  })

  it('repite una creación concurrente sin duplicar el pedido ni sus líneas', async () => {
    const product = await createProduct()
    const body = pedidoBody(product.id)
    const results = await Promise.all([
      request(app).post(baseUrl).set('Authorization', authorization).send(body),
      request(app).post(baseUrl).set('Authorization', authorization).send(body),
    ])
    expect(results.map((result) => result.status).sort()).toEqual([200, 201])
    expect(results[0].body.id).toBe(results[1].body.id)
    expect(await db.pedidoProveedorEstuche.count({ where: { usuarioId: actorId } })).toBe(1)
    expect(await db.pedidoProveedorEstucheItem.count({ where: { pedidoId: results[0].body.id } })).toBe(1)
  })

  it('cierra el pedido al completar sus últimas líneas simultáneamente', async () => {
    const product = await createProduct()
    const productColombia = await createProduct('estuche', 'colombia')
    const body = pedidoBody(product.id)
    body.items.push({ productoId: productColombia.id, mercado: 'colombia', cantidad: 40 })
    const created = await request(app).post(baseUrl).set('Authorization', authorization).send(body).expect(201)
    const url = `${baseUrl}/${created.body.id}/entregas`
    const results = await Promise.all(created.body.items.map((item: { id: string; cantidad: number }) =>
      request(app).post(url).set('Authorization', authorization).send(entregaBody(item.id, item.cantidad))))
    expect(results.map((result: { status: number }) => result.status)).toEqual([201, 201])
    expect((await db.pedidoProveedorEstuche.findUniqueOrThrow({ where: { id: created.body.id } })).completadoAt).not.toBeNull()
    const items = await db.pedidoProveedorEstucheItem.findMany({ where: { pedidoId: created.body.id } })
    expect(items.every((item) => item.cantidadRecibida === item.cantidad)).toBe(true)
  })

  it('rechaza la sobreentrega concurrente y conserva el saldo e historial válidos', async () => {
    const product = await createProduct()
    const created = await createPedido(product.id)
    const itemId = created.body.items[0].id as string
    const url = `${baseUrl}/${created.body.id}/entregas`
    const results = await Promise.all([
      request(app).post(url).set('Authorization', authorization).send(entregaBody(itemId, 80)),
      request(app).post(url).set('Authorization', authorization).send(entregaBody(itemId, 80)),
    ])
    expect(results.map((result) => result.status).sort()).toEqual([201, 409])
    await request(app).post(url).set('Authorization', authorization).send(entregaBody(itemId, 21)).expect(409)
    expect((await db.pedidoProveedorEstucheItem.findUniqueOrThrow({ where: { id: itemId } })).cantidadRecibida).toBe(80)
    expect(await db.entregaProveedorEstuche.count({ where: { itemId } })).toBe(1)
    expect((await db.pedidoProveedorEstuche.findUniqueOrThrow({ where: { id: created.body.id } })).completadoAt).toBeNull()
  })

  it('no permite registrar una entrega en una línea de otro pedido', async () => {
    const product = await createProduct()
    const first = await createPedido(product.id)
    const second = await createPedido(product.id)
    const result = await request(app).post(`${baseUrl}/${first.body.id}/entregas`).set('Authorization', authorization)
      .send(entregaBody(second.body.items[0].id, 1))
    expect([400, 404, 409]).toContain(result.status)
    expect(await db.entregaProveedorEstuche.count({ where: { itemId: second.body.items[0].id } })).toBe(0)
  })

  it('valida categoría, producto activo, mercado, fechas y cantidades sin crear pedidos', async () => {
    const product = await createProduct()
    const etiqueta = await createProduct('etiqueta')
    const body = pedidoBody(product.id)
    const invalidBodies = [
      { ...body, items: [{ ...body.items[0], cantidad: 0 }] },
      { ...body, items: [{ ...body.items[0], cantidad: 1.5 }] },
      { ...body, items: [{ ...body.items[0], cantidad: 2147483648 }] },
      { ...body, items: [{ ...body.items[0], mercado: 'mexico' }] },
      { ...body, items: [{ ...body.items[0], productoId: etiqueta.id }] },
      { ...body, fechaPedido: '2026-02-30' },
      { ...body, items: [body.items[0], body.items[0]] },
    ]
    for (const invalid of invalidBodies) {
      const response = await request(app).post(baseUrl).set('Authorization', authorization).send(invalid)
      expect([400, 409]).toContain(response.status)
    }
    await db.depositoProducto.update({ where: { id: product.id }, data: { activo: false, estado: 'INACTIVO' } })
    const inactive = await request(app).post(baseUrl).set('Authorization', authorization).send(body)
    expect([400, 409]).toContain(inactive.status)
    expect(await db.pedidoProveedorEstuche.count({ where: { usuarioId: actorId } })).toBe(0)
  })

  it('permite consultar al observador pero impide crear y registrar entregas', async () => {
    const product = await createProduct()
    const created = await createPedido(product.id)
    await request(app).get(baseUrl).set('Authorization', observerAuthorization).expect(200)
    await request(app).post(baseUrl).set('Authorization', observerAuthorization).send(pedidoBody(product.id)).expect(403)
    await request(app).post(`${baseUrl}/${created.body.id}/entregas`).set('Authorization', observerAuthorization)
      .send(entregaBody(created.body.items[0].id, 1)).expect(403)
    await request(app).get(baseUrl).expect(401)
    expect(await db.entregaProveedorEstuche.count({ where: { itemId: created.body.items[0].id } })).toBe(0)
  })
})
