import http from 'node:http'
import path from 'node:path'
import { createReadStream } from 'node:fs'
import { watchFile } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { renderStagingIndex, STAGING_STYLESHEET, STAGING_STYLESHEET_PATH } from './client-shell.mjs'

const hosts = new Set(['127.0.0.1:3200', 'localhost:3200'])
const backendCookie = 'platform_refresh_token'
const browserCookie = 'pruebas_platform_refresh_token'
const contentTypes = { '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.html': 'text/html; charset=utf-8', '.woff2': 'font/woff2', '.json': 'application/json', '.ico': 'image/x-icon' }

function send(res, status, message) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(message)
}

function proxyApi(req, res) {
  const headers = { host: '127.0.0.1:3201' }
  for (const key of ['accept', 'authorization', 'content-type', 'content-length', 'idempotency-key', 'x-idempotency-key', 'if-match', 'last-event-id']) {
    if (req.headers[key]) headers[key] = req.headers[key]
  }
  const session = (req.headers.cookie ?? '').split(';').map(s => s.trim()).find(s => s.startsWith(browserCookie + '='))
  if (session) headers.cookie = backendCookie + session.slice(browserCookie.length)
  const upstream = http.request({ hostname: '127.0.0.1', port: 3201, path: req.url, method: req.method, headers }, reply => {
    const forwarded = { ...reply.headers, 'cache-control': 'no-store' }
    for (const key of ['access-control-allow-origin', 'access-control-allow-credentials', 'connection', 'transfer-encoding', 'set-cookie']) delete forwarded[key]
    const cookies = (reply.headers['set-cookie'] ?? []).filter(s => s.startsWith(backendCookie + '=')).map(s => browserCookie + s.slice(backendCookie.length))
    if (cookies.length) forwarded['set-cookie'] = cookies
    res.writeHead(reply.statusCode, forwarded)
    res.flushHeaders()
    reply.on('error', () => res.destroy())
    reply.pipe(res)
  })
  res.on('close', () => upstream.destroy())
  upstream.on('error', () => { if (!res.headersSent && !res.destroyed) send(res, 502, 'Servidor de pruebas desconectado.') })
  req.pipe(upstream)
}

export async function startGateway(directory) {
  const root = await realpath(directory)
  const html = renderStagingIndex(await readFile(path.join(root, 'index.html'), 'utf8'))
  const server = http.createServer(async (req, res) => {
    try {
      if (!hosts.has(req.headers.host) || (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host)) return send(res, 403, 'Origen no permitido.')
      if (!req.url?.startsWith('/') || req.url.startsWith('//')) return send(res, 400, 'Ruta inválida.')
      const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1:3200').pathname)
      if (pathname.includes('\\') || pathname.includes(':') || pathname.includes('\0') || pathname.split('/').some(p => p.startsWith('.'))) return send(res, 404, 'Ruta desconocida.')
      if (pathname.startsWith('/api/')) {
        if (/^\/api\/(?:deposito\/labels|auth\/(?:google|dev-login)|bootstrap)(?:\/|$)/i.test(pathname)) return send(res, 403, 'Integración desactivada en pruebas.')
        return proxyApi(req, res)
      }
      if (!['GET', 'HEAD'].includes(req.method)) return send(res, 405, 'Método no permitido.')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Content-Security-Policy', "connect-src 'self'; form-action 'self'; base-uri 'self'; object-src 'none'")
      if (pathname === STAGING_STYLESHEET_PATH) {
        res.writeHead(200, { 'Content-Type': 'text/css', 'Cache-Control': 'no-store' })
        return res.end(STAGING_STYLESHEET)
      }
      if (pathname === '/index.html' || (!path.extname(pathname) && !pathname.startsWith('/assets/'))) {
        res.writeHead(200, { 'Content-Type': contentTypes['.html'], 'Cache-Control': 'no-store' })
        return res.end(html)
      }
      const file = await realpath(path.join(root, pathname))
      if (!file.startsWith(root + path.sep) || !(await stat(file)).isFile()) return send(res, 404, 'Archivo desconocido.')
      res.setHeader('Content-Type', contentTypes[path.extname(file)] ?? 'application/octet-stream')
      res.setHeader('Cache-Control', pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-store')
      if (req.method === 'HEAD') return res.end()
      createReadStream(file).on('error', () => res.destroy()).pipe(res)
    } catch (error) {
      if (!res.headersSent) send(res, error.code === 'ENOENT' ? 404 : 400, 'Recurso no disponible.')
      else res.destroy()
    }
  })
  server.listen(3200, '127.0.0.1')
  return server
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await startGateway(process.argv[2])
  // El supervisor volverá a arrancar ambos procesos con la selección ya validada.
  watchFile('C:/AleBet/staging/config/active.json', { interval: 1500 }, (now, before) => {
    if (now.mtimeMs !== before.mtimeMs) process.exit(0)
  })
}
