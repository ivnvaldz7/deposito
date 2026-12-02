import { normalizeDrugLot } from '../services/droga-inventory-service'
import { Router, Request, Response } from 'express'
import { z } from 'zod'
import { CondicionEmbalaje, Mercado } from '@platform/db'
import { prisma } from '../lib/prisma'
import { authenticate } from '../middleware/auth'
import { requirePermission } from '../../middlewares/require-permission'
import { sseManager } from '../lib/sse-manager'
import { eventBus } from '@platform/core'
import { generarLote } from '../lib/lote-generator'
import { resolveCanonicalProductName } from '../lib/producto-catalogo'
import { resolveUniqueFrascoCandidate } from './shared/frasco-inventory-resolution'

import { corregirLoteActa, ActaLotConflict } from '../services/corregir-lote-acta'
import { getSingleIdempotencyKey, calculateFingerprint, acquireIdempotencyRecord, completeIdempotencyRecord, toPersistableResponseBody } from '../../utils/idempotency'

const router = Router()
const corregirLoteSchema = z.object({ loteAnterior: z.string().trim().min(1).max(60), loteNuevo: z.string().trim().min(1).max(60).transform(normalizeDrugLot), motivo: z.string().trim().min(5).max(500) })
router.post('/:id/items/:itemId/corregir-lote', authenticate, requirePermission('deposito', 'actas.items.distribute'), async (req, res) => {
  const parsed = corregirLoteSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ message: 'Revisá los lotes y el motivo.' }); return }
  const key = getSingleIdempotencyKey(req.rawHeaders)
  if (!key) { res.status(400).json({ message: 'Idempotency-Key requerido' }); return }
  const actaId = String(req.params.id), itemId = String(req.params.itemId)
  const actorId = req.depositoUser!.id
  try {
    const result = await prisma.$transaction(async tx => {
      const record = await acquireIdempotencyRecord(tx, actorId, 'actas.corregir-lote', key, calculateFingerprint('POST', 'actas.corregir-lote', itemId, parsed.data))
      if (record.type === 'REPLAY') return record.body
      const item = await corregirLoteActa(tx, { ...parsed.data, actaId, itemId, actorId })
      const response = toPersistableResponseBody(item)
      await completeIdempotencyRecord(tx, record.id, 200, response)
      return response
    }, { timeout: 15000 })
    res.json(result)
  } catch (error) {
    if (error instanceof ActaLotConflict) { res.status(409).json({ message: error.message }); return }
    throw error
  }
})

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Normaliza un nombre para comparación: elimina TODOS los espacios y convierte a uppercase.
 * Resuelve diferencias como "100 ML" vs "100ML" o "olivitasan" vs "OLIVITASAN".
 */
function normalizeForMatch(str: string): string {
  return resolveCanonicalProductName(str)
}

function toEndOfMonthDate(value: string): Date {
  if (/^\d{4}-\d{2}$/.test(value)) {
    const [yearRaw, monthRaw] = value.split('-')
    const year = Number(yearRaw)
    const monthIndex = Number(monthRaw) - 1
    return new Date(Date.UTC(year, monthIndex + 1, 0, 0, 0, 0, 0))
  }

  return new Date(value + 'T00:00:00.000Z')
}

// ─── Schemas ──────────────────────────────────────────────────────────────────

const crearActaSchema = z.object({
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha inválido (YYYY-MM-DD)'),
  notas: z.string().max(500).optional(),
})

const MERCADOS = Object.values(Mercado) as [Mercado, ...Mercado[]]
const CONDICIONES_EMBALAJE = Object.values(CondicionEmbalaje) as [
  CondicionEmbalaje,
  ...CondicionEmbalaje[],
]

const agregarItemSchema = z
  .object({
    categoria: z.enum(['droga', 'estuche', 'etiqueta', 'frasco']),
    productoId: z.string().uuid().optional(),
    productoNombre: z.string().min(2).max(100),
    lote: z.string().trim().max(50).optional(),
    vencimiento: z.string().regex(/^\d{4}-\d{2}(-\d{2})?$/).optional(),
    temperaturaTransporte: z.string().trim().max(50).optional(),
    condicionEmbalaje: z.enum(CONDICIONES_EMBALAJE).optional(),
    observacionesCalidad: z.string().trim().max(1000).optional(),
    aprobadoCalidad: z.boolean().optional(),
    cantidadIngresada: z.number().int().positive(),
    mercado: z.enum(MERCADOS).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.categoria === 'droga' && !data.lote?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'El lote es obligatorio para drogas',
        path: ['lote'],
      })
    }
  })

const distribuirSchema = z.object({
  cantidad: z.number().int().positive(),
  loteId: z.string().uuid().optional(),       // override FIFO manual — id of InventarioDroga record
  justificacion: z.string().max(300).optional(), // requerido cuando se usa override
})

// ─── GET /api/actas — listar (auth) ──────────────────────────────────────────

router.get('/', authenticate, requirePermission('deposito', 'actas.read'), async (_req: Request, res: Response): Promise<void> => {
  try {
    const actas = await prisma.acta.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        user: { select: { name: true } },
        _count: { select: { items: true } },
        items: {
          select: {
            id: true,
            lote: true,
            categoria: true,
            productoNombre: true,
            cantidadIngresada: true,
            cantidadDistribuida: true,
            mercado: true,
            temperaturaTransporte: true,
            condicionEmbalaje: true,
            observacionesCalidad: true,
            aprobadoCalidad: true,
          },
          orderBy: { createdAt: 'asc' as const },
        },
      },
    })
    res.json(actas)
  } catch (error) {
    console.error(error)
    res.status(500).json({ message: 'Error interno del servidor' })
  }
})

// ─── POST /api/actas — crear (encargado) ─────────────────────────────────────

router.post(
  '/',
  authenticate,
  requirePermission('deposito', 'actas.create'),
  async (req: Request, res: Response): Promise<void> => {
    const result = crearActaSchema.safeParse(req.body)
    if (!result.success) {
      res.status(400).json({ message: 'Datos inválidos', errors: result.error.flatten() })
      return
    }

    const { fecha, notas } = result.data

    try {
      const currentUser = await prisma.user.findUnique({
        where: { id: req.depositoUser!.id },
        select: { id: true, name: true },
      })

      if (!currentUser) {
        res.status(401).json({
          message: 'La sesión es inválida o está desactualizada. Volvé a iniciar sesión.',
        })
        return
      }

      const acta = await prisma.acta.create({
        data: {
          fecha: new Date(fecha + 'T00:00:00.000Z'),
          notas: notas ?? null,
          createdBy: currentUser.id,
        },
      })

      sseManager.broadcastGlobal({
        tipo: 'ingreso_creado',
        mensaje: `Nuevo acta de ingreso creada por ${currentUser.name}`,
        datos: { actaId: acta.id, fecha, createdBy: currentUser.name },
        timestamp: new Date().toISOString(),
      })
      eventBus.emit({
        app: 'deposito',
        tipo: 'ingreso_creado',
        titulo: 'Acta de ingreso',
        mensaje: `Nuevo acta de ingreso creada por ${currentUser.name}`,
        link: `/deposito/actas/${acta.id}`,
        timestamp: new Date().toISOString(),
      })

      res.status(201).json(acta)
    } catch (error) {
      console.error(error)
      res.status(500).json({ message: 'Error interno del servidor' })
    }
  }
)

// ─── GET /api/actas/:id — detalle (auth) ─────────────────────────────────────

router.get('/:id', authenticate, requirePermission('deposito', 'actas.read'), async (req: Request, res: Response): Promise<void> => {
  const id = req.params['id'] as string

  try {
    const acta = await prisma.acta.findUnique({
      where: { id },
      include: {
        user: { select: { name: true } },
        items: { orderBy: { createdAt: 'asc' } },
      },
    })

    if (!acta) {
      res.status(404).json({ message: 'Acta no encontrada' })
      return
    }

    res.json(acta)
  } catch (error) {
    console.error(error)
    res.status(500).json({ message: 'Error interno del servidor' })
  }
})

// ─── POST /api/actas/:id/items — agregar item (encargado) ────────────────────

router.post(
  '/:id/items',
  authenticate,
  requirePermission('deposito', 'actas.items.add'),
  async (req: Request, res: Response): Promise<void> => {
    const actaId = req.params['id'] as string

    const result = agregarItemSchema.safeParse(req.body)
    if (!result.success) {
      res.status(400).json({ message: 'Datos inválidos', errors: result.error.flatten() })
      return
    }

    const { categoria, mercado } = result.data
    if ((categoria === 'estuche' || categoria === 'etiqueta') && !mercado) {
      res.status(400).json({ message: 'El campo mercado es obligatorio para estuches y etiquetas' })
      return
    }

    try {
      const actaExists = await prisma.acta.findUnique({ where: { id: actaId } })
      if (!actaExists) {
        res.status(404).json({ message: 'Acta no encontrada' })
        return
      }

      if (actaExists.estado === 'completada') {
        res.status(400).json({ message: 'No se pueden agregar ítems a un acta completada' })
        return
      }

      // Si viene productoId, validar en catálogo y usar nombreCompleto como nombre canónico
      let productoId: string | undefined = result.data.productoId
      let productoNombre = result.data.productoNombre
      if (productoId) {
        const producto = await prisma.depositoProducto.findUnique({ where: { id: productoId } })
        if (!producto || producto.categoria !== categoria) {
          res.status(400).json({ message: 'DepositoProducto no encontrado en el catálogo o categoría incorrecta' })
          return
        }
        productoNombre = producto.nombreCompleto
      }

      // Drogas: lote manual obligatorio. Resto: autogenerado, ignorar lo que venga del frontend.
      const lote =
        categoria === 'droga'
          ? result.data.lote!.trim()
          : await generarLote()

      const item = await prisma.actaItem.create({
        data: {
          actaId,
          productoId: productoId ?? null,
          categoria: result.data.categoria,
          productoNombre,
          lote,
          vencimiento: result.data.vencimiento
            ? toEndOfMonthDate(result.data.vencimiento)
            : null,
          temperaturaTransporte: result.data.temperaturaTransporte?.trim() || null,
          condicionEmbalaje: result.data.condicionEmbalaje ?? null,
          observacionesCalidad: result.data.observacionesCalidad?.trim() || null,
          aprobadoCalidad: result.data.aprobadoCalidad ?? false,
          cantidadIngresada: result.data.cantidadIngresada,
          mercado: result.data.mercado ?? null,
        },
      })
      res.status(201).json(item)
    } catch (error) {
      console.error(error)
      res.status(500).json({ message: 'Error interno del servidor' })
    }
  }
)

// ─── PUT /api/actas/:id/items/:itemId/aprobar-calidad (encargado) ───────────

router.put(
  '/:id/items/:itemId/aprobar-calidad',
  authenticate,
  requirePermission('deposito', 'actas.items.quality_approve'),
  async (req: Request, res: Response): Promise<void> => {
    const actaId = req.params['id'] as string
    const itemId = req.params['itemId'] as string

    try {
      const item = await prisma.actaItem.findUnique({ where: { id: itemId } })

      if (!item || item.actaId !== actaId) {
        res.status(404).json({ message: 'Item no encontrado' })
        return
      }

      const updatedItem = await prisma.actaItem.update({
        where: { id: itemId },
        data: { aprobadoCalidad: true },
      })

      res.json(updatedItem)
    } catch (error) {
      console.error(error)
      res.status(500).json({ message: 'Error interno del servidor' })
    }
  }
)

// ─── POST /api/actas/:id/items/:itemId/distribuir (encargado) ────────────────

router.post(
  '/:id/items/:itemId/distribuir',
  authenticate,
  requirePermission('deposito', 'actas.items.distribute'),
  async (req: Request, res: Response): Promise<void> => {
    const actaId = req.params['id'] as string
    const itemId = req.params['itemId'] as string

    const result = distribuirSchema.safeParse(req.body)
    if (!result.success) {
      res.status(400).json({ message: 'Datos inválidos', errors: result.error.flatten() })
      return
    }

    const { cantidad } = result.data

    try {
      const { item: updatedItem, acta: updatedActa } = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM deposito.acta_items WHERE id = ${itemId} FOR UPDATE`
        // 1. Fetch item y validar que pertenece al acta
        const item = await tx.actaItem.findUnique({ where: { id: itemId } })
        if (!item || item.actaId !== actaId) {
          throw new Error('Item no encontrado')
        }
        const acta = await tx.acta.findUnique({ where: { id: actaId } })
        if (!acta) {
          throw new Error('Acta no encontrada')
        }
        if (acta.estado === 'completada') {
          throw new Error('No se puede distribuir una acta completada')
        }

        const restante = item.cantidadIngresada - item.cantidadDistribuida
        if (cantidad > restante) {
          throw new Error(`Cantidad excede lo disponible (restante: ${restante})`)
        }

        // 2. Actualizar inventario según categoría
        // Prioridad: buscar por productoId (confiable). Fallback: normalizeForMatch (legacy).
        if (item.categoria === 'droga') {
          let invDroga = item.productoId
            ? await tx.inventarioDroga.findFirst({
                where: { productoId: item.productoId, lote: item.lote },
              })
            : null
          if (!invDroga) {
            const buscar = normalizeForMatch(item.productoNombre)
            const candidatos = await tx.inventarioDroga.findMany({ where: { lote: item.lote } })
            invDroga = candidatos.find((d) => normalizeForMatch(d.nombre) === buscar) ?? null
            console.log(`Buscando: ${buscar} en droga — encontrado: ${invDroga ? 'si' : 'no'}`)
          }
          if (invDroga) {
            await tx.inventarioDroga.update({
              where: { id: invDroga.id },
              data: {
                cantidad: { increment: cantidad },
                ...(item.vencimiento ? { vencimiento: item.vencimiento } : {}),
              },
            })
          } else {
            await tx.inventarioDroga.create({
              data: {
                productoId: item.productoId ?? null,
                nombre: item.productoNombre,
                lote: item.lote,
                vencimiento: item.vencimiento,
                cantidad,
              },
            })
          }
        } else if (item.categoria === 'estuche') {
          if (!item.mercado) {
            throw new Error('El item no tiene mercado asignado')
          }
          let existing = item.productoId
            ? await tx.inventarioEstuche.findFirst({
                where: { productoId: item.productoId, mercado: item.mercado },
              })
            : null
          if (!existing) {
            const buscar = normalizeForMatch(item.productoNombre)
            const candidatos = await tx.inventarioEstuche.findMany({ where: { mercado: item.mercado } })
            existing = candidatos.find((e) => normalizeForMatch(e.articulo) === buscar) ?? null
            console.log(`Buscando: ${buscar} en estuche (${item.mercado}) — encontrado: ${existing ? 'si' : 'no'}`)
          }
          if (!existing) {
            throw new Error('DepositoProducto no encontrado en inventario de estuche')
          }
          await tx.inventarioEstuche.update({
            where: { id: existing.id },
            data: { cantidad: { increment: cantidad } },
          })
        } else if (item.categoria === 'etiqueta') {
          if (!item.mercado) {
            throw new Error('El item no tiene mercado asignado')
          }
          let existing = item.productoId
            ? await tx.inventarioEtiqueta.findFirst({
                where: { productoId: item.productoId, mercado: item.mercado },
              })
            : null
          if (!existing) {
            const buscar = normalizeForMatch(item.productoNombre)
            const candidatos = await tx.inventarioEtiqueta.findMany({ where: { mercado: item.mercado } })
            existing = candidatos.find((e) => normalizeForMatch(e.articulo) === buscar) ?? null
            console.log(`Buscando: ${buscar} en etiqueta (${item.mercado}) — encontrado: ${existing ? 'si' : 'no'}`)
          }
          if (!existing) {
            throw new Error('DepositoProducto no encontrado en inventario de etiqueta')
          }
          await tx.inventarioEtiqueta.update({
            where: { id: existing.id },
            data: { cantidad: { increment: cantidad } },
          })
        } else if (item.categoria === 'frasco') {
          let frasco = item.productoId
            ? await tx.inventarioFrasco.findFirst({
                where: { productoId: item.productoId },
              })
            : null
          if (!frasco) {
            const buscar = normalizeForMatch(item.productoNombre)
            const candidatos = await tx.inventarioFrasco.findMany()
            frasco = resolveUniqueFrascoCandidate(buscar, candidatos)
            console.log(`Buscando: ${buscar} en frasco — encontrado: ${frasco ? 'si' : 'no'}`)
          }
          if (!frasco) {
            throw new Error('DepositoProducto no encontrado en inventario de frasco')
          }
          await tx.inventarioFrasco.update({
            where: { id: frasco.id },
            data: {
              cantidadCajas: { increment: cantidad },
              total: { increment: cantidad * frasco.unidadesPorCaja },
            },
          })
        }

        // 3. Crear movimiento de auditoría
        await tx.movimiento.create({
          data: {
            tipo: 'ingreso_acta',
            categoria: item.categoria,
            productoNombre: item.productoNombre,
            lote: item.categoria === 'droga' ? item.lote : null,
            cantidad,
            referenciaId: itemId,
            referenciaTipo: 'acta_item',
            createdBy: req.depositoUser!.id,
          },
        })

        // 4. Actualizar cantidadDistribuida del item
        const item2 = await tx.actaItem.update({
          where: { id: itemId },
          data: { cantidadDistribuida: { increment: cantidad } },
        })

        // 5. Recalcular estado del acta
        const todosItems = await tx.actaItem.findMany({ where: { actaId } })

        const todosCompletos = todosItems.every(
          (i) => i.cantidadDistribuida >= i.cantidadIngresada
        )
        const hayDistribucion = todosItems.some((i) => i.cantidadDistribuida > 0)

        const nuevoEstado = todosCompletos
          ? ('completada' as const)
          : hayDistribucion
          ? ('parcial' as const)
          : ('pendiente' as const)

        const acta2 = await tx.acta.update({
          where: { id: actaId },
          data: { estado: nuevoEstado },
        })

        return { item: item2, acta: acta2 }
      })

      // Emitir stock_actualizado globalmente
      sseManager.broadcastGlobal({
        tipo: 'stock_actualizado',
        mensaje: `Stock de ${updatedItem.productoNombre} actualizado (+${cantidad})`,
        datos: {
          producto: updatedItem.productoNombre,
          categoria: updatedItem.categoria,
          cantidad,
          tipo: 'ingreso',
        },
        timestamp: new Date().toISOString(),
      })
      eventBus.emit({
        app: 'deposito',
        tipo: 'stock_actualizado',
        titulo: 'Stock actualizado',
        mensaje: `Stock de ${updatedItem.productoNombre} actualizado (+${cantidad})`,
        timestamp: new Date().toISOString(),
      })

      // Emitir vencimiento_proximo si droga con vencimiento en <30 días
      if (updatedItem.categoria === 'droga' && updatedItem.vencimiento) {
        const diasRestantes = Math.floor(
          (new Date(updatedItem.vencimiento).getTime() - Date.now()) / 86_400_000
        )
        if (diasRestantes <= 30) {
          sseManager.broadcastGlobal({
            tipo: 'vencimiento_proximo',
            mensaje: `"${updatedItem.productoNombre}" (lote ${updatedItem.lote}) vence en ${diasRestantes} día${diasRestantes !== 1 ? 's' : ''}`,
            datos: {
              producto: updatedItem.productoNombre,
              lote: updatedItem.lote,
              vencimiento: updatedItem.vencimiento,
              diasRestantes,
            },
            timestamp: new Date().toISOString(),
          })
          eventBus.emit({
            app: 'deposito',
            tipo: 'vencimiento_proximo',
            titulo: 'Vencimiento próximo',
            mensaje: `"${updatedItem.productoNombre}" (lote ${updatedItem.lote}) vence en ${diasRestantes} día${diasRestantes !== 1 ? 's' : ''}`,
            link: `/deposito/drogas`,
            timestamp: new Date().toISOString(),
          })
        }
      }

      res.json({ item: updatedItem, acta: updatedActa })
    } catch (err) {
      console.error(err)
      const msg = err instanceof Error ? err.message : 'Error interno del servidor'
      const status = msg.startsWith('HTTP_409:') ? 409 : 400
      res.status(status).json({ message: msg.replace(/^HTTP_\d{3}:\s*/, '') })
    }
  }
)

export default router
