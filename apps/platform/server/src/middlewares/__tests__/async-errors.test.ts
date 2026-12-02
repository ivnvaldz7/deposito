import express, { Router } from 'express'
import request from 'supertest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { wrapRouterAsyncErrors } from '../async-errors'
import { classifyHttpError, httpErrorHandler } from '../http-error-handler'

function createFailureApp(error: unknown) {
  const child = Router()
  child.get('/fail', async () => { throw error })
  child.get('/ok', async (_req, res) => { res.json({ ok: true }) })

  const root = Router()
  root.use('/nested', child)

  const app = express()
  app.use('/api', wrapRouterAsyncErrors(root))
  app.use(httpErrorHandler)
  return app
}

describe('global async HTTP error boundary', () => {
  afterEach(() => vi.restoreAllMocks())

  it.each([
    ['P2002', 409, 'Ya existe un registro con esos datos'],
    ['P2003', 409, 'La operación entra en conflicto con datos relacionados'],
    ['P2025', 404, 'Registro no encontrado'],
    ['P2034', 409, 'Conflicto de concurrencia; vuelva a intentar'],
    ['P1001', 503, 'Servicio temporalmente no disponible'],
  ])('maps Prisma %s without leaking its internal message', async (code, statusCode, publicMessage) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const error = Object.assign(new Error('consulta y credenciales sensibles'), { code })
    const app = createFailureApp(error)

    const response = await request(app).get('/api/nested/fail').expect(statusCode)

    expect(response.body).toMatchObject({ error: publicMessage, requestId: expect.any(String) })
    expect(JSON.stringify(response.body)).not.toContain('sensibles')
  })

  it('returns a sanitized 500 and keeps serving requests after an async rejection', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const app = createFailureApp(new Error('password=never-expose-this'))

    const failed = await request(app).get('/api/nested/fail').expect(500)
    expect(failed.body).toMatchObject({ error: 'Error interno del servidor', requestId: expect.any(String) })
    expect(JSON.stringify(failed.body)).not.toContain('never-expose-this')

    await request(app).get('/api/nested/ok').expect(200, { ok: true })
  })

  it('classifies malformed JSON as a controlled client error', () => {
    const error = Object.assign(new SyntaxError('Unexpected token'), { status: 400 })
    expect(classifyHttpError(error)).toEqual({ statusCode: 400, publicMessage: 'JSON inválido' })
  })
})
