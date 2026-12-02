# Regressao de interoperabilidade .NET em arquivos temporarios, sem PostgreSQL.
$ErrorActionPreference='Stop'
$bootstrapPath=Join-Path $PSScriptRoot 'bootstrap-postgresql-local.ps1'
$calls=@(Get-Content -LiteralPath $bootstrapPath | Where-Object { $_ -match '\[IO\.File\]::Replace\(' })
if ($calls.Count -ne 0) { throw 'Retomada exclusiva de objetos nao deve publicar HBA.' }
# Regressao historica da API; a retomada atual nao chama File.Replace.
$replaceCall={ [IO.File]::Replace($candidatePath,$hbaPath,[System.Management.Automation.Language.NullString]::Value) }
$tempRoot=[IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$fixtureDir=Join-Path $tempRoot ('nvhub replace '+[char]0xE7+' '+[guid]::NewGuid().ToString())
$null=New-Item -ItemType Directory -Path $fixtureDir
$candidatePath=Join-Path $fixtureDir 'candidate with spaces.tmp'
$hbaPath=Join-Path $fixtureDir 'destination with spaces.conf'
$utf8=[Text.UTF8Encoding]::new($false)
try {
  [IO.File]::WriteAllText($candidatePath,'new',$utf8)
  [IO.File]::WriteAllText($hbaPath,'original',$utf8)
  try {
    [IO.File]::Replace($candidatePath,$hbaPath,$null)
    Write-Output ('DIAGNOSTIC old-null accepted: PowerShell '+$PSVersionTable.PSVersion)
  } catch {
    if ($_.Exception.InnerException -isnot [ArgumentException]) { throw }
    if ([IO.File]::ReadAllText($hbaPath) -cne 'original' -or [IO.File]::ReadAllText($candidatePath) -cne 'new') { throw 'Falha antiga alterou fixture inesperadamente.' }
    Write-Output ('REPRODUCED old-null ArgumentException: PowerShell '+$PSVersionTable.PSVersion)
  }
  [IO.File]::WriteAllText($candidatePath,'new',$utf8)
  [IO.File]::WriteAllText($hbaPath,'original',$utf8)
  $beforeSddl=(Get-Acl -LiteralPath $hbaPath).Sddl
  . $replaceCall
  if ([IO.File]::ReadAllText($hbaPath) -cne 'new' -or (Test-Path -LiteralPath $candidatePath)) { throw 'Substituicao atomica falhou.' }
  if ((Get-Acl -LiteralPath $hbaPath).Sddl -cne $beforeSddl) { throw 'ACL do destino mudou.' }
  if (@(Get-ChildItem -LiteralPath $fixtureDir).Count -ne 1) { throw 'Arquivo de backup inesperado na fixture.' }
  $rejected=$false
  try { . $replaceCall } catch { $rejected=$true }
  if (-not $rejected -or [IO.File]::ReadAllText($hbaPath) -cne 'new') { throw 'Origem ausente deve falhar e preservar destino.' }
  Write-Output ('PASS File.Replace: API historica isolada; bootstrap sem publicacao; conteudo/ACL, espacos/Unicode e falha segura; PowerShell '+$PSVersionTable.PSVersion)
} finally {
  $resolvedDir=[IO.Path]::GetFullPath($fixtureDir)
  if (-not $resolvedDir.StartsWith($tempRoot,[StringComparison]::OrdinalIgnoreCase) -or [IO.Path]::GetFileName($resolvedDir) -notlike 'nvhub replace *') { throw 'Limpeza fora da fixture bloqueada.' }
  foreach ($file in @($candidatePath,$hbaPath)) { if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file } }
  Remove-Item -LiteralPath $resolvedDir
}
