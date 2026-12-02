# Testes locais de contrato JSON: nenhuma conexao, senha, servico ou escrita SQL.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\inspect-postgresql-local-validation.ps1"
$fixture = @{
  inspectedAt = '2026-10-12T12:00:00Z'
  instance = @{
    version = '16.15'; systemIdentifier = '7616508317758416964'
    address = '127.0.0.1'; port = 5432; database = 'postgres'; role = 'postgres'
    dataDirectory = 'C:/Program Files/PostgreSQL/16/data/'
    configFile = 'C:/Program Files/PostgreSQL/16/data/postgresql.conf'
    hbaFile = 'C:/Program Files/PostgreSQL/16/data/pg_hba.conf'
  }
  databases = @(@{ name = 'postgres'; owner = 'postgres' })
  roles = @(@{ name = 'Responsavel sintetico' })
  hbaRules = @(@{ method = 'scram-sha-256'; hasError = $false })
}
$script:passed = 0
function Accept-Json([string]$Json) {
  $null = ConvertFrom-NvHubInspectionJson -Json $Json; $script:passed++
}
function Reject-Json([string]$Json, [string]$Expected) {
  try { $null = ConvertFrom-NvHubInspectionJson -Json $Json }
  catch { if ($_.Exception.Message -notlike "*$Expected*") { throw 'Falha com motivo inesperado.' }; $script:passed++; return }
  throw 'Destino/formato invalido foi aceito.'
}
$json = $fixture | ConvertTo-Json -Depth 12
Accept-Json $json
Accept-Json ($json -replace "`r?`n", "`r`n")
Accept-Json ($json -replace "`r`n", "`n")
Accept-Json ([char]0xFEFF + $json + "`r`n")
# UTF-8 preserva caracteres nao ASCII sem depender da pagina de codigo.
$accent = [char]0x00E1
Accept-Json ([System.Text.Encoding]::UTF8.GetString([System.Text.Encoding]::UTF8.GetBytes($json.Replace('sintetico', "sint${accent}tico"))))
foreach ($case in @(
  @('address', '127.0.0.1/32'), @('address', '127.0.0.2'), @('address', '::1'),
  @('port', 5433), @('port', '5432'), @('systemIdentifier', '7616508317758416965'),
  @('systemIdentifier', [long]7616508317758416964), @('database', 'nvhub_homologacao'),
  @('role', 'other'), @('version', '17.1'), @('dataDirectory', 'C:/other/data'),
  @('configFile', 'C:/other/postgresql.conf'), @('hbaFile', 'C:/other/pg_hba.conf')
)) {
  $copy = $json | ConvertFrom-Json; $copy.instance.($case[0]) = $case[1]
  Reject-Json ($copy | ConvertTo-Json -Depth 12) $case[0]
}
$copy = $json | ConvertFrom-Json; $copy.hbaRules[0].method = 'trust'
Reject-Json ($copy | ConvertTo-Json -Depth 12) 'HBA inseguro'
$copy = $json | ConvertFrom-Json; $copy.hbaRules[0].PSObject.Properties.Remove('hasError')
Reject-Json ($copy | ConvertTo-Json -Depth 12) 'HBA inseguro'
Reject-Json ('header' + $json) 'Saida psql invalida'
Reject-Json ($json + $json) 'Saida psql invalida'
Reject-Json '[]' 'Estrutura JSON'
Write-Host "PASS inspection: $script:passed contratos JSON; nenhuma conexao PostgreSQL."
