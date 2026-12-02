[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)][ValidateNotNullOrEmpty()][string]$SourceTemplatePath = 'C:\AleBet\labels\CUARENTENA.lbx',
    [Parameter(Mandatory = $false)][ValidateNotNullOrEmpty()][string]$OutputTemplatePath = 'C:\AleBet\labels\CUARENTENA-v2.lbx',
    [switch]$Compact,
    [switch]$Force
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$ptNamespace = 'http://schemas.brother.info/ptouch/2007/lbx/main'
$textNamespace = 'http://schemas.brother.info/ptouch/2007/lbx/text'

function New-TextObject {
    param(
        [Parameter(Mandatory = $true)][System.Xml.XmlDocument]$Document,
        [Parameter(Mandatory = $true)][string]$Name,
        [Parameter(Mandatory = $true)][decimal]$X,
        [Parameter(Mandatory = $true)][decimal]$Y,
        [Parameter(Mandatory = $true)][decimal]$Width,
        [Parameter(Mandatory = $true)][decimal]$Height,
        [Parameter(Mandatory = $true)][string]$Value,
        [Parameter(Mandatory = $true)][decimal]$FontSize,
        [Parameter(Mandatory = $true)][int]$Weight,
        [Parameter(Mandatory = $true)][bool]$Shrink
    )

    $fragment = $Document.CreateDocumentFragment()
    $escapedValue = [System.Security.SecurityElement]::Escape($Value)
    $shrinkValue = $Shrink.ToString().ToLowerInvariant()
    $fragment.InnerXml = @"
<text:text xmlns:pt="$ptNamespace" xmlns:text="$textNamespace">
  <pt:objectStyle x="${X}pt" y="${Y}pt" width="${Width}pt" height="${Height}pt" backColor="#FFFFFF" backPrintColorNumber="0" ropMode="COPYPEN" angle="0" anchor="TOPLEFT" flip="NONE">
    <pt:pen style="NULL" widthX="0.5pt" widthY="0.5pt" color="#000000" printColorNumber="1" />
    <pt:brush style="NULL" color="#000000" printColorNumber="1" id="0" />
    <pt:expanded objectName="$Name" ID="0" lock="0" templateMergeTarget="LABELLIST" templateMergeType="NONE" templateMergeID="0" linkStatus="NONE" linkID="0" />
  </pt:objectStyle>
  <text:ptFontInfo>
    <text:logFont name="Montserrat" width="0" italic="false" weight="$Weight" charSet="0" pitchAndFamily="2" />
    <text:fontExt effect="NOEFFECT" underline="0" strikeout="0" size="${FontSize}pt" orgSize="28.8pt" textColor="#000000" textPrintColorNumber="1" />
  </text:ptFontInfo>
  <text:textControl control="FREE" clipFrame="true" aspectNormal="true" shrink="$shrinkValue" autoLF="false" avoidImage="false" />
  <text:textAlign horizontalAlignment="CENTER" verticalAlignment="CENTER" inLineAlignment="BASELINE" />
  <text:textStyle vertical="false" nullBlock="false" charSpace="0" lineSpace="0" orgPoint="${FontSize}pt" combinedChars="false" />
  <pt:data>$escapedValue</pt:data>
</text:text>
"@

    return $fragment.FirstChild
}

if (-not (Test-Path -LiteralPath $SourceTemplatePath -PathType Leaf)) {
    throw "No se encontró la plantilla origen: $SourceTemplatePath"
}

if ((Test-Path -LiteralPath $OutputTemplatePath) -and -not $Force) {
    throw "La plantilla destino ya existe: $OutputTemplatePath. Usá -Force para regenerarla."
}

$outputDirectory = Split-Path -Parent $OutputTemplatePath
if (-not (Test-Path -LiteralPath $outputDirectory -PathType Container)) {
    throw "No existe la carpeta destino: $outputDirectory"
}

$tempDirectory = Join-Path ([System.IO.Path]::GetTempPath()) ("cuarentena-v2-" + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tempDirectory | Out-Null
$tempTemplatePath = Join-Path $tempDirectory 'CUARENTENA-v2.lbx'

try {
    Copy-Item -LiteralPath $SourceTemplatePath -Destination $tempTemplatePath
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem

    $archive = [System.IO.Compression.ZipFile]::Open($tempTemplatePath, [System.IO.Compression.ZipArchiveMode]::Update)
    try {
        $labelEntry = $archive.GetEntry('label.xml')
        if ($null -eq $labelEntry) { throw 'La plantilla origen no contiene label.xml.' }

        $reader = [System.IO.StreamReader]::new($labelEntry.Open())
        try { $labelXml = $reader.ReadToEnd() } finally { $reader.Dispose() }

        $xml = [System.Xml.XmlDocument]::new()
        $xml.PreserveWhitespace = $true
        $xml.LoadXml($labelXml)
        $namespaces = [System.Xml.XmlNamespaceManager]::new($xml.NameTable)
        $namespaces.AddNamespace('pt', $ptNamespace)
        $namespaces.AddNamespace('text', $textNamespace)

        $objects = $xml.SelectSingleNode('//pt:objects', $namespaces)
        if ($null -eq $objects) { throw 'La plantilla origen no contiene el contenedor de objetos.' }

        $legacyField = $xml.SelectSingleNode('//pt:expanded[@objectName="DATOS_CUARENTENA"]/../..', $namespaces)
        if ($null -eq $legacyField) { throw "La plantilla origen no contiene el campo 'DATOS_CUARENTENA'." }
        [void]$objects.RemoveChild($legacyField)

        # Diseño 2: jerarquía tipográfica y grupos visuales fijos. La variante
        # compacta reserva más alto al producto sin alterar la medida del rollo.
        $productLayout = if ($Compact) {
            @{ StartY = 42.0; Step = 9.0; LineHeight = 8.0; Lines = 4; FontSize = 7.0; LoteTitleY = 79.0; LoteY = 86.0; FechaTitleY = 99.0; FechaY = 106.0 }
        } else {
            @{ StartY = 44.0; Step = 11.0; LineHeight = 10.0; Lines = 3; FontSize = 9.0; LoteTitleY = 80.0; LoteY = 87.0; FechaTitleY = 101.0; FechaY = 108.0 }
        }
        $definitions = @(
            @{ Name = 'MATERIA_PRIMA_CUARENTENA'; X = 14.4; Y = 35.0; Width = 116.0; Height = 8.0; Value = 'MATERIA PRIMA'; FontSize = 7.0; Weight = 400; Shrink = $false },
            @{ Name = 'LOTE_TITULO_CUARENTENA'; X = 14.4; Y = $productLayout.LoteTitleY; Width = 116.0; Height = 7.0; Value = 'LOTE'; FontSize = 7.0; Weight = 400; Shrink = $false },
            @{ Name = 'LOTE_CUARENTENA'; X = 14.4; Y = $productLayout.LoteY; Width = 116.0; Height = 10.0; Value = '0000'; FontSize = 9.0; Weight = 700; Shrink = $true },
            @{ Name = 'FECHA_TITULO_CUARENTENA'; X = 14.4; Y = $productLayout.FechaTitleY; Width = 116.0; Height = 7.0; Value = 'FECHA'; FontSize = 7.0; Weight = 400; Shrink = $false },
            @{ Name = 'FECHA_CUARENTENA'; X = 14.4; Y = $productLayout.FechaY; Width = 116.0; Height = 10.0; Value = '00/00/0000'; FontSize = 9.0; Weight = 700; Shrink = $true }
        )

        for ($lineIndex = 1; $lineIndex -le $productLayout.Lines; $lineIndex++) {
            $definitions += @{
                Name = "PRODUCTO_CUARENTENA_$lineIndex"
                X = 14.4
                Y = $productLayout.StartY + (($lineIndex - 1) * $productLayout.Step)
                Width = 116.0
                Height = $productLayout.LineHeight
                Value = if ($lineIndex -eq 1) { 'ETIQUETA PRODUCTO' } else { ' ' }
                FontSize = $productLayout.FontSize
                Weight = 700
                Shrink = $false
            }
        }

        foreach ($definition in $definitions) {
            [void]$objects.AppendChild((New-TextObject -Document $xml @definition))
        }

        $labelEntry.Delete()
        $newEntry = $archive.CreateEntry('label.xml', [System.IO.Compression.CompressionLevel]::Optimal)
        $writer = [System.IO.StreamWriter]::new($newEntry.Open(), [System.Text.UTF8Encoding]::new($false))
        try { $xml.Save($writer) } finally { $writer.Dispose() }
    } finally {
        $archive.Dispose()
    }

    Copy-Item -LiteralPath $tempTemplatePath -Destination $OutputTemplatePath -Force
    Write-Output "Plantilla creada: $OutputTemplatePath"
} finally {
    if (Test-Path -LiteralPath $tempDirectory) {
        Remove-Item -LiteralPath $tempDirectory -Recurse -Force
    }
}
