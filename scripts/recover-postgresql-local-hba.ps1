[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][ValidatePattern('^[a-f0-9-]{36}$')][string]$EvidenceRunId,
  [ValidateSet('Inspect','Simulate','Apply')][string]$Mode='Inspect',
  [switch]$RepairAclOnly,
  [switch]$AuthorizedRecovery,
  [switch]$VerifySqlIdentity
)
$ErrorActionPreference='Stop'
if ($Mode -eq 'Apply' -and (-not $AuthorizedRecovery -or -not $RepairAclOnly -or -not $VerifySqlIdentity)) { throw 'Apply exige -AuthorizedRecovery -RepairAclOnly -VerifySqlIdentity e autorizacao humana separada.' }
if ($Mode -ne 'Apply' -and ($AuthorizedRecovery -or $RepairAclOnly)) { throw 'Flags de escrita somente em Mode Apply; Inspect/Simulate nao escrevem.' }
if ($EvidenceRunId -cne 'da2f39c3-ac78-4688-be5c-bd7832f62c41') { throw 'Tentativa nao autorizada para este reparo restrito.' }
. "$PSScriptRoot\homologacao\hba-recovery.ps1"
. "$PSScriptRoot\inspect-postgresql-local-validation.ps1"
Initialize-NvHubHbaNative
$taskRoot=Split-Path -Parent $PSScriptRoot
$pgData='C:\Program Files\PostgreSQL\16\data'
$pgBin='C:\Program Files\PostgreSQL\16\bin'
$hbaPath=Join-Path $pgData 'pg_hba.conf'
$referencePath=Join-Path $pgData 'pg_hba.conf.backup-20261012-141039'
$evidenceDir=Join-Path $taskRoot ('.homologacao\bootstrap-'+$EvidenceRunId)
$receiptPath=Join-Path $evidenceDir 'receipt.json'
$originalPath=Join-Path $evidenceDir 'pg_hba.conf.original'
$beforePath=Join-Path $evidenceDir 'before.json'
$expectedReference='O:BAG:S-1-5-21-1130675414-3945498512-1250117646-1001D:AI(A;ID;FA;;;BA)(A;ID;FA;;;SY)(A;ID;FA;;;NS)(A;ID;FA;;;S-1-5-21-1130675414-3945498512-1250117646-1001)'
$utf8=[Text.UTF8Encoding]::new($false,$true)
foreach ($path in @($hbaPath,$referencePath,$receiptPath,$originalPath,$beforePath)) {Assert-NvHubPlainPath $path}
$receipt=[IO.File]::ReadAllText($receiptPath,$utf8) | ConvertFrom-Json
if (-not [string]::Equals([IO.Path]::GetFullPath($receipt.backupPath),$originalPath,[StringComparison]::OrdinalIgnoreCase)) {throw 'Caminho do backup no recibo divergente.'}
function Assert-LocalRecoveryInstance {
  $service=Get-CimInstance Win32_Service -Filter "Name='postgresql-x64-16'"
  if ($service.State -cne 'Running' -or $service.StartName -ine 'NT AUTHORITY\NetworkService' -or $service.PathName -notlike '*PostgreSQL\16\bin\pg_ctl.exe*' -or $service.PathName -notlike '*PostgreSQL\16\data*') {throw 'Servico/conta/diretorio divergente.'}
  $postmasterPid=[int](Get-Content -LiteralPath (Join-Path $pgData 'postmaster.pid') -TotalCount 1)
  $listeners=@(Get-NetTCPConnection -LocalPort 5432 -State Listen)
  if ($listeners.Count -eq 0 -or @($listeners | Where-Object OwningProcess -ne $postmasterPid).Count -gt 0) {throw 'Listener/PID divergente.'}
  $control=& "$pgBin\pg_controldata.exe" $pgData
  if ($LASTEXITCODE -ne 0 -or -not (($control -join "`n") -match '(?m)^\s*[^:\r\n]+:\s*7616508317758416964\s*$')) {throw 'Identidade fisica divergente.'}
}
function Read-RecoverySnapshot([string]$Path) {
  $auditReadable=$true
  try {$locked=[NvHub.LockedHba]::new($Path,$false,$true)} catch {$auditReadable=$false;$locked=[NvHub.LockedHba]::new($Path,$false,$false)}
  try {$raw=[Security.AccessControl.RawSecurityDescriptor]::new([byte[]]$locked.Descriptor(),0); [pscustomobject]@{path=$Path;sddl=$raw.GetSddlForm('All');auditReadable=$auditReadable;content=$locked.Content()}} finally {$locked.Dispose()}
}
function Read-RecoverySqlIdentity {
  $savedPg=@{}
  Get-ChildItem Env:PG* | ForEach-Object {$savedPg[$_.Name]=$_.Value;Remove-Item -LiteralPath ('Env:'+$_.Name)}
  $proc=[Diagnostics.Process]::new()
  try {
    $env:PGCLIENTENCODING='UTF8';$env:PGCONNECT_TIMEOUT='5';$env:PGSSLMODE='disable';$env:PGAPPNAME='nvhub-hba-recovery-readonly'
    $env:PGOPTIONS='-c default_transaction_read_only=on -c statement_timeout=15000 -c lock_timeout=3000'
    $env:PGPASSFILE=Join-Path $evidenceDir ('absent-'+[guid]::NewGuid().ToString()+'.pgpass')
    $start=[Diagnostics.ProcessStartInfo]::new();$start.FileName="$pgBin\psql.exe";$start.UseShellExecute=$false;$start.RedirectStandardOutput=$true;$start.StandardOutputEncoding=$utf8
    $start.Arguments='-X -W -q -A -t -h 127.0.0.1 -p 5432 -U postgres -d postgres -v ON_ERROR_STOP=1 -P pager=off -P footer=off -f "'+"$PSScriptRoot\inspect-postgresql-local.sql"+'"'
    $proc.StartInfo=$start;$null=$proc.Start();$json=$proc.StandardOutput.ReadToEnd();$proc.WaitForExit()
    if ($proc.ExitCode -ne 0) {throw 'Inspecao SQL READ ONLY falhou; nenhuma recuperacao.'}
    $live=ConvertFrom-NvHubInspectionJson -Json $json
    if (@($live.databases | Where-Object name -eq 'nvhub_homologacao').Count -ne 0 -or @($live.roles | Where-Object name -in @('nvhub_homolog_runtime','nvhub_homolog_migrator')).Count -ne 0 -or @($live.hbaRules).Count -ne 10) {throw 'Catalogo/HBA mudou apos incidente; reparo bloqueado.'}
    $before=ConvertFrom-NvHubInspectionJson -Json ([IO.File]::ReadAllText($beforePath,$utf8))
    if (@($live.databases).Count -ne @($before.databases).Count -or ($live.roles | ConvertTo-Json -Depth 8 -Compress) -cne ($before.roles | ConvertTo-Json -Depth 8 -Compress)) {throw 'Bancos/roles anteriores divergentes.'}
    foreach ($db in $before.databases) {
      $after=@($live.databases | Where-Object name -eq $db.name)
      if ($after.Count -ne 1) {throw 'Banco anterior ausente.'}
      foreach ($key in @('name','owner','oid','encoding','allowConnections','template','collation','ctype','connectionLimit','aclDigest','settingsDigest')) {if ($null -eq $db.$key -or [string]$db.$key -cne [string]$after[0].$key) {throw 'Metadados/ACL/config de banco anterior divergentes.'}}
    }
    return $live
  } finally {$proc.Dispose();Get-ChildItem Env:PG* | ForEach-Object {Remove-Item -LiteralPath ('Env:'+$_.Name)};foreach ($name in $savedPg.Keys) {Set-Item -LiteralPath ('Env:'+$name) -Value $savedPg[$name]}}
}
Assert-LocalRecoveryInstance
$current=Read-RecoverySnapshot $hbaPath
$reference=Read-RecoverySnapshot $referencePath
[byte[]]$original=[IO.File]::ReadAllBytes($originalPath)
Assert-NvHubRecoveryEvidence -Receipt $receipt -Original $original -Published $current.content -RunId $EvidenceRunId
if ((Get-NvHubHbaSha256 $reference.content) -cne $receipt.originalHbaSha256) {throw 'Conteudo da referencia historica mudou.'}
$plan=Get-NvHubAclRecoveryPlan -CurrentSddl $current.sddl -ReferenceSddl $reference.sddl -ExpectedReferenceSddl $expectedReference
$sqlVerified=$false
if ($VerifySqlIdentity) {$null=Read-RecoverySqlIdentity;$sqlVerified=$true}
$principal=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
$isAdministrator=$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$report=[ordered]@{mode=$Mode;at=[DateTimeOffset]::Now.ToString('o');evidenceRunId=$EvidenceRunId;systemIdentifier='7616508317758416964';physicalIdentityVerified=$true;sqlIdentityVerified=$sqlVerified;administratorToken=$isAdministrator;serviceIdentityVerified=$true;publishedHash=$receipt.candidateHbaSha256;publishedPrefixAlreadyPresent=$true;originalBytesPreserved=$true;currentSddl=$current.sddl;referenceSddl=$reference.sddl;referencePath=$referencePath;referenceAuditReadable=$reference.auditReadable;currentAuditReadable=$current.auditReadable;plan=$plan;writesPerformed=$false;applyBlockedReasons=@()}
if (-not $isAdministrator) {$report.applyBlockedReasons += 'Console administrativo obrigatorio para Apply.'}
if (-not $current.auditReadable) {$report.applyBlockedReasons += 'SACL nao legivel: executar simulacao administrativa com SeSecurityPrivilege; sem bypass.'}
if (-not $sqlVerified) {$report.applyBlockedReasons += 'Identidade SQL autenticada nao verificada nesta inspecao.'}
if ($Mode -ne 'Apply') {$report | ConvertTo-Json -Depth 10;return}
if ($report.applyBlockedReasons.Count -gt 0) {throw 'Recuperacao bloqueada: administrador, SQL e leitura SACL obrigatorios.'}
# A partir daqui somente apos autorizacao humana especifica para Mode Apply.
Assert-LocalRecoveryInstance
foreach ($path in @($hbaPath,$referencePath,$receiptPath,$originalPath)) {Assert-NvHubPlainPath $path}
$locked=[NvHub.LockedHba]::new($hbaPath,$true,$true)
$recoveryDir=$null;$writeAttempted=$false
try {
  $nowRaw=[Security.AccessControl.RawSecurityDescriptor]::new([byte[]]$locked.Descriptor(),0)
  if ((Get-NvHubDescriptorKey ($nowRaw.GetSddlForm('All')) -IncludeAudit) -cne $plan.currentKey -or (Get-NvHubHbaSha256 ($locked.Content())) -cne $receipt.candidateHbaSha256) {throw 'Estado mudou antes do backup; nenhuma recuperacao.'}
  if ((Get-NvHubHbaSha256 ([IO.File]::ReadAllBytes($referencePath))) -cne $receipt.originalHbaSha256 -or (Get-NvHubDescriptorKey ((Get-Acl -LiteralPath $referencePath).Sddl)) -cne (Get-NvHubDescriptorKey $expectedReference)) {throw 'Referencia mudou antes do reparo.'}
  $recoveryDir=Join-Path $taskRoot ('.homologacao\acl-recovery-'+[guid]::NewGuid().ToString())
  $null=New-Item -ItemType Directory -Path $recoveryDir
  $privateAcl=[Security.AccessControl.DirectorySecurity]::new();$privateAcl.SetAccessRuleProtection($true,$false)
  foreach ($sid in @([Security.Principal.WindowsIdentity]::GetCurrent().User,[Security.Principal.SecurityIdentifier]::new('S-1-5-18'),[Security.Principal.SecurityIdentifier]::new('S-1-5-32-544'))) {$privateAcl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))}
  Set-Acl -LiteralPath $recoveryDir -AclObject $privateAcl
  Assert-NvHubPlainPath $recoveryDir
  $contentBackup=Join-Path $recoveryDir 'published-content.before'
  [IO.File]::WriteAllBytes($contentBackup,$locked.Content())
  $report.beforeDescriptorBase64=[Convert]::ToBase64String($locked.Descriptor());$report.status='backup-verified-before-acl-write'
  [IO.File]::WriteAllText((Join-Path $recoveryDir 'recovery.json'),($report | ConvertTo-Json -Depth 12),$utf8)
  if ((Get-NvHubHbaSha256 ([IO.File]::ReadAllBytes($contentBackup))) -cne $receipt.candidateHbaSha256) {throw 'Backup de recuperacao divergente.'}
  $saved=Get-Content -LiteralPath (Join-Path $recoveryDir 'recovery.json') -Raw | ConvertFrom-Json
  $savedRaw=[Security.AccessControl.RawSecurityDescriptor]::new([Convert]::FromBase64String($saved.beforeDescriptorBase64),0)
  if ((Get-NvHubDescriptorKey ($savedRaw.GetSddlForm('All')) -IncludeAudit) -cne $plan.currentKey) {throw 'Backup do descritor divergente.'}
  $writeAttempted=$plan.state -ne 'already-recovered'
  $result=Invoke-NvHubLockedAclRepair -LockedFile $locked -Plan $plan -ExpectedContentHash $receipt.candidateHbaSha256 -AuditVerified
  $report.status=$result.status;$report.writesPerformed=$writeAttempted;$report.afterSddl=$result.afterSddl;$report.saclPreserved=$true
  Assert-LocalRecoveryInstance
  [IO.File]::WriteAllText((Join-Path $recoveryDir 'recovery.json'),($report | ConvertTo-Json -Depth 12),$utf8)
  $report | ConvertTo-Json -Depth 12
} catch {
  if ($null -ne $recoveryDir) {$report.status='stopped-on-failure';$report.daclWriteAttempted=$writeAttempted;try {$report.observedAfterDescriptorBase64=[Convert]::ToBase64String($locked.Descriptor())} catch {};[IO.File]::WriteAllText((Join-Path $recoveryDir 'recovery.json'),($report | ConvertTo-Json -Depth 12),$utf8)}
  throw
} finally {$locked.Dispose()}
