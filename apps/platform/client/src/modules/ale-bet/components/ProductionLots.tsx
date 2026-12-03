import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiClient, ApiError } from '@/lib/api-client'
import { toast } from '@/lib/toast'
import { suggestedLotPrefix } from '../lib/lot-prefix'

const path = '/ale-bet/productos/produccion'
const field = 'input-field mt-1 w-full'
const action = 'min-h-10 rounded-xl border border-outline-variant px-3 text-sm disabled:opacity-50'
const primary = action + ' bg-primary text-on-primary'
const format = (value: number) => value.toLocaleString('es-AR')
type BaseProduct = { id: string; nombre: string; prefijoLote: string | null }
type Row = { key: string; productoId: string; productoBusqueda: string; numero: string; real: string; ubicacion: string }
const originName = (code: string) => code === 'ACONDICIONADO' ? 'Acondicionado' : 'Depósito'

// getRandomValues is available on the warehouse LAN over HTTP.
function identifier() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
}
const blank = (id = ''): Row => ({ key: identifier(), productoId: id, productoBusqueda: '', numero: '', real: '', ubicacion: 'ACONDICIONADO' })

function Modal({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} aria-label={title} onClick={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); close() }}
    className="m-auto max-h-[90dvh] w-[min(94vw,48rem)] overflow-y-auto rounded-2xl border border-outline-variant bg-surface-container p-5 text-on-surface backdrop:bg-black/60">
    <h2 className="mb-4 text-xl font-semibold">{title}</h2>{children}
  </dialog>
}

function useProductionWrite<T extends object>(url: string) {
  const cache = useQueryClient()
  const attempt = useRef({ signature: '', key: '' })
  return useMutation({
    mutationFn: (body: T) => {
      const signature = JSON.stringify([url, body])
      if (signature !== attempt.current.signature) attempt.current = { signature, key: identifier() }
      return apiClient.post(url, body, undefined, { headers: { 'Idempotency-Key': attempt.current.key } })
    },
    onSuccess: () => {
      attempt.current = { signature: '', key: '' }
      return cache.invalidateQueries({ queryKey: ['ale-bet'] })
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) void cache.invalidateQueries({ queryKey: ['ale-bet','produccion'] })
    },
  })
}

export function ProductionLots({ initialProduct, close }: { initialProduct?: string; close: () => void }) {
  const catalog = useQuery({ queryKey: ['ale-bet','produccion','catalogo'], queryFn: () => apiClient.get<BaseProduct[]>(path + '/catalogo') })
  const [rows, setRows] = useState(() => [blank(initialProduct)])
  const [month, setMonth] = useState('')
  const [review, setReview] = useState(false)
  const [error, setError] = useState('')
  const products = catalog.data ?? []
  const write = useProductionWrite(path + '/altas')
  const update = (key: string, changes: Partial<Row>) => setRows(list => list.map(r => r.key === key ? { ...r, ...changes } : r))
  function check() {
    const seen = new Set<string>()
    for (const r of rows) {
      const product = products.find(p => p.id === r.productoId)
      if (!product) return 'Elegí un producto base en cada renglón.'
      if (product.prefijoLote && r.numero.match(/^[A-Z]+/)?.[0] !== product.prefijoLote) return 'Revisá el prefijo del lote de ' + product.nombre
      const pair = JSON.stringify([r.productoId,r.numero])
      if (seen.has(pair)) return 'El lote ' + r.numero + ' está repetido para ' + product.nombre
      seen.add(pair)
    }
    return ''
  }
  async function confirm() {
    try {
      await write.mutateAsync({ mes: month, lineas: rows.map(r => ({ productoId: r.productoId, numero: r.numero,
        real: Number(r.real), ubicacion: r.ubicacion })) })
      toast.success('Ingreso de producción registrado')
      close()
    } catch { /* Mutation error stays in the dialog for a retry. */ }
  }
  return <Modal title={review ? 'Revisar ingreso' : 'Nuevo lote de producción'} close={() => { if (!write.isPending) close() }}>
    <form className="space-y-4" onSubmit={e => { e.preventDefault(); if (write.isPending) return
      if (review) { void confirm(); return }
      const problem = check(); setError(problem); if (!problem) setReview(true)
    }}>
      {review ? <div className="space-y-3">
        <p>Producción {month.split('-').reverse().join('/')} · Vencimiento {month.slice(5)}/{Number(month.slice(0,4))+2}</p>
        {rows.map(r => <section key={r.key} className="rounded-xl border border-outline-variant p-3"><strong>{products.find(p => p.id === r.productoId)?.nombre} · {r.numero}</strong>
          <p>{format(+r.real)} unidades → {originName(r.ubicacion)}</p>
        </section>)}</div> : <>
        <label className="block">Mes de producción<input autoFocus required className={field} type="month" value={month} onChange={e => setMonth(e.target.value)} /></label>
        {rows.map((r,i) => <fieldset key={r.key} className="grid gap-3 rounded-xl border border-outline-variant p-3 sm:grid-cols-2">
          <legend className="px-1 text-sm">Producto {i+1}</legend>
          <label>Producto y presentación<input className={field} required list={`productos-${r.key}`} autoComplete="off" placeholder="Buscar producto" value={r.productoBusqueda} onChange={e => {
            const productoBusqueda = e.target.value
            const product = products.find(p => p.nombre.toLocaleLowerCase() === productoBusqueda.trim().toLocaleLowerCase())
            update(r.key, { productoBusqueda, productoId: product?.id ?? '', numero: product ? (product.prefijoLote || suggestedLotPrefix(product.nombre)) : '' })
          }}/><datalist id={`productos-${r.key}`}>{products.map(p => <option key={p.id} value={p.nombre} />)}</datalist></label>
          <label>Número de lote<input className={field} required pattern="[A-Z]{1,12}[0-9]+" maxLength={60} placeholder="Ingresá el número" value={r.numero} onChange={e => update(r.key,{ numero:e.target.value.trim().toUpperCase() })}/></label>
          <label>Cantidad (uds)<input className={field} required type="number" inputMode="numeric" min="1" max="2147483647" step="1" value={r.real} onChange={e=>update(r.key,{real:e.target.value})}/></label>
          <label>Ubicación<select className={field} value={r.ubicacion} onChange={e=>update(r.key,{ubicacion:e.target.value})}><option value="ACONDICIONADO">Acondicionado</option><option value="DEPOSITO">Depósito</option></select></label>
          <div className="flex flex-wrap items-end justify-end gap-3">
            {rows.length>1 && <button type="button" className={action} onClick={()=>setRows(rows.filter(row=>row.key!==r.key))}>Quitar renglón</button>}</div>
        </fieldset>)}
        <button className={action} type="button" disabled={rows.length>=50} onClick={()=>setRows([...rows,blank()])}>+ Agregar renglón</button>
      </>}
      {(error || write.error || catalog.error) && <p role="alert" className="text-error">{error || write.error?.message || catalog.error?.message}</p>}
      {catalog.isPending && <p>Cargando productos…</p>}
      <div className="flex justify-end gap-2">
        <button className={action} type="button" disabled={write.isPending} onClick={()=>{ if (review) {setReview(false);write.reset()} else close() }}>{review?'Volver a editar':'Cancelar'}</button>
        <button className={primary} disabled={!products.length || write.isPending}>{review?'Confirmar ingreso':'Revisar ingreso'}</button>
      </div>
    </form>
  </Modal>
}

