[CmdletBinding()]
param([switch]$BothRuntimes)
$ErrorActionPreference='Stop'
if($BothRuntimes){
  foreach($runtime in @((Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'),(Get-Command pwsh.exe -ErrorAction Stop).Source)){
    & $runtime -NoProfile -NonInteractive -File $PSCommandPath
    if($LASTEXITCODE -ne 0){throw 'GATE2C_RUNTIME_TEST_FAILED'}
  }
  return
}
$passed=0
foreach($name in @('gate2c-postgresql-local.ps1','gate2c-run-local.ps1','gate2b-postgresql-local.ps1','grant-gate2c-runtime.ps1')){
  $tokens=$null;$errors=$null
  $null=[Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot $name),[ref]$tokens,[ref]$errors)
  if($errors.Count){throw ('GATE2C_PARSE_FAILED: '+$name)}
  $passed++
}
$ids=@{RunId=[Guid]'33333333-3333-4333-8333-333333333333';ApprovalId=[Guid]'22222222-2222-4222-8222-222222222222'}
function Assert-Rejected([scriptblock]$Action,[string]$Expected){
  $caught=$false
  try{& $Action}catch{if($_.Exception.Message -notlike ('*'+$Expected+'*')){throw};$caught=$true}
  if(-not $caught){throw 'GATE2C_GUARD_DID_NOT_REJECT'}
}
Assert-Rejected {& "$PSScriptRoot\gate2c-run-local.ps1" -Operation Integration @ids} 'GATE2C_EXPLICIT_AUTHORIZATION_REQUIRED';$passed++
Assert-Rejected {& "$PSScriptRoot\gate2c-run-local.ps1" -Operation Integration @ids -AuthorizedGate2C} 'GATE2C_SEPARATE_FAULT_INJECTION_AUTHORIZATION_REQUIRED';$passed++
Assert-Rejected {& "$PSScriptRoot\gate2c-run-local.ps1" -Operation Http @ids -AuthorizedGate2C -AuthorizedFaultInjection} 'GATE2C_FAULT_INJECTION_SCOPE_INVALID';$passed++
Assert-Rejected {& "$PSScriptRoot\gate2c-run-local.ps1" -Operation CleanupPlan @ids -AuthorizedGate2C} 'GATE2C_CLEANUP_PLAN_READONLY';$passed++
Assert-Rejected {& "$PSScriptRoot\gate2b-postgresql-local.ps1" -Mode Apply -Gate2CReadOnly} 'Gate2CReadOnly exige Verify';$passed++
Assert-Rejected {& "$PSScriptRoot\grant-gate2c-runtime.ps1" -ApprovalId $ids.ApprovalId} 'GATE2C_RUNTIME_GRANTS_AUTHORIZATION_REQUIRED';$passed++
[pscustomobject]@{runtime=$PSVersionTable.PSVersion.ToString();testsPassed=$passed;databaseConnections=0;postgresqlWrites=0;passwordPrompts=0} | ConvertTo-Json -Compress
