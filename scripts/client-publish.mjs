import { copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const defaultCandidateDir = path.join(repoRoot, '.tmp', 'client-release-candidate')
const defaultLiveDir = path.join(repoRoot, 'apps', 'platform', 'client', 'dist')
const defaultPublicDir = path.join(repoRoot, 'apps', 'platform', 'client', 'public')
const publicInventoryName = 'public-files.json'

function equal(left, right) {
  return JSON.stringify(left) === JSON.stringify(right)
}

export function compareManifests(live, candidate, allowedKeys, allowSharedStyles = false) {
  const changes = [...new Set([...Object.keys(live), ...Object.keys(candidate)])]
    .filter((key) => !equal(live[key], candidate[key]))
    .sort()
  const allowed = new Set(allowedKeys)
  const bridgeKeys = new Set(['index.html'])
  for (const key of allowedKeys) {
    const module = key.match(/^src\/modules\/([^/]+)\//)?.[1]
    if (module) bridgeKeys.add(`src/modules/${module}/App.tsx`)
  }
  const blocked = changes.filter((key) => !allowed.has(key) && !bridgeKeys.has(key))
  const oldCss = live['index.html']?.css ?? []
  const newCss = candidate['index.html']?.css ?? []
  if (!allowSharedStyles && !equal(oldCss, newCss)) {
    blocked.push('estilos globales (index.css)')
  }
  return { changes, blocked: [...new Set(blocked)].sort(), bridgeKeys: [...bridgeKeys], oldCss, newCss }
}

export function normalizeAssetReferences(code) {
  return code.replace(/([\w.-]+)-[A-Za-z0-9_-]{8}\.(js|css)/g, '$1-<hash>.$2')
}

// Even a full build must preserve active deployment overrides until their
// functionality has been reconciled into sources and explicitly retired.
export function assertImportMapPreserved(previousHtml, candidateHtml) {
  function mappings(html) {
    const entries = []
    for (const match of html.matchAll(/<script\b[^>]*\btype\s*=\s*["']importmap["'][^>]*>([\s\S]*?)<\/script>/gi)) {
      const value = JSON.parse(match[1])
      if (!value || typeof value !== 'object') throw new Error('Import map inválido')
      entries.push(...Object.entries(value.imports ?? {}))
      for (const imports of Object.values(value.scopes ?? {})) entries.push(...Object.entries(imports))
    }
    return entries
  }
  if (mappings(candidateHtml).length < mappings(previousHtml).length) {
    throw new Error('La candidata elimina overrides productivos del import map. Reconciliar y preservar esas funciones antes de publicar.')
  }
}

export function comparePublicInventories(previous, candidate) {
  return [...new Set([...Object.keys(previous), ...Object.keys(candidate)])]
    .filter((file) => previous[file] !== candidate[file])
    .sort()
}

function parseArgs(args) {
  const options = { apply: false, all: false, none: false, sharedStyles: false, allowed: [] }
  for (let i = 0; i < args.length; i += 1) {
    const argument = args[i]
    if (argument === '--apply') options.apply = true
    else if (argument === '--all') options.all = true
    else if (argument === '--none') options.none = true
    else if (argument === '--allow-shared-styles') options.sharedStyles = true
    else if (argument === '--allow' && args[i + 1]) options.allowed.push(args[++i])
    else throw new Error(`Argumento no reconocido: ${argument}`)
  }
  if (Number(options.all) + Number(options.none) + Number(options.allowed.length > 0) !== 1) {
    throw new Error('Elegir exactamente uno: --none, una o más rutas --allow, o --all.')
  }
  if (options.none && options.apply) throw new Error('--none solo verifica; no publica.')
  return options
}

async function loadManifest(directory, optional = false) {
  try {
    const raw = await readFile(path.join(directory, '.vite', 'manifest.json'), 'utf8')
    return JSON.parse(raw)
  } catch (error) {
    if (optional && error.code === 'ENOENT') return null
    throw error
  }
}

function referencedFiles(manifest) {
  const files = new Set()
  for (const item of Object.values(manifest)) {
    if (item.file) files.add(item.file)
    for (const file of item.css ?? []) files.add(file)
    for (const file of item.assets ?? []) files.add(file)
  }
  return files
}

async function digest(file) {
  return createHash('sha256').update(await readFile(file)).digest('hex')
}

async function listFiles(directory, prefix = '') {
  const files = []
  for (const item of await readdir(directory, { withFileTypes: true })) {
    const relative = path.posix.join(prefix, item.name)
    if (item.isDirectory()) files.push(...await listFiles(path.join(directory, item.name), relative))
    else if (item.isFile()) files.push(relative)
  }
  return files.sort()
}

async function candidatePublicInventory(publicDir, candidateDir) {
  const inventory = {}
  for (const file of await listFiles(publicDir)) {
    const sourceHash = await digest(path.join(publicDir, file))
    if (sourceHash !== await digest(path.join(candidateDir, file))) {
      throw new Error(`Vite no copió correctamente el recurso público: ${file}`)
    }
    inventory[file] = sourceHash
  }
  return inventory
}

async function loadPublicInventory(liveDir, optional = false) {
  try {
    return JSON.parse(await readFile(path.join(liveDir, '.vite', publicInventoryName), 'utf8'))
  } catch (error) {
    if (optional && error.code === 'ENOENT') return null
    throw error
  }
}

export async function publishClient(args, { candidateDir, liveDir, publicDir, beforeActivate } = {
  candidateDir: defaultCandidateDir,
  liveDir: defaultLiveDir,
  publicDir: defaultPublicDir,
}) {
  const options = parseArgs(args)
  const [previous, candidate] = await Promise.all([
    loadManifest(liveDir, true),
    loadManifest(candidateDir),
  ])
  if (!previous && !options.all) {
    throw new Error('Falta el manifiesto de la versión activa; solo se permite una publicación integral explícita.')
  }
  const [oldPublic, newPublic] = await Promise.all([
    loadPublicInventory(liveDir, true),
    candidatePublicInventory(publicDir, candidateDir),
  ])
  if (previous && !oldPublic && !options.all) {
    throw new Error('Falta el inventario de recursos públicos de la versión activa; solo se permite una publicación integral explícita.')
  }
  const publicChanges = comparePublicInventories(oldPublic ?? {}, newPublic)
  if (oldPublic) {
    for (const [file, hash] of Object.entries(oldPublic)) {
      if (await digest(path.join(liveDir, file)) !== hash) {
        throw new Error(`Recurso público activo modificado fuera del publicador: ${file}`)
      }
    }
  }
  if (previous) assertImportMapPreserved(await readFile(path.join(liveDir, 'index.html'), 'utf8'), await readFile(path.join(candidateDir, 'index.html'), 'utf8'))
  const live = previous ?? {}
  const comparison = compareManifests(live, candidate, options.allowed, options.sharedStyles)
  if (previous && !options.all) {
    const oldHtml = await readFile(path.join(liveDir, 'index.html'), 'utf8')
    const newHtml = await readFile(path.join(candidateDir, 'index.html'), 'utf8')
    if (normalizeAssetReferences(oldHtml) !== normalizeAssetReferences(newHtml)) {
      comparison.blocked.push('HTML compartido modificado')
    }
  }
  if (options.none && comparison.changes.length > 0) {
    comparison.blocked.push('el cliente difiere de la versión activa')
  }
  if (publicChanges.length && !options.all) {
    comparison.blocked.push(`recursos públicos: ${publicChanges.join(', ')}`)
  }
  if (!options.all) {
    for (const key of comparison.changes.filter((item) => comparison.bridgeKeys.includes(item))) {
      const oldFile = live[key]?.file
      const newFile = candidate[key]?.file
      if (!oldFile || !newFile) {
        comparison.blocked.push(`entrada compartida nueva o eliminada: ${key}`)
        continue
      }
      const oldCode = await readFile(path.join(liveDir, oldFile), 'utf8')
      const newCode = await readFile(path.join(candidateDir, newFile), 'utf8')
      if (normalizeAssetReferences(oldCode) !== normalizeAssetReferences(newCode)) {
        comparison.blocked.push(`código compartido modificado: ${key}`)
      }
    }
  }
  const liveFiles = referencedFiles(live)
  const candidateFiles = referencedFiles(candidate)
  const integrityErrors = []
  for (const file of candidateFiles) {
    const source = path.join(candidateDir, file)
    await stat(source)
    if (liveFiles.has(file) && await digest(source) !== await digest(path.join(liveDir, file))) {
      integrityErrors.push(`mismo nombre con contenido distinto: ${file}`)
    }
  }
  if (integrityErrors.length) throw new Error(integrityErrors.join(', '))
  console.log(`Artefactos modificados: ${comparison.changes.length ? comparison.changes.join(', ') : 'ninguno'}`)
  console.log(`Recursos públicos modificados: ${publicChanges.length ? publicChanges.join(', ') : 'ninguno'}`)
  if (comparison.blocked.length && !options.all) {
    throw new Error(`Publicación detenida por cambios fuera del alcance: ${comparison.blocked.join(', ')}`)
  }
  if (previous && oldPublic && comparison.changes.length === 0 && publicChanges.length === 0 &&
      await digest(path.join(candidateDir, 'index.html')) === await digest(path.join(liveDir, 'index.html'))) {
    console.log('La candidata coincide con la versión activa; no hay nada que publicar.')
    return
  }
  if (!options.apply) {
    console.log('Inspección completada. No se modificó el cliente servido.')
    return
  }
  await mkdir(liveDir, { recursive: true })
  for (const file of candidateFiles) {
    const destination = path.join(liveDir, file)
    try {
      await stat(destination)
      if (await digest(path.join(candidateDir, file)) !== await digest(destination)) {
        throw new Error(`Recurso versionado existente con contenido distinto: ${file}`)
      }
      continue
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    await mkdir(path.dirname(destination), { recursive: true })
    const staged = `${destination}.next-${randomUUID()}`
    try {
      await copyFile(path.join(candidateDir, file), staged)
      if (await digest(staged) !== await digest(path.join(candidateDir, file))) {
        throw new Error(`Falló la copia del recurso versionado: ${file}`)
      }
      await rename(staged, destination)
    } finally {
      await rm(staged, { force: true })
    }
  }
  const releaseId = randomUUID()
  const stageDir = path.join(liveDir, '.vite', `stage-${releaseId}`)
  const backupDir = path.join(liveDir, '.vite', `backup-${releaseId}`)
  const mutable = [
    ...publicChanges.map((file) => ({ file, remove: !(file in newPublic) })),
    { file: 'index.html', remove: false },
    { file: '.vite/manifest.json', remove: false },
    { file: `.vite/${publicInventoryName}`, remove: false },
  ]
  const backedUp = new Set()
  for (const item of mutable) {
    const destination = path.join(liveDir, item.file)
    const backup = path.join(backupDir, item.file)
    try {
      await stat(destination)
      await mkdir(path.dirname(backup), { recursive: true })
      await copyFile(destination, backup)
      backedUp.add(item.file)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    if (item.remove) continue
    const staged = path.join(stageDir, item.file)
    await mkdir(path.dirname(staged), { recursive: true })
    if (item.file === `.vite/${publicInventoryName}`) {
      await writeFile(staged, JSON.stringify(newPublic, null, 2))
    } else {
      await copyFile(path.join(candidateDir, item.file), staged)
    }
  }
  const activated = []
  try {
    for (const item of mutable) {
      if (beforeActivate) await beforeActivate(item.file)
      const destination = path.join(liveDir, item.file)
      await mkdir(path.dirname(destination), { recursive: true })
      if (item.remove) await rm(destination)
      else await rename(path.join(stageDir, item.file), destination)
      activated.push(item.file)
    }
  } catch (error) {
    const rollbackErrors = []
    for (const file of activated.reverse()) {
      try {
        const destination = path.join(liveDir, file)
        if (backedUp.has(file)) await copyFile(path.join(backupDir, file), destination)
        else await rm(destination, { force: true })
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError)
      }
    }
    if (rollbackErrors.length) {
      throw new AggregateError([error, ...rollbackErrors], `Falló la publicación y el rollback; revisar ${backupDir}.`)
    }
    throw error
  }
  console.log(`Cliente publicado. Se conservaron los recursos versionados y un respaldo en ${backupDir}.`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  publishClient(process.argv.slice(2)).catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
