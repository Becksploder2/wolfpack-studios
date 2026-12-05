import assert from "node:assert/strict";
import {test} from "node:test";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {makeWorker} from "../worker.mjs";
const origin="https://store.example.test", id="ORDER12345", capt="CAPTURE123456", merchant="MERCHANT123";
function setup(overrides={}){
 const sql=new DatabaseSync(":memory:");sql.exec(readFileSync(new URL("../schema.sql",import.meta.url),"utf8"));
 const DB={prepare(q){return {bind(...args){const stmt=sql.prepare(q);return {first:async()=>stmt.get(...args),run:async()=>stmt.run(...args),all:async()=>({results:stmt.all(...args)})}}}}};
 const file=new Uint8Array([80,75,3,4,1]);
 let payeeEmail=overrides.PAYPAL_SANDBOX_MERCHANT_EMAIL;
 let oauthFailure=false,orderFailure=false,networkFailure=false,emailFailure=false;const emails=[];
 let exists=true, status="APPROVED", capStatus="COMPLETED", capAmount="5.99", orderAmount="5.99", payee=merchant, invoice, sku, captures=0, loseCaptureResponse=false, createCount=0;
 const env={DB,FILES:{head:async()=>exists?{}:null,get:async()=>exists?{body:file,size:file.length}:null},PAYPAL_MODE:"sandbox",PAYPAL_CLIENT_ID:"sandbox-id",PAYPAL_CLIENT_SECRET:"secret",PAYPAL_MERCHANT_ID:merchant,STORE_ORIGIN:origin,CHECKOUT_ENABLED:"true",LIVE_SALES_APPROVED:"false",...overrides};
 const ok=x=>Response.json(x);
 const fetcher=async(url,opts)=>{
   if(url==="https://api.brevo.com/v3/smtp/email"){const b=JSON.parse(opts.body);emails.push({body:b,key:b.headers.idempotencyKey});return emailFailure?new Response("",{status:503}):ok({messageId:"email-id"});}
   if(url==="https://api.resend.com/emails"){emails.push({body:JSON.parse(opts.body),key:opts.headers["Idempotency-Key"]});return emailFailure?new Response("",{status:503}):ok({id:"email-id"});}
   if(url.endsWith("/v1/oauth2/token")&&networkFailure)throw new TypeError("private network context");
   if(url.endsWith("/v1/oauth2/token"))return oauthFailure?Response.json({error:"invalid_client",error_description:"PRIVATE SECRET VALUE"},{status:401}):ok({access_token:"test"});
   if(url.endsWith("/v2/checkout/orders")){
      createCount++;if(orderFailure)return Response.json({name:"UNPROCESSABLE_ENTITY",details:[{issue:"PAYEE_ACCOUNT_RESTRICTED",description:"PRIVATE ACCOUNT DATA"}]},{status:422});const b=JSON.parse(opts.body), u=b.purchase_units[0];invoice=u.invoice_id;sku=u.reference_id;
      assert.equal(u.amount.value,"5.99");assert.equal(u.amount.currency_code,"USD");if(payeeEmail)assert.equal(u.payee.email_address,payeeEmail);else assert.equal(u.payee.merchant_id,merchant);assert.equal(b.payment_source.paypal.experience_context.shipping_preference,"NO_SHIPPING");
      return ok({id,links:[{rel:"payer-action",href:"https://"+(env.PAYPAL_MODE==="live"?"www.paypal.com":"www.sandbox.paypal.com")+"/checkoutnow?token="+id}]});
   }
   if(url.endsWith("/capture")){assert.equal(opts.headers["PayPal-Request-Id"],"capture-"+id);captures++;status="COMPLETED";if(loseCaptureResponse)return new Response("",{status:502});return ok({id,status});}
   if(url.endsWith("/v2/checkout/orders/"+id))return ok({id,intent:"CAPTURE",status,payer:{email_address:"verified-buyer@example.test"},purchase_units:[{reference_id:sku,invoice_id:invoice,payee:payeeEmail?{email_address:payeeEmail}:{merchant_id:payee},amount:{currency_code:"USD",value:orderAmount},payments:{captures:status==="COMPLETED"?[{id:capt,status:capStatus,final_capture:true,amount:{currency_code:"USD",value:capAmount}}]:[]}}]});
   if(url.endsWith("/v2/payments/captures/"+capt))return ok({id:capt,status:capStatus,amount:{currency_code:"USD",value:capAmount}});
   throw Error("Unexpected URL");
 };
 const worker=makeWorker(fetcher);
 let cookie="";
 async function request(path,{method="GET",form,own=true,requestOrigin=origin,fetchSite,fetchMode,otherCookie}={}){
    const headers={};if(otherCookie)headers.Cookie=otherCookie;else if(own&&cookie)headers.Cookie=cookie;if(method==="POST"){if(requestOrigin!==null)headers.Origin=requestOrigin;if(fetchSite)headers["Sec-Fetch-Site"]=fetchSite;if(fetchMode)headers["Sec-Fetch-Mode"]=fetchMode;headers["Content-Type"]="application/x-www-form-urlencoded";}
    return worker.fetch(new Request(origin+path,{method,headers,body:form?new URLSearchParams(form):undefined}),env);
 }
 async function start(){const r=await request("/start",{method:"POST",form:{sku:"letterlocked",amount:"0.01"}});assert.equal(r.status,303);assert.match(r.headers.get("Location"),env.PAYPAL_MODE==="live"?/www.paypal.com/:/sandbox.paypal.com/);assert.match(r.headers.get("Set-Cookie"),/Secure; HttpOnly; SameSite=Lax/);cookie=r.headers.get("Set-Cookie").split(";")[0];return r;}
 const verify=(own=true)=>request("/verify",{method:"POST",form:{order_id:id},own});
 return {env,sql,request,start,verify,emails,counts:()=>({captures,createCount}),set:opts=>{if("emailFailure"in opts)emailFailure=opts.emailFailure;if("exists"in opts)exists=opts.exists;if("networkFailure"in opts)networkFailure=opts.networkFailure;if("oauthFailure"in opts)oauthFailure=opts.oauthFailure;if("orderFailure"in opts)orderFailure=opts.orderFailure;if("status"in opts)status=opts.status;if("capStatus"in opts)capStatus=opts.capStatus;if("capAmount"in opts)capAmount=opts.capAmount;if("orderAmount"in opts)orderAmount=opts.orderAmount;if("payee"in opts)payee=opts.payee;if("payeeEmail"in opts)payeeEmail=opts.payeeEmail;if("loseCaptureResponse"in opts)loseCaptureResponse=opts.loseCaptureResponse;}};
}
test("sandbox success, amount server-owned, automatic return, secure download",async()=>{const s=setup();await s.start();assert.equal((await s.request("/download/"+id)).status,403);assert.match(await (await s.request("/return?token="+id)).text(),/requestSubmit/);assert.equal((await s.verify()).status,200);const r=await s.request("/download/"+id);assert.equal(r.status,200);assert.match(r.headers.get("Content-Disposition"),/Sandbox-Sample/);assert.equal((await r.arrayBuffer()).byteLength,5);assert.equal(s.counts().captures,1);});
test("cannot capture or download with another browser",async()=>{const s=setup();await s.start();assert.equal((await s.verify(false)).status,403);await s.verify();assert.equal((await s.request("/download/"+id,{own:false})).status,403);});
test("duplicate verification is idempotent",async()=>{const s=setup();await s.start();await s.verify();await s.verify();assert.equal(s.counts().captures,1);assert.equal(s.sql.prepare("SELECT COUNT(*) AS n FROM orders WHERE state='paid'").get().n,1);});
test("mismatched merchant or order amount prevents capture",async()=>{for(const opts of [{payee:"OTHER"},{orderAmount:"0.01"}]){const s=setup();await s.start();s.set(opts);assert.equal((await s.verify()).status,409);assert.equal(s.counts().captures,0);}});
test("pending and underpaid captures never authorize delivery",async()=>{for(const opts of [{capStatus:"PENDING"},{capAmount:"0.01"}]){const s=setup();await s.start();s.set(opts);assert.equal((await s.verify()).status,202);assert.equal((await s.request("/download/"+id)).status,403);}});
test("capture response lost: reconcile without charging twice",async()=>{const s=setup();await s.start();s.set({loseCaptureResponse:true});assert.equal((await s.verify()).status,200);await s.verify();assert.equal(s.counts().captures,1);});
test("refunded payment loses download access",async()=>{const s=setup();await s.start();await s.verify();s.set({capStatus:"REFUNDED"});assert.equal((await s.request("/download/"+id)).status,403);});
test("expired download window can be renewed",async()=>{const s=setup();await s.start();await s.verify();s.sql.exec("UPDATE orders SET download_until=0");assert.match(await (await s.request("/download/"+id)).text(),/Verify payment/);await s.verify();assert.equal((await s.request("/download/"+id)).headers.get("Content-Type"),"application/zip");});
test("missing file prevents new orders and captures",async()=>{const s=setup();s.set({exists:false});assert.equal((await s.request("/start",{method:"POST",form:{sku:"letterlocked"}})).status,503);assert.equal(s.counts().createCount,0);s.set({exists:true});await s.start();s.set({exists:false});assert.equal((await s.verify()).status,503);assert.equal(s.counts().captures,0);});
test("disabled live sales, invalid SKU, cross-origin POST fail closed",async()=>{const s=setup({PAYPAL_MODE:"live"});assert.equal((await s.request("/start",{method:"POST",form:{sku:"letterlocked"}})).status,503);const t=setup();assert.equal((await t.request("/start",{method:"POST",form:{sku:"unknown"}})).status,404);assert.equal((await t.request("/start",{method:"POST",form:{sku:"letterlocked"},requestOrigin:"https://evil.example"})).status,403);});
test("unknown captures cannot be reused",async()=>{const s=setup();await s.start();assert.equal((await s.request("/verify",{method:"POST",form:{order_id:"MISSING1234"}})).status,403);assert.equal(s.counts().captures,0);});
test("logged browser can recover order list",async()=>{const s=setup();await s.start();assert.match(await (await s.request("/orders")).text(),/ORDER12345/);assert.equal((await s.request("/orders",{own:false})).status,403);});

test("sandbox merchant email is accepted and strictly matched; live requires merchant ID",async()=>{const env={PAYPAL_MERCHANT_ID:"",PAYPAL_SANDBOX_MERCHANT_EMAIL:"sb-seller@business.example.com"}; const s=setup(env);await s.start();assert.equal((await s.verify()).status,200);const t=setup(env);await t.start();t.set({payeeEmail:"sb-other@business.example.com"});assert.equal((await t.verify()).status,409);assert.equal(t.counts().captures,0);const live=setup({...env,PAYPAL_MODE:"live",LIVE_SALES_APPROVED:"true"});assert.equal((await live.request("/start",{method:"POST",form:{sku:"letterlocked"}})).status,503);});
test("sandbox health exposes only boolean readiness, not credentials",async()=>{const s=setup();const health=await (await s.request("/health")).json();assert.equal(health.checkoutEnabled,true);assert.equal(health.checks.sampleAvailable,true);assert.equal(Object.values(health.checks).every(x=>typeof x==="boolean"),true);assert.equal(JSON.stringify(health).includes('"secret"'),false);const missing=setup({PAYPAL_CLIENT_SECRET:""});const bad=await (await missing.request("/health")).json();assert.equal(bad.checkoutEnabled,false);assert.equal(bad.checks.clientSecretPresent,false);});

test("same-origin navigation with suppressed Origin is accepted; cross-site and missing metadata rejected",async()=>{for(const originValue of ["null",null]){const s=setup();const r=await s.request("/start",{method:"POST",form:{sku:"letterlocked"},requestOrigin:originValue,fetchSite:"same-origin",fetchMode:"navigate"});assert.equal(r.status,303);}for(const headers of [{requestOrigin:"null",fetchSite:"cross-site",fetchMode:"navigate"},{requestOrigin:"null"},{requestOrigin:"https://evil.example",fetchSite:"same-origin",fetchMode:"navigate"}]){const s=setup();assert.equal((await s.request("/start",{method:"POST",form:{sku:"letterlocked"},...headers})).status,403);assert.equal(s.counts().createCount,0);}});

test("safe sandbox diagnostics distinguish OAuth vs order failure and omit sensitive response details",async()=>{for(const [opts,expected] of [[{oauthFailure:true},/OAuth authentication: HTTP 401 — INVALID_CLIENT/],[{orderFailure:true},/Create order: HTTP 422 — UNPROCESSABLE_ENTITY, PAYEE_ACCOUNT_RESTRICTED/]]){const s=setup();s.set(opts);const r=await s.request("/start",{method:"POST",form:{sku:"letterlocked"}});assert.equal(r.status,503);const html=await r.text();assert.match(html,expected);assert.doesNotMatch(html,/PRIVATE SECRET VALUE|PRIVATE ACCOUNT DATA/);assert.equal(s.counts().captures,0);}});

test("sandbox reports outbound network failure separately and trims credentials",async()=>{const s=setup({PAYPAL_CLIENT_ID:" sandbox-id ",PAYPAL_CLIENT_SECRET:" secret "});await s.start();const t=setup();t.set({networkFailure:true});const r=await t.request("/start",{method:"POST",form:{sku:"letterlocked"}});assert.equal(r.status,503);assert.match(await r.text(),/OAuth network request: HTTP 0 — NETWORK_TYPE_ERROR/);});

const emailConfig={EMAIL_RECEIPTS:"true",EMAIL_PROVIDER:"resend",EMAIL_FROM:"orders@example.test",EMAIL_SANDBOX_TO:"owner@example.test",RESEND_API_KEY:"private-key",EMAIL_LINK_SECRET:"a".repeat(64)};
function recoveryFrom(s){const m=s.emails[0].body.text.match(/\/recover#([A-Z0-9]+)\.([0-9a-f]{64})/);assert.ok(m);return {order_id:m[1],code:m[2]};}
test("verified sandbox payment sends receipt once, retrieves from another device without losing original session",async()=>{
 const s=setup(emailConfig);await s.start();assert.equal(s.emails.length,0);
 const v=await s.verify();assert.match(await v.text(),/download email has been submitted/);await s.verify();assert.equal(s.emails.length,1);
 assert.deepEqual(s.emails[0].body.to,["owner@example.test"]);assert.match(s.emails[0].body.subject,/^\[TEST\]/);
 const form=recoveryFrom(s),r=await s.request("/recover",{method:"POST",form,own:false});assert.equal(r.status,303);
 const otherCookie=r.headers.get("Set-Cookie").split(";")[0];
 assert.equal((await s.request("/download/"+id,{own:false,otherCookie})).status,200);
 assert.equal((await s.request("/download/"+id)).status,200);
 assert.match(await (await s.request("/orders",{own:false,otherCookie})).text(),/ORDER12345/);
 assert.equal(s.counts().captures,1);
});
test("email delivery failure leaves secure download available; retry uses same idempotency key",async()=>{
 const s=setup(emailConfig);await s.start();s.set({emailFailure:true});
 assert.match(await (await s.verify()).text(),/Email delivery could not be confirmed/);
 assert.equal((await s.request("/download/"+id)).status,200);s.set({emailFailure:false});await s.verify();
 assert.equal(s.emails.length,2);assert.equal(s.emails[0].key,s.emails[1].key);assert.deepEqual(s.emails[0].body,s.emails[1].body);assert.equal(s.counts().captures,1);
});
test("forged, expired, or refunded links fail closed; no payment captured during recovery",async()=>{
 const s=setup(emailConfig);await s.start();await s.verify();const form=recoveryFrom(s);
 const req=f=>s.request("/recover",{method:"POST",form:f,own:false});
 assert.equal((await req({...form,code:"0".repeat(64)})).status,403);
 s.set({capStatus:"REFUNDED"});assert.equal((await req(form)).status,403);s.set({capStatus:"COMPLETED"});
 s.sql.exec("UPDATE orders SET paid_at=0");assert.equal((await req(form)).status,403);assert.equal(s.counts().captures,1);
});
test("unpaid, disabled or cross-origin receipt recovery never authorizes delivery",async()=>{
 const s=setup(emailConfig);await s.start();assert.equal((await s.request("/recover",{method:"POST",form:{order_id:id,code:"a".repeat(64)},own:false})).status,403);
 await s.verify();assert.equal((await s.request("/recover",{method:"POST",form:recoveryFrom(s),own:false,requestOrigin:"https://evil.example"})).status,403);
 const t=setup();await t.start();await t.verify();assert.equal(t.emails.length,0);
});

test("live uses only PayPal verified payer email, not sandbox inbox or request-controlled data",async()=>{
 const s=setup({...emailConfig,PAYPAL_MODE:"live",LIVE_SALES_APPROVED:"true"});await s.start();
 const r=await s.request("/verify",{method:"POST",form:{order_id:id,email:"attacker@example.test"}});
 assert.equal(r.status,200);assert.deepEqual(s.emails[0].body.to,["verified-buyer@example.test"]);
 assert.equal(s.emails[0].body.subject,"Letterlocked - your download");assert.equal(s.counts().captures,1);
});

test("Brevo option delivers only to verified sandbox inbox with stable UUID and reply address",async()=>{
 const s=setup({...emailConfig,EMAIL_PROVIDER:"brevo",BREVO_API_KEY:"brevo-key"});await s.start();s.set({emailFailure:true});await s.verify();s.set({emailFailure:false});await s.verify();await s.verify();
 assert.equal(s.emails.length,2);assert.deepEqual(s.emails[0],s.emails[1]);const e=s.emails[0];
 assert.deepEqual(e.body.to,[{email:"owner@example.test"}]);assert.equal(e.body.replyTo.email,"orders@example.test");
 assert.match(e.key,/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-a[a-f0-9]{3}-[a-f0-9]{12}$/);
 const m=e.body.textContent.match(/\/recover#([A-Z0-9]+)\.([0-9a-f]{64})/);assert.ok(m);
 assert.equal((await s.request("/recover",{method:"POST",form:{order_id:m[1],code:m[2]},own:false})).status,303);
});
test("Brevo ambiguous sends are not retried after conservative deduplication window",async()=>{
 const s=setup({...emailConfig,EMAIL_PROVIDER:"brevo",BREVO_API_KEY:"brevo-key"});await s.start();s.set({emailFailure:true});await s.verify();
 s.sql.prepare("UPDATE receipt_delivery SET attempted_at=?").run(Date.now()-11*60*1000);s.set({emailFailure:false});await s.verify();assert.equal(s.emails.length,1);
 assert.equal((await s.request("/download/"+id)).status,200);
});
