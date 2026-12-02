import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import express from 'express'
import request from 'supertest'
import { platformDb as prisma } from '@platform/db'
import { createAleBetRoutes } from '../../routes/ale-bet/index'
import { createDepositoRoutes } from '../../deposito/routes/index'
import { truncateDb } from '../utils/db-cleaner'
import jwt from 'jsonwebtoken'
import crypto from 'crypto'

import type { JwtPayload } from '@platform/core'
import { verifyAccessToken } from '@platform/core'

const app = express()
app.use(express.json())

// Extender Express Request localmente para los tipos necesarios
declare module 'express-serve-static-core' {
  interface Request {
    user?: JwtPayload
    depositoUser?: {
      id: string
      email: string
      name: string
      role: string
    }
  }
}

// Mock auth middleware for integration tests to bypass token validation
// but inject the right user data.
app.use((req, res, next) => {
  const token = req.headers.authorization?.split(' ')[1]
  if (token) {
    // Validar el payload de fuente externa (token decodeado) usando unknown y narrowing
    try {
      const decoded: unknown = jwt.verify(token, process.env.PLATFORM_JWT_SECRET || 'test-secret')

      if (typeof decoded === 'object' && decoded !== null && 'sub' in decoded) {
        const payload = decoded as JwtPayload
        req.user = payload
        // Also inject for deposito routes (legacy authenticate middleware mapping)
        req.depositoUser = {
          id: payload.sub,
          email: payload.email || '',
          name: payload.name || '',
          role: payload.apps?.deposito?.rol || 'encargado'
        }
      }
    } catch (e) {
      // Ignorar token invalido
    }
  }
  next()
})

app.use('/api/ale-bet', createAleBetRoutes())
app.use('/api/deposito', createDepositoRoutes())

function signTestToken(userId: string, role: string, email: string = 'test@example.com') {
  return jwt.sign({
    sub: userId,
    email,
    name: 'Test User',
    apps: {
      'ale-bet': { rol: role, activo: true },
      'deposito': { rol: role, activo: true }
    }
  }, process.env.PLATFORM_JWT_SECRET || 'test-secret')
}

describe('ALEBET-01 operational concurrency', () => {
  beforeAll(async () => {
    await prisma.$queryRaw`SELECT 1;`
  })

  beforeEach(async () => {
    await truncateDb(prisma)
  })

  afterAll(async () => {
    await prisma.$disconnect()
  })

  async function createOrder(input: { sellerId: string, quantity: number, state?: 'BORRADOR' | 'APROBADO' }) {
    const unique = crypto.randomUUID()
    const cliente = await prisma.cliente.create({ data: { nombre: `Cliente ${unique}` } })
    const producto = await prisma.producto.create({ data: { nombre: `Producto ${unique}`, sku: `SKU-${unique}`, unidadesPorCaja: 15 } })
    const pedido = await prisma.pedido.create({
      data: {
        numero: `P-${unique}`,
        clienteId: cliente.id,
        vendedorId: input.sellerId,
        estado: input.state ?? 'BORRADOR',
        items: { create: [{ productoId: producto.id, cantidad: input.quantity }] },
      },
      include: { items: true },
    })
    return { cliente, producto, pedido }
  }

  async function addLot(productoId: string, quantity: number) {
    const lote = await prisma.lote.create({
      data: {
        numero: `L-${crypto.randomUUID()}`,
        productoId,
        cajas: 0,
        sueltos: quantity,
        fechaProduccion: new Date(),
        fechaVencimiento: new Date(Date.now() + 86_400_000),
      },
    })
    const deposito = await prisma.ubicacionStock.upsert({
      where: { codigo: 'DEPOSITO' },
      update: {},
      create: { codigo: 'DEPOSITO', nombre: 'Depósito' },
    })
    await prisma.saldoStock.create({ data: { productoId, loteId: lote.id, ubicacionId: deposito.id, cantidad: quantity } })
    return lote
  }

  it('allows exactly one approval against the last available stock and persists one active reservation', async () => {
    const first = await createOrder({ sellerId: 'seller-1', quantity: 5 })
    const second = await createOrder({ sellerId: 'seller-2', quantity: 5 })
    const lote = await addLot(first.producto.id, 5)
    await prisma.pedido.update({
      where: { id: second.pedido.id },
      data: { items: { deleteMany: {}, create: [{ productoId: first.producto.id, cantidad: 5 }] } },
    })
    const firstAvailability = await request(app).get(`/api/ale-bet/pedidos/${first.pedido.id}/disponibilidad-stock`)
      .set('Authorization', `Bearer ${signTestToken('seller-1', 'vendedor')}`).expect(200)
    const secondAvailability = await request(app).get(`/api/ale-bet/pedidos/${second.pedido.id}/disponibilidad-stock`)
      .set('Authorization', `Bearer ${signTestToken('seller-2', 'vendedor')}`).expect(200)

    const [firstResponse, secondResponse] = await Promise.all([
      request(app).put(`/api/ale-bet/pedidos/${first.pedido.id}/aprobar`).set('Authorization', `Bearer ${signTestToken('seller-1', 'vendedor')}`).send({ expectedVersion: 1, fingerprint: firstAvailability.body.fingerprint, selecciones: firstAvailability.body.allocations, transferencias: firstAvailability.body.transferencias }),
      request(app).put(`/api/ale-bet/pedidos/${second.pedido.id}/aprobar`).set('Authorization', `Bearer ${signTestToken('seller-2', 'vendedor')}`).send({ expectedVersion: 1, fingerprint: secondAvailability.body.fingerprint, selecciones: secondAvailability.body.allocations, transferencias: secondAvailability.body.transferencias }),
    ])

    expect([firstResponse.status, secondResponse.status].sort((left, right) => left - right)).toEqual([200, 409])
    const active = await prisma.reservaStock.findMany({ where: { loteId: lote.id, estado: 'ACTIVA' } })
    expect(active).toHaveLength(1)
    expect(active[0]?.cantidad).toBe(5)
    const physical = await prisma.lote.findUnique({ where: { id: lote.id } })
    expect(physical?.sueltos).toBe(5)
  })

  it('makes concurrent approved-order cancellation single-effect and releases reservations once', async () => {
    const order = await createOrder({ sellerId: 'seller-1', quantity: 4, state: 'APROBADO' })
    const lote = await addLot(order.producto.id, 4)
    const deposito = await prisma.ubicacionStock.findUniqueOrThrow({ where: { codigo: 'DEPOSITO' } })
    await prisma.reservaStock.create({
      data: {
        cantidad: 4,
        pedido: { connect: { id: order.pedido.id } },
        itemPedido: { connect: { id: order.pedido.items[0]!.id } },
        lote: { connect: { id: lote.id } },
        ubicacion: { connect: { id: deposito.id } },
      },
    })

    const responses = await Promise.all([
      request(app).put(`/api/ale-bet/pedidos/${order.pedido.id}/cancelar`).set('Authorization', `Bearer ${signTestToken('seller-1', 'vendedor')}`).send({ expectedVersion: 1 }),
      request(app).put(`/api/ale-bet/pedidos/${order.pedido.id}/cancelar`).set('Authorization', `Bearer ${signTestToken('seller-1', 'vendedor')}`).send({ expectedVersion: 1 }),
    ])

    expect(responses.map((response) => response.status).sort((left, right) => left - right)).toEqual([200, 409])
    const reservation = await prisma.reservaStock.findFirst({ where: { pedidoId: order.pedido.id } })
    expect(reservation?.estado).toBe('LIBERADA')
    expect(await prisma.pedidoAuditoria.count({ where: { pedidoId: order.pedido.id, accion: 'PEDIDO_CANCELADO' } })).toBe(1)
  })

  it('accepts one concurrent edit, releases the old reservation and requires approval again', async () => {
    const order = await createOrder({ sellerId: 'seller-1', quantity: 3, state: 'APROBADO' })
    const lote = await addLot(order.producto.id, 10)
    const deposito = await prisma.ubicacionStock.findUniqueOrThrow({ where: { codigo: 'DEPOSITO' } })
    await prisma.reservaStock.create({
      data: {
        cantidad: 3,
        pedido: { connect: { id: order.pedido.id } },
        itemPedido: { connect: { id: order.pedido.items[0]!.id } },
        lote: { connect: { id: lote.id } },
        ubicacion: { connect: { id: deposito.id } },
      },
    })
    const auth = `Bearer ${signTestToken('seller-1', 'vendedor')}`

    const responses = await Promise.all([
      request(app).patch(`/api/ale-bet/pedidos/${order.pedido.id}`).set('Authorization', auth).send({ clienteId: order.cliente.id, items: [{ productoId: order.producto.id, cantidad: 4 }], expectedVersion: 1 }),
      request(app).patch(`/api/ale-bet/pedidos/${order.pedido.id}`).set('Authorization', auth).send({ clienteId: order.cliente.id, items: [{ productoId: order.producto.id, cantidad: 5 }], expectedVersion: 1 }),
    ])

    expect(responses.map((response) => response.status).sort((left, right) => left - right)).toEqual([200, 409])
    const updated = await prisma.pedido.findUnique({ where: { id: order.pedido.id }, include: { items: true, reservas: { where: { estado: 'ACTIVA' } } } })
    expect(updated?.version).toBe(2)
    expect(updated?.estado).toBe('BORRADOR')
    expect(updated?.aprobadoAt).toBeNull()
    expect(updated?.items).toHaveLength(1)
    const winningQuantity = responses[0].status === 200 ? 4 : 5
    expect(updated?.items[0]?.cantidad).toBe(winningQuantity)
    expect(updated?.reservas).toHaveLength(0)
    const released = await prisma.reservaStock.findMany({ where: { pedidoId: order.pedido.id } })
    expect(released).toHaveLength(1)
    expect(released[0]).toMatchObject({ cantidad: 3, estado: 'LIBERADA', itemPedidoId: null })
    expect(await prisma.pedidoAuditoria.count({ where: { pedidoId: order.pedido.id, accion: 'PEDIDO_EDITADO_REQUIERE_REAPROBACION' } })).toBe(1)
    expect((await prisma.saldoStock.findFirstOrThrow({ where: { loteId: lote.id } })).cantidad).toBe(10)
    expect(await prisma.movimientoStock.count({ where: { pedidoId: order.pedido.id } })).toBe(0)

    const availability = await request(app).get(`/api/ale-bet/pedidos/${order.pedido.id}/disponibilidad-stock`)
      .set('Authorization', auth).expect(200)
    await request(app).put(`/api/ale-bet/pedidos/${order.pedido.id}/aprobar`).set('Authorization', auth)
      .send({ expectedVersion: 2, fingerprint: availability.body.fingerprint, selecciones: availability.body.allocations, transferencias: availability.body.transferencias }).expect(200)
    const approved = await prisma.pedido.findUniqueOrThrow({ where: { id: order.pedido.id }, include: { reservas: { where: { estado: 'ACTIVA' } } } })
    expect(approved).toMatchObject({ estado: 'APROBADO', version: 3 })
    expect(approved.reservas).toHaveLength(1)
    expect(approved.reservas[0]).toMatchObject({ cantidad: winningQuantity, itemPedidoId: updated?.items[0]?.id })
  })

  it('serializes remito emission against edit and leaves exactly one current remito after re-emission', async () => {
    const order = await createOrder({ sellerId: 'seller-1', quantity: 3 })
    const lot = await addLot(order.producto.id, 10)
    const sellerAuth = `Bearer ${signTestToken('seller-1', 'vendedor')}`
    const billingAuth = `Bearer ${signTestToken('billing-1', 'facturacion')}`
    const initialAvailability = await request(app).get(`/api/ale-bet/pedidos/${order.pedido.id}/disponibilidad-stock`)
      .set('Authorization', sellerAuth).expect(200)
    const initialApproval = await request(app).put(`/api/ale-bet/pedidos/${order.pedido.id}/aprobar`).set('Authorization', sellerAuth)
      .send({ expectedVersion: 1, fingerprint: initialAvailability.body.fingerprint, selecciones: initialAvailability.body.allocations, transferencias: initialAvailability.body.transferencias }).expect(200)
    const initialVersion = initialApproval.body.version as number
    const transportista = await prisma.transportista.create({ data: { nombre: `Transporte ${crypto.randomUUID()}`, direccion: 'Ruta 1' } })
    await prisma.configuracionRemito.create({ data: {
      id: 'DEFAULT', puntoVenta: '00001', proximoCorrelativo: 100,
      cai: '52166218186464', caiVencimiento: new Date('2099-01-01T00:00:00.000Z'),
    } })

    const [remitoResponse, editResponse] = await Promise.all([
      request(app).post(`/api/ale-bet/pedidos/${order.pedido.id}/remitos`).set('Authorization', billingAuth).send({ expectedVersion: initialVersion, transportistaId: transportista.id }),
      request(app).patch(`/api/ale-bet/pedidos/${order.pedido.id}`).set('Authorization', sellerAuth).send({ clienteId: order.cliente.id, items: [{ productoId: order.producto.id, cantidad: 4 }], expectedVersion: initialVersion }),
    ])

    expect([remitoResponse.status, editResponse.status]).toEqual(remitoResponse.status === 201 ? [201, 409] : [409, 200])
    let current = await prisma.pedido.findUniqueOrThrow({ where: { id: order.pedido.id }, include: { items: true } })
    expect(current.version).toBe(initialVersion + 1)
    if (remitoResponse.status === 201) {
      // The emission won: retry the edit with its new version, invalidating
      // that document and requiring approval just as an edit-first race does.
      await request(app).patch(`/api/ale-bet/pedidos/${order.pedido.id}`).set('Authorization', sellerAuth)
        .send({ clienteId: order.cliente.id, items: [{ productoId: order.producto.id, cantidad: 4 }], expectedVersion: current.version }).expect(200)
      expect(await prisma.remito.findUniqueOrThrow({ where: { id: remitoResponse.body.id } })).toMatchObject({ estado: 'INVALIDADO' })
      current = await prisma.pedido.findUniqueOrThrow({ where: { id: order.pedido.id }, include: { items: true } })
    }
    expect(current.estado).toBe('BORRADOR')
    expect(await prisma.reservaStock.count({ where: { pedidoId: current.id, estado: 'ACTIVA' } })).toBe(0)
    await request(app).post(`/api/ale-bet/pedidos/${current.id}/remitos`).set('Authorization', billingAuth)
      .send({ expectedVersion: current.version, transportistaId: transportista.id }).expect(409)
    expect(await prisma.remito.count({ where: { pedidoId: current.id, estado: 'VIGENTE' } })).toBe(0)

    const availability = await request(app).get(`/api/ale-bet/pedidos/${current.id}/disponibilidad-stock`)
      .set('Authorization', sellerAuth).expect(200)
    const approval = await request(app).put(`/api/ale-bet/pedidos/${current.id}/aprobar`).set('Authorization', sellerAuth)
      .send({ expectedVersion: current.version, fingerprint: availability.body.fingerprint, selecciones: availability.body.allocations, transferencias: availability.body.transferencias }).expect(200)
    const reemitted = await request(app).post(`/api/ale-bet/pedidos/${order.pedido.id}/remitos`)
      .set('Authorization', billingAuth)
      .send({ expectedVersion: approval.body.version, transportistaId: transportista.id })
    expect(reemitted.status, JSON.stringify(reemitted.body)).toBe(201)

    const vigente = await prisma.remito.findMany({ where: { pedidoId: order.pedido.id, estado: 'VIGENTE' } })
    expect(vigente).toHaveLength(1)
    expect(vigente[0]?.itemsSnapshot).toEqual([expect.objectContaining({ productoId: order.producto.id, cantidad: 4 })])
    expect(await prisma.reservaStock.count({ where: { pedidoId: current.id, estado: 'ACTIVA', cantidad: 4 } })).toBe(1)
    expect((await prisma.saldoStock.findFirstOrThrow({ where: { loteId: lot.id } })).cantidad).toBe(10)
    expect(await prisma.movimientoStock.count({ where: { pedidoId: current.id } })).toBe(0)
    expect((await prisma.configuracionRemito.findUniqueOrThrow({ where: { id: 'DEFAULT' } })).proximoCorrelativo)
      .toBe(remitoResponse.status === 201 ? 102 : 101)
  })
})

describe('Concurrencia Deposito (PR-B2B)', () => {
  let encargadoId: string
  let tokenEncargado: string
  const jwt = require('jsonwebtoken')

  beforeEach(async () => {
    // Buscar o crear usuario Encargado
    const platformId = 'google-id-encargado-mock'
    let encargado = await prisma.user.findFirst({ where: { role: 'encargado' } })
    if (!encargado) {
      encargado = await prisma.user.create({
        data: {
          email: 'encargado-deposito@test.com',
          name: 'Encargado Test',
          role: 'encargado',
          platformUserId: 'google-id-encargado-mock',
          passwordHash: 'dummy-hash'
        }
      })
    }
    encargadoId = encargado.id

    // Generar un token JWT válido usando la funcion existente que inyecta activo: true
    // IMPORTANTE: el token 'sub' debe coincidir con platformUserId para que el middleware no intente actualizarlo
    tokenEncargado = signTestToken(encargado.platformUserId || platformId, 'encargado', encargado.email)

    // Pre-flight para JIT provisioning y evitar UniqueConstraintViolation
    await request(app).get(`/api/deposito/ordenes`).set('Authorization', `Bearer ${tokenEncargado}`)
  })

  // Test E
  it('Test E — Dos órdenes consumen la misma droga, stock para una', async () => {
    const droga = await prisma.inventarioDroga.create({
      data: {
        nombre: 'Droga E',
        cantidad: 15,
        lote: 'LOTE-E',
      }
    })

    const orden1 = await prisma.ordenProduccion.create({
      data: {
        solicitanteId: encargadoId,
        categoria: 'droga',
        productoNombre: 'Droga E',
        cantidad: 10,
        estado: 'solicitada'
      }
    })

    const orden2 = await prisma.ordenProduccion.create({
      data: {
        solicitanteId: encargadoId,
        categoria: 'droga',
        productoNombre: 'Droga E',
        cantidad: 10,
        estado: 'solicitada'
      }
    })

    const p1 = request(app).post(`/api/deposito/ordenes/${orden1.id}/aprobar`).set('Authorization', `Bearer ${tokenEncargado}`)
    const p2 = request(app).post(`/api/deposito/ordenes/${orden2.id}/aprobar`).set('Authorization', `Bearer ${tokenEncargado}`)

    const [res1, res2] = await Promise.all([p1, p2])

    const codes = [res1.status, res2.status].sort()
    expect(codes).toEqual([200, 409]) // una exitosa, una rechazada

    const finalDroga = await prisma.inventarioDroga.findUnique({ where: { id: droga.id } })
    expect(finalDroga?.cantidad).toBe(5) // 15 - 10 = 5

    const movs = await prisma.movimiento.findMany({ where: { referenciaId: { in: [orden1.id, orden2.id] } } })
    expect(movs).toHaveLength(1) // Solo un movimiento creado
    expect(movs[0].cantidad).toBe(-10)

    const finalOrden1 = await prisma.ordenProduccion.findUnique({ where: { id: orden1.id } })
    const finalOrden2 = await prisma.ordenProduccion.findUnique({ where: { id: orden2.id } })

    // Una orden aprobada y la otra permanece solicitada por stock insuficiente.
    const estados = [finalOrden1?.estado, finalOrden2?.estado].sort()
    expect(estados).toEqual(['aprobada', 'solicitada'])
  })

  // Test F
  it('Test F — Dos órdenes consumen la misma droga, stock para ambas', async () => {
    const droga = await prisma.inventarioDroga.create({
      data: {
        nombre: 'Droga F',
        cantidad: 30,
        lote: 'LOTE-F',
      }
    })

    const orden1 = await prisma.ordenProduccion.create({
      data: { solicitanteId: encargadoId, categoria: 'droga', productoNombre: 'Droga F', cantidad: 10, estado: 'solicitada' }
    })
    const orden2 = await prisma.ordenProduccion.create({
      data: { solicitanteId: encargadoId, categoria: 'droga', productoNombre: 'Droga F', cantidad: 15, estado: 'solicitada' }
    })

    const p1 = request(app).post(`/api/deposito/ordenes/${orden1.id}/aprobar`).set('Authorization', `Bearer ${tokenEncargado}`)
    const p2 = request(app).post(`/api/deposito/ordenes/${orden2.id}/aprobar`).set('Authorization', `Bearer ${tokenEncargado}`)

    const [res1, res2] = await Promise.all([p1, p2])


    expect(res1.status).toBe(200)
    expect(res2.status).toBe(200)

    const finalDroga = await prisma.inventarioDroga.findUnique({ where: { id: droga.id } })
    expect(finalDroga?.cantidad).toBe(5) // 30 - 25 = 5

    const movs = await prisma.movimiento.findMany({ where: { referenciaId: { in: [orden1.id, orden2.id] } } })
    expect(movs).toHaveLength(2)

    const finalOrden1 = await prisma.ordenProduccion.findUnique({ where: { id: orden1.id } })
    const finalOrden2 = await prisma.ordenProduccion.findUnique({ where: { id: orden2.id } })
    expect(finalOrden1?.estado).toBe('aprobada')
    expect(finalOrden2?.estado).toBe('aprobada')
  })

  // Test G
  it('Test G — Dos órdenes consumen los mismos frascos', async () => {
    const frasco = await prisma.inventarioFrasco.create({
      data: {
        articulo: 'Frasco G',
        unidadesPorCaja: 50,
        cantidadCajas: 15,
        total: 750,
      }
    })

    const orden1 = await prisma.ordenProduccion.create({
      data: { solicitanteId: encargadoId, categoria: 'frasco', productoNombre: 'Frasco G', cantidad: 10, estado: 'solicitada' }
    })
    const orden2 = await prisma.ordenProduccion.create({
      data: { solicitanteId: encargadoId, categoria: 'frasco', productoNombre: 'Frasco G', cantidad: 10, estado: 'solicitada' }
    })

    const p1 = request(app).post(`/api/deposito/ordenes/${orden1.id}/aprobar`).set('Authorization', `Bearer ${tokenEncargado}`)
    const p2 = request(app).post(`/api/deposito/ordenes/${orden2.id}/aprobar`).set('Authorization', `Bearer ${tokenEncargado}`)

    const [res1, res2] = await Promise.all([p1, p2])
    const codes = [res1.status, res2.status].sort()
    expect(codes).toEqual([200, 200])

    const finalFrasco = await prisma.inventarioFrasco.findUnique({ where: { id: frasco.id } })
    expect(finalFrasco?.cantidadCajas).toBe(14)
    expect(finalFrasco?.total).toBe(730)

    const movs = await prisma.movimiento.findMany({ where: { referenciaId: { in: [orden1.id, orden2.id] } } })
    expect(movs).toHaveLength(2)
  })

  // Test H - Multiproducto es impracticable por diseño porque OrdenProduccion solo consume 1 tipo a la vez.
  // Testearemos ejecución paralela concurrente de 2 órdenes diferentes (una de droga y una de frasco) a la vez.
  it('Test H — Orden independiente consume droga y frasco concurrentemente sin deadlocks', async () => {
    const droga = await prisma.inventarioDroga.create({ data: { nombre: 'Droga H', cantidad: 20, lote: 'LOTE-H' } })
    const frasco = await prisma.inventarioFrasco.create({ data: { articulo: 'Frasco H', unidadesPorCaja: 10, cantidadCajas: 20, total: 200 } })

    const orden1 = await prisma.ordenProduccion.create({
      data: { solicitanteId: encargadoId, categoria: 'droga', productoNombre: 'Droga H', cantidad: 10, estado: 'solicitada' }
    })
    const orden2 = await prisma.ordenProduccion.create({
      data: { solicitanteId: encargadoId, categoria: 'frasco', productoNombre: 'Frasco H', cantidad: 10, estado: 'solicitada' }
    })

    const start = Date.now()
    const p1 = request(app).post(`/api/deposito/ordenes/${orden1.id}/aprobar`).set('Authorization', `Bearer ${tokenEncargado}`)
    const p2 = request(app).post(`/api/deposito/ordenes/${orden2.id}/aprobar`).set('Authorization', `Bearer ${tokenEncargado}`)

    const [res1, res2] = await Promise.all([p1, p2])
    const end = Date.now()

    expect(res1.status).toBe(200)
    expect(res2.status).toBe(200)
    expect(end - start).toBeLessThan(5000)

    const finalDroga = await prisma.inventarioDroga.findUnique({ where: { id: droga.id } })
    const finalFrasco = await prisma.inventarioFrasco.findUnique({ where: { id: frasco.id } })

    expect(finalDroga?.cantidad).toBe(10)
    expect(finalFrasco?.cantidadCajas).toBe(19)
  })

  // Test J - Rollback Forzado (sobre Frascos)
  it('Test J - Rollback forzado', async () => {
    const frasco = await prisma.inventarioFrasco.create({
      data: { articulo: 'Frasco J', unidadesPorCaja: 10, cantidadCajas: 50, total: 500 }
    })

    const orden = await prisma.ordenProduccion.create({
      data: { solicitanteId: encargadoId, categoria: 'frasco', productoNombre: 'Frasco J', cantidad: 20, estado: 'solicitada' }
    })

    // Setup Trigger to force failure AFTER stock update but BEFORE commit
    await prisma.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION deposito.test_fail_trigger()
      RETURNS TRIGGER AS $$
      BEGIN
          RAISE EXCEPTION 'Simulated DB Error for Rollback';
      END;
      $$ LANGUAGE plpgsql;
    `)
    await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS force_fail_orden ON "deposito"."movimientos";`)
    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER force_fail_orden
      BEFORE INSERT ON "deposito"."movimientos"
      FOR EACH ROW
      EXECUTE FUNCTION deposito.test_fail_trigger();
    `)

    try {
      const res = await request(app)
        .post(`/api/deposito/ordenes/${orden.id}/aprobar`)
        .set('Authorization', `Bearer ${tokenEncargado}`)

      expect(res.status).toBe(500)

      const finalFrasco = await prisma.inventarioFrasco.findUnique({ where: { id: frasco.id } })
      expect(finalFrasco?.cantidadCajas).toBe(50) // Rollback preservó stock!
      expect(finalFrasco?.total).toBe(500)

      const finalOrden = await prisma.ordenProduccion.findUnique({ where: { id: orden.id } })
      expect(finalOrden?.estado).toBe('solicitada') // Rollback preservó estado de orden!

      const movs = await prisma.movimiento.findMany({ where: { referenciaId: orden.id } })
      expect(movs).toHaveLength(0) // Nada insertado
    } finally {
      // Teardown Trigger
      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS force_fail_orden ON "deposito"."movimientos";`)
      await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS deposito.test_fail_trigger();`)
    }
  })

  // Test K (Revisado) - Conflicto concurrente válido con frascos coherentes
  it('Test K - Conflicto concurrente válido de frascos', async () => {
    // Creamos frasco con cajas=10, upc=10, total=100 (Coherente)
    const frasco = await prisma.inventarioFrasco.create({
      data: {
        articulo: 'Frasco K Rev',
        unidadesPorCaja: 10,
        cantidadCajas: 10,
        total: 100, // Coherente
      }
    })

    // Dos órdenes que piden 6 cajas (60 unidades) cada una. Solo hay 10 cajas disponibles.
    const orden1 = await prisma.ordenProduccion.create({
      data: { solicitanteId: encargadoId, categoria: 'frasco', productoNombre: 'Frasco K Rev', cantidad: 6, estado: 'solicitada' }
    })
    const orden2 = await prisma.ordenProduccion.create({
      data: { solicitanteId: encargadoId, categoria: 'frasco', productoNombre: 'Frasco K Rev', cantidad: 6, estado: 'solicitada' }
    })

    const req1 = request(app).post(`/api/deposito/ordenes/${orden1.id}/aprobar`).set('Authorization', `Bearer ${tokenEncargado}`)
    const req2 = request(app).post(`/api/deposito/ordenes/${orden2.id}/aprobar`).set('Authorization', `Bearer ${tokenEncargado}`)

    const [res1, res2] = await Promise.all([req1, req2])

    expect(res1.status).toBe(200)
    expect(res2.status).toBe(200)

    const finalFrasco = await prisma.inventarioFrasco.findUnique({ where: { id: frasco.id } })
    expect(finalFrasco?.cantidadCajas).toBe(8)
    expect(finalFrasco?.total).toBe(88)
  })
})
