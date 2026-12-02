import { Router, type Response } from 'express'
import crypto from 'crypto'
import { z } from 'zod'
import { Prisma, platformDb as prisma } from '@platform/db'
import type { JwtPayload } from '@platform/core'
import { eventBus, getAppAccess } from '@platform/core'
import { requirePermission } from '../../middlewares/require-permission'
import { acquireIdempotencyRecord, calculateFingerprint, completeIdempotencyRecord, getSingleIdempotencyKey, toPersistableResponseBody } from '../../utils/idempotency'
import { canCancelOrder, canConfirmDispatch, canEditOrder, canReturnConsumedOrder, canTransitionOrder, canVendorCancelDirectly, type OrderState } from './order-workflow'
import { consumeActiveReservations, releaseActiveReservations, reserveFefo, reserveSelectedLots, returnConsumedReservations, StockConflictError } from './reservas-service'
import { getOrderAvailability, InventoryConflictError, transferInternal } from './inventory-service'
import { sseManager } from './sse-manager'
import { syncStockProjectionAfterCommit } from './stock-projection/direct-sync'
import { automationDocumentTrayWhere, visibleEnOperacion } from './automation-document-tray'

const router = Router()
const itemSchema = z.object({ productoId: z.string().min(1), cantidad: z.number().int().positive() })
const createSchema = z.object({ clienteId: z.string().min(1), items: z.array(itemSchema).min(1) })
const editSchema = createSchema.extend({ expectedVersion: z.number().int().positive() })
const versionSchema = z.object({ expectedVersion: z.number().int().positive() })
const expansionSchema = versionSchema.extend({ items: z.array(itemSchema).min(1) })
const adjustmentItemSchema = z.object({ productoId: z.string().min(1), cantidad: z.number().int().nonnegative() })
const adjustmentSchema = versionSchema.extend({
  items: z.array(adjustmentItemSchema).min(1),
  motivo: z.string().trim().min(3).max(500).optional(),
})
const approvalSchema = versionSchema.extend({
  fingerprint: z.string().length(64),
  transferencias: z.array(z.object({
    productoId: z.string().min(1),
    loteId: z.string().min(1),
    origen: z.literal('ACONDICIONADO'),
    destino: z.literal('DEPOSITO'),
    cantidad: z.number().int().positive(),
  })).default([]),
  selecciones: z.array(z.object({
    itemPedidoId: z.string().min(1), productoId: z.string().min(1), loteId: z.string().min(1), cantidad: z.number().int().positive(),
  })).min(1),
})
const cancelSchema = versionSchema.extend({ motivo: z.string().trim().min(3).max(500).optional() })
const returnSchema = versionSchema.extend({
  items: z.array(itemSchema).min(1),
  motivo: z.string().trim().min(3).max(500),
})

class ConflictError extends Error {}
class NotFoundError extends Error {}
class ForbiddenError extends Error {}

function orderNumber(): string {
  return `P-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`
}

function state(value: OrderState): OrderState {
  return value
}

function actorRole(user: JwtPayload): string | undefined {
  return getAppAccess(user, 'ale-bet')?.rol
}

function assertOwnerOrAdmin(pedido: { vendedorId: string | null }, user: JwtPayload): void {
  if (actorRole(user) !== 'admin' && pedido.vendedorId !== user.sub) throw new ForbiddenError('Solo el vendedor propietario puede operar el pedido')
}

function assertManualArmadorWorkflow(pedido: { origen: 'MANUAL' | 'AUTOMATION' }): void {
  if (pedido.origen === 'AUTOMATION') {
    throw new ConflictError('Los pedidos Automation confirmados son inmutables operativamente; solo se permiten operaciones documentales de remito')
  }
}

function assertAssignedArmadorOrSupervisor(pedido: { armadorId: string | null }, user: JwtPayload): void {
  const role = actorRole(user)
  if (role !== 'admin' && role !== 'encargado' && pedido.armadorId !== user.sub) {
    throw new ForbiddenError('Solo el armador asignado o un supervisor puede operar el pedido')
  }
}

function asJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue
}

async function audit(tx: Prisma.TransactionClient, pedidoId: string, actorId: string, accion: string, anterior?: unknown, nuevo?: unknown, motivo?: string): Promise<void> {
  await tx.pedidoAuditoria.create({
    data: { pedidoId, actorId, accion, motivo, anterior: anterior === undefined ? undefined : asJson(anterior), nuevo: nuevo === undefined ? undefined : asJson(nuevo) },
  })
}

async function lockOrder(tx: Prisma.TransactionClient, pedidoId: string) {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM "ale_bet"."Pedido" WHERE id = ${pedidoId} FOR UPDATE`)
  const pedido = await tx.pedido.findUnique({
    where: { id: pedidoId },
    include: { cliente: true, items: { include: { producto: true }, orderBy: { createdAt: 'asc' } }, remitos: { select: { estado: true } } },
  })
  if (!pedido) throw new NotFoundError('Pedido no encontrado')
  return pedido
}

function assertVersion(pedido: { version: number }, expectedVersion: number): void {
  if (pedido.version !== expectedVersion) throw new ConflictError('La versión del pedido cambió; actualizá antes de reintentar')
}

function consolidateItems(items: Array<{ productoId: string; cantidad: number }>): Array<{ productoId: string; cantidad: number }> {
  const quantities = new Map<string, number>()
  for (const item of items) quantities.set(item.productoId, (quantities.get(item.productoId) ?? 0) + item.cantidad)
  return [...quantities.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([productoId, cantidad]) => ({ productoId, cantidad }))
}

function consolidateAdjustmentTargets(items: Array<{ productoId: string; cantidad: number }>): Array<{ productoId: string; cantidad: number }> {
  const quantities = new Map<string, number>()
  for (const item of items) quantities.set(item.productoId, (quantities.get(item.productoId) ?? 0) + item.cantidad)
  return [...quantities.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([productoId, cantidad]) => ({ productoId, cantidad }))
}

type ConfirmedItemReduction = { itemId: string; productoId: string; cantidad: number }

function planConfirmedOrderItemReduction(
  pedido: Awaited<ReturnType<typeof lockOrder>>,
  reductions: Array<{ productoId: string; cantidad: number }>,
): ConfirmedItemReduction[] {
  const planned: ConfirmedItemReduction[] = []
  for (const reduction of reductions) {
    let remaining = reduction.cantidad
    const productItems = pedido.items.filter((item) => item.productoId === reduction.productoId)
    for (const item of productItems) {
      if (remaining === 0) break
      const reducible = Math.max(0, item.cantidad - item.cantidadEntregada)
      const cantidad = Math.min(remaining, reducible)
      if (cantidad > 0) planned.push({ itemId: item.id, productoId: item.productoId, cantidad })
      remaining -= cantidad
    }
    if (remaining > 0) throw new ConflictError('La cantidad a reducir no coincide con el pedido confirmado')
  }
  return planned
}

async function applyConfirmedOrderItemReduction(
  tx: Prisma.TransactionClient,
  pedido: Awaited<ReturnType<typeof lockOrder>>,
  reductions: ConfirmedItemReduction[],
): Promise<void> {
  for (const reduction of reductions) {
    const item = pedido.items.find((entry) => entry.id === reduction.itemId)
    if (!item) throw new ConflictError('El item a ajustar ya no existe')
    if (item.cantidad - reduction.cantidad === 0) await tx.itemPedido.delete({ where: { id: item.id } })
    else await tx.itemPedido.update({ where: { id: item.id }, data: { cantidad: { decrement: reduction.cantidad } } })
  }
}

async function invalidateRemitos(tx: Prisma.TransactionClient, pedidoId: string, actorId: string, motivo: string): Promise<void> {
  await tx.remito.updateMany({
    where: { pedidoId, estado: 'VIGENTE' },
    data: { estado: 'INVALIDADO', invalidadoAt: new Date(), invalidadoPor: actorId, motivoInvalidacion: motivo },
  })
}

async function idem<T>(
  user: JwtPayload,
  scope: string,
  entityId: string,
  method: string,
  body: unknown,
  rawHeaders: string[],
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<{ body: T | Prisma.JsonValue; replayed: boolean }> {
  const key = getSingleIdempotencyKey(rawHeaders)
  if (!key) return { body: await prisma.$transaction(work), replayed: false }
  const fingerprint = calculateFingerprint(method, scope, entityId, body)
  return prisma.$transaction(async (tx) => {
    const acquired = await acquireIdempotencyRecord(tx, user.sub, scope, key, fingerprint)
    if (acquired.type === 'REPLAY') return { body: acquired.body, replayed: true }
    const result = await work(tx)
    await completeIdempotencyRecord(tx, acquired.id, 200, toPersistableResponseBody(result))
    return { body: result, replayed: false }
  })
}

type AuthorizedIdempotency =
  | { replayed: false; recordId?: string }
  | { replayed: true; body: Prisma.JsonValue }

/**
 * Acquire idempotency only after the caller has locked the pedido and verified
 * its actor/state. This prevents a stored response from bypassing assignment
 * authorization. A replay is tied to the complete request fingerprint, which
 * includes expectedVersion; the version from the original request therefore
 * remains part of the replay contract even after the mutation increments it.
 */
async function acquireAuthorizedIdempotency(
  tx: Prisma.TransactionClient,
  user: JwtPayload,
  scope: string,
  entityId: string,
  method: string,
  body: unknown,
  rawHeaders: string[],
): Promise<AuthorizedIdempotency> {
  const key = getSingleIdempotencyKey(rawHeaders)
  if (!key) return { replayed: false }
  const acquired = await acquireIdempotencyRecord(
    tx,
    user.sub,
    scope,
    key,
    calculateFingerprint(method, scope, entityId, body),
  )
  if (acquired.type === 'REPLAY') return { replayed: true, body: acquired.body }
  return { replayed: false, recordId: acquired.id }
}

async function completeAuthorizedIdempotency(
  tx: Prisma.TransactionClient,
  acquisition: AuthorizedIdempotency,
  body: unknown,
): Promise<void> {
  if (!acquisition.replayed && acquisition.recordId) {
    await completeIdempotencyRecord(tx, acquisition.recordId, 200, toPersistableResponseBody(body))
  }
}

function errorResponse(error: unknown, res: Response): void {
  if (error instanceof NotFoundError) { res.status(404).json({ error: error.message }); return }
  if (error instanceof ForbiddenError) { res.status(403).json({ error: error.message }); return }
  if (error instanceof ConflictError || error instanceof StockConflictError || error instanceof InventoryConflictError) { res.status(409).json({ error: error.message }); return }
  throw error
}

router.get('/', requirePermission('ale-bet', 'pedidos.read'), async (req, res) => {
  const user = req.user as JwtPayload
  const role = actorRole(user)
  const requestedState = typeof req.query.estado === 'string' ? req.query.estado : undefined
  const requestedTray = typeof req.query.bandeja === 'string' ? req.query.bandeja : undefined
  const where: Prisma.PedidoWhereInput = {}

  // Facturación trabaja documentos, no el workflow histórico de preparación.
  // Un remito VIGENTE saca al pedido de la bandeja; al invalidarlo, `none`
  // vuelve a ser verdadero y el pedido reaparece sin mutar stock ni Pedido.
  const billingTray = role === 'facturacion' || requestedTray === 'FACTURACION'
  if (billingTray) {
    // Partial Automation orders remain in the billing tray after their first
    // remito: Facturación may document the next available product later.
    Object.assign(where, automationDocumentTrayWhere())
  } else {
    if (requestedState !== 'CANCELADO') Object.assign(where, visibleEnOperacion)
    if (requestedState && ['BORRADOR', 'APROBADO', 'EN_ARMADO', 'PREPARADO', 'DESPACHADO', 'CANCELADO'].includes(requestedState)) where.estado = requestedState as OrderState
    if (role === 'vendedor') where.vendedorId = user.sub
    if (role === 'armador') where.origen = 'MANUAL'
  }
  const pedidos = await prisma.pedido.findMany({ where, include: { cliente: true, items: { include: { producto: true } }, remitos: { where: { estado: 'VIGENTE' } } }, orderBy: { createdAt: 'desc' } })
  res.json(pedidos)
})

router.get('/bandeja', requirePermission('ale-bet', 'pedidos.read'), async (req, res) => {
  const user = req.user as JwtPayload
  const role = actorRole(user)
  const requestedTray = typeof req.query.bandeja === 'string' ? req.query.bandeja : undefined
  const where: Prisma.PedidoWhereInput = {}
  const billingTray = role === 'facturacion' || requestedTray === 'FACTURACION'

  if (billingTray) {
    Object.assign(where, automationDocumentTrayWhere())
  } else {
    Object.assign(where, visibleEnOperacion)
    if (role === 'vendedor') where.vendedorId = user.sub
    if (role === 'armador') where.origen = 'MANUAL'
  }

  const requestedLimit = typeof req.query.limit === 'string' ? Number(req.query.limit) : Number.NaN
  const limit = Number.isInteger(requestedLimit) ? Math.min(Math.max(requestedLimit, 1), 100) : 50
  const cursor = typeof req.query.cursor === 'string' && req.query.cursor.length <= 64 ? req.query.cursor : undefined
  const rows = await prisma.pedido.findMany({
    where,
    select: {
      id: true,
      numero: true,
      armadorId: true,
      origen: true,
      estado: true,
      cancelacionSolicitadaAt: true,
      createdAt: true,
      updatedAt: true,
      cliente: { select: { nombre: true, direccion: true, localidad: true, provincia: true, estado: true } },
      items: { select: { cantidad: true, cantidadEntregada: true, producto: { select: { unidadesPorCaja: true } } } },
      remitos: { where: { estado: 'VIGENTE' }, select: { estado: true } },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    cursor: cursor ? { id: cursor } : undefined,
    skip: cursor ? 1 : undefined,
    take: limit + 1,
  })
  const hasNextPage = rows.length > limit
  const items = hasNextPage ? rows.slice(0, limit) : rows
  res.json({ items, nextCursor: hasNextPage ? items.at(-1)?.id ?? null : null })
})

router.get('/:id', requirePermission('ale-bet', 'pedidos.read'), async (req, res) => {
  const pedido = await prisma.pedido.findUnique({ where: { id: String(req.params.id) }, include: { cliente: true, items: { include: { producto: true, reservas: true } }, reservas: true, remitos: true, auditorias: { orderBy: { createdAt: 'desc' } } } })
  if (!pedido) { res.status(404).json({ error: 'Pedido no encontrado' }); return }
  const user = req.user as JwtPayload
  if (actorRole(user) === 'vendedor' && pedido.vendedorId !== user.sub) { res.status(403).json({ error: 'No puede consultar este pedido' }); return }
  if (actorRole(user) === 'armador' && pedido.origen === 'AUTOMATION') { res.status(403).json({ error: 'Los pedidos Automation no están disponibles para Armador' }); return }
  res.json(pedido)
})

router.get('/:id/disponibilidad-stock', requirePermission('ale-bet', 'pedidos.availability.read'), async (req, res) => {
  const user = req.user as JwtPayload
  try {
    const result = await prisma.$transaction(async (tx) => {
      const pedido = await lockOrder(tx, String(req.params.id))
      if (pedido.esRemitoManual && ['admin', 'encargado'].includes(actorRole(user) ?? '')) return getOrderAvailability(tx, pedido)
      assertOwnerOrAdmin(pedido, user)
      return getOrderAvailability(tx, pedido)
    })
    res.json(result)
  } catch (error) { errorResponse(error, res) }
})

router.post('/', requirePermission('ale-bet', 'pedidos.create'), async (req, res) => {
  const parsed = createSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() }); return }
  const user = req.user as JwtPayload
  const cliente = await prisma.cliente.findUnique({ where: { id: parsed.data.clienteId } })
  if (!cliente) { res.status(404).json({ error: 'Cliente no encontrado' }); return }
  const pedido = await prisma.$transaction(async (tx) => {
    const created = await tx.pedido.create({ data: { numero: orderNumber(), clienteId: cliente.id, vendedorId: user.sub, estado: 'BORRADOR', items: { create: parsed.data.items } }, include: { cliente: true, items: { include: { producto: true } } } })
    await audit(tx, created.id, user.sub, 'BORRADOR_CREADO', undefined, { clienteId: created.clienteId, items: parsed.data.items })
    return created
  })
  res.status(201).json(pedido)
})

router.patch('/:id', requirePermission('ale-bet', 'pedidos.edit'), async (req, res) => {
  const parsed = editSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() }); return }
  const user = req.user as JwtPayload
  try {
    const result = await idem(user, 'ale-bet.pedido.editar', String(req.params.id), req.method, parsed.data, req.rawHeaders, async (tx) => {
      const pedido = await lockOrder(tx, String(req.params.id)); assertOwnerOrAdmin(pedido, user); assertManualArmadorWorkflow(pedido); assertVersion(pedido, parsed.data.expectedVersion)
      if (!canEditOrder(state(pedido.estado))) throw new ConflictError('Solo se puede editar un pedido BORRADOR o APROBADO')
      const cliente = await tx.cliente.findUnique({ where: { id: parsed.data.clienteId } }); if (!cliente) throw new NotFoundError('Cliente no encontrado')
      if (pedido.estado === 'APROBADO') await releaseActiveReservations(tx, pedido.id)
      await tx.itemPedido.deleteMany({ where: { pedidoId: pedido.id } })
      // Any changed approved order must go through availability and approval
      // again. Keeping it approved would incorrectly preserve an approval for
      // a different set of items.
      const editedApprovedOrder = pedido.estado === 'APROBADO'
      const updated = await tx.pedido.update({
        where: { id: pedido.id },
        data: {
          clienteId: cliente.id,
          version: { increment: 1 },
          ...(editedApprovedOrder ? { estado: 'BORRADOR', aprobadoAt: null } : {}),
          items: { create: parsed.data.items },
        },
        include: { cliente: true, items: { include: { producto: true } } },
      })
      await invalidateRemitos(tx, updated.id, user.sub, 'Pedido editado')
      await audit(
        tx,
        updated.id,
        user.sub,
        editedApprovedOrder ? 'PEDIDO_EDITADO_REQUIERE_REAPROBACION' : 'PEDIDO_EDITADO',
        { estado: pedido.estado, clienteId: pedido.clienteId, items: pedido.items },
        { estado: updated.estado, clienteId: updated.clienteId, items: updated.items },
      )
      return updated
    })
    await syncStockProjectionAfterCommit()
    if (result.replayed) res.setHeader('Idempotency-Replayed', 'true')
    res.json(result.body)
  } catch (error) { errorResponse(error, res) }
})

/**
 * Automation consumes stock when it is confirmed.  An expansion therefore
 * creates fresh item/reservation rows (instead of mutating the consumed
 * reservation) and consumes only the additional quantity.  Keeping separate
 * rows also preserves the exact lot traceability of each correction.
 */
router.post('/:id/ampliaciones', requirePermission('ale-bet', 'pedidos.edit'), async (req, res) => {
  const parsed = expansionSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: 'Debe indicar al menos un producto y una cantidad válida' }); return }
  const user = req.user as JwtPayload
  try {
    const result = await idem(user, 'ale-bet.pedido.ampliar-confirmado', String(req.params.id), req.method, parsed.data, req.rawHeaders, async (tx) => {
      const pedido = await lockOrder(tx, String(req.params.id))
      if (pedido.origen !== 'AUTOMATION' || !['APROBADO', 'DESPACHADO'].includes(pedido.estado)) {
        throw new ConflictError('Solo se pueden ampliar pedidos Automation confirmados pendientes de entrega')
      }
      if (pedido.remitos.some((remito) => remito.estado === 'VIGENTE')) {
        throw new ConflictError('No se puede ampliar un pedido que ya tiene una entrega emitida')
      }
      if (actorRole(user) !== 'admin') throw new ForbiddenError('Solo un administrador puede ampliar pedidos confirmados')
      assertVersion(pedido, parsed.data.expectedVersion)

      const additions = consolidateItems(parsed.data.items)
      const products = await tx.producto.findMany({
        where: { id: { in: additions.map((item) => item.productoId) }, activo: true },
        select: { id: true },
      })
      if (products.length !== additions.length) throw new ConflictError('Uno o más productos ya no están activos')

      // A consumed reservation cannot be reused because its unique allocation
      // identifies the original stock exit.  Each expansion receives its own
      // item row and FEFO reservation, even when it is the same product.
      const newItems = [] as Array<{ id: string; productoId: string; cantidad: number }>
      for (const item of additions) {
        const created = await tx.itemPedido.create({
          data: { pedidoId: pedido.id, productoId: item.productoId, cantidad: item.cantidad },
          select: { id: true, productoId: true, cantidad: true },
        })
        newItems.push(created)
      }
      await reserveFefo(tx, pedido.id, newItems)
      await consumeActiveReservations(tx, pedido.id, user.sub)
      await invalidateRemitos(tx, pedido.id, user.sub, 'Pedido confirmado ampliado')

      const updated = await tx.pedido.update({
        where: { id: pedido.id },
        data: { version: { increment: 1 } },
        include: { cliente: true, items: { include: { producto: true } }, remitos: true },
      })
      await audit(
        tx,
        updated.id,
        user.sub,
        'PEDIDO_CONFIRMADO_AMPLIADO',
        { items: pedido.items.map((item) => ({ productoId: item.productoId, cantidad: item.cantidad })) },
        { additions, items: updated.items.map((item) => ({ productoId: item.productoId, cantidad: item.cantidad })) },
      )
      return updated
    })
    await syncStockProjectionAfterCommit()
    if (result.replayed) res.setHeader('Idempotency-Replayed', 'true')
    res.json(result.body)
  } catch (error) { errorResponse(error, res) }
})

/**
 * A confirmed Automation order has already consumed its stock.  This endpoint
 * receives the desired final quantities and reconciles only the difference:
 * increases allocate fresh FEFO stock and decreases return the exact consumed
 * reservation before reducing the order line.
 */
router.post('/:id/ajustes', requirePermission('ale-bet', 'pedidos.edit'), async (req, res) => {
  const parsed = adjustmentSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: 'Debe indicar las cantidades finales del pedido' }); return }
  const user = req.user as JwtPayload
  try {
    const result = await idem(user, 'ale-bet.pedido.ajustar-confirmado', String(req.params.id), req.method, parsed.data, req.rawHeaders, async (tx) => {
      const pedido = await lockOrder(tx, String(req.params.id))
      if (pedido.origen !== 'AUTOMATION' || !['APROBADO', 'DESPACHADO'].includes(pedido.estado)) {
        throw new ConflictError('Solo se pueden ajustar pedidos Automation confirmados pendientes de entrega')
      }
      if (pedido.remitos.some((remito) => remito.estado === 'VIGENTE')) {
        throw new ConflictError('No se puede ajustar un pedido que ya tiene una entrega emitida')
      }
      if (actorRole(user) !== 'admin') throw new ForbiddenError('Solo un administrador puede ajustar pedidos confirmados')
      assertVersion(pedido, parsed.data.expectedVersion)

      const targets = consolidateAdjustmentTargets(parsed.data.items)
      const targetByProduct = new Map(targets.map((item) => [item.productoId, item.cantidad]))
      const currentByProduct = new Map<string, number>()
      const deliveredByProduct = new Map<string, number>()
      for (const item of pedido.items) {
        currentByProduct.set(item.productoId, (currentByProduct.get(item.productoId) ?? 0) + item.cantidad)
        deliveredByProduct.set(item.productoId, (deliveredByProduct.get(item.productoId) ?? 0) + item.cantidadEntregada)
      }

      for (const [productoId, delivered] of deliveredByProduct) {
        if ((targetByProduct.get(productoId) ?? 0) < delivered) {
          throw new ConflictError('La cantidad final no puede ser menor que la ya entregada')
        }
      }

      const additions = targets
        .map((item) => ({ ...item, cantidad: item.cantidad - (currentByProduct.get(item.productoId) ?? 0) }))
        .filter((item) => item.cantidad > 0)
      const reductions = [...currentByProduct.entries()]
        .map(([productoId, cantidad]) => ({ productoId, cantidad: cantidad - (targetByProduct.get(productoId) ?? 0) }))
        .filter((item) => item.cantidad > 0)
      if (additions.length === 0 && reductions.length === 0) {
        throw new ConflictError('No se detectaron cambios en las cantidades del pedido')
      }
      if (reductions.length > 0 && !parsed.data.motivo) {
        throw new ConflictError('Indicá el motivo del ajuste que repone stock')
      }

      if (additions.length > 0) {
        const products = await tx.producto.findMany({
          where: { id: { in: additions.map((item) => item.productoId) }, activo: true },
          select: { id: true },
        })
        if (products.length !== additions.length) throw new ConflictError('Uno o más productos ya no están activos')
      }

      if (reductions.length > 0) {
        const itemReductions = planConfirmedOrderItemReduction(pedido, reductions)
        await returnConsumedReservations(
          tx,
          pedido.id,
          user.sub,
          itemReductions.map(({ itemId, ...item }) => ({ ...item, itemPedidoId: itemId })),
          parsed.data.motivo ?? 'Ajuste de pedido confirmado',
        )
        await applyConfirmedOrderItemReduction(tx, pedido, itemReductions)
      }
      if (additions.length > 0) {
        const newItems = [] as Array<{ id: string; productoId: string; cantidad: number }>
        for (const item of additions) {
          const created = await tx.itemPedido.create({
            data: { pedidoId: pedido.id, productoId: item.productoId, cantidad: item.cantidad },
            select: { id: true, productoId: true, cantidad: true },
          })
          newItems.push(created)
        }
        await reserveFefo(tx, pedido.id, newItems)
        await consumeActiveReservations(tx, pedido.id, user.sub)
      }

      const updated = await tx.pedido.update({
        where: { id: pedido.id },
        data: { version: { increment: 1 } },
        include: { cliente: true, items: { include: { producto: true } }, remitos: true },
      })
      await audit(
        tx,
        updated.id,
        user.sub,
        'PEDIDO_CONFIRMADO_AJUSTADO',
        { items: [...currentByProduct.entries()].map(([productoId, cantidad]) => ({ productoId, cantidad })) },
        { items: targets, additions, reductions },
        parsed.data.motivo,
      )
      return updated
    })
    await syncStockProjectionAfterCommit()
    if (result.replayed) res.setHeader('Idempotency-Replayed', 'true')
    res.json(result.body)
  } catch (error) { errorResponse(error, res) }
})

router.put('/:id/aprobar', requirePermission('ale-bet', 'pedidos.approve'), async (req, res) => {
  const parsed = approvalSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: 'fingerprint y expectedVersion son requeridos' }); return }
  const user = req.user as JwtPayload
  try {
    const result = await idem(user, 'ale-bet.pedido.aprobar', String(req.params.id), req.method, parsed.data, req.rawHeaders, async (tx) => {
      const pedido = await lockOrder(tx, String(req.params.id)); assertOwnerOrAdmin(pedido, user); assertManualArmadorWorkflow(pedido); assertVersion(pedido, parsed.data.expectedVersion)
      if (pedido.estado !== 'BORRADOR') throw new ConflictError('Solo se puede aprobar un pedido BORRADOR')
      if (pedido.cliente.estado !== 'VALIDADO') throw new ConflictError('El cliente está PENDIENTE_CLIENTE y debe validarse antes de aprobar')
      const availability = await getOrderAvailability(tx, pedido)
      if (availability.status === 'INSUFICIENTE') throw new StockConflictError('Stock insuficiente para aprobar el pedido')
      if (availability.fingerprint !== parsed.data.fingerprint) throw new ConflictError('La disponibilidad cambió; obtené una nueva sugerencia antes de aprobar')
      if (JSON.stringify(availability.transferencias) !== JSON.stringify(parsed.data.transferencias)) {
        throw new ConflictError('Las transferencias confirmadas no coinciden con la sugerencia vigente')
      }
      for (const transfer of parsed.data.transferencias) {
        await transferInternal(tx, { ...transfer, actorId: user.sub, idempotencyKey: `pedido:${pedido.id}:${parsed.data.fingerprint}:${transfer.loteId}` })
      }
      await reserveSelectedLots(tx, pedido.id, pedido.items, parsed.data.selecciones)
      const updated = await tx.pedido.update({ where: { id: pedido.id }, data: { estado: 'APROBADO', aprobadoAt: new Date(), version: { increment: 1 } }, include: { cliente: true, items: { include: { producto: true } } } })
      await audit(tx, updated.id, user.sub, 'PEDIDO_APROBADO', { estado: pedido.estado }, { estado: updated.estado })
      return updated
    })
    await syncStockProjectionAfterCommit()
    if (result.replayed) res.setHeader('Idempotency-Replayed', 'true')
    res.json(result.body)
    if (!result.replayed) sseManager.emitToRole('armador', 'pedido:aprobado', { pedidoId: String(req.params.id), timestamp: new Date().toISOString() })
  } catch (error) { errorResponse(error, res) }
})

router.put('/:id/tomar', requirePermission('ale-bet', 'pedidos.take'), async (req, res) => {
  const parsed = versionSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: 'expectedVersion es requerido' }); return }
  const user = req.user as JwtPayload
  try {
    const result = await idem(user, 'ale-bet.pedido.tomar', String(req.params.id), req.method, parsed.data, req.rawHeaders, async (tx) => {
      const pedido = await lockOrder(tx, String(req.params.id)); assertManualArmadorWorkflow(pedido); assertVersion(pedido, parsed.data.expectedVersion)
      if (!canTransitionOrder(state(pedido.estado), 'EN_ARMADO')) throw new ConflictError('Solo se puede tomar un pedido APROBADO')
      const updated = await tx.pedido.update({ where: { id: pedido.id }, data: { estado: 'EN_ARMADO', armadorId: user.sub, version: { increment: 1 } }, include: { cliente: true, items: { include: { producto: true } } } })
      await audit(tx, updated.id, user.sub, 'PEDIDO_TOMADO', { estado: pedido.estado }, { estado: updated.estado })
      return updated
    })
    if (result.replayed) res.setHeader('Idempotency-Replayed', 'true')
    res.json(result.body)
  } catch (error) { errorResponse(error, res) }
})

router.put('/:id/items/:itemId/completar', requirePermission('ale-bet', 'pedidos.complete_items'), async (req, res) => {
  const parsed = versionSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: 'expectedVersion es requerido' }); return }
  const user = req.user as JwtPayload
  try {
    const result = await prisma.$transaction(async (tx): Promise<{ body: Prisma.JsonValue | unknown; replayed: boolean }> => {
      const locked = await lockOrder(tx, String(req.params.id))
      assertManualArmadorWorkflow(locked)
      if (locked.estado !== 'EN_ARMADO') throw new ConflictError('Solo se pueden completar items de un pedido EN_ARMADO')
      assertAssignedArmadorOrSupervisor(locked, user)
      const item = locked.items.find((entry) => entry.id === String(req.params.itemId)); if (!item) throw new NotFoundError('Item no encontrado')
      const acquisition = await acquireAuthorizedIdempotency(tx, user, 'ale-bet.pedido.item.completar', `${locked.id}:${item.id}`, req.method, parsed.data, req.rawHeaders)
      if (acquisition.replayed) return { body: acquisition.body, replayed: true }
      assertVersion(locked, parsed.data.expectedVersion)
      
      const nuevoEstado = !item.completado
      await tx.itemPedido.update({ where: { id: item.id }, data: { completado: nuevoEstado } })
      const updated = await tx.pedido.update({ where: { id: locked.id }, data: { version: { increment: 1 } }, include: { cliente: true, items: { include: { producto: true } } } })
      await audit(tx, updated.id, user.sub, nuevoEstado ? 'ITEM_PREPARADO' : 'ITEM_DESMARCADO', undefined, { itemId: item.id })
      await completeAuthorizedIdempotency(tx, acquisition, updated)
      return { body: updated, replayed: false }
    })
    if (result.replayed) res.setHeader('Idempotency-Replayed', 'true')
    res.json(result.body)
  } catch (error) { errorResponse(error, res) }
})

router.put('/:id/preparar', requirePermission('ale-bet', 'pedidos.prepare'), async (req, res) => {
  const parsed = versionSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: 'expectedVersion es requerido' }); return }
  const user = req.user as JwtPayload
  try {
    const result = await prisma.$transaction(async (tx): Promise<{ body: Prisma.JsonValue | unknown; replayed: boolean }> => {
      const locked = await lockOrder(tx, String(req.params.id))
      assertManualArmadorWorkflow(locked)
      assertAssignedArmadorOrSupervisor(locked, user)
      if (locked.estado === 'PREPARADO') {
        const acquisition = await acquireAuthorizedIdempotency(tx, user, 'ale-bet.pedido.preparar', locked.id, req.method, parsed.data, req.rawHeaders)
        if (acquisition.replayed) return { body: acquisition.body, replayed: true }
        assertVersion(locked, parsed.data.expectedVersion)
        return { body: locked, replayed: false }
      }
      assertVersion(locked, parsed.data.expectedVersion)
      if (!canTransitionOrder(state(locked.estado), 'PREPARADO')) throw new ConflictError('Solo se puede preparar un pedido EN_ARMADO')
      if (!locked.items.every((item) => item.completado)) throw new ConflictError('Todos los items deben estar completados antes de preparar')
      const acquisition = await acquireAuthorizedIdempotency(tx, user, 'ale-bet.pedido.preparar', locked.id, req.method, parsed.data, req.rawHeaders)
      if (acquisition.replayed) return { body: acquisition.body, replayed: true }
      const updated = await tx.pedido.update({ where: { id: locked.id }, data: { estado: 'PREPARADO', preparadoAt: new Date(), version: { increment: 1 } }, include: { cliente: true, items: { include: { producto: true } } } })
      await audit(tx, updated.id, user.sub, 'PEDIDO_PREPARADO', { estado: locked.estado }, { estado: updated.estado })
      await completeAuthorizedIdempotency(tx, acquisition, updated)
      return { body: updated, replayed: false }
    })
    if (result.replayed) res.setHeader('Idempotency-Replayed', 'true')
    res.json(result.body)
  } catch (error) { errorResponse(error, res) }
})

router.put('/:id/cancelar', requirePermission('ale-bet', 'pedidos.cancel'), async (req, res) => {
  const parsed = cancelSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() }); return }
  const user = req.user as JwtPayload
  try {
    const response = await idem(user, 'ale-bet.pedido.cancelar', String(req.params.id), req.method, parsed.data, req.rawHeaders, async (tx) => {
      const pedido = await lockOrder(tx, String(req.params.id)); assertOwnerOrAdmin(pedido, user); assertManualArmadorWorkflow(pedido); assertVersion(pedido, parsed.data.expectedVersion)
      if (!canCancelOrder(state(pedido.estado))) throw new ConflictError('No se puede cancelar un pedido DESPACHADO o CANCELADO')
      if (pedido.estado === 'PREPARADO' && actorRole(user) !== 'admin') throw new ForbiddenError('El vendedor no puede cancelar un pedido PREPARADO')
      if (actorRole(user) === 'vendedor' && !canVendorCancelDirectly(state(pedido.estado)) && pedido.estado !== 'EN_ARMADO') throw new ForbiddenError('El vendedor solo puede cancelar directamente pedidos BORRADOR o APROBADO')
      if (!['BORRADOR', 'APROBADO', 'EN_ARMADO', 'PREPARADO'].includes(pedido.estado)) throw new ConflictError('Estado de pedido no cancelable')
      if (pedido.estado === 'BORRADOR') {
        await tx.itemPedido.deleteMany({ where: { pedidoId: pedido.id } })
        await tx.pedido.delete({ where: { id: pedido.id } })
        return { discarded: true, requested: false, pedidoId: pedido.id }
      }
      if (pedido.estado === 'EN_ARMADO') {
        if (!parsed.data.motivo) throw new ConflictError('La solicitud de cancelación EN_ARMADO exige motivo')
        const updated = await tx.pedido.update({ where: { id: pedido.id }, data: { cancelacionSolicitadaAt: new Date(), cancelacionSolicitadaPor: user.sub, motivoCancelacion: parsed.data.motivo, version: { increment: 1 } }, include: { cliente: true, items: { include: { producto: true } } } })
        await audit(tx, updated.id, user.sub, 'CANCELACION_SOLICITADA', undefined, { estado: updated.estado }, parsed.data.motivo)
        return { requested: true, pedido: updated }
      }
      await releaseActiveReservations(tx, pedido.id)
      const updated = await tx.pedido.update({ where: { id: pedido.id }, data: { estado: 'CANCELADO', canceladoAt: new Date(), motivoCancelacion: parsed.data.motivo, version: { increment: 1 } }, include: { cliente: true, items: { include: { producto: true } } } })
      await invalidateRemitos(tx, updated.id, user.sub, 'Pedido cancelado')
      await audit(tx, updated.id, user.sub, 'PEDIDO_CANCELADO', { estado: pedido.estado }, { estado: updated.estado }, parsed.data.motivo)
      return { requested: false, pedido: updated }
    })
    if (response.replayed) res.setHeader('Idempotency-Replayed', 'true')
    res.status((response.body as { requested?: boolean }).requested ? 202 : 200).json(response.body)
  } catch (error) { errorResponse(error, res) }
})

router.put('/:id/confirmar-cancelacion', requirePermission('ale-bet', 'pedidos.confirm_cancel'), async (req, res) => {
  const parsed = cancelSchema.safeParse(req.body)
  if (!parsed.success || !parsed.data.motivo) { res.status(400).json({ error: 'expectedVersion y motivo son requeridos' }); return }
  const user = req.user as JwtPayload
  try {
    const result = await idem(user, 'ale-bet.pedido.confirmar-cancelacion', String(req.params.id), req.method, parsed.data, req.rawHeaders, async (tx) => {
      const pedido = await lockOrder(tx, String(req.params.id)); assertManualArmadorWorkflow(pedido); assertAssignedArmadorOrSupervisor(pedido, user); assertVersion(pedido, parsed.data.expectedVersion)
      if (pedido.estado !== 'EN_ARMADO' || !pedido.cancelacionSolicitadaAt) throw new ConflictError('No hay una solicitud de cancelación EN_ARMADO pendiente')
      await releaseActiveReservations(tx, pedido.id)
      const updated = await tx.pedido.update({ where: { id: pedido.id }, data: { estado: 'CANCELADO', canceladoAt: new Date(), motivoCancelacion: parsed.data.motivo, version: { increment: 1 } }, include: { cliente: true, items: { include: { producto: true } } } })
      await invalidateRemitos(tx, updated.id, user.sub, 'Pedido cancelado durante armado')
      await audit(tx, updated.id, user.sub, 'CANCELACION_CONFIRMADA', { estado: pedido.estado }, { estado: updated.estado }, parsed.data.motivo)
      return updated
    })
    if (result.replayed) res.setHeader('Idempotency-Replayed', 'true')
    res.json(result.body)
  } catch (error) { errorResponse(error, res) }
})

router.post('/:id/despachar', requirePermission('ale-bet', 'pedidos.dispatch'), async (req, res) => {
  const parsed = versionSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: 'expectedVersion es requerido' }); return }
  const user = req.user as JwtPayload
  try {
    const result = await idem(user, 'ale-bet.pedido.despachar', String(req.params.id), req.method, parsed.data, req.rawHeaders, async (tx) => {
      const pedido = await lockOrder(tx, String(req.params.id)); assertManualArmadorWorkflow(pedido); assertAssignedArmadorOrSupervisor(pedido, user); assertVersion(pedido, parsed.data.expectedVersion)
      const remito = await tx.remito.findFirst({ where: { pedidoId: pedido.id, estado: 'VIGENTE' } })
      if (!canConfirmDispatch(state(pedido.estado), Boolean(remito))) throw new ConflictError('El descuento requiere pedido PREPARADO y remito vigente')
      await consumeActiveReservations(tx, pedido.id, user.sub)
      const updated = await tx.pedido.update({ where: { id: pedido.id }, data: { estado: 'DESPACHADO', despachadoAt: new Date(), version: { increment: 1 } }, include: { cliente: true, items: { include: { producto: true } } } })
      await audit(tx, updated.id, user.sub, 'STOCK_DESCONTADO', { estado: pedido.estado }, { estado: updated.estado })
      return updated
    })
    await syncStockProjectionAfterCommit()
    if (result.replayed) res.setHeader('Idempotency-Replayed', 'true')
    res.json(result.body)
  } catch (error) { errorResponse(error, res) }
})

router.post('/:id/devoluciones', requirePermission('ale-bet', 'pedidos.return'), async (req, res) => {
  const parsed = returnSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: 'Debe indicar cantidades a devolver y un motivo de al menos 3 caracteres' }); return }
  const user = req.user as JwtPayload
  try {
    const result = await idem(user, 'ale-bet.pedido.devolver', String(req.params.id), req.method, parsed.data, req.rawHeaders, async (tx) => {
      const pedido = await lockOrder(tx, String(req.params.id))
      // Automation consumes stock at confirmation.  It has no armador, so a
      // supervisor may register a customer return directly from that order.
      if (pedido.origen === 'MANUAL') assertAssignedArmadorOrSupervisor(pedido, user)
      else if (actorRole(user) !== 'admin' && actorRole(user) !== 'encargado') throw new ForbiddenError('Solo un supervisor puede registrar devoluciones de pedidos confirmados')
      assertVersion(pedido, parsed.data.expectedVersion)
      if (!canReturnConsumedOrder(pedido.origen, state(pedido.estado))) throw new ConflictError('El pedido todavía no tiene stock descontado para devolver')
      await returnConsumedReservations(tx, pedido.id, user.sub, parsed.data.items, parsed.data.motivo)
      const updated = await tx.pedido.update({
        where: { id: pedido.id },
        data: { version: { increment: 1 } },
        include: { cliente: true, items: { include: { producto: true } } },
      })
      await audit(tx, updated.id, user.sub, 'DEVOLUCION_REGISTRADA', undefined, { items: parsed.data.items }, parsed.data.motivo)
      return updated
    })
    await syncStockProjectionAfterCommit()
    if (result.replayed) res.setHeader('Idempotency-Replayed', 'true')
    res.json(result.body)
  } catch (error) { errorResponse(error, res) }
})

export default router
