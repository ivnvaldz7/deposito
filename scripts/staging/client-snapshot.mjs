import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { digest, publicPath, releases, requireMissing, verify } from './client-assets.mjs'

const source = fileURLToPath(new URL('../../apps/platform/client/dist/', import.meta.url))
const production = 'http://127.0.0.1:3000'
const [command, release = 'baseline'] = process.argv.slice(2)
if (!['capture', 'verify'].includes(command) || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(release)) {
  throw new Error('Uso: node scripts/staging/client-snapshot.mjs capture|verify <release>')
}
const directory = path.join(releases, release)
const client = path.join(directory, 'client')
const evidence = path.join(directory, 'client-evidence')

async function capture() {
  await requireMissing(client)
  await requireMissing(evidence)
  await mkdir(directory, { recursive: true })
  const temporary = path.join(directory, 'client-capture-' + randomUUID())
  const filesDirectory = path.join(temporary, 'files')
  const reportDirectory = path.join(temporary, 'evidence')
  await mkdir(filesDirectory, { recursive: true })
  await mkdir(reportDirectory)
  const metadata = {}
  const parsed = {}
  for (const name of ['manifest.json', 'public-files.json']) {
    const bytes = await readFile(path.join(source, '.vite', name))
    await writeFile(path.join(reportDirectory, name), bytes)
    parsed[name] = JSON.parse(bytes)
    metadata[name] = digest(bytes)
  }
  const manifest = parsed['manifest.json']
  const publicFiles = parsed['public-files.json']
  const active = new Set(['index.html', ...Object.keys(publicFiles)])
  for (const entry of Object.values(manifest)) {
    for (const relative of [entry.file, ...entry.css ?? [], ...entry.assets ?? []]) active.add(publicPath(relative))
  }
  const hashes = {}
  const captureHTTP = async (relative) => {
    const response = await fetch(new URL('/' + relative, production), { redirect: 'error', signal: AbortSignal.timeout(10000) })
    if (!response.ok) throw new Error('HTTP ' + response.status + ' para ' + relative)
    return digest(Buffer.from(await response.arrayBuffer()))
  }
  for (const relative of [...active].sort()) {
    const filename = path.join(source, publicPath(relative))
    if (!(await lstat(filename)).isFile()) throw new Error('Archivo no regular: ' + relative)
    const bytes = await readFile(filename)
    const hash = digest(bytes)
    if (publicFiles[relative] && publicFiles[relative] !== hash) throw new Error('Recurso pÃºblico alterado: ' + relative)
    if (await captureHTTP(relative) !== hash) throw new Error('El servidor entrega contenido diferente: ' + relative)
    const destination = path.join(filesDirectory, relative)
    await mkdir(path.dirname(destination), { recursive: true })
    await writeFile(destination, bytes, { flag: 'wx' })
    hashes[relative] = hash
  }
  for (const [name, hash] of Object.entries(metadata)) {
    if (digest(await readFile(path.join(source, '.vite', name))) !== hash) throw new Error('La versiÃ³n activa cambiÃ³ durante la captura')
  }
  if (await captureHTTP('index.html') !== hashes['index.html']) throw new Error('CambiÃ³ el HTML activo')
  const report = { created: new Date().toISOString(), source: production, files: hashes, metadata }
  await writeFile(path.join(reportDirectory, 'inventory.json'), JSON.stringify(report, null, 2))
  await verify(filesDirectory, reportDirectory)
  await rename(reportDirectory, evidence)
  await rename(filesDirectory, client)
}

if (command === 'verify') await verify(client, evidence)
else await capture()
