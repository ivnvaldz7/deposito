type LotWithCreation = { id: string; createdAt: Date }
type InboundCandidate = { loteId: string | null; tipo: string; cantidad: number; createdAt: Date }
type MovementLocation = { tipo: string; origenUbicacionId?: string | null; destinoUbicacionId?: string | null }

/** Transfers change a location, but do not represent a new physical receipt. */
export function sortLotsByLatestInbound<T extends LotWithCreation>(lots: T[], movements: InboundCandidate[]): T[] {
  const latestInbound = new Map<string, number>()
  for (const movement of movements) {
    if (!movement.loteId || movement.cantidad <= 0 || movement.tipo === 'TRANSFERENCIA_INTERNA') continue
    const timestamp = movement.createdAt.getTime()
    if (timestamp > (latestInbound.get(movement.loteId) ?? -Infinity)) {
      latestInbound.set(movement.loteId, timestamp)
    }
  }

  return [...lots].sort((a, b) => {
    const aInbound = latestInbound.get(a.id)
    const bInbound = latestInbound.get(b.id)
    if (aInbound === undefined && bInbound !== undefined) return 1
    if (bInbound === undefined && aInbound !== undefined) return -1
    if (aInbound !== undefined && bInbound !== undefined && aInbound !== bInbound) return bInbound - aInbound
    return b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id)
  })
}

/** The displayed balance for a transfer is the destination balance after receipt. */
export function balanceLocationId(movement: MovementLocation): string | null {
  if (movement.tipo === 'TRANSFERENCIA_INTERNA') {
    return movement.destinoUbicacionId ?? movement.origenUbicacionId ?? null
  }
  return movement.origenUbicacionId ?? movement.destinoUbicacionId ?? null
}
