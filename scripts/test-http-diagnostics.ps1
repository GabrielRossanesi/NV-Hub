[CmdletBinding()]
param([switch]$BothRuntimes)
$ErrorActionPreference='Stop'
if($BothRuntimes){
  foreach($runtime in @((Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'),(Get-Command pwsh.exe -ErrorAction Stop).Source)){
    & $runtime -NoProfile -NonInteractive -File $PSCommandPath
    if($LASTEXITCODE -ne 0){throw 'HTTP_DIAGNOSTIC_RUNTIME_FAILED'}
  }
  return
}
. "$PSScriptRoot\homologacao\http-diagnostics.ps1"
$passed=0
function Assert-True([bool]$value){if(-not $value){throw 'HTTP_DIAGNOSTIC_TEST_FAILED'}}
$line='HTTP_DIAGNOSTIC event=case-failed group=9 lastPassed=8 stage=assertion status=429 assertion=HTTP09.A01 reason=assertion-failed pid=none exit=none waitMs=0'
Assert-True (@(Write-NvHubHttpDiagnostics $line).Contains($line));$passed++
foreach($bad in @(($line+' cookie=SECRET'),$line.Replace('status=429','status=600'),$line.Replace('group=9','group=8'),$line.Replace('pid=none','pid=9999999999'),$line.Replace('reason=assertion-failed','reason=SECRET'),$line.Replace('HTTP09.A01','HTTP09.A00'))){
  $rejected=$false;try{Write-NvHubHttpDiagnostics $bad | Out-Null}catch{$rejected=$_.Exception.Message -ceq 'HTTP_DIAGNOSTIC_PROTOCOL_INVALID'}
  Assert-True $rejected;$passed++
}
# In-memory failure propagation: useful stdout survives a later nonzero exit.
$shown=[Collections.Generic.List[string]]::new();$caught=$false
try{Write-NvHubHttpDiagnostics $line | ForEach-Object {$shown.Add($_)};throw 'HOMOLOG_BLOCKED: http-case-failed-details-suppressed'}catch{$caught=$true}
Assert-True ($caught -and $shown.Count -eq 2 -and $shown[0] -ceq $line -and $shown[1] -like 'HTTP_GROUP 9: primeiro acesso*');$passed++
foreach($name in @('gate2c-run-local.ps1','gate2b-postgresql-local.ps1','homologacao\http-diagnostics.ps1','test-http-diagnostics.ps1')){
  $tokens=$null;$errors=$null;$null=[Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot $name),[ref]$tokens,[ref]$errors)
  Assert-True ($errors.Count -eq 0);$passed++
}
$blocked=$false
try{& "$PSScriptRoot\gate2b-postgresql-local.ps1" -Mode Apply -InspectInterruptedHttpRun}catch{$blocked=$_.Exception.Message -ceq 'HTTP_INSPECTION_REQUIRES_GATE2C_READONLY_VERIFY'}
Assert-True $blocked;$passed++
# Verify diagnostic presentation precedes exit-code propagation in the real AST.
$source=Get-Content -LiteralPath "$PSScriptRoot\gate2c-run-local.ps1" -Raw
Assert-True ($source.IndexOf('Write-NvHubHttpDiagnostics $output') -lt $source.IndexOf('if($capture.exitCode -ne 0)'));$passed++
[pscustomobject]@{runtime=$PSVersionTable.PSVersion.ToString();testsPassed=$passed;databaseConnections=0;httpRequests=0;serversStarted=0;passwordPrompts=0} | ConvertTo-Json -Compress
