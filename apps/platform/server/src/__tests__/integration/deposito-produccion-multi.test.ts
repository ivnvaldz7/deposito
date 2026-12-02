import crypto from 'node:crypto'
import express from 'express'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { platformDb as db } from '@platform/db'
import type { JwtPayload } from '@platform/core'
import { createDepositoRoutes } from '../../deposito/routes'

const app = express()
app.use(express.json())
app.use((req, _res, next) => {
  const token = req.headers.authorization?.split(' ')[1]
  if (token) {
    try {
      const payload = jwt.verify(token, process.env.PLATFORM_JWT_SECRET || 'test-secret') as JwtPayload
      req.user = payload
      req.depositoUser = { id: payload.sub, email: payload.email ?? '', name: payload.name ?? '', role: payload.apps?.deposito?.rol ?? 'encargado' }
    } catch { /* An invalid token remains unauthenticated. */ }
  }
  next()
})
app.use('/api/deposito', createDepositoRoutes())

describe('Producción multiinsumo — PostgreSQL integration', () => {
  const suffix = crypto.randomUUID()
  let actorId = ''
  let authorization = ''
  let productId = ''
  let frascoId = ''
  let etiquetaId = ''
  let estucheId = ''
  let cajaId = ''
  let boxInventoryId = ''
  let configId = ''
  const orderIds: string[] = []
  const movementKeys: string[] = []

  beforeAll(async () => {
    const rows = await db.$queryRaw<Array<{ database: string }>>`SELECT current_database() AS database`
    if (rows[0]?.database !== 'platform_test_automation') throw new Error(`Test DB insegura: ${rows[0]?.database ?? 'desconocida'}`)
    const actor = await db.user.create({ data: { email: `multi-${suffix}@test.local`, name: 'Multiinsumo test', passwordHash: 'integration-only', role: 'encargado' } })
    actorId = actor.id
    const token = jwt.sign({ sub: actor.id, email: actor.email, name: actor.name, apps: { deposito: { rol: 'encargado', activo: true } } }, process.env.PLATFORM_JWT_SECRET || 'test-secret')
    authorization = `Bearer ${token}`
    const product = await db.producto.create({ data: { nombre: `Producto Multi ${suffix}`, sku: `MULTI-${suffix}`, unidadesPorCaja: 1 } })
    productId = product.id
    const frasco = await db.inventarioFrasco.create({ data: { articulo: `Frasco ${suffix}`, unidadesPorCaja: 10, total: 50, cantidadCajas: 5 } })
    frascoId = frasco.id
    const etiqueta = await db.inventarioEtiqueta.create({ data: { articulo: `Etiqueta ${suffix}`, mercado: 'argentina', cantidad: 5 } })
    etiquetaId = etiqueta.id
    const estuche = await db.inventarioEstuche.create({ data: { articulo: `Estuche ${suffix}`, mercado: 'argentina', cantidad: 50 } })
    estucheId = estuche.id
    const box = await db.cajaEmbalaje.create({ data: { codigo: `BOX-${suffix}`, nombre: `Caja ${suffix}`, productoFinalId: productId, frascosPorCaja: 8, inventario: { create: { cantidad: 2 } } }, include: { inventario: true } })
    cajaId = box.id
    boxInventoryId = box.inventario!.id
    const config = await db.configuracionAcondicionamiento.create({ data: { productoFinalId: productId, nombre: 'Prueba 10 unidades', unidadesPorLote: 10, frascoInventarioId: frascoId, etiquetaInventarioId: etiquetaId, estucheInventarioId: estucheId, cajaId } })
    configId = config.id
  })

  it('permite editar nombres y protege capacidad/producto con configuración asociada', async () => {
    const edit = await request(app).patch(`/api/deposito/produccion-multi/cajas/${cajaId}`).set('Authorization', authorization).send({ nombre: `Caja editada ${suffix}` })
    expect(edit.status).toBe(200)
    expect(edit.body.nombre).toBe(`Caja editada ${suffix}`)
    await request(app).patch(`/api/deposito/produccion-multi/cajas/${cajaId}`).set('Authorization', authorization).send({ frascosPorCaja: 9 }).expect(409)
  })

  afterAll(async () => {
    if (orderIds.length) {
      await db.movimiento.deleteMany({ where: { referenciaId: { in: orderIds } } })
      await db.movimientoCajaEmbalaje.deleteMany({ where: { referenciaId: { in: orderIds } } })
      await db.ordenProduccionMulti.deleteMany({ where: { id: { in: orderIds } } })
    }
    if (movementKeys.length) await db.movimientoCajaEmbalaje.deleteMany({ where: { claveOperacion: { in: movementKeys } } })
    if (configId) await db.configuracionAcondicionamiento.deleteMany({ where: { id: configId } })
    if (cajaId) {
      await db.movimientoCajaEmbalaje.deleteMany({ where: { cajaId } })
      await db.inventarioCajaEmbalaje.deleteMany({ where: { cajaId } })
      await db.cajaEmbalaje.deleteMany({ where: { id: cajaId } })
    }
    if (frascoId) await db.inventarioFrasco.deleteMany({ where: { id: frascoId } })
    if (etiquetaId) await db.inventarioEtiqueta.deleteMany({ where: { id: etiquetaId } })
    if (estucheId) await db.inventarioEstuche.deleteMany({ where: { id: estucheId } })
    if (productId) await db.producto.deleteMany({ where: { id: productId } })
    if (actorId) await db.user.deleteMany({ where: { id: actorId } })
    await db.$disconnect()
  })

  it('calcula ceil para cajas, revierte toda la salida si falta stock y permite reintentar sin duplicar movimientos', async () => {
    const created = await request(app).post('/api/deposito/produccion-multi/ordenes').set('Authorization', authorization).send({ modo: 'POR_LOTE', productoFinalId: productId, configuracionId: configId, cantidadLotes: 1 })
    expect(created.status, JSON.stringify(created.body)).toBe(201)
    const orderId = created.body.id as string
    orderIds.push(orderId)
    expect(created.body.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ tipo: 'frasco', cantidadCalculada: 10 }),
      expect.objectContaining({ tipo: 'etiqueta', cantidadCalculada: 10 }),
      expect.objectContaining({ tipo: 'estuche', cantidadCalculada: 10 }),
      expect.objectContaining({ tipo: 'caja', cantidadCalculada: 2 }),
    ]))

    const failed = await request(app).post(`/api/deposito/produccion-multi/ordenes/${orderId}/confirmar`).set('Authorization', authorization).send({})
    expect(failed.status).toBe(409)
    expect(await db.inventarioFrasco.findUnique({ where: { id: frascoId } })).toMatchObject({ total: 50 })
    expect(await db.inventarioEtiqueta.findUnique({ where: { id: etiquetaId } })).toMatchObject({ cantidad: 5 })
    expect(await db.inventarioEstuche.findUnique({ where: { id: estucheId } })).toMatchObject({ cantidad: 50 })
    expect(await db.inventarioCajaEmbalaje.findUnique({ where: { cajaId } })).toMatchObject({ cantidad: 2 })

    await db.inventarioEtiqueta.update({ where: { id: etiquetaId }, data: { cantidad: 10 } })

    const movementKey = `multi-ingress-${suffix}`
    movementKeys.push(movementKey)
    const movement = { claveOperacion: movementKey, tipo: 'ingreso', cantidad: 1, motivo: 'Completar prueba de lote' }
    const ingress = await request(app).post(`/api/deposito/produccion-multi/cajas/${cajaId}/movimientos`).set('Authorization', authorization).send(movement)
    expect(ingress.status).toBe(201)
    const replay = await request(app).post(`/api/deposito/produccion-multi/cajas/${cajaId}/movimientos`).set('Authorization', authorization).send(movement)
    expect(replay.status).toBe(201)
    expect(await db.inventarioCajaEmbalaje.findUnique({ where: { cajaId } })).toMatchObject({ cantidad: 3 })
    await request(app).post(`/api/deposito/produccion-multi/cajas/${cajaId}/movimientos`).set('Authorization', authorization).send({ claveOperacion: `overdraw-${suffix}`, tipo: 'ajuste', cantidad: 4, motivo: 'Ajuste negativo rechazado' }).expect(409)
    expect(await db.inventarioCajaEmbalaje.findUnique({ where: { cajaId } })).toMatchObject({ cantidad: 3 })

    const confirmed = await request(app).post(`/api/deposito/produccion-multi/ordenes/${orderId}/confirmar`).set('Authorization', authorization).send({})
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200)
    expect(confirmed.body.estado).toBe('confirmada')
    expect(await db.inventarioFrasco.findUnique({ where: { id: frascoId } })).toMatchObject({ total: 40, cantidadCajas: 4, unidadesSueltas: 0 })
    expect(await db.inventarioEtiqueta.findUnique({ where: { id: etiquetaId } })).toMatchObject({ cantidad: 0 })
    expect(await db.inventarioEstuche.findUnique({ where: { id: estucheId } })).toMatchObject({ cantidad: 40 })
    expect(await db.inventarioCajaEmbalaje.findUnique({ where: { cajaId } })).toMatchObject({ cantidad: 1 })

    await request(app).post(`/api/deposito/produccion-multi/ordenes/${orderId}/confirmar`).set('Authorization', authorization).send({}).expect(200)
    expect(await db.movimiento.count({ where: { referenciaId: orderId } })).toBe(3)
    expect(await db.movimientoCajaEmbalaje.count({ where: { referenciaId: orderId } })).toBe(1)
  })

  it('rechaza acceso sin rol de encargado a la gestión del stock de cajas', async () => {
    const token = jwt.sign({ sub: actorId, email: 'solicitante@test.local', apps: { deposito: { rol: 'solicitante', activo: true } } }, process.env.PLATFORM_JWT_SECRET || 'test-secret')
    await request(app).post(`/api/deposito/produccion-multi/cajas/${cajaId}/movimientos`).set('Authorization', `Bearer ${token}`).send({ claveOperacion: `denied-${suffix}`, tipo: 'ingreso', cantidad: 1, motivo: 'Intento no autorizado' }).expect(403)
    await request(app).post('/api/deposito/produccion-multi/ordenes').set('Authorization', `Bearer ${token}`).send({ modo: 'MANUAL', productoFinalId: productId, items: [{ tipo: 'frasco', inventarioId: frascoId, cantidad: 1 }] }).expect(403)
  })

  it('serializa órdenes concurrentes que compiten por el mismo saldo y evita el sobregiro', async () => {
    const movementKey = `race-ingress-${suffix}`
    movementKeys.push(movementKey)
    await request(app).post(`/api/deposito/produccion-multi/cajas/${cajaId}/movimientos`).set('Authorization', authorization).send({ claveOperacion: movementKey, tipo: 'ingreso', cantidad: 1, motivo: 'Preparar carrera de prueba' }).expect(201)
    const makeOrder = async () => {
      const result = await request(app).post('/api/deposito/produccion-multi/ordenes').set('Authorization', authorization).send({ modo: 'MANUAL', productoFinalId: productId, items: [{ tipo: 'frasco', inventarioId: frascoId, cantidad: 30 }, { tipo: 'caja', inventarioId: boxInventoryId, cantidad: 1 }] })
      expect(result.status, JSON.stringify(result.body)).toBe(201)
      orderIds.push(result.body.id as string)
      return result.body.id as string
    }
    const [firstId, secondId] = await Promise.all([makeOrder(), makeOrder()])
    const confirmations = await Promise.all([firstId, secondId].map((id) => request(app).post(`/api/deposito/produccion-multi/ordenes/${id}/confirmar`).set('Authorization', authorization).send({})))
    expect(confirmations.map((response) => response.status).sort(), JSON.stringify(confirmations.map((response) => response.body))).toEqual([200, 409])
    expect(await db.inventarioFrasco.findUnique({ where: { id: frascoId } })).toMatchObject({ total: 10 })
    expect(await db.inventarioCajaEmbalaje.findUnique({ where: { cajaId } })).toMatchObject({ cantidad: 1 })
    expect(await db.movimientoCajaEmbalaje.count({ where: { referenciaId: { in: [firstId, secondId] } } })).toBe(1)
  })

  it('devuelve el movimiento existente al competir dos replays con la misma clave', async () => {
    const operationKey = `same-key-race-${suffix}`
    movementKeys.push(operationKey)
    const body = { claveOperacion: operationKey, tipo: 'ingreso', cantidad: 1, motivo: 'Replay simultáneo' }
    const responses = await Promise.all([1, 2].map(() => request(app).post(`/api/deposito/produccion-multi/cajas/${cajaId}/movimientos`).set('Authorization', authorization).send(body)))
    const retryable = responses.find((response) => response.status === 409 && response.body.code === 'RETRYABLE_CONFLICT')
    const terminal = responses.filter((response) => response.status >= 400 && !(response.status === 409 && response.body.code === 'RETRYABLE_CONFLICT'))
    expect(terminal).toHaveLength(0)
    if (retryable) {
      const replay = await request(app).post(`/api/deposito/produccion-multi/cajas/${cajaId}/movimientos`).set('Authorization', authorization).send(body)
      expect([200, 201]).toContain(replay.status)
    }
    expect(await db.movimientoCajaEmbalaje.count({ where: { claveOperacion: operationKey } })).toBe(1)
  })
})
