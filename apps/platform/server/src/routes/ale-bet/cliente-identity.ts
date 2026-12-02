import { platformDb as prisma, type Prisma } from '@platform/db'
function normalizeClienteName(nombre: string): string {
  return nombre
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((word) => word !== 'SA' && word !== 'SRL')
    .join(' ')
}

function couldBeSameCliente(left: string, right: string): boolean {
  if (!left || !right) return false
  return left === right || left.startsWith(`${right} `) || right.startsWith(`${left} `)
}

export async function findDuplicateClienteName(inputs: { nombre: string; cuit?: string | null }[], excludeId?: string, db: Pick<Prisma.TransactionClient, "cliente"> = prisma): Promise<{ nombre: string; activo?: boolean } | null> {
  const existentes = await db.cliente.findMany({
    where: excludeId ? { id: { not: excludeId } } : undefined,
    select: { nombre: true, activo: true, cuit: true },
  })
  const normalizeCuit = (cuit?: string | null) => (cuit ?? '').replace(/\D/g, '')
  const normalizedIncoming = inputs.map(({ nombre, cuit }) => ({ nombre, normalized: normalizeClienteName(nombre), cuit: normalizeCuit(cuit) }))

  for (const incoming of normalizedIncoming) {
    const existente = existentes.find((cliente) => couldBeSameCliente(incoming.normalized, normalizeClienteName(cliente.nombre)) || (incoming.cuit.length === 11 && incoming.cuit === normalizeCuit(cliente.cuit)))
    if (existente) return existente
  }

  for (let index = 0; index < normalizedIncoming.length; index += 1) {
    const current = normalizedIncoming[index]!
    const duplicate = normalizedIncoming.slice(index + 1).find((candidate) => couldBeSameCliente(current.normalized, candidate.normalized) || (current.cuit.length === 11 && current.cuit === candidate.cuit))
    if (duplicate) return { nombre: duplicate.nombre }
  }

  return null
}

export function duplicateClienteError(cliente: { nombre: string; activo?: boolean }): { error: string } {
  if (cliente.activo === false) return { error: `El cliente "${cliente.nombre}" ya existe y está inactivo. Buscalo en Clientes para revisarlo y activarlo.` }
  return { error: `Ya existe o podría duplicar al cliente "${cliente.nombre}". Usá la ficha existente.` }
}

export class DuplicateCliente extends Error {
  constructor(readonly cliente: { nombre: string; activo?: boolean }) { super('Cliente duplicado') }
}
export async function lockClienteWrites(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$queryRaw`LOCK TABLE ale_bet."Cliente" IN SHARE ROW EXCLUSIVE MODE`
}
export async function assertNewClienteUnique(tx: Prisma.TransactionClient, input: { nombre: string; cuit?: string | null }): Promise<void> {
  await lockClienteWrites(tx)
  const duplicate = await findDuplicateClienteName([input], undefined, tx)
  if (duplicate) throw new DuplicateCliente(duplicate)
}
