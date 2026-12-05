# Adds optional receipt emails to the verified sandbox only. No actual payments.
[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
$source=Join-Path $PSScriptRoot 'wrangler.sandbox.local.json'
$target=Join-Path $PSScriptRoot 'wrangler.receipts.sandbox.local.json'
if(!(Test-Path -LiteralPath $source)){throw 'Run this in the working storefront-backend directory.'}
if(Test-Path -LiteralPath $target){throw 'Receipt config already exists. Do not regenerate an active recovery secret; review the existing config first.'}
$c=Get-Content -LiteralPath $source -Raw|ConvertFrom-Json
if($c.name -ne 'wolfpack-studios-store-sandbox' -or $c.vars.PAYPAL_MODE -ne 'sandbox' -or $c.vars.LIVE_SALES_APPROVED -ne 'false' -or $c.vars.STORE_ORIGIN -ne 'https://wolfpack-studios-store-sandbox.wolfpacktv.workers.dev'){throw 'Unexpected sandbox config. No changes made.'}
$health=Invoke-RestMethod -Uri ($c.vars.STORE_ORIGIN+'/health')
if($health.mode -ne 'sandbox' -or $health.checkoutEnabled -ne $true -or $health.emailReceiptsConfigured -eq $true){throw 'Sandbox not ready, or receipt configuration already enabled.'}
$recipient=(Read-Host 'Resend account email (your own test inbox only)').Trim()
$from=(Read-Host 'Verified sending address, or onboarding@resend.dev for testing').Trim()
if($recipient -notmatch '^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$' -or $from -notmatch '^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$'){throw 'Invalid sender or test recipient.'}
$key=Read-Host 'Resend send-only API key (hidden)' -AsSecureString
if(!$key.Length){throw 'Missing API key.'}
$pc=[PSCredential]::new('resend',$key)
function W { & npx.cmd --yes wrangler @args; if($LASTEXITCODE -ne 0){throw "Wrangler failed: $($args[0]) $($args[1])"} }
try{
  $bytes=New-Object byte[] 32
  $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
  try{$rng.GetBytes($bytes)}finally{$rng.Dispose()}
  $signing=([BitConverter]::ToString($bytes)).Replace('-','').ToLowerInvariant()
  $base='https://raw.githubusercontent.com/Becksploder2/wolfpack-studios/f4d78d8945b80cd9ba8248784c5ff96a0fb8d670/storefront-backend/'
  Invoke-WebRequest -Uri ($base+'worker.mjs') -OutFile '.\worker.receipts.mjs' -UseBasicParsing
  Invoke-WebRequest -Uri ($base+'schema.sql') -OutFile '.\schema.receipts.sql' -UseBasicParsing
  if(!(Select-String -LiteralPath '.\worker.receipts.mjs' -Pattern 'receipt-recovery-0.2.0' -Quiet)){throw 'Unexpected Worker version.'}
  W d1 execute wolfpack-store-sandbox --remote --file=schema.receipts.sql --config $source
  $payload=@{RESEND_API_KEY=$pc.GetNetworkCredential().Password.Trim();EMAIL_LINK_SECRET=$signing}|ConvertTo-Json -Compress
  $payload | & npx.cmd --yes wrangler secret bulk --config $source
  if($LASTEXITCODE -ne 0){throw 'Email secret upload failed. Existing checkout unchanged.'}
  $c.main='worker.receipts.mjs'
  $c.vars|Add-Member -NotePropertyName EMAIL_RECEIPTS -NotePropertyValue 'true' -Force
  $c.vars|Add-Member -NotePropertyName EMAIL_PROVIDER -NotePropertyValue 'resend' -Force
  $c.vars|Add-Member -NotePropertyName EMAIL_FROM -NotePropertyValue $from -Force
  $c.vars|Add-Member -NotePropertyName EMAIL_SANDBOX_TO -NotePropertyValue $recipient -Force
  [IO.File]::WriteAllText($target,($c|ConvertTo-Json -Depth 12),[Text.UTF8Encoding]::new($false))
  W deploy --config $target
  $h=Invoke-RestMethod -Uri ($c.vars.STORE_ORIGIN+'/health')
  $h|ConvertTo-Json -Depth 5
  if($h.build -ne 'receipt-recovery-0.2.0' -or !$h.emailReceiptsConfigured -or !$h.checkoutEnabled){throw 'Receipt-enabled health check failed. Do not enable live sales.'}
  Write-Host 'SANDBOX RECEIPTS CONFIGURED. Test a new purchase, then open the emailed link in another browser.' -ForegroundColor Green
}finally{Remove-Variable key,pc,payload,signing,bytes -ErrorAction SilentlyContinue}
