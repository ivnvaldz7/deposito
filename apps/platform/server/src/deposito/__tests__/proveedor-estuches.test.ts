import request from 'supertest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestApp } from './helpers/create-test-app'

const mocks = vi.hoisted(() => ({ crear: vi.fn(), listar: vi.fn(), entregar: vi.fn(), syncSheets: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@platform/db', () => ({ Mercado: { argentina: 'argentina', colombia: 'colombia' } }))
vi.mock('../services/proveedor-estuches-service', () => ({
  crearPedidoProveedor: mocks.crear, listarPedidosProveedor: mocks.listar, registrarEntregaProveedor: mocks.entregar,
  ProveedorEstuchesError: class extends Error { constructor(readonly status: number, message: string) { super(message) } },
}))
vi.mock('../services/stock-sheets-projection', () => ({ syncDepositoStockSheetsAfterCommit: mocks.syncSheets }))
vi.mock('../middleware/auth', () => ({ authenticate: (req: { depositoUser?: { id: string } }, _res: unknown, next: () => void) => { req.depositoUser = { id: 'actor-1' }; next() } }))
vi.mock('../../middlewares/require-permission', () => ({ requirePermission: (_app: string, permission: string) => (req: { headers: Record<string, string> }, res: { status: (code: number) => { json: (body: unknown) => void } }, next: () => void) => {
  if (permission === 'pendientes.manage' && req.headers['x-test-role'] !== 'encargado') { res.status(403).json({ message: 'Sin permiso' }); return }
  next()
} }))

import proveedorRoutes from '../routes/proveedor-estuches'
import { ProveedorEstuchesError } from '../services/proveedor-estuches-service'
const app = createTestApp('/api/proveedor', proveedorRoutes)
const uuid = '11111111-1111-4111-8111-111111111111'
const key = '22222222-2222-4222-8222-222222222222'
const body = () => ({ claveOperacion: key, fechaPedido: '2026-11-04', items: [{ productoId: uuid, mercado: 'argentina', cantidad: 100 }] })

beforeEach(() => { vi.resetAllMocks() })

describe('validación y respuestas de pedidos a Esteban', () => {
  it('valida fechas reales, enteros positivos y líneas únicas antes de escribir', async () => {
    const invalidos = [
      { ...body(), fechaPedido: '2026-02-30' },
      { ...body(), items: [] },
      { ...body(), items: [...body().items, ...body().items] },
      ...[0, -1, 0.5, 2147483648].map((cantidad) => ({ ...body(), items: [{ ...body().items[0], cantidad }] })),
      { ...body(), items: [{ ...body().items[0], mercado: 'inexistente' }] },
    ]
    for (const input of invalidos) await request(app).post('/api/proveedor/pedidos').set('x-test-role', 'encargado').send(input).expect(400)
    expect(mocks.crear).not.toHaveBeenCalled()
  })

  it('aplica permisos y pasa el actor autenticado al servicio', async () => {
    await request(app).post('/api/proveedor/pedidos').send(body()).expect(403)
    expect(mocks.crear).not.toHaveBeenCalled()
    mocks.crear.mockResolvedValue({ pedido: { id: uuid }, replay: false })
    await request(app).post('/api/proveedor/pedidos').set('x-test-role', 'encargado').send(body()).expect(201)
    expect(mocks.crear).toHaveBeenCalledWith(body(), 'actor-1')
    expect(mocks.syncSheets).toHaveBeenCalledTimes(1)
    mocks.crear.mockResolvedValue({ pedido: { id: uuid }, replay: true })
    await request(app).post('/api/proveedor/pedidos').set('x-test-role', 'encargado').send(body()).expect(200)
  })

  it('pagina pendientes y completados con filtros explícitos', async () => {
    mocks.listar.mockResolvedValue({ items: [], total: 0, pagina: 1, paginas: 0 })
    await request(app).get('/api/proveedor/pedidos').expect(200)
    expect(mocks.listar).toHaveBeenLastCalledWith(false, 1)
    await request(app).get('/api/proveedor/pedidos?completados=true&pagina=2').expect(200)
    expect(mocks.listar).toHaveBeenLastCalledWith(true, 2)
    await request(app).get('/api/proveedor/pedidos?completados=no').expect(400)
    await request(app).get('/api/proveedor/pedidos?pagina=0').expect(400)
  })

  it('valida la entrega y mantiene conflictos y errores de dominio', async () => {
    const entrega = { claveOperacion: key, itemId: uuid, cantidad: 10, fechaEntrega: '2026-11-05' }
    await request(app).post(`/api/proveedor/pedidos/${uuid}/entregas`).set('x-test-role', 'encargado').send({ ...entrega, cantidad: 0 }).expect(400)
    await request(app).post('/api/proveedor/pedidos/invalido/entregas').set('x-test-role', 'encargado').send(entrega).expect(400)
    expect(mocks.entregar).not.toHaveBeenCalled()
    mocks.entregar.mockRejectedValue(new ProveedorEstuchesError(409, 'La entrega supera el pendiente'))
    const conflict = await request(app).post(`/api/proveedor/pedidos/${uuid}/entregas`).set('x-test-role', 'encargado').send(entrega).expect(409)
    expect(conflict.body.message).toBe('La entrega supera el pendiente')
    mocks.entregar.mockResolvedValue({ pedido: { id: uuid }, replay: true })
    await request(app).post(`/api/proveedor/pedidos/${uuid}/entregas`).set('x-test-role', 'encargado').send(entrega).expect(200)
    expect(mocks.syncSheets).toHaveBeenCalledTimes(1)
  })
})
