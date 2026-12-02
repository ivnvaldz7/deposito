import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { parseEnv } from 'node:util'
import bcrypt from 'bcryptjs'
import pg from 'pg'

// This check creates one labeled commercial order in the rehearsal database.
// A disposable operator with a random in-memory password exercises real local login.
const base = 'http://127.0.0.1:3200'
const { DATABASE_URL } = parseEnv(await readFile('C:/AleBet/staging/config/db.env', 'utf8'))
const connection = new URL(DATABASE_URL)
assert.equal(connection.hostname, '127.0.0.1')
assert.equal(connection.port, '5445')
assert.equal(connection.pathname, '/platform_staging')
assert.equal(connection.username, 'platform_staging_app')
const db = new pg.Client({ connectionString: DATABASE_URL })
const user = randomUUID()
const email = `smoke-${user}@staging.invalid`
const password = randomBytes(32).toString('hex')
const label = `ENSAYO ${user.slice(0, 8).toUpperCase()}`
const [product, customer, lot, balance] = Array.from({ length: 4 }, () => randomUUID())
let token
let fixturesCreated = false
async function api(route, method = 'GET', body, extraHeaders = {}) {
  const res = await fetch(base + route, {
    method, redirect: 'error', signal: AbortSignal.timeout(20000),
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}), ...extraHeaders,
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) throw Error(`${method} ${route}: HTTP ${res.status}`)
  return res.json()
}
await db.connect()
try {
  const check = await db.query('select current_database() as db, current_user as role, inet_server_port() as port, current_setting(\'cluster_name\') as cluster')
  assert.deepEqual(check.rows[0], { db: 'platform_staging', role: 'platform_staging_app', port: 5445, cluster: 'alebet_staging' })
  const shell = await fetch(base, { redirect: 'error', signal: AbortSignal.timeout(8000) })
  assert.ok(shell.ok && (await shell.text()).includes('id="staging-badge"'), 'Se requiere la página identificada como PRUEBAS')
  const access = await db.query('SELECT id FROM ale_bet."UbicacionStock" WHERE codigo = \'DEPOSITO\'')
  assert.equal(access.rowCount, 1)
  await db.query('BEGIN')
  try {
    await db.query('INSERT INTO platform."PlatformUser" (id,email,nombre,password,estado,"updatedAt") VALUES ($1,$2,$3,$4,\'active\',now())', [user, email, label, await bcrypt.hash(password, 10)])
    await db.query('INSERT INTO platform."AppAccess" (id,"userId",app,rol) VALUES ($1,$3,\'deposito\',\'encargado\'), ($2,$3,\'ale_bet\',\'admin\')', [randomUUID(), randomUUID(), user])
    await db.query('INSERT INTO ale_bet."Producto" (id,nombre,sku,"unidadesPorCaja","updatedAt") VALUES ($1,$2,$3,10,now())', [product, label, product])
    await db.query('INSERT INTO ale_bet."Cliente" (id,nombre,"updatedAt") VALUES ($1,$2,now())', [customer, label])
    await db.query('INSERT INTO ale_bet."Lote" (id,numero,"productoId",sueltos,"fechaVencimiento") VALUES ($1,$2,$3,2,now()+interval \'1 year\')', [lot, label, product])
    await db.query('INSERT INTO ale_bet."SaldoStock" (id,"productoId","loteId","ubicacionId",cantidad,"updatedAt") VALUES ($1,$2,$3,$4,2,now())', [balance, product, lot, access.rows[0].id])
    await db.query('COMMIT')
    fixturesCreated = true
  } catch (err) {
    await db.query('ROLLBACK')
    throw err
  }
  const login = await api('/api/auth/login', 'POST', { email, password })
  assert.equal(login.user.sub, user)
  token = login.token
  const [catalog, supplier] = await Promise.all([api('/api/ale-bet/productos'), api('/api/deposito/proveedor-estuches/pedidos')])
  assert.ok(catalog.some(item => item.id === product && item.stockDeposito === 2))
  assert.ok(Array.isArray(supplier.items))
  const amino5 = catalog.filter(item => /amino[aá]cid/i.test(item.nombre) && /\b5\s*l\b/i.test(item.nombre)).length
  const drafts = '/api/ale-bet/automation/drafts'
  const draft = await api(drafts, 'POST', { originalText: '1 ' + label })
  const url = drafts + '/' + draft.id
  const withCustomer = await api(url, 'PUT', { expectedVersion: draft.version, clienteId: customer, rememberClientAlias: false })
  const edited = await api(url, 'PUT', {
    expectedVersion: withCustomer.version, line: {
      lineId: draft.proposedSnapshot.lines[0].lineId, productId: product, unidades: 1, mode: 'UNITS', rememberAlias: false,
    },
  })
  const confirmation = await api(url + '/confirm', 'POST', {
    expectedVersion: edited.version, selecciones: [{ itemPedidoId: product, productoId: product, loteId: lot, cantidad: 1 }],
  }, { 'Idempotency-Key': randomUUID() })
  assert.equal(confirmation.pedido.estado, 'DESPACHADO')
  assert.equal(confirmation.pedido.clienteId, customer)
  const after = await db.query('SELECT cantidad FROM ale_bet."SaldoStock" WHERE id=$1', [balance])
  assert.equal(after.rows[0].cantidad, 1)
  console.log(JSON.stringify({ entorno: 'pruebas', etiqueta: label, login: true, catalogo: true, proveedorEsteban: true, coincidenciasAmino5L: amino5, pedido: confirmation.pedido.id, unidadesAntes: 2, unidadesDespues: 1 }))
} finally {
  try {
    if (fixturesCreated) {
      await db.query('UPDATE platform."PlatformUser" SET activo=false, estado=\'disabled\' WHERE id=$1 AND email=$2', [user, email])
      await db.query('UPDATE platform."Session" SET "revokedAt"=now() WHERE "platformUserId"=$1 AND "revokedAt" IS NULL', [user])
    }
  } finally {
    await db.end()
  }
}
