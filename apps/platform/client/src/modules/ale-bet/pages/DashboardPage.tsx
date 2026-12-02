import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ArrowDownRight, ArrowLeftRight, ArrowUpRight, type LucideIcon } from 'lucide-react'
import { aleBetApi, type DashboardMovimientoReciente, type DashboardPedidoReciente, type DashboardProductoCritico } from '../lib/api'
import { useAuthStore } from '@/stores/auth-store'
import { can } from '@/lib/permissions'
import { GlassCard } from '@/components/ui/GlassCard'
import { useDashboardOverview, dashboardKeys } from '../queries'
import { useQueryClient } from '@tanstack/react-query'

function formatDashboardDate(dateString: string): string {
  const date = new Date(dateString)
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  const current = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const time = date.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })

  if (current.getTime() === today.getTime()) return `Hoy ${time}`
  if (current.getTime() === yesterday.getTime()) return `Ayer ${time}`

  return `${date.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' })} ${time}`
}

function getEstadoBadgeVariant(estado: string): 'default' | 'success' | 'warning' | 'error' | 'info' {
  switch (estado) {
    case 'PENDIENTE':
    case 'BORRADOR': return 'default'
    case 'APROBADO': return 'warning'
    case 'EN_ARMADO': return 'info'
    case 'PENDIENTE_PARCIAL': return 'info'
    case 'COMPLETADO':
    case 'DESPACHADO': return 'success'
    case 'CANCELADO': return 'error'
    default: return 'default'
  }
}

function getPedidoStatusLabel(pedido: DashboardPedidoReciente): string {
  if (pedido.origen === 'AUTOMATION' && pedido.estado === 'APROBADO') return 'Pendiente de remito'
  if (pedido.estado === 'PENDIENTE_PARCIAL') return 'Entrega parcial'
  if (pedido.estado === 'DESPACHADO') return 'Despachado'
  if (pedido.estado === 'CANCELADO') return 'Cancelado'
  return pedido.estado.replaceAll('_', ' ')
}

function getMovementPresentation(movimiento: DashboardMovimientoReciente): { label: string; Icon: LucideIcon; tone: string } {
  switch (movimiento.tipo) {
    case 'SALIDA_PEDIDO':
      return { label: 'Descuento por pedido', Icon: ArrowUpRight, tone: 'text-error' }
    case 'DEVOLUCION_PEDIDO':
      return { label: 'Devolución', Icon: ArrowDownRight, tone: 'text-success' }
    case 'ENTRADA_MANUAL':
      return { label: 'Ingreso manual', Icon: ArrowDownRight, tone: 'text-success' }
    case 'TRANSFERENCIA_INTERNA':
      return { label: 'Transferencia', Icon: ArrowLeftRight, tone: 'text-secondary' }
    case 'SALDO_APERTURA':
      return { label: 'Saldo de apertura', Icon: ArrowDownRight, tone: 'text-on-surface-variant' }
    default:
      return { label: 'Ajuste de stock', Icon: ArrowLeftRight, tone: movimiento.cantidad < 0 ? 'text-error' : 'text-success' }
  }
}

function formatMovementQuantity(cantidad: number): string {
  const formatted = Math.abs(cantidad).toLocaleString('es-AR')
  return `${cantidad > 0 ? '+' : cantidad < 0 ? '-' : ''}${formatted} uds`
}

function MetricCard({
  label, value, subtitle, valueClassName, onClick,
}: {
  label: string; value: number | string; subtitle: string; valueClassName: string; onClick?: () => void
}) {
  const clickable = typeof onClick === 'function'

  return (
    <GlassCard
      variant={valueClassName.includes('error') ? 'error' : valueClassName.includes('warning') ? 'warning' : 'default'}
      hover={clickable}
      className={clickable ? 'cursor-pointer' : ''}
    >
      <div onClick={onClick} onKeyDown={clickable ? (e) => { if (e.key === 'Enter') onClick?.() } : undefined} role={clickable ? 'button' : undefined} tabIndex={clickable ? 0 : undefined}>
        <p className="font-body text-[10px] uppercase tracking-[0.8px] text-outline">{label}</p>
        <p className={`mt-4 truncate font-bold leading-none ${typeof value === 'number' ? 'text-[48px]' : 'text-[22px]'} ${valueClassName}`} title={typeof value === 'string' ? value : undefined}>
          {value}
        </p>
        <p className="mt-3 max-w-[20ch] font-body text-[11px] text-on-surface-variant">{subtitle}</p>
      </div>
    </GlassCard>
  )
}

function CriticalStockModal({ productos, loading, onClose }: { productos: DashboardProductoCritico[]; loading: boolean; onClose: () => void }) {
  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center overflow-hidden bg-scrim/60 p-3 backdrop-blur-[1px] animate-backdrop-in sm:p-5"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="critical-stock-title"
        className="animate-dialog-in flex max-h-[calc(100vh-1.5rem)] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-outline-variant/30 bg-surface-container shadow-xl sm:max-h-[calc(100vh-2.5rem)]"
      >
        <div className="flex items-start justify-between gap-4 border-b border-outline-variant/30 p-5 sm:p-6">
          <div>
            <p className="font-body text-[10px] font-semibold uppercase tracking-[0.8px] text-error">Atención</p>
            <h2 id="critical-stock-title" className="mt-1 text-xl font-bold text-on-surface">Productos con stock crítico</h2>
            <p className="mt-1 font-body text-sm text-on-surface-variant">Están en o por debajo de su mínimo configurado.</p>
          </div>
          <button
            type="button"
            aria-label="Cerrar productos con stock crítico"
            onClick={onClose}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-outline-variant/50 text-xl text-on-surface-variant transition hover:bg-surface-highest hover:text-on-surface"
          >
            ×
          </button>
        </div>

        <div className="min-h-0 overflow-y-auto overscroll-contain p-5 sm:p-6">
          {loading ? (
            <p className="py-5 text-center font-body text-sm text-on-surface-variant">Cargando productos críticos...</p>
          ) : productos.length === 0 ? (
            <p className="py-5 text-center font-body text-sm text-on-surface-variant">No hay productos con stock crítico.</p>
          ) : (
            <ul className="motion-stagger overflow-hidden rounded-xl border border-outline-variant/30">
              {productos.map((producto) => (
                <li key={producto.id} className="flex items-center justify-between gap-4 border-b border-outline-variant/20 px-4 py-3 last:border-0">
                  <span className="min-w-0 truncate text-sm font-semibold text-on-surface" title={producto.nombre}>{producto.nombre}</span>
                  <span className="shrink-0 font-body text-xs font-semibold text-error">{producto.stockActual.toLocaleString('es-AR')} / {producto.stockMinimo.toLocaleString('es-AR')} uds</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  )
}

function PedidoRow({ pedido, onOpen }: { pedido: DashboardPedidoReciente; onOpen: (pedidoId: string) => void }) {
  const esAutomation = pedido.origen === 'AUTOMATION'
  const estadoDocumental = getPedidoStatusLabel(pedido)
  const variant = esAutomation && pedido.estado === 'APROBADO' ? 'default' : getEstadoBadgeVariant(pedido.estado)
  const symbol = variant === 'success' ? '✓' : variant === 'error' ? '×' : '◷'
  const tone = {
    default: 'text-on-surface-variant',
    success: 'text-[#a9ddb7]',
    warning: 'text-amber-300',
    error: 'text-[#f19591]',
    info: 'text-sky-200',
  }[variant]
  const status = <span className={`inline-flex max-w-full items-center gap-1 rounded-md border border-current px-2 py-1 font-body text-[11px] font-semibold leading-tight ${tone}`}><span className="shrink-0 text-sm leading-none" aria-hidden="true">{symbol}</span><span>{estadoDocumental}</span></span>

  return (
    <div
      className="motion-table-row flex cursor-pointer flex-col gap-3 border-b border-white/10 px-5 py-4 hover:bg-white/5 sm:grid sm:grid-cols-[minmax(0,1fr)_auto_116px] sm:items-center sm:gap-4"
      onClick={() => onOpen(pedido.id)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter') onOpen(pedido.id) }}
    >
      <div className="flex items-start justify-between sm:block">
        <div className="min-w-0">
          <p className="truncate text-[14px] sm:text-[12px] font-semibold text-on-surface">
            {pedido.clienteNombre}
          </p>
          <p className="mt-1 font-body text-[12px] sm:text-[10px] text-outline">{pedido.numero} · {pedido.cantidadItems} items</p>
        </div>
        <div className="sm:hidden shrink-0 ml-2">
          {status}
        </div>
      </div>
      <div className="flex items-center justify-between sm:block">
        <span className="font-body text-[11px] text-outline">{formatDashboardDate(pedido.createdAt)}</span>
      </div>
      <div className="hidden sm:flex justify-end">
        {status}
      </div>
    </div>
  )
}

function MovimientoRow({ movimiento }: { movimiento: DashboardMovimientoReciente }) {
  const { label, Icon, tone } = getMovementPresentation(movimiento)
  const quantityTone = movimiento.cantidad < 0 ? 'text-error' : movimiento.cantidad > 0 ? 'text-success' : 'text-on-surface-variant'

  return (
    <div className="motion-table-row grid grid-cols-[76px_minmax(0,1fr)_minmax(0,1fr)_76px] items-center gap-3 border-b border-white/10 px-5 py-4">
      <span className="font-body text-[10px] text-outline">{formatDashboardDate(movimiento.createdAt)}</span>
      <span className="truncate text-[11px] font-semibold text-on-surface" title={movimiento.productoNombre}>{movimiento.productoNombre}</span>
      <span className="flex min-w-0 items-center gap-1.5 font-body text-[10px] text-on-surface-variant" title={movimiento.referencia ?? label}>
        <Icon className={`h-3.5 w-3.5 shrink-0 ${tone}`} aria-hidden="true" />
        <span className="truncate">{label}</span>
      </span>
      <span className={`text-right font-body text-[10px] font-bold ${quantityTone}`}>{formatMovementQuantity(movimiento.cantidad)}</span>
    </div>
  )
}

export default function DashboardPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const user = useAuthStore((state) => state.user)
  const queryClient = useQueryClient()
  const { data, isLoading, error } = useDashboardOverview()
  const [animatedPedidoId, setAnimatedPedidoId] = useState<string | null>(null)
  const [animatedTone, setAnimatedTone] = useState<'success' | 'danger' | null>(null)
  const [criticalStockOpen, setCriticalStockOpen] = useState(false)
  const [fallbackCriticalProducts, setFallbackCriticalProducts] = useState<DashboardProductoCritico[] | null>(null)
  const [loadingFallbackCriticalProducts, setLoadingFallbackCriticalProducts] = useState(false)

  useEffect(() => {
    const handler = () => queryClient.invalidateQueries({ queryKey: dashboardKeys.all })
    window.addEventListener('alebet:refresh', handler)
    return () => window.removeEventListener('alebet:refresh', handler)
  }, [queryClient])

  useEffect(() => {
    const state = location.state as { flashPedidoId?: string; flashTone?: 'success' | 'danger' } | null
    if (!state?.flashPedidoId || !state.flashTone) return

    setAnimatedPedidoId(state.flashPedidoId)
    setAnimatedTone(state.flashTone)
    const id = window.setTimeout(() => { setAnimatedPedidoId(null); setAnimatedTone(null) }, 600)
    return () => window.clearTimeout(id)
  }, [location.state])

  useEffect(() => {
    if (!criticalStockOpen || data?.productosCriticos !== undefined) return

    let cancelled = false
    setLoadingFallbackCriticalProducts(true)
    void aleBetApi.productos.list()
      .then((productos) => {
        if (cancelled) return
        setFallbackCriticalProducts(productos
          .filter((producto) => producto.stockBajo)
          .map((producto) => ({
            id: producto.id,
            nombre: producto.nombre,
            stockActual: producto.stockTotal,
            stockMinimo: producto.stockMinimo ?? 0,
          })))
      })
      .catch(() => {
        if (!cancelled) setFallbackCriticalProducts([])
      })
      .finally(() => {
        if (!cancelled) setLoadingFallbackCriticalProducts(false)
      })

    return () => { cancelled = true }
  }, [criticalStockOpen, data?.productosCriticos])

  if (isLoading) return <p className="font-body text-sm text-on-surface-variant">Cargando dashboard...</p>
  if (error || !data) return <p className="font-body text-sm text-error">{error instanceof Error ? error.message : 'No se pudo cargar el dashboard'}</p>

  const esArmador = user?.apps?.['ale-bet']?.rol === 'armador'
  const canReadPedidos = can(user, 'ale-bet', 'pedidos.read')
  const canReadStock = can(user, 'ale-bet', 'stock.read')
  const pedidosRecientes = esArmador
    ? data.pedidosRecientes.filter((pedido) => pedido.estado === 'APROBADO' || pedido.estado === 'EN_ARMADO' || pedido.estado === 'PREPARADO')
    : data.pedidosRecientes
  // Durante un recambio de versión, el cliente puede actualizarse antes que
  // el endpoint. Mantener la vista operativa hasta que el servidor entregue
  // la nueva proyección de trazabilidad.
  const movimientosRecientes = data.movimientosRecientes ?? []
  const productosCriticos = data.productosCriticos ?? fallbackCriticalProducts ?? []
  const ultimoPedido = pedidosRecientes[0]

  return (
    <div className="space-y-6 text-on-surface">
      <div className="space-y-1">
        <h1 className="text-[28px] font-bold tracking-tight text-on-surface">Dashboard</h1>
        <p className="font-body text-[13px] text-on-surface-variant">Vista operativa consolidada</p>
      </div>

      <div className={`motion-stagger grid gap-4 md:grid-cols-2 ${esArmador ? 'xl:grid-cols-4' : ''}`}>
        {esArmador ? (
          <>
            <MetricCard label="PENDIENTES DE TOMAR" value={data.pendientesTomar} subtitle="Pedidos Aprobados" valueClassName="text-warning" onClick={() => navigate('/ale-bet/pedidos', { state: { estadoFilter: 'APROBADO' } })} />
            <MetricCard label="EN ARMADO" value={data.enArmado} subtitle="Tus pedidos asignados" valueClassName="text-info" onClick={() => navigate('/ale-bet/pedidos', { state: { estadoFilter: 'EN_ARMADO' } })} />
            <MetricCard label="ESPERANDO PRODUCCIÓN" value={data.esperandoProduccion} subtitle="Pedidos pausados por faltantes" valueClassName="text-[rgb(160,104,105)]" onClick={() => navigate('/ale-bet/pedidos', { state: { estadoFilter: 'EN_ARMADO' } })} />
            <MetricCard label="PREPARADOS" value={data.preparados} subtitle="Listos para despacho/remito" valueClassName="text-success" onClick={() => navigate('/ale-bet/pedidos', { state: { estadoFilter: 'PREPARADO' } })} />
          </>
        ) : (
          <>
            <MetricCard label="Stock crítico" value={data.stockCritico} subtitle="Productos por debajo del mínimo" valueClassName="text-error" onClick={() => setCriticalStockOpen(true)} />
            <MetricCard label="Último pedido" value={ultimoPedido?.clienteNombre ?? 'Sin pedidos'} subtitle="Cliente del pedido más reciente" valueClassName="text-on-surface" onClick={ultimoPedido && canReadPedidos ? () => navigate('/ale-bet/pedidos', { state: { openPedidoId: ultimoPedido.id } }) : undefined} />
          </>
        )}
      </div>

      <section className="grid gap-6 lg:grid-cols-2 lg:gap-5">
        <div className="min-w-0 space-y-5">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-[24px] font-bold tracking-tight text-on-surface">Pedidos recientes</h2>
            {canReadPedidos && (
              <button type="button" onClick={() => navigate('/ale-bet/pedidos')} className="shrink-0 font-body text-[12px] font-medium text-on-surface-variant transition hover:text-on-surface">
                Ver todos →
              </button>
            )}
          </div>

          <div className="overflow-hidden rounded-xl bg-surface-container-high">
            <div className="hidden sm:grid grid-cols-[minmax(0,1fr)_auto_116px] gap-4 border-b border-white/10 px-5 py-3 font-body text-[10px] uppercase tracking-[0.8px] text-outline">
              <div>Cliente</div>
              <div>Fecha</div>
              <div className="text-right">Estado</div>
            </div>

            <div className="motion-stagger">
            {pedidosRecientes.map((pedido) => (
              <div key={pedido.id} className={animatedPedidoId === pedido.id ? (animatedTone === 'danger' ? 'alebet-flash-danger' : 'alebet-flash-success') : ''}>
                <PedidoRow pedido={pedido} onOpen={(id) => navigate('/ale-bet/pedidos', { state: { openPedidoId: id } })} />
              </div>
            ))}
            </div>

            {pedidosRecientes.length === 0 && (
              <p className="px-4 py-8 text-center font-body text-[13px] text-on-surface-variant">No hay pedidos recientes.</p>
            )}
          </div>
        </div>

        <div className="min-w-0 space-y-5">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-[24px] font-bold tracking-tight text-on-surface">Últimos movimientos</h2>
            {canReadStock && (
              <button type="button" onClick={() => navigate('/ale-bet/stock')} className="shrink-0 font-body text-[12px] font-medium text-on-surface-variant transition hover:text-on-surface">
                Ver stock →
              </button>
            )}
          </div>

          <div className="overflow-hidden rounded-xl bg-surface-container-high">
            <div className="grid grid-cols-[76px_minmax(0,1fr)_minmax(0,1fr)_76px] gap-3 border-b border-white/10 px-5 py-3 font-body text-[10px] uppercase tracking-[0.8px] text-outline">
              <div>Fecha</div>
              <div>Producto</div>
              <div>Tipo de ajuste</div>
              <div className="text-right">Cantidad</div>
            </div>

            <div className="motion-stagger">
              {movimientosRecientes.map((movimiento) => <MovimientoRow key={movimiento.id} movimiento={movimiento} />)}
            </div>

            {movimientosRecientes.length === 0 && (
              <p className="px-4 py-8 text-center font-body text-[13px] text-on-surface-variant">No hay movimientos de stock recientes.</p>
            )}
          </div>
        </div>
      </section>

      {criticalStockOpen && <CriticalStockModal productos={productosCriticos} loading={loadingFallbackCriticalProducts} onClose={() => setCriticalStockOpen(false)} />}
    </div>
  )
}
