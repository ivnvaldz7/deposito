import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Package, PackageX, Plus, X, type LucideIcon } from 'lucide-react'
import { useAuthStore } from '@/stores/auth-store'
import { can } from '@/lib/permissions'
import { useDashboard, type TipoMovimiento } from '../queries'
import { formatCantidad } from '../lib/format-units'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../components/ui/Dialog'
import { Topbar } from '../components/layout/Topbar'
import { LoadingState } from '../components/inventory-shared/inventory-states'

// ─── Helpers ────────────────────────────────────────────────────────────────────

function formatFecha(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

function formatMercado(mercado: string): string {
  return mercado
    .split('_')
    .map((word) => word.charAt(0).toLocaleUpperCase('es-AR') + word.slice(1).toLocaleLowerCase('es-AR'))
    .join(' ')
}

export function formatProductName(productName: string): string {
  return productName.replace(/\bcm3\b/gi, 'cm³').replace(/cm³/gi, 'cm³')
}

const CATEGORIA_LABELS: Record<string, string> = {
  droga: '',
  estuche: 'ESTUCHE',
  etiqueta: 'ETIQUETA',
  frasco: 'FRASCO',
  material_empaque: 'MATERIAL DE EMPAQUE',
}

function formatMovementName(productName: string, categoria = ''): string {
  return `${CATEGORIA_LABELS[categoria] ?? categoria.toLocaleUpperCase('es-AR')} ${formatProductName(productName)}`.trim()
}

type TipoConfig = {
  label: string
  icon: LucideIcon
  colorClass: string
}

const TIPO_CONFIG: Record<string, TipoConfig> = {
  ingreso_acta: { label: 'Ingreso', icon: ArrowDownToLine, colorClass: 'text-emerald-300' },
  egreso_orden: { label: 'Egreso', icon: ArrowUpFromLine, colorClass: 'text-rose-300' },
  ajuste_manual: { label: 'Ajuste', icon: ArrowLeftRight, colorClass: 'text-violet-300' },
  stock_inicial: { label: 'Stock inicial', icon: ArrowDownToLine, colorClass: 'text-emerald-300' },
}

export function resolveTipoConfig(tipo: TipoMovimiento): TipoConfig {
  const configured = TIPO_CONFIG[tipo]
  if (configured) return configured

  const readable = tipo.trim().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').toLocaleLowerCase('es-AR')
  return {
    label: readable ? readable.charAt(0).toLocaleUpperCase('es-AR') + readable.slice(1) : 'Tipo desconocido',
    icon: ArrowLeftRight,
    colorClass: 'text-on-surface-variant',
  }
}

// ─── Sub-components ─────────────────────────────────────────────────────────────

function TipoIcon({ tipo, showLabel = false }: { tipo: TipoMovimiento; showLabel?: boolean }) {
  const c = resolveTipoConfig(tipo)
  const Icon = c.icon
  return (
    <span
      data-testid={`movement-type-${tipo}`}
      className={`inline-flex items-center gap-1.5 ${c.colorClass}`}
      aria-label={c.label}
      title={c.label}
    >
      <Icon aria-hidden="true" size={17} strokeWidth={2.5} />
      {showLabel && <span className="text-xs font-medium">{c.label}</span>}
    </span>
  )
}

type StockBajoRow = { id: string; productName: string; detail: string; quantity: string }

// ─── Main page ──────────────────────────────────────────────────────────────────

export default function DashboardPage() {
  const navigate = useNavigate()
  const user = useAuthStore((s) => s.user)
  const { data: stats, isLoading, error } = useDashboard()
  const [stockBajoOpen, setStockBajoOpen] = useState(false)
  const [summaryTab, setSummaryTab] = useState<'sin-stock' | 'catalogo'>('sin-stock')

  if (isLoading) {
    return <LoadingState />
  }

  if (error) {
    return (
      <div className="flex h-48 items-center justify-center">
        <p className="font-body text-sm text-error">No se pudo cargar el dashboard</p>
      </div>
    )
  }

  if (!stats) {
    return (
      <div className="flex h-48 items-center justify-center">
        <p className="font-body text-sm text-on-surface-variant">No hay datos disponibles.</p>
      </div>
    )
  }

  const hayStockBajo =
    stats.stockBajo.length > 0 ||
    stats.stockBajoEstuches.length > 0 ||
    stats.stockBajoEtiquetas.length > 0 ||
    stats.stockBajoFrascos.length > 0

  const totalItems =
    stats.totalDrogas + stats.totalEstuches + stats.totalEtiquetas + stats.totalFrascos
  const totalSinStock =
    stats.drogasSinStock + stats.estuchesSinStock + stats.etiquetasSinStock + stats.frascosSinStock
  const summaryRows = summaryTab === 'sin-stock'
    ? [
        { label: 'Etiquetas', value: stats.etiquetasSinStock },
        { label: 'Estuches', value: stats.estuchesSinStock },
        { label: 'Drogas', value: stats.drogasSinStock },
        { label: 'Frascos', value: stats.frascosSinStock },
      ]
    : [
        { label: 'Etiquetas', value: stats.totalEtiquetas },
        { label: 'Estuches', value: stats.totalEstuches },
        { label: 'Drogas', value: stats.totalDrogas },
        { label: 'Frascos', value: stats.totalFrascos },
      ]

  const stockBajoRows: StockBajoRow[] = [
    ...stats.stockBajo.map((item) => ({ id: `droga-${item.id}`, productName: item.nombre, detail: 'Droga', quantity: formatCantidad(item.cantidad, 'droga') })),
    ...stats.stockBajoEstuches.map((item) => ({ id: `estuche-${item.id}`, productName: item.articulo, detail: `Estuche · ${formatMercado(item.mercado)}`, quantity: formatCantidad(item.cantidad, 'estuche') })),
    ...stats.stockBajoEtiquetas.map((item) => ({ id: `etiqueta-${item.id}`, productName: item.articulo, detail: `Etiqueta · ${formatMercado(item.mercado)}`, quantity: formatCantidad(item.cantidad, 'etiqueta') })),
    ...stats.stockBajoFrascos.map((item) => ({ id: `frasco-${item.id}`, productName: item.articulo, detail: 'Frasco', quantity: `${item.cantidadCajas} cajas` })),
  ]

  return (
    <div className="deposito-dashboard-redesign space-y-8">
      <div className="flex flex-col gap-5 xl:flex-row xl:items-start xl:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-primary tracking-tighter sm:text-3xl">Depósito</h1>
          <p className="font-body text-sm text-on-surface-variant mt-1 sm:text-base">
            Actividad del inventario y prioridades de hoy.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center xl:justify-end">
          <Topbar />
          {can(user, 'deposito', 'ingresos.create') && (
            <button
              onClick={() => navigate('/deposito/ingresos')}
              className="flex min-h-11 w-full shrink-0 items-center justify-center gap-2 rounded-lg bg-primary px-lg py-sm font-body text-sm font-semibold text-on-primary shadow-float transition-colors hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:w-auto"
            >
              <Plus size={18} />
              <span>Nuevo ingreso</span>
            </button>
          )}
        </div>
      </div>

      <div className="deposito-dashboard-redesign-grid grid grid-cols-1 gap-7 xl:grid-cols-[minmax(0,1.8fr)_minmax(280px,0.9fr)]">
        <section className="min-w-0" aria-label="Últimos movimientos">
          <div className="mb-3 flex items-end justify-between gap-3"><div><h2 className="text-lg font-semibold text-on-surface">Últimos movimientos</h2><p className="font-body text-sm text-on-surface-variant">{stats.movimientosHoy} movimientos registrados hoy</p></div><span className="hidden rounded-md bg-surface-container-high px-2 py-1 font-body text-xs text-on-surface-variant sm:inline">Actividad reciente</span></div>
          <div className="overflow-hidden rounded-xl border border-white/10 bg-surface-container-high">
            <div className="divide-y divide-white/5 md:hidden">
              {stats.ultimosMovimientos.length === 0 ? <p className="p-6 text-center text-xs text-on-surface-variant">Sin movimientos registrados.</p> : stats.ultimosMovimientos.map((mov) => (
                <article key={mov.id} className="flex items-center justify-between gap-3 p-3">
                  <div className="flex min-w-0 items-center gap-2"><TipoIcon tipo={mov.tipo} /><div className="min-w-0"><p className="truncate text-sm font-medium text-on-surface">{formatMovementName(mov.productoNombre, mov.categoria)}</p><p className="mt-0.5 font-body text-xs text-on-surface-variant">{formatFecha(mov.createdAt)}</p></div></div>
                  <p className="shrink-0 text-right text-sm font-bold tabular-nums" style={{ color: mov.cantidad >= 0 ? 'var(--color-primary)' : 'var(--color-error)' }}>{mov.cantidad >= 0 ? '+' : ''}{mov.cantidad.toLocaleString('es-AR')} {mov.categoria === 'droga' ? 'kg' : 'uds'}</p>
                </article>
              ))}
            </div>
            <table className="hidden w-full table-fixed border-collapse text-left md:table">
              <colgroup><col className="w-[98px]" /><col /><col className="w-[112px]" /><col className="w-[120px]" /></colgroup>
              <thead><tr className="border-b border-white/5 bg-surface-container-low font-body text-xs font-semibold uppercase tracking-wider text-on-surface-variant"><th className="p-3 font-normal">Fecha</th><th className="p-3 font-normal">Producto</th><th className="p-3 font-normal">Tipo</th><th className="whitespace-nowrap p-3 text-right font-normal">Cantidad</th></tr></thead>
              <tbody className="text-sm">
                {stats.ultimosMovimientos.length === 0 ? <tr><td colSpan={4} className="p-6 text-center font-body text-xs text-on-surface-variant">Sin movimientos registrados.</td></tr> : stats.ultimosMovimientos.map((mov) => (
                  <tr key={mov.id} className="group cursor-default border-b border-white/5 transition-colors duration-150 hover:bg-surface-container-highest">
                    <td className="whitespace-nowrap p-3 font-body text-on-surface-variant">{formatFecha(mov.createdAt)}</td>
                    <td className="truncate p-3 text-on-surface" title={formatMovementName(mov.productoNombre, mov.categoria)}>{formatMovementName(mov.productoNombre, mov.categoria)}</td>
                    <td className="p-3"><TipoIcon tipo={mov.tipo} showLabel /></td>
                    <td className="whitespace-nowrap p-3 text-right font-bold tabular-nums" style={{ color: mov.cantidad >= 0 ? 'var(--color-primary)' : 'var(--color-error)' }}>{mov.cantidad >= 0 ? '+' : ''}{mov.cantidad.toLocaleString('es-AR')} {mov.categoria === 'droga' ? 'kg' : 'uds'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {stats.ultimosMovimientos.length > 0 && can(user, 'deposito', 'movimientos.read') && <div className="border-t border-white/5 p-3"><button onClick={() => navigate('/deposito/movimientos')} className="min-h-9 font-body text-sm text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">Ver historial completo →</button></div>}
          </div>
        </section>

        <aside className="min-w-0 space-y-7" aria-label="Resumen de inventario">
          <section>
            <div className="mb-2 flex gap-2" aria-label="Resumen de productos">
              <button type="button" aria-pressed={summaryTab === 'sin-stock'} onClick={() => setSummaryTab('sin-stock')} className={`rounded-lg px-3 py-2 font-body text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${summaryTab === 'sin-stock' ? 'bg-surface-container-high text-on-surface' : 'text-on-surface-variant hover:text-on-surface'}`}>Sin stock</button>
              <button type="button" aria-pressed={summaryTab === 'catalogo'} onClick={() => setSummaryTab('catalogo')} className={`rounded-lg px-3 py-2 font-body text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${summaryTab === 'catalogo' ? 'bg-surface-container-high text-on-surface' : 'text-on-surface-variant hover:text-on-surface'}`}>Catálogo</button>
            </div>
            <div className="rounded-xl border border-white/10 bg-surface-container-high p-5">
              <div className="flex items-center justify-between gap-2 text-sm text-on-surface-variant"><span>{summaryTab === 'sin-stock' ? 'Productos sin stock' : 'Productos del catálogo'}</span>{summaryTab === 'sin-stock' ? <PackageX size={18} aria-hidden="true" /> : <Package size={18} aria-hidden="true" />}</div>
              <p className="mt-2 text-3xl font-bold tabular-nums text-on-surface">{(summaryTab === 'sin-stock' ? totalSinStock : totalItems).toLocaleString('es-AR')}</p>
              <p className="mt-2 font-body text-sm text-on-surface-variant">{summaryTab === 'sin-stock' ? 'Requieren reposición o revisión.' : 'Distribución por categoría.'}</p>
              <dl className="mt-4 space-y-2">
                {summaryRows.map(({ label, value }) => <div key={label} className="flex items-center justify-between gap-3 text-sm"><dt className="text-on-surface-variant">{label}</dt><dd className="font-semibold tabular-nums text-on-surface">{value.toLocaleString('es-AR')}</dd></div>)}
              </dl>
            </div>
          </section>

          <section>
            <div className="mb-3 flex items-end justify-between gap-3">
              <div><h2 className="text-lg font-semibold text-on-surface">Bajo mínimo</h2><p className="font-body text-sm text-on-surface-variant">{stockBajoRows.length} productos requieren atención</p></div>
            </div>
            {!hayStockBajo ? <p className="rounded-xl border border-white/10 p-4 font-body text-sm text-on-surface-variant">No hay alertas de stock bajo.</p> : (
              <div className="divide-y divide-white/10">
                {stockBajoRows.slice(0, 3).map((item) => <div key={item.id} className="flex items-center justify-between gap-3 py-3"><div className="min-w-0"><p className="truncate text-sm font-semibold text-on-surface" title={formatProductName(item.productName)}>{formatProductName(item.productName)}</p><p className="font-body text-xs text-on-surface-variant">{item.detail}</p></div><span className="shrink-0 font-semibold tabular-nums text-tertiary">{item.quantity}</span></div>)}
              </div>
            )}
            {hayStockBajo && <button type="button" onClick={() => setStockBajoOpen(true)} className="mt-3 min-h-10 font-body text-sm text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">Ver {stockBajoRows.length} alertas</button>}
          </section>
        </aside>
      </div>

      <Dialog open={stockBajoOpen} onOpenChange={setStockBajoOpen}>
        <DialogContent className="max-w-2xl">
          <div className="flex items-start justify-between gap-4"><DialogHeader><DialogTitle>Stock bajo</DialogTitle></DialogHeader><button type="button" onClick={() => setStockBajoOpen(false)} aria-label="Cerrar" className="rounded p-1 text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"><X size={18} /></button></div>
          <div className="overflow-hidden rounded-lg border border-outline-variant/20">
            <table className="w-full text-left text-sm"><thead className="bg-surface-container-low font-body text-xs uppercase tracking-wider text-on-surface-variant"><tr><th className="p-3 font-medium">Producto</th><th className="p-3 text-right font-medium">Cantidad</th></tr></thead><tbody>{stockBajoRows.map((item) => <tr key={item.id} className="border-t border-outline-variant/10"><td className="p-3"><p className="font-medium text-on-surface">{formatProductName(item.productName)}</p><p className="mt-0.5 font-body text-xs text-on-surface-variant">{item.detail}</p></td><td className="whitespace-nowrap p-3 text-right font-bold tabular-nums text-error">{item.quantity}</td></tr>)}</tbody></table>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
