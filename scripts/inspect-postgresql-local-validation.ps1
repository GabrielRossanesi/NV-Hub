# Funcoes puras: nao conectam nem modificam o PostgreSQL.
function ConvertFrom-NvHubInspectionJson {
  param([Parameter(Mandatory = $true)][string]$Json)
  if ($Json.Length -gt 16777216) { throw 'Inspecao JSON excede o limite esperado.' }
  try { $result = $Json.TrimStart([char]0xFEFF).Trim() | ConvertFrom-Json -ErrorAction Stop }
  catch { throw 'Saida psql invalida: esperado um unico objeto JSON UTF-8, sem cabecalhos ou mensagens.' }
  if ($result -isnot [System.Management.Automation.PSCustomObject] -or $result.instance -isnot [System.Management.Automation.PSCustomObject]) { throw 'Estrutura JSON de inspecao invalida.' }
  $instance = $result.instance
  $invalid = @()
  if ($instance.systemIdentifier -isnot [string] -or $instance.systemIdentifier -cne '7616508317758416964') { $invalid += 'systemIdentifier' }
  if ($instance.version -isnot [string] -or $instance.version -notmatch '^16\.[0-9]+(?:\s.*)?$') { $invalid += 'version' }
  if ($instance.address -isnot [string] -or $instance.address -cne '127.0.0.1') { $invalid += 'address' }
  if (($instance.port -isnot [int] -and $instance.port -isnot [long]) -or $instance.port -ne 5432) { $invalid += 'port' }
  if ($instance.database -isnot [string] -or $instance.database -cne 'postgres') { $invalid += 'database' }
  if ($instance.role -isnot [string] -or $instance.role -cne 'postgres') { $invalid += 'role' }
  $expectedPaths = @{
    dataDirectory = 'C:\Program Files\PostgreSQL\16\data'
    configFile = 'C:\Program Files\PostgreSQL\16\data\postgresql.conf'
    hbaFile = 'C:\Program Files\PostgreSQL\16\data\pg_hba.conf'
  }
  foreach ($key in $expectedPaths.Keys) {
    $value = $instance.$key
    try {
      if ($value -isnot [string] -or $value -notmatch '^[a-zA-Z]:[\\/]') { throw 'invalid-path' }
      $canonical = [System.IO.Path]::GetFullPath($value).TrimEnd([char[]]'\/')
      if (-not [string]::Equals($canonical, $expectedPaths[$key], [System.StringComparison]::OrdinalIgnoreCase)) { $invalid += $key }
    } catch { $invalid += $key }
  }
  if ($invalid.Count -gt 0) { throw "Destino SQL divergente; campos: $($invalid -join ', '). Resultado descartado." }
  if ($result.databases -isnot [array] -or $result.roles -isnot [array] -or $result.hbaRules -isnot [array] -or $result.hbaRules.Count -eq 0) { throw 'Inventario JSON ausente ou incompleto.' }
  foreach ($rule in $result.hbaRules) {
    if ($rule.hasError -isnot [bool] -or $rule.hasError -or $rule.method -isnot [string] -or [string]::IsNullOrWhiteSpace($rule.method) -or $rule.method -eq 'trust') { throw 'HBA inseguro, incompleto ou com erros: interromper e solicitar orientacao. Nenhuma alteracao foi realizada.' }
  }
  return $result
}
