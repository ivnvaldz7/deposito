import { Router, Request, Response } from 'express'
import { generarLote } from '../lib/lote-generator'
import { authenticate } from '../middleware/auth'
import { requirePermission } from '../../middlewares/require-permission'

const router = Router()

/**
 * GET /siguiente
 *
 * Devuelve el próximo número de lote disponible para productos ME.
 * Escanea todos los items de acta no-droga y devuelve el máximo número + 1.
 *
 * Response: { lote: "3436" }
 */
router.get('/siguiente', authenticate, requirePermission('deposito', 'lotes.read.next'), async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ lote: await generarLote() })
  } catch (error) {
    console.error('Error al obtener siguiente lote:', error)
    res.status(500).json({ message: 'Error interno del servidor' })
  }
})

export default router
