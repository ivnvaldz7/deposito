import { Prisma, type OrdenProduccion } from '@platform/db'
import { resolveCanonicalProductName } from '../lib/producto-catalogo'
import { resolveUniqueFrascoCandidate } from '../routes/shared/frasco-inventory-resolution'
import { descomponerTotalFrasco } from '../lib/frasco-stock'
import { isOpeningDrugLot } from './droga-inventory-service'

type OrdenStockData = Pick<OrdenProduccion, 'id' | 'productoId' | 'categoria' | 'productoNombre' | 'mercado' | 'cantidad'> & {
  loteIdPreferido?: string
  justificacion?: string
}

export class OrdenStockError extends Error {
  constructor(readonly code: 'STOCK_INSUFICIENTE' | 'PRODUCTO_SIN_INVENTARIO' | 'MERCADO_REQUERIDO' | 'LOTE_NO_DISPONIBLE', message: string) {
    super(message)
    this.name = 'OrdenStockError'
  }
}

export type OrdenStockOutcome = {
  cantidadDescontada: number
}

function sameProductName(left: string, right: string): boolean {
  return resolveCanonicalProductName(left) === resolveCanonicalProductName(right)
}

export async function descontarStockOrden(tx: Prisma.TransactionClient, orden: OrdenStockData, actorId: string): Promise<OrdenStockOutcome> {
  const { categoria, productoNombre, productoId, cantidad, mercado, loteIdPreferido, justificacion } = orden

  if (categoria === 'droga') {
    const where = productoId
      ? Prisma.sql`producto_id = ${productoId}`
      : Prisma.sql`nombre = ${productoNombre}`
    const lots = await tx.$queryRaw<Array<{ id: string; cantidad: number; lote: string | null }>>(Prisma.sql`
      SELECT id, cantidad, lote
      FROM deposito.inventario_drogas
      WHERE ${where} AND cantidad > 0
      ORDER BY CASE WHEN lote = 'APERTURA-SIN-LOTE' THEN 1 ELSE 0 END, CASE WHEN vencimiento IS NULL THEN 1 ELSE 0 END, vencimiento ASC, id ASC
      FOR UPDATE
    `)
    const loteElegido = loteIdPreferido ? lots.find((lot) => lot.id === loteIdPreferido) : undefined
    if (loteIdPreferido && !loteElegido) {
      throw new OrdenStockError('LOTE_NO_DISPONIBLE', 'El lote seleccionado ya no tiene saldo disponible para esta droga')
    }
    const lotsInOrder = loteElegido
      ? [loteElegido, ...lots.filter((lot) => lot.id !== loteElegido.id)]
      : lots
    const available = lotsInOrder.reduce((sum, lot) => sum + lot.cantidad, 0)
    const cantidadADescontar = Math.min(available, cantidad)

    let remaining = cantidadADescontar
    for (const lot of lotsInOrder) {
      if (remaining <= 0) break
      const taken = Math.min(lot.cantidad, remaining)
      const cantidadFinalDelLote = lot.cantidad - taken
      if (cantidadFinalDelLote > 0 || !isOpeningDrugLot(lot.lote)) {
        await tx.inventarioDroga.update({ where: { id: lot.id }, data: { cantidad: cantidadFinalDelLote } })
      } else {
        await tx.inventarioDroga.delete({ where: { id: lot.id } })
      }
      await tx.movimiento.create({ data: {
        tipo: 'egreso_orden', categoria, productoNombre, lote: lot.lote, cantidad: -taken,
        referenciaId: orden.id, referenciaTipo: 'orden', productoId: productoId ?? null, justificacion, createdBy: actorId,
      } })
      remaining -= taken
    }
    return { cantidadDescontada: cantidadADescontar }
  }

  if (categoria === 'estuche' || categoria === 'etiqueta') {
    if (!mercado) throw new OrdenStockError('MERCADO_REQUERIDO', `El mercado es obligatorio para ${categoria}s`)
    const target = categoria === 'estuche'
      ? productoId
        ? await tx.inventarioEstuche.findFirst({ where: { productoId, mercado }, select: { id: true, cantidad: true } })
        : (await tx.inventarioEstuche.findMany({ where: { mercado }, select: { id: true, articulo: true, cantidad: true } })).find((row) => sameProductName(row.articulo, productoNombre)) ?? null
      : productoId
        ? await tx.inventarioEtiqueta.findFirst({ where: { productoId, mercado }, select: { id: true, cantidad: true } })
        : (await tx.inventarioEtiqueta.findMany({ where: { mercado }, select: { id: true, articulo: true, cantidad: true } })).find((row) => sameProductName(row.articulo, productoNombre)) ?? null
    // Un artículo recién creado puede no tener aún una fila de inventario. En
    // lugar de rechazar la orden, se conserva pendiente hasta poder entregarlo.
    if (!target) return { cantidadDescontada: 0 }
    const cantidadADescontar = Math.min(target.cantidad, cantidad)
    if (cantidadADescontar <= 0) return { cantidadDescontada: 0 }
    const updated = categoria === 'estuche'
      ? await tx.inventarioEstuche.updateMany({ where: { id: target.id, cantidad: { gte: cantidadADescontar } }, data: { cantidad: { decrement: cantidadADescontar } } })
      : await tx.inventarioEtiqueta.updateMany({ where: { id: target.id, cantidad: { gte: cantidadADescontar } }, data: { cantidad: { decrement: cantidadADescontar } } })
    if (updated.count !== 1) throw new OrdenStockError('STOCK_INSUFICIENTE', `El stock de "${productoNombre}" cambió; reintentá la entrega`)
    await tx.movimiento.create({ data: {
      tipo: 'egreso_orden', categoria, productoNombre, cantidad: -cantidadADescontar,
      referenciaId: orden.id, referenciaTipo: 'orden', productoId: productoId ?? null, justificacion, createdBy: actorId,
    } })
    return { cantidadDescontada: cantidadADescontar }
  } else if (categoria === 'material_empaque') {
    const rows = productoId
      ? await tx.$queryRaw<Array<{ id: string; cantidad: number }>>(Prisma.sql`
          SELECT id, cantidad FROM deposito.inventario_materiales_empaque
          WHERE producto_id = ${productoId} FOR UPDATE
        `)
      : []
    const inventario = rows[0] ?? null
    if (!inventario) return { cantidadDescontada: 0 }
    const cantidadADescontar = Math.min(inventario.cantidad, cantidad)
    if (cantidadADescontar <= 0) return { cantidadDescontada: 0 }
    const updated = await tx.inventarioMaterialEmpaque.updateMany({
      where: { id: inventario.id, cantidad: { gte: cantidadADescontar } },
      data: { cantidad: { decrement: cantidadADescontar } },
    })
    if (updated.count !== 1) throw new OrdenStockError('STOCK_INSUFICIENTE', `El stock de "${productoNombre}" cambió; reintentá la entrega`)
    await tx.movimiento.create({ data: {
      tipo: 'egreso_orden', categoria, productoNombre, cantidad: -cantidadADescontar,
      referenciaId: orden.id, referenciaTipo: 'orden', productoId: productoId ?? null, justificacion, createdBy: actorId,
    } })
    return { cantidadDescontada: cantidadADescontar }
  } else if (categoria === 'frasco') {
    const rows = productoId
      ? await tx.$queryRaw<Array<{ id: string; total: number; unidadesPorCaja: number }>>(Prisma.sql`
          SELECT id, total, unidades_por_caja AS "unidadesPorCaja"
          FROM deposito.inventario_frascos WHERE producto_id = ${productoId} FOR UPDATE
        `)
      : []
    const legacyCandidates = productoId ? [] : await tx.inventarioFrasco.findMany({ select: { id: true, articulo: true, unidadesPorCaja: true, total: true } })
    const legacyCandidate = productoId ? null : resolveUniqueFrascoCandidate(productoNombre, legacyCandidates)
    const lockedLegacy = legacyCandidate
      ? await tx.$queryRaw<Array<{ id: string; total: number; unidadesPorCaja: number }>>(Prisma.sql`
          SELECT id, total, unidades_por_caja AS "unidadesPorCaja"
          FROM deposito.inventario_frascos WHERE id = ${legacyCandidate.id} FOR UPDATE
        `)
      : []
    const frasco = rows[0] ?? lockedLegacy[0] ?? null
    if (!frasco) return { cantidadDescontada: 0 }
    const cantidadADescontar = Math.min(frasco.total, cantidad)
    if (cantidadADescontar <= 0) return { cantidadDescontada: 0 }
    const totalRestante = frasco.total - cantidadADescontar
    const saldo = descomponerTotalFrasco(totalRestante, frasco.unidadesPorCaja)
    const updated = await tx.inventarioFrasco.updateMany({
      where: { id: frasco.id, total: { gte: cantidadADescontar } },
      data: { total: saldo.total, cantidadCajas: saldo.cantidadCajas, unidadesSueltas: saldo.unidadesSueltas },
    })
    if (updated.count !== 1) throw new OrdenStockError('STOCK_INSUFICIENTE', `El stock de "${productoNombre}" cambió; reintentá la entrega`)
    await tx.movimiento.create({ data: {
      tipo: 'egreso_orden', categoria, productoNombre, cantidad: -cantidadADescontar,
      referenciaId: orden.id, referenciaTipo: 'orden', productoId: productoId ?? null, justificacion, createdBy: actorId,
    } })
    return { cantidadDescontada: cantidadADescontar }
  }

  return { cantidadDescontada: 0 }
}

type MovimientoDeOrden = { lote: string | null; cantidad: number; createdAt: Date }

function loteKey(lote: string | null): string {
  return lote ?? '__SIN_LOTE__'
}

/**
 * Reintegra una entrega registrada por error. Cada ingreso queda asociado a la
 * orden y al motivo de la regularización; nunca se sobrescribe un egreso previo.
 */
export async function reintegrarStockOrden(
  tx: Prisma.TransactionClient,
  orden: OrdenStockData,
  cantidad: number,
  actorId: string,
  justificacion: string,
): Promise<void> {
  const { categoria, productoNombre, productoId, mercado } = orden

  if (categoria === 'droga') {
    const movimientos = await tx.movimiento.findMany({
      where: { referenciaId: orden.id, referenciaTipo: 'orden', categoria: 'droga' },
      select: { lote: true, cantidad: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    }) as MovimientoDeOrden[]
    const saldoPorLote = new Map<string, number>()
    const lotesEnOrden: Array<string | null> = []
    for (const movimiento of movimientos) {
      const key = loteKey(movimiento.lote)
      saldoPorLote.set(key, (saldoPorLote.get(key) ?? 0) + movimiento.cantidad)
      if (movimiento.cantidad < 0 && !lotesEnOrden.some((lote) => loteKey(lote) === key)) lotesEnOrden.push(movimiento.lote)
    }
    // Órdenes históricas pueden no tener el detalle de lote. Se conserva ese
    // hecho explícitamente en un lote de ajuste, sin inventar una trazabilidad.
    if (lotesEnOrden.length === 0) lotesEnOrden.push('AJUSTE-ORDEN')

    let pendiente = cantidad
    for (const lote of lotesEnOrden) {
      if (pendiente <= 0) break
      const saldoEntregado = Math.max(0, -(saldoPorLote.get(loteKey(lote)) ?? 0))
      const aReintegrar = lote === 'AJUSTE-ORDEN' ? pendiente : Math.min(pendiente, saldoEntregado)
      if (aReintegrar <= 0) continue

      let inventario = productoId
        ? await tx.inventarioDroga.findFirst({ where: { productoId, lote } })
        : null
      if (!inventario) {
        const candidatos = await tx.inventarioDroga.findMany({ where: { lote } })
        inventario = candidatos.find((row) => sameProductName(row.nombre, productoNombre)) ?? null
      }
      if (inventario) {
        await tx.inventarioDroga.update({ where: { id: inventario.id }, data: { cantidad: { increment: aReintegrar } } })
      } else {
        await tx.inventarioDroga.create({
          data: { productoId: productoId ?? null, nombre: productoNombre, lote, vencimiento: null, cantidad: aReintegrar },
        })
      }
      await tx.movimiento.create({ data: {
        tipo: 'ajuste_manual', categoria, productoNombre, productoId: productoId ?? null, lote,
        cantidad: aReintegrar, referenciaId: orden.id, referenciaTipo: 'orden', justificacion, createdBy: actorId,
      } })
      pendiente -= aReintegrar
    }
    if (pendiente > 1e-9) {
      // No debería ocurrir: el endpoint limita el reintegro a lo que ya figura entregado.
      throw new OrdenStockError('PRODUCTO_SIN_INVENTARIO', 'No se pudo identificar todo el stock a reintegrar de la orden')
    }
    return
  }

  if (categoria === 'estuche' || categoria === 'etiqueta') {
    if (!mercado) throw new OrdenStockError('MERCADO_REQUERIDO', `El mercado es obligatorio para ${categoria}s`)
    const inventario = categoria === 'estuche'
      ? productoId
        ? await tx.inventarioEstuche.findFirst({ where: { productoId, mercado } })
        : (await tx.inventarioEstuche.findMany({ where: { mercado } })).find((row) => sameProductName(row.articulo, productoNombre)) ?? null
      : productoId
        ? await tx.inventarioEtiqueta.findFirst({ where: { productoId, mercado } })
        : (await tx.inventarioEtiqueta.findMany({ where: { mercado } })).find((row) => sameProductName(row.articulo, productoNombre)) ?? null
    if (!inventario) throw new OrdenStockError('PRODUCTO_SIN_INVENTARIO', `No se encontró inventario para reintegrar "${productoNombre}"`)

    if (categoria === 'estuche') {
      await tx.inventarioEstuche.update({ where: { id: inventario.id }, data: { cantidad: { increment: cantidad } } })
    } else {
      await tx.inventarioEtiqueta.update({ where: { id: inventario.id }, data: { cantidad: { increment: cantidad } } })
    }
    await tx.movimiento.create({ data: {
      tipo: 'ajuste_manual', categoria, productoNombre, productoId: productoId ?? null, cantidad,
      referenciaId: orden.id, referenciaTipo: 'orden', justificacion, createdBy: actorId,
    } })
    return
  }

  if (categoria === 'frasco') {
    const inventario = productoId
      ? await tx.inventarioFrasco.findFirst({ where: { productoId } })
      : resolveUniqueFrascoCandidate(productoNombre, await tx.inventarioFrasco.findMany())
    if (!inventario) throw new OrdenStockError('PRODUCTO_SIN_INVENTARIO', `No se encontró inventario para reintegrar "${productoNombre}"`)
    const total = inventario.total + cantidad
    const saldo = descomponerTotalFrasco(total, inventario.unidadesPorCaja)
    await tx.inventarioFrasco.update({
      where: { id: inventario.id },
      data: { total: saldo.total, cantidadCajas: saldo.cantidadCajas, unidadesSueltas: saldo.unidadesSueltas },
    })
    await tx.movimiento.create({ data: {
      tipo: 'ajuste_manual', categoria, productoNombre, productoId: productoId ?? null, cantidad,
      referenciaId: orden.id, referenciaTipo: 'orden', justificacion, createdBy: actorId,
    } })
    return
  }

  if (categoria === 'material_empaque') {
    const inventario = productoId ? await tx.inventarioMaterialEmpaque.findFirst({ where: { productoId } }) : null
    if (!inventario) throw new OrdenStockError('PRODUCTO_SIN_INVENTARIO', `No se encontró inventario para reintegrar "${productoNombre}"`)
    await tx.inventarioMaterialEmpaque.update({ where: { id: inventario.id }, data: { cantidad: { increment: cantidad } } })
    await tx.movimiento.create({ data: {
      tipo: 'ajuste_manual', categoria, productoNombre, productoId: productoId ?? null, cantidad,
      referenciaId: orden.id, referenciaTipo: 'orden', justificacion, createdBy: actorId,
    } })
  }
}
