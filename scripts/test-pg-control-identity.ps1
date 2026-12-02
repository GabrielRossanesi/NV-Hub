[CmdletBinding()]
param([switch]$BothRuntimes)
$ErrorActionPreference='Stop'
if($BothRuntimes){
  $pwsh=(Get-Command pwsh.exe -ErrorAction SilentlyContinue).Source
  if(-not $pwsh){$pwsh=Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe'}
  foreach($runtime in @((Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'),$pwsh)){
    if(-not (Test-Path -LiteralPath $runtime -PathType Leaf)){throw 'TEST_RUNTIME_MISSING'}
    & $runtime -NoProfile -NonInteractive -File $PSCommandPath
    if($LASTEXITCODE -ne 0){throw 'TEST_CHILD_FAILED'}
  }
  return
}
. "$PSScriptRoot\homologacao\pg-control-identity.ps1"
$script:passed=0
function Test-Case([string]$Name,[byte[]]$Bytes,[string]$Status,[string]$Reason,[int]$ExitCode=0,[byte[]]$ErrorBytes=@()){
  $r=ConvertFrom-NvHubControlData -StdoutBytes $Bytes -StderrBytes $ErrorBytes -ExitCode $ExitCode
  if($r.status -cne $Status -or $r.reason -cne $Reason){throw ('ASSERT '+$Name+': expected '+$Status+'/'+$Reason+'; actual '+$r.status+'/'+$r.reason)}
  $script:passed++
}
$utf8=[Text.UTF8Encoding]::new($false,$true);$id='7616508317758416964'
foreach($newline in @("`r`n","`n","`r")){
  Test-Case ('newline '+[BitConverter]::ToString($utf8.GetBytes($newline))) ($utf8.GetBytes("pg_control version number: 1300${newline}Database system identifier:           $id${newline}")) verified exact-match
}
Test-Case 'tabs and margins' ($utf8.GetBytes("`tDatabase system identifier:`t$id `t")) verified exact-match
Test-Case 'UTF8 BOM' ([byte[]](@(239,187,191)+$utf8.GetBytes("Database system identifier: $id"))) verified exact-match
Test-Case 'missing output' @() invalid-output identifier-absent
Test-Case 'other numeric field does not prove identity' ($utf8.GetBytes("Catalog version number: $id")) invalid-output identifier-absent
Test-Case 'actual divergent instance' ($utf8.GetBytes('Database system identifier: 7616508317758416965')) identifier-divergent exact-identifier-mismatch
Test-Case 'leading zeros are not equal' ($utf8.GetBytes("Database system identifier: 0$id")) identifier-divergent exact-identifier-mismatch
Test-Case 'extra suffix' ($utf8.GetBytes("Database system identifier: ${id}junk")) invalid-output identifier-line-malformed
Test-Case 'empty field' ($utf8.GetBytes('Database system identifier: ')) invalid-output identifier-line-malformed
Test-Case 'negative ID' ($utf8.GetBytes('Database system identifier: -1')) invalid-output identifier-line-malformed
Test-Case 'UInt64 overflow' ($utf8.GetBytes('Database system identifier: 18446744073709551616')) invalid-output identifier-outside-uint64
Test-Case 'zero ID' ($utf8.GetBytes('Database system identifier: 0')) invalid-output identifier-outside-uint64
Test-Case 'duplicate correct ID lines' ($utf8.GetBytes("Database system identifier: $id`r`nDatabase system identifier: $id")) invalid-output duplicate-identifier-lines
Test-Case 'NUL byte' ($utf8.GetBytes("Database system identifier: $id`0")) invalid-output nul-in-output
Test-Case 'correct ID with execution failure' ($utf8.GetBytes("Database system identifier: $id")) execution-failed nonzero-exit-code 1
Test-Case 'empty output with execution failure' @() execution-failed nonzero-exit-code 1
Test-Case 'stderr warning with exit zero blocks' ($utf8.GetBytes("Database system identifier: $id")) invalid-output unexpected-stderr 0 ($utf8.GetBytes('warning: control CRC'))
Test-Case 'Portuguese recognized diagnostically but not accepted' ($utf8.GetBytes("Identificador do sistema de banco de dados: $id")) invalid-output localized-label-outside-canonical-contract
$accentedLabel='n'+[char]0xFA+'mero da vers'+[char]0xE3+'o'
$cp1252=[Text.Encoding]::GetEncoding(1252).GetBytes("${accentedLabel}: 1300`r`nIdentificador do sistema de banco de dados: $id`r`n")
Test-Case 'CP1252 Portuguese reproduction' $cp1252 invalid-output localized-label-outside-canonical-contract
$decoded=ConvertFrom-NvHubControlData -StdoutBytes $cp1252 -StderrBytes @() -ExitCode 0
if($decoded.stdoutEncoding -cne 'windows-1252' -or $decoded.localizedDiagnosticIdentifier -cne $id){throw 'ASSERT CP1252_DIAGNOSTIC_IDENTIFIER'};$script:passed++
$source=Get-Content -LiteralPath "$PSScriptRoot\gate2b-postgresql-local.ps1" -Raw
if($source -notmatch '\$control=Get-NvHubControlDataIdentity\s' -or $source -match 'Get-NvHubControlDataIdentity -DiagnosticLocale'){throw 'ASSERT CANONICAL_CAPTURE_REQUIRED'};$script:passed++
[pscustomobject]@{runtime=$PSVersionTable.PSVersion.ToString();testsPassed=$script:passed;databaseConnections=0;postgresqlWrites=0;nativeCommandsExecutedByFixtures=0} | ConvertTo-Json -Compress
