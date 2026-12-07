param(
    [Parameter(Mandatory)] [string] $LibraryPath,
    [Parameter(Mandatory)] [string] $BrowserPath,
    [ValidateRange(1024, 65535)] [int] $Port = 3218
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
if (-not (Test-Path -LiteralPath (Join-Path $repo '.next/BUILD_ID'))) { throw 'Execute o build local do portal antes da homologação.' }
$tempParent = Join-Path $repo '.homologacao'
$labPath = Join-Path $tempParent ('portal-provider-' + [Guid]::NewGuid().ToString('N'))
[System.IO.Directory]::CreateDirectory($labPath) | Out-Null
$env:NVHUB_PORTAL_TEST_LIBS = (Resolve-Path -LiteralPath $LibraryPath).Path
$env:NVHUB_PORTAL_TEST_BROWSER = (Resolve-Path -LiteralPath $BrowserPath).Path
$env:NVHUB_PORTAL_TEST_ORIGIN = "http://127.0.0.1:$Port"
$env:BETTER_AUTH_URL = $env:NVHUB_PORTAL_TEST_ORIGIN
$env:NEXT_PUBLIC_APP_URL = $env:BETTER_AUTH_URL
$env:BETTER_AUTH_SECRET = 'portal-provider-lab-local-secret-only-no-production'
$env:NVHUB_PORTAL_EMAIL_KEY = 'portal-lab-resend-key'
$env:NVHUB_PORTAL_EMAIL_FROM = 'Portal QA <portal@example.invalid>'
$env:NVHUB_PORTAL_AD_SYNC = '1'
$env:NVHUB_INTEGRATIONS_KEY = '41' * 32
$env:CRON_SECRET = 'portal-lab-cron-only'
$env:NEXT_PUBLIC_DATA_MODE = 'database'
$env:NVHUB_PORTAL_TEST_LOCATOR = Join-Path $labPath 'db-url'
$env:NVHUB_PORTAL_LAB_CAPTURE = Join-Path $labPath 'mailbox.jsonl'
$env:DATABASE_URL = 'postgresql://postgres:synthetic@127.0.0.1:1/postgres?schema=public'
$env:DIRECT_URL = $env:DATABASE_URL

$portalDb = $null
$portalServer = $null
$result = 1
Push-Location -LiteralPath $repo
try {
    $portalDb = Start-Process node -ArgumentList @('scripts/test-portal-database.mjs', '--serve') -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $labPath 'db.out.log') -RedirectStandardError (Join-Path $labPath 'db.err.log')
    for ($retry = 0; $retry -lt 20 -and -not (Test-Path -LiteralPath $env:NVHUB_PORTAL_TEST_LOCATOR) -and -not $portalDb.HasExited; $retry++) { Start-Sleep -Seconds 1 }
    if (-not (Test-Path -LiteralPath $env:NVHUB_PORTAL_TEST_LOCATOR)) { throw 'Banco descartável indisponível.' }
    $env:DATABASE_URL = Get-Content -Raw -LiteralPath $env:NVHUB_PORTAL_TEST_LOCATOR
    if ($env:DATABASE_URL -notmatch '^postgresql://postgres:synthetic@127\.0\.0\.1:\d+/postgres\?') { throw 'Banco fora do laboratório.' }
    $env:DIRECT_URL = $env:DATABASE_URL
    $portalServer = Start-Process node -ArgumentList @('--import', './scripts/homologacao/portal-provider-fixtures.mjs', 'node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', "$Port") -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $labPath 'next.out.log') -RedirectStandardError (Join-Path $labPath 'next.err.log')
    $ready = $false
    for ($retry = 0; $retry -lt 12 -and -not $ready -and -not $portalServer.HasExited; $retry++) {
        curl.exe --silent --fail --output NUL --max-time 4 "$env:BETTER_AUTH_URL/portal/entrar"
        $ready = $LASTEXITCODE -eq 0 -and -not $portalServer.HasExited
        if (-not $ready) { Start-Sleep -Seconds 1 }
    }
    if (-not $ready) { throw 'Servidor local do portal indisponível.' }
    node scripts/test-portal-providers.mjs
    $result = $LASTEXITCODE
} finally {
    Pop-Location
    if ($portalServer -and -not $portalServer.HasExited) { taskkill.exe /PID $portalServer.Id /T /F | Out-Null }
    if ($portalDb -and -not $portalDb.HasExited) { taskkill.exe /PID $portalDb.Id /T /F | Out-Null }
    foreach ($file in 'db-url','mailbox.jsonl','db.out.log','db.err.log','next.out.log','next.err.log') {
        $path = Join-Path $labPath $file
        if (Test-Path -LiteralPath $path -PathType Leaf) { Remove-Item -LiteralPath $path }
    }
    if (-not (Get-ChildItem -LiteralPath $labPath -Force)) { Remove-Item -LiteralPath $labPath }
}
exit $result
