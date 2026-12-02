import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { useAuthStore } from '@/stores/auth-store'
import { can } from '@/lib/permissions'
import { ApiError } from '../lib/api'

type Product = { id: string; nombre: string; sku: string }
type StockItem = { id: string; articulo: string; cantidad?: number; total?: number; mercado?: string }
type Box = { id: string; codigo: string; nombre: string; productoFinalId: string; frascosPorCaja: number; activo: boolean; inventario: { id: string; cantidad: number } | null }
type Config = { id: string; productoFinalId: string; nombre: string; unidadesPorLote: number; frascoInventarioId: string; etiquetaInventarioId: string; estucheInventarioId: string; cajaId: string; activo: boolean }
type Line = { id: string; tipo: string; inventarioId: string; productoNombre: string; cantidadCalculada: number; cantidadFinal: number; motivoAjuste: string | null }
type Order = { id: string; modo: string; estado: string; cantidadLotes: number | null; productoFinal: Product; items: Line[]; createdAt: string }
type BoxMovement = { id: string; tipo: string; cantidad: number; delta: number; saldoResultante: number; motivo: string; createdAt: string; usuario: { name: string } }
type Supplies = { frascos: StockItem[]; etiquetas: StockItem[]; estuches: StockItem[]; cajas: Box[] }
const key = ['deposito', 'produccion-multi']
const pendingMovementStorageKey = 'deposito.cajas.movimiento.pending.v1'
type MovementPayload = { claveOperacion: string; tipo: string; cantidad: number; motivo: string }
type PendingMovement = MovementPayload & { cajaId: string }
function readPendingMovement(): PendingMovement | null {
  try {
    const value = sessionStorage.getItem(pendingMovementStorageKey)
    return value ? JSON.parse(value) as PendingMovement : null
  } catch { return null }
}

export default function ProduccionMultiPage() {
  const user = useAuthStore((state) => state.user)
  const manager = can(user, 'deposito', 'ordenes.approve') && user?.apps?.deposito?.rol === 'encargado'
  const query = useQueryClient()
  const [pendingMovement, setPendingMovement] = useState<PendingMovement | null>(() => readPendingMovement())
  const [boxForm, setBoxForm] = useState({ codigo: '', nombre: '', productoFinalId: '', frascosPorCaja: '' })
  const [editingBoxId, setEditingBoxId] = useState<string | null>(null)
  const [movement, setMovement] = useState({ cajaId: pendingMovement?.cajaId ?? '', tipo: pendingMovement?.tipo ?? 'ingreso', cantidad: pendingMovement ? String(pendingMovement.cantidad) : '', motivo: pendingMovement?.motivo ?? '' })
  const [movementKey, setMovementKey] = useState(() => pendingMovement?.claveOperacion ?? crypto.randomUUID())
  const [movementTerminalError, setMovementTerminalError] = useState('')
  const [configForm, setConfigForm] = useState({ productoFinalId: '', nombre: '', unidadesPorLote: '', frascoInventarioId: '', etiquetaInventarioId: '', estucheInventarioId: '', cajaId: '' })
  const [mode, setMode] = useState<'POR_LOTE' | 'MANUAL'>('POR_LOTE')
  const [productId, setProductId] = useState('')
  const [configId, setConfigId] = useState('')
  const [lots, setLots] = useState('1')
  const [manualType, setManualType] = useState('frasco')
  const [manualInventory, setManualInventory] = useState('')
  const [manualQuantity, setManualQuantity] = useState('1')
  const [manualItems, setManualItems] = useState<Array<{ tipo: string; inventarioId: string; cantidad: number }>>([])
  const [adjustments, setAdjustments] = useState<Record<string, { cantidadFinal: string; motivo: string }>>({})
  const [boxHistory, setBoxHistory] = useState<{ name: string; rows: BoxMovement[] } | null>(null)

  const products = useQuery({ queryKey: [...key, 'productos'], queryFn: () => api.get<Product[]>('/produccion-multi/productos') })
  const supplies = useQuery({ queryKey: [...key, 'insumos'], queryFn: () => api.get<Supplies>('/produccion-multi/insumos') })
  const boxes = useQuery({ queryKey: [...key, 'cajas'], queryFn: () => api.get<Box[]>('/produccion-multi/cajas') })
  const configs = useQuery({ queryKey: [...key, 'config'], queryFn: () => api.get<Config[]>('/produccion-multi/configuraciones') })
  const orders = useQuery({ queryKey: [...key, 'orders'], queryFn: () => api.get<Order[]>('/produccion-multi/ordenes') })
  const selectedProductConfigs = useMemo(() => (configs.data ?? []).filter((item) => item.productoFinalId === productId && item.activo), [configs.data, productId])
  const manualOptions = useMemo(() => {
    const data = supplies.data
    if (!data) return []
    if (manualType === 'frasco') return data.frascos.map((item) => ({ id: item.id, label: `${item.articulo} · ${item.total ?? 0}` }))
    if (manualType === 'etiqueta') return data.etiquetas.map((item) => ({ id: item.id, label: `${item.articulo} · ${item.mercado} · ${item.cantidad ?? 0}` }))
    if (manualType === 'estuche') return data.estuches.map((item) => ({ id: item.id, label: `${item.articulo} · ${item.mercado} · ${item.cantidad ?? 0}` }))
    return (data.cajas ?? []).filter((item) => item.inventario).map((item) => ({ id: item.inventario!.id, label: `${item.codigo} ${item.nombre} · ${item.inventario!.cantidad}` }))
  }, [manualType, supplies.data])

  const refresh = () => query.invalidateQueries({ queryKey: key })
  const createBox = useMutation({ mutationFn: () => api.post('/produccion-multi/cajas', { ...boxForm, frascosPorCaja: Number(boxForm.frascosPorCaja) }), onSuccess: () => { setBoxForm({ codigo: '', nombre: '', productoFinalId: '', frascosPorCaja: '' }); refresh() } })
  const saveBox = useMutation({ mutationFn: () => api.patch(`/produccion-multi/cajas/${editingBoxId!}`, { ...boxForm, frascosPorCaja: Number(boxForm.frascosPorCaja) }), onSuccess: () => { setEditingBoxId(null); setBoxForm({ codigo: '', nombre: '', productoFinalId: '', frascosPorCaja: '' }); refresh() } })
  const addMovement = useMutation({ mutationFn: (payload: PendingMovement) => api.post(`/produccion-multi/cajas/${payload.cajaId}/movimientos`, payload), onSuccess: () => { sessionStorage.removeItem(pendingMovementStorageKey); setPendingMovement(null); setMovementTerminalError(''); setMovement({ cajaId: '', tipo: 'ingreso', cantidad: '', motivo: '' }); setMovementKey(crypto.randomUUID()); refresh() }, onError: (cause) => { const isDefinitiveRejection = cause instanceof ApiError && (cause.status === 400 || cause.code === 'STOCK_INSUFICIENTE' || cause.code === 'IDEMPOTENCY_KEY_REUSED'); if (isDefinitiveRejection && cause instanceof ApiError) { sessionStorage.removeItem(pendingMovementStorageKey); setPendingMovement(null); setMovementKey(crypto.randomUUID()); setMovementTerminalError(cause.message) } } })
  const createConfig = useMutation({ mutationFn: () => api.post('/produccion-multi/configuraciones', { ...configForm, unidadesPorLote: Number(configForm.unidadesPorLote) }), onSuccess: () => { setConfigForm({ productoFinalId: '', nombre: '', unidadesPorLote: '', frascoInventarioId: '', etiquetaInventarioId: '', estucheInventarioId: '', cajaId: '' }); refresh() } })
  const toggleBox = useMutation({ mutationFn: (box: Box) => api.patch(`/produccion-multi/cajas/${box.id}/estado`, { activo: !box.activo }), onSuccess: refresh })
  const toggleConfig = useMutation({ mutationFn: (config: Config) => api.patch(`/produccion-multi/configuraciones/${config.id}/estado`, { activo: !config.activo }), onSuccess: refresh })
  const createOrder = useMutation({ mutationFn: () => api.post('/produccion-multi/ordenes', mode === 'POR_LOTE' ? { modo: mode, productoFinalId: productId, configuracionId: configId, cantidadLotes: Number(lots) } : { modo: mode, productoFinalId: productId, items: manualItems }), onSuccess: () => { setManualItems([]); refresh() } })
  const adjustOrder = useMutation({ mutationFn: ({ id, items }: { id: string; items: Array<{ id: string; cantidadFinal: number; motivo: string }> }) => api.patch(`/produccion-multi/ordenes/${id}/items`, { items }), onSuccess: refresh })
  const confirmOrder = useMutation({ mutationFn: (id: string) => api.post(`/produccion-multi/ordenes/${id}/confirmar`, {}), onSuccess: refresh })

  if (products.isLoading || supplies.isLoading || boxes.isLoading || configs.isLoading || orders.isLoading) return <div className="p-6">Cargando producción…</div>
  if (products.isError || supplies.isError || boxes.isError || configs.isError || orders.isError || !products.data || !supplies.data || !boxes.data || !configs.data || !orders.data) return <div className="p-6" role="alert">No se pudo cargar el módulo de producción.</div>
  const optionsFor = (type: string) => type === 'frasco' ? supplies.data!.frascos : type === 'etiqueta' ? supplies.data!.etiquetas : type === 'estuche' ? supplies.data!.estuches : supplies.data!.cajas
  const optionId = (item: StockItem | Box, type: string) => type === 'caja' ? (item as Box).inventario?.id ?? '' : item.id
  const optionLabel = (item: StockItem | Box, type: string) => type === 'caja' ? `${(item as Box).codigo} ${(item as Box).nombre}` : `${(item as StockItem).articulo}${(item as StockItem).mercado ? ` · ${(item as StockItem).mercado}` : ''}`
  const availableFor = (line: Line) => {
    if (line.tipo === 'frasco') return supplies.data!.frascos.find((item) => item.id === line.inventarioId)?.total ?? 0
    if (line.tipo === 'etiqueta') return supplies.data!.etiquetas.find((item) => item.id === line.inventarioId)?.cantidad ?? 0
    if (line.tipo === 'estuche') return supplies.data!.estuches.find((item) => item.id === line.inventarioId)?.cantidad ?? 0
    return supplies.data!.cajas.find((item) => item.inventario?.id === line.inventarioId)?.inventario?.cantidad ?? 0
  }
  return <main className="mx-auto max-w-6xl space-y-6 p-4 md:p-8">
    <header><h1 className="text-2xl font-semibold">Producción multiinsumo</h1><p className="text-sm text-muted-foreground">Prepará las cajas, vinculá insumos y confirmá una salida completa.</p></header>

    {manager && <section className="grid gap-5 lg:grid-cols-2">
      <form className="space-y-3 rounded-xl border p-4" onSubmit={(event) => { event.preventDefault(); editingBoxId ? saveBox.mutate() : createBox.mutate() }}>
        <h2 className="text-lg font-medium">{editingBoxId ? 'Editar caja de embalaje' : 'Nueva caja de embalaje'}</h2>
        <input required aria-label="Código" placeholder="Código / SKU" className="w-full rounded border p-2" value={boxForm.codigo} onChange={(event) => setBoxForm({ ...boxForm, codigo: event.target.value })} />
        <input required aria-label="Nombre" placeholder="Nombre de la caja" className="w-full rounded border p-2" value={boxForm.nombre} onChange={(event) => setBoxForm({ ...boxForm, nombre: event.target.value })} />
        <select required aria-label="Producto terminado" className="w-full rounded border p-2" value={boxForm.productoFinalId} onChange={(event) => setBoxForm({ ...boxForm, productoFinalId: event.target.value })}><option value="">Producto terminado</option>{products.data.map((p) => <option key={p.id} value={p.id}>{p.nombre} · {p.sku}</option>)}</select>
        <input required min="1" type="number" aria-label="Frascos por caja" placeholder="Frascos por caja" className="w-full rounded border p-2" value={boxForm.frascosPorCaja} onChange={(event) => setBoxForm({ ...boxForm, frascosPorCaja: event.target.value })} />
        <div className="flex gap-2"><button className="rounded bg-primary px-4 py-2 text-primary-foreground">{editingBoxId ? 'Guardar cambios' : 'Crear caja (stock inicial 0)'}</button>{editingBoxId && <button type="button" className="rounded border px-4 py-2" onClick={() => { setEditingBoxId(null); setBoxForm({ codigo: '', nombre: '', productoFinalId: '', frascosPorCaja: '' }) }}>Cancelar</button>}</div>
        {createBox.isError && <p role="alert">No se pudo crear la caja.</p>}
        {saveBox.isError && <p role="alert">No se pudo editar la caja; puede tener stock o una receta asociada.</p>}
      </form>

      <form className="space-y-3 rounded-xl border p-4" onSubmit={(event) => { event.preventDefault(); const payload = { ...movement, cantidad: Number(movement.cantidad), claveOperacion: movementKey }; sessionStorage.setItem(pendingMovementStorageKey, JSON.stringify(payload)); setPendingMovement(payload); setMovementTerminalError(''); addMovement.mutate(payload) }}>
        <h2 className="text-lg font-medium">Ingreso o ajuste de cajas</h2>
        <select required disabled={Boolean(pendingMovement)} aria-label="Caja" className="w-full rounded border p-2" value={movement.cajaId} onChange={(event) => setMovement({ ...movement, cajaId: event.target.value })}><option value="">Seleccioná una caja</option>{boxes.data.map((b) => <option key={b.id} value={b.id}>{b.codigo} · {b.inventario?.cantidad ?? 0} disponibles</option>)}</select>
        <select disabled={Boolean(pendingMovement)} aria-label="Tipo de movimiento" className="w-full rounded border p-2" value={movement.tipo} onChange={(event) => setMovement({ ...movement, tipo: event.target.value })}><option value="ingreso">Ingreso</option><option value="ajuste">Ajuste / egreso</option></select>
        <input required disabled={Boolean(pendingMovement)} min="1" type="number" aria-label="Cantidad" placeholder="Cantidad" className="w-full rounded border p-2" value={movement.cantidad} onChange={(event) => setMovement({ ...movement, cantidad: event.target.value })} />
        <input required disabled={Boolean(pendingMovement)} minLength={3} aria-label="Motivo" placeholder="Motivo del movimiento" className="w-full rounded border p-2" value={movement.motivo} onChange={(event) => setMovement({ ...movement, motivo: event.target.value })} />
        <button disabled={addMovement.isPending} className="rounded bg-primary px-4 py-2 text-primary-foreground">{pendingMovement ? 'Reintentar el mismo movimiento' : 'Registrar movimiento'}</button>
        {pendingMovement && <p className="text-sm">Hay un movimiento pendiente de confirmación; conservamos su clave para evitar duplicarlo.</p>}
        {addMovement.isError && pendingMovement && <p role="alert">No se pudo confirmar el movimiento; reintentá el mismo payload para consultar el resultado.</p>}
        {movementTerminalError && <p role="alert">{movementTerminalError} Podés corregir los datos y registrar una operación nueva.</p>}
      </form>

      <form className="space-y-3 rounded-xl border p-4 lg:col-span-2" onSubmit={(event) => { event.preventDefault(); createConfig.mutate() }}>
        <h2 className="text-lg font-medium">Configuración por lote</h2>
        <div className="grid gap-3 md:grid-cols-2">
          <select required aria-label="Producto de configuración" className="rounded border p-2" value={configForm.productoFinalId} onChange={(event) => setConfigForm({ ...configForm, productoFinalId: event.target.value })}><option value="">Producto terminado</option>{products.data.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select>
          <input required aria-label="Nombre de configuración" placeholder="Nombre de configuración / presentación" className="rounded border p-2" value={configForm.nombre} onChange={(event) => setConfigForm({ ...configForm, nombre: event.target.value })} />
          <input required min="1" type="number" aria-label="Unidades por lote" placeholder="Unidades por lote" className="rounded border p-2" value={configForm.unidadesPorLote} onChange={(event) => setConfigForm({ ...configForm, unidadesPorLote: event.target.value })} />
          {(['frasco', 'etiqueta', 'estuche'] as const).map((type) => <select key={type} required aria-label={type} className="rounded border p-2" value={configForm[`${type}InventarioId`]} onChange={(event) => setConfigForm({ ...configForm, [`${type}InventarioId`]: event.target.value })}><option value="">{type}</option>{optionsFor(type).map((item) => <option key={item.id} value={item.id}>{optionLabel(item, type)}</option>)}</select>)}
          <select required aria-label="Caja configurada" className="rounded border p-2" value={configForm.cajaId} onChange={(event) => setConfigForm({ ...configForm, cajaId: event.target.value })}><option value="">Caja de embalaje</option>{boxes.data.filter((b) => b.productoFinalId === configForm.productoFinalId && b.activo).map((b) => <option key={b.id} value={b.id}>{b.codigo} · {b.frascosPorCaja} frascos/caja</option>)}</select>
        </div>
        <button className="rounded bg-primary px-4 py-2 text-primary-foreground">Guardar configuración</button>
        {createConfig.isError && <p role="alert">No se pudo guardar la configuración.</p>}
      </form>
      <section className="space-y-3 rounded-xl border p-4 lg:col-span-2">
        <h2 className="text-lg font-medium">Catálogos y configuraciones</h2>
        <div className="grid gap-3 md:grid-cols-2">
          <div className="space-y-2"><h3 className="font-medium">Cajas</h3>{boxes.data.map((box) => <div key={box.id} className="flex items-center justify-between gap-2 rounded border p-2 text-sm"><span>{box.codigo} · {box.nombre} · {box.inventario?.cantidad ?? 0} unidades · {box.activo ? 'Activa' : 'Inactiva'}</span><div className="flex gap-2"><button className="underline" onClick={() => { setEditingBoxId(box.id); setBoxForm({ codigo: box.codigo, nombre: box.nombre, productoFinalId: box.productoFinalId, frascosPorCaja: String(box.frascosPorCaja) }) }}>Editar</button><button className="underline" onClick={async () => { const rows = await api.get<BoxMovement[]>(`/produccion-multi/cajas/${box.id}/movimientos`); setBoxHistory({ name: box.codigo, rows }) }}>Movimientos</button><button className="underline" onClick={() => toggleBox.mutate(box)}>{box.activo ? 'Desactivar' : 'Activar'}</button></div></div>)}</div>
          <div className="space-y-2"><h3 className="font-medium">Recetas por lote</h3>{configs.data.map((config) => <div key={config.id} className="flex items-center justify-between gap-2 rounded border p-2 text-sm"><span>{config.nombre} · {products.data.find((p) => p.id === config.productoFinalId)?.nombre ?? config.productoFinalId} · {config.activo ? 'Activa' : 'Inactiva'}</span><button className="underline" onClick={() => toggleConfig.mutate(config)}>{config.activo ? 'Desactivar' : 'Activar'}</button></div>)}</div>
        </div>
        {boxHistory && <div className="overflow-x-auto rounded border p-3"><h3 className="mb-2 font-medium">Movimientos · {boxHistory.name}</h3>{boxHistory.rows.length === 0 ? <p className="text-sm">Sin movimientos registrados.</p> : <table className="w-full text-left text-sm"><thead><tr><th>Fecha</th><th>Tipo</th><th>Cantidad</th><th>Saldo</th><th>Motivo</th><th>Usuario</th></tr></thead><tbody>{boxHistory.rows.map((row) => <tr key={row.id} className="border-t"><td>{new Date(row.createdAt).toLocaleString()}</td><td>{row.tipo}</td><td>{row.delta > 0 ? '+' : ''}{row.delta}</td><td>{row.saldoResultante}</td><td>{row.motivo}</td><td>{row.usuario.name}</td></tr>)}</tbody></table>}</div>}
      </section>
    </section>}

    {manager && <section className="space-y-3 rounded-xl border p-4">
      <h2 className="text-lg font-medium">Nueva orden multiinsumo</h2>
      <div className="grid gap-3 md:grid-cols-3">
        <select aria-label="Modo" className="rounded border p-2" value={mode} onChange={(event) => setMode(event.target.value as 'POR_LOTE' | 'MANUAL')}><option value="POR_LOTE">Por lote</option><option value="MANUAL">Manual</option></select>
        <select required aria-label="Producto terminado de la orden" className="rounded border p-2" value={productId} onChange={(event) => { setProductId(event.target.value); setConfigId('') }}><option value="">Producto terminado</option>{products.data.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select>
        {mode === 'POR_LOTE' && <select required aria-label="Configuración" className="rounded border p-2" value={configId} onChange={(event) => setConfigId(event.target.value)}><option value="">Configuración de lote</option>{selectedProductConfigs.map((c) => <option key={c.id} value={c.id}>{c.nombre} · {c.unidadesPorLote} unidades/lote</option>)}</select>}
      </div>
      {mode === 'POR_LOTE' ? <label className="flex items-center gap-2">Cantidad de lotes <input min="1" type="number" className="w-28 rounded border p-2" value={lots} onChange={(event) => setLots(event.target.value)} /></label> : <div className="space-y-3">
        <div className="flex flex-wrap gap-2"><select aria-label="Tipo de insumo manual" className="rounded border p-2" value={manualType} onChange={(event) => { setManualType(event.target.value); setManualInventory('') }}><option value="frasco">Frasco</option><option value="etiqueta">Etiqueta</option><option value="estuche">Estuche</option><option value="caja">Caja</option></select><select aria-label="Insumo manual" className="min-w-56 rounded border p-2" value={manualInventory} onChange={(event) => setManualInventory(event.target.value)}><option value="">Insumo</option>{manualOptions.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select><input aria-label="Cantidad manual" min="1" type="number" className="w-28 rounded border p-2" value={manualQuantity} onChange={(event) => setManualQuantity(event.target.value)} /><button type="button" className="rounded border px-3" onClick={() => { if (manualInventory) { setManualItems([...manualItems, { tipo: manualType, inventarioId: manualInventory, cantidad: Number(manualQuantity) }]); setManualInventory('') } }}>Agregar insumo</button></div>
        <ul className="text-sm">{manualItems.map((item, i) => <li key={`${item.inventarioId}-${i}`}>{item.tipo}: {item.cantidad} <button type="button" className="ml-2 underline" onClick={() => setManualItems(manualItems.filter((_, index) => index !== i))}>Quitar</button></li>)}</ul>
      </div>}
      <button disabled={!productId || createOrder.isPending || (mode === 'POR_LOTE' && !configId) || (mode === 'MANUAL' && manualItems.length === 0)} onClick={() => createOrder.mutate()} className="rounded bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50">Crear borrador</button>
      {createOrder.isError && <p role="alert">No se pudo crear la orden; verificá los datos seleccionados.</p>}
    </section>}

    <section className="space-y-3"><h2 className="text-lg font-medium">Órdenes</h2>
      {orders.data.map((order) => { const hasPendingChanges = order.items.some((line) => adjustments[line.id] && Number(adjustments[line.id]!.cantidadFinal) !== line.cantidadFinal); return <article key={order.id} className="space-y-3 rounded-xl border p-4"><div className="flex flex-wrap items-center justify-between gap-2"><strong>{order.productoFinal.nombre}</strong><span>{order.modo === 'POR_LOTE' ? `${order.cantidadLotes} lote(s)` : 'Manual'} · {order.estado}</span></div>
        <ul className="space-y-2 text-sm">{order.items.map((line) => <li key={line.id} className="flex flex-wrap items-center gap-2"><span className="min-w-44">{line.tipo}: {line.productoNombre} (calculado {line.cantidadCalculada}; disponible {availableFor(line)})</span><input aria-label={`Cantidad final ${line.tipo}`} disabled={!manager || order.estado !== 'solicitada'} min="1" type="number" className="w-28 rounded border p-1" value={adjustments[line.id]?.cantidadFinal ?? String(line.cantidadFinal)} onChange={(event) => setAdjustments({ ...adjustments, [line.id]: { cantidadFinal: event.target.value, motivo: adjustments[line.id]?.motivo ?? '' } })} />{manager && order.estado === 'solicitada' && <input aria-label={`Motivo ajuste ${line.tipo}`} placeholder="Motivo si ajustás" className="rounded border p-1" value={adjustments[line.id]?.motivo ?? ''} onChange={(event) => setAdjustments({ ...adjustments, [line.id]: { cantidadFinal: adjustments[line.id]?.cantidadFinal ?? String(line.cantidadFinal), motivo: event.target.value } })} />}{line.motivoAjuste && <span>Motivo: {line.motivoAjuste}</span>}</li>)}</ul>
        {manager && order.estado === 'solicitada' && <div className="flex flex-wrap gap-2"><button className="rounded border px-3 py-2" disabled={adjustOrder.isPending} onClick={() => { const changed = order.items.filter((line) => Number(adjustments[line.id]?.cantidadFinal ?? line.cantidadFinal) !== line.cantidadFinal); if (changed.every((line) => (adjustments[line.id]?.motivo ?? '').trim().length >= 3)) adjustOrder.mutate({ id: order.id, items: changed.map((line) => ({ id: line.id, cantidadFinal: Number(adjustments[line.id]?.cantidadFinal ?? line.cantidadFinal), motivo: adjustments[line.id]?.motivo ?? '' })) }) }}>Guardar ajustes</button><button className="rounded bg-primary px-3 py-2 text-primary-foreground" disabled={confirmOrder.isPending || hasPendingChanges} onClick={() => confirmOrder.mutate(order.id)}>Confirmar salida completa</button>{hasPendingChanges && <span className="self-center text-sm text-amber-700">Guardá los ajustes antes de confirmar.</span>}</div>}
        {confirmOrder.isError && <p role="alert">No se confirmó: puede faltar stock. No se descontó parcialmente.</p>}
      </article> })}
      {orders.data.length === 0 && <p className="text-sm text-muted-foreground">Todavía no hay órdenes.</p>}
    </section>
  </main>
}
