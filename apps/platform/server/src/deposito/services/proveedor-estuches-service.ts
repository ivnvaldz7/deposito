import { createHash } from 'node:crypto'
import { Prisma, type Mercado } from '@platform/db'
import { prisma } from '../lib/prisma'

export type CrearPedidoProveedorInput = {
  claveOperacion: string
  referencia?: string
  fechaPedido: string
  observacion?: string
  items: Array<{ productoId: string; mercado: Mercado; cantidad: number }>
}

export type RegistrarEntregaProveedorInput = {
  claveOperacion: string
  itemId: string
  cantidad: number
  fechaEntrega: string
  observacion?: string
  aceptarExcedente: boolean
}

const pedidoSelect = {
  id: true, referencia: true, fechaPedido: true, observacion: true,
  createdAt: true, completadoAt: true, usuario: { select: { name: true } },
  items: {
    orderBy: [{ nombreProducto: 'asc' }, { mercado: 'asc' }, { id: 'asc' }],
    select: {
      id: true, productoId: true, nombreProducto: true, mercado: true,
      cantidad: true, cantidadRecibida: true,
      entregas: {
        orderBy: [{ registradoAt: 'desc' }, { id: 'desc' }],
        select: {
          id: true, cantidad: true, fechaEntrega: true, registradoAt: true,
          observacion: true, usuario: { select: { name: true } },
        },
      },
    },
  },
} satisfies Prisma.PedidoProveedorEstucheSelect

export class ProveedorEstuchesError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

export function prepararEntregaProveedor(
  item: { cantidad: number; cantidadRecibida: number },
  input: Pick<RegistrarEntregaProveedorInput, 'cantidad' | 'aceptarExcedente' | 'observacion'>,
): { cantidadObjetivo: number; observacion: string | null } {
  const pendiente = item.cantidad - item.cantidadRecibida
  const excedente = input.cantidad - pendiente
  if (excedente <= 0) return { cantidadObjetivo: item.cantidad, observacion: input.observacion?.trim() || null }
  if (!input.aceptarExcedente) {
    throw new ProveedorEstuchesError(409, 'Confirmá el excedente para registrar una entrega mayor al pendiente')
  }
  if (input.cantidad > 2147483647 - item.cantidadRecibida) {
    throw new ProveedorEstuchesError(400, 'La entrega excede el máximo permitido')
  }
  const nota = `Excedente autorizado: +${excedente} unidades sobre el pendiente de ${pendiente}.`
  return {
    cantidadObjetivo: item.cantidadRecibida + input.cantidad,
    observacion: input.observacion?.trim() ? `${input.observacion.trim()}\n${nota}` : nota,
  }
}

function hashSolicitud(value: object): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function assertReplay(existing: { solicitudHash: string }, solicitudHash: string): void {
  if (existing.solicitudHash !== solicitudHash) {
    throw new ProveedorEstuchesError(409, 'La clave de operación ya corresponde a otra solicitud')
  }
}

function uniqueConflict(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002'
}

export async function listarPedidosProveedor(completados: boolean, pagina: number) {
  const where: Prisma.PedidoProveedorEstucheWhereInput = { completadoAt: completados ? { not: null } : null }
  const [items, total] = await prisma.$transaction([
    prisma.pedidoProveedorEstuche.findMany({ where, select: pedidoSelect, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 25, skip: (pagina - 1) * 25 }),
    prisma.pedidoProveedorEstuche.count({ where }),
  ])
  return { items, total, pagina, paginas: Math.ceil(total / 25) }
}

export async function crearPedidoProveedor(input: CrearPedidoProveedorInput, usuarioId: string) {
  const items = [...input.items].sort((a, b) => a.productoId.localeCompare(b.productoId) || a.mercado.localeCompare(b.mercado))
  const referencia = input.referencia?.trim() || null
  const observacion = input.observacion?.trim() || null
  const solicitudHash = hashSolicitud({ usuarioId, referencia, fechaPedido: input.fechaPedido, observacion, items })
  const replay = async () => {
    const previous = await prisma.pedidoProveedorEstuche.findUnique({ where: { claveOperacion: input.claveOperacion } })
    if (!previous) return null
    assertReplay(previous, solicitudHash)
    return prisma.pedidoProveedorEstuche.findUniqueOrThrow({ where: { id: previous.id }, select: pedidoSelect })
  }
  const previous = await replay()
  if (previous) return { pedido: previous, replay: true }
  try {
    const pedido = await prisma.$transaction(async (tx) => {
      // Lock catalog rows in a deterministic order, including validation of active markets.
      const ids = [...new Set(items.map((item) => item.productoId))].sort()
      await tx.$queryRaw(Prisma.sql`SELECT id FROM deposito.productos WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`)
      const existing = await tx.pedidoProveedorEstuche.findUnique({ where: { claveOperacion: input.claveOperacion } })
      if (existing) {
        assertReplay(existing, solicitudHash)
        return { pedido: await tx.pedidoProveedorEstuche.findUniqueOrThrow({ where: { id: existing.id }, select: pedidoSelect }), replay: true }
      }
      const productos = await tx.depositoProducto.findMany({ where: { id: { in: ids } } })
      const porId = new Map(productos.map((producto) => [producto.id, producto]))
      const lineas = items.map((item) => {
        const producto = porId.get(item.productoId)
        if (!producto || producto.categoria !== 'estuche' || !producto.activo || producto.estado !== 'ACTIVO') {
          throw new ProveedorEstuchesError(400, 'Seleccioná estuches activos del catálogo')
        }
        if (!producto.mercadosHabilitados.includes(item.mercado)) {
          throw new ProveedorEstuchesError(400, 'El mercado no está habilitado para el estuche')
        }
        return { ...item, nombreProducto: producto.nombreCompleto }
      })
      return {
        pedido: await tx.pedidoProveedorEstuche.create({
          data: {
            claveOperacion: input.claveOperacion, solicitudHash, referencia,
            fechaPedido: new Date(`${input.fechaPedido}T00:00:00.000Z`), observacion, usuarioId,
            items: { create: lineas },
          },
          select: pedidoSelect,
        }),
        replay: false,
      }
    })
    return pedido
  } catch (error) {
    if (uniqueConflict(error)) {
      const concurrent = await replay()
      if (concurrent) return { pedido: concurrent, replay: true }
    }
    throw error
  }
}

export async function registrarEntregaProveedor(pedidoId: string, input: RegistrarEntregaProveedorInput, usuarioId: string) {
  const observacion = input.observacion?.trim() || null
  const solicitudHash = hashSolicitud({ usuarioId, pedidoId, itemId: input.itemId, cantidad: input.cantidad, fechaEntrega: input.fechaEntrega, observacion, aceptarExcedente: input.aceptarExcedente })
  const replay = async () => {
    const previous = await prisma.entregaProveedorEstuche.findUnique({ where: { claveOperacion: input.claveOperacion }, include: { item: { select: { pedidoId: true } } } })
    if (!previous) return null
    assertReplay(previous, solicitudHash)
    return prisma.pedidoProveedorEstuche.findUniqueOrThrow({ where: { id: previous.item.pedidoId }, select: pedidoSelect })
  }
  const previous = await replay()
  if (previous) return { pedido: previous, replay: true }
  try {
    return await prisma.$transaction(async (tx) => {
      // One header lock serializes deliveries across all lines and automatic completion.
      const locked = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM deposito.pedido_proveedor_estuches WHERE id = ${pedidoId} FOR UPDATE`
      if (locked.length === 0) throw new ProveedorEstuchesError(404, 'Pedido no encontrado')
      const existing = await tx.entregaProveedorEstuche.findUnique({ where: { claveOperacion: input.claveOperacion } })
      if (existing) {
        assertReplay(existing, solicitudHash)
        return { pedido: await tx.pedidoProveedorEstuche.findUniqueOrThrow({ where: { id: pedidoId }, select: pedidoSelect }), replay: true }
      }
      const item = await tx.pedidoProveedorEstucheItem.findFirst({ where: { id: input.itemId, pedidoId } })
      if (!item) throw new ProveedorEstuchesError(404, 'El estuche no pertenece al pedido')
      const entrega = prepararEntregaProveedor(item, input)
      await tx.entregaProveedorEstuche.create({
        data: { claveOperacion: input.claveOperacion, solicitudHash, itemId: item.id, cantidad: input.cantidad, fechaEntrega: new Date(`${input.fechaEntrega}T00:00:00.000Z`), usuarioId, observacion: entrega.observacion },
      })
      await tx.pedidoProveedorEstucheItem.update({ where: { id: item.id }, data: { cantidad: entrega.cantidadObjetivo, cantidadRecibida: { increment: input.cantidad } } })
      const lineas = await tx.pedidoProveedorEstucheItem.findMany({ where: { pedidoId }, select: { cantidad: true, cantidadRecibida: true } })
      if (lineas.every((linea) => linea.cantidad === linea.cantidadRecibida)) {
        await tx.pedidoProveedorEstuche.update({ where: { id: pedidoId }, data: { completadoAt: new Date() } })
      }
      return { pedido: await tx.pedidoProveedorEstuche.findUniqueOrThrow({ where: { id: pedidoId }, select: pedidoSelect }), replay: false }
    })
  } catch (error) {
    if (uniqueConflict(error)) {
      const concurrent = await replay()
      if (concurrent) return { pedido: concurrent, replay: true }
    }
    throw error
  }
}
