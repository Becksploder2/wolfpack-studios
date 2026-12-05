# Prepare isolated production resources. New live sales stay disabled.
[CmdletBinding()]
param([string]$ReleaseZip)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
$expectedHash='AFA794B836BB5579A7EEFD0706883C304DB942F6B01F9412943E96F34C738332'
$name='wolfpack-studios-store'
$dbName='wolfpack-store-production'
$bucketName='wolfpack-store-production'
$origin='https://wolfpack-studios-store.wolfpacktv.workers.dev'
$config=Join-Path $PSScriptRoot 'wrangler.production.local.json'
if(!$ReleaseZip){$ReleaseZip=Join-Path $env:USERPROFILE 'Downloads\Letterlocked-Windows-0.5.38-Retail.zip'}
if(!(Test-Path -LiteralPath $ReleaseZip -PathType Leaf)){throw "Save Letterlocked-Windows-0.5.38-Retail.zip in Downloads, or supply -ReleaseZip."}
$ReleaseZip=(Resolve-Path -LiteralPath $ReleaseZip).Path
if((Get-FileHash -LiteralPath $ReleaseZip -Algorithm SHA256).Hash -ne $expectedHash){throw 'Retail ZIP does not match the verified package. Nothing was uploaded.'}
if(Test-Path -LiteralPath $config){throw 'Production config already exists. Stop and review it rather than overwriting a possible live store.'}
# Only permit fresh production provisioning. Sandbox and TV Worker remain untouched.
Write-Host 'Production setup: separate D1 and private R2 resources, no payments or open sales. Cloudflare usage may incur charges.'
if((Read-Host 'Type PREPARE to continue') -cne 'PREPARE'){return}
$merchant=(Read-Host 'LIVE PayPal Merchant ID (13 characters, not app Client ID)').Trim().ToUpperInvariant()
if($merchant -notmatch '^[2-9A-HJ-NP-Z]{13}$'){throw 'Invalid Merchant ID.'}
$id=(Read-Host 'LIVE REST API Client ID').Trim()
$secret=Read-Host 'LIVE REST API Client Secret (hidden)' -AsSecureString
if(!$id -or !$secret.Length){throw 'Missing live credentials.'}
$cred=[PSCredential]::new($id,$secret)
function W {
  & npx.cmd --yes wrangler @args
  if($LASTEXITCODE -ne 0){throw "Wrangler failed: $($args[0]) $($args[1])"}
}
function Write-Config($obj,$path){
  [IO.File]::WriteAllText($path,($obj|ConvertTo-Json -Depth 12),[Text.UTF8Encoding]::new($false))
}
try {
  $auth=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($id+':'+$cred.GetNetworkCredential().Password.Trim()))
  try{
    $response=Invoke-RestMethod -Uri 'https://api-m.paypal.com/v1/oauth2/token' -Method Post -Headers @{Authorization="Basic $auth"} -ContentType 'application/x-www-form-urlencoded' -Body 'grant_type=client_credentials'
    if(!$response.access_token){throw 'Missing access token'}
  }catch{Write-Host 'LIVE OAuth failed. No cloud resources changed.' -ForegroundColor Red;return}
  Write-Host 'LIVE OAuth verified. No payment created or captured.' -ForegroundColor Green
  Invoke-WebRequest -Uri 'https://raw.githubusercontent.com/Becksploder2/wolfpack-studios/4480b6b96e399fe61ad196c3ca77ca29db2b9fc3/storefront-backend/worker.mjs' -OutFile (Join-Path $PSScriptRoot 'worker.production.mjs') -UseBasicParsing
  if(!(Select-String -LiteralPath '.\worker.production.mjs' -Pattern 'sandbox-diagnostics-0.1.4' -Quiet)){throw 'Unexpected Worker revision.'}
  Invoke-WebRequest -Uri 'https://raw.githubusercontent.com/Becksploder2/wolfpack-studios/4480b6b96e399fe61ad196c3ca77ca29db2b9fc3/storefront-backend/schema.sql' -OutFile (Join-Path $PSScriptRoot 'schema.production.sql') -UseBasicParsing
  $bootstrap=@{name=$name;main='worker.production.mjs';compatibility_date='2026-12-05'}
  $tmp=Join-Path $PSScriptRoot 'wrangler.production.bootstrap.json'
  Write-Config $bootstrap $tmp
  W whoami --config $tmp
  $dbs=W d1 list --json --config $tmp | Out-String | ConvertFrom-Json
  $db=@($dbs|Where-Object {$_.name -eq $dbName})
  $buckets=W r2 bucket list --config $tmp | Out-String
  if($db.Count -ne 0 -or $buckets -match '(?<![a-z0-9-])wolfpack-store-production(?![a-z0-9-])'){throw 'Production database or bucket already exists; review and resume manually to avoid overwriting existing release resources.'}
  # A fresh bucket is private by default. Verify in Cloudflare Dashboard before opening sales.
  W d1 create $dbName --config $tmp --binding DB --update-config=false
  $dbs=W d1 list --json --config $tmp | Out-String | ConvertFrom-Json
  $db=@($dbs|Where-Object {$_.name -eq $dbName})
  if($db.Count -ne 1 -or $db[0].uuid -notmatch '^[a-fA-F0-9-]{36}$'){throw 'Could not identify production D1 UUID.'}
  W r2 bucket create $bucketName --config $tmp
  $cfg=[ordered]@{name=$name;main='worker.production.mjs';compatibility_date='2026-12-05';workers_dev=$true;vars=[ordered]@{PAYPAL_MODE='live';CHECKOUT_ENABLED='false';LIVE_SALES_APPROVED='false';STORE_ORIGIN=$origin;PAYPAL_MERCHANT_ID=$merchant};d1_databases=@(@{binding='DB';database_name=$dbName;database_id=$db[0].uuid});r2_buckets=@(@{binding='FILES';bucket_name=$bucketName})}
  Write-Config $cfg $config
  W d1 execute $dbName --remote --file=schema.production.sql --config $config
  W r2 object put "$bucketName/letterlocked/0.5.38/Letterlocked-Windows-Alpha-0.5.38.zip" --remote --file=$ReleaseZip --config $config
  W deploy --config $config
  $payload=@{PAYPAL_CLIENT_ID=$id;PAYPAL_CLIENT_SECRET=$cred.GetNetworkCredential().Password.Trim()}|ConvertTo-Json -Compress
  $payload | & npx.cmd --yes wrangler secret bulk --config $config
  if($LASTEXITCODE -ne 0){throw 'Live secret upload failed; store stays disabled.'}
  $health=Invoke-RestMethod -Uri "$origin/health"
  $health|ConvertTo-Json -Depth 5
  if($health.mode -ne 'live' -or $health.checkoutEnabled -ne $false -or $health.build -ne 'sandbox-diagnostics-0.1.4'){throw 'Unexpected health result; leave sales disabled.'}
  Write-Host 'PRODUCTION PREPARED; SALES REMAIN CLOSED. No live money charged.' -ForegroundColor Green
}finally{Remove-Variable secret,cred,auth,response,payload -ErrorAction SilentlyContinue}
