import { lazy, Suspense, useState } from 'react'
import { LoadingState } from '../components/inventory-shared/inventory-states'

const ZeroxPage = lazy(() => import('./ZeroxPage'))
const EstebanPage = lazy(() => import('./EstebanPage'))

export default function ProveedoresPage() {
  const [proveedor, setProveedor] = useState<'zerox' | 'esteban'>('zerox')
  const [estebanVisitado, setEstebanVisitado] = useState(false)
  return <div className="space-y-5">
    <div>
      <h1 className="text-2xl font-bold tracking-tight text-primary sm:text-3xl">Proveedores</h1>
      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Proveedor">
        {(['zerox', 'esteban'] as const).map((item) => <button key={item} type="button" aria-pressed={proveedor === item} onClick={() => { setProveedor(item); if (item === 'esteban') setEstebanVisitado(true) }} className={`rounded-lg border px-5 py-2 text-sm font-semibold transition-colors ${proveedor === item ? 'border-primary bg-primary/15 text-primary' : 'border-outline-variant/40 bg-surface-container-low text-on-surface-variant hover:bg-surface-container-high'}`}>{item === 'zerox' ? 'ZEROX · Frascos y tapas' : 'Esteban · Estuches'}</button>)}
      </div>
    </div>
    <Suspense fallback={<LoadingState />}>
      <div hidden={proveedor !== 'zerox'}><ZeroxPage /></div>
      {estebanVisitado && <div hidden={proveedor !== 'esteban'}><EstebanPage /></div>}
    </Suspense>
  </div>
}
