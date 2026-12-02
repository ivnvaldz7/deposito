import { beforeEach, expect, it, vi } from 'vitest'
import { pendingTransferKey, completePendingTransfer } from './pending-stock-transfer'
beforeEach(() => sessionStorage.clear())
it('retains an ambiguous transfer across remounts and allows a new operation after success', () => {
  const create = vi.fn().mockReturnValueOnce('first').mockReturnValueOnce('next')
  expect(pendingTransferKey('same-payload', create)).toBe('first')
  expect(pendingTransferKey('same-payload', create)).toBe('first')
  expect(create).toHaveBeenCalledTimes(1)
  completePendingTransfer('same-payload')
  expect(pendingTransferKey('same-payload', create)).toBe('next')
})
it('uses distinct keys when the quantity or destination changes', () => {
  expect(pendingTransferKey('quantity:10', () => 'ten')).toBe('ten')
  expect(pendingTransferKey('quantity:20', () => 'twenty')).toBe('twenty')
  expect(pendingTransferKey('quantity:10', () => 'unused')).toBe('ten')
})
