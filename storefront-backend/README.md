# Wolfpack Studios digital storefront — 0.1.0

Separate Cloudflare Worker for downloadable games. GitHub Pages stays static; no payment secrets or paid ZIP files belong in the public website repository.

## Flow

The customer follows a link to the Worker `/buy/letterlocked`. The Worker creates a PayPal Orders v2 order at the server-owned USD 5.99 price, redirects to PayPal, and accepts the PayPal return only with the original secure browser session. The return page automatically posts to the verification endpoint (manual button fallback). Before capturing, the server compares order ID, reference ID, invoice ID, currency, amount and merchant ID. It then reconciles the final capture with PayPal and records the unique capture in D1. The download window lasts 15 minutes and is tied to an HttpOnly, secure cookie; `/orders` permits the same browser session to renew it. A refund/reversal or mismatched amount denies further downloads. The ZIP is streamed from private R2 rather than publicly exposed. Sandbox uses a harmless sample ZIP, never the release build.

This uses the supported Orders API instead of relying on the previously added no-code hosted button: the no-code button has not been verified to expose the order identifiers/notifications needed for secure automatic fulfillment. Do not enable both flows.

## Run the automated checks

Node.js 24+ (no dependencies):
```
node --test test/store.test.mjs
```
The tests use a real in-memory SQLite schema and mock PayPal/R2 responses. They do **not** demonstrate a real sandbox transaction or a deployed worker.

## One-time sandbox setup

Windows shortcut: run `powershell -ExecutionPolicy Bypass -File .\SETUP-SANDBOX.ps1` from this directory after signing into Wrangler. This helper accepts the sandbox business email or merchant ID, creates/reuses separate sandbox resources, uploads a dummy ZIP and prompts for the API credentials privately. It does not enable production sales. The following steps are the manual equivalent.

Use your Cloudflare account, independent of the existing WolfpackTV worker. Wrangler CLI uses separate resources.
1. In PayPal Developer Dashboard (https://developer.paypal.com/dashboard/), use **Sandbox** Apps & Credentials. Create/select a sandbox REST application owned by the sandbox business account; note its client ID, secret and business merchant ID or sandbox business email. The hosted-button client ID does not establish a REST application secret. Create/select a sandbox personal buyer account for testing.
2. From the repository branch, enter this directory and authenticate with Wrangler locally (`npx wrangler login`). Do not paste passwords or secrets into chat or commit them.
3. Create sandbox D1 and R2 (if already created, reuse them):
   ```
   npx wrangler d1 create wolfpack-store-sandbox
   npx wrangler r2 bucket create wolfpack-store-sandbox
   ```
   Fill the sandbox database ID and PayPal sandbox merchant ID in `wrangler.toml`; alternatively leave PAYPAL_MERCHANT_ID empty and set PAYPAL_SANDBOX_MERCHANT_EMAIL to the associated sandbox business email. Keep the R2 bucket private: no public URL or custom public domain. Enable R2 in Cloudflare if required; review plan and charges before doing so.
4. Apply schema and upload a **dummy** ZIP:
   ```
   npx wrangler d1 execute wolfpack-store-sandbox --remote --file=schema.sql
   npx wrangler r2 object put wolfpack-store-sandbox/sandbox/sample.zip --remote --file=<path-to-test-zip>
   npx wrangler secret put PAYPAL_CLIENT_ID
   npx wrangler secret put PAYPAL_CLIENT_SECRET
   npx wrangler deploy
   ```
   When prompted by Wrangler, paste the corresponding PayPal Sandbox values privately. Use the deployed HTTPS URL as STORE_ORIGIN (no trailing slash). Set CHECKOUT_ENABLED to true only in sandbox, then deploy again. Keep LIVE_SALES_APPROVED false.
5. Open the deployed `/health` and `/buy/letterlocked`. Use the sandbox buyer. Check approval, capture, dummy ZIP delivery, rejected unpaid order, refund and retry. Test on a real browser including cookie handling and mobile. Ensure the PayPal merchant dashboard shows the intended sandbox transaction. This never charges real money.

## Production activation checklist (not yet authorized as verified/live)

- Confirm commercial rights for the release package and assets, actual Windows gameplay, and refund/support policy.
- Obtain live REST app credentials and merchant ID in PayPal Developer dashboard. Do not reuse sandbox secrets.
- Create distinct D1 `wolfpack-store-production` and private R2 `wolfpack-store-production`; fill production placeholders in `wrangler.toml`. Apply schema with `npx wrangler d1 execute wolfpack-store-production --env production --remote --file=schema.sql`.
- Upload the approved Windows ZIP with `npx wrangler r2 object put wolfpack-store-production/letterlocked/0.5.38/Letterlocked-Windows-Alpha-0.5.38.zip --env production --remote --file=<approved-release.zip>`. Ensure the bucket has no public access.
- Set production secrets using the same two `wrangler secret put` commands with `--env production`. Deploy disabled, configure actual production origin and verify health.
- Set Cloudflare rate limiting for checkout creation and verification, configure monitoring and support handling for lost browser sessions (verify PayPal receipts privately), and define region/tax/refund policies. Before enabling, run a controlled end-to-end live transaction with explicit authorization and verify refund behavior.
- After successful validation and release approval, set production CHECKOUT_ENABLED and LIVE_SALES_APPROVED true, deploy, and replace the disabled hosted-button area on GitHub Pages with the verified production Worker URL `/buy/letterlocked`. Add `/orders` link for repeat downloads. Verify live site. The hosted-button ID can remain archived, not active.
- To pause new purchases, set CHECKOUT_ENABLED false and deploy; existing paid purchasers can still re-verify a completed capture and download. Do not delete production D1 or bucket.

This version supports same-browser session recovery (30-day cookie), not email-based recovery, webhooks, account login, or cross-device purchase retrieval. Pending payments can be rechecked through /orders. A verified server-side webhook/receipt email mechanism and support workflow can be added later. Private downloads cannot prevent a purchaser sharing the ZIP after obtaining it.

References:
- https://developer.paypal.com/api/orders/v2
- https://developer.paypal.com/api/rest/integration/orders-api
- https://developers.cloudflare.com/r2/get-started/workers-api/

## Transactional receipt email and device recovery (0.2.0)

Optional Resend email integration, disabled by default. After payment verification, the
payer email provided by PayPal is used for one purchase-related message only. Sandbox
receipts always go to the explicitly configured test inbox instead, never to a fake PayPal account.
The receipt includes the order reference, price, and a 30-day download recovery link.
The link contains a keyed HMAC, and the server verifies the order and current capture
again before adding an authorized browser session. No buyer address or plaintext
recovery code is stored in D1. A refund prevents subsequent downloads; expired or forged
links fail closed. The immediate download remains available if email fails, and a
same-browser order recheck retries the receipt within the provider's idempotency window.
The receipt is submitted to the email provider; inbox delivery is not guaranteed.
No newsletter, unsolicited marketing, or attached executable is sent.

Setup requires a Resend account, a verified sender domain, and a send-only API key.
For sandbox-only testing Resend's onboarding address may send to the registered
account address; arbitrary real recipients require a verified domain. Do not share
the API key or recovery signing secret. Disable email link tracking for these sensitive links.
1. Apply the current schema.sql to the existing D1 database (idempotent, does not delete orders).
2. Add variables EMAIL_RECEIPTS="true", EMAIL_PROVIDER="resend",
   EMAIL_FROM="<verified sender email>". In sandbox also set EMAIL_SANDBOX_TO to your
   own verified email address. Never reuse that override as a live recipient.
3. Add encrypted secrets RESEND_API_KEY and EMAIL_LINK_SECRET (random 32+ bytes,
   distinct secrets per environment, keep signing secret stable while links are valid).
4. Deploy the updated worker and confirm /health reports build receipt-recovery-0.2.0
   and emailReceiptsConfigured true. Run a fresh sandbox purchase, confirm the test
   inbox receives a link, open in a different browser and download the dummy ZIP.
5. Only then repeat production configuration; keep public sales disabled until the
   authorized live pilot verifies the actual payment and ZIP. This can share the
   already prepared live resources but never overwrite the live config blindly.

### No-domain alternative (0.2.1)
Brevo's free plan includes transactional email. Its current sender policy may
temporarily substitute an authenticated provider sender for a verified free-mail
address. This is not a permanent deliverability guarantee. Verify your sender and
transactional sending activation in Brevo, disable link tracking, and test before
promising email delivery. Set EMAIL_PROVIDER="brevo" and BREVO_API_KEY instead of
the Resend credentials. The helper ENABLE-BREVO-SANDBOX.ps1 configures only the
existing sandbox, with a separate config and secret; it never enables live sales.
Do not switch providers for already attempted receipts without reviewing the
deduplication state. Brevo retries use a conservative 10-minute window.
