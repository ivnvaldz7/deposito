import { Router } from 'express'
import { z } from 'zod'
import { platformDb as prisma, Prisma, TipoMovimiento } from '@platform/db'
import type { JwtPayload } from '@platform/core'
import { getAppAccess, hasPermission } from '@platform/core'
import { requireApp } from '../../middlewares/require-app'
import { requirePermission } from '../../middlewares/require-permission'
import { VENCIMIENTO_DEFAULT_AÑOS, calcularUnidades, validarSueltos } from './constants'
import { adjustManagedStock, assertLotExpirationIsNotPast, createManagedLot, getManagedProductStock, lockProductLotPrefix, ProductStockAdminConflict } from './product-stock-admin-service'
import { aggregateProductAvailability } from './stock-aggregation'
import { acquireIdempotencyRecord, calculateFingerprint, completeIdempotencyRecord, getSingleIdempotencyKey, toPersistableResponseBody } from '../../utils/idempotency'
import { syncStockProjectionAfterCommit } from './stock-projection/direct-sync'
import { balanceLocationId, sortLotsByLatestInbound } from './lot-history-order'
import { archiveExhaustedLot, LOT_ARCHIVED_AUDIT_ACTION, LotArchiveError, prismaLotArchiveRepository } from './lot-archive-service'

import { productionLots } from './production-lots'

const router = Router()
router.use('/produccion', productionLots)

function parseOptionalDate(value: string | null | undefined): Date | null {
  if (value === undefined || value === null) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) throw new ProductStockAdminConflict('Fecha inválida')
  return date
}

function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/æ/g, 'ae')
    .replace(/œ/g, 'oe')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleUpperCase('es-AR')
}

function editDistance(left: string, right: string): number {
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index)
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    const current = [leftIndex]
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      current.push(Math.min(
        current[rightIndex - 1]! + 1,
        previous[rightIndex]! + 1,
        previous[rightIndex - 1]! + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1),
      ))
    }
    for (let index = 0; index < current.length; index += 1) previous[index] = current[index]!
  }
  return previous[right.length]!
}

function productSearchScore(text: string, query: string): number | null {
  const normalizedText = normalizeSearchText(text)
  const normalizedQuery = normalizeSearchText(query)
  if (!normalizedQuery) return 0
  const terms = normalizedQuery.split(' ').filter(Boolean)
  if (terms.every((term) => normalizedText.includes(term))) return 0

  const words = normalizedText.split(' ').filter(Boolean)
  let score = 0
  for (const term of terms) {
    const closest = words.reduce((best, word) => Math.min(best, editDistance(term, word)), Number.POSITIVE_INFINITY)
    // A transposition such as "cristla" is two Levenshtein edits but is still
    // a common single typing mistake in a product name.
    const tolerance = term.length >= 6 ? 2 : term.length >= 4 ? 1 : 0
    if (closest > tolerance) return null
    score += closest
  }
  return score + 1
}

type MovimientoReferencia = {
  motivo: string | null
  fechaEfectiva: string | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function parseMovimientoReferencia(value: string | null): MovimientoReferencia {
  if (!value) return { motivo: null, fechaEfectiva: null }
  try {
    const parsed: unknown = JSON.parse(value)
    if (!isRecord(parsed)) return { motivo: null, fechaEfectiva: null }
    return {
      motivo: typeof parsed.motivo === 'string' ? parsed.motivo : null,
      fechaEfectiva: typeof parsed.fechaEfectiva === 'string' ? parsed.fechaEfectiva : null,
    }
  } catch {
    return { motivo: null, fechaEfectiva: null }
  }
}

const productoSchema = z.object({
  nombre: z.string().min(2).max(120),
  sku: z.string().min(2).max(40),
  stockMinimo: z.number().int().min(0).nullable().optional(),
  unidadesPorCaja: z.number().int().positive(),
})

const updateProductoSchema = z.object({
  nombre: z.string().min(2).max(120).optional(),
  stockMinimo: z.number().int().min(0).nullable().optional(),
  activo: z.boolean().optional(),
  unidadesPorCaja: z.number().int().positive().optional(),
})

const loteSchema = z.object({
  numero: z.string().min(2).max(60).optional(),
  cajas: z.number().int().min(0),
  sueltos: z.number().int().min(0),
  fechaProduccion: z.string().datetime(),
})

function isUniqueConstraintError(error: unknown): error is { code: string } {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code: string }).code === 'P2002'
}

async function getProductStock(productId: string): Promise<number> {
  const aggregate = await prisma.saldoStock.aggregate({
    where: { productoId: productId },
    _sum: { cantidad: true },
  })
  return aggregate._sum.cantidad ?? 0
}

router.get('/', requireApp('ale-bet'), requirePermission('ale-bet', 'productos.read'), async (_req, res) => {
  const productos = await prisma.producto.findMany({
    include: {
      lotes: {
        where: { activo: true },
        include: {
          saldos: { select: { cantidad: true, ubicacion: { select: { codigo: true } } } },
          reservas: { where: { estado: 'ACTIVA' }, select: { cantidad: true } } 
        },
      },
    },
    orderBy: { nombre: 'asc' },
  })

  const response = productos.map((producto) => {
    const availability = aggregateProductAvailability(producto)
    return {
      ...producto,
      // Los lotes agotados siguen en el historial y pueden reactivarse desde
      // gestión de stock, pero no forman parte de la vista operativa.
      lotes: availability.lotes.filter((lote) => lote.stockTotal > 0),
      stock: availability.stockTotal,
      fisico: availability.stockTotal,
      stockTotal: availability.stockTotal,
      stockDeposito: availability.stockDeposito,
      stockAcondicionado: availability.stockAcondicionado,
      reservado: availability.reservado,
      disponible: availability.disponible,
      stockBajo: availability.stockBajo,
    }
  })

  res.json(response)
})

router.get('/search', requireApp('ale-bet'), requirePermission('ale-bet', 'productos.read'), async (req, res) => {
  const query = typeof req.query.q === 'string' ? req.query.q.trim() : ''
  const productos = await prisma.producto.findMany({
    where: {
      activo: true,
    },
    include: {
      lotes: {
        where: { activo: true },
        include: {
          saldos: { select: { cantidad: true, ubicacion: { select: { codigo: true } } } },
          reservas: { where: { estado: 'ACTIVA' }, select: { cantidad: true } },
        },
      },
    },
    orderBy: { nombre: 'asc' },
  })
  const resultados = productos
    .map((producto) => ({
      producto,
      score: productSearchScore(`${producto.nombre} ${producto.sku} ${producto.lotes.map((lote) => lote.numero).join(' ')}`, query),
    }))
    .filter((result): result is { producto: typeof productos[number]; score: number } => result.score !== null)
    .sort((left, right) => left.score - right.score || left.producto.nombre.localeCompare(right.producto.nombre, 'es-AR'))
    .slice(0, 50)

  res.json(resultados.map(({ producto }) => {
    const availability = aggregateProductAvailability(producto)
    return {
      id: producto.id,
      nombre: producto.nombre,
      sku: producto.sku,
      unidadesPorCaja: producto.unidadesPorCaja,
      fisico: availability.stockTotal,
      reservado: availability.reservado,
      disponible: availability.disponible,
    }
  }))
})

router.post('/', requireApp('ale-bet'), requirePermission('ale-bet', 'productos.manage'), async (req, res) => {
  const parsed = productoSchema.safeParse(req.body)

  if (!parsed.success) {
    res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() })
    return
  }

  const producto = await prisma.producto.create({ data: parsed.data })

  res.status(201).json({ ...producto, stock: 0, stockBajo: producto.stockMinimo !== null })
})

router.put('/:id', requireApp('ale-bet'), requirePermission('ale-bet', 'productos.manage'), async (req, res) => {
  const productoId = String(req.params.id)
  const parsed = updateProductoSchema.safeParse(req.body)

  if (!parsed.success) {
    res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() })
    return
  }

  if (parsed.data.unidadesPorCaja !== undefined) {
    const existingLots = await prisma.lote.count({ where: { productoId } })
    if (existingLots > 0) {
      res.status(409).json({ error: 'No se pueden cambiar las unidades por caja de un producto con lotes existentes' })
      return
    }
  }

  const producto = await prisma.producto.update({
    where: { id: productoId },
    data: parsed.data,
  })

  const stock = await getProductStock(producto.id)

  res.json({ ...producto, stock, stockBajo: producto.stockMinimo !== null && stock <= producto.stockMinimo })
})

router.delete('/:id', requireApp('ale-bet'), requirePermission('ale-bet', 'productos.manage'), async (req, res) => {
  const productoId = String(req.params.id)

  const activeItems = await prisma.itemPedido.findFirst({
    where: {
      productoId,
      pedido: {
        estado: { in: ['BORRADOR', 'APROBADO', 'EN_ARMADO', 'PREPARADO'] },
      },
    },
  })

  if (activeItems) {
    res.status(409).json({ error: 'El producto tiene pedidos activos asociados' })
    return
  }

  await prisma.producto.delete({ where: { id: productoId } })

  res.status(204).send()
})

router.get('/:id/lotes', requireApp('ale-bet'), requirePermission('ale-bet', 'stock.lots.read'), async (req, res) => {
  const productoId = String(req.params.id)

  const [producto, lotes] = await Promise.all([
    prisma.producto.findUnique({ where: { id: productoId }, select: { unidadesPorCaja: true } }),
    prisma.lote.findMany({ where: { productoId }, orderBy: { fechaVencimiento: 'asc' } }),
  ])

  if (!producto) {
    res.status(404).json({ error: 'Producto no encontrado' })
    return
  }

  res.json(
    lotes.map((lote) => ({
      ...lote,
      unidades: calcularUnidades(lote.cajas, lote.sueltos, producto.unidadesPorCaja),
      unidadesPorCaja: producto.unidadesPorCaja,
    }))
  )
})

const updateLoteSchema = z.object({
  cajas: z.number().int().min(0).optional(),
  sueltos: z.number().int().min(0).optional(),
  fechaVencimiento: z.string().datetime().nullable().optional(),
})

router.put('/:id/lotes/:loteId', requireApp('ale-bet'), requirePermission('ale-bet', 'productos.manage'), async (req, res) => {
  const productoId = String(req.params.id)
  const loteId = String(req.params.loteId)
  const user = req.user as JwtPayload
  const parsed = updateLoteSchema.safeParse(req.body)

  if (isRecord(req.body) && Object.prototype.hasOwnProperty.call(req.body, 'activo')) {
    res.status(400).json({ error: 'El estado del lote se cambia mediante la operación de archivo o un ingreso de stock' })
    return
  }

  if (!parsed.success) {
    res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() })
    return
  }

  try {
    const updated = await prisma.$transaction(async (tx) => {
      const lockedLots = await tx.$queryRaw<Array<{ id: string; productoId: string; cajas: number; sueltos: number; unidadesPorCaja: number }>>(Prisma.sql`
        SELECT lote.id, lote."productoId", lote.cajas, lote.sueltos, producto."unidadesPorCaja"
        FROM "ale_bet"."Lote" AS lote
        JOIN "ale_bet"."Producto" AS producto ON producto.id = lote."productoId"
        WHERE lote.id = ${loteId}
        FOR UPDATE
      `)
      const lote = lockedLots[0]
      if (!lote || lote.productoId !== productoId) {
        throw new Error('LOTE_NOT_FOUND')
      }

      const oldUnidades = calcularUnidades(lote.cajas, lote.sueltos, lote.unidadesPorCaja)
      const cajas = parsed.data.cajas ?? lote.cajas
      const sueltos = parsed.data.sueltos ?? lote.sueltos
      if (!validarSueltos(sueltos, lote.unidadesPorCaja)) throw new Error('LOOSE_UNITS_INVALID')
      const newUnidades = calcularUnidades(cajas, sueltos, lote.unidadesPorCaja)
      const diff = newUnidades - oldUnidades
      const reservas = await tx.reservaStock.aggregate({
        where: { loteId, estado: 'ACTIVA' },
        _sum: { cantidad: true },
      })
      const reservado = reservas._sum.cantidad ?? 0
      if (newUnidades < reservado) {
        throw new Error(`STOCK_RESERVATION_CONFLICT:${newUnidades}:${reservado}`)
      }

      const result = await tx.lote.update({
        where: { id: loteId },
        data: { ...parsed.data, ...(parsed.data.fechaVencimiento !== undefined ? { fechaVencimiento: parsed.data.fechaVencimiento ? new Date(parsed.data.fechaVencimiento) : null } : {}) },
      })
      if (diff !== 0) {
        await tx.movimientoStock.create({
          data: {
            productoId,
            cantidad: Math.abs(diff),
            tipo: diff > 0 ? TipoMovimiento.ENTRADA_MANUAL : TipoMovimiento.AJUSTE,
            referencia: loteId,
            usuarioId: user.sub,
          },
        })
      }
      return { ...result, unidadesPorCaja: lote.unidadesPorCaja }
    })
    if (parsed.data.fechaVencimiento !== undefined) await syncStockProjectionAfterCommit()
    res.json({ ...updated, unidades: calcularUnidades(updated.cajas, updated.sueltos, updated.unidadesPorCaja) })
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (message === 'LOOSE_UNITS_INVALID') {
      res.status(400).json({ error: 'Los sueltos deben ser menores a las unidades por caja del producto' })
      return
    }
    if (message === 'LOTE_NOT_FOUND') {
      res.status(404).json({ error: 'Lote no encontrado' })
      return
    }
    if (message.startsWith('STOCK_RESERVATION_CONFLICT:')) {
      const [, fisico, reservado] = message.split(':')
      res.status(409).json({ error: `El ajuste dejaría stock físico (${fisico}) por debajo de reservas activas (${reservado})` })
      return
    }
    throw error
  }
})

router.post('/:id/lotes', requireApp('ale-bet'), requirePermission('ale-bet', 'stock.lots.create'), async (req, res) => {
  const productoId = String(req.params.id)
  const user = req.user as JwtPayload
  const parsed = loteSchema.safeParse(req.body)

  if (!parsed.success) {
    res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() })
    return
  }

  const producto = await prisma.producto.findUnique({ where: { id: productoId } })

  if (!producto) {
    res.status(404).json({ error: 'Producto no encontrado' })
    return
  }

  if (!validarSueltos(parsed.data.sueltos, producto.unidadesPorCaja)) {
    res.status(400).json({ error: 'Los sueltos deben ser menores a las unidades por caja del producto' })
    return
  }

  const fechaProduccion = new Date(parsed.data.fechaProduccion)
  const fechaVencimiento = new Date(fechaProduccion)
  fechaVencimiento.setFullYear(fechaVencimiento.getFullYear() + VENCIMIENTO_DEFAULT_AÑOS)

  const numero = parsed.data.numero
  if (!numero) {
    res.status(400).json({ error: 'Ingresá la sigla y el número del lote' })
    return
  }
  const cantidad = calcularUnidades(parsed.data.cajas, parsed.data.sueltos, producto.unidadesPorCaja)

  try {
    assertLotExpirationIsNotPast(fechaVencimiento)
    const lote = await prisma.$transaction(async (tx) => {
      await lockProductLotPrefix(tx, producto.id, numero)
      const created = await tx.lote.create({
        data: {
          numero,
          productoId: producto.id,
          cajas: parsed.data.cajas,
          sueltos: parsed.data.sueltos,
          fechaProduccion,
          fechaVencimiento,
        },
      })

      await tx.movimientoStock.create({
        data: {
          productoId: producto.id,
          cantidad,
          tipo: TipoMovimiento.ENTRADA_MANUAL,
          referencia: created.id,
          usuarioId: user.sub,
        },
      })

      return created
    })

    res.status(201).json({ ...lote, unidades: cantidad, unidadesPorCaja: producto.unidadesPorCaja })
  } catch (error) {
    if (error instanceof ProductStockAdminConflict) {
      res.status(400).json({ error: error.message })
      return
    }
    if (isUniqueConstraintError(error)) {
      res.status(409).json({ error: 'Ya existe un lote con ese número para este producto' })
      return
    }

    throw error
  }
})

// Location-aware product administration. The legacy lot endpoints above remain
// available for existing clients; these contracts never derive stock from cajas/sueltos.
router.get('/:id/stock', requireApp('ale-bet'), requirePermission('ale-bet', 'stock.read'), async (req, res) => {
  const user = req.user as JwtPayload
  const includeArchived = req.query.includeArchived === 'true' && hasPermission(user, 'ale-bet', 'stock.read.archived')
  const includeZero = req.query.includeZero === 'true'
  const result = await getManagedProductStock(String(req.params.id), prisma, includeArchived, includeZero)
  res.json(result)
})

async function getLotesHistorial(user: JwtPayload, filters: { productoId?: string; numero?: string }) {
  const lotes = await prisma.lote.findMany({
    where: {
      ...(filters.productoId ? { productoId: filters.productoId } : {}),
      ...(filters.numero ? { numero: { contains: filters.numero, mode: 'insensitive' as const } } : {}),
      ...(hasPermission(user, 'ale-bet', 'stock.read.archived') ? {} : { activo: true }),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    include: {
      saldos: { include: { ubicacion: { select: { codigo: true } } } },
      producto: { select: { nombre: true } },
    },
  })

  const loteIds = lotes.map((lote) => lote.id)
  const movimientos = loteIds.length > 0
    ? await prisma.movimientoStock.findMany({
        where: { loteId: { in: loteIds } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: {
          origenUbicacion: { select: { codigo: true, nombre: true } },
          destinoUbicacion: { select: { codigo: true, nombre: true } },
        },
      })
    : []

  const archiveAudits = lotes.some((lote) => !lote.activo)
    ? await prisma.platformAuditoria.findMany({
        where: {
          action: LOT_ARCHIVED_AUDIT_ACTION,
          app: 'ale_bet',
          ...(filters.productoId ? { next: { path: ['productoId'], equals: filters.productoId } } : {}),
        },
        orderBy: { createdAt: 'desc' },
        select: { actorId: true, createdAt: true, next: true },
      })
    : []
  const latestArchiveByLot = new Map<string, typeof archiveAudits[number]>()
  const visibleLotIds = new Set(loteIds)
  for (const audit of archiveAudits) {
    if (!isRecord(audit.next) || typeof audit.next.loteId !== 'string' || !visibleLotIds.has(audit.next.loteId) || latestArchiveByLot.has(audit.next.loteId)) continue
    latestArchiveByLot.set(audit.next.loteId, audit)
  }
  const userIds = [...new Set([...movimientos.map((movimiento) => movimiento.usuarioId), ...archiveAudits.map((audit) => audit.actorId).filter((id): id is string => Boolean(id))])]
  const pedidoIds = [...new Set(movimientos.flatMap((movimiento) => [movimiento.pedidoId, movimiento.referencia]).filter((id): id is string => Boolean(id)))]
  const [users, pedidos] = await Promise.all([
    prisma.platformUser.findMany({ where: { id: { in: userIds } }, select: { id: true, nombre: true, email: true } }),
    prisma.pedido.findMany({ where: { id: { in: pedidoIds } }, select: {
      id: true, numero: true, estado: true, motivoCancelacion: true,
      cliente: { select: { nombre: true } },
    } }),
  ])
  const userById = new Map(users.map((user) => [user.id, user]))
  const pedidoById = new Map(pedidos.map((pedido) => [pedido.id, pedido]))

  const movimientosByLote = new Map<string, typeof movimientos>()
  for (const mov of movimientos) {
    if (!mov.loteId) continue
    const list = movimientosByLote.get(mov.loteId) ?? []
    list.push(mov)
    movimientosByLote.set(mov.loteId, list)
  }

  return sortLotsByLatestInbound(lotes, movimientos).map((lote) => {
    const archive = lote.activo ? undefined : latestArchiveByLot.get(lote.id)
    const archiveActor = archive?.actorId ? userById.get(archive.actorId) : undefined
    const stockDeposito = lote.saldos.filter((s) => s.ubicacion.codigo === 'DEPOSITO').reduce((sum, s) => sum + s.cantidad, 0)
    const stockAcondicionado = lote.saldos.filter((s) => s.ubicacion.codigo === 'ACONDICIONADO').reduce((sum, s) => sum + s.cantidad, 0)
    const stockTotal = lote.saldos.reduce((sum, s) => sum + s.cantidad, 0)
    const balanceByLocation = new Map(lote.saldos.map((saldo) => [saldo.ubicacionId, saldo.cantidad]))
    const loteMovimientos = (movimientosByLote.get(lote.id) ?? []).map((movimiento) => {
      const parsed = parseMovimientoReferencia(movimiento.referencia)
      const order = pedidoById.get(movimiento.pedidoId ?? movimiento.referencia ?? '')
      const locationId = balanceLocationId(movimiento)
      const saldoPosterior = locationId ? balanceByLocation.get(locationId) ?? null : null
      // Walk backward from the current balance so every row can show the
      // amount that remained immediately after that movement.
      if (movimiento.tipo === 'TRANSFERENCIA_INTERNA') {
        if (movimiento.destinoUbicacionId) balanceByLocation.set(movimiento.destinoUbicacionId, (balanceByLocation.get(movimiento.destinoUbicacionId) ?? 0) - movimiento.cantidad)
        if (movimiento.origenUbicacionId) balanceByLocation.set(movimiento.origenUbicacionId, (balanceByLocation.get(movimiento.origenUbicacionId) ?? 0) + movimiento.cantidad)
      } else if (locationId) {
        balanceByLocation.set(locationId, (balanceByLocation.get(locationId) ?? 0) - movimiento.cantidad)
      }
      const user = userById.get(movimiento.usuarioId)
      const motivoVisible = order && movimiento.tipo === 'DEVOLUCION_PEDIDO'
        ? `Devolución del pedido ${order.numero} de ${order.cliente.nombre}${order.estado === 'CANCELADO' ? ` · Cancelado: ${order.motivoCancelacion?.trim() || 'sin motivo registrado'}` : ''}`
        : order
          ? order.cliente.nombre
          : parsed.motivo ?? (movimiento.tipo === 'TRANSFERENCIA_INTERNA' ? 'Traslado de stock'
            : movimiento.tipo === 'DEVOLUCION_PEDIDO' ? 'Devolución de pedido registrada'
              : movimiento.tipo === 'AJUSTE' ? (movimiento.cantidad < 0 ? 'Descuento local' : 'Ingreso') : null)
      return { ...movimiento, ...parsed, usuarioNombre: user?.nombre ?? user?.email ?? 'Usuario no identificado', motivoVisible, saldoPosterior }
    })

    return {
      id: lote.id,
      productoId: lote.productoId,
      productoNombre: lote.producto.nombre,
      numero: lote.numero,
      fechaProduccion: lote.fechaProduccion,
      fechaVencimiento: lote.fechaVencimiento,
      activo: lote.activo,
      archivadoAt: archive?.createdAt ?? null,
      archivadoPor: archive ? (archiveActor?.nombre ?? archiveActor?.email ?? 'Usuario no identificado') : null,
      stockTotal,
      stockDeposito,
      stockAcondicionado,
      movimientos: loteMovimientos,
    }
  })
}

router.get('/lotes/historial', requireApp('ale-bet'), requirePermission('ale-bet', 'stock.history.read'), async (req, res) => {
  const parsed = z.object({ numero: z.string().trim().min(2).max(60) }).safeParse(req.query)
  if (!parsed.success) {
    res.status(400).json({ error: 'Ingresá al menos 2 caracteres para buscar un lote.' })
    return
  }
  const user = req.user as JwtPayload
  res.json(await getLotesHistorial(user, { numero: parsed.data.numero }))
})

router.get('/:id/lotes/historial', requireApp('ale-bet'), requirePermission('ale-bet', 'stock.history.read'), async (req, res) => {
  const user = req.user as JwtPayload
  res.json(await getLotesHistorial(user, { productoId: String(req.params.id) }))
})

router.patch('/:id/stock/lotes/:loteId/archivar', requireApp('ale-bet'), requirePermission('ale-bet', 'stock.lots.adjust'), async (req, res) => {
  const user = req.user as JwtPayload
  const key = getSingleIdempotencyKey(req.rawHeaders)
  if (!key) { res.status(400).json({ error: 'Idempotency-Key requerido' }); return }

  const productoId = String(req.params.id)
  const loteId = String(req.params.loteId)
  const scope = 'ale-bet.producto.lote-archivar'
  const fingerprint = calculateFingerprint('PATCH', scope, loteId, { productoId, loteId })
  try {
    const result = await prisma.$transaction(async (tx) => {
      const acquired = await acquireIdempotencyRecord(tx, user.sub, scope, key, fingerprint)
      if (acquired.type === 'REPLAY') return { replay: true, body: acquired.body }
      const body = await archiveExhaustedLot(prismaLotArchiveRepository(tx), { productoId, loteId, actorId: user.sub, causeId: key })
      await completeIdempotencyRecord(tx, acquired.id, 200, toPersistableResponseBody(body))
      return { replay: false, body }
    })
    if (!result.replay) await syncStockProjectionAfterCommit()
    res.json(result.body)
  } catch (error) {
    if (error instanceof LotArchiveError) {
      res.status(error.code === 'NOT_FOUND' ? 404 : 409).json({ error: error.message, code: error.code })
      return
    }
    throw error
  }
})

router.post('/:id/stock/lotes', requireApp('ale-bet'), requirePermission('ale-bet', 'stock.lots.create'), async (req, res) => {
  const schema = z.object({
    numero: z.string().trim().min(1).max(60),
    prefijo: z.string().regex(/^[A-Z]{1,12}$/),
    cantidadInicial: z.number().int().positive().optional(),
    fechaProduccion: z.string().datetime().nullable().optional(),
    fechaVencimiento: z.string().datetime().nullable().optional(),
  })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() })
    return
  }
  const productoId = String(req.params.id)
  const user = req.user as JwtPayload
  const cantidadInicial = parsed.data.cantidadInicial

  if (cantidadInicial !== undefined && !hasPermission(user, 'ale-bet', 'stock.lots.adjust')) {
    res.status(403).json({ error: 'Permisos insuficientes' })
    return
  }

  const producto = await prisma.producto.findUnique({ where: { id: productoId }, select: { nombre: true } })
  if (!producto) {
    res.status(404).json({ error: 'Producto no encontrado' })
    return
  }

  const idempotencyKey = cantidadInicial === undefined ? null : getSingleIdempotencyKey(req.rawHeaders)
  if (cantidadInicial !== undefined && !idempotencyKey) {
    res.status(400).json({ error: 'Idempotency-Key requerido' })
    return
  }

  try {
    if (cantidadInicial === undefined || !idempotencyKey) {
      const lote = await prisma.$transaction(async (tx) => {
        await lockProductLotPrefix(tx, productoId, parsed.data.numero, parsed.data.prefijo)
        return createManagedLot(tx, {
        productoId,
        numero: parsed.data.numero,
        fechaProduccion: parseOptionalDate(parsed.data.fechaProduccion),
        fechaVencimiento: parseOptionalDate(parsed.data.fechaVencimiento),
        })
      })
      res.status(201).json({ id: lote.id, numero: lote.numero, fechaProduccion: lote.fechaProduccion, fechaVencimiento: lote.fechaVencimiento, activo: lote.activo, stockTotal: 0, stockDeposito: 0, stockAcondicionado: 0 })
      return
    }

    const body = { productoId, ...parsed.data }
    const scope = 'ale-bet.producto.stock-lote-apertura'
    const fingerprint = calculateFingerprint('POST', scope, productoId, body)
    const result = await prisma.$transaction(async (tx) => {
      const acquired = await acquireIdempotencyRecord(tx, user.sub, scope, idempotencyKey, fingerprint)
      if (acquired.type === 'REPLAY') return acquired.body

      await lockProductLotPrefix(tx, productoId, parsed.data.numero, parsed.data.prefijo)
      const lote = await createManagedLot(tx, {
        productoId,
        numero: parsed.data.numero,
        fechaProduccion: parseOptionalDate(parsed.data.fechaProduccion),
        fechaVencimiento: parseOptionalDate(parsed.data.fechaVencimiento),
      })
      const acondicionado = await tx.ubicacionStock.findUnique({
        where: { codigo: 'ACONDICIONADO' },
        select: { id: true, activo: true },
      })
      if (!acondicionado?.activo) {
        throw new ProductStockAdminConflict('La ubicación ACONDICIONADO no existe o está inactiva')
      }

      const fechaEfectiva = new Date().toISOString().slice(0, 10)
      await adjustManagedStock(tx, {
        productoId,
        loteId: lote.id,
        ubicacionId: acondicionado.id,
        cantidadFinal: cantidadInicial,
        actorId: user.sub,
        motivo: 'Saldo de apertura',
        fechaEfectiva,
        idempotencyKey,
        tipoMovimiento: TipoMovimiento.SALDO_APERTURA,
      })
      const response = {
        id: lote.id,
        numero: lote.numero,
        fechaProduccion: lote.fechaProduccion,
        fechaVencimiento: lote.fechaVencimiento,
        activo: lote.activo,
        stockTotal: cantidadInicial,
        stockDeposito: 0,
        stockAcondicionado: cantidadInicial,
      }
      await completeIdempotencyRecord(tx, acquired.id, 201, toPersistableResponseBody(response))
      return response
    })
    await syncStockProjectionAfterCommit()
    res.status(201).json(result)
  } catch (error) {
    if (error instanceof ProductStockAdminConflict) {
      res.status(409).json({ error: error.message })
      return
    }
    if (isUniqueConstraintError(error)) {
      res.status(409).json({ error: 'Ya existe un lote con ese número para este producto' })
      return
    }
    throw error
  }
})

router.patch('/:id/stock/lotes/:loteId/ajuste', requireApp('ale-bet'), requirePermission('ale-bet', 'stock.lots.adjust'), async (req, res) => {
  const schema = z.object({
    ubicacionId: z.string().min(1),
    cantidadFinal: z.number().int().min(0),
    motivo: z.string().trim().max(500).optional(),
  })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() })
    return
  }
  const user = req.user as JwtPayload
  const key = getSingleIdempotencyKey(req.rawHeaders)
  if (!key) {
    res.status(400).json({ error: 'Idempotency-Key requerido' })
    return
  }
  const body = { productoId: String(req.params.id), loteId: String(req.params.loteId), ...parsed.data }
  const fingerprint = calculateFingerprint('PATCH', 'ale-bet.producto.stock-ajuste', body.loteId, body)
  try {
    const result = await prisma.$transaction(async (tx) => {
      const acquired = await acquireIdempotencyRecord(tx, user.sub, 'ale-bet.producto.stock-ajuste', key, fingerprint)
      if (acquired.type === 'REPLAY') return { replay: true, body: acquired.body }
      const adjustment = await adjustManagedStock(tx, {
        ...body,
        actorId: user.sub,
        idempotencyKey: key,
      })
      const response = { loteId: body.loteId, ubicacionId: body.ubicacionId, anterior: adjustment.anterior, nuevo: adjustment.nuevo, delta: adjustment.delta, movimientoId: adjustment.movimiento?.id ?? null }
      await completeIdempotencyRecord(tx, acquired.id, 200, toPersistableResponseBody(response))
      return { replay: false, body: response }
    })
    await syncStockProjectionAfterCommit()
    res.json(result.body)
  } catch (error) {
    if (error instanceof ProductStockAdminConflict) {
      res.status(409).json({ error: error.message })
      return
    }
    throw error
  }
})

router.patch('/:id/stock/lotes/:loteId/ingreso', requireApp('ale-bet'), requirePermission('ale-bet', 'stock.lots.adjust'), async (req, res) => {
  const schema = z.object({
    ubicacionId: z.string().min(1),
    cantidad: z.number().int().positive(),
    motivo: z.string().trim().max(500).optional(),
    fechaEfectiva: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() }); return }
  const user = req.user as JwtPayload
  const key = getSingleIdempotencyKey(req.rawHeaders)
  if (!key) { res.status(400).json({ error: 'Idempotency-Key requerido' }); return }
  const body = { productoId: String(req.params.id), loteId: String(req.params.loteId), ...parsed.data, fechaEfectiva: parsed.data.fechaEfectiva ?? new Date().toISOString().slice(0, 10) }
  const scope = 'ale-bet.producto.stock-ingreso'
  const fingerprint = calculateFingerprint('PATCH', scope, body.loteId, body)
  try {
    const result = await prisma.$transaction(async (tx) => {
      const acquired = await acquireIdempotencyRecord(tx, user.sub, scope, key, fingerprint)
      if (acquired.type === 'REPLAY') return acquired.body

      await tx.$queryRaw(Prisma.sql`
        SELECT id FROM "ale_bet"."Lote" WHERE id = ${body.loteId} AND "productoId" = ${body.productoId} FOR UPDATE
      `)
      await tx.$queryRaw(Prisma.sql`
        SELECT id FROM "ale_bet"."SaldoStock"
        WHERE "productoId" = ${body.productoId} AND "loteId" = ${body.loteId} AND "ubicacionId" = ${body.ubicacionId}
        FOR UPDATE
      `)

      const current = await tx.saldoStock.findUnique({
        where: { productoId_loteId_ubicacionId: { productoId: body.productoId, loteId: body.loteId, ubicacionId: body.ubicacionId } },
        select: { cantidad: true },
      })
      const currentAmount = current?.cantidad ?? 0
      const cantidadFinal = currentAmount + body.cantidad

      const adjustment = await adjustManagedStock(tx, {
        productoId: body.productoId,
        loteId: body.loteId,
        ubicacionId: body.ubicacionId,
        cantidadFinal,
        actorId: user.sub,
        motivo: body.motivo ?? 'Ingreso de mercadería',
        fechaEfectiva: body.fechaEfectiva,
        idempotencyKey: key,
      })
      const response = { loteId: body.loteId, ubicacionId: body.ubicacionId, anterior: adjustment.anterior, nuevo: adjustment.nuevo, delta: adjustment.delta, movimientoId: adjustment.movimiento?.id ?? null }
      await completeIdempotencyRecord(tx, acquired.id, 200, toPersistableResponseBody(response))
      return response
    })
    await syncStockProjectionAfterCommit()
    res.json(result)
  } catch (error) {
    if (error instanceof ProductStockAdminConflict) { res.status(409).json({ error: error.message }); return }
    throw error
  }
})

router.patch('/:id/stock/lotes/:loteId/apertura', requireApp('ale-bet'), requirePermission('ale-bet', 'stock.lots.adjust'), async (req, res) => {
  void req
  res.status(410).json({
    error: 'La edición de apertura está cerrada para la operación normal. Usá un ajuste o ingreso de stock; el historial existente no se modifica.',
  })
})

export default router
