function normalizeProductName(nombre: string): string {
  return nombre
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase()
}

/**
 * Returns the immutable operational prefix for a finished-product lot.
 * The suffix remains the production correlativo entered by the operator.
 */
export function fixedLotPrefix(nombre: string): string {
  const normalized = normalizeProductName(nombre)
  if (normalized.startsWith('OLIVITASAN PLUS')) return 'PL'
  if (normalized.startsWith('OLIVITASAN')) return 'OL'
  if (normalized.startsWith('AMINOACIDOS INYECTABLE')) return 'AI'
  if (normalized.startsWith('AMINOACIDOS')) return 'AO'

  const firstWord = normalized.split(/\s+/)[0] ?? ''
  return firstWord.slice(0, 2)
}

export function hasFixedLotPrefix(productoNombre: string, loteNumero: string): boolean {
  return loteNumero.trim().toUpperCase().startsWith(fixedLotPrefix(productoNombre))
}
