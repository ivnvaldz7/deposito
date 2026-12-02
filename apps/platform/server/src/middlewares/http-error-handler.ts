import { randomUUID } from 'node:crypto'
import type { ErrorRequestHandler } from 'express'
import { ZodError } from 'zod'

interface ErrorShape {
  code?: unknown
  name?: unknown
  status?: unknown
  type?: unknown
}

export interface ClassifiedHttpError {
  statusCode: number
  publicMessage: string
}

function getErrorShape(error: unknown): ErrorShape | null {
  if ((typeof error !== 'object' && typeof error !== 'function') || error === null) return null
  return error as ErrorShape
}

function getErrorCode(error: unknown): string | null {
  const code = getErrorShape(error)?.code
  return typeof code === 'string' ? code : null
}

export function classifyHttpError(error: unknown): ClassifiedHttpError {
  const shape = getErrorShape(error)
  const code = getErrorCode(error)

  if (error instanceof ZodError) return { statusCode: 400, publicMessage: 'Datos inválidos' }
  if (error instanceof SyntaxError && shape?.status === 400) return { statusCode: 400, publicMessage: 'JSON inválido' }

  if (code === 'P2002') return { statusCode: 409, publicMessage: 'Ya existe un registro con esos datos' }
  if (code === 'P2003') return { statusCode: 409, publicMessage: 'La operación entra en conflicto con datos relacionados' }
  if (code === 'P2025') return { statusCode: 404, publicMessage: 'Registro no encontrado' }
  if (code === 'P2034') return { statusCode: 409, publicMessage: 'Conflicto de concurrencia; vuelva a intentar' }

  if (shape?.name === 'PrismaClientInitializationError' || (code !== null && /^P10\d\d$/.test(code))) {
    return { statusCode: 503, publicMessage: 'Servicio temporalmente no disponible' }
  }

  return { statusCode: 500, publicMessage: 'Error interno del servidor' }
}

export const httpErrorHandler: ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) {
    next(error)
    return
  }

  const requestId = randomUUID()
  const classified = classifyHttpError(error)
  const shape = getErrorShape(error)
  const errorName = error instanceof Error ? error.name : typeof shape?.name === 'string' ? shape.name : typeof error
  const errorMessage = error instanceof Error ? error.message : 'Non-Error rejection'

  console.error('[http.error]', {
    requestId,
    method: req.method,
    path: req.originalUrl,
    statusCode: classified.statusCode,
    errorName,
    errorCode: getErrorCode(error),
    errorMessage,
  })

  res.setHeader('X-Request-Id', requestId)
  res.status(classified.statusCode).json({ error: classified.publicMessage, requestId })
}
