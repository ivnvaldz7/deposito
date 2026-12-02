import type { NextFunction, Request, RequestHandler, Response, Router } from 'express'

const asyncErrorsWrapped = Symbol('async-errors-wrapped')

type RuntimeHandler = ((req: Request, res: Response, next: NextFunction) => unknown) & {
  stack?: RuntimeLayer[]
  [asyncErrorsWrapped]?: true
}

interface RuntimeLayer {
  handle: RuntimeHandler
  route?: { stack: RuntimeLayer[] }
}

type StackBackedRouter = Router & { stack: RuntimeLayer[] }

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  if ((typeof value !== 'object' && typeof value !== 'function') || value === null) return false
  return typeof (value as { then?: unknown }).then === 'function'
}

function wrapHandler(handler: RuntimeHandler): RuntimeHandler {
  if (handler[asyncErrorsWrapped] || handler.length === 4) return handler

  const wrapped: RuntimeHandler = (req, res, next) => {
    try {
      const result = handler(req, res, next)
      if (isPromiseLike(result)) void Promise.resolve(result).catch(next)
    } catch (error) {
      next(error)
    }
  }

  Object.defineProperty(wrapped, asyncErrorsWrapped, { value: true })
  return wrapped
}

function wrapStack(layers: RuntimeLayer[]): void {
  for (const layer of layers) {
    if (layer.route) {
      wrapStack(layer.route.stack)
      continue
    }
    if (Array.isArray(layer.handle.stack)) {
      wrapStack(layer.handle.stack)
      continue
    }
    layer.handle = wrapHandler(layer.handle)
  }
}

/**
 * Express 4 ignores rejected promises returned by route handlers. Traverse an
 * already-built router once and forward every synchronous throw or rejected
 * promise to the normal Express error pipeline.
 */
export function wrapRouterAsyncErrors(router: Router): Router {
  wrapStack((router as StackBackedRouter).stack)
  return router
}

/** Wrap a single application-level async handler (for routes outside routers). */
export function asyncHandler(handler: RuntimeHandler): RequestHandler {
  return wrapHandler(handler)
}
