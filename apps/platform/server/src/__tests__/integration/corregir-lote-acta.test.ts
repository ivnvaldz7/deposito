import express, { type Request, type Response, type NextFunction } from 'express'
import request from 'supertest'
vi.mock('../../deposito/middleware/auth', () => ({ authenticate: (req: Request, res: Response, next: NextFunction) => {
  const actor = req.header('x-test-actor')
  if (!actor) { res.status(401).json({ message: 'Token requerido' }); return }
  const role = req.header('x-test-role') === 'observador' ? 'observador' : 'encargado'
  req.user = { sub: actor, apps: { deposito: { rol: role, activo: true } } }
  req.depositoUser = { id: actor, email: 'test@test.local', name: 'Test', role }
  next()
} }))
import actas from '../../deposito/routes/actas'
const app = express()
app.use(express.json())
app.use('/actas', actas)
import { beforeEach, afterAll, expect, it, vi } from 'vitest'
import { platformDb as db } from '@platform/db'
import { truncateDb } from '../utils/db-cleaner'
import { corregirLoteActa } from '../../deposito/services/corregir-lote-acta'
beforeEach(async () => { await truncateDb(db) })
afterAll(async () => { await db.$disconnect() })
async function fixture() {
  const user = await db.user.create({ data: { email: 'correction@test.local', name: 'Correction', passwordHash: 'hash', role: 'encargado' } })
  const product = await db.depositoProducto.create({ data: { nombreBase: 'TEST DRUG', nombreCompleto: 'TEST DRUG', categoria: 'droga' } })
  const acta = await db.acta.create({ data: { fecha: new Date('2026-11-01'), createdBy: user.id } })
  const expiry = new Date('2030-03-31')
  const item = await db.actaItem.create({ data: { actaId: acta.id, productoId: product.id, categoria: 'droga', productoNombre: product.nombreCompleto, lote: 'WRONG', vencimiento: expiry, cantidadIngresada: 50, cantidadDistribuida: 50 } })
  const source = await db.inventarioDroga.create({ data: { productoId: product.id, nombre: product.nombreCompleto, lote: 'WRONG', vencimiento: expiry, cantidad: 50 } })
  const target = await db.inventarioDroga.create({ data: { productoId: product.id, nombre: product.nombreCompleto, lote: 'RIGHT', vencimiento: expiry, cantidad: 125 } })
  const original = await db.movimiento.create({ data: { tipo: 'ingreso_acta', categoria: 'droga', productoId: product.id, productoNombre: product.nombreCompleto, lote: 'WRONG', cantidad: 50, referenciaTipo: 'acta_item', referenciaId: item.id, createdBy: user.id } })
  return { item, source, target, original, input: { actaId: acta.id, itemId: item.id, loteAnterior: 'WRONG', loteNuevo: 'RIGHT', motivo: 'Corrección verificada', actorId: user.id } }
}
it('conserves stock and the original movement, with two compensations and stale-retry rejection', async () => {
  const f = await fixture()
  await db.$transaction(tx => corregirLoteActa(tx, f.input))
  expect((await db.inventarioDroga.findUniqueOrThrow({ where: { id: f.source.id } })).cantidad).toBe(0)
  expect((await db.inventarioDroga.findUniqueOrThrow({ where: { id: f.target.id } })).cantidad).toBe(175)
  expect((await db.actaItem.findUniqueOrThrow({ where: { id: f.item.id } })).lote).toBe('RIGHT')
  expect(await db.movimiento.findUnique({ where: { id: f.original.id } })).toEqual(f.original)
  expect(await db.movimiento.count({ where: { referenciaId: f.item.id } })).toBe(3)
  await expect(db.$transaction(tx => corregirLoteActa(tx, f.input))).rejects.toThrow('El lote cambió')
})
it('rejects a previously consumed source and leaves the acta unchanged', async () => {
  const f = await fixture()
  await db.inventarioDroga.update({ where: { id: f.source.id }, data: { cantidad: 49 } })
  await expect(db.$transaction(tx => corregirLoteActa(tx, f.input))).rejects.toThrow()
  expect((await db.actaItem.findUniqueOrThrow({ where: { id: f.item.id } })).lote).toBe('WRONG')
  expect((await db.inventarioDroga.findUniqueOrThrow({ where: { id: f.target.id } })).cantidad).toBe(125)
})
it('rejects incompatible expiry and rolls back balances', async () => {
  const f = await fixture()
  await db.inventarioDroga.update({ where: { id: f.target.id }, data: { vencimiento: new Date('2031-03-31') } })
  await expect(db.$transaction(tx => corregirLoteActa(tx, f.input))).rejects.toThrow('otro vencimiento')
  expect((await db.inventarioDroga.findUniqueOrThrow({ where: { id: f.source.id } })).cantidad).toBe(50)
})

it('enforces HTTP permission, normalizes the lot and replays without new movements', async () => {
  const f = await fixture()
  const url = `/actas/${f.input.actaId}/items/${f.item.id}/corregir-lote`
  const body = { loteAnterior: 'WRONG', loteNuevo: ' right ', motivo: 'Corrección HTTP' }
  await request(app).post(url).send(body).expect(401)
  await request(app).post(url).set('x-test-actor', f.input.actorId).set('x-test-role', 'observador').set('Idempotency-Key', 'http-correction').send(body).expect(403)
  const first = await request(app).post(url).set('x-test-actor', f.input.actorId).set('Idempotency-Key', 'http-correction').send(body).expect(200)
  const replay = await request(app).post(url).set('x-test-actor', f.input.actorId).set('Idempotency-Key', 'http-correction').send(body).expect(200)
  expect(first.body.lote).toBe('RIGHT')
  expect(replay.body).toEqual(first.body)
  expect(await db.movimiento.count({ where: { referenciaId: f.item.id } })).toBe(3)
})
it('serializes correction before a concurrent remaining distribution using the corrected lot', async () => {
  const f = await fixture()
  await db.actaItem.update({ where: { id: f.item.id }, data: { cantidadIngresada: 100 } })
  let ready: () => void = () => {}
  const locked = new Promise<void>(resolve => { ready = resolve })
  let release: () => void = () => {}
  const barrier = new Promise<void>(resolve => { release = resolve })
  const correction = db.$transaction(async tx => {
    const result = await corregirLoteActa(tx, f.input)
    ready()
    await barrier
    return result
  }, { timeout: 15000 })
  await locked
  const distribution = request(app).post(`/actas/${f.input.actaId}/items/${f.item.id}/distribuir`).set('x-test-actor', f.input.actorId).send({ cantidad: 50 }).then(response => response)
  setTimeout(release, 100)
  const [, response] = await Promise.all([correction, distribution])
  expect(response.status, JSON.stringify(response.body)).toBe(200)
  expect((await db.inventarioDroga.findUniqueOrThrow({ where: { id: f.source.id } })).cantidad).toBe(0)
  expect((await db.inventarioDroga.findUniqueOrThrow({ where: { id: f.target.id } })).cantidad).toBe(225)
  expect(await db.actaItem.findUnique({ where: { id: f.item.id } })).toMatchObject({ lote: 'RIGHT', cantidadDistribuida: 100 })
})
