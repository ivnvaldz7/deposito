import { describe, expect, it, vi } from 'vitest'
import { archiveExhaustedLot, LotArchiveError, type LotArchiveRepository } from '../lot-archive-service'

vi.mock('@platform/db', () => ({ Prisma: { sql: () => undefined } }))

function repository(): LotArchiveRepository {
  return {
    lockLot: vi.fn().mockResolvedValue({ numero: 'PL0618', activo: true }),
    getStockTotal: vi.fn().mockResolvedValue(0),
    countActiveReservations: vi.fn().mockResolvedValue(0),
    setArchived: vi.fn().mockResolvedValue(undefined),
    recordArchive: vi.fn().mockResolvedValue(new Date('2026-11-04T13:45:00.000Z')),
    markProjectionDirty: vi.fn().mockResolvedValue(undefined),
  }
}

const input = { productoId: 'p1', loteId: 'l1', actorId: 'u1', causeId: 'key-1' }

describe('archiveExhaustedLot', () => {
  it('archives a zero-stock lot with no reservations and records actor and time', async () => {
    const repo = repository()
    const result = await archiveExhaustedLot(repo, input)

    expect(result).toEqual({ loteId: 'l1', numero: 'PL0618', archivadoAt: '2026-11-04T13:45:00.000Z', archivadoPorId: 'u1' })
    expect(repo.setArchived).toHaveBeenCalledWith('l1')
    expect(repo.recordArchive).toHaveBeenCalledWith({ productoId: 'p1', loteId: 'l1', numero: 'PL0618', actorId: 'u1' })
    expect(repo.markProjectionDirty).toHaveBeenCalledWith('p1', 'key-1')
  })

  it('rejects stock in either location without changing the lot', async () => {
    const repo = repository()
    vi.mocked(repo.getStockTotal).mockResolvedValue(12)
    await expect(archiveExhaustedLot(repo, input)).rejects.toMatchObject({ code: 'HAS_STOCK' })
    expect(repo.setArchived).not.toHaveBeenCalled()
    expect(repo.recordArchive).not.toHaveBeenCalled()
  })

  it('rejects active reservations without changing the lot', async () => {
    const repo = repository()
    vi.mocked(repo.countActiveReservations).mockResolvedValue(1)
    await expect(archiveExhaustedLot(repo, input)).rejects.toMatchObject({ code: 'RESERVED' })
    expect(repo.setArchived).not.toHaveBeenCalled()
  })

  it('rejects already archived or missing lots without duplicate audit', async () => {
    const repo = repository()
    vi.mocked(repo.lockLot).mockResolvedValue({ numero: 'PL0618', activo: false })
    await expect(archiveExhaustedLot(repo, input)).rejects.toBeInstanceOf(LotArchiveError)
    await expect(archiveExhaustedLot(repo, input)).rejects.toMatchObject({ code: 'ALREADY_ARCHIVED' })
    vi.mocked(repo.lockLot).mockResolvedValue(null)
    await expect(archiveExhaustedLot(repo, input)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(repo.recordArchive).not.toHaveBeenCalled()
  })
})
