import { describe, beforeEach, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithQueryClient as render } from '@/test-utils'
import ZeroxPage from '../ZeroxPage'
import { api } from '../../lib/api'
import { completePendingZeroxOperation, pendingZeroxOperation, restorePendingZeroxOperation } from '../../queries/pending-zerox-operation'

vi.mock('@/stores/auth-store', () => ({ useAuthStore: (selector: (state: { user: { apps: { deposito: { rol: string; activo: boolean } } } }) => unknown) => selector({ user: { apps: { deposito: { rol: 'encargado', activo: true } } } }) }))
vi.mock('@/lib/permissions', () => ({ can: () => true }))
vi.mock('../../lib/api', () => ({ api: { get: vi.fn(), post: vi.fn(), getBlob: vi.fn() }, ApiError: class ApiError extends Error {} }))
vi.mock('../../lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const frasco = { productoId: '11111111-1111-4111-8111-111111111111', nombre: 'PVC 200 ML', codigo: 'ENV001', categoria: 'frasco', activo: true, permiteIngreso: true, saldo: 10 }
const tapa = { productoId: '22222222-2222-4222-8222-222222222222', nombre: 'TAPA VERDE', codigo: 'TAP001', categoria: 'tapa', activo: true, permiteIngreso: true, saldo: 0 }

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  vi.mocked(api.get).mockImplementation((path) => Promise.resolve(path.startsWith('/zerox/saldos') ? path.includes('tapa') ? [tapa] : [frasco] : { items: [], total: 0, pagina: 1, paginas: 0 }) as never)
})

describe('ZEROX', () => {
  it('recupera la misma recepción y clave después de desmontar el panel', () => {
    const payload = { itemId: 'item-1', cantidad: 3, fecha: '2026-12-01' }
    const primera = pendingZeroxOperation('actor-1', 'recepcion', payload)
    const recuperada = restorePendingZeroxOperation<typeof payload>('actor-1', 'recepcion', 'item-1')
    expect(recuperada).toEqual(primera)
    completePendingZeroxOperation('actor-1', 'recepcion', payload)
    expect(restorePendingZeroxOperation<typeof payload>('actor-1', 'recepcion', 'item-1')).toBeNull()
  })

  it('reanuda desde la lista una recepción ya completada con el pendiente actualizado a cero', async () => {
    const original = pendingZeroxOperation('sesion-desconocida', 'recepcion', { itemId: 'item-1', cantidad: 12, fecha: '2026-12-01' })
    vi.mocked(api.get).mockImplementation((path) => Promise.resolve(path.startsWith('/zerox/reposiciones') ? {
      items: [{ id: 'pedido-1', referencia: 'RZ-1', fechaPedido: '2026-12-01', observacion: null, createdAt: '2026-12-01T00:00:00.000Z', completadaAt: '2026-12-01T00:01:00.000Z', canceladaAt: null, motivoCancelacion: null, estado: 'recibida', cantidadSolicitada: 12, cantidadDespachada: 12, cantidadRecibida: 12, usuario: { name: 'Operador' }, canceladaPor: null, items: [{ id: 'item-1', productoId: frasco.productoId, nombreProducto: frasco.nombre, categoria: 'frasco', cantidadSolicitada: 12, cantidadDespachada: 12, cantidadRecibida: 12, cantidadPendienteDespacho: 0, cantidadPendienteRecepcion: 0, estado: 'recibida', eventos: [] }] }], total: 1, pagina: 1, paginas: 1,
    } : path.startsWith('/zerox/saldos') ? [frasco] : { items: [], total: 0, pagina: 1, paginas: 0 }) as never)
    vi.mocked(api.post).mockResolvedValue({} as never)
    render(<ZeroxPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Reanudar recepción pendiente' }))
    expect(screen.getByRole('spinbutton', { name: 'Cantidad del evento' })).toHaveValue(12)
    expect(screen.getByRole('spinbutton', { name: 'Cantidad del evento' })).toBeDisabled()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Reintentar con los mismos datos' })))
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/zerox/reposiciones/pedido-1/recepciones', original))
  })

  it('separa frascos y tapas y permite buscar por producto', async () => {
    render(<ZeroxPage />)
    expect(screen.queryByText('UNIDADES EN ZEROX')).not.toBeInTheDocument()
    expect(screen.queryByText(/Los antiguos «Pendientes»/)).not.toBeInTheDocument()
    expect((await screen.findAllByText('PVC 200 ML')).length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('tab', { name: 'Tapas' }))
    expect((await screen.findAllByText('TAPA VERDE')).length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: 'Historial' }))
    expect(screen.getByText('Historial auditable · Tapas')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar historial' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Buscar producto en saldos' }), { target: { value: 'no existe' } })
    expect(screen.getByText('No hay productos para esta búsqueda.')).toBeInTheDocument()
  })

  it('registra una salida con fecha anterior y bloquea superar el saldo', async () => {
    vi.mocked(api.post).mockResolvedValue({ id: 'mov-1' } as never)
    render(<ZeroxPage />)
    fireEvent.click(await screen.findByRole('button', { name: '− Salida' }))
    const cantidad = screen.getByRole('spinbutton', { name: 'Cantidad (unidades)' })
    fireEvent.change(cantidad, { target: { value: '11' } })
    expect(screen.getByRole('button', { name: 'Registrar movimiento' })).toBeDisabled()
    fireEvent.change(cantidad, { target: { value: '4' } })
    fireEvent.change(screen.getByLabelText('Fecha del movimiento'), { target: { value: '2026-10-10' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Registrar movimiento' })))
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/zerox/movimientos', expect.objectContaining({ productoId: frasco.productoId, tipo: 'salida', cantidad: 4, fechaMovimiento: '2026-10-10' })))
  })

  it('permite retirar la totalidad del saldo desde una salida', async () => {
    vi.mocked(api.post).mockResolvedValue({ id: 'mov-totalidad' } as never)
    render(<ZeroxPage />)
    fireEvent.click(await screen.findByRole('button', { name: '− Salida' }))
    const cantidad = screen.getByRole('spinbutton', { name: 'Cantidad (unidades)' })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Retirar totalidad del saldo' }))
    expect(cantidad).toHaveValue(10)
    expect(cantidad).toBeDisabled()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Registrar movimiento' })))
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/zerox/movimientos', expect.objectContaining({ productoId: frasco.productoId, tipo: 'salida', cantidad: 10 })))
  })

  it('crea una solicitud de reposición sin registrar un movimiento de saldo', async () => {
    vi.mocked(api.post).mockResolvedValue({ id: 'reposicion-1' } as never)
    render(<ZeroxPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Nueva solicitud' }))
    fireEvent.change(screen.getByRole('combobox', { name: 'Producto ZEROX' }), { target: { value: frasco.productoId } })
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Cantidad solicitada' }), { target: { value: '18' } })
    fireEvent.click(screen.getByRole('button', { name: 'Agregar línea' }))
    expect(screen.getByText('18 unidades')).toBeInTheDocument()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Crear solicitud' })))
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/zerox/reposiciones', expect.objectContaining({
      fechaPedido: expect.any(String), items: [{ productoId: frasco.productoId, cantidad: 18 }],
    })))
    expect(vi.mocked(api.post).mock.calls.some(([path]) => path === '/zerox/movimientos')).toBe(false)
  })

  it('envía los filtros al historial', async () => {
    render(<ZeroxPage />)
    await screen.findAllByText('PVC 200 ML')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(vi.mocked(api.get).mock.calls.some(([path]) => path.startsWith('/zerox/movimientos'))).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Historial' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2026-10-01' } })
    fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2026-10-15' } })
    fireEvent.change(screen.getByLabelText('Cantidad mínima'), { target: { value: '5' } })
    await waitFor(() => expect(api.get).toHaveBeenCalledWith(expect.stringContaining('cantidadMin=5')))
    expect(vi.mocked(api.get).mock.calls.some(([path]) => path.includes('desde=2026-10-01') && path.includes('hasta=2026-10-15'))).toBe(true)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
