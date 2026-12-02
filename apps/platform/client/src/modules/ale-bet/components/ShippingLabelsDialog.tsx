import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Printer } from 'lucide-react'
import type { Cliente, PedidoItem } from '../lib/api'

const LABELS_PER_PAGE = 10

const SENDER = {
  name: 'ENVÍO DE LABORATORIOS ALE-BET SRL',
  address: 'CONDARCO 3073-C1417CCZ CABA 4502-3240',
}

export interface ShippingLabelOrder {
  cliente: Pick<Cliente, 'nombre' | 'direccion' | 'localidad' | 'provincia'>
  items: Array<Pick<PedidoItem, 'cantidad' | 'cantidadEntregada'> & {
    producto: Pick<PedidoItem['producto'], 'unidadesPorCaja'>
  }>
}

interface ShippingLabelsDialogProps {
  order: ShippingLabelOrder
  onClose: () => void
}

function shippedQuantity(item: ShippingLabelOrder['items'][number]): number {
  return item.cantidadEntregada > 0 ? item.cantidadEntregada : item.cantidad
}

export function estimateShippingLabelCount(order: ShippingLabelOrder): number {
  const estimate = order.items.reduce((total, item) => {
    const unitsPerBox = Math.max(1, item.producto.unidadesPorCaja)
    return total + Math.ceil(shippedQuantity(item) / unitsPerBox)
  }, 0)

  return Math.max(1, estimate)
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;')
}

function labelAddress(order: ShippingLabelOrder): string {
  return [order.cliente.direccion, order.cliente.localidad]
    .filter((value): value is string => Boolean(value?.trim()))
    .join(', ')
}

export function buildShippingLabelsHtml(order: ShippingLabelOrder, quantity: number): string {
  const clientName = escapeHtml(order.cliente.nombre)
  const address = escapeHtml(labelAddress(order))
  const province = escapeHtml(order.cliente.provincia ?? '')
  const labels = Array.from({ length: quantity }, (_, index) => {
    const number = index + 1
    return `<article class="label">
      <header><p class="sender">${SENDER.name}</p><p class="sender-address">${SENDER.address}</p></header>
      <h1>${clientName}</h1>
      <div class="destination"><p class="destination-row">CALLE: ${address}</p><p class="destination-row">PROVINCIA: ${province}</p><p class="destination-row">ARGENTINA</p></div>
      <footer><span>${number}/${quantity}</span></footer>
    </article>`
  })

  const pages = Array.from({ length: Math.ceil(quantity / LABELS_PER_PAGE) }, (_, pageIndex) => {
    const start = pageIndex * LABELS_PER_PAGE
    return `<section class="sheet">${labels.slice(start, start + LABELS_PER_PAGE).join('')}</section>`
  })

  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8" /><title>Etiquetas de despacho</title>
<style>
  @import url('https://fonts.googleapis.com/css2?family=Source+Sans+3:wght@400;600;700&display=swap');
  @page { size: A4 portrait; margin: 10mm; }
  * { box-sizing: border-box; }
  body { margin: 0; color: #000; font-family: 'Source Sans 3', 'Segoe UI', Arial, sans-serif; }
  .sheet { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-rows: repeat(5, 52mm); gap: 2mm; break-after: page; page-break-after: always; }
  .sheet:last-child { break-after: auto; page-break-after: auto; }
  .label { display: grid; grid-template-rows: auto auto 1fr auto; min-height: 0; border: 2px solid #000; padding: 3.5mm; }
  header { text-align: center; font-size: 6.5pt; line-height: 1.1; }
  header p { margin: 0; }
  .sender { font-size: 8pt; font-weight: 700; letter-spacing: .35mm; text-transform: uppercase; }
  .sender-address { margin-top: .8mm; font-size: 6.8pt; font-weight: 600; }
  h1 { margin: 2.5mm 0 3mm; text-align: center; font-size: 13pt; line-height: 1.05; font-weight: 700; text-transform: uppercase; }
  .destination { font-size: 9.5pt; line-height: 1.2; }
  .destination p { margin: 0 0 1.6mm; }
  .destination-row { font-weight: 700; }
  footer { border-top: 1px solid #000; padding-top: 2.4mm; text-align: right; font-size: 14pt; font-weight: 700; line-height: 1; }
  footer span { display: inline-block; min-width: 18mm; }
</style></head><body>${pages.join('')}</body></html>`
}

export function openShippingLabelsPrintWindow(order: ShippingLabelOrder, quantity: number): boolean {
  const printWindow = window.open('', '_blank', 'width=900,height=700')
  if (!printWindow) return false

  let printStarted = false
  const startPrint = () => {
    if (printStarted || printWindow.closed) return
    printStarted = true
    printWindow.focus()
    printWindow.print()
  }

  // Algunos navegadores no disparan `onload` al reutilizar una ventana vacía
  // después de document.write. El fallback garantiza el cuadro de impresión
  // nativo y evita dejar al usuario en una pestaña de vista previa.
  printWindow.onload = startPrint
  printWindow.document.open()
  printWindow.document.write(buildShippingLabelsHtml(order, quantity))
  printWindow.document.close()
  window.setTimeout(startPrint, 250)
  return true
}

export function ShippingLabelsDialog({ order, onClose }: ShippingLabelsDialogProps) {
  const estimatedQuantity = estimateShippingLabelCount(order)
  const [quantity, setQuantity] = useState(String(estimatedQuantity))
  const parsedQuantity = Number(quantity)
  const validQuantity = /^[1-9]\d*$/.test(quantity)

  useEffect(() => {
    setQuantity(String(estimatedQuantity))
  }, [estimatedQuantity, order])

  function printLabels() {
    if (!validQuantity) return
    if (openShippingLabelsPrintWindow(order, parsedQuantity)) onClose()
  }

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-5" onClick={onClose}>
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="shipping-labels-title"
        className="w-full max-w-md rounded-t-2xl border border-white/10 bg-surface-container-high p-5 shadow-2xl sm:rounded-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="shipping-labels-title" className="text-lg font-bold text-on-surface">Imprimir etiquetas</h2>
        <p className="mt-1 font-body text-[13px] text-on-surface-variant">
          {order.cliente.nombre}. Se abrirá directamente el cuadro de impresión para una hoja A4 de 2 columnas por 5 filas.
        </p>

        <div className="mt-5 rounded-xl border border-primary/20 bg-primary/5 p-3">
          <p className="font-body text-[12px] text-on-surface-variant">Sugerencia según los bultos del pedido</p>
          <p className="mt-1 text-xl font-bold text-on-surface">{estimatedQuantity} {estimatedQuantity === 1 ? 'etiqueta' : 'etiquetas'}</p>
        </div>

        <label className="mt-5 block font-body text-[13px] font-semibold text-on-surface" htmlFor="shipping-label-quantity">
          Cantidad de etiquetas
        </label>
        <input
          id="shipping-label-quantity"
          aria-label="Cantidad de etiquetas"
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          value={quantity}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => setQuantity(event.target.value)}
          className="mt-2 w-full rounded-xl border border-white/15 bg-surface-container px-3 py-2 font-body text-base text-on-surface outline-none focus:border-primary"
        />
        {!validQuantity && <p className="mt-2 font-body text-[12px] text-error">Ingresá una cantidad mayor a cero.</p>}
        <p className="mt-3 font-body text-[12px] text-on-surface-variant">Podés ajustar la sugerencia para combinar cajas pequeñas en un bulto mayor.</p>

        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} className="min-h-11 rounded-xl border border-white/15 px-4 font-body text-[13px] font-semibold text-on-surface">Cancelar</button>
          <button type="button" disabled={!validQuantity} onClick={printLabels} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-primary px-4 font-body text-[13px] font-semibold text-on-primary disabled:cursor-not-allowed disabled:opacity-50"><Printer size={16} />Imprimir etiquetas</button>
        </div>
      </section>
    </div>,
    document.body
  )
}
