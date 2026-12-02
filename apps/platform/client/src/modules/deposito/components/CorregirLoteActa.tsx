import { createOperationKey } from '@/lib/operation-key'
import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
export function CorregirLoteActa({ actaId, itemId, loteAnterior, onSuccess }: { actaId: string; itemId: string; loteAnterior: string; onSuccess: () => void }) {
  const [loteNuevo, setLoteNuevo] = useState('')
  const [motivo, setMotivo] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const attempt = useRef<{ payload: string; key: string } | null>(null)
  const qc = useQueryClient()
  async function save(event: React.FormEvent) {
    event.preventDefault()
    if (pending) return
    const body = { loteAnterior, loteNuevo: loteNuevo.trim(), motivo: motivo.trim() }
    const payload = JSON.stringify(body)
    setPending(true); setError('')
    try {
      if (attempt.current?.payload !== payload) attempt.current = { payload, key: createOperationKey() }
      await api.post(`/actas/${actaId}/items/${itemId}/corregir-lote`, body, undefined, { headers: { 'Idempotency-Key': attempt.current.key } })
      await Promise.all([qc.invalidateQueries({ queryKey: ['deposito', 'actas'] }), qc.invalidateQueries({ queryKey: ['deposito', 'drogas'] }), qc.invalidateQueries({ queryKey: ['deposito', 'dashboard'] }), qc.invalidateQueries({ queryKey: ['deposito', 'movimientos'] })])
      onSuccess()
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo corregir el lote.') }
    finally { setPending(false) }
  }
  return <form onSubmit={event => void save(event)} className="mt-4 space-y-3 rounded-xl border border-white/10 p-4">
    <h4 className="font-semibold">Corregir lote del ingreso</h4>
    <p className="text-sm text-on-surface-variant">Conserva el ingreso original y registra movimientos compensatorios. Los lotes con consumos u otros movimientos requieren conciliación.</p>
    <label className="block text-sm">Lote correcto<input className="input-field mt-1 w-full" required maxLength={60} value={loteNuevo} onChange={e => setLoteNuevo(e.target.value)} /></label>
    <label className="block text-sm">Motivo de la corrección<textarea className="input-field mt-1 w-full" required minLength={5} maxLength={500} value={motivo} onChange={e => setMotivo(e.target.value)} /></label>
    {error && <p role="alert" className="text-sm text-error">{error}</p>}
    <button type="submit" disabled={pending || !loteNuevo.trim() || loteNuevo.trim() === loteAnterior || motivo.trim().length < 5} className="min-h-11 rounded-xl bg-primary px-4 font-semibold text-on-primary disabled:opacity-50">{pending ? 'Corrigiendo…' : 'Confirmar corrección de lote'}</button>
  </form>
}
