import crypto from 'node:crypto'
import express from 'express'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { platformDb as db } from '@platform/db'
import { createDepositoRoutes } from '../../deposito/routes'
import { descontarStockOrden } from '../../deposito/services/orden-stock-service'

vi.mock('../../deposito/services/stock-sheets-projection', () => ({
  syncDepositoStockSheetsAfterCommit: vi.fn().mockResolvedValue(undefined),
}))

const app = express()
app.use(express.json())
app.use('/api/deposito', createDepositoRoutes())
const base = '/api/deposito/zerox/reposiciones'
const productIds: string[] = []
const pedidoIds: string[] = []
const actaItemIds: string[] = []
const actaIds: string[] = []
const actorIds: string[] = []
let actorId = ''
let authorization = ''
let observerAuthorization = ''

async function createActor(role: 'encargado' | 'observador') {
  const platformUserId = crypto.randomUUID()
  const user = await db.user.create({ data: {
    platformUserId, email: `zerox-reposicion-${crypto.randomUUID()}@test.local`,
    name: `ZEROX ${role}`, role, passwordHash: 'integration-only',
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

async function createProduct(kind: 'frasco' | 'tapa') {
  const suffix = crypto.randomUUID()
  const product = await db.depositoProducto.create({ data: {
    nombreBase: kind === 'frasco' ? 'DORADO 50 ML' : 'TAPA REPOSICION TEST',
    nombreCompleto: kind === 'frasco' ? 'DORADO 50 ML' : `TAPA REPOSICION TEST ${suffix}`,
    mercado: kind === 'frasco' ? 'argentina' : null,
    categoria: kind === 'frasco' ? 'frasco' : 'material_empaque',
    activo: true, estado: 'ACTIVO', presentacion: kind === 'frasco' ? 10 : null,
  } })
  productIds.push(product.id)
  return product
}

async function addExternalBalance(productId: string, cantidad: number) {
  const product = await db.depositoProducto.findUniqueOrThrow({ where: { id: productId }, select: { id: true, nombreCompleto: true, categoria: true } })
  await db.zeroxMovimiento.create({ data: {
    claveOperacion: crypto.randomUUID(), productoId: product.id, nombreProducto: product.nombreCompleto,
    categoria: product.categoria === 'frasco' ? 'frasco' : 'tapa', tipo: 'ingreso', cantidad, delta: cantidad, saldoResultante: cantidad,
    fechaMovimiento: new Date('2026-12-01T00:00:00.000Z'), usuarioId: actorId,
  } })
}

function pedidoBody(items: Array<{ productoId: string; cantidad: number }>) {
  return { claveOperacion: crypto.randomUUID(), referencia: 'RZ-TEST-1', fechaPedido: '2026-12-01', observacion: 'Integración ZEROX', items }
}

function eventBody(itemId: string, cantidad: number, extras: Record<string, unknown> = {}) {
  return { claveOperacion: crypto.randomUUID(), itemId, cantidad, fecha: '2026-12-01', ...extras }
}

describe('reposiciones de ZEROX — PostgreSQL', () => {
  beforeAll(async () => {
    const result = await db.$queryRaw<Array<{ database: string }>>`SELECT current_database() AS database`
    if (result[0]?.database !== 'platform_test_automation') throw new Error('Base de pruebas insegura')
    const actor = await createActor('encargado')
    actorId = actor.id
    authorization = actor.authorization
    observerAuthorization = (await createActor('observador')).authorization
  })

  afterEach(async () => {
    if (pedidoIds.length) {
      const events = await db.eventoReposicionZerox.findMany({ where: { item: { pedidoId: { in: pedidoIds } } }, select: { actaItemId: true } })
      actaItemIds.push(...events.flatMap((event) => event.actaItemId ? [event.actaItemId] : []))
      const linkedActaItems = actaItemIds.length ? await db.actaItem.findMany({ where: { id: { in: actaItemIds } }, select: { actaId: true } }) : []
      actaIds.push(...linkedActaItems.map((item) => item.actaId))
      await db.eventoReposicionZerox.deleteMany({ where: { item: { pedidoId: { in: pedidoIds } } } })
      await db.pedidoReposicionZeroxItem.deleteMany({ where: { pedidoId: { in: pedidoIds } } })
      await db.pedidoReposicionZerox.deleteMany({ where: { id: { in: pedidoIds } } })
    }
    if (actaItemIds.length) {
      await db.movimiento.deleteMany({ where: { referenciaId: { in: actaItemIds } } })
      await db.actaItem.deleteMany({ where: { id: { in: actaItemIds } } })
    }
    if (actaIds.length) await db.acta.deleteMany({ where: { id: { in: actaIds } } })
    if (productIds.length) {
      await db.eventoReposicionZerox.deleteMany({ where: { item: { productoId: { in: productIds } } } })
      await db.zeroxMovimiento.deleteMany({ where: { productoId: { in: productIds } } })
      await db.movimiento.deleteMany({ where: { productoId: { in: productIds } } })
      await db.inventarioFrasco.deleteMany({ where: { productoId: { in: productIds } } })
      await db.inventarioMaterialEmpaque.deleteMany({ where: { productoId: { in: productIds } } })
      await db.pedidoReposicionZeroxItem.deleteMany({ where: { productoId: { in: productIds } } })
      await db.depositoProducto.deleteMany({ where: { id: { in: productIds } } })
    }
    pedidoIds.length = 0
    productIds.length = 0
    actaItemIds.length = 0
    actaIds.length = 0
  })

  afterAll(async () => {
    if (actorIds.length) await db.user.deleteMany({ where: { id: { in: actorIds } } })
    await db.$disconnect()
  })

  it('separa solicitud, despacho externo y recepción física; registra recepciones parciales e idempotentes', async () => {
    const frasco = await createProduct('frasco')
    const tapa = await createProduct('tapa')
    await db.inventarioFrasco.create({ data: { productoId: frasco.id, articulo: frasco.nombreCompleto, unidadesPorCaja: 10, cantidadCajas: 0, unidadesSueltas: 7, total: 7 } })
    await db.inventarioMaterialEmpaque.create({ data: { productoId: tapa.id, articulo: tapa.nombreCompleto, cantidad: 5 } })
    await addExternalBalance(frasco.id, 40)
    await addExternalBalance(tapa.id, 12)

    const body = pedidoBody([{ productoId: frasco.id, cantidad: 20 }, { productoId: tapa.id, cantidad: 8 }])
    const created = await request(app).post(base).set('Authorization', authorization).send(body).expect(201)
    pedidoIds.push(created.body.id as string)
    expect(created.body.estado).toBe('solicitada')
    expect((await db.zeroxMovimiento.aggregate({ where: { productoId: frasco.id }, _sum: { delta: true } }))._sum.delta).toBe(40)
    expect((await db.inventarioFrasco.findUniqueOrThrow({ where: { productoId: frasco.id } })).total).toBe(7)
    const replayed = await request(app).post(base).set('Authorization', authorization).send(body).expect(200)
    expect(replayed.body.id).toBe(created.body.id)
    await request(app).post(base).set('Authorization', authorization).send({ ...body, observacion: 'Otra' }).expect(409)

    const frascoItem = created.body.items.find((item: { productoId: string }) => item.productoId === frasco.id) as { id: string }
    const tapaItem = created.body.items.find((item: { productoId: string }) => item.productoId === tapa.id) as { id: string }
    const despacho = eventBody(frascoItem.id, 20)
    const despachoPath = `${base}/${created.body.id}/despachos`
    await request(app).post(despachoPath).set('Authorization', authorization).send(despacho).expect(201)
    const replayDespacho = await request(app).post(despachoPath).set('Authorization', authorization).send(despacho).expect(200)
    expect(replayDespacho.body.cantidadDespachada).toBe(20)
    expect((await db.zeroxMovimiento.aggregate({ where: { productoId: frasco.id }, _sum: { delta: true } }))._sum.delta).toBe(20)
    expect((await db.inventarioFrasco.findUniqueOrThrow({ where: { productoId: frasco.id } })).total).toBe(7)

    const recepcionPath = `${base}/${created.body.id}/recepciones`
    const primeraRecepcion = eventBody(frascoItem.id, 12)
    const first = await request(app).post(recepcionPath).set('Authorization', authorization).send(primeraRecepcion).expect(201)
    const actaItemId = first.body.items.find((item: { id: string }) => item.id === frascoItem.id).eventos.find((event: { tipo: string }) => event.tipo === 'recepcion').actaItem.id as string
    actaItemIds.push(actaItemId)
    expect(first.body.estado).toBe('parcialmente_recibida')
    expect((await db.inventarioFrasco.findUniqueOrThrow({ where: { productoId: frasco.id } })).total).toBe(19)
    const replayRecepcion = await request(app).post(recepcionPath).set('Authorization', authorization).send(primeraRecepcion).expect(200)
    expect(replayRecepcion.body.cantidadRecibida).toBe(12)
    await request(app).post(recepcionPath).set('Authorization', authorization).send(eventBody(frascoItem.id, 9)).expect(409)

    const segundaRecepcion = eventBody(frascoItem.id, 8)
    const completed = await request(app).post(recepcionPath).set('Authorization', authorization).send(segundaRecepcion).expect(201)
    expect(completed.body.items.find((item: { id: string }) => item.id === frascoItem.id)).toMatchObject({ cantidadDespachada: 20, cantidadRecibida: 20, estado: 'recibido' })
    expect(await db.inventarioFrasco.findUniqueOrThrow({ where: { productoId: frasco.id } })).toMatchObject({ cantidadCajas: 2, unidadesSueltas: 7, total: 27 })
    expect(await db.movimiento.count({ where: { productoId: frasco.id, createdBy: actorId, referenciaTipo: 'acta_item' } })).toBe(2)

    const tapaDespacho = eventBody(tapaItem.id, 8)
    await request(app).post(despachoPath).set('Authorization', authorization).send(tapaDespacho).expect(201)
    const tapaRecepcion = eventBody(tapaItem.id, 8, { lote: 'T-2026-12' })
    const tapaResponse = await request(app).post(recepcionPath).set('Authorization', authorization).send(tapaRecepcion).expect(201)
    expect(tapaResponse.body.estado).toBe('recibida')
    expect((await db.inventarioMaterialEmpaque.findUniqueOrThrow({ where: { productoId: tapa.id } })).cantidad).toBe(13)
    expect((await db.zeroxMovimiento.aggregate({ where: { productoId: tapa.id }, _sum: { delta: true } }))._sum.delta).toBe(4)
    expect((await db.zeroxMovimiento.findFirstOrThrow({ where: { productoId: tapa.id, tipo: 'salida' } })).observacion).toContain('reposición')
  })

  it('rechaza productos no habilitados, falta de saldo, recepción no despachada y roles de solo lectura', async () => {
    const frasco = await createProduct('frasco')
    const body = pedidoBody([{ productoId: frasco.id, cantidad: 10 }])
    await request(app).post(base).set('Authorization', observerAuthorization).send(body).expect(403)
    await request(app).post(`${base}/${crypto.randomUUID()}/despachos`).set('Authorization', authorization)
      .send(eventBody(crypto.randomUUID(), 1)).expect(404)
    await db.depositoProducto.update({ where: { id: frasco.id }, data: { activo: false } })
    await request(app).post(base).set('Authorization', authorization).send(body).expect(400)
    await db.depositoProducto.update({ where: { id: frasco.id }, data: { activo: true } })
    const created = await request(app).post(base).set('Authorization', authorization).send(body).expect(201)
    pedidoIds.push(created.body.id as string)
    const itemId = created.body.items[0].id as string
    await request(app).post(`${base}/${created.body.id}/recepciones`).set('Authorization', authorization).send(eventBody(itemId, 1)).expect(409)
    await request(app).post(`${base}/${created.body.id}/despachos`).set('Authorization', authorization).send(eventBody(itemId, 1)).expect(409)
    expect(await db.zeroxMovimiento.count({ where: { productoId: frasco.id } })).toBe(0)
  })

  it('serializa despachos entre reposiciones y cancela solo antes de la salida externa', async () => {
    const frasco = await createProduct('frasco')
    await addExternalBalance(frasco.id, 10)
    const first = await request(app).post(base).set('Authorization', authorization).send(pedidoBody([{ productoId: frasco.id, cantidad: 7 }])).expect(201)
    const second = await request(app).post(base).set('Authorization', authorization).send(pedidoBody([{ productoId: frasco.id, cantidad: 7 }])).expect(201)
    pedidoIds.push(first.body.id as string, second.body.id as string)
    const firstItem = first.body.items[0].id as string
    const secondItem = second.body.items[0].id as string
    const dispatches = await Promise.all([
      request(app).post(`${base}/${first.body.id}/despachos`).set('Authorization', authorization).send(eventBody(firstItem, 7)),
      request(app).post(`${base}/${second.body.id}/despachos`).set('Authorization', authorization).send(eventBody(secondItem, 7)),
    ])
    expect(dispatches.map((response) => response.status).sort()).toEqual([201, 409])
    expect((await db.zeroxMovimiento.aggregate({ where: { productoId: frasco.id }, _sum: { delta: true } }))._sum.delta).toBe(3)
    const unshipped = await request(app).post(base).set('Authorization', authorization).send(pedidoBody([{ productoId: frasco.id, cantidad: 2 }])).expect(201)
    pedidoIds.push(unshipped.body.id as string)
    const cancelBody = { claveOperacion: crypto.randomUUID(), motivo: 'No se necesita el saldo' }
    const cancelled = await request(app).post(`${base}/${unshipped.body.id}/cancelar`).set('Authorization', authorization).send(cancelBody).expect(201)
    expect(cancelled.body.estado).toBe('cancelada')
    const cancelledRetry = await request(app).post(`${base}/${unshipped.body.id}/cancelar`).set('Authorization', authorization).send(cancelBody).expect(200)
    expect(cancelledRetry.body.estado).toBe('cancelada')
    const dispatchedId = dispatches[0]?.status === 201 ? first.body.id : second.body.id
    await request(app).post(`${base}/${dispatchedId}/cancelar`).set('Authorization', authorization)
      .send({ claveOperacion: crypto.randomUUID(), motivo: 'No cancelar' }).expect(409)
  })

  it('aplica el empaque predeterminado de catálogo y revierte una recepción incompleta', async () => {
    const frasco = await createProduct('frasco')
    const tapa = await createProduct('tapa')
    await addExternalBalance(frasco.id, 2)
    await addExternalBalance(tapa.id, 2)
    const frascoPedido = await request(app).post(base).set('Authorization', authorization).send(pedidoBody([{ productoId: frasco.id, cantidad: 2 }])).expect(201)
    const tapaPedido = await request(app).post(base).set('Authorization', authorization).send(pedidoBody([{ productoId: tapa.id, cantidad: 2 }])).expect(201)
    pedidoIds.push(frascoPedido.body.id as string, tapaPedido.body.id as string)
    const frascoItem = frascoPedido.body.items[0].id as string
    const tapaItem = tapaPedido.body.items[0].id as string
    await request(app).post(`${base}/${frascoPedido.body.id}/despachos`).set('Authorization', authorization).send(eventBody(frascoItem, 2)).expect(201)
    await request(app).post(`${base}/${tapaPedido.body.id}/despachos`).set('Authorization', authorization).send(eventBody(tapaItem, 2)).expect(201)
    const actasAntes = await db.acta.count()
    const itemsAntes = await db.actaItem.count()
    await request(app).post(`${base}/${tapaPedido.body.id}/recepciones`).set('Authorization', authorization).send(eventBody(tapaItem, 2)).expect(400)
    expect(await db.acta.count()).toBe(actasAntes)
    expect(await db.actaItem.count()).toBe(itemsAntes)
    expect(await db.inventarioMaterialEmpaque.findUnique({ where: { productoId: tapa.id } })).toBeNull()
    expect(await db.eventoReposicionZerox.count({ where: { itemId: tapaItem, tipo: 'recepcion' } })).toBe(0)
    expect((await db.pedidoReposicionZeroxItem.findUniqueOrThrow({ where: { id: tapaItem } })).cantidadRecibida).toBe(0)
    await request(app).post(`${base}/${frascoPedido.body.id}/recepciones`).set('Authorization', authorization).send(eventBody(frascoItem, 2)).expect(201)
    const inventario = await db.inventarioFrasco.findUniqueOrThrow({ where: { productoId: frasco.id } })
    expect(inventario.unidadesPorCaja).toBe(1)
    expect(inventario.total).toBe(2)
  })

  it('revierte acta, movimiento e inventario si falla la persistencia del evento', async () => {
    const frasco = await createProduct('frasco')
    await db.inventarioFrasco.create({ data: { productoId: frasco.id, articulo: frasco.nombreCompleto, unidadesPorCaja: 10, cantidadCajas: 0, unidadesSueltas: 7, total: 7 } })
    await addExternalBalance(frasco.id, 2)
    const created = await request(app).post(base).set('Authorization', authorization).send(pedidoBody([{ productoId: frasco.id, cantidad: 2 }])).expect(201)
    pedidoIds.push(created.body.id as string)
    const itemId = created.body.items[0].id as string
    await request(app).post(`${base}/${created.body.id}/despachos`).set('Authorization', authorization).send(eventBody(itemId, 2)).expect(201)
    await db.$executeRawUnsafe('CREATE OR REPLACE FUNCTION deposito.test_fail_zerox_event_insert() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION \'injected event persistence failure\'; END $$')
    await db.$executeRawUnsafe('CREATE TRIGGER test_fail_zerox_event_insert BEFORE INSERT ON deposito.eventos_reposicion_zerox FOR EACH ROW WHEN (NEW.tipo = \'recepcion\') EXECUTE FUNCTION deposito.test_fail_zerox_event_insert()')
    const actasAntes = await db.acta.count()
    const actaItemsAntes = await db.actaItem.count({ where: { productoId: frasco.id } })
    const movimientosAntes = await db.movimiento.count({ where: { productoId: frasco.id } })
    try {
      await request(app).post(`${base}/${created.body.id}/recepciones`).set('Authorization', authorization).send(eventBody(itemId, 2)).expect(500)
    } finally {
      await db.$executeRawUnsafe('DROP TRIGGER IF EXISTS test_fail_zerox_event_insert ON deposito.eventos_reposicion_zerox')
      await db.$executeRawUnsafe('DROP FUNCTION IF EXISTS deposito.test_fail_zerox_event_insert()')
    }
    expect(await db.acta.count()).toBe(actasAntes)
    expect(await db.actaItem.count({ where: { productoId: frasco.id } })).toBe(actaItemsAntes)
    expect(await db.movimiento.count({ where: { productoId: frasco.id } })).toBe(movimientosAntes)
    expect((await db.inventarioFrasco.findUniqueOrThrow({ where: { productoId: frasco.id } })).total).toBe(7)
    expect(await db.eventoReposicionZerox.count({ where: { itemId, tipo: 'recepcion' } })).toBe(0)
    expect((await db.pedidoReposicionZeroxItem.findUniqueOrThrow({ where: { id: itemId } })).cantidadRecibida).toBe(0)
  })

  it('serializa la recepción con una orden local que descuenta cajas y unidades sueltas', async () => {
    const frasco = await createProduct('frasco')
    await db.inventarioFrasco.create({ data: { productoId: frasco.id, articulo: frasco.nombreCompleto, unidadesPorCaja: 10, cantidadCajas: 1, unidadesSueltas: 5, total: 15 } })
    await addExternalBalance(frasco.id, 3)
    const created = await request(app).post(base).set('Authorization', authorization).send(pedidoBody([{ productoId: frasco.id, cantidad: 3 }])).expect(201)
    pedidoIds.push(created.body.id as string)
    const itemId = created.body.items[0].id as string
    await request(app).post(`${base}/${created.body.id}/despachos`).set('Authorization', authorization).send(eventBody(itemId, 3)).expect(201)
    let liberarOrden!: () => void
    const ordenActualizada = new Promise<void>((resolve) => { liberarOrden = resolve })
    const operacionOrden = db.$transaction(async (tx) => {
      const resultado = await descontarStockOrden(tx, {
        id: crypto.randomUUID(), productoId: frasco.id, categoria: 'frasco', productoNombre: frasco.nombreCompleto,
        mercado: 'argentina', cantidad: 4,
      }, actorId)
      liberarOrden()
      await new Promise((resolve) => setTimeout(resolve, 100))
      return resultado
    })
    await ordenActualizada
    const recepcion = request(app).post(`${base}/${created.body.id}/recepciones`).set('Authorization', authorization).send(eventBody(itemId, 3)).expect(201)
    await Promise.all([operacionOrden, recepcion])
    const inventario = await db.inventarioFrasco.findUniqueOrThrow({ where: { productoId: frasco.id } })
    expect(inventario.total).toBe(14)
    expect(inventario.cantidadCajas).toBe(1)
    expect(inventario.unidadesSueltas).toBe(4)
    const evento = await db.eventoReposicionZerox.findFirstOrThrow({ where: { itemId, tipo: 'recepcion' }, select: { actaItemId: true } })
    if (evento.actaItemId) {
      const actaItem = await db.actaItem.findUniqueOrThrow({ where: { id: evento.actaItemId }, select: { actaId: true } })
      actaItemIds.push(evento.actaItemId)
      actaIds.push(actaItem.actaId)
    }
  })
})
