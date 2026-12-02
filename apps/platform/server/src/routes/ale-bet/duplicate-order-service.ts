import { createHash } from 'node:crypto'
import { Prisma } from '@platform/db'
import { releaseActiveReservations, returnConsumedReservations } from './reservas-service'

type Tx = Prisma.TransactionClient
const orderInclude = { items: { include: { producto: { select: { nombre: true } } } }, remitos: { select: { estado: true }, orderBy: { id: 'asc' } } } satisfies Prisma.PedidoInclude
type Order = Prisma.PedidoGetPayload<{ include: typeof orderInclude }>

export const DUPLICATE_ORDER_ACTION = 'PEDIDO_DUPLICADO_ANULADO'

export class DuplicateOrderConflict extends Error {}

function quantities(items: Array<{ productoId: string; cantidad: number }>): string {
  const totals = new Map<string, number>()
  for (const item of items) totals.set(item.productoId, (totals.get(item.productoId) ?? 0) + item.cantidad)
  return JSON.stringify([...totals].sort(([left], [right]) => left.localeCompare(right)))
}

async function order(tx: Tx, id: string): Promise<Order> {
  const found = await tx.pedido.findUnique({ where: { id }, include: orderInclude })
  if (!found) throw new DuplicateOrderConflict('Pedido no encontrado')
  if (found.esRemitoManual) throw new DuplicateOrderConflict('Los remitos manuales se corrigen desde Remitos')
  if (found.estado === 'CANCELADO') throw new DuplicateOrderConflict('El pedido ya está anulado')
  return found
}

async function returnPlan(tx: Tx, pedido: Order) {
  const [reservations, movements] = await Promise.all([
    tx.reservaStock.findMany({ where: { pedidoId: pedido.id }, include: { lote: { select: { productoId: true, numero: true } } }, orderBy: { id: 'asc' } }),
    tx.movimientoStock.findMany({ where: { pedidoId: pedido.id, tipo: { in: ['SALIDA_PEDIDO', 'DEVOLUCION_PEDIDO'] } }, orderBy: { id: 'asc' } }),
  ])
  const consumed = reservations.filter((entry) => entry.estado === 'CONSUMIDA')
  const byId = new Map(consumed.map((entry) => [entry.id, entry]))
  for (const movement of movements) {
    const reservation = movement.reservaId ? byId.get(movement.reservaId) : undefined
    if (!reservation || reservation.loteId !== movement.loteId || reservation.lote.productoId !== movement.productoId
      || (movement.tipo === 'SALIDA_PEDIDO'
        ? movement.cantidad >= 0 || movement.origenUbicacionId !== reservation.ubicacionId
        : movement.cantidad <= 0 || movement.destinoUbicacionId !== reservation.ubicacionId)) {
      throw new DuplicateOrderConflict('La evidencia de stock del pedido requiere revisión antes de anularlo')
    }
  }
  const returns = consumed.map((reservation) => {
    const evidence = movements.filter((entry) => entry.reservaId === reservation.id)
    const outgoing = -evidence.filter((entry) => entry.tipo === 'SALIDA_PEDIDO').reduce((sum, entry) => sum + entry.cantidad, 0)
    const returned = evidence.filter((entry) => entry.tipo === 'DEVOLUCION_PEDIDO').reduce((sum, entry) => sum + entry.cantidad, 0)
    if (outgoing !== reservation.cantidad || returned > outgoing) throw new DuplicateOrderConflict('Los movimientos no coinciden con las reservas consumidas')
    return { reservaId: reservation.id, productoId: reservation.lote.productoId, loteId: reservation.loteId, lote: reservation.lote.numero, ubicacionId: reservation.ubicacionId, cantidad: outgoing - returned }
  })
  const products = new Map<string, { productoId: string; nombre: string; cantidad: number }>()
  for (const entry of returns) {
    if (entry.cantidad === 0) continue
    const item = pedido.items.find((candidate) => candidate.productoId === entry.productoId)
    if (!item) throw new DuplicateOrderConflict('Una reserva consumida no corresponde a los productos del pedido')
    const previous = products.get(entry.productoId)
    products.set(entry.productoId, { productoId: entry.productoId, nombre: item.producto.nombre, cantidad: (previous?.cantidad ?? 0) + entry.cantidad })
  }
  const active = reservations.filter((entry) => entry.estado === 'ACTIVA')
  const productos = [...products.values()].sort((left, right) => left.nombre.localeCompare(right.nombre))
  const fingerprint = createHash('sha256').update(JSON.stringify({ id: pedido.id, version: pedido.version, returns, active, remitos: pedido.remitos })).digest('hex')
  return { productos, totalUnidades: productos.reduce((sum, entry) => sum + entry.cantidad, 0), reservasALiberar: active.reduce((sum, entry) => sum + entry.cantidad, 0), fingerprint, lotes: returns.filter((entry) => entry.cantidad > 0) }
}

export async function previewDuplicateOrder(tx: Tx, pedidoId: string) {
  const pedido = await order(tx, pedidoId)
  const plan = await returnPlan(tx, pedido)
  const candidates = await tx.pedido.findMany({ where: { clienteId: pedido.clienteId, id: { not: pedido.id }, estado: { not: 'CANCELADO' }, esRemitoManual: false }, include: { items: { select: { productoId: true, cantidad: true } } }, orderBy: { createdAt: 'desc' } })
  return {
    pedidoId, version: pedido.version, ...plan,
    bloqueo: pedido.remitos.some((entry) => entry.estado === 'VIGENTE') ? 'El pedido tiene un remito vigente. Resolvé primero su corrección desde Remitos.' : null,
    originales: candidates.filter((candidate) => quantities(candidate.items) === quantities(pedido.items)).map((candidate) => ({ id: candidate.id, numero: candidate.numero, createdAt: candidate.createdAt })),
  }
}

export async function cancelDuplicateOrder(tx: Tx, input: { pedidoId: string; originalId: string; expectedVersion: number; fingerprint: string; motivo: string; actorId: string; actorName: string }) {
  if (input.pedidoId === input.originalId) throw new DuplicateOrderConflict('El pedido original debe ser distinto del duplicado')
  const ids = [input.pedidoId, input.originalId].sort()
  await tx.$queryRaw(Prisma.sql`SELECT id FROM "ale_bet"."Pedido" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`)
  const [pedido, original] = await Promise.all([order(tx, input.pedidoId), order(tx, input.originalId)])
  if (pedido.version !== input.expectedVersion) throw new DuplicateOrderConflict('El pedido cambió; actualizá la vista previa')
  if (pedido.clienteId !== original.clienteId || quantities(pedido.items) !== quantities(original.items)) throw new DuplicateOrderConflict('El original debe ser del mismo cliente y contener los mismos productos y cantidades')
  if (pedido.remitos.some((entry) => entry.estado === 'VIGENTE')) throw new DuplicateOrderConflict('El pedido tiene un remito vigente. Resolvé primero su corrección desde Remitos.')
  await tx.$queryRaw(Prisma.sql`SELECT id FROM "ale_bet"."ReservaStock" WHERE "pedidoId" = ${pedido.id} ORDER BY id FOR UPDATE`)
  const plan = await returnPlan(tx, pedido)
  if (plan.fingerprint !== input.fingerprint) throw new DuplicateOrderConflict('Los descuentos del pedido cambiaron; actualizá la vista previa')
  if (plan.lotes.length > 0) {
    const lotIds = [...new Set(plan.lotes.map((entry) => entry.loteId))]
    await tx.$queryRaw(Prisma.sql`
      SELECT lote.id, saldo.id FROM "ale_bet"."Lote" AS lote
      JOIN "ale_bet"."SaldoStock" AS saldo ON saldo."loteId" = lote.id
      WHERE lote.id IN (${Prisma.join(lotIds)})
      ORDER BY lote."productoId", lote.id, saldo.id FOR UPDATE OF lote, saldo
    `)
  }
  await releaseActiveReservations(tx, pedido.id)
  if (plan.productos.length > 0) await returnConsumedReservations(tx, pedido.id, input.actorId, plan.productos, input.motivo)
  await tx.itemPedido.updateMany({ where: { pedidoId: pedido.id }, data: { cantidadEntregada: 0, completado: false } })
  const motivo = `Pedido duplicado de ${original.numero}: ${input.motivo}`
  const updated = await tx.pedido.update({ where: { id: pedido.id }, data: { estado: 'CANCELADO', motivoCancelacion: motivo, canceladoAt: new Date(), cancelacionSolicitadaAt: null, cancelacionSolicitadaPor: null, version: { increment: 1 } }, include: { cliente: true, items: { include: { producto: true } }, remitos: true, auditorias: true } })
  const audit = await tx.pedidoAuditoria.create({ data: { pedidoId: pedido.id, actorId: input.actorId, accion: DUPLICATE_ORDER_ACTION, motivo: input.motivo, anterior: { estado: pedido.estado, version: pedido.version }, nuevo: { pedidoOriginalId: original.id, pedidoOriginalNumero: original.numero, anuladoPor: input.actorName, estado: 'CANCELADO', productosRepuestos: plan.productos, lotes: plan.lotes, unidadesRepuestas: plan.totalUnidades, reservasLiberadas: plan.reservasALiberar, sinSegundaEntregaFisica: true } } })
  return { pedido: { ...updated, auditorias: [...updated.auditorias, audit] }, original: { id: original.id, numero: original.numero }, unidadesRepuestas: plan.totalUnidades, productosRepuestos: plan.productos }
}
