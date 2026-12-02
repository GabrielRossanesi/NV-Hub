param([switch]$RequireAuditTests,[switch]$BothRuntimes)
$ErrorActionPreference='Stop'
if ($BothRuntimes) {
  $pwshCommand=Get-Command pwsh.exe -ErrorAction SilentlyContinue
  $pwshPath=if ($null -ne $pwshCommand) {$pwshCommand.Source} else {Join-Path ([Environment]::GetFolderPath('UserProfile')) '.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe'}
  if (-not (Test-Path -LiteralPath $pwshPath)) {throw 'PowerShell 7 nao localizado para teste duplo.'}
  $failedRuntimes=@()
  foreach ($runtime in @('C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe',$pwshPath)) {
    $arguments=@('-NoLogo','-NoProfile','-File',$PSCommandPath)
    if ($RequireAuditTests) {$arguments += '-RequireAuditTests'}
    $runtimeExitCode=1
    try {& $runtime @arguments;$runtimeExitCode=$LASTEXITCODE} catch {Write-Output ('RUNTIME_INVOCATION_FAILED '+[IO.Path]::GetFileName($runtime))}
    if ($runtimeExitCode -ne 0) {$failedRuntimes += [IO.Path]::GetFileName($runtime);Write-Output ('RUNTIME_FAILED '+[IO.Path]::GetFileName($runtime))}
  }
  if ($failedRuntimes.Count -gt 0) {throw ('Testes falharam em: '+($failedRuntimes -join ', ')+'. Consulte TEST_FAILED/ASSERT e PRIVILEGE acima; ambos os runtimes foram executados.')}
  return
}
. "$PSScriptRoot\homologacao\hba-recovery.ps1"
. "$PSScriptRoot\homologacao\psql-io.ps1"
Initialize-NvHubHbaNative
$script:passed=0;$script:auditPending=0;$script:currentCase='setup'
function Check([string]$Name,[scriptblock]$Test) {
 $script:currentCase=$Name
 try {& $Test;$script:passed++} catch {Write-Output ('TEST_FAILED '+(@{case=$Name;runtime=$PSVersionTable.PSVersion.ToString();code=$_.Exception.Message;line=$_.InvocationInfo.ScriptLineNumber}|ConvertTo-Json -Compress));throw}
}
function Denied([scriptblock]$Test,[string]$ExpectedCode='') {try {& $Test} catch {if ($ExpectedCode -and $_.Exception.Message -notlike ('*'+$ExpectedCode+'*')) {throw ('EXPECTED_DIAGNOSTIC_MISSING '+$ExpectedCode)};return};throw 'Operacao insegura foi aceita.'}
function Assert([bool]$Condition,[Parameter(Mandatory=$true)][string]$Code) {if (-not $Condition) {throw ('ASSERT '+$Code+'; case='+$script:currentCase)}}
function Write-PrivilegeDiagnostic([string]$Stage,$Handle=$null) {
 $status=[NvHub.LockedHba]::GetSecurityPrivilegeStatus()
 $diagnostic=@{stage=$Stage;runtime=$PSVersionTable.PSVersion.ToString();administrator=([Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator);securityPrivilegePresent=$status.Present;securityPrivilegeEnabledNow=$status.Enabled}
 if ($null -ne $Handle) {$diagnostic.presentBeforeOpen=$Handle.PrivilegePresentBeforeOpen;$diagnostic.enabledBeforeOpen=$Handle.PrivilegeEnabledBeforeOpen;$diagnostic.enabledAtOpen=$Handle.PrivilegeEnabledAtOpen;$diagnostic.enabledAfterOpen=$Handle.PrivilegeEnabledAfterOpen;$diagnostic.enabledAtLastDescriptorRead=$Handle.PrivilegeEnabledAtLastDescriptorRead;$diagnostic.enabledAtLastDaclWrite=$Handle.PrivilegeEnabledAtLastDaclWrite;$diagnostic.descriptorReadCount=$Handle.DescriptorReadCount;$diagnostic.daclWriteCount=$Handle.DaclWriteCount}
 Write-Output ('PRIVILEGE '+($diagnostic | ConvertTo-Json -Compress))
}
function Get-FixtureAclBytes($Acl) {
 if ($null -eq $Acl) {return 'null'}
 $bytes=New-Object byte[] $Acl.BinaryLength;$Acl.GetBinaryForm($bytes,0)
 return [Convert]::ToBase64String($bytes)
}
function Get-FixtureVerification([string]$ExpectedSddl,[string]$ActualSddl,[byte[]]$ExpectedContent,[byte[]]$ActualContent) {
 $left=[Security.AccessControl.RawSecurityDescriptor]::new($ExpectedSddl)
 $right=[Security.AccessControl.RawSecurityDescriptor]::new($ActualSddl)
 [ordered]@{
  content=([Convert]::ToBase64String($ExpectedContent) -ceq [Convert]::ToBase64String($ActualContent))
  sha256=((Get-NvHubHbaSha256 $ExpectedContent) -ceq (Get-NvHubHbaSha256 $ActualContent))
  owner=($left.Owner.Value -ceq $right.Owner.Value)
  group=($left.Group.Value -ceq $right.Group.Value)
  dacl=((Get-FixtureAclBytes $left.DiscretionaryAcl) -ceq (Get-FixtureAclBytes $right.DiscretionaryAcl))
  sacl=((Get-FixtureAclBytes $left.SystemAcl) -ceq (Get-FixtureAclBytes $right.SystemAcl))
  daclInheritance=(([int]$left.ControlFlags -band 0x1500) -eq ([int]$right.ControlFlags -band 0x1500))
  saclInheritance=(([int]$left.ControlFlags -band 0x2A00) -eq ([int]$right.ControlFlags -band 0x2A00))
  descriptorFlags=([int]$left.ControlFlags -eq [int]$right.ControlFlags)
 }
}
function Write-FixtureVerification([string]$Stage,$Checks) {
 Write-Output ('VERIFY '+(@{stage=$Stage;runtime=$PSVersionTable.PSVersion.ToString();properties=$Checks;divergentProperties=@($Checks.Keys | Where-Object {-not $Checks[$_]})}|ConvertTo-Json -Depth 5 -Compress))
}
function Set-FixtureAuditOnly([string]$Path) {
 # Chamada .NET direta persiste apenas a secao Audit marcada como modificada.
 # Set-Acl reconstroi o descritor com All e pode apagar ACEs explicitas.
 $acl=[Security.AccessControl.FileSecurity]::new()
 $acl.SetSecurityDescriptorSddlForm('S:(AU;SAFA;FR;;;WD)',[Security.AccessControl.AccessControlSections]::Audit)
 if ($PSVersionTable.PSVersion.Major -eq 5) {[IO.File]::SetAccessControl($Path,$acl)}
 else {[IO.FileSystemAclExtensions]::SetAccessControl([IO.FileInfo]::new($Path),$acl)}
}
Write-PrivilegeDiagnostic 'suite-start'
$userSid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$knownSid='S-1-5-21-1130675414-3945498512-1250117646-1001'
$reference="O:BAG:${knownSid}D:AI(A;ID;FA;;;BA)(A;ID;FA;;;SY)(A;ID;FA;;;NS)(A;ID;FA;;;$knownSid)"
$current=$reference.Replace('D:AI',"D:AI(A;;FA;;;$knownSid)")
$plan=Get-NvHubAclRecoveryPlan $current $reference $reference
Check 'duplicata restrita' {Assert ($plan.state -ceq 'remove-single-explicit-duplicate') 'PLAN_REPAIR_STATE';Assert ($plan.desiredSddl -ceq $reference) 'PLAN_REFERENCE_DESCRIPTOR'}
Check 'idempotencia' {Assert ((Get-NvHubAclRecoveryPlan $reference $reference $reference).state -ceq 'already-recovered') 'PLAN_ALREADY_RECOVERED'}
Check 'aliases SID equivalentes' {Assert ((Get-NvHubDescriptorKey $reference) -ceq (Get-NvHubDescriptorKey ($reference.Replace('O:BA','O:S-1-5-32-544')))) 'SID_ALIAS_EQUIVALENCE'}
foreach ($bad in @(
 $current.Replace('O:BA','O:SY'),$current.Replace("G:${knownSid}",'G:SY'),
 $current.Replace('D:AI','D:PAI'),$current.Replace('(A;;FA;', '(D;;FA;'),
 $current.Replace('(A;;FA;', '(A;;FR;'),$current.Replace('(A;;FA;;;'+$knownSid+')','(A;;FA;;;WD)'),
 $current.Replace('(A;ID;FA;;;NS)',''),$current.Replace('(A;ID;FA;;;NS)','(A;ID;FR;;;NS)'),
 $current.Replace('(A;ID;FA;;;BA)(A;ID;FA;;;SY)','(A;ID;FA;;;SY)(A;ID;FA;;;BA)'),
 $current.Replace('D:AI','D:AI(A;;FA;;;WD)'),$current.Replace('(A;;FA;', '(A;ID;FA;')
)) { Check 'drift rejeitado' {Denied {Get-NvHubAclRecoveryPlan $bad $reference $reference | Out-Null}} }
Check 'referencia privada indevida' {Denied {Get-NvHubAclRecoveryPlan $current ($reference.Replace('(A;ID;FA;;;NS)','')) $reference | Out-Null}}
Check 'null DACL rejeitada' {Denied {Get-NvHubDescriptorKey "O:BAG:${knownSid}D:NO_ACCESS_CONTROL" | Out-Null}}
$audited=$current+'S:PAI(AU;SAFA;FR;;;WD)'
$auditPlan=Get-NvHubAclRecoveryPlan $audited $reference $reference
Check 'SACL conservada no plano' {Assert ($auditPlan.desiredSddl.EndsWith('S:PAI(AU;SAFA;FR;;;WD)',[StringComparison]::Ordinal)) 'PLAN_SACL_NOT_PRESERVED'}
function New-FakeLocked([string]$Sddl) {
 $fake=[pscustomobject]@{sddl=$Sddl;contentBytes=[Text.Encoding]::ASCII.GetBytes('unchanged');writes=0;dropAudit=$false}
 $fake | Add-Member ScriptMethod Descriptor {$raw=[Security.AccessControl.RawSecurityDescriptor]::new($this.sddl);$bytes=New-Object byte[] $raw.BinaryLength;$raw.GetBinaryForm($bytes,0);return ,$bytes}
 $fake | Add-Member ScriptMethod Content {return ,$this.contentBytes}
 $fake | Add-Member ScriptMethod SetDacl {param([byte[]]$Bytes);$raw=[Security.AccessControl.RawSecurityDescriptor]::new($Bytes,0);$this.sddl=$raw.GetSddlForm('All');if ($this.dropAudit) {$this.sddl=$this.sddl -replace 'S:.*$',''};$this.writes++}
 return $fake
}
$contentHash=Get-NvHubHbaSha256 ([Text.Encoding]::ASCII.GetBytes('unchanged'))
Check 'SACL nao verificavel bloqueia antes de escrever' {$fake=New-FakeLocked $audited;Denied {Invoke-NvHubLockedAclRepair $fake $auditPlan $contentHash | Out-Null} 'SACL_NOT_VERIFIED';Assert ($fake.writes -eq 0) 'WRITE_WITHOUT_VERIFIED_SACL'}
Check 'roundtrip contrato auditado e idempotencia' {
 $fake=New-FakeLocked $audited;$result=Invoke-NvHubLockedAclRepair $fake $auditPlan $contentHash -AuditVerified
 Assert ($result.status -ceq 'acl-recovered') 'MOCK_RECOVERY_STATE';Assert ($fake.writes -eq 1) 'MOCK_RECOVERY_WRITE_COUNT'
 $again=Get-NvHubAclRecoveryPlan $fake.sddl $reference $reference
 $result=Invoke-NvHubLockedAclRepair $fake $again $contentHash -AuditVerified
 Assert ($result.status -ceq 'already-recovered') 'MOCK_IDEMPOTENCY_STATE';Assert ($fake.writes -eq 1) 'MOCK_IDEMPOTENCY_REWROTE_DACL'
}
Check 'conteudo divergente bloqueia escrita' {$fake=New-FakeLocked $audited;$fake.contentBytes=[byte[]]@(1);Denied {Invoke-NvHubLockedAclRepair $fake $auditPlan $contentHash -AuditVerified | Out-Null} 'CONTENT_PRECHECK_FAILED';Assert ($fake.writes -eq 0) 'WRITE_AFTER_CONTENT_DRIFT'}
Check 'ACL concorrente bloqueia escrita' {$fake=New-FakeLocked $reference;Denied {Invoke-NvHubLockedAclRepair $fake $auditPlan $contentHash -AuditVerified | Out-Null} 'ACL_PRECHECK_FAILED';Assert ($fake.writes -eq 0) 'WRITE_AFTER_ACL_DRIFT'}
Check 'SACL posterior divergente interrompe' {$fake=New-FakeLocked $audited;$fake.dropAudit=$true;Denied {Invoke-NvHubLockedAclRepair $fake $auditPlan $contentHash -AuditVerified | Out-Null} 'SACL';Assert ($fake.writes -eq 1) 'MOCK_SACL_DRIFT_STAGE'}
Check 'diagnostico distingue owner DACL e SACL' {
 Assert (@(Get-NvHubDescriptorDifferences $audited ($audited.Replace('O:BA','O:SY'))) -contains 'OWNER') 'DIAGNOSTIC_OWNER'
 Assert (@(Get-NvHubDescriptorDifferences $audited ($audited.Replace('(A;;FA;', '(A;;FR;'))) -contains 'DACL_ACES_ORDER_SIDS_MASKS_FLAGS') 'DIAGNOSTIC_DACL'
 Assert (@(Get-NvHubDescriptorDifferences $audited $current) -contains 'SACL_ACES') 'DIAGNOSTIC_SACL'
}
Check 'verificacoes independentes detectam perdas reais' {
 $same=Get-FixtureVerification $audited $audited ([byte[]]@(1)) ([byte[]]@(1))
 foreach ($key in $same.Keys) {Assert $same[$key] ('DIAGNOSTIC_EQUAL_'+$key)}
 $lost=Get-FixtureVerification $audited $current ([byte[]]@(1)) ([byte[]]@(2))
 Assert (-not $lost.sacl) 'DIAGNOSTIC_MISSING_SACL';Assert (-not $lost.content) 'DIAGNOSTIC_CONTENT';Assert (-not $lost.sha256) 'DIAGNOSTIC_HASH'
 Assert $lost.dacl 'DIAGNOSTIC_FALSE_DACL_DRIFT';Assert $lost.owner 'DIAGNOSTIC_FALSE_OWNER_DRIFT'
}
$recoveryScript=Join-Path $PSScriptRoot 'recover-postgresql-local-hba.ps1'
Check 'Apply sem autorizacao' {Denied {& $recoveryScript -EvidenceRunId 'da2f39c3-ac78-4688-be5c-bd7832f62c41' -Mode Apply}}
Check 'Apply sem SQL' {Denied {& $recoveryScript -EvidenceRunId 'da2f39c3-ac78-4688-be5c-bd7832f62c41' -Mode Apply -RepairAclOnly -AuthorizedRecovery}}
Check 'outro incidente' {Denied {& $recoveryScript -EvidenceRunId '11111111-1111-4111-8111-111111111111'}}
Check 'flags ambiguas' {Denied {& $recoveryScript -EvidenceRunId 'da2f39c3-ac78-4688-be5c-bd7832f62c41' -Mode Inspect -AuthorizedRecovery}}
Check 'stderr UTF-8' {$text='pg_hba.conf rejeitou conex'+[char]0xE3+'o';Assert ((ConvertFrom-NvHubPsqlStderrBytes ([Text.Encoding]::UTF8.GetBytes($text))) -ceq $text) 'STDERR_UTF8'}
Check 'stderr Windows-1252' {$text='pg_hba.conf rejeitou conex'+[char]0xE3+'o';Assert ((ConvertFrom-NvHubPsqlStderrBytes ([Text.Encoding]::GetEncoding(1252).GetBytes($text))) -ceq $text) 'STDERR_1252'}
Check 'stderr ASCII/vazio' {Assert ((ConvertFrom-NvHubPsqlStderrBytes ([byte[]]@())) -ceq '') 'STDERR_EMPTY';Assert ((ConvertFrom-NvHubPsqlStderrBytes ([byte[]]@(65))) -ceq 'A') 'STDERR_ASCII'}
$incidentDir=Join-Path (Split-Path -Parent $PSScriptRoot) '.homologacao\bootstrap-da2f39c3-ac78-4688-be5c-bd7832f62c41'
$evidenceJson=[IO.File]::ReadAllText((Join-Path $incidentDir 'receipt.json'))
$evidence=$evidenceJson | ConvertFrom-Json
$original=[IO.File]::ReadAllBytes((Join-Path $incidentDir 'pg_hba.conf.original'))
$published=[byte[]]((Get-NvHubHbaPrefix)+$original)
Check 'recibo/hash/prefixo exatos' {Assert-NvHubRecoveryEvidence $evidence $original $published $evidence.runId}
foreach ($field in @('runId','databaseIdentity','systemIdentifier','status','failedStage','originalHbaSha256','candidateHbaSha256')) {
 Check 'recibo adulterado bloqueia' {$bad=$evidenceJson | ConvertFrom-Json;$bad.$field='divergent';Denied {Assert-NvHubRecoveryEvidence $bad $original $published $evidence.runId}}
}
Check 'HBA adulterado bloqueia' {$bad=[byte[]]$published.Clone();$bad[0]=0;Denied {Assert-NvHubRecoveryEvidence $evidence $original $bad $evidence.runId}}
Check 'prefixo duplicado bloqueia' {Denied {Assert-NvHubRecoveryEvidence $evidence $original ([byte[]]((Get-NvHubHbaPrefix)+$published)) $evidence.runId}}
$tempRoot=[IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$fixtureDir=Join-Path $tempRoot ('nvhub acl recovery '+[guid]::NewGuid().ToString())
$null=New-Item -ItemType Directory -Path $fixtureDir
$target=Join-Path $fixtureDir 'hba test.conf';$candidate=Join-Path $fixtureDir 'candidate.tmp';$legacy=Join-Path $fixtureDir 'legacy audit setup.conf'
$utf8=[Text.UTF8Encoding]::new($false)
try {
 # Reproduzir a publicacao com o modelo de heranca do diretorio PostgreSQL.
 $directoryAcl=Get-Acl -LiteralPath $fixtureDir
 $directoryAcl.SetAccessRuleProtection($true,$false)
 foreach ($sid in @($userSid,'S-1-5-18','S-1-5-32-544','S-1-5-20')) {$directoryAcl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new($sid),'FullControl','ContainerInherit,ObjectInherit','None','Allow'))}
 $directoryAcl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new('S-1-3-0'),'FullControl','ContainerInherit,ObjectInherit','InheritOnly','Allow'))
 Set-Acl -LiteralPath $fixtureDir -AclObject $directoryAcl
 [IO.File]::WriteAllText($target,'unchanged',$utf8);[IO.File]::WriteAllText($candidate,'unchanged',$utf8)
 $before=(Get-Acl -LiteralPath $target).Sddl;$candidateBefore=(Get-Acl -LiteralPath $candidate).Sddl
 [IO.File]::Replace($candidate,$target,[System.Management.Automation.Language.NullString]::Value)
 $after=(Get-Acl -LiteralPath $target).Sddl
 $beforeRaw=[Security.AccessControl.RawSecurityDescriptor]::new($before);$afterRaw=[Security.AccessControl.RawSecurityDescriptor]::new($after)
 Write-Output ('REPRODUCTION '+(@{runtime=$PSVersionTable.PSVersion.ToString();beforeAceCount=$beforeRaw.DiscretionaryAcl.Count;afterAceCount=$afterRaw.DiscretionaryAcl.Count;ownerPreserved=($beforeRaw.Owner.Value -ceq $afterRaw.Owner.Value);groupPreserved=($beforeRaw.Group.Value -ceq $afterRaw.Group.Value);aclDrift=($before -cne $after)}|ConvertTo-Json -Compress))
 Check 'substituicao preserva conteudo na fixture' {Assert ([IO.File]::ReadAllText($target) -ceq 'unchanged') 'REPLACE_CONTENT_DRIFT'}
 $read=[NvHub.LockedHba]::new($target,$false,$false)
 try {Check 'native bloqueia escrita sem SACL' {Denied {$read.SetDacl($read.Descriptor())}};Check 'handle bloqueia publicacao concorrente' {[IO.File]::WriteAllText($candidate,'new',$utf8);Denied {[IO.File]::Replace($candidate,$target,[System.Management.Automation.Language.NullString]::Value)};Assert ([IO.File]::ReadAllText($target) -ceq 'unchanged') 'CONCURRENT_REPLACE_CONTENT_DRIFT'}} finally {$read.Dispose()}
 # Reproduzir tambem o estado observado (uma ACE explicita redundante), sem
 # afirmar que o mecanismo causal de Replace foi reproduzido neste token.
 $fixtureReference=$before
 $duplicateAcl=Get-Acl -LiteralPath $target
 $duplicateAcl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new($userSid),'FullControl','Allow'))
 Set-Acl -LiteralPath $target -AclObject $duplicateAcl
 $fixtureCurrent=(Get-Acl -LiteralPath $target).Sddl
 $fixturePlan=Get-NvHubAclRecoveryPlan $fixtureCurrent $fixtureReference $fixtureReference
 Check 'estado de divergencia real reproduzido na fixture' {Assert ($fixturePlan.state -ceq 'remove-single-explicit-duplicate') 'FIXTURE_DUPLICATE_NOT_CREATED'}
 $native=$null
 Write-PrivilegeDiagnostic 'before-audit-handle'
 try {$native=[NvHub.LockedHba]::new($target,$true,$true)} catch {
   $cause=$_.Exception.GetBaseException()
   $nativeCode=if ($cause -is [ComponentModel.Win32Exception]) {$cause.NativeErrorCode} else {0}
   Write-Output ('AUDIT_ACCESS_FAILED '+(@{runtime=$PSVersionTable.PSVersion.ToString();nativeErrorCode=$nativeCode;category=$(if ($nativeCode -in @(1300,1314)) {'privilege-unavailable'} else {'handle-or-native-failure'})}|ConvertTo-Json -Compress))
   if ($RequireAuditTests -or $cause -isnot [ComponentModel.Win32Exception] -or $cause.NativeErrorCode -notin @(1300,1314)) {throw}
   $script:auditPending++;Write-Output 'PENDING native audit roundtrip: token sem SeSecurityPrivilege; executar -RequireAuditTests em console administrativo.'
 }
 if ($null -ne $native) {
   Write-PrivilegeDiagnostic 'audit-handle-opened' $native
   Check 'privilegio habilitado ao abrir e restaurado depois' {Assert $native.PrivilegePresentBeforeOpen 'SECURITY_PRIVILEGE_MISSING';Assert $native.PrivilegeEnabledAtOpen 'SECURITY_PRIVILEGE_NOT_ENABLED_AT_OPEN';Assert ($native.PrivilegeEnabledBeforeOpen -eq $native.PrivilegeEnabledAfterOpen) 'SECURITY_PRIVILEGE_NOT_RESTORED'}
   $native.Dispose();$native=$null
   # Reproducao antiga separada: observar a DACL ANTES de qualquer recuperacao.
   [IO.File]::WriteAllText($legacy,'unchanged',$utf8)
   $legacyAcl=Get-Acl -LiteralPath $legacy
   $legacyAcl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new($userSid),'FullControl','Allow'))
   Set-Acl -LiteralPath $legacy -AclObject $legacyAcl
   $legacyBefore=(Get-Acl -LiteralPath $legacy).Sddl
   $legacyPlan=Get-NvHubAclRecoveryPlan $legacyBefore $fixtureReference $fixtureReference
   Check 'reproducao antiga inicia com reparo necessario' {Assert ($legacyPlan.state -ceq 'remove-single-explicit-duplicate') 'LEGACY_INITIAL_PLAN'}
   $auditAcl=[Security.AccessControl.FileSecurity]::new()
   $auditAcl.SetSecurityDescriptorSddlForm('S:(AU;SAFA;FR;;;WD)',[Security.AccessControl.AccessControlSections]::Audit)
   Set-Acl -LiteralPath $legacy -AclObject $auditAcl
   $legacyNative=[NvHub.LockedHba]::new($legacy,$false,$true)
   try {
    $legacyRaw=[Security.AccessControl.RawSecurityDescriptor]::new([byte[]]$legacyNative.Descriptor(),0)
    $legacyAfter=$legacyRaw.GetSddlForm('All')
    $legacyState=(Get-NvHubAclRecoveryPlan $legacyAfter $fixtureReference $fixtureReference).state
    Write-Output ('LEGACY_SETUP '+(@{runtime=$PSVersionTable.PSVersion.ToString();planBefore=$legacyPlan.state;planAfter=$legacyState;changedFields=@(Get-NvHubDescriptorDifferences $legacyBefore $legacyAfter);saclCount=$(if ($null -ne $legacyRaw.SystemAcl) {$legacyRaw.SystemAcl.Count} else {0});recoveryWrites=0}|ConvertTo-Json -Compress))
   } finally {$legacyNative.Dispose()}
   # A fixture de reparo usa somente Audit; owner/group/DACL devem ficar identicos.
   $setupBefore=(Get-Acl -LiteralPath $target).Sddl
   Write-Output ('AUDIT_SETUP '+(@{runtime=$PSVersionTable.PSVersion.ToString();requestedAuditAceCount=1;phase='before-direct-dotnet-Audit-only'}|ConvertTo-Json -Compress))
   try {Set-FixtureAuditOnly $target} catch {Write-Output ('AUDIT_SETUP_FAILED '+(@{runtime=$PSVersionTable.PSVersion.ToString();stage='direct-dotnet-Audit-only';category='fixture-audit-write-failed'}|ConvertTo-Json -Compress));throw}
   Write-PrivilegeDiagnostic 'after-fixture-audit-write'
   $native=[NvHub.LockedHba]::new($target,$true,$true)
   try {
     try {$raw=[Security.AccessControl.RawSecurityDescriptor]::new([byte[]]$native.Descriptor(),0)} catch {Write-Output ('AUDIT_READ_FAILED '+(@{runtime=$PSVersionTable.PSVersion.ToString();category='native-SACL-read-failed'}|ConvertTo-Json -Compress));throw}
     Write-Output ('AUDIT_READ '+(@{runtime=$PSVersionTable.PSVersion.ToString();saclPresent=($null -ne $raw.SystemAcl);saclAceCount=$(if ($null -ne $raw.SystemAcl) {$raw.SystemAcl.Count} else {0});daclAceCount=$raw.DiscretionaryAcl.Count;descriptorFlags=[int]$raw.ControlFlags}|ConvertTo-Json -Compress))
     Check 'fixture exige SACL real nao vazia' {Assert ($null -ne $raw.SystemAcl) 'FIXTURE_SACL_NULL_AFTER_SETACL';Assert ($raw.SystemAcl.Count -gt 0) 'FIXTURE_SACL_EMPTY_AFTER_SETACL'}
     $setupChecks=Get-FixtureVerification $setupBefore ($raw.GetSddlForm('All')) ([Text.Encoding]::ASCII.GetBytes('unchanged')) ($native.Content())
     Write-FixtureVerification 'audit-setup' $setupChecks
     Check 'preparacao Audit-only preserva demais propriedades' {
      foreach ($key in @('content','sha256','owner','group','dacl','daclInheritance')) {Assert $setupChecks[$key] ('AUDIT_SETUP_CHANGED_'+$key)}
      Assert ((Get-NvHubDescriptorKey $setupBefore) -ceq (Get-NvHubDescriptorKey ($raw.GetSddlForm('All')))) 'AUDIT_SETUP_CHANGED_CORE_FLAGS'
     }
     $fixturePlan=Get-NvHubAclRecoveryPlan ($raw.GetSddlForm('All')) $fixtureReference $fixtureReference
     Write-Output ('PLAN '+(@{runtime=$PSVersionTable.PSVersion.ToString();stage='immediately-before-native-repair';state=$fixturePlan.state}|ConvertTo-Json -Compress))
     Check 'native reparo precisa executar escrita real' {Assert ($fixturePlan.state -ceq 'remove-single-explicit-duplicate') 'NATIVE_PLAN_NO_REPAIR_REQUIRED'}
     $writesBefore=$native.DaclWriteCount
     Write-PrivilegeDiagnostic 'immediately-before-native-repair' $native
     try {$result=Invoke-NvHubLockedAclRepair $native $fixturePlan $contentHash -AuditVerified}
     finally {
      $postRaw=[Security.AccessControl.RawSecurityDescriptor]::new([byte[]]$native.Descriptor(),0)
      $postChecks=Get-FixtureVerification $fixturePlan.desiredSddl ($postRaw.GetSddlForm('All')) ([Text.Encoding]::ASCII.GetBytes('unchanged')) ($native.Content())
      Write-FixtureVerification 'after-native-repair' $postChecks
      Write-PrivilegeDiagnostic 'after-native-repair' $native
     }
     foreach ($property in $postChecks.Keys) {
      Check ('native pos-reparo '+$property) {Assert $postChecks[$property] ('NATIVE_POST_'+$property.ToUpperInvariant())}
     }
     Check 'native SACL posterior real nao vazia' {Assert ($null -ne $postRaw.SystemAcl -and $postRaw.SystemAcl.Count -gt 0) 'NATIVE_POST_SACL_EMPTY_OR_NULL'}
     Check 'native estado e escrita confirmados' {Assert ($result.status -ceq 'acl-recovered') 'NATIVE_STATUS_EXPECTED_ACL_RECOVERED';Assert ($native.DaclWriteCount -eq $writesBefore+1) 'NATIVE_WRITE_COUNT';Assert $result.saclPreserved 'NATIVE_RESULT_SACL'}
     Check 'native segunda execucao idempotente' {
       $raw=[Security.AccessControl.RawSecurityDescriptor]::new([byte[]]$native.Descriptor(),0)
       $again=Get-NvHubAclRecoveryPlan ($raw.GetSddlForm('All')) $fixtureReference $fixtureReference
       $result=Invoke-NvHubLockedAclRepair $native $again $contentHash -AuditVerified
       Assert ($result.status -ceq 'already-recovered') 'NATIVE_IDEMPOTENCY_STATE'
       Assert ($native.DaclWriteCount -eq $writesBefore+1) 'NATIVE_IDEMPOTENCY_REWROTE_DACL'
       $last=[Security.AccessControl.RawSecurityDescriptor]::new([byte[]]$native.Descriptor(),0)
       $lastChecks=Get-FixtureVerification $fixturePlan.desiredSddl ($last.GetSddlForm('All')) ([Text.Encoding]::ASCII.GetBytes('unchanged')) ($native.Content())
       Write-FixtureVerification 'after-idempotent-pass' $lastChecks
       foreach ($key in $lastChecks.Keys) {Assert $lastChecks[$key] ('NATIVE_IDEMPOTENT_'+$key)}
       Assert ($null -ne $last.SystemAcl -and $last.SystemAcl.Count -gt 0) 'NATIVE_IDEMPOTENT_SACL_EMPTY_OR_NULL'
     }
   } finally {$native.Dispose()}
 }
} finally {
 $resolvedDir=[IO.Path]::GetFullPath($fixtureDir)
 if (-not $resolvedDir.StartsWith($tempRoot,[StringComparison]::OrdinalIgnoreCase) -or [IO.Path]::GetFileName($resolvedDir) -notlike 'nvhub acl recovery *') {throw 'Limpeza fora da fixture bloqueada.'}
 foreach ($file in @($target,$candidate,$legacy)) {if (Test-Path -LiteralPath $file) {Remove-Item -LiteralPath $file}}
 Remove-Item -LiteralPath $resolvedDir
}
Write-Output ('RESULT '+(@{passed=$script:passed;auditPending=$script:auditPending;runtime=$PSVersionTable.PSVersion.ToString();realPostgresqlWrites=0}|ConvertTo-Json -Compress))
