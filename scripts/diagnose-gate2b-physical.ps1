[CmdletBinding()]
param([switch]$BothRuntimes)
$ErrorActionPreference='Stop'
if($BothRuntimes){
  $pwsh=(Get-Command pwsh.exe -ErrorAction SilentlyContinue).Source
  if(-not $pwsh){$pwsh=Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe'}
  foreach($runtime in @((Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'),$pwsh)){
    if(-not (Test-Path -LiteralPath $runtime -PathType Leaf)){throw 'DIAGNOSTIC_RUNTIME_MISSING'}
    & $runtime -NoProfile -NonInteractive -File $PSCommandPath
    if($LASTEXITCODE -ne 0){throw 'DIAGNOSTIC_CHILD_FAILED'}
  }
  return
}
. "$PSScriptRoot\homologacao\pg-control-identity.ps1"
$localeEnvironment=@{}
foreach($name in @('LANG','LC_ALL','LC_MESSAGES')){$localeEnvironment[$name]=[Environment]::GetEnvironmentVariable($name)}
$captures=@()
foreach($mode in @('WindowsDefault','Portuguese','Canonical')){$captures+=Get-NvHubControlDataIdentity -DiagnosticLocale $mode}
[pscustomobject]@{runtime=$PSVersionTable.PSVersion.ToString();culture=[Globalization.CultureInfo]::CurrentCulture.Name;consoleEncoding=[Console]::OutputEncoding.WebName;powerShellOutputEncoding=$OutputEncoding.WebName;parentLocaleEnvironment=$localeEnvironment;captures=$captures;sqlConnections=0;postgresqlWrites=0;hbaWrites=0} | ConvertTo-Json -Depth 7
