import { useEffect, useState, Fragment } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuthStore } from '@/stores/auth-store'
import { type Producto } from '../lib/api'
import { useProductos, useCreateProducto, useUpdateProducto } from '../queries'
import { toast } from '@/lib/toast'
import { formatOptionalDate } from '../lib/logistics-display'
import { ProductionLots } from '../components/ProductionLots'
import { GestionarStockModal } from '../components/GestionarStockModal'
import { HistorialLotesModal } from '../components/HistorialLotesModal'
import { StockProductSearch, matchesStockProduct } from '../components/StockProductSearch'
import { AlertTriangle, ChevronDown, ChevronUp, Package, PackageCheck, Pencil, Plus, Warehouse } from 'lucide-react'
import { canGestionarStock } from '../lib/estados'
import { can } from '@/lib/permissions'

type ProductForm = {
  nombre: string
  sku: string
  stockMinimo: string
  unidadesPorCaja: string
}

const EMPTY_PRODUCT_FORM: ProductForm = { nombre: '', sku: '', stockMinimo: '', unidadesPorCaja: '' }

function parseNonNegativeInteger(value: string): number | null {
  const trimmed = value.trim()
  if (trimmed === '' || !/^\d+$/.test(trimmed)) return null
  const parsed = Number(trimmed)
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null
}

function DistribucionStock({ deposito, acondicionado }: { deposito: number; acondicionado: number }) {
  const total = deposito + acondicionado
  return <div role="img" aria-label={`Distribución: ${deposito} en Depósito y ${acondicionado} en Acondicionado`} className="flex h-2.5 w-full min-w-20 overflow-hidden rounded-full bg-white/10">
    {total > 0 && <><span className="bg-sky-300" style={{ width: `${deposito / total * 100}%` }} /><span className="bg-amber-300" style={{ width: `${acondicionado / total * 100}%` }} /></>}
  </div>
}

type TransferOrigin = 'DEPOSITO' | 'ACONDICIONADO'

function LotesInline({ producto, onOpenLot }: { producto: Producto; onOpenLot?: (id: string, origin?: TransferOrigin) => void }) {
  if (!producto.lotes || producto.lotes.length === 0) {
    return <div className="py-6 text-center font-body text-[12px] text-on-surface-variant">No hay lotes activos.</div>
  }

  const activos = producto.lotes.filter(l => l.activo)
  if (activos.length === 0) {
    return <div className="py-6 text-center font-body text-[12px] text-on-surface-variant">No hay lotes activos.</div>
  }

  return (
    <div className="p-4 bg-surface-container-highest/10 md:p-5">
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {activos.map(l => (
          <div key={l.id} className="relative rounded-xl border border-white/10 bg-surface-container-high p-4">
            <div className="flex items-center justify-between">
              {onOpenLot && l.stockTotal > 0 ? <button type="button" onClick={() => onOpenLot(l.id)} aria-label={`Gestionar lote ${l.numero}`} className="rounded text-left font-semibold text-[14px] text-primary after:absolute after:inset-0 after:content-[''] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">LOTE {l.numero}</button> : <span className="font-semibold text-[14px] text-primary">LOTE {l.numero}</span>}
              <span className="font-body text-[11px] text-on-surface-variant">Vto: {formatOptionalDate(l.fechaVencimiento)}</span>
            </div>
            <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-center">
              <div className="rounded-lg border border-sky-400/30 bg-sky-400/10 p-2">
                <p className="font-body text-[11px] font-semibold uppercase tracking-wide text-sky-200">Depósito</p>
                <p className="mt-0.5 text-[17px] font-semibold text-sky-100">{l.stockDeposito}</p>
              </div>
              <span aria-hidden="true" className="text-primary">{l.stockDeposito > 0 && l.stockAcondicionado > 0 ? '↔' : l.stockDeposito > 0 ? '→' : l.stockAcondicionado > 0 ? '←' : '—'}</span>
              <div className="rounded-lg border border-amber-400/30 bg-amber-400/10 p-2">
                <p className="font-body text-[11px] font-semibold uppercase tracking-wide text-amber-200">Acondicionado</p>
                <p className="mt-0.5 text-[17px] font-semibold text-amber-100">{l.stockAcondicionado}</p>
              </div>
            </div>
            <p className="mt-2 text-[11px] text-on-surface-variant">Total: {l.stockTotal} unidades</p>
            {onOpenLot && l.stockTotal > 0 && <div className="relative z-10 mt-3 flex flex-wrap gap-2">
              {l.stockDeposito > 0 && <button type="button" onClick={() => onOpenLot(l.id, 'DEPOSITO')} className="min-h-10 rounded-lg bg-sky-300 px-3 text-[12px] font-semibold text-sky-950">Mover a acondicionado →</button>}
              {l.stockAcondicionado > 0 && <button type="button" onClick={() => onOpenLot(l.id, 'ACONDICIONADO')} className="min-h-10 rounded-lg bg-amber-300 px-3 text-[12px] font-semibold text-amber-950">Operar desde acondicionado</button>}
            </div>}
          </div>
        ))}
      </div>
    </div>
  )
}

function ProductoMobileCard({
  producto,
  expanded,
  puedeGestionar,
  puedeGestionarStock,
  onToggle,
  onManage,
  onOpenLot,
}: {
  producto: Producto
  expanded: boolean
  puedeGestionar: boolean
  puedeGestionarStock: boolean
  onToggle: () => void
  onManage: () => void
  onOpenLot: (id: string, origin?: TransferOrigin) => void
}) {
  const lotesCount = producto.lotes?.filter((lote) => lote.activo).length ?? 0
  const hasActions = puedeGestionarStock || puedeGestionar

  return (
    <article className="overflow-hidden rounded-xl border border-white/10 bg-surface-container-high">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="flex w-full items-start justify-between gap-3 p-3 text-left btn-press"
      >
        <span className="min-w-0">
          <span className="block break-words text-[16px] font-bold text-on-surface">{producto.nombre}</span>
          <span className="mt-1 block font-body text-[12px] text-on-surface-variant">{lotesCount} {lotesCount === 1 ? 'lote activo' : 'lotes activos'}</span>
        </span>
        {expanded ? <ChevronUp className="mt-1 h-5 w-5 shrink-0 text-on-surface-variant" /> : <ChevronDown className="mt-1 h-5 w-5 shrink-0 text-on-surface-variant" />}
      </button>

      <div className="grid grid-cols-2 gap-3 px-3 pb-3">
        <div>
          <p className="font-body text-[10px] font-semibold uppercase tracking-wide text-on-surface-variant">Depósito</p>
          <p className="mt-1 text-[17px] font-semibold text-sky-200">{producto.stockDeposito}</p>
        </div>
        <div>
          <p className="font-body text-[10px] font-semibold uppercase tracking-wide text-on-surface-variant">Acond.</p>
          <p className="mt-1 text-[17px] font-semibold text-amber-200">{producto.stockAcondicionado}</p>
        </div>
      </div>

      {hasActions && (
        <div className="border-t border-white/10 px-3 py-2">
            <button
              type="button"
              onClick={onManage}
              className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-primary text-[13px] font-semibold text-primary btn-press"
            >
              <Package className="h-4 w-4" aria-hidden="true" />
              Gestionar
            </button>
        </div>
      )}
      {expanded && <LotesInline producto={producto} onOpenLot={puedeGestionarStock ? onOpenLot : undefined} />}
    </article>
  )
}

export default function ProductosPage() {
  const user = useAuthStore((state) => state.user)
  const puedeGestionar = can(user, 'ale-bet', 'productos.manage')
  const puedeCrearLotes = can(user, 'ale-bet', 'stock.lots.create') && can(user, 'ale-bet', 'stock.lots.adjust')
  const puedeGestionarStock = can(user, 'ale-bet', 'stock.lots.create') || can(user, 'ale-bet', 'stock.lots.adjust')

  const { data: productos = [], isLoading, error } = useProductos()
  const createMutation = useCreateProducto()
  const updateMutation = useUpdateProducto()

  const location = useLocation()
  const [search, setSearch] = useState('')
  const [locationFilter, setLocationFilter] = useState('todas')
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null)
  const [newAction, setNewAction] = useState<'closed' | 'choose' | 'production'>('closed')
  const [showModal, setShowModal] = useState(false)
  const [editingInStock, setEditingInStock] = useState(false)
  const [editing, setEditing] = useState<Producto | null>(null)
  const [form, setForm] = useState<ProductForm>(EMPTY_PRODUCT_FORM)
  const [formError, setFormError] = useState<string | null>(null)
  const [stockProducto, setStockProducto] = useState<Producto | null>(null)
  const [stockLoteId, setStockLoteId] = useState<string | null>(null)
  const [stockTransferOrigin, setStockTransferOrigin] = useState<TransferOrigin | null>(null)
  const [showHistorialModal, setShowHistorialModal] = useState(false)
  const [expandedRow, setExpandedRow] = useState<string | null>(null)
  const [isMobile, setIsMobile] = useState(false)

  useEffect(() => {
    const query = window.matchMedia?.('(max-width: 767px)')
    if (!query) return
    const update = () => setIsMobile(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])

  function toggleRow(id: string) {
    setExpandedRow(prev => prev === id ? null : id)
  }

  function openCreate() {
    setEditing(null)
    setForm(EMPTY_PRODUCT_FORM)
    setFormError(null)
    setShowModal(true)
  }

  function openEdit(p: Producto, e?: React.MouseEvent) {
    e?.stopPropagation()
    setEditing(p)
    setForm({ nombre: p.nombre, sku: p.sku, stockMinimo: p.stockMinimo == null ? '' : String(p.stockMinimo), unidadesPorCaja: String(p.unidadesPorCaja) })
    setFormError(null)
    setShowModal(true)
  }

  async function handleSave() {
    const stockMinimo = form.stockMinimo.trim() === '' ? null : parseNonNegativeInteger(form.stockMinimo)
    if (stockMinimo === null && form.stockMinimo.trim() !== '') {
      setFormError('El stock mínimo debe ser un entero no negativo.')
      return
    }
    const unidadesPorCaja = parseNonNegativeInteger(form.unidadesPorCaja)
    if (!editing && (unidadesPorCaja === null || unidadesPorCaja < 1)) {
      setFormError('Las unidades por caja deben ser un entero positivo.')
      return
    }

    setFormError(null)
    try {
      if (editing) {
        await updateMutation.mutateAsync({ id: editing.id, nombre: form.nombre, stockMinimo })
      } else {
        await createMutation.mutateAsync({ nombre: form.nombre, sku: form.sku, stockMinimo: stockMinimo ?? undefined, unidadesPorCaja: unidadesPorCaja! })
      }
      if (editingInStock) {
        setStockProducto(current => current && current.id === editing?.id ? { ...current, nombre: form.nombre } : current)
        toast.success('Producto actualizado')
      } else setShowModal(false)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Error al guardar')
    }
  }

  function openGestionarStock(p: Producto, e?: React.MouseEvent) {
    e?.stopPropagation()
    setEditingInStock(false)
    setStockLoteId(null)
    setStockTransferOrigin(null)
    setStockProducto(p)
  }

  function openManage(p: Producto) {
    if (!puedeGestionarStock) { openEdit(p); return }
    openGestionarStock(p)
    if (puedeGestionar) {
      setEditing(p)
      setForm({ nombre: p.nombre, sku: p.sku, stockMinimo: p.stockMinimo == null ? '' : String(p.stockMinimo), unidadesPorCaja: String(p.unidadesPorCaja) })
      setFormError(null)
      setEditingInStock(true)
    }
  }

  if (isLoading) return <p className="font-body text-sm text-on-surface-variant">Cargando productos...</p>
  if (error) return <p className="font-body text-sm text-error">{error instanceof Error ? error.message : 'Error al cargar productos'}</p>

  const locationProducts = productos.filter((p) => isMobile || locationFilter === 'todas' || (locationFilter === 'deposito' ? p.stockDeposito > 0 : p.stockAcondicionado > 0))
  const filtered = locationProducts.filter((p) => selectedProductId ? p.id === selectedProductId : matchesStockProduct(p, search))
  const productsInDeposito = filtered.filter((p) => p.stockDeposito > 0).length
  const productsInAcondicionado = filtered.filter((p) => p.stockAcondicionado > 0).length
  const productsWithoutStock = filtered.filter((p) => p.stockTotal === 0).length

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[24px] font-bold tracking-tight text-on-surface sm:text-[28px]">Productos</h1>
          <p className="font-body text-[13px] text-on-surface-variant">Consultá dónde está el stock y gestioná cada lote.</p>
        </div>
        {(puedeGestionar || puedeCrearLotes) && (
          <div className="relative">
          <button type="button" aria-expanded={newAction === 'choose'} onClick={() => {
            if (!puedeCrearLotes) { openCreate(); return }
            setNewAction(newAction === 'choose' ? 'closed' : puedeGestionar ? 'choose' : 'production')
          }} className="group inline-flex min-h-11 shrink-0 items-center gap-2.5 rounded-xl bg-primary py-2 pl-2 pr-4 font-body text-[13px] font-bold text-on-primary shadow-sm transition hover:bg-primary-dim focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary btn-press">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-on-primary/10 transition group-hover:bg-on-primary/20"><Plus size={18} strokeWidth={2.5} aria-hidden="true" /></span>
            <span>{puedeGestionar ? 'Nuevo producto' : 'Nuevo lote'}</span>
          </button>
          {newAction === 'choose' && <div role="group" aria-label="Crear producto o lote" className="absolute right-0 z-20 mt-2 grid w-64 gap-1 rounded-xl border border-white/10 bg-surface-container p-2 shadow-xl">
            <button type="button" className="min-h-11 rounded-lg px-3 text-left text-sm text-on-surface hover:bg-surface-container-high" onClick={() => setNewAction('production')}>Nuevo lote de producción</button>
            <button type="button" className="min-h-11 rounded-lg px-3 text-left text-sm text-on-surface hover:bg-surface-container-high" onClick={() => { setNewAction('closed'); openCreate() }}>Nuevo producto de catálogo</button>
          </div>}
          </div>
        )}
      </div>

      <style>{`@media (prefers-reduced-motion: no-preference) {
        @keyframes stock-metric-change {
          from { opacity: .45; transform: translateY(4px) scale(.96); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        .stock-metric-value { animation: stock-metric-change 320ms ease-out both; }
      }`}</style>
      {!isMobile && <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {[
          { label: 'Productos visibles', value: filtered.length, color: 'text-on-surface', icon: Package, iconClass: 'bg-primary/10 text-primary', detail: 'según filtros' },
          { label: 'Con stock en Depósito', value: productsInDeposito, color: 'text-sky-200', icon: Warehouse, iconClass: 'bg-sky-400/10 text-sky-200', detail: 'productos' },
          { label: 'Con stock en Acondicionado', value: productsInAcondicionado, color: 'text-amber-200', icon: PackageCheck, iconClass: 'bg-amber-400/10 text-amber-200', detail: 'productos' },
          { label: 'Sin stock', value: productsWithoutStock, color: 'text-on-surface', icon: AlertTriangle, iconClass: 'bg-white/5 text-on-surface-variant', detail: 'productos' },
        ].map((item) => <div key={item.label} className="rounded-xl border border-white/10 bg-surface-container-high px-4 py-3"><div className="flex items-start justify-between gap-2"><p className="font-body text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant">{item.label}</p><span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${item.iconClass}`}><item.icon size={16} aria-hidden="true" /></span></div><p className={`mt-1 text-[24px] font-bold tabular-nums ${item.color}`}><span key={item.value} className="stock-metric-value inline-block">{item.value.toLocaleString('es-AR')}</span> <span className="text-[11px] font-normal text-on-surface-variant">{item.detail === 'productos' && item.value === 1 ? 'producto' : item.detail}</span></p></div>)}
      </div>}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
        <StockProductSearch productos={locationProducts} value={search} onChange={(value) => { setSearch(value); setSelectedProductId(null) }} onSelect={(product) => { setSearch(product.nombre); setSelectedProductId(product.id) }} />
        {!isMobile && <select aria-label="Filtrar ubicación" value={locationFilter} onChange={(event) => setLocationFilter(event.target.value)} className="min-h-11 rounded-xl border border-white/10 bg-surface-container-high px-3 text-[13px] text-on-surface"><option value="todas">Ubicación: Todas</option><option value="deposito">Con stock en Depósito</option><option value="acondicionado">Con stock en Acondicionado</option></select>}
        {puedeGestionarStock && (
          <button
            onClick={() => setShowHistorialModal(true)}
            className="min-h-11 w-full rounded-xl border border-white/10 px-4 font-body text-[13px] text-on-surface-variant transition hover:bg-surface-variant/50 hover:text-on-surface sm:w-auto"
          >
            Historial de lotes
          </button>
        )}
      </div>

      {!isMobile && <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[12px] text-on-surface-variant" aria-label="Referencias de distribución">
        <span><span aria-hidden="true" className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full bg-sky-300" />Depósito</span>
        <span><span aria-hidden="true" className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full bg-amber-300" />Acondicionado</span>
        <span>La barra muestra la proporción en cada sector.</span>
      </div>}

      {filtered.length === 0 ? (
        <p className="rounded-xl border border-dashed border-white/10 px-5 py-10 text-center font-body text-[13px] text-on-surface-variant">
          No hay productos que coincidan.
        </p>
      ) : isMobile ? (
        <div className="space-y-3" data-testid="productos-mobile">
          {filtered.map((producto) => (
            <ProductoMobileCard
              key={producto.id}
              producto={producto}
              expanded={expandedRow === producto.id}
              puedeGestionar={puedeGestionar}
              puedeGestionarStock={puedeGestionarStock}
              onToggle={() => toggleRow(producto.id)}
              onManage={() => openManage(producto)}
              onOpenLot={(id, origin) => { setStockLoteId(id); setStockTransferOrigin(origin ?? null); setStockProducto(producto) }}
            />
          ))}
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl bg-surface-container-high" data-testid="productos-table">
          <table className="w-full font-body text-[13px]">
            <thead>
              <tr className="border-b border-white/10 text-[12px] font-medium uppercase tracking-wide text-on-surface-variant">
                <th className="px-5 py-4 text-left font-semibold">Producto</th>
                <th className="px-5 py-4 text-center font-semibold">Lotes</th>
                <th className="px-5 py-4 text-center font-semibold">Depósito</th>
                <th className="px-5 py-4 text-center font-semibold">Acondicionado</th>
                <th className="px-5 py-4 text-center font-semibold">Total</th>
                <th className="px-5 py-4 text-left font-semibold">Distribución</th>
                {(puedeGestionarStock || puedeGestionar) && (
                  <th className="px-5 py-4 text-center font-semibold">Acciones</th>
                )}
              </tr>
            </thead>
            <tbody>
              {filtered.map((p) => {
                const isExpanded = expandedRow === p.id
                const lotesCount = p.lotes?.filter(l => l.activo).length ?? 0
                return (
                  <Fragment key={p.id}>
                    <tr 
                      onClick={() => toggleRow(p.id)}
                      className={`border-b border-white/10 last:border-0 cursor-pointer transition hover:bg-surface-variant/30 ${isExpanded ? 'bg-surface-variant/20 border-b-0' : ''}`}
                    >
                      <td className="px-5 py-4 text-left">
                        <button type="button" aria-expanded={isExpanded} aria-label={`${isExpanded ? 'Cerrar lotes de' : 'Ver lotes de'} ${p.nombre}`} onClick={(event) => { event.stopPropagation(); toggleRow(p.id) }} className="rounded text-left text-[16px] font-semibold text-on-surface hover:text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">{p.nombre}</button>
                      </td>
                      <td className="px-5 py-4 text-center">
                        <p className="text-[15px] font-medium text-on-surface-variant">
                          {lotesCount} {lotesCount === 1 ? 'lote' : 'lotes'}
                        </p>
                      </td>
                      <td className="px-5 py-4 text-center">
                        <p className="text-[16px] font-semibold text-sky-200">{p.stockDeposito}</p>
                      </td>
                      <td className="px-5 py-4 text-center">
                        <div className="flex items-center justify-center gap-4">
                          <p className="text-[16px] font-semibold text-amber-200">{p.stockAcondicionado}</p>
                          {!(puedeGestionarStock || puedeGestionar) && (
                            <div className="text-on-surface-variant transition-colors group-hover:text-on-surface">
                              {isExpanded ? <ChevronUp className="h-5 w-5" /> : <ChevronDown className="h-5 w-5" />}
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="px-5 py-4 text-center">
                        <p className="text-[16px] font-semibold text-on-surface">{p.stockTotal}</p>
                      </td>
                      <td className="px-5 py-4"><DistribucionStock deposito={p.stockDeposito} acondicionado={p.stockAcondicionado} /></td>
                      {(puedeGestionarStock || puedeGestionar) && (
                        <td className="px-5 py-4 text-center">
                          <div className="flex items-center justify-center gap-2">
                              {puedeGestionarStock && (
                                <button
                                  type="button"
                                  onClick={(e) => openGestionarStock(p, e)}
                                  aria-label="Gestionar stock"
                                  title="Gestionar stock, lotes y vencimientos"
                                  className="flex h-9 w-9 items-center justify-center rounded-full border border-primary text-primary transition hover:bg-primary/20"
                                >
                                  <Package className="h-4 w-4" aria-hidden="true" />
                                </button>
                              )}
                              {puedeGestionar && (
                                <button
                                  type="button"
                                  onClick={(e) => openEdit(p, e)}
                                  aria-label="Editar"
                                  title="Editar producto"
                                  className="flex h-9 w-9 items-center justify-center rounded-full border border-white/10 text-on-surface-variant transition hover:bg-surface-variant/50 hover:text-on-surface"
                                >
                                  <Pencil className="h-4 w-4" aria-hidden="true" />
                                </button>
                              )}
                            <div className="ml-1 text-on-surface-variant transition-colors group-hover:text-on-surface">
                              {isExpanded ? <ChevronUp className="h-5 w-5" /> : <ChevronDown className="h-5 w-5" />}
                            </div>
                          </div>
                        </td>
                      )}
                    </tr>
                    {isExpanded && (
                      <tr className="border-b border-white/10 last:border-0">
                        <td colSpan={(puedeGestionarStock || puedeGestionar) ? 7 : 6} className="p-0">
                          <LotesInline producto={p} onOpenLot={puedeGestionarStock ? (id, origin) => { setStockLoteId(id); setStockTransferOrigin(origin ?? null); setStockProducto(p) } : undefined} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {newAction === 'production' && <ProductionLots close={() => setNewAction('closed')} />}

      {/* Producto modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-5" onClick={() => setShowModal(false)}>
          <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-white/10 bg-surface-container-low p-4 pb-[max(env(safe-area-inset-bottom),1rem)] sm:max-h-[85dvh] sm:rounded-2xl sm:p-6" onClick={(e) => e.stopPropagation()}>
            <h2 className="mb-4 text-[18px] font-semibold text-on-surface">
              {editing ? 'Editar producto' : 'Nuevo producto'}
            </h2>
            <div className="space-y-4">
              <input placeholder="Nombre" value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })}
                className="input-field" />

              <div>
                <label className="font-body text-[11px] text-outline">Stock mínimo</label>
                <input type="number" min={0} value={form.stockMinimo} onChange={(e) => setForm({ ...form, stockMinimo: e.target.value })}
                  className="input-field mt-1" />
              </div>
              {editing && puedeGestionarStock && (
                <div className="rounded-lg border border-white/10 bg-surface-container-high p-3">
                  <p className="font-body text-[12px] font-semibold text-on-surface">Lotes y vencimientos</p>
                  <p className="mt-1 font-body text-[11px] text-on-surface-variant">Desde aquí podés editar vencimientos, ingresar o ajustar stock por lote.</p>
                  <button
                    type="button"
                    onClick={() => { setShowModal(false); setStockLoteId(null); setStockTransferOrigin(null); setStockProducto(editing) }}
                    className="mt-3 rounded-full border border-primary px-3 py-1.5 font-body text-[12px] font-semibold text-primary transition hover:bg-primary/20"
                  >
                    Gestionar lotes y vencimientos
                  </button>
                </div>
              )}
              {!editing && (
                <div>
                  <label className="font-body text-[11px] text-outline">Unidades por caja</label>
                  <input type="number" min={1} value={form.unidadesPorCaja} onChange={(e) => setForm({ ...form, unidadesPorCaja: e.target.value })}
                    className="input-field mt-1" required />
                </div>
              )}
              {formError && <p className="font-body text-xs text-error">{formError}</p>}
              <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end sm:gap-3">
                <button onClick={() => setShowModal(false)} className="min-h-11 rounded-xl border border-white/10 px-4 font-body text-[13px] text-outline transition hover:text-on-surface">Cancelar</button>
                <button onClick={handleSave} className="min-h-11 rounded-xl border border-primary px-4 font-body text-[13px] font-semibold text-primary transition hover:bg-primary/20">
                  {editing ? 'Actualizar' : 'Crear'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Gestionar Stock modal */}
      {stockProducto && (
        <GestionarStockModal 
          producto={stockProducto} 
          initialLoteId={stockLoteId}
          initialTransferOrigin={stockTransferOrigin}
          productEditor={isMobile && editingInStock && puedeGestionar ? <section aria-label="Editar datos del producto" className="mt-4 space-y-3 rounded-xl border border-white/10 p-3">
            <label className="block font-body text-[12px] text-on-surface-variant">Nombre del producto<input aria-label="Nombre del producto" value={form.nombre} onChange={event => setForm({ ...form, nombre: event.target.value })} className="input-field mt-1 w-full text-[16px]" /></label>
            <label className="block font-body text-[12px] text-on-surface-variant">Stock mínimo<input aria-label="Stock mínimo" type="number" min={0} value={form.stockMinimo} onChange={event => setForm({ ...form, stockMinimo: event.target.value })} className="input-field mt-1 w-full text-[16px]" /></label>
            {formError && <p role="alert" className="text-xs text-error">{formError}</p>}
            <button type="button" disabled={updateMutation.isPending} onClick={handleSave} className="min-h-11 w-full rounded-xl border border-primary px-3 text-[13px] font-semibold text-primary disabled:opacity-50">Guardar producto</button>
          </section> : undefined}
          onClose={() => { setStockProducto(null); setStockLoteId(null); setStockTransferOrigin(null); setEditingInStock(false) }}
        />
      )}

      {/* Historial de lotes modal */}
      {showHistorialModal && (
        <HistorialLotesModal
          productos={productos}
          onClose={() => setShowHistorialModal(false)}
        />
      )}
    </div>
  )
}
