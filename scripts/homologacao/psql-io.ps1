# stdout estruturado continua UTF-8 estrito. stderr nativo pode usar ANSI no Windows.
function ConvertFrom-NvHubPsqlStderrBytes {
  param([byte[]]$Bytes)
  if ($Bytes.Length -gt 1048576) { throw 'stderr psql excedeu limite seguro.' }
  try { return [Text.UTF8Encoding]::new($false,$true).GetString($Bytes) }
  catch [Text.DecoderFallbackException] { return [Text.Encoding]::GetEncoding(1252).GetString($Bytes) }
}
