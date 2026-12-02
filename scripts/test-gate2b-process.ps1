[CmdletBinding()]
param([switch]$BothRuntimes)
$ErrorActionPreference='Stop'
if($BothRuntimes){
  $pwsh=(Get-Command pwsh.exe -ErrorAction SilentlyContinue).Source
  if(-not $pwsh){$pwsh=Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe'}
  foreach($runtime in @((Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'),$pwsh)){
    if(-not (Test-Path -LiteralPath $runtime -PathType Leaf)){throw 'TEST_RUNTIME_MISSING'}
    & $runtime -NoProfile -NonInteractive -File $PSCommandPath
    if($LASTEXITCODE -ne 0){throw 'TEST_PROCESS_CHILD_FAILED'}
  }
  return
}
. "$PSScriptRoot\homologacao\process-bytes.ps1"
. "$PSScriptRoot\homologacao\pg-control-identity.ps1"
$utf8=[Text.UTF8Encoding]::new($false,$true);$script:passed=0
$fixtureDirectory=Join-Path ([IO.Path]::GetTempPath()) ('nvhub-process-fixture-'+[guid]::NewGuid().ToString())
[void][IO.Directory]::CreateDirectory($fixtureDirectory)
$fixture=Join-Path $fixtureDirectory 'fixture.mjs'
$fixtureSource=@'
import fs from 'node:fs';
const request=JSON.parse(fs.readFileSync(0,'utf8'));
if(request.mode==='hang') {setInterval(()=>{},1000);}
else if(request.mode==='identity') {process.stdout.write(`Database system identifier: ${request.id}\r\n`);}
else if(request.mode==='cp1252') {process.stdout.write(Buffer.from([0x6e,0xfa,0x6d,0x65,0x72,0x6f]));}
else if(request.mode==='failure') {process.stderr.write(Buffer.from([0x65,0x72,0x72,0x6f,0x20,0xe7]));process.exitCode=7;}
else {process.stdout.write(JSON.stringify({echo:request.value,pid:process.pid}));}
'@
[IO.File]::WriteAllText($fixture,$fixtureSource,$utf8)
function Assert-ProcessFixture([bool]$Condition,[string]$Name){if(-not $Condition){throw ('ASSERT '+$Name)};$script:passed++}
function Run-ProcessFixture($Request,[int]$Timeout=5000){
  $info=[Diagnostics.ProcessStartInfo]::new();$info.FileName=(Get-Command node.exe).Source
  $info.Arguments='"'+$fixture+'"';$info.UseShellExecute=$false;$info.CreateNoWindow=$true
  $info.RedirectStandardInput=$true;$info.RedirectStandardOutput=$true;$info.RedirectStandardError=$true
  Invoke-NvHubProcessBytes -StartInfo $info -InputBytes ($utf8.GetBytes(($Request | ConvertTo-Json -Compress))) -TimeoutMilliseconds $Timeout
}
try {
  $value='synthetic-'+[char]0xE7+[char]0xE3+[char]0x6F+'-'+[char]0x4E2D+'-:@/"'+[char]10
  $r=Run-ProcessFixture @{mode='echo';value=$value}
  $json=$utf8.GetString($r.stdoutBytes) | ConvertFrom-Json
  Assert-ProcessFixture ($r.status -ceq 'exited' -and $r.exitCode -eq 0) 'VALID_EXTERNAL_PROCESS'
  Assert-ProcessFixture ($json.echo -ceq $value) 'UTF8_STDIN_ROUNDTRIP_SPECIAL_CHARACTERS'
  Assert-ProcessFixture ($r.stderrBytes.Length -eq 0 -and $r.processTerminated) 'STDERR_EMPTY_AND_PROCESS_CLOSED'
  Assert-ProcessFixture ($null -eq (Get-Process -Id $json.pid -ErrorAction SilentlyContinue)) 'NO_ORPHAN_PROCESS'
  $r=Run-ProcessFixture @{mode='cp1252'}
  $decoded=ConvertFrom-NvHubControlBytes $r.stdoutBytes
  Assert-ProcessFixture ($decoded.encoding -ceq 'windows-1252' -and $decoded.text -ceq ('n'+[char]0xFA+'mero')) 'CP1252_STDOUT_BYTES_PRESERVED'
  $r=Run-ProcessFixture @{mode='identity';id='7616508317758416964'}
  $identity=ConvertFrom-NvHubControlData -StdoutBytes $r.stdoutBytes -StderrBytes $r.stderrBytes -ExitCode $r.exitCode
  Assert-ProcessFixture ($identity.status -ceq 'verified') 'CORRECT_ID_EXTERNAL_PROCESS'
  $r=Run-ProcessFixture @{mode='identity';id='7616508317758416965'}
  $identity=ConvertFrom-NvHubControlData -StdoutBytes $r.stdoutBytes -StderrBytes $r.stderrBytes -ExitCode $r.exitCode
  Assert-ProcessFixture ($identity.status -ceq 'identifier-divergent') 'DIVERGENT_ID_EXTERNAL_PROCESS'
  $r=Run-ProcessFixture @{mode='failure'}
  Assert-ProcessFixture ($r.exitCode -eq 7 -and $r.processTerminated) 'NONZERO_EXIT_CODE_PRESERVED'
  Assert-ProcessFixture ((ConvertFrom-NvHubControlBytes $r.stderrBytes).encoding -ceq 'windows-1252') 'CP1252_STDERR_BYTES_PRESERVED'
  $bad=[Diagnostics.ProcessStartInfo]::new();$bad.FileName=Join-Path $fixtureDirectory 'nonexistent.exe';$bad.UseShellExecute=$false;$bad.RedirectStandardOutput=$true;$bad.RedirectStandardError=$true
  $r=Invoke-NvHubProcessBytes -StartInfo $bad
  Assert-ProcessFixture ($r.status -ceq 'start-failed' -and $null -eq $r.exitCode -and $r.processTerminated) 'PROCESS_START_FAILURE_DISTINCT'
  $r=Run-ProcessFixture @{mode='hang'} -Timeout 1000
  Assert-ProcessFixture ($r.status -ceq 'timeout' -and $r.processTerminated) 'TIMEOUT_OWNED_PROCESS_TERMINATED'
  $info=[Diagnostics.ProcessStartInfo]::new();$info.FileName=(Get-Command node.exe).Source;$info.Arguments='"'+$fixture+'"';$info.UseShellExecute=$false;$info.CreateNoWindow=$true;$info.RedirectStandardInput=$true;$info.RedirectStandardOutput=$true;$info.RedirectStandardError=$true
  $secretBytes=$utf8.GetBytes('{"mode":"echo","value":"synthetic-only"}')
  $null=Invoke-NvHubProcessBytes -StartInfo $info -InputBytes $secretBytes
  Assert-ProcessFixture (@($secretBytes | Where-Object {$_ -ne 0}).Count -eq 0) 'INPUT_BYTE_BUFFER_ZEROED'
  $gate=Get-Content -LiteralPath "$PSScriptRoot\gate2b-postgresql-local.ps1" -Raw
  Assert-ProcessFixture ($gate -notmatch '\.StandardInputEncoding\s*=') 'NO_UNSUPPORTED_ENCODING_PROPERTY_ASSIGNMENT'
  [pscustomobject]@{runtime=$PSVersionTable.PSVersion.ToString();framework=[Runtime.InteropServices.RuntimeInformation]::FrameworkDescription;testsPassed=$script:passed;databaseConnections=0;postgresqlWrites=0;fixtureDirectory=$fixtureDirectory} | ConvertTo-Json -Compress
} finally {
  # Verify the absolute target is exactly this generated temporary fixture.
  $resolved=[IO.Path]::GetFullPath($fixtureDirectory)
  $tempBase=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([char[]]'\/')+'\'
  if(-not $resolved.StartsWith($tempBase,[StringComparison]::OrdinalIgnoreCase) -or [IO.Path]::GetFileName($resolved) -notmatch '^nvhub-process-fixture-[a-f0-9-]{36}$'){throw 'TEMP_FIXTURE_CLEANUP_BLOCKED'}
  Remove-Item -LiteralPath $resolved -Recurse -Force
}
