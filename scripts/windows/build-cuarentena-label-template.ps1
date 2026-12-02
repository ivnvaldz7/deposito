[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][ValidateNotNullOrEmpty()][string]$InputTemplate,
    [Parameter(Mandatory = $true)][ValidateNotNullOrEmpty()][string]$OutputTemplate
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $InputTemplate -PathType Leaf)) {
    throw "No se encontró la plantilla de origen '$InputTemplate'."
}

if (Test-Path -LiteralPath $OutputTemplate) {
    throw "La plantilla de destino '$OutputTemplate' ya existe."
}

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

function Replace-XmlAttribute([string]$tag, [string]$name, [string]$value) {
    $attributePattern = '(?<prefix>\s' + [regex]::Escape($name) + '=")[^"]*(?<suffix>")'
    if ([regex]::IsMatch($tag, $attributePattern)) {
        return [regex]::Replace($tag, $attributePattern, ('${prefix}' + $value + '${suffix}'), 1)
    }

    throw "No se encontró el atributo '$name' en la plantilla."
}

function Set-TextObject(
    [string]$xml,
    [string]$objectName,
    [string]$x,
    [string]$y,
    [string]$width,
    [string]$height,
    [string]$fontSize,
    [string]$fontWeight,
    [bool]$shrink,
    [bool]$autoLF
) {
    $objectPattern = '(?s)<text:text\b(?:(?!<text:text\b).)*?<pt:expanded\s+objectName="' + [regex]::Escape($objectName) + '"[^>]*/>(?:(?!<text:text\b).)*?</text:text>'
    $match = [regex]::Match($xml, $objectPattern)
    if (-not $match.Success) { throw "La plantilla no contiene '$objectName'." }

    $block = $match.Value
    $styleMatch = [regex]::Match($block, '<pt:objectStyle\b[^>]*>')
    $logFontMatch = [regex]::Match($block, '<text:logFont\b[^>]*/>')
    $fontMatch = [regex]::Match($block, '<text:fontExt\b[^>]*/>')
    $controlMatch = [regex]::Match($block, '<text:textControl\b[^>]*/>')
    if (-not ($styleMatch.Success -and $logFontMatch.Success -and $fontMatch.Success -and $controlMatch.Success)) {
        throw "La estructura de '$objectName' no se puede actualizar."
    }

    $style = Replace-XmlAttribute $styleMatch.Value 'x' $x
    $style = Replace-XmlAttribute $style 'y' $y
    $style = Replace-XmlAttribute $style 'width' $width
    $style = Replace-XmlAttribute $style 'height' $height
    $font = Replace-XmlAttribute $fontMatch.Value 'size' $fontSize
    $logFont = Replace-XmlAttribute $logFontMatch.Value 'weight' $fontWeight
    $control = Replace-XmlAttribute $controlMatch.Value 'shrink' ([string]$shrink).ToLowerInvariant()
    $control = Replace-XmlAttribute $control 'autoLF' ([string]$autoLF).ToLowerInvariant()

    $block = $block.Remove($controlMatch.Index, $controlMatch.Length).Insert($controlMatch.Index, $control)
    $fontIndex = $block.IndexOf($fontMatch.Value, [System.StringComparison]::Ordinal)
    $block = $block.Remove($fontIndex, $fontMatch.Length).Insert($fontIndex, $font)
    $logFontIndex = $block.IndexOf($logFontMatch.Value, [System.StringComparison]::Ordinal)
    $block = $block.Remove($logFontIndex, $logFontMatch.Length).Insert($logFontIndex, $logFont)
    $styleIndex = $block.IndexOf($styleMatch.Value, [System.StringComparison]::Ordinal)
    $block = $block.Remove($styleIndex, $styleMatch.Length).Insert($styleIndex, $style)

    return $xml.Remove($match.Index, $match.Length).Insert($match.Index, $block)
}

function Set-HeaderBanner([string]$xml) {
    $objectPattern = '(?s)<text:text\b(?:(?!<text:text\b).)*?<pt:expanded\s+objectName="Texto1"[^>]*/>(?:(?!<text:text\b).)*?</text:text>'
    $match = [regex]::Match($xml, $objectPattern)
    if (-not $match.Success) { throw "La plantilla no contiene el encabezado 'Texto1'." }

    $block = $match.Value
    $styleMatch = [regex]::Match($block, '<pt:objectStyle\b[^>]*>')
    $brushMatch = [regex]::Match($block, '<pt:brush\b[^>]*/>')
    if (-not ($styleMatch.Success -and $brushMatch.Success)) { throw 'La estructura del encabezado no se puede actualizar.' }

    $style = Replace-XmlAttribute $styleMatch.Value 'x' '14.4pt'
    $style = Replace-XmlAttribute $style 'y' '4.4pt'
    $style = Replace-XmlAttribute $style 'width' '116pt'
    $style = Replace-XmlAttribute $style 'height' '29.2pt'
    $style = Replace-XmlAttribute $style 'backColor' '#000000'
    $style = Replace-XmlAttribute $style 'backPrintColorNumber' '1'
    $brush = Replace-XmlAttribute $brushMatch.Value 'style' 'SOLID'
    $block = $block.Remove($brushMatch.Index, $brushMatch.Length).Insert($brushMatch.Index, $brush)
    $styleIndex = $block.IndexOf($styleMatch.Value, [System.StringComparison]::Ordinal)
    $block = $block.Remove($styleIndex, $styleMatch.Length).Insert($styleIndex, $style)
    $block = $block -replace 'textColor="#000000" textPrintColorNumber="1"', 'textColor="#FFFFFF" textPrintColorNumber="0"'

    return $xml.Remove($match.Index, $match.Length).Insert($match.Index, $block)
}

$temporaryTemplate = "$OutputTemplate.tmp"
if (Test-Path -LiteralPath $temporaryTemplate) {
    throw "Ya existe el archivo temporal '$temporaryTemplate'."
}

Copy-Item -LiteralPath $InputTemplate -Destination $temporaryTemplate

try {
    $archive = [System.IO.Compression.ZipFile]::Open($temporaryTemplate, [System.IO.Compression.ZipArchiveMode]::Update)
    try {
        $entry = $archive.GetEntry('label.xml')
        if ($null -eq $entry) { throw 'La plantilla no contiene label.xml.' }

        $reader = [System.IO.StreamReader]::new($entry.Open())
        try { $xml = $reader.ReadToEnd() } finally { $reader.Dispose() }

        $xml = Set-HeaderBanner $xml
        # Filas de ancho completo: ningún lote se reduce por competir con la fecha.
        $xml = Set-TextObject $xml 'MATERIA_PRIMA_CUARENTENA' '14.4pt' '37pt' '116pt' '7pt' '6.5pt' '400' $false $false
        $xml = Set-TextObject $xml 'PRODUCTO_CUARENTENA_1' '14.4pt' '46pt' '116pt' '22pt' '9pt' '700' $true $true
        $xml = Set-TextObject $xml 'PRODUCTO_CUARENTENA_2' '14.4pt' '69pt' '116pt' '10pt' '9pt' '700' $true $true
        $xml = Set-TextObject $xml 'PRODUCTO_CUARENTENA_3' '14.4pt' '80pt' '116pt' '10pt' '9pt' '700' $true $true
        $xml = Set-TextObject $xml 'LOTE_TITULO_CUARENTENA' '14.4pt' '95pt' '116pt' '7pt' '6.5pt' '400' $false $false
        $xml = Set-TextObject $xml 'LOTE_CUARENTENA' '14.4pt' '102pt' '116pt' '12pt' '11pt' '700' $true $false
        $xml = Set-TextObject $xml 'FECHA_TITULO_CUARENTENA' '14.4pt' '116pt' '116pt' '7pt' '6.5pt' '400' $false $false
        $xml = Set-TextObject $xml 'FECHA_CUARENTENA' '14.4pt' '123pt' '116pt' '12pt' '11pt' '700' $true $false

        $entry.Delete()
        $newEntry = $archive.CreateEntry('label.xml')
        $writer = [System.IO.StreamWriter]::new($newEntry.Open(), [System.Text.UTF8Encoding]::new($false))
        try { $writer.Write($xml) } finally { $writer.Dispose() }
    } finally {
        $archive.Dispose()
    }

    Move-Item -LiteralPath $temporaryTemplate -Destination $OutputTemplate
} catch {
    if (Test-Path -LiteralPath $temporaryTemplate) {
        Remove-Item -LiteralPath $temporaryTemplate -Force
    }
    throw
}
