import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderWithQueryClient as render } from '@/test-utils'
import EstebanPage from '../EstebanPage'
import { api, ApiError } from '../../lib/api'
import type { PedidoEstuches } from '../../queries/use-proveedor-estuches'
import type { Mercado } from '../../components/inventory-shared/mercados'

const permisos = vi.hoisted(() => ({ gestionar: true }))
vi.mock('@/stores/auth-store', () => ({ useAuthStore: (selector: (state: { user: null }) => unknown) => selector({ user: null }) }))
vi.mock('@/lib/permissions', () => ({ can: () => permisos.gestionar }))
vi.mock('../../lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() }, ApiError: class ApiError extends Error { constructor(public status: number, message: string) { super(message) } } }))
vi.mock('../../lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../../components/ProductoSelector', () => ({ ProductoSelector: ({ id, onChange, mercadoFiltro }: { id: string; mercadoFiltro?: Mercado | null; onChange: (id: string, nombre: string, producto: undefined, mercado: Mercado) => void }) => <select id={id} data-mercado-filtro={mercadoFiltro ?? ''} defaultValue="" onChange={(event) => event.target.value === 'argentina' ? onChange('producto-a', 'Estuche A', undefined, 'argentina') : onChange('producto-b', 'Estuche B', undefined, 'colombia')}><option value="">Elegir estuche</option><option value="argentina">Estuche A Argentina</option><option value="colombia">Estuche B Colombia</option></select> }))

function pedidoBase(): PedidoEstuches {
  return { id: 'pedido-1', referencia: 'OC 123', fechaPedido: '2026-11-01T00:00:00.000Z', observacion: 'Primera tanda', createdAt: '2026-11-01T15:00:00.000Z', completadoAt: null, usuario: { name: 'Operador' }, items: [{ id: 'item-1', productoId: 'producto-a', nombreProducto: 'Estuche A', mercado: 'argentina', cantidad: 1000, cantidadRecibida: 400, entregas: [{ id: 'entrega-1', cantidad: 400, fechaEntrega: '2026-11-02T00:00:00.000Z', registradoAt: '2026-11-02T15:00:00.000Z', observacion: 'Remito 5', usuario: { name: 'Operador' } }] }] }
}

let pedido: PedidoEstuches

beforeEach(() => {
  vi.clearAllMocks()
  permisos.gestionar = true
  pedido = pedidoBase()
  vi.mocked(api.get).mockImplementation(async (path) => ({ items: (path.includes('completados=true') ? !!pedido.completadoAt : !pedido.completadoAt) ? [pedido] : [], total: 1, pagina: 1, paginas: 1 }) as never)
})

describe('Pedidos de estuches a Esteban', () => {
  it('muestra cantidades por mercado e historial de entregas y conserva Actas como ingreso', async () => {
    render(<EstebanPage />)
    expect(await screen.findByText('OC 123')).toBeInTheDocument()
    expect(screen.getByText('Argentina')).toBeInTheDocument()
    expect(screen.getByText('600 pendientes')).toBeInTheDocument()
    expect(screen.getAllByText('1.000')).toHaveLength(2)
    expect(screen.getByRole('progressbar', { name: 'Avance del pedido OC 123' })).toHaveAttribute('aria-valuenow', '40')
    expect(screen.getByRole('progressbar', { name: 'Avance de Estuche A Argentina' })).toHaveAttribute('aria-valuenow', '40')
    expect(screen.getByText('400 de 1.000 entregados')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Entregas registradas (1)'))
    expect(screen.getByText('Remito 5')).toBeInTheDocument()
    expect(screen.getByText(/El stock se ingresa desde Actas/)).toBeInTheDocument()
  })

  it('crea un pedido con varios estuches, conservando producto, mercado y cantidad', async () => {
    vi.mocked(api.post).mockResolvedValue(pedido)
    render(<EstebanPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Nuevo pedido' }))
    expect(screen.queryByLabelText('Referencia (opcional)')).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Fecha del pedido'), { target: { value: '2026-11-03' } })
    fireEvent.change(screen.getByLabelText('Estuche y mercado'), { target: { value: 'argentina' } })
    fireEvent.change(screen.getByLabelText('Cantidad a pedir'), { target: { value: '1000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Agregar estuche' }))
    fireEvent.change(screen.getByLabelText('Estuche y mercado'), { target: { value: 'colombia' } })
    fireEvent.change(screen.getByLabelText('Cantidad a pedir'), { target: { value: '500' } })
    fireEvent.click(screen.getByRole('button', { name: 'Agregar estuche' }))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Crear pedido' })))
    expect(api.post).toHaveBeenCalledWith('/proveedor-estuches/pedidos', expect.objectContaining({ fechaPedido: '2026-11-03', items: [{ productoId: 'producto-a', mercado: 'argentina', cantidad: 1000 }, { productoId: 'producto-b', mercado: 'colombia', cantidad: 500 }] }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('permite elegir el mercado con bandera antes de buscar el estuche', async () => {
    render(<EstebanPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Nuevo pedido' }))
    expect(screen.getByRole('button', { name: 'Todos' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Seleccionar México' }))
    expect(screen.getByRole('button', { name: 'Seleccionar México' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('Estuche y mercado')).toHaveAttribute('data-mercado-filtro', 'mexico')
  })

  it('exige confirmar un excedente y ajusta la entrega sin llamar al ingreso de stock', async () => {
    vi.mocked(api.post).mockImplementation(async () => {
      pedido = { ...pedido, completadoAt: '2026-11-04T15:00:00.000Z', items: [{ ...pedido.items[0], cantidadRecibida: 1000 }] }
      return pedido as never
    })
    render(<EstebanPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Registrar entrega de Estuche A Argentina' }))
    fireEvent.change(screen.getByLabelText('Cantidad entregada'), { target: { value: '601' } })
    expect(screen.getByRole('button', { name: 'Registrar entrega', exact: true })).toBeDisabled()
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.change(screen.getByLabelText('Fecha de entrega'), { target: { value: '2026-11-04' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Registrar entrega', exact: true })))
    expect(api.post).toHaveBeenCalledTimes(1)
    expect(api.post).toHaveBeenCalledWith('/proveedor-estuches/pedidos/pedido-1/entregas', expect.objectContaining({ itemId: 'item-1', cantidad: 601, fechaEntrega: '2026-11-04', aceptarExcedente: true }))
    expect(await screen.findByText('No hay pedidos pendientes de Esteban.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Completados' }))
    expect(await screen.findByText('OC 123')).toBeInTheDocument()
    expect(screen.getByText('Completado')).toBeInTheDocument()
  })

  it('permite cerrar y reabrir una entrega incierta y reintenta con la misma clave y contenido', async () => {
    vi.mocked(api.post).mockRejectedValueOnce(new Error('Sin conexión')).mockResolvedValueOnce(pedido)
    render(<EstebanPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Registrar entrega de Estuche A Argentina' }))
    fireEvent.change(screen.getByLabelText('Cantidad entregada'), { target: { value: '200' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Registrar entrega', exact: true })))
    expect(screen.getByLabelText('Cantidad entregada')).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar y continuar después' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Reanudar entrega' }))
    expect(screen.getByLabelText('Cantidad entregada')).toHaveValue(200)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Reintentar registro' })))
    expect(vi.mocked(api.post).mock.calls[1]).toEqual(vi.mocked(api.post).mock.calls[0])
  })

  it('conserva un pedido incierto al cerrar y volver a abrir el formulario', async () => {
    vi.mocked(api.post).mockRejectedValueOnce(new Error('Sin conexión')).mockResolvedValueOnce(pedido)
    render(<EstebanPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Nuevo pedido' }))
    fireEvent.change(screen.getByLabelText('Estuche y mercado'), { target: { value: 'argentina' } })
    fireEvent.change(screen.getByLabelText('Cantidad a pedir'), { target: { value: '1000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Agregar estuche' }))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Crear pedido' })))
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar y continuar después' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Nuevo pedido' }))
    expect(screen.getByLabelText('Fecha del pedido')).toBeDisabled()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Reintentar registro' })))
    expect(vi.mocked(api.post).mock.calls[1]).toEqual(vi.mocked(api.post).mock.calls[0])
  })

  it('regresa a una página válida cuando una entrega vacía la última página', async () => {
    let ultimaVacia = false
    vi.mocked(api.get).mockImplementation(async (path) => ({ items: path.includes('pagina=2') && ultimaVacia ? [] : [pedido], total: ultimaVacia ? 25 : 26, pagina: path.includes('pagina=2') ? 2 : 1, paginas: ultimaVacia ? 1 : 2 }) as never)
    vi.mocked(api.post).mockImplementation(async () => { ultimaVacia = true; return pedido as never })
    render(<EstebanPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Siguiente' }))
    await waitFor(() => expect(screen.getByText('Página 2 de 2')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Registrar entrega de Estuche A Argentina' }))
    fireEvent.click(screen.getByRole('button', { name: 'Completar saldo pendiente (600)' }))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Registrar entrega', exact: true })))
    await waitFor(() => expect(api.get).toHaveBeenLastCalledWith('/proveedor-estuches/pedidos?completados=false&pagina=1'))
    expect(await screen.findByText('OC 123')).toBeInTheDocument()
  })

  it('permite corregir una entrega rechazada y usa otra clave para el nuevo contenido', async () => {
    vi.mocked(api.post).mockRejectedValueOnce(new ApiError(409, 'La entrega supera el saldo')).mockResolvedValueOnce(pedido)
    render(<EstebanPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Registrar entrega de Estuche A Argentina' }))
    fireEvent.change(screen.getByLabelText('Cantidad entregada'), { target: { value: '500' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Registrar entrega', exact: true })))
    expect(screen.getByLabelText('Cantidad entregada')).not.toBeDisabled()
    fireEvent.change(screen.getByLabelText('Cantidad entregada'), { target: { value: '100' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Registrar entrega', exact: true })))
    expect(vi.mocked(api.post).mock.calls[1][1]).toEqual(expect.objectContaining({ cantidad: 100 }))
    expect(vi.mocked(api.post).mock.calls[1][1]).not.toEqual(vi.mocked(api.post).mock.calls[0][1])
  })

  it('oculta acciones de gestión al observador', async () => {
    permisos.gestionar = false
    render(<EstebanPage />)
    const card = (await screen.findByText('OC 123')).closest('article')
    expect(card).not.toBeNull()
    expect(screen.queryByRole('button', { name: 'Nuevo pedido' })).not.toBeInTheDocument()
    expect(within(card!).queryByRole('button', { name: /Registrar entrega/ })).not.toBeInTheDocument()
  })
})
