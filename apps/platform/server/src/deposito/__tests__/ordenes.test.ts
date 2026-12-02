import request from 'supertest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestApp } from './helpers/create-test-app'

vi.mock('@platform/db', () => ({
  Prisma: { sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({ text: strings.join('?'), values }) },
  Mercado: {
    argentina: 'argentina',
    colombia: 'colombia',
    mexico: 'mexico',
    ecuador: 'ecuador',
    bolivia: 'bolivia',
    paraguay: 'paraguay',
    no_exportable: 'no_exportable',
  },
  default: {},
}))

type Mercado = 'argentina' | 'colombia' | 'mexico' | 'ecuador' | 'bolivia' | 'paraguay' | 'no_exportable'
type EstadoOrden = 'solicitada' | 'aprobada' | 'ejecutada' | 'completada' | 'rechazada'

const mocks = vi.hoisted(() => {
  let idCounter = 1

  const state = {
    catalogCategory: 'estuche' as 'estuche' | 'droga' | 'frasco' | 'etiqueta',
    ordenes: [] as Array<{
      id: string
      solicitanteId: string
      aprobadoPor: string | null
      productoId: string | null
      grupoId?: string | null
      categoria: 'estuche' | 'droga' | 'frasco' | 'etiqueta'
      productoNombre: string
      mercado: Mercado | null
      cantidad: number
      cantidadEntregada?: number
      urgencia: 'normal' | 'urgente'
      estado: EstadoOrden
      motivoRechazo: string | null
      motivoAjuste?: string | null
      ajustadoPor?: string | null
      ajustadoAt?: Date | null
      createdAt: Date
      updatedAt: Date
    }>,
    inventarioEstuches: [] as Array<{ id: string; productoId: string | null; articulo: string; mercado: Mercado; cantidad: number }>,
    inventarioEtiquetas: [] as Array<{ id: string; productoId: string | null; articulo: string; mercado: Mercado; cantidad: number }>,
    inventarioFrascos: [] as Array<{ id: string; productoId: string | null; articulo: string; unidadesPorCaja: number; cantidadCajas: number; total: number }>,
    inventarioMateriales: [] as Array<{ id: string; productoId: string | null; articulo: string; cantidad: number }>,
    inventarioDrogas: [] as Array<{ id: string; productoId: string | null; nombre: string; lote: string | null; cantidad: number; vencimiento?: Date | null }>,
    productos: [] as Array<{ id: string; nombreCompleto: string; categoria: 'estuche' | 'droga' | 'frasco' | 'etiqueta' | 'material_empaque'; activo: boolean }>,
    zerox: [] as Array<{ productoId: string; delta: number }>,
    pedidosEsteban: [] as Array<{ productoId: string; mercado: Mercado; cantidad: number; cantidadRecibida: number }>,
    movimientos: [] as Array<Record<string, unknown>>,
  }

  const nextId = (prefix: string) => `${prefix}-${idCounter++}`
  const prisma: Record<string, any> = {}

  const includeOrden = (orden: (typeof state.ordenes)[number]) => ({
    ...orden,
    solicitante: { id: orden.solicitanteId, name: `Solicitante ${orden.solicitanteId}`, role: 'solicitante' },
    aprobador: orden.aprobadoPor ? { id: orden.aprobadoPor, name: 'Encargado' } : null,
  })

  prisma.ordenProduccion = {
    create: vi.fn(async ({ data, include }: any) => {
      const orden = {
        id: nextId('orden'),
        solicitanteId: data.solicitanteId,
        aprobadoPor: null,
        productoId: data.productoId ?? null,
        grupoId: data.grupoId ?? null,
        categoria: data.categoria,
        productoNombre: data.productoNombre,
        mercado: data.mercado ?? null,
        cantidad: data.cantidad,
        cantidadEntregada: 0,
        urgencia: data.urgencia,
        estado: 'solicitada' as EstadoOrden,
        motivoRechazo: null,
        motivoAjuste: null,
        ajustadoPor: null,
        ajustadoAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      }
      state.ordenes.push(orden)
      return include ? includeOrden(orden) : orden
    }),
    findUnique: vi.fn(async ({ where, include }: any) => {
      const orden = state.ordenes.find((row) => row.id === where.id) ?? null
      if (!orden) return null
      return include ? includeOrden(orden) : orden
    }),
    findUniqueOrThrow: vi.fn(async ({ where, include }: any) => {
      const orden = state.ordenes.find((row) => row.id === where.id)
      if (!orden) throw new Error('Orden no encontrada')
      return include ? includeOrden(orden) : orden
    }),
    findMany: vi.fn(async ({ where, include }: any) => {
      const filtered = state.ordenes.filter((orden) => {
        const clauses = where?.AND ?? [where ?? {}]
        for (const clause of clauses) {
          if (clause.solicitanteId && orden.solicitanteId !== clause.solicitanteId) return false
          if (clause.grupoId && orden.grupoId !== clause.grupoId) return false
          if (typeof clause.estado === 'string' && orden.estado !== clause.estado) return false
          if (clause.estado?.in && !clause.estado.in.includes(orden.estado)) return false
          if (clause.updatedAt?.lt && !(orden.updatedAt < clause.updatedAt.lt)) return false
          if (clause.NOT?.AND) {
            const isOldTerminal = clause.NOT.AND.every((condition: any) => {
              if (condition.estado?.in) return condition.estado.in.includes(orden.estado)
              if (condition.updatedAt?.lt) return orden.updatedAt < condition.updatedAt.lt
              return false
            })
            if (isOldTerminal) return false
          }
        }
        return true
      })
      return include ? filtered.map(includeOrden) : filtered
    }),
    update: vi.fn(async ({ where, data, include }: any) => {
      const orden = state.ordenes.find((row) => row.id === where.id)
      if (!orden) throw new Error('Orden no encontrada')
      Object.assign(orden, data, { updatedAt: new Date() })
      return include ? includeOrden(orden) : orden
    }),
    updateMany: vi.fn(async ({ where, data }: any) => {
      let count = 0
      for (const orden of state.ordenes) {
        if (where.id && orden.id !== where.id) continue
        if (where.estado && orden.estado !== where.estado) continue
        Object.assign(orden, data, { updatedAt: new Date() })
        count++
      }
      return { count }
    }),
    delete: vi.fn(async ({ where }: any) => {
      const index = state.ordenes.findIndex((orden) => orden.id === where.id)
      if (index < 0) throw new Error('Orden no encontrada')
      return state.ordenes.splice(index, 1)[0]
    }),
  }

  prisma.inventarioEstuche = {
    findFirst: vi.fn(async ({ where }: any) =>
      state.inventarioEstuches.find((row) =>
        (where.productoId == null || row.productoId === where.productoId) &&
        row.mercado === where.mercado
      ) ?? null),
    findMany: vi.fn(async ({ where }: { where: { mercado?: Mercado; productoId?: { in?: Array<string | null> } } }) =>
      state.inventarioEstuches.filter((row) => (!where.mercado || row.mercado === where.mercado) && (!where.productoId?.in || where.productoId.in.includes(row.productoId)))),
    findUnique: vi.fn(async ({ where }: any) =>
      state.inventarioEstuches.find((row) =>
        row.articulo === where.articulo_mercado.articulo && row.mercado === where.articulo_mercado.mercado
      ) ?? null),
    updateMany: vi.fn(async ({ where, data }: any) => {
      let count = 0
      for (const row of state.inventarioEstuches) {
        if (row.id === where.id) {
          if (where.cantidad?.gte !== undefined && row.cantidad < where.cantidad.gte) continue
          if (data.cantidad?.decrement) row.cantidad -= data.cantidad.decrement
          count++
        }
      }
      return { count }
    }),
    update: vi.fn(async ({ where, data }: any) => {
      const row = state.inventarioEstuches.find((item) => item.id === where.id)
      if (!row) throw new Error('Inventario no encontrado')
      row.cantidad += data.cantidad.increment
      return row
    }),
  }

  prisma.inventarioDroga = {
    findFirst: vi.fn(async ({ where }: any) => state.inventarioDrogas.find((row) => row.productoId === where.productoId && row.lote === where.lote) ?? null),
    findMany: vi.fn(async () => []),
    aggregate: vi.fn(async () => ({ _sum: { cantidad: 0 } })),
    groupBy: vi.fn(async () => [...new Set(state.inventarioDrogas.map((row) => row.productoId))].map((productoId) => ({ productoId, _sum: { cantidad: state.inventarioDrogas.filter((row) => row.productoId === productoId).reduce((sum, row) => sum + row.cantidad, 0) } }))),
    update: vi.fn(async ({ where, data }: any) => {
      const row = state.inventarioDrogas.find((item) => item.id === where.id)
      if (row) row.cantidad = data.cantidad
      return row
    }),
    delete: vi.fn(async ({ where }: any) => {
      const index = state.inventarioDrogas.findIndex((item) => item.id === where.id)
      if (index < 0) throw new Error('Lote no encontrado')
      return state.inventarioDrogas.splice(index, 1)[0]
    }),
    create: vi.fn(async ({ data }: any) => {
      const row = { id: nextId('droga'), ...data }
      state.inventarioDrogas.push(row)
      return row
    }),
  }

  prisma.inventarioEtiqueta = {
    findFirst: vi.fn(async ({ where }: any) => state.inventarioEtiquetas.find((row) => row.productoId === where.productoId && row.mercado === where.mercado) ?? null),
    findMany: vi.fn(async ({ where }: { where: { mercado?: Mercado; productoId?: { in?: Array<string | null> } } }) => state.inventarioEtiquetas.filter((row) => (!where.mercado || row.mercado === where.mercado) && (!where.productoId?.in || where.productoId.in.includes(row.productoId)))),
    findUnique: vi.fn(async () => null),
    updateMany: vi.fn(async ({ where, data }: any) => {
      const row = state.inventarioEtiquetas.find((item) => item.id === where.id)
      if (!row || row.cantidad < where.cantidad.gte) return { count: 0 }
      row.cantidad -= data.cantidad.decrement
      return { count: 1 }
    }),
    update: vi.fn(async ({ where, data }: any) => {
      const row = state.inventarioEtiquetas.find((item) => item.id === where.id)
      if (!row) throw new Error('Inventario no encontrado')
      row.cantidad += data.cantidad.increment
      return row
    }),
  }

  prisma.inventarioFrasco = {
    findFirst: vi.fn(async ({ where }: any) => state.inventarioFrascos.find((row) => row.productoId === where.productoId) ?? null),
    findMany: vi.fn(async () => state.inventarioFrascos),
    findUnique: vi.fn(async () => null),
    updateMany: vi.fn(async ({ where, data }: any) => {
      const row = state.inventarioFrascos.find((item) => item.id === where.id)
      if (!row || row.total < where.total.gte) return { count: 0 }
      row.total = data.total
      row.cantidadCajas = data.cantidadCajas
      return { count: 1 }
    }),
    update: vi.fn(async ({ where, data }: any) => {
      const row = state.inventarioFrascos.find((item) => item.id === where.id)
      if (!row) throw new Error('Inventario no encontrado')
      row.total = data.total
      row.cantidadCajas = data.cantidadCajas
      return row
    }),
  }

  prisma.inventarioMaterialEmpaque = {
    findFirst: vi.fn(async ({ where }: { where: { productoId: string } }) => state.inventarioMateriales.find((row) => row.productoId === where.productoId) ?? null),
    findMany: vi.fn(async () => state.inventarioMateriales),
    updateMany: vi.fn(async ({ where, data }: { where: { id: string; cantidad: { gte: number } }; data: { cantidad: { decrement: number } } }) => {
      const row = state.inventarioMateriales.find((item) => item.id === where.id)
      if (!row || row.cantidad < where.cantidad.gte) return { count: 0 }
      row.cantidad -= data.cantidad.decrement
      return { count: 1 }
    }),
    update: vi.fn(async ({ where, data }: { where: { id: string }; data: { cantidad: { increment: number } } }) => {
      const row = state.inventarioMateriales.find((item) => item.id === where.id)
      if (!row) throw new Error('Material no encontrado')
      row.cantidad += data.cantidad.increment
      return row
    }),
  }

  prisma.zeroxMovimiento = {
    groupBy: vi.fn(async () => [...new Set(state.zerox.map((row) => row.productoId))].map((productoId) => ({ productoId, _sum: { delta: state.zerox.filter((row) => row.productoId === productoId).reduce((sum, row) => sum + row.delta, 0) } }))),
  }
  prisma.pedidoProveedorEstucheItem = {
    findMany: vi.fn(async () => state.pedidosEsteban),
  }

  prisma.movimiento = {
    create: vi.fn(async ({ data }: any) => {
      state.movimientos.push(data)
      return data
    }),
    findMany: vi.fn(async ({ where }: any) => state.movimientos
      .filter((movement) => movement.referenciaId === where.referenciaId && movement.referenciaTipo === where.referenciaTipo && movement.categoria === where.categoria)
      .map((movement) => ({ ...movement, createdAt: movement.createdAt instanceof Date ? movement.createdAt : new Date() }))),
  }

  prisma.depositoProducto = {
    findUnique: vi.fn(async ({ where }: { where: { id?: string } }) => state.productos.find((row) => row.id === where.id) ?? (where.id ? ({ id: where.id, activo: true, categoria: state.catalogCategory, nombreCompleto: 'AMANTINA 500 ML' }) : null)),
    findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => state.productos.find((row) => row.id === id) ?? ({ id, activo: true, categoria: state.catalogCategory, nombreCompleto: 'AMANTINA 500 ML' }))),
  }

  prisma.$transaction = vi.fn(async (callback: (tx: typeof prisma) => Promise<unknown>) => {
    const before = structuredClone(state)
    try { return await callback(prisma) }
    catch (error) {
      for (const field of ['ordenes', 'inventarioEstuches', 'inventarioEtiquetas', 'inventarioFrascos', 'inventarioMateriales', 'inventarioDrogas', 'movimientos', 'productos', 'zerox'] as const) {
        state[field].splice(0, state[field].length, ...before[field])
      }
      throw error
    }
  })
  prisma.$queryRaw = vi.fn(async (query: { text?: string; values?: unknown[] }) => {
    if (query.text?.includes('inventario_drogas')) return state.inventarioDrogas.filter((row) => row.cantidad > 0).sort((left, right) => Number(left.lote === 'APERTURA-SIN-LOTE') - Number(right.lote === 'APERTURA-SIN-LOTE') || Number(left.vencimiento == null) - Number(right.vencimiento == null) || (left.vencimiento?.getTime() ?? 0) - (right.vencimiento?.getTime() ?? 0) || left.id.localeCompare(right.id))
    if (query.text?.includes('inventario_frascos')) return state.inventarioFrascos.map(({ id, total, unidadesPorCaja }) => ({ id, total, unidadesPorCaja }))
    if (query.text?.includes('inventario_materiales_empaque')) return state.inventarioMateriales.filter((row) => row.productoId === query.values?.[0]).map(({ id, cantidad }) => ({ id, cantidad }))
    return []
  })

  function reset() {
    idCounter = 1
    state.ordenes.length = 0
    state.catalogCategory = 'estuche'
    state.inventarioEstuches.length = 0
    state.inventarioEtiquetas.length = 0
    state.inventarioFrascos.length = 0
    state.inventarioMateriales.length = 0
    state.inventarioDrogas.length = 0
    state.productos.length = 0
    state.zerox.length = 0
    state.pedidosEsteban.length = 0
    state.movimientos.length = 0
    Object.values(prisma).forEach((value) => {
      if (value && typeof value === 'object') {
        Object.values(value).forEach((fn) => {
          if (typeof fn === 'function' && 'mockClear' in fn) {
            ;(fn as { mockClear: () => void }).mockClear()
          }
        })
      }
    })
  }

  return { prisma, state, reset }
})

vi.mock('../lib/prisma', () => ({ prisma: mocks.prisma }))
vi.mock('../middleware/auth', () => ({
  authenticate: (req: any, res: any, next: any) => {
    const role = req.header('x-test-role')
    if (!role) {
      res.status(401).json({ message: 'No autenticado' })
      return
    }
    req.depositoUser = {
      id: req.header('x-test-user-id') ?? 'solicitante-1',
      role,
      name: req.header('x-test-user-name') ?? 'Usuario Test',
    }
    req.user = { sub: req.depositoUser.id, apps: { deposito: { rol: role, activo: true } } }
    next()
  },
}))
vi.mock('../lib/sse-manager', () => ({
  STOCK_BAJO_THRESHOLD: 10,
  STOCK_BAJO_FRASCOS_THRESHOLD: 5,
  sseManager: {
    broadcastGlobal: vi.fn(),
    broadcastToRoles: vi.fn(),
    broadcastToUser: vi.fn(),
  },
}))

import ordenesRouter from '../routes/ordenes'

describe('Órdenes de producción críticas', () => {
  const app = createTestApp('/api/ordenes', ordenesRouter)
  const productId = '00000000-0000-4000-8000-000000000001'

  beforeEach(() => {
    mocks.reset()
  })

  it('crea, aprueba y ejecuta una orden verificando stock y movimiento', async () => {
    mocks.state.inventarioEstuches.push({
      id: 'est-1',
      productoId: productId,
      articulo: 'AMANTINA 500 ML',
      mercado: 'argentina',
      cantidad: 10,
    })

    const created = await request(app)
      .post('/api/ordenes')
      .set('x-test-role', 'solicitante')
      .set('x-test-user-id', 'sol-1')
      .send({
        categoria: 'estuche',
        productoId: productId,
        mercado: 'argentina',
        cantidad: 3,
        urgencia: 'normal',
      })

    expect(created.status).toBe(201)

    const approved = await request(app)
      .post(`/api/ordenes/${created.body.id}/aprobar`)
      .set('x-test-role', 'encargado')
      .set('x-test-user-id', 'enc-1')

    expect(approved.status).toBe(200)

    expect(mocks.state.inventarioEstuches[0]?.cantidad).toBe(7)
    expect(mocks.state.movimientos).toHaveLength(1)
    expect(mocks.state.movimientos[0]?.cantidad).toBe(-3)
    expect(mocks.state.ordenes[0]?.estado).toBe('aprobada')
    const duplicateApproval = await request(app)
      .post(`/api/ordenes/${created.body.id}/aprobar`)
      .set('x-test-role', 'encargado')
      .set('x-test-user-id', 'enc-1')
    expect(duplicateApproval.status).toBe(409)
    expect(mocks.state.inventarioEstuches[0]?.cantidad).toBe(7)
    expect(mocks.state.movimientos).toHaveLength(1)
  })

  it('groups a multiorder and leaves only the line without stock pending', async () => {
    const secondProductId = '00000000-0000-4000-8000-000000000002'
    mocks.state.inventarioEstuches.push({
      id: 'est-1', productoId: productId, articulo: 'AMANTINA 500 ML', mercado: 'argentina', cantidad: 5,
    })

    const created = await request(app)
      .post('/api/ordenes')
      .set('x-test-role', 'solicitante')
      .send({
        items: [
          { categoria: 'estuche', productoId: productId, mercado: 'argentina', cantidad: 3 },
          { categoria: 'estuche', productoId: secondProductId, mercado: 'argentina', cantidad: 2 },
        ],
      })
      .expect(201)

    expect(created.body.grupoId).toEqual(expect.any(String))
    expect(created.body.ordenes).toHaveLength(2)
    expect(created.body.ordenes.every((orden: { grupoId: string }) => orden.grupoId === created.body.grupoId)).toBe(true)

    const [withStock, withoutStock] = created.body.ordenes as Array<{ id: string }>
    await request(app).post(`/api/ordenes/${withStock!.id}/aprobar`).set('x-test-role', 'encargado').expect(200)
    const insufficient = await request(app).post(`/api/ordenes/${withoutStock!.id}/aprobar`).set('x-test-role', 'encargado').expect(200)

    expect(insufficient.body).toMatchObject({ cantidadDescontada: 0, cantidadEntregada: 0, pendiente: 2 })
    expect(mocks.state.ordenes.map((orden) => orden.estado)).toEqual(['aprobada', 'solicitada'])
    expect(mocks.state.inventarioEstuches[0]?.cantidad).toBe(2)
  })

  it('keeps repeated product lines independent so each one is approved and deducted separately', async () => {
    const repeatedProductId = '00000000-0000-4000-8000-000000000001'
    mocks.state.inventarioEstuches.push({
      id: 'est-repetido', productoId: repeatedProductId, articulo: 'AMANTINA 500 ML', mercado: 'argentina', cantidad: 5,
    })

    const created = await request(app)
      .post('/api/ordenes')
      .set('x-test-role', 'solicitante')
      .send({
        items: [
          { categoria: 'estuche', productoId: repeatedProductId, mercado: 'argentina', cantidad: 2 },
          { categoria: 'estuche', productoId: repeatedProductId, mercado: 'argentina', cantidad: 3 },
        ],
      })
      .expect(201)

    const [primera, segunda] = created.body.ordenes as Array<{ id: string; cantidad: number }>
    expect(created.body.ordenes).toHaveLength(2)
    expect([primera?.cantidad, segunda?.cantidad]).toEqual([2, 3])

    await request(app).post(`/api/ordenes/${primera!.id}/aprobar`).set('x-test-role', 'encargado').expect(200)
    expect(mocks.state.inventarioEstuches[0]?.cantidad).toBe(3)

    await request(app).post(`/api/ordenes/${segunda!.id}/aprobar`).set('x-test-role', 'encargado').expect(200)
    expect(mocks.state.inventarioEstuches[0]?.cantidad).toBe(0)
    expect(mocks.state.movimientos.map((movement) => movement.cantidad)).toEqual([-2, -3])
  })

  it('permite al solicitante modificar una solicitud pendiente sin alterar stock', async () => {
    const secondProductId = '00000000-0000-4000-8000-000000000002'
    const created = await request(app)
      .post('/api/ordenes')
      .set('x-test-role', 'solicitante')
      .set('x-test-user-id', 'sol-1')
      .send({ categoria: 'estuche', productoId: productId, mercado: 'argentina', cantidad: 3 })
      .expect(201)

    const agregado = await request(app)
      .post(`/api/ordenes/${created.body.id}/items`)
      .set('x-test-role', 'solicitante')
      .set('x-test-user-id', 'sol-1')
      .send({ items: [{ categoria: 'estuche', productoId: secondProductId, mercado: 'argentina', cantidad: 2 }] })
      .expect(201)

    expect(agregado.body.ordenes).toHaveLength(1)
    expect(agregado.body.ordenes[0].grupoId).toBe(created.body.grupoId)

    const actualizada = await request(app)
      .patch(`/api/ordenes/${created.body.id}`)
      .set('x-test-role', 'solicitante')
      .set('x-test-user-id', 'sol-1')
      .send({ cantidad: 7 })
      .expect(200)
    expect(actualizada.body.cantidad).toBe(7)

    await request(app)
      .delete(`/api/ordenes/${agregado.body.ordenes[0].id}`)
      .set('x-test-role', 'solicitante')
      .set('x-test-user-id', 'sol-1')
      .expect(204)

    expect(mocks.state.ordenes).toHaveLength(1)
    expect(mocks.state.movimientos).toHaveLength(0)

    await request(app)
      .patch(`/api/ordenes/${created.body.id}`)
      .set('x-test-role', 'solicitante')
      .set('x-test-user-id', 'sol-2')
      .send({ cantidad: 8 })
      .expect(403)

    mocks.state.ordenes[0]!.estado = 'aprobada'
    await request(app)
      .patch(`/api/ordenes/${created.body.id}`)
      .set('x-test-role', 'solicitante')
      .set('x-test-user-id', 'sol-1')
      .send({ cantidad: 8 })
      .expect(409)
  })

  it('entrega lo disponible y deja pendiente el saldo cuando falta stock', async () => {
    mocks.state.inventarioEstuches.push({
      id: 'est-1',
      productoId: productId,
      articulo: 'AMANTINA 500 ML',
      mercado: 'argentina',
      cantidad: 2,
    })

    const created = await request(app)
      .post('/api/ordenes')
      .set('x-test-role', 'solicitante')
      .set('x-test-user-id', 'sol-1')
      .send({
        categoria: 'estuche',
        productoId: productId,
        mercado: 'argentina',
        cantidad: 3,
        urgencia: 'normal',
      })

    const insufficientApproval = await request(app)
      .post(`/api/ordenes/${created.body.id}/aprobar`)
      .set('x-test-role', 'encargado')
      .set('x-test-user-id', 'enc-1')
    expect(insufficientApproval.status).toBe(409)
    expect(mocks.state.inventarioEstuches[0]?.cantidad).toBe(2)
    expect(mocks.state.movimientos).toHaveLength(0)
    const confirmado = await request(app)
      .post(`/api/ordenes/${created.body.id}/aprobar`)
      .set('x-test-role', 'encargado')
      .set('x-test-user-id', 'enc-1')
      .send({ cantidadParcialConfirmada: 2 })
      .expect(200)
    expect(confirmado.body).toMatchObject({ cantidadDescontada: 2, cantidadEntregada: 2, pendiente: 1 })
    expect(mocks.state.inventarioEstuches[0]?.cantidad).toBe(0)
    expect(mocks.state.movimientos).toHaveLength(1)
    expect(mocks.state.ordenes[0]?.estado).toBe('solicitada')

  })

  it('entrega una cantidad elegida con stock suficiente y completa el saldo en otra entrega', async () => {
    mocks.state.inventarioEstuches.push({ id: 'parcial', productoId: productId, articulo: 'AMANTINA 500 ML', mercado: 'argentina', cantidad: 30 })
    const created = await request(app).post('/api/ordenes').set('x-test-role', 'solicitante')
      .send({ categoria: 'estuche', productoId: productId, mercado: 'argentina', cantidad: 20 }).expect(201)
    const path = `/api/ordenes/${created.body.id}/aprobar`
    const partial = await request(app).post(path).set('x-test-role', 'encargado').send({ cantidadEntregaSolicitada: 7 }).expect(200)
    expect(partial.body).toMatchObject({ cantidadDescontada: 7, cantidadEntregada: 7, pendiente: 13 })
    expect(mocks.state.ordenes[0]).toMatchObject({ cantidad: 20, estado: 'solicitada' })
    expect(mocks.state.inventarioEstuches[0]?.cantidad).toBe(23)
    await request(app).post(path).set('x-test-role', 'encargado').expect(200)
    expect(mocks.state.ordenes[0]).toMatchObject({ cantidad: 20, cantidadEntregada: 20, estado: 'aprobada' })
    expect(mocks.state.inventarioEstuches[0]?.cantidad).toBe(10)
    expect(mocks.state.movimientos.map((m) => m.cantidad)).toEqual([-7, -13])
  })

  it.each([0, -1, 21, 1.5])('rechaza una entrega inválida %s sin descontar stock', async (cantidadEntregaSolicitada) => {
    mocks.state.inventarioEstuches.push({ id: 'invalid-partial', productoId: productId, articulo: 'AMANTINA 500 ML', mercado: 'argentina', cantidad: 30 })
    const created = await request(app).post('/api/ordenes').set('x-test-role', 'solicitante')
      .send({ categoria: 'estuche', productoId: productId, mercado: 'argentina', cantidad: 20 }).expect(201)
    await request(app).post(`/api/ordenes/${created.body.id}/aprobar`).set('x-test-role', 'encargado').send({ cantidadEntregaSolicitada }).expect(400)
    expect(mocks.state.inventarioEstuches[0]?.cantidad).toBe(30)
    expect(mocks.state.movimientos).toHaveLength(0)
  })

  it.each([0, 3])('revierte una entrega elegida cuando el stock actual es %s', async (cantidad) => {
    mocks.state.inventarioEstuches.push({ id: 'short-partial', productoId: productId, articulo: 'AMANTINA 500 ML', mercado: 'argentina', cantidad })
    const created = await request(app).post('/api/ordenes').set('x-test-role', 'solicitante')
      .send({ categoria: 'estuche', productoId: productId, mercado: 'argentina', cantidad: 20 }).expect(201)
    await request(app).post(`/api/ordenes/${created.body.id}/aprobar`).set('x-test-role', 'encargado').send({ cantidadEntregaSolicitada: 7 }).expect(409)
    expect(mocks.state.inventarioEstuches[0]?.cantidad).toBe(cantidad)
    expect(mocks.state.movimientos).toHaveLength(0)
    expect(mocks.state.ordenes[0]?.cantidadEntregada).toBe(0)
  })

  it('regulariza una producción menor, repone la diferencia y deja la trazabilidad del motivo', async () => {
    const regularizacionProductId = '00000000-0000-4000-8000-000000000001'
    mocks.state.inventarioEstuches.push({
      id: 'est-ajuste', productoId: regularizacionProductId, articulo: 'AMANTINA 500 ML', mercado: 'argentina', cantidad: 10,
    })
    const created = await request(app)
      .post('/api/ordenes')
      .set('x-test-role', 'solicitante')
      .send({ categoria: 'estuche', productoId: regularizacionProductId, mercado: 'argentina', cantidad: 8 })
      .expect(201)

    await request(app).post(`/api/ordenes/${created.body.id}/aprobar`).set('x-test-role', 'encargado').expect(200)
    expect(mocks.state.inventarioEstuches[0]?.cantidad).toBe(2)

    const adjusted = await request(app)
      .post(`/api/ordenes/${created.body.id}/regularizar`)
      .set('x-test-role', 'encargado')
      .send({ cantidadEntregada: 5, motivo: 'Merma durante la producción' })
      .expect(200)

    expect(adjusted.body).toMatchObject({ diferenciaEntregada: -3, diferenciaStock: 3 })
    expect(mocks.state.inventarioEstuches[0]?.cantidad).toBe(5)
    expect(mocks.state.ordenes[0]).toMatchObject({ cantidad: 5, cantidadEntregada: 5, estado: 'aprobada', motivoAjuste: 'Merma durante la producción' })
    expect(mocks.state.movimientos.map((movement) => movement.cantidad)).toEqual([-8, 3])
    expect(mocks.state.movimientos[1]).toMatchObject({ tipo: 'ajuste_manual', justificacion: 'Regularización de orden: Merma durante la producción' })
  })

  it('regulariza una producción mayor descontando solamente la diferencia adicional', async () => {
    const regularizacionProductId = '00000000-0000-4000-8000-000000000001'
    mocks.state.inventarioEstuches.push({
      id: 'est-ajuste', productoId: regularizacionProductId, articulo: 'AMANTINA 500 ML', mercado: 'argentina', cantidad: 12,
    })
    const created = await request(app)
      .post('/api/ordenes')
      .set('x-test-role', 'solicitante')
      .send({ categoria: 'estuche', productoId: regularizacionProductId, mercado: 'argentina', cantidad: 8 })
      .expect(201)
    await request(app).post(`/api/ordenes/${created.body.id}/aprobar`).set('x-test-role', 'encargado').expect(200)

    const adjusted = await request(app)
      .post(`/api/ordenes/${created.body.id}/regularizar`)
      .set('x-test-role', 'encargado')
      .send({ cantidadEntregada: 10, motivo: 'Cambio de producción autorizado' })
      .expect(200)

    expect(adjusted.body).toMatchObject({ diferenciaEntregada: 2, diferenciaStock: -2 })
    expect(mocks.state.inventarioEstuches[0]?.cantidad).toBe(2)
    expect(mocks.state.movimientos.map((movement) => movement.cantidad)).toEqual([-8, -2])
  })

  it('cierra una entrega parcial en su cantidad real sin volver a mover stock', async () => {
    const regularizacionProductId = '00000000-0000-4000-8000-000000000001'
    mocks.state.inventarioEstuches.push({
      id: 'est-parcial', productoId: regularizacionProductId, articulo: 'AMANTINA 500 ML', mercado: 'argentina', cantidad: 2,
    })
    const created = await request(app)
      .post('/api/ordenes')
      .set('x-test-role', 'solicitante')
      .send({ categoria: 'estuche', productoId: regularizacionProductId, mercado: 'argentina', cantidad: 3 })
      .expect(201)
    await request(app).post(`/api/ordenes/${created.body.id}/aprobar`).set('x-test-role', 'encargado').send({ cantidadParcialConfirmada: 2 }).expect(200)

    const adjusted = await request(app)
      .post(`/api/ordenes/${created.body.id}/regularizar`)
      .set('x-test-role', 'encargado')
      .send({ cantidadEntregada: 2, motivo: 'Producción final confirmada' })
      .expect(200)

    expect(adjusted.body).toMatchObject({ diferenciaEntregada: 0, diferenciaStock: 0 })
    expect(mocks.state.inventarioEstuches[0]?.cantidad).toBe(0)
    expect(mocks.state.movimientos.map((movement) => movement.cantidad)).toEqual([-2])
    expect(mocks.state.ordenes[0]).toMatchObject({ cantidad: 2, cantidadEntregada: 2, estado: 'aprobada' })
  })

  it('no permite que un solicitante regularice una orden', async () => {
    const regularizacionProductId = '00000000-0000-4000-8000-000000000001'
    const created = await request(app)
      .post('/api/ordenes')
      .set('x-test-role', 'solicitante')
      .send({ categoria: 'estuche', productoId: regularizacionProductId, mercado: 'argentina', cantidad: 1 })
      .expect(201)

    await request(app)
      .post(`/api/ordenes/${created.body.id}/regularizar`)
      .set('x-test-role', 'solicitante')
      .send({ cantidadEntregada: 1, motivo: 'Intento no autorizado' })
      .expect(403)
  })

  it('calcula cobertura separada para drogas, frascos, estuches, etiquetas y tapas', async () => {
    const ids = [1, 2, 3, 4, 5].map((n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`)
    mocks.state.productos.push(
      { id: ids[0]!, nombreCompleto: 'DROGA A', categoria: 'droga', activo: true },
      { id: ids[1]!, nombreCompleto: 'DORADO 50 ML', categoria: 'frasco', activo: true },
      { id: ids[2]!, nombreCompleto: 'ESTUCHE A', categoria: 'estuche', activo: true },
      { id: ids[3]!, nombreCompleto: 'ETIQUETA A', categoria: 'etiqueta', activo: true },
      { id: ids[4]!, nombreCompleto: 'TAPA DORADO 50 ML', categoria: 'material_empaque', activo: true },
    )
    mocks.state.inventarioDrogas.push({ id: 'droga-1', productoId: ids[0]!, nombre: 'DROGA A', lote: 'L1', cantidad: 2.5 })
    mocks.state.inventarioFrascos.push({ id: 'frasco-1', productoId: ids[1]!, articulo: 'DORADO 50 ML', unidadesPorCaja: 484, cantidadCajas: 8, total: 3872 })
    mocks.state.inventarioEstuches.push({ id: 'estuche-1', productoId: ids[2]!, articulo: 'ESTUCHE A', mercado: 'argentina', cantidad: 80 })
    mocks.state.inventarioEtiquetas.push({ id: 'etiqueta-1', productoId: ids[3]!, articulo: 'ETIQUETA A', mercado: 'argentina', cantidad: 90 })
    mocks.state.inventarioMateriales.push({ id: 'tapa-1', productoId: ids[4]!, articulo: 'TAPA DORADO 50 ML', cantidad: 400 })
    mocks.state.zerox.push({ productoId: ids[1]!, delta: 10164 }, { productoId: ids[4]!, delta: 120 })
    await request(app).post('/api/ordenes').set('x-test-role', 'solicitante')
      .send({ categoria: 'frasco', productoId: ids[1], cantidad: 5900 }).expect(201)

    const coverage = await request(app).post('/api/ordenes/coberturas').set('x-test-role', 'solicitante')
      .send({ items: [
        { categoria: 'droga', productoId: ids[0] },
        { categoria: 'frasco', productoId: ids[1] },
        { categoria: 'estuche', productoId: ids[2], mercado: 'argentina' },
        { categoria: 'etiqueta', productoId: ids[3], mercado: 'argentina' },
        { categoria: 'material_empaque', productoId: ids[4] },
      ] }).expect(200)
    expect(coverage.body.map((item: { stockLocal: number }) => item.stockLocal)).toEqual([2.5, 3872, 80, 90, 400])
    expect(coverage.body[1]).toMatchObject({ demandaPrevia: 5900, disponibleEstimado: 0, saldoZerox: 10164 })
    expect(coverage.body[4]).toMatchObject({ demandaPrevia: 0, disponibleEstimado: 400, saldoZerox: 120 })
    expect(coverage.body.map((item: { pendienteEsteban: number | null }) => item.pendienteEsteban)).toEqual([null, null, 0, null, null])
  })

  it('muestra pendientes de Esteban por producto y mercado sin convertirlos en stock local', async () => {
    const id = '00000000-0000-4000-8000-000000000008'
    mocks.state.productos.push({ id, nombreCompleto: 'ESTUCHE A', categoria: 'estuche', activo: true })
    mocks.state.inventarioEstuches.push({ id: 'estuche-1', productoId: id, articulo: 'ESTUCHE A', mercado: 'argentina', cantidad: 12 })
    mocks.state.pedidosEsteban.push(
      { productoId: id, mercado: 'argentina', cantidad: 100, cantidadRecibida: 35 },
      { productoId: id, mercado: 'argentina', cantidad: 20, cantidadRecibida: 10 },
      { productoId: id, mercado: 'colombia', cantidad: 200, cantidadRecibida: 0 },
    )
    const response = await request(app).post('/api/ordenes/coberturas').set('x-test-role', 'solicitante')
      .send({ items: [{ categoria: 'estuche', productoId: id, mercado: 'argentina' }] }).expect(200)
    expect(response.body[0]).toMatchObject({ stockLocal: 12, disponibleEstimado: 12, pendienteEsteban: 75, saldoZerox: null })
  })

  it('entrega tapas con confirmación exacta de parcialidad y rechaza otros materiales', async () => {
    const tapaId = '00000000-0000-4000-8000-000000000006'
    const otroId = '00000000-0000-4000-8000-000000000007'
    mocks.state.productos.push(
      { id: tapaId, nombreCompleto: 'TAPA DORADO 50 ML', categoria: 'material_empaque', activo: true },
      { id: otroId, nombreCompleto: 'CAJA DE CARTÓN', categoria: 'material_empaque', activo: true },
    )
    mocks.state.inventarioMateriales.push({ id: 'tapa-1', productoId: tapaId, articulo: 'TAPA DORADO 50 ML', cantidad: 400 })
    await request(app).post('/api/ordenes').set('x-test-role', 'solicitante')
      .send({ categoria: 'material_empaque', productoId: otroId, cantidad: 1 }).expect(400)
    const created = await request(app).post('/api/ordenes').set('x-test-role', 'solicitante')
      .send({ categoria: 'material_empaque', productoId: tapaId, cantidad: 600 }).expect(201)
    const path = `/api/ordenes/${created.body.id}/aprobar`
    await request(app).post(path).set('x-test-role', 'encargado').expect(409)
    await request(app).post(path).set('x-test-role', 'encargado').send({ cantidadParcialConfirmada: 399 }).expect(409)
    expect(mocks.state.inventarioMateriales[0]?.cantidad).toBe(400)
    expect(mocks.state.movimientos).toHaveLength(0)
    const delivered = await request(app).post(path).set('x-test-role', 'encargado').send({ cantidadParcialConfirmada: 400 }).expect(200)
    expect(delivered.body).toMatchObject({ cantidadDescontada: 400, pendiente: 200 })
    expect(mocks.state.inventarioMateriales[0]?.cantidad).toBe(0)
    expect(mocks.state.movimientos[0]).toMatchObject({ categoria: 'material_empaque', cantidad: -400, referenciaId: created.body.id })
  })

  it('no permite rechazar una orden ya aprobada', async () => {
    mocks.state.inventarioEstuches.push({
      id: 'est-1',
      productoId: productId,
      articulo: 'AMANTINA 500 ML',
      mercado: 'argentina',
      cantidad: 10,
    })

    const created = await request(app)
      .post('/api/ordenes')
      .set('x-test-role', 'solicitante')
      .set('x-test-user-id', 'sol-1')
      .send({
        categoria: 'estuche',
        productoId: productId,
        mercado: 'argentina',
        cantidad: 1,
        urgencia: 'normal',
      })

    await request(app)
      .post(`/api/ordenes/${created.body.id}/aprobar`)
      .set('x-test-role', 'encargado')
      .set('x-test-user-id', 'enc-1')

    const rejected = await request(app)
      .put(`/api/ordenes/${created.body.id}/rechazar`)
      .set('x-test-role', 'encargado')
      .set('x-test-user-id', 'enc-1')
      .send({ motivoRechazo: 'Ya no corresponde' })

    expect(rejected.status).toBe(409)
  })

  it('garantiza que el solicitante solo ve sus órdenes', async () => {
    mocks.state.ordenes.push(
      {
        id: 'orden-1',
        solicitanteId: 'sol-1',
        aprobadoPor: null,
        productoId: null,
        categoria: 'estuche',
        productoNombre: 'AMANTINA 500 ML',
        mercado: 'argentina',
        cantidad: 1,
        urgencia: 'normal',
        estado: 'solicitada',
        motivoRechazo: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: 'orden-2',
        solicitanteId: 'sol-2',
        aprobadoPor: null,
        productoId: null,
        categoria: 'estuche',
        productoNombre: 'OLIVITASAN 500 ML',
        mercado: 'argentina',
        cantidad: 2,
        urgencia: 'normal',
        estado: 'solicitada',
        motivoRechazo: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    )

    const res = await request(app)
      .get('/api/ordenes')
      .set('x-test-role', 'solicitante')
      .set('x-test-user-id', 'sol-1')

    expect(res.status).toBe(200)
    expect(res.body).toHaveLength(1)
    expect(res.body[0]?.solicitanteId).toBe('sol-1')
  })

  it('crea una solicitud por categoría usando el ID real del catálogo, incluso sin inventario', async () => {
    const inputs = [
      { categoria: 'droga', cantidad: 1.25 },
      { categoria: 'frasco', cantidad: 24 },
      { categoria: 'estuche', cantidad: 12, mercado: 'argentina' },
      { categoria: 'etiqueta', cantidad: 12, mercado: 'mexico' },
    ] as const
    for (const input of inputs) {
      mocks.state.catalogCategory = input.categoria
      const response = await request(app)
        .post('/api/ordenes')
        .set('x-test-role', 'solicitante')
        .set('x-test-user-id', 'sol-1')
        .send({ ...input, productoId: productId, urgencia: 'normal' })
      expect(response.status).toBe(201)
      expect(response.body.productoId).toBe(productId)
      expect(response.body.cantidad).toBe(input.cantidad)
      expect(response.body.estado).toBe('solicitada')
    }
    expect(mocks.state.inventarioEstuches).toHaveLength(0)
    expect(mocks.state.inventarioEtiquetas).toHaveLength(0)
    expect(mocks.state.inventarioFrascos).toHaveLength(0)
    expect(mocks.state.inventarioDrogas).toHaveLength(0)
  })

  it('exige mercado para estuche/etiqueta y lo rechaza para droga/frasco', async () => {
    mocks.state.catalogCategory = 'estuche'
    const missingMarket = await request(app).post('/api/ordenes').set('x-test-role', 'solicitante').send({ categoria: 'estuche', productoId: productId, cantidad: 1 })
    expect(missingMarket.status).toBe(400)
    mocks.state.catalogCategory = 'droga'
    const unexpectedMarket = await request(app).post('/api/ordenes').set('x-test-role', 'solicitante').send({ categoria: 'droga', productoId: productId, mercado: 'argentina', cantidad: 1 })
    expect(unexpectedMarket.status).toBe(400)
    expect(mocks.state.ordenes).toHaveLength(0)
  })

  it('aprueba una droga con FIFO fraccionario y registra movimiento por lote', async () => {
    mocks.state.catalogCategory = 'droga'
    mocks.state.inventarioDrogas.push(
      { id: 'lot-a', productoId: productId, nombre: 'AMANTINA 500 ML', lote: 'A', cantidad: 1 },
      { id: 'lot-b', productoId: productId, nombre: 'AMANTINA 500 ML', lote: 'B', cantidad: 2 },
    )
    const created = await request(app).post('/api/ordenes').set('x-test-role', 'solicitante').send({ categoria: 'droga', productoId: productId, cantidad: 1.5 })
    const approved = await request(app).post(`/api/ordenes/${created.body.id}/aprobar`).set('x-test-role', 'encargado')
    expect(approved.status).toBe(200)
    expect(mocks.state.inventarioDrogas.map((lot) => lot.cantidad)).toEqual([0, 1.5])
    expect(mocks.state.movimientos.map((movement) => movement.cantidad)).toEqual([-1, -0.5])
    expect(mocks.state.ordenes[0]?.estado).toBe('aprobada')
    expect(mocks.prisma.$queryRaw.mock.calls.some(([query]: [{ text?: string }]) => query.text?.includes('ORDER BY CASE') && query.text.includes('vencimiento ASC, id ASC'))).toBe(true)
  })

  it('permite priorizar un lote elegido sin perder la alternativa FEFO', async () => {
    mocks.state.catalogCategory = 'droga'
    mocks.state.inventarioDrogas.push(
      { id: '11111111-1111-4111-8111-111111111111', productoId: productId, nombre: 'AMANTINA 500 ML', lote: 'VENCE-ANTES', cantidad: 2, vencimiento: new Date('2027-01-01T00:00:00Z') },
      { id: '22222222-2222-4222-8222-222222222222', productoId: productId, nombre: 'AMANTINA 500 ML', lote: 'ELEGIDO', cantidad: 3, vencimiento: new Date('2028-01-01T00:00:00Z') },
    )
    const created = await request(app).post('/api/ordenes').set('x-test-role', 'solicitante').send({ categoria: 'droga', productoId: productId, cantidad: 1 })

    const availableLots = await request(app).get(`/api/ordenes/${created.body.id}/lotes-disponibles`).set('x-test-role', 'encargado')
    expect(availableLots.status).toBe(200)
    expect(availableLots.body.map((lot: { lote: string }) => lot.lote)).toEqual(['VENCE-ANTES', 'ELEGIDO'])

    const approved = await request(app)
      .post(`/api/ordenes/${created.body.id}/aprobar`)
      .set('x-test-role', 'encargado')
      .send({ loteIdPreferido: '22222222-2222-4222-8222-222222222222' })

    expect(approved.status).toBe(200)
    expect(mocks.state.inventarioDrogas.map((lot) => ({ lote: lot.lote, cantidad: lot.cantidad }))).toEqual([
      { lote: 'VENCE-ANTES', cantidad: 2 },
      { lote: 'ELEGIDO', cantidad: 2 },
    ])
    expect(mocks.state.movimientos.map((movement) => movement.lote)).toEqual(['ELEGIDO'])
  })

  it('rechaza un lote elegido que ya no pertenece al stock disponible de la orden', async () => {
    mocks.state.catalogCategory = 'droga'
    mocks.state.inventarioDrogas.push({ id: '11111111-1111-4111-8111-111111111111', productoId: productId, nombre: 'AMANTINA 500 ML', lote: 'DISPONIBLE', cantidad: 2 })
    const created = await request(app).post('/api/ordenes').set('x-test-role', 'solicitante').send({ categoria: 'droga', productoId: productId, cantidad: 1 })

    const approval = await request(app)
      .post(`/api/ordenes/${created.body.id}/aprobar`)
      .set('x-test-role', 'encargado')
      .send({ loteIdPreferido: '22222222-2222-4222-8222-222222222222' })

    expect(approval.status).toBe(409)
    expect(mocks.state.inventarioDrogas[0]?.cantidad).toBe(2)
    expect(mocks.state.movimientos).toHaveLength(0)
  })

  it('consumes dated drug lots before APERTURA-SIN-LOTE, preserving real lots at zero', async () => {
    mocks.state.catalogCategory = 'droga'
    mocks.state.inventarioDrogas.push(
      { id: 'a-opening', productoId: '00000000-0000-4000-8000-000000000001', nombre: 'AMANTINA 500 ML', lote: 'APERTURA-SIN-LOTE', cantidad: 4, vencimiento: null },
      { id: 'z-dated', productoId: '00000000-0000-4000-8000-000000000001', nombre: 'AMANTINA 500 ML', lote: 'REAL-1', cantidad: 2, vencimiento: new Date('2027-01-01T00:00:00Z') },
      { id: 'b-unknown', productoId: '00000000-0000-4000-8000-000000000001', nombre: 'AMANTINA 500 ML', lote: 'REAL-2', cantidad: 1, vencimiento: null },
    )
    const created = await request(app).post('/api/ordenes').set('x-test-role', 'solicitante').send({ categoria: 'droga', productoId: '00000000-0000-4000-8000-000000000001', cantidad: 7 })
    const approved = await request(app).post(`/api/ordenes/${created.body.id}/aprobar`).set('x-test-role', 'encargado')
    expect(approved.status).toBe(200)
    expect(mocks.state.inventarioDrogas.map((lot) => ({ lote: lot.lote, cantidad: lot.cantidad }))).toEqual([
      { lote: 'REAL-1', cantidad: 0 },
      { lote: 'REAL-2', cantidad: 0 },
    ])
    expect(mocks.state.movimientos.map((movement) => movement.lote)).toEqual(['REAL-1', 'REAL-2', 'APERTURA-SIN-LOTE'])
    expect(mocks.state.movimientos.map((movement) => movement.cantidad)).toEqual([-2, -1, -4])
    const sql = mocks.prisma.$queryRaw.mock.calls.find(([query]: [{ text?: string }]) => query.text?.includes('inventario_drogas'))?.[0].text
    expect(sql).toContain("CASE WHEN lote = 'APERTURA-SIN-LOTE' THEN 1 ELSE 0 END")
    expect(mocks.state.ordenes[0]?.estado).toBe('aprobada')
  })

  it('no permite aprobar una orden ya rechazada', async () => {
    mocks.state.catalogCategory = 'estuche'
    const created = await request(app).post('/api/ordenes').set('x-test-role', 'solicitante').send({ categoria: 'estuche', productoId: productId, mercado: 'argentina', cantidad: 1 })
    const rejected = await request(app).put(`/api/ordenes/${created.body.id}/rechazar`).set('x-test-role', 'encargado')
    const approval = await request(app).post(`/api/ordenes/${created.body.id}/aprobar`).set('x-test-role', 'encargado')
    expect(rejected.status).toBe(200)
    expect(approval.status).toBe(409)
    expect(mocks.state.movimientos).toHaveLength(0)
  })

  it('rechaza sin motivo y no toca inventario ni movimientos', async () => {
    mocks.state.inventarioEstuches.push({ id: 'est-r', productoId: productId, articulo: 'AMANTINA 500 ML', mercado: 'argentina', cantidad: 9 })
    const created = await request(app).post('/api/ordenes').set('x-test-role', 'solicitante').send({ categoria: 'estuche', productoId: productId, mercado: 'argentina', cantidad: 2 })
    const rejected = await request(app).put(`/api/ordenes/${created.body.id}/rechazar`).set('x-test-role', 'encargado')
    expect(rejected.status).toBe(200)
    expect(rejected.body.estado).toBe('rechazada')
    expect(rejected.body.motivoRechazo).toBeNull()
    expect(mocks.state.inventarioEstuches[0]?.cantidad).toBe(9)
    expect(mocks.state.movimientos).toHaveLength(0)
  })

  it('aprueba frascos en unidades con cajas parciales y etiqueta por producto+mercado', async () => {
    mocks.state.catalogCategory = 'frasco'
    mocks.state.inventarioFrascos.push({ id: 'f-1', productoId: productId, articulo: 'AMANTINA 500 ML', unidadesPorCaja: 12, cantidadCajas: 2, total: 24 })
    const createdFrasco = await request(app).post('/api/ordenes').set('x-test-role', 'solicitante').send({ categoria: 'frasco', productoId: productId, cantidad: 5 })
    const approvedFrasco = await request(app).post(`/api/ordenes/${createdFrasco.body.id}/aprobar`).set('x-test-role', 'encargado')
    expect(approvedFrasco.status).toBe(200)
    expect(mocks.state.inventarioFrascos[0]?.total).toBe(19)
    expect(mocks.state.inventarioFrascos[0]?.cantidadCajas).toBe(1)

    mocks.state.catalogCategory = 'etiqueta'
    mocks.state.inventarioEtiquetas.push({ id: 'e-1', productoId: productId, articulo: 'AMANTINA 500 ML', mercado: 'argentina', cantidad: 20 })
    const createdLabel = await request(app).post('/api/ordenes').set('x-test-role', 'solicitante').send({ categoria: 'etiqueta', productoId: productId, mercado: 'argentina', cantidad: 6 })
    const approvedLabel = await request(app).post(`/api/ordenes/${createdLabel.body.id}/aprobar`).set('x-test-role', 'encargado')
    expect(approvedLabel.status).toBe(200)
    expect(mocks.state.inventarioEtiquetas[0]?.cantidad).toBe(14)
    expect(mocks.state.movimientos.map((movement) => movement.cantidad)).toEqual([-5, -6])
  })

  it('bloquea el detalle de una orden ajena antes de devolverla', async () => {
    mocks.state.ordenes.push({
      id: 'orden-ajena',
      solicitanteId: 'sol-2',
      aprobadoPor: null,
      productoId: productId,
      categoria: 'estuche',
      productoNombre: 'OLIVITASAN 500 ML',
      mercado: 'argentina',
      cantidad: 2,
      urgencia: 'normal',
      estado: 'solicitada',
      motivoRechazo: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    })

    const res = await request(app)
      .get('/api/ordenes/orden-ajena')
      .set('x-test-role', 'solicitante')
      .set('x-test-user-id', 'sol-1')

    expect(res.status).toBe(403)
    expect(res.body).toEqual({ message: 'No autorizado' })
  })

  it('ejecuta ordenes.read antes de consultar el listado', async () => {
    const res = await request(app)
      .get('/api/ordenes')
      .set('x-test-role', 'rol-desconocido')
      .set('x-test-user-id', 'unknown-1')

    expect(res.status).toBe(403)
    expect(mocks.prisma.ordenProduccion.findMany).not.toHaveBeenCalled()
  })

  it('keeps approved and rejected orders in the archive after seven days', async () => {
    mocks.state.ordenes.push({
      id: 'orden-antigua', solicitanteId: 'solicitante-1', aprobadoPor: 'encargado-1', productoId: null,
      categoria: 'estuche', productoNombre: 'ESTUCHE HISTÓRICO', mercado: 'argentina', cantidad: 2,
      urgencia: 'normal', estado: 'aprobada', motivoRechazo: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'), updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    })

    const active = await request(app).get('/api/ordenes').set('x-test-role', 'encargado')
    const archived = await request(app).get('/api/ordenes?archivadas=true').set('x-test-role', 'encargado')

    expect(active.body.map((orden: { id: string }) => orden.id)).not.toContain('orden-antigua')
    expect(archived.body.map((orden: { id: string }) => orden.id)).toContain('orden-antigua')
  })

  it('ejecuta ordenes.read antes de consultar el detalle', async () => {
    const res = await request(app)
      .get('/api/ordenes/orden-ajena')
      .set('x-test-role', 'rol-desconocido')
      .set('x-test-user-id', 'unknown-1')

    expect(res.status).toBe(403)
    expect(mocks.prisma.ordenProduccion.findUnique).not.toHaveBeenCalled()
  })
})
