import { describe, expect, it } from 'vitest'
import { buildStockPdfInput } from '../stock-report'
import { renderStockPdf, type StockPdfDocument } from '../stock-pdf'

class RecordingDocument implements StockPdfDocument {
  texts: string[] = []
  pages = 1
  fontSize() { return this }
  font() { return this }
  fillColor() { return this }
  rect() { return this }
  fill() { return this }
  text(value: string) { this.texts.push(value); return this }
  addPage() { this.pages += 1; return this }
  heightOfString() { return 10.5 }
  switchToPage() { return this }
}

describe('finished stock PDF', () => {
  it('keeps physical lots, both locations and expiration without total columns', () => {
    const input = buildStockPdfInput([{
      id: 'product-1',
      nombre: 'AMANTINA 250 ML',
      lotes: [
        { id: 'empty', numero: 'AM0140', createdAt: new Date('2026-01-01'), fechaVencimiento: null, saldos: [] },
        {
          id: 'physical', numero: 'AM0141', createdAt: new Date('2026-02-01'), fechaVencimiento: new Date('2027-04-17'),
          saldos: [{ cantidad: 75, ubicacion: { codigo: 'DEPOSITO' } }, { cantidad: 12, ubicacion: { codigo: 'ACONDICIONADO' } }],
        },
      ],
    }], new Date('2026-10-05T15:00:00Z'))

    expect(input.productos).toEqual([{
      nombre: 'AMANTINA 250 ML',
      lotes: [{ numero: 'AM0141', vencimiento: '17/4/2027', deposito: 75, acondicionado: 12, total: 87 }],
    }])

    const document = new RecordingDocument()
    renderStockPdf(document, input)
    expect(document.texts.join('\n')).toContain('STOCK DE PRODUCTO TERMINADO')
    expect(document.texts.join('\n')).toContain('AM0141')
    expect(document.texts.join('\n')).toContain('VENCIMIENTO')
    expect(document.texts).toContain('75')
    expect(document.texts).toContain('12')
    expect(document.texts).not.toContain('Laboratorios ALE - BET')
    expect(document.texts).not.toContain('ALE-BET / LOGÍSTICA')
    expect(document.texts).not.toContain(input.generado)
    expect(document.texts.join('\n')).not.toMatch(/TOTAL|Página|Detalle por lote/)

  })
})


describe('stock PDF pagination', () => {
  it('fits 55 normal rows on one A4 and keeps zeros visible', () => {
    const document = new RecordingDocument()
    renderStockPdf(document, { generado: '03/12/2026', productos: [{ nombre: 'OLIVITASAN PLUS 500 ML',
      lotes: Array.from({ length: 55 }, (_, i) => ({ numero: `PL${i}`, vencimiento: '30/11/2028', deposito: 2, acondicionado: 0, total: 2 })),
    }] })
    expect(document.pages).toBe(1)
    expect(document.texts.filter(text => text === '0')).toHaveLength(55)
    expect(document.texts.filter(text => text === 'PRODUCTO / PRESENTACIÓN')).toHaveLength(1)
  })

  it('repeats only the compact header without dropping rows when the list grows', () => {
    const document = new RecordingDocument()
    renderStockPdf(document, { generado: '03/12/2026', productos: [{ nombre: 'OLIVITASAN PLUS 500 ML',
      lotes: Array.from({ length: 165 }, (_, i) => ({ numero: `PL${i}`, vencimiento: '30/11/2028', deposito: i, acondicionado: 0, total: i })),
    }] })
    expect(document.pages).toBe(3)
    expect(document.texts.filter(text => text === 'PRODUCTO / PRESENTACIÓN')).toHaveLength(3)
    expect(document.texts).not.toContain('Laboratorios ALE - BET')
    for (let i = 0; i < 165; i++) expect(document.texts).toContain(`PL${i}`)
  })
})
