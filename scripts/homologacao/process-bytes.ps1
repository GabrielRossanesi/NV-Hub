# Cross-runtime transport: .NET Framework 4.8 and .NET 10. No reliance on
# ProcessStartInfo.StandardInputEncoding, console encoding or formatted output.
function Stop-NvHubOwnedProcess([Diagnostics.Process]$Process) {
  if($Process.HasExited){return}
  # Only the PID obtained from this Process.Start is eligible. /T also stops
  # descendants if a future migration CLI is interrupted; never kill by name.
  $stopInfo=[Diagnostics.ProcessStartInfo]::new()
  $stopInfo.FileName=Join-Path $env:WINDIR 'System32\taskkill.exe'
  $stopInfo.Arguments='/PID '+$Process.Id+' /T /F'
  $stopInfo.UseShellExecute=$false;$stopInfo.CreateNoWindow=$true
  $stopInfo.RedirectStandardOutput=$true;$stopInfo.RedirectStandardError=$true
  $stop=[Diagnostics.Process]::new();$stop.StartInfo=$stopInfo
  try {
    [void]$stop.Start()
    $outTask=$stop.StandardOutput.ReadToEndAsync();$errTask=$stop.StandardError.ReadToEndAsync()
    if(-not $stop.WaitForExit(10000)){throw 'OWNED_PROCESS_TREE_STOP_TIMEOUT'}
    [void]$outTask.GetAwaiter().GetResult();[void]$errTask.GetAwaiter().GetResult()
    if(-not $Process.WaitForExit(3000)){throw 'OWNED_PROCESS_TREE_STILL_RUNNING'}
  } finally {$stop.Dispose()}
}
function Invoke-NvHubProcessBytes {
  param([Diagnostics.ProcessStartInfo]$StartInfo,[byte[]]$InputBytes,[int]$TimeoutMilliseconds=60000)
  if($StartInfo.UseShellExecute -or -not $StartInfo.RedirectStandardOutput -or -not $StartInfo.RedirectStandardError -or $TimeoutMilliseconds -lt 1){throw 'PROCESS_BYTES_CONTRACT_INVALID'}
  $process=[Diagnostics.Process]::new();$process.StartInfo=$StartInfo
  $stdout=[IO.MemoryStream]::new();$stderr=[IO.MemoryStream]::new();$started=$false
  try {
    try {$started=$process.Start()}
    catch {return [pscustomobject]@{status='start-failed';exitCode=$null;stdoutBytes=[byte[]]@();stderrBytes=[byte[]]@();processTerminated=$true}}
    if(-not $started){return [pscustomobject]@{status='start-failed';exitCode=$null;stdoutBytes=[byte[]]@();stderrBytes=[byte[]]@();processTerminated=$true}}
    $outTask=$process.StandardOutput.BaseStream.CopyToAsync($stdout)
    $errTask=$process.StandardError.BaseStream.CopyToAsync($stderr)
    if($StartInfo.RedirectStandardInput){
      # Write UTF-8 bytes directly; then close the pipe to deliver EOF. Do not
      # use the runtime's implicit StandardInput StreamWriter encoding.
      $inputPipe=$process.StandardInput.BaseStream
      if($null -ne $InputBytes -and $InputBytes.Length -gt 0){$inputPipe.Write($InputBytes,0,$InputBytes.Length)}
      $inputPipe.Flush();$inputPipe.Close()
    }
    if(-not $process.WaitForExit($TimeoutMilliseconds)){
      Stop-NvHubOwnedProcess $process
      [void]$outTask.GetAwaiter().GetResult();[void]$errTask.GetAwaiter().GetResult()
      return [pscustomobject]@{status='timeout';exitCode=$null;stdoutBytes=[byte[]]$stdout.ToArray();stderrBytes=[byte[]]$stderr.ToArray();processTerminated=$process.HasExited}
    }
    [void]$outTask.GetAwaiter().GetResult();[void]$errTask.GetAwaiter().GetResult()
    [pscustomobject]@{status='exited';exitCode=$process.ExitCode;stdoutBytes=[byte[]]$stdout.ToArray();stderrBytes=[byte[]]$stderr.ToArray();processTerminated=$process.HasExited}
  } finally {
    if($started -and -not $process.HasExited){Stop-NvHubOwnedProcess $process}
    if($null -ne $InputBytes){[Array]::Clear($InputBytes,0,$InputBytes.Length)}
    $process.Dispose();$stdout.Dispose();$stderr.Dispose()
  }
}
