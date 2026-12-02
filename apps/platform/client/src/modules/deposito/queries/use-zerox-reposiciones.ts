import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { ordenesKeys } from './use-ordenes'
import { crearClaveOperacion, type ZeroxCategoria } from './use-zerox'

export type EstadoReposicionZerox = 'solicitada' | 'despacho_parcial' | 'en_transito' | 'parcialmente_recibida' | 'recibida' | 'cancelada'
export type FiltroReposicionZerox = 'pendientes' | 'completadas' | 'canceladas' | 'todas'

export interface EventoReposicionZerox {
  id: string
  tipo: 'despacho' | 'recepcion'
  cantidad: number
  fecha: string
  registradoAt: string
  observacion: string | null
  usuario: { name: string }
  zeroxMovimientoId: string | null
  actaItem: { id: string; actaId: string } | null
}

export interface ItemReposicionZerox {
  id: string
  productoId: string
  nombreProducto: string
  categoria: ZeroxCategoria
  cantidadSolicitada: number
  cantidadDespachada: number
  cantidadRecibida: number
  cantidadPendienteDespacho: number
  cantidadPendienteRecepcion: number
  estado: EstadoReposicionZerox
  eventos: EventoReposicionZerox[]
}

export interface PedidoReposicionZerox {
  id: string
  referencia: string | null
  fechaPedido: string
  observacion: string | null
  createdAt: string
  completadaAt: string | null
  canceladaAt: string | null
  motivoCancelacion: string | null
  estado: EstadoReposicionZerox
  cantidadSolicitada: number
  cantidadDespachada: number
  cantidadRecibida: number
  usuario: { name: string }
  canceladaPor: { name: string } | null
  items: ItemReposicionZerox[]
}

export interface NuevaReposicionZerox {
  claveOperacion: string
  referencia?: string
  fechaPedido: string
  observacion?: string
  items: Array<{ productoId: string; cantidad: number }>
}

export interface EventoReposicionInput {
  claveOperacion: string
  itemId: string
  cantidad: number
  fecha: string
  observacion?: string
}

export const zeroxReposicionesKeys = { all: ['deposito', 'zerox-reposiciones'] as const }

function useInvalidarReposiciones() {
  const qc = useQueryClient()
  return () => Promise.all([
    qc.invalidateQueries({ queryKey: zeroxReposicionesKeys.all }),
    qc.invalidateQueries({ queryKey: ['deposito', 'zerox'] }),
    qc.invalidateQueries({ queryKey: ordenesKeys.all }),
  ])
}

export function useReposicionesZerox(estado: FiltroReposicionZerox, pagina = 1) {
  return useQuery({
    queryKey: [...zeroxReposicionesKeys.all, { estado, pagina }],
    queryFn: () => api.get<{ items: PedidoReposicionZerox[]; total: number; pagina: number; paginas: number }>(`/zerox/reposiciones?estado=${estado}&pagina=${pagina}`),
    refetchInterval: 15000,
  })
}

export function useCrearReposicionZerox() {
  const invalidar = useInvalidarReposiciones()
  return useMutation({
    mutationFn: (data: NuevaReposicionZerox) => api.post<PedidoReposicionZerox>('/zerox/reposiciones', data),
    onSuccess: invalidar,
  })
}

export function useDespacharReposicionZerox(pedidoId: string) {
  const invalidar = useInvalidarReposiciones()
  return useMutation({
    mutationFn: (data: EventoReposicionInput) => api.post<PedidoReposicionZerox>(`/zerox/reposiciones/${pedidoId}/despachos`, data),
    onSuccess: invalidar,
  })
}

export function useRecibirReposicionZerox(pedidoId: string) {
  const invalidar = useInvalidarReposiciones()
  return useMutation({
    mutationFn: (data: EventoReposicionInput & { lote?: string }) => api.post<PedidoReposicionZerox>(`/zerox/reposiciones/${pedidoId}/recepciones`, data),
    onSuccess: invalidar,
  })
}

export function useCancelarReposicionZerox(pedidoId: string) {
  const invalidar = useInvalidarReposiciones()
  return useMutation({
    mutationFn: (data: { claveOperacion: string; motivo: string }) => api.post<PedidoReposicionZerox>(`/zerox/reposiciones/${pedidoId}/cancelar`, data),
    onSuccess: invalidar,
  })
}

export { crearClaveOperacion }
