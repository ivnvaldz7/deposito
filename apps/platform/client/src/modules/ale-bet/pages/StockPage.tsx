import { useState, useEffect, Fragment } from 'react'
import { ChevronDown, ChevronUp, FileDown } from 'lucide-react'
import { useStockOverview } from '../queries'
import { aleBetApi, type Producto } from '../lib/api'
import { StockProductSearch, matchesStockProduct } from '../components/StockProductSearch'

function LotesInline({ producto }: { producto: Producto }) {
  const lotes = producto.lotes || []

  if (lotes.length === 0) {
    return <div className="py-4 text-center font-body text-[12px] text-on-surface-variant">Sin lotes.</div>
  }

  return (
    <div className="p-4 bg-surface-container-highest/10 md:p-5">
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {lotes.map((l) => (
          <div key={l.id} className="rounded-xl border border-white/10 bg-surface-container-high p-4">
            <div className="mb-3">
              <span className="font-semibold text-[14px] text-primary">{l.numero}</span>
            </div>
            <div className="flex justify-between rounded-lg bg-surface-container/50 p-2 text-center">
              <div>
                <p className="font-body text-[11px] font-medium uppercase tracking-wide text-on-surface-variant">Depósito</p>
                <p className="mt-0.5 text-[15px] font-semibold text-on-surface">{l.stockDeposito}</p>
              </div>
              <div>
                <p className="font-body text-[11px] font-medium uppercase tracking-wide text-on-surface-variant">Acondicionado</p>
                <p className="mt-0.5 text-[15px] font-semibold text-on-surface">{l.stockAcondicionado}</p>
              </div>
              <div>
                <p className="font-body text-[11px] font-medium uppercase tracking-wide text-on-surface-variant">Total</p>
                <p className="mt-0.5 text-[15px] font-semibold text-on-surface">{l.stockTotal}</p>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

export default function StockPage() {
  const { data, isLoading, error } = useStockOverview()
  const [search, setSearch] = useState('')
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null)
  const [expandedRow, setExpandedRow] = useState<string | null>(null)
  const [isMobile, setIsMobile] = useState(false)
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    const query = window.matchMedia?.('(max-width: 767px)')
    if (!query) return
    const update = () => setIsMobile(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])

  function toggleRow(id: string) {
    setExpandedRow((prev) => (prev === id ? null : id))
  }

  async function exportPdf() {
    setExporting(true)
    try {
      const blob = await aleBetApi.stock.exportPdf()
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `stock-producto-terminado-${new Date().toISOString().slice(0, 10)}.pdf`
      document.body.appendChild(link)
      link.click()
      link.remove()
      URL.revokeObjectURL(url)
    } finally {
      setExporting(false)
    }
  }

  if (isLoading) return <p className="font-body text-sm text-on-surface-variant">Cargando stock...</p>
  if (error || !data) return <p className="font-body text-sm text-error">{error instanceof Error ? error.message : 'Error al cargar stock'}</p>

  const filtered = data.productos.filter((p) => selectedProductId ? p.id === selectedProductId : matchesStockProduct(p, search))

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-bold tracking-tight text-on-surface">Stock</h1>
          <p className="font-body text-[13px] text-on-surface-variant">Visión consolidada de inventario</p>
        </div>
        <button type="button" className="btn-secondary inline-flex min-h-11 items-center gap-2" onClick={() => void exportPdf()} disabled={exporting}>
          <FileDown className="h-4 w-4" />
          {exporting ? 'Generando PDF...' : 'Exportar PDF'}
        </button>
      </div>

      <StockProductSearch productos={data.productos} placeholder="Buscar producto..." value={search} onChange={(value) => { setSearch(value); setSelectedProductId(null) }} onSelect={(product) => { setSearch(product.nombre); setSelectedProductId(product.id); setExpandedRow(product.id) }} />

      <div className="bg-surface-container-high rounded-xl overflow-hidden" data-testid="stock-table">
        {filtered.length === 0 ? (
          <p className="px-5 py-8 text-center font-body text-[13px] text-on-surface-variant">No hay productos.</p>
        ) : isMobile ? (
          <div className="divide-y divide-white/10">
            {filtered.map((p) => {
              const isExpanded = expandedRow === p.id
              return <div key={p.id}>
                <button type="button" onClick={() => toggleRow(p.id)} aria-expanded={isExpanded} className={`w-full p-4 text-left transition-colors ${isExpanded ? 'bg-surface-variant/20' : 'hover:bg-surface-variant/20'}`}>
                  <div className="flex items-start justify-between gap-3"><p className="min-w-0 break-words font-semibold text-on-surface">{p.nombre}</p>{isExpanded ? <ChevronUp className="h-5 w-5 shrink-0 text-on-surface-variant" /> : <ChevronDown className="h-5 w-5 shrink-0 text-on-surface-variant" />}</div>
                  <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg bg-surface-container-high p-3 text-center"><div><p className="text-[10px] uppercase tracking-wide text-on-surface-variant">Total</p><p className="mt-1 font-semibold tabular-nums text-on-surface">{p.stockTotal}</p></div><div><p className="text-[10px] uppercase tracking-wide text-on-surface-variant">Depósito</p><p className="mt-1 font-semibold tabular-nums text-on-surface">{p.stockDeposito}</p></div><div><p className="text-[10px] uppercase tracking-wide text-on-surface-variant" title="Acondicionado">Acond.</p><p className="mt-1 font-semibold tabular-nums text-on-surface">{p.stockAcondicionado}</p></div></div>
                  <p className="mt-3 text-xs text-on-surface-variant">{p.lotes?.length ?? 0} lote{(p.lotes?.length ?? 0) === 1 ? '' : 's'} · Tocá para ver el detalle</p>
                </button>
                {isExpanded && <LotesInline producto={p} />}
              </div>
            })}
          </div>
        ) : (
          <table className="w-full text-left font-body text-[12px]">
            <thead>
              <tr className="border-b border-white/10 text-[12px] font-medium uppercase tracking-wide text-on-surface-variant">
                <th className="px-5 py-3 font-semibold w-1/3">Nombre</th>
                <th className="px-5 py-3 font-semibold text-right">Total</th>
                <th className="px-5 py-3 font-semibold text-right">Depósito</th>
                <th className="px-5 py-3 font-semibold text-right">Acondicionado</th>
                <th className="px-5 py-3 font-semibold text-right w-24">Lotes</th>
              </tr>
            </thead>
            <tbody className="text-[13px]">
              {filtered.map((p) => {
                const isExpanded = expandedRow === p.id
                return (
                  <Fragment key={p.id}>
                    <tr
                      onClick={() => toggleRow(p.id)}
                      className={`border-b border-white/10 last:border-0 cursor-pointer transition hover:bg-surface-variant/30 ${isExpanded ? 'bg-surface-variant/20 border-b-0' : ''}`}
                    >
                      <td className="px-5 py-4 font-semibold text-on-surface">{p.nombre}</td>
                      <td className="px-5 py-4 text-right font-medium text-on-surface">{p.stockTotal}</td>
                      <td className="px-5 py-4 text-right text-on-surface-variant">{p.stockDeposito}</td>
                      <td className="px-5 py-4 text-right text-on-surface-variant">{p.stockAcondicionado}</td>
                      <td className="px-5 py-4 text-right">
                        <div className="flex items-center justify-end text-on-surface-variant">
                          {isExpanded ? <ChevronUp className="h-5 w-5" /> : <ChevronDown className="h-5 w-5" />}
                        </div>
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr className="border-b border-white/10 last:border-0">
                        <td colSpan={5} className="p-0">
                          <LotesInline producto={p} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
