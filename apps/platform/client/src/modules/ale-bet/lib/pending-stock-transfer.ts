// Keep ambiguous operations across closing the modal or reloading this tab.
const prefix = 'ale-bet:pending-transfer:'
export function pendingTransferKey(payload: string, create: () => string): string {
  try {
    const existing = sessionStorage.getItem(prefix + payload)
    if (existing) return existing
    const key = create()
    sessionStorage.setItem(prefix + payload, key)
    return key
  } catch {
    throw new Error('No se pudo conservar la operación. Habilitá el almacenamiento de esta pestaña antes de transferir.')
  }
}
export function completePendingTransfer(payload: string): void {
  sessionStorage.removeItem(prefix + payload)
}
