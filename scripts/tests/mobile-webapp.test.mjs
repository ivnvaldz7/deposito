import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

test('el manifiesto cubre ambas aplicaciones y contiene íconos instalables', async () => {
  const root = new URL('../../apps/platform/client/', import.meta.url)
  const html = await readFile(new URL('index.html', root), 'utf8')
  const manifest = JSON.parse(await readFile(new URL('public/manifest.webmanifest', root), 'utf8'))
  assert.match(html, /rel="manifest"\s+href="\/manifest\.webmanifest"/)
  assert.equal(manifest.display, 'standalone')
  assert.equal(manifest.scope, '/')
  assert.equal(manifest.start_url, '/')
  for (const route of ['/deposito/ingresos', '/ale-bet/productos']) assert.ok(route.startsWith(manifest.scope))
  for (const size of [192, 512]) {
    const icon = manifest.icons.find((entry) => entry.sizes === `${size}x${size}` && entry.type === 'image/png')
    assert.ok(icon)
    const bytes = await readFile(new URL(`public${icon.src}`, root))
    assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
    assert.equal(bytes.readUInt32BE(16), size)
    assert.equal(bytes.readUInt32BE(20), size)
  }
})
