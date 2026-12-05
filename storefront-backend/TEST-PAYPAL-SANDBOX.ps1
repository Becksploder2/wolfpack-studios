# Diagnostic only: no real payments, no capture, no secret output or persistence.
[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][string]$ClientId,
  [Parameter(Mandatory=$true)][string]$MerchantEmail,
  [string]$StoreOrigin='https://wolfpack-studios-store-sandbox.wolfpacktv.workers.dev'
)
$ErrorActionPreference='Stop'
$secret=Read-Host 'Paste the SANDBOX REST API Client Secret (hidden), then press Enter' -AsSecureString
if ($secret.Length -eq 0) { Write-Host 'No secret entered. Run again.' -ForegroundColor Yellow; return }
$cred=[PSCredential]::new($ClientId.Trim(),$secret)
function Write-PayPalFailure($Record,$Stage) {
  Write-Host "$Stage FAILED" -ForegroundColor Red
  if($null -ne $Record.Exception.Response) { Write-Host ("HTTP " + [int]$Record.Exception.Response.StatusCode) }
  try {
    $data=$Record.ErrorDetails.Message | ConvertFrom-Json
    foreach($code in @($data.error,$data.name)+@($data.details | ForEach-Object {$_.issue})) {
      if($code -is [string] -and $code -match '^[A-Za-z][A-Za-z0-9_]{0,60}$') { Write-Host $code }
    }
  } catch {}
}
try {
  $auth=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($cred.UserName+':'+$cred.GetNetworkCredential().Password))
  try {
    $result=Invoke-RestMethod -Uri 'https://api-m.sandbox.paypal.com/v1/oauth2/token' -Method Post -Headers @{Authorization="Basic $auth"} -ContentType 'application/x-www-form-urlencoded' -Body 'grant_type=client_credentials'
    if(-not $result.access_token) { Write-Host 'OAUTH FAILED: no access token' -ForegroundColor Red;return }
    Write-Host 'OAUTH SUCCESS: PayPal accepted the sandbox credentials.' -ForegroundColor Green
  } catch { Write-PayPalFailure $_ 'OAUTH';return }
  $invoice='WPS-'+[guid]::NewGuid().ToString()
  $orderBody=@{intent='CAPTURE';purchase_units=@(@{reference_id='letterlocked';invoice_id=$invoice;description='Letterlocked';payee=@{email_address=$MerchantEmail};amount=@{currency_code='USD';value='5.99'}});payment_source=@{paypal=@{experience_context=@{brand_name='Wolfpack Studios';shipping_preference='NO_SHIPPING';user_action='PAY_NOW';return_url="$StoreOrigin/return";cancel_url="$StoreOrigin/cancel"}}}} | ConvertTo-Json -Depth 12 -Compress
  try {
    $order=Invoke-RestMethod -Uri 'https://api-m.sandbox.paypal.com/v2/checkout/orders' -Method Post -Headers @{Authorization="Bearer $($result.access_token)";'PayPal-Request-Id'=$invoice;Prefer='return=representation'} -ContentType 'application/json' -Body $orderBody
    if($order.id) { Write-Host 'ORDER CREATE SUCCESS: PayPal accepted the test product and receiving merchant.' -ForegroundColor Green }
    else { Write-Host 'ORDER CREATE FAILED: no order ID returned.' -ForegroundColor Red }
    $link=@($order.links | Where-Object {$_.rel -eq 'approve' -or $_.rel -eq 'payer-action'})
    if($link.Count -gt 0){Write-Host ('APPROVAL HOST: '+([uri]$link[0].href).Host)}
    Write-Host 'No payment captured. No real money charged.'
  } catch { Write-PayPalFailure $_ 'ORDER CREATE' }
} finally { Remove-Variable secret,cred,auth,result,order -ErrorAction SilentlyContinue }
