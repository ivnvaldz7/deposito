[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][ValidateNotNullOrEmpty()][string]$TemplatePath,
    [Parameter(Mandatory = $true)][ValidateNotNullOrEmpty()][string]$PrinterName,
    [Parameter(Mandatory = $true)][ValidateNotNullOrEmpty()][string]$Producto,
    [Parameter(Mandatory = $true)][ValidateNotNullOrEmpty()][string]$Lote,
    [Parameter(Mandatory = $true)][ValidateNotNullOrEmpty()][string]$Fecha,
    [Parameter(Mandatory = $true)][ValidateRange(1, 100)][int]$Copies,
    [Parameter(Mandatory = $false)][ValidateNotNullOrEmpty()][string]$PreviewPath
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $TemplatePath -PathType Leaf)) {
    throw 'No se encontró la plantilla de cuarentena.'
}

$printer = Get-CimInstance -ClassName Win32_Printer | Where-Object { $_.Name -eq $PrinterName } | Select-Object -First 1
if (-not $printer) { throw "La impresora '$PrinterName' no está disponible." }
if ($printer.WorkOffline) { throw "La impresora '$PrinterName' figura desconectada." }

$document = $null
$started = $false
try {
    $document = New-Object -ComObject 'bpac.Document'
    if (-not $document.Open($TemplatePath)) { throw 'No se pudo abrir la plantilla de cuarentena.' }
    if (-not $document.SetPrinter($PrinterName, $true)) { throw "No se pudo seleccionar la impresora '$PrinterName'." }

    $tipoProducto = 'MATERIA PRIMA'
    $productoSinCategoria = $Producto
    if ($Producto -match '^\s*(ESTUCHE|ETIQUETA):\s*(.+)$') {
        $tipoProducto = $Matches[1]
        $productoSinCategoria = $Matches[2]
    }

    $fields = @{
        MATERIA_PRIMA_CUARENTENA = $tipoProducto
        LOTE_TITULO_CUARENTENA = 'LOTE'
        LOTE_CUARENTENA = $Lote
        FECHA_TITULO_CUARENTENA = 'FECHA'
        FECHA_CUARENTENA = $Fecha
    }

    foreach ($fieldName in $fields.Keys) {
        $field = $document.GetObject($fieldName)
        if ($null -eq $field) { throw "La plantilla no contiene el campo requerido '$fieldName'." }

        $field.GetType().InvokeMember(
            'Text',
            [System.Reflection.BindingFlags]::SetProperty,
            $null,
            $field,
            @($fields[$fieldName])
        )
    }

$productLines = @($productoSinCategoria -split "`r?`n")
    for ($lineIndex = 1; $lineIndex -le 5; $lineIndex++) {
        $fieldName = "PRODUCTO_CUARENTENA_$lineIndex"
        $field = $document.GetObject($fieldName)
        if ($null -eq $field) {
            if ($lineIndex -le $productLines.Count) { throw "La plantilla no contiene espacio para la línea $lineIndex del producto." }
            continue
        }

        $value = if ($lineIndex -le $productLines.Count) { $productLines[$lineIndex - 1] } else { '' }
        $field.GetType().InvokeMember(
            'Text',
            [System.Reflection.BindingFlags]::SetProperty,
            $null,
            $field,
            @($value)
        )
    }

    if ($PreviewPath) {
        $previewDirectory = Split-Path -Parent $PreviewPath
        if (-not (Test-Path -LiteralPath $previewDirectory -PathType Container)) {
            throw 'No existe la carpeta indicada para la vista previa.'
        }
        if (-not $document.Export(4, $PreviewPath, 180)) { throw 'No se pudo generar la vista previa de la etiqueta.' }
        return
    }

    $document.StartPrint('AleBet Cuarentena', 0)
    $started = $true
    $document.PrintOut($Copies, 0)
    $document.EndPrint()
    $started = $false
} finally {
    if ($null -ne $document) {
        if ($started) { try { $document.EndPrint() } catch {} }
        try { $document.Close() } catch {}
        try { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($document) } catch {}
    }
}
