import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Plus, X } from 'lucide-react'
import { useAuthStore } from '@/stores/auth-store'
import { can } from '@/lib/permissions'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../components/ui/Dialog'
import { ProductoSelector } from '../components/ProductoSelector'
import { MercadoFlag } from '../components/inventory-shared/mercado-chip'
import { formatMercadoLabel, MERCADOS, type Mercado } from '../components/inventory-shared/mercados'
import { ApiError } from '../lib/api'
import { toast } from '../lib/toast'
import { crearClaveOperacion } from '../queries/use-zerox'
import { useCrearPedidoEstuches, usePedidosEstuches, useRegistrarEntregaEstuches, type NuevoPedidoEstuches, type NuevaEntregaEstuches, type PedidoEstuches, type PedidoEstuchesItem } from '../queries/use-proveedor-estuches'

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
  return error instanceof ApiError && error.status >= 400 && error.status < 500
}

function ReintentoAviso() {
  return <p role="alert" className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm text-warning">No se pudo confirmar el registro. Reintentá con los mismos datos para evitar duplicados.</p>
}

type Linea = { productoId: string; nombre: string; mercado: Mercado; cantidad: number }

function NuevoPedidoModal({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const [fechaPedido, setFechaPedido] = useState(hoyLocal)
  const [observacion, setObservacion] = useState('')
  const [productoId, setProductoId] = useState('')
  const [nombre, setNombre] = useState('')
  const [mercado, setMercado] = useState<Mercado | undefined>()
  const [mercadoFiltro, setMercadoFiltro] = useState<Mercado | undefined>()
  const [cantidad, setCantidad] = useState('')
  const [selectorKey, setSelectorKey] = useState(0)
  const [lineas, setLineas] = useState<Linea[]>([])
  const [sinConfirmar, setSinConfirmar] = useState(false)
  const envio = useRef<NuevoPedidoEstuches | null>(null)
  const mutation = useCrearPedidoEstuches()
  const bloqueado = mutation.isPending || sinConfirmar
  const repetido = lineas.some((linea) => linea.productoId === productoId && linea.mercado === mercado)
  const puedeAgregar = productoId && mercado && esCantidad(cantidad) && !repetido && lineas.length < 50

  function agregar() {
    if (!puedeAgregar || !mercado) return
    setLineas((previas) => [...previas, { productoId, nombre, mercado, cantidad: Number(cantidad) }])
    setProductoId(''); setNombre(''); setMercado(undefined); setCantidad('')
    setSelectorKey((actual) => actual + 1)
  }

  async function guardar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (mutation.isPending || lineas.length === 0 || !fechaPedido) return
    envio.current ??= { claveOperacion: crearClaveOperacion(), fechaPedido, observacion: observacion.trim() || undefined, items: lineas.map(({ productoId: id, mercado: pais, cantidad: unidades }) => ({ productoId: id, mercado: pais, cantidad: unidades })) }
    try {
      await mutation.mutateAsync(envio.current)
      toast.success('Pedido a Esteban registrado.')
      onSaved()
    } catch (error) {
      if (errorDefinitivo(error)) { envio.current = null; setSinConfirmar(false) } else setSinConfirmar(true)
      toast.error(error instanceof Error ? error.message : 'No se pudo registrar el pedido.')
    }
  }

  return <Dialog open={open} ariaLabel="Nuevo pedido a Esteban" onOpenChange={(abierto) => { if (!abierto && !mutation.isPending) onClose() }}>
    <DialogContent>
      <DialogHeader><DialogTitle>Nuevo pedido a Esteban</DialogTitle><DialogDescription>Estuches solicitados al proveedor, separados por producto y mercado.</DialogDescription></DialogHeader>
      <form onSubmit={(event) => void guardar(event)} className="space-y-4">
        <fieldset disabled={bloqueado} className="space-y-4 disabled:opacity-70">
          <label className="block text-sm text-on-surface-variant">Fecha del pedido<input autoFocus type="date" required value={fechaPedido} onChange={(event) => setFechaPedido(event.target.value)} className="input-field mt-1 w-full" /></label>
            <div className="space-y-3 rounded-xl border border-outline-variant/30 p-3">
            <label htmlFor="esteban-producto" className="block text-sm text-on-surface-variant">Estuche y mercado</label>
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">Mercado para buscar</p>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Mercado del estuche">
                  <button type="button" aria-pressed={!mercadoFiltro} onClick={() => { setMercadoFiltro(undefined); setProductoId(''); setNombre(''); setMercado(undefined); setSelectorKey((actual) => actual + 1) }} className={`inline-flex items-center rounded-md border px-2 py-1 text-xs font-medium ${!mercadoFiltro ? 'border-primary bg-primary/15 text-primary' : 'border-outline-variant/40 text-on-surface-variant hover:bg-surface-container-high'}`}>Todos</button>
                  {MERCADOS.map(({ value, label }) => <button key={value} type="button" aria-label={`Seleccionar ${label}`} aria-pressed={mercadoFiltro === value} onClick={() => { setMercadoFiltro(value); setProductoId(''); setNombre(''); setMercado(undefined); setSelectorKey((actual) => actual + 1) }} className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium ${mercadoFiltro === value ? 'border-primary bg-primary/15 text-primary' : 'border-outline-variant/40 text-on-surface-variant hover:bg-surface-container-high'}`}><MercadoFlag mercado={value} />{label}</button>)}
                </div>
              </div>
              <ProductoSelector key={selectorKey} id="esteban-producto" categoria="estuche" mercadoFiltro={mercadoFiltro ?? null} displayValue={nombre} onChange={(id, descripcion, _producto, pais) => { setProductoId(id); setNombre(descripcion); setMercado(pais ?? mercadoFiltro) }} />
            {mercado && <p className="text-xs text-on-surface-variant">Mercado: {formatMercadoLabel(mercado)}</p>}
            <div className="flex items-end gap-2"><label className="min-w-0 flex-1 text-sm text-on-surface-variant">Cantidad a pedir<input type="number" min="1" max="2147483647" step="1" value={cantidad} onChange={(event) => setCantidad(event.target.value)} className="input-field mt-1 w-full" /></label><button type="button" disabled={!puedeAgregar} onClick={agregar} className={boton}>Agregar estuche</button></div>
            {repetido && <p className="text-xs text-warning">Este estuche y mercado ya están incluidos.</p>}
          </div>
          {lineas.length > 0 && <ul aria-label="Estuches del pedido" className="divide-y divide-outline-variant/30">{lineas.map((linea) => <li key={`${linea.productoId}:${linea.mercado}`} className="flex items-center justify-between gap-2 py-2 text-sm"><div><p className="font-medium text-on-surface">{linea.nombre}</p><p className="text-xs text-on-surface-variant">{formatMercadoLabel(linea.mercado)} · {numero.format(linea.cantidad)} unidades</p></div><button type="button" aria-label={`Quitar ${linea.nombre} ${formatMercadoLabel(linea.mercado)}`} onClick={() => setLineas((previas) => previas.filter((item) => item !== linea))} className="rounded-lg p-2 text-on-surface-variant hover:bg-surface-container-high"><X size={16} /></button></li>)}</ul>}
          <label className="block text-sm text-on-surface-variant">Observación (opcional)<textarea value={observacion} onChange={(event) => setObservacion(event.target.value)} maxLength={500} rows={2} className="input-field mt-1 w-full" /></label>
        </fieldset>
        {sinConfirmar && <ReintentoAviso />}
        <div className="flex justify-end gap-2"><button type="button" disabled={mutation.isPending} onClick={onClose} className={boton}>{sinConfirmar ? 'Cerrar y continuar después' : 'Cancelar'}</button><button type="submit" disabled={mutation.isPending || lineas.length === 0 || !fechaPedido} className={primario}>{mutation.isPending ? 'Guardando…' : sinConfirmar ? 'Reintentar registro' : 'Crear pedido'}</button></div>
      </form>
    </DialogContent>
  </Dialog>
}

function EntregaModal({ open, pedido, item, onClose, onSaved, onUncertain }: { open: boolean; pedido: PedidoEstuches; item: PedidoEstuchesItem; onClose: () => void; onSaved: () => void; onUncertain: (value: boolean) => void }) {
  const pendiente = item.cantidad - item.cantidadRecibida
  const [cantidad, setCantidad] = useState('')
  const [fechaEntrega, setFechaEntrega] = useState(hoyLocal)
  const [observacion, setObservacion] = useState('')
  const [aceptarExcedente, setAceptarExcedente] = useState(false)
  const [sinConfirmar, setSinConfirmar] = useState(false)
  const envio = useRef<NuevaEntregaEstuches | null>(null)
  const mutation = useRegistrarEntregaEstuches(pedido.id)
  const bloqueado = mutation.isPending || sinConfirmar
  const cantidadNumerica = Number(cantidad)
  const excedente = esCantidad(cantidad) && cantidadNumerica > pendiente
  const invalido = !esCantidad(cantidad) || !fechaEntrega || (excedente && !aceptarExcedente)

  async function guardar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (mutation.isPending || invalido) return
    envio.current ??= { claveOperacion: crearClaveOperacion(), itemId: item.id, cantidad: cantidadNumerica, fechaEntrega, observacion: observacion.trim() || undefined, aceptarExcedente: excedente }
    try {
      await mutation.mutateAsync(envio.current)
      toast.success('Entrega de Esteban registrada. El ingreso de stock se carga desde Actas.')
      onSaved()
    } catch (error) {
      if (errorDefinitivo(error)) { envio.current = null; setSinConfirmar(false); onUncertain(false) } else { setSinConfirmar(true); onUncertain(true) }
      toast.error(error instanceof Error ? error.message : 'No se pudo registrar la entrega.')
    }
  }

  return <Dialog open={open} ariaLabel="Registrar entrega de Esteban" onOpenChange={(abierto) => { if (!abierto && !mutation.isPending) onClose() }}>
    <DialogContent>
      <DialogHeader><DialogTitle>Registrar entrega de Esteban</DialogTitle><DialogDescription>{item.nombreProducto} · {formatMercadoLabel(item.mercado)} · Pendiente: {numero.format(pendiente)} unidades</DialogDescription></DialogHeader>
      <form onSubmit={(event) => void guardar(event)} className="space-y-4">
        <fieldset disabled={bloqueado} className="space-y-4 disabled:opacity-70">
          <label className="block text-sm text-on-surface-variant">Cantidad entregada<input autoFocus type="number" min="1" max="2147483647" step="1" required value={cantidad} onChange={(event) => { setCantidad(event.target.value); setAceptarExcedente(false) }} className="input-field mt-1 w-full" /></label>
          <button type="button" onClick={() => { setCantidad(String(pendiente)); setAceptarExcedente(false) }} className="text-sm font-semibold text-primary">Completar saldo pendiente ({numero.format(pendiente)})</button>
          {excedente && <div className="space-y-2 rounded-lg border border-warning/40 bg-warning/10 p-3"><p role="alert" className="text-sm text-warning">La entrega supera el saldo pendiente en {numero.format(cantidadNumerica - pendiente)} unidades.</p><label className="flex items-start gap-2 text-sm text-on-surface"><input type="checkbox" checked={aceptarExcedente} onChange={(event) => setAceptarExcedente(event.target.checked)} className="mt-0.5 size-4 accent-primary" /><span>Confirmo el excedente. Se ajustará el pedido a la cantidad realmente entregada y quedará registrado en el historial.</span></label></div>}
          <label className="block text-sm text-on-surface-variant">Fecha de entrega<input type="date" required value={fechaEntrega} onChange={(event) => setFechaEntrega(event.target.value)} className="input-field mt-1 w-full" /></label>
          <label className="block text-sm text-on-surface-variant">Observación (opcional)<textarea value={observacion} onChange={(event) => setObservacion(event.target.value)} maxLength={500} rows={2} className="input-field mt-1 w-full" placeholder="Remito u otro detalle" /></label>
        </fieldset>
        <p className="text-sm text-on-surface-variant">Esta entrega reduce lo pendiente del proveedor. El ingreso de stock se carga desde Actas.</p>
        {sinConfirmar && <ReintentoAviso />}
        <div className="flex justify-end gap-2"><button type="button" disabled={mutation.isPending} onClick={onClose} className={boton}>{sinConfirmar ? 'Cerrar y continuar después' : 'Cancelar'}</button><button type="submit" disabled={mutation.isPending || invalido} className={primario}>{mutation.isPending ? 'Guardando…' : sinConfirmar ? 'Reintentar registro' : 'Registrar entrega'}</button></div>
      </form>
    </DialogContent>
  </Dialog>
}

function PedidoCard({ pedido, canManage, onEntrega }: { pedido: PedidoEstuches; canManage: boolean; onEntrega: (item: PedidoEstuchesItem) => void }) {
  const pendiente = pedido.items.reduce((total, item) => total + item.cantidad - item.cantidadRecibida, 0)
  const pedidoTotal = pedido.items.reduce((total, item) => total + item.cantidad, 0)
  const entregadoTotal = pedidoTotal - pendiente
  const avance = pedidoTotal === 0 ? 0 : Math.round((entregadoTotal / pedidoTotal) * 100)
  return <article className="overflow-hidden rounded-xl border border-outline-variant/30 bg-surface-container-low">
    <header className="space-y-3 border-b border-outline-variant/30 px-4 py-3"><div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-semibold text-on-surface">{pedido.referencia || `Pedido ${pedido.id.slice(0, 8)}`}</h3><p className="mt-1 text-xs text-on-surface-variant">{fecha(pedido.fechaPedido)} · Cargado por {pedido.usuario.name}</p>{pedido.observacion && <p className="mt-1 text-sm text-on-surface-variant">{pedido.observacion}</p>}</div><span className={`rounded-full px-3 py-1 text-xs font-semibold ${pedido.completadoAt ? 'bg-primary/10 text-primary' : 'bg-warning/10 text-warning'}`}>{pedido.completadoAt ? 'Completado' : `${numero.format(pendiente)} pendientes`}</span></div>
      <div className="grid grid-cols-3 gap-2 text-sm"><div><p className="text-xs text-on-surface-variant">Pedido total</p><p className="mt-0.5 font-semibold tabular-nums text-on-surface">{numero.format(pedidoTotal)}</p></div><div><p className="text-xs text-on-surface-variant">Entregado</p><p className="mt-0.5 font-semibold tabular-nums text-primary">{numero.format(entregadoTotal)}</p></div><div><p className="text-xs text-on-surface-variant">Avance</p><p className="mt-0.5 font-semibold tabular-nums text-on-surface">{avance}%</p></div></div>
      <div className="h-2 overflow-hidden rounded-full bg-surface-container-high" role="progressbar" aria-label={`Avance del pedido ${pedido.referencia || pedido.id}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={avance}><div className="h-full bg-primary transition-[width]" style={{ width: `${avance}%` }} /></div>
    </header>
    <div className="grid gap-3 p-4 sm:grid-cols-2">{pedido.items.map((item) => {
      const pendienteItem = item.cantidad - item.cantidadRecibida
      const avanceItem = item.cantidad === 0 ? 0 : Math.round((item.cantidadRecibida / item.cantidad) * 100)
      const completo = pendienteItem === 0
      return <div key={item.id} className="space-y-3 rounded-xl border border-outline-variant/30 bg-surface-container-lowest p-3">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-medium text-on-surface">{item.nombreProducto}</p><p className="mt-1 inline-flex items-center gap-1 text-xs text-on-surface-variant"><MercadoFlag mercado={item.mercado} />{formatMercadoLabel(item.mercado)}</p></div><span className={`rounded-full px-2 py-1 text-xs font-semibold ${completo ? 'bg-primary/10 text-primary' : 'bg-warning/10 text-warning'}`}>{completo ? 'Completo' : 'Pendiente'}</span></div>
      <div><div className="flex items-baseline justify-between gap-2"><p className="text-xs text-on-surface-variant">{numero.format(item.cantidadRecibida)} de {numero.format(item.cantidad)} entregados</p><p className="text-sm font-semibold tabular-nums text-on-surface">{avanceItem}%</p></div><div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-container-high" role="progressbar" aria-label={`Avance de ${item.nombreProducto} ${formatMercadoLabel(item.mercado)}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={avanceItem}><div className="h-full bg-primary transition-[width]" style={{ width: `${avanceItem}%` }} /></div></div>
      <dl className="grid grid-cols-3 gap-2 text-sm"><div><dt className="text-xs text-on-surface-variant">Pedido</dt><dd className="mt-0.5 font-semibold tabular-nums text-on-surface">{numero.format(item.cantidad)}</dd></div><div><dt className="text-xs text-on-surface-variant">Entregado</dt><dd className="mt-0.5 font-semibold tabular-nums text-primary">{numero.format(item.cantidadRecibida)}</dd></div><div><dt className="text-xs text-on-surface-variant">Pendiente</dt><dd className={`mt-0.5 font-semibold tabular-nums ${completo ? 'text-primary' : 'text-warning'}`}>{numero.format(pendienteItem)}</dd></div></dl>
      {canManage && !pedido.completadoAt && pendienteItem > 0 && <button type="button" onClick={() => onEntrega(item)} className={`${boton} w-full`} aria-label={`Registrar entrega de ${item.nombreProducto} ${formatMercadoLabel(item.mercado)}`}>Registrar entrega</button>}
      {item.entregas.length > 0 && <details className="text-sm"><summary className="cursor-pointer text-on-surface-variant">Entregas registradas ({item.entregas.length})</summary><ul className="mt-2 space-y-2">{item.entregas.map((entrega) => <li key={entrega.id} className="rounded-lg border border-outline-variant/20 px-3 py-2"><p className="text-on-surface">{fecha(entrega.fechaEntrega)} · {numero.format(entrega.cantidad)} unidades</p><p className="mt-0.5 text-xs text-on-surface-variant">{entrega.usuario.name} · Cargado: {new Date(entrega.registradoAt).toLocaleString('es-AR')}</p>{entrega.observacion && <p className="mt-1 text-xs text-on-surface-variant">{entrega.observacion}</p>}</li>)}</ul></details>}
    </div>})}</div>
  </article>
}

export default function EstebanPage() {
  const user = useAuthStore((state) => state.user)
  const canManage = can(user, 'deposito', 'pendientes.manage')
  const [completados, setCompletados] = useState(false)
  const [pagina, setPagina] = useState(1)
  const [nuevo, setNuevo] = useState(false)
  const [nuevoVersion, setNuevoVersion] = useState(0)
  const [entrega, setEntrega] = useState<{ pedido: PedidoEstuches; item: PedidoEstuchesItem } | null>(null)
  const [entregaAbierta, setEntregaAbierta] = useState(false)
  const [entregaSinConfirmar, setEntregaSinConfirmar] = useState(false)
  const query = usePedidosEstuches(completados, pagina)

  useEffect(() => {
    if (query.data && pagina > Math.max(1, query.data.paginas)) setPagina(Math.max(1, query.data.paginas))
  }, [query.data, pagina])

  return <div className="space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-2xl font-bold tracking-tight text-primary">Esteban</h2><p className="mt-1 text-sm text-on-surface-variant">Pedidos de estuches y entregas pendientes. El stock se ingresa desde Actas.</p></div>{canManage && <button type="button" onClick={() => setNuevo(true)} className={`inline-flex items-center gap-2 ${primario}`}><Plus size={17} /> Nuevo pedido</button>}</header>
    <div className="flex flex-wrap gap-2" role="group" aria-label="Estado de pedidos a Esteban">{[false, true].map((valor) => <button key={String(valor)} type="button" aria-pressed={completados === valor} onClick={() => { setCompletados(valor); setPagina(1) }} className={`${boton} ${completados === valor ? 'border-primary bg-primary/10 text-primary' : ''}`}>{valor ? 'Completados' : 'Pendientes'}</button>)}</div>
    {entregaSinConfirmar && <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/40 bg-warning/10 p-3"><p className="text-sm text-warning">Hay una entrega sin confirmar. Podés continuar su registro con los mismos datos.</p><button type="button" onClick={() => setEntregaAbierta(true)} className={boton}>Reanudar entrega</button></div>}
    {query.isLoading ? <p role="status" className="py-8 text-sm text-on-surface-variant">Cargando pedidos…</p> : query.error ? <div role="alert" className="space-y-3 py-8"><p className="text-sm text-error">No se pudieron cargar los pedidos de Esteban.</p><button type="button" onClick={() => void query.refetch()} className={boton}>Reintentar</button></div> : query.data?.items.length ? <div className="space-y-4">{query.data.items.map((pedido) => <PedidoCard key={pedido.id} pedido={pedido} canManage={canManage && !entregaSinConfirmar} onEntrega={(item) => { setEntrega({ pedido, item }); setEntregaAbierta(true) }} />)}</div> : <p className="rounded-xl border border-outline-variant/30 p-8 text-center text-sm text-on-surface-variant">{completados ? 'No hay pedidos completados.' : 'No hay pedidos pendientes de Esteban.'}</p>}
    {(query.data?.paginas ?? 0) > 1 && <div className="flex items-center justify-end gap-3 text-sm text-on-surface-variant"><button type="button" disabled={pagina <= 1} onClick={() => setPagina((actual) => actual - 1)} className={boton}>Anterior</button><span>Página {pagina} de {query.data?.paginas}</span><button type="button" disabled={pagina >= (query.data?.paginas ?? 0)} onClick={() => setPagina((actual) => actual + 1)} className={boton}>Siguiente</button></div>}
    <NuevoPedidoModal key={nuevoVersion} open={nuevo} onClose={() => setNuevo(false)} onSaved={() => { setNuevo(false); setNuevoVersion((version) => version + 1) }} />
    {entrega && <EntregaModal key={`${entrega.pedido.id}:${entrega.item.id}`} open={entregaAbierta} pedido={entrega.pedido} item={entrega.item} onClose={() => { setEntregaAbierta(false); if (!entregaSinConfirmar) setEntrega(null) }} onSaved={() => { setEntregaAbierta(false); setEntrega(null); setEntregaSinConfirmar(false) }} onUncertain={setEntregaSinConfirmar} />}
  </div>
}
