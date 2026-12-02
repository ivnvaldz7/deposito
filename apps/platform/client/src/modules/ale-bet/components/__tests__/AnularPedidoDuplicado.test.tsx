import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithQueryClient as render, createMockUser } from '@/test-utils'
import { apiClient } from '@/lib/api-client'
import { useAuthStore } from '@/stores/auth-store'
import { toast } from '@/lib/toast'
import { createPedido } from '../../pages/__tests__/fixtures/ale-bet-mock-factories'
import { AnularPedidoDuplicado } from '../AnularPedidoDuplicado'

vi.mock('@/lib/api-client', async (importOriginal) => ({ ...await importOriginal<typeof import('@/lib/api-client')>(), apiClient: { get: vi.fn(), post: vi.fn() } }))
vi.mock('@/stores/auth-store', () => ({ useAuthStore: vi.fn() }))
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn() } }))
const preview = { version: 2, fingerprint: 'a'.repeat(64), totalUnidades: 5, productos: [{ productoId: 'prod-1', nombre: 'Producto A', cantidad: 5 }], reservasALiberar: 0, bloqueo: null, originales: [{ id: 'original-1', numero: 'P-ORIGINAL', createdAt: '2026-11-18T15:27:00Z' }] }
function role(rol: string) {
  const user = createMockUser({ apps: { 'ale-bet': { rol, activo: true } } })
  vi.mocked(useAuthStore).mockImplementation((selector) => selector({ user, token: 'test-token', login: vi.fn(), logout: vi.fn(), updateUser: vi.fn(), isAuthenticated: true }))
}
const pedido = createPedido({ origen: 'AUTOMATION', estado: 'DESPACHADO', version: 2 })

describe('AnularPedidoDuplicado', () => {
  beforeEach(() => { vi.clearAllMocks(); role('admin'); vi.mocked(apiClient.get).mockResolvedValue(preview); vi.mocked(apiClient.post).mockResolvedValue({ pedido: { ...pedido, estado: 'CANCELADO' }, unidadesRepuestas: 5 }) })

  it('requires an original and confirmation, shows real units and refreshes the order and stock after cancellation', async () => {
    const { queryClient } = render(<AnularPedidoDuplicado pedido={pedido} />)
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    fireEvent.click(screen.getByRole('button', { name: 'Anular pedido duplicado' }))
    expect(await screen.findByText('Stock que vuelve a sus lotes originales: 5 unidades')).toBeInTheDocument()
    const action = screen.getByRole('button', { name: 'Anular y reponer stock' })
    expect(action).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Pedido original que se conserva'), { target: { value: 'original-1' } })
    expect(action).toBeDisabled()
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(action)
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/ale-bet/pedidos/pedido-1/anular-duplicado', { originalId: 'original-1', expectedVersion: 2, fingerprint: preview.fingerprint, motivo: 'Pedido cargado por duplicado', sinSegundaEntregaFisica: true }, undefined, { headers: { 'Idempotency-Key': expect.any(String) } }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Duplicado anulado. Se repusieron 5 unidades.'))
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['ale-bet'] })
    expect(queryClient.getQueryData(['ale-bet', 'pedidos', 'detail', pedido.id])).toMatchObject({ estado: 'CANCELADO' })
  })

  it.each(['vendedor', 'armador', 'facturacion', 'observador'])('hides the action for %s without querying privileged data', (rol) => {
    role(rol)
    render(<AnularPedidoDuplicado pedido={pedido} />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(apiClient.get).not.toHaveBeenCalled()
  })

  it('allows an encargado and blocks orders with a live remito', async () => {
    role('encargado')
    vi.mocked(apiClient.get).mockResolvedValue({ ...preview, bloqueo: 'El pedido tiene un remito vigente.' })
    render(<AnularPedidoDuplicado pedido={pedido} />)
    fireEvent.click(screen.getByRole('button', { name: 'Anular pedido duplicado' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('El pedido tiene un remito vigente.')
    fireEvent.change(screen.getByLabelText('Pedido original que se conserva'), { target: { value: 'original-1' } })
    fireEvent.click(screen.getByRole('checkbox'))
    expect(screen.getByRole('button', { name: 'Anular y reponer stock' })).toBeDisabled()
  })

  it('retries a lost response with the same idempotency key', async () => {
    vi.mocked(apiClient.post).mockRejectedValueOnce(new Error('Conexión interrumpida'))
    render(<AnularPedidoDuplicado pedido={pedido} />)
    fireEvent.click(screen.getByRole('button', { name: 'Anular pedido duplicado' }))
    await screen.findByText('Stock que vuelve a sus lotes originales: 5 unidades')
    fireEvent.change(screen.getByLabelText('Pedido original que se conserva'), { target: { value: 'original-1' } })
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Anular y reponer stock' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Conexión interrumpida')
    fireEvent.click(screen.getByRole('button', { name: 'Anular y reponer stock' }))
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledTimes(2))
    expect(vi.mocked(apiClient.post).mock.calls[0]?.[3]).toEqual(vi.mocked(apiClient.post).mock.calls[1]?.[3])
  })

  it('shows the recorded cancellation instead of another action', () => {
    render(<AnularPedidoDuplicado pedido={{ ...pedido, estado: 'CANCELADO', motivoCancelacion: 'Duplicado de P-ORIGINAL', canceladoAt: '2026-11-18T15:40:00Z' }} />)
    expect(screen.getByRole('status')).toHaveTextContent('Pedido anulado')
    expect(screen.getByRole('status')).toHaveTextContent('Duplicado de P-ORIGINAL')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
