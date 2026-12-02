import { describe, expect, it } from 'vitest'
import { buildCuarentenaPrintArgs } from '../cuarentena-label-printer'

describe('buildCuarentenaPrintArgs', () => {
  it('passes values as discrete PowerShell arguments, never through a shell command', () => {
    const args = buildCuarentenaPrintArgs({ producto: 'OLIVITASAN PLUS 500ML', lote: '3506', fechaIngreso: '02/10/2026', copias: 3 }, {
      templatePath: 'C:\\AleBet\\labels\\CUARENTENA-v2.lbx',
      compactTemplatePath: 'C:\\AleBet\\labels\\CUARENTENA-v2-compact.lbx',
      printerName: 'Brother QL-800',
      scriptPath: 'C:\\repo\\scripts\\windows\\print-cuarentena-label.ps1',
    })

    expect(args).toEqual(expect.arrayContaining([
      '-File', 'C:\\repo\\scripts\\windows\\print-cuarentena-label.ps1',
      '-Producto', 'OLIVITASAN PLUS 500ML',
      '-Lote', '3506',
      '-Fecha', '02/10/2026',
      '-Copies', '3',
    ]))
  })

  it('uses the compact template for products that need more than three lines', () => {
    const args = buildCuarentenaPrintArgs({ producto: 'NOMBRE DE MATERIA PRIMA MUY LARGO PARA MANTENER TODA LA TRAZABILIDAD DEL INGRESO EN DEPOSITO PRINCIPAL', lote: '3506', fechaIngreso: '02/10/2026', copias: 1 }, {
      templatePath: 'C:\\AleBet\\labels\\CUARENTENA-v2.lbx',
      compactTemplatePath: 'C:\\AleBet\\labels\\CUARENTENA-v2-compact.lbx',
      printerName: 'Brother QL-800',
      scriptPath: 'C:\\repo\\scripts\\windows\\print-cuarentena-label.ps1',
    })

    expect(args).toEqual(expect.arrayContaining([
      '-TemplatePath', 'C:\\AleBet\\labels\\CUARENTENA-v2-compact.lbx',
      '-Producto', 'NOMBRE DE MATERIA PRIMA MUY\r\nLARGO PARA MANTENER TODA LA\r\nTRAZABILIDAD DEL INGRESO EN\r\nDEPOSITO PRINCIPAL',
    ]))
  })
})
