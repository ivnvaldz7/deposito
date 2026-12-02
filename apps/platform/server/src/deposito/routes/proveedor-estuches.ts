import { Router, type Response } from 'express'
import { Mercado } from '@platform/db'
import { z } from 'zod'
import { authenticate } from '../middleware/auth'
import { requirePermission } from '../../middlewares/require-permission'
import { syncDepositoStockSheetsAfterCommit } from '../services/stock-sheets-projection'
import {
  crearPedidoProveedor, listarPedidosProveedor, ProveedorEstuchesError, registrarEntregaProveedor,
} from '../services/proveedor-estuches-service'

const router = Router()
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}, 'Fecha inválida')
const cantidad = z.number().int().positive().max(2147483647)
const pedidoSchema = z.object({
  claveOperacion: z.string().uuid(), referencia: z.string().trim().max(100).optional(),
  fechaPedido: fecha, observacion: z.string().trim().max(500).optional(),
  items: z.array(z.object({ productoId: z.string().uuid(), mercado: z.nativeEnum(Mercado), cantidad })).min(1).max(100),
}).refine((value) => new Set(value.items.map((item) => `${item.productoId}:${item.mercado}`)).size === value.items.length, 'No repitas un estuche del mismo mercado')
const entregaSchema = z.object({
  claveOperacion: z.string().uuid(), itemId: z.string().uuid(), cantidad,
  fechaEntrega: fecha, observacion: z.string().trim().max(500).optional(), aceptarExcedente: z.boolean().default(false),
})
const listadoSchema = z.object({
  completados: z.enum(['false', 'true']).default('false'),
  pagina: z.coerce.number().int().min(1).max(1000000).default(1),
})

function errorResponse(res: Response, error: unknown): void {
  if (error instanceof ProveedorEstuchesError) { res.status(error.status).json({ message: error.message }); return }
  res.status(500).json({ message: 'No se pudo procesar el pedido a Esteban' })
}

router.get('/pedidos', authenticate, requirePermission('deposito', 'pendientes.read'), async (req, res): Promise<void> => {
  const parsed = listadoSchema.safeParse(req.query)
  if (!parsed.success) { res.status(400).json({ message: 'Filtros inválidos', errors: parsed.error.flatten() }); return }
  try { res.json(await listarPedidosProveedor(parsed.data.completados === 'true', parsed.data.pagina)) }
  catch (error) { errorResponse(res, error) }
})

router.post('/pedidos', authenticate, requirePermission('deposito', 'pendientes.manage'), async (req, res): Promise<void> => {
  const parsed = pedidoSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ message: 'Pedido inválido', errors: parsed.error.flatten() }); return }
  try {
    const result = await crearPedidoProveedor(parsed.data, req.depositoUser!.id)
    res.status(result.replay ? 200 : 201).json(result.pedido)
    void syncDepositoStockSheetsAfterCommit()
  } catch (error) { errorResponse(res, error) }
})

router.post('/pedidos/:id/entregas', authenticate, requirePermission('deposito', 'pendientes.manage'), async (req, res): Promise<void> => {
  const parsed = entregaSchema.safeParse(req.body)
  const id = z.string().uuid().safeParse(req.params['id'])
  if (!parsed.success || !id.success) { res.status(400).json({ message: 'Entrega inválida' }); return }
  try {
    const result = await registrarEntregaProveedor(id.data, parsed.data, req.depositoUser!.id)
    res.status(result.replay ? 200 : 201).json(result.pedido)
    void syncDepositoStockSheetsAfterCommit()
  } catch (error) { errorResponse(res, error) }
})

export default router
