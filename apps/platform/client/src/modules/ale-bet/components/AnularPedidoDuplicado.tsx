import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, apiClient } from '@/lib/api-client'
import { useAuthStore } from '@/stores/auth-store'
import { can } from '@/lib/permissions'
import { Button } from '@/components/ui/Button'
import { toast } from '@/lib/toast'
import type { Pedido } from '../lib/api'
import { BottomSheet } from './BottomSheet'

interface Preview {
  version: number
  fingerprint: string
  productos: Array<{ productoId: string; nombre: string; cantidad: number }>
  totalUnidades: number
  reservasALiberar: number
  bloqueo: string | null
  originales: Array<{ id: string; numero: string; createdAt: string }>
}

interface CancellationResult { pedido: Pedido; unidadesRepuestas: number }

export function AnularPedidoDuplicado({ pedido }: { pedido: Pedido }) {
  const user = useAuthStore((state) => state.user)
  const role = user?.apps?.['ale-bet']?.rol
  const allowed = (role === 'admin' || role === 'encargado') && can(user, 'ale-bet', 'pedidos.return') && !pedido.esRemitoManual
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [originalId, setOriginalId] = useState('')
  const [motivo, setMotivo] = useState('Pedido cargado por duplicado')
  const [confirmed, setConfirmed] = useState(false)
  const requestKey = useRef<{ signature: string; key: string } | null>(null)
  const path = `/ale-bet/pedidos/${pedido.id}/anular-duplicado`
  const preview = useQuery({ queryKey: ['ale-bet', 'anular-duplicado', pedido.id, pedido.version], queryFn: () => apiClient.get<Preview>(path), enabled: open && allowed && pedido.estado !== 'CANCELADO', staleTime: 0, refetchOnWindowFocus: false, retry: false })
  const mutation = useMutation({
    mutationFn: async () => {
      if (!preview.data) throw new Error('Actualizá la vista previa antes de anular')
      const body = { originalId, expectedVersion: preview.data.version, fingerprint: preview.data.fingerprint, motivo: motivo.trim(), sinSegundaEntregaFisica: true }
      const signature = JSON.stringify(body)
      if (requestKey.current?.signature !== signature) requestKey.current = { signature, key: globalThis.crypto?.randomUUID?.() ?? `duplicate-${Date.now()}-${Math.random().toString(36).slice(2)}` }
      return apiClient.post<CancellationResult>(path, body, undefined, { headers: { 'Idempotency-Key': requestKey.current.key } })
    },
    onSuccess: (result) => {
      qc.setQueryData(['ale-bet', 'pedidos', 'detail', pedido.id], result.pedido)
      void qc.invalidateQueries({ queryKey: ['ale-bet'] })
      setOpen(false)
      toast.success(`Duplicado anulado. Se repusieron ${result.unidadesRepuestas} unidades.`)
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) {
        setConfirmed(false)
        requestKey.current = null
        void preview.refetch()
        void qc.invalidateQueries({ queryKey: ['ale-bet', 'pedidos', 'detail', pedido.id] })
      }
    },
  })

  if (pedido.estado === 'CANCELADO') {
    const record = pedido.auditorias?.find((entry) => entry.accion === 'PEDIDO_DUPLICADO_ANULADO')?.nuevo
    const responsible = typeof record === 'object' && record !== null && 'anuladoPor' in record && typeof record.anuladoPor === 'string' ? record.anuladoPor : null
    const returned = typeof record === 'object' && record !== null && 'unidadesRepuestas' in record && typeof record.unidadesRepuestas === 'number' ? record.unidadesRepuestas : null
    return <section role="status" className="mb-4 rounded-xl border border-error/30 bg-error/5 p-4"><p className="font-semibold text-error">Pedido anulado</p><p className="mt-1 text-sm text-on-surface-variant">{pedido.motivoCancelacion}</p>{responsible && <p className="mt-1 text-sm">Responsable: {responsible}</p>}{returned !== null && <p className="mt-1 text-sm">Stock repuesto: {returned} unidades.</p>}{pedido.canceladoAt && <p className="mt-1 text-xs text-on-surface-variant">{new Date(pedido.canceladoAt).toLocaleString('es-AR')}</p>}</section>
  }
  if (!allowed) return null

  function close() { if (!mutation.isPending) setOpen(false) }
  const ready = preview.data && !preview.isFetching && !preview.isError && !preview.data.bloqueo && originalId && motivo.trim().length >= 3 && confirmed
  return <>
    <div className="mb-3 flex justify-end"><Button variant="outline" onClick={() => { mutation.reset(); setConfirmed(false); setOriginalId(''); setOpen(true) }} className="text-error">Anular pedido duplicado</Button></div>
    <BottomSheet open={open} onClose={close} title="Anular pedido duplicado" desktop="modal" footer={<div className="flex gap-3"><Button variant="outline" onClick={close} disabled={mutation.isPending} className="flex-1">Volver</Button><Button onClick={() => mutation.mutate()} disabled={!ready} loading={mutation.isPending} className="flex-1">Anular y reponer stock</Button></div>}>
      <div className="space-y-4 py-4">
        <p className="text-sm text-on-surface-variant">Se anulará <strong>{pedido.numero}</strong> de <strong>{pedido.cliente.nombre}</strong>. Quedará registrado en el historial, con el motivo y el usuario responsable.</p>
        {preview.isFetching && <p role="status">Consultando los descuentos reales del pedido...</p>}
        {preview.error && <p role="alert" className="text-sm text-error">{preview.error.message}</p>}
        {preview.data && <>
          <label className="block text-sm font-medium">Pedido original que se conserva<select aria-label="Pedido original que se conserva" value={originalId} onChange={(event) => { setOriginalId(event.target.value); setConfirmed(false) }} className="input-field mt-2 w-full"><option value="">Seleccioná el pedido original</option>{preview.data.originales.map((original) => <option key={original.id} value={original.id}>{original.numero} · {new Date(original.createdAt).toLocaleString('es-AR')}</option>)}</select></label>
          {preview.data.originales.length === 0 && <p className="text-sm text-warning">No hay otro pedido del mismo cliente con los mismos productos y cantidades.</p>}
          <section className="rounded-lg border border-white/10 p-3"><p className="text-sm font-semibold">Stock que vuelve a sus lotes originales: {preview.data.totalUnidades} unidades</p>{preview.data.productos.length > 0 ? <ul className="mt-2 space-y-1 text-sm">{preview.data.productos.map((item) => <li key={item.productoId}>{item.nombre}: <strong>{item.cantidad} un</strong></li>)}</ul> : <p className="mt-2 text-sm text-on-surface-variant">No hay unidades descontadas pendientes de devolver.</p>}{preview.data.reservasALiberar > 0 && <p className="mt-2 text-sm">También se liberan {preview.data.reservasALiberar} unidades reservadas.</p>}</section>
          {preview.data.bloqueo && <p role="alert" className="text-sm text-error">{preview.data.bloqueo}</p>}
        </>}
        <label className="block text-sm font-medium">Motivo de la anulación<textarea aria-label="Motivo de la anulación" value={motivo} onChange={(event) => setMotivo(event.target.value)} maxLength={500} rows={3} className="input-field mt-2 w-full" /></label>
        <label className="flex items-start gap-3 text-sm"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} className="mt-1" />Confirmo que fue una carga duplicada y no hubo una segunda entrega física.</label>
        {mutation.error && <p role="alert" className="text-sm text-error">{mutation.error.message}</p>}
      </div>
    </BottomSheet>
  </>
}
