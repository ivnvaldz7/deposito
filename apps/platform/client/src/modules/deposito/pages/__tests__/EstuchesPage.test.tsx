import { describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { renderWithQueryClient as render } from '@/test-utils'
import EstuchesPage from '../EstuchesPage'

const apiMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() }))

vi.mock('../../lib/api', () => ({ api: apiMock, ApiError: class ApiError extends Error {} }))
vi.mock('../../lib/catalogo-productos', () => ({ fetchCatalogoProductos: vi.fn().mockResolvedValue([]) }))
vi.mock('@/stores/auth-store', () => ({ useAuthStore: vi.fn(() => ({ user: null, token: null })) }))

describe('EstuchesPage', () => {
  it('does not render an initial-load action', async () => {
    apiMock.get.mockResolvedValue([])
    render(<MemoryRouter><EstuchesPage /></MemoryRouter>)
    expect(await screen.findByRole('heading', { name: 'Estuches' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /carga inicial|apertura/i })).not.toBeInTheDocument()
  })

  it('shows the closest product when the search has a small typo', async () => {
    apiMock.get.mockResolvedValue([{
      id: 'estuche-1', articulo: 'COMPLEJO 500 ML', mercado: 'argentina', cantidad: 3000,
      updatedAt: '2026-10-20T00:00:00.000Z', stockMinimo: null,
    }])
    const user = userEvent.setup()

    render(<MemoryRouter><EstuchesPage /></MemoryRouter>)
    await screen.findAllByText('COMPLEJO 500 ML')
    await user.type(screen.getByRole('textbox', { name: 'Buscar estuche' }), 'compbejo')

    expect((await screen.findAllByText('COMPLEJO 500 ML')).length).toBeGreaterThan(0)
    expect(screen.getByRole('status')).toHaveTextContent('Coincidencias aproximadas')
  })
})
