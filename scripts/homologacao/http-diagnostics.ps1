# ASCII-only source and protocol, compatible with Windows PowerShell 5.1/.NET 4.
function Write-NvHubHttpDiagnostics([string]$CapturedOutput) {
  $names=@('login real por HTTP e get-session','pagina protegida sem sessao redireciona','owner abre clientes, tarefas e publicacoes','organizacao C isolada por HTTP e selecao cruzada negada','viewer acessa leitura por HTTP','selecao de organizacao nega B e permite quota','plugin nao permite criacao de organizacao','signup publico desabilitado','primeiro acesso redireciona e bloqueia selecao de organizacao','sign-out invalida sessao real','proposta ficticia permanece 404')
  $events=@('stage','case-start','case-passed','case-failed','retry','server-starting','server-spawned','server-ready','server-exited','server-stop-requested','server-stopped','server-start-failed','server-stop-failed','cleanup-failed','complete','failed')
  $stages=@('prepare','provision','build','server-start','case','request','login','response','assertion','server-stop','disconnect','complete')
  $reasons=@('none','assertion-failed','timeout','cookie-missing','server-failed','operation-failed','rate-limit-budget','rate-limit-header')
  foreach($line in ($CapturedOutput -split '\r?\n')) {
    if(-not $line){continue}
    $pattern='^HTTP_DIAGNOSTIC event=([a-z-]+) group=(\d{1,2}) lastPassed=(\d{1,2}) stage=([a-z-]+) status=(none|\d{3}) assertion=(none|HTTP\d{2}\.A\d{2,3}) reason=([a-z-]+) pid=(none|\d{1,10}) exit=(none|-?\d{1,10}) waitMs=(\d{1,5})$'
    if($line -cnotmatch $pattern){throw 'HTTP_DIAGNOSTIC_PROTOCOL_INVALID'}
    $m=$Matches
    if($m[1] -cnotin $events -or $m[4] -cnotin $stages -or $m[7] -cnotin $reasons -or [int]$m[2] -gt 11 -or [int]$m[3] -gt 11 -or [int]$m[10] -gt 30000){throw 'HTTP_DIAGNOSTIC_PROTOCOL_INVALID'}
    if($m[5] -cne 'none' -and ([int]$m[5] -lt 100 -or [int]$m[5] -gt 599)){throw 'HTTP_DIAGNOSTIC_PROTOCOL_INVALID'}
    if($m[8] -cne 'none' -and ([long]$m[8] -lt 1 -or [long]$m[8] -gt 2147483647)){throw 'HTTP_DIAGNOSTIC_PROTOCOL_INVALID'}
    if($m[9] -cne 'none' -and ([long]$m[9] -lt -2147483648 -or [long]$m[9] -gt 2147483647)){throw 'HTTP_DIAGNOSTIC_PROTOCOL_INVALID'}
    if($m[6] -cne 'none' -and ($m[6] -cnotmatch '^HTTP(?:0[1-9]|1[01])\.A(?:0[1-9]|[1-9][0-9]{1,2})$' -or [int]$m[6].Substring(4,2) -ne [int]$m[2])){throw 'HTTP_DIAGNOSTIC_PROTOCOL_INVALID'}
    # Already a fully checked closed vocabulary; never print raw stderr/errors.
    Write-Output $line
    if($m[1] -ceq 'case-failed' -or $m[1] -ceq 'case-start'){
      if([int]$m[2] -gt 0){Write-Output ('HTTP_GROUP '+$m[2]+': '+$names[([int]$m[2])-1])}
    }
  }
}
