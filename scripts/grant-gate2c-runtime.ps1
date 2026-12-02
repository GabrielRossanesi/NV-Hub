[CmdletBinding()]
param([switch]$AuthorizedRuntimeGrants,[Parameter(Mandatory=$true)][Guid]$ApprovalId)
$ErrorActionPreference='Stop'
if(-not $AuthorizedRuntimeGrants -or $ApprovalId -eq [Guid]::Empty){throw 'GATE2C_RUNTIME_GRANTS_AUTHORIZATION_REQUIRED'}
$root=Split-Path -Parent $PSScriptRoot
$before=(& "$PSScriptRoot\gate2c-postgresql-local.ps1" -Mode Plan) | ConvertFrom-Json
if($before.systemIdentifier -cne '7616508317758416964' -or $before.databaseIdentity -cne '85d36568-0231-442b-a999-2553f0d2b8cb' -or $before.finishedMigrations -ne 9 -or $before.hbaFullDescriptorAndHashUnchanged -ne $true -or $before.gate2cWritesPerformed -ne $false){throw 'GATE2C_GRANTS_PREFLIGHT_BLOCKED'}
if($before.runtimePrivilegesVerified){$before | ConvertTo-Json -Depth 12;return}
$directory=Join-Path $root '.homologacao\receipts'
$null=New-Item -ItemType Directory -Path $directory -Force
$receiptPath=Join-Path $directory ($ApprovalId.ToString()+'-runtime-grants.json')
$receipt=@{status='consumed-before-grants';approvalId=$ApprovalId.ToString();before=$before;scope='runtime-DML-13-local-tables-only'}
$bytes=[Text.UTF8Encoding]::new($false).GetBytes(($receipt | ConvertTo-Json -Depth 14))
$stream=[IO.File]::Open($receiptPath,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
try{$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)}finally{$stream.Dispose()}
$savedPg=@{}
try {
  # libpq/psql ambient settings never participate. Restore the parent's state.
  Get-ChildItem Env: | Where-Object {$_.Name -match '^(PG|PSQL)'} | ForEach-Object {$savedPg[$_.Name]=$_.Value;Remove-Item -LiteralPath ('Env:\'+$_.Name)}
  # -W prompts on the user's terminal; no password in arguments, files or logs.
  & 'C:\Program Files\PostgreSQL\16\bin\psql.exe' -X -W -h 127.0.0.1 -p 5432 -U postgres -d nvhub_homologacao -v ON_ERROR_STOP=1 -P pager=off -v grants_approved=APPROVED_LOCAL_RUNTIME_GRANTS -v database_identity=85d36568-0231-442b-a999-2553f0d2b8cb -f "$PSScriptRoot\homologacao\grants-postgres-local.sql"
  if($LASTEXITCODE -ne 0){throw 'GATE2C_GRANTS_STOPPED_KEEP_RECEIPT_DO_NOT_REPEAT'}
} finally {
  foreach($name in $savedPg.Keys){[Environment]::SetEnvironmentVariable($name,$savedPg[$name],'Process')}
  $savedPg=$null
}
$after=(& "$PSScriptRoot\gate2c-postgresql-local.ps1" -Mode Plan) | ConvertFrom-Json
if($after.runtimePrivilegesVerified -ne $true -or $after.hbaFullDescriptorAndHashUnchanged -ne $true){throw 'GATE2C_GRANTS_POSTFLIGHT_STOP_KEEP_RECEIPT'}
$receipt.status='runtime-grants-verified';$receipt.after=$after
# Keep the original baseline immutable even if publication of the result fails.
$afterPath=Join-Path $directory ($ApprovalId.ToString()+'-runtime-grants-verified.json')
$afterBytes=[Text.UTF8Encoding]::new($false).GetBytes(($receipt | ConvertTo-Json -Depth 14))
$afterStream=[IO.File]::Open($afterPath,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
try{$afterStream.Write($afterBytes,0,$afterBytes.Length);$afterStream.Flush($true)}finally{$afterStream.Dispose()}
$after | ConvertTo-Json -Depth 12
