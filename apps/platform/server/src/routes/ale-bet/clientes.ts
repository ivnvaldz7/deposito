import { Router } from 'express'
import { z } from 'zod'
import { platformDb as prisma, type Prisma } from '@platform/db'
import { requirePermission } from '../../middlewares/require-permission'

import { findDuplicateClienteName, duplicateClienteError, DuplicateCliente, lockClienteWrites } from './cliente-identity'

const router = Router()
const optionalContact = z.string().trim().min(1).max(120).optional()
const baseClienteSchema = z.object({
  nombre: z.string().trim().min(2).max(120),
  contacto: optionalContact,
  referencia: optionalContact,
  direccion: z.string().trim().max(200).optional(),
  localidad: z.string().trim().max(120).optional(),
  provincia: z.string().trim().max(120).optional(),
  cuit: z.string().trim().max(30).optional(),
  condicionIva: z.string().trim().max(80).optional(),
  condicionVenta: z.string().trim().max(80).optional(),
  transportistaPredeterminadoId: z.string().min(1).optional().nullable(),
})
const updateClienteSchema = z.object({ nombre: z.string().min(2).max(120).optional(), contacto: z.string().max(120).optional().nullable(), referencia: z.string().max(120).optional().nullable(), direccion: z.string().max(200).optional().nullable(), localidad: z.string().max(120).optional().nullable(), provincia: z.string().max(120).optional().nullable(), cuit: z.string().max(30).optional().nullable(), condicionIva: z.string().max(80).optional().nullable(), condicionVenta: z.string().max(80).optional().nullable(), transportistaPredeterminadoId: z.string().min(1).optional().nullable(), activo: z.boolean().optional(), estado: z.enum(['PENDIENTE_CLIENTE', 'VALIDADO']).optional() })

const clienteInclude = { transportistaPredeterminado: { select: { id: true, nombre: true, direccion: true } } } as const

function isUniqueConstraintError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error
    && (error.code === 'P2002' || error.code === '23505')
}

async function validateDefaultTransportista(id: string | null | undefined): Promise<boolean> {
  if (!id) return true
  return Boolean(await prisma.transportista.findFirst({ where: { id, activo: true }, select: { id: true } }))
}

router.get('/', requirePermission('ale-bet', 'clientes.read'), async (req, res) => { res.json(await prisma.cliente.findMany({ where: req.query.incluirInactivos === 'true' ? undefined : { activo: true }, orderBy: { nombre: 'asc' }, include: clienteInclude })) })
async function writeCliente<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    // Serialize predicate check + write, including normalized names and CUIT.
    await lockClienteWrites(tx)
    return work(tx)
  }, { timeout: 30000 })
}
function clienteWriteError(error: unknown, res: import('express').Response): boolean {
  if (error instanceof DuplicateCliente) { res.status(409).json(duplicateClienteError(error.cliente)); return true }
  if (isUniqueConstraintError(error)) { res.status(409).json({ error: 'Ya existe un cliente con ese nombre' }); return true }
  return false
}
router.post('/', requirePermission('ale-bet', 'clientes.create'), async (req, res) => {
  const parsed = baseClienteSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() }); return }
  if (!await validateDefaultTransportista(parsed.data.transportistaPredeterminadoId)) { res.status(400).json({ error: 'El transportista predeterminado no está disponible' }); return }
  const role = req.user?.apps['ale-bet']?.rol
  if (role === 'vendedor' && !parsed.data.contacto && !parsed.data.referencia) {
    res.status(400).json({ error: 'Datos inválidos', details: { formErrors: [], fieldErrors: { contacto: ['Debe informar un contacto o referencia para crear un cliente'] } } }); return
  }
  try {
    const cliente = await writeCliente(async (tx) => {
      const duplicate = await findDuplicateClienteName([parsed.data], undefined, tx)
      if (duplicate) throw new DuplicateCliente(duplicate)
      return tx.cliente.create({ data: { ...parsed.data, estado: role === 'vendedor' ? 'PENDIENTE_CLIENTE' : 'VALIDADO' } })
    })
    res.status(201).json(cliente)
  } catch (error) { if (!clienteWriteError(error, res)) throw error }
})
router.put('/:id', requirePermission('ale-bet', 'clientes.update'), async (req, res) => {
  const parsed = updateClienteSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() }); return }
  if (!await validateDefaultTransportista(parsed.data.transportistaPredeterminadoId)) { res.status(400).json({ error: 'El transportista predeterminado no está disponible' }); return }
  try {
    const cliente = await writeCliente(async (tx) => {
      const id = String(req.params.id)
      const current = await tx.cliente.findUnique({ where: { id }, select: { nombre: true, cuit: true } })
      const nombre = parsed.data.nombre && parsed.data.nombre !== current?.nombre ? parsed.data.nombre : ''
      const cuit = parsed.data.cuit && parsed.data.cuit !== current?.cuit ? parsed.data.cuit : undefined
      if (nombre || cuit) {
        const duplicate = await findDuplicateClienteName([{ nombre, cuit }], id, tx)
        if (duplicate) throw new DuplicateCliente(duplicate)
      }
      return tx.cliente.update({ where: { id }, data: parsed.data })
    })
    res.json(cliente)
  } catch (error) { if (!clienteWriteError(error, res)) throw error }
})
router.post('/import', requirePermission('ale-bet', 'clientes.import'), async (req, res) => {
  const parsed = z.object({ clientes: z.array(baseClienteSchema).min(1).max(500) }).safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() }); return }
  try {
    const result = await writeCliente(async (tx) => {
      const duplicate = await findDuplicateClienteName(parsed.data.clientes, undefined, tx)
      if (duplicate) throw new DuplicateCliente(duplicate)
      return tx.cliente.createMany({ data: parsed.data.clientes.map((cliente) => ({ ...cliente, estado: 'VALIDADO' })), skipDuplicates: false })
    })
    res.status(201).json({ imported: result.count, total: parsed.data.clientes.length })
  } catch (error) { if (!clienteWriteError(error, res)) throw error }
})
export default router
