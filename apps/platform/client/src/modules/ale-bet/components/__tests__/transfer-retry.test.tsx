import { it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { GestionarStockModal } from '../GestionarStockModal'
import { aleBetApi } from '../../lib/api'
vi.mock('../../lib/api', () => ({
  aleBetApi: {
    stock: { transferir: vi.fn(), transferRules: vi.fn() },
    productos: { lotes: { update: vi.fn() }, stock: { get: vi.fn(), lotes: { create: vi.fn(), ajuste: vi.fn(), ingreso: vi.fn() } } },
  },
}))
beforeEach(() => { sessionStorage.clear(); vi.clearAllMocks() })
it('conserva la clave al cerrar y reabrir después de perder la respuesta', async () => {
  vi.mocked(aleBetApi.stock.transferRules).mockResolvedValue({ rules: [] })
  vi.mocked(aleBetApi.productos.stock.get).mockResolvedValue({
    producto: { id: 'p1', nombre: 'Test' },
    lotes: [{ id: 'l1', numero: 'L01', activo: true, fechaProduccion: null, fechaVencimiento: null, stockTotal: 100, stockDeposito: 80, stockAcondicionado: 20 }],
    ubicaciones: [{ id: 'u1', codigo: 'DEPOSITO', nombre: 'Depósito' }, { id: 'u2', codigo: 'ACONDICIONADO', nombre: 'Acondicionado' }],
  })
  vi.mocked(aleBetApi.stock.transferir).mockRejectedValue(new Error('Respuesta perdida después del commit simulado'))
  const content = <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <GestionarStockModal producto={{ id: 'p1', nombre: 'Test', sku: 'T1', stockMinimo: 0, activo: true, unidadesPorCaja: 1, stock: 100, fisico: 100, reservado: 0, disponible: 100, stockTotal: 100, stockDeposito: 80, stockAcondicionado: 20, stockBajo: false }} onClose={vi.fn()} />
  </QueryClientProvider>
  const view = render(content)
  fireEvent.click(await screen.findByRole('button', { name: 'Seleccionar lote L01' }))
  fireEvent.click(screen.getByRole('button', { name: 'Enviar a depósito' }))
  fireEvent.change(screen.getByLabelText('Cantidad a transferir'), { target: { value: '10' } })
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar transferencia' }))
  await screen.findByText('Respuesta perdida después del commit simulado')
  view.unmount()
  render(content)
  fireEvent.click(await screen.findByRole('button', { name: 'Seleccionar lote L01' }))
  fireEvent.click(screen.getByRole('button', { name: 'Enviar a depósito' }))
  fireEvent.change(screen.getByLabelText('Cantidad a transferir'), { target: { value: '10' } })
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar transferencia' }))
  await waitFor(() => expect(aleBetApi.stock.transferir).toHaveBeenCalledTimes(2))
  const calls = vi.mocked(aleBetApi.stock.transferir).mock.calls
  expect(calls[0][0]).toEqual(calls[1][0])
  expect(calls[1][1]?.idempotencyKey).toBe(calls[0][1]?.idempotencyKey)
})
