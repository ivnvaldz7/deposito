import { describe, expect, it } from 'vitest'
import { balanceLocationId, sortLotsByLatestInbound } from '../lot-history-order'

describe('sortLotsByLatestInbound', () => {
  const lots = [
    { id: 'older', createdAt: new Date('2026-10-01'), numero: 'PL0620' },
    { id: 'newer', createdAt: new Date('2026-11-03'), numero: 'PL0625' },
    { id: 'no-entry', createdAt: new Date('2026-11-04'), numero: 'PL0626' },
  ]

  it('places the lot with the latest physical inbound movement first, ignoring transfers', () => {
    const movements = [
      { loteId: 'older', tipo: 'AJUSTE', cantidad: 100, createdAt: new Date('2026-10-14') },
      { loteId: 'newer', tipo: 'SALDO_APERTURA', cantidad: 2380, createdAt: new Date('2026-11-03') },
      { loteId: 'older', tipo: 'TRANSFERENCIA_INTERNA', cantidad: 200, createdAt: new Date('2026-11-05') },
      { loteId: 'newer', tipo: 'AJUSTE', cantidad: 86, createdAt: new Date('2026-11-04') },
      { loteId: 'older', tipo: 'SALIDA_PEDIDO', cantidad: -50, createdAt: new Date('2026-11-06') },
    ]

    expect(sortLotsByLatestInbound(lots, movements).map((lot) => lot.numero))
      .toEqual(['PL0625', 'PL0620', 'PL0626'])
    expect(lots[0]?.numero).toBe('PL0620')
  })

  it('uses creation date and id to order lots without inbound movements', () => {
    const noEntries = [
      { id: 'a', createdAt: new Date('2026-11-03') },
      { id: 'b', createdAt: new Date('2026-11-04') },
      { id: 'c', createdAt: new Date('2026-11-04') },
    ]
    expect(sortLotsByLatestInbound(noEntries, []).map((lot) => lot.id)).toEqual(['c', 'b', 'a'])
  })
})

describe('balanceLocationId', () => {
  it('uses destination for a transfer balance and origin for other movements', () => {
    expect(balanceLocationId({ tipo: 'TRANSFERENCIA_INTERNA', origenUbicacionId: 'acond', destinoUbicacionId: 'dep' })).toBe('dep')
    expect(balanceLocationId({ tipo: 'SALIDA_PEDIDO', origenUbicacionId: 'dep', destinoUbicacionId: null })).toBe('dep')
  })
})
