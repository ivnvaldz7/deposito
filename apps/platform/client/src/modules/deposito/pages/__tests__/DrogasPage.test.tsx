import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { renderWithQueryClient as render } from '@/test-utils'
import DrogasPage from '../DrogasPage'

const apiMock = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn() }))

vi.mock('../../lib/api', () => ({ api: apiMock, ApiError: class ApiError extends Error {} }))
vi.mock('../../lib/catalogo-productos', () => ({ fetchCatalogoProductos: vi.fn().mockResolvedValue([]) }))

describe('DrogasPage', () => {
  it('does not expose historical opening edits when inventory is empty', async () => {
    apiMock.get.mockResolvedValue([])
    render(<MemoryRouter><DrogasPage /></MemoryRouter>)
    expect(await screen.findByText('No hay drogas cargadas todavía.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /carga inicial|apertura/i })).not.toBeInTheDocument()
  })

  it('keeps the product visible when every lot is exhausted', async () => {
    apiMock.get.mockResolvedValue([{
      productoId: 'product-1', nombre: 'TWEEN', stockMinimo: null, lotes: [],
    }])
    render(<MemoryRouter><DrogasPage /></MemoryRouter>)

    expect(await screen.findAllByText('TWEEN')).not.toHaveLength(0)
    expect(screen.getAllByText('Sin lote')).not.toHaveLength(0)
  })

  it('shows an audited quantity adjustment for an existing drug lot', async () => {
    apiMock.get.mockResolvedValue([{
      productoId: 'product-1', nombre: 'VITAMINA A', stockMinimo: null,
      lotes: [{ id: 'lot-1', lote: 'APERTURA', vencimiento: null, cantidad: 240, createdAt: '2026-09-24T00:00:00.000Z' }],
    }])
    render(<MemoryRouter><DrogasPage /></MemoryRouter>)

    fireEvent.click((await screen.findAllByRole('button', { name: /vitamina a/i }))[0])
    expect((await screen.findAllByRole('button', { name: 'Ajustar cantidad' })).length).toBeGreaterThan(0)
  })

  it('muestra cuarentena junto al estado del vencimiento', async () => {
    apiMock.get.mockResolvedValue([{
      productoId: 'product-1', nombre: 'ATP', stockMinimo: 50,
      lotes: [{ id: 'lot-1', lote: '260720', vencimiento: '2028-07-30T00:00:00.000Z', cantidad: 75, createdAt: '2026-10-13T00:00:00.000Z' }],
    }])
    render(<MemoryRouter><DrogasPage /></MemoryRouter>)

    expect(await screen.findAllByText('Cuarentena')).not.toHaveLength(0)
    expect(screen.getAllByText('Vencimiento: vigente')).not.toHaveLength(0)
    fireEvent.click((await screen.findAllByRole('button', { name: /atp/i }))[0])
    expect(await screen.findAllByText('Estado de vencimiento')).not.toHaveLength(0)
    expect(screen.getAllByText('Estado de ingreso')).not.toHaveLength(0)
  })

  it('sends the default manual-count reason to the deposit API', async () => {
    apiMock.get.mockResolvedValue([{
      productoId: 'product-1', nombre: 'VITAMINA A', stockMinimo: null,
      lotes: [{ id: 'lot-1', lote: 'APERTURA', vencimiento: null, cantidad: 240, createdAt: '2026-09-24T00:00:00.000Z' }],
    }])
    apiMock.patch.mockResolvedValue({ diferencia: -60 })
    render(<MemoryRouter><DrogasPage /></MemoryRouter>)

    fireEvent.click((await screen.findAllByRole('button', { name: /vitamina a/i }))[0])
    fireEvent.click((await screen.findAllByRole('button', { name: 'Ajustar cantidad' }))[0])
    const cantidadInput = screen.getByLabelText('Cantidad final') as HTMLInputElement
    cantidadInput.setSelectionRange(1, 1)
    fireEvent.focus(cantidadInput)
    expect(cantidadInput.selectionStart).toBe(0)
    expect(cantidadInput.selectionEnd).toBe(cantidadInput.value.length)
    fireEvent.change(cantidadInput, { target: { value: '180' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar ajuste' }))

    await waitFor(() => expect(apiMock.patch).toHaveBeenCalledWith('/drogas/lot-1/cantidad', {
      cantidad: 180,
      motivo: 'Recuento manual',
    }))
  })

  it('requires an explanation when another adjustment reason is selected', async () => {
    apiMock.get.mockResolvedValue([{
      productoId: 'product-1', nombre: 'VITAMINA A', stockMinimo: null,
      lotes: [{ id: 'lot-1', lote: 'APERTURA', vencimiento: null, cantidad: 240, createdAt: '2026-09-24T00:00:00.000Z' }],
    }])
    render(<MemoryRouter><DrogasPage /></MemoryRouter>)

    fireEvent.click((await screen.findAllByRole('button', { name: /vitamina a/i }))[0])
    fireEvent.click((await screen.findAllByRole('button', { name: 'Ajustar cantidad' }))[0])
    fireEvent.click(screen.getByRole('checkbox', { name: 'Otro motivo' }))

    expect(screen.getByLabelText('Explicá el motivo')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Guardar ajuste' })).toBeDisabled()

    fireEvent.change(screen.getByLabelText('Explicá el motivo'), { target: { value: 'Control posterior de recepción' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar ajuste' }))

    await waitFor(() => expect(apiMock.patch).toHaveBeenCalledWith('/drogas/lot-1/cantidad', {
      cantidad: 240,
      motivo: 'Control posterior de recepción',
    }))
  })
})
