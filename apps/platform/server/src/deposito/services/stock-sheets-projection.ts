import { Mercado, type PrismaClient } from '@platform/db'
import { google, type sheets_v4 } from 'googleapis'
import { readFile } from 'node:fs/promises'
import { validateSheetConfig } from '../../routes/ale-bet/stock-projection/sheet-adapter'

type MercadoStockRow = { articulo: string; mercado: Mercado; cantidad: number }
type FrascoStockRow = { articulo: string; cantidadCajas: number; unidadesPorCaja: number; total: number }
export type EstebanPendingRow = { fechaPedido: Date; articulo: string; mercado: Mercado; pedido: number; entregado: number; pendiente: number }
export type EstebanPendingProjectionInput = {
  nombreProducto: string
  mercado: Mercado
  cantidad: number
  cantidadRecibida: number
  pedido: { referencia: string | null; fechaPedido: Date }
}
export type ZeroxPendingRow = { fechaPedido: Date; articulo: string; pedido: number; entregado: number; pendiente: number }
export type ZeroxPendingProjectionInput = {
  id: string
  productoId: string
  nombreProducto: string
  tipo: string
  cantidad: number
  fechaMovimiento: Date
  registradoAt: Date
}

export type DepositoStockSheetsSnapshot = {
  estuches: MercadoStockRow[]
  etiquetas: MercadoStockRow[]
  frascos: FrascoStockRow[]
  pendientesEsteban: EstebanPendingRow[]
  pendientesZerox: ZeroxPendingRow[]
}

export function buildEstebanPendingRows(items: readonly EstebanPendingProjectionInput[]): EstebanPendingRow[] {
  return items
    .map((item) => ({
      fechaPedido: item.pedido.fechaPedido,
      articulo: item.nombreProducto,
      mercado: item.mercado,
      pedido: item.cantidad,
      entregado: item.cantidadRecibida,
      pendiente: Math.max(0, item.cantidad - item.cantidadRecibida),
    }))
    .filter((item) => item.pendiente > 0)
    .sort((a, b) => a.fechaPedido.getTime() - b.fechaPedido.getTime() || a.articulo.localeCompare(b.articulo, 'es') || a.mercado.localeCompare(b.mercado))
}

/**
 * ZEROX keeps external stock rather than explicit purchase orders. Each
 * incoming batch is matched FIFO against subsequent deliveries so Sheets can
 * show exactly the batches that remain with the provider.
 */
export function buildZeroxPendingRows(items: readonly ZeroxPendingProjectionInput[]): ZeroxPendingRow[] {
  const batchesByProduct = new Map<string, ZeroxPendingRow[]>()
  const ordered = [...items].sort((a, b) => a.registradoAt.getTime() - b.registradoAt.getTime() || a.id.localeCompare(b.id))
  for (const item of ordered) {
    const batches = batchesByProduct.get(item.productoId) ?? []
    if (item.tipo === 'ingreso') {
      batches.push({ fechaPedido: item.fechaMovimiento, articulo: item.nombreProducto, pedido: item.cantidad, entregado: 0, pendiente: item.cantidad })
      batchesByProduct.set(item.productoId, batches)
      continue
    }
    if (item.tipo !== 'salida') continue
    let toDeliver = item.cantidad
    for (const batch of batches) {
      if (toDeliver === 0) break
      const delivered = Math.min(batch.pendiente, toDeliver)
      batch.entregado += delivered
      batch.pendiente -= delivered
      toDeliver -= delivered
    }
  }
  return [...batchesByProduct.values()]
    .flat()
    .filter((batch) => batch.pendiente > 0)
    .sort((a, b) => a.fechaPedido.getTime() - b.fechaPedido.getTime() || a.articulo.localeCompare(b.articulo, 'es'))
}

const SHEETS = {
  estuches: 'ESTUCHES',
  etiquetas: 'ETIQUETAS',
  frascosNuevo: 'FRASCOS NUEVO',
  proveedores: 'PROVEEDORES',
} as const

const MERCADOS_EN_ORDEN: Mercado[] = [
  Mercado.argentina,
  Mercado.colombia,
  Mercado.no_exportable,
  Mercado.mexico,
  Mercado.ecuador,
  Mercado.bolivia,
  Mercado.paraguay,
  Mercado.VENEZUELA,
]

const MARKET_LABEL: Record<Mercado, string> = {
  argentina: 'LOCAL',
  colombia: 'COLOMBIA',
  mexico: 'MÉXICO',
  ecuador: 'ECUADOR',
  bolivia: 'BOLIVIA',
  paraguay: 'PARAGUAY',
  VENEZUELA: 'VENEZUELA',
  no_exportable: 'NO EXPORTABLE',
}

function formatTabDate(date: Date): string {
  return new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    day: 'numeric',
    month: 'numeric',
  }).format(date).replace(/\//g, '-')
}

function isManagedSheetTitle(title: string, baseName: string): boolean {
  if (title === baseName) return true
  const escapedBaseName = baseName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`^${escapedBaseName} \\d{1,2}-\\d{1,2}$`).test(title)
}

function quoteSheetName(sheetName: string): string {
  return `'${sheetName.replace(/'/g, "''")}'`
}

/**
 * Reads the same canonical inventory that Depósito shows in its screens.
 * Products without an inventory row are deliberately included at zero: Sheets
 * is a consultation projection, not a second source of truth.
 */
export async function buildDepositoStockSheetsSnapshot(db: PrismaClient): Promise<DepositoStockSheetsSnapshot> {
  const [productos, estuches, etiquetas, frascos, pendientesEsteban, pendientesZerox] = await Promise.all([
    db.depositoProducto.findMany({
      where: { categoria: { in: ['estuche', 'etiqueta', 'frasco'] }, activo: true },
      orderBy: { nombreCompleto: 'asc' },
      select: { id: true, nombreCompleto: true, categoria: true, mercado: true, mercadosHabilitados: true, presentacion: true },
    }),
    db.inventarioEstuche.findMany({ select: { productoId: true, articulo: true, mercado: true, cantidad: true } }),
    db.inventarioEtiqueta.findMany({ select: { productoId: true, articulo: true, mercado: true, cantidad: true } }),
    db.inventarioFrasco.findMany({ select: { productoId: true, articulo: true, cantidadCajas: true, unidadesPorCaja: true, total: true } }),
    db.pedidoProveedorEstucheItem.findMany({
      where: { pedido: { completadoAt: null } },
      select: {
        nombreProducto: true, mercado: true, cantidad: true, cantidadRecibida: true,
        pedido: { select: { referencia: true, fechaPedido: true } },
      },
    }),
    db.zeroxMovimiento.findMany({
      select: { id: true, productoId: true, nombreProducto: true, tipo: true, cantidad: true, fechaMovimiento: true, registradoAt: true },
      orderBy: [{ registradoAt: 'asc' }, { id: 'asc' }],
    }),
  ])

  const estucheByProductMarket = new Map(estuches.filter((row) => row.productoId).map((row) => [`${row.productoId}:${row.mercado}`, row]))
  const etiquetaByProductMarket = new Map(etiquetas.filter((row) => row.productoId).map((row) => [`${row.productoId}:${row.mercado}`, row]))
  const frascoByProduct = new Map(frascos.filter((row) => row.productoId).map((row) => [row.productoId!, row]))

  const mercadoRows = (categoria: 'estuche' | 'etiqueta') => productos
    .filter((producto) => producto.categoria === categoria)
    .flatMap((producto) => {
      const mercados = producto.mercadosHabilitados.length > 0
        ? producto.mercadosHabilitados
        : producto.mercado ? [producto.mercado] : []
      const index = categoria === 'estuche' ? estucheByProductMarket : etiquetaByProductMarket
      return mercados.map((mercado) => {
        const inventory = index.get(`${producto.id}:${mercado}`)
        return { articulo: inventory?.articulo ?? producto.nombreCompleto, mercado, cantidad: inventory?.cantidad ?? 0 }
      })
    })
    .sort((a, b) => a.mercado.localeCompare(b.mercado) || a.articulo.localeCompare(b.articulo, 'es'))

  return {
    estuches: mercadoRows('estuche'),
    etiquetas: mercadoRows('etiqueta'),
    frascos: productos
      .filter((producto) => producto.categoria === 'frasco')
      .map((producto) => {
        const inventory = frascoByProduct.get(producto.id)
        const unidadesPorCaja = inventory?.unidadesPorCaja ?? 1
        return {
          articulo: inventory?.articulo ?? producto.nombreCompleto,
          cantidadCajas: inventory?.cantidadCajas ?? 0,
          unidadesPorCaja,
          total: inventory?.total ?? 0,
        }
      })
      .sort((a, b) => a.articulo.localeCompare(b.articulo, 'es')),
    pendientesEsteban: buildEstebanPendingRows(pendientesEsteban),
    pendientesZerox: buildZeroxPendingRows(pendientesZerox),
  }
}

async function ensureManagedSheet(sheets: sheets_v4.Sheets, spreadsheetId: string, baseName: string, legacyBaseNames: readonly string[] = []): Promise<string> {
  const nextTitle = `${baseName} ${formatTabDate(new Date())}`
  const spreadsheet = await sheets.spreadsheets.get({ spreadsheetId, fields: 'sheets.properties' })
  const matches = spreadsheet.data.sheets?.filter((sheet) => {
    const title = sheet.properties?.title
    return title != null && (isManagedSheetTitle(title, baseName) || legacyBaseNames.some((legacyName) => isManagedSheetTitle(title, legacyName)))
  }) ?? []
  if (matches.length > 1) throw new Error(`Hay más de una solapa administrada para ${baseName}`)

  const existing = matches[0]?.properties
  if (existing?.sheetId !== undefined) {
    if (existing.title !== nextTitle) {
      await sheets.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: { requests: [{ updateSheetProperties: { properties: { sheetId: existing.sheetId, title: nextTitle }, fields: 'title' } }] },
      })
    }
    return nextTitle
  }

  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: { requests: [{ addSheet: { properties: { title: nextTitle } } }] },
  })
  return nextTitle
}

type MarketBlock = {
  range: string
  values: (string | number)[][]
  startRow: number
  startColumnIndex: number
}

function marketBlocks(rows: MercadoStockRow[], kind: 'ESTUCHES' | 'ETIQUETAS'): MarketBlock[] {
  const starts = ['A', 'D', 'G']
  const startColumns = [0, 3, 6]
  const heights = [1, 1, 1]
  return MERCADOS_EN_ORDEN.flatMap((mercado, index) => {
    const column = index < 3 ? index : (index - 3) % 3
    const startRow = heights[column]
    const entries = rows.filter((row) => row.mercado === mercado)
    // Do not invent empty country sections. A market is listed when the
    // catalogue currently has at least one enabled item for it.
    if (entries.length === 0) return []
    const values: (string | number)[][] = [
      [`${kind} · ${MARKET_LABEL[mercado]}`, 'STOCK'],
      ['ARTÍCULO', 'CANTIDAD'],
      ...entries.map((row) => [row.articulo, row.cantidad]),
    ]
    heights[column] += values.length + 2
    return [{ range: `${starts[column]}${startRow}`, values, startRow, startColumnIndex: startColumns[column] }]
  })
}

async function getSheetId(sheets: sheets_v4.Sheets, spreadsheetId: string, sheetName: string): Promise<number | undefined> {
  const spreadsheet = await sheets.spreadsheets.get({ spreadsheetId, fields: 'sheets.properties' })
  const sheet = spreadsheet.data.sheets?.find((entry) => entry.properties?.title === sheetName)
  return sheet?.properties?.sheetId ?? undefined
}

const DARK_GREEN = { red: 0.0, green: 0.45, blue: 0.32 }
const GREEN = { red: 0.0, green: 0.62, blue: 0.44 }
const GRID = { red: 0.84, green: 0.87, blue: 0.85 }
const SHEET_FONT = 'Montserrat'

async function resetMarketInventoryFormatting(sheets: sheets_v4.Sheets, spreadsheetId: string, sheetName: string): Promise<number | undefined> {
  const sheetId = await getSheetId(sheets, spreadsheetId, sheetName)
  if (sheetId === undefined) return undefined
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [
        { repeatCell: { range: { sheetId, startRowIndex: 0, endRowIndex: 2000, startColumnIndex: 0, endColumnIndex: 9 }, cell: { userEnteredFormat: {} }, fields: 'userEnteredFormat' } },
        { updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: 0, endIndex: 1 }, properties: { pixelSize: 300 }, fields: 'pixelSize' } },
        { updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: 1, endIndex: 2 }, properties: { pixelSize: 95 }, fields: 'pixelSize' } },
        { updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: 2, endIndex: 3 }, properties: { pixelSize: 24 }, fields: 'pixelSize' } },
        { updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: 3, endIndex: 4 }, properties: { pixelSize: 300 }, fields: 'pixelSize' } },
        { updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: 4, endIndex: 5 }, properties: { pixelSize: 95 }, fields: 'pixelSize' } },
        { updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: 5, endIndex: 6 }, properties: { pixelSize: 24 }, fields: 'pixelSize' } },
        { updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: 6, endIndex: 7 }, properties: { pixelSize: 300 }, fields: 'pixelSize' } },
        { updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: 7, endIndex: 8 }, properties: { pixelSize: 95 }, fields: 'pixelSize' } },
        { updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: 8, endIndex: 9 }, properties: { pixelSize: 24 }, fields: 'pixelSize' } },
      ],
    },
  })
  return sheetId
}

async function applyMarketInventoryFormatting(
  sheets: sheets_v4.Sheets,
  spreadsheetId: string,
  sheetId: number,
  blocks: MarketBlock[],
): Promise<void> {
  const requests: sheets_v4.Schema$Request[] = []
  for (const block of blocks) {
    const titleRow = block.startRow - 1
    const headerRow = titleRow + 1
    const dataEndRow = titleRow + block.values.length
    const baseRange = { sheetId, startColumnIndex: block.startColumnIndex, endColumnIndex: block.startColumnIndex + 2 }
    requests.push(
      { repeatCell: { range: { ...baseRange, startRowIndex: titleRow, endRowIndex: titleRow + 1 }, cell: { userEnteredFormat: { backgroundColorStyle: { rgbColor: DARK_GREEN }, textFormat: { fontFamily: SHEET_FONT, fontSize: 10, bold: true, foregroundColorStyle: { rgbColor: { red: 1, green: 1, blue: 1 } } }, horizontalAlignment: 'LEFT', verticalAlignment: 'MIDDLE' } }, fields: 'userEnteredFormat(backgroundColorStyle,textFormat,horizontalAlignment,verticalAlignment)' } },
      { repeatCell: { range: { ...baseRange, startRowIndex: headerRow, endRowIndex: headerRow + 1 }, cell: { userEnteredFormat: { backgroundColorStyle: { rgbColor: GREEN }, textFormat: { fontFamily: SHEET_FONT, fontSize: 10, bold: true, foregroundColorStyle: { rgbColor: { red: 1, green: 1, blue: 1 } } }, horizontalAlignment: 'CENTER', verticalAlignment: 'MIDDLE' } }, fields: 'userEnteredFormat(backgroundColorStyle,textFormat,horizontalAlignment,verticalAlignment)' } },
      { repeatCell: { range: { ...baseRange, startRowIndex: headerRow + 1, endRowIndex: dataEndRow }, cell: { userEnteredFormat: { textFormat: { fontFamily: SHEET_FONT, fontSize: 10, bold: false }, borders: { bottom: { style: 'SOLID', colorStyle: { rgbColor: GRID } } }, horizontalAlignment: 'CENTER', verticalAlignment: 'MIDDLE' } }, fields: 'userEnteredFormat(textFormat,borders,horizontalAlignment,verticalAlignment)' } },
      { repeatCell: { range: { sheetId, startRowIndex: headerRow, endRowIndex: headerRow + 1, startColumnIndex: block.startColumnIndex, endColumnIndex: block.startColumnIndex + 1 }, cell: { userEnteredFormat: { textFormat: { fontFamily: SHEET_FONT, fontSize: 10, bold: true, foregroundColorStyle: { rgbColor: { red: 1, green: 1, blue: 1 } } }, horizontalAlignment: 'LEFT' } }, fields: 'userEnteredFormat(textFormat,horizontalAlignment)' } },
      { repeatCell: { range: { sheetId, startRowIndex: headerRow + 1, endRowIndex: dataEndRow, startColumnIndex: block.startColumnIndex, endColumnIndex: block.startColumnIndex + 1 }, cell: { userEnteredFormat: { textFormat: { fontFamily: SHEET_FONT, fontSize: 10, bold: false }, horizontalAlignment: 'LEFT' } }, fields: 'userEnteredFormat(textFormat,horizontalAlignment)' } },
    )
  }
  if (requests.length > 0) await sheets.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests } })
}

async function writeMarketInventorySheet(sheets: sheets_v4.Sheets, spreadsheetId: string, baseName: string, kind: 'ESTUCHES' | 'ETIQUETAS', rows: MercadoStockRow[]): Promise<string> {
  const sheetName = await ensureManagedSheet(sheets, spreadsheetId, baseName)
  const quoted = quoteSheetName(sheetName)
  await sheets.spreadsheets.values.batchClear({ spreadsheetId, requestBody: { ranges: [`${quoted}!A1:Q2000`] } })
  const blocks = marketBlocks(rows, kind)
  const sheetId = await resetMarketInventoryFormatting(sheets, spreadsheetId, sheetName)
  if (blocks.length > 0) {
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId,
      requestBody: { valueInputOption: 'RAW', data: blocks.map((block) => ({ range: `${quoted}!${block.range}`, values: block.values })) },
    })
  }
  if (sheetId !== undefined) await applyMarketInventoryFormatting(sheets, spreadsheetId, sheetId, blocks)
  return sheetName
}

function formatPendingDate(date: Date): string {
  return new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', year: 'numeric',
  }).format(date)
}

/** Pending supplier deliveries are deliberately separate from physical stock. */
async function writeSupplierPendingSheet(
  sheets: sheets_v4.Sheets,
  spreadsheetId: string,
  estebanRows: EstebanPendingRow[],
  zeroxRows: ZeroxPendingRow[],
): Promise<void> {
  const sheetName = await ensureManagedSheet(sheets, spreadsheetId, SHEETS.proveedores, ['PENDIENTES ESTEBAN'])
  const quoted = quoteSheetName(sheetName)
  const zeroxStartRow = estebanRows.length + 5
  await sheets.spreadsheets.values.batchClear({ spreadsheetId, requestBody: { ranges: [`${quoted}!A1:G2000`] } })
  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId,
    requestBody: { data: [
      { range: `${quoted}!A1`, values: [
        ['PENDIENTES ESTEBAN'],
        ['FECHA PEDIDO', 'ARTÍCULO', 'MERCADO', 'PEDIDO', 'ENTREGADO', 'PENDIENTE'],
        ...estebanRows.map((row) => [formatPendingDate(row.fechaPedido), row.articulo, MARKET_LABEL[row.mercado], row.pedido, row.entregado, row.pendiente]),
      ] },
      { range: `${quoted}!A${zeroxStartRow}`, values: [
        ['PENDIENTES ZEROX'],
        ['FECHA', 'ARTÍCULO', 'PEDIDO', 'ENTREGADO', 'PENDIENTE'],
        ...zeroxRows.map((row) => [formatPendingDate(row.fechaPedido), row.articulo, row.pedido, row.entregado, row.pendiente]),
      ] },
    ], valueInputOption: 'RAW' },
  })
  const sheetId = await getSheetId(sheets, spreadsheetId, sheetName)
  if (sheetId === undefined) return
  const formatTable = (startRow: number, rows: number, columns: number): sheets_v4.Schema$Request[] => {
    const titleRow = startRow - 1
    const headerRow = titleRow + 1
    const dataStartRow = titleRow + 2
    const dataEndRow = dataStartRow + rows
    const requests: sheets_v4.Schema$Request[] = [
      { repeatCell: { range: { sheetId, startRowIndex: titleRow, endRowIndex: titleRow + 1, startColumnIndex: 0, endColumnIndex: columns }, cell: { userEnteredFormat: { backgroundColorStyle: { rgbColor: DARK_GREEN }, textFormat: { fontFamily: SHEET_FONT, fontSize: 10, bold: true, foregroundColorStyle: { rgbColor: { red: 1, green: 1, blue: 1 } } }, horizontalAlignment: 'LEFT', verticalAlignment: 'MIDDLE' } }, fields: 'userEnteredFormat(backgroundColorStyle,textFormat,horizontalAlignment,verticalAlignment)' } },
      { repeatCell: { range: { sheetId, startRowIndex: headerRow, endRowIndex: headerRow + 1, startColumnIndex: 0, endColumnIndex: columns }, cell: { userEnteredFormat: { backgroundColorStyle: { rgbColor: GREEN }, textFormat: { fontFamily: SHEET_FONT, fontSize: 10, bold: true, foregroundColorStyle: { rgbColor: { red: 1, green: 1, blue: 1 } } }, horizontalAlignment: 'CENTER', verticalAlignment: 'MIDDLE' } }, fields: 'userEnteredFormat(backgroundColorStyle,textFormat,horizontalAlignment,verticalAlignment)' } },
      { repeatCell: { range: { sheetId, startRowIndex: headerRow, endRowIndex: headerRow + 1, startColumnIndex: 1, endColumnIndex: 2 }, cell: { userEnteredFormat: { textFormat: { fontFamily: SHEET_FONT, fontSize: 10, bold: true, foregroundColorStyle: { rgbColor: { red: 1, green: 1, blue: 1 } } }, horizontalAlignment: 'LEFT' } }, fields: 'userEnteredFormat(textFormat,horizontalAlignment)' } },
      { updateDimensionProperties: { range: { sheetId, dimension: 'ROWS', startIndex: titleRow, endIndex: titleRow + 1 }, properties: { pixelSize: 28 }, fields: 'pixelSize' } },
      { updateDimensionProperties: { range: { sheetId, dimension: 'ROWS', startIndex: headerRow, endIndex: headerRow + 1 }, properties: { pixelSize: 25 }, fields: 'pixelSize' } },
    ]
    if (rows > 0) requests.push(
      { repeatCell: { range: { sheetId, startRowIndex: dataStartRow, endRowIndex: dataEndRow, startColumnIndex: 0, endColumnIndex: columns }, cell: { userEnteredFormat: { textFormat: { fontFamily: SHEET_FONT, fontSize: 10, bold: false }, horizontalAlignment: 'CENTER', verticalAlignment: 'MIDDLE', borders: { bottom: { style: 'SOLID', colorStyle: { rgbColor: GRID } } } } }, fields: 'userEnteredFormat(textFormat,horizontalAlignment,verticalAlignment,borders)' } },
      { repeatCell: { range: { sheetId, startRowIndex: dataStartRow, endRowIndex: dataEndRow, startColumnIndex: 1, endColumnIndex: 2 }, cell: { userEnteredFormat: { textFormat: { fontFamily: SHEET_FONT, fontSize: 10, bold: false }, horizontalAlignment: 'LEFT' } }, fields: 'userEnteredFormat(textFormat,horizontalAlignment)' } },
      { updateDimensionProperties: { range: { sheetId, dimension: 'ROWS', startIndex: dataStartRow, endIndex: dataEndRow }, properties: { pixelSize: 21 }, fields: 'pixelSize' } },
    )
    return requests
  }
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: { requests: [
      { repeatCell: { range: { sheetId, startRowIndex: 0, endRowIndex: 2000, startColumnIndex: 0, endColumnIndex: 7 }, cell: { userEnteredFormat: {} }, fields: 'userEnteredFormat' } },
      ...formatTable(1, estebanRows.length, 6),
      ...formatTable(zeroxStartRow, zeroxRows.length, 5),
      { updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: 0, endIndex: 1 }, properties: { pixelSize: 160 }, fields: 'pixelSize' } },
      { updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: 1, endIndex: 2 }, properties: { pixelSize: 300 }, fields: 'pixelSize' } },
      { updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: 2, endIndex: 3 }, properties: { pixelSize: 160 }, fields: 'pixelSize' } },
      { updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: 3, endIndex: 6 }, properties: { pixelSize: 95 }, fields: 'pixelSize' } },
    ] },
  })
}

const FRASCO_TABLE_NAME = 'FRASCOS_APP'

function frascoTable(sheetId: number, rowCount: number): sheets_v4.Schema$Table {
  return {
    name: FRASCO_TABLE_NAME,
    range: { sheetId, startRowIndex: 0, endRowIndex: rowCount + 1, startColumnIndex: 0, endColumnIndex: 4 },
    columnProperties: [
      { columnIndex: 0, columnName: 'ARTÍCULO' },
      { columnIndex: 1, columnName: 'FRASCOS' },
      { columnIndex: 2, columnName: 'CANTIDAD' },
      { columnIndex: 3, columnName: 'TOTAL' },
    ],
    rowsProperties: {
      headerColorStyle: { rgbColor: DARK_GREEN },
      firstBandColorStyle: { rgbColor: { red: 0.96, green: 0.98, blue: 0.97 } },
      secondBandColorStyle: { rgbColor: { red: 1, green: 1, blue: 1 } },
    },
  }
}

async function findFrascoTable(sheets: sheets_v4.Sheets, spreadsheetId: string, sheetId: number): Promise<sheets_v4.Schema$Table | undefined> {
  const spreadsheet = await sheets.spreadsheets.get({
    spreadsheetId,
    fields: 'sheets(properties(sheetId),tables(tableId,name,range))',
  })
  const sheet = spreadsheet.data.sheets?.find((entry) => entry.properties?.sheetId === sheetId)
  return sheet?.tables?.find((table) => table.name === FRASCO_TABLE_NAME)
}

async function formatFrascoTableSheet(sheets: sheets_v4.Sheets, spreadsheetId: string, sheetId: number, rowCount: number): Promise<void> {
  const dataEndRow = rowCount + 1
  const requests: sheets_v4.Schema$Request[] = [
    { repeatCell: { range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 4 }, cell: { userEnteredFormat: { backgroundColorStyle: { rgbColor: DARK_GREEN }, textFormat: { fontFamily: SHEET_FONT, fontSize: 10, bold: true, foregroundColorStyle: { rgbColor: { red: 1, green: 1, blue: 1 } } }, horizontalAlignment: 'CENTER', verticalAlignment: 'MIDDLE' } }, fields: 'userEnteredFormat(backgroundColorStyle,textFormat,horizontalAlignment,verticalAlignment)' } },
    { repeatCell: { range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 1 }, cell: { userEnteredFormat: { textFormat: { fontFamily: SHEET_FONT, fontSize: 10, bold: true, foregroundColorStyle: { rgbColor: { red: 1, green: 1, blue: 1 } } }, horizontalAlignment: 'LEFT' } }, fields: 'userEnteredFormat(textFormat,horizontalAlignment)' } },
    { updateDimensionProperties: { range: { sheetId, dimension: 'ROWS', startIndex: 0, endIndex: 1 }, properties: { pixelSize: 28 }, fields: 'pixelSize' } },
    { updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: 0, endIndex: 1 }, properties: { pixelSize: 300 }, fields: 'pixelSize' } },
    { updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: 1, endIndex: 4 }, properties: { pixelSize: 105 }, fields: 'pixelSize' } },
  ]
  if (rowCount > 0) requests.push(
    { repeatCell: { range: { sheetId, startRowIndex: 1, endRowIndex: dataEndRow, startColumnIndex: 0, endColumnIndex: 4 }, cell: { userEnteredFormat: { textFormat: { fontFamily: SHEET_FONT, fontSize: 10, bold: false }, horizontalAlignment: 'CENTER', verticalAlignment: 'MIDDLE' } }, fields: 'userEnteredFormat(textFormat,horizontalAlignment,verticalAlignment)' } },
    { repeatCell: { range: { sheetId, startRowIndex: 1, endRowIndex: dataEndRow, startColumnIndex: 0, endColumnIndex: 1 }, cell: { userEnteredFormat: { textFormat: { fontFamily: SHEET_FONT, fontSize: 10, bold: false }, horizontalAlignment: 'LEFT' } }, fields: 'userEnteredFormat(textFormat,horizontalAlignment)' } },
    { updateDimensionProperties: { range: { sheetId, dimension: 'ROWS', startIndex: 1, endIndex: dataEndRow }, properties: { pixelSize: 21 }, fields: 'pixelSize' } },
  )
  await sheets.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests } })
}

/** A new native table is used so the protected historic FRASCO tab remains untouched. */
async function writeFrascoInventorySheet(sheets: sheets_v4.Sheets, spreadsheetId: string, rows: FrascoStockRow[]): Promise<void> {
  const sheetName = await ensureManagedSheet(sheets, spreadsheetId, SHEETS.frascosNuevo)
  const sheetId = await getSheetId(sheets, spreadsheetId, sheetName)
  if (sheetId === undefined) throw new Error('No se encontró la solapa administrada de FRASCOS NUEVO')
  const quoted = quoteSheetName(sheetName)
  await sheets.spreadsheets.values.batchClear({ spreadsheetId, requestBody: { ranges: [`${quoted}!A1:D2000`] } })
  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: `${quoted}!A1`,
    valueInputOption: 'RAW',
    requestBody: { values: [
      ['ARTÍCULO', 'FRASCOS', 'CANTIDAD', 'TOTAL'],
      ...rows.map((row) => [row.articulo, row.unidadesPorCaja, row.cantidadCajas, row.total]),
    ] },
  })
  const existingTable = await findFrascoTable(sheets, spreadsheetId, sheetId)
  const table = frascoTable(sheetId, rows.length)
  const request: sheets_v4.Schema$Request = existingTable?.tableId
    ? { updateTable: { table: { ...table, tableId: existingTable.tableId }, fields: 'range,columnProperties,rowsProperties' } }
    : { addTable: { table } }
  await sheets.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests: [request] } })
  await formatFrascoTableSheet(sheets, spreadsheetId, sheetId, rows.length)
}

let sheetsClient: sheets_v4.Sheets | undefined

async function getSheetsClient(serviceAccountFile: string): Promise<sheets_v4.Sheets> {
  if (sheetsClient) return sheetsClient
  const auth = new google.auth.GoogleAuth({
    credentials: JSON.parse(await readFile(serviceAccountFile, 'utf8')),
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  })
  sheetsClient = google.sheets({ version: 'v4', auth })
  return sheetsClient
}

export async function syncDepositoStockSheetsNow(db: PrismaClient): Promise<'DISABLED' | 'SYNCED'> {
  const config = validateSheetConfig(process.env)
  if (!config.enabled) return 'DISABLED'
  const [snapshot, sheets] = await Promise.all([
    buildDepositoStockSheetsSnapshot(db),
    getSheetsClient(config.serviceAccountFile!),
  ])
  await writeMarketInventorySheet(sheets, config.spreadsheetId!, SHEETS.estuches, 'ESTUCHES', snapshot.estuches)
  await writeSupplierPendingSheet(sheets, config.spreadsheetId!, snapshot.pendientesEsteban, snapshot.pendientesZerox)
  await writeMarketInventorySheet(sheets, config.spreadsheetId!, SHEETS.etiquetas, 'ETIQUETAS', snapshot.etiquetas)
  await writeFrascoInventorySheet(sheets, config.spreadsheetId!, snapshot.frascos)
  return 'SYNCED'
}

let pendingSync: Promise<void> = Promise.resolve()

/** Starts a serialized, non-blocking projection only after a DB commit. */
export function syncDepositoStockSheetsAfterCommit(): Promise<void> {
  pendingSync = pendingSync
    .catch(() => undefined)
    .then(async () => {
      try {
        const { prisma } = await import('../lib/prisma')
        const result = await syncDepositoStockSheetsNow(prisma)
        if (result === 'SYNCED') console.info('[deposito-stock-sheets] Proyección actualizada')
      } catch (error) {
        console.error('[deposito-stock-sheets] No se pudo actualizar Google Sheets', error)
      }
    })
  return pendingSync
}
