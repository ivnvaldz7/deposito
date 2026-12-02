import { createHash } from 'node:crypto'
import { access, readFile, readdir } from 'node:fs/promises'
import path from 'node:path'

export const releases = 'C:/AleBet/staging/releases'
export const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')

export function publicPath(relative) {
  if (!relative.split('/').every((part) => /^[\w-][\w.-]*$/.test(part))) {
    throw new Error('Ruta de recurso inesperada: ' + relative)
  }
  return relative
}

export async function walk(base, prefix = '') {
  const files = []
  for (const entry of await readdir(path.join(base, prefix), { withFileTypes: true })) {
    const relative = publicPath(path.posix.join(prefix, entry.name))
    if (entry.isDirectory()) files.push(...await walk(base, relative))
    else if (entry.isFile()) files.push(relative)
    else throw new Error('Recurso no regular: ' + relative)
  }
  return files.sort()
}

export async function verify(clientDirectory, reportDirectory) {
  const report = JSON.parse(await readFile(path.join(reportDirectory, 'inventory.json'), 'utf8'))
  const files = await walk(clientDirectory)
  if (JSON.stringify(files) !== JSON.stringify(Object.keys(report.files).sort())) throw new Error('Inventario de archivos diferente')
  for (const relative of files) {
    if (digest(await readFile(path.join(clientDirectory, relative))) !== report.files[relative]) {
      throw new Error('Archivo de cliente diferente: ' + relative)
    }
  }
  for (const [name, hash] of Object.entries(report.metadata)) {
    if (digest(await readFile(path.join(reportDirectory, publicPath(name)))) !== hash) throw new Error('Metadatos diferentes: ' + name)
  }
  console.log('Cliente verificado. Archivos servibles: ' + files.length)
}

export async function requireMissing(target) {
  try { await access(target) } catch (error) { if (error.code === 'ENOENT') return; throw error }
  throw new Error('El destino ya existe: ' + target + '. Usar verify o un nombre nuevo.')
}

