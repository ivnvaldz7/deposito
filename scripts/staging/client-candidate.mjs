import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { digest, publicPath, releases, requireMissing, verify, walk } from './client-assets.mjs'

const [build, name, baseName, ...allowed] = process.argv.slice(2)
if (!build || ![name, baseName].every(id => typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) || !allowed.length) {
  throw new Error('Uso: node scripts/staging/client-candidate.mjs <dist candidato> <nombre nuevo> <base> <rutas fuente permitidas...>')
}
const base = path.join(releases, baseName)
const release = path.join(releases, name)
const baseClient = path.join(base, 'client')
const evidence = path.join(base, 'client-evidence')
const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'))
await verify(baseClient, evidence)
await requireMissing(path.join(release, 'client'))
await requireMissing(path.join(release, 'client-evidence'))
const before = await readJson(path.join(evidence, 'manifest.json'))
const after = await readJson(path.join(build, '.vite', 'manifest.json'))
const publicFiles = await readJson(path.join(evidence, 'public-files.json'))
if (Object.keys(before).length !== Object.keys(after).length) throw new Error('Cambió la cantidad de módulos de la aplicación')
if (!allowed.every(key => key.startsWith('src/modules/') && before[key] && after[key])) throw new Error('Pantalla autorizada ausente')

// Match Vite's private entries first. Two unrelated chunks can both be named "queries".
const normalizeHash = (text) => text.replace(/-[\w-]{8}(?=\.(?:js|css)\b)/g, '-<hash>')
const oldKeys = new Set(Object.keys(before))
const newToOldKeys = new Map()
for (const [key, mod] of Object.entries(after)) {
  let matches = [...oldKeys].filter(old => key.startsWith('_') ? normalizeHash(old) === normalizeHash(key) : old === key)
  if (matches.length > 1) {
    const value = normalizeHash(await readFile(path.join(build, publicPath(mod.file)), 'utf8'))
    const sameContent = []
    for (const k of matches) {
      if (normalizeHash(await readFile(path.join(baseClient, publicPath(before[k].file)), 'utf8')) === value) sameContent.push(k)
    }
    matches = sameContent
  }
  if (matches.length !== 1) throw new Error('Sin correspondencia única: ' + key)
  newToOldKeys.set(key, matches[0])
  oldKeys.delete(matches[0])
}
const newToOldFiles = new Map()
for (const [key, oldKey] of newToOldKeys) {
  const previous = before[oldKey]
  const next = after[key]
  publicPath(previous.file)
  publicPath(next.file)
  if (normalizeHash(next.file) !== normalizeHash(previous.file)) throw new Error('Recurso inesperado: ' + next.file)
  newToOldFiles.set(next.file, previous.file)
  const remapped = { ...next, file: previous.file }
  for (const property of ['imports', 'dynamicImports']) {
    if (next[property]) remapped[property] = next[property].map(k => newToOldKeys.get(k))
  }
  if (!isDeepStrictEqual(previous, remapped)) throw new Error('Cambio en el manifiesto, recursos o dependencias de ' + key)
}
const replacements = [...newToOldFiles].filter(([now, prior]) => now !== prior).map(([now, prior]) => [path.basename(now), path.basename(prior)])
const changes = []
const hashes = {}
const candidates = new Set(['index.html', ...Object.keys(publicFiles)])
for (const mod of Object.values(after)) for (const file of [mod.file, ...mod.assets ?? [], ...mod.css ?? []]) candidates.add(publicPath(file))
for (const file of [...candidates].sort()) {
  const bytes = await readFile(path.join(build, publicPath(file)))
  hashes[file] = digest(bytes)
  const oldFile = newToOldFiles.get(file) ?? file
  const original = await readFile(path.join(baseClient, oldFile))
  if (bytes.equals(original)) continue
  const moduleKey = Object.keys(after).find(key => after[key].file === file)
  if (moduleKey && allowed.includes(moduleKey)) {
    changes.push(moduleKey)
    continue
  }
  if (file !== 'index.html' && !moduleKey) throw new Error('Cambió el recurso público/estilo: ' + file)
  let normalized = bytes.toString('utf8')
  for (const [now, prior] of replacements) normalized = normalized.replaceAll(now, prior)
  if (!Buffer.from(normalized).equals(original)) throw new Error('Cambió código fuera del alcance: ' + oldFile)
}
if (!changes.length) throw new Error('Candidata sin cambios en las pantallas previstas')
// Reject unaccounted public files even though they would not be copied into the staging webroot.
for (const entry of await readdir(build, { withFileTypes: true })) {
  if (entry.name === '.vite') continue
  publicPath(entry.name)
  const contents = entry.isDirectory() ? (await walk(path.join(build, entry.name))).map(f => entry.name + '/' + f) : [entry.name]
  for (const f of contents) if (!candidates.has(f)) throw new Error('Archivo fuera del inventario: ' + f)
}
await mkdir(release, { recursive: true })
const temporary = path.join(release, 'client-capture-' + randomUUID())
const filesDirectory = path.join(temporary, 'files')
const reportDirectory = path.join(temporary, 'evidence')
await mkdir(filesDirectory, { recursive: true })
await mkdir(reportDirectory)
for (const file of candidates) {
  const destination = path.join(filesDirectory, file)
  await mkdir(path.dirname(destination), { recursive: true })
  await copyFile(path.join(build, file), destination)
}
await copyFile(path.join(evidence, 'public-files.json'), path.join(reportDirectory, 'public-files.json'))
await copyFile(path.join(build, '.vite', 'manifest.json'), path.join(reportDirectory, 'manifest.json'))
const metadata = {}
for (const file of ['public-files.json', 'manifest.json']) metadata[file] = digest(await readFile(path.join(reportDirectory, file)))
const report = { created: new Date().toISOString(), base: baseName, changedSources: changes, files: hashes, metadata }
await writeFile(path.join(reportDirectory, 'inventory.json'), JSON.stringify(report, null, 2))
await verify(filesDirectory, reportDirectory)
await rename(reportDirectory, path.join(release, 'client-evidence'))
await rename(filesDirectory, path.join(release, 'client'))
console.log('Cambios de cliente comprobados: ' + changes.join(', '))
