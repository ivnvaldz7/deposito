import { createServer } from 'node:http'
import { readFile, writeFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { google } from 'googleapis'

const [clientFile, outputFile] = process.argv.slice(2)
if (!clientFile || !outputFile) {
  throw new Error('Uso: node scripts/authorize-sheets-owner.mjs <oauth-desktop-client.json> <archivo-externo-de-token.json>')
}

const source = JSON.parse(await readFile(clientFile, 'utf8'))
const desktop = source.installed
if (!desktop?.client_id || !desktop?.client_secret) {
  throw new Error('Se requiere un cliente OAuth de tipo Desktop')
}

const state = randomBytes(24).toString('hex')
let finishAuthorization
const authorization = new Promise((resolve, reject) => {
  finishAuthorization = { resolve, reject }
})
const server = createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1')
  if (url.pathname !== '/callback' || url.searchParams.get('state') !== state) {
    response.writeHead(400).end('Solicitud de autorización inválida')
    return
  }
  const code = url.searchParams.get('code')
  response.writeHead(code ? 200 : 400, { 'Content-Type': 'text/plain; charset=utf-8' })
  response.end(code ? 'Autorización recibida. Podés cerrar esta pestaña.' : 'Google no autorizó el acceso.')
  if (code) finishAuthorization.resolve(code)
  else finishAuthorization.reject(new Error('La cuenta no autorizó el acceso'))
})

server.listen(0, '127.0.0.1')
await new Promise((resolve) => server.once('listening', resolve))
const port = server.address()?.port
if (!port) throw new Error('No se pudo abrir el puerto local de autorización')
const client = new google.auth.OAuth2(desktop.client_id, desktop.client_secret, `http://127.0.0.1:${port}/callback`)
const url = client.generateAuthUrl({
  access_type: 'offline',
  prompt: 'consent',
  scope: ['https://www.googleapis.com/auth/spreadsheets', 'https://www.googleapis.com/auth/userinfo.email'],
  state,
})
console.log('Abrí este enlace en el navegador de esta PC e ingresá con depalebet@gmail.com:')
console.log(url)

try {
  const timeout = setTimeout(() => finishAuthorization.reject(new Error('La autorización venció')), 10 * 60 * 1000)
  const code = await authorization.finally(() => clearTimeout(timeout))
  const { tokens } = await client.getToken(code)
  if (!tokens.refresh_token) throw new Error('Google no entregó acceso renovable; no se guardaron credenciales')
  client.setCredentials(tokens)
  const user = await google.oauth2({ version: 'v2', auth: client }).userinfo.get()
  if (user.data.email?.toLowerCase() !== 'depalebet@gmail.com') {
    throw new Error('La cuenta autorizada no es depalebet@gmail.com; no se guardaron credenciales')
  }
  await writeFile(outputFile, JSON.stringify({
    email: 'depalebet@gmail.com',
    clientId: desktop.client_id,
    clientSecret: desktop.client_secret,
    refreshToken: tokens.refresh_token,
  }), { flag: 'wx', mode: 0o600 })
  console.log('Autorización guardada fuera del repositorio.')
} finally {
  server.close()
}
