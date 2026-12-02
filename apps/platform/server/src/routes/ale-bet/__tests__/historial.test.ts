import request from 'supertest'
import ExcelJS from 'exceljs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Express, NextFunction, Request, Response } from 'express'
import jwt from 'jsonwebtoken'

// ──────────────────────────────────────────────────
// Hoisted mocks
// ──────────────────────────────────────────────────
const { mockDb } = vi.hoisted(() => ({
  mockDb: {
    pedido: {
      findMany: vi.fn(),
    },
    platformUser: {
      findMany: vi.fn(),
    },
  },
}))

// ──────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────
const JWT_SECRET = 'test-secret-for-jwt-min-32-chars!!'

function signToken(overrides: Record<string, unknown> = {}): string {
  return jwt.sign(
    {
      sub: 'admin-1',
      email: 'admin@test.com',
      name: 'Admin',
      apps: { 'ale-bet': { rol: 'admin', activo: true } },
      ...overrides,
    },
    JWT_SECRET,
    { expiresIn: '15m' },
  )
}

function signVendedorToken(): string {
  return signToken({
    sub: 'vend-1',
    apps: { 'ale-bet': { rol: 'vendedor', activo: true } },
  })
}

function signSinAccesoToken(): string {
  return signToken({
    sub: 'no-access',
    apps: { deposito: { rol: 'encargado', activo: true } },
  })
}

// ──────────────────────────────────────────────────
// Module-level mocking
// ──────────────────────────────────────────────────
vi.mock('@platform/core', () => {
  const _jwt = require('jsonwebtoken')
  const { hasPermission } = require('@platform/core/permissions')

  function _getSecret(): string {
    return process.env.PLATFORM_JWT_SECRET || JWT_SECRET
  }

  return {
    signAccessToken: (payload: Record<string, unknown>) => {
      return _jwt.sign(payload, _getSecret(), { expiresIn: '15m' })
    },
    
    APP_SLUG_BY_ID: { deposito: 'deposito', ale_bet: 'ale-bet', portal: 'portal', admin: 'admin' },
    getAppAccess: (user, slug) => user && user.apps ? user.apps[slug] : undefined,
    hasPermission,
    verifyAccessToken: (token: string) => {
      try {
        return _jwt.verify(token, _getSecret())
      } catch {
        return null
      }
    },
    decodeToken: (token: string) => {
      return _jwt.decode(token)
    },
    eventBus: { on: vi.fn(), emit: vi.fn() },
  }
})

vi.mock('@platform/db', () => ({
  platformDb: mockDb,
}))

// ──────────────────────────────────────────────────
// Async error wrapper (Express 4 does not forward
// async rejections to the error handler)
// ──────────────────────────────────────────────────
function wrapAsyncErrors(router: any): void {
  for (const layer of router.stack) {
    if (layer.route) {
      for (const routeLayer of layer.route.stack) {
        const handle = routeLayer.handle
        routeLayer.handle = (req: Request, res: Response, next: NextFunction) => {
          try {
            const result = handle(req, res, next)
            if (result?.catch) {
              result.catch(next)
            }
          } catch (err) {
            next(err)
          }
        }
      }
    } else if (layer.handle?.stack) {
      wrapAsyncErrors(layer.handle)
    }
  }
}

// ──────────────────────────────────────────────────
// Test app factory
// ──────────────────────────────────────────────────
async function createTestApp(): Promise<Express> {
  const express = await import('express')
  const { createAleBetRoutes } = await import('../index')
  const { verifyToken } = await import('../../../middlewares/verify-token')
  const app = express.default()
  app.use(express.json())

  const routes = createAleBetRoutes()
  wrapAsyncErrors(routes)
  app.use('/api/ale-bet', verifyToken, routes)

  // Error handler so async DB errors return 500
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    res.status(500).json({ error: err.message || 'Error interno del servidor' })
  })

  return app
}

// ──────────────────────────────────────────────────
// Tests
// ──────────────────────────────────────────────────
describe('Ale-Bet Historial', () => {
  beforeEach(() => {
    process.env.PLATFORM_JWT_SECRET = JWT_SECRET
  })

  describe('GET /api/ale-bet/historial', () => {
    it('returns historial with pedidos enriched with user names', async () => {
      mockDb.pedido.findMany.mockResolvedValue([
        {
          id: 'ped-1',
          numero: 'P-001',
          estado: 'COMPLETADO',
          createdAt: new Date(),
          clienteId: 'cliente-1',
          vendedorId: 'vend-1',
          armadorId: 'arm-1',
          cliente: { id: 'cliente-1', nombre: 'Cliente A' },
          items: [
            { id: 'item-1', cantidad: 5, producto: { id: 'prod-1', nombre: 'Producto A' } },
          ],
        },
      ])
      mockDb.platformUser.findMany.mockResolvedValue([
        { id: 'vend-1', nombre: 'Vendedor A' },
        { id: 'arm-1', nombre: 'Armador 1' },
      ])

      const app = await createTestApp()
      const res = await request(app)
        .get('/api/ale-bet/historial')
        .set('Authorization', `Bearer ${signToken()}`)
        .expect(200)

      expect(res.body).toHaveLength(1)
      expect(res.body[0].numero).toBe('P-001')
      expect(res.body[0].clienteNombre).toBe('Cliente A')
      expect(res.body[0].usuarioNombre).toBe('Vendedor A')
      expect(res.body[0].vendedorNombre).toBe('Vendedor A')
      expect(res.body[0].armadorNombre).toBe('Armador 1')
      expect(res.body[0].items).toHaveLength(1)
      expect(res.body[0].items[0].productoNombre).toBe('Producto A')
      expect(res.body[0].items[0].cantidad).toBe(5)
    })

    it('returns empty array when no pedidos match', async () => {
      mockDb.pedido.findMany.mockResolvedValue([])

      const app = await createTestApp()
      const res = await request(app)
        .get('/api/ale-bet/historial')
        .set('Authorization', `Bearer ${signToken()}`)
        .expect(200)

      expect(res.body).toEqual([])
    })

    it('filters by fecha, vendedor y cliente while ignoring the removed estado query', async () => {
      mockDb.pedido.findMany.mockResolvedValue([])
      mockDb.platformUser.findMany.mockResolvedValue([])

      const app = await createTestApp()
      const res = await request(app)
        .get('/api/ale-bet/historial')
        .set('Authorization', `Bearer ${signToken()}`)
        .query({
          estado: 'DESPACHADO',
          desde: '2026-01-01',
          hasta: '2026-12-31',
          vendedorId: 'vend-1',
          clienteId: 'cliente-1',
        })
        .expect(200)

      expect(res.body).toEqual([])
      expect(mockDb.pedido.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            clienteId: 'cliente-1',
            vendedorId: 'vend-1',
            createdAt: expect.objectContaining({
              gte: expect.any(Date),
              lte: expect.any(Date),
            }),
          }),
        }),
      )
    })

    it('vendedor role auto-filters by own vendedorId', async () => {
      mockDb.pedido.findMany.mockResolvedValue([])
      mockDb.platformUser.findMany.mockResolvedValue([])

      const app = await createTestApp()
      await request(app)
        .get('/api/ale-bet/historial')
        .set('Authorization', `Bearer ${signVendedorToken()}`)
        .expect(200)

      expect(mockDb.pedido.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            vendedorId: 'vend-1',
          }),
        }),
      )
    })

    it('returns 400 for invalid desde parameter', async () => {
      const app = await createTestApp()
      const res = await request(app)
        .get('/api/ale-bet/historial')
        .set('Authorization', `Bearer ${signToken()}`)
        .query({ desde: 'not-a-date' })
        .expect(400)

      expect(res.body.error).toBe('Parámetro "desde" inválido')
    })

    it('returns 400 for invalid hasta parameter', async () => {
      const app = await createTestApp()
      const res = await request(app)
        .get('/api/ale-bet/historial')
        .set('Authorization', `Bearer ${signToken()}`)
        .query({ hasta: 'invalid-date' })
        .expect(400)

      expect(res.body.error).toBe('Parámetro "hasta" inválido')
    })

    it('ignores the removed estado parameter', async () => {
      mockDb.pedido.findMany.mockResolvedValue([])
      mockDb.platformUser.findMany.mockResolvedValue([])
      const app = await createTestApp()
      await request(app)
        .get('/api/ale-bet/historial')
        .set('Authorization', `Bearer ${signToken()}`)
        .query({ estado: 'INVALID' })
        .expect(200)
    })

    it('returns 401 without token', async () => {
      const app = await createTestApp()
      await request(app).get('/api/ale-bet/historial').expect(401)
    })

    it('returns 403 without ale_bet access', async () => {
      const app = await createTestApp()
      const res = await request(app)
        .get('/api/ale-bet/historial')
        .set('Authorization', `Bearer ${signSinAccesoToken()}`)
        .expect(403)

      expect(res.body.error).toBe('Permiso insuficiente')
    })

    it('returns 500 on DB error', async () => {
      mockDb.pedido.findMany.mockRejectedValue(new Error('DB error'))
      const app = await createTestApp()

      const res = await request(app)
        .get('/api/ale-bet/historial')
        .set('Authorization', `Bearer ${signToken()}`)
        .expect(500)

      expect(res.body.error).toBe('DB error')
    })
  })

  describe('GET /api/ale-bet/historial/export', () => {
    it('returns Excel file with correct Content-Type and Content-Disposition', async () => {
      mockDb.pedido.findMany.mockResolvedValue([
        {
          id: 'ped-1',
          numero: 'P-001',
          estado: 'COMPLETADO',
          createdAt: new Date(),
          clienteId: 'cliente-1',
          vendedorId: 'vend-1',
          armadorId: null,
          cliente: { id: 'cliente-1', nombre: 'Cliente A' },
          items: [
            { id: 'item-1', cantidad: 5, producto: { id: 'prod-1', nombre: 'Producto A' } },
          ],
        },
      ])
      mockDb.platformUser.findMany.mockResolvedValue([
        { id: 'vend-1', nombre: 'Vendedor A' },
      ])

      const app = await createTestApp()
      const res = await request(app)
        .get('/api/ale-bet/historial/export')
        .set('Authorization', `Bearer ${signToken()}`)
        .expect(200)

      expect(res.headers['content-type']).toBe(
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      )
      expect(res.headers['content-disposition']).toBe(
        'attachment; filename="historial-pedidos.xlsx"',
      )
    })

    it('exports cards by order with typed dates and quantities under each client', async () => {
      mockDb.pedido.findMany.mockResolvedValue([
        {
          id: 'ped-card',
          numero: 'P-CARD',
          estado: 'DESPACHADO',
          createdAt: new Date('2026-10-23T10:00:00.000Z'),
          clienteId: 'cliente-1',
          vendedorId: null,
          armadorId: null,
          origen: 'AUTOMATION',
          auditorias: [{ actorId: 'admin-1', accion: 'PEDIDO_CONFIRMADO_AUTOMATION', createdAt: new Date() }],
          cliente: { id: 'cliente-1', nombre: 'Cliente A' },
          items: [
            { id: 'item-1', cantidad: 7, producto: { id: 'prod-1', nombre: 'Producto A' } },
            { id: 'item-2', cantidad: 3, producto: { id: 'prod-2', nombre: 'Producto B' } },
          ],
        },
      ])
      mockDb.platformUser.findMany.mockResolvedValue([{ id: 'admin-1', nombre: 'Administrador' }])

      const app = await createTestApp()
      const res = await request(app)
        .get('/api/ale-bet/historial/export')
        .set('Authorization', `Bearer ${signToken()}`)
        .query({ clienteId: 'cliente-1', desde: '2026-10-01', hasta: '2026-10-31' })
        .buffer(true)
        .parse((response, callback) => {
          const chunks: Buffer[] = []
          response.on('data', (chunk: Buffer) => chunks.push(chunk))
          response.on('end', () => callback(null, Buffer.concat(chunks)))
        })
        .expect(200)

      const workbook = new ExcelJS.Workbook()
      await workbook.xlsx.load(res.body)
      const worksheet = workbook.getWorksheet('Historial')

      expect(worksheet).toBeDefined()
      expect(worksheet?.getCell('A1').value).toBe('Historial de pedidos')
      expect(worksheet?.getCell('A4').value).toBe('Cliente: Cliente A')
      expect(worksheet?.getCell('A5').value).toBe('Pedido P-CARD')
      expect(worksheet?.getCell('D6').value).toBe('Administrador')
      expect(worksheet?.getCell('B6').value).toBeInstanceOf(Date)
      expect(worksheet?.getCell('A8').value).toBe('Producto A')
      expect(worksheet?.getCell('D8').value).toBe(7)
      expect(worksheet?.getCell('A9').value).toBe('Producto B')
      expect(worksheet?.getCell('D9').value).toBe(3)
    })

    it('does not reject the removed estado filter', async () => {
      mockDb.pedido.findMany.mockResolvedValue([])
      mockDb.platformUser.findMany.mockResolvedValue([])
      const app = await createTestApp()
      await request(app)
        .get('/api/ale-bet/historial/export')
        .set('Authorization', `Bearer ${signToken()}`)
        .query({ estado: 'INVALID' })
        .expect(200)
    })

    it('returns 401 without token', async () => {
      const app = await createTestApp()
      await request(app).get('/api/ale-bet/historial/export').expect(401)
    })

    it('returns 403 without ale_bet access', async () => {
      const app = await createTestApp()
      const res = await request(app)
        .get('/api/ale-bet/historial/export')
        .set('Authorization', `Bearer ${signSinAccesoToken()}`)
        .expect(403)

      expect(res.body.error).toBe('Permiso insuficiente')
    })

    it('returns 500 on DB error', async () => {
      mockDb.pedido.findMany.mockRejectedValue(new Error('DB error'))
      const app = await createTestApp()

      const res = await request(app)
        .get('/api/ale-bet/historial/export')
        .set('Authorization', `Bearer ${signToken()}`)
        .expect(500)

      expect(res.body.error).toBe('DB error')
    })
  })
})
