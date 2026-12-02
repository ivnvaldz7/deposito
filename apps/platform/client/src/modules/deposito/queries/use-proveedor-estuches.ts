import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import type { Mercado } from '../components/inventory-shared/mercados'
import { ordenesKeys } from './use-ordenes'

export interface EntregaEstuches {
  id: string
  cantidad: number
  fechaEntrega: string
  registradoAt: string
  observacion: string | null
  usuario: { name: string }
}

export interface PedidoEstuchesItem {
  id: string
  productoId: string
  nombreProducto: string
  mercado: Mercado
  cantidad: number
  cantidadRecibida: number
  entregas: EntregaEstuches[]
}

export interface PedidoEstuches {
  id: string
  referencia: string | null
  fechaPedido: string
  observacion: string | null
  createdAt: string
  completadoAt: string | null
  usuario: { name: string }
  items: PedidoEstuchesItem[]
}

export interface NuevoPedidoEstuches {
  claveOperacion: string
  referencia?: string
  fechaPedido: string
  observacion?: string
  items: Array<{ productoId: string; mercado: Mercado; cantidad: number }>
}

export interface NuevaEntregaEstuches {
  claveOperacion: string
  itemId: string
  cantidad: number
  fechaEntrega: string
  observacion?: string
  aceptarExcedente: boolean
}

export const proveedorEstuchesKeys = { all: ['deposito', 'proveedor-estuches'] as const }

export function usePedidosEstuches(completados: boolean, pagina: number) {
  return useQuery({
    queryKey: [...proveedorEstuchesKeys.all, { completados, pagina }],
    queryFn: () => api.get<{ items: PedidoEstuches[]; total: number; pagina: number; paginas: number }>(`/proveedor-estuches/pedidos?completados=${completados}&pagina=${pagina}`),
    refetchInterval: 15000,
  })
}

export function useCrearPedidoEstuches() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: NuevoPedidoEstuches) => api.post<PedidoEstuches>('/proveedor-estuches/pedidos', data),
    onSuccess: () => Promise.all([
      qc.invalidateQueries({ queryKey: proveedorEstuchesKeys.all }),
      qc.invalidateQueries({ queryKey: ordenesKeys.all }),
    ]),
  })
}

export function useRegistrarEntregaEstuches(pedidoId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: NuevaEntregaEstuches) => api.post<PedidoEstuches>(`/proveedor-estuches/pedidos/${pedidoId}/entregas`, data),
    onSuccess: () => Promise.all([
      qc.invalidateQueries({ queryKey: proveedorEstuchesKeys.all }),
      qc.invalidateQueries({ queryKey: ordenesKeys.all }),
    ]),
  })
}
