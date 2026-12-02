import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { createRequire, isBuiltin } from 'node:module'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const staging = 'C:\\AleBet\\staging'
const configDir = path.join(staging, 'config')
const backend = 'apps/platform/server'
const snapshotFile = '.backend-sha256.json'
const slash = value => value.replaceAll(path.sep, '/')
const digest = data => createHash('sha256').update(data).digest('hex')
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
const inside = (root, file) => {
  const relative = path.relative(root, file)
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)
}

function validateRelease(release) {
  const parent = path.join(staging, 'releases')
  if (path.dirname(release).toLowerCase() !== parent.toLowerCase()) {
    throw Error('Se requiere una versión dentro de C:\\AleBet\\staging\\releases.')
  }
  for (const name of [staging, parent, release]) {
    if (fs.existsSync(name) && fs.realpathSync(name).toLowerCase() !== name.toLowerCase()) {
      throw Error('Se encontró una redirección fuera de la carpeta de pruebas.')
    }
  }
}

function capture(release) {
  const inventory = {}
  function copy(from, to, packageFiles = false) {
    const info = fs.lstatSync(from)
    if (info.isSymbolicLink()) throw Error('Dependencia redirigida: ' + from)
    if (info.isDirectory()) {
      fs.mkdirSync(to, { recursive: true })
      for (const name of fs.readdirSync(from)) {
        if (packageFiles && (name === 'node_modules' || name === '.git' || /^\.env(?:\.|$)/.test(name))) continue
        copy(path.join(from, name), path.join(to, name), packageFiles)
      }
    } else if (info.isFile()) {
      fs.mkdirSync(path.dirname(to), { recursive: true })
      const data = fs.readFileSync(from)
      fs.writeFileSync(to, data, { flag: 'wx' })
      inventory[slash(path.relative(release, to))] = digest(data)
    } else throw Error('Archivo no copiable: ' + from)
  }
  const packages = new Set()
  const workspaces = [
    { name: '@platform/db', dir: 'packages/db', deps: ['@prisma/adapter-pg', '@prisma/client-runtime-utils'] },
    { name: '@platform/core', dir: 'packages/platform-core', deps: ['@platform/db', 'jsonwebtoken', 'bcryptjs'] },
  ]
  function mapPackage(source) {
    const space = workspaces.find(w => inside(path.join(repo, w.dir), source))
    return space ? path.join(release, 'node_modules', space.name, path.relative(path.join(repo, space.dir), source))
      : path.join(release, path.relative(repo, source))
  }
  function copyDependency(name, parent, optional) {
    const lookup = createRequire(path.join(parent, 'package.json')).resolve.paths(name + '/package.json')
    const found = lookup?.map(dir => path.join(dir, name)).find(dir => inside(repo, dir) && fs.existsSync(path.join(dir, 'package.json')))
    if (!found && (optional || isBuiltin(name))) return
    if (!found) throw Error('Falta la dependencia instalada ' + name)
    const source = fs.realpathSync(found)
    if (!inside(repo, source)) throw Error('Dependencia fuera del proyecto: ' + name)
    if (packages.has(source)) return
    packages.add(source)
    const dest = mapPackage(source)
    const space = workspaces.find(w => w.name === name)
    const manifest = readJson(path.join(source, 'package.json'))
    if (space) {
      copy(path.join(source, 'package.json'), path.join(dest, 'package.json'))
      copy(path.join(source, 'dist'), path.join(dest, 'dist'))
      for (const dep of space.deps) copyDependency(dep, source, false)
    } else {
      copy(source, dest, true)
      for (const dep of Object.keys(manifest.dependencies ?? {})) {
        copyDependency(dep, source, Object.hasOwn(manifest.optionalDependencies ?? {}, dep))
      }
      for (const dep of Object.keys(manifest.optionalDependencies ?? {})) copyDependency(dep, source, true)
      for (const dep of Object.keys(manifest.peerDependencies ?? {})) {
        copyDependency(dep, source, manifest.peerDependenciesMeta?.[dep]?.optional === true)
      }
    }
  }
  const server = path.join(repo, backend)
  copy(path.join(server, 'dist'), path.join(release, backend, 'dist'))
  copy(path.join(server, 'package.json'), path.join(release, backend, 'package.json'))
  for (const dep of Object.keys(readJson(path.join(server, 'package.json')).dependencies)) copyDependency(dep, server, false)
  fs.writeFileSync(path.join(release, snapshotFile), JSON.stringify(inventory, null, 2), { flag: 'wx' })
  console.log('Dependencias copiadas:', packages.size)
  verify(release)
}

function snapshot(release) {
  // El servidor solo puede iniciarse después de instalar el inventario verificado.
  const entries = [backend, 'node_modules', snapshotFile]
  for (const name of entries) {
    if (fs.existsSync(path.join(release, name))) throw Error('El snapshot requiere un destino de backend nuevo.')
  }
  fs.mkdirSync(release, { recursive: true })
  const temporary = fs.mkdtempSync(path.join(path.dirname(release), '.backend-capture-'))
  capture(temporary)
  fs.mkdirSync(path.join(release, path.dirname(backend)), { recursive: true })
  for (const name of entries) fs.renameSync(path.join(temporary, name), path.join(release, name))
  fs.rmdirSync(path.join(temporary, 'apps', 'platform'))
  fs.rmdirSync(path.join(temporary, 'apps'))
  fs.rmdirSync(temporary)
}

function verify(release) {
  const inventory = readJson(path.join(release, snapshotFile))
  for (const [file, hash] of Object.entries(inventory)) {
    const target = path.resolve(release, file)
    if (!inside(release, target) || digest(fs.readFileSync(target)) !== hash) throw Error('Diferencia en ' + file)
  }
  console.log('Archivos verificados en el backend de pruebas:', Object.keys(inventory).length)
}

function loadKeys() {
  const file = path.join(configDir, 'runtime.json')
  if (!fs.existsSync(file)) {
    const keys = { jwtSecret: randomBytes(48).toString('base64url'), refreshTokenSecret: randomBytes(48).toString('base64url') }
    fs.writeFileSync(file, JSON.stringify(keys), { mode: 0o600, flag: 'wx' })
  }
  const keys = readJson(file)
  if (![keys.jwtSecret, keys.refreshTokenSecret].every(x => typeof x === 'string' && x.length >= 32)
      || keys.jwtSecret === keys.refreshTokenSecret) throw Error('Claves de sesión de pruebas inválidas.')
  return keys
}

function serve(release) {
  if (!fs.existsSync(path.join(release, snapshotFile))) throw Error('Falta el snapshot de backend.')
  const db = parseEnv(fs.readFileSync(path.join(configDir, 'db.env'), 'utf8').replace(/^\uFEFF/, ''))
  const connection = URL.canParse(db.PLATFORM_DATABASE_URL) ? new URL(db.PLATFORM_DATABASE_URL) : null
  if (db.DATABASE_URL !== db.PLATFORM_DATABASE_URL || !connection || connection.protocol !== 'postgresql:'
    || connection.hostname !== '127.0.0.1' || connection.port !== '5445' || connection.pathname !== '/platform_staging'
    || connection.username !== 'platform_staging_app' || !connection.password || connection.search || connection.hash) {
    throw Error('Se requiere la base y usuario exclusivos del PostgreSQL de pruebas.')
  }
  const keys = loadKeys()
  // Evita que dotenv, Google, Prisma o la impresora hereden la configuración operativa.
  const keep = new Set(['SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP'])
  for (const name of Object.keys(process.env)) if (!keep.has(name.toUpperCase())) delete process.env[name]
  Object.assign(process.env, {
    PLATFORM_DATABASE_URL: db.PLATFORM_DATABASE_URL, DATABASE_URL: db.DATABASE_URL,
    PLATFORM_JWT_SECRET: keys.jwtSecret, REFRESH_TOKEN_SECRET: keys.refreshTokenSecret,
    HOST: '127.0.0.1', PORT: '3201', FRONTEND_URL: 'http://127.0.0.1:3200', NODE_ENV: 'production',
    GOOGLE_SHEETS_ENABLED: 'false', DOTENV_CONFIG_PATH: 'NUL',
    BROTHER_CUARENTENA_TEMPLATE_PATH: path.join(release, '.impresion-deshabilitada', 'plantilla.lbx'),
    BROTHER_CUARENTENA_COMPACT_TEMPLATE_PATH: path.join(release, '.impresion-deshabilitada', 'compacta.lbx'),
    BROTHER_CUARENTENA_PRINTER: 'STAGING-DESHABILITADA',
  })
  process.chdir(release)
  const entry = path.join(release, backend, 'dist', 'index.js')
  createRequire(entry)(entry)
}

const [action, target] = process.argv.slice(2)
if (!target || !['snapshot', 'verify', 'serve'].includes(action)) throw Error('Uso: runtime.mjs snapshot|verify|serve <release>')
const release = path.resolve(target)
validateRelease(release)
if (action === 'snapshot') snapshot(release)
if (action === 'verify') verify(release)
if (action === 'serve') serve(release)
