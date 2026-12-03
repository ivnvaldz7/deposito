import { renderWithQueryClient as render } from '@/test-utils'
import { describe, it, expect, vi, beforeEach, beforeAll, afterEach } from 'vitest'
import { screen, waitFor, within, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { apiClient } from '@/lib/api-client'
import { aleBetApi } from '../../lib/api'
import { useAuthStore } from '@/stores/auth-store'
import { createMockUser } from '@/test-utils'
import ProductosPage from '../ProductosPage'
import { createLote, createProducto, createProductoList } from './fixtures/ale-bet-mock-factories'
import { readFileSync } from 'node:fs'

vi.mock('../../lib/api', () => ({
  aleBetApi: {
    dashboard: vi.fn(),
    productos: { list: vi.fn(), search: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), lotes: { list: vi.fn(), create: vi.fn(), update: vi.fn() }, stock: { get: vi.fn(), lotes: { create: vi.fn(), ajuste: vi.fn() } } },
    clientes: { list: vi.fn(), create: vi.fn(), update: vi.fn() },
    pedidos: { list: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), aprobar: vi.fn(), tomar: vi.fn(), completarItem: vi.fn(), preparar: vi.fn(), cancelar: vi.fn(), confirmarCancelacion: vi.fn(), despachar: vi.fn() },
    transportistas: { list: vi.fn(), create: vi.fn(), update: vi.fn() },
    remitos: { emitir: vi.fn(), anular: vi.fn(), pdf: vi.fn() },
    stock: { get: vi.fn(), movimientos: vi.fn() },
    historial: { list: vi.fn(), exportDownload: vi.fn() },
  },
}))

vi.mock('@/stores/auth-store', () => ({ useAuthStore: vi.fn() }))

function mockRol(rol: string) {
  const user = createMockUser({ apps: { 'ale-bet': { rol, activo: true } } })
  ;(useAuthStore as unknown as ReturnType<typeof vi.fn>).mockImplementation(
    (selector: (state: { user: typeof user; token: string }) => unknown) =>
      selector({ user, token: 'token' }),
  )
}

function renderPage() {
  return render(
    <MemoryRouter>
      <ProductosPage />
    </MemoryRouter>,
  )
}

describe('ProductosPage', () => {
  beforeAll(() => {
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value(this: HTMLDialogElement) { this.setAttribute('open', '') } })
    Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value(this: HTMLDialogElement) { this.removeAttribute('open') } })
  })
  beforeEach(() => {
    vi.clearAllMocks()
    mockRol('admin')
  })
  afterEach(() => vi.unstubAllGlobals())

  function mobileViewport() {
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  }

  it('en móvil usa las tarjetas compactas sin resumen, ubicación, barras ni total', async () => {
    mobileViewport()
    vi.mocked(aleBetApi.productos.list).mockResolvedValue(createProductoList())
    renderPage()
    const cards = await screen.findByTestId('productos-mobile')
    expect(screen.queryByText('Productos visibles')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Filtrar ubicación')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Referencias de distribución')).not.toBeInTheDocument()
    expect(within(cards).queryByText('Total')).not.toBeInTheDocument()
    expect(within(cards).queryByRole('img')).not.toBeInTheDocument()
    expect(within(cards).getAllByRole('button', { name: 'Gestionar' })).toHaveLength(2)
    expect(within(cards).queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument()
    fireEvent.change(screen.getByPlaceholderText('Buscar producto o lote con stock...'), { target: { value: 'Producto A' } })
    expect(within(cards).getByText('Producto A')).toBeInTheDocument()
    expect(within(cards).queryByText('Producto B')).not.toBeInTheDocument()
  })

  it('Gestionar reúne la edición y los lotes y guarda por el contrato existente', async () => {
    mobileViewport()
    const producto = createProducto({ nombre: 'Producto A' })
    vi.mocked(aleBetApi.productos.list).mockResolvedValue([producto])
    vi.mocked(aleBetApi.productos.stock.get).mockResolvedValue({ lotes: [createLote({ numero: 'AM0140', stockDeposito: 10, stockTotal: 10 })], ubicaciones: [] })
    vi.mocked(aleBetApi.productos.update).mockResolvedValue({ ...producto, nombre: 'Nombre actualizado' })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Gestionar' }))
    const editor = await screen.findByRole('region', { name: 'Editar datos del producto' })
    expect(screen.getByText('LOTE AM0140')).toBeInTheDocument()
    fireEvent.change(within(editor).getByLabelText('Nombre del producto'), { target: { value: 'Nombre actualizado' } })
    fireEvent.click(within(editor).getByRole('button', { name: 'Guardar producto' }))
    await waitFor(() => expect(aleBetApi.productos.update).toHaveBeenCalledWith(producto.id, { nombre: 'Nombre actualizado', stockMinimo: producto.stockMinimo ?? null }))
  })

  it('en móvil conserva la gestión de lotes sin habilitar edición para encargado', async () => {
    mobileViewport()
    mockRol('encargado')
    vi.mocked(aleBetApi.productos.list).mockResolvedValue(createProductoList())
    vi.mocked(aleBetApi.productos.stock.get).mockResolvedValue({ lotes: [createLote({ numero: 'AM0140', stockDeposito: 10, stockTotal: 10 })], ubicaciones: [] })
    renderPage()
    fireEvent.click((await screen.findAllByRole('button', { name: 'Gestionar' }))[0])
    await screen.findByText('LOTE AM0140')
    expect(screen.queryByRole('region', { name: 'Editar datos del producto' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Guardar producto' })).not.toBeInTheDocument()
  })

  it('un guardado pendiente de otro producto no cambia la gestión abierta después', async () => {
    mobileViewport()
    const [first, second] = createProductoList()
    vi.mocked(aleBetApi.productos.list).mockResolvedValue([first, second])
    vi.mocked(aleBetApi.productos.stock.get).mockResolvedValue({ lotes: [], ubicaciones: [] })
    let finishSave: ((value: typeof first) => void) | undefined
    vi.mocked(aleBetApi.productos.update).mockImplementation(() => new Promise(resolve => { finishSave = resolve }))
    renderPage()
    fireEvent.click((await screen.findAllByRole('button', { name: 'Gestionar' }))[0])
    fireEvent.change(await screen.findByLabelText('Nombre del producto'), { target: { value: 'Nombre actualizado de A' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar producto' }))
    await waitFor(() => expect(finishSave).toBeDefined())
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar gestión de stock' }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Gestionar' })[1])
    expect(await screen.findByRole('heading', { name: second.nombre })).toBeInTheDocument()
    finishSave?.({ ...first, nombre: 'Nombre actualizado de A' })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Guardar producto' })).toBeEnabled())
    expect(screen.getByRole('heading', { name: second.nombre })).toBeInTheDocument()
    expect(screen.getByLabelText('Nombre del producto')).toHaveValue(second.nombre)
  })

  it('en móvil sin permisos permite leer lotes pero no muestra Gestionar', async () => {
    mobileViewport()
    mockRol('vendedor')
    vi.mocked(aleBetApi.productos.list).mockResolvedValue([createProducto({ lotes: [createLote({ numero: 'AM0140' })] })])
    renderPage()
    const cards = await screen.findByTestId('productos-mobile')
    expect(within(cards).queryByRole('button', { name: 'Gestionar' })).not.toBeInTheDocument()
    fireEvent.click(within(cards).getByRole('button'))
    expect(screen.getByText('LOTE AM0140')).toBeInTheDocument()
  })

  it('muestra conteos por ubicación desde el inicio y los actualiza con los filtros', async () => {
    vi.mocked(aleBetApi.productos.list).mockResolvedValue([
      createProducto({ id: 'p1', nombre: 'Producto uno', stockDeposito: 10, stockAcondicionado: 5, stockTotal: 15 }),
      createProducto({ id: 'p2', nombre: 'Producto dos', stockDeposito: 0, stockAcondicionado: 7, stockTotal: 7 }),
      createProducto({ id: 'p3', nombre: 'Producto tres', stockDeposito: 0, stockAcondicionado: 0, stockTotal: 0 }),
    ])
    renderPage()
    await screen.findByText('Producto uno')
    const metric = (name: string) => screen.getByText(name, { selector: 'p' }).parentElement!.parentElement!
    expect(metric('Productos visibles')).toHaveTextContent('3')
    expect(metric('Con stock en Depósito')).toHaveTextContent('1 producto')
    expect(metric('Con stock en Acondicionado')).toHaveTextContent('2 productos')
    expect(metric('Sin stock')).toHaveTextContent('1 producto')
    fireEvent.change(screen.getByLabelText('Filtrar ubicación'), { target: { value: 'deposito' } })
    expect(metric('Productos visibles')).toHaveTextContent('1')
    expect(metric('Con stock en Acondicionado')).toHaveTextContent('1 producto')
    expect(metric('Sin stock')).toHaveTextContent('0 productos')
  })


  it('abre el alta de producción desde Nuevo producto y conserva el mismo intento al reintentar varias presentaciones', async () => {
    vi.mocked(aleBetApi.productos.list).mockResolvedValue(createProductoList())
    const catalog = vi.spyOn(apiClient, 'get').mockResolvedValue([
      { id: 'plus-250', nombre: 'OLIVITASAN PLUS 250 ML', prefijoLote: 'PL' },
      { id: 'plus-500', nombre: 'OLIVITASAN PLUS 500 ML', prefijoLote: 'PL' },
    ])
    const save = vi.spyOn(apiClient, 'post').mockRejectedValueOnce(new Error('Sin conexión')).mockResolvedValue({ lotes: [] })
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Nuevo producto' }))
    await user.click(screen.getByRole('button', { name: 'Nuevo lote de producción' }))
    const dialog = await screen.findByRole('dialog', { name: 'Nuevo lote de producción' })
    await waitFor(() => expect(catalog).toHaveBeenCalledWith('/ale-bet/productos/produccion/catalogo'))
    fireEvent.change(within(dialog).getByLabelText('Mes de producción'), { target: { value: '2026-12' } })
    await user.type(within(dialog).getByLabelText('Producto y presentación'), 'OLIVITASAN PLUS 250 ML')
    expect(within(dialog).getByLabelText('Número de lote')).toHaveValue('PL')
    await user.type(within(dialog).getByLabelText('Número de lote'), '0630')
    await user.type(within(dialog).getByLabelText('Cantidad (uds)'), '120')
    await user.click(within(dialog).getByRole('button', { name: '+ Agregar renglón' }))
    await user.type(within(dialog).getAllByLabelText('Producto y presentación')[1], 'OLIVITASAN PLUS 500 ML')
    await user.type(within(dialog).getAllByLabelText('Número de lote')[1], '0630')
    await user.type(within(dialog).getAllByLabelText('Cantidad (uds)')[1], '240')
    await user.selectOptions(within(dialog).getAllByLabelText('Ubicación')[1], 'DEPOSITO')
    await user.click(within(dialog).getByRole('button', { name: 'Revisar ingreso' }))
    expect(save).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Confirmar ingreso' }))
    await screen.findByText('Sin conexión')
    await user.click(screen.getByRole('button', { name: 'Confirmar ingreso' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(save).toHaveBeenCalledTimes(2)
    expect(save.mock.calls[0][0]).toBe('/ale-bet/productos/produccion/altas')
    expect(save.mock.calls[0][1]).toEqual({ mes: '2026-12', lineas: [
      { productoId: 'plus-250', numero: 'PL0630', real: 120, ubicacion: 'ACONDICIONADO' },
      { productoId: 'plus-500', numero: 'PL0630', real: 240, ubicacion: 'DEPOSITO' },
    ] })
    expect(save.mock.calls[1]).toEqual(save.mock.calls[0])
    catalog.mockRestore()
    save.mockRestore()
  })

  it('uses the canonical stock adjustment permission', () => {
    expect(readFileSync('src/modules/ale-bet/pages/ProductosPage.tsx', 'utf8')).not.toContain("'stock.adjust'")
  })

  it('renders loading state', () => {
    vi.mocked(aleBetApi.productos.list).mockReturnValue(new Promise(() => {}))
    renderPage()
    expect(screen.getByText('Cargando productos...')).toBeInTheDocument()
  })

  it('renders error state', async () => {
    vi.mocked(aleBetApi.productos.list).mockRejectedValue(new Error('Error al cargar productos'))
    renderPage()
    await waitFor(() => expect(screen.queryByText(/error/i)).toBeInTheDocument())
  })

  it('renders catalog with products and basic stock', async () => {
    vi.mocked(aleBetApi.productos.list).mockResolvedValue(createProductoList())
    renderPage()
    await waitFor(() => {
      expect(screen.getByText('Productos')).toBeInTheDocument()
    })
    const table = within(screen.getByTestId('productos-table'))
    expect(table.getByText('Producto A')).toBeInTheDocument()
    expect(table.getByText('Producto B')).toBeInTheDocument()

    // Comprobar stock
    expect(table.getAllByText('500').length).toBeGreaterThan(0)
    expect(table.getAllByText('50').length).toBeGreaterThan(0)
  })

  it('orders catalog presentations naturally after the API response', async () => {
    vi.mocked(aleBetApi.productos.list).mockResolvedValue([
      createProducto({ id: 'p-500', nombre: 'ENERGIZANTE 500 ML' }),
      createProducto({ id: 'p-100', nombre: 'ENERGIZANTE 100 ML' }),
      createProducto({ id: 'p-250-vacas', nombre: 'ENERGIZANTE 250 ML VACAS' }),
      createProducto({ id: 'p-25', nombre: 'ENERGIZANTE 25 ML' }),
      createProducto({ id: 'p-250', nombre: 'ENERGIZANTE 250 ML' }),
    ])
    renderPage()

    const rows = await screen.findAllByRole('row')
    expect(rows.slice(1).map((row) => within(row).getAllByRole('cell')[0]!.textContent)).toEqual([
      'ENERGIZANTE 25 ML',
      'ENERGIZANTE 100 ML',
      'ENERGIZANTE 250 ML',
      'ENERGIZANTE 250 ML VACAS',
      'ENERGIZANTE 500 ML',
    ])
  })

  it('usuario sin grant: no ve acciones de administración de productos ni de gestión de stock', async () => {
    mockRol('vendedor')
    vi.mocked(aleBetApi.productos.list).mockResolvedValue(createProductoList())
    renderPage()
    await waitFor(() => {
      expect(screen.getByText('Productos')).toBeInTheDocument()
    })

    const table = within(screen.getByTestId('productos-table'))
    expect(table.getByText('Producto A')).toBeInTheDocument()
    
    expect(screen.queryByRole('button', { name: 'Nuevo producto' })).not.toBeInTheDocument()
    expect(screen.queryAllByRole('button', { name: 'Editar' })).toHaveLength(0)
    expect(screen.queryAllByRole('button', { name: 'Eliminar' })).toHaveLength(0)
    expect(screen.queryAllByRole('button', { name: 'Gestionar stock' })).toHaveLength(0)
  })

  it('usuario con grant de gestión de stock: ve el botón y puede abrir el modal', async () => {
    mockRol('encargado')
    vi.mocked(aleBetApi.productos.list).mockResolvedValue(createProductoList())
    
    vi.mocked(aleBetApi.productos.stock.get).mockResolvedValue({
      lotes: [
        {
          id: 'lote-1',
          numero: 'L-2024-001',
          fechaProduccion: null,
          fechaVencimiento: null,
          activo: true,
          
          stockTotal: 100,
          stockDeposito: 100,
          stockAcondicionado: 0
        }
      ],
      ubicaciones: [
        { id: 'u-dep', codigo: 'DEPOSITO', nombre: 'Depósito Central' },
        { id: 'u-aco', codigo: 'ACONDICIONADO', nombre: 'Acondicionado' }
      ]
    } as any)
    
    renderPage()
    await waitFor(() => {
      expect(screen.getByText('Productos')).toBeInTheDocument()
    })

    expect(screen.queryByRole('button', { name: 'Nuevo producto' })).not.toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Gestionar stock' }).length).toBeGreaterThanOrEqual(1)

    fireEvent.click(screen.getAllByRole('button', { name: 'Gestionar stock' })[0])
    await waitFor(() => expect(screen.getByText('LOTE L-2024-001')).toBeInTheDocument())
  })

  it('abre el historial de lotes fuera del contenedor animado', async () => {
    mockRol('encargado')
    vi.mocked(aleBetApi.productos.list).mockResolvedValue(createProductoList())

    const { container } = render(
      <MemoryRouter>
        <div className="animate-content-enter">
          <ProductosPage />
        </div>
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Historial de lotes' }))
    const dialog = await screen.findByRole('dialog', { name: 'Historial de lotes' })

    expect(dialog).toBeVisible()
    expect(container.contains(dialog)).toBe(false)
    expect(within(dialog).getByText('Seleccione un producto o busque un lote en todos los productos.')).toBeInTheDocument()
  })

  it('usuario con full grants (admin): ve acciones de productos y de stock, sin eliminar el catálogo', async () => {
    mockRol('admin')
    vi.mocked(aleBetApi.productos.list).mockResolvedValue(createProductoList())
    
    renderPage()
    await waitFor(() => {
      expect(screen.getByText('Productos')).toBeInTheDocument()
    })

    expect(screen.getByRole('button', { name: 'Nuevo producto' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Editar' }).length).toBeGreaterThanOrEqual(1)
    expect(screen.queryAllByRole('button', { name: 'Eliminar' })).toHaveLength(0)
    expect(screen.getAllByRole('button', { name: 'Gestionar stock' }).length).toBeGreaterThanOrEqual(1)
  })

  it('no renderiza SKU para ningún rol (vendedor, encargado, admin)', async () => {
    const roles = ['vendedor', 'encargado', 'admin']
    
    for (const rol of roles) {
      mockRol(rol)
      vi.mocked(aleBetApi.productos.list).mockResolvedValue(createProductoList()) // includes SKU-001, SKU-002
      renderPage()
      
      await waitFor(() => {
        expect(screen.getByText('Productos')).toBeInTheDocument()
      })
      
      expect(screen.queryByText(/SKU/i)).not.toBeInTheDocument()
    }
  })

  it('no renderiza SKU al abrir el modal de Nuevo producto', async () => {
    mockRol('admin')
    vi.mocked(aleBetApi.productos.list).mockResolvedValue(createProductoList())
    renderPage()
    
    await waitFor(() => {
      expect(screen.getByText('Productos')).toBeInTheDocument()
    })
    
    fireEvent.click(screen.getByRole('button', { name: 'Nuevo producto' }))
    fireEvent.click(screen.getByRole('button', { name: 'Nuevo producto de catálogo' }))
    
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Nuevo producto' })).toBeInTheDocument()
    })
    
    expect(screen.queryByText(/SKU/i)).not.toBeInTheDocument()
    expect(screen.queryByPlaceholderText(/SKU/i)).not.toBeInTheDocument()
  })

  it('mantiene los inputs numéricos vacíos durante la edición y normaliza el submit', async () => {
    vi.mocked(aleBetApi.productos.list).mockResolvedValue(createProductoList())
    vi.mocked(aleBetApi.productos.create).mockResolvedValue(createProductoList()[0])
    const user = userEvent.setup()
    renderPage()

    await screen.findByText('Productos')
    await user.click(screen.getByRole('button', { name: 'Nuevo producto' }))
    await user.click(screen.getByRole('button', { name: 'Nuevo producto de catálogo' }))
    const inputs = screen.getAllByRole('spinbutton')
    const stockMinimo = inputs[0]
    const unidadesPorCaja = inputs[1]

    expect(stockMinimo).toHaveValue(null)
    await user.type(stockMinimo, '200')
    expect(stockMinimo).toHaveValue(200)
    await user.clear(stockMinimo)
    await user.type(stockMinimo, '0')
    expect(stockMinimo).toHaveValue(0)
    await user.type(unidadesPorCaja, '12')
    await user.click(screen.getByRole('button', { name: 'Crear' }))

    await waitFor(() => expect(aleBetApi.productos.create).toHaveBeenCalledWith({
      nombre: '', sku: '', stockMinimo: 0, unidadesPorCaja: 12,
    }))
  })

  it('no renderiza SKU al abrir el modal de Editar producto', async () => {
    mockRol('admin')
    vi.mocked(aleBetApi.productos.list).mockResolvedValue(createProductoList())
    renderPage()
    
    await waitFor(() => {
      expect(screen.getByText('Productos')).toBeInTheDocument()
    })
    
    const editButtons = screen.getAllByRole('button', { name: 'Editar' })
    fireEvent.click(editButtons[0])
    
    await waitFor(() => {
      expect(screen.getByText('Editar producto')).toBeInTheDocument()
    })
    
    expect(screen.queryByText(/SKU/i)).not.toBeInTheDocument()
    expect(screen.queryByPlaceholderText(/SKU/i)).not.toBeInTheDocument()
  })

  describe('Lectura de stock general - Regresión visual', () => {
    const roles = ['vendedor', 'facturacion', 'armador', 'encargado']
    
    const mockProductoAMANTINA = {
      ...createProductoList()[0],
      id: 'prod-amantina',
      nombre: 'AMANTINA 500 ML',
      stockTotal: 80,
      stockDeposito: 40,
      stockAcondicionado: 40,
      lotes: [
        { id: 'l1', numero: 'AM0140', activo: true, stockTotal: 40, stockDeposito: 40, stockAcondicionado: 0, cajas: 0, sueltos: 0, fechaProduccion: null, fechaVencimiento: null },
        { id: 'l2', numero: 'AM0141', activo: true, stockTotal: 40, stockDeposito: 0, stockAcondicionado: 40, cajas: 0, sueltos: 0, fechaProduccion: null, fechaVencimiento: null }
      ]
    }

    for (const rol of roles) {
      it(`rol ${rol} ve 80 / 40 / 40 en AMANTINA 500 ML y puede expandir lotes`, async () => {
        mockRol(rol)
        vi.mocked(aleBetApi.productos.list).mockResolvedValue([mockProductoAMANTINA])
        renderPage()

        await waitFor(() => {
          expect(screen.getByText('AMANTINA 500 ML')).toBeInTheDocument()
        })

        // Verificar visualmente en la tabla principal
        const row = screen.getByText('AMANTINA 500 ML').closest('tr')!
        expect(within(row).getByText('80')).toBeInTheDocument()
        expect(within(row).getByRole('img', { name: 'Distribución: 40 en Depósito y 40 en Acondicionado' })).toBeInTheDocument()
        const forties = within(row).getAllByText('40')
        expect(forties.length).toBeGreaterThanOrEqual(2) // Al menos deposito y acondicionado

        // Click en la fila para expandir
        fireEvent.click(row)

        await waitFor(() => {
          expect(screen.getByText('LOTE AM0140')).toBeInTheDocument()
          expect(screen.getByText('LOTE AM0141')).toBeInTheDocument()
        })
        
        // Verificar lotes 
        const lote1 = screen.getByText('LOTE AM0140').parentElement!.parentElement!
        expect(within(lote1).getByText('40')).toBeInTheDocument() // depósito
        expect(within(lote1).getByText('Total: 40 unidades')).toBeInTheDocument()
        expect(within(lote1).getByText('0')).toBeInTheDocument() // acondicionado
        
        const lote2 = screen.getByText('LOTE AM0141').parentElement!.parentElement!
        expect(within(lote2).getByText('40')).toBeInTheDocument() // acondicionado
        expect(within(lote2).getByText('Total: 40 unidades')).toBeInTheDocument()
        expect(within(lote2).getByText('0')).toBeInTheDocument() // deposito
      })
    }

    it('filtra por ubicación y busca por número de lote', async () => {
      mockRol('encargado')
      vi.mocked(aleBetApi.productos.list).mockResolvedValue([
        mockProductoAMANTINA,
        createProducto({ id: 'otro', nombre: 'OTRO PRODUCTO', stockDeposito: 10, stockAcondicionado: 0, stockTotal: 10 }),
      ])
      renderPage()
      await screen.findByText('AMANTINA 500 ML')
      fireEvent.change(screen.getByLabelText('Filtrar ubicación'), { target: { value: 'acondicionado' } })
      expect(screen.getByText('AMANTINA 500 ML')).toBeInTheDocument()
      expect(screen.queryByText('OTRO PRODUCTO')).not.toBeInTheDocument()
      fireEvent.change(screen.getByPlaceholderText('Buscar producto o lote con stock...'), { target: { value: 'AM0141' } })
      expect(within(screen.getByTestId('productos-table')).getByText('AMANTINA 500 ML')).toBeInTheDocument()
      fireEvent.change(screen.getByPlaceholderText('Buscar producto o lote con stock...'), { target: { value: 'INEXISTENTE' } })
      expect(screen.queryByText('AMANTINA 500 ML')).not.toBeInTheDocument()
    })
  })
})
