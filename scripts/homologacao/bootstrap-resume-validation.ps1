. "$PSScriptRoot\hba-recovery.ps1"
function Get-NvHubBootstrapCatalogState($Inspection) {
  $db=@($Inspection.databases | Where-Object name -ceq 'nvhub_homologacao')
  $roles=@($Inspection.roles | Where-Object {$_.name -cin @('nvhub_homolog_runtime','nvhub_homolog_migrator')})
  if ($db.Count -eq 0 -and $roles.Count -eq 0) {return 'empty'}
  if ($db.Count -eq 1 -and $roles.Count -eq 2) {return 'complete-candidate'}
  throw 'BOOTSTRAP_PARTIAL_OR_UNKNOWN: nao adotar objetos nem alterar senhas/LOGIN; revisar evidencias.'
}
function Assert-NvHubRecoveredHba($Recovery,[string]$RecoveryRunId,[byte[]]$Content,[string]$FullSddl) {
  $expected='O:BAG:S-1-5-21-1130675414-3945498512-1250117646-1001D:AI(A;ID;FA;;;BA)(A;ID;FA;;;SY)(A;ID;FA;;;NS)(A;ID;FA;;;S-1-5-21-1130675414-3945498512-1250117646-1001)'
  if ($RecoveryRunId -cne '2b9f28ae-ddae-4d17-9d17-613c4c45fff0' -or $Recovery.evidenceRunId -cne 'da2f39c3-ac78-4688-be5c-bd7832f62c41' -or $Recovery.systemIdentifier -cne '7616508317758416964' -or $Recovery.mode -cne 'Apply' -or $Recovery.status -cne 'acl-recovered' -or $Recovery.currentAuditReadable -ne $true -or $Recovery.sqlIdentityVerified -ne $true -or $Recovery.saclPreserved -ne $true -or $Recovery.writesPerformed -ne $true -or @($Recovery.applyBlockedReasons).Count -ne 0) {throw 'RECOVERY_RECEIPT_INVALID'}
  if ($Recovery.publishedHash -cne '918d201a6932c62570c8e2871a63a253fad49255d78dde0e0c78960675799d31' -or (Get-NvHubHbaSha256 $Content) -cne $Recovery.publishedHash) {throw 'RECOVERED_HBA_HASH_CHANGED'}
  if ((Get-NvHubDescriptorKey $Recovery.afterSddl) -cne (Get-NvHubDescriptorKey $expected) -or (Get-NvHubDescriptorKey $FullSddl -IncludeAudit) -cne (Get-NvHubDescriptorKey $Recovery.afterSddl -IncludeAudit)) {throw 'RECOVERED_HBA_DESCRIPTOR_CHANGED'}
  $plan=Get-NvHubAclRecoveryPlan $FullSddl $expected $expected
  if ($plan.state -cne 'already-recovered') {throw 'HBA_NOT_ALREADY_RECOVERED'}
}
function Assert-NvHubBootstrapHbaRules($Rules) {
  $rulesArray=@($Rules)
  if ($rulesArray.Count -ne 10 -or @($rulesArray | Where-Object {$_.hasError -ne $false -or $_.method -cin @('trust','')}).Count) {throw 'HBA_RULES_INVALID'}
  $expected=@(
    @('host','nvhub_homologacao','127.0.0.1','255.255.255.255','scram-sha-256'),
    @('host','all','0.0.0.0','0.0.0.0','reject'),
    @('host','all','::','::','reject'),
    @('local','all','','','reject')
  )
  for($i=0;$i -lt 4;$i++) {
    $rule=$rulesArray[$i];$item=$expected[$i]
    if ([int]$rule.order -ne $i+1 -or $rule.type -cne $item[0] -or (@($rule.databases) -join ',') -cne $item[1] -or (@($rule.roles) -join ',') -cne 'nvhub_homolog_runtime,nvhub_homolog_migrator' -or [string]$rule.address -cne $item[2] -or [string]$rule.netmask -cne $item[3] -or $rule.method -cne $item[4]) {throw 'HBA_PREFIX_RULE_CHANGED'}
  }
  for($i=4;$i -lt 10;$i++) {if ($rulesArray[$i].method -cne 'scram-sha-256') {throw 'HBA_ORIGINAL_AUTH_CHANGED'}}
}
function Assert-NvHubExistingCatalog($Before,$AfterDatabases,$AfterRoles) {
  $beforeDbs=@($Before.databases | Where-Object name -cne 'nvhub_homologacao')
  $afterDbs=@($AfterDatabases | Where-Object name -cne 'nvhub_homologacao')
  if ($beforeDbs.Count -ne $afterDbs.Count) {throw 'PREEXISTING_DATABASE_INVENTORY_CHANGED'}
  foreach($db in $beforeDbs) {
    $match=@($afterDbs | Where-Object name -ceq $db.name)
    if($match.Count -ne 1) {throw 'PREEXISTING_DATABASE_MISSING'}
    foreach($key in @('name','owner','oid','encoding','allowConnections','template','collation','ctype','connectionLimit','aclDigest','settingsDigest')) {
      if($null -eq $db.$key -or [string]$db.$key -cne [string]$match[0].$key) {throw ('PREEXISTING_DATABASE_CHANGED: '+$key)}
    }
  }
  $excluded=@('nvhub_homolog_runtime','nvhub_homolog_migrator')
  $beforeRoles=@($Before.roles | Where-Object {$_.name -cnotin $excluded})
  $afterRoleArray=@($AfterRoles | Where-Object {$_.name -cnotin $excluded})
  if($beforeRoles.Count -ne $afterRoleArray.Count) {throw 'PREEXISTING_ROLE_INVENTORY_CHANGED'}
  foreach($role in $beforeRoles) {
    $match=@($afterRoleArray | Where-Object name -ceq $role.name)
    if($match.Count -ne 1) {throw 'PREEXISTING_ROLE_MISSING'}
    foreach($key in @('name','superuser','createDatabase','createRole','replication','bypassRls','inherit','login','connectionLimit')) {
      if($null -eq $role.$key -or [string]$role.$key -cne [string]$match[0].$key) {throw ('PREEXISTING_ROLE_CHANGED: '+$key)}
    }
  }
}
function Assert-NvHubCompletedBootstrap($Catalog,[string]$Identity,[string]$Provenance) {
  if ($Catalog.database.name -cne 'nvhub_homologacao' -or $Catalog.database.owner -cne 'postgres' -or $Catalog.database.provenance -cne $Provenance -or $Catalog.publicRelations -ne 0) {throw 'BOOTSTRAP_DATABASE_MISMATCH'}
  $instance=$Catalog.instance
  if ($instance.system_identifier -cne '7616508317758416964' -or $instance.server_major -ne 16 -or $instance.address -cne '127.0.0.1' -or $instance.port -ne 5432 -or $instance.hba_isolated -ne $true -or $instance.control_protected -ne $true -or $instance.database_privileges_limited -ne $true) {throw 'BOOTSTRAP_ISOLATION_MISMATCH'}
  if (@($Catalog.marker).Count -ne 1 -or $Catalog.marker[0].identity -cne $Identity -or $Catalog.marker[0].database_name -cne 'nvhub_homologacao' -or $Catalog.marker[0].instance_system_identifier -cne '7616508317758416964' -or $Catalog.marker[0].environment -cne 'homologacao' -or $Catalog.marker[0].target_mode -cne 'postgres-local') {throw 'BOOTSTRAP_MARKER_MISMATCH'}
  if (@($Catalog.roles).Count -ne 2) {throw 'BOOTSTRAP_ROLE_COUNT'}
  foreach($name in @('nvhub_homolog_runtime','nvhub_homolog_migrator')) {
    $matches=@($Catalog.roles | Where-Object name -ceq $name)
    if($matches.Count -ne 1){throw 'BOOTSTRAP_ROLE_MISSING'}
    $role=$matches[0]
    if($role.login -ne $true -or $role.scramPasswordStored -ne $true -or $role.provenance -cne $Provenance -or $role.connectionLimit -ne $(if($name -ceq 'nvhub_homolog_runtime'){8}else{3})) {throw 'BOOTSTRAP_ROLE_LOGIN_OR_PROVENANCE'}
    foreach($flag in @('superuser','createDatabase','createRole','replication','bypassRls','inherit','memberOfOtherRoles','hasMembers','controlSchemaCreate','markerWrite','databaseCreateOrTemp')) {if($role.$flag -ne $false){throw ('BOOTSTRAP_ROLE_PRIVILEGE: '+$flag)}}
    if($role.publicSchemaCreate -ne ($name -ceq 'nvhub_homolog_migrator')) {throw 'BOOTSTRAP_PUBLIC_SCHEMA_GRANT'}
  }
  Assert-NvHubBootstrapHbaRules $Catalog.hbaRules
}
