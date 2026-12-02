import { useId, useState } from 'react'
import { matchesFunctionalProductSearch } from '../lib/logistics-display'
import type { Producto } from '../lib/api'

export function matchesStockProduct(product: Producto, query: string): boolean {
  return matchesFunctionalProductSearch(product, query) || Boolean(query.trim() && product.lotes?.some((lot) => lot.numero.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())))
}

export function StockProductSearch({ productos, value, onChange, onSelect, placeholder = 'Buscar producto o lote con stock...' }: {
  productos: Producto[]
  value: string
  onChange: (value: string) => void
  onSelect: (product: Producto) => void
  placeholder?: string
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const results = value.trim() ? productos.filter((product) => matchesStockProduct(product, value)).slice(0, 10) : []
  const expanded = open && Boolean(value.trim())
  function select(product: Producto) { onSelect(product); setOpen(false) }

  return <div className="relative w-full max-w-md" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}>
    <input role="combobox" aria-label="Buscar producto o lote" aria-autocomplete="list" aria-expanded={expanded} aria-controls={`${id}-results`} aria-activedescendant={expanded && results[active] ? `${id}-${active}` : undefined} autoComplete="off" placeholder={placeholder} value={value}
      onFocus={() => setOpen(true)} onChange={(event) => { onChange(event.target.value); setActive(0); setOpen(true) }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') setOpen(false)
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); setActive((previous) => results.length ? (previous + (event.key === 'ArrowDown' ? 1 : results.length - 1)) % results.length : 0) }
        if (event.key === 'Enter' && expanded && results[active]) { event.preventDefault(); select(results[active]) }
      }}
      className="min-h-11 w-full rounded-xl border border-white/10 bg-surface-container-high px-4 font-body text-[16px] text-on-surface focus:border-primary focus:outline-none sm:text-[13px]" />
    {expanded && <div id={`${id}-results`} role="listbox" aria-label="Productos sugeridos" className="absolute inset-x-0 top-full z-30 mt-2 max-h-80 overflow-y-auto rounded-xl border border-white/15 bg-surface-container-low p-1.5 shadow-float">
      {results.length === 0 ? <p className="p-3 text-sm text-on-surface-variant">No hay productos o lotes que coincidan.</p> : results.map((product, index) => <button key={product.id} id={`${id}-${index}`} type="button" role="option" aria-selected={active === index} onMouseDown={(event) => event.preventDefault()} onClick={() => select(product)} className={`block min-h-11 w-full rounded-lg p-3 text-left transition-colors ${active === index ? 'bg-primary/10' : 'hover:bg-surface-container'}`}>
        <span className="block break-words text-[13px] font-semibold text-on-surface">{product.nombre}{!product.activo && <span className="ml-2 text-xs text-on-surface-variant">Inactivo</span>}</span>
        <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-on-surface-variant"><span>Total: <strong>{product.stockTotal}</strong></span><span>Depósito: <strong>{product.stockDeposito}</strong></span><span>Acond.: <strong>{product.stockAcondicionado}</strong></span></span>
        {product.lotes?.some((lot) => lot.stockTotal > 0) && <span className="mt-1 block text-[11px] text-on-surface-variant">Lotes con stock: {product.lotes.filter((lot) => lot.stockTotal > 0).map((lot) => lot.numero).join(' · ')}</span>}
      </button>)}
    </div>}
  </div>
}
