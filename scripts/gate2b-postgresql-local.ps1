[CmdletBinding()]
param(
  [ValidateSet('Plan','Apply','Verify')][string]$Mode='Plan',
  [switch]$AuthorizedMigrations,
  [string]$ApprovalId='',
  [switch]$PhysicalOnly,
  [switch]$Gate2CReadOnly,
  [switch]$InspectInterruptedHttpRun
)
$ErrorActionPreference='Stop'
if($InspectInterruptedHttpRun -and (-not $Gate2CReadOnly -or $Mode -ne 'Verify' -or $PhysicalOnly)){throw 'HTTP_INSPECTION_REQUIRES_GATE2C_READONLY_VERIFY'}
if($Gate2CReadOnly -and ($Mode -ne 'Verify' -or $PhysicalOnly)){throw 'Gate2CReadOnly exige Verify e nao aceita escrita.'}
if ($Mode -eq 'Apply' -and (-not $AuthorizedMigrations -or $ApprovalId -notmatch '^[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$')) {throw 'Apply exige autorizacao humana especifica, -AuthorizedMigrations e -ApprovalId UUID nova.'}
if ($Mode -ne 'Apply' -and ($AuthorizedMigrations -or $ApprovalId)) {throw 'Plan/Verify nao aceitam autorizacao de escrita.'}
if ($PhysicalOnly -and $Mode -ne 'Plan') {throw 'PhysicalOnly somente leitura.'}
$taskRoot=Split-Path -Parent $PSScriptRoot
$pgData='C:\Program Files\PostgreSQL\16\data'
$pgBin='C:\Program Files\PostgreSQL\16\bin'
. "$PSScriptRoot\homologacao\pg-control-identity.ps1"
. "$PSScriptRoot\homologacao\process-bytes.ps1"
function Assert-Gate2BPhysical {
  $service=Get-CimInstance Win32_Service -Filter "Name='postgresql-x64-16'"
  if($service.State -cne 'Running' -or $service.StartName -ine 'NT AUTHORITY\NetworkService' -or $service.PathName -notlike '*PostgreSQL\16\bin\pg_ctl.exe*' -or $service.PathName -notlike '*PostgreSQL\16\data*'){throw 'GATE2B_PHYSICAL_SERVICE_MISMATCH'}
  $pidLines=Get-Content -LiteralPath (Join-Path $pgData 'postmaster.pid')
  $postmasterProcessId=[int]$pidLines[0]
  $listeners=@(Get-NetTCPConnection -LocalPort 5432 -State Listen)
  if([int]$pidLines[3] -ne 5432 -or $listeners.Count -eq 0 -or @($listeners | Where-Object OwningProcess -ne $postmasterProcessId).Count){throw 'GATE2B_LISTENER_MISMATCH'}
  $control=Get-NvHubControlDataIdentity
  if($control.status -cne 'verified'){
    # Fixed diagnostic fields only; raw pg_controldata/stderr is not disclosed.
    throw ('GATE2B_PHYSICAL_IDENTITY_BLOCKED: '+($control | ConvertTo-Json -Compress))
  }
  [pscustomobject]@{systemIdentifier='7616508317758416964';serviceIdentityVerified=$true;listenerOwnerVerified=$true;at=[DateTimeOffset]::Now.ToString('o')}
}
if($PhysicalOnly){Assert-Gate2BPhysical | ConvertTo-Json -Compress;return}
$principal=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if(-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Console administrativo necessario somente para conferir SACL integral e identidade fisica; nenhuma alteracao global.'}
. "$PSScriptRoot\homologacao\bootstrap-resume-validation.ps1"
Initialize-NvHubHbaNative
$recovery=Get-Content -LiteralPath (Join-Path $taskRoot '.homologacao\acl-recovery-2b9f28ae-ddae-4d17-9d17-613c4c45fff0\recovery.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$privateRoot=Join-Path $taskRoot '.homologacao'
$locked=$null;$securePassword=$null;$passwordPtr=[IntPtr]::Zero
try {
  $null=Assert-Gate2BPhysical
  Assert-NvHubPlainPath $privateRoot
  Assert-NvHubPlainPath (Join-Path $pgData 'pg_hba.conf')
  $locked=[NvHub.LockedHba]::new((Join-Path $pgData 'pg_hba.conf'),$false,$true)
  $full=[Security.AccessControl.RawSecurityDescriptor]::new([byte[]]$locked.Descriptor(),0)
  Assert-NvHubRecoveredHba $recovery '2b9f28ae-ddae-4d17-9d17-613c4c45fff0' ($locked.Content()) ($full.GetSddlForm('All'))
  if($Mode -eq 'Apply') {
    # Reuse the verified private bootstrap evidence directory as parent. Do not
    # change the inherited ACL of .homologacao or any PostgreSQL file.
    $evidenceParent=Join-Path $privateRoot 'bootstrap-846bff54-f455-4e3f-ab09-863a49209d33'
    Assert-NvHubPlainPath $evidenceParent
    $acl=Get-Acl -LiteralPath $evidenceParent
    $allowed=@([Security.Principal.WindowsIdentity]::GetCurrent().User.Value,'S-1-5-18','S-1-5-32-544')
    if(-not $acl.AreAccessRulesProtected -or @($acl.Access | Where-Object {$_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -notin $allowed -or $_.AccessControlType -ne 'Allow'}).Count){throw 'GATE2B_EVIDENCE_DIRECTORY_NOT_PRIVATE'}
  }
  $node=(Get-Command node.exe -ErrorAction Stop).Source
  $utf8=[Text.UTF8Encoding]::new($false,$true)
  $start=[Diagnostics.ProcessStartInfo]::new()
  $start.FileName=$node
  $entry=Join-Path $PSScriptRoot 'gate2b-postgresql-local.mjs'
  if($entry -match '["\r\n]'){throw 'GATE2B_INVALID_SCRIPT_PATH'}
  $start.Arguments='"'+$entry+'"'
  $start.WorkingDirectory=$taskRoot
  $start.UseShellExecute=$false
  $start.CreateNoWindow=$true
  $start.RedirectStandardInput=$true
  $start.RedirectStandardOutput=$true
  $start.RedirectStandardError=$true
  $allowedEnvironment='^(PATH|SYSTEMROOT|WINDIR|SYSTEMDRIVE|COMSPEC|PATHEXT|TEMP|TMP|USERPROFILE|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|PROGRAMFILES|PROGRAMW6432|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|TZ)$'
  $start.EnvironmentVariables.Clear()
  Get-ChildItem Env: | Where-Object {$_.Name -match $allowedEnvironment} | ForEach-Object {$start.EnvironmentVariables[$_.Name]=$_.Value}
  $securePassword=Read-Host 'Senha do nvhub_homolog_migrator (nao sera salva)' -AsSecureString
  $passwordPtr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
  $password=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPtr)
  $request=@{mode=$Mode;gate2cReadOnly=[bool]$Gate2CReadOnly;inspectInterruptedHttpRun=[bool]$InspectInterruptedHttpRun;authorized=[bool]$AuthorizedMigrations;approvalId=$ApprovalId;password=$password;powershellPath=(Join-Path $PSHOME $(if($PSVersionTable.PSEdition -eq 'Core'){'pwsh.exe'}else{'powershell.exe'}))}
  $null=Assert-Gate2BPhysical
  $inputBytes=$utf8.GetBytes(($request | ConvertTo-Json -Compress))
  $request.password=$null;$password=$null
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPtr);$passwordPtr=[IntPtr]::Zero
  $capture=Invoke-NvHubProcessBytes -StartInfo $start -InputBytes $inputBytes -TimeoutMilliseconds 600000
  if($capture.status -cne 'exited' -or -not $capture.processTerminated){throw ('GATE2B_PROCESS_TRANSPORT_FAILED: '+$capture.status)}
  try {$stdout=$utf8.GetString($capture.stdoutBytes);$stderr=$utf8.GetString($capture.stderrBytes)}
  catch {throw 'GATE2B_BACKEND_UTF8_INVALID_DETAILS_SUPPRESSED'}
  # Backend emits only fixed error codes or sanitized JSON; never forward raw CLI/driver errors.
  if($capture.exitCode -ne 0){if($stderr.Trim() -match '^GATE2B_BLOCKED: [a-z0-9-]+$'){throw $stderr.Trim()}else{throw 'GATE2B_BACKEND_FAILED_DETAILS_SUPPRESSED'}}
  if(-not [string]::IsNullOrWhiteSpace($stderr)){throw 'GATE2B_UNEXPECTED_STDERR_DETAILS_SUPPRESSED'}
  try {$result=$stdout | ConvertFrom-Json}
  catch {throw 'GATE2B_BACKEND_JSON_INVALID_DETAILS_SUPPRESSED'}
  if($result -isnot [Management.Automation.PSCustomObject] -or $result.mode -cne $Mode -or $result.systemIdentifier -cne '7616508317758416964' -or $result.databaseIdentity -cne '85d36568-0231-442b-a999-2553f0d2b8cb' -or $result.role -cne 'nvhub_homolog_migrator' -or $result.host -cne '127.0.0.1' -or $result.port -ne 5432 -or $result.physicalIdentityVerified -ne $true -or $result.sqlIdentityVerified -ne $true -or $result.markerVerified -ne $true -or $result.seedsExecuted -ne $false){throw 'GATE2B_BACKEND_RESULT_CONTRACT_FAILED'}
  if($Mode -ne 'Apply' -and $result.postgresqlMigrationsExecuted -ne $false){throw 'GATE2B_READONLY_RESULT_CONTRACT_FAILED'}
  if($InspectInterruptedHttpRun -and ($result.interruptedHttpRun.databaseWritesPerformed -ne $false -or $result.interruptedHttpRun.claimRemoved -ne $false -or $result.interruptedHttpRun.claimAndReceiptUnchanged -ne $true)){throw 'HTTP_INSPECTION_READONLY_RESULT_CONTRACT_FAILED'}
  $fullAfter=[Security.AccessControl.RawSecurityDescriptor]::new([byte[]]$locked.Descriptor(),0)
  Assert-NvHubRecoveredHba $recovery '2b9f28ae-ddae-4d17-9d17-613c4c45fff0' ($locked.Content()) ($fullAfter.GetSddlForm('All'))
  $null=Assert-Gate2BPhysical
  $result | Add-Member -NotePropertyName hbaFullDescriptorAndHashUnchanged -NotePropertyValue $true
  $result | ConvertTo-Json -Depth 12
} finally {
  if($passwordPtr -ne [IntPtr]::Zero){[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPtr)}
  $password=$null
  if($null -ne $request){$request.password=$null}
  if($null -ne $securePassword){$securePassword.Dispose()}
  if($null -ne $locked){$locked.Dispose()}
}
