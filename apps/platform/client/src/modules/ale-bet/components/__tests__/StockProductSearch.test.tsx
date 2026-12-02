import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { StockProductSearch } from '../StockProductSearch'
import { createLote, createProducto } from '../../pages/__tests__/fixtures/ale-bet-mock-factories'

const products = [
  createProducto({ id: 'p1', nombre: 'OLIVITASAN 25 ML', stockTotal: 131, stockDeposito: 131, stockAcondicionado: 0, lotes: [createLote({ numero: 'OL0123', stockTotal: 131 })] }),
  createProducto({ id: 'p2', nombre: 'OLIVITASAN PLUS 500 ML', stockTotal: 160, stockDeposito: 120, stockAcondicionado: 40 }),
]

describe('StockProductSearch', () => {
  it('suggests product details while typing, including lot matches and physical stock by location', () => {
    const onSelect = vi.fn()
    const { rerender } = render(<StockProductSearch productos={products} value="" onChange={vi.fn()} onSelect={onSelect} />)
    fireEvent.focus(screen.getByRole('combobox'))
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    rerender(<StockProductSearch productos={products} value="OL0123" onChange={vi.fn()} onSelect={onSelect} />)
    const option = within(screen.getByRole('listbox')).getByRole('option')
    expect(option).toHaveTextContent('OLIVITASAN 25 ML')
    expect(option).toHaveTextContent('Total: 131')
    expect(option).toHaveTextContent('Depósito: 131')
    expect(option).toHaveTextContent('Acond.: 0')
    expect(option).toHaveTextContent('OL0123')
    fireEvent.click(option)
    expect(onSelect).toHaveBeenCalledWith(products[0])
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })
  it('supports keyboard selection and Escape without selecting a product', () => {
    const onSelect = vi.fn()
    render(<StockProductSearch productos={products} value="ol" onChange={vi.fn()} onSelect={onSelect} />)
    const input = screen.getByRole('combobox')
    fireEvent.focus(input)
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSelect).toHaveBeenCalledWith(products[1])
    fireEvent.focus(input)
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(input).toHaveAttribute('aria-expanded', 'false')
  })
})
