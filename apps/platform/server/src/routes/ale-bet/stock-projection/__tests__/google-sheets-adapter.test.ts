import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import type { StockProjectionSnapshot } from '../snapshot'
import type { StockProjectionSheetAdapter, StockProjectionSheetConfig } from '../sheet-adapter'
import { validateSheetConfig } from '../sheet-adapter'
import { readFile } from 'node:fs/promises'

const googleMocks = vi.hoisted(() => ({
  mockUpdate: vi.fn().mockResolvedValue({ data: {} }),
  mockClear: vi.fn().mockResolvedValue({ data: {} }),
  mockValuesBatchUpdate: vi.fn().mockResolvedValue({ data: {} }),
  mockValuesGet: vi.fn(),
  mockGet: vi.fn().mockResolvedValue({
    data: { sheets: [{ properties: { title: 'Stock', sheetId: 1 } }] },
  }),
  mockBatchUpdate: vi.fn().mockResolvedValue({ data: { replies: [{ addSheet: { properties: { sheetId: 2, title: 'NewSheet' } } }] } }),
  mockOAuthSetCredentials: vi.fn(),
}))

vi.mock('googleapis', () => ({
  google: {
    auth: {
      GoogleAuth: class MockGoogleAuth {
        constructor() {}
      },
      OAuth2: class MockOAuth2 {
        setCredentials = googleMocks.mockOAuthSetCredentials
      },
    },
    sheets: vi.fn().mockImplementation(() => ({
      spreadsheets: {
        get: googleMocks.mockGet,
        update: googleMocks.mockUpdate,
        values: {
          update: googleMocks.mockUpdate,
          batchUpdate: googleMocks.mockValuesBatchUpdate,
          get: googleMocks.mockValuesGet,
          batchClear: googleMocks.mockClear,
        },
        batchUpdate: googleMocks.mockBatchUpdate,
      },
    })),
  },
}))

vi.mock('node:fs/promises', () => ({
  readFile: vi.fn().mockResolvedValue(JSON.stringify({ type: 'service_account', project_id: 'test', private_key: 'key', client_email: 'test@project.iam.gserviceaccount.com' })),
}))

function fakeAdapter(): StockProjectionSheetAdapter & { calls: StockProjectionSnapshot[] } {
  const calls: StockProjectionSnapshot[] = []
  return {
    calls,
    async writeSnapshot(snapshot) {
      calls.push(snapshot)
    },
  }
}

describe('validateSheetConfig', () => {
  it('returns enabled=false when GOOGLE_SHEETS_ENABLED is absent or false', () => {
    expect(validateSheetConfig({})).toEqual({ enabled: false })
    expect(validateSheetConfig({ GOOGLE_SHEETS_ENABLED: 'false' })).toEqual({ enabled: false })
    expect(validateSheetConfig({ GOOGLE_SHEETS_ENABLED: 'FALSE' })).toEqual({ enabled: false })
  })

  it('returns full config when all variables are present and enabled=true', () => {
    const config = validateSheetConfig({
      GOOGLE_SHEETS_ENABLED: 'true',
      GOOGLE_SHEETS_SPREADSHEET_ID: 'ssid',
      GOOGLE_SHEETS_SHEET_NAME: 'Stock',
      GOOGLE_SHEETS_SERVICE_ACCOUNT_FILE: '/path/to/sa.json',
    })
    expect(config).toEqual({
      enabled: true,
      spreadsheetId: 'ssid',
      sheetName: 'Stock',
      serviceAccountFile: '/path/to/sa.json',
    })
  })

  it('throws listing missing variables when enabled=true but config incomplete', () => {
    expect(() => validateSheetConfig({ GOOGLE_SHEETS_ENABLED: 'true' })).toThrow(/GOOGLE_SHEETS_SPREADSHEET_ID/)
    expect(() => validateSheetConfig({
      GOOGLE_SHEETS_ENABLED: 'true',
      GOOGLE_SHEETS_SPREADSHEET_ID: 'x',
    })).toThrow(/GOOGLE_SHEETS_SHEET_NAME.*GOOGLE_SHEETS_SERVICE_ACCOUNT_FILE/)
  })

  it('accepts an owner authorization file without a service account', () => {
    expect(validateSheetConfig({
      GOOGLE_SHEETS_ENABLED: 'true',
      GOOGLE_SHEETS_SPREADSHEET_ID: 'ssid',
      GOOGLE_SHEETS_SHEET_NAME: 'STOCK APP',
      GOOGLE_SHEETS_OWNER_OAUTH_FILE: '/external/owner.json',
    })).toEqual({
      enabled: true,
      spreadsheetId: 'ssid',
      sheetName: 'STOCK APP',
      serviceAccountFile: undefined,
      ownerOAuthFile: '/external/owner.json',
    })
  })
})

describe('Fake adapter — contract tests', () => {
  let adapter: ReturnType<typeof fakeAdapter>
  beforeEach(() => { adapter = fakeAdapter() })

  const emptySnapshot: StockProjectionSnapshot = { productoTerminado: [], sinAcondicionar: [] }
  const fullSnapshot: StockProjectionSnapshot = {
    productoTerminado: [
      { producto: 'AMANTINA 500 ML', lote: 'PL0615', total: 2400 },
      { producto: 'AMANTINA PREMIUM 100 ML', lote: 'PL0616', total: 1200 },
    ],
    sinAcondicionar: [
      { producto: 'TILCOSAN 100 ML', lote: 'T1', total: 800 },
    ],
  }

  it('A: empty snapshot writes with no data rows', async () => {
    await adapter.writeSnapshot(emptySnapshot)
    expect(adapter.calls).toHaveLength(1)
    expect(adapter.calls[0]).toEqual(emptySnapshot)
  })

  it('B: tables go to distinct ranges', async () => {
    await adapter.writeSnapshot(fullSnapshot)
    expect(adapter.calls[0].productoTerminado).toHaveLength(2)
    expect(adapter.calls[0].sinAcondicionar).toHaveLength(1)
    expect(adapter.calls[0].productoTerminado[0]!.producto).toBe('AMANTINA 500 ML')
    expect(adapter.calls[0].sinAcondicionar[0]!.producto).toBe('TILCOSAN 100 ML')
  })

  it('C: TOTAL is a number, not a string', async () => {
    await adapter.writeSnapshot(fullSnapshot)
    for (const row of adapter.calls[0].productoTerminado) {
      expect(typeof row.total).toBe('number')
    }
    for (const row of adapter.calls[0].sinAcondicionar) {
      expect(typeof row.total).toBe('number')
    }
  })

  it('D: input order is preserved', async () => {
    await adapter.writeSnapshot(fullSnapshot)
    expect(adapter.calls[0].productoTerminado.map((r) => r.lote)).toEqual(['PL0615', 'PL0616'])
  })

  it('E: shorter snapshot replaces previous one', async () => {
    await adapter.writeSnapshot(fullSnapshot)
    await adapter.writeSnapshot(emptySnapshot)
    expect(adapter.calls).toHaveLength(2)
    expect(adapter.calls[1]).toEqual(emptySnapshot)
  })

  it('F: two identical writes are idempotent', async () => {
    await adapter.writeSnapshot(fullSnapshot)
    await adapter.writeSnapshot(fullSnapshot)
    expect(adapter.calls).toHaveLength(2)
    expect(adapter.calls[0]).toEqual(adapter.calls[1])
  })
})

describe('createGoogleSheetsAdapter', () => {
  it('G: enabled=false returns adapter that throws on write', async () => {
    const { createGoogleSheetsAdapter } = await import('../google-sheets-adapter')
    const adapter = createGoogleSheetsAdapter({ enabled: false })
    await expect(adapter.writeSnapshot({ productoTerminado: [], sinAcondicionar: [] }))
      .rejects.toThrow('Google Sheets está deshabilitado')
  })

  it('H: enabled=true with missing config throws on construction', async () => {
    const { createGoogleSheetsAdapter } = await import('../google-sheets-adapter')
    expect(() => createGoogleSheetsAdapter({ enabled: true }))
      .toThrow('Configuración de Google Sheets incompleta')
  })

  it('K: adapter does not expose format operations', async () => {
    const { createGoogleSheetsAdapter } = await import('../google-sheets-adapter')
    const adapter = createGoogleSheetsAdapter({ enabled: false })
    const proto = Object.getOwnPropertyNames(Object.getPrototypeOf(adapter))
    const ownKeys = Object.keys(adapter)
    const all = [...proto, ...ownKeys]
    expect(all.every((key) => !key.toLowerCase().includes('format'))).toBe(true)
    expect(all.every((key) => !key.toLowerCase().includes('dimension'))).toBe(true)
  })
})

describe('Google Sheets integration (mocked googleapis)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-05T15:00:00Z'))
    vi.clearAllMocks()
    googleMocks.mockGet.mockResolvedValue({
      data: { sheets: [{ properties: { title: 'Stock 5-10', sheetId: 1, gridProperties: { rowCount: 1004, columnCount: 26 } } }] },
    })
    googleMocks.mockValuesGet.mockImplementation(({ range }: { range: string }) => Promise.resolve({
      data: { values: [[range.endsWith('!A1') ? 'PRODUCTO TERMINADO' : 'DEPÓSITO']] },
    }))
  })
  afterEach(() => vi.useRealTimers())

  async function adapter() {
    const { createGoogleSheetsAdapter } = await import('../google-sheets-adapter')
    return createGoogleSheetsAdapter({ enabled: true, spreadsheetId: 'test-ssid', sheetName: 'Stock', serviceAccountFile: '/tmp/sa.json' })
  }

  it('removes the old title rows once and writes only the two compact tables', async () => {
    await (await adapter()).writeSnapshot({
      productoTerminado: [{ producto: 'A', lote: 'L1', vencimiento: '04/27', total: 5, actualizadoEn: '5/10/26, 12:00' }],
      sinAcondicionar: [{ producto: 'B', lote: 'L2', total: 3 }],
    })
    expect(googleMocks.mockClear).not.toHaveBeenCalled()
    expect(googleMocks.mockUpdate).not.toHaveBeenCalled()
    expect(googleMocks.mockValuesBatchUpdate).toHaveBeenCalledOnce()
    const data = googleMocks.mockValuesBatchUpdate.mock.calls[0]![0].requestBody.data
    expect(data.map((table: { range: string }) => table.range)).toEqual([
      "'PRODUCTO TERMINADO 5-10'!A1:E2",
      "'PRODUCTO TERMINADO 5-10'!H1:L2",
      "'PRODUCTO TERMINADO 5-10'!A3:E999",
      "'PRODUCTO TERMINADO 5-10'!H3:L999",
    ])
    expect(data[0].values[0][0]).toBe('DEPÓSITO')
    expect(data[0].values[1]).toEqual(['PRODUCTO', 'LOTE', 'VTO', 'CANTIDAD', 'ACTUALIZADO'])
    expect(data[1].values[0][0]).toBe('ACONDICIONADO')
    expect(data[2].values[0]).toEqual(['A', 'L1', '04/27', 5, '5/10/26, 12:00'])
    expect(data[3].values[0]).toEqual(['B', 'L2', 'SIN VTO', 3, ''])
    expect(data[2].values).toHaveLength(997)
    expect(data[2].values[996]).toEqual(['', '', '', '', ''])
    expect(googleMocks.mockBatchUpdate).toHaveBeenCalledWith(expect.objectContaining({
      requestBody: { requests: [{ deleteDimension: { range: { sheetId: 1, dimension: 'ROWS', startIndex: 0, endIndex: 5 } } }] },
    }))
    const formatRequests = googleMocks.mockBatchUpdate.mock.calls.at(-1)?.[0].requestBody.requests
    expect(formatRequests).toHaveLength(6)
    expect(formatRequests[0].repeatCell.cell.userEnteredFormat.textFormat.fontFamily).toBe('Montserrat')
    expect(formatRequests[0].repeatCell.cell.userEnteredFormat.backgroundColorStyle.rgbColor).toEqual({ red: 0, green: 0.45, blue: 0.32 })
    expect(formatRequests[1].repeatCell.cell.userEnteredFormat.backgroundColorStyle.rgbColor).toEqual({ red: 0, green: 0.62, blue: 0.44 })
  })

  it('keeps an already compact sheet unchanged', async () => {
    googleMocks.mockGet.mockResolvedValueOnce({ data: { sheets: [{ properties: { title: 'PRODUCTO TERMINADO 5-10', sheetId: 1, gridProperties: { rowCount: 999, columnCount: 26 } } }] } })
    googleMocks.mockValuesGet.mockResolvedValueOnce({ data: { values: [['DEPÓSITO']] } })
    await (await adapter()).writeSnapshot({ productoTerminado: [], sinAcondicionar: [] })
    expect(googleMocks.mockBatchUpdate.mock.calls.some(([call]) => call.requestBody.requests.some((request: { deleteDimension?: object }) => request.deleteDimension))).toBe(false)
  })

  it('does not create a blank sheet when the configured tab is missing', async () => {
    googleMocks.mockGet.mockResolvedValueOnce({ data: { sheets: [] } })
    await expect((await adapter()).writeSnapshot({ productoTerminado: [], sinAcondicionar: [] })).rejects.toThrow('No existe la solapa')
    expect(googleMocks.mockBatchUpdate).not.toHaveBeenCalled()
    expect(googleMocks.mockValuesBatchUpdate).not.toHaveBeenCalled()
  })

  it('refuses undersized grids without touching their contents', async () => {
    googleMocks.mockGet.mockResolvedValueOnce({ data: { sheets: [{ properties: { title: 'Stock 5-10', sheetId: 1, gridProperties: { rowCount: 998, columnCount: 26 } } }] } })
    await expect((await adapter()).writeSnapshot({ productoTerminado: [], sinAcondicionar: [] })).rejects.toThrow('espacio necesario')
    expect(googleMocks.mockValuesBatchUpdate).not.toHaveBeenCalled()
  })

  it('rejects oversized snapshots before contacting Google', async () => {
    await expect((await adapter()).writeSnapshot({ productoTerminado: Array.from({ length: 998 }, () => ({ producto: 'A', lote: 'L1', total: 1 })), sinAcondicionar: [] })).rejects.toThrow('excede el espacio')
    expect(googleMocks.mockGet).not.toHaveBeenCalled()
    expect(googleMocks.mockValuesBatchUpdate).not.toHaveBeenCalled()
  })

  it('refuses multiple managed tabs without writing', async () => {
    googleMocks.mockGet.mockResolvedValueOnce({ data: { sheets: [
      { properties: { title: 'Stock', sheetId: 1, gridProperties: { rowCount: 1004, columnCount: 26 } } },
      { properties: { title: 'Stock 4-10', sheetId: 2, gridProperties: { rowCount: 1004, columnCount: 26 } } },
    ] } })
    await expect((await adapter()).writeSnapshot({ productoTerminado: [], sinAcondicionar: [] })).rejects.toThrow('varias solapas')
    expect(googleMocks.mockValuesBatchUpdate).not.toHaveBeenCalled()
  })

  it('empty snapshots erase prior body values in both tables', async () => {
    await (await adapter()).writeSnapshot({ productoTerminado: [], sinAcondicionar: [] })
    const args = googleMocks.mockValuesBatchUpdate.mock.calls[0]![0]
    expect(args.requestBody.data[0].values[0][0]).toBe('DEPÓSITO')
    expect(args.requestBody.data[1].values[0][0]).toBe('ACONDICIONADO')
    expect(args.requestBody.data[2].values[0]).toEqual(['', '', '', '', ''])
    expect(args.requestBody.data[3].values[996]).toEqual(['', '', '', '', ''])
    expect(JSON.stringify(args)).not.toContain('format')
  })

  it('renames an existing managed tab without recreating it', async () => {
    googleMocks.mockGet.mockResolvedValueOnce({ data: { sheets: [{ properties: { title: 'Stock 4-10', sheetId: 1, gridProperties: { rowCount: 1004, columnCount: 26 } } }] } })
    await (await adapter()).writeSnapshot({ productoTerminado: [], sinAcondicionar: [] })
    expect(googleMocks.mockBatchUpdate).toHaveBeenCalledWith(expect.objectContaining({ requestBody: { requests: [{ updateSheetProperties: { properties: { sheetId: 1, title: 'PRODUCTO TERMINADO 5-10' }, fields: 'title' } }] } }))
  })

  it('uses the verified sheet owner when an OAuth file is configured', async () => {
    vi.mocked(readFile).mockResolvedValueOnce(JSON.stringify({
      email: 'depalebet@gmail.com', clientId: 'client-id', clientSecret: 'client-secret', refreshToken: 'refresh-token',
    }))
    const { createGoogleSheetsAdapter } = await import('../google-sheets-adapter')
    await createGoogleSheetsAdapter({ enabled: true, spreadsheetId: 'test-ssid', sheetName: 'Stock', ownerOAuthFile: '/external/owner.json' })
      .writeSnapshot({ productoTerminado: [], sinAcondicionar: [] })
    expect(readFile).toHaveBeenCalledWith('/external/owner.json', 'utf-8')
    expect(googleMocks.mockOAuthSetCredentials).toHaveBeenCalledWith({ refresh_token: 'refresh-token' })
  })

  it('rejects an OAuth file authorized for another email before writing', async () => {
    vi.mocked(readFile).mockResolvedValueOnce(JSON.stringify({
      email: 'other@example.com', clientId: 'client-id', clientSecret: 'client-secret', refreshToken: 'refresh-token',
    }))
    const { createGoogleSheetsAdapter } = await import('../google-sheets-adapter')
    await expect(createGoogleSheetsAdapter({ enabled: true, spreadsheetId: 'test-ssid', sheetName: 'Stock', ownerOAuthFile: '/external/owner.json' })
      .writeSnapshot({ productoTerminado: [], sinAcondicionar: [] })).rejects.toThrow('depalebet@gmail.com')
    expect(googleMocks.mockValuesBatchUpdate).not.toHaveBeenCalled()
  })
})
