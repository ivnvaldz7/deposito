import { crearClaveOperacion } from './use-zerox'

const prefix = 'deposito:pending-zerox:'

export function hasPendingZeroxOperation(actorId: string): boolean {
  const actorPrefix = `${prefix}${encodeURIComponent(actorId)}:`
  try {
    for (let index = 0; index < sessionStorage.length; index += 1) if (sessionStorage.key(index)?.startsWith(actorPrefix)) return true
  } catch { return false }
  return false
}

export function pendingZeroxOperation<T extends object>(actorId: string, tipo: string, payload: T): T & { claveOperacion: string } {
  const identity = `${prefix}${encodeURIComponent(actorId)}:${tipo}:${encodeURIComponent(JSON.stringify(payload))}`
  try {
    const existing = sessionStorage.getItem(identity)
    const claveOperacion = existing ?? crearClaveOperacion()
    if (!existing) sessionStorage.setItem(identity, claveOperacion)
    return { ...payload, claveOperacion }
  } catch {
    throw new Error('No se pudo conservar la operación. Habilitá el almacenamiento de esta pestaña para continuar.')
  }
}

export function completePendingZeroxOperation<T extends object>(actorId: string, tipo: string, payload: T): void {
  try { sessionStorage.removeItem(`${prefix}${encodeURIComponent(actorId)}:${tipo}:${encodeURIComponent(JSON.stringify(payload))}`) } catch { /* A confirmed operation remains safe to replay on the server. */ }
}

export function restorePendingZeroxOperation<T extends { itemId?: string; pedidoId?: string }>(actorId: string, tipo: string, identity: string): (T & { claveOperacion: string }) | null {
  const actorPrefix = `${prefix}${encodeURIComponent(actorId)}:${tipo}:`
  try {
    for (let index = 0; index < sessionStorage.length; index += 1) {
      const key = sessionStorage.key(index)
      if (!key?.startsWith(actorPrefix)) continue
      const payload = JSON.parse(decodeURIComponent(key.slice(actorPrefix.length))) as T
      if (payload.itemId !== identity && payload.pedidoId !== identity) continue
      const claveOperacion = sessionStorage.getItem(key)
      if (claveOperacion) return { ...payload, claveOperacion }
    }
  } catch { return null }
  return null
}

export function restoreFirstPendingZeroxOperation<T extends object>(actorId: string, tipos: string[]): { tipo: string; payload: T & { claveOperacion: string } } | null {
  try {
    for (const tipo of tipos) {
      const actorPrefix = `${prefix}${encodeURIComponent(actorId)}:${tipo}:`
      for (let index = 0; index < sessionStorage.length; index += 1) {
        const key = sessionStorage.key(index)
        if (!key?.startsWith(actorPrefix)) continue
        const payload = JSON.parse(decodeURIComponent(key.slice(actorPrefix.length))) as T
        const claveOperacion = sessionStorage.getItem(key)
        if (claveOperacion) return { tipo, payload: { ...payload, claveOperacion } }
      }
    }
  } catch { return null }
  return null
}
