import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { HistorialLotesModal } from '../HistorialLotesModal'
import type { LoteHistorial, MovimientoStock } from '../../lib/api'
import { createProducto } from '../../pages/__tests__/fixtures/ale-bet-mock-factories'

const mocks = vi.hoisted(() => ({
  lotes: [] as LoteHistorial[], archive: vi.fn(), canArchive: true,
  isLoading: false, isFetching: false,
  historyProductId: '', historyEnabled: false, globalSearchTerm: '',
}))

vi.mock('../../queries/use-productos', () => ({
  useLotesHistorial: (productoId: string, enabled: boolean, searchTerm = '') => {
    mocks.historyProductId = productoId
    mocks.historyEnabled = enabled
    mocks.globalSearchTerm = searchTerm
    return { data: mocks.lotes, isLoading: mocks.isLoading, isFetching: mocks.isFetching, error: null }
  },
  useArchiveLote: () => ({ mutateAsync: mocks.archive, isPending: false }),
}))

vi.mock('@/stores/auth-store', () => ({
  useAuthStore: (selector: (state: { user: null }) => unknown) => selector({ user: null }),
}))

vi.mock('@/lib/permissions', () => ({ can: () => mocks.canArchive }))

function movement(values: Partial<MovimientoStock>): MovimientoStock {
  return {
    id: 'move-1', productoId: 'p1', cantidad: -20, tipo: 'SALIDA_PEDIDO', referencia: null,
    usuarioId: 'u1', createdAt: '2026-11-04T10:36:37.295Z', usuarioNombre: 'Administrador',
    origenUbicacion: { codigo: 'DEPOSITO', nombre: 'Depósito' }, saldoPosterior: 2268,
    ...values,
  }
}

function lot(values: Partial<LoteHistorial>): LoteHistorial {
  return {
    id: 'l1', numero: 'PL0625', cajas: 0, sueltos: 0, fechaProduccion: null,
    fechaVencimiento: '2028-10-31T23:59:59.000Z', activo: true,
    stockTotal: 2354, stockDeposito: 2354, stockAcondicionado: 0, movimientos: [],
    ...values,
  }
}

describe('HistorialLotesModal', () => {
  beforeEach(() => {
    mocks.archive.mockReset().mockResolvedValue(undefined)
    mocks.canArchive = true
    mocks.isLoading = false
    mocks.isFetching = false
    mocks.historyProductId = ''
    mocks.historyEnabled = false
    mocks.globalSearchTerm = ''
  })

  it('shows the latest lot first with a compact header and stock only for positive active lots', () => {
    mocks.lotes = [
      lot({ id: 'newest', numero: 'PL0625' }),
      lot({ id: 'empty', numero: 'PL0620', stockTotal: 0, stockDeposito: 0 }),
    ]
    render(<HistorialLotesModal productos={[createProducto({ id: 'p1', nombre: 'OLIVITASAN PLUS 500 ML' })]} onClose={vi.fn()} />)
    const dialog = screen.getByRole('dialog', { name: 'Historial de lotes' })

    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Producto' }), { target: { value: 'p1' } })

    expect(within(dialog).getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)).toEqual(['PL0625', 'PL0620'])
    const positiveCard = within(dialog).getByRole('heading', { name: 'PL0625' }).closest('.rounded-xl')
    const emptyCard = within(dialog).getByRole('heading', { name: 'PL0620' }).closest('.rounded-xl')
    expect(positiveCard).not.toBeNull()
    expect(emptyCard).not.toBeNull()
    expect(within(positiveCard!).getByText(/TOTAL/)).toBeInTheDocument()
    expect(within(emptyCard!).queryByText(/TOTAL/)).not.toBeInTheDocument()
    expect(within(positiveCard!).getByText('Con stock')).toBeInTheDocument()
    expect(within(emptyCard!).getByText('Agotado')).toBeInTheDocument()
    expect(within(dialog).queryByText(/Producto:/)).not.toBeInTheDocument()
    expect(within(dialog).queryByText('Producido')).not.toBeInTheDocument()
  })

  it('keeps exhausted lots separate from archived lots in the status filter', () => {
    mocks.lotes = [
      lot({ id: 'available', numero: 'PL0625' }),
      lot({ id: 'empty', numero: 'PL0620', stockTotal: 0, stockDeposito: 0 }),
      lot({ id: 'archived', numero: 'PL0618', activo: false, stockTotal: 0, stockDeposito: 0, archivadoAt: '2026-11-04T13:45:00.000Z', archivadoPor: 'Administrador' }),
    ]
    render(<HistorialLotesModal productos={[createProducto({ id: 'p1', nombre: 'OLIVITASAN PLUS 500 ML' })]} onClose={vi.fn()} />)
    const dialog = screen.getByRole('dialog', { name: 'Historial de lotes' })
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Producto' }), { target: { value: 'p1' } })
    const filter = within(dialog).getByRole('combobox', { name: 'Estado' })

    fireEvent.change(filter, { target: { value: 'CON_STOCK' } })
    expect(within(dialog).getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)).toEqual(['PL0625'])
    fireEvent.change(filter, { target: { value: 'AGOTADO' } })
    expect(within(dialog).getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)).toEqual(['PL0620'])
    fireEvent.change(filter, { target: { value: 'ARCHIVADO' } })
    expect(within(dialog).getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)).toEqual(['PL0618'])
    expect(within(dialog).getByText('Archivado')).toBeInTheDocument()
    expect(within(dialog).getByText(/Archivado el .* por Administrador/)).toBeInTheDocument()
  })

  it('only offers archival for an exhausted lot and sends the confirmed action', async () => {
    mocks.lotes = [
      lot({ id: 'available', numero: 'PL0625' }),
      lot({ id: 'empty', numero: 'PL0620', stockTotal: 0, stockDeposito: 0 }),
      lot({ id: 'archived', numero: 'PL0618', activo: false, stockTotal: 0, stockDeposito: 0 }),
    ]
    render(<HistorialLotesModal productos={[createProducto({ id: 'p1', nombre: 'OLIVITASAN PLUS 500 ML' })]} onClose={vi.fn()} />)
    const dialog = screen.getByRole('dialog', { name: 'Historial de lotes' })
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Producto' }), { target: { value: 'p1' } })

    expect(within(dialog).queryByRole('button', { name: 'Archivar lote PL0625' })).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Archivar lote PL0618' })).not.toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Archivar lote PL0620' }))
    expect(within(dialog).getByText(/¿Archivar PL0620/)).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar archivo' }))
    await waitFor(() => expect(mocks.archive).toHaveBeenCalledWith({ productoId: 'p1', loteId: 'empty', idempotencyKey: expect.any(String) }))
  })

  it('orders columns and abbreviates movement information without losing transfer direction', () => {
    mocks.lotes = [lot({ movimientos: [
      movement({ id: 'order', motivoVisible: 'Separado para VETERINARIA EL CRACK · Pedido P-123' }),
      movement({ id: 'transfer', tipo: 'TRANSFERENCIA_INTERNA', cantidad: 2380, saldoPosterior: 2380,
        origenUbicacion: { codigo: 'ACONDICIONADO', nombre: 'Acondicionado' },
        destinoUbicacion: { codigo: 'DEPOSITO', nombre: 'Depósito' }, motivoVisible: null }),
      movement({ id: 'inbound', tipo: 'AJUSTE', cantidad: 86, saldoPosterior: 2354, motivoVisible: null }),
    ] })]
    render(<HistorialLotesModal productos={[createProducto({ id: 'p1', nombre: 'OLIVITASAN PLUS 500 ML' })]} onClose={vi.fn()} />)
    const dialog = screen.getByRole('dialog', { name: 'Historial de lotes' })
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Producto' }), { target: { value: 'p1' } })

    const table = within(dialog).getByRole('table', { name: 'Movimientos del lote PL0625' })
    expect(within(table).getAllByRole('columnheader').map((header) => header.textContent)).toEqual([
      'Fecha', 'Tipo', 'Motivo', 'Usuario', 'Ubicación', 'Cantidad', 'Saldo luego',
    ])
    const [orderRow, transferRow, inboundRow] = within(table).getAllByRole('row').slice(1)
    expect(within(orderRow!).getByText('PEDIDO')).toBeInTheDocument()
    expect(within(orderRow!).getByText('VETERINARIA EL CRACK')).toBeInTheDocument()
    expect(within(orderRow!).queryByText(/Pedido P-123/)).not.toBeInTheDocument()
    expect(within(orderRow!).getByText('DEP')).toBeInTheDocument()
    expect(within(transferRow!).getByText('INTERNO')).toBeInTheDocument()
    expect(within(transferRow!).getByText('ACOND → DEP')).toBeInTheDocument()
    expect(within(transferRow!).getByText('+2.380')).toBeInTheDocument()
    expect(within(inboundRow!).getByText('AJUSTE')).toBeInTheDocument()
    expect(within(inboundRow!).getByText('Ingreso')).toBeInTheDocument()
  })

  it('searches a lot across products without requiring a product selection', () => {
    mocks.lotes = [lot({ id: 'cross-product-lot', productoId: 'p2', productoNombre: 'ENERGIZANTE 250 ML' })]
    render(<HistorialLotesModal productos={[createProducto({ id: 'p1', nombre: 'OTRO PRODUCTO' })]} onClose={vi.fn()} />)
    const dialog = screen.getByRole('dialog', { name: 'Historial de lotes' })

    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Buscar lote' }), { target: { value: 'PL0625' } })

    expect(mocks.historyProductId).toBe('')
    expect(mocks.globalSearchTerm).toBe('PL0625')
    expect(mocks.historyEnabled).toBe(true)
    expect(within(dialog).getByRole('heading', { name: 'PL0625' })).toBeInTheDocument()
    expect(within(dialog).getByText('ENERGIZANTE 250 ML')).toBeInTheDocument()
  })

  it('animates initial and subsequent history fetches while keeping cached lots visible', () => {
    mocks.isLoading = true
    const { rerender } = render(<HistorialLotesModal productos={[createProducto({ id: 'p1', nombre: 'PRODUCTO' })]} onClose={vi.fn()} />)
    const dialog = screen.getByRole('dialog', { name: 'Historial de lotes' })
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Producto' }), { target: { value: 'p1' } })

    expect(within(dialog).getByRole('status')).toHaveTextContent('Cargando historial...')
    expect(within(dialog).getByRole('status').querySelector('.animate-spin')).not.toBeNull()
    expect(dialog.querySelectorAll('.loading-shimmer')).toHaveLength(15)
    expect(dialog.querySelector('[aria-busy="true"]')).not.toBeNull()

    mocks.isLoading = false
    mocks.isFetching = true
    mocks.lotes = [lot()]
    rerender(<HistorialLotesModal productos={[createProducto({ id: 'p1', nombre: 'PRODUCTO' })]} onClose={vi.fn()} />)

    expect(within(dialog).getByRole('status')).toHaveTextContent('Actualizando historial...')
    expect(within(dialog).getByRole('heading', { name: 'PL0625' })).toBeInTheDocument()
  })

  it('shows every returned movement and opens a copy modal in the requested column order', async () => {
    const movements = Array.from({ length: 12 }, (_, index) => movement({
      id: `movement-${index}`,
      tipo: index === 11 ? 'DEVOLUCION_PEDIDO' : 'SALIDA_PEDIDO',
      cantidad: index === 11 ? 4 : -1,
      saldoPosterior: 240 + index,
      createdAt: `2026-11-${String(18 + Math.floor(index / 24)).padStart(2, '0')}T${String(index % 24).padStart(2, '0')}:16:00.000Z`,
      motivoVisible: index === 11 ? 'Devolución de pedido cancelado: carga duplicada' : 'Cliente de prueba',
    }))
    mocks.lotes = [lot({ movimientos: movements })]
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    render(<HistorialLotesModal productos={[createProducto({ id: 'p1', nombre: 'PRODUCTO' })]} onClose={vi.fn()} />)
    const dialog = screen.getByRole('dialog', { name: 'Historial de lotes' })
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Producto' }), { target: { value: 'p1' } })

    const table = within(dialog).getByRole('table', { name: 'Movimientos del lote PL0625' })
    expect(within(table).getAllByRole('row')).toHaveLength(13)
    expect(within(table).getByText('DEVOLUCIÓN')).toBeInTheDocument()
    expect(within(table).getByText('Devolución de pedido cancelado: carga duplicada')).toBeInTheDocument()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Copiar movimientos de PL0625' }))
    const copyDialog = screen.getByRole('dialog', { name: 'Copiar movimientos PL0625' })
    const copyField = within(copyDialog).getByRole('textbox', { name: 'Datos de movimientos' }) as HTMLTextAreaElement
    expect(copyField.value.split('\n')[0]).toBe('FECHA\tTIPO\tCANTIDAD\tSALDO')
    expect(copyField.value.split('\n').at(-1)).toContain('\tDEVOLUCIÓN\t+4\t251')

    fireEvent.click(within(copyDialog).getByRole('button', { name: 'Copiar al portapapeles' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(copyField.value))
    expect(within(copyDialog).getByText('Copiado')).toBeInTheDocument()
  })
})
