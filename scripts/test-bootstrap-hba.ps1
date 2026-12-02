# Fixtures puras de bytes: nenhuma conexao, servico ou arquivo PostgreSQL alterado.
$ErrorActionPreference='Stop'
. "$PSScriptRoot\homologacao\bootstrap-hba-validation.ps1"
$source=@'
# Original fixture
local all all scram-sha-256
host all all 127.0.0.1/32 scram-sha-256
host all all ::1/128 scram-sha-256
local replication all scram-sha-256
host replication all 127.0.0.1/32 scram-sha-256
host replication all ::1/128 scram-sha-256
'@
$script:passed=0
function Accept-Hba([byte[]]$Original,[byte[]]$Candidate) { Assert-NvHubHbaCandidate $Original $Candidate; $script:passed++ }
function Reject-Hba([byte[]]$Original,[byte[]]$Candidate) {
  try { Assert-NvHubHbaCandidate $Original $Candidate } catch { $script:passed++; return }
  throw 'HBA alterado/inseguro foi aceito.'
}
[byte[]]$prefix=Get-NvHubHbaPrefix
foreach ($separator in @("`n","`r`n")) {
  [byte[]]$original=[Text.Encoding]::UTF8.GetBytes(($source -replace '\r?\n',$separator))
  Accept-Hba $original ([byte[]]($prefix+$original))
}
[byte[]]$original=[Text.Encoding]::UTF8.GetBytes($source)
Reject-Hba $original $original
Reject-Hba $original ([byte[]]($original+$prefix))
Reject-Hba $original ([Text.Encoding]::UTF8.GetBytes(([Text.Encoding]::UTF8.GetString($prefix)).Replace('scram-sha-256','trust')+$source))
Reject-Hba $original ([Text.Encoding]::UTF8.GetBytes(([Text.Encoding]::UTF8.GetString($prefix)).Replace('nvhub_homolog_runtime','postgres')+$source))
Reject-Hba $original ([byte[]]($prefix+[Text.Encoding]::UTF8.GetBytes($source.Replace('127.0.0.1/32','0.0.0.0/0'))))
[byte[]]$unsafe=[Text.Encoding]::UTF8.GetBytes($source.Replace('scram-sha-256','trust'))
Reject-Hba $unsafe ([byte[]]($prefix+$unsafe))
[byte[]]$included=[Text.Encoding]::UTF8.GetBytes($source+"`ninclude other.conf`n")
Reject-Hba $included ([byte[]]($prefix+$included))
[byte[]]$bom=([byte[]]@(239,187,191))+$original
Reject-Hba $bom ([byte[]]($prefix+$bom))
Reject-Hba ([byte[]]@()) $prefix
Write-Host "PASS bootstrap HBA: $script:passed fixtures puras; nenhuma escrita PostgreSQL."
