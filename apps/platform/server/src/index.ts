import 'dotenv/config'
import { existsSync } from 'fs'
import path from 'path'
import express from 'express'
import cors from 'cors'
import authRoutes from './routes/auth/index'
import notificationRoutes from './routes/notifications/index'
import { createAdminRoutes } from './routes/admin/index'
import { createAleBetRoutes } from './routes/ale-bet/index'
import { createDepositoRoutes } from './deposito/routes/index'
import depositoEventsRoutes from './deposito/routes/events'
import { verifyToken } from './middlewares/verify-token'
import { createBootstrapRoutes } from './routes/bootstrap/index'
import { eventBus, createNotificationHandler } from '@platform/core'
import { platformDb } from '@platform/db'
import { getHealthResponse } from './health'
import { syncStockProjectionAfterCommit } from './routes/ale-bet/stock-projection/direct-sync'
import { syncDepositoStockSheetsAfterCommit } from './deposito/services/stock-sheets-projection'
import { asyncHandler, wrapRouterAsyncErrors } from './middlewares/async-errors'
import { httpErrorHandler } from './middlewares/http-error-handler'

const app = express()
const PORT = Number(process.env.PORT ?? 3000)
const HOST = process.env.HOST ?? '0.0.0.0'

const localhostRegex = /^http:\/\/localhost(:\d+)?$/
const privateNetworkRegex = /^http:\/\/(?:(?:127\.0\.0\.1)|(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3})|(?:192\.168\.\d{1,3}\.\d{1,3})|(?:172\.(?:1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}))(?::\d+)?$/
// Tailscale Serve termina HTTPS dentro de la red privada del tailnet. Los
// módulos ES de Vite incluyen un header Origin, por eso deben pasar CORS.
const tailscaleHttpsRegex = /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net$/i

app.use(cors({
  origin: (origin, callback) => {
    // Permitir requests sin origin (móvil, postman, etc.), localhost y LAN privada en desarrollo.
    if (!origin || localhostRegex.test(origin) || privateNetworkRegex.test(origin) || tailscaleHttpsRegex.test(origin) || origin === process.env.FRONTEND_URL) {
      callback(null, true)
    } else {
      callback(new Error('Not allowed by CORS'))
    }
  },
  credentials: true,
}))
app.use(express.json())

app.get('/api/health', asyncHandler(async (_req, res) => {
  const health = await getHealthResponse(() => platformDb.$queryRaw`SELECT 1`)
  res.status(health.statusCode).json(health.body)
}))

// Auth routes (public — no JWT required)
app.use('/api/auth', wrapRouterAsyncErrors(authRoutes))

// Bootstrap route (gated por env vars, no requiere JWT)
app.use('/api', wrapRouterAsyncErrors(createBootstrapRoutes()))

// Module routes (JWT required)
app.use('/api/notifications', verifyToken, wrapRouterAsyncErrors(notificationRoutes))
app.use('/api/admin', verifyToken, wrapRouterAsyncErrors(createAdminRoutes()))
app.use('/api/deposito/events', wrapRouterAsyncErrors(depositoEventsRoutes))
app.use('/api/deposito', verifyToken, wrapRouterAsyncErrors(createDepositoRoutes()))
app.use('/api/ale-bet', verifyToken, wrapRouterAsyncErrors(createAleBetRoutes()))

const clientDistPath = path.resolve(__dirname, '../../client/dist')
const clientIndexPath = path.join(clientDistPath, 'index.html')

if (existsSync(clientIndexPath)) {
  // Hashed assets are immutable — cache aggressively
  app.use('/assets', express.static(path.join(clientDistPath, 'assets'), {
    maxAge: '1y',
    immutable: true,
  }))
  app.use(express.static(clientDistPath, { index: false }))

  // SPA fallback — never cache index.html so the browser always gets
  // the latest chunk references after a deploy.
  app.get(/^\/(?!api\/).*/, (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate')
    res.setHeader('Pragma', 'no-cache')
    res.setHeader('Expires', '0')
    res.sendFile(clientIndexPath)
  })
} else {
  console.warn(`[static] Client build not found at ${clientDistPath}`)
}

app.use(httpErrorHandler)

// Wire notification persistence to event bus
eventBus.on(createNotificationHandler(platformDb as any))

// Purge notifications older than 30 days every 6 hours
const PURGE_INTERVAL_MS = 6 * 60 * 60 * 1000
setInterval(async () => {
  try {
    const { purgeOlderThan } = await import('@platform/core')
    const count = await purgeOlderThan(platformDb as any, 30)
    if (count > 0) {
      console.log(`[notifications] Purged ${count} notifications older than 30 days`)
    }
  } catch (err) {
    console.error('[notifications] Purge error:', err)
  }
}, PURGE_INTERVAL_MS)

app.listen(PORT, HOST, () => {
  console.log(`Platform server running on http://${HOST}:${PORT}`)
  // Mantiene STOCK APP sincronizada al publicar una nueva versión, incluso si
  // todavía no hubo un movimiento de stock desde el reinicio.
  void syncStockProjectionAfterCommit()
  // Las solapas de Depósito son proyecciones de consulta del inventario real.
  void syncDepositoStockSheetsAfterCommit()
})

export default app
