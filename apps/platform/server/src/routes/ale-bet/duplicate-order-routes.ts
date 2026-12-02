import { Router } from 'express'
import { z } from 'zod'
import { platformDb as prisma } from '@platform/db'
import { getAppAccess, type JwtPayload } from '@platform/core'
import { requirePermission } from '../../middlewares/require-permission'
import { acquireIdempotencyRecord, calculateFingerprint, completeIdempotencyRecord, getSingleIdempotencyKey, toPersistableResponseBody } from '../../utils/idempotency'
import { cancelDuplicateOrder, DuplicateOrderConflict, previewDuplicateOrder } from './duplicate-order-service'
import { StockConflictError } from './reservas-service'
import { syncStockProjectionAfterCommit } from './stock-projection/direct-sync'

const router = Router()
const schema = z.object({ originalId: z.string().min(1), expectedVersion: z.number().int().positive(), fingerprint: z.string().length(64), motivo: z.string().trim().min(3).max(500), sinSegundaEntregaFisica: z.literal(true) })
const permission = requirePermission('ale-bet', 'pedidos.return')

router.use('/:id/anular-duplicado', permission, (req, res, next) => {
  const role = getAppAccess(req.user as JwtPayload, 'ale-bet')?.rol
  if (role !== 'admin' && role !== 'encargado') { res.status(403).json({ error: 'Solo Admin o Encargado puede anular pedidos duplicados' }); return }
  next()
})

router.get('/:id/anular-duplicado', async (req, res, next) => {
  try {
    res.json(await prisma.$transaction((tx) => previewDuplicateOrder(tx, String(req.params.id))))
  } catch (error) {
    if (error instanceof DuplicateOrderConflict) { res.status(409).json({ error: error.message }); return }
    next(error)
  }
})

router.post('/:id/anular-duplicado', async (req, res, next) => {
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: 'Indicá el pedido original, motivo y confirmá que no hubo una segunda entrega física' }); return }
  try {
    const key = getSingleIdempotencyKey(req.rawHeaders)
    if (!key) { res.status(400).json({ error: 'Se requiere una clave de idempotencia' }); return }
    const user = req.user as JwtPayload
    const pedidoId = String(req.params.id)
    const scope = 'ale-bet.pedido.anular-duplicado'
    const fingerprint = calculateFingerprint(req.method, scope, pedidoId, parsed.data)
    const result = await prisma.$transaction(async (tx) => {
      const acquired = await acquireIdempotencyRecord(tx, user.sub, scope, key, fingerprint)
      if (acquired.type === 'REPLAY') return { replayed: true, body: acquired.body }
      const body = await cancelDuplicateOrder(tx, { pedidoId, ...parsed.data, actorId: user.sub, actorName: user.name || user.email })
      await completeIdempotencyRecord(tx, acquired.id, 200, toPersistableResponseBody(body))
      return { replayed: false, body }
    }, { maxWait: 5000, timeout: 20000 })
    if (result.replayed) res.setHeader('Idempotency-Replayed', 'true')
    await syncStockProjectionAfterCommit()
    res.json(result.body)
  } catch (error) {
    if (error instanceof DuplicateOrderConflict || error instanceof StockConflictError) { res.status(409).json({ error: error.message }); return }
    if (typeof error === 'object' && error !== null && 'status' in error && (error.status === 400 || error.status === 409) && 'message' in error && typeof error.message === 'string') {
      res.status(error.status).json({ error: error.message }); return
    }
    next(error)
  }
})

export default router
