import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { aleBetApi } from '../lib/api'
import type { ClienteUpdateInput } from '../lib/api'
import { pedidosKeys } from './use-pedidos'
import { dashboardKeys } from './use-dashboard'

export const clientesKeys = {
  all: ['ale-bet', 'clientes'] as const,
  list: (incluirInactivos = false) => [...clientesKeys.all, 'list', incluirInactivos] as const,
}

export function useClientes(incluirInactivos = false) {
  return useQuery({
    queryKey: clientesKeys.list(incluirInactivos),
    queryFn: () => aleBetApi.clientes.list(incluirInactivos),
  })
}

export function useCreateCliente() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: { nombre: string; contacto?: string; referencia?: string; direccion?: string; localidad?: string; provincia?: string; cuit?: string; condicionIva?: string; condicionVenta?: string; transportistaPredeterminadoId?: string | null }) =>
      aleBetApi.clientes.create(data),
    onSuccess: () => qc.invalidateQueries({ queryKey: clientesKeys.all }),
  })
}

export function useUpdateCliente() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string } & ClienteUpdateInput) =>
      aleBetApi.clientes.update(id, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: clientesKeys.all })
      // Pedido, dashboard y etiquetas consumen `pedido.cliente`. Al refrescar
      // estas consultas, una corrección de datos se refleja en todos los
      // pedidos asociados sin duplicar información del cliente.
      qc.invalidateQueries({ queryKey: pedidosKeys.all })
      qc.invalidateQueries({ queryKey: dashboardKeys.all })
    },
  })
}
