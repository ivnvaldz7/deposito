import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFile, writeFile, rename } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { verify, releases } from './client-assets.mjs'

const [client, server] = process.argv.slice(2)
if (![client, server].every(id => typeof id === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(id))) throw Error('Indicar la versión de cliente y la de servidor de PRUEBAS.')
const folder = path.join(releases, client)
await verify(path.join(folder, 'client'), path.join(folder, 'client-evidence'))
execFileSync(process.execPath, [fileURLToPath(new URL('./runtime.mjs', import.meta.url)), 'verify', path.join(releases, server)], { stdio: 'inherit' })
const active = path.resolve(releases, '../config/active.json')
const previous = JSON.parse(await readFile(active, 'utf8'))
if (previous.client !== client || previous.server !== server) {
  const temp = active + '.' + randomUUID()
  await writeFile(temp, JSON.stringify({ client, server }), { flag: 'wx' })
  await rename(temp, active)
}
console.log('Selección de PRUEBAS:', client, server)
