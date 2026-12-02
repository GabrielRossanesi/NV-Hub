[CmdletBinding()]
param([ValidateSet('Plan')][string]$Mode='Plan')
$ErrorActionPreference='Stop'
# No Apply branch. Reuse the proven read-only identity/SACL/credential transport.
$raw=& "$PSScriptRoot\gate2b-postgresql-local.ps1" -Mode Verify -Gate2CReadOnly
$result=$raw | ConvertFrom-Json
if($result.gate2cWritesPerformed -ne $false -or $result.finishedMigrations -ne 9 -or $result.schemaMatchesReviewedPrisma -ne $true){throw 'GATE2C_PLAN_CONTRACT_FAILED'}
$result | Add-Member -NotePropertyName migrationsStatus -NotePropertyValue $result.status
$result.mode='Plan'
$result.status=if($result.runtimePrivilegesVerified){'prepared-runtime-authentication-pending'}else{'blocked-runtime-dml'}
$result | ConvertTo-Json -Depth 12
