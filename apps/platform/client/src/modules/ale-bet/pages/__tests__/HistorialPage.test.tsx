import { renderWithQueryClient as render } from '@/test-utils'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { aleBetApi } from '../../lib/api'
import HistorialPage from '../HistorialPage'
import { createHistorialPedidoList, createClienteList } from './fixtures/ale-bet-mock-factories'
import { createMockUser } from '@/test-utils'
import { useAuthStore } from '@/stores/auth-store'

vi.mock('../../lib/api', () => ({
  aleBetApi: {
    dashboard: vi.fn(),
    productos: { list: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), lotes: { list: vi.fn(), create: vi.fn() } },
    clientes: { list: vi.fn(), create: vi.fn(), update: vi.fn() },
    pedidos: { list: vi.fn(), create: vi.fn(), aprobar: vi.fn(), tomar: vi.fn(), completarItem: vi.fn(), cancelar: vi.fn() },
    stock: { get: vi.fn(), movimientos: vi.fn() },
    historial: { list: vi.fn(), exportDownload: vi.fn() },
  },
}))

vi.mock('@/stores/auth-store', () => ({ useAuthStore: vi.fn() }))

describe('HistorialPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(useAuthStore as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ user: createMockUser(), token: 'token' })
  })

  it('renders loading state', () => {
    vi.mocked(aleBetApi.historial.list).mockReturnValue(new Promise(() => {}))
    render(<MemoryRouter><HistorialPage /></MemoryRouter>)
    expect(screen.getByText('Cargando historial...')).toBeInTheDocument()
  })

  it('renders error state', async () => {
    vi.mocked(aleBetApi.clientes.list).mockResolvedValue([])
    vi.mocked(aleBetApi.historial.list).mockRejectedValue(new Error('Error'))
    render(<MemoryRouter><HistorialPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('Error')).toBeInTheDocument())
  })

  it('renders the simplified history table without the obsolete state filter', async () => {
    vi.mocked(aleBetApi.clientes.list).mockResolvedValue(createClienteList())
    vi.mocked(aleBetApi.historial.list).mockResolvedValue(createHistorialPedidoList())
    render(<MemoryRouter><HistorialPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('P-001')).toBeInTheDocument())
    expect(screen.getByText('P-001')).toBeInTheDocument()
    expect(screen.getAllByText('Administrador')).toHaveLength(2)
    expect(screen.getByRole('columnheader', { name: 'Usuario' })).toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Vendedor' })).not.toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Armador' })).not.toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Items' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Estado')).not.toBeInTheDocument()
  })

  it('opens the order detail with the products and quantities when a row is selected', async () => {
    const user = userEvent.setup()
    vi.mocked(aleBetApi.clientes.list).mockResolvedValue(createClienteList())
    vi.mocked(aleBetApi.historial.list).mockResolvedValue(createHistorialPedidoList())
    render(<MemoryRouter><HistorialPage /></MemoryRouter>)

    await user.click(await screen.findByText('P-001'))

    expect(screen.getByRole('dialog', { name: 'P-001' })).toBeInTheDocument()
    expect(screen.getByText('Productos del pedido')).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Cantidad' })).toBeInTheDocument()
    expect(screen.getByText('Producto A')).toBeInTheDocument()
    expect(screen.getByText('10')).toBeInTheDocument()
  })

  it('shows empty state', async () => {
    vi.mocked(aleBetApi.clientes.list).mockResolvedValue(createClienteList())
    vi.mocked(aleBetApi.historial.list).mockResolvedValue([])
    render(<MemoryRouter><HistorialPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('No se encontraron pedidos.')).toBeInTheDocument())
  })
})
