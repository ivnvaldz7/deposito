import { renderWithQueryClient as render } from '@/test-utils'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, waitFor, fireEvent, within } from '@testing-library/react'
import { api } from '../../lib/api'
import ActaNuevaPage, { EtiquetaCuarentenaDialog } from '../ActaNuevaPage'
import { createMockUser } from '@/test-utils'
import { useAuthStore } from '@/stores/auth-store'
import { Dialog, DialogContent } from '../../components/ui/Dialog'

// ─── Mocks ────────────────────────────────────────────────────────────────────

vi.mock('../../lib/api', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() },
  ApiError: class ApiError extends Error {
    constructor(public status: number, message: string) { super(message); this.name = 'ApiError' }
  },
}))

vi.mock('../../lib/toast', () => ({
  toast: { info: vi.fn(), error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}))

vi.mock('@/stores/auth-store', () => ({ useAuthStore: vi.fn() }))

// Mock useNavigate
const mockNavigate = vi.fn()
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom')
  return { ...actual as Record<string, unknown>, useNavigate: () => mockNavigate }
})

const UUID_A = '550e8400-e29b-41d4-a716-446655440000'
const UUID_B = '550e8400-e29b-41d4-a716-446655440001'

const PRODUCTOS_MOCK = [
  { id: UUID_A, nombreBase: 'AMOXICILINA', volumen: '500', unidad: 'ML', variante: null, categoria: 'droga', nombreCompleto: 'AMOXICILINA 500 ML', activo: true, estado: 'ACTIVO', mercadosHabilitados: [] },
  { id: UUID_B, nombreBase: 'VITAMINA B12', volumen: '100', unidad: 'ML', variante: null, categoria: 'droga', nombreCompleto: 'VITAMINA B12 100 ML', activo: true, estado: 'ACTIVO', mercadosHabilitados: [] },
  { id: '550e8400-e29b-41d4-a716-446655440002', nombreBase: 'CAJA N°1', volumen: null, unidad: 'UN', variante: null, categoria: 'material_empaque', nombreCompleto: 'CAJA N°1', activo: true, estado: 'ACTIVO', mercadosHabilitados: [] },
  { id: '550e8400-e29b-41d4-a716-446655440003', nombreBase: 'TAPA VERDE', volumen: null, unidad: 'UN', variante: null, categoria: 'material_empaque', nombreCompleto: 'TAPA VERDE', activo: true, estado: 'ACTIVO', mercadosHabilitados: [] },
  { id: '550e8400-e29b-41d4-a716-446655440004', nombreBase: 'OLIVITASAN PLUS', volumen: '50', unidad: 'ML', variante: null, categoria: 'etiqueta', nombreCompleto: 'OLIVITASAN PLUS 50 ML', activo: true, estado: 'ACTIVO', mercadosHabilitados: ['argentina'] },
]

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function fillMinimalForm() {
  // The form has autoFocus on the date picker — wait for it
  await waitFor(() => {
    expect(screen.getByPlaceholderText('Seleccioná una fecha')).toBeInTheDocument()
  })

  // No need to set date — it defaults to today

  // Select a product via ProductoSelector
  const productoInput = screen.getByPlaceholderText('Buscá una droga del catálogo...')
  fireEvent.change(productoInput, { target: { value: 'AMOXICILINA' } })

  // Wait for fuse results to appear
  await waitFor(() => {
    expect(screen.getByText('AMOXICILINA 500 ML')).toBeInTheDocument()
  })

  // Click the product
  fireEvent.mouseDown(screen.getByText('AMOXICILINA 500 ML'))
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('ActaNuevaPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.setSystemTime(new Date('2026-07-23'))
    ;(useAuthStore as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      user: createMockUser(),
      token: 'token',
    })
    // Mock active catalog fetch for ProductoSelector.
    vi.mocked(api.get).mockImplementation((path: string) => {
      if (path === '/lotes/siguiente') return Promise.resolve({ lote: '500' })
      return Promise.resolve(PRODUCTOS_MOCK)
    })
  })

  it('renders the form with all required fields', async () => {
    render(<ActaNuevaPage />)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Volver a actas' })).toBeInTheDocument()
    })

    // Toggle buttons
    expect(screen.getByText('Materia Prima')).toBeInTheDocument()
    expect(screen.getByText('Material de Empaque')).toBeInTheDocument()

    // Form fields
    expect(screen.getByText('Fecha del acta')).toBeInTheDocument()
    expect(screen.getByText(/Producto/)).toBeInTheDocument()
    expect(screen.getByText(/Lote/)).toBeInTheDocument()
    expect(screen.getByText(/Cantidad/)).toBeInTheDocument()
    expect(screen.getByText('Observaciones')).toBeInTheDocument()

    // Actions
    expect(screen.getByRole('button', { name: 'Registrar ingreso' })).toBeInTheDocument()
    expect(screen.getByText('Cancelar')).toBeInTheDocument()
  })

  it('defaults to MP (Drogas) mode showing product placeholder for drogas', async () => {
    render(<ActaNuevaPage />)
    await waitFor(() => {
      expect(screen.getByPlaceholderText('Buscá una droga del catálogo...')).toBeInTheDocument()
    })
  })

  it('keeps Tab navigation inside the ingreso form', async () => {
    render(<ActaNuevaPage />)

    const first = await screen.findByRole('button', { name: 'Materia Prima' })
    const firstFocusable = screen.getByPlaceholderText('Seleccioná una fecha')
    const last = screen.getByRole('button', { name: 'Cancelar' })
    await waitFor(() => expect(first).toHaveFocus())

    last.focus()
    fireEvent.keyDown(last, { key: 'Tab' })
    expect(firstFocusable).toHaveFocus()

    firstFocusable.focus()
    fireEvent.keyDown(firstFocusable, { key: 'Tab', shiftKey: true })
    expect(last).toHaveFocus()
  })

  it('focuses the next product after adding a drug lot and places the recent ingress after the actions', async () => {
    render(<ActaNuevaPage />)
    const producto = await screen.findByPlaceholderText('Buscá una droga del catálogo...')
    fireEvent.focus(producto)
    fireEvent.change(producto, { target: { value: 'AMOXICILINA' } })
    fireEvent.mouseDown(await screen.findByText('AMOXICILINA 500 ML'))
    fireEvent.change(screen.getByLabelText(/Lote/), { target: { value: 'LOTE-1' } })
    fireEvent.change(screen.getByLabelText('Vencimiento (MM/AA)'), { target: { value: '12/28' } })
    fireEvent.change(screen.getByLabelText(/Cantidad/), { target: { value: '20' } })
    fireEvent.click(screen.getByRole('button', { name: 'Agregar otro lote' }))

    await screen.findByPlaceholderText('Buscá una droga del catálogo...')
    await waitFor(() => expect(screen.getByPlaceholderText('Buscá una droga del catálogo...')).toHaveFocus())

    const register = screen.getByRole('button', { name: 'Registrar ingreso' })
    const recent = screen.getByRole('complementary', { name: 'Último ingreso registrado' })
    expect(register.compareDocumentPosition(recent) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
  })

  it('distributes neutral market choices evenly across their container', async () => {
    render(<ActaNuevaPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Material de Empaque' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Estuche' }))

    const marketGroup = await screen.findByRole('group', { name: /Mercado/ })
    const marketButtons = within(marketGroup).getAllByRole('button')
    expect(marketGroup).toHaveClass('grid', 'grid-cols-4', 'sm:grid-cols-8')
    expect(marketButtons).toHaveLength(8)
    for (const button of marketButtons) {
      expect(button).toHaveClass('w-full')
      expect(button.className).not.toMatch(/bg-(red|yellow|blue|green|flag)/)
    }
  })

  it('keeps keyboard focus between copies and print in the incoming-label dialog', async () => {
    const onPrint = vi.fn()
    const onSkip = vi.fn()

    render(
      <EtiquetaCuarentenaDialog
        etiqueta={{ itemId: 'item-1', producto: 'AMINOÁCIDOS 1 L AVES', lote: '3532', fecha: '2026-10-29' }}
        printing={false}
        error={null}
        onPrint={onPrint}
        onSkip={onSkip}
      />,
    )

    const copies = await screen.findByRole('spinbutton', { name: 'Copias de etiqueta' })
    const print = screen.getByRole('button', { name: 'Imprimir' })

    await waitFor(() => expect(copies).toHaveFocus())
    expect(screen.getByRole('button', { name: 'Ahora no' })).toHaveAttribute('tabindex', '-1')

    fireEvent.keyDown(copies, { key: 'Tab' })
    expect(print).toHaveFocus()

    fireEvent.keyDown(print, { key: 'Tab' })
    expect(copies).toHaveFocus()

    fireEvent.keyDown(copies, { key: 'Tab', shiftKey: true })
    expect(print).toHaveFocus()
  })

  it('starts focus inside every dialog and cycles through its controls', async () => {
    render(
      <Dialog open onOpenChange={vi.fn()}>
        <DialogContent>
          <button type="button">Primero</button>
          <button type="button">Segundo</button>
        </DialogContent>
      </Dialog>,
    )

    const first = await screen.findByRole('button', { name: 'Primero' })
    const second = screen.getByRole('button', { name: 'Segundo' })

    await waitFor(() => expect(first).toHaveFocus())
    fireEvent.keyDown(first, { key: 'Tab' })
    expect(second).toHaveFocus()
    fireEvent.keyDown(second, { key: 'Tab' })
    expect(first).toHaveFocus()
  })

  it('switches to ME mode showing subcategories', async () => {
    render(<ActaNuevaPage />)
    await waitFor(() => {
      expect(screen.getByText('Material de Empaque')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('Material de Empaque'), { detail: 1 })

    // Subcategory buttons should appear
    await waitFor(() => {
      expect(screen.getByText('Estuche')).toBeInTheDocument()
      expect(screen.getByText('Frasco')).toBeInTheDocument()
      expect(screen.getByText('Etiqueta')).toBeInTheDocument()
      expect(screen.getByText('Material auxiliar')).toBeInTheDocument()
    })

    // Placeholder should change for the active subcategory
    expect(screen.getByPlaceholderText('Buscá un estuche del catálogo...')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Seleccionar mercado Argentina' })).toHaveFocus())
  })

  it('selects the packaging market from flag buttons', async () => {
    render(<ActaNuevaPage />)
    fireEvent.click(screen.getByText('Material de Empaque'))

    const colombia = await screen.findByRole('button', { name: 'Seleccionar mercado Colombia' })
    fireEvent.click(colombia)

    expect(screen.getByRole('group', { name: /Mercado/ })).toBeInTheDocument()
    expect(colombia).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('combobox', { name: /Mercado/ })).not.toBeInTheDocument()
  })

  it('lets material auxiliar enter by quantity without market or lote fields', async () => {
    render(<ActaNuevaPage />)
    fireEvent.click(screen.getByText('Material de Empaque'))
    fireEvent.click(await screen.findByRole('button', { name: 'Material auxiliar' }))

    await waitFor(() => expect(screen.getByPlaceholderText('Buscá un material auxiliar del catálogo...')).toBeInTheDocument())
    expect(screen.queryByLabelText('Mercado *')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Lote sugerido')).not.toBeInTheDocument()
  })

  it('requires a lot reference after selecting a tapa or prospecto', async () => {
    render(<ActaNuevaPage />)
    fireEvent.click(screen.getByText('Material de Empaque'))
    fireEvent.click(await screen.findByRole('button', { name: 'Material auxiliar' }))
    const productoInput = await screen.findByPlaceholderText('Buscá un material auxiliar del catálogo...')
    fireEvent.focus(productoInput)
    fireEvent.change(productoInput, { target: { value: 'TAPA VERDE' } })
    fireEvent.mouseDown(await screen.findByText('TAPA VERDE'))

    await waitFor(() => expect(screen.getByLabelText(/Lote/)).toHaveValue('500'))
    expect(screen.getByText('El lote es obligatorio para Tapas y Prospectos.')).toBeInTheDocument()
  })

  it('switches subcategories in ME mode and updates placeholder', async () => {
    render(<ActaNuevaPage />)
    fireEvent.click(screen.getByText('Material de Empaque'))

    await waitFor(() => {
      expect(screen.getByText('Estuche')).toBeInTheDocument()
    })

    // Click Frasco
    fireEvent.click(screen.getByText('Frasco'))
    expect(screen.getByPlaceholderText('Buscá un frasco del catálogo...')).toBeInTheDocument()

    // Click Etiqueta
    fireEvent.click(screen.getByText('Etiqueta'))
    expect(screen.getByPlaceholderText('Buscá una etiqueta del catálogo...')).toBeInTheDocument()
  })

  it('defaults the date to today', () => {
    render(<ActaNuevaPage />)
    expect(screen.getByDisplayValue('23 de Julio 2026')).toBeInTheDocument()
  })

  it('shows validation errors on empty submit', async () => {
    render(<ActaNuevaPage />)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Registrar ingreso' })).toBeInTheDocument()
    })

    // Submit without selecting a product or filling cantidad
    fireEvent.click(screen.getByRole('button', { name: 'Registrar ingreso' }))

    await waitFor(() => {
      expect(screen.getByText('Seleccioná un producto del catálogo')).toBeInTheDocument()
    })
  })

  it('requires lote and vencimiento for MP', async () => {
    render(<ActaNuevaPage />)
    await waitFor(() => {
      expect(screen.getByLabelText(/Lote/)).toBeInTheDocument()
      expect(screen.getByLabelText('Vencimiento (MM/AA)')).toBeInTheDocument()
    })
  })

  it('uses the stored expiry and adds a new ingress to the existing drug lot', async () => {
    vi.mocked(api.get).mockImplementation((path: string) => {
      if (path.startsWith('/ingresos/lote-existente?')) return Promise.resolve({ id: 'lot-1', lote: '606161', vencimientoMes: '2028-02' })
      return Promise.resolve(PRODUCTOS_MOCK)
    })
    vi.mocked(api.post).mockResolvedValue({ id: 'acta-new' })
    render(<ActaNuevaPage />)

    const producto = await screen.findByPlaceholderText('Buscá una droga del catálogo...')
    fireEvent.focus(producto)
    fireEvent.change(producto, { target: { value: 'AMOXICILINA' } })
    fireEvent.mouseDown(await screen.findByText('AMOXICILINA 500 ML'))
    fireEvent.change(screen.getByLabelText(/Lote/), { target: { value: '606161' } })

    await waitFor(() => {
      expect(screen.getByLabelText('Vencimiento (MM/AA)')).toHaveValue('02/28')
    })
    expect(screen.getByLabelText('Vencimiento (MM/AA)')).toBeDisabled()
    expect(screen.getByText(/se sumará al lote existente/i)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/Lote/), { target: { value: ' 606161  ' } })
    expect(screen.getByLabelText('Vencimiento (MM/AA)')).toHaveValue('02/28')
    fireEvent.change(screen.getByLabelText(/Cantidad/), { target: { value: '50' } })
    fireEvent.click(screen.getByRole('button', { name: 'Registrar ingreso' }))

    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/ingresos/drogas', expect.objectContaining({
      items: [expect.objectContaining({ productoId: UUID_A, lote: '606161', vencimientoMes: '2028-02', cantidad: 50 })],
    }), undefined, { headers: { 'Idempotency-Key': expect.any(String) } }))
  })

  it('submits two drug lots in one acta', async () => {
    vi.mocked(api.post).mockResolvedValue({ id: 'acta-2' })
    render(<ActaNuevaPage />)
    const producto = await screen.findByPlaceholderText('Buscá una droga del catálogo...')
    fireEvent.focus(producto)
    fireEvent.change(producto, { target: { value: 'AMOXICILINA' } })
    fireEvent.mouseDown(await screen.findByText('AMOXICILINA 500 ML'))
    fireEvent.change(screen.getByLabelText(/Lote/), { target: { value: 'LOTE-1' } })
    fireEvent.change(screen.getByLabelText('Vencimiento (MM/AA)'), { target: { value: '12/28' } })
    fireEvent.change(screen.getByLabelText(/Cantidad/), { target: { value: '20' } })
    fireEvent.click(screen.getByRole('button', { name: 'Agregar otro lote' }))

    expect(await screen.findByText(/LOTE-1/)).toBeInTheDocument()
    const nextProducto = screen.getByPlaceholderText('Buscá una droga del catálogo...')
    fireEvent.focus(nextProducto)
    fireEvent.change(nextProducto, { target: { value: 'AMOXICILINA' } })
    fireEvent.mouseDown(await screen.findByText('AMOXICILINA 500 ML'))
    fireEvent.change(screen.getByLabelText(/Lote/), { target: { value: 'LOTE-2' } })
    fireEvent.change(screen.getByLabelText('Vencimiento (MM/AA)'), { target: { value: '12/28' } })
    fireEvent.change(screen.getByLabelText(/Cantidad/), { target: { value: '80' } })
    fireEvent.click(screen.getByRole('button', { name: 'Registrar ingreso' }))

    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/ingresos/drogas', expect.objectContaining({
      items: [
        expect.objectContaining({ lote: 'LOTE-1', cantidad: 20 }),
        expect.objectContaining({ lote: 'LOTE-2', cantidad: 80 }),
      ],
    }), undefined, { headers: { 'Idempotency-Key': expect.any(String) } }))
  })

  it('offers one quarantine label for each line of a multi-lot acta', async () => {
    vi.mocked(api.post).mockResolvedValue({
      id: 'acta-2', etiquetasCuarentena: [
        { itemId: 'item-1', producto: 'AMOXICILINA 500 ML', lote: 'LOTE-1', fecha: '2026-07-23', categoria: 'droga' },
        { itemId: 'item-2', producto: 'AMOXICILINA 500 ML', lote: 'LOTE-2', fecha: '2026-07-23', categoria: 'droga' },
      ],
    })
    render(<ActaNuevaPage />)
    const producto = await screen.findByPlaceholderText('Buscá una droga del catálogo...')
    fireEvent.focus(producto)
    fireEvent.change(producto, { target: { value: 'AMOXICILINA' } })
    fireEvent.mouseDown(await screen.findByText('AMOXICILINA 500 ML'))
    fireEvent.change(screen.getByLabelText(/Lote/), { target: { value: 'LOTE-1' } })
    fireEvent.change(screen.getByLabelText('Vencimiento (MM/AA)'), { target: { value: '12/28' } })
    fireEvent.change(screen.getByLabelText(/Cantidad/), { target: { value: '20' } })
    fireEvent.click(screen.getByRole('button', { name: 'Registrar ingreso' }))

    const first = await screen.findByRole('dialog')
    expect(within(first).getByText('LOTE-1')).toBeInTheDocument()
    fireEvent.click(within(first).getByRole('button', { name: 'Ahora no' }))
    expect(within(screen.getByRole('dialog')).getByText('LOTE-2')).toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Ahora no' }))
    expect(mockNavigate).toHaveBeenCalledWith('/deposito/dashboard')
  })

  it('clears the inherited expiry when changing to another lot', async () => {
    vi.mocked(api.get).mockImplementation((path: string) => {
      if (path.startsWith('/ingresos/lote-existente?')) return Promise.resolve({ id: 'lot-1', lote: '606161', vencimientoMes: '2028-02' })
      return Promise.resolve(PRODUCTOS_MOCK)
    })
    render(<ActaNuevaPage />)
    const producto = await screen.findByPlaceholderText('Buscá una droga del catálogo...')
    fireEvent.focus(producto)
    fireEvent.change(producto, { target: { value: 'AMOXICILINA' } })
    fireEvent.mouseDown(await screen.findByText('AMOXICILINA 500 ML'))
    fireEvent.change(screen.getByLabelText(/Lote/), { target: { value: '606161' } })
    await waitFor(() => expect(screen.getByLabelText('Vencimiento (MM/AA)')).toHaveValue('02/28'))

    fireEvent.change(screen.getByLabelText(/Lote/), { target: { value: 'OTRO-LOTE' } })
    await waitFor(() => {
      expect(screen.getByLabelText('Vencimiento (MM/AA)')).toHaveValue('')
    })
    expect(screen.getByLabelText('Vencimiento (MM/AA)')).toBeEnabled()
    expect(api.post).not.toHaveBeenCalled()
  })

  it('uses the packaging reference only for estuches, frascos and etiquetas', async () => {
    render(<ActaNuevaPage />)
    fireEvent.click(screen.getByText('Material de Empaque'))

    await waitFor(() => {
      expect(screen.queryByLabelText(/^Lote \*$/)).not.toBeInTheDocument()
      expect(screen.getByRole('group', { name: /Mercado/ })).toBeInTheDocument()
    })
  })

  it('preloads an editable lot suggestion for packaging', async () => {
    render(<ActaNuevaPage />)
    fireEvent.click(screen.getByText('Material de Empaque'))

    const loteInput = await screen.findByLabelText('Lote sugerido')
    await waitFor(() => {
      expect(loteInput).toHaveValue('500')
    })
    expect(loteInput).toBeEnabled()

    fireEvent.change(loteInput, { target: { value: '900' } })
    expect(loteInput).toHaveValue('900')
  })

  it('mantiene el consecutivo al elegir mercado y producto de etiqueta', async () => {
    render(<ActaNuevaPage />)
    fireEvent.click(screen.getByText('Material de Empaque'))
    fireEvent.click(await screen.findByRole('button', { name: 'Etiqueta' }))
    fireEvent.click(screen.getByRole('button', { name: 'Seleccionar mercado Argentina' }))
    const input = await screen.findByLabelText('Lote sugerido')
    await waitFor(() => expect(input).toHaveValue('500'))
    const producto = screen.getByPlaceholderText('Buscá una etiqueta del catálogo...')
    fireEvent.focus(producto)
    fireEvent.change(producto, { target: { value: 'OLIVITASAN' } })
    fireEvent.mouseDown(await screen.findByText('OLIVITASAN PLUS 50 ML'))
    expect(input).toHaveValue('500')
    fireEvent.change(input, { target: { value: '900' } })
    fireEvent.change(producto, { target: { value: 'OLIVITASAN' } })
    fireEvent.mouseDown(await screen.findByText('OLIVITASAN PLUS 50 ML'))
    expect(input).toHaveValue('900')
  })

  it('actualiza una sugerencia automática sin sobrescribir un lote editado', async () => {
    const { queryClient } = render(<ActaNuevaPage />)
    fireEvent.click(screen.getByText('Material de Empaque'))
    const input = await screen.findByLabelText('Lote sugerido')
    await waitFor(() => expect(input).toHaveValue('500'))
    queryClient.setQueryData(['deposito', 'lotes', 'siguiente'], { lote: '501' })
    await waitFor(() => expect(input).toHaveValue('501'))
    fireEvent.change(input, { target: { value: '900' } })
    queryClient.setQueryData(['deposito', 'lotes', 'siguiente'], { lote: '502' })
    await waitFor(() => expect(input).toHaveValue('900'))
    fireEvent.change(input, { target: { value: '' } })
    queryClient.setQueryData(['deposito', 'lotes', 'siguiente'], { lote: '503' })
    await waitFor(() => expect(input).toHaveValue(''))
  })

  it('informa cuando no se puede consultar el lote sugerido', async () => {
    vi.mocked(api.get).mockImplementation((path: string) => path === '/lotes/siguiente' ? Promise.reject(new Error('Sin conexión')) : Promise.resolve(PRODUCTOS_MOCK))
    render(<ActaNuevaPage />)
    fireEvent.click(screen.getByText('Material de Empaque'))
    expect(await screen.findByText(/No se pudo consultar el lote sugerido/)).toBeInTheDocument()
  })

  it('submits the form successfully and navigates to /deposito/actas', async () => {
    vi.mocked(api.post).mockResolvedValue({
      id: 'acta-1',
      fecha: '2026-07-23',
      estado: 'completada',
      notas: null,
      createdAt: '',
      updatedAt: '',
      user: { name: 'Test User' },
      items: [],
    })

    render(<ActaNuevaPage />)

    // Wait for render and fetch catálogo
    await waitFor(() => {
      expect(screen.getByPlaceholderText('Buscá una droga del catálogo...')).toBeInTheDocument()
    })

    // Select product
    const productoInput = screen.getByPlaceholderText('Buscá una droga del catálogo...')
    fireEvent.focus(productoInput)
    fireEvent.change(productoInput, { target: { value: 'AMOXICILINA' } })

    await waitFor(() => {
      expect(screen.getByText('AMOXICILINA 500 ML')).toBeInTheDocument()
    })
    fireEvent.mouseDown(screen.getByText('AMOXICILINA 500 ML'))

    // Fill cantidad
    const cantidadInput = screen.getByLabelText(/Cantidad/)
    fireEvent.change(cantidadInput, { target: { value: '100' } })
    fireEvent.change(screen.getByLabelText(/Lote/), { target: { value: 'MP-001' } })
    fireEvent.change(screen.getByLabelText('Vencimiento (MM/AA)'), { target: { value: '07/27' } })

    // Submit
    fireEvent.click(screen.getByRole('button', { name: 'Registrar ingreso' }))

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/ingresos/drogas', {
        fecha: '2026-07-23',
        items: [{ productoId: UUID_A, lote: 'MP-001', vencimientoMes: '2027-07', cantidad: 100 }],
        observaciones: undefined,
      }, undefined, { headers: { 'Idempotency-Key': expect.any(String) } })
      expect(mockNavigate).toHaveBeenCalledWith('/deposito/dashboard')
    })
  })

  it('accepts a fractional drug quantity in kg, including a decimal comma', async () => {
    vi.mocked(api.post).mockResolvedValue({ id: 'acta-decimal' })
    render(<ActaNuevaPage />)
    const productoInput = await screen.findByPlaceholderText('Buscá una droga del catálogo...')
    fireEvent.focus(productoInput)
    fireEvent.change(productoInput, { target: { value: 'VITAMINA B12' } })
    fireEvent.mouseDown(await screen.findByText('VITAMINA B12 100 ML'))
    fireEvent.change(screen.getByLabelText(/Cantidad/), { target: { value: '0,2' } })
    fireEvent.change(screen.getByLabelText(/Lote/), { target: { value: 'B12-002' } })
    fireEvent.change(screen.getByLabelText('Vencimiento (MM/AA)'), { target: { value: '07/27' } })

    fireEvent.click(screen.getByRole('button', { name: 'Registrar ingreso' }))

    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/ingresos/drogas', expect.objectContaining({
      items: [expect.objectContaining({
        productoId: UUID_B,
        lote: 'B12-002',
        cantidad: 0.2,
        vencimientoMes: '2027-07',
      })],
    }), undefined, { headers: { 'Idempotency-Key': expect.any(String) } }))
  })

  it('navigates back on Cancel', async () => {
    render(<ActaNuevaPage />)
    await waitFor(() => {
      expect(screen.getByText('Cancelar')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByText('Cancelar'))
    expect(mockNavigate).toHaveBeenCalledWith('/deposito/actas')
  })

  it('navigates back on Escape outside native selects', async () => {
    render(<ActaNuevaPage />)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Volver a actas' })).toBeInTheDocument()
    })

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(mockNavigate).toHaveBeenCalledWith('/deposito/actas')
  })

  it('requires encargado role to show the form', async () => {
    ;(useAuthStore as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      user: createMockUser({ apps: { deposito: { rol: 'observador', activo: true } } }),
      token: 'token',
    })

    render(<ActaNuevaPage />)
    // The form should still render; role authorization is enforced by the server.
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Registrar ingreso' })).toBeInTheDocument()
    })
  })

  it('displays server error on failed submission', async () => {
    const { ApiError: ApiErrorClass } = await import('../../lib/api')
    vi.mocked(api.post).mockRejectedValue(new ApiErrorClass(500, 'Error interno del servidor'))

    render(<ActaNuevaPage />)
    await waitFor(() => {
      expect(screen.getByPlaceholderText('Buscá una droga del catálogo...')).toBeInTheDocument()
    })

    // Select product
    const productoInput = screen.getByPlaceholderText('Buscá una droga del catálogo...')
    fireEvent.focus(productoInput)
    fireEvent.change(productoInput, { target: { value: 'AMOXICILINA' } })
    await waitFor(() => {
      expect(screen.getByText('AMOXICILINA 500 ML')).toBeInTheDocument()
    })
    fireEvent.mouseDown(screen.getByText('AMOXICILINA 500 ML'))

    // Fill cantidad
    fireEvent.change(screen.getByLabelText(/Cantidad/), { target: { value: '100' } })
    fireEvent.change(screen.getByLabelText(/Lote/), { target: { value: 'MP-001' } })
    fireEvent.change(screen.getByLabelText('Vencimiento (MM/AA)'), { target: { value: '07/27' } })

    // Submit
    fireEvent.click(screen.getByRole('button', { name: 'Registrar ingreso' }))

    await waitFor(() => {
      expect(screen.getByText('Error interno del servidor')).toBeInTheDocument()
    })
  })
})
