import { expect, it, vi } from 'vitest'
import { createOperationKey } from './operation-key'
it('works over HTTP without randomUUID and generates distinct UUIDs', () => {
  const unavailable = vi.spyOn(crypto, 'randomUUID').mockImplementation(() => { throw new Error('Not available over HTTP') })
  try {
    const first = createOperationKey()
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(createOperationKey()).not.toBe(first)
    expect(unavailable).not.toHaveBeenCalled()
  } finally { unavailable.mockRestore() }
})
