import { lazy, Suspense } from 'react'
import { Routes, Route, Navigate, useLocation } from 'react-router-dom'
import Sidebar from './components/Sidebar'
import { PermissionRoute } from '@/components/guards/PermissionRoute'

const DashboardPage = lazy(() => import('./pages/DashboardPage'))
const PedidosPage = lazy(() => import('./pages/PedidosPage'))
const NuevoPedidoPage = lazy(() => import('./pages/NuevoPedidoPage'))
const PedidoDetailPage = lazy(() => import('./pages/PedidoDetailPage'))
const ProductosPage = lazy(() => import('./pages/ProductosPage'))
const ClientesPage = lazy(() => import('./pages/ClientesPage'))
const StockPage = lazy(() => import('./pages/StockPage'))
const HistorialPage = lazy(() => import('./pages/HistorialPage'))
const TransportistasPage = lazy(() => import('./pages/TransportistasPage'))
const VentasPage = lazy(() => import('./pages/VentasPage'))
const AutomationPage = lazy(() => import('./pages/automation/AutomationPage'))
const RemitosManualesPage = lazy(() => import('./pages/RemitosManualesPage'))

function LoadingFallback() {
  return (
    <div className="flex items-center justify-center p-12">
      <p className="font-body text-sm text-on-surface-variant">Cargando...</p>
    </div>
  )
}

export default function AleBetModule() {
  const location = useLocation()

  return (
    <div className="flex min-h-screen bg-background">
      <Sidebar />
      <div className="flex flex-col flex-1 min-w-0 md:ml-[280px]">
        <main className="flex-1 overflow-y-auto p-3 pb-[calc(env(safe-area-inset-bottom)+5.5rem)] sm:p-5 sm:pb-[calc(env(safe-area-inset-bottom)+5.5rem)] md:p-margin-desktop">
          <Suspense fallback={<LoadingFallback />}>
            <div key={location.pathname} className="animate-content-enter">
            <Routes>
              <Route index element={<Navigate to="dashboard" replace />} />
              <Route path="dashboard" element={<PermissionRoute app="ale-bet" permission="dashboard.read"><DashboardPage /></PermissionRoute>} />
              <Route path="pedidos" element={<PermissionRoute app="ale-bet" permission="pedidos.read"><PedidosPage /></PermissionRoute>} />
              <Route path="pedidos/nuevo" element={<PermissionRoute app="ale-bet" permission="pedidos.create"><NuevoPedidoPage /></PermissionRoute>} />
              <Route path="pedidos/:id" element={<PermissionRoute app="ale-bet" permission="pedidos.read"><PedidoDetailPage /></PermissionRoute>} />
              <Route path="automation" element={<PermissionRoute app="ale-bet" permission="pedidos.approve"><AutomationPage /></PermissionRoute>} />
              <Route path="remitos" element={<PermissionRoute app="ale-bet" permission="remitos.create"><RemitosManualesPage /></PermissionRoute>} />
              <Route path="productos" element={<ProductosPage />} />
              <Route path="clientes" element={<PermissionRoute app="ale-bet" permission="clientes.read"><ClientesPage /></PermissionRoute>} />
              <Route path="stock" element={<StockPage />} />
              <Route path="historial" element={<PermissionRoute app="ale-bet" permission="historial.read"><HistorialPage /></PermissionRoute>} />
              <Route path="transportistas" element={<PermissionRoute app="ale-bet" permission="transportistas.read"><TransportistasPage /></PermissionRoute>} />
              <Route path="ventas" element={<PermissionRoute app="ale-bet" permission="facturacion.read"><VentasPage /></PermissionRoute>} />
              <Route path="*" element={<Navigate to="dashboard" replace />} />
            </Routes>
            </div>
          </Suspense>
        </main>
      </div>
    </div>
  )
}
