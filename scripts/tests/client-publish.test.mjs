import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { assertImportMapPreserved, compareManifests, comparePublicInventories, normalizeAssetReferences, publishClient } from '../client-publish.mjs'

const live = {
  'index.html': { file: 'assets/index-old.js', css: ['assets/index-old.css'] },
  'src/modules/deposito/App.tsx': { file: 'assets/App-old.js' },
  'src/modules/deposito/pages/DashboardPage.tsx': { file: 'assets/DashboardPage-old.js' },
  'src/modules/deposito/pages/EstebanPage.tsx': { file: 'assets/EstebanPage-old.js' },
  'src/modules/ale-bet/pages/DashboardPage.tsx': { file: 'assets/DashboardPage-ale.js' },
}

test('acepta solo la ruta declarada y los enlaces del módulo', () => {
  const candidate = structuredClone(live)
  candidate['index.html'].file = 'assets/index-new.js'
  candidate['src/modules/deposito/App.tsx'].file = 'assets/App-new.js'
  candidate['src/modules/deposito/pages/EstebanPage.tsx'].file = 'assets/EstebanPage-new.js'
  const result = compareManifests(live, candidate, ['src/modules/deposito/pages/EstebanPage.tsx'])
  assert.deepEqual(result.blocked, [])
  assert.equal(result.changes.length, 3)
})

test('bloquea dashboard al publicar Proveedores', () => {
  const candidate = structuredClone(live)
  candidate['src/modules/deposito/pages/DashboardPage.tsx'].file = 'assets/DashboardPage-unexpected.js'
  const result = compareManifests(live, candidate, ['src/modules/deposito/pages/EstebanPage.tsx'])
  assert.deepEqual(result.blocked, ['src/modules/deposito/pages/DashboardPage.tsx'])
})

test('bloquea una paleta global distinta sin declaración explícita', () => {
  const candidate = structuredClone(live)
  candidate['index.html'].css = ['assets/index-new.css']
  const result = compareManifests(live, candidate, ['src/modules/deposito/pages/EstebanPage.tsx'])
  assert.deepEqual(result.blocked, ['estilos globales (index.css)'])
  assert.deepEqual(compareManifests(live, candidate, ['src/modules/deposito/pages/EstebanPage.tsx'], true).blocked, [])
})

test('bloquea una sección de otra aplicación', () => {
  const candidate = structuredClone(live)
  candidate['src/modules/ale-bet/pages/DashboardPage.tsx'].file = 'assets/DashboardPage-new.js'
  const result = compareManifests(live, candidate, ['src/modules/deposito/pages/DashboardPage.tsx'])
  assert.deepEqual(result.blocked, ['src/modules/ale-bet/pages/DashboardPage.tsx'])
})

test('distingue cambios de referencias de cambios de código compartido', () => {
  const oldEntry = 'import("./DashboardPage-ABC123xy.js");render("inicio")'
  const newEntry = 'import("./DashboardPage-ZYX987ab.js");render("inicio")'
  const changedShell = 'import("./DashboardPage-ZYX987ab.js");render("otro inicio")'
  assert.equal(normalizeAssetReferences(oldEntry), normalizeAssetReferences(newEntry))
  assert.notEqual(normalizeAssetReferences(oldEntry), normalizeAssetReferences(changedShell))
})

test('detecta recursos públicos nuevos, modificados y eliminados', () => {
  const previous = { 'sw.js': 'old', 'favicon.svg': 'same', 'brand/logo.svg': 'removed' }
  const candidate = { 'sw.js': 'new', 'favicon.svg': 'same', 'actualizar-app.html': 'added' }
  assert.deepEqual(comparePublicInventories(previous, candidate), [
    'actualizar-app.html', 'brand/logo.svg', 'sw.js',
  ])
})

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'client-publish-test-'))
  const liveDir = path.join(root, 'live')
  const candidateDir = path.join(root, 'candidate')
  const publicDir = path.join(root, 'public')
  for (const directory of [liveDir, candidateDir, publicDir]) {
    await mkdir(path.join(directory, '.vite'), { recursive: true })
  }
  const manifest = { 'index.html': { file: 'assets/index-ABC123xy.js' } }
  const html = '<script src="/assets/index-ABC123xy.js"></script>'
  const hash = (text) => createHash('sha256').update(text).digest('hex')
  for (const directory of [liveDir, candidateDir]) {
    await mkdir(path.join(directory, 'assets'), { recursive: true })
    await writeFile(path.join(directory, 'assets/index-ABC123xy.js'), 'app()')
    await writeFile(path.join(directory, 'index.html'), html)
    await writeFile(path.join(directory, '.vite/manifest.json'), JSON.stringify(manifest))
  }
  await writeFile(path.join(liveDir, 'sw.js'), 'old worker')
  await writeFile(path.join(liveDir, 'removed.txt'), 'old public')
  await writeFile(path.join(candidateDir, 'sw.js'), 'new worker')
  await writeFile(path.join(publicDir, 'sw.js'), 'new worker')
  const oldInventory = { 'sw.js': hash('old worker'), 'removed.txt': hash('old public') }
  await writeFile(path.join(liveDir, '.vite/public-files.json'), JSON.stringify(oldInventory))
  return { root, liveDir, candidateDir, publicDir, oldInventory }
}

test('rechaza cambios públicos fuera de alcance y los publica de forma integral', async () => {
  const paths = await fixture()
  try {
    await assert.rejects(publishClient(['--none'], paths), /recursos públicos/)
    await publishClient(['--all', '--apply'], paths)
    assert.equal(await readFile(path.join(paths.liveDir, 'sw.js'), 'utf8'), 'new worker')
    await assert.rejects(readFile(path.join(paths.liveDir, 'removed.txt')), /ENOENT/)
    const inventory = JSON.parse(await readFile(path.join(paths.liveDir, '.vite/public-files.json'), 'utf8'))
    assert.deepEqual(Object.keys(inventory), ['sw.js'])
  } finally {
    await rm(paths.root, { recursive: true, force: true })
  }
})

test('restaura recursos públicos e inventario si falla la activación', async () => {
  const paths = await fixture()
  try {
    await assert.rejects(publishClient(['--all', '--apply'], {
      ...paths,
      beforeActivate: (file) => { if (file === 'index.html') throw new Error('falla simulada') },
    }), /falla simulada/)
    assert.equal(await readFile(path.join(paths.liveDir, 'sw.js'), 'utf8'), 'old worker')
    assert.equal(await readFile(path.join(paths.liveDir, 'removed.txt'), 'utf8'), 'old public')
    assert.deepEqual(JSON.parse(await readFile(path.join(paths.liveDir, '.vite/public-files.json'), 'utf8')), paths.oldInventory)
  } finally {
    await rm(paths.root, { recursive: true, force: true })
  }
})

test('restaura HTML y recursos públicos si falla después de activar la página', async () => {
  const paths = await fixture()
  try {
    const originalHtml = await readFile(path.join(paths.liveDir, 'index.html'), 'utf8')
    await writeFile(path.join(paths.candidateDir, 'index.html'), '<script src="/assets/index-ABC123xy.js" data-version="new"></script>')
    await assert.rejects(publishClient(['--all', '--apply'], {
      ...paths,
      beforeActivate: (file) => { if (file === '.vite/manifest.json') throw new Error('falla tras HTML') },
    }), /falla tras HTML/)
    assert.equal(await readFile(path.join(paths.liveDir, 'index.html'), 'utf8'), originalHtml)
    assert.equal(await readFile(path.join(paths.liveDir, 'sw.js'), 'utf8'), 'old worker')
    assert.equal(await readFile(path.join(paths.liveDir, 'removed.txt'), 'utf8'), 'old public')
    assert.deepEqual(JSON.parse(await readFile(path.join(paths.liveDir, '.vite/public-files.json'), 'utf8')), paths.oldInventory)
  } finally {
    await rm(paths.root, { recursive: true, force: true })
  }
})

test('bloquea quitar overrides productivos incluso con una compilación integral', () => {
  const previous = '<script type="importmap">{"imports":{"/old.js":"/production.js"}}</script>'
  assert.throws(() => assertImportMapPreserved(previous, '<html></html>'), /elimina overrides/)
  assert.doesNotThrow(() => assertImportMapPreserved(previous, '<script type="importmap">{"imports":{"/new.js":"/preserved.js"}}</script>'))
  assert.doesNotThrow(() => assertImportMapPreserved('<html></html>', '<html></html>'))
})
