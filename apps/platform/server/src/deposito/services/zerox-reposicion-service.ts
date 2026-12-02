import { createHash, randomUUID } from 'node:crypto'
import { Prisma } from '@platform/db'
import { prisma } from '../lib/prisma'
import { categoriaZerox, type ZeroxCategoria } from './zerox-catalogo'
import { materialEmpaqueRequiereLote } from './ingreso-catalogo-rules'

export type CrearReposicionZeroxInput = {
  claveOperacion: string
  referencia?: string
  fechaPedido: string
  observacion?: string
  items: Array<{ productoId: string; cantidad: number }>
}

export type EventoReposicionZeroxInput = {
  claveOperacion: string
  itemId: string
  cantidad: number
  fecha: string
  observacion?: string
}

export type RecepcionReposicionZeroxInput = EventoReposicionZeroxInput & { lote?: string }

const pedidoSelect = {
  id: true,
  referencia: true,
  fechaPedido: true,
  observacion: true,
  createdAt: true,
  completadaAt: true,
  canceladaAt: true,
  motivoCancelacion: true,
  usuario: { select: { name: true } },
  canceladaPor: { select: { name: true } },
  items: {
    orderBy: [{ nombreProducto: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      productoId: true,
      nombreProducto: true,
      categoria: true,
      cantidadSolicitada: true,
      cantidadDespachada: true,
      cantidadRecibida: true,
      eventos: {
        orderBy: [{ registradoAt: 'desc' }, { id: 'desc' }],
        select: {
          id: true,
          tipo: true,
          cantidad: true,
          fecha: true,
          registradoAt: true,
          observacion: true,
          usuario: { select: { name: true } },
          zeroxMovimientoId: true,
          actaItem: { select: { id: true, actaId: true } },
        },
      },
    },
  },
} satisfies Prisma.PedidoReposicionZeroxSelect

type Pedido = Prisma.PedidoReposicionZeroxGetPayload<{ select: typeof pedidoSelect }>

export class ReposicionZeroxError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

function hash(value: object): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function assertReplay(existing: { solicitudHash: string }, expected: string): void {
  if (existing.solicitudHash !== expected) {
    throw new ReposicionZeroxError(409, 'La clave de operación ya corresponde a otra solicitud')
  }
}

function uniqueConflict(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002'
}

function fecha(value: string): Date { return new Date(`${value}T00:00:00.000Z`) }

function presentar(pedido: Pedido) {
  const cantidadSolicitada = pedido.items.reduce((sum, item) => sum + item.cantidadSolicitada, 0)
  const cantidadDespachada = pedido.items.reduce((sum, item) => sum + item.cantidadDespachada, 0)
  const cantidadRecibida = pedido.items.reduce((sum, item) => sum + item.cantidadRecibida, 0)
  const estado = pedido.canceladaAt ? 'cancelada'
    : pedido.completadaAt ? 'recibida'
      : cantidadRecibida > 0 ? 'parcialmente_recibida'
        : cantidadDespachada === 0 ? 'solicitada'
          : cantidadDespachada < cantidadSolicitada ? 'despacho_parcial'
            : 'en_transito'
  return {
    ...pedido,
    estado,
    cantidadSolicitada,
    cantidadDespachada,
    cantidadRecibida,
    items: pedido.items.map((item) => ({
      ...item,
      cantidadPendienteDespacho: item.cantidadSolicitada - item.cantidadDespachada,
      cantidadPendienteRecepcion: item.cantidadDespachada - item.cantidadRecibida,
      estado: item.cantidadRecibida === item.cantidadSolicitada ? 'recibido'
        : item.cantidadRecibida > 0 ? 'parcialmente_recibido'
          : item.cantidadDespachada === 0 ? 'solicitado'
            : item.cantidadDespachada < item.cantidadSolicitada ? 'despacho_parcial'
              : 'en_transito',
    })),
  }
}

async function obtenerPedido(pedidoId: string, tx: Prisma.TransactionClient | typeof prisma = prisma) {
  const pedido = await tx.pedidoReposicionZerox.findUnique({ where: { id: pedidoId }, select: pedidoSelect })
  if (!pedido) throw new ReposicionZeroxError(404, 'Pedido de reposición no encontrado')
  return presentar(pedido)
}

export async function listarReposicionesZerox(estado: 'pendientes' | 'completadas' | 'canceladas' | 'todas', pagina: number) {
  const where: Prisma.PedidoReposicionZeroxWhereInput = estado === 'pendientes'
    ? { completadaAt: null, canceladaAt: null }
    : estado === 'completadas' ? { completadaAt: { not: null } }
      : estado === 'canceladas' ? { canceladaAt: { not: null } } : {}
  const [pedidos, total] = await prisma.$transaction([
    prisma.pedidoReposicionZerox.findMany({ where, select: pedidoSelect, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 25, skip: (pagina - 1) * 25 }),
    prisma.pedidoReposicionZerox.count({ where }),
  ])
  return { items: pedidos.map(presentar), total, pagina, paginas: Math.ceil(total / 25) }
}

export async function crearReposicionZerox(input: CrearReposicionZeroxInput, usuarioId: string) {
  const items = [...input.items].sort((a, b) => a.productoId.localeCompare(b.productoId))
  const referencia = input.referencia?.trim() || null
  const observacion = input.observacion?.trim() || null
  const solicitudHash = hash({ usuarioId, referencia, fechaPedido: input.fechaPedido, observacion, items })
  const replay = async () => {
    const previous = await prisma.pedidoReposicionZerox.findUnique({ where: { claveOperacion: input.claveOperacion } })
    if (!previous) return null
    assertReplay(previous, solicitudHash)
    return obtenerPedido(previous.id)
  }
  const previous = await replay()
  if (previous) return { pedido: previous, replay: true }
  try {
    const result = await prisma.$transaction(async (tx) => {
      const ids = [...new Set(items.map((item) => item.productoId))].sort()
      await tx.$queryRaw(Prisma.sql`SELECT id FROM deposito.productos WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`)
      const existing = await tx.pedidoReposicionZerox.findUnique({ where: { claveOperacion: input.claveOperacion } })
      if (existing) {
        assertReplay(existing, solicitudHash)
        return { pedido: await obtenerPedido(existing.id, tx), replay: true }
      }
      const productos = await tx.depositoProducto.findMany({ where: { id: { in: ids } }, select: { id: true, categoria: true, nombreCompleto: true, activo: true } })
      const porId = new Map(productos.map((producto) => [producto.id, producto]))
      const lineas = items.map((item) => {
        const producto = porId.get(item.productoId)
        const categoria = producto ? categoriaZerox(producto) : null
        if (!producto || !producto.activo || !categoria) {
          throw new ReposicionZeroxError(400, 'Seleccioná frascos o tapas activos habilitados para ZEROX')
        }
        return { ...item, categoria, nombreProducto: producto.nombreCompleto }
      })
      const pedido = await tx.pedidoReposicionZerox.create({
        data: {
          claveOperacion: input.claveOperacion,
          solicitudHash,
          referencia,
          fechaPedido: fecha(input.fechaPedido),
          observacion,
          usuarioId,
          items: { create: lineas.map((item) => ({
            nombreProducto: item.nombreProducto,
            categoria: item.categoria,
            cantidadSolicitada: item.cantidad,
            producto: { connect: { id: item.productoId } },
          })) },
        },
        select: pedidoSelect,
      })
      return { pedido: presentar(pedido), replay: false }
    })
    return result
  } catch (error) {
    if (uniqueConflict(error)) {
      const concurrent = await replay()
      if (concurrent) return { pedido: concurrent, replay: true }
    }
    throw error
  }
}

async function obtenerEvento(claveOperacion: string) {
  return prisma.eventoReposicionZerox.findUnique({ where: { claveOperacion }, include: { item: { select: { pedidoId: true } } } })
}

async function replayEvento(claveOperacion: string, solicitudHash: string) {
  const previous = await obtenerEvento(claveOperacion)
  if (!previous) return null
  assertReplay(previous, solicitudHash)
  return obtenerPedido(previous.item.pedidoId)
}

export async function registrarDespachoZerox(pedidoId: string, input: EventoReposicionZeroxInput, usuarioId: string) {
  const observacion = input.observacion?.trim() || null
  const solicitudHash = hash({ usuarioId, pedidoId, itemId: input.itemId, tipo: 'despacho', cantidad: input.cantidad, fecha: input.fecha, observacion })
  const previous = await replayEvento(input.claveOperacion, solicitudHash)
  if (previous) return { pedido: previous, replay: true }
  try {
    const pedido = await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM deposito.pedidos_reposicion_zerox WHERE id = ${pedidoId} FOR UPDATE`
      if (!locked.length) throw new ReposicionZeroxError(404, 'Pedido de reposición no encontrado')
      const existing = await tx.eventoReposicionZerox.findUnique({ where: { claveOperacion: input.claveOperacion }, include: { item: { select: { pedidoId: true } } } })
      if (existing) {
        assertReplay(existing, solicitudHash)
        return obtenerPedido(existing.item.pedidoId, tx)
      }
      const parent = await tx.pedidoReposicionZerox.findUniqueOrThrow({ where: { id: pedidoId }, select: { canceladaAt: true } })
      if (parent.canceladaAt) throw new ReposicionZeroxError(409, 'No se puede despachar un pedido cancelado')
      const item = await tx.pedidoReposicionZeroxItem.findFirst({ where: { id: input.itemId, pedidoId }, include: { producto: { select: { id: true, nombreCompleto: true, categoria: true, activo: true } } } })
      if (!item) throw new ReposicionZeroxError(404, 'El producto no pertenece al pedido')
      if (categoriaZerox(item.producto) !== item.categoria) throw new ReposicionZeroxError(409, 'El producto ya no corresponde a la categoría ZEROX del pedido')
      if (input.cantidad > item.cantidadSolicitada - item.cantidadDespachada) throw new ReposicionZeroxError(409, 'El despacho supera la cantidad pendiente del pedido')
      await tx.$queryRaw`SELECT id FROM deposito.productos WHERE id = ${item.productoId} FOR UPDATE`
      const total = await tx.zeroxMovimiento.aggregate({ where: { productoId: item.productoId }, _sum: { delta: true } })
      const saldo = total._sum.delta ?? 0
      if (saldo < input.cantidad) throw new ReposicionZeroxError(409, 'El saldo registrado de ZEROX no alcanza para este despacho')
      const movimiento = await tx.zeroxMovimiento.create({ data: {
        claveOperacion: input.claveOperacion,
        productoId: item.productoId,
        nombreProducto: item.producto.nombreCompleto,
        categoria: item.categoria,
        tipo: 'salida',
        cantidad: input.cantidad,
        delta: -input.cantidad,
        saldoResultante: saldo - input.cantidad,
        fechaMovimiento: fecha(input.fecha),
        usuarioId,
        observacion: observacion ? `Reposición ${pedidoId}: ${observacion}` : `Despacho de reposición ${pedidoId}`,
      } })
      await tx.eventoReposicionZerox.create({ data: {
        claveOperacion: input.claveOperacion, solicitudHash, itemId: item.id, tipo: 'despacho', cantidad: input.cantidad,
        fecha: fecha(input.fecha), usuarioId, observacion, zeroxMovimientoId: movimiento.id,
      } })
      await tx.pedidoReposicionZeroxItem.update({ where: { id: item.id }, data: { cantidadDespachada: { increment: input.cantidad } } })
      return obtenerPedido(pedidoId, tx)
    })
    return { pedido, replay: false }
  } catch (error) {
    if (uniqueConflict(error)) {
      const concurrent = await replayEvento(input.claveOperacion, solicitudHash)
      if (concurrent) return { pedido: concurrent, replay: true }
    }
    throw error
  }
}

export async function registrarRecepcionZerox(pedidoId: string, input: RecepcionReposicionZeroxInput, usuarioId: string) {
  const observacion = input.observacion?.trim() || null
  const lote = input.lote?.trim() || null
  const solicitudHash = hash({ usuarioId, pedidoId, itemId: input.itemId, tipo: 'recepcion', cantidad: input.cantidad, fecha: input.fecha, lote, observacion })
  const previous = await replayEvento(input.claveOperacion, solicitudHash)
  if (previous) return { pedido: previous, replay: true }
  try {
    const pedido = await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM deposito.pedidos_reposicion_zerox WHERE id = ${pedidoId} FOR UPDATE`
      if (!locked.length) throw new ReposicionZeroxError(404, 'Pedido de reposición no encontrado')
      const existing = await tx.eventoReposicionZerox.findUnique({ where: { claveOperacion: input.claveOperacion }, include: { item: { select: { pedidoId: true } } } })
      if (existing) {
        assertReplay(existing, solicitudHash)
        return obtenerPedido(existing.item.pedidoId, tx)
      }
      const parent = await tx.pedidoReposicionZerox.findUniqueOrThrow({ where: { id: pedidoId }, select: { referencia: true, canceladaAt: true } })
      if (parent.canceladaAt) throw new ReposicionZeroxError(409, 'No se puede recibir un pedido cancelado')
      const item = await tx.pedidoReposicionZeroxItem.findFirst({ where: { id: input.itemId, pedidoId }, include: { producto: { select: { id: true, nombreCompleto: true, categoria: true, activo: true, presentacion: true } } } })
      if (!item) throw new ReposicionZeroxError(404, 'El producto no pertenece al pedido')
      if (input.cantidad > item.cantidadDespachada - item.cantidadRecibida) throw new ReposicionZeroxError(409, 'La recepción supera las unidades despachadas y todavía en tránsito')
      await tx.$queryRaw`SELECT id FROM deposito.productos WHERE id = ${item.productoId} FOR UPDATE`
      const producto = item.producto
      const categoria = categoriaZerox(producto)
      if (categoria !== item.categoria) throw new ReposicionZeroxError(409, 'La categoría del producto cambió después del pedido')
      const inventoryDate = fecha(input.fecha)
      const acta = await tx.acta.create({ data: {
        fecha: inventoryDate,
        notas: `Recepción de reposición ZEROX${parent.referencia ? ` ${parent.referencia}` : ` ${pedidoId}`}`,
        createdBy: usuarioId,
      } })
      const loteFinal = lote ?? `ZEROX-${input.claveOperacion.slice(0, 8)}`
      const necesitaLote = producto.categoria === 'material_empaque' && materialEmpaqueRequiereLote(producto.nombreCompleto)
      if (necesitaLote && !lote) throw new ReposicionZeroxError(400, 'Este producto requiere informar el lote recibido')
      const actaItem = await tx.actaItem.create({ data: {
        actaId: acta.id, productoId: producto.id, categoria: producto.categoria, productoNombre: producto.nombreCompleto,
        lote: loteFinal, cantidadIngresada: input.cantidad, cantidadDistribuida: input.cantidad,
      } })
      if (producto.categoria === 'frasco') {
        await tx.$queryRaw`SELECT id FROM deposito.inventario_frascos WHERE producto_id = ${producto.id} FOR UPDATE`
        const existente = await tx.inventarioFrasco.findUnique({ where: { productoId: producto.id } })
        // Catalog seedInitialInventory uses one unit per package unless an
        // explicit stock configuration was supplied; presentation is volume.
        const unidadesPorCaja = existente?.unidadesPorCaja ?? 1
        if (unidadesPorCaja <= 0) {
          throw new ReposicionZeroxError(409, 'El frasco no tiene una presentación válida para recibir unidades')
        }
        const sueltas = (existente?.unidadesSueltas ?? 0) + input.cantidad
        const cajasAgregadas = Math.floor(sueltas / unidadesPorCaja)
        const sueltasFinales = sueltas % unidadesPorCaja
        if (existente) {
          await tx.inventarioFrasco.update({ where: { id: existente.id }, data: {
            cantidadCajas: { increment: cajasAgregadas }, unidadesSueltas: sueltasFinales, total: { increment: input.cantidad },
          } })
        } else {
          await tx.inventarioFrasco.create({ data: {
            productoId: producto.id, articulo: producto.nombreCompleto, unidadesPorCaja,
            cantidadCajas: cajasAgregadas, unidadesSueltas: sueltasFinales, total: input.cantidad,
          } })
        }
      } else {
        const existente = await tx.inventarioMaterialEmpaque.findUnique({ where: { productoId: producto.id } })
        if (existente) await tx.inventarioMaterialEmpaque.update({ where: { id: existente.id }, data: { cantidad: { increment: input.cantidad } } })
        else await tx.inventarioMaterialEmpaque.create({ data: { productoId: producto.id, articulo: producto.nombreCompleto, cantidad: input.cantidad } })
      }
      await tx.acta.update({ where: { id: acta.id }, data: { estado: 'completada' } })
      await tx.movimiento.create({ data: {
        tipo: 'ingreso_acta', categoria: producto.categoria, productoNombre: producto.nombreCompleto,
        lote: necesitaLote ? loteFinal : null, cantidad: input.cantidad, referenciaId: actaItem.id,
        referenciaTipo: 'acta_item', productoId: producto.id, createdBy: usuarioId,
      } })
      await tx.eventoReposicionZerox.create({ data: {
        claveOperacion: input.claveOperacion, solicitudHash, itemId: item.id, tipo: 'recepcion', cantidad: input.cantidad,
        fecha: inventoryDate, usuarioId, observacion, actaItemId: actaItem.id,
      } })
      const updatedItem = await tx.pedidoReposicionZeroxItem.update({ where: { id: item.id }, data: { cantidadRecibida: { increment: input.cantidad } } })
      const items = await tx.pedidoReposicionZeroxItem.findMany({ where: { pedidoId }, select: { cantidadSolicitada: true, cantidadRecibida: true } })
      if (items.every((linea) => linea.cantidadSolicitada === linea.cantidadRecibida)) {
        await tx.pedidoReposicionZerox.update({ where: { id: pedidoId }, data: { completadaAt: new Date() } })
      }
      if (updatedItem.cantidadRecibida > updatedItem.cantidadDespachada) throw new ReposicionZeroxError(409, 'La recepción excede lo despachado')
      return obtenerPedido(pedidoId, tx)
    })
    return { pedido, replay: false }
  } catch (error) {
    if (uniqueConflict(error)) {
      const concurrent = await replayEvento(input.claveOperacion, solicitudHash)
      if (concurrent) return { pedido: concurrent, replay: true }
    }
    throw error
  }
}

export async function cancelarReposicionZerox(pedidoId: string, claveOperacion: string, motivo: string, usuarioId: string) {
  const normalized = motivo.trim()
  const solicitudHash = hash({ pedidoId, motivo: normalized, usuarioId })
  try {
    return await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM deposito.pedidos_reposicion_zerox WHERE id = ${pedidoId} FOR UPDATE`
      if (!locked.length) throw new ReposicionZeroxError(404, 'Pedido de reposición no encontrado')
      const current = await tx.pedidoReposicionZerox.findUniqueOrThrow({ where: { id: pedidoId }, select: { claveCancelacion: true, hashCancelacion: true, canceladaAt: true } })
      if (current.canceladaAt) {
        if (current.claveCancelacion === claveOperacion && current.hashCancelacion === solicitudHash) {
          return { pedido: await obtenerPedido(pedidoId, tx), replay: true }
        }
        throw new ReposicionZeroxError(409, 'El pedido ya está cancelado')
      }
      const items = await tx.pedidoReposicionZeroxItem.findMany({ where: { pedidoId }, select: { cantidadDespachada: true, cantidadRecibida: true } })
      if (items.some((item) => item.cantidadDespachada > 0 || item.cantidadRecibida > 0)) {
        throw new ReposicionZeroxError(409, 'No se puede cancelar una reposición con unidades despachadas')
      }
      await tx.pedidoReposicionZerox.update({ where: { id: pedidoId }, data: {
        canceladaAt: new Date(), motivoCancelacion: normalized, claveCancelacion: claveOperacion,
        hashCancelacion: solicitudHash, canceladaPorId: usuarioId,
      } })
      return { pedido: await obtenerPedido(pedidoId, tx), replay: false }
    })
  } catch (error) {
    if (uniqueConflict(error)) {
      const previous = await prisma.pedidoReposicionZerox.findUnique({ where: { claveCancelacion: claveOperacion } })
      if (previous?.hashCancelacion === solicitudHash) return { pedido: await obtenerPedido(previous.id), replay: true }
      if (previous) throw new ReposicionZeroxError(409, 'La clave de operación ya corresponde a otra cancelación')
    }
    throw error
  }
}
