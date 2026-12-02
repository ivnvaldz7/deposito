import { renderWithQueryClient as render } from '@/test-utils'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, waitFor, within, fireEvent } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { ApiError } from '@/lib/api-client'
import { aleBetApi } from '../../lib/api'
import { toast } from '@/lib/toast'
import { useAuthStore } from '@/stores/auth-store'
import { createMockUser } from '@/test-utils'
import type { Pedido } from '../../lib/api'
import PedidoDetailPage from '../PedidoDetailPage'
import {
  createCliente,
  createClienteList,
  createClientePendiente,
  createPedido,
  createPedidoItem,
  createPedidoList,
  createProductoList,
  createProductoSearchResult,
  createRemito,
  createTransportista,
} from './fixtures/ale-bet-mock-factories'

vi.mock('../../lib/api', () => ({
  aleBetApi: {
    dashboard: vi.fn(),
    productos: { list: vi.fn(), search: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), lotes: { list: vi.fn(), create: vi.fn(), update: vi.fn() } },
    clientes: { list: vi.fn(), create: vi.fn(), update: vi.fn() },
    pedidos: { list: vi.fn(), get: vi.fn(), disponibilidadStock: vi.fn(), create: vi.fn(), update: vi.fn(), ampliar: vi.fn(), ajustar: vi.fn(), aprobar: vi.fn(), tomar: vi.fn(), completarItem: vi.fn(), preparar: vi.fn(), cancelar: vi.fn(), confirmarCancelacion: vi.fn(), despachar: vi.fn(), devolver: vi.fn() },
    transportistas: { list: vi.fn(), create: vi.fn(), update: vi.fn() },
    remitos: { emitir: vi.fn(), anular: vi.fn(), pdf: vi.fn(), configuracion: vi.fn(), actualizarConfiguracion: vi.fn(), disponibilidadFaltantes: vi.fn(), completarFaltantes: vi.fn() },
    stock: { get: vi.fn(), movimientos: vi.fn() },
    historial: { list: vi.fn(), exportDownload: vi.fn() },
  },
}))

vi.mock('@/stores/auth-store', () => ({ useAuthStore: vi.fn() }))
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }))

function mockRol(rol: string) {
  const user = createMockUser({ apps: { 'ale-bet': { rol, activo: true } } })
  ;(useAuthStore as unknown as ReturnType<typeof vi.fn>).mockImplementation(
    (selector: (state: { user: typeof user; token: string }) => unknown) =>
      selector({ user, token: 'token' }),
  )
}

function renderDetalle() {
  return render(
    <MemoryRouter initialEntries={['/ale-bet/pedidos', '/ale-bet/pedidos/pedido-1']} initialIndex={1}>
      <Routes>
        <Route path="/ale-bet/pedidos" element={<div data-testid="pedidos-route">PedidosRoute</div>} />
        <Route path="/ale-bet/pedidos/:id" element={<PedidoDetailPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

function linea(productoId: string) {
  return screen.getByTestId(`linea-${productoId}`)
}

function confirmDialog() {
  return within(screen.getByTestId('confirm-dialog'))
}

function sheet() {
  return screen.getByTestId('bottom-sheet')
}

function barra() {
  return within(screen.getByTestId('armador-action-bar'))
}

describe('PedidoDetailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockRol('admin')
    let callCount = 0;
    vi.mocked(aleBetApi.pedidos.get).mockImplementation(() => {
      callCount++;
      if (callCount >= 2) return Promise.resolve(createPedido({ version: 2 }));
      return Promise.resolve(createPedido());
    });
    vi.mocked(aleBetApi.pedidos.disponibilidadStock).mockResolvedValue({ status: 'DISPONIBLE', stockTotal: 10, stockDeposito: 10, stockAcondicionado: 0, stockDisponiblePedido: 10, allocations: [], transferencias: [], shortfall: 0, fingerprint: 'a'.repeat(64) })
    vi.mocked(aleBetApi.productos.list).mockResolvedValue(createProductoList())
    vi.mocked(aleBetApi.clientes.list).mockResolvedValue(createClienteList())
    vi.mocked(aleBetApi.pedidos.list).mockResolvedValue(createPedidoList())
    vi.mocked(aleBetApi.transportistas.list).mockResolvedValue([createTransportista()])
    vi.mocked(aleBetApi.pedidos.update).mockResolvedValue(createPedido())
    vi.mocked(aleBetApi.pedidos.aprobar).mockResolvedValue(createPedido({ estado: 'APROBADO' }))
    vi.mocked(aleBetApi.pedidos.tomar).mockResolvedValue(createPedido({ estado: 'EN_ARMADO', armadorId: 'sub-1' }))
    vi.mocked(aleBetApi.pedidos.completarItem).mockResolvedValue(createPedido({ items: [createPedidoItem({ completado: true })] }))
    vi.mocked(aleBetApi.pedidos.preparar).mockResolvedValue(createPedido({ estado: 'PREPARADO' }))
    vi.mocked(aleBetApi.pedidos.cancelar).mockResolvedValue({ pedido: createPedido({ estado: 'CANCELADO' }), requested: false, discarded: false })
    vi.mocked(aleBetApi.pedidos.confirmarCancelacion).mockResolvedValue(createPedido({ estado: 'CANCELADO' }))
    vi.mocked(aleBetApi.pedidos.despachar).mockResolvedValue(createPedido({ estado: 'DESPACHADO', despachadoAt: '2026-07-18T10:00:00.000Z' }))
    vi.mocked(aleBetApi.remitos.emitir).mockResolvedValue(createRemito())
    vi.mocked(aleBetApi.remitos.anular).mockResolvedValue(
      createRemito({ estado: 'INVALIDADO', motivoInvalidacion: 'Error de carga', invalidadoAt: '2026-07-17T12:00:00.000Z' }),
    )
    vi.mocked(aleBetApi.remitos.pdf).mockResolvedValue(new Blob(['pdf']))
    vi.mocked(aleBetApi.remitos.completarFaltantes).mockResolvedValue(createPedido({ origen: 'AUTOMATION', estado: 'DESPACHADO', version: 2 }) as Pedido)
    vi.mocked(aleBetApi.remitos.configuracion).mockResolvedValue({
      puntoVenta: '00001',
      proximoCorrelativo: 13216,
      numeracionInicializadaAt: '2026-10-02T00:00:00.000Z',
      cai: '52166218186464',
      caiVencimiento: '2027-04-17T00:00:00.000Z',
      caiVencido: false,
    })
    vi.mocked(aleBetApi.remitos.actualizarConfiguracion).mockResolvedValue({
      puntoVenta: '00001',
      proximoCorrelativo: 13216,
      numeracionInicializadaAt: '2026-10-02T00:00:00.000Z',
      cai: '52166218186464',
      caiVencimiento: '2027-04-17T00:00:00.000Z',
      caiVencido: false,
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('muestra el detalle: número, estado, vendedor y acciones del BORRADOR', async () => {
    renderDetalle()
    expect(await screen.findByTestId('pedido-numero')).toHaveTextContent('Pedido P-001')
    expect(screen.getByText('Borrador')).toBeInTheDocument()
    expect(screen.getByText('Vendedor: Vendedor 1')).toBeInTheDocument()
    expect(screen.getByText('Cliente A')).toBeInTheDocument()
    expect(linea('prod-1')).toHaveTextContent('10 unidades')
    expect(screen.getByRole('button', { name: 'Cambiar cliente' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '+ Agregar producto' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Aprobar' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeInTheDocument()
  })

  it('muestra navegación contextual "Pedidos" y navega correctamente', async () => {
    renderDetalle()
    await screen.findByTestId('pedido-numero')
    const backBtn = screen.getByRole('button', { name: /Pedidos/i })
    expect(backBtn).toBeInTheDocument()
    fireEvent.click(backBtn)
    expect(screen.getByTestId('pedidos-route')).toBeInTheDocument()
  })

it('edita cantidades, agrega un producto y guarda los cambios (MANUAL)', async () => {
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(createPedido({ origen: 'MANUAL' }))
    vi.mocked(aleBetApi.productos.search).mockResolvedValue([
      createProductoSearchResult({ id: 'prod-2', nombre: 'Producto B', sku: 'SKU-002' }),
    ])
    renderDetalle()
    await screen.findByTestId('pedido-numero')

    fireEvent.click(within(linea('prod-1')).getByRole('button', { name: 'Sumar cajas' }))
    expect(linea('prod-1')).toHaveTextContent('25 un')

    fireEvent.click(screen.getByRole('button', { name: '+ Agregar producto' }))
    await screen.findByTestId('bottom-sheet')
    fireEvent.change(screen.getByLabelText('Buscar producto'), { target: { value: 'prod' } })
    const resultados = await screen.findByRole('region', { name: 'Resultados de búsqueda' })
    fireEvent.click(await within(resultados).findByRole('button', { name: /Agregar Producto B/ }))
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Confirmar cambios' }))

    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() =>
      expect(aleBetApi.pedidos.update).toHaveBeenCalledWith('pedido-1', {
        clienteId: 'cliente-1',
        items: [
          { productoId: 'prod-1', cantidad: 25 },
          { productoId: 'prod-2', cantidad: 15 },
        ],
        expectedVersion: 1,
      }),
    )
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Pedido P-001 actualizado')
  })

  it('cambia el cliente desde el sheet y guarda', async () => {
    renderDetalle()
    await screen.findByTestId('pedido-numero')
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar cliente' }))
    await screen.findByTestId('bottom-sheet')
    fireEvent.change(screen.getByLabelText('Buscar cliente'), { target: { value: 'cliente b' } })
    fireEvent.click(await screen.findByRole('button', { name: /Cliente B/ }))
    expect(screen.getByText('Cambio de cliente sin guardar')).toBeInTheDocument()
    expect(screen.getByText('Cliente B')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() =>
      expect(aleBetApi.pedidos.update).toHaveBeenCalledWith(
        'pedido-1',
        expect.objectContaining({ clienteId: 'cliente-2' }),
      ),
    )
  })

  it('crea un cliente nuevo con validaciones', async () => {
    vi.mocked(aleBetApi.clientes.create).mockResolvedValue(
      createClientePendiente({ id: 'cliente-nuevo', nombre: 'Nuevo Cliente' }),
    )
    renderDetalle()
    await screen.findByTestId('pedido-numero')
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar cliente' }))
    await screen.findByTestId('bottom-sheet')
    fireEvent.click(screen.getByRole('button', { name: '+ Cliente nuevo' }))
    expect(screen.getByText(/Cargá lo mínimo. Facturación completará los datos fiscales/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Crear cliente' }))
    expect(screen.getByRole('alert')).toHaveTextContent('El nombre es obligatorio')

    fireEvent.change(screen.getByLabelText('Nombre del cliente *'), { target: { value: 'Nuevo Cliente' } })
    fireEvent.click(screen.getByRole('button', { name: 'Crear cliente' }))
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Debe informar un contacto o referencia'),
    )
    expect(aleBetApi.clientes.create).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Contacto o referencia *'), { target: { value: '11 5555-0000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Crear cliente' }))
    await waitFor(() =>
      expect(aleBetApi.clientes.create).toHaveBeenCalledWith(
        expect.objectContaining({ nombre: 'Nuevo Cliente', contacto: '11 5555-0000' }),
      ),
    )
    await waitFor(() => expect(screen.getByText('Cambio de cliente sin guardar')).toBeInTheDocument())
  })

  it('descarta un BORRADOR con confirmación y vuelve a pedidos', async () => {
    mockRol('vendedor')
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(createPedido({ vendedorId: 'sub-1' }))
    vi.mocked(aleBetApi.pedidos.cancelar).mockResolvedValue({ discarded: true, pedidoId: 'pedido-1', requested: false })
    const { queryClient } = renderDetalle()
    const invalidateQueries = vi.spyOn(queryClient, 'invalidateQueries')
    await screen.findByTestId('pedido-numero')
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(confirmDialog().getByRole('heading', { name: 'Descartar borrador' })).toBeInTheDocument()
    expect(confirmDialog().getByText('Este borrador se eliminará.')).toBeInTheDocument()
    expect(confirmDialog().getByRole('button', { name: 'Descartar borrador' })).toBeInTheDocument()
    fireEvent.click(confirmDialog().getByRole('button', { name: 'Descartar borrador' }))
    await waitFor(() =>
      expect(aleBetApi.pedidos.cancelar).toHaveBeenCalledWith(
        'pedido-1',
        { expectedVersion: 1, motivo: undefined },
        expect.objectContaining({ idempotencyKey: expect.any(String) }),
      ),
    )
    await waitFor(() => expect(screen.getByTestId('pedidos-route')).toBeInTheDocument())
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Borrador descartado')
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['ale-bet', 'pedidos'] })
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['ale-bet', 'pedidos', 'detail', 'pedido-1'] })
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['ale-bet', 'dashboard'] })
  })

  it('APROBADO: advertencia de disponibilidad y guardar con confirmación', async () => {
    mockRol('vendedor')
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(createPedido({ estado: 'APROBADO', vendedorId: 'sub-1' }))
    renderDetalle()
    await screen.findByTestId('pedido-numero')
    expect(
      screen.getByText(/Al guardar, se libera la reserva actual y el pedido vuelve a borrador/),
    ).toBeInTheDocument()

    fireEvent.click(within(linea('prod-1')).getByRole('button', { name: 'Sumar cajas' }))
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    expect(
      confirmDialog().getByText('Esto libera la reserva actual y devuelve el pedido a borrador. Deberá aprobarse nuevamente antes de armarlo. ¿Continuar?'),
    ).toBeInTheDocument()
    fireEvent.click(confirmDialog().getByRole('button', { name: 'Continuar' }))
    await waitFor(() =>
      expect(aleBetApi.pedidos.update).toHaveBeenCalledWith(
        'pedido-1',
        expect.objectContaining({ items: [{ productoId: 'prod-1', cantidad: 25 }], expectedVersion: 1 }),
      ),
    )
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Pedido P-001 modificado: requiere nueva aprobación')
  })

  it('APROBADO: cancelar advierte que libera la reserva', async () => {
    mockRol('vendedor')
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(createPedido({ estado: 'APROBADO', vendedorId: 'sub-1' }))
    renderDetalle()
    await screen.findByTestId('pedido-numero')
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(confirmDialog().getByText('Se liberará la reserva de stock')).toBeInTheDocument()
    fireEvent.click(confirmDialog().getByRole('button', { name: 'Cancelar' }))
    await waitFor(() =>
      expect(aleBetApi.pedidos.cancelar).toHaveBeenCalledWith(
        'pedido-1',
        { expectedVersion: 1, motivo: undefined },
        expect.objectContaining({ idempotencyKey: expect.any(String) }),
      ),
    )
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Pedido cancelado y reserva liberada')
  })

  it('cliente pendiente bloquea aprobar y avisa a facturación', async () => {
    vi.mocked(aleBetApi.clientes.list).mockResolvedValue([createCliente(), createClientePendiente()])
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(
      createPedido({ clienteId: 'cliente-2', cliente: createClientePendiente() }),
    )
    renderDetalle()
    await screen.findByTestId('pedido-numero')
    expect(screen.getByText('Pendiente de validación')).toBeInTheDocument()
    expect(screen.getByText('Facturación debe completar los datos')).toBeInTheDocument()
    expect(screen.getByText('Requiere validación')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Aprobar' })).toBeDisabled()
  })

it('admin aprueba un BORRADOR y confirma (MANUAL)', async () => {
    mockRol('admin')
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(createPedido({ origen: 'MANUAL', estado: 'BORRADOR' }))
    renderDetalle()
    await screen.findByTestId('pedido-numero')
    expect(screen.getByText('Borrador')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Aprobar' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Aprobar' }))
    expect(confirmDialog().getByText(/Se reservará el stock/)).toBeInTheDocument()
    fireEvent.click(confirmDialog().getByRole('button', { name: 'Aprobar' }))
    await waitFor(() =>
      expect(aleBetApi.pedidos.aprobar).toHaveBeenCalledWith(
        'pedido-1',
        { expectedVersion: 1, fingerprint: 'a'.repeat(64), transferencias: [], selecciones: [] },
        expect.objectContaining({ idempotencyKey: expect.any(String) }),
      ),
    )
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Pedido P-001 aprobado')
  })
  it('ARMADOR toma un APROBADO: confirm exacto, PUT tomar y pasa a EN_ARMADO asignado', async () => {
    mockRol('armador')
    vi.mocked(aleBetApi.pedidos.get)
      .mockResolvedValueOnce(createPedido({ estado: 'APROBADO' }))
      .mockResolvedValue(createPedido({ estado: 'EN_ARMADO', armadorId: 'sub-1' }))
    renderDetalle()
    await screen.findByTestId('pedido-numero')

    fireEvent.click(screen.getByRole('button', { name: 'Tomar pedido' }))
    expect(confirmDialog().getByText('Tomar pedido')).toBeInTheDocument()
    expect(confirmDialog().getByText(/Quedará asignado a vos para el armado/)).toBeInTheDocument()
    fireEvent.click(confirmDialog().getByRole('button', { name: 'Tomar pedido' }))

    await waitFor(() =>
      expect(aleBetApi.pedidos.tomar).toHaveBeenCalledWith(
        'pedido-1',
        { expectedVersion: 1 },
        expect.objectContaining({ idempotencyKey: expect.any(String) }),
      ),
    )
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Pedido P-001 tomado')
    await waitFor(() => expect(screen.getByText('En armado')).toBeInTheDocument())
  })

  it('EN_ARMADO vendedor: solicita cancelación con motivo obligatorio', async () => {
    mockRol('vendedor')
    vi.mocked(aleBetApi.pedidos.cancelar).mockResolvedValue({ pedido: createPedido(), requested: true })
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(createPedido({ estado: 'EN_ARMADO', vendedorId: 'sub-1' }))
    renderDetalle()
    await screen.findByTestId('pedido-numero')
    fireEvent.click(screen.getByRole('button', { name: 'Solicitar cancelación' }))
    expect(screen.getByText('El armador deberá confirmar. La reserva no se libera hasta entonces.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Enviar solicitud' }))
    expect(screen.getByRole('alert')).toHaveTextContent('El motivo es obligatorio')
    expect(aleBetApi.pedidos.cancelar).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Motivo *'), { target: { value: 'ab' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar solicitud' }))
    expect(screen.getByRole('alert')).toHaveTextContent('El motivo debe tener al menos 3 caracteres')

    fireEvent.change(screen.getByLabelText('Motivo *'), { target: { value: 'Falta stock' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar solicitud' }))
    await waitFor(() =>
      expect(aleBetApi.pedidos.cancelar).toHaveBeenCalledWith(
        'pedido-1',
        { expectedVersion: 1, motivo: 'Falta stock' },
        expect.objectContaining({ idempotencyKey: expect.any(String) }),
      ),
    )
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Solicitud enviada')
  })

it('EN_ARMADO armador asignado: marca items, espera todos y prepara (MANUAL)', async () => {
    mockRol('armador')
    let completado = false
    let preparado = false
    vi.mocked(aleBetApi.pedidos.get).mockImplementation(async () =>
      createPedido({
        estado: preparado ? 'PREPARADO' : 'EN_ARMADO',
        armadorId: 'sub-1',
        version: preparado ? 3 : completado ? 2 : 1,
        items: [createPedidoItem({ completado })],
        origen: 'MANUAL',
      }),
    )
    vi.mocked(aleBetApi.pedidos.completarItem).mockImplementation(async () => {
      completado = true
      return createPedido({ estado: 'EN_ARMADO', armadorId: 'sub-1', version: 2, items: [createPedidoItem({ completado: true })], origen: 'MANUAL' })
    })
    vi.mocked(aleBetApi.pedidos.preparar).mockImplementation(async () => {
      preparado = true
      return createPedido({ estado: 'PREPARADO', armadorId: 'sub-1', version: 3, items: [createPedidoItem({ completado: true })], origen: 'MANUAL' })
    })

    renderDetalle()
    await screen.findByTestId('pedido-numero')

    const progresoInicial = screen.getByRole('region', { name: 'Progreso de armado' })
    expect(within(progresoInicial).getByText('0 de 1 productos preparados')).toBeInTheDocument()
    expect(barra().getByText('0/1')).toBeInTheDocument()
    expect(barra().getByText('Faltan 1 producto')).toBeInTheDocument()
    expect(within(progresoInicial).getByRole('button', { name: 'FINALIZAR ARMADO' })).toBeDisabled()

    fireEvent.click(within(linea('prod-1')).getByRole('button', { name: 'MARCAR PREPARADO' }))
    await waitFor(() =>
      expect(aleBetApi.pedidos.completarItem).toHaveBeenCalledWith(
        'pedido-1',
        'item-1',
        { expectedVersion: 1 },
        expect.objectContaining({ idempotencyKey: expect.any(String) }),
      ),
    )
    await waitFor(() => expect(within(linea('prod-1')).getByText('✓ PREPARADO')).toBeInTheDocument())
    expect(screen.queryByText('Faltan items o hay esperas')).not.toBeInTheDocument()

    const progresoActualizado = screen.getByRole('region', { name: 'Progreso de armado' })
    expect(within(progresoActualizado).getByText('1 de 1 productos preparados')).toBeInTheDocument()
    expect(barra().getByText('1/1')).toBeInTheDocument()

    fireEvent.click(within(progresoActualizado).getByRole('button', { name: 'FINALIZAR ARMADO' }))
    expect(confirmDialog().getByText(/¿Marcar P-001 como completamente armado y listo para remito\?/)).toBeInTheDocument()
    fireEvent.click(confirmDialog().getByRole('button', { name: 'FINALIZAR ARMADO' }))
    await waitFor(() =>
      expect(aleBetApi.pedidos.preparar).toHaveBeenCalledWith(
        'pedido-1',
        { expectedVersion: 2 },
        expect.objectContaining({ idempotencyKey: expect.any(String) }),
      ),
    )
    await waitFor(() => expect(screen.getByText('Preparado')).toBeInTheDocument())
  })

  it('EN_ARMADO armador no asignado no ve acciones de armado', async () => {
    mockRol('armador')
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(createPedido({ estado: 'EN_ARMADO' }))
    renderDetalle()
    await screen.findByTestId('pedido-numero')
    expect(screen.queryByText('Armado')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'FINALIZAR ARMADO' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Marcar preparado' })).not.toBeInTheDocument()
  })

  it('PREPARADO sin remito espera a facturación', async () => {
    mockRol('armador')
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(createPedido({ estado: 'PREPARADO', armadorId: 'sub-1' }))
    renderDetalle()
    await screen.findByTestId('pedido-numero')
    expect(screen.getByText(/Esperando remito/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Aprobar descuento' })).not.toBeInTheDocument()
  })

  it('PREPARADO con remito: despacha una sola vez', async () => {
    mockRol('armador')
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(
      createPedido({ estado: 'PREPARADO', armadorId: 'sub-1', remitos: [createRemito()] }),
    )
    let resolveDespacho!: (value: Pedido) => void
    vi.mocked(aleBetApi.pedidos.despachar).mockImplementation(
      () => new Promise<Pedido>((resolve) => { resolveDespacho = resolve }),
    )
    renderDetalle()
    await screen.findByTestId('pedido-numero')
    fireEvent.click(barra().getByRole('button', { name: 'Aprobar descuento' }))
    expect(confirmDialog().getByText('Esta acción descontará definitivamente el stock.')).toBeInTheDocument()
    fireEvent.click(confirmDialog().getByRole('button', { name: 'Aprobar descuento' }))
    await waitFor(() => expect(barra().getByRole('button', { name: 'Aprobar descuento' })).toBeDisabled())
    resolveDespacho(createPedido({ estado: 'DESPACHADO', despachadoAt: '2026-07-18T10:00:00.000Z' }))
    await waitFor(() => expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Stock descontado'))
    expect(aleBetApi.pedidos.despachar).toHaveBeenCalledTimes(1)
    expect(aleBetApi.pedidos.despachar).toHaveBeenCalledWith(
      'pedido-1',
      { expectedVersion: 1 },
      expect.objectContaining({ idempotencyKey: expect.any(String) }),
    )
  })

  it('DESPACHADO: permite al armador registrar una devolución y reponer el stock', async () => {
    mockRol('armador')
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(
      createPedido({ estado: 'DESPACHADO', armadorId: 'sub-1', despachadoAt: '2026-07-18T10:00:00.000Z' }),
    )
    renderDetalle()
    await screen.findByTestId('pedido-numero')
    expect(screen.getAllByText('Stock descontado')).toHaveLength(2)
    expect(screen.getByText(/Aprobado el 18\/07\/2026/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Aprobar' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Tomar pedido' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancelar' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Aprobar descuento' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Registrar devolución' })).toBeInTheDocument()

    vi.mocked(aleBetApi.pedidos.devolver).mockResolvedValue(
      createPedido({ estado: 'DESPACHADO', armadorId: 'sub-1', version: 2 }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Registrar devolución' }))
    const devolucion = sheet()
    fireEvent.click(within(devolucion).getByRole('button', { name: 'Sumar sueltos' }))
    fireEvent.change(within(devolucion).getByLabelText(/^Motivo/), { target: { value: 'Devolución del cliente' } })
    fireEvent.click(within(devolucion).getByRole('button', { name: 'Reponer stock' }))

    await waitFor(() => expect(aleBetApi.pedidos.devolver).toHaveBeenCalledWith(
      'pedido-1',
      { expectedVersion: 1, items: [{ productoId: 'prod-1', cantidad: 1 }], motivo: 'Devolución del cliente' },
      expect.objectContaining({ idempotencyKey: expect.any(String) }),
    ))
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Devolución registrada y stock repuesto')
  })

  it('AUTOMATION confirmado: permite al administrador corregir 25 unidades a 24 y reponer la diferencia', async () => {
    mockRol('admin')
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(
      createPedido({
        origen: 'AUTOMATION',
        estado: 'APROBADO',
        aprobadoAt: '2026-10-01T09:13:00.000Z',
        items: [createPedidoItem({ cantidad: 25, producto: { id: 'prod-1', nombre: 'Producto A', sku: 'SKU-001', unidadesPorCaja: 24 } })],
      }),
    )
    vi.mocked(aleBetApi.pedidos.ajustar).mockResolvedValue(
      createPedido({ origen: 'AUTOMATION', estado: 'APROBADO', version: 2 }),
    )
    renderDetalle()
    await screen.findByTestId('pedido-numero')
    expect(screen.getByText('Automation · Confirmado')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ajustar pedido' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Registrar devolución' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Agregar productos' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Ajustar pedido' }))
    const ajuste = sheet()
    expect(within(ajuste).getByText('Actual: 25 un')).toBeInTheDocument()
    fireEvent.click(within(ajuste).getByRole('button', { name: 'Quitar sueltos' }))
    fireEvent.change(within(ajuste).getByLabelText(/^Motivo del ajuste/), { target: { value: 'Corrección de carga' } })
    fireEvent.click(within(ajuste).getByRole('button', { name: 'Guardar ajuste' }))
    await waitFor(() => expect(aleBetApi.pedidos.ajustar).toHaveBeenCalledWith(
      'pedido-1',
      { expectedVersion: 1, items: [{ productoId: 'prod-1', cantidad: 24 }], motivo: 'Corrección de carga' },
      expect.objectContaining({ idempotencyKey: expect.any(String) }),
    ))
  })

  it('AUTOMATION confirmado: permite sumar productos desde el mismo ajuste', async () => {
    mockRol('admin')
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(
      createPedido({ origen: 'AUTOMATION', estado: 'APROBADO', aprobadoAt: '2026-10-01T09:13:00.000Z' }),
    )
    vi.mocked(aleBetApi.productos.search).mockResolvedValue([
      createProductoSearchResult({ id: 'prod-2', nombre: 'Producto B', sku: 'SKU-002', unidadesPorCaja: 12 }),
    ])
    vi.mocked(aleBetApi.pedidos.ajustar).mockResolvedValue(
      createPedido({ origen: 'AUTOMATION', estado: 'APROBADO', version: 2 }),
    )
    renderDetalle()
    await screen.findByTestId('pedido-numero')
    fireEvent.click(screen.getByRole('button', { name: 'Ajustar pedido' }))
    const ajuste = sheet()
    fireEvent.change(within(ajuste).getByLabelText('Agregar producto al pedido'), { target: { value: 'Producto B' } })
    await waitFor(() => expect(aleBetApi.productos.search).toHaveBeenCalledWith('Producto B'))
    const resultados = screen.getByRole('region', { name: 'Resultados para ajustar' })
    fireEvent.click(within(resultados).getByRole('button', { name: 'Agregar' }))
    fireEvent.click(within(ajuste).getByRole('button', { name: 'Guardar ajuste' }))

    await waitFor(() => expect(aleBetApi.pedidos.ajustar).toHaveBeenCalledWith(
      'pedido-1',
      { expectedVersion: 1, items: [{ productoId: 'prod-1', cantidad: 10 }, { productoId: 'prod-2', cantidad: 1 }], motivo: undefined },
      expect.objectContaining({ idempotencyKey: expect.any(String) }),
    ))
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Pedido ajustado y stock reconciliado')
  })

  it('permite ajustar un Automation despachado sin entregas emitidas', async () => {
    mockRol('admin')
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(
      createPedido({ origen: 'AUTOMATION', estado: 'DESPACHADO', remitos: [] }),
    )
    renderDetalle()
    await screen.findByTestId('pedido-numero')

    expect(screen.getByRole('button', { name: 'Ajustar pedido' })).toBeInTheDocument()
  })

  it('permite emitir un remito de Automation ya descontado sin entregas previas', async () => {
    mockRol('facturacion')
    const pedido = createPedido({ origen: 'AUTOMATION', descuentoPorRemito: true, estado: 'DESPACHADO', remitos: [], cliente: createCliente({ direccion: 'Calle 1' }), items: [createPedidoItem({ cantidad: 10, cantidadEntregada: 10 })] })
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(pedido as Pedido)
    renderDetalle()
    expect(await screen.findByText(/El stock ya fue descontado/)).toBeInTheDocument()
    const emitir = screen.getByRole('button', { name: 'Emitir remito' })
    expect(emitir).toBeEnabled()
    fireEvent.click(emitir)
    await waitFor(() => expect(aleBetApi.remitos.emitir).toHaveBeenCalledWith('pedido-1', expect.objectContaining({ expectedVersion: 1 }), expect.objectContaining({ idempotencyKey: expect.any(String) })))
  })

  it('completa los faltantes de Automation descontando las unidades pendientes sin emitir remito', async () => {
    mockRol('encargado')
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(createPedido({
      origen: 'AUTOMATION',
      descuentoPorRemito: true,
      estado: 'PENDIENTE_PARCIAL',
      remitos: [createRemito({ descuentoAprobadoAt: '2026-11-29T12:00:00.000Z', descuentoAprobadoPor: 'admin-1' })],
      items: [createPedidoItem({ cantidad: 10, cantidadEntregada: 4 })],
    }) as Pedido)
    vi.mocked(aleBetApi.remitos.disponibilidadFaltantes).mockResolvedValue({
      status: 'DISPONIBLE', stockTotal: 6, stockDeposito: 6, stockAcondicionado: 0, stockDisponiblePedido: 6,
      allocations: [{ itemPedidoId: 'item-1', productoId: 'prod-1', loteId: 'lote-1', cantidad: 6 }],
      lotes: [{ itemPedidoId: 'item-1', productoId: 'prod-1', loteId: 'lote-1', numero: 'L-001', fechaVencimiento: '2027-12-31T00:00:00.000Z', ubicacion: 'DEPOSITO', disponible: 6, vencido: false }],
      transferencias: [], shortfall: 0, fingerprint: 'f'.repeat(64),
    })
    vi.mocked(aleBetApi.remitos.completarFaltantes).mockRejectedValueOnce(new Error('Respuesta interrumpida'))

    renderDetalle()
    fireEvent.click(await screen.findByRole('button', { name: 'Completar pedido y descontar stock' }))
    const selector = await screen.findByRole('dialog', { name: 'Seleccionar lotes' })
    fireEvent.click(within(selector).getByRole('button', { name: 'Completar pedido y descontar stock' }))
    await waitFor(() => expect(vi.mocked(toast.error)).toHaveBeenCalledWith('Respuesta interrumpida'))
    fireEvent.click(within(selector).getByRole('button', { name: 'Completar pedido y descontar stock' }))

    await waitFor(() => expect(aleBetApi.remitos.completarFaltantes).toHaveBeenCalledWith(
      'pedido-1',
      {
        expectedVersion: 1,
        fingerprint: 'f'.repeat(64),
        selecciones: [{ itemPedidoId: 'item-1', productoId: 'prod-1', loteId: 'lote-1', cantidad: 6 }],
        transferencias: [],
      },
      expect.objectContaining({ idempotencyKey: expect.any(String) }),
    ))
    const calls = vi.mocked(aleBetApi.remitos.completarFaltantes).mock.calls
    expect(calls[0]?.[2]?.idempotencyKey).toBe(calls[1]?.[2]?.idempotencyKey)
    expect(aleBetApi.remitos.emitir).not.toHaveBeenCalled()
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Pedido despachado y stock descontado')
  })

  it('facturación emite entrega directa al cliente sin seleccionar transporte (AUTOMATION)', async () => {
    mockRol('facturacion')
    const sinRemito = createPedido({ estado: 'APROBADO', origen: 'AUTOMATION' })
    const vigente = createPedido({ estado: 'APROBADO', origen: 'AUTOMATION', remitos: [createRemito()] })
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValueOnce(sinRemito).mockResolvedValueOnce(vigente)
    Object.defineProperty(window.URL, 'createObjectURL', { configurable: true, writable: true, value: vi.fn(() => 'blob:mock') })
    vi.spyOn(window, 'open').mockReturnValue(null)
    renderDetalle()
    await screen.findByTestId('pedido-numero')
    expect(screen.queryByRole('button', { name: 'Tomar pedido' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Aprobar descuento' })).not.toBeInTheDocument()

    expect(screen.getByRole('button', { name: 'Emitir remito' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Emitir remito' }))
    await waitFor(() =>
      expect(aleBetApi.remitos.emitir).toHaveBeenCalledWith(
        'pedido-1',
        { expectedVersion: 1 },
        expect.objectContaining({ idempotencyKey: expect.any(String) }),
      ),
    )
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Remito emitido')
    await waitFor(() => expect(screen.getByText('Remito R-001')).toBeInTheDocument())
    expect(screen.getByText(/Transporte A/)).toBeInTheDocument()
  })

  it('facturación puede elegir explícitamente la entrega directa al domicilio del cliente', async () => {
    mockRol('facturacion')
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(createPedido({ estado: 'APROBADO', origen: 'AUTOMATION' }))
    renderDetalle()
    await screen.findByTestId('pedido-numero')

    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(screen.getByRole('button', { name: 'ENTREGA DIRECTA AL CLIENTE' }))
    expect(screen.getByText(/Se emitirá como entrega directa a:/)).toHaveTextContent('Calle 123')

    fireEvent.click(screen.getByRole('button', { name: 'Emitir remito' }))
    await waitFor(() => expect(aleBetApi.remitos.emitir).toHaveBeenCalledWith(
      'pedido-1',
      { expectedVersion: 1 },
      expect.objectContaining({ idempotencyKey: expect.any(String) }),
    ))
  })

  it('facturación inicializa el correlativo desde el pedido antes del primer remito', async () => {
    mockRol('facturacion')
    vi.mocked(aleBetApi.remitos.configuracion).mockResolvedValue({
      puntoVenta: '00001',
      proximoCorrelativo: null,
      numeracionInicializadaAt: null,
      cai: '52166218186464',
      caiVencimiento: '2027-04-17T00:00:00.000Z',
      caiVencido: false,
    })
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(createPedido({ estado: 'APROBADO', origen: 'AUTOMATION' }))
    renderDetalle()
    await screen.findByTestId('pedido-numero')
    await screen.findByRole('region', { name: 'Numeración de remitos pendiente' })

    fireEvent.change(screen.getByLabelText('Próximo número de remito'), { target: { value: '13216' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar numeración' }))
    await waitFor(() => expect(aleBetApi.remitos.actualizarConfiguracion).toHaveBeenCalledWith({ proximoCorrelativo: 13216 }))
  })

  it('facturación valida y emite transporte ocasional', async () => {
    mockRol('facturacion')
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(createPedido({ estado: 'APROBADO' }))
    renderDetalle()
    await screen.findByTestId('pedido-numero')
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(screen.getByRole('button', { name: /OTRO \/ TRANSPORTE OCASIONAL/i }))

    fireEvent.click(screen.getByRole('button', { name: 'Emitir remito' }))
    expect(screen.getByRole('alert')).toHaveTextContent('El transporte ocasional requiere nombre y dirección de al menos 2 caracteres')

    fireEvent.change(screen.getByLabelText('Nombre del transporte ocasional'), { target: { value: 'Flete Z' } })
    fireEvent.change(screen.getByLabelText('Dirección del transporte ocasional'), { target: { value: 'Ruta 8 km 60' } })
    fireEvent.click(screen.getByRole('button', { name: 'Emitir remito' }))
    await waitFor(() =>
      expect(aleBetApi.remitos.emitir).toHaveBeenCalledWith(
        'pedido-1',
        { transporteOcasional: { nombre: 'Flete Z', direccion: 'Ruta 8 km 60' }, expectedVersion: 1 },
        expect.objectContaining({ idempotencyKey: expect.any(String) }),
      ),
    )
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Remito emitido')
  })

  it('facturación descarga y anula el remito vigente', async () => {
    mockRol('facturacion')
    const vigente = createPedido({ estado: 'PREPARADO', remitos: [createRemito()] })
    const invalidado = createPedido({
      estado: 'PREPARADO',
      remitos: [createRemito({ estado: 'INVALIDADO', motivoInvalidacion: 'Error de carga', invalidadoAt: '2026-07-17T12:00:00.000Z' })],
    })
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(vigente)
    Object.defineProperty(window.URL, 'createObjectURL', { configurable: true, writable: true, value: vi.fn(() => 'blob:mock') })
    vi.spyOn(window, 'open').mockReturnValue(null)
    renderDetalle()
    await screen.findByTestId('pedido-numero')
    expect(screen.getByText('Remito R-001')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Descargar' }))
    await waitFor(() => expect(aleBetApi.remitos.pdf).toHaveBeenCalledWith('pedido-1'))

    fireEvent.click(screen.getByRole('button', { name: 'Anular' }))
    expect(screen.getByText('El remito dejará de estar vigente y podrá emitirse uno nuevo.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Anular remito' }))
    expect(screen.getByRole('alert')).toHaveTextContent('El motivo es obligatorio')
    expect(aleBetApi.remitos.anular).not.toHaveBeenCalled()

    // simulate re-fetch by updating the mock before firing the mutation success
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(invalidado)

    fireEvent.change(screen.getByLabelText('Motivo *'), { target: { value: 'Error de carga' } })
    fireEvent.click(screen.getByRole('button', { name: 'Anular remito' }))
    await waitFor(() =>
      expect(aleBetApi.remitos.anular).toHaveBeenCalledWith(
        'pedido-1',
        'remito-1',
        { motivo: 'Error de carga' },
        expect.objectContaining({ idempotencyKey: expect.any(String) }),
      ),
    )
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Remito anulado')
    await waitFor(() => expect(screen.getByText('Remitos anteriores')).toBeInTheDocument())
    expect(screen.getByText('Anulado')).toBeInTheDocument()
    expect(screen.getByText('Motivo: Error de carga')).toBeInTheDocument()
  })

  it('409 stock: conserva el carrito y muestra el mensaje del servidor (MANUAL)', async () => {
    mockRol('vendedor')
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(createPedido({ origen: 'MANUAL', estado: 'BORRADOR' }))
    vi.mocked(aleBetApi.pedidos.update).mockRejectedValue(
      new ApiError(409, 'Stock insuficiente para reservar producto prod-1. Disponible: 5u, solicitado: 25u'),
    )
    renderDetalle()
    await screen.findByTestId('pedido-numero')
    fireEvent.click(within(linea('prod-1')).getByRole('button', { name: 'Sumar cajas' }))
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() =>
      expect(vi.mocked(toast.error)).toHaveBeenCalledWith(
        'Stock insuficiente para reservar producto prod-1. Disponible: 5u, solicitado: 25u',
      ),
    )
    expect(linea('prod-1')).toHaveTextContent('25 unidades')
    await waitFor(() => expect(aleBetApi.productos.list).toHaveBeenCalled())
  })

  it('409 versión: recarga el pedido con el toast del spec', async () => {
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(createPedido())
    vi.mocked(aleBetApi.pedidos.update).mockRejectedValue(
      new ApiError(409, 'La versión del pedido cambió; actualizá antes de reintentar'),
    )
    renderDetalle()
    await screen.findByTestId('pedido-numero')
    fireEvent.click(within(linea('prod-1')).getByRole('button', { name: 'Sumar cajas' }))
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() =>
      expect(vi.mocked(toast.error)).toHaveBeenCalledWith('La versión del pedido cambió; se recargó. Reintentá.'),
    )
    await waitFor(() => expect(aleBetApi.pedidos.get).toHaveBeenCalledTimes(3))
  })

  it('banner de cancelación: armador asignado confirma con motivo precargado', async () => {
    mockRol('armador')
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(
      createPedido({
        estado: 'EN_ARMADO',
        armadorId: 'sub-1',
        cancelacionSolicitadaAt: '2026-07-17T09:00:00.000Z',
        cancelacionSolicitadaPor: 'vendedor-1',
        motivoCancelacion: 'Falta producto',
      }),
    )
    renderDetalle()
    const banner = await screen.findByTestId('banner-cancelacion')
    expect(within(banner).getByText('Cancelación solicitada')).toBeInTheDocument()
    expect(within(banner).getByText('Motivo: Falta producto')).toBeInTheDocument()

    fireEvent.click(within(banner).getByRole('button', { name: 'Confirmar cancelación' }))
    expect(within(sheet()).getByLabelText('Motivo')).toHaveValue('Falta producto')
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Confirmar cancelación' }))
    await waitFor(() =>
      expect(aleBetApi.pedidos.confirmarCancelacion).toHaveBeenCalledWith(
        'pedido-1',
        { expectedVersion: 1, motivo: 'Falta producto' },
        expect.objectContaining({ idempotencyKey: expect.any(String) }),
      ),
    )
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Pedido cancelado')
  })

  it('banner de cancelación: vendedor ve espera de confirmación', async () => {
    mockRol('vendedor')
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(
      createPedido({
        estado: 'EN_ARMADO',
        vendedorId: 'sub-1',
        cancelacionSolicitadaAt: '2026-07-17T09:00:00.000Z',
        cancelacionSolicitadaPor: 'vendedor-1',
        motivoCancelacion: 'Falta producto',
      }),
    )
    renderDetalle()
    const banner = await screen.findByTestId('banner-cancelacion')
    expect(within(banner).getByText('Esperando confirmación del armador')).toBeInTheDocument()
    expect(within(banner).queryByRole('button', { name: 'Confirmar cancelación' })).not.toBeInTheDocument()
  })

  it('barra sticky del armador (mobile): APROBADO → Tomar pedido sin duplicar en desktop', async () => {
    mockRol('armador')
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(createPedido({ estado: 'APROBADO' }))
    renderDetalle()
    await screen.findByTestId('pedido-numero')

    const bar = screen.getByTestId('armador-action-bar')
    expect(bar.className).toMatch(/\bfixed\b/)
    expect(bar.className).toContain('lg:hidden')
    expect(bar.className).toMatch(/z-40/)
    expect(barra().getByRole('button', { name: 'Tomar pedido' }).className).toContain('min-h-11')

    const tomarDesktop = screen.getByTestId('accion-tomar-desktop')
    expect(tomarDesktop.className).toContain('hidden')
    expect(tomarDesktop.className).toContain('lg:block')
  })

  it('barra sticky del armador (mobile): EN_ARMADO → progreso compacto y Preparar con faltantes', async () => {
    mockRol('armador')
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(
      createPedido({ estado: 'EN_ARMADO', armadorId: 'sub-1', items: [createPedidoItem({ completado: false })] }),
    )
    renderDetalle()
    await screen.findByTestId('pedido-numero')

    expect(barra().getByText('0/1')).toBeInTheDocument()
    expect(barra().getByRole('button', { name: 'FINALIZAR ARMADO' })).toBeDisabled()
    expect(barra().getByText('Faltan 1 producto')).toBeInTheDocument()

    const armadoDesktop = screen.getByText('Armado').closest('section')
    expect(armadoDesktop?.className).toContain('hidden')
    expect(armadoDesktop?.className).toContain('lg:block')
  })

  it('barra sticky del armador (mobile): PREPARADO con remito → Aprobar descuento', async () => {
    mockRol('armador')
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(
      createPedido({ estado: 'PREPARADO', armadorId: 'sub-1', remitos: [createRemito()] }),
    )
    renderDetalle()
    await screen.findByTestId('pedido-numero')

    expect(barra().getByRole('button', { name: 'Aprobar descuento' })).toBeInTheDocument()
    const despacharDesktop = screen.getByTestId('accion-despachar-desktop')
    expect(despacharDesktop.className).toContain('hidden')
    expect(despacharDesktop.className).toContain('lg:block')
  })

  it('barra sticky del armador (mobile): cancelación solicitada → Confirmar cancelación', async () => {
    mockRol('armador')
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(
      createPedido({
        estado: 'EN_ARMADO',
        armadorId: 'sub-1',
        cancelacionSolicitadaAt: '2026-07-17T09:00:00.000Z',
        cancelacionSolicitadaPor: 'vendedor-1',
        motivoCancelacion: 'Falta producto',
      }),
    )
    renderDetalle()
    await screen.findByTestId('pedido-numero')

    expect(barra().getByRole('button', { name: 'Confirmar cancelación' })).toBeInTheDocument()
    const cancelarDesktop = screen.getByTestId('accion-cancelacion-desktop')
    expect(cancelarDesktop.className).toContain('hidden')
    expect(cancelarDesktop.className).toContain('lg:block')
  })

  it('barra sticky del armador: Tomar pedido desde la barra confirma y llama a la API', async () => {
    mockRol('armador')
    vi.mocked(aleBetApi.pedidos.get)
      .mockResolvedValueOnce(createPedido({ estado: 'APROBADO' }))
      .mockResolvedValue(createPedido({ estado: 'EN_ARMADO', armadorId: 'sub-1' }))
    renderDetalle()
    await screen.findByTestId('pedido-numero')

    fireEvent.click(barra().getByRole('button', { name: 'Tomar pedido' }))
    expect(confirmDialog().getByText(/Quedará asignado a vos para el armado/)).toBeInTheDocument()
    fireEvent.click(confirmDialog().getByRole('button', { name: 'Tomar pedido' }))
    await waitFor(() => expect(aleBetApi.pedidos.tomar).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByText('En armado')).toBeInTheDocument())
  })

  it('transporte ocasional inválido: toast global, foco en el primer campo y no emite', async () => {
    mockRol('facturacion')
    vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(createPedido({ estado: 'APROBADO' }))
    renderDetalle()
    await screen.findByTestId('pedido-numero')
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(screen.getByRole('button', { name: /OTRO \/ TRANSPORTE OCASIONAL/i }))

    fireEvent.change(screen.getByLabelText('Nombre del transporte ocasional'), { target: { value: 'F' } })
    fireEvent.click(screen.getByRole('button', { name: 'Emitir remito' }))
    expect(screen.getByRole('alert')).toHaveTextContent(
      'El transporte ocasional requiere nombre y dirección de al menos 2 caracteres',
    )
    expect(vi.mocked(toast.error)).toHaveBeenCalledWith('Completá nombre y dirección del transporte ocasional')
    expect(screen.getByLabelText('Nombre del transporte ocasional')).toHaveFocus()
    expect(aleBetApi.remitos.emitir).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Nombre del transporte ocasional'), { target: { value: 'Flete Z' } })
    fireEvent.change(screen.getByLabelText('Dirección del transporte ocasional'), { target: { value: 'R' } })
    fireEvent.click(screen.getByRole('button', { name: 'Emitir remito' }))
    expect(screen.getByLabelText('Dirección del transporte ocasional')).toHaveFocus()
    expect(vi.mocked(toast.error)).toHaveBeenCalledTimes(2)
    expect(aleBetApi.remitos.emitir).not.toHaveBeenCalled()
  })

  // ===========================================================================
  // DESIGN-01 — Interaction & Motion System tests
  // We do NOT test specific durations or animation values.
  // We test: interaction states, loading/success/error feedback, and
  // that prefers-reduced-motion does not break functionality.
  // ===========================================================================

  describe('DESIGN-01 — Button interaction states', () => {
    it('confirm dialog: action button is disabled (loading) while API is pending', async () => {
      // Tomar requires estado APROBADO
      mockRol('armador')
      vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(createPedido({ estado: 'APROBADO' }))
      let resolveTomar!: (value: ReturnType<typeof createPedido>) => void
      vi.mocked(aleBetApi.pedidos.tomar).mockImplementation(
        () => new Promise((resolve) => { resolveTomar = resolve }),
      )
      renderDetalle()
      await screen.findByTestId('pedido-numero')
      // Tomar is in the mobile action bar for armador
      fireEvent.click(barra().getByRole('button', { name: 'Tomar pedido' }))
      fireEvent.click(confirmDialog().getByRole('button', { name: 'Tomar pedido' }))

      // Wait for React to re-render with isPending=true → button must be disabled
      await waitFor(() =>
        expect(confirmDialog().getByRole('button', { name: 'Tomar pedido' })).toBeDisabled()
      )

      resolveTomar(createPedido({ estado: 'EN_ARMADO', armadorId: 'sub-1' }))
      await waitFor(() => expect(vi.mocked(toast.success)).toHaveBeenCalled())
    })

    it('confirm dialog: Volver button is disabled while action is loading', async () => {
      // Tomar requires estado APROBADO
      mockRol('armador')
      vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(createPedido({ estado: 'APROBADO' }))
      let resolveTomar!: (value: ReturnType<typeof createPedido>) => void
      vi.mocked(aleBetApi.pedidos.tomar).mockImplementation(
        () => new Promise((resolve) => { resolveTomar = resolve }),
      )
      renderDetalle()
      await screen.findByTestId('pedido-numero')
      fireEvent.click(barra().getByRole('button', { name: 'Tomar pedido' }))
      fireEvent.click(confirmDialog().getByRole('button', { name: 'Tomar pedido' }))

      // Wait for React to re-render with isPending=true → Volver must be disabled
      await waitFor(() =>
        expect(confirmDialog().getByRole('button', { name: 'Volver' })).toBeDisabled()
      )

      resolveTomar(createPedido({ estado: 'EN_ARMADO', armadorId: 'sub-1' }))
      await waitFor(() => expect(vi.mocked(toast.success)).toHaveBeenCalled())
    })
  })

  describe('DESIGN-01 — Armador: preparado / desmarcar states', () => {
    function setupArmadorEnArmado(completado = false) {
      mockRol('armador')
      const pedido = createPedido({
        estado: 'EN_ARMADO',
        armadorId: 'sub-1',
        items: [createPedidoItem({ completado })],
      })
      vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(pedido)
      return pedido
    }

    it('item pendiente: shows MARCAR PREPARADO button', async () => {
      setupArmadorEnArmado(false)
      renderDetalle()
      await screen.findByTestId('pedido-numero')
      expect(within(linea('prod-1')).getByRole('button', { name: 'MARCAR PREPARADO' })).toBeInTheDocument()
    })

    it('after marking preparado: badge ✓ PREPARADO appears and count updates', async () => {
      setupArmadorEnArmado(false)
      const completado = createPedido({
        estado: 'EN_ARMADO',
        armadorId: 'sub-1',
        version: 2,
        items: [createPedidoItem({ completado: true })],
      })
      vi.mocked(aleBetApi.pedidos.completarItem).mockResolvedValue(completado)
      let call = 0
      const fixtures = [
        createPedido({ estado: 'EN_ARMADO', armadorId: 'sub-1', items: [createPedidoItem({ completado: false })] }),
        completado,
        completado,
      ]
      vi.mocked(aleBetApi.pedidos.get).mockImplementation(() =>
        Promise.resolve(fixtures[Math.min(call++, fixtures.length - 1)])
      )

      renderDetalle()
      await screen.findByTestId('pedido-numero')

      fireEvent.click(within(linea('prod-1')).getByRole('button', { name: 'MARCAR PREPARADO' }))
      await waitFor(() => expect(aleBetApi.pedidos.completarItem).toHaveBeenCalled())
      await waitFor(() => expect(screen.getByText('1 de 1 productos preparados')).toBeInTheDocument())
      // Badge with ✓ PREPARADO must be present
      await waitFor(() => expect(within(linea('prod-1')).getByText('✓ PREPARADO')).toBeInTheDocument())
    })

    it('preparado item: shows Desmarcar button', async () => {
      setupArmadorEnArmado(true)
      renderDetalle()
      await screen.findByTestId('pedido-numero')
      expect(within(linea('prod-1')).getByRole('button', { name: 'Desmarcar' })).toBeInTheDocument()
    })

    it('desmarcar: calls completarItem and reverts count', async () => {
      setupArmadorEnArmado(true)
      const unmarked = createPedido({
        estado: 'EN_ARMADO',
        armadorId: 'sub-1',
        version: 2,
        items: [createPedidoItem({ completado: false })],
      })
      vi.mocked(aleBetApi.pedidos.completarItem).mockResolvedValue(unmarked)
      let call = 0
      const fixtures = [
        createPedido({ estado: 'EN_ARMADO', armadorId: 'sub-1', items: [createPedidoItem({ completado: true })] }),
        unmarked,
        unmarked,
      ]
      vi.mocked(aleBetApi.pedidos.get).mockImplementation(() =>
        Promise.resolve(fixtures[Math.min(call++, fixtures.length - 1)])
      )

      renderDetalle()
      await screen.findByTestId('pedido-numero')

      fireEvent.click(within(linea('prod-1')).getByRole('button', { name: 'Desmarcar' }))
      await waitFor(() => expect(aleBetApi.pedidos.completarItem).toHaveBeenCalled())
      await waitFor(() => expect(screen.getByText('0 de 1 productos preparados')).toBeInTheDocument())
    })
  })

  describe('DESIGN-01 — Armador: espera producción', () => {
    it('espera producción button appears for armador items', async () => {
      mockRol('armador')
      vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(
        createPedido({ estado: 'EN_ARMADO', armadorId: 'sub-1', items: [createPedidoItem({ completado: false })] }),
      )
      renderDetalle()
      await screen.findByTestId('pedido-numero')
      expect(within(linea('prod-1')).getByRole('button', { name: '⏳ ESPERA PRODUCCIÓN' })).toBeInTheDocument()
    })

    it('toggling espera producción shows ESPERA PRODUCCIÓN badge and updates summary', async () => {
      mockRol('armador')
      vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(
        createPedido({ estado: 'EN_ARMADO', armadorId: 'sub-1', items: [createPedidoItem({ completado: false })] }),
      )
      renderDetalle()
      await screen.findByTestId('pedido-numero')

      fireEvent.click(within(linea('prod-1')).getByRole('button', { name: '⏳ ESPERA PRODUCCIÓN' }))

      // Badge must appear on the line
      expect(within(linea('prod-1')).getByText('ESPERA PRODUCCIÓN')).toBeInTheDocument()
      // Summary text must mention espera
      expect(screen.getByText(/esperando producción/)).toBeInTheDocument()
    })
  })

  describe('DESIGN-01 — Armador: finalizar armado', () => {
    it('finalizar armado: calls preparar API and shows success toast', async () => {
      mockRol('armador')
      const enArmado = createPedido({
        estado: 'EN_ARMADO',
        armadorId: 'sub-1',
        items: [createPedidoItem({ completado: true })],
      })
      const preparado = createPedido({
        estado: 'PREPARADO',
        armadorId: 'sub-1',
        version: 2,
        items: [createPedidoItem({ completado: true })],
      })
      let call = 0
      const fixtures = [enArmado, enArmado, preparado, preparado, preparado]
      vi.mocked(aleBetApi.pedidos.get).mockImplementation(() =>
        Promise.resolve(fixtures[Math.min(call++, fixtures.length - 1)])
      )

      renderDetalle()
      await screen.findByTestId('pedido-numero')

      fireEvent.click(barra().getByRole('button', { name: 'FINALIZAR ARMADO' }))
      fireEvent.click(confirmDialog().getByRole('button', { name: 'FINALIZAR ARMADO' }))

      // The preparar API must be called
      await waitFor(() => expect(aleBetApi.pedidos.preparar).toHaveBeenCalled())
      // Success toast must fire after the 700ms feedback delay in the source code
      await waitFor(() => expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Pedido preparado'), { timeout: 3000 })
    })

    it('finalizar armado on error: does NOT show success state, resets finalizandoArmado', async () => {
      mockRol('armador')
      const enArmado = createPedido({
        estado: 'EN_ARMADO',
        armadorId: 'sub-1',
        items: [createPedidoItem({ completado: true })],
      })
      vi.mocked(aleBetApi.pedidos.get).mockResolvedValue(enArmado)
      vi.mocked(aleBetApi.pedidos.preparar).mockRejectedValue(new Error('Conflict 409'))

      renderDetalle()
      await screen.findByTestId('pedido-numero')

      fireEvent.click(barra().getByRole('button', { name: 'FINALIZAR ARMADO' }))
      fireEvent.click(confirmDialog().getByRole('button', { name: 'FINALIZAR ARMADO' }))

      await waitFor(() => expect(vi.mocked(toast.error)).toHaveBeenCalledWith('Conflict 409'))

      // After error: FINALIZAR ARMADO button must be available again (not stuck in success state)
      await waitFor(() => expect(barra().getByRole('button', { name: 'FINALIZAR ARMADO' })).toBeEnabled())
      // Success text must NOT appear
      expect(screen.queryByText('✓ ARMADO FINALIZADO')).not.toBeInTheDocument()
    })
  })

  describe('DESIGN-01 — Modal/dialog does not block navigation', () => {
    it('confirm dialog backdrop click closes the dialog without executing action', async () => {
      renderDetalle()
      await screen.findByTestId('pedido-numero')

      fireEvent.click(screen.getByRole('button', { name: 'Aprobar' }))
      expect(screen.getByTestId('confirm-dialog')).toBeInTheDocument()

      // Click on backdrop (the outer confirm-dialog div, not the inner dialog)
      fireEvent.click(screen.getByTestId('confirm-dialog'))

      expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument()
      expect(aleBetApi.pedidos.aprobar).not.toHaveBeenCalled()
    })
  })
})
