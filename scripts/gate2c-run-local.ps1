[CmdletBinding()]
param(
  [ValidateSet('Integration','Http','CleanupPlan','CleanupApply')][string]$Operation,
  [Parameter(Mandatory=$true)][Guid]$RunId,
  [Parameter(Mandatory=$true)][Guid]$ApprovalId,
  [switch]$AuthorizedGate2C,
  [switch]$AuthorizedFaultInjection
)
$ErrorActionPreference='Stop'
if(-not $Operation){throw 'GATE2C_OPERATION_REQUIRED'}
if($Operation -ne 'CleanupPlan' -and -not $AuthorizedGate2C){throw 'GATE2C_EXPLICIT_AUTHORIZATION_REQUIRED'}
if($Operation -eq 'Integration' -and -not $AuthorizedFaultInjection){throw 'GATE2C_SEPARATE_FAULT_INJECTION_AUTHORIZATION_REQUIRED'}
if($Operation -ne 'Integration' -and $AuthorizedFaultInjection){throw 'GATE2C_FAULT_INJECTION_SCOPE_INVALID'}
if($Operation -eq 'CleanupPlan' -and $AuthorizedGate2C){throw 'GATE2C_CLEANUP_PLAN_READONLY'}
if($RunId -eq [Guid]::Empty -or $ApprovalId -eq [Guid]::Empty){throw 'GATE2C_EMPTY_UUID_FORBIDDEN'}
. "$PSScriptRoot\homologacao\process-bytes.ps1"
. "$PSScriptRoot\homologacao\http-diagnostics.ps1"
$utf8=[Text.UTF8Encoding]::new($false,$true)
$runtimeSecret=$null;$migratorSecret=$null;$runtimePtr=[IntPtr]::Zero;$migratorPtr=[IntPtr]::Zero
try {
  # Hidden console prompts; BSTR and transport bytes are cleared. Managed strings
  # cannot be guaranteed zeroed by .NET; no password is written to disk or arguments.
  $runtimeSecret=Read-Host 'Senha do nvhub_homolog_runtime (somente memoria)' -AsSecureString
  $migratorSecret=Read-Host 'Senha do nvhub_homolog_migrator (somente memoria)' -AsSecureString
  $runtimePtr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($runtimeSecret)
  $migratorPtr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($migratorSecret)
  $request=@{operation=$Operation;runId=$RunId.ToString();approvalId=$ApprovalId.ToString();authorized=[bool]$AuthorizedGate2C;faultInjection=[bool]$AuthorizedFaultInjection;runtimePassword=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($runtimePtr);migratorPassword=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($migratorPtr)}
  $inputBytes=$utf8.GetBytes(($request | ConvertTo-Json -Compress))
  $request.runtimePassword=$null;$request.migratorPassword=$null
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($runtimePtr);$runtimePtr=[IntPtr]::Zero
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($migratorPtr);$migratorPtr=[IntPtr]::Zero
  $start=[Diagnostics.ProcessStartInfo]::new()
  $start.FileName=(Get-Command node.exe -ErrorAction Stop).Source
  $entry=Join-Path $PSScriptRoot 'gate2c-run-local.mjs'
  if($entry -match '["\r\n]'){throw 'GATE2C_INVALID_SCRIPT_PATH'}
  $start.Arguments='"'+$entry+'"'
  $start.WorkingDirectory=Split-Path -Parent $PSScriptRoot
  $start.UseShellExecute=$false;$start.CreateNoWindow=$true
  $start.RedirectStandardInput=$true;$start.RedirectStandardOutput=$true;$start.RedirectStandardError=$true
  $start.EnvironmentVariables.Clear()
  Get-ChildItem Env: | Where-Object {$_.Name -match '^(PATH|SYSTEMROOT|WINDIR|SYSTEMDRIVE|COMSPEC|PATHEXT|TEMP|TMP|USERPROFILE|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|PROGRAMFILES|PROGRAMW6432|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|TZ)$'} | ForEach-Object {$start.EnvironmentVariables[$_.Name]=$_.Value}
  $capture=Invoke-NvHubProcessBytes -StartInfo $start -InputBytes $inputBytes -TimeoutMilliseconds 1800000
  $output=$utf8.GetString($capture.stdoutBytes);$errorOutput=$utf8.GetString($capture.stderrBytes)
  # Present safe diagnostics BEFORE propagating a nonzero exit code.
  if($Operation -eq 'Http'){Write-NvHubHttpDiagnostics $output}
  if($capture.status -cne 'exited' -or -not $capture.processTerminated){throw 'GATE2C_RUN_PROCESS_FAILED'}
  if($capture.exitCode -ne 0){if($errorOutput.Trim() -match '^HOMOLOG_BLOCKED: [a-z0-9-]+$'){throw $errorOutput.Trim()}throw 'GATE2C_RUN_FAILED_DETAILS_SUPPRESSED'}
  if(-not [string]::IsNullOrWhiteSpace($errorOutput)){throw 'GATE2C_UNEXPECTED_STDERR_DETAILS_SUPPRESSED'}
  if($Operation -ne 'Http'){$output.Trim()}
} finally {
  if($runtimePtr -ne [IntPtr]::Zero){[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($runtimePtr)}
  if($migratorPtr -ne [IntPtr]::Zero){[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($migratorPtr)}
  if($runtimeSecret){$runtimeSecret.Dispose()};if($migratorSecret){$migratorSecret.Dispose()}
  if($null -ne $inputBytes){[Array]::Clear($inputBytes,0,$inputBytes.Length)}
  $request=$null
}
