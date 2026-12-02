import { google, type sheets_v4 } from 'googleapis'
import { readFile } from 'node:fs/promises'
import type { StockProjectionSnapshot } from './snapshot'
import type { StockProjectionSheetAdapter, StockProjectionSheetConfig } from './sheet-adapter'

const DEPOSITO_RANGE_PREFIX = 'A'
const ACONDICIONADO_RANGE_PREFIX = 'H'
// Dos filas de encabezados; las tablas comienzan inmediatamente debajo.
const DATA_START_ROW = 3
const MAX_DATA_ROWS = 997
const VISIBLE_SHEET_NAME = 'PRODUCTO TERMINADO'
const DARK_GREEN = { red: 0, green: 0.45, blue: 0.32 }
const GREEN = { red: 0, green: 0.62, blue: 0.44 }
const WHITE = { red: 1, green: 1, blue: 1 }
const SHEET_FONT = 'Montserrat'

function columnLetter(index: number): string {
  return String.fromCharCode(65 + index)
}

function buildClearRange(prefix: string): string {
  const colStart = prefix
  const colEnd = columnLetter(prefix.charCodeAt(0) - 65 + 4)
  return `${colStart}${DATA_START_ROW}:${colEnd}${DATA_START_ROW + MAX_DATA_ROWS - 1}`
}

async function readServiceAccountCredentials(filePath: string): Promise<string> {
  const content = await readFile(filePath, 'utf-8')
  return content
}

function formatTabDate(date: Date): string {
  return new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    day: 'numeric',
    month: 'numeric',
  }).format(date).replace(/\//g, '-')
}

function isManagedSheetTitle(title: string, baseName: string): boolean {
  return [baseName, VISIBLE_SHEET_NAME].some((name) => {
    if (title === name) return true
    const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`^${escapedName} \\d{1,2}-\\d{1,2}$`).test(title)
  })
}

/**
 * GOOGLE_SHEETS_SHEET_NAME is deliberately a stable base identifier, while
 * the visible tab is PRODUCTO TERMINADO plus the snapshot date.
 * This lets an operator adjust the date text manually without changing any
 * environment variable; the next sync finds the managed tab by its base name.
 */
async function ensureSheet(sheets: sheets_v4.Sheets, spreadsheetId: string, baseName: string): Promise<{ name: string; id: number; rowCount: number }> {
  const sheetName = `${VISIBLE_SHEET_NAME} ${formatTabDate(new Date())}`
  const spreadsheet = await sheets.spreadsheets.get({ spreadsheetId, fields: 'sheets.properties' })
  const matches = spreadsheet.data.sheets?.filter((sheet) => {
    const title = sheet.properties?.title
    return title != null && isManagedSheetTitle(title, baseName)
  }) ?? []

  if (matches.length > 1) {
    throw new Error(`Se encontraron varias solapas administradas para ${baseName}; se requiere una sola.`)
  }

  const existing = matches[0]
  if (existing?.properties?.sheetId == null) {
    throw new Error(`No existe la solapa administrada ${baseName}; no se creará una hoja sin sus controles`)
  }
  const grid = existing.properties.gridProperties
  if ((grid?.rowCount ?? 0) < DATA_START_ROW + MAX_DATA_ROWS - 1 || (grid?.columnCount ?? 0) < 12) {
    throw new Error('La solapa no tiene el espacio necesario para las tablas de stock')
  }
  if (existing.properties.title !== sheetName) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests: [{
          updateSheetProperties: {
            properties: { sheetId: existing.properties.sheetId, title: sheetName },
            fields: 'title',
          },
        }],
      },
    })
  }
  return { name: sheetName, id: existing.properties.sheetId, rowCount: grid!.rowCount! }
}

async function ensureCompactLayout(
  sheets: sheets_v4.Sheets,
  spreadsheetId: string,
  sheet: { name: string; id: number; rowCount: number },
): Promise<void> {
  const quotedSheet = `'${sheet.name.replace(/'/g, "''")}'`
  const firstCell = await sheets.spreadsheets.values.get({ spreadsheetId, range: `${quotedSheet}!A1` })
  const firstValue = firstCell.data.values?.[0]?.[0]
  if (firstValue === 'DEPÓSITO') return
  if (firstValue !== 'PRODUCTO TERMINADO' || sheet.rowCount < DATA_START_ROW + MAX_DATA_ROWS + 4) {
    throw new Error('La estructura de la solapa de stock no coincide con el diseño esperado')
  }
  const oldHeading = await sheets.spreadsheets.values.get({ spreadsheetId, range: `${quotedSheet}!A6` })
  if (oldHeading.data.values?.[0]?.[0] !== 'DEPÓSITO') {
    throw new Error('No se encontró el encabezado de la tabla en la solapa de stock')
  }
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [{ deleteDimension: { range: { sheetId: sheet.id, dimension: 'ROWS', startIndex: 0, endIndex: 5 } } }],
    },
  })
}

async function formatStockTables(sheets: sheets_v4.Sheets, spreadsheetId: string, sheetId: number): Promise<void> {
  const requests: sheets_v4.Schema$Request[] = []
  for (const startColumnIndex of [0, 7]) {
    const range = { sheetId, startColumnIndex, endColumnIndex: startColumnIndex + 5 }
    requests.push(
      { repeatCell: { range: { ...range, startRowIndex: 0, endRowIndex: 1 }, cell: { userEnteredFormat: { backgroundColorStyle: { rgbColor: DARK_GREEN }, textFormat: { fontFamily: SHEET_FONT, fontSize: 10, bold: true, foregroundColorStyle: { rgbColor: WHITE } }, verticalAlignment: 'MIDDLE' } }, fields: 'userEnteredFormat.backgroundColorStyle,userEnteredFormat.textFormat,userEnteredFormat.verticalAlignment' } },
      { repeatCell: { range: { ...range, startRowIndex: 1, endRowIndex: 2 }, cell: { userEnteredFormat: { backgroundColorStyle: { rgbColor: GREEN }, textFormat: { fontFamily: SHEET_FONT, fontSize: 10, bold: true, foregroundColorStyle: { rgbColor: WHITE } }, verticalAlignment: 'MIDDLE' } }, fields: 'userEnteredFormat.backgroundColorStyle,userEnteredFormat.textFormat,userEnteredFormat.verticalAlignment' } },
      { repeatCell: { range: { ...range, startRowIndex: 2, endRowIndex: DATA_START_ROW + MAX_DATA_ROWS - 1 }, cell: { userEnteredFormat: { textFormat: { fontFamily: SHEET_FONT, fontSize: 10 }, verticalAlignment: 'MIDDLE' } }, fields: 'userEnteredFormat.textFormat,userEnteredFormat.verticalAlignment' } },
    )
  }
  await sheets.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests } })
}

function snapshotToValues(rows: StockProjectionSnapshot['productoTerminado']): (string | number)[][] {
  return rows.map((row) => [row.producto, row.lote, row.vencimiento ?? 'SIN VTO', row.total, row.actualizadoEn ?? ''])
}

function tableValues(rows: StockProjectionSnapshot['productoTerminado']): (string | number)[][] {
  const values = snapshotToValues(rows)
  return Array.from({ length: MAX_DATA_ROWS }, (_, index) => values[index] ?? ['', '', '', '', ''])
}

export function createGoogleSheetsAdapter(config: StockProjectionSheetConfig): StockProjectionSheetAdapter {
  if (!config.enabled) {
    return {
      async writeSnapshot() {
        throw new Error('Google Sheets está deshabilitado')
      },
    }
  }

  if (!config.spreadsheetId || !config.sheetName || (!config.serviceAccountFile && !config.ownerOAuthFile)) {
    throw new Error('Configuración de Google Sheets incompleta')
  }

  const { spreadsheetId, sheetName, serviceAccountFile, ownerOAuthFile } = config

  let sheetsClient: sheets_v4.Sheets | null = null

  async function getSheets(): Promise<sheets_v4.Sheets> {
    if (sheetsClient) return sheetsClient
    const auth = ownerOAuthFile
      ? await (async () => {
          const credentials: unknown = JSON.parse(await readFile(ownerOAuthFile, 'utf-8'))
          if (!credentials || typeof credentials !== 'object') throw new Error('Credenciales OAuth de Sheets inválidas')
          const owner = credentials as Record<string, unknown>
          if (owner.email !== 'depalebet@gmail.com' || typeof owner.clientId !== 'string' || typeof owner.clientSecret !== 'string' || typeof owner.refreshToken !== 'string') {
            throw new Error('La autorización de Sheets no corresponde a depalebet@gmail.com')
          }
          const client = new google.auth.OAuth2(owner.clientId, owner.clientSecret)
          client.setCredentials({ refresh_token: owner.refreshToken })
          return client
        })()
      : new google.auth.GoogleAuth({
          credentials: JSON.parse(await readServiceAccountCredentials(serviceAccountFile!)),
          scopes: ['https://www.googleapis.com/auth/spreadsheets'],
        })
    sheetsClient = google.sheets({ version: 'v4', auth })
    return sheetsClient
  }

  return {
    async writeSnapshot(snapshot: StockProjectionSnapshot): Promise<void> {
      if (snapshot.productoTerminado.length > MAX_DATA_ROWS || snapshot.sinAcondicionar.length > MAX_DATA_ROWS) {
        throw new Error('El stock excede el espacio disponible en la planilla')
      }
      const sheets = await getSheets()
      const managedSheet = await ensureSheet(sheets, spreadsheetId, sheetName)
      await ensureCompactLayout(sheets, spreadsheetId, managedSheet)
      const currentSheetName = managedSheet.name
      const quotedSheet = `'${currentSheetName.replace(/'/g, "''")}'`
      await sheets.spreadsheets.values.batchUpdate({
        spreadsheetId,
        requestBody: {
          valueInputOption: 'RAW',
          data: [
            { range: `${quotedSheet}!A1:E2`, values: [['DEPÓSITO', '', '', '', ''], ['PRODUCTO', 'LOTE', 'VTO', 'CANTIDAD', 'ACTUALIZADO']] },
            { range: `${quotedSheet}!H1:L2`, values: [['ACONDICIONADO', '', '', '', ''], ['PRODUCTO', 'LOTE', 'VTO', 'CANTIDAD', 'ACTUALIZADO']] },
            { range: `${quotedSheet}!${buildClearRange(DEPOSITO_RANGE_PREFIX)}`, values: tableValues(snapshot.productoTerminado) },
            { range: `${quotedSheet}!${buildClearRange(ACONDICIONADO_RANGE_PREFIX)}`, values: tableValues(snapshot.sinAcondicionar) },
          ],
        },
      })
      await formatStockTables(sheets, spreadsheetId, managedSheet.id)
    },
  }
}
