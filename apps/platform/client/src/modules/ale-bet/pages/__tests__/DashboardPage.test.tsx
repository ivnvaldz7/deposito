import { renderWithQueryClient as render } from '@/test-utils'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { aleBetApi } from '../../lib/api'
import DashboardPage from '../DashboardPage'
import { createDashboardOverview } from './fixtures/ale-bet-mock-factories'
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

describe('DashboardPage (Ale-Bet)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(useAuthStore as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      user: createMockUser({ apps: { 'ale-bet': { rol: 'admin', activo: true } } }),
      token: 'token',
    })
  })

  it('renders loading state', () => {
    vi.mocked(aleBetApi.dashboard).mockReturnValue(new Promise(() => {}))
    render(<MemoryRouter><DashboardPage /></MemoryRouter>)
    expect(screen.getByText('Cargando dashboard...')).toBeInTheDocument()
  })

  it('renders error state', async () => {
    vi.mocked(aleBetApi.dashboard).mockRejectedValue(new Error('Error'))
    render(<MemoryRouter><DashboardPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('Error')).toBeInTheDocument())
  })

  it('renders KPI metric cards', async () => {
    const data = createDashboardOverview()
    vi.mocked(aleBetApi.dashboard).mockResolvedValue(data)
    render(<MemoryRouter><DashboardPage /></MemoryRouter>)
    await waitFor(() => {
      expect(screen.getByText('Dashboard')).toBeInTheDocument()
    })
    expect(screen.getByText('3')).toBeInTheDocument()
    expect(screen.getAllByText('Cliente A')).toHaveLength(2)
    expect(screen.getByText('Último pedido')).toBeInTheDocument()
    expect(screen.queryByText('Pendientes de remito')).not.toBeInTheDocument()
    expect(screen.queryByText('TOTAL PRODUCTOS')).not.toBeInTheDocument()
    expect(screen.queryByText('En armado')).not.toBeInTheDocument()
    expect(screen.getByText('Pedidos recientes')).toBeInTheDocument()
    expect(screen.getByText('Últimos movimientos')).toBeInTheDocument()
    expect(screen.getByText('Energizante 100 ML')).toBeInTheDocument()
    expect(screen.getByText('Descuento por pedido')).toBeInTheDocument()
  })

  it('opens the critical-stock products in a modal over the dashboard', async () => {
    vi.mocked(aleBetApi.dashboard).mockResolvedValue(createDashboardOverview())
    render(<MemoryRouter><DashboardPage /></MemoryRouter>)

    await screen.findByText('Stock crítico')
    fireEvent.click(screen.getByRole('button', { name: /Stock crítico/i }))

    expect(screen.getByRole('dialog', { name: 'Productos con stock crítico' })).toBeInTheDocument()
    expect(screen.getByText('Producto crítico')).toBeInTheDocument()
    expect(screen.getByText('20 / 100 uds')).toBeInTheDocument()
  })

  it('loads critical products through the existing products endpoint while an older dashboard API is still deployed', async () => {
    vi.mocked(aleBetApi.dashboard).mockResolvedValue(createDashboardOverview({ productosCriticos: undefined }))
    vi.mocked(aleBetApi.productos.list).mockResolvedValue([{
      id: 'prod-legacy', nombre: 'Producto de servidor anterior', sku: 'LEGACY', stockMinimo: 50,
      unidadesPorCaja: 1, activo: true, stock: 12, fisico: 12, reservado: 0, disponible: 12,
      stockTotal: 12, stockDeposito: 12, stockAcondicionado: 0, stockBajo: true,
    }])
    render(<MemoryRouter><DashboardPage /></MemoryRouter>)

    await screen.findByText('Stock crítico')
    fireEvent.click(screen.getByRole('button', { name: /Stock crítico/i }))

    expect(await screen.findByText('Producto de servidor anterior')).toBeInTheDocument()
    expect(screen.getByText('12 / 50 uds')).toBeInTheDocument()
  })

  it('keeps encargado on the general dashboard instead of the armador-only presentation', async () => {
    ;(useAuthStore as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      user: createMockUser({ apps: { 'ale-bet': { rol: 'encargado', activo: true } } }),
      token: 'token',
    })
    vi.mocked(aleBetApi.dashboard).mockResolvedValue(createDashboardOverview())
    render(<MemoryRouter><DashboardPage /></MemoryRouter>)

    await waitFor(() => expect(screen.getByText('Stock crítico')).toBeInTheDocument())
    expect(screen.queryByText('PENDIENTES DE TOMAR')).not.toBeInTheDocument()
  })

  it('keeps the dashboard available while an older backend has not returned movement traceability yet', async () => {
    vi.mocked(aleBetApi.dashboard).mockResolvedValue(createDashboardOverview({ movimientosRecientes: undefined }))
    render(<MemoryRouter><DashboardPage /></MemoryRouter>)

    await screen.findByText('Últimos movimientos')
    expect(screen.getByText('No hay movimientos de stock recientes.')).toBeInTheDocument()
  })

  it('labels a pending Automation row by its documentary state, never by Armador workflow state', async () => {
    vi.mocked(aleBetApi.dashboard).mockResolvedValue(createDashboardOverview({
      pedidosRecientes: [{
        id: 'automation-1', numero: 'P-AUTO', estado: 'APROBADO', origen: 'AUTOMATION', clienteNombre: 'Cliente Automation', vendedorNombre: 'Automation', armadorNombre: null, cantidadItems: 1, createdAt: new Date().toISOString(),
      }],
    }))
    render(<MemoryRouter><DashboardPage /></MemoryRouter>)
    await screen.findAllByText('Cliente Automation')
    expect(screen.getAllByText('Pendiente de remito')).toHaveLength(2)
    expect(screen.queryByText('APROBADO')).not.toBeInTheDocument()
    expect(screen.queryByText('Pendiente de armado')).not.toBeInTheDocument()
  })

  it('shows the actual state for a dispatched Automation order', async () => {
    vi.mocked(aleBetApi.dashboard).mockResolvedValue(createDashboardOverview({
      pedidosRecientes: [{
        id: 'dispatched-1', numero: 'P-RECENT', estado: 'DESPACHADO', origen: 'AUTOMATION',
        clienteNombre: 'Cliente reciente', vendedorNombre: 'Automation', armadorNombre: null,
        cantidadItems: 1, createdAt: new Date().toISOString(),
      }],
    }))
    render(<MemoryRouter><DashboardPage /></MemoryRouter>)
    await screen.findAllByText('Cliente reciente')
    expect(screen.getAllByText('Despachado')).toHaveLength(2)
    expect(screen.queryByText('Pendiente de remito')).not.toBeInTheDocument()
  })
})
