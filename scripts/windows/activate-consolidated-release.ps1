param([Parameter(Mandatory = $true)][string]$PackagePath, [switch]$CheckOnly)
$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$package = (Resolve-Path -LiteralPath $PackagePath).Path
Set-Location -LiteralPath $repo
. (Join-Path $repo 'scripts\windows\prod-common.ps1')
$record = Get-Content -LiteralPath (Join-Path $package 'release.json') -Raw | ConvertFrom-Json
if ([IO.Path]::GetFullPath($record.root) -ine $repo) { throw 'El paquete pertenece a otro repositorio' }
$server = Join-Path $repo 'apps\platform\server\dist\deposito\routes'
$client = Join-Path $repo 'apps\platform\client\dist'
$entry = Join-Path $repo 'apps\platform\server\dist\index.js'
$pidFile = 'C:\AleBet\platform.pid'
$taskName = 'LOGISTICA - Server'
function Assert-Hash([string]$File, [string]$Hash) {
    if ((Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash -ine $Hash) { throw "Cambió el artefacto congelado: $File" }
}
function Start-Checked {
    $started = [DateTime]::UtcNow
    & schtasks.exe /Run /TN $taskName | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo iniciar la tarea supervisora' }
    if ($null -eq (Wait-AleBetHealth -Uri 'http://127.0.0.1:3000/api/health' -TimeoutSeconds 90 -RequestTimeoutSeconds 2 -PollIntervalMilliseconds 500)) { throw 'El servidor no alcanzó health OK' }
    [int]$newProcessId = (Get-Content -LiteralPath $pidFile -Raw).Trim()
    if ($newProcessId -eq $oldProcessId -or (Get-Item -LiteralPath $pidFile).LastWriteTimeUtc -lt $started) { throw 'No se confirmó un proceso nuevo' }
    if (-not (Test-AleBetOwnedNodeProcess -ProcessId $newProcessId -EntryPath $entry -OwnerFile "$pidFile.owner.json")) { throw 'No se validó ownership del servidor' }
    Assert-AleBetSingleListener -Connections @(Get-AleBetListeningConnections -Port 3000) -ExpectedProcessId $newProcessId -ExpectedAddress '0.0.0.0' -Port 3000
    if ([string](Get-ScheduledTask -TaskName $taskName).State -ne 'Running') { throw 'La supervisora no está Running' }
    return $newProcessId
}
$principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $CheckOnly -and -not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Abrí PowerShell como administrador para activar este paquete. No se modificó la aplicación.' }
$expected = @('index.js', 'index.js.map', 'index.d.ts', 'index.d.ts.map')
if ($record.serverFiles.Count -ne 4) { throw 'Inventario de servidor inesperado' }
foreach ($file in $record.serverFiles) {
    if ($file.file -notin $expected) { throw 'Archivo fuera del alcance' }
    Assert-Hash (Join-Path $server $file.file) $file.liveHash
    Assert-Hash (Join-Path (Join-Path $package 'server\deposito\routes') $file.file) $file.candidateHash
}
& node --check (Join-Path $package 'server\deposito\routes\index.js')
if ($LASTEXITCODE -ne 0) { throw 'Ruta compilada inválida' }
& node (Join-Path $repo 'scripts\publish-consolidated-client.mjs') $package
if ($LASTEXITCODE -ne 0) { throw 'Preflight del cliente rechazado' }
$task = Get-ScheduledTask -TaskName $taskName
Assert-AleBetServerTaskConfiguration -Task $task -StartScriptPath (Join-Path $repo 'scripts\windows\start-prod.ps1') -ConfigPath 'C:\AleBet\config\production.env'
if ($CheckOnly) { Write-Host 'PRECHECK OK: paquete aislado; producción sin modificar.'; return }
[int]$oldProcessId = (Get-Content -LiteralPath $pidFile -Raw).Trim()
if (-not (Test-AleBetOwnedNodeProcess -ProcessId $oldProcessId -EntryPath $entry -OwnerFile "$pidFile.owner.json")) { throw 'No se pudo confirmar ownership del proceso actual' }
$backup = Join-Path 'C:\AleBet\releases' ('consolidacion-backup-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path (Join-Path $backup 'server'), (Join-Path $backup 'client\.vite') | Out-Null
foreach ($file in $record.serverFiles) { Copy-Item -LiteralPath (Join-Path $server $file.file) -Destination (Join-Path (Join-Path $backup 'server') $file.file) }
foreach ($file in @('index.html', '.vite\manifest.json', '.vite\public-files.json')) { Copy-Item -LiteralPath (Join-Path $client $file) -Destination (Join-Path (Join-Path $backup 'client') $file) }
$stopping = $false
try {
    $stopping = $true
    Stop-AleBetScheduledTaskIfRunning -TaskName $taskName -TimeoutSeconds 35 | Out-Null
    & (Join-Path $repo 'scripts\windows\stop-prod.ps1') -PidFile $pidFile
    Assert-AleBetPortAvailable -Port 3000
    foreach ($file in $record.serverFiles) { Copy-Item -LiteralPath (Join-Path (Join-Path $package 'server\deposito\routes') $file.file) -Destination (Join-Path $server $file.file) -Force }
    $newProcessId = Start-Checked
    & node (Join-Path $repo 'scripts\publish-consolidated-client.mjs') $package --apply
    if ($LASTEXITCODE -ne 0) { throw 'Falló publicación del cliente' }
    foreach ($file in $record.serverFiles) { Assert-Hash (Join-Path $server $file.file) $file.candidateHash }
    foreach ($item in $record.clientCandidate) { Assert-Hash (Join-Path $client $item.relative) $item.hash }
    [ordered]@{ success=$true; pid=$newProcessId; backup=$backup; at=[DateTime]::UtcNow.ToString('o') } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $package 'activation-result.json') -Encoding UTF8
    Write-Host "PUBLICADO: consolidación y retiro de multiinsumo. Health OK. PID $newProcessId. Backup: $backup"
} catch {
    $failure = $_.Exception.Message
    if ($stopping) {
        Stop-AleBetScheduledTaskIfRunning -TaskName $taskName -TimeoutSeconds 35 | Out-Null
        & (Join-Path $repo 'scripts\windows\stop-prod.ps1') -PidFile $pidFile
        foreach ($file in $record.serverFiles) { Copy-Item -LiteralPath (Join-Path (Join-Path $backup 'server') $file.file) -Destination (Join-Path $server $file.file) -Force }
        foreach ($file in @('index.html', '.vite\manifest.json', '.vite\public-files.json')) { Copy-Item -LiteralPath (Join-Path (Join-Path $backup 'client') $file) -Destination (Join-Path $client $file) -Force }
        $null = Start-Checked
    }
    throw "No se activó la consolidación y retiro de multiinsumo; se restauró la versión anterior. $failure"
}

