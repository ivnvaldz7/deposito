import { useMutation, useQueryClient } from '@tanstack/react-query'
import { aleBetApi } from '../lib/api'
import type { EmitirRemitoInput, AnularRemitoInput, PedidoDisponibilidadStock } from '../lib/api'
import { pedidosKeys } from './use-pedidos'
import { stockKeys } from './use-stock'
import { dashboardKeys } from './use-dashboard'

export const remitosKeys = {
  all: ['ale-bet', 'remitos'] as const,
}

export function useEmitirRemito() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ pedidoId, idempotencyKey, ...data }: { pedidoId: string; idempotencyKey?: string } & EmitirRemitoInput) =>
      aleBetApi.remitos.emitir(pedidoId, data, idempotencyKey ? { idempotencyKey } : undefined),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: pedidosKeys.all })
      qc.invalidateQueries({ queryKey: remitosKeys.all })
    },
  })
}

export function useAnularRemito() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ pedidoId, remitoId, idempotencyKey, ...data }: { pedidoId: string; remitoId: string; idempotencyKey?: string } & AnularRemitoInput) =>
      aleBetApi.remitos.anular(pedidoId, remitoId, data, idempotencyKey ? { idempotencyKey } : undefined),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: pedidosKeys.all })
      qc.invalidateQueries({ queryKey: remitosKeys.all })
    },
  })
}

export function useAprobarDescuentoRemito() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ pedidoId, remitoId, expectedVersion, selecciones, transferencias, idempotencyKey }: { pedidoId: string; remitoId: string; expectedVersion: number; selecciones: PedidoDisponibilidadStock['allocations']; transferencias: PedidoDisponibilidadStock['transferencias']; idempotencyKey?: string }) =>
      aleBetApi.remitos.aprobarDescuento(pedidoId, remitoId, { expectedVersion, selecciones, transferencias }, idempotencyKey ? { idempotencyKey } : undefined),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: pedidosKeys.all })
      qc.invalidateQueries({ queryKey: remitosKeys.all })
    },
  })
}

export function useCompletarFaltantesPedido() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ pedidoId, expectedVersion, fingerprint, selecciones, transferencias, idempotencyKey }: { pedidoId: string; expectedVersion: number; fingerprint: string; selecciones: PedidoDisponibilidadStock['allocations']; transferencias: PedidoDisponibilidadStock['transferencias']; idempotencyKey?: string }) =>
      aleBetApi.remitos.completarFaltantes(pedidoId, { expectedVersion, fingerprint, selecciones, transferencias }, idempotencyKey ? { idempotencyKey } : undefined),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: pedidosKeys.all })
      qc.invalidateQueries({ queryKey: remitosKeys.all })
      qc.invalidateQueries({ queryKey: ['ale-bet', 'productos'] })
      qc.invalidateQueries({ queryKey: stockKeys.all })
      qc.invalidateQueries({ queryKey: dashboardKeys.all })
    },
  })
}

export async function descargarRemitoPdf(pedidoId: string, remitoId?: string): Promise<void> {
  const blob = remitoId ? await aleBetApi.remitos.pdfPorId(pedidoId, remitoId) : await aleBetApi.remitos.pdf(pedidoId)
  const url = window.URL.createObjectURL(blob)
  window.open(url, '_blank')
  window.setTimeout(() => window.URL.revokeObjectURL(url), 60_000)
}
