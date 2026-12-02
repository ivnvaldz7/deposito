$ErrorActionPreference = 'Stop'
$pg = 'C:\Program Files\PostgreSQL\16\bin'
$cluster = 'C:\AleBet\staging\postgres'
$data = Join-Path $cluster 'data'
if ((Get-Content -LiteralPath (Join-Path $data 'PG_VERSION') -Raw).Trim() -ne '16') {
    throw 'Falta la instancia PostgreSQL 16 de pruebas.'
}
# Read the effective configuration before starting or accepting any server.
foreach ($setting in @{ port = '5445'; listen_addresses = '127.0.0.1'; cluster_name = 'alebet_staging' }.GetEnumerator()) {
    $value = & "$pg\postgres.exe" -D $data -C $setting.Key
    if ($LASTEXITCODE -ne 0 -or $value -ne $setting.Value) { throw "Configuración de staging inválida: $($setting.Key)" }
}
& "$pg\pg_ctl.exe" -D $data status *> $null
if ($LASTEXITCODE -ne 0) {
    & "$pg\pg_ctl.exe" -D $data -l (Join-Path $cluster 'postgres.log') -w start
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo arrancar PostgreSQL de pruebas.' }
}
& "$pg\pg_isready.exe" -h 127.0.0.1 -p 5445 -d platform_staging -U platform_staging_app -q
if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL de pruebas no acepta conexiones.' }
