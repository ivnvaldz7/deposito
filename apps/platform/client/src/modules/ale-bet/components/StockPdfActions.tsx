import { useState } from 'react'
import { FileDown, Share2 } from 'lucide-react'
import { Dialog } from '@/modules/deposito/components/ui/Dialog'
import { aleBetApi } from '../lib/api'

function download(file: File) {
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  document.body.appendChild(link)
  link.click()
  link.remove()
  // Leave time for the browser to start reading the download.
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

function supportsFileSharing(file: File): boolean {
  try {
    return typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })
  } catch {
    return false
  }
}

export function StockPdfActions() {
  const [action, setAction] = useState<'export' | 'share' | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState('')
  const [sharing, setSharing] = useState(false)
  const [unavailable, setUnavailable] = useState(false)

  async function prepare(next: 'export' | 'share') {
    setAction(next)
    setError('')
    setUnavailable(false)
    try {
      const blob = await aleBetApi.stock.exportPdf()
      const prepared = new File([blob], `stock-producto-terminado-${new Date().toISOString().slice(0, 10)}.pdf`, { type: 'application/pdf' })
      if (next === 'export') download(prepared)
      else setFile(prepared)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo generar el PDF. Volvé a intentar.')
    } finally {
      setAction(null)
    }
  }

  async function share() {
    if (!file || sharing) return
    setSharing(true)
    setError('')
    try {
      // This call happens directly on a fresh click, after the file is ready.
      await navigator.share({ files: [file], title: 'Stock de producto terminado' })
      setFile(null)
    } catch (cause) {
      if (!(cause !== null && typeof cause === 'object' && 'name' in cause && cause.name === 'AbortError')) setUnavailable(true)
    } finally {
      setSharing(false)
    }
  }

  const canShare = file !== null && !unavailable && supportsFileSharing(file)
  return <div className="space-y-2">
    <div className="flex flex-wrap gap-2">
      <button type="button" className="btn-secondary inline-flex min-h-11 items-center gap-2" onClick={() => void prepare('export')} disabled={action !== null || sharing}>
        <FileDown className="h-4 w-4" aria-hidden="true" />{action === 'export' ? 'Generando PDF...' : 'Exportar PDF'}
      </button>
      <button type="button" className="btn-secondary inline-flex min-h-11 items-center gap-2" onClick={() => void prepare('share')} disabled={action !== null || sharing}>
        <Share2 className="h-4 w-4" aria-hidden="true" />{action === 'share' ? 'Preparando PDF...' : 'Compartir por WhatsApp'}
      </button>
    </div>
    {!file && error && <p role="alert" className="text-sm text-error">{error}</p>}
    <Dialog open={file !== null} ariaLabel="Compartir stock" onOpenChange={open => { if (!open && !sharing) setFile(null) }}>
      <div className="space-y-4 p-5">
        <h2 className="text-xl font-semibold text-on-surface">Compartir stock</h2>
        <p className="break-words text-sm text-on-surface-variant">{file?.name}</p>
        <p className="text-sm text-on-surface-variant">{canShare
          ? 'El PDF está listo. Elegí WhatsApp en el menú para compartir el archivo.'
          : 'Descargá el PDF y adjuntalo al chat de WhatsApp.'}</p>
        <div className="flex flex-wrap gap-2">
          {canShare && <button type="button" className="btn-primary min-h-11 px-4" onClick={() => void share()} disabled={sharing}>{sharing ? 'Abriendo...' : 'Compartir archivo'}</button>}
          {!canShare && <>
            <button type="button" className="btn-primary min-h-11 px-4" onClick={() => { if (file) download(file) }}>Descargar PDF</button>
            <a className="btn-secondary inline-flex min-h-11 items-center px-4" href="https://wa.me/?text=Stock%20de%20producto%20terminado%20-%20Laboratorios%20ALE%20-%20BET" target="_blank" rel="noopener noreferrer">Abrir WhatsApp</a>
          </>}
          <button type="button" className="btn-secondary min-h-11 px-4" onClick={() => setFile(null)} disabled={sharing}>Cerrar</button>
        </div>
      </div>
    </Dialog>
  </div>
}
