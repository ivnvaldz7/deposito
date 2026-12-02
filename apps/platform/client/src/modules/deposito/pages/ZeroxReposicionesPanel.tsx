import { useRef, useState, type FormEvent } from 'react'
import { Plus, X } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../components/ui/Dialog'
import { ApiError } from '../lib/api'
import { toast } from '../lib/toast'
import { useZeroxSaldos } from '../queries/use-zerox'
import { completePendingZeroxOperation, hasPendingZeroxOperation, pendingZeroxOperation, restoreFirstPendingZeroxOperation, restorePendingZeroxOperation } from '../queries/pending-zerox-operation'
import {
  useCancelarReposicionZerox,
  useCrearReposicionZerox,
  useDespacharReposicionZerox,
  useRecibirReposicionZerox,
  useReposicionesZerox,
  type EventoReposicionInput,
  type FiltroReposicionZerox,
  type ItemReposicionZerox,
  type NuevaReposicionZerox,
  type PedidoReposicionZerox,
} from '../queries/use-zerox-reposiciones'

const numero = new Intl.NumberFormat('es-AR')
const boton = 'rounded-lg border border-outline-variant/40 px-3 py-2 text-sm text-on-surface hover:bg-surface-container-high disabled:opacity-50'
const primario = 'rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-on-primary disabled:opacity-50'

function hoyLocal(): string {
  const hoy = new Date()
  return `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`
}

function fecha(value: string): string {
  return new Date(value).toLocaleDateString('es-AR', { timeZone: 'UTC' })
}

function esCantidad(value: string): boolean {
  return Number.isSafeInteger(Number(value)) && Number(value) > 0 && Number(value) <= 2147483647
}

function errorDefinitivo(error: unknown): boolean {
  return (error instanceof ApiError && error.status >= 400 && error.status < 500)
    || (error instanceof Error && error.message.startsWith('No se pudo conservar la operación.'))
}

function ReintentoAviso() {
  return <p role="alert" className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm text-warning">El resultado no se confirmó. Reintentá con los mismos datos para evitar duplicar el movimiento.</p>
}

type Linea = { productoId: string; nombre: string; cantidad: number }

function NuevaReposicionModal({ open, onClose, onSaved, onUncertain, actorId }: { open: boolean; onClose: () => void; onSaved: () => void; onUncertain: (value: boolean) => void; actorId: string }) {
  const recuperada = restoreFirstPendingZeroxOperation<NuevaReposicionZerox>(actorId, ['pedido:frasco', 'pedido:tapa'])
  const [categoria, setCategoria] = useState<'frasco' | 'tapa'>(recuperada?.tipo.endsWith('tapa') ? 'tapa' : 'frasco')
  const [fechaPedido, setFechaPedido] = useState(recuperada?.payload.fechaPedido ?? hoyLocal())
  const [referencia, setReferencia] = useState(recuperada?.payload.referencia ?? '')
  const [observacion, setObservacion] = useState(recuperada?.payload.observacion ?? '')
  const [productoId, setProductoId] = useState('')
  const [cantidad, setCantidad] = useState('')
  const [lineas, setLineas] = useState<Linea[]>(() => recuperada?.payload.items.map((item) => ({ ...item, nombre: item.productoId })) ?? [])
  const [sinConfirmar, setSinConfirmar] = useState(Boolean(recuperada))
  const envio = useRef<NuevaReposicionZerox | null>(recuperada?.payload ?? null)
  const mutation = useCrearReposicionZerox()
  const saldos = useZeroxSaldos(categoria)
  const disponibles = (saldos.data ?? []).filter((item) => item.permiteIngreso && !lineas.some((linea) => linea.productoId === item.productoId))
  const puedeAgregar = Boolean(productoId) && esCantidad(cantidad) && lineas.length < 100

  function agregar() {
    const saldo = disponibles.find((item) => item.productoId === productoId)
    if (!saldo || !puedeAgregar) return
    setLineas((previas) => [...previas, { productoId: saldo.productoId, nombre: saldo.nombre, cantidad: Number(cantidad) }])
    setProductoId('')
    setCantidad('')
  }

  async function guardar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (mutation.isPending || lineas.length === 0 || !fechaPedido) return
    const payload = {
      fechaPedido,
      referencia: referencia.trim() || undefined, observacion: observacion.trim() || undefined,
      items: lineas.map(({ productoId: id, cantidad: unidades }) => ({ productoId: id, cantidad: unidades })),
    }
    try {
      envio.current ??= pendingZeroxOperation(actorId, `pedido:${categoria}`, payload)
      await mutation.mutateAsync(envio.current)
      completePendingZeroxOperation(actorId, `pedido:${categoria}`, payload)
      toast.success('Solicitud a ZEROX registrada. No modifica existencias.')
      onSaved()
    } catch (error) {
      if (errorDefinitivo(error)) { completePendingZeroxOperation(actorId, `pedido:${categoria}`, payload); envio.current = null; setSinConfirmar(false); onUncertain(false) } else { setSinConfirmar(true); onUncertain(true) }
      toast.error(error instanceof Error ? error.message : 'No se pudo registrar el pedido.')
    }
  }

  return <Dialog open={open} ariaLabel="Nueva reposición a ZEROX" onOpenChange={(visible) => { if (!visible && !mutation.isPending) onClose() }}>
    <DialogContent>
      <DialogHeader><DialogTitle>Solicitar reposición a ZEROX</DialogTitle><DialogDescription>El pedido no cambia el saldo externo ni el stock local. Se actualizan cuando se registra cada despacho o recepción.</DialogDescription></DialogHeader>
      <form onSubmit={(event) => void guardar(event)} className="space-y-4">
        <fieldset disabled={mutation.isPending || sinConfirmar} className="space-y-4 disabled:opacity-70">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm text-on-surface-variant">Fecha del pedido<input type="date" required value={fechaPedido} onChange={(event) => setFechaPedido(event.target.value)} className="input-field mt-1 w-full" /></label>
            <label className="text-sm text-on-surface-variant">Referencia (opcional)<input maxLength={100} value={referencia} onChange={(event) => setReferencia(event.target.value)} className="input-field mt-1 w-full" /></label>
          </div>
          <div className="flex gap-2" role="group" aria-label="Categoría del pedido ZEROX">
            {(['frasco', 'tapa'] as const).map((item) => <button key={item} type="button" aria-pressed={categoria === item} onClick={() => { setCategoria(item); setProductoId('') }} className={`${boton} ${categoria === item ? 'border-primary bg-primary/10 text-primary' : ''}`}>{item === 'frasco' ? 'Frascos' : 'Tapas'}</button>)}
          </div>
          {saldos.isLoading ? <p role="status" className="text-sm text-on-surface-variant">Cargando catálogo…</p> : saldos.error ? <p role="alert" className="text-sm text-error">No se pudo cargar el catálogo de ZEROX.</p> : <div className="flex flex-wrap items-end gap-2 rounded-xl border border-outline-variant/30 p-3">
            <label className="min-w-48 flex-1 text-sm text-on-surface-variant">Producto<select aria-label="Producto ZEROX" value={productoId} onChange={(event) => setProductoId(event.target.value)} className="input-field mt-1 w-full"><option value="">Seleccionar producto</option>{disponibles.map((item) => <option key={item.productoId} value={item.productoId}>{item.nombre} · saldo externo {numero.format(item.saldo)}</option>)}</select></label>
            <label className="w-36 text-sm text-on-surface-variant">Cantidad<input aria-label="Cantidad solicitada" type="number" min="1" max="2147483647" step="1" value={cantidad} onChange={(event) => setCantidad(event.target.value)} className="input-field mt-1 w-full" /></label>
            <button type="button" disabled={!puedeAgregar} onClick={agregar} className={boton}>Agregar línea</button>
          </div>}
          {lineas.length > 0 && <ul aria-label="Productos solicitados" className="divide-y divide-outline-variant/30 rounded-xl border border-outline-variant/30 px-3">{lineas.map((linea) => <li key={linea.productoId} className="flex items-center justify-between gap-2 py-2 text-sm"><div><p className="font-medium text-on-surface">{linea.nombre}</p><p className="text-xs text-on-surface-variant">{numero.format(linea.cantidad)} unidades</p></div><button type="button" aria-label={`Quitar ${linea.nombre}`} onClick={() => setLineas((previas) => previas.filter((item) => item.productoId !== linea.productoId))} className="rounded-lg p-2 text-on-surface-variant hover:bg-surface-container-high"><X size={16} /></button></li>)}</ul>}
          <label className="block text-sm text-on-surface-variant">Observación (opcional)<textarea maxLength={500} rows={2} value={observacion} onChange={(event) => setObservacion(event.target.value)} className="input-field mt-1 w-full" /></label>
        </fieldset>
        {sinConfirmar && <ReintentoAviso />}
        <div className="flex justify-end gap-2"><button type="button" disabled={mutation.isPending} onClick={onClose} className={boton}>{sinConfirmar ? 'Cerrar y continuar después' : 'Cancelar'}</button><button type="submit" disabled={mutation.isPending || lineas.length === 0 || !fechaPedido} className={primario}>{mutation.isPending ? 'Guardando…' : sinConfirmar ? 'Reintentar pedido' : 'Crear solicitud'}</button></div>
      </form>
    </DialogContent>
  </Dialog>
}

function EventoModal({ open, pedido, item, tipo, onClose, onSaved, onUncertain, actorId }: {
  open: boolean
  pedido: PedidoReposicionZerox
  item: ItemReposicionZerox
  tipo: 'despacho' | 'recepcion'
  onClose: () => void
  onSaved: () => void
  onUncertain: (value: boolean) => void
  actorId: string
}) {
  const recuperada = restorePendingZeroxOperation<EventoReposicionInput & { lote?: string }>(actorId, tipo, item.id)
  const [cantidad, setCantidad] = useState(recuperada ? String(recuperada.cantidad) : '')
  const [fechaEvento, setFechaEvento] = useState(recuperada?.fecha ?? hoyLocal())
  const [observacion, setObservacion] = useState(recuperada?.observacion ?? '')
  const [lote, setLote] = useState(recuperada?.lote ?? '')
  const [sinConfirmar, setSinConfirmar] = useState(Boolean(recuperada))
  const envio = useRef<(EventoReposicionInput & { lote?: string }) | null>(recuperada)
  const despacho = useDespacharReposicionZerox(pedido.id)
  const recepcion = useRecibirReposicionZerox(pedido.id)
  const mutation = tipo === 'despacho' ? despacho : recepcion
  const pendiente = tipo === 'despacho' ? item.cantidadPendienteDespacho : item.cantidadPendienteRecepcion
  const necesitaLote = tipo === 'recepcion' && item.categoria === 'tapa' && /^(TAPA|PROSPECTO)\b/i.test(item.nombreProducto.trim())
  const invalido = !envio.current && (!esCantidad(cantidad) || Number(cantidad) > pendiente || !fechaEvento || (necesitaLote && !lote.trim()))

  async function guardar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (mutation.isPending || invalido) return
    const payload = {
      itemId: item.id, cantidad: Number(cantidad), fecha: fechaEvento,
      observacion: observacion.trim() || undefined, ...(tipo === 'recepcion' && lote.trim() ? { lote: lote.trim() } : {}),
    }
    try {
      envio.current ??= pendingZeroxOperation(actorId, tipo, payload)
      if (tipo === 'despacho') await despacho.mutateAsync(envio.current)
      else await recepcion.mutateAsync(envio.current)
      completePendingZeroxOperation(actorId, tipo, payload)
      toast.success(tipo === 'despacho' ? 'Despacho de ZEROX registrado; sigue en tránsito.' : 'Recepción registrada e ingresada al stock local.')
      onSaved()
    } catch (error) {
      if (errorDefinitivo(error)) { completePendingZeroxOperation(actorId, tipo, payload); envio.current = null; setSinConfirmar(false); onUncertain(false) } else { setSinConfirmar(true); onUncertain(true) }
      toast.error(error instanceof Error ? error.message : `No se pudo registrar el ${tipo}.`)
    }
  }

  return <Dialog open={open} ariaLabel={tipo === 'despacho' ? 'Registrar despacho ZEROX' : 'Registrar recepción ZEROX'} onOpenChange={(visible) => { if (!visible && !mutation.isPending) onClose() }}>
    <DialogContent>
      <DialogHeader><DialogTitle>{tipo === 'despacho' ? 'Registrar despacho de ZEROX' : 'Registrar recepción de ZEROX'}</DialogTitle><DialogDescription>{item.nombreProducto} · Pendiente: {numero.format(pendiente)} unidades. {tipo === 'despacho' ? 'El saldo externo bajará y las unidades quedarán en tránsito.' : 'El stock local aumentará solo al confirmar esta recepción.'}</DialogDescription></DialogHeader>
      <form onSubmit={(event) => void guardar(event)} className="space-y-4">
        <fieldset disabled={mutation.isPending || sinConfirmar} className="space-y-4 disabled:opacity-70">
          <label className="block text-sm text-on-surface-variant">Cantidad<input autoFocus aria-label="Cantidad del evento" type="number" min="1" max={envio.current ? undefined : pendiente} step="1" value={cantidad} onChange={(event) => setCantidad(event.target.value)} className="input-field mt-1 w-full" /></label>
          <button type="button" onClick={() => setCantidad(String(pendiente))} className="text-sm font-semibold text-primary">Completar pendiente ({numero.format(pendiente)})</button>
          {tipo === 'recepcion' && <label className="block text-sm text-on-surface-variant">Lote {necesitaLote ? '(obligatorio)' : '(opcional)'}<input maxLength={120} value={lote} onChange={(event) => setLote(event.target.value)} className="input-field mt-1 w-full" /></label>}
          <label className="block text-sm text-on-surface-variant">Fecha<input aria-label="Fecha del evento" type="date" required value={fechaEvento} onChange={(event) => setFechaEvento(event.target.value)} className="input-field mt-1 w-full" /></label>
          <label className="block text-sm text-on-surface-variant">Observación (opcional)<textarea maxLength={500} rows={2} value={observacion} onChange={(event) => setObservacion(event.target.value)} className="input-field mt-1 w-full" /></label>
        </fieldset>
        {sinConfirmar && <ReintentoAviso />}
        <div className="flex justify-end gap-2"><button type="button" disabled={mutation.isPending} onClick={onClose} className={boton}>{sinConfirmar ? 'Cerrar y continuar después' : 'Cancelar'}</button><button type="submit" disabled={mutation.isPending || invalido} className={primario}>{mutation.isPending ? 'Guardando…' : sinConfirmar ? 'Reintentar con los mismos datos' : tipo === 'despacho' ? 'Registrar despacho' : 'Confirmar recepción'}</button></div>
      </form>
    </DialogContent>
  </Dialog>
}

function CancelarModal({ open, pedido, onClose, onSaved, onUncertain, actorId }: {
  open: boolean
  pedido: PedidoReposicionZerox
  onClose: () => void
  onSaved: () => void
  onUncertain: (value: boolean) => void
  actorId: string
}) {
  const recuperada = restorePendingZeroxOperation<{ pedidoId: string; motivo: string }>(actorId, 'cancelar', pedido.id)
  const [motivo, setMotivo] = useState(recuperada?.motivo ?? '')
  const [sinConfirmar, setSinConfirmar] = useState(Boolean(recuperada))
  const envio = useRef<{ claveOperacion: string; motivo: string } | null>(recuperada)
  const mutation = useCancelarReposicionZerox(pedido.id)
  async function guardar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!motivo.trim() || mutation.isPending) return
    const payload = { pedidoId: pedido.id, motivo: motivo.trim() }
    try {
      envio.current ??= pendingZeroxOperation(actorId, 'cancelar', payload)
      await mutation.mutateAsync(envio.current)
      completePendingZeroxOperation(actorId, 'cancelar', payload)
      toast.success('Solicitud cancelada; no se modificó el stock.')
      onSaved()
    } catch (error) {
      if (errorDefinitivo(error)) { completePendingZeroxOperation(actorId, 'cancelar', payload); envio.current = null; setSinConfirmar(false); onUncertain(false) } else { setSinConfirmar(true); onUncertain(true) }
      toast.error(error instanceof Error ? error.message : 'No se pudo cancelar la solicitud.')
    }
  }
  return <Dialog open={open} ariaLabel="Cancelar reposición ZEROX" onOpenChange={(visible) => { if (!visible && !mutation.isPending) onClose() }}><DialogContent>
    <DialogHeader><DialogTitle>Cancelar solicitud</DialogTitle><DialogDescription>Solo se puede cancelar antes de despachar unidades a ZEROX. El motivo quedará en el historial.</DialogDescription></DialogHeader>
    <form onSubmit={(event) => void guardar(event)} className="space-y-4"><fieldset disabled={mutation.isPending || sinConfirmar}><label className="block text-sm text-on-surface-variant">Motivo<textarea autoFocus required minLength={1} maxLength={500} value={motivo} onChange={(event) => setMotivo(event.target.value)} className="input-field mt-1 w-full" rows={3} /></label></fieldset>
      {sinConfirmar && <ReintentoAviso />}
      <div className="flex justify-end gap-2"><button type="button" onClick={onClose} className={boton}>Volver</button><button type="submit" disabled={!motivo.trim() || mutation.isPending} className={primario}>{mutation.isPending ? 'Cancelando…' : sinConfirmar ? 'Reintentar cancelación' : 'Confirmar cancelación'}</button></div>
    </form>
  </DialogContent></Dialog>
}

function PedidoCard({ pedido, canManage, bloqueado, actorId, onEvento, onCancelar }: {
  pedido: PedidoReposicionZerox
  canManage: boolean
  bloqueado: boolean
  actorId: string
  onEvento: (item: ItemReposicionZerox, tipo: 'despacho' | 'recepcion') => void
  onCancelar: () => void
}) {
  const estadoLabel: Record<string, string> = {
    solicitada: 'Solicitada', despacho_parcial: 'Despacho parcial', en_transito: 'En tránsito',
    parcialmente_recibida: 'Recepción parcial', recibida: 'Recibida', cancelada: 'Cancelada',
  }
  return <article className="overflow-hidden rounded-xl border border-outline-variant/30 bg-surface-container-low">
    <header className="flex flex-wrap items-start justify-between gap-3 border-b border-outline-variant/30 px-4 py-3"><div><h3 className="font-semibold text-on-surface">{pedido.referencia || `Pedido ${pedido.id.slice(0, 8)}`}</h3><p className="mt-1 text-xs text-on-surface-variant">{fecha(pedido.fechaPedido)} · Cargado por {pedido.usuario.name}</p>{pedido.observacion && <p className="mt-1 text-sm text-on-surface-variant">{pedido.observacion}</p>}</div><span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">{estadoLabel[pedido.estado] ?? pedido.estado}</span></header>
    <div className="space-y-3 p-4">{pedido.items.map((item) => <section key={item.id} className="space-y-3 rounded-xl border border-outline-variant/30 bg-surface-container-lowest p-3" aria-label={item.nombreProducto}>
      <div className="flex flex-wrap items-start justify-between gap-2"><div><h4 className="font-medium text-on-surface">{item.nombreProducto}</h4><p className="text-xs text-on-surface-variant">{item.categoria === 'frasco' ? 'Frasco' : 'Tapa'}</p></div><span className="rounded-full bg-surface-container-high px-2 py-1 text-xs text-on-surface-variant">{estadoLabel[item.estado] ?? item.estado}</span></div>
      <dl className="grid grid-cols-3 gap-2 text-sm"><div><dt className="text-xs text-on-surface-variant">Solicitado</dt><dd className="font-semibold tabular-nums text-on-surface">{numero.format(item.cantidadSolicitada)}</dd></div><div><dt className="text-xs text-on-surface-variant">Despachado</dt><dd className="font-semibold tabular-nums text-warning">{numero.format(item.cantidadDespachada)}</dd></div><div><dt className="text-xs text-on-surface-variant">Recibido</dt><dd className="font-semibold tabular-nums text-primary">{numero.format(item.cantidadRecibida)}</dd></div></dl>
      {canManage && !bloqueado && <div className="flex flex-wrap gap-2">{(item.cantidadPendienteDespacho > 0 || restorePendingZeroxOperation(actorId, 'despacho', item.id)) && pedido.estado !== 'cancelada' && <button type="button" onClick={() => onEvento(item, 'despacho')} className={boton}>{restorePendingZeroxOperation(actorId, 'despacho', item.id) ? 'Reanudar despacho pendiente' : `Registrar despacho · ${numero.format(item.cantidadPendienteDespacho)} pendiente`}</button>}{(item.cantidadPendienteRecepcion > 0 || restorePendingZeroxOperation(actorId, 'recepcion', item.id)) && pedido.estado !== 'cancelada' && <button type="button" onClick={() => onEvento(item, 'recepcion')} className={primario}>{restorePendingZeroxOperation(actorId, 'recepcion', item.id) ? 'Reanudar recepción pendiente' : `Recibir · ${numero.format(item.cantidadPendienteRecepcion)} en tránsito`}</button>}</div>}
      {item.eventos.length > 0 && <details className="text-sm"><summary className="cursor-pointer text-on-surface-variant">Historial ({item.eventos.length})</summary><ul className="mt-2 space-y-2">{item.eventos.map((evento) => <li key={evento.id} className="rounded-lg border border-outline-variant/20 px-3 py-2"><p className="text-on-surface">{evento.tipo === 'despacho' ? 'Despacho' : 'Recepción'} · {fecha(evento.fecha)} · {numero.format(evento.cantidad)} unidades</p><p className="mt-0.5 text-xs text-on-surface-variant">{evento.usuario.name} · Cargado: {new Date(evento.registradoAt).toLocaleString('es-AR')}{evento.actaItem && ` · Acta ${evento.actaItem.actaId.slice(0, 8)}`}</p>{evento.observacion && <p className="mt-1 text-xs text-on-surface-variant">{evento.observacion}</p>}</li>)}</ul></details>}
    </section>)}
    {pedido.canceladaAt && <p className="text-sm text-on-surface-variant">Cancelada por {pedido.canceladaPor?.name ?? '—'} · {pedido.motivoCancelacion}</p>}
    {canManage && (pedido.estado === 'solicitada' || restorePendingZeroxOperation(actorId, 'cancelar', pedido.id)) && !bloqueado && <button type="button" onClick={onCancelar} className="text-sm font-semibold text-error">{restorePendingZeroxOperation(actorId, 'cancelar', pedido.id) ? 'Reanudar cancelación' : 'Cancelar solicitud'}</button>}
    </div>
  </article>
}

export function ZeroxReposicionesPanel({ canManage, actorId }: { canManage: boolean; actorId: string }) {
  const [estado, setEstado] = useState<FiltroReposicionZerox>(() => hasPendingZeroxOperation(actorId) ? 'todas' : 'pendientes')
  const [pagina, setPagina] = useState(1)
  const [nuevo, setNuevo] = useState(false)
  const [nuevoVersion, setNuevoVersion] = useState(0)
  const [evento, setEvento] = useState<{ pedido: PedidoReposicionZerox; item: ItemReposicionZerox; tipo: 'despacho' | 'recepcion' } | null>(null)
  const [eventoVisible, setEventoVisible] = useState(false)
  const [cancelacion, setCancelacion] = useState<PedidoReposicionZerox | null>(null)
  const [cancelacionVisible, setCancelacionVisible] = useState(false)
  const [bloqueado, setBloqueado] = useState(false)
  const query = useReposicionesZerox(estado, pagina)
  const pendingRequest = restoreFirstPendingZeroxOperation<NuevaReposicionZerox>(actorId, ['pedido:frasco', 'pedido:tapa'])
  const opciones: Array<{ value: FiltroReposicionZerox; label: string }> = [
    { value: 'pendientes', label: 'Pendientes' }, { value: 'completadas', label: 'Recibidas' },
    { value: 'canceladas', label: 'Canceladas' }, { value: 'todas', label: 'Todas' },
  ]

  return <section className="space-y-3" aria-label="Solicitudes de reposición a ZEROX">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-lg font-semibold text-on-surface">Reposiciones a ZEROX</h2><p className="text-sm text-on-surface-variant">El despacho baja el saldo externo. El stock local cambia al registrar cada recepción.</p></div>{canManage && <button type="button" disabled={bloqueado} onClick={() => setNuevo(true)} className={`inline-flex items-center gap-2 ${primario}`}><Plus size={16} /> Nueva solicitud</button>}</header>
    <div className="flex flex-wrap gap-2" role="group" aria-label="Estado de solicitudes ZEROX">{opciones.map((item) => <button key={item.value} type="button" aria-pressed={estado === item.value} onClick={() => { setEstado(item.value); setPagina(1) }} className={`${boton} ${estado === item.value ? 'border-primary bg-primary/10 text-primary' : ''}`}>{item.label}</button>)}</div>
    {bloqueado && <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/40 bg-warning/10 p-3"><p className="text-sm text-warning">Hay un movimiento sin confirmar. Reanudá el registro con los mismos datos.</p><button type="button" onClick={() => { if (evento) setEventoVisible(true); else if (cancelacion) setCancelacionVisible(true); else setNuevo(true) }} className={boton}>Reanudar</button></div>}
    {pendingRequest && !bloqueado && <div role="status" className="flex items-center justify-between gap-3 rounded-lg border border-warning/40 bg-warning/10 p-3"><p className="text-sm text-warning">Hay una solicitud cuyo resultado no se confirmó en esta pestaña.</p><button type="button" onClick={() => setNuevo(true)} className={boton}>Reanudar solicitud</button></div>}
    {query.isLoading ? <p role="status" className="py-8 text-sm text-on-surface-variant">Cargando solicitudes…</p> : query.error ? <div role="alert" className="space-y-2 py-6"><p className="text-sm text-error">No se pudieron cargar las solicitudes.</p><button type="button" onClick={() => void query.refetch()} className={boton}>Reintentar</button></div> : query.data?.items.length ? <div className="space-y-3">{query.data.items.map((pedido) => <PedidoCard key={pedido.id} pedido={pedido} canManage={canManage} bloqueado={bloqueado} actorId={actorId} onEvento={(item, tipo) => { setEvento({ pedido, item, tipo }); setEventoVisible(true) }} onCancelar={() => { setCancelacion(pedido); setCancelacionVisible(true) }} />)}</div> : <p className="rounded-xl border border-outline-variant/30 p-7 text-center text-sm text-on-surface-variant">{estado === 'pendientes' ? 'No hay solicitudes pendientes a ZEROX.' : 'No hay solicitudes en esta vista.'}</p>}
    {(query.data?.paginas ?? 0) > 1 && <div className="flex items-center justify-end gap-3 text-sm text-on-surface-variant"><button type="button" disabled={pagina <= 1} onClick={() => setPagina((actual) => actual - 1)} className={`${boton} disabled:opacity-40`}>Anterior</button><span>Página {pagina} de {query.data?.paginas}</span><button type="button" disabled={pagina >= (query.data?.paginas ?? 0)} onClick={() => setPagina((actual) => actual + 1)} className={`${boton} disabled:opacity-40`}>Siguiente</button></div>}
    <NuevaReposicionModal key={nuevoVersion} open={nuevo} onClose={() => { setNuevo(false); setNuevoVersion((version) => version + 1) }} onSaved={() => { setNuevo(false); setNuevoVersion((version) => version + 1); setBloqueado(false) }} onUncertain={setBloqueado} actorId={actorId} />
    {evento && <EventoModal key={`${evento.pedido.id}:${evento.item.id}:${evento.tipo}`} open={eventoVisible} pedido={evento.pedido} item={evento.item} tipo={evento.tipo} onClose={() => { setEventoVisible(false); if (!bloqueado) setEvento(null) }} onSaved={() => { setEvento(null); setEventoVisible(false); setBloqueado(false) }} onUncertain={setBloqueado} actorId={actorId} />}
    {cancelacion && <CancelarModal key={cancelacion.id} open={cancelacionVisible} pedido={cancelacion} onClose={() => { setCancelacionVisible(false); if (!bloqueado) setCancelacion(null) }} onSaved={() => { setCancelacion(null); setCancelacionVisible(false); setBloqueado(false) }} onUncertain={setBloqueado} actorId={actorId} />}
  </section>
}
