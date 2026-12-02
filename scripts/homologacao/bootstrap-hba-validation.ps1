# Funcoes puras: pre-validacao estrita antes de publicar o HBA.
function Get-NvHubHbaPrefix {
  $lines = @(
    '# BEGIN NVHUB LOCAL HOMOLOGATION - dedicated roles only'
    'host nvhub_homologacao nvhub_homolog_runtime,nvhub_homolog_migrator 127.0.0.1/32 scram-sha-256'
    'host all nvhub_homolog_runtime,nvhub_homolog_migrator 0.0.0.0/0 reject'
    'host all nvhub_homolog_runtime,nvhub_homolog_migrator ::0/0 reject'
    'local all nvhub_homolog_runtime,nvhub_homolog_migrator reject'
    '# END NVHUB LOCAL HOMOLOGATION'
    ''
  )
  return [System.Text.Encoding]::ASCII.GetBytes(($lines -join "`r`n"))
}
function Assert-NvHubHbaCandidate {
  param([byte[]]$Original, [byte[]]$Candidate)
  if (-not $Original -or -not $Candidate) { throw 'HBA vazio.' }
  $utf8 = [System.Text.UTF8Encoding]::new($false, $true)
  try { $text = $utf8.GetString($Original) } catch { throw 'Encoding HBA nao reconhecido; interromper.' }
  if ($text.StartsWith([string][char]0xFEFF, [StringComparison]::Ordinal)) { throw 'HBA com BOM exige revisao especifica; nada aplicado.' }
  $expected = @(
    'local all all scram-sha-256', 'host all all 127.0.0.1/32 scram-sha-256',
    'host all all ::1/128 scram-sha-256', 'local replication all scram-sha-256',
    'host replication all 127.0.0.1/32 scram-sha-256', 'host replication all ::1/128 scram-sha-256'
  )
  $active = @($text -split '\r?\n' | ForEach-Object { (($_ -replace '#.*$', '').Trim() -replace '\s+', ' ') } | Where-Object { $_ })
  if ($active.Count -ne $expected.Count -or ($active -join "`n") -cne ($expected -join "`n")) { throw 'HBA original mudou ou contem regras fora do inventario; interromper.' }
  [byte[]]$prefix = Get-NvHubHbaPrefix
  if ($Candidate.Length -ne $Original.Length + $prefix.Length) { throw 'Tamanho do candidato HBA divergente.' }
  for ($i = 0; $i -lt $prefix.Length; $i++) { if ($Candidate[$i] -ne $prefix[$i]) { throw 'Prefixo HBA divergente.' } }
  for ($i = 0; $i -lt $Original.Length; $i++) { if ($Candidate[$i + $prefix.Length] -ne $Original[$i]) { throw 'HBA original nao foi preservado byte a byte.' } }
}
