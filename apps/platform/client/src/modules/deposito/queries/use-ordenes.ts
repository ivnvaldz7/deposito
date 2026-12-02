import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import type { Mercado } from '../components/inventory-shared/mercados'
import { dashboardKeys } from './use-dashboard'
import { movimientosKeys } from './use-movimientos'
import { drogasKeys } from './use-drogas'
import { estuchesKeys } from './use-estuches'
import { etiquetasKeys } from './use-etiquetas'
import { frascosKeys } from './use-frascos'
import { materialesEmpaqueKeys } from './use-materiales-empaque'

export type { Mercado } from '../components/inventory-shared/mercados'

export type Categoria = 'droga' | 'estuche' | 'etiqueta' | 'frasco' | 'material_empaque'
export type EstadoOrden = 'solicitada' | 'aprobada' | 'ejecutada' | 'completada' | 'rechazada'
export interface OrdenProduccion {
  id: string
  categoria: Categoria
  productoId?: string | null
  productoNombre: string
  mercado?: Mercado | null
  cantidad: number
  cantidadEntregada?: number
  grupoId?: string | null
  estado: EstadoOrden
  solicitante: { id: string; name: string; role: string }
  aprobador: { id: string; name: string } | null
  motivoRechazo?: string | null
  motivoAjuste?: string | null
  ajustadoPor?: string | null
  ajustadoAt?: string | null
  createdAt: string
}

export type OrdenInput = {
  categoria: Categoria
  productoId: string
  cantidad: number
  mercado?: Mercado
}

export type SolicitudOrdenes = { grupoId: string; ordenes: OrdenProduccion[] }
export type AprobacionOrden = {
  orden: OrdenProduccion
  cantidadDescontada: number
  cantidadEntregada: number
  pendiente: number
}

export type RegularizacionOrden = {
  orden: OrdenProduccion
  diferenciaEntregada: number
  diferenciaStock: number
}

export type LoteDisponibleOrden = {
  id: string
  lote: string | null
  vencimiento: string | null
  cantidad: number
}

export type CoberturaOrdenInput = { categoria: Categoria; productoId: string; mercado?: Mercado; ordenId?: string }
export type CoberturaOrden = CoberturaOrdenInput & {
  stockLocal: number
  demandaPrevia: number
  disponibleEstimado: number
  saldoZerox: number | null
  pendienteEsteban: number | null
}

export const ordenesKeys = {
  all: ['deposito', 'ordenes'] as const,
  list: (filters?: { estado?: string; archivadas?: boolean }) => [...ordenesKeys.all, 'list', filters] as const,
  lotes: (id: string) => [...ordenesKeys.all, 'lotes', id] as const,
  coberturas: (items: CoberturaOrdenInput[]) => [...ordenesKeys.all, 'coberturas', items] as const,
}

export function useCoberturasOrdenes(items: CoberturaOrdenInput[]) {
  return useQuery({
    queryKey: ordenesKeys.coberturas(items),
    queryFn: () => api.post<CoberturaOrden[]>('/ordenes/coberturas', { items }),
    enabled: items.length > 0,
    refetchInterval: 15000,
  })
}

export function useOrdenes(filters?: { estado?: string; archivadas?: boolean }) {
  const params = new URLSearchParams()
  if (filters?.estado) params.set('estado', filters.estado)
  if (filters?.archivadas) params.set('archivadas', 'true')
  const qs = params.toString()
  return useQuery({
    queryKey: ordenesKeys.list(filters),
    queryFn: () => api.get<OrdenProduccion[]>(`/ordenes${qs ? `?${qs}` : ''}`),
  })
}

export function useCreateOrden() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: { items: OrdenInput[] }) => api.post<SolicitudOrdenes>('/ordenes', data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ordenesKeys.all }),
  })
}

export function useAgregarProductosOrden() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, items }: { id: string; items: OrdenInput[] }) =>
      api.post<SolicitudOrdenes>(`/ordenes/${id}/items`, { items }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ordenesKeys.all }),
  })
}

export function useActualizarCantidadOrden() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, cantidad }: { id: string; cantidad: number }) =>
      api.patch<OrdenProduccion>(`/ordenes/${id}`, { cantidad }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ordenesKeys.all }),
  })
}

export function useQuitarOrden() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.del(`/ordenes/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ordenesKeys.all }),
  })
}

export function useOrdenLotesDisponibles(id?: string) {
  return useQuery({
    queryKey: ordenesKeys.lotes(id ?? ''),
    queryFn: () => api.get<LoteDisponibleOrden[]>(`/ordenes/${id}/lotes-disponibles`),
    enabled: Boolean(id),
  })
}

export function useAprobarOrden() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, loteIdPreferido, cantidadParcialConfirmada, cantidadEntregaSolicitada }: { id: string; loteIdPreferido?: string; cantidadParcialConfirmada?: number; cantidadEntregaSolicitada?: number }) =>
      loteIdPreferido || cantidadParcialConfirmada !== undefined || cantidadEntregaSolicitada !== undefined
        ? api.post<AprobacionOrden>(`/ordenes/${id}/aprobar`, { ...(loteIdPreferido ? { loteIdPreferido } : {}), ...(cantidadParcialConfirmada !== undefined ? { cantidadParcialConfirmada } : {}), ...(cantidadEntregaSolicitada !== undefined ? { cantidadEntregaSolicitada } : {}) })
        : api.post<AprobacionOrden>(`/ordenes/${id}/aprobar`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ordenesKeys.all })
      qc.invalidateQueries({ queryKey: dashboardKeys.all })
      qc.invalidateQueries({ queryKey: movimientosKeys.all })
      qc.invalidateQueries({ queryKey: drogasKeys.all })
      qc.invalidateQueries({ queryKey: estuchesKeys.all })
      qc.invalidateQueries({ queryKey: etiquetasKeys.all })
      qc.invalidateQueries({ queryKey: frascosKeys.all })
      qc.invalidateQueries({ queryKey: materialesEmpaqueKeys.all })
    },
  })
}

export function useRegularizarOrden() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, cantidadEntregada, motivo }: { id: string; cantidadEntregada: number; motivo: string }) =>
      api.post<RegularizacionOrden>(`/ordenes/${id}/regularizar`, { cantidadEntregada, motivo }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ordenesKeys.all })
      qc.invalidateQueries({ queryKey: dashboardKeys.all })
      qc.invalidateQueries({ queryKey: movimientosKeys.all })
      qc.invalidateQueries({ queryKey: drogasKeys.all })
      qc.invalidateQueries({ queryKey: estuchesKeys.all })
      qc.invalidateQueries({ queryKey: etiquetasKeys.all })
      qc.invalidateQueries({ queryKey: frascosKeys.all })
      qc.invalidateQueries({ queryKey: materialesEmpaqueKeys.all })
    },
  })
}

export function useRechazarOrden() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, motivo }: { id: string; motivo?: string }) =>
      api.put(`/ordenes/${id}/rechazar`, motivo ? { motivoRechazo: motivo } : {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ordenesKeys.all }),
  })
}
