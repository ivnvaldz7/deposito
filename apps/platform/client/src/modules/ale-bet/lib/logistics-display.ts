import { matchesApproximateSearch } from '@/lib/approximate-search'

const TECHNICAL_LOGISTICS_SKU = /^LOG-[A-F0-9]{16}$/i

export function isTechnicalLogisticsSku(sku: string): boolean {
  return TECHNICAL_LOGISTICS_SKU.test(sku)
}

export function displayBusinessSku(sku: string): string {
  return isTechnicalLogisticsSku(sku) ? '—' : sku
}

export function matchesFunctionalProductSearch(product: { nombre: string; sku: string }, query: string): boolean {
  return matchesApproximateSearch(
    `${product.nombre} ${isTechnicalLogisticsSku(product.sku) ? '' : product.sku}`,
    query,
  )
}

export function formatOptionalDate(value: string | null): string {
  return value ? new Date(value).toLocaleDateString('es-AR', { timeZone: 'UTC' }) : '—'
}
