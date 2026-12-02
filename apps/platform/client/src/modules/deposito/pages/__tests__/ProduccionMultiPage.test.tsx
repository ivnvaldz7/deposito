import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithQueryClient as render } from '@/test-utils'
import ProduccionMultiPage from '../ProduccionMultiPage'
import { api, ApiError } from '../../lib/api'

vi.mock('@/stores/auth-store', () => ({ useAuthStore: (selector: (state: unknown) => unknown) => selector({ user: { apps: { deposito: { rol: 'encargado', activo: true } } } }) }))
vi.mock('@/lib/permissions', () => ({ can: () => true }))
vi.mock('../../lib/api', () => ({ api: { get: vi.fn(), post: vi.fn(), patch: vi.fn() }, ApiError: class ApiError extends Error { constructor(public readonly status: number, message: string, public readonly code?: string) { super(message) } } }))

const box = { id: 'box-1', codigo: 'BOX-1', nombre: 'Caja 1', productoFinalId: 'prod-1', frascosPorCaja: 10, activo: true, inventario: { id: 'inventory-1', cantidad: 10 } }

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  vi.mocked(api.get).mockImplementation((path) => Promise.resolve(
    path.endsWith('/productos') ? [] :
      path.endsWith('/insumos') ? { frascos: [], etiquetas: [], estuches: [], cajas: [box] } :
        path.endsWith('/cajas') ? [box] : [],
  ) as never)
})

async function submitMovement() {
  render(<ProduccionMultiPage />)
  await screen.findByRole('heading', { name: 'Ingreso o ajuste de cajas' })
  fireEvent.change(screen.getByRole('combobox', { name: 'Caja' }), { target: { value: box.id } })
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Cantidad' }), { target: { value: '2' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'Motivo' }), { target: { value: 'Ingreso de prueba' } })
  fireEvent.click(screen.getByRole('button', { name: 'Registrar movimiento' }))
  await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1))
}

describe('ProduccionMultiPage movimientos de caja', () => {
  it('libera la clave tras un rechazo 409 y acepta un movimiento corregido con otra clave', async () => {
    vi.mocked(api.post).mockRejectedValueOnce(new ApiError(409, 'Stock insuficiente', 'STOCK_INSUFICIENTE')).mockResolvedValueOnce({} as never)
    await submitMovement()
    await screen.findByRole('alert')
    expect(sessionStorage.getItem('deposito.cajas.movimiento.pending.v1')).toBeNull()
    expect(screen.getByRole('spinbutton', { name: 'Cantidad' })).toBeEnabled()
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Cantidad' }), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Registrar movimiento' }))
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2))
    const first = vi.mocked(api.post).mock.calls[0]?.[1] as { claveOperacion: string }
    const second = vi.mocked(api.post).mock.calls[1]?.[1] as { claveOperacion: string }
    expect(second.claveOperacion).not.toBe(first.claveOperacion)
    await waitFor(() => expect(sessionStorage.getItem('deposito.cajas.movimiento.pending.v1')).toBeNull())
  })

  it('conserva el mismo payload y clave si el resultado del servidor sigue incierto', async () => {
    vi.mocked(api.post).mockRejectedValueOnce(new ApiError(409, 'Cambio concurrente; reintentar', 'RETRYABLE_CONFLICT')).mockResolvedValueOnce({} as never)
    await submitMovement()
    await screen.findByText(/conservamos su clave/)
    const stored = sessionStorage.getItem('deposito.cajas.movimiento.pending.v1')
    expect(screen.getByRole('spinbutton', { name: 'Cantidad' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar el mismo movimiento' }))
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2))
    expect(vi.mocked(api.post).mock.calls[1]?.[1]).toEqual(JSON.parse(stored ?? '{}'))
    await waitFor(() => expect(sessionStorage.getItem('deposito.cajas.movimiento.pending.v1')).toBeNull())
  })
})
