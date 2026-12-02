import { useState } from 'react'
import { type HistorialPedido } from '../lib/api'
import { useAuthStore } from '@/stores/auth-store'
import { useClientes, useHistorial } from '../queries'
import { toast } from '@/lib/toast'
import { DatePicker } from '@/components/ui/DatePicker'
import { can } from '@/lib/permissions'

function getEstadoBadge(estado: string) {
  const map: Record<string, string> = {
    BORRADOR: 'bg-surface-highest text-on-surface-variant',
    APROBADO: 'bg-warning/20 text-warning',
    PENDIENTE_PRODUCCION: 'bg-warning/20 text-warning',
    PENDIENTE_PARCIAL: 'bg-warning/20 text-warning',
    EN_ARMADO: 'bg-primary-container/20 text-primary-container',
    PREPARADO: 'bg-primary-container/20 text-primary-container',
    DESPACHADO: 'border border-[#AFC8BA] bg-[#E7EFEA] text-[#3F6F5A]',
    CANCELADO: 'bg-error/20 text-error',
  }
  return map[estado] ?? 'bg-surface-highest text-on-surface-variant'
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat('es-AR', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(value))
}

function PedidoDetalleModal({ pedido, onClose }: { pedido: HistorialPedido; onClose: () => void }) {
  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center overflow-hidden bg-scrim/60 p-3 backdrop-blur-[1px] sm:p-5"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="pedido-detalle-title"
        className="flex max-h-[calc(100vh-1.5rem)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-outline-variant/30 bg-surface-container shadow-xl sm:max-h-[calc(100vh-2.5rem)]"
      >
        <div className="min-h-0 overflow-y-auto overscroll-contain p-5 sm:p-6">
          <div className="flex items-start justify-between gap-4 border-b border-outline-variant/30 pb-5">
            <div>
              <p className="font-body text-[10px] font-semibold uppercase tracking-[0.8px] text-primary">Pedido</p>
              <h2 id="pedido-detalle-title" className="mt-1 text-xl font-bold text-on-surface">{pedido.numero}</h2>
              <p className="mt-1 font-body text-sm text-on-surface-variant">{pedido.clienteNombre}</p>
            </div>
            <button
              type="button"
              aria-label="Cerrar detalle del pedido"
              onClick={onClose}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-outline-variant/50 text-xl text-on-surface-variant transition hover:bg-surface-highest hover:text-on-surface"
            >
              ×
            </button>
          </div>

          <dl className="grid grid-cols-1 gap-x-6 gap-y-5 py-5 sm:grid-cols-3">
            <div>
              <dt className="font-body text-[10px] font-medium uppercase tracking-[0.8px] text-outline">Fecha</dt>
              <dd className="mt-1 font-body text-sm font-semibold text-on-surface">{formatDateTime(pedido.createdAt)}</dd>
            </div>
            <div>
              <dt className="font-body text-[10px] font-medium uppercase tracking-[0.8px] text-outline">Usuario</dt>
              <dd className="mt-1 font-body text-sm font-semibold text-on-surface">{pedido.usuarioNombre}</dd>
            </div>
            <div>
              <dt className="font-body text-[10px] font-medium uppercase tracking-[0.8px] text-outline">Estado actual</dt>
              <dd className="mt-1">
                <span className={`inline-flex rounded-full px-2 py-0.5 font-body text-[11px] font-semibold ${getEstadoBadge(pedido.estado)}`}>
                  {pedido.estado.replaceAll('_', ' ')}
                </span>
              </dd>
            </div>
          </dl>

          <div className="border-t border-outline-variant/30 pt-5">
            <h3 className="text-base font-bold text-on-surface">Productos del pedido</h3>
            <div className="mt-3 overflow-hidden rounded-xl border border-outline-variant/30">
              <table className="w-full text-left font-body text-sm">
                <thead className="bg-surface-container-high">
                  <tr className="text-[10px] uppercase tracking-[0.8px] text-outline">
                    <th className="px-4 py-3 font-medium">Producto</th>
                    <th className="px-4 py-3 text-right font-medium">Cantidad</th>
                  </tr>
                </thead>
                <tbody>
                  {pedido.items.map((item) => (
                    <tr key={`${pedido.id}-${item.productoNombre}`} className="border-t border-outline-variant/20 last:border-0">
                      <td className="px-4 py-3 font-medium text-on-surface">{item.productoNombre}</td>
                      <td className="px-4 py-3 text-right font-semibold text-on-surface">{item.cantidad}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}

export default function HistorialPage() {
  const user = useAuthStore((state) => state.user)
  const rol = user?.apps?.['ale-bet']?.rol ?? null
  const canExport = can(user, 'ale-bet', 'historial.export')
  const [desde, setDesde] = useState('')
  const [hasta, setHasta] = useState('')
  const [clienteId, setClienteId] = useState('')
  const [selectedPedido, setSelectedPedido] = useState<HistorialPedido | null>(null)
  const [exporting, setExporting] = useState(false)

  const vendedorId = rol === 'vendedor' ? (user?.sub ?? '') : ''
  const filters = { desde, hasta, clienteId, vendedorId: vendedorId || undefined }
  const { data: pedidos = [], isLoading, error } = useHistorial(filters)
  const { data: clientes = [] } = useClientes()

  async function handleExport() {
    setExporting(true)
    try {
      const { aleBetApi } = await import('../lib/api')
      const blob = await aleBetApi.historial.exportDownload(filters)
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = 'historial-pedidos.xlsx'
      a.click()
      window.URL.revokeObjectURL(url)
    } catch {
      toast.error('Error al exportar')
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-[28px] font-bold tracking-tight text-on-surface">Historial</h1>
          <p className="font-body text-[13px] text-on-surface-variant">Historial de pedidos</p>
        </div>
        {canExport && (
          <button onClick={handleExport} disabled={exporting} className="rounded-full border border-primary px-4 py-2 font-body text-[12px] font-semibold text-primary transition hover:bg-primary/20 disabled:opacity-50">
            {exporting ? 'Exportando...' : 'Exportar Excel'}
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-4">
        <div>
          <label className="mb-1 block font-body text-[10px] uppercase tracking-[0.8px] text-outline">Desde</label>
          <DatePicker value={desde} onChange={setDesde} className="input-field min-w-[140px]" placeholder="Desde" />
        </div>
        <div>
          <label className="mb-1 block font-body text-[10px] uppercase tracking-[0.8px] text-outline">Hasta</label>
          <DatePicker value={hasta} onChange={setHasta} className="input-field min-w-[140px]" placeholder="Hasta" />
        </div>
        <div>
          <label className="mb-1 block font-body text-[10px] uppercase tracking-[0.8px] text-outline">Cliente</label>
          <select value={clienteId} onChange={(event) => setClienteId(event.target.value)} className="input-field">
            <option value="">Todos los clientes</option>
            {clientes.map((cliente) => (
              <option key={cliente.id} value={cliente.id}>{cliente.nombre}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl bg-surface-container-high">
        {isLoading ? (
          <p className="px-5 py-8 text-center font-body text-[13px] text-on-surface-variant">Cargando historial...</p>
        ) : error ? (
          <p className="px-5 py-8 text-center font-body text-[13px] text-error">{error instanceof Error ? error.message : 'Error al cargar el historial'}</p>
        ) : pedidos.length === 0 ? (
          <p className="px-5 py-8 text-center font-body text-[13px] text-on-surface-variant">No se encontraron pedidos.</p>
        ) : (
          <table className="w-full text-left font-body text-[12px]">
            <thead>
              <tr className="border-b border-white/10 text-[10px] uppercase tracking-[0.8px] text-outline">
                <th className="px-5 py-3 font-medium">Cliente</th>
                <th className="px-5 py-3 font-medium">Número</th>
                <th className="px-5 py-3 font-medium">Fecha</th>
                <th className="px-5 py-3 font-medium">Usuario</th>
                <th className="px-5 py-3 font-medium">Estado actual</th>
              </tr>
            </thead>
            <tbody>
              {pedidos.map((pedido) => (
                <tr
                  key={pedido.id}
                  tabIndex={0}
                  onClick={() => setSelectedPedido(pedido)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      setSelectedPedido(pedido)
                    }
                  }}
                  className="cursor-pointer border-b border-white/10 outline-none transition hover:bg-surface-highest/60 focus-visible:bg-surface-highest/60 last:border-0"
                >
                  <td className="px-5 py-4 text-[14px] font-bold text-on-surface">{pedido.clienteNombre}</td>
                  <td className="px-5 py-4 text-[12px] text-on-surface-variant">{pedido.numero}</td>
                  <td className="whitespace-nowrap px-5 py-4 text-[12px] text-on-surface-variant">{formatDateTime(pedido.createdAt)}</td>
                  <td className="px-5 py-4 text-[13px] font-medium text-on-surface">{pedido.usuarioNombre}</td>
                  <td className="px-5 py-4">
                    <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 font-semibold text-[11px] ${getEstadoBadge(pedido.estado)}`}>
                      {pedido.estado.replaceAll('_', ' ')}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {selectedPedido && <PedidoDetalleModal pedido={selectedPedido} onClose={() => setSelectedPedido(null)} />}
    </div>
  )
}
