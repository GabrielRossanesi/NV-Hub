# Read-only pg_controldata capture. Native output is decoded from bytes, never
# from PowerShell's visual formatter, $OutputEncoding or console code page.
function ConvertFrom-NvHubControlBytes([byte[]]$Bytes) {
  $utf8=[Text.UTF8Encoding]::new($false,$true)
  try { $value=$utf8.GetString($Bytes);$encoding='utf-8' }
  catch { $value=[Text.Encoding]::GetEncoding(1252).GetString($Bytes);$encoding='windows-1252' }
  [pscustomobject]@{text=$value;encoding=$encoding}
}
function ConvertFrom-NvHubControlData {
  param([byte[]]$StdoutBytes,[byte[]]$StderrBytes,[int]$ExitCode,[string]$ExpectedIdentifier='7616508317758416964')
  $stdout=ConvertFrom-NvHubControlBytes $StdoutBytes
  $stderr=ConvertFrom-NvHubControlBytes $StderrBytes
  $text=$stdout.text.TrimStart([char]0xFEFF)
  $lines=@([regex]::Split($text,'\r\n|\n|\r'))
  $identifierLines=@($lines | Where-Object {$_ -match '^[ \t]*Database system identifier:'})
  $localizedLines=@($lines | Where-Object {$_ -match '^[ \t]*Identificador do sistema de banco de dados:'})
  $translatedCandidate=$null
  if($localizedLines.Count -eq 1 -and $localizedLines[0] -match ':[ \t]*([0-9]+)[ \t]*$'){$translatedCandidate=$Matches[1]}
  $identifier=$null;$status='invalid-output';$reason='identifier-absent'
  if($ExitCode -ne 0){$status='execution-failed';$reason='nonzero-exit-code'}
  elseif(-not [string]::IsNullOrWhiteSpace($stderr.text)){$reason='unexpected-stderr'}
  elseif($text.IndexOf([char]0) -ge 0){$reason='nul-in-output'}
  elseif($identifierLines.Count -gt 1){$reason='duplicate-identifier-lines'}
  elseif($identifierLines.Count -eq 0 -and $localizedLines.Count -gt 0){$reason='localized-label-outside-canonical-contract'}
  elseif($identifierLines.Count -eq 1){
    if($identifierLines[0] -cmatch '^[ \t]*Database system identifier:[ \t]*([0-9]+)[ \t]*$'){
      $identifier=$Matches[1]
      $asNumber=[UInt64]0
      if(-not [UInt64]::TryParse($identifier,[ref]$asNumber) -or $asNumber -eq 0){$reason='identifier-outside-uint64'}
      elseif($identifier -cne $ExpectedIdentifier){$status='identifier-divergent';$reason='exact-identifier-mismatch'}
      else{$status='verified';$reason='exact-match'}
    }else{$reason='identifier-line-malformed'}
  }
  [pscustomobject]@{
    status=$status;reason=$reason;exitCode=$ExitCode
    expectedIdentifier=$ExpectedIdentifier;returnedIdentifier=$identifier
    localizedDiagnosticIdentifier=$translatedCandidate
    stdoutEncoding=$stdout.encoding;stderrEncoding=$stderr.encoding
    stdoutByteCount=$StdoutBytes.Length;stderrByteCount=$StderrBytes.Length
    lineCount=@($lines | Where-Object {$_ -ne ''}).Count
    englishIdentifierLineCount=$identifierLines.Count;localizedIdentifierLineCount=$localizedLines.Count
    crlfCount=[regex]::Matches($text,'\r\n').Count
    bareLfCount=[regex]::Matches($text,'(?<!\r)\n').Count
    bareCrCount=[regex]::Matches($text,'\r(?!\n)').Count
    utf8BomPresent=($StdoutBytes.Length -ge 3 -and $StdoutBytes[0] -eq 239 -and $StdoutBytes[1] -eq 187 -and $StdoutBytes[2] -eq 191)
    captureFormat='raw-byte-arrays; no PowerShell formatter'
  }
}
function Get-NvHubControlDataIdentity {
  param([ValidateSet('Canonical','WindowsDefault','Portuguese')][string]$DiagnosticLocale='Canonical')
  # Noncanonical modes exist only for the separate read-only diagnostic script.
  # The Gate 2B guard always calls the default Canonical mode.
  $start=[Diagnostics.ProcessStartInfo]::new()
  $start.FileName='C:\Program Files\PostgreSQL\16\bin\pg_controldata.exe'
  $start.Arguments='"C:\Program Files\PostgreSQL\16\data"'
  $start.UseShellExecute=$false;$start.CreateNoWindow=$true
  $start.RedirectStandardOutput=$true;$start.RedirectStandardError=$true
  foreach($key in @('LANG','LC_ALL','LC_MESSAGES')){[void]$start.EnvironmentVariables.Remove($key)}
  if($DiagnosticLocale -ne 'WindowsDefault'){
    $locale=if($DiagnosticLocale -eq 'Canonical'){'C'}else{'pt_BR'}
    foreach($key in @('LANG','LC_ALL','LC_MESSAGES')){$start.EnvironmentVariables[$key]=$locale}
  }
  $process=[Diagnostics.Process]::new();$process.StartInfo=$start
  $stdout=[IO.MemoryStream]::new();$stderr=[IO.MemoryStream]::new()
  try {
    try {if(-not $process.Start()){throw 'start-returned-false'}}
    catch {return [pscustomobject]@{status='execution-failed';reason='process-start-failed';exitCode=$null;returnedIdentifier=$null;localeMode=$DiagnosticLocale}}
    $stdoutTask=$process.StandardOutput.BaseStream.CopyToAsync($stdout)
    $stderrTask=$process.StandardError.BaseStream.CopyToAsync($stderr)
    if(-not $process.WaitForExit(30000)){
      $process.Kill();$process.WaitForExit()
      return [pscustomobject]@{status='execution-failed';reason='process-timeout';exitCode=$null;returnedIdentifier=$null;localeMode=$DiagnosticLocale}
    }
    [void]$stdoutTask.GetAwaiter().GetResult();[void]$stderrTask.GetAwaiter().GetResult()
    $result=ConvertFrom-NvHubControlData -StdoutBytes ($stdout.ToArray()) -StderrBytes ($stderr.ToArray()) -ExitCode $process.ExitCode
    $result | Add-Member -NotePropertyName localeMode -NotePropertyValue $DiagnosticLocale
    return $result
  } finally {$process.Dispose();$stdout.Dispose();$stderr.Dispose()}
}
