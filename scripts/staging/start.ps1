param([switch]$Once)
$ErrorActionPreference = 'Stop'
$staging = 'C:\AleBet\staging'
$ops = $PSScriptRoot
$node = (Get-Command node.exe).Source
$mutex = [Threading.Mutex]::new($false, 'Local\AleBetStagingWeb3200')
if (!$mutex.WaitOne(0)) { exit 0 }
$logs = Join-Path $staging 'logs'
New-Item -ItemType Directory -Force -Path $logs | Out-Null
try {
    do {
        $children = @()
        try {
            foreach ($port in 3200,3201) {
                if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) { throw "Puerto ocupado: $port" }
            }
            & (Join-Path $ops 'db-start.ps1')
            $settings = Get-Content -LiteralPath (Join-Path $staging 'config\active.json') -Raw | ConvertFrom-Json
            foreach ($id in $settings.client,$settings.server) {
                if ($id -notmatch '^[a-z0-9][a-z0-9-]*$') { throw 'Identificador de versión inválido.' }
            }
            $backend = Join-Path $staging "releases\$($settings.server)"
            $frontend = Join-Path $staging "releases\$($settings.client)\client"
            $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
            foreach ($part in 'api','web') {
                $arguments = if ($part -eq 'api') { @('runtime.mjs','serve',$backend) } else { @('gateway.mjs',$frontend) }
                $children += Start-Process $node -ArgumentList $arguments -WorkingDirectory $ops -WindowStyle Hidden -PassThru -RedirectStandardOutput "$logs\$part-$stamp.log" -RedirectStandardError "$logs\$part-$stamp.err"
            }
            do { Start-Sleep -Seconds 3 } until ($children[0].HasExited -or $children[1].HasExited)
        } catch {
            Add-Content -LiteralPath "$logs\supervisor.log" -Value "$(Get-Date -Format o) $($_.Exception.Message)"
        } finally {
            foreach ($child in $children) { if (!$child.HasExited) { $child.Kill(); $child.WaitForExit() } }
        }
        if (!$Once) { Start-Sleep -Seconds 10 }
    } until ($Once)
} finally { $mutex.ReleaseMutex(); $mutex.Dispose() }
