import { describe, expect, it } from 'vitest'
import { suggestedLotPrefix } from '../lot-prefix'

describe('suggestedLotPrefix', () => {
  it('uses the agreed prefixes for Olivitasan products', () => {
    expect(suggestedLotPrefix('OLIVITASAN')).toBe('OL')
    expect(suggestedLotPrefix('OLIVITASAN PLUS 500 ML')).toBe('PL')
  })

  it('uses AO for Aminoácidos and preserves AI for its injectable line', () => {
    expect(suggestedLotPrefix('Aminoácidos 1 L')).toBe('AO')
    expect(suggestedLotPrefix('Aminoácidos inyectable 100 ML')).toBe('AI')
  })

  it('falls back to the first two letters for unrelated products', () => {
    expect(suggestedLotPrefix('Amantina 500 ML')).toBe('AM')
  })
})
