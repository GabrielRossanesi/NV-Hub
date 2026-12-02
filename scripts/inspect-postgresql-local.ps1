# Somente leitura no PostgreSQL. A senha fica no prompt oculto do psql.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\inspect-postgresql-local-validation.ps1"
$taskRoot = Split-Path -Parent $PSScriptRoot
$pgBin = 'C:\Program Files\PostgreSQL\16\bin'
$pgData = 'C:\Program Files\PostgreSQL\16\data'
$expectedIdentity = '7616508317758416964'
$service = Get-CimInstance Win32_Service -Filter "Name='postgresql-x64-16'"
if ($service.State -ne 'Running' -or $service.PathName -notlike '*PostgreSQL\16\bin\pg_ctl.exe*' -or $service.PathName -notlike '*PostgreSQL\16\data*') { throw 'Instancia Windows divergente.' }
$postmasterPid = [int](Get-Content -LiteralPath "$pgData\postmaster.pid" -TotalCount 1)
$listeners = @(Get-NetTCPConnection -LocalPort 5432 -State Listen)
if ($listeners.Count -eq 0 -or @($listeners | Where-Object OwningProcess -ne $postmasterPid).Count -gt 0) { throw 'Porta nao pertence ao postmaster esperado.' }
$control = & "$pgBin\pg_controldata.exe" $pgData
if ($LASTEXITCODE -ne 0 -or -not ($control -match $expectedIdentity)) { throw 'Identidade fisica divergente.' }
# Nao aproveitar credenciais, service files ou opcoes PG herdadas pelo shell.
$savedPg = @{}
Get-ChildItem Env:PG* | ForEach-Object { $savedPg[$_.Name] = $_.Value; Remove-Item -LiteralPath "Env:$($_.Name)" }
try {
  $env:PGOPTIONS = '-c default_transaction_read_only=on -c statement_timeout=15000 -c lock_timeout=3000'
  $env:PGCONNECT_TIMEOUT = '5'
  $env:PGCLIENTENCODING = 'UTF8'
  # Decodificacao explicita, independente de OEM/ANSI/Console.OutputEncoding
  # do Windows PowerShell 5.1 ou PowerShell 7. Stdin/stderr continuam no console
  # para o prompt oculto -W; apenas stdout JSON e capturado.
  $startInfo = [System.Diagnostics.ProcessStartInfo]::new()
  $startInfo.FileName = "$pgBin\psql.exe"
  $startInfo.UseShellExecute = $false
  $startInfo.RedirectStandardOutput = $true
  $startInfo.StandardOutputEncoding = [System.Text.UTF8Encoding]::new($false, $true)
  $startInfo.Arguments = '-X -W -q -A -t -h 127.0.0.1 -p 5432 -U postgres -d postgres -v ON_ERROR_STOP=1 -P pager=off -P footer=off -f "' + "$PSScriptRoot\inspect-postgresql-local.sql" + '"'
  $inspection = [System.Diagnostics.Process]::new()
  $inspection.StartInfo = $startInfo
  try {
    if (-not $inspection.Start()) { throw 'psql nao iniciou.' }
    $json = $inspection.StandardOutput.ReadToEnd()
    $inspection.WaitForExit()
    if ($inspection.ExitCode -ne 0) { throw 'Inspecao SQL nao concluida; nenhum bootstrap executado.' }
  } finally { $inspection.Dispose() }
  $result = ConvertFrom-NvHubInspectionJson -Json $json
  $outputDir = Join-Path $taskRoot '.homologacao'
  New-Item -ItemType Directory -Force -Path $outputDir | Out-Null
  $outputPath = Join-Path $outputDir 'local-inspection.json'
  [System.IO.File]::WriteAllText($outputPath, ($result | ConvertTo-Json -Depth 12), [System.Text.UTF8Encoding]::new($false))
  Write-Host "Inspecao somente leitura salva em $outputPath; senha nao persistida."
} finally {
  Get-ChildItem Env:PG* | ForEach-Object { Remove-Item -LiteralPath "Env:$($_.Name)" }
  foreach ($key in $savedPg.Keys) { Set-Item -LiteralPath "Env:$key" -Value $savedPg[$key] }
}
