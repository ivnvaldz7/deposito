import { renderWithQueryClient as render } from '@/test-utils'
import { fireEvent, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { LotAllocationSelector } from '../LotAllocationSelector'

describe('LotAllocationSelector', () => {
  it('anima el mensaje solo mientras procesa y muestra el error cuando termina el intento', () => {
    const props = {
      items: [],
      disponibilidad: { status: 'DISPONIBLE' as const, stockTotal: 0, stockDeposito: 0, stockAcondicionado: 0, stockDisponiblePedido: 0, allocations: [], lotes: [], transferencias: [], shortfall: 0, fingerprint: 'test' },
      processingLabel: 'Descontando stock...',
      onCancel: vi.fn(), onConfirm: vi.fn(), onRefresh: vi.fn(),
    }
    const { rerender } = render(<LotAllocationSelector {...props} />)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    rerender(<LotAllocationSelector {...props} submitting />)
    expect(screen.getByRole('status')).toHaveTextContent('Descontando stock...')
    expect(screen.getByRole('status').querySelector('.animate-spin')).not.toBeNull()
    rerender(<LotAllocationSelector {...props} submitting={false} errorMessage="La disponibilidad cambió" />)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('La disponibilidad cambió')
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar disponibilidad' }))
    expect(props.onRefresh).toHaveBeenCalledOnce()
  })
  it('muestra una sola vez un lote compartido y descuenta solamente desde Depósito', () => {
    const onConfirm = vi.fn()

    render(
      <LotAllocationSelector
        items={[{ id: 'item-1', productoId: 'producto-1', nombre: 'COMPLEJO B B12 B15 100 ML', cantidad: 24 }]}
        disponibilidad={{
          status: 'DISPONIBLE',
          stockTotal: 4_575,
          stockDeposito: 3_693,
          stockAcondicionado: 882,
          stockDisponiblePedido: 4_575,
          allocations: [{ itemPedidoId: 'item-1', productoId: 'producto-1', loteId: 'lote-cb0096', cantidad: 24 }],
          lotes: [
            { itemPedidoId: 'item-1', productoId: 'producto-1', loteId: 'lote-cb0096', numero: 'CB0096', fechaVencimiento: null, ubicacion: 'ACONDICIONADO', disponible: 882, vencido: false },
            { itemPedidoId: 'item-1', productoId: 'producto-1', loteId: 'lote-cb0094', numero: 'CB0094', fechaVencimiento: null, ubicacion: 'DEPOSITO', disponible: 0, vencido: false },
            { itemPedidoId: 'item-1', productoId: 'producto-1', loteId: 'lote-cb0096', numero: 'CB0096', fechaVencimiento: null, ubicacion: 'DEPOSITO', disponible: 3_693, vencido: false },
          ],
          transferencias: [],
          shortfall: 0,
          fingerprint: 'availability',
        }}
        onCancel={vi.fn()}
        onConfirm={onConfirm}
      />,
    )

    expect(screen.getAllByText('Lote CB0096')).toHaveLength(1)
    expect(screen.queryByText('Lote CB0094')).not.toBeInTheDocument()
    expect(screen.getByText('Depósito · 3693 un disponibles')).toBeInTheDocument()
    expect(screen.getByText('Acondicionado · 882 un disponibles · no se descuentan desde aquí')).toBeInTheDocument()
    expect(screen.queryByText(/Se trasladará a Depósito/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Reservar lotes y confirmar' }))
    expect(onConfirm).toHaveBeenCalledWith([
      { itemPedidoId: 'item-1', productoId: 'producto-1', loteId: 'lote-cb0096', cantidad: 24 },
    ])
  })

  it('separa visualmente cada producto y mantiene su lote dentro de su tarjeta', () => {
    render(<LotAllocationSelector
      items={[{ id: 'a', productoId: 'a', nombre: 'PRODUCTO A', cantidad: 5 }, { id: 'b', productoId: 'b', nombre: 'PRODUCTO B', cantidad: 3 }]}
      disponibilidad={{ status: 'DISPONIBLE', stockTotal: 8, stockDeposito: 8, stockAcondicionado: 0, stockDisponiblePedido: 8, allocations: [], lotes: [
        { itemPedidoId: 'a', productoId: 'a', loteId: 'l1', numero: 'A01', fechaVencimiento: null, ubicacion: 'DEPOSITO', disponible: 5, vencido: false },
        { itemPedidoId: 'b', productoId: 'b', loteId: 'l2', numero: 'B02', fechaVencimiento: null, ubicacion: 'DEPOSITO', disponible: 3, vencido: false },
      ], transferencias: [], shortfall: 0, fingerprint: 'stock' }} onCancel={vi.fn()} onConfirm={vi.fn()} />)
    expect(screen.getByRole('article', { name: 'Producto PRODUCTO A' })).toHaveTextContent('Lote A01')
    expect(screen.getByRole('article', { name: 'Producto PRODUCTO B' })).toHaveTextContent('Lote B02')
  })

  it('permite escribir una cantidad exacta sin superar lo solicitado ni lo disponible', () => {
    const onConfirm = vi.fn()
    render(
      <LotAllocationSelector
        items={[{ id: 'item-1', productoId: 'producto-1', nombre: 'OLIVITASAN PLUS 500 ML', cantidad: 800 }]}
        disponibilidad={{
          status: 'DISPONIBLE', stockTotal: 820, stockDeposito: 820, stockAcondicionado: 0, stockDisponiblePedido: 820,
          allocations: [],
          lotes: [{ itemPedidoId: 'item-1', productoId: 'producto-1', loteId: 'lote-pl0618', numero: 'PL0618', fechaVencimiento: '2028-09-30', ubicacion: 'DEPOSITO', disponible: 820, vencido: false }],
          transferencias: [], shortfall: 0, fingerprint: 'availability',
        }}
        onCancel={vi.fn()}
        onConfirm={onConfirm}
      />,
    )

    const input = screen.getByLabelText('Cantidad para lote PL0618')
    fireEvent.change(input, { target: { value: '800' } })
    fireEvent.blur(input)
    fireEvent.click(screen.getByRole('button', { name: 'Reservar lotes y confirmar' }))

    expect(onConfirm).toHaveBeenCalledWith([
      { itemPedidoId: 'item-1', productoId: 'producto-1', loteId: 'lote-pl0618', cantidad: 800 },
    ])
  })

  it('mantiene visible un lote sin saldo inicial cuando hay un traslado automático confirmado', () => {
    render(
      <LotAllocationSelector
        items={[{ id: 'item-1', productoId: 'producto-1', nombre: 'CETRI-AMON 1 L', cantidad: 48 }]}
        disponibilidad={{
          status: 'DISPONIBLE_CON_TRANSFERENCIA', stockTotal: 48, stockDeposito: 0, stockAcondicionado: 48, stockDisponiblePedido: 48,
          allocations: [{ itemPedidoId: 'item-1', productoId: 'producto-1', loteId: 'lote-ca0134', cantidad: 48 }],
          lotes: [
            { itemPedidoId: 'item-1', productoId: 'producto-1', loteId: 'lote-ca0134', numero: 'CA0134', fechaVencimiento: '2028-10-31', ubicacion: 'DEPOSITO', disponible: 0, vencido: false },
            { itemPedidoId: 'item-1', productoId: 'producto-1', loteId: 'lote-ca0134', numero: 'CA0134', fechaVencimiento: '2028-10-31', ubicacion: 'ACONDICIONADO', disponible: 48, vencido: false },
          ],
          transferencias: [{ productoId: 'producto-1', loteId: 'lote-ca0134', origen: 'ACONDICIONADO', destino: 'DEPOSITO', cantidad: 48 }], shortfall: 0, fingerprint: 'availability',
        }}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />,
    )

    expect(screen.getByText('Lote CA0134')).toBeInTheDocument()
    expect(screen.getByText('Traslado automático: 48 un de Acondicionado a Depósito antes del descuento.')).toBeInTheDocument()
  })
})
