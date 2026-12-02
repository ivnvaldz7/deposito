import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Copy, LoaderCircle, X } from 'lucide-react'
import { type LoteHistorial, type MovimientoStock, type Producto } from '../lib/api'
import { useArchiveLote, useLotesHistorial } from '../queries/use-productos'
import { useAuthStore } from '@/stores/auth-store'
import { can } from '@/lib/permissions'
import { matchesApproximateSearch } from '@/lib/approximate-search'

interface HistorialLotesModalProps {
  productos: Producto[]
  onClose: () => void
}

type LotDisplayState = 'CON_STOCK' | 'AGOTADO' | 'ARCHIVADO'

function lotDisplayState(lote: { activo: boolean; stockTotal: number }): LotDisplayState {
  if (!lote.activo) return 'ARCHIVADO'
  return lote.stockTotal > 0 ? 'CON_STOCK' : 'AGOTADO'
}

function LotStatusBadge({ lote }: { lote: { activo: boolean; stockTotal: number } }) {
  const state = lotDisplayState(lote)
  const label = state === 'CON_STOCK' ? 'Con stock' : state === 'AGOTADO' ? 'Agotado' : 'Archivado'
  const color = state === 'CON_STOCK' ? 'bg-green-500/15 text-green-400' : state === 'AGOTADO' ? 'bg-orange-500/15 text-orange-400' : 'bg-surface-container text-on-surface-variant'
  return <span className={`rounded-full px-2 py-1 font-body text-[11px] font-semibold ${color}`}>{label}</span>
}

function shortLocation(location: MovimientoStock['origenUbicacion']): string {
  if (!location) return '-'
  if (location.codigo === 'DEPOSITO') return 'DEP'
  if (location.codigo === 'ACONDICIONADO') return 'ACOND'
  return location.nombre
}

function formatLocation(movimiento: MovimientoStock): string {
  if (movimiento.tipo === 'TRANSFERENCIA_INTERNA' && movimiento.origenUbicacion && movimiento.destinoUbicacion) {
    return `${shortLocation(movimiento.origenUbicacion)} → ${shortLocation(movimiento.destinoUbicacion)}`
  }
  return shortLocation(movimiento.origenUbicacion ?? movimiento.destinoUbicacion)
}

function formatMovementType(tipo: MovimientoStock['tipo']): string {
  if (tipo === 'SALIDA_PEDIDO') return 'PEDIDO'
  if (tipo === 'DEVOLUCION_PEDIDO') return 'DEVOLUCIÓN'
  if (tipo === 'TRANSFERENCIA_INTERNA') return 'INTERNO'
  if (tipo === 'ENTRADA_MANUAL') return 'INGRESO'
  if (tipo === 'SALDO_APERTURA') return 'SALDO INICIAL'
  return 'AJUSTE'
}

function formatMotive(movimiento: MovimientoStock): string {
  const motive = movimiento.motivoVisible ?? movimiento.motivo
  if (movimiento.tipo === 'DEVOLUCION_PEDIDO') return motive ?? 'Devolución de pedido registrada'
  if (motive && movimiento.tipo === 'SALIDA_PEDIDO') {
    return /^Separado para (.+?) · Pedido\b/.exec(motive)?.[1] ?? motive
  }
  if (motive) return motive
  if (movimiento.tipo === 'TRANSFERENCIA_INTERNA') return 'Traslado de stock'
  if (movimiento.tipo === 'SALDO_APERTURA') return 'Saldo inicial'
  if (movimiento.tipo === 'AJUSTE') return movimiento.cantidad < 0 ? 'Descuento local' : 'Ingreso'
  return '-'
}

const dateFormatter = new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: 'numeric', month: 'numeric', year: '2-digit' })
const timeFormatter = new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hour12: false })
const fullDateFormatter = new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: 'numeric', month: 'numeric', year: 'numeric' })
const numberFormatter = new Intl.NumberFormat('es-AR')

function formatQuantity(quantity: number): string {
  const sign = quantity > 0 ? '+' : quantity < 0 ? '−' : ''
  return `${sign}${numberFormatter.format(Math.abs(quantity))}`
}

function movementCopyText(movements: MovimientoStock[]): string {
  return [
    'FECHA\tTIPO\tCANTIDAD\tSALDO',
    ...movements.map((movement) => {
      const date = new Date(movement.createdAt)
      return [
        `${fullDateFormatter.format(date)} ${timeFormatter.format(date)}`,
        formatMovementType(movement.tipo),
        formatQuantity(movement.cantidad),
        movement.saldoPosterior == null ? '-' : numberFormatter.format(movement.saldoPosterior),
      ].join('\t')
    }),
  ].join('\n')
}

function MovementCopyDialog({ lote, onClose }: { lote: LoteHistorial; onClose: () => void }) {
  const textAreaRef = useRef<HTMLTextAreaElement>(null)
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState<string | null>(null)
  const text = movementCopyText(lote.movimientos)

  async function handleCopy(): Promise<void> {
    setCopyError(null)
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard API no disponible')
      await navigator.clipboard.writeText(text)
      setCopied(true)
    } catch {
      textAreaRef.current?.select()
      setCopied(false)
      setCopyError('No se pudo copiar automáticamente. El texto quedó seleccionado para copiarlo manualmente.')
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="lote-copy-title" className="w-full max-w-2xl rounded-xl border border-white/10 bg-surface-container-low p-4 shadow-2xl" onClick={(event) => event.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 id="lote-copy-title" className="font-body text-[15px] font-semibold text-on-surface">Copiar movimientos {lote.numero}</h3>
          <button type="button" aria-label="Cerrar datos para copiar" onClick={onClose} className="rounded-lg p-2 text-on-surface-variant hover:bg-white/5"><X className="h-4 w-4" /></button>
        </div>
        <p className="mb-2 font-body text-[12px] text-on-surface-variant">Columnas: fecha, tipo, cantidad y saldo posterior.</p>
        <textarea
          ref={textAreaRef}
          aria-label="Datos de movimientos"
          readOnly
          value={text}
          onFocus={(event) => event.currentTarget.select()}
          className="h-48 w-full rounded-lg border border-white/10 bg-surface-container-high p-3 font-mono text-xs text-on-surface focus:border-primary focus:outline-none"
        />
        {copyError && <p role="alert" className="mt-2 font-body text-xs text-error">{copyError}</p>}
        <div className="mt-3 flex items-center justify-end gap-2">
          {copied && <span role="status" className="font-body text-xs text-green-400">Copiado</span>}
          <button type="button" onClick={() => void handleCopy()} className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 font-body text-xs font-semibold text-on-primary">
            <Copy className="h-4 w-4" /> Copiar al portapapeles
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

export function HistorialLotesModal({ productos, onClose }: HistorialLotesModalProps) {
  const user = useAuthStore((s) => s.user)
  const [selectedProductoId, setSelectedProductoId] = useState<string>('')
  const [estadoFilter, setEstadoFilter] = useState<'TODOS' | LotDisplayState>('TODOS')
  const [searchTerm, setSearchTerm] = useState('')
  const [confirmArchiveId, setConfirmArchiveId] = useState<string | null>(null)
  const [archiveError, setArchiveError] = useState<string | null>(null)
  const [copyLote, setCopyLote] = useState<LoteHistorial | null>(null)
  const archiveLote = useArchiveLote()
  const canArchive = can(user, 'ale-bet', 'stock.lots.adjust')

  const lotSearchTerm = searchTerm.trim()
  const { data: lotes, isLoading, isFetching, error } = useLotesHistorial(
    selectedProductoId,
    !!selectedProductoId || lotSearchTerm.length >= 2,
    selectedProductoId ? '' : lotSearchTerm,
  )

  const filteredLotes = (lotes || []).filter((l) => {
    if (estadoFilter !== 'TODOS' && lotDisplayState(l) !== estadoFilter) return false
    if (searchTerm && !matchesApproximateSearch(l.numero, searchTerm)) return false
    return true
  })

  async function handleArchive(productoId: string, loteId: string): Promise<void> {
    setArchiveError(null)
    try {
      await archiveLote.mutateAsync({ productoId, loteId, idempotencyKey: crypto.randomUUID() })
      setConfirmArchiveId(null)
    } catch (error) {
      setArchiveError(error instanceof Error ? error.message : 'No se pudo archivar el lote')
    }
  }
  // La animación de la ruta aplica transform; el portal mantiene el modal centrado en la ventana.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="historial-lotes-title" className="flex h-[90vh] w-[96vw] max-w-6xl flex-col rounded-xl border border-white/10 bg-surface-container-low" onClick={(e) => e.stopPropagation()}>
        <h2 id="historial-lotes-title" className="sr-only">Historial de lotes</h2>
        <div className="flex flex-wrap items-end gap-3 border-b border-white/10 p-4">
          <div className="min-w-[220px] flex-[2]">
            <label htmlFor="historial-lotes-producto" className="mb-1 block font-body text-[11px] font-medium uppercase tracking-wide text-on-surface-variant">
              Producto
            </label>
            <select
              id="historial-lotes-producto"
              value={selectedProductoId}
              onChange={(e) => {
                setSelectedProductoId(e.target.value)
                setConfirmArchiveId(null)
                setArchiveError(null)
              }}
              className="w-full rounded-lg border border-white/10 bg-surface-container-high px-3 py-2 font-body text-[13px] text-on-surface focus:border-primary focus:outline-none"
            >
              <option value="">Seleccione un producto...</option>
              {productos.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nombre}
                </option>
              ))}
            </select>
          </div>

          <div className="min-w-[120px] flex-1">
            <label htmlFor="historial-lotes-estado" className="mb-1 block font-body text-[11px] font-medium uppercase tracking-wide text-on-surface-variant">
              Estado
            </label>
            <select
              id="historial-lotes-estado"
              value={estadoFilter}
              onChange={(e) => {
                const value = e.target.value
                if (value === 'TODOS' || value === 'CON_STOCK' || value === 'AGOTADO' || value === 'ARCHIVADO') setEstadoFilter(value)
              }}
              className="w-full rounded-lg border border-white/10 bg-surface-container-high px-3 py-2 font-body text-[13px] text-on-surface focus:border-primary focus:outline-none"
            >
              <option value="TODOS">Todos</option>
              <option value="CON_STOCK">Con stock</option>
              <option value="AGOTADO">Agotados</option>
              {can(user, 'ale-bet', 'stock.read.archived') && (
                <option value="ARCHIVADO">Archivados</option>
              )}
            </select>
          </div>

          <div className="min-w-[170px] flex-1">
            <label htmlFor="historial-lotes-buscar" className="mb-1 block font-body text-[11px] font-medium uppercase tracking-wide text-on-surface-variant">
              Buscar lote
            </label>
            <input
              id="historial-lotes-buscar"
              type="text"
              placeholder="Ej: LOTE-123..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full rounded-lg border border-white/10 bg-surface-container-high px-3 py-2 font-body text-[13px] text-on-surface focus:border-primary focus:outline-none"
            />
          </div>
          <button type="button" aria-label="Cerrar historial de lotes" onClick={onClose} className="ml-auto flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-on-surface-variant transition hover:bg-white/5 hover:text-on-surface">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {isFetching && !isLoading && (
            <p role="status" aria-live="polite" className="mb-3 flex items-center gap-2 font-body text-[12px] text-on-surface-variant">
              <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" />
              Actualizando historial...
            </p>
          )}
          {!selectedProductoId && searchTerm.trim().length < 2 ? (
            <div className="flex h-full items-center justify-center text-center font-body text-[13px] text-on-surface-variant">
              {searchTerm.trim().length === 0 ? 'Seleccione un producto o busque un lote en todos los productos.' : 'Ingrese al menos 2 caracteres para buscar el lote en todos los productos.'}
            </div>
          ) : isLoading || (isFetching && !lotes) ? (
            <div aria-busy="true" className="space-y-4">
              <p role="status" aria-live="polite" className="flex items-center justify-center gap-2 py-3 font-body text-[13px] text-on-surface-variant">
                <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" />
                Cargando historial...
              </p>
              <div aria-hidden="true" className="space-y-4">
                {[0, 1, 2].map((item) => (
                  <div key={item} className="space-y-3 rounded-xl border border-white/10 bg-surface-container-high p-4">
                    <div className="flex items-center gap-3">
                      <div className="loading-shimmer h-4 w-20 rounded" />
                      <div className="loading-shimmer h-4 w-24 rounded-full" />
                      <div className="loading-shimmer ml-auto h-4 w-36 rounded" />
                    </div>
                    <div className="loading-shimmer h-8 w-full rounded" />
                    <div className="loading-shimmer h-8 w-full rounded" />
                  </div>
                ))}
              </div>
            </div>
          ) : error ? (
            <div className="flex h-full items-center justify-center text-center font-body text-[13px] text-error">
              Error al cargar el historial
            </div>
          ) : filteredLotes.length === 0 ? (
            <div className="flex h-full items-center justify-center text-center font-body text-[13px] text-on-surface-variant">
              No se encontraron lotes.
            </div>
          ) : (
            <div className="space-y-4">
              {filteredLotes.map((lote) => (
                <div key={lote.id} className="animate-reveal rounded-xl border border-white/10 bg-surface-container-high overflow-hidden">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-white/10 bg-surface-container-highest/20 px-4 py-3">
                    <h3 className="text-[16px] font-semibold text-primary">{lote.numero}</h3>
                    <LotStatusBadge lote={lote} />
                    {!selectedProductoId && lote.productoNombre && (
                      <span className="font-body text-[12px] text-on-surface-variant">Producto <strong className="font-medium text-on-surface">{lote.productoNombre}</strong></span>
                    )}
                    <span className="font-body text-[12px] text-on-surface-variant">
                      Vence <strong className="font-medium text-on-surface">{lote.fechaVencimiento ? fullDateFormatter.format(new Date(lote.fechaVencimiento)) : 'Sin fecha'}</strong>
                    </span>
                    {lote.activo && lote.stockTotal > 0 && (
                      <div className="ml-auto grid grid-flow-col auto-cols-max items-center gap-x-3 whitespace-nowrap text-right font-body text-[11px] text-on-surface-variant tabular-nums">
                        <span className="inline-flex items-center justify-end gap-1">TOTAL <strong className="text-on-surface">{numberFormatter.format(lote.stockTotal)}</strong>
                          <button type="button" aria-label={`Copiar movimientos de ${lote.numero}`} title="Ver y copiar movimientos" onClick={() => setCopyLote(lote)} className="rounded-md p-1 text-on-surface-variant transition hover:bg-white/5 hover:text-primary"><Copy className="h-3.5 w-3.5" /></button>
                        </span>
                        <span className="inline-flex items-center justify-end gap-1">DEP <strong className="text-on-surface">{numberFormatter.format(lote.stockDeposito)}</strong></span>
                        <span className="inline-flex items-center justify-end gap-1">ACOND <strong className="text-on-surface">{numberFormatter.format(lote.stockAcondicionado)}</strong></span>
                      </div>
                    )}
                    {canArchive && lote.activo && lote.stockTotal === 0 && (
                      <button type="button" aria-label={`Archivar lote ${lote.numero}`} onClick={() => { setConfirmArchiveId(lote.id); setArchiveError(null) }} className="ml-auto rounded-lg border border-white/10 px-3 py-1.5 font-body text-[11px] font-semibold text-on-surface-variant transition hover:bg-white/5 hover:text-on-surface">
                        Archivar
                      </button>
                    )}
                  </div>

                  {!lote.activo && lote.archivadoAt && (
                    <p className="border-b border-white/10 px-4 py-2 font-body text-[11px] text-on-surface-variant">
                      Archivado el {fullDateFormatter.format(new Date(lote.archivadoAt))} a las {timeFormatter.format(new Date(lote.archivadoAt))} por {lote.archivadoPor ?? 'Usuario no identificado'}
                    </p>
                  )}
                  {confirmArchiveId === lote.id && (
                    <div className="border-b border-white/10 px-4 py-3 font-body text-[12px] text-on-surface">
                      <p>¿Archivar {lote.numero}? Sus movimientos quedarán disponibles en el historial.</p>
                      {archiveError && <p role="alert" className="mt-2 text-error">{archiveError}</p>}
                      <div className="mt-3 flex gap-2">
                        <button type="button" onClick={() => { setConfirmArchiveId(null); setArchiveError(null) }} disabled={archiveLote.isPending} className="rounded-lg border border-white/10 px-3 py-1.5 text-on-surface-variant disabled:opacity-50">Cancelar</button>
                        <button type="button" onClick={() => void handleArchive(lote.productoId ?? selectedProductoId, lote.id)} disabled={archiveLote.isPending} className="rounded-lg bg-primary px-3 py-1.5 font-semibold text-on-primary disabled:opacity-50">{archiveLote.isPending ? 'Archivando...' : 'Confirmar archivo'}</button>
                      </div>
                    </div>
                  )}

                  <div className="overflow-x-auto px-4 pb-2">
                    {lote.movimientos && lote.movimientos.length > 0 ? (
                      <table aria-label={`Movimientos del lote ${lote.numero}`} className="w-full min-w-[600px] table-fixed text-left font-body text-[11px]">
                        <colgroup>
                          <col style={{ width: '12%' }} /><col style={{ width: '12%' }} /><col style={{ width: '24%' }} />
                          <col style={{ width: '12%' }} /><col style={{ width: '18%' }} /><col style={{ width: '10%' }} /><col style={{ width: '12%' }} />
                        </colgroup>
                        <thead>
                          <tr className="border-b border-white/10 text-[10px] font-medium uppercase tracking-wide text-on-surface-variant">
                            <th className="py-2 pr-2">Fecha</th>
                            <th className="px-2 py-2">Tipo</th>
                            <th className="px-2 py-2">Motivo</th>
                            <th className="px-2 py-2">Usuario</th>
                            <th className="px-2 py-2">Ubicación</th>
                            <th className="px-2 py-2 text-right">Cantidad</th>
                            <th className="py-2 pl-2 text-right">Saldo luego</th>
                          </tr>
                        </thead>
                        <tbody>
                          {lote.movimientos.map((m) => {
                            const movementDate = new Date(m.createdAt)
                            const motive = formatMotive(m)
                            const location = formatLocation(m)
                            const userName = m.usuarioNombre ?? 'Usuario no identificado'
                            return (
                              <tr key={m.id} className="border-b border-white/10 last:border-0">
                                <td className="py-2 pr-2 text-on-surface">
                                  <span className="block whitespace-nowrap">{dateFormatter.format(movementDate)}</span>
                                  <span className="block text-[10px] text-on-surface-variant">{timeFormatter.format(movementDate)}</span>
                                </td>
                                <td className="overflow-hidden px-2 py-2 font-semibold text-sky-300">{formatMovementType(m.tipo)}</td>
                                <td className="px-2 py-2 text-on-surface">
                                  <span className={m.tipo === 'DEVOLUCION_PEDIDO' ? 'block' : 'block truncate'} title={motive}>{motive}</span>
                                </td>
                                <td className="overflow-hidden px-2 py-2 text-on-surface-variant"><span className="block truncate" title={userName}>{userName}</span></td>
                                <td className="overflow-hidden px-2 py-2 text-on-surface-variant"><span className="block truncate" title={location}>{location}</span></td>
                                <td className={`px-2 py-2 text-right font-semibold tabular-nums ${m.cantidad > 0 ? 'text-green-400' : m.cantidad < 0 ? 'text-red-400' : 'text-on-surface'}`}>
                                  {formatQuantity(m.cantidad)}
                                </td>
                                <td className="py-2 pl-2 text-right font-semibold tabular-nums text-on-surface">{m.saldoPosterior == null ? '-' : numberFormatter.format(m.saldoPosterior)}</td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    ) : (
                      <p className="font-body text-[12px] text-on-surface-variant">No hay movimientos registrados.</p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        {copyLote && <MovementCopyDialog lote={copyLote} onClose={() => setCopyLote(null)} />}
      </div>
    </div>,
    document.body
  )
}
