# Run on your Windows PC in this repository's storefront-backend directory.
# This only provisions SANDBOX resources. Never uses the live PayPal API or game ZIP.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
if (-not (Get-Command npx.cmd -ErrorAction SilentlyContinue)) { throw 'Install Node.js first (includes npm/npx).' }
function Invoke-Wrangler {
    $commandArgs = $args
    & npx.cmd --yes wrangler @commandArgs
    if ($LASTEXITCODE -ne 0) { throw "Wrangler failed: $($commandArgs[0]) $($commandArgs[1]). No further steps were run." }
}
$workerName = 'wolfpack-studios-store-sandbox'
$dbName = 'wolfpack-store-sandbox'
$bucketName = 'wolfpack-store-sandbox'
$config = Join-Path $PSScriptRoot 'wrangler.sandbox.local.json'
Write-Host 'WOLFPACK STUDIOS - SANDBOX ONLY. No real PayPal purchases.'
Write-Host 'Cloudflare may require enabling R2 billing. Review any charges in your own account.'
if ((Read-Host 'Proceed with separate sandbox resources (type SANDBOX)') -cne 'SANDBOX') { return }
Write-Host 'If not signed in, first run: npx wrangler login'
$bootstrap = @{name=$workerName;main="worker.mjs";compatibility_date="2026-12-05"}
[System.IO.File]::WriteAllText($config, ($bootstrap | ConvertTo-Json), [System.Text.UTF8Encoding]::new($false))
Invoke-Wrangler whoami --config $config
$merchant = (Read-Host 'PayPal SANDBOX business account email OR Merchant ID').Trim()
$isEmail = $merchant -match '^[^\s@]+@[^\s@]+\.[^\s@]+$'
if (-not $isEmail -and $merchant -notmatch '^[2-9A-HJ-NP-Z]{13}$') { throw 'Enter the sandbox business email or its 13-character Account ID, not the Client ID.' }
# Existing resources may be reused; do not delete or recreate existing databases.
$databaseList = Invoke-Wrangler d1 list --json --config $config | Out-String | ConvertFrom-Json
$db = @($databaseList | Where-Object { $_.name -eq $dbName })
if ($db.Count -eq 0) {
    Invoke-Wrangler d1 create $dbName --config $config
    $databaseList = Invoke-Wrangler d1 list --json --config $config | Out-String | ConvertFrom-Json
    $db = @($databaseList | Where-Object { $_.name -eq $dbName })
}
if ($db.Count -ne 1 -or $db[0].uuid -notmatch '^[0-9a-fA-F-]{36}$') { throw 'Could not identify the sandbox database UUID.' }
# Listing also confirms that R2 is enabled. If provisioning fails, stop.
$bucketList = Invoke-Wrangler r2 bucket list --config $config | Out-String
if ($bucketList -notmatch ('(?m)(?<![a-z0-9-])' + [regex]::Escape($bucketName) + '(?![a-z0-9-])')) {
    Invoke-Wrangler r2 bucket create $bucketName --config $config
}
$cfg = [ordered]@{
    name=$workerName; main='worker.mjs'; compatibility_date='2026-12-05'; workers_dev=$true;
    vars=[ordered]@{PAYPAL_MODE='sandbox'; CHECKOUT_ENABLED='false'; LIVE_SALES_APPROVED='false'; STORE_ORIGIN='https://not-configured.invalid'; PAYPAL_MERCHANT_ID=''; PAYPAL_SANDBOX_MERCHANT_EMAIL=''};
    d1_databases=@(@{binding='DB'; database_name=$dbName; database_id=$db[0].uuid});
    r2_buckets=@(@{binding='FILES'; bucket_name=$bucketName})
}
if ($isEmail) { $cfg.vars.PAYPAL_SANDBOX_MERCHANT_EMAIL = $merchant } else { $cfg.vars.PAYPAL_MERCHANT_ID = $merchant }
function Save-Config {
    [System.IO.File]::WriteAllText($config, ($cfg | ConvertTo-Json -Depth 10), [System.Text.UTF8Encoding]::new($false))
}
Save-Config
Invoke-Wrangler d1 execute $dbName --remote --file=schema.sql --config $config
$temp = Join-Path ([System.IO.Path]::GetTempPath()) ('wps-sandbox-'+[guid]::NewGuid().ToString())
New-Item -ItemType Directory $temp | Out-Null
try {
    Set-Content -Path (Join-Path $temp 'README.txt') -Value 'Wolfpack Studios payment sandbox test file. Not a commercial game.'
    $zip = Join-Path $temp 'sample.zip'
    Compress-Archive -Path (Join-Path $temp 'README.txt') -DestinationPath $zip
    Invoke-Wrangler r2 object put "$bucketName/sandbox/sample.zip" --remote --file=$zip --config $config
} finally { Remove-Item -LiteralPath $temp -Recurse -Force }
# Deploy disabled first; secrets are entered directly into Wrangler (not this script).
Invoke-Wrangler deploy --config $config
Write-Host 'Paste SANDBOX Client ID when Wrangler prompts for value.'
Invoke-Wrangler secret put PAYPAL_CLIENT_ID --config $config
Write-Host 'Paste SANDBOX Client Secret privately when Wrangler prompts. Never paste it in GitHub or chat.'
Invoke-Wrangler secret put PAYPAL_CLIENT_SECRET --config $config
$workerUrl = (Read-Host 'Paste the exact HTTPS workers.dev URL printed by Wrangler (no trailing slash)').Trim().TrimEnd('/')
if ($workerUrl -notmatch '^https://wolfpack-studios-store-sandbox\.[a-z0-9-]+\.workers\.dev$') { throw 'Unexpected worker URL; sandbox checkout remains closed.' }
$cfg.vars.STORE_ORIGIN=$workerUrl
$cfg.vars.CHECKOUT_ENABLED='true'
Save-Config
Invoke-Wrangler deploy --config $config
$health = Invoke-RestMethod -Uri "$workerUrl/health"
if ($health.mode -ne 'sandbox' -or $health.checkoutEnabled -ne $true) { throw 'Sandbox health check did not pass.' }
Write-Host "Sandbox ready: $workerUrl/buy/letterlocked"
Write-Host 'Use a SANDBOX personal test buyer. No real money. Tell me the sandbox URL to verify next.'
