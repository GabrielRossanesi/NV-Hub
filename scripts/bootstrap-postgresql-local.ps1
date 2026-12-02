[CmdletBinding()]
param(
  [ValidateSet('Plan','Apply')][string]$Mode='Plan',
  [switch]$ResumeRecoveredHba,
  [string]$AclRecoveryRunId='2b9f28ae-ddae-4d17-9d17-613c4c45fff0',
  [switch]$AuthorizedBootstrap
)
# Retomada exclusiva de objetos. Este script nao publica/repara/recarrega HBA.
$ErrorActionPreference='Stop'
if (-not $ResumeRecoveredHba) {throw 'Exigir -ResumeRecoveredHba; caminho antigo de publicacao desativado.'}
if ($AclRecoveryRunId -cne '2b9f28ae-ddae-4d17-9d17-613c4c45fff0') {throw 'Recuperacao ACL nao reconhecida.'}
if ($Mode -eq 'Apply' -and -not $AuthorizedBootstrap) {throw 'Apply exige autorizacao humana especifica e -AuthorizedBootstrap.'}
if ($Mode -eq 'Plan' -and $AuthorizedBootstrap) {throw 'Plan nao aceita autorizacao de escrita.'}
$principal=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {throw 'Console administrativo necessario para verificar SACL integral; nenhuma criacao.'}
. "$PSScriptRoot\inspect-postgresql-local-validation.ps1"
. "$PSScriptRoot\homologacao\bootstrap-resume-validation.ps1"
. "$PSScriptRoot\homologacao\psql-io.ps1"
Initialize-NvHubHbaNative
$taskRoot=Split-Path -Parent $PSScriptRoot
$pgBin='C:\Program Files\PostgreSQL\16\bin'
$pgData='C:\Program Files\PostgreSQL\16\data'
$hbaPath=Join-Path $pgData 'pg_hba.conf'
$utf8=[Text.UTF8Encoding]::new($false,$true)
$recoveryDir=Join-Path $taskRoot ('.homologacao\acl-recovery-'+$AclRecoveryRunId)
$recoveryReceipt=Join-Path $recoveryDir 'recovery.json'
$incidentDir=Join-Path $taskRoot '.homologacao\bootstrap-da2f39c3-ac78-4688-be5c-bd7832f62c41'
$originalPath=Join-Path $incidentDir 'pg_hba.conf.original'
$recovery=$null;$locked=$null;$runDir=$null;$ledger=$null;$receiptPath=$null
function Assert-NvHubPhysicalInstance {
  $service=Get-CimInstance Win32_Service -Filter "Name='postgresql-x64-16'"
  if($service.State -cne 'Running' -or $service.StartName -ine 'NT AUTHORITY\NetworkService' -or $service.PathName -notlike '*PostgreSQL\16\bin\pg_ctl.exe*' -or $service.PathName -notlike '*PostgreSQL\16\data*'){throw 'Servico/conta/diretorio divergente.'}
  $postmasterPid=[int](Get-Content -LiteralPath (Join-Path $pgData 'postmaster.pid') -TotalCount 1)
  $listeners=@(Get-NetTCPConnection -LocalPort 5432 -State Listen)
  if($listeners.Count -eq 0 -or @($listeners | Where-Object OwningProcess -ne $postmasterPid).Count){throw 'Porta/PID divergente.'}
  $control=& "$pgBin\pg_controldata.exe" $pgData
  if($LASTEXITCODE -ne 0 -or -not (($control -join "`n") -match '(?m)^\s*[^:\r\n]+:\s*7616508317758416964\s*$')){throw 'Identidade fisica divergente.'}
}
function Assert-NvHubPrivateEvidence([string]$Directory) {
  Assert-NvHubPlainPath $Directory
  $acl=Get-Acl -LiteralPath $Directory
  $allowed=@([Security.Principal.WindowsIdentity]::GetCurrent().User.Value,'S-1-5-18','S-1-5-32-544')
  if(-not $acl.AreAccessRulesProtected -or @($acl.Access | Where-Object {$_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -notin $allowed -or $_.AccessControlType -ne 'Allow'}).Count){throw 'Diretorio de evidencias nao privado.'}
}
function Assert-NvHubHbaUnchanged {
  $raw=[Security.AccessControl.RawSecurityDescriptor]::new([byte[]]$locked.Descriptor(),0)
  Assert-NvHubRecoveredHba $recovery $AclRecoveryRunId ($locked.Content()) ($raw.GetSddlForm('All'))
  return $raw
}
function Save-NvHubReceipt {
  [IO.File]::WriteAllText($receiptPath,($ledger | ConvertTo-Json -Depth 12),$utf8)
}
function Read-NvHubCatalog {
  $json=Invoke-NvHubPsql -DatabaseName nvhub_homologacao -Files @("$PSScriptRoot\homologacao\bootstrap-evidence-local.sql") -ReadOnly
  return $json | ConvertFrom-Json
}
function Invoke-NvHubPsql {
  param([string]$DatabaseName='postgres', [string]$RoleName='postgres', [string]$HostAddress='127.0.0.1', [string[]]$Files=@(), [hashtable]$Variables=@{}, [switch]$ReadOnly, [switch]$RejectProbe)
  if ($DatabaseName -notin @('postgres','nvhub_homologacao','ecommerce','template0','template1') -or $RoleName -notin @('postgres','nvhub_homolog_runtime','nvhub_homolog_migrator') -or $HostAddress -notin @('127.0.0.1','::1')) { throw 'Destino fora do escopo.' }
  if (-not $RejectProbe -and ($HostAddress -ne '127.0.0.1' -or $DatabaseName -notin @('postgres','nvhub_homologacao'))) { throw 'Conexao positiva fora do escopo.' }
  $env:PGOPTIONS = '-c statement_timeout=15000 -c lock_timeout=3000 -c default_transaction_read_only=' + $(if ($ReadOnly) { 'on' } else { 'off' })
  $startInfo = [Diagnostics.ProcessStartInfo]::new()
  $startInfo.FileName = "$pgBin\psql.exe"
  $startInfo.UseShellExecute = $false
  $startInfo.RedirectStandardOutput = $true
  $startInfo.StandardOutputEncoding = $utf8
  $startInfo.RedirectStandardError = [bool]$RejectProbe
  $arguments = @('-X','-q','-A','-t',$(if ($RejectProbe) { '-w' } else { '-W' }),'-h',$HostAddress,'-p','5432','-U',$RoleName,'-d',$DatabaseName,'-v','ON_ERROR_STOP=1','-P','pager=off','-P','footer=off')
  foreach ($key in $Variables.Keys) {
    if ($key -notmatch '^[a-z_]+$' -or $Variables[$key] -match '["\r\n]') { throw 'Variavel psql invalida.' }
    $arguments += @('-v', ('"' + $key + '=' + $Variables[$key] + '"'))
  }
  foreach ($file in $Files) {
    $resolved = [IO.Path]::GetFullPath($file)
    if (-not $resolved.StartsWith(($PSScriptRoot + '\'), [StringComparison]::OrdinalIgnoreCase) -or $resolved -match '["\r\n]') { throw 'Arquivo SQL fora do escopo.' }
    $arguments += @('-f', ('"' + $resolved + '"'))
  }
  if ($RejectProbe) { $arguments += @('-c','"SELECT 1"') }
  $startInfo.Arguments = $arguments -join ' '
  $process = [Diagnostics.Process]::new()
  $process.StartInfo = $startInfo
  $stderrBytes = $null
  try {
    if (-not $process.Start()) { throw 'psql nao iniciou.' }
    # Ler stderr em bytes; PGCLIENTENCODING nao define a locale de libpq/psql.
    # Consumir os dois pipes simultaneamente evita deadlock em erros extensos.
    $stderrBytes = [IO.MemoryStream]::new()
    $stderrTask = if ($RejectProbe) { $process.StandardError.BaseStream.CopyToAsync($stderrBytes) } else { $null }
    $stdout = $process.StandardOutput.ReadToEnd()
    if ($RejectProbe) { [void]$stderrTask.GetAwaiter().GetResult() }
    $stderr = if ($RejectProbe) { ConvertFrom-NvHubPsqlStderrBytes -Bytes $stderrBytes.ToArray() } else { '' }
    $process.WaitForExit()
    if ($RejectProbe) {
      if ($process.ExitCode -eq 0 -or $stderr -notmatch '(?is)pg_hba\.conf.*(?:reject|rejeit)') { throw 'Rejeicao HBA nao comprovada.' }
      return
    }
    if ($process.ExitCode -ne 0) { throw 'psql interrompeu a etapa; nenhuma continuacao automatica.' }
    return $stdout
  } finally { if ($null -ne $stderrBytes) {$stderrBytes.Dispose()}; $process.Dispose() }
}
$savedPg=@{}
Get-ChildItem Env:PG* | ForEach-Object {$savedPg[$_.Name]=$_.Value;Remove-Item -LiteralPath ('Env:'+$_.Name)}
$stage='readonly-preflight'
try {
  foreach($path in @($hbaPath,$recoveryReceipt,$originalPath,(Join-Path $incidentDir 'receipt.json'),(Join-Path $incidentDir 'before.json'))){Assert-NvHubPlainPath $path}
  Assert-NvHubPrivateEvidence $recoveryDir
  $recovery=Get-Content -LiteralPath $recoveryReceipt -Raw -Encoding UTF8 | ConvertFrom-Json
  Assert-NvHubPhysicalInstance
  # Handle SEM WRITE_DAC/GENERIC_WRITE: impede escrita/substituicao de conteudo.
  # Nao ha fallback sem SACL; falta do privilegio bloqueia Plan e Apply.
  $locked=[NvHub.LockedHba]::new($hbaPath,$false,$true)
  $hbaRaw=Assert-NvHubHbaUnchanged
  [byte[]]$original=[IO.File]::ReadAllBytes($originalPath)
  $incident=Get-Content -LiteralPath (Join-Path $incidentDir 'receipt.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  Assert-NvHubRecoveryEvidence $incident $original ($locked.Content()) $incident.runId
  $contentBackup=Join-Path $recoveryDir 'published-content.before'
  Assert-NvHubPlainPath $contentBackup
  if((Get-NvHubHbaSha256 ([IO.File]::ReadAllBytes($contentBackup))) -cne $recovery.publishedHash){throw 'Backup da recuperacao divergente.'}
  $savedDescriptor=[Security.AccessControl.RawSecurityDescriptor]::new([Convert]::FromBase64String($recovery.beforeDescriptorBase64),0)
  if((Get-NvHubDescriptorKey ($savedDescriptor.GetSddlForm('All')) -IncludeAudit) -cne $recovery.plan.currentKey){throw 'Backup do descritor anterior divergente.'}
  $env:PGCLIENTENCODING='UTF8';$env:PGCONNECT_TIMEOUT='5';$env:PGAPPNAME='nvhub-local-bootstrap-resume';$env:PGSSLMODE='disable'
  $env:PGPASSFILE=Join-Path $recoveryDir ('absent-'+[guid]::NewGuid().ToString()+'.pgpass')
  Write-Host 'Inspecao autenticada READ ONLY. Digite a senha administrativa somente no prompt oculto do psql.'
  $beforeJson=Invoke-NvHubPsql -Files @("$PSScriptRoot\inspect-postgresql-local.sql") -ReadOnly
  $before=ConvertFrom-NvHubInspectionJson -Json $beforeJson
  Assert-NvHubBootstrapHbaRules $before.hbaRules
  if($before.instance.passwordEncryption -cne 'scram-sha-256'){throw 'SCRAM nao configurado.'}
  $baseline=ConvertFrom-NvHubInspectionJson -Json ([IO.File]::ReadAllText((Join-Path $incidentDir 'before.json'),$utf8))
  Assert-NvHubExistingCatalog $baseline $before.databases $before.roles
  $state=Get-NvHubBootstrapCatalogState $before
  # Comprovar regras efetivas por rejeicao nas novas conexoes Windows (sem senha).
  foreach($hostAddress in @('127.0.0.1','::1')){foreach($roleName in @('nvhub_homolog_runtime','nvhub_homolog_migrator')){
    Invoke-NvHubPsql -DatabaseName postgres -RoleName $roleName -HostAddress $hostAddress -ReadOnly -RejectProbe
  }}
  $planReport=[ordered]@{mode=$Mode;status='ready-to-create';at=[DateTimeOffset]::Now.ToString('o');physicalIdentityVerified=$true;sqlIdentityVerified=$true;systemIdentifier='7616508317758416964';aclRecoveryRunId=$AclRecoveryRunId;hbaState='already-recovered';hbaPublicationSkipped=$true;hbaReloadSkipped=$true;hbaHash=$recovery.publishedHash;fullDescriptorVerified=$true;networkServiceAccessPreserved=$true;catalogState=$state;postgresqlObjectsWritten=$false}
  if($state -ceq 'complete-candidate') {
    $verifiedRuns=@()
    foreach($directory in @(Get-ChildItem -LiteralPath (Join-Path $taskRoot '.homologacao') -Directory -Filter 'bootstrap-*')){
      $candidateReceipt=Join-Path $directory.FullName 'receipt.json'
      if(-not (Test-Path -LiteralPath $candidateReceipt)){continue}
      Assert-NvHubPlainPath $candidateReceipt
      $prior=Get-Content -LiteralPath $candidateReceipt -Raw -Encoding UTF8 | ConvertFrom-Json
      if($prior.status -ceq 'bootstrap-verified' -and $prior.bootstrapMode -ceq 'resume-objects-only-v1' -and $prior.aclRecoveryRunId -ceq $AclRecoveryRunId){$verifiedRuns += [pscustomobject]@{receipt=$prior;directory=$directory.FullName}}
    }
    if($verifiedRuns.Count -ne 1){throw 'Objetos existentes sem recibo unico verificado; nao adotar.'}
    $prior=$verifiedRuns[0].receipt
    Assert-NvHubPrivateEvidence $verifiedRuns[0].directory
    if($prior.systemIdentifier -cne '7616508317758416964' -or $prior.hbaHash -cne $recovery.publishedHash -or $prior.migrationsExecuted -ne $false -or $prior.seedsExecuted -ne $false){throw 'Recibo de bootstrap anterior divergente.'}
    $catalog=Read-NvHubCatalog
    Assert-NvHubCompletedBootstrap $catalog $prior.databaseIdentity $prior.provenance
    $null=Assert-NvHubHbaUnchanged;Assert-NvHubPhysicalInstance
    $planReport.status='already-bootstrapped';$planReport.databaseIdentity=$prior.databaseIdentity
    $planReport | ConvertTo-Json -Depth 8
    return
  }
  if($Mode -ceq 'Plan'){$null=Assert-NvHubHbaUnchanged;Assert-NvHubPhysicalInstance;$planReport | ConvertTo-Json -Depth 8;return}
  # A primeira escrita de objetos so pode ocorrer abaixo, em Apply autorizado.
  $runId=[guid]::NewGuid().ToString();$databaseIdentity=[guid]::NewGuid().ToString()
  $provenance='nvhub-local-bootstrap-v1:'+$runId+':'+$databaseIdentity+':7616508317758416964'
  $runDir=Join-Path $taskRoot ('.homologacao\bootstrap-'+$runId)
  $null=New-Item -ItemType Directory -Path $runDir
  $privateAcl=[Security.AccessControl.DirectorySecurity]::new();$privateAcl.SetAccessRuleProtection($true,$false)
  foreach($sid in @([Security.Principal.WindowsIdentity]::GetCurrent().User,[Security.Principal.SecurityIdentifier]::new('S-1-5-18'),[Security.Principal.SecurityIdentifier]::new('S-1-5-32-544'))){$privateAcl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))}
  Set-Acl -LiteralPath $runDir -AclObject $privateAcl
  Assert-NvHubPrivateEvidence $runDir
  $receiptPath=Join-Path $runDir 'receipt.json'
  $ledger=[ordered]@{status='prepared-before-object-write';startedAt=[DateTimeOffset]::UtcNow.ToString('o');runId=$runId;databaseIdentity=$databaseIdentity;provenance=$provenance;bootstrapMode='resume-objects-only-v1';aclRecoveryRunId=$AclRecoveryRunId;systemIdentifier='7616508317758416964';hbaHash=$recovery.publishedHash;hbaFullDescriptorBase64=[Convert]::ToBase64String($locked.Descriptor());hbaPublicationSkipped=$true;hbaReloadSkipped=$true;hbaApplied=$false;scopes=@('local-bootstrap-objects-only');migrationsExecuted=$false;seedsExecuted=$false;objectCreationAttempted=$false}
  [IO.File]::WriteAllText((Join-Path $runDir 'before.json'),$beforeJson,$utf8)
  [IO.File]::WriteAllBytes((Join-Path $runDir 'hba-published.snapshot'),$locked.Content())
  Save-NvHubReceipt
  $saved=Get-Content -LiteralPath $receiptPath -Raw -Encoding UTF8 | ConvertFrom-Json
  $savedRaw=[Security.AccessControl.RawSecurityDescriptor]::new([Convert]::FromBase64String($saved.hbaFullDescriptorBase64),0)
  if((Get-NvHubDescriptorKey ($savedRaw.GetSddlForm('All')) -IncludeAudit) -cne (Get-NvHubDescriptorKey ($hbaRaw.GetSddlForm('All')) -IncludeAudit) -or (Get-NvHubHbaSha256 ([IO.File]::ReadAllBytes((Join-Path $runDir 'hba-published.snapshot')))) -cne $recovery.publishedHash){throw 'Novo snapshot nao verificavel.'}
  Assert-NvHubPhysicalInstance;$null=Assert-NvHubHbaUnchanged
  if([DateTimeOffset]::UtcNow-[DateTimeOffset]::Parse($before.inspectedAt) -gt [TimeSpan]::FromMinutes(10)){throw 'Preflight expirou antes da escrita.'}
  $stage='object-creation';$ledger.objectCreationAttempted=$true;Save-NvHubReceipt
  Write-Host 'HBA ja recuperado: publicacao, recuperacao ACL e reload integralmente pulados.'
  Write-Host 'Criacao exclusiva de banco/roles/marcador. Senhas somente nos prompts ocultos.'
  $null=Invoke-NvHubPsql -Files @("$PSScriptRoot\homologacao\bootstrap-postgres-local.sql") -Variables @{bootstrap_approved='APPROVED_LOCAL_BOOTSTRAP_ONLY';database_identity=$databaseIdentity;bootstrap_provenance=$provenance}
  $stage='readonly-verification'
  $catalog=Read-NvHubCatalog
  Assert-NvHubCompletedBootstrap $catalog $databaseIdentity $provenance
  $afterJson=Invoke-NvHubPsql -Files @("$PSScriptRoot\inspect-postgresql-local.sql") -ReadOnly
  $after=ConvertFrom-NvHubInspectionJson -Json $afterJson
  Assert-NvHubExistingCatalog $before $after.databases $after.roles
  Assert-NvHubBootstrapHbaRules $after.hbaRules
  [IO.File]::WriteAllText((Join-Path $runDir 'catalog.json'),($catalog | ConvertTo-Json -Depth 12),$utf8)
  [IO.File]::WriteAllText((Join-Path $runDir 'after.json'),$afterJson,$utf8)
  foreach($roleName in @('nvhub_homolog_runtime','nvhub_homolog_migrator')){
    Write-Host ('Conexao READ ONLY de '+$roleName+'; digite sua senha no prompt oculto.')
    $probe=Invoke-NvHubPsql -DatabaseName nvhub_homologacao -RoleName $roleName -Files @("$PSScriptRoot\homologacao\bootstrap-probe-local.sql") -ReadOnly | ConvertFrom-Json
    if($probe.role -cne $roleName -or $probe.database -cne 'nvhub_homologacao' -or $probe.instance.system_identifier -cne '7616508317758416964' -or $probe.instance.hba_isolated -ne $true -or $probe.instance.control_protected -ne $true -or $probe.instance.database_privileges_limited -ne $true -or @($probe.marker).Count -ne 1 -or $probe.marker[0].identity -cne $databaseIdentity){throw 'Conexao dedicada divergente.'}
    [IO.File]::WriteAllText((Join-Path $runDir ($roleName+'-readonly.json')),($probe | ConvertTo-Json -Depth 12),$utf8)
  }
  $rejections=@()
  foreach($hostAddress in @('127.0.0.1','::1')){foreach($roleName in @('nvhub_homolog_runtime','nvhub_homolog_migrator')){foreach($dbName in @('ecommerce','postgres','template0','template1')){
    Invoke-NvHubPsql -DatabaseName $dbName -RoleName $roleName -HostAddress $hostAddress -ReadOnly -RejectProbe
    $rejections += @{host=$hostAddress;role=$roleName;database=$dbName;rejectedByHba=$true}
  }}}
  [IO.File]::WriteAllText((Join-Path $runDir 'rejections.json'),($rejections | ConvertTo-Json -Depth 6),$utf8)
  $null=Assert-NvHubHbaUnchanged;Assert-NvHubPhysicalInstance
  $ledger.status='bootstrap-verified';$ledger.completedAt=[DateTimeOffset]::UtcNow.ToString('o');$ledger.existingCatalogMetadataUnchanged=$true;$ledger.rejectedConnections=16;Save-NvHubReceipt
  Write-Host ('BOOTSTRAP_VERIFIED: '+$runDir)
  Write-Host 'HBA/conteudo/ACL intactos. Nenhuma migration, seed ou teste SQL com escrita executado.'
} catch {
  if($null -ne $ledger -and $null -ne $receiptPath){$ledger.status='stopped-on-failure';$ledger.failedStage=$stage;Save-NvHubReceipt;Write-Host ('BOOTSTRAP_STOPPED: etapa='+$stage+'; evidencias='+$runDir)}
  throw
} finally {
  if($null -ne $locked){$locked.Dispose()}
  Get-ChildItem Env:PG* | ForEach-Object {Remove-Item -LiteralPath ('Env:'+$_.Name)}
  foreach($name in $savedPg.Keys){Set-Item -LiteralPath ('Env:'+$name) -Value $savedPg[$name]}
}
