import React from 'react'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi, describe, it, expect, beforeEach } from 'vitest'
import { BrowserRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import AutomationPage from '../AutomationPage'
import { useAutomationAliases, useConfirmDraft, useCreateDraft, useDeleteAutomationAlias, useDraft, useUpdateDraft } from '../../../queries/use-automation'

const { createClienteMock, updateDraftMock } = vi.hoisted(() => ({
  createClienteMock: vi.fn(),
  updateDraftMock: vi.fn(),
}))

const AUTOMATION_WORK_STORAGE_KEY = 'ale-bet:automation:work:v1'

vi.mock('../../../queries/use-automation', () => ({
  useAutomationAliases: vi.fn(),
  useConfirmDraft: vi.fn(),
  useCreateDraft: vi.fn(),
  useDeleteAutomationAlias: vi.fn(),
  useDraft: vi.fn(),
  useUpdateDraft: vi.fn(),
}))

vi.mock('../../../queries', () => ({
  useClientes: () => ({ data: [] }),
  useCreateCliente: () => ({ mutateAsync: createClienteMock, isPending: false }),
  useProductos: () => ({ data: [
    { id: 'p1', nombre: 'Prod 1', sku: 'P1', unidadesPorCaja: 10 },
    ...['50 ML', '50 ML AVES', '50 ML MASCOTA', '1 L', '2 L', '5 L', '10 L'].map((size, index) => ({ id: `amino-${index}`, nombre: `AMINOÁCIDOS ${size}`, sku: `AM-${index}`, unidadesPorCaja: 1 })),
  ] }),
  useProductosSearch: () => ({ data: [] }),
}))

function renderComponent() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AutomationPage />
      </BrowserRouter>
    </QueryClientProvider>
  )
}

describe('AutomationPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    ;(useAutomationAliases as any).mockReturnValue({
      data: {
        productAliases: [{ id: 'p1', alias: 'prod alias', type: 'product', producto: { nombre: 'Prod A' } }],
        clientAliases: []
      }
    })
    ;(useDeleteAutomationAlias as any).mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue({}), isPending: false })
    ;(useCreateDraft as any).mockReturnValue({ mutateAsync: vi.fn() })
    vi.mocked(useUpdateDraft).mockReturnValue({ mutateAsync: updateDraftMock } as never)
    ;(useConfirmDraft as any).mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue({}) })
    ;(useDraft as any).mockReturnValue({ data: null, refetch: vi.fn() })
    createClienteMock.mockResolvedValue({ id: 'cliente-nuevo', nombre: 'Veterinaria Campo' })
    updateDraftMock.mockResolvedValue({})
  })

  it('muestra todos los productos coincidentes y prioriza la búsqueda exacta', async () => {
    localStorage.setItem(AUTOMATION_WORK_STORAGE_KEY, JSON.stringify({ version: 1, originalText: '4 amino x 5 lts', draftId: 'draft-1' }))
    vi.mocked(useDraft).mockReturnValue({
      data: {
        draft: { id: 'draft-1', estado: 'DRAFT', version: 1 },
        effectiveSnapshot: {
          customerCandidate: null,
          lines: [{ lineId: 'line-1', originalText: '4 amino x 5 lts', productCandidate: null, warnings: ['PRODUCT_UNRESOLVED'], requiresReview: true, quantity: { totalUnits: 4, mode: 'UNITS' } }],
          warnings: [], requiresReview: true,
        },
        availability: [],
      },
      refetch: vi.fn(),
    } as never)
    const user = userEvent.setup()
    renderComponent()
    const search = screen.getByPlaceholderText('Buscar producto para asignar...')
    await user.type(search, 'aminoacidos')
    expect(screen.getByText('AMINOÁCIDOS 10 L')).toBeInTheDocument()
    await user.type(search, ' 5 L')
    expect(search.nextElementSibling?.firstElementChild).toHaveTextContent('AMINOÁCIDOS 5 L')
    await user.click(screen.getByText('AMINOÁCIDOS 5 L'))
    await waitFor(() => expect(updateDraftMock).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ line: expect.objectContaining({ productId: 'amino-5' }) }) })))
  })

  it('restaura el mensaje al desmontar y volver a Automation', async () => {
    const user = userEvent.setup()
    const first = renderComponent()

    await user.type(screen.getByPlaceholderText(/Veterinaria/i), 'Veterinaria Centro\n20 Amantina')
    await waitFor(() => expect(localStorage.getItem(AUTOMATION_WORK_STORAGE_KEY)).toContain('20 Amantina'))

    first.unmount()
    renderComponent()

    expect(screen.getByPlaceholderText(/Veterinaria/i)).toHaveValue('Veterinaria Centro\n20 Amantina')
  })

  it('restaura el draft interpretado y sus correcciones desde el id persistido', () => {
    localStorage.setItem(AUTOMATION_WORK_STORAGE_KEY, JSON.stringify({
      version: 1,
      originalText: 'CAMPO\n20 Amantina',
      draftId: 'draft-restaurado',
    }))
    vi.mocked(useDraft).mockReturnValue({
      data: {
        draft: { id: 'draft-restaurado', estado: 'READY', version: 4 },
        effectiveSnapshot: {
          customerCandidate: { customerId: 'cliente-nuevo', nombre: 'Veterinaria Campo' },
          customerCandidateText: 'CAMPO',
          lines: [{
            lineId: 'line-1',
            originalText: '20 Amantina',
            productCandidate: { productId: 'p1' },
            warnings: [],
            requiresReview: false,
            quantity: { totalUnits: 20, mode: 'UNITS' },
          }],
          warnings: [],
          requiresReview: false,
        },
        availability: [],
      },
      refetch: vi.fn(),
    } as never)

    renderComponent()

    expect(useDraft).toHaveBeenCalledWith('draft-restaurado')
    expect(screen.getByText('Veterinaria Campo')).toBeInTheDocument()
    expect(screen.getByText('Prod 1')).toBeInTheDocument()
  })

  it('permite editar y reinterpretar el mensaje desde una revisión abierta', async () => {
    localStorage.setItem(AUTOMATION_WORK_STORAGE_KEY, JSON.stringify({
      version: 1,
      originalText: 'VET STORE\nAMINOÁCIDOS ORAL EQUINO X1LITRO - 12',
      draftId: 'draft-original',
    }))
    const recreateDraft = vi.fn().mockResolvedValue({ id: 'draft-editado' })
    ;(useCreateDraft as any).mockReturnValue({ mutateAsync: recreateDraft })
    ;(useDraft as any).mockReturnValue({
      data: {
        draft: { id: 'draft-original', estado: 'DRAFT', version: 1 },
        effectiveSnapshot: {
          customerCandidate: { customerId: 'c1', nombre: 'VET STORE' },
          lines: [{ lineId: 'line-1', originalText: 'AMINOÁCIDOS ORAL EQUINO X1LITRO - 12', productCandidate: null, warnings: ['PRODUCT_UNRESOLVED'], requiresReview: true, quantity: { totalUnits: 12, mode: 'UNITS' } }],
          warnings: [], requiresReview: true,
        },
        availability: [],
      },
      refetch: vi.fn(),
    } as never)

    const user = userEvent.setup()
    renderComponent()
    await user.click(screen.getByRole('button', { name: 'Editar mensaje' }))
    const editor = screen.getByLabelText('Mensaje a reinterpretar')
    await user.clear(editor)
    await user.type(editor, 'VET STORE\n12 AMINOÁCIDOS 1 L EQUINO')
    await user.click(screen.getByRole('button', { name: 'Reinterpretar cambios' }))

    await waitFor(() => expect(recreateDraft).toHaveBeenCalledWith('VET STORE\n12 AMINOÁCIDOS 1 L EQUINO'))
  })

  it('Limpiar elimina el mensaje persistido', async () => {
    const user = userEvent.setup()
    const first = renderComponent()

    await user.type(screen.getByPlaceholderText(/Veterinaria/i), 'Pedido temporal')
    await waitFor(() => expect(localStorage.getItem(AUTOMATION_WORK_STORAGE_KEY)).not.toBeNull())
    await user.click(screen.getByRole('button', { name: 'Limpiar' }))

    expect(localStorage.getItem(AUTOMATION_WORK_STORAGE_KEY)).toBeNull()
    first.unmount()
    renderComponent()
    expect(screen.getByPlaceholderText(/Veterinaria/i)).toHaveValue('')
  })

  it('eliminar alias abre modal propio', async () => {
    const user = userEvent.setup()
    renderComponent()

    await user.click(screen.getByText(/Equivalencias aprendidas/i))
    await user.click(screen.getByRole('button', { name: 'Eliminar' }))

    expect(screen.getByTestId('confirm-dialog')).toBeInTheDocument()
    expect(screen.getByText(/¿Eliminar "prod alias"\?/i)).toBeInTheDocument()
  })

  it('cancelar eliminación cierra el modal', async () => {
    const user = userEvent.setup()
    renderComponent()

    await user.click(screen.getByText(/Equivalencias aprendidas/i))
    await user.click(screen.getByRole('button', { name: 'Eliminar' }))
    await user.click(screen.getByRole('button', { name: 'Cancelar' }))

    expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument()
  })

  it('confirmar eliminación llama a mutate y cierra modal', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({})
    ;(useDeleteAutomationAlias as any).mockReturnValue({ mutateAsync, isPending: false })
    
    const user = userEvent.setup()
    renderComponent()

    await user.click(screen.getByText(/Equivalencias aprendidas/i))
    await user.click(screen.getByRole('button', { name: 'Eliminar' }))
    
    // El modal usa "Eliminar" en la accion, asi que hay dos botones "Eliminar" en pantalla
    // uno del dialog y otro de la lista
    const confirmButtons = screen.getAllByRole('button', { name: 'Eliminar' })
    await user.click(confirmButtons[confirmButtons.length - 1])

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalledWith({ type: 'product', id: 'p1' })
      expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument()
    })
  })

  describe('Flujo de Confirmar pedido', () => {
    beforeEach(() => {
      ;(useDraft as any).mockReturnValue({
        data: {
          draft: { id: 'd1', estado: 'READY', version: 1 },
          effectiveSnapshot: {
            customerCandidate: { customerId: 'c1' },
            lines: [{
              lineId: 'line-valid',
              originalText: '1 Prod 1',
              productCandidate: { productId: 'p1', nombre: 'Prod 1' },
              warnings: [],
              requiresReview: false,
              lineState: 'VALID',
              quantity: { totalUnits: 1, mode: 'UNITS' },
            }],
            warnings: [],
            requiresReview: false
          },
          availability: [],
          lotAvailability: {
            allocations: [{ itemPedidoId: 'p1', productoId: 'p1', loteId: 'l1', cantidad: 1 }],
            lotes: [{ itemPedidoId: 'p1', loteId: 'l1', numero: 'L1', fechaVencimiento: null, vencido: false, ubicacion: 'DEPOSITO', disponible: 1 }],
            transferencias: [],
          },
        },
        refetch: vi.fn()
      })
      // setDraftId to 'd1' implicitly by simulating an interpret
      // Wait, draft is fetched if draftId is set. In the test, we mock useDraft to return it directly.
      // But AutomationPage state draftId is null. We need to mock createDraft to set it, or just use useDraft directly?
      // AutomationPage passes draftId to useDraft. If draftId is null, it might still return data if we mock it, but the component checks `if (draftId && draftData)`.
      // Let's trigger a draft creation to set draftId.
    })

    async function triggerDraftCreation(user: ReturnType<typeof userEvent.setup>) {
      ;(useCreateDraft as any).mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue({ id: 'd1' }) })
      const input = screen.getByPlaceholderText(/Veterinaria/i)
      await user.type(input, 'pedido de prueba')
      await user.click(screen.getByRole('button', { name: 'Interpretar pedido' }))
    }

    async function confirmSelectedLot(user: ReturnType<typeof userEvent.setup>) {
      await user.click(screen.getByRole('button', { name: 'Confirmar' }))
      expect(screen.getByRole('dialog', { name: 'Seleccionar lotes' })).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Confirmar y descontar lo seleccionado' }))
    }

    it('desestimar una línea no requiere recordar un alias y desbloquea confirmar solo con líneas válidas', async () => {
      const reviewDraft = {
        draft: { id: 'd1', estado: 'DRAFT', version: 1 },
        effectiveSnapshot: {
          customerCandidate: { customerId: 'c1', nombre: 'Cliente 1' },
          lines: [
            {
              lineId: 'line-valid', originalText: '4 Prod 1', productCandidate: { productId: 'p1' }, warnings: [], requiresReview: false,
              quantity: { totalUnits: 4, mode: 'UNITS' }, lineState: 'VALID',
            },
            {
              lineId: 'line-junk', originalText: 'Y sin cargo', productCandidate: null,
              warnings: ['PRODUCT_UNRESOLVED', 'QUANTITY_AMBIGUOUS'], requiresReview: true,
              quantity: { totalUnits: null, mode: 'AMBIGUOUS' }, lineState: 'NEEDS_REVIEW',
            },
          ],
          warnings: ['PRODUCT_UNRESOLVED', 'QUANTITY_AMBIGUOUS'],
          requiresReview: true,
        },
        availability: [],
      }
      vi.mocked(useDraft).mockReturnValue({ data: reviewDraft, refetch: vi.fn() } as never)

      const user = userEvent.setup()
      const view = renderComponent()
      await triggerDraftCreation(user)

      expect(await screen.findByRole('button', { name: 'Confirmar pedido' })).toBeDisabled()
      expect(screen.getByPlaceholderText('Buscar producto para asignar...')).toBeInTheDocument()
      await user.click(screen.getByLabelText(/Recordar "Y sin cargo"/))
      await user.click(screen.getByRole('button', { name: 'No es un producto' }))
      await waitFor(() => expect(updateDraftMock).toHaveBeenCalledWith({
        id: 'd1',
        data: { expectedVersion: 1, line: { lineId: 'line-junk', action: 'DISCARD' } },
      }))

      vi.mocked(useDraft).mockReturnValue({
        data: {
          ...reviewDraft,
          draft: { id: 'd1', estado: 'READY', version: 2 },
          effectiveSnapshot: {
            ...reviewDraft.effectiveSnapshot,
            // This models an old snapshot that still retains parser evidence.
            // The card is dismissed, so it must not affect canConfirm.
            requiresReview: true,
            lines: [reviewDraft.effectiveSnapshot.lines[0], {
              ...reviewDraft.effectiveSnapshot.lines[1],
              lineState: 'DISCARDED',
              warnings: [],
              requiresReview: false,
            }],
          },
        },
        refetch: vi.fn(),
      } as never)
      view.rerender(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <BrowserRouter><AutomationPage /></BrowserRouter>
        </QueryClientProvider>
      )

      expect(screen.getByText('Línea desestimada · Y sin cargo')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Confirmar pedido' })).toBeEnabled()
      await user.click(screen.getByRole('button', { name: 'Deshacer' }))
      expect(updateDraftMock).toHaveBeenLastCalledWith({
        id: 'd1',
        data: { expectedVersion: 2, line: { lineId: 'line-junk', action: 'RESTORE' } },
      })
    })

    it('exige elegir una presentación configurada y envía solo el destino elegido', async () => {
      vi.mocked(useDraft).mockReturnValue({
        data: {
          draft: { id: 'd1', estado: 'DRAFT', version: 1 },
          effectiveSnapshot: {
            customerCandidate: { customerId: 'c1', nombre: 'Cliente 1' },
            lines: [{
              lineId: 'line-amino', originalText: '12 AMINOÁCIDOS 1 L', productCandidate: { productId: 'p1' },
              warnings: ['PRESENTATION_REQUIRED'], requiresReview: true, lineState: 'NEEDS_REVIEW',
              quantity: { totalUnits: 12, mode: 'UNITS' },
            }],
            warnings: [], requiresReview: true,
          },
          presentationOptions: [
            { sourceProductId: 'p1', targetProductId: 'p-aves', label: 'Aves', targetProductName: 'AMINOÁCIDOS 1 L AVES' },
            { sourceProductId: 'p1', targetProductId: 'p-equino', label: 'Equino', targetProductName: 'AMINOÁCIDOS 1 L EQUINO' },
            { sourceProductId: 'p1', targetProductId: 'p-cerdos', label: 'Cerdos', targetProductName: 'AMINOÁCIDOS 1 L CERDOS' },
          ],
          availability: [],
        },
        refetch: vi.fn(),
      } as never)

      const user = userEvent.setup()
      renderComponent()
      await triggerDraftCreation(user)

      expect(await screen.findByText('Preparar como')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Confirmar pedido' })).toBeDisabled()
      await user.click(screen.getByRole('button', { name: 'Equino' }))
      await waitFor(() => expect(updateDraftMock).toHaveBeenCalledWith({
        id: 'd1',
        data: { expectedVersion: 1, line: { lineId: 'line-amino', presentationProductId: 'p-equino' } },
      }))
    })

    it('permite cambiar una presentación ya elegida sin desestimar la línea', async () => {
      vi.mocked(useDraft).mockReturnValue({
        data: {
          draft: { id: 'd1', estado: 'READY', version: 3 },
          effectiveSnapshot: {
            customerCandidate: { customerId: 'c1', nombre: 'Cliente 1' },
            lines: [{
              lineId: 'line-amino', originalText: '60 AMINOÁCIDOS 1 L', productCandidate: { productId: 'p1' },
              presentationSourceProductId: 'p1', presentationTargetProductId: 'p-equino',
              warnings: [], requiresReview: false, lineState: 'VALID',
              quantity: { totalUnits: 60, mode: 'UNITS', normalizedBoxes: 5, normalizedLooseUnits: 0 },
            }],
            warnings: [], requiresReview: false,
          },
          presentationOptions: [
            { sourceProductId: 'p1', targetProductId: 'p-aves', label: 'Aves', targetProductName: 'AMINOÁCIDOS 1 L AVES' },
            { sourceProductId: 'p1', targetProductId: 'p-equino', label: 'Equino', targetProductName: 'AMINOÁCIDOS 1 L EQUINO' },
            { sourceProductId: 'p1', targetProductId: 'p-cerdos', label: 'Cerdos', targetProductName: 'AMINOÁCIDOS 1 L CERDOS' },
          ],
          availability: [],
        },
        refetch: vi.fn(),
      } as never)

      const user = userEvent.setup()
      renderComponent()
      await triggerDraftCreation(user)

      expect(await screen.findByText('Equino')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Cambiar presentación' }))
      await user.click(screen.getByRole('button', { name: 'Aves' }))
      await waitFor(() => expect(updateDraftMock).toHaveBeenCalledWith({
        id: 'd1',
        data: { expectedVersion: 3, line: { lineId: 'line-amino', presentationProductId: 'p-aves' } },
      }))
    })

    it('muestra que no quedan productos cuando todas las líneas fueron desestimadas', async () => {
      vi.mocked(useDraft).mockReturnValue({
        data: {
          draft: { id: 'd1', estado: 'DRAFT', version: 2 },
          effectiveSnapshot: {
            customerCandidate: { customerId: 'c1', nombre: 'Cliente 1' },
            lines: [{
              lineId: 'line-junk', originalText: 'Y sin cargo', productCandidate: null,
              warnings: [], requiresReview: false, lineState: 'DISCARDED',
              quantity: { totalUnits: null, mode: 'AMBIGUOUS' },
            }],
            warnings: [], requiresReview: false,
          },
          availability: [],
        },
        refetch: vi.fn(),
      } as never)

      const user = userEvent.setup()
      renderComponent()
      await triggerDraftCreation(user)

      expect(await screen.findByText('No quedan productos para confirmar.')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Confirmar pedido' })).toBeDisabled()
    })

    it('Confirmar pedido abre modal', async () => {
      const user = userEvent.setup()
      renderComponent()
      await triggerDraftCreation(user)
      
      const btn = await screen.findByRole('button', { name: 'Confirmar pedido' })
      await user.click(btn)
      
      expect(screen.getByTestId('confirm-dialog')).toBeInTheDocument()
      expect(screen.getAllByText('Confirmar pedido').length).toBeGreaterThan(0)
      expect(screen.getByText('Al continuar elegirás los lotes. El stock de las unidades seleccionadas se descontará ahora; lo que falte quedará pendiente.')).toBeInTheDocument()
      const dialog = screen.getByRole('dialog', { name: 'Confirmar pedido' })
      expect(within(dialog).getByText('Prod 1')).toBeInTheDocument()
      expect(within(dialog).getByText('1 un')).toBeInTheDocument()
      expect(within(dialog).getByText('Lote L1 · 1 un')).toBeInTheDocument()
    })

    it('distingue los lotes sugeridos de las unidades que aún no tienen lote', async () => {
      vi.mocked(useDraft).mockReturnValue({ data: {
        draft: { id: 'd1', estado: 'READY', version: 1 },
        effectiveSnapshot: { customerCandidate: { customerId: 'c1', nombre: 'Cliente Ejemplo' }, warnings: [], requiresReview: false, lines: [
          { lineId: 'a', productCandidate: { productId: 'p1', nombre: 'Producto A' }, warnings: [], requiresReview: false, lineState: 'VALID', quantity: { totalUnits: 10, mode: 'UNITS' } },
          { lineId: 'b', productCandidate: { productId: 'p2', nombre: 'Producto B' }, warnings: [], requiresReview: false, lineState: 'VALID', quantity: { totalUnits: 5, mode: 'UNITS' } },
        ] }, availability: [], lotAvailability: { allocations: [{ itemPedidoId: 'p1', productoId: 'p1', loteId: 'l1', cantidad: 7 }], lotes: [{ itemPedidoId: 'p1', loteId: 'l1', numero: 'AB01', fechaVencimiento: null, vencido: false, ubicacion: 'DEPOSITO', disponible: 7 }], transferencias: [] },
      }, refetch: vi.fn() } as never)
      const user = userEvent.setup()
      renderComponent()
      await triggerDraftCreation(user)
      await user.click(await screen.findByRole('button', { name: 'Confirmar pedido' }))
      const dialog = screen.getByRole('dialog', { name: 'Confirmar pedido' })
      expect(within(dialog).getByText('Cliente Ejemplo')).toHaveClass('uppercase', 'font-bold')
      expect(within(dialog).getByText('Lote AB01 · 7 un')).toBeInTheDocument()
      expect(within(dialog).getByText('3 un pendientes de lote')).toBeInTheDocument()
      expect(within(dialog).getByText('Lote a seleccionar')).toBeInTheDocument()
    })

    it('abre la cantidad de etiquetas después de confirmar los lotes', async () => {
      ;(useConfirmDraft as any).mockReturnValue({
        mutateAsync: vi.fn().mockResolvedValue({
          pedido: {
            cliente: {
              id: 'c1', nombre: 'Cliente 1', direccion: 'Calle 123', localidad: null, provincia: 'Buenos Aires',
            },
            items: [{
              id: 'item-1', productoId: 'p1', cantidad: 1, cantidadEntregada: 1,
              producto: { id: 'p1', nombre: 'Prod 1', sku: 'P1', unidadesPorCaja: 10 },
            }],
          },
        }),
      })

      const user = userEvent.setup()
      renderComponent()
      await triggerDraftCreation(user)
      await user.click(await screen.findByRole('button', { name: 'Confirmar pedido' }))
      await confirmSelectedLot(user)

      expect(await screen.findByRole('dialog', { name: 'Imprimir etiquetas' })).toBeInTheDocument()
      expect(screen.getByLabelText('Cantidad de etiquetas')).toHaveValue('1')
    })

    it('cliente desconocido permite crearlo, seleccionarlo y preservar las líneas', async () => {
      vi.mocked(useDraft).mockReturnValue({
        data: {
          draft: { id: 'd1', estado: 'DRAFT', version: 1 },
          effectiveSnapshot: {
            customerCandidate: null,
            customerCandidateText: 'CAMPO',
            lines: [{
              lineId: 'line-1',
              originalText: '20 Amantina',
              productCandidate: { productId: 'p1' },
              warnings: [],
              requiresReview: false,
              quantity: { explicitUnits: 20, totalUnits: 20, mode: 'UNITS' },
            }],
            warnings: [],
            requiresReview: true,
          },
          availability: [],
        },
        refetch: vi.fn(),
      } as never)
      const user = userEvent.setup()
      renderComponent()
      await triggerDraftCreation(user)

      await user.click(screen.getByRole('button', { name: 'Cambiar' }))
      expect(screen.getByRole('button', { name: '+ Crear cliente' })).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: '+ Crear cliente' }))
      await user.type(screen.getByLabelText('Nombre / Razón social'), 'Veterinaria Campo')
      await user.click(screen.getByRole('button', { name: 'Crear cliente' }))

      await waitFor(() => {
        expect(createClienteMock).toHaveBeenCalledWith({ nombre: 'Veterinaria Campo' })
        expect(updateDraftMock).toHaveBeenCalledWith({
          id: 'd1',
          data: { expectedVersion: 1, clienteId: 'cliente-nuevo', rememberClientAlias: true },
        })
      })
      expect(screen.getByText('Prod 1')).toBeInTheDocument()
      expect(screen.getByText((_, element) => element?.textContent === 'Total: 20 unidades')).toBeInTheDocument()
    })

    it('un error al crear cliente mantiene intacto el draft actual', async () => {
      createClienteMock.mockRejectedValueOnce(new Error('Nombre duplicado'))
      vi.mocked(useDraft).mockReturnValue({
        data: {
          draft: { id: 'd1', estado: 'DRAFT', version: 1 },
          effectiveSnapshot: {
            customerCandidate: null,
            customerCandidateText: 'CAMPO',
            lines: [{
              lineId: 'line-1',
              originalText: '20 Amantina',
              productCandidate: { productId: 'p1' },
              warnings: [],
              requiresReview: false,
              quantity: { explicitUnits: 20, totalUnits: 20, mode: 'UNITS' },
            }],
            warnings: [],
            requiresReview: true,
          },
          availability: [],
        },
        refetch: vi.fn(),
      } as never)
      const user = userEvent.setup()
      renderComponent()
      await triggerDraftCreation(user)

      await user.click(screen.getByRole('button', { name: 'Cambiar' }))
      await user.click(screen.getByRole('button', { name: '+ Crear cliente' }))
      await user.type(screen.getByLabelText('Nombre / Razón social'), 'Veterinaria Campo')
      await user.click(screen.getByRole('button', { name: 'Crear cliente' }))

      expect(await screen.findByRole('alert')).toHaveTextContent('Nombre duplicado')
      expect(updateDraftMock).not.toHaveBeenCalled()
      expect(screen.getByText('Prod 1')).toBeInTheDocument()
      expect(screen.getByText((_, element) => element?.textContent === 'Total: 20 unidades')).toBeInTheDocument()
    })

    it('Cancelar / Volver descarta la persistencia explícitamente', async () => {
      const user = userEvent.setup()
      const view = renderComponent()
      await triggerDraftCreation(user)
      await waitFor(() => expect(localStorage.getItem(AUTOMATION_WORK_STORAGE_KEY)).not.toBeNull())

      await user.click(screen.getByRole('button', { name: 'Cancelar / Volver' }))
      expect(localStorage.getItem(AUTOMATION_WORK_STORAGE_KEY)).toBeNull()

      view.unmount()
      renderComponent()
      expect(screen.getByPlaceholderText(/Veterinaria/i)).toHaveValue('')
    })

    it('confirmar exitosamente elimina la persistencia', async () => {
      const user = userEvent.setup()
      const view = renderComponent()
      await triggerDraftCreation(user)
      await waitFor(() => expect(localStorage.getItem(AUTOMATION_WORK_STORAGE_KEY)).not.toBeNull())

      await user.click(await screen.findByRole('button', { name: 'Confirmar pedido' }))
      await confirmSelectedLot(user)
      await waitFor(() => expect(localStorage.getItem(AUTOMATION_WORK_STORAGE_KEY)).toBeNull())

      view.unmount()
      renderComponent()
      expect(screen.getByPlaceholderText(/Veterinaria/i)).toHaveValue('')
    })

    it('estado procesando bloquea y luego muestra success animado, permitiendo Processar otro pedido y Ver pedido', async () => {
      const mutateAsync = vi.fn().mockImplementation(() => new Promise(resolve => setTimeout(resolve, 50)))
      ;(useConfirmDraft as any).mockReturnValue({ mutateAsync })
      
      const user = userEvent.setup()
      const { rerender } = renderComponent()
      await triggerDraftCreation(user)
      
      const btn = await screen.findByRole('button', { name: 'Confirmar pedido' })
      await user.click(btn)
      
      // Confirmar en el modal
      await confirmSelectedLot(user)
      
      expect(screen.getByText('Procesando pedido...')).toBeInTheDocument()
      
      // Update useDraft mock to return CONFIRMED
      ;(useDraft as any).mockReturnValue({
        data: {
          draft: { id: 'd1', estado: 'CONFIRMED', version: 2, pedidoId: 'ped1' },
        },
        refetch: vi.fn()
      })
      rerender(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <BrowserRouter>
            <AutomationPage />
          </BrowserRouter>
        </QueryClientProvider>
      )

      await waitFor(() => {
        expect(screen.getByText('Pedido confirmado')).toBeInTheDocument()
        expect(screen.getByText('Stock actualizado correctamente.')).toBeInTheDocument()
      })

      expect(screen.getByRole('button', { name: 'Procesar otro pedido' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Ver pedido' })).toBeInTheDocument()
    })

    it('error contextual muestra mensaje en el modal sin cerrarlo', async () => {
      const mutateAsync = vi.fn().mockRejectedValue(new Error('Stock insuficiente según el servidor'))
      ;(useConfirmDraft as any).mockReturnValue({ mutateAsync })
      
      const user = userEvent.setup()
      renderComponent()
      await triggerDraftCreation(user)
      
      const btn = await screen.findByRole('button', { name: 'Confirmar pedido' })
      await user.click(btn)
      
      await confirmSelectedLot(user)
      
      await waitFor(() => {
        expect(screen.getByText('No se pudo confirmar el pedido')).toBeInTheDocument()
        expect(screen.getByText('El stock cambió desde la última revisión.')).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument()
      })
    })

    it('reconsulta el borrador ante un conflicto de idempotencia y no pide cargarlo de nuevo si ya se confirmó', async () => {
      const refetch = vi.fn().mockResolvedValue({ data: { draft: { id: 'd1', estado: 'CONFIRMED', version: 2, pedidoId: 'pedido-1' } } })
      const mutateAsync = vi.fn().mockRejectedValue(new Error('Clave de idempotencia reutilizada con distinto payload'))
      ;(useConfirmDraft as any).mockReturnValue({ mutateAsync })
      ;(useDraft as any).mockReturnValue({
        data: {
          draft: { id: 'd1', estado: 'READY', version: 1 },
          effectiveSnapshot: {
            customerCandidate: { customerId: 'c1' },
            lines: [{ lineId: 'line-valid', originalText: '1 Prod 1', productCandidate: { productId: 'p1' }, warnings: [], requiresReview: false, lineState: 'VALID', quantity: { totalUnits: 1, mode: 'UNITS' } }],
            warnings: [], requiresReview: false,
          },
          availability: [],
          lotAvailability: {
            allocations: [{ itemPedidoId: 'p1', productoId: 'p1', loteId: 'l1', cantidad: 1 }],
            lotes: [{ itemPedidoId: 'p1', loteId: 'l1', numero: 'L1', fechaVencimiento: null, vencido: false, ubicacion: 'DEPOSITO', disponible: 1 }],
            transferencias: [],
          },
        },
        refetch,
      })

      const user = userEvent.setup()
      renderComponent()
      await triggerDraftCreation(user)
      await user.click(await screen.findByRole('button', { name: 'Confirmar pedido' }))
      await confirmSelectedLot(user)

      await waitFor(() => expect(refetch).toHaveBeenCalledTimes(1))
      expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument()
      expect(screen.queryByText('No se pudo confirmar el pedido')).not.toBeInTheDocument()
    })
  })
})
