import type { Prisma } from '@platform/db'
export class ActaLotConflict extends Error {}
export async function corregirLoteActa(tx: Prisma.TransactionClient, input: { actaId: string; itemId: string; loteAnterior: string; loteNuevo: string; motivo: string; actorId: string }) {
  // Existing writers do not all share an advisory lock. This short table lock
  // excludes concurrent inventory mutations while validating historical evidence.
  await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`
  await tx.$queryRaw`SELECT id FROM deposito.acta_items WHERE id = ${input.itemId} FOR UPDATE`
  await tx.$executeRaw`LOCK TABLE deposito.inventario_drogas IN ACCESS EXCLUSIVE MODE`
  const item = await tx.actaItem.findUnique({ where: { id: input.itemId } })
  if (!item || item.actaId !== input.actaId || item.categoria !== 'droga' || !item.productoId) throw new ActaLotConflict('Seleccioná un ingreso de droga asociado al catálogo.')
  if (item.lote !== input.loteAnterior || item.lote === input.loteNuevo) throw new ActaLotConflict('El lote cambió o coincide con el actual. Actualizá el ingreso.')
  const cantidad = item.cantidadDistribuida
  if (!(cantidad > 0)) throw new ActaLotConflict('La corrección auditada requiere un ingreso ya distribuido.')
  if (cantidad > 0) {
    const rows = await tx.inventarioDroga.findMany({ where: { productoId: item.productoId, lote: { in: [item.lote, input.loteNuevo] } }, orderBy: { id: 'asc' } })
    const source = rows.filter(row => row.lote === item.lote)
    const target = rows.filter(row => row.lote === input.loteNuevo)
    if (source.length !== 1 || target.length > 1 || Math.abs(source[0].cantidad - cantidad) > 0.0001) throw new ActaLotConflict('No se pudo identificar un saldo de origen suficiente y único.')
    const movimientos = await tx.movimiento.findMany({ where: { categoria: 'droga', lote: item.lote, OR: [{ productoId: item.productoId }, { productoNombre: { equals: item.productoNombre, mode: 'insensitive' } }] } })
    if (!movimientos.length || movimientos.some(m => m.tipo !== 'ingreso_acta' || m.referenciaId !== item.id || m.referenciaTipo !== 'acta_item') || Math.abs(movimientos.reduce((sum, m) => sum + m.cantidad, 0) - cantidad) > 0.0001) throw new ActaLotConflict('El lote tiene otros ingresos, consumos o correcciones. Requiere conciliación antes de cambiarlo.')
    const sourceRow = source[0]
    if (sourceRow.vencimiento?.getTime() !== item.vencimiento?.getTime()) throw new ActaLotConflict('El vencimiento de origen no coincide con el acta.')
    const targetRow = target[0]
    if (targetRow && targetRow.vencimiento?.getTime() !== item.vencimiento?.getTime()) throw new ActaLotConflict('El lote de destino tiene otro vencimiento.')
    await tx.inventarioDroga.update({ where: { id: sourceRow.id }, data: { cantidad: { decrement: cantidad } } })
    if (targetRow) await tx.inventarioDroga.update({ where: { id: targetRow.id }, data: { cantidad: { increment: cantidad } } })
    else await tx.inventarioDroga.create({ data: { productoId: item.productoId, nombre: item.productoNombre, lote: input.loteNuevo, vencimiento: item.vencimiento, cantidad } })
    for (const [lote, delta] of [[item.lote, -cantidad], [input.loteNuevo, cantidad]] as const) {
      await tx.movimiento.create({ data: { tipo: 'ajuste_manual', categoria: 'droga', productoId: item.productoId, productoNombre: item.productoNombre, lote, cantidad: delta, referenciaId: item.id, referenciaTipo: 'acta_item', justificacion: `Corrección de lote ${item.lote} → ${input.loteNuevo}: ${input.motivo}`, createdBy: input.actorId } })
    }
  }
  return tx.actaItem.update({ where: { id: item.id }, data: { lote: input.loteNuevo } })
}
