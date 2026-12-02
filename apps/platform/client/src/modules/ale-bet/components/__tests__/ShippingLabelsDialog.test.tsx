import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  buildShippingLabelsHtml,
  estimateShippingLabelCount,
  openShippingLabelsPrintWindow,
  ShippingLabelsDialog,
  type ShippingLabelOrder,
} from '../ShippingLabelsDialog'

const order: ShippingLabelOrder = {
  cliente: {
    id: 'cliente-1',
    nombre: 'SCHANG',
    contacto: null,
    referencia: null,
    direccion: 'SALCEDA 1502',
    localidad: 'TANDIL',
    provincia: 'BUENOS AIRES',
    cuit: null,
    condicionIva: null,
    condicionVenta: null,
    estado: 'VALIDADO',
    activo: true,
    createdAt: '2026-10-19T00:00:00.000Z',
    updatedAt: '2026-10-19T00:00:00.000Z',
  },
  items: [
    {
      id: 'item-1',
      productoId: 'producto-1',
      cantidad: 48,
      cantidadEntregada: 48,
      completado: true,
      producto: { id: 'producto-1', nombre: 'Producto 1', sku: 'P1', unidadesPorCaja: 24 },
    },
    {
      id: 'item-2',
      productoId: 'producto-2',
      cantidad: 2,
      cantidadEntregada: 2,
      completado: true,
      producto: { id: 'producto-2', nombre: 'Producto 2', sku: 'P2', unidadesPorCaja: 24 },
    },
  ],
}

describe('ShippingLabelsDialog', () => {
  it('sugiere un bulto por cada presentación completa o parcial', () => {
    expect(estimateShippingLabelCount(order)).toBe(3)
  })

  it('genera hojas A4 de 2 columnas por 5 filas y numera todas las etiquetas', () => {
    const html = buildShippingLabelsHtml(order, 11)

    expect(html).toContain('grid-template-columns: repeat(2, minmax(0, 1fr))')
    expect(html).toContain('grid-template-rows: repeat(5, 52mm)')
    expect(html.match(/class="sheet"/g)).toHaveLength(2)
    expect(html).toContain('1/11')
    expect(html).toContain('11/11')
    expect(html).toContain('CALLE: SALCEDA 1502, TANDIL')
  })

  it('aplica la variante operativa sobria al remitente, destino y numerador', () => {
    const html = buildShippingLabelsHtml(order, 3)

    expect(html).toContain('border: 2px solid #000')
    expect(html).toContain("font-family: 'Source Sans 3', 'Segoe UI', Arial, sans-serif")
    expect(html).toContain('class="sender"')
    expect(html).toContain('.destination-row { font-weight: 700; }')
    expect(html).toContain('footer { border-top: 1px solid #000; padding-top: 2.4mm; text-align: right; font-size: 14pt; font-weight: 700; line-height: 1; }')
    expect(html).not.toContain('footer span { display: inline-block; min-width: 18mm; border:')
  })

  it('permite revisar y reemplazar la cantidad sugerida', () => {
    render(<ShippingLabelsDialog order={order} onClose={() => undefined} />)

    expect(screen.getByRole('dialog', { name: 'Imprimir etiquetas' })).toBeInTheDocument()
    const quantityInput = screen.getByLabelText('Cantidad de etiquetas') as HTMLInputElement
    expect(quantityInput).toHaveValue('3')
    fireEvent.focus(quantityInput)
    expect(quantityInput.selectionStart).toBe(0)
    expect(quantityInput.selectionEnd).toBe(String(quantityInput.value).length)
    expect(screen.getByText('Podés ajustar la sugerencia para combinar cajas pequeñas en un bulto mayor.')).toBeInTheDocument()
  })

  it('monta el diálogo fuera de cualquier contenedor animado', () => {
    const { container } = render(
      <div className="animate-content-enter">
        <ShippingLabelsDialog order={order} onClose={() => undefined} />
      </div>,
    )

    const dialog = screen.getByRole('dialog', { name: 'Imprimir etiquetas' })
    expect(dialog).toBeVisible()
    expect(container.contains(dialog)).toBe(false)
  })

  it('abre el diálogo nativo de impresión directamente y cierra la confirmación', () => {
    const onClose = vi.fn()
    const printWindow = {
      document: { open: vi.fn(), write: vi.fn(), close: vi.fn() },
      focus: vi.fn(),
      print: vi.fn(),
      onload: null,
    }
    vi.spyOn(window, 'open').mockReturnValue(printWindow as unknown as Window)
    render(<ShippingLabelsDialog order={order} onClose={onClose} />)

    fireEvent.click(screen.getByRole('button', { name: 'Imprimir etiquetas' }))

    expect(window.open).toHaveBeenCalledWith('', '_blank', 'width=900,height=700')
    expect(printWindow.document.write).toHaveBeenCalledWith(expect.stringContaining('Etiquetas de despacho'))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('imprime aunque el navegador no emita onload para la ventana creada', () => {
    vi.useFakeTimers()
    const printWindow = {
      closed: false,
      document: { open: vi.fn(), write: vi.fn(), close: vi.fn() },
      focus: vi.fn(),
      print: vi.fn(),
      onload: null,
    }
    vi.spyOn(window, 'open').mockReturnValue(printWindow as unknown as Window)

    expect(openShippingLabelsPrintWindow(order, 3)).toBe(true)
    vi.advanceTimersByTime(250)

    expect(printWindow.focus).toHaveBeenCalledOnce()
    expect(printWindow.print).toHaveBeenCalledOnce()
    vi.useRealTimers()
  })
})
