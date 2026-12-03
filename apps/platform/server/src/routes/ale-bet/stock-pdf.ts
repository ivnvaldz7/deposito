/** Shared printable document for download and file sharing. */
export type StockPdfTextOptions = {
  width?: number
  align?: 'left' | 'center' | 'right'
  lineGap?: number
}

export interface StockPdfDocument {
  fontSize(size: number): this
  font(name: string): this
  fillColor(color: string): this
  rect(x: number, y: number, width: number, height: number): this
  fill(color?: string): this
  text(value: string, x?: number, y?: number, options?: StockPdfTextOptions): this
  heightOfString(value: string, options?: StockPdfTextOptions): number
  addPage(): this
}

export type StockPdfInput = {
  generado: string
  productos: Array<{
    nombre: string
    lotes: Array<{
      numero: string
      vencimiento: string
      deposito: number
      acondicionado: number
      total: number
    }>
  }>
}

const PAGE_WIDTH = 595.28
const PAGE_HEIGHT = 841.89
const MARGIN = 20
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2
const CONTENT_BOTTOM = PAGE_HEIGHT - MARGIN
const HEADER_Y = 36
const HEADER_HEIGHT = 21
const ROW_HEIGHT = 13
const FONT_SIZE = 9.3
const TEXT = '#1D2924'
const MUTED = '#64716B'
const ACCENT = '#006B4F'
const RULE = '#D7E2DC'
const fmt = new Intl.NumberFormat('es-AR')

type Column = { label: string; width: number; align: 'left' | 'right' }
const COLUMNS: Column[] = [
  { label: 'PRODUCTO / PRESENTACIÓN', width: 235, align: 'left' },
  { label: 'LOTE', width: 60, align: 'left' },
  { label: 'VENCIMIENTO', width: 78, align: 'left' },
  { label: 'DEPÓSITO', width: 80, align: 'right' },
  { label: 'ACONDICIONADO', width: CONTENT_WIDTH - 453, align: 'right' },
]

function drawChrome(document: StockPdfDocument): void {
  document.font('Helvetica-Bold').fontSize(8).fillColor(TEXT)
    .text('STOCK DE PRODUCTO TERMINADO', MARGIN, 20, { width: CONTENT_WIDTH })
  document.rect(MARGIN, HEADER_Y, CONTENT_WIDTH, HEADER_HEIGHT).fill(ACCENT)
  document.fontSize(7).fillColor('#FFFFFF')
  let x = MARGIN
  for (const column of COLUMNS) {
    document.text(column.label, x + 5, HEADER_Y + 7, { width: column.width - 10, align: column.align })
    x += column.width
  }
}

export function renderStockPdf(document: StockPdfDocument, input: StockPdfInput): void {
  drawChrome(document)
  let y = HEADER_Y + HEADER_HEIGHT
  let index = 0
  for (const producto of input.productos) {
    for (const lot of producto.lotes) {
      const cells = [producto.nombre, lot.numero, lot.vencimiento, fmt.format(lot.deposito), fmt.format(lot.acondicionado)]
      const heights = cells.map((cell, cellIndex) => {
        document.font(cellIndex >= 3 ? 'Helvetica-Bold' : 'Helvetica').fontSize(FONT_SIZE)
        return document.heightOfString(cell, { width: COLUMNS[cellIndex]!.width - 10, lineGap: 0 })
      })
      const height = Math.max(ROW_HEIGHT, Math.ceil(Math.max(...heights) + 1))
      if (y + height > CONTENT_BOTTOM) {
        document.addPage()
        drawChrome(document)
        y = HEADER_Y + HEADER_HEIGHT
      }
      if (index % 2) document.rect(MARGIN, y, CONTENT_WIDTH, height).fill('#F4F6F5')
      let x = MARGIN
      for (let cellIndex = 0; cellIndex < COLUMNS.length; cellIndex += 1) {
        const column = COLUMNS[cellIndex]!
        if (cellIndex === 3) document.rect(x, y, column.width, height).fill(index % 2 ? '#E5EFE9' : '#EBF4EF')
        if (cellIndex === 4) document.rect(x, y, column.width, height).fill(index % 2 ? '#EEECE2' : '#F5F3EA')
        document.font(cellIndex >= 3 ? 'Helvetica-Bold' : 'Helvetica').fontSize(FONT_SIZE)
          .fillColor(cellIndex >= 3 && cells[cellIndex] === '0' ? MUTED : TEXT)
          .text(cells[cellIndex]!, x + 5, y + 1, { width: column.width - 10, align: column.align, lineGap: 0 })
        x += column.width
      }
      document.rect(MARGIN, y + height, CONTENT_WIDTH, 0.2).fill(RULE)
      y += height
      index += 1
    }
  }
}
