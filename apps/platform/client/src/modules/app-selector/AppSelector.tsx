import type { PointerEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Forklift, PackageCheck, UsersRound, Shield, ArrowUpRight, type LucideIcon } from 'lucide-react'
import { useAuthStore } from '@/stores/auth-store'
import { useAppStore } from '@/stores/app-store'
import './AppSelector.css'

interface AppInfo {
  name: string
  desc: string
  icon: LucideIcon
}

const APP_LABELS: Record<string, AppInfo> = {
  deposito: {
    name: 'Depósito',
    desc: 'Stock, insumos y producción',
    icon: Forklift,
  },
  'ale-bet': {
    name: 'Logística',
    desc: 'Pedidos, armado y despacho',
    icon: PackageCheck,
  },
  admin: {
    name: 'Administración',
    desc: 'Usuarios y permisos',
    icon: UsersRound,
  },
}

function trackPointer(event: PointerEvent<HTMLButtonElement>) {
  if (event.pointerType !== 'mouse' || !window.matchMedia('(any-hover: hover) and (prefers-reduced-motion: no-preference)').matches) return

  const card = event.currentTarget
  const bounds = card.getBoundingClientRect()
  card.style.setProperty('--pointer-x', String((event.clientX - bounds.left) / bounds.width))
  card.style.setProperty('--pointer-y', String((event.clientY - bounds.top) / bounds.height))
  card.dataset.tracking = 'true'
}

function stopTracking(event: PointerEvent<HTMLButtonElement>) {
  delete event.currentTarget.dataset.tracking
}

function EmptyState() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-surface-lowest">
      <div className="text-center animate-fade-in">
        <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-full bg-surface-container">
          <Shield size={28} className="text-on-surface-variant" />
        </div>
        <h1 className="mb-2 text-2xl font-bold text-on-surface">
          Sin apps disponibles
        </h1>
        <p className="font-body text-sm text-on-surface-variant">
          No tenés acceso a ninguna aplicación.
        </p>
      </div>
    </div>
  )
}

export default function AppSelector() {
  const navigate = useNavigate()
  const user = useAuthStore((s) => s.user)
  const setLastApp = useAppStore((s) => s.setLastApp)

  const activeAppIds = Object.keys(APP_LABELS).filter((appId) =>
    user?.apps?.[appId]?.activo || (appId === 'admin' && user?.isPlatformAdmin),
  )

  if (activeAppIds.length === 0) {
    return <EmptyState />
  }

  const handleSelect = (app: string) => {
    setLastApp(app)
    navigate(`/${app}`)
  }

  return (
    <main className="app-selector">
      <div className="app-selector__frame">
        <header className="app-selector__brand">
          <span className="app-selector__logo" aria-hidden="true" />
          Plataforma
        </header>
        <h1>Aplicaciones</h1>
        <div className="app-selector__grid">
          {activeAppIds.map((appId) => {
            const { name, desc, icon: Icon } = APP_LABELS[appId]
            return (
              <button
                key={appId} type="button" className="app-selector__card" data-app={appId}
                onPointerMove={trackPointer} onPointerLeave={stopTracking} onPointerCancel={stopTracking}
                onClick={() => handleSelect(appId)}
              >
                <span className="app-selector__copy">
                  <strong>{name}</strong>
                  <span>{desc}</span>
                </span>
                <Icon className="app-selector__symbol" aria-hidden="true" strokeWidth={1.25} />
                <span className="app-selector__arrow" aria-hidden="true"><ArrowUpRight size={16} /></span>
              </button>
            )
          })}
        </div>
      </div>
    </main>
  )
}
