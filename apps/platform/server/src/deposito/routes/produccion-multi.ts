import { Prisma, type Categoria } from '@platform/db'
import { Router, type Request, type Response } from 'express'
import { z } from 'zod'
import { requirePermission } from '../../middlewares/require-permission'
import { prisma } from '../lib/prisma'
import { authenticate } from '../middleware/auth'

const router = Router()
router.use(authenticate)
const uuid = z.string().uuid()
const cajaSchema = z.object({ codigo: z.string().trim().min(1).max(80), nombre: z.string().trim().min(1).max(200), productoFinalId: z.string().min(1), frascosPorCaja: z.number().int().positive() })
const cajaUpdateSchema = cajaSchema.partial().refine((data) => Object.keys(data).length > 0, 'Debe indicar al menos un campo')
const configSchema = z.object({ productoFinalId: z.string().min(1), nombre: z.string().trim().min(1).max(120), unidadesPorLote: z.number().int().positive(), frascoInventarioId: uuid, etiquetaInventarioId: uuid, estucheInventarioId: uuid, cajaId: uuid })
const manualItemSchema = z.object({ tipo: z.enum(['frasco', 'etiqueta', 'estuche', 'caja']), inventarioId: uuid, cantidad: z.number().int().positive() })
const orderSchema = z.discriminatedUnion('modo', [
  z.object({ modo: z.literal('POR_LOTE'), productoFinalId: z.string().min(1), configuracionId: uuid, cantidadLotes: z.number().int().positive() }),
  z.object({ modo: z.literal('MANUAL'), productoFinalId: z.string().min(1), items: z.array(manualItemSchema).min(1).max(40) }),
])
const adjustSchema = z.object({ items: z.array(z.object({ id: uuid, cantidadFinal: z.number().int().positive(), motivo: z.string().trim().min(3).max(500) })).min(1).max(40) })
const movementSchema = z.object({ claveOperacion: z.string().trim().min(8).max(120), tipo: z.enum(['ingreso', 'ajuste']), cantidad: z.number().int().positive(), motivo: z.string().trim().min(3).max(500) })
const activeSchema = z.object({ activo: z.boolean() })
class HttpRouteError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) { super(message) }
}

function isManager(req: Request): boolean { return req.user?.apps?.deposito?.rol === 'encargado' }
function error(res: Response, cause: unknown): void {
  if (cause instanceof z.ZodError) { res.status(400).json({ message: 'Datos inválidos', errors: cause.flatten() }); return }
  if (cause instanceof HttpRouteError) { res.status(cause.status).json({ message: cause.message, ...(cause.code ? { code: cause.code } : {}) }); return }
  if (cause instanceof Error && cause.message.startsWith('HTTP_')) {
    const [status, message] = cause.message.slice(5).split(':', 2)
    res.status(Number(status)).json({ message }); return
  }
  if (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === 'P2002') { res.status(409).json({ message: 'El código o la clave de operación ya existe', code: 'IDEMPOTENCY_KEY_REUSED' }); return }
  if (cause instanceof Prisma.PrismaClientKnownRequestError && (cause.code === 'P2034' || (
    cause.code === 'P2010' && (cause.message.includes('40001') || cause.message.includes('TransactionWriteConflict'))
  ))) { res.status(409).json({ message: 'El stock u orden cambió en paralelo; actualizá y reintentá', code: 'RETRYABLE_CONFLICT' }); return }
  console.error('[produccion-multi] Error no controlado', cause)
  res.status(500).json({ message: 'Error interno del servidor' })
}
function requireManager(req: Request, res: Response): boolean {
  if (isManager(req)) return true
  res.status(403).json({ message: 'Solo el encargado puede gestionar esta operación' })
  return false
}

router.get('/productos', requirePermission('deposito', 'ordenes.read'), async (_req, res) => {
  try { res.json(await prisma.producto.findMany({ where: { activo: true }, select: { id: true, nombre: true, sku: true }, orderBy: { nombre: 'asc' } })) } catch (cause) { error(res, cause) }
})
router.get('/insumos', requirePermission('deposito', 'ordenes.read'), async (_req, res) => {
  try {
    const [frascos, etiquetas, estuches, cajas] = await Promise.all([
      prisma.inventarioFrasco.findMany({ select: { id: true, articulo: true, total: true }, orderBy: { articulo: 'asc' } }),
      prisma.inventarioEtiqueta.findMany({ select: { id: true, articulo: true, mercado: true, cantidad: true }, orderBy: { articulo: 'asc' } }),
      prisma.inventarioEstuche.findMany({ select: { id: true, articulo: true, mercado: true, cantidad: true }, orderBy: { articulo: 'asc' } }),
      prisma.cajaEmbalaje.findMany({ where: { activo: true }, include: { inventario: true }, orderBy: { codigo: 'asc' } }),
    ])
    res.json({ frascos, etiquetas, estuches, cajas })
  } catch (cause) { error(res, cause) }
})
router.get('/cajas', requirePermission('deposito', 'ordenes.read'), async (_req, res) => {
  try { res.json(await prisma.cajaEmbalaje.findMany({ include: { productoFinal: { select: { id: true, nombre: true, sku: true } }, inventario: true }, orderBy: { codigo: 'asc' } })) } catch (cause) { error(res, cause) }
})
router.get('/cajas/:id/movimientos', requirePermission('deposito', 'ordenes.read'), async (req, res) => {
  try {
    const id = uuid.parse(req.params.id)
    res.json(await prisma.movimientoCajaEmbalaje.findMany({ where: { cajaId: id }, include: { usuario: { select: { id: true, name: true } } }, orderBy: { createdAt: 'desc' }, take: 100 }))
  } catch (cause) { error(res, cause) }
})
router.post('/cajas', requirePermission('deposito', 'ordenes.approve'), async (req, res) => {
  if (!requireManager(req, res)) return
  try {
    const input = cajaSchema.parse(req.body)
    const row = await prisma.$transaction(async (tx) => tx.cajaEmbalaje.create({ data: { ...input, inventario: { create: { cantidad: 0 } } }, include: { inventario: true, productoFinal: true } }))
    res.status(201).json(row)
  } catch (cause) { error(res, cause) }
})
router.patch('/cajas/:id', requirePermission('deposito', 'ordenes.approve'), async (req, res) => {
  if (!requireManager(req, res)) return
  try {
    const id = uuid.parse(req.params.id); const input = cajaUpdateSchema.parse(req.body)
    const current = await prisma.cajaEmbalaje.findUnique({ where: { id }, include: { inventario: true, configuraciones: { select: { id: true } } } })
    if (!current) throw new Error('HTTP_404: Caja no encontrada')
    const changesSizing = (input.productoFinalId !== undefined && input.productoFinalId !== current.productoFinalId) || (input.frascosPorCaja !== undefined && input.frascosPorCaja !== current.frascosPorCaja)
    if (changesSizing && ((current.inventario?.cantidad ?? 0) > 0 || current.configuraciones.length > 0)) throw new Error('HTTP_409: No se puede cambiar producto o capacidad con stock o configuraciones asociadas')
    res.json(await prisma.cajaEmbalaje.update({ where: { id }, data: input }))
  } catch (cause) { error(res, cause) }
})
router.patch('/cajas/:id/estado', requirePermission('deposito', 'ordenes.approve'), async (req, res) => {
  if (!requireManager(req, res)) return
  try {
    const id = uuid.parse(req.params.id); const { activo } = activeSchema.parse(req.body)
    if (!activo) {
      const box = await prisma.cajaEmbalaje.findUnique({ where: { id }, include: { inventario: true, configuraciones: { where: { activo: true }, select: { id: true } } } })
      if (!box) throw new Error('HTTP_404: Caja no encontrada')
      if ((box.inventario?.cantidad ?? 0) > 0) throw new Error('HTTP_409: No se puede desactivar una caja con stock disponible')
      if (box.configuraciones.length > 0) throw new Error('HTTP_409: Desactivá primero las configuraciones de lote que usan esta caja')
    }
    res.json(await prisma.cajaEmbalaje.update({ where: { id }, data: { activo } }))
  } catch (cause) { error(res, cause) }
})
router.post('/cajas/:id/movimientos', requirePermission('deposito', 'ordenes.approve'), async (req, res) => {
  if (!requireManager(req, res)) return
  let operation: { id: string; input: z.infer<typeof movementSchema> } | null = null
  try {
    const id = uuid.parse(req.params.id); const input = movementSchema.parse(req.body)
    operation = { id, input }
    const actorId = req.depositoUser!.id
    const result = await prisma.$transaction(async (tx) => {
      const replay = await tx.movimientoCajaEmbalaje.findUnique({ where: { claveOperacion: input.claveOperacion } })
      if (replay) {
        if (replay.cajaId !== id || replay.tipo !== input.tipo || replay.cantidad !== input.cantidad || replay.motivo !== input.motivo) throw new HttpRouteError(409, 'La clave ya corresponde a otra operación; corregí la solicitud', 'IDEMPOTENCY_KEY_REUSED')
        return replay
      }
      const rows = await tx.$queryRaw<Array<{ id: string; cantidad: number }>>(Prisma.sql`SELECT i.id, i.cantidad FROM deposito.inventario_cajas_embalaje i JOIN deposito.cajas_embalaje c ON c.id = i.caja_id WHERE i.caja_id = ${id} AND c.activo = true FOR UPDATE OF i`)
      const inventory = rows[0]
      if (!inventory) throw new Error('HTTP_404: Caja no encontrada')
      const delta = input.tipo === 'ingreso' ? input.cantidad : -input.cantidad
      const balance = inventory.cantidad + delta
      if (balance < 0) throw new HttpRouteError(409, 'El ajuste dejaría stock negativo', 'STOCK_INSUFICIENTE')
      await tx.inventarioCajaEmbalaje.update({ where: { id: inventory.id }, data: { cantidad: balance } })
      return tx.movimientoCajaEmbalaje.create({ data: { claveOperacion: input.claveOperacion, cajaId: id, tipo: input.tipo, cantidad: input.cantidad, delta, saldoResultante: balance, motivo: input.motivo, usuarioId: actorId } })
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
    res.status(201).json(result)
  } catch (cause) {
    if (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === 'P2002') {
      let replay
      try { replay = operation ? await prisma.movimientoCajaEmbalaje.findUnique({ where: { claveOperacion: operation.input.claveOperacion } }) : null }
      catch { res.status(409).json({ message: 'No se pudo comprobar la operación concurrente; reintentá con la misma clave', code: 'RETRYABLE_CONFLICT' }); return }
      if (!replay) { res.status(409).json({ message: 'No se pudo comprobar la operación concurrente; reintentá con la misma clave', code: 'RETRYABLE_CONFLICT' }); return }
      const matches = operation !== null && replay.cajaId === operation.id && replay.tipo === operation.input.tipo && replay.cantidad === operation.input.cantidad && replay.motivo === operation.input.motivo
      if (matches) { res.status(200).json(replay); return }
      res.status(409).json({ message: 'La clave ya corresponde a otra operación; corregí la solicitud', code: 'IDEMPOTENCY_KEY_REUSED' }); return
    }
    if (cause instanceof HttpRouteError && cause.code === 'STOCK_INSUFICIENTE') { error(res, cause); return }
    error(res, cause)
  }
})
router.get('/configuraciones', requirePermission('deposito', 'ordenes.read'), async (_req, res) => {
  try { res.json(await prisma.configuracionAcondicionamiento.findMany({ include: { productoFinal: true, frasco: true, etiqueta: true, estuche: true, caja: true }, orderBy: { nombre: 'asc' } })) } catch (cause) { error(res, cause) }
})
router.post('/configuraciones', requirePermission('deposito', 'ordenes.approve'), async (req, res) => {
  if (!requireManager(req, res)) return
  try {
    const input = configSchema.parse(req.body)
    const caja = await prisma.cajaEmbalaje.findUnique({ where: { id: input.cajaId }, select: { productoFinalId: true, activo: true, inventario: { select: { id: true } } } })
    if (!caja || caja.productoFinalId !== input.productoFinalId || !caja.activo || !caja.inventario) { res.status(400).json({ message: 'La caja debe estar activa, pertenecer al producto terminado elegido y tener inventario asociado' }); return }
    res.status(201).json(await prisma.configuracionAcondicionamiento.create({ data: input, include: { productoFinal: true, frasco: true, etiqueta: true, estuche: true, caja: true } }))
  } catch (cause) { error(res, cause) }
})
router.patch('/configuraciones/:id/estado', requirePermission('deposito', 'ordenes.approve'), async (req, res) => {
  if (!requireManager(req, res)) return
  try { res.json(await prisma.configuracionAcondicionamiento.update({ where: { id: uuid.parse(req.params.id) }, data: activeSchema.parse(req.body) })) } catch (cause) { error(res, cause) }
})
router.get('/ordenes', requirePermission('deposito', 'ordenes.read'), async (_req, res) => {
  try { res.json(await prisma.ordenProduccionMulti.findMany({ include: { productoFinal: true, items: true }, orderBy: { createdAt: 'desc' } })) } catch (cause) { error(res, cause) }
})
router.post('/ordenes', requirePermission('deposito', 'ordenes.create'), async (req, res) => {
  if (!requireManager(req, res)) return
  try {
    const input = orderSchema.parse(req.body)
    const actor = req.depositoUser!.id
    let lines: Array<{ tipo: string; inventarioId: string; productoNombre: string; cantidad: number }>
    if (input.modo === 'POR_LOTE') {
      const config = await prisma.configuracionAcondicionamiento.findFirst({ where: { id: input.configuracionId, productoFinalId: input.productoFinalId, activo: true }, include: { frasco: true, etiqueta: true, estuche: true, caja: { include: { inventario: true } } } })
      if (!config) { res.status(400).json({ message: 'Configuración de lote no válida para el producto' }); return }
      if (!config.caja.inventario) throw new Error('HTTP_409: La caja de la configuración no tiene inventario asociado')
      const units = config.unidadesPorLote * input.cantidadLotes
      if (!Number.isSafeInteger(units)) { res.status(400).json({ message: 'El total de unidades excede el límite permitido' }); return }
      lines = [
        { tipo: 'frasco', inventarioId: config.frasco.id, productoNombre: config.frasco.articulo, cantidad: units },
        { tipo: 'etiqueta', inventarioId: config.etiqueta.id, productoNombre: config.etiqueta.articulo, cantidad: units },
        { tipo: 'estuche', inventarioId: config.estuche.id, productoNombre: config.estuche.articulo, cantidad: units },
        { tipo: 'caja', inventarioId: config.caja.inventario.id, productoNombre: config.caja.nombre, cantidad: Math.ceil(units / config.caja.frascosPorCaja) },
      ]
    } else {
      lines = await Promise.all(input.items.map(async (item) => {
        let nombre: string
        if (item.tipo === 'frasco') { const row = await prisma.inventarioFrasco.findUnique({ where: { id: item.inventarioId }, select: { articulo: true } }); if (!row) throw new Error('HTTP_400: Frasco inválido'); nombre = row.articulo }
        else if (item.tipo === 'etiqueta') { const row = await prisma.inventarioEtiqueta.findUnique({ where: { id: item.inventarioId }, select: { articulo: true } }); if (!row) throw new Error('HTTP_400: Etiqueta inválida'); nombre = row.articulo }
        else if (item.tipo === 'estuche') { const row = await prisma.inventarioEstuche.findUnique({ where: { id: item.inventarioId }, select: { articulo: true } }); if (!row) throw new Error('HTTP_400: Estuche inválido'); nombre = row.articulo }
        else { const row = await prisma.cajaEmbalaje.findFirst({ where: { inventario: { id: item.inventarioId }, activo: true }, select: { nombre: true } }); if (!row) throw new Error('HTTP_400: Caja inválida'); nombre = row.nombre }
        return { tipo: item.tipo, inventarioId: item.inventarioId, productoNombre: nombre, cantidad: item.cantidad }
      }))
    }
    const order = await prisma.ordenProduccionMulti.create({ data: { productoFinalId: input.productoFinalId, configuracionId: input.modo === 'POR_LOTE' ? input.configuracionId : null, modo: input.modo, cantidadLotes: input.modo === 'POR_LOTE' ? input.cantidadLotes : null, solicitadaPorId: actor, items: { create: lines.map((line) => ({ tipo: line.tipo, inventarioId: line.inventarioId, productoNombre: line.productoNombre, cantidadCalculada: line.cantidad, cantidadFinal: line.cantidad })) } }, include: { productoFinal: true, items: true } })
    res.status(201).json(order)
  } catch (cause) { error(res, cause) }
})
router.patch('/ordenes/:id/items', requirePermission('deposito', 'ordenes.adjust'), async (req, res) => {
  if (!requireManager(req, res)) return
  try {
    const id = uuid.parse(req.params.id); const input = adjustSchema.parse(req.body); const actor = req.depositoUser!.id
    const updated = await prisma.$transaction(async (tx) => {
      const order = await tx.ordenProduccionMulti.findUnique({ where: { id }, include: { items: true } })
      if (!order) throw new Error('HTTP_404: Orden no encontrada')
      if (order.estado !== 'solicitada') throw new Error('HTTP_409: La orden ya está confirmada')
      for (const change of input.items) {
        const line = order.items.find((item) => item.id === change.id)
        if (!line) throw new Error('HTTP_400: La línea no pertenece a esta orden')
        await tx.ordenProduccionMultiItem.update({ where: { id: line.id }, data: { cantidadFinal: change.cantidadFinal, motivoAjuste: change.cantidadFinal === line.cantidadCalculada ? null : change.motivo, ajustadaPorId: change.cantidadFinal === line.cantidadCalculada ? null : actor, ajustadaAt: change.cantidadFinal === line.cantidadCalculada ? null : new Date() } })
      }
      return tx.ordenProduccionMulti.findUniqueOrThrow({ where: { id }, include: { productoFinal: true, items: true } })
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
    res.json(updated)
  } catch (cause) { error(res, cause) }
})
router.post('/ordenes/:id/confirmar', requirePermission('deposito', 'ordenes.approve'), async (req, res) => {
  if (!requireManager(req, res)) return
  try {
    const id = uuid.parse(req.params.id); const actor = req.depositoUser!.id
    const order = await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string; estado: string }>>(Prisma.sql`SELECT id, estado::text AS estado FROM deposito.ordenes_produccion_multi WHERE id = ${id} FOR UPDATE`)
      if (!locked[0]) throw new Error('HTTP_404: Orden no encontrada')
      if (locked[0].estado === 'confirmada') return tx.ordenProduccionMulti.findUniqueOrThrow({ where: { id }, include: { productoFinal: true, items: true } })
      const lines = await tx.ordenProduccionMultiItem.findMany({ where: { ordenId: id }, orderBy: [{ tipo: 'asc' }, { inventarioId: 'asc' }] })
      for (const line of lines) {
        const quantity = line.cantidadFinal
        if (line.tipo === 'caja') {
          const rows = await tx.$queryRaw<Array<{ id: string; cantidad: number; caja_id: string }>>(Prisma.sql`SELECT i.id, i.cantidad, i.caja_id FROM deposito.inventario_cajas_embalaje i WHERE i.id = ${line.inventarioId} FOR UPDATE`)
          const inv = rows[0]; if (!inv || inv.cantidad < quantity) throw new Error(`HTTP_409: Stock insuficiente de ${line.productoNombre}`)
          const changed = await tx.inventarioCajaEmbalaje.updateMany({ where: { id: inv.id, cantidad: { gte: quantity } }, data: { cantidad: { decrement: quantity } } })
          if (changed.count !== 1) throw new Error(`HTTP_409: Stock insuficiente de ${line.productoNombre}`)
          const balance = inv.cantidad - quantity
          await tx.movimientoCajaEmbalaje.create({ data: { claveOperacion: `multi:${id}:${line.id}`, cajaId: inv.caja_id, tipo: 'egreso_orden', cantidad: quantity, delta: -quantity, saldoResultante: balance, referenciaId: id, motivo: 'Confirmación de orden multiinsumo', usuarioId: actor } })
          continue
        }
        let categoria: Categoria = line.tipo as Categoria
        if (line.tipo === 'frasco') {
          const rows = await tx.$queryRaw<Array<{ id: string; total: number; unidades_por_caja: number }>>(Prisma.sql`SELECT id, total, unidades_por_caja FROM deposito.inventario_frascos WHERE id = ${line.inventarioId} FOR UPDATE`)
          const inv = rows[0]; if (!inv || inv.total < quantity) throw new Error(`HTTP_409: Stock insuficiente de ${line.productoNombre}`)
          const remaining = inv.total - quantity
          const cajas = Math.floor(remaining / inv.unidades_por_caja); const sueltas = remaining % inv.unidades_por_caja
          const changed = await tx.inventarioFrasco.updateMany({ where: { id: inv.id, total: { gte: quantity } }, data: { total: remaining, cantidadCajas: cajas, unidadesSueltas: sueltas } })
          if (changed.count !== 1) throw new Error(`HTTP_409: Stock insuficiente de ${line.productoNombre}`)
        } else if (line.tipo === 'etiqueta') {
          const changed = await tx.inventarioEtiqueta.updateMany({ where: { id: line.inventarioId, cantidad: { gte: quantity } }, data: { cantidad: { decrement: quantity } } })
          if (changed.count !== 1) throw new Error(`HTTP_409: Stock insuficiente de ${line.productoNombre}`)
        } else if (line.tipo === 'estuche') {
          const changed = await tx.inventarioEstuche.updateMany({ where: { id: line.inventarioId, cantidad: { gte: quantity } }, data: { cantidad: { decrement: quantity } } })
          if (changed.count !== 1) throw new Error(`HTTP_409: Stock insuficiente de ${line.productoNombre}`)
        } else throw new Error('HTTP_400: Tipo de insumo no admitido')
        await tx.movimiento.create({ data: { tipo: 'egreso_orden', categoria, productoNombre: line.productoNombre, cantidad: -quantity, referenciaId: id, referenciaTipo: 'orden', justificacion: 'Confirmación de orden multiinsumo', createdBy: actor } })
      }
      await tx.ordenProduccionMulti.update({ where: { id }, data: { estado: 'confirmada', confirmadaPorId: actor, confirmedAt: new Date() } })
      return tx.ordenProduccionMulti.findUniqueOrThrow({ where: { id }, include: { productoFinal: true, items: true } })
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
    res.json(order)
  } catch (cause) { error(res, cause) }
})

export default router
