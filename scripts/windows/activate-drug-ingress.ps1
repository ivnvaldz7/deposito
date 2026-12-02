[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Abrí PowerShell como administrador y volvé a ejecutar este script. No se modificó el servidor.'
}

. (Join-Path $PSScriptRoot 'prod-common.ps1')
$repo = Get-AleBetRepoRoot
$dist = Join-Path $repo 'apps\platform\server\dist'
$candidate = Join-Path $repo '.tmp\drug-ingress-release'
$entry = Join-Path $dist 'index.js'
$pidFile = 'C:\AleBet\platform.pid'
$ownerFile = "$pidFile.owner.json"
$taskName = 'LOGISTICA - Server'
$taskPath = '\'
$configPath = 'C:\AleBet\config\production.env'
$files = @(
    @{ Path='deposito\routes\ingresos.js'; Live='03B755BB476F58EE0CF5B7D3CED3321CAF8262F44422F24DFA05B04A0E74D679'; Candidate='E8E0ACBA85282783D27DD8066CC1620FBD36A64B7DAF9AA3727E0C75F3F64DA4' },
    @{ Path='deposito\services\droga-inventory-service.js'; Live='8BA440CEBE7248A64993A9C0D7DB99D4983DDBB4027C7A2E7A7D55DBAEFE0355'; Candidate='8FC1B5599DE12B72ECD063DF927A3814215B51D8B9BE34EA87A2D71995A12450' },
    @{ Path='deposito\services\orden-stock-service.js'; Live='BC69A704811178D9BFFAE671C727EDAD9A9F23849970D91D3DF293557A33B1DB'; Candidate='3555FE2FD9CE538531CEC031ADBFF3546629D42DA62F3187D94A13B39DFB98CF' },
    @{ Path='deposito\routes\ingresos.js.map'; Live='ACB96AF66145E325D8013E7437954207E7A4AE26C11C60900DC4C0C0ED9A729E'; Candidate='AB8E7F2B2C0F6A754E045F300756D9FAEA4A2797659345B3BEB24DF9562702AC' },
    @{ Path='deposito\services\droga-inventory-service.js.map'; Live='4B28406083EEA12FBE3805EE5A755ED2DC9608B6D948E80CC4D1AA2AD5971666'; Candidate='97C3725F0249ECBF052FB3003C09ED9EC5EE3F9FDA68D32ACC9B7B122B6595F4' },
    @{ Path='deposito\services\orden-stock-service.js.map'; Live='2BB84CCC260D4CB62B9FE62C26ED012D30D0A9C86375438F97C710ACE6E92EA4'; Candidate='63DCD8EEF79934F23DBC2943ECC766DE0E329B9EC814B43C9A4043E28A863D43' }
)

function Start-CheckedServer {
    param([string]$ExpectedHashKey, [int]$PreviousPid)
    $startTime = [DateTime]::UtcNow
    & schtasks.exe /Run /TN $taskName | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo iniciar la tarea supervisora.' }
    $health = Wait-AleBetHealth -Uri 'http://127.0.0.1:3000/api/health' -TimeoutSeconds 210 -RequestTimeoutSeconds 2 -PollIntervalMilliseconds 500
    if ($null -eq $health) { throw 'El servidor no alcanzó health OK; revisar C:\AleBet\logs.' }
    if (-not (Test-Path -LiteralPath $pidFile -PathType Leaf) -or -not (Test-Path -LiteralPath $ownerFile -PathType Leaf)) { throw 'Falta la identificación del nuevo servidor.' }
    if ((Get-Item -LiteralPath $pidFile).LastWriteTimeUtc -lt $startTime -or (Get-Item -LiteralPath $ownerFile).LastWriteTimeUtc -lt $startTime) { throw 'El PID o la evidencia de propiedad no corresponden al nuevo arranque.' }
    [int]$newPid = 0
    if (-not [int]::TryParse((Get-Content -LiteralPath $pidFile -Raw).Trim(), [ref]$newPid) -or $newPid -le 0 -or $newPid -eq $PreviousPid) { throw 'El PID del nuevo servidor es inválido.' }
    if (-not (Test-AleBetOwnedNodeProcess -ProcessId $newPid -EntryPath $entry -OwnerFile $ownerFile)) { throw 'No se pudo verificar la propiedad del nuevo servidor.' }
    Assert-AleBetSingleListener -Connections @(Get-AleBetListeningConnections -Port 3000) -ExpectedProcessId $newPid -ExpectedAddress '0.0.0.0' -Port 3000
    if ([string](Get-ScheduledTask -TaskPath $taskPath -TaskName $taskName -ErrorAction Stop).State -ne 'Running') { throw 'La tarea supervisora no está ejecutándose.' }
    foreach ($item in $files) {
        if ((Get-FileHash -LiteralPath (Join-Path $dist $item.Path) -Algorithm SHA256).Hash -ne $item[$ExpectedHashKey]) { throw "El archivo activo no coincide con el esperado: $($item.Path)" }
    }
    return $newPid
}

$task = Get-ScheduledTask -TaskPath $taskPath -TaskName $taskName -ErrorAction Stop
Assert-AleBetServerTaskConfiguration -Task $task -StartScriptPath (Join-Path $PSScriptRoot 'start-prod.ps1') -ConfigPath $configPath
if ([string]$task.State -ne 'Running') { throw 'La tarea no está en estado Running. No se modificó el servidor.' }
if (-not (Test-Path -LiteralPath $pidFile -PathType Leaf)) { throw 'Falta el PID productivo. No se modificó el servidor.' }
[int]$oldPid = 0
if (-not [int]::TryParse((Get-Content -LiteralPath $pidFile -Raw).Trim(), [ref]$oldPid) -or $oldPid -le 0) { throw 'El PID productivo es inválido.' }
if (-not (Test-AleBetOwnedNodeProcess -ProcessId $oldPid -EntryPath $entry -OwnerFile $ownerFile)) { throw 'No se pudo verificar la propiedad del servidor. No se detuvo ningún proceso.' }
Assert-AleBetSingleListener -Connections @(Get-AleBetListeningConnections -Port 3000) -ExpectedProcessId $oldPid -ExpectedAddress '0.0.0.0' -Port 3000
if ($null -eq (Wait-AleBetHealth -Uri 'http://127.0.0.1:3000/api/health' -TimeoutSeconds 5)) { throw 'El servidor actual no pasó health. No se modificó.' }
foreach ($item in $files) {
    $livePath = Join-Path $dist $item.Path
    $candidatePath = Join-Path $candidate $item.Path
    if ((Get-FileHash -LiteralPath $livePath -Algorithm SHA256).Hash -ne $item.Live) { throw "Cambió la versión activa de $($item.Path). No se modificó el servidor." }
    if ((Get-FileHash -LiteralPath $candidatePath -Algorithm SHA256).Hash -ne $item.Candidate) { throw "Cambió el archivo candidato $($item.Path). No se modificó el servidor." }
    if ($item.Path.EndsWith('.js')) {
        & node --check $candidatePath
        if ($LASTEXITCODE -ne 0) { throw "JavaScript inválido: $($item.Path)" }
    }
}

$backup = Join-Path $repo ('.tmp\drug-ingress-backup-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $backup | Out-Null
foreach ($item in $files) {
    $destination = Join-Path $backup $item.Path
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $destination) | Out-Null
    Copy-Item -LiteralPath (Join-Path $dist $item.Path) -Destination $destination
    if ((Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash -ne $item.Live) { throw "Respaldo inválido: $($item.Path)" }
}

$taskStopped = $false
$filesTouched = $false
try {
    $taskStopped = $true
    Stop-AleBetScheduledTaskIfRunning -TaskName $taskName -TimeoutSeconds 45 | Out-Null
    & (Join-Path $PSScriptRoot 'stop-prod.ps1') -PidFile $pidFile
    Assert-AleBetPortAvailable -Port 3000
    $filesTouched = $true
    foreach ($item in $files) { Copy-Item -LiteralPath (Join-Path $candidate $item.Path) -Destination (Join-Path $dist $item.Path) -Force }
    $newPid = Start-CheckedServer -ExpectedHashKey 'Candidate' -PreviousPid $oldPid
    Write-Host "Servidor actualizado y saludable. PID $newPid. Respaldo: $backup"
    Write-Host 'Ingresos de drogas: servidor actualizado. Recargá la app y comprobá el formulario antes de registrar un ingreso real.'
} catch {
    $failure = $_.Exception.Message
    Write-Warning "Falló la activación: $failure"
    if ($taskStopped) {
        try {
            $currentTask = Get-ScheduledTask -TaskPath $taskPath -TaskName $taskName -ErrorAction Stop
            $oldServerStillRunning = -not $filesTouched -and [string]$currentTask.State -eq 'Running' -and (Test-AleBetOwnedNodeProcess -ProcessId $oldPid -EntryPath $entry -OwnerFile $ownerFile) -and $null -ne (Wait-AleBetHealth -Uri 'http://127.0.0.1:3000/api/health' -TimeoutSeconds 5)
            if ($oldServerStillRunning) {
                Write-Warning "La versión anterior continúa saludable. PID $oldPid."
            } else {
                Stop-AleBetScheduledTaskIfRunning -TaskName $taskName -TimeoutSeconds 45 | Out-Null
                & (Join-Path $PSScriptRoot 'stop-prod.ps1') -PidFile $pidFile
                Assert-AleBetPortAvailable -Port 3000
                if ($filesTouched) { foreach ($item in $files) { Copy-Item -LiteralPath (Join-Path $backup $item.Path) -Destination (Join-Path $dist $item.Path) -Force } }
                $restoredPid = Start-CheckedServer -ExpectedHashKey 'Live' -PreviousPid $oldPid
                Write-Warning "Versión anterior restaurada y saludable. PID $restoredPid."
            }
        } catch {
            Write-Error "No se pudo completar la recuperación automática: $($_.Exception.Message). Respaldo: $backup. Revisar C:\AleBet\logs."
        }
    }
    throw "No se aplicó la actualización de ingresos: $failure"
}
