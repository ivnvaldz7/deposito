import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const source = readFileSync(join(__dirname, '..', 'pedidos.ts'), 'utf8')
const bindings = [
  ['get list', "router.get('/', requirePermission('ale-bet', 'pedidos.read')"],
  ['get tray', "router.get('/bandeja', requirePermission('ale-bet', 'pedidos.read')"],
  ['get detail', "router.get('/:id', requirePermission('ale-bet', 'pedidos.read')"],
  ['availability', "'pedidos.availability.read'"], ['create', "'pedidos.create'"],
  ['edit', "'pedidos.edit'"], ['expand confirmed automation order', "router.post('/:id/ampliaciones', requirePermission('ale-bet', 'pedidos.edit')"], ['adjust confirmed automation order', "router.post('/:id/ajustes', requirePermission('ale-bet', 'pedidos.edit')"], ['approve', "'pedidos.approve'"], ['take', "'pedidos.take'"],
  ['complete items', "'pedidos.complete_items'"], ['prepare', "'pedidos.prepare'"],
  ['cancel', "'pedidos.cancel'"], ['confirm cancel', "'pedidos.confirm_cancel'"], ['dispatch', "'pedidos.dispatch'"], ['return', "'pedidos.return'"],
] as const

describe('Pedidos route permission contract', () => {
  it.each(bindings)('%s is bound to its exact permission', (_, binding) => expect(source).toContain(binding))
  it('has no legacy role-gate and protects assigned-armador actions', () => {
    expect(source).not.toContain('requireApp(')
    expect(source.match(/assertAssignedArmadorOrSupervisor\(pedido, user\)/g)).toHaveLength(3)
    expect(source.match(/assertAssignedArmadorOrSupervisor\(locked, user\)/g)).toHaveLength(2)
  })

  it('allows tomar to assign an unassigned approved order to the requesting armador', () => {
    const takeRoute = source.slice(source.indexOf("router.put('/:id/tomar'"), source.indexOf("router.put('/:id/items/:itemId/completar'"))
    expect(takeRoute).not.toContain('assertAssignedArmadorOrSupervisor')
    expect(takeRoute).toContain('armadorId: user.sub')
  })

  it('allows an Automation expansion only before a delivery is issued', () => {
    const expansionRoute = source.slice(source.indexOf("router.post('/:id/ampliaciones'"), source.indexOf("router.put('/:id/aprobar'"))
    expect(expansionRoute).toContain("['APROBADO', 'DESPACHADO'].includes(pedido.estado)")
    expect(expansionRoute).toContain("pedido.remitos.some((remito) => remito.estado === 'VIGENTE')")
  })

  it('reconciles an Automation adjustment through consumed reservations and FEFO', () => {
    const adjustmentRoute = source.slice(source.indexOf("router.post('/:id/ajustes'"), source.indexOf("router.put('/:id/aprobar'"))
    expect(adjustmentRoute).toContain("['APROBADO', 'DESPACHADO'].includes(pedido.estado)")
    expect(adjustmentRoute).toContain("pedido.remitos.some((remito) => remito.estado === 'VIGENTE')")
    expect(adjustmentRoute).toContain('returnConsumedReservations')
    expect(adjustmentRoute).toContain('reserveFefo')
  })

})
