. "$PSScriptRoot\bootstrap-hba-validation.ps1"
function Initialize-NvHubHbaNative {
  if (-not ('NvHub.LockedHba' -as [type])) { Add-Type -Path "$PSScriptRoot\hba-security-native.cs" }
}
function Get-NvHubHbaSha256([byte[]]$Bytes) {
  $hash=[Security.Cryptography.SHA256]::Create()
  try { return [BitConverter]::ToString($hash.ComputeHash($Bytes)).Replace('-','').ToLowerInvariant() } finally {$hash.Dispose()}
}
function Get-NvHubDescriptorKey {
  param([string]$Sddl,[switch]$IncludeAudit)
  $raw=[Security.AccessControl.RawSecurityDescriptor]::new($Sddl)
  # SIDs e bytes das ACEs mantem ordem, tipo, mascara, heranca e object GUIDs.
  if ($null -eq $raw.DiscretionaryAcl) { throw 'DACL ausente proibida.' }
  $parts=@($raw.Owner.Value,$raw.Group.Value,[string]([int]$raw.ControlFlags -band 0x55CF),[string]$raw.DiscretionaryAcl.Revision)
  foreach ($ace in $raw.DiscretionaryAcl) { $bytes=New-Object byte[] $ace.BinaryLength; $ace.GetBinaryForm($bytes,0); $parts += [Convert]::ToBase64String($bytes) }
  if ($IncludeAudit) {
    $parts += ('audit-flags='+([int]$raw.ControlFlags -band 0x2A30))
    if ($null -eq $raw.SystemAcl) {$parts += 'sacl:null'} else { $bytes=New-Object byte[] $raw.SystemAcl.BinaryLength; $raw.SystemAcl.GetBinaryForm($bytes,0); $parts += ('sacl:'+ [Convert]::ToBase64String($bytes)) }
  }
  return $parts -join '|'
}
function Get-NvHubDescriptorDifferences([string]$ExpectedSddl,[string]$ActualSddl) {
  $expected=[Security.AccessControl.RawSecurityDescriptor]::new($ExpectedSddl)
  $actual=[Security.AccessControl.RawSecurityDescriptor]::new($ActualSddl)
  $differences=@()
  if ($expected.Owner.Value -cne $actual.Owner.Value) {$differences += 'OWNER'}
  if ($expected.Group.Value -cne $actual.Group.Value) {$differences += 'GROUP'}
  if (([int]$expected.ControlFlags -band 0x55CF) -ne ([int]$actual.ControlFlags -band 0x55CF)) {$differences += 'DACL_DESCRIPTOR_FLAGS'}
  if (([int]$expected.ControlFlags -band 0x2A30) -ne ([int]$actual.ControlFlags -band 0x2A30)) {$differences += 'SACL_DESCRIPTOR_FLAGS'}
  foreach ($section in @('DiscretionaryAcl','SystemAcl')) {
    $left=$expected.$section;$right=$actual.$section
    $label=if ($section -ceq 'DiscretionaryAcl') {'DACL_ACES_ORDER_SIDS_MASKS_FLAGS'} else {'SACL_ACES'}
    if (($null -eq $left) -ne ($null -eq $right)) {$differences += $label;continue}
    if ($null -eq $left) {continue}
    $leftBytes=New-Object byte[] $left.BinaryLength;$left.GetBinaryForm($leftBytes,0)
    $rightBytes=New-Object byte[] $right.BinaryLength;$right.GetBinaryForm($rightBytes,0)
    if ([Convert]::ToBase64String($leftBytes) -cne [Convert]::ToBase64String($rightBytes)) {$differences += $label}
  }
  return $differences
}
function Get-NvHubAclRecoveryPlan {
  param([Parameter(Mandatory=$true)][string]$CurrentSddl,[Parameter(Mandatory=$true)][string]$ReferenceSddl,[Parameter(Mandatory=$true)][string]$ExpectedReferenceSddl)
  $referenceKey=Get-NvHubDescriptorKey $ReferenceSddl
  if ($referenceKey -cne (Get-NvHubDescriptorKey $ExpectedReferenceSddl)) { throw 'Referencia historica ACL divergente.' }
  $current=[Security.AccessControl.RawSecurityDescriptor]::new($CurrentSddl)
  $desired=[Security.AccessControl.RawSecurityDescriptor]::new($CurrentSddl)
  $state='already-recovered'
  if ((Get-NvHubDescriptorKey $CurrentSddl) -cne $referenceKey) {
    if ($current.DiscretionaryAcl.Count -ne 5) { throw 'DACL fora do reparo restrito.' }
    $ace=$current.DiscretionaryAcl[0]
    if ($ace -isnot [Security.AccessControl.CommonAce] -or $ace.AceType -ne [Security.AccessControl.AceType]::AccessAllowed -or $ace.AceFlags -ne [Security.AccessControl.AceFlags]::None -or $ace.AccessMask -ne 0x1F01FF -or $ace.SecurityIdentifier.Value -cne $current.Group.Value -or $ace.IsCallback) { throw 'ACE adicional nao corresponde ao diagnostico.' }
    $desired.DiscretionaryAcl.RemoveAce(0)
    if ((Get-NvHubDescriptorKey ($desired.GetSddlForm('All'))) -cne $referenceKey) { throw 'Reparo mudaria outras permissoes/owner/grupo/heranca/ordem.' }
    $state='remove-single-explicit-duplicate'
  }
  $service=@($desired.DiscretionaryAcl | Where-Object { $_.SecurityIdentifier.Value -ceq 'S-1-5-20' -and $_.AceType -eq 'AccessAllowed' -and ($_.AccessMask -band 0x120089) -eq 0x120089 })
  if ($service.Count -ne 1) { throw 'Acesso NetworkService nao comprovado.' }
  [pscustomobject]@{state=$state;desiredSddl=$desired.GetSddlForm('All');currentKey=(Get-NvHubDescriptorKey $CurrentSddl -IncludeAudit);desiredKey=(Get-NvHubDescriptorKey ($desired.GetSddlForm('All')) -IncludeAudit);serviceSid='S-1-5-20';changesContent=$false;changesSacl=$false}
}
function Assert-NvHubRecoveryEvidence {
  param($Receipt,[byte[]]$Original,[byte[]]$Published,[string]$RunId)
  if ($RunId -cne 'da2f39c3-ac78-4688-be5c-bd7832f62c41' -or $Receipt.runId -cne $RunId -or $Receipt.databaseIdentity -cne '007b66eb-3560-47d2-8789-d4ab64848968' -or $Receipt.systemIdentifier -cne '7616508317758416964' -or $Receipt.status -cne 'stopped-on-failure' -or $Receipt.failedStage -cne 'hba-atomic-publication' -or $Receipt.hbaApplied -ne $true -or $Receipt.migrationsExecuted -ne $false -or $Receipt.seedsExecuted -ne $false) { throw 'Tentativa anterior/escopo divergente.' }
  if ($Receipt.originalHbaSha256 -cne 'ef22bb9557eb84f3dbedbb3219120ee95028fc7ada5f1d2fcc16d7f05d41eabf' -or $Receipt.candidateHbaSha256 -cne '918d201a6932c62570c8e2871a63a253fad49255d78dde0e0c78960675799d31' -or (Get-NvHubHbaSha256 $Original) -cne $Receipt.originalHbaSha256 -or (Get-NvHubHbaSha256 $Published) -cne $Receipt.candidateHbaSha256) { throw 'SHA-256 original/publicado divergente.' }
  Assert-NvHubHbaCandidate -Original $Original -Candidate $Published
}
function Assert-NvHubPlainPath([string]$Path) {
  $full=[IO.Path]::GetFullPath($Path)
  if ($full -notmatch '^[A-Za-z]:\\' -or $full.Substring(2).Contains(':')) { throw 'Caminho local simples exigido.' }
  $item=Get-Item -LiteralPath $full -Force -ErrorAction Stop
  while ($null -ne $item) { if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'Reparse point proibido.' }; $item=if ($item -is [IO.FileInfo]) {$item.Directory} else {$item.Parent} }
}
function Invoke-NvHubLockedAclRepair {
  param($LockedFile,$Plan,[string]$ExpectedContentHash,[switch]$AuditVerified)
  if (-not $AuditVerified) { throw 'SACL_NOT_VERIFIED: nenhuma recuperacao permitida.' }
  $beforeBytes=$LockedFile.Descriptor(); $before=[Security.AccessControl.RawSecurityDescriptor]::new([byte[]]$beforeBytes,0)
  if ((Get-NvHubDescriptorKey ($before.GetSddlForm('All')) -IncludeAudit) -cne $Plan.currentKey) {throw 'ACL_PRECHECK_FAILED: descritor mudou antes do reparo.'}
  if ((Get-NvHubHbaSha256 ($LockedFile.Content())) -cne $ExpectedContentHash) {throw 'CONTENT_PRECHECK_FAILED: conteudo mudou antes do reparo.'}
  if ($Plan.state -ne 'already-recovered') {
    $desired=[Security.AccessControl.RawSecurityDescriptor]::new($Plan.desiredSddl); $bytes=New-Object byte[] $desired.BinaryLength; $desired.GetBinaryForm($bytes,0)
    $LockedFile.SetDacl($bytes)
  }
  $afterBytes=$LockedFile.Descriptor(); $after=[Security.AccessControl.RawSecurityDescriptor]::new([byte[]]$afterBytes,0)
  $differences=@(Get-NvHubDescriptorDifferences $Plan.desiredSddl ($after.GetSddlForm('All')))
  if ((Get-NvHubDescriptorKey ($after.GetSddlForm('All')) -IncludeAudit) -cne $Plan.desiredKey) {throw ('ACL_POSTCHECK_FAILED: fields='+($differences -join ',')+'; interromper e preservar evidencias, sem rollback cego.')}
  if ((Get-NvHubHbaSha256 ($LockedFile.Content())) -cne $ExpectedContentHash) {throw 'CONTENT_POSTCHECK_FAILED: interromper e preservar evidencias, sem rollback cego.'}
  [pscustomobject]@{status= $(if ($Plan.state -eq 'already-recovered') {'already-recovered'} else {'acl-recovered'});afterSddl=$after.GetSddlForm('All');contentHash=$ExpectedContentHash;saclPreserved=$true}
}
