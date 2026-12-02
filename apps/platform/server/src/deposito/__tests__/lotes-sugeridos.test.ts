import { describe, expect, it, vi } from 'vitest'
import request from 'supertest'
import { createTestApp } from './helpers/create-test-app'

const generate = vi.hoisted(() => vi.fn())
vi.mock('../lib/lote-generator', () => ({ generarLote: generate }))
vi.mock('../middleware/auth', () => ({ authenticate: (_req: unknown, _res: unknown, next: () => void) => next() }))
vi.mock('../../middlewares/require-permission', () => ({ requirePermission: () => (_req: unknown, _res: unknown, next: () => void) => next() }))
import router from '../routes/lotes'

describe('lote sugerido', () => {
  it('usa el mismo correlativo que el registro de ingresos', async () => {
    generate.mockResolvedValueOnce('3523')
    const response = await request(createTestApp('/lotes', router)).get('/lotes/siguiente')
    expect(response.status).toBe(200)
    expect(response.body).toEqual({ lote: '3523' })
    expect(generate).toHaveBeenCalledOnce()
  })
})
