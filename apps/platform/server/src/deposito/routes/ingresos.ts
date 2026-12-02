import { EstadoProductoCatalogo, Mercado } from '@platform/db'
import { Request, Response, Router } from 'express'
import { z } from 'zod'
import { prisma } from '../lib/prisma'
import { authenticate } from '../middleware/auth'
import { requirePermission } from '../../middlewares/require-permission'
import { sseManager } from '../lib/sse-manager'
import { eventBus } from '@platform/core'
import { generarLote } from '../lib/lote-generator'
import { materialEmpaqueRequiereLote, validateIngresoCatalogo } from '../services/ingreso-catalogo-rules'
import { addDrugLotInventory, DrugLotConflictError, normalizeDrugLot } from '../services/droga-inventory-service'
import { ExpiryMonthValidationError, parseExpiryMonth } from '../services/expiry-month'
import { syncDepositoStockSheetsAfterCommit } from '../services/stock-sheets-projection'
import { acquireIdempotencyRecord, calculateFingerprint, completeIdempotencyRecord, getSingleIdempotencyKey, toPersistableResponseBody } from '../../utils/idempotency'

const router = Router()
const mercados = Object.values(Mercado) as [Mercado, ...Mercado[]]

const crearIngresoSchema = z.object({
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha inválido (YYYY-MM-DD)'),
  productoId: z.string().uuid(),
  lote: z.string().trim().min(1).max(50).optional(),
  vencimientoMes: z.string().regex(/^\d{4}-\d{2}$/, 'Vencimiento inválido. Usá mes y año (MM/AAAA).').optional(),
  mercado: z.enum(mercados).optional(),
  cantidad: z.number().positive().optional(),
  cantidadCajas: z.number().int().positive().optional(),
  unidadesPorCaja: z.number().int().positive().optional(),
  observaciones: z.string().max(500).optional(),
})

const crearActaDrogasSchema = z.object({
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  observaciones: z.string().max(500).optional(),
  items: z.array(z.object({
    productoId: z.string().uuid(),
    lote: z.string().trim().min(1).max(50),
    vencimientoMes: z.string().regex(/^\d{4}-\d{2}$/),
    cantidad: z.number().finite().positive().refine((value) => Math.round(value * 1000) / 1000 === value, 'La cantidad admite hasta 3 decimales'),
  })).min(1).max(50),
})

const actaDrogasResponseSchema = z.object({
  id: z.string().min(1),
  etiquetasCuarentena: z.array(z.object({ itemId: z.string(), producto: z.string(), lote: z.string(), fecha: z.string() })),
})

function invalid(res: Response, message: string) { res.status(400).json({ message }) }

router.get('/lote-existente', authenticate, requirePermission('deposito', 'ingresos.create'), async (req: Request, res: Response): Promise<void> => {
  const parsed = z.object({ productoId: z.string().uuid(), lote: z.string().trim().min(1).max(50) }).safeParse(req.query)
  if (!parsed.success) { invalid(res, 'Producto o lote inválido'); return }

  try {
    const existing = await prisma.inventarioDroga.findFirst({
      where: { productoId: parsed.data.productoId, lote: normalizeDrugLot(parsed.data.lote) },
      select: { id: true, lote: true, vencimiento: true },
    })
    res.json(existing ? {
      id: existing.id,
      lote: existing.lote,
      vencimientoMes: existing.vencimiento?.toISOString().slice(0, 7) ?? null,
    } : null)
  } catch (error) {
    console.error('[deposito:ingresos] No se pudo consultar el lote existente', error)
    res.status(500).json({ message: 'No se pudo consultar el lote existente' })
  }
})

router.post('/drogas', authenticate, requirePermission('deposito', 'ingresos.create'), async (req: Request, res: Response): Promise<void> => {
  const parsed = crearActaDrogasSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ message: 'Datos de acta inválidos', errors: parsed.error.flatten() }); return }
  const data = parsed.data
  let idempotencyKey: string | undefined
  try { idempotencyKey = getSingleIdempotencyKey(req.rawHeaders) } catch (error) {
    res.status(400).json({ message: error instanceof Error ? error.message : 'Clave de operación inválida' })
    return
  }
  if (!idempotencyKey) { invalid(res, 'Falta la clave de operación del acta'); return }

  try {
    const currentUser = await prisma.user.findUnique({ where: { id: req.depositoUser!.id }, select: { id: true, name: true } })
    if (!currentUser) { res.status(401).json({ message: 'La sesión es inválida. Volvé a iniciar sesión.' }); return }
    const created = await prisma.$transaction(async (tx) => {
      const scope = 'deposito.ingresos.drogas.crear'
      const acquisition = await acquireIdempotencyRecord(tx, currentUser.id, scope, idempotencyKey,
        calculateFingerprint(req.method, scope, '', data))
      if (acquisition.type === 'REPLAY') {
        const body = actaDrogasResponseSchema.parse(acquisition.body)
        return {
          body: { ...body, etiquetasCuarentena: body.etiquetasCuarentena.map((label) => ({ ...label, categoria: 'droga' as const })) },
          replayed: true,
        }
      }
      const ids = [...new Set(data.items.map((item) => item.productoId))]
      const products = await tx.depositoProducto.findMany({ where: { id: { in: ids } } })
      const byId = new Map(products.map((product) => [product.id, product]))
      const items = data.items.map((item, index) => {
        const product = byId.get(item.productoId)
        if (!product || product.categoria !== 'droga' || product.estado !== EstadoProductoCatalogo.ACTIVO) {
          throw { status: 400, message: 'Todos los renglones deben tener una droga activa del catálogo' }
        }
        return {
          productoId: product.id,
          nombre: product.nombreCompleto,
          lote: normalizeDrugLot(item.lote),
          vencimiento: parseExpiryMonth(item.vencimientoMes),
          cantidad: item.cantidad,
          index,
        }
      })
      const acta = await tx.acta.create({ data: {
        fecha: new Date(`${data.fecha}T00:00:00.000Z`), notas: data.observaciones ?? null, createdBy: currentUser.id,
      } })
      const itemIds: string[] = []
      for (const item of items) {
        const createdItem = await tx.actaItem.create({ data: {
          actaId: acta.id, productoId: item.productoId, categoria: 'droga', productoNombre: item.nombre,
          lote: item.lote, vencimiento: item.vencimiento,
          cantidadIngresada: item.cantidad, cantidadDistribuida: item.cantidad,
        } })
        itemIds[item.index] = createdItem.id
      }
      // Every transaction locks lots in the same order to avoid a cycle when
      // concurrent actas contain the same products in a different UI order.
      for (const item of [...items].sort((left, right) =>
        left.productoId.localeCompare(right.productoId) || left.lote.localeCompare(right.lote) || left.vencimiento.getTime() - right.vencimiento.getTime())) {
        await addDrugLotInventory(tx, {
          productoId: item.productoId, nombre: item.nombre, lote: item.lote,
          vencimiento: item.vencimiento, cantidad: item.cantidad,
        })
        await tx.movimiento.create({ data: {
          tipo: 'ingreso_acta', categoria: 'droga', productoId: item.productoId, productoNombre: item.nombre,
          lote: item.lote, cantidad: item.cantidad, referenciaId: itemIds[item.index]!,
          referenciaTipo: 'acta_item', createdBy: currentUser.id,
        } })
      }
      const completed = await tx.acta.update({ where: { id: acta.id }, data: { estado: 'completada' } })
      const body = { id: completed.id, etiquetasCuarentena: items.map((item) => ({
        itemId: itemIds[item.index]!, producto: item.nombre, lote: item.lote, fecha: data.fecha, categoria: 'droga' as const,
      })) }
      await completeIdempotencyRecord(tx, acquisition.id, 201, toPersistableResponseBody(body))
      return { body, replayed: false }
    })
    if (!created.replayed) {
      try {
        sseManager.broadcastGlobal({ tipo: 'ingreso_creado', mensaje: `Nueva acta de drogas por ${currentUser.name}`, datos: { actaId: created.body.id, fecha: data.fecha, items: data.items.length }, timestamp: new Date().toISOString() })
      } catch (error) { console.error('[deposito:ingresos] Acta guardada; falló la notificación SSE', error) }
      try {
        eventBus.emit({ app: 'deposito', tipo: 'ingreso_creado', titulo: 'Ingreso registrado', mensaje: `${data.items.length} renglones de drogas — ${currentUser.name}`, link: `/deposito/actas/${created.body.id}`, timestamp: new Date().toISOString() })
      } catch (error) { console.error('[deposito:ingresos] Acta guardada; falló la notificación interna', error) }
    } else res.setHeader('Idempotency-Replayed', 'true')
    res.status(201).json(created.body)
  } catch (error) {
    console.error(error)
    if (error instanceof DrugLotConflictError) { res.status(409).json({ message: error.message }); return }
    if (error instanceof ExpiryMonthValidationError) { invalid(res, error.message); return }
    if (typeof error === 'object' && error !== null && 'status' in error && typeof error.status === 'number' && 'message' in error && typeof error.message === 'string') {
      res.status(error.status).json({ message: error.message })
      return
    }
    res.status(500).json({ message: 'No se pudo registrar el acta de drogas. Intentá nuevamente.' })
  }
})

router.post('/', authenticate, requirePermission('deposito', 'ingresos.create'), async (req: Request, res: Response): Promise<void> => {
  const result = crearIngresoSchema.safeParse(req.body)
  if (!result.success) { res.status(400).json({ message: 'Datos inválidos', errors: result.error.flatten() }); return }
  const data = result.data
  const producto = await prisma.depositoProducto.findUnique({ where: { id: data.productoId } })
  if (!producto) { invalid(res, 'Producto no encontrado en el catálogo'); return }
  if (producto.categoria === 'droga') {
    res.status(410).json({ message: 'Actualizá la aplicación para registrar drogas en el acta con control de lotes' })
    return
  }
  if (producto.estado !== EstadoProductoCatalogo.ACTIVO) { res.status(409).json({ message: 'El producto debe estar activo para registrar ingresos' }); return }
  const materialConMercado = producto.categoria === 'etiqueta' || producto.categoria === 'estuche'
  const requiereLoteMaterial = producto.categoria === 'material_empaque' && materialEmpaqueRequiereLote(producto.nombreCompleto)
  try {
    validateIngresoCatalogo({
      categoria: producto.categoria,
      estado: producto.estado,
      mercadosHabilitados: producto.mercadosHabilitados,
      mercado: data.mercado,
      cantidad: data.cantidad,
      cantidadCajas: data.cantidadCajas,
      unidadesPorCaja: data.unidadesPorCaja,
      lote: data.lote,
      vencimiento: data.vencimientoMes,
      requiereLote: requiereLoteMaterial,
    })
  } catch (error) {
    invalid(res, error instanceof Error ? error.message : 'Datos de ingreso inválidos')
    return
  }

  let vencimiento: Date | null = null
  try {
    vencimiento = data.vencimientoMes ? parseExpiryMonth(data.vencimientoMes) : null
  } catch (error) {
    invalid(res, error instanceof Error ? error.message : 'Vencimiento inválido')
    return
  }

  const loteFinal = data.lote?.trim()
    || (producto.categoria === 'material_empaque' ? 'SIN-LOTE' : await generarLote())
  const cantidad = producto.categoria === 'frasco' ? data.cantidadCajas! * data.unidadesPorCaja! : data.cantidad!
  try {
    const currentUser = await prisma.user.findUnique({ where: { id: req.depositoUser!.id }, select: { id: true, name: true } })
    if (!currentUser) { res.status(401).json({ message: 'La sesión es inválida. Volvé a iniciar sesión.' }); return }
    const created = await prisma.$transaction(async (tx) => {
      const actaRecord = await tx.acta.create({ data: { fecha: new Date(`${data.fecha}T00:00:00.000Z`), notas: data.observaciones ?? null, createdBy: currentUser.id } })
      const item = await tx.actaItem.create({
        data: { actaId: actaRecord.id, productoId: producto.id, categoria: producto.categoria, productoNombre: producto.nombreCompleto, lote: loteFinal, vencimiento, mercado: materialConMercado ? data.mercado : null, cantidadIngresada: cantidad, cantidadDistribuida: cantidad },
      })
      if (producto.categoria === 'estuche') {
        const existing = await tx.inventarioEstuche.findUnique({ where: { productoId_mercado: { productoId: producto.id, mercado: data.mercado! } } })
        if (!existing) throw new Error('Falta el inventario inicial del mercado habilitado')
        await tx.inventarioEstuche.update({ where: { id: existing.id }, data: { cantidad: { increment: cantidad } } })
      } else if (producto.categoria === 'etiqueta') {
        const existing = await tx.inventarioEtiqueta.findUnique({ where: { productoId_mercado: { productoId: producto.id, mercado: data.mercado! } } })
        if (!existing) throw new Error('Falta el inventario inicial del mercado habilitado')
        await tx.inventarioEtiqueta.update({ where: { id: existing.id }, data: { cantidad: { increment: cantidad } } })
      } else if (producto.categoria === 'material_empaque') {
        const existing = await tx.inventarioMaterialEmpaque.findUnique({ where: { productoId: producto.id } })
        if (existing) {
          await tx.inventarioMaterialEmpaque.update({ where: { id: existing.id }, data: { cantidad: { increment: cantidad } } })
        } else {
          await tx.inventarioMaterialEmpaque.create({ data: { productoId: producto.id, articulo: producto.nombreCompleto, cantidad } })
        }
      } else {
        const existing = await tx.inventarioFrasco.findUnique({ where: { productoId: producto.id } })
        if (existing) {
          if (existing.unidadesPorCaja !== data.unidadesPorCaja) throw new Error('unidadesPorCaja debe coincidir con el inventario físico existente')
          await tx.inventarioFrasco.update({ where: { id: existing.id }, data: { cantidadCajas: { increment: data.cantidadCajas! }, total: { increment: cantidad } } })
        } else await tx.inventarioFrasco.create({ data: { productoId: producto.id, articulo: producto.nombreCompleto, unidadesPorCaja: data.unidadesPorCaja!, cantidadCajas: data.cantidadCajas!, unidadesSueltas: 0, total: cantidad } })
      }
      await tx.acta.update({ where: { id: actaRecord.id }, data: { estado: 'completada' } })
      await tx.movimiento.create({ data: { tipo: 'ingreso_acta', categoria: producto.categoria, productoNombre: producto.nombreCompleto, lote: requiereLoteMaterial ? loteFinal : null, cantidad, referenciaId: item.id, referenciaTipo: 'acta_item', createdBy: currentUser.id } })
      return { acta: actaRecord, item }
    })
    const { acta, item } = created
    sseManager.broadcastGlobal({ tipo: 'ingreso_creado', mensaje: `Nuevo ingreso de ${producto.nombreCompleto} por ${currentUser.name}`, datos: { actaId: acta.id, fecha: data.fecha, producto: producto.nombreCompleto, cantidad }, timestamp: new Date().toISOString() })
    eventBus.emit({ app: 'deposito', tipo: 'ingreso_creado', titulo: 'Ingreso registrado', mensaje: `${producto.nombreCompleto} — ${cantidad} uds — ${currentUser.name}`, link: `/deposito/actas/${acta.id}`, timestamp: new Date().toISOString() })
    if (producto.categoria === 'estuche' || producto.categoria === 'etiqueta' || producto.categoria === 'frasco') {
      void syncDepositoStockSheetsAfterCommit()
    }
    res.status(201).json({
      ...acta,
      // La misma etiqueta de ingreso se ofrece para cualquier insumo recibido.
      // El lote siempre existe aquí: lo informa el operador o se genera al crear
      // el ingreso, por lo que el diseño de cuarentena puede reutilizarse.
      etiquetaCuarentena: { itemId: item.id, producto: producto.nombreCompleto, lote: loteFinal, fecha: data.fecha, categoria: producto.categoria },
    })
  } catch (error) {
    console.error(error)
    if (error instanceof DrugLotConflictError) {
      res.status(409).json({ message: error.message })
      return
    }
    if (error instanceof ExpiryMonthValidationError) {
      invalid(res, error.message)
      return
    }
    res.status(500).json({ message: 'No se pudo registrar el ingreso. Intentá nuevamente.' })
  }
})

export default router
