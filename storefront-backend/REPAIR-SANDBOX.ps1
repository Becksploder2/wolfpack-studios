# Repairs only the existing sandbox. No production configuration or actual captures.
[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$StoreDir,[Parameter(Mandatory=$true)][string]$ClientId)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath $StoreDir
$config=Join-Path $StoreDir 'wrangler.sandbox.local.json'
$settings=Get-Content -LiteralPath $config -Raw | ConvertFrom-Json
if($settings.name -ne 'wolfpack-studios-store-sandbox' -or $settings.vars.PAYPAL_MODE -ne 'sandbox' -or $settings.vars.LIVE_SALES_APPROVED -ne 'false' -or $settings.vars.STORE_ORIGIN -ne 'https://wolfpack-studios-store-sandbox.wolfpacktv.workers.dev'){throw 'Not the expected sandbox configuration. No changes made.'}
$secret=Read-Host 'Paste the same SANDBOX Client Secret that passed the local test' -AsSecureString
if($secret.Length -eq 0){throw 'No secret entered. No changes made.'}
$cred=[PSCredential]::new($ClientId.Trim(),$secret)
try {
  $auth=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($cred.UserName+':'+$cred.GetNetworkCredential().Password.Trim()))
  try {
    $response=Invoke-RestMethod -Uri 'https://api-m.sandbox.paypal.com/v1/oauth2/token' -Method Post -Headers @{Authorization="Basic $auth"} -ContentType 'application/x-www-form-urlencoded' -Body 'grant_type=client_credentials'
    if(-not $response.access_token){throw 'No access token'}
  } catch { Write-Host 'LOCAL OAUTH FAILED. Nothing was uploaded.' -ForegroundColor Red; if($_.Exception.Response){Write-Host ('HTTP '+[int]$_.Exception.Response.StatusCode)};return }
  Write-Host 'LOCAL OAUTH SUCCESS. Applying the verified pair to the sandbox only.' -ForegroundColor Green
  $payload=@{PAYPAL_CLIENT_ID=$cred.UserName;PAYPAL_CLIENT_SECRET=$cred.GetNetworkCredential().Password.Trim()}|ConvertTo-Json -Compress
  $payload | & npx.cmd wrangler secret bulk --config $config
  if($LASTEXITCODE -ne 0){throw 'Wrangler secret upload failed.'}
  Invoke-WebRequest -Uri 'https://raw.githubusercontent.com/Becksploder2/wolfpack-studios/4480b6b96e399fe61ad196c3ca77ca29db2b9fc3/storefront-backend/worker.mjs' -OutFile (Join-Path $StoreDir 'worker.mjs') -UseBasicParsing
  if(-not (Select-String -LiteralPath (Join-Path $StoreDir 'worker.mjs') -Pattern 'sandbox-diagnostics-0.1.4' -Quiet)){throw 'Wrong Worker source; deployment skipped.'}
  & npx.cmd wrangler deploy --config $config
  if($LASTEXITCODE -ne 0){throw 'Worker deployment failed.'}
  $url=$settings.vars.STORE_ORIGIN
  $health=$null
  for($i=0;$i -lt 5;$i++){
    $health=Invoke-RestMethod -Uri "$url/health"
    if($health.build -eq 'sandbox-diagnostics-0.1.4' -and $health.checkoutEnabled -eq $true){break}
    Start-Sleep -Seconds 2
  }
  Write-Host 'WORKER HEALTH:'
  $health | ConvertTo-Json -Depth 5
  if($health.build -ne 'sandbox-diagnostics-0.1.4' -or $health.checkoutEnabled -ne $true){throw 'Worker still not ready; checkout probe skipped.'}
  Add-Type -AssemblyName System.Net.Http
  $handler=[System.Net.Http.HttpClientHandler]::new()
  $handler.AllowAutoRedirect=$false
  $client=[System.Net.Http.HttpClient]::new($handler)
  try {
    $client.DefaultRequestHeaders.Add('Origin',$url)
    $body=[System.Net.Http.StringContent]::new('sku=letterlocked',[Text.Encoding]::UTF8,'application/x-www-form-urlencoded')
    $probe=$client.PostAsync("$url/start",$body).GetAwaiter().GetResult()
    $status=[int]$probe.StatusCode
    Write-Host "WORKER CHECKOUT HTTP: $status"
    if($status -eq 303){Write-Host 'SUCCESS: Worker created a sandbox order and redirected to PayPal. Open the sandbox checkout in your browser for the full test.' -ForegroundColor Green}
    else {
      $html=$probe.Content.ReadAsStringAsync().GetAwaiter().GetResult()
      if($html -match 'Sandbox diagnostic: ([^<]{1,300})'){Write-Host ([System.Net.WebUtility]::HtmlDecode($Matches[0])) -ForegroundColor Yellow}
      else {Write-Host 'No detailed diagnostic was returned.' -ForegroundColor Yellow}
    }
  } finally {$client.Dispose();$handler.Dispose()}
} finally {Remove-Variable secret,cred,auth,response,payload -ErrorAction SilentlyContinue}
