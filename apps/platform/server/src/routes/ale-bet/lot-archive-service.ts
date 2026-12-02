import { Prisma } from '@platform/db'
import { markStockProjectionDirty } from './stock-projection/outbox'

export const LOT_ARCHIVED_AUDIT_ACTION = 'ALEBET_LOTE_ARCHIVADO'

type LockedLot = { numero: string; activo: boolean }
type ArchiveRecord = { productoId: string; loteId: string; numero: string; actorId: string }

export interface LotArchiveRepository {
  lockLot(productoId: string, loteId: string): Promise<LockedLot | null>
  getStockTotal(productoId: string, loteId: string): Promise<number>
  countActiveReservations(loteId: string): Promise<number>
  setArchived(loteId: string): Promise<void>
  recordArchive(input: ArchiveRecord): Promise<Date>
  markProjectionDirty(productoId: string, causeId: string): Promise<void>
}

export type LotArchiveErrorCode = 'NOT_FOUND' | 'ALREADY_ARCHIVED' | 'HAS_STOCK' | 'RESERVED'

export class LotArchiveError extends Error {
  constructor(public readonly code: LotArchiveErrorCode, message: string) {
    super(message)
    this.name = 'LotArchiveError'
  }
}

export async function archiveExhaustedLot(
  repository: LotArchiveRepository,
  input: { productoId: string; loteId: string; actorId: string; causeId: string },
): Promise<{ loteId: string; numero: string; archivadoAt: string; archivadoPorId: string }> {
  const lot = await repository.lockLot(input.productoId, input.loteId)
  if (!lot) throw new LotArchiveError('NOT_FOUND', 'Lote no encontrado para el producto')
  if (!lot.activo) throw new LotArchiveError('ALREADY_ARCHIVED', 'El lote ya está archivado')

  const stockTotal = await repository.getStockTotal(input.productoId, input.loteId)
  if (stockTotal !== 0) throw new LotArchiveError('HAS_STOCK', 'Solo se pueden archivar lotes con saldo total cero')

  const reservations = await repository.countActiveReservations(input.loteId)
  if (reservations > 0) throw new LotArchiveError('RESERVED', 'El lote tiene reservas activas')

  await repository.setArchived(input.loteId)
  const archivedAt = await repository.recordArchive({
    productoId: input.productoId,
    loteId: input.loteId,
    numero: lot.numero,
    actorId: input.actorId,
  })
  await repository.markProjectionDirty(input.productoId, input.causeId)
  return { loteId: input.loteId, numero: lot.numero, archivadoAt: archivedAt.toISOString(), archivadoPorId: input.actorId }
}

export function prismaLotArchiveRepository(tx: Prisma.TransactionClient): LotArchiveRepository {
  return {
    async lockLot(productoId, loteId) {
      const lots = await tx.$queryRaw<Array<{ numero: string; activo: boolean }>>(Prisma.sql`
        SELECT numero, activo FROM "ale_bet"."Lote"
        WHERE id = ${loteId} AND "productoId" = ${productoId}
        FOR UPDATE
      `)
      return lots[0] ?? null
    },
    async getStockTotal(productoId, loteId) {
      const balances = await tx.$queryRaw<Array<{ cantidad: number }>>(Prisma.sql`
        SELECT cantidad FROM "ale_bet"."SaldoStock"
        WHERE "productoId" = ${productoId} AND "loteId" = ${loteId}
        ORDER BY id FOR UPDATE
      `)
      return balances.reduce((sum, balance) => sum + balance.cantidad, 0)
    },
    countActiveReservations(loteId) {
      return tx.reservaStock.count({ where: { loteId, estado: 'ACTIVA' } })
    },
    async setArchived(loteId) {
      await tx.lote.update({ where: { id: loteId }, data: { activo: false } })
    },
    async recordArchive(input) {
      const audit = await tx.platformAuditoria.create({
        data: {
          actorId: input.actorId,
          action: LOT_ARCHIVED_AUDIT_ACTION,
          app: 'ale_bet',
          previous: { productoId: input.productoId, loteId: input.loteId, numero: input.numero, activo: true },
          next: { productoId: input.productoId, loteId: input.loteId, numero: input.numero, activo: false },
        },
        select: { createdAt: true },
      })
      return audit.createdAt
    },
    markProjectionDirty(productoId, causeId) {
      return markStockProjectionDirty(tx, { productId: productoId, causeType: 'LOT_ARCHIVED', causeId })
    },
  }
}
