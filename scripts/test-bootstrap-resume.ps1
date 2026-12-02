param([switch]$BothRuntimes)
$ErrorActionPreference='Stop'
if($BothRuntimes){
 $command=Get-Command pwsh.exe -ErrorAction SilentlyContinue
 $pwsh=if($null -ne $command){$command.Source}else{Join-Path ([Environment]::GetFolderPath('UserProfile')) '.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe'}
 if(-not (Test-Path -LiteralPath $pwsh)){throw 'PowerShell 7 nao encontrado.'}
 $failed=@()
 foreach($runtime in @('C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe',$pwsh)){
  & $runtime -NoLogo -NoProfile -File $PSCommandPath
  if($LASTEXITCODE -ne 0){$failed += [IO.Path]::GetFileName($runtime)}
 }
 if($failed.Count){throw ('RUNTIME_FAILED '+($failed -join ','))}
 return
}
. "$PSScriptRoot\homologacao\bootstrap-resume-validation.ps1"
$script:passed=0
function Check([string]$Name,[scriptblock]$Test){try{& $Test;$script:passed++}catch{throw ('RESUME_TEST_FAILED '+$Name+': '+$_.Exception.Message)}}
function Assert([bool]$Condition){if(-not $Condition){throw 'ASSERT'}}
function Denied([scriptblock]$Test){try{& $Test | Out-Null}catch{return};throw 'UNSAFE_ACCEPTED'}
function Clone($Value){return $Value | ConvertTo-Json -Depth 20 | ConvertFrom-Json}
$root=Split-Path -Parent $PSScriptRoot
$recovery=Get-Content -LiteralPath (Join-Path $root '.homologacao\acl-recovery-2b9f28ae-ddae-4d17-9d17-613c4c45fff0\recovery.json') -Raw | ConvertFrom-Json
$bytes=[IO.File]::ReadAllBytes((Join-Path $root '.homologacao\acl-recovery-2b9f28ae-ddae-4d17-9d17-613c4c45fff0\published-content.before'))
$recoveryId='2b9f28ae-ddae-4d17-9d17-613c4c45fff0'
Check 'recuperacao concluida reconhecida' {Assert-NvHubRecoveredHba $recovery $recoveryId $bytes $recovery.afterSddl}
Check 'ACE redundante reapareceu' {Denied {Assert-NvHubRecoveredHba $recovery $recoveryId $bytes $recovery.currentSddl}}
Check 'SACL posterior alterada bloqueia' {Denied {Assert-NvHubRecoveredHba $recovery $recoveryId $bytes ($recovery.afterSddl+'S:(AU;SAFA;FR;;;WD)')}}
Check 'conteudo divergente bloqueia' {$bad=[byte[]]$bytes.Clone();$bad[0]=0;Denied {Assert-NvHubRecoveredHba $recovery $recoveryId $bad $recovery.afterSddl}}
foreach($field in @('systemIdentifier','status','mode','publishedHash','evidenceRunId','afterSddl')){
 Check ('recibo '+$field) {$bad=Clone $recovery;$bad.$field='invalid';Denied {Assert-NvHubRecoveredHba $bad $recoveryId $bytes $recovery.afterSddl}}
}
foreach($field in @('currentAuditReadable','sqlIdentityVerified','saclPreserved','writesPerformed')){
 Check ('recibo booleano '+$field) {$bad=Clone $recovery;$bad.$field=$false;Denied {Assert-NvHubRecoveredHba $bad $recoveryId $bytes $recovery.afterSddl}}
}
$inspection=Get-Content -LiteralPath (Join-Path $root '.homologacao\bootstrap-da2f39c3-ac78-4688-be5c-bd7832f62c41\before.json') -Raw | ConvertFrom-Json
Check 'catalogo vazio' {Assert ((Get-NvHubBootstrapCatalogState $inspection) -ceq 'empty')}
foreach($names in @(@('nvhub_homolog_runtime'),@('nvhub_homolog_migrator'),@('nvhub_homolog_runtime','nvhub_homolog_migrator'))){
 Check 'roles parciais sem banco' {$bad=Clone $inspection;$bad.roles += @($names | ForEach-Object {[pscustomobject]@{name=$_}});Denied {Get-NvHubBootstrapCatalogState $bad}}
}
Check 'banco sem roles' {$bad=Clone $inspection;$bad.databases += [pscustomobject]@{name='nvhub_homologacao'};Denied {Get-NvHubBootstrapCatalogState $bad}}
Check 'catalogo completo exige provas adicionais' {$bad=Clone $inspection;$bad.databases += [pscustomobject]@{name='nvhub_homologacao'};$bad.roles += @([pscustomobject]@{name='nvhub_homolog_runtime'},[pscustomobject]@{name='nvhub_homolog_migrator'});Assert ((Get-NvHubBootstrapCatalogState $bad) -ceq 'complete-candidate')}
$rules=@()
$prefix=@(@('host','nvhub_homologacao','127.0.0.1','255.255.255.255','scram-sha-256'),@('host','all','0.0.0.0','0.0.0.0','reject'),@('host','all','::','::','reject'),@('local','all','','','reject'))
for($i=0;$i -lt 4;$i++){$rules += [pscustomobject]@{order=$i+1;type=$prefix[$i][0];databases=@($prefix[$i][1]);roles=@('nvhub_homolog_runtime','nvhub_homolog_migrator');address=$prefix[$i][2];netmask=$prefix[$i][3];method=$prefix[$i][4];hasError=$false}}
$rules += @($inspection.hbaRules)
Check 'dez regras publicadas' {Assert-NvHubBootstrapHbaRules $rules}
foreach($field in @('order','type','databases','roles','address','netmask','method','hasError')){
 Check ('prefixo alterado '+$field) {$bad=Clone $rules;$bad[0].$field=$(if($field -ceq 'hasError'){$true}else{'invalid'});Denied {Assert-NvHubBootstrapHbaRules $bad}}
}
Check 'regra trust original' {$bad=Clone $rules;$bad[5].method='trust';Denied {Assert-NvHubBootstrapHbaRules $bad}}
Check 'regra faltante' {Denied {Assert-NvHubBootstrapHbaRules $rules[0..8]}}
Check 'catalogos anteriores intactos' {Assert-NvHubExistingCatalog $inspection $inspection.databases $inspection.roles}
foreach($field in @('owner','oid','aclDigest','settingsDigest')){
 Check ('banco anterior alterado '+$field) {$bad=Clone $inspection;$bad.databases[0].$field='invalid';Denied {Assert-NvHubExistingCatalog $inspection $bad.databases $bad.roles}}
}
Check 'role anterior alterada' {$bad=Clone $inspection;$bad.roles[0].login=-not $bad.roles[0].login;Denied {Assert-NvHubExistingCatalog $inspection $bad.databases $bad.roles}}
$identity='11111111-1111-4111-8111-111111111111';$provenance='fixture-provenance'
$catalog=[pscustomobject]@{
 database=@{name='nvhub_homologacao';owner='postgres';provenance=$provenance};publicRelations=0
 instance=@{system_identifier='7616508317758416964';server_major=16;address='127.0.0.1';port=5432;hba_isolated=$true;control_protected=$true;database_privileges_limited=$true}
 marker=@(@{identity=$identity;database_name='nvhub_homologacao';instance_system_identifier='7616508317758416964';environment='homologacao';target_mode='postgres-local'})
 roles=@();hbaRules=$rules
}
foreach($name in @('nvhub_homolog_runtime','nvhub_homolog_migrator')){
 $catalog.roles += [pscustomobject]@{name=$name;login=$true;scramPasswordStored=$true;provenance=$provenance;connectionLimit=$(if($name -ceq 'nvhub_homolog_runtime'){8}else{3});superuser=$false;createDatabase=$false;createRole=$false;replication=$false;bypassRls=$false;inherit=$false;memberOfOtherRoles=$false;hasMembers=$false;controlSchemaCreate=$false;markerWrite=$false;databaseCreateOrTemp=$false;publicSchemaCreate=($name -ceq 'nvhub_homolog_migrator')}
}
Check 'concluido reconhecido sem recriar' {Assert-NvHubCompletedBootstrap $catalog $identity $provenance}
foreach($flag in @('superuser','createDatabase','createRole','replication','bypassRls','inherit','memberOfOtherRoles','hasMembers','controlSchemaCreate','markerWrite','databaseCreateOrTemp')){
 Check ('privilegio indevido '+$flag) {$bad=Clone $catalog;$bad.roles[0].$flag=$true;Denied {Assert-NvHubCompletedBootstrap $bad $identity $provenance}}
}
Check 'SCRAM ausente' {$bad=Clone $catalog;$bad.roles[0].scramPasswordStored=$false;Denied {Assert-NvHubCompletedBootstrap $bad $identity $provenance}}
Check 'proveniencia falsa' {Denied {Assert-NvHubCompletedBootstrap $catalog $identity 'other-run'}}
Check 'marcador alheio' {Denied {Assert-NvHubCompletedBootstrap $catalog '22222222-2222-4222-8222-222222222222' $provenance}}
Check 'dados aplicacao inesperados' {$bad=Clone $catalog;$bad.publicRelations=1;Denied {Assert-NvHubCompletedBootstrap $bad $identity $provenance}}
$entry=Join-Path $PSScriptRoot 'bootstrap-postgresql-local.ps1'
Check 'caminho antigo bloqueado' {Denied {& $entry -AuthorizedBootstrap}}
Check 'Apply sem autorizacao' {Denied {& $entry -Mode Apply -ResumeRecoveredHba}}
Check 'Plan com autorizacao ambiguo' {Denied {& $entry -Mode Plan -ResumeRecoveredHba -AuthorizedBootstrap}}
Check 'recuperacao alheia bloqueada' {Denied {& $entry -ResumeRecoveredHba -AclRecoveryRunId 'other'}}
Check 'espera stderr nao emite VoidTaskResult nem perde bytes' {
 $line=@(Get-Content -LiteralPath $entry | Where-Object {$_ -match '\$stderrTask\.GetAwaiter\(\)\.GetResult\(\)'})
 Assert ($line.Count -eq 1)
 $wait=[scriptblock]::Create($line[0]);$RejectProbe=$true
 $source=[IO.MemoryStream]::new([byte[]]@(1,2,3));$destination=[IO.MemoryStream]::new()
 try {
  $stderrTask=$source.CopyToAsync($destination)
  $emitted=@(& $wait)
  Assert ($emitted.Count -eq 0);Assert ([Convert]::ToBase64String($destination.ToArray()) -ceq 'AQID')
 } finally {$source.Dispose();$destination.Dispose()}
}
Check 'espera stderr continua propagando falha assincrona' {
 $line=@(Get-Content -LiteralPath $entry | Where-Object {$_ -match '\$stderrTask\.GetAwaiter\(\)\.GetResult\(\)'})
 $wait=[scriptblock]::Create($line[0]);$RejectProbe=$true
 $completion=[Threading.Tasks.TaskCompletionSource[int]]::new()
 $completion.SetException([InvalidOperationException]::new('ASYNC_FIXTURE_FAILURE'))
 $stderrTask=$completion.Task
 $caught=$false
 try {& $wait}catch{if($_.Exception.GetBaseException().Message -cne 'ASYNC_FIXTURE_FAILURE'){throw};$caught=$true}
 Assert $caught
}
Write-Output ('PASS bootstrap resume: '+$script:passed+' contratos; PowerShell '+$PSVersionTable.PSVersion+'; nenhuma conexao ou escrita PostgreSQL.')
