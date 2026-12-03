import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, fireEvent, within } from '@testing-library/react'
import { renderWithQueryClient as render } from '@/test-utils'
import { StockPdfActions } from '../StockPdfActions'
import { aleBetApi } from '../../lib/api'

vi.mock('../../lib/api', () => ({ aleBetApi: { stock: { exportPdf: vi.fn() } } }))

const share = vi.fn()
const canShare = vi.fn()
let click: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(aleBetApi.stock.exportPdf).mockResolvedValue(new Blob(['%PDF-test'], { type: 'application/pdf' }))
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: vi.fn(() => 'blob:stock'), revokeObjectURL: vi.fn() }))
  click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  Object.defineProperty(navigator, 'share', { configurable: true, value: share })
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: canShare })
  canShare.mockReturnValue(true)
  share.mockResolvedValue(undefined)
})
afterEach(() => {
  click.mockRestore()
  Reflect.deleteProperty(navigator, 'share')
  Reflect.deleteProperty(navigator, 'canShare')
  vi.unstubAllGlobals()
})

describe('StockPdfActions', () => {
  it('exports a PDF and does not invoke sharing', async () => {
    render(<StockPdfActions />)
    fireEvent.click(screen.getByRole('button', { name: 'Exportar PDF' }))
    await waitFor(() => expect(click).toHaveBeenCalledOnce())
    expect(aleBetApi.stock.exportPdf).toHaveBeenCalledOnce()
    expect(share).not.toHaveBeenCalled()
    expect(URL.createObjectURL).toHaveBeenCalledWith(expect.objectContaining({ type: 'application/pdf' }))
  })

  it('prepares once and shares the actual file on a fresh click', async () => {
    render(<StockPdfActions />)
    fireEvent.click(screen.getByRole('button', { name: 'Compartir por WhatsApp' }))
    const dialog = await screen.findByRole('dialog', { name: 'Compartir stock' })
    expect(share).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Compartir archivo' }))
    await waitFor(() => expect(share).toHaveBeenCalledOnce())
    const payload: ShareData = share.mock.calls[0][0]
    expect(payload.files).toHaveLength(1)
    expect(payload.files?.[0]).toMatchObject({ name: expect.stringMatching(/^stock-producto-terminado-.*\.pdf$/), type: 'application/pdf', size: 9 })
    expect(aleBetApi.stock.exportPdf).toHaveBeenCalledOnce()
    expect(click).not.toHaveBeenCalled()
  })

  it('offers download and WhatsApp when file sharing is unsupported', async () => {
    canShare.mockReturnValue(false)
    render(<StockPdfActions />)
    fireEvent.click(screen.getByRole('button', { name: 'Compartir por WhatsApp' }))
    const dialog = await screen.findByRole('dialog', { name: 'Compartir stock' })
    expect(within(dialog).queryByRole('button', { name: 'Compartir archivo' })).not.toBeInTheDocument()
    const link = within(dialog).getByRole('link', { name: 'Abrir WhatsApp' })
    expect(link).toHaveAttribute('href', expect.stringContaining('https://wa.me/'))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Descargar PDF' }))
    expect(click).toHaveBeenCalledOnce()
    expect(share).not.toHaveBeenCalled()
  })

  it('does not download or open WhatsApp when the user cancels the share menu', async () => {
    share.mockRejectedValue(new DOMException('Cancelado', 'AbortError'))
    render(<StockPdfActions />)
    fireEvent.click(screen.getByRole('button', { name: 'Compartir por WhatsApp' }))
    const dialog = await screen.findByRole('dialog', { name: 'Compartir stock' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Compartir archivo' }))
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Compartir archivo' })).toBeEnabled())
    expect(click).not.toHaveBeenCalled()
    expect(within(dialog).queryByRole('link', { name: 'Abrir WhatsApp' })).not.toBeInTheDocument()
  })

  it('keeps a file available for download if native sharing fails', async () => {
    share.mockRejectedValue(new DOMException('Bloqueado', 'NotAllowedError'))
    render(<StockPdfActions />)
    fireEvent.click(screen.getByRole('button', { name: 'Compartir por WhatsApp' }))
    const dialog = await screen.findByRole('dialog', { name: 'Compartir stock' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Compartir archivo' }))
    expect(await within(dialog).findByRole('button', { name: 'Descargar PDF' })).toBeEnabled()
    expect(aleBetApi.stock.exportPdf).toHaveBeenCalledOnce()
  })

  it('shows export errors and allows retrying without a stuck button', async () => {
    vi.mocked(aleBetApi.stock.exportPdf).mockRejectedValueOnce(new Error('No se pudo exportar'))
    render(<StockPdfActions />)
    fireEvent.click(screen.getByRole('button', { name: 'Exportar PDF' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo exportar')
    expect(screen.getByRole('button', { name: 'Exportar PDF' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Exportar PDF' }))
    await waitFor(() => expect(click).toHaveBeenCalledOnce())
  })
})
