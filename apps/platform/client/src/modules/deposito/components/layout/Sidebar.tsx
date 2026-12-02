import { NavLink, useNavigate } from 'react-router-dom'
import { useState } from 'react'
import {
  LayoutDashboard, FlaskConical, Package, Tag, Box, BookOpen,
  ArrowLeftRight, BarChart2, LogOut, Users, Menu, X
} from 'lucide-react'
import { apiClient } from '@/lib/api-client'
import { useAuthStore } from '@/stores/auth-store'
import { can } from '@/lib/permissions'
import { AppSidebarLayout, SidebarNavItem } from '@/components/layout/AppSidebar'
import type { NavItemDef } from '@/components/layout/AppSidebar'
import { cn } from '@/lib/utils'

const navItems: NavItemDef[] = [
  { path: '/deposito/dashboard',   label: 'Dashboard',   icon: LayoutDashboard },
  { path: '/deposito/actas',       label: 'Actas',        icon: BookOpen },
  { path: '/deposito/ordenes',     label: 'Órdenes',      icon: BookOpen },
  { path: '/deposito/estuches',    label: 'Estuches',     icon: Package },
  { path: '/deposito/etiquetas',   label: 'Etiquetas',    icon: Tag },
  { path: '/deposito/frascos',     label: 'Frascos',      icon: Box },
  { path: '/deposito/drogas',      label: 'Drogas',       icon: FlaskConical },
  { path: '/deposito/materiales-empaque', label: 'Material de empaque', icon: Package },
  { path: '/deposito/movimientos', label: 'Movimientos',  icon: ArrowLeftRight },
  { path: '/deposito/pendientes', label: 'Proveedores', icon: ArrowLeftRight },
  { path: '/deposito/productos',   label: 'Productos',    icon: Package },
  { path: '/deposito/ordenes/archivadas', label: 'Órdenes archivadas', icon: BookOpen },
  { path: '/deposito/metricas', label: 'Métricas', icon: BarChart2 },
]

export function Sidebar() {
  const user = useAuthStore((s) => s.user)
  const logout = useAuthStore((s) => s.logout)
  const depositoRole = user?.apps?.['deposito']?.rol
  const navigate = useNavigate()
  const [moreOpen, setMoreOpen] = useState(false)

  async function handleLogout() {
    try {
      await apiClient.post('/auth/logout')
    } catch {}
    logout()
    navigate('/login', { replace: true })
  }

  const roleLabel = depositoRole === 'encargado' ? 'Encargado' : depositoRole === 'observador' ? 'Observador' : depositoRole === 'solicitante' ? 'Solicitante' : 'Operador'
  
  const allItems = [
    ...navItems,
  ]

  const items = allItems.filter(item => {
    switch(item.path) {
      case '/deposito/dashboard': return can(user, 'deposito', 'dashboard.read')
      case '/deposito/productos': return can(user, 'deposito', 'productos_catalogo.read')
      case '/deposito/drogas': return can(user, 'deposito', 'drogas.read')
      case '/deposito/estuches': return can(user, 'deposito', 'estuches.read')
      case '/deposito/etiquetas': return can(user, 'deposito', 'etiquetas.read')
      case '/deposito/frascos': return can(user, 'deposito', 'frascos.read')
      case '/deposito/materiales-empaque': return can(user, 'deposito', 'productos_catalogo.read')
      case '/deposito/actas': return can(user, 'deposito', 'actas.read')
      case '/deposito/ingresos': return can(user, 'deposito', 'ingresos.create')
      case '/deposito/movimientos': return can(user, 'deposito', 'movimientos.read')
      case '/deposito/pendientes': return can(user, 'deposito', 'pendientes.read')
      case '/deposito/ordenes': return can(user, 'deposito', 'ordenes.read')
      case '/deposito/ordenes/archivadas': return can(user, 'deposito', 'ordenes.read')
      case '/deposito/metricas': return can(user, 'deposito', 'metricas.read')
      default: return true
    }
  })

  const mobilePrimaryPaths = [
    '/deposito/dashboard',
    '/deposito/actas',
    '/deposito/ordenes',
    '/deposito/pendientes',
    '/deposito/productos',
  ]
  const mobileItems = items.filter((item) => mobilePrimaryPaths.includes(item.path))
  const moreItems = items.filter((item) => !mobilePrimaryPaths.includes(item.path))

  const mobileNav = (
    <>
      {mobileItems.map(({ path, label, icon: Icon }) => (
        <NavLink key={path} to={path} onClick={() => setMoreOpen(false)} className={({ isActive }) => cn('flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 font-body text-[10px] transition-colors', isActive ? 'text-primary font-semibold' : 'text-on-surface-variant hover:text-on-surface')}>
          <Icon size={18} strokeWidth={1.75} />
          <span className="truncate">{label}</span>
        </NavLink>
      ))}
      <button type="button" aria-label={moreOpen ? 'Cerrar más opciones' : 'Más opciones'} aria-expanded={moreOpen} onClick={() => setMoreOpen((open) => !open)} className={cn('flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 font-body text-[10px] transition-colors', moreOpen ? 'bg-surface-variant text-primary font-semibold' : 'text-on-surface-variant hover:text-on-surface')}>
        {moreOpen ? <X size={18} /> : <Menu size={18} />}
        <span>Más</span>
      </button>
    </>
  )

  return (
    <><AppSidebarLayout
      appName="Depósito"
      userInitials={user?.name?.charAt(0)?.toUpperCase() ?? '?'}
      userName={user?.name ?? 'Sin usuario'}
      userRole={roleLabel}
      onLogout={handleLogout}
      navItems={items.map((item) => <SidebarNavItem key={item.path} item={item} />)}
      bottomMobileContent={mobileNav}
    />
    {moreOpen && <div className="fixed inset-0 z-30 md:hidden" aria-label="Más secciones">
      <button type="button" aria-label="Cerrar más opciones" className="absolute inset-0 bg-black/55" onClick={() => setMoreOpen(false)} />
      <div className="absolute inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+4.75rem)] max-h-[calc(100dvh-6rem)] overflow-y-auto rounded-2xl border border-white/10 bg-surface-container-low p-3 shadow-float">
        <div className="flex items-center justify-between px-2 pb-2"><p className="font-body text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant">Más secciones</p><button type="button" aria-label="Cerrar sesión" onClick={handleLogout} className="flex h-8 w-8 items-center justify-center rounded-lg text-on-surface-variant hover:text-error"><LogOut size={17} aria-hidden="true" /></button></div>
        <div className="grid grid-cols-2 gap-2">{moreItems.map(({ path, label, icon: Icon }) => <NavLink key={path} to={path} onClick={() => setMoreOpen(false)} className={({ isActive }) => cn('flex min-h-12 items-center gap-3 rounded-xl px-3 font-body text-[13px] font-medium', isActive ? 'bg-primary/15 text-primary' : 'bg-surface-container text-on-surface-variant')}><Icon size={18} className="shrink-0" aria-hidden="true" /><span>{label}</span></NavLink>)}</div>
        <button type="button" onClick={() => { setMoreOpen(false); navigate('/app-selector') }} className="mt-2 flex min-h-12 w-full items-center justify-center gap-3 rounded-xl border border-primary/30 bg-primary/10 px-3 font-body text-[13px] font-semibold text-primary transition-colors hover:bg-primary/15 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"><ArrowLeftRight size={18} aria-hidden="true" />Cambiar módulo</button>
      </div>
    </div>}
    </>
  )
}
