// Wolfpack Studios storefront. PayPal credentials and game files never enter GitHub Pages.
const PRODUCTS = Object.freeze({
  letterlocked: {name:"Letterlocked", amount:"5.99", currency:"USD",
    key:"letterlocked/0.5.38/Letterlocked-Windows-Alpha-0.5.38.zip", filename:"Letterlocked-0.5.38-Windows.zip"}
});
const COOKIE = "__Host-wps_session";
const orderPattern = /^[A-Z0-9]{8,32}$/;
const tokenPattern = /^[0-9a-f]{64}$/;
const security = {"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"same-origin","X-Frame-Options":"DENY","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://www.sandbox.paypal.com https://www.paypal.com; frame-ancestors 'none'; base-uri 'none'"};
const escape = s => String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function page(title, body, status=200, extra={}) {
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)} | Wolfpack Studios</title><style>body{background:#101116;color:#fff;font:18px system-ui;max-width:620px;margin:8vh auto;padding:24px}h1{color:#ff4652}button,a.button{display:inline-block;background:#cf1831;color:white;border:none;border-radius:7px;padding:14px 22px;font:inherit;font-weight:700;text-decoration:none;cursor:pointer}a{color:#ffa5ac}small{color:#aaa}</style><p><small>WOLFPACK STUDIOS · DIGITAL STORE</small></p><h1>${escape(title)}</h1>${body}<p><a href="https://becksploder2.github.io/wolfpack-studios/downloads/">Return to download center</a> · <a href="/orders">Your orders</a></p></html>`, {status,headers:{...security,"Content-Type":"text/html; charset=utf-8",...extra}});
}
function fail(status, message) {return page("Checkout",`<p>${escape(message)}</p>`,status);}
function opaque() {return Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,"0")).join("");}
async function digest(s) {return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,"0")).join("");}
function session(req) {return (req.headers.get("Cookie")||"").split(";").map(x=>x.trim()).find(x=>x.startsWith(COOKIE+"="))?.slice(COOKIE.length+1)||"";}
function cookie(token){return `${COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=2592000`;}
function config(env) {
  const mode=env.PAYPAL_MODE;
  const validMode=mode==="sandbox"||mode==="live";
  const origin=env.STORE_ORIGIN;
  let validOrigin=false;try{const u=new URL(origin);validOrigin=u.protocol==="https:"&&u.origin===origin;}catch{}
  // A sandbox business email is also a PayPal-supported payee identifier.
  // Live purchases still require a verified merchant ID.
  const merchant=String(env.PAYPAL_MERCHANT_ID||"");
  const email=String(env.PAYPAL_SANDBOX_MERCHANT_EMAIL||"");
  const expectedPayee=merchant?{merchant_id:merchant}:mode==="sandbox"&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)?{email_address:email.toLowerCase()}:null;
  const configured=validMode&&validOrigin&&!!env.PAYPAL_CLIENT_ID&&!!env.PAYPAL_CLIENT_SECRET&&!!expectedPayee&&!!env.DB&&!!env.FILES;
  const enabled=configured&&env.CHECKOUT_ENABLED==="true"&&(mode==="sandbox"||env.LIVE_SALES_APPROVED==="true");
  return {mode,origin,configured,enabled,expectedPayee,api:mode==="live"?"https://api-m.paypal.com":"https://api-m.sandbox.paypal.com"};
}
const fileKey=(p,c)=>c.mode==="sandbox"?"sandbox/sample.zip":p.key;
const filename=(p,c)=>c.mode==="sandbox"?"Wolfpack-Sandbox-Sample.zip":p.filename;
function product(sku){return Object.hasOwn(PRODUCTS,sku)?PRODUCTS[sku]:null;}
function priceMatches(a,p){return a?.currency_code===p.currency&&a?.value===p.amount;}
function validateOrder(o,row,p,expectedPayee){
  const unit=o?.purchase_units?.[0];
  return o?.id===row.order_id && o.intent==="CAPTURE" && o.purchase_units?.length===1 &&
    unit.reference_id===row.sku && unit.invoice_id===row.invoice_id && (expectedPayee?.merchant_id ? unit.payee?.merchant_id===expectedPayee.merchant_id : typeof unit.payee?.email_address==="string" && unit.payee.email_address.toLowerCase()===expectedPayee?.email_address) && priceMatches(unit.amount,p);
}
function completedCapture(o,p){
  const captures=o?.purchase_units?.[0]?.payments?.captures;
  if(o.status!=="COMPLETED"||captures?.length!==1)return null;
  const c=captures[0];
  return c.status==="COMPLETED"&&c.final_capture===true&&orderPattern.test(c.id)&&priceMatches(c.amount,p)?c:null;
}
function approvalLink(order,cfg) {
  const href=order.links?.find(l=>l.rel==="approve"||l.rel==="payer-action")?.href;
  try{const u=new URL(href);return u.protocol==="https:"&&u.hostname===(cfg.mode==="sandbox"?"www.sandbox.paypal.com":"www.paypal.com")&&u.searchParams.get("token")===order.id?u.href:null;}catch{return null;}
}
class PaymentApiError extends Error {
  constructor(stage,status,codes=[]){super("Payment API request failed");this.name="PaymentApiError";this.stage=stage;this.status=status;this.codes=codes;}
}
async function apiFailure(stage,r){
  let data={};try{data=await r.json();}catch{}
  // PayPal error identifiers only, never descriptions, credentials, or response bodies.
  const codes=[data?.error,data?.name,...(Array.isArray(data?.details)?data.details.slice(0,3).map(x=>x.issue):[])].filter(v=>typeof v==="string"&&/^[a-zA-Z][a-zA-Z0-9_]{0,60}$/.test(v)).map(v=>v.toUpperCase());
  throw new PaymentApiError(stage,r.status,[...new Set(codes)]);
}
async function paypal(env,cfg,fetcher){
  const id=String(env.PAYPAL_CLIENT_ID||"").trim(),secret=String(env.PAYPAL_CLIENT_SECRET||"").trim();
  if(!/^[\x21-\x7e]+$/.test(id)||!/^[\x21-\x7e]+$/.test(secret)||id.includes(":"))throw new PaymentApiError("OAuth credential format",0,["INVALID_CREDENTIAL_FORMAT"]);
  let auth;
  try{auth=await fetcher(cfg.api+"/v1/oauth2/token",{method:"POST",headers:{Authorization:"Basic "+btoa(id+":"+secret),"Content-Type":"application/x-www-form-urlencoded",Accept:"application/json"},body:"grant_type=client_credentials",redirect:"manual"});}
  catch(e){throw new PaymentApiError("OAuth network request",0,[e?.name==="TypeError"?"NETWORK_TYPE_ERROR":e?.name==="AbortError"?"REQUEST_ABORTED":"NETWORK_ERROR"]);}
  
  if(!auth.ok)await apiFailure("OAuth authentication",auth);
  let authData;try{authData=await auth.json();}catch{throw new PaymentApiError("OAuth response parsing",auth.status,["INVALID_JSON"]);}
  const {access_token}=authData;if(!access_token)throw new PaymentApiError("OAuth authentication",200,["NO_ACCESS_TOKEN"]);
  return async(path,{method="GET",body,idempotency}={})=>{
    const headers={Authorization:"Bearer "+access_token,"Content-Type":"application/json",Prefer:"return=representation"};
    if(idempotency)headers["PayPal-Request-Id"]=idempotency;
    const stage=path.endsWith("/capture")?"Capture payment":path==="/v2/checkout/orders"?"Create order":path.startsWith("/v2/payments/captures/")?"Check capture":"Read order";
    let r;
    try{r=await fetcher(cfg.api+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),redirect:"manual"});}
    catch(e){throw new PaymentApiError(stage+" network request",0,[e?.name==="TypeError"?"NETWORK_TYPE_ERROR":e?.name==="AbortError"?"REQUEST_ABORTED":"NETWORK_ERROR"]);}
    if(!r.ok)await apiFailure(stage,r);
    try{return await r.json();}catch{throw new PaymentApiError(stage+" response parsing",r.status,["INVALID_JSON"]);}
  };
}
async function owned(req,env,id){
  const token=session(req);if(!orderPattern.test(id)||!tokenPattern.test(token))return null;
  return env.DB.prepare("SELECT * FROM orders WHERE order_id = ? AND session_hash = ?").bind(id,await digest(token)).first();
}
function form(action,id,label){return `<form method="post" action="${action}"><input type="hidden" name="order_id" value="${escape(id)}"><button>${escape(label)}</button></form>`;}
function paidPage(row,p,cfg){
  return page("Payment confirmed",`<p>${escape(p.name)} · ${cfg.mode==="sandbox"?"Sandbox test only — no real charge":"Your purchase is ready."}</p><p>Order reference: <code>${escape(row.order_id)}</code></p><a class="button" href="/download/${escape(row.order_id)}">Download ${escape(cfg.mode==="sandbox"?"test file":p.name)}</a><p><small>This browser session can re-verify the purchase and renew download access. The current download window lasts 15 minutes. Contact Wolfpack Studios with your order reference if you lose access.</small></p>`);
}
function review(row,auto=false){
  const nonce=opaque();
  return page("Confirm your payment",`<p>Verifying your PayPal payment before the download unlocks.</p><p>Order: <code>${escape(row.order_id)}</code></p>${form("/verify",row.order_id,"Verify payment and unlock download")}${auto?`<script nonce="${nonce}">document.querySelector('form').requestSubmit()</script>`:""}`,200,auto?{"Content-Security-Policy":security["Content-Security-Policy"]+"; script-src 'nonce-"+nonce+"'"}:{});
}
export function makeWorker(fetcher=(...args)=>fetch(...args)){
 return {async fetch(req,env){
  const cfg=config(env),url=new URL(req.url);
  let stage="request validation";
  try{
   if(url.pathname==="/health"&&req.method==="GET"){
     const result={service:"wolfpack-storefront",mode:cfg.mode||"unconfigured",checkoutEnabled:cfg.enabled,build:"sandbox-diagnostics-0.1.4"};
     // Boolean-only diagnostics for sandbox deployment; never reveal credential values.
     if(cfg.mode==="sandbox"){
       let validOrigin=false;try{const u=new URL(cfg.origin);validOrigin=u.protocol==="https:"&&u.origin===cfg.origin;}catch{}
       let sampleAvailable=false;try{sampleAvailable=!!(await env.FILES?.head("sandbox/sample.zip"));}catch{}
       result.checks={checkoutFlag:env.CHECKOUT_ENABLED==="true",originConfigured:validOrigin,originMatchesRequest:cfg.origin===url.origin,clientIdPresent:!!env.PAYPAL_CLIENT_ID,clientSecretPresent:!!env.PAYPAL_CLIENT_SECRET,merchantConfigured:!!cfg.expectedPayee,databaseBound:!!env.DB,storageBound:!!env.FILES,sampleAvailable};
     }
     return Response.json(result,{headers:security});
   }
   if(!cfg.configured||url.origin!==cfg.origin)return fail(503,"Store configuration is not ready.");
   if(req.method==="POST"){
     const origin=req.headers.get("Origin");
     // Some browser navigation forms suppress Origin. Fetch Metadata is browser-controlled:
     // only an explicitly same-origin request may use this fallback, never cross-site.
     const sameOrigin=origin===cfg.origin||((origin===null||origin==="null")&&req.headers.get("Sec-Fetch-Site")==="same-origin"&&req.headers.get("Sec-Fetch-Mode")==="navigate");
     if(!sameOrigin)return fail(403,"Invalid request origin.");
   }
   if(url.pathname.startsWith("/buy/")&&req.method==="GET"){
     const sku=url.pathname.slice(5),p=product(sku);if(!p)return fail(404,"Unknown product.");
     if(!cfg.enabled||!(await env.FILES.head(fileKey(p,cfg))))return fail(503,"Purchases are not open yet.");
     return page(p.name,`<p>USD $${p.amount} · Digital download for Windows x64</p><p>${cfg.mode==="sandbox"?"TEST MODE: no real money is charged.":"One-time purchase. Download after payment is verified."}</p><form method="post" action="/start"><input type="hidden" name="sku" value="${sku}"><button>Continue to PayPal</button></form>`);
   }
   if(url.pathname==="/start"&&req.method==="POST"){
     if(!cfg.enabled)return fail(503,"Purchases are not open yet.");
     const sku=String((await req.formData()).get("sku")||""),p=product(sku);
     if(!p)return fail(404,"Unknown product.");
     if(!(await env.FILES.head(fileKey(p,cfg))))return fail(503,"Download is not available; no payment was taken.");
     const token=tokenPattern.test(session(req))?session(req):opaque(),invoice="WPS-"+crypto.randomUUID();
     stage="PayPal authentication and order creation";
     const api=await paypal(env,cfg,fetcher);
     const order=await api("/v2/checkout/orders",{method:"POST",idempotency:invoice,body:{
       intent:"CAPTURE",purchase_units:[{reference_id:sku,invoice_id:invoice,description:p.name,
         payee:cfg.expectedPayee,amount:{currency_code:p.currency,value:p.amount}}],
       payment_source:{paypal:{experience_context:{brand_name:"Wolfpack Studios",shipping_preference:"NO_SHIPPING",user_action:"PAY_NOW",return_url:cfg.origin+"/return",cancel_url:cfg.origin+"/cancel"}}}
     }});
     stage="PayPal approval link validation";
     const link=approvalLink(order,cfg);if(!orderPattern.test(order.id)||!link)throw new Error("Invalid approval link");
     stage="database order recording";
     await env.DB.prepare("INSERT INTO orders (order_id, session_hash, sku, invoice_id, state, created_at) VALUES (?, ?, ?, ?, 'created', ?)").bind(order.id,await digest(token),sku,invoice,Date.now()).run();
     return new Response(null,{status:303,headers:{...security,Location:link,"Set-Cookie":cookie(token)}});
   }
   if(url.pathname==="/orders"&&req.method==="GET"){
     const token=session(req);if(!tokenPattern.test(token))return fail(403,"No purchase session found.");
     const {results}=await env.DB.prepare("SELECT order_id, sku, state FROM orders WHERE session_hash=? ORDER BY created_at DESC LIMIT 20").bind(await digest(token)).all();
     return page("Your orders",results.length?results.map(r=>`<p>${escape(product(r.sku)?.name||r.sku)} · ${escape(r.order_id)} · ${escape(r.state)}</p>${form("/verify",r.order_id,"Check order and renew download")}`).join(""):"<p>No orders found in this browser session.</p>");
   }
   if(url.pathname==="/cancel"&&req.method==="GET")return page("Checkout cancelled","<p>No download has been unlocked. You may return to the store.</p>");
   if(url.pathname==="/return"&&req.method==="GET"){
     const row=await owned(req,env,url.searchParams.get("token")||"");
     if(!row)return fail(403,"This order is not linked to the current browser session.");
     return review(row,true);
   }
   if(url.pathname==="/verify"&&req.method==="POST"){
     const id=String((await req.formData()).get("order_id")||""),row=await owned(req,env,id);
     if(!row)return fail(403,"This order is not linked to the current browser session.");
     const p=product(row.sku);if(!p)return fail(404,"Product unavailable.");
     const api=await paypal(env,cfg,fetcher),path="/v2/checkout/orders/"+id;
     let order=await api(path);
     if(!validateOrder(order,row,p,cfg.expectedPayee))return fail(409,"Order details did not match. No download was authorized.");
     if(order.status==="APPROVED"){
       if(!cfg.enabled||!(await env.FILES.head(fileKey(p,cfg))))return fail(503,"Checkout is paused or the download is missing. Payment was not captured by this request.");
       try{await api(path+"/capture",{method:"POST",idempotency:"capture-"+id,body:{}});}catch{/* reconcile after an ambiguous capture result */}
       order=await api(path);
       if(!validateOrder(order,row,p,cfg.expectedPayee))return fail(409,"Order details did not match.");
     }
     const capture=completedCapture(order,p);
     if(!capture)return page("Payment not confirmed",`<p>Payment is not completed. No download was authorized. If PayPal is still processing, check again.</p>${form("/verify",id,"Check payment status")}`,202);
     if(row.capture_id&&row.capture_id!==capture.id)return fail(409,"Capture ID mismatch.");
     await env.DB.prepare("UPDATE orders SET state='paid', capture_id=?, paid_at=COALESCE(paid_at,?), download_until=? WHERE order_id=? AND (capture_id IS NULL OR capture_id=?)").bind(capture.id,Date.now(),Date.now()+15*60*1000,id,capture.id).run();
     return paidPage(row,p,cfg);
   }
   if(url.pathname.startsWith("/download/")&&req.method==="GET"){
     const row=await owned(req,env,url.pathname.slice(10));
     if(!row||row.state!=="paid"||!orderPattern.test(row.capture_id||""))return fail(403,"A verified purchase is required.");
     if(row.download_until<Date.now())return review(row);
     const p=product(row.sku),api=await paypal(env,cfg,fetcher);
     if(!p)return fail(404,"Product unavailable.");
     const c=await api("/v2/payments/captures/"+row.capture_id);
     if(c.id!==row.capture_id||c.status!=="COMPLETED"||!priceMatches(c.amount,p))return fail(403,"Payment is no longer eligible for download.");
     const file=await env.FILES.get(fileKey(p,cfg));if(!file)return fail(503,"Download temporarily unavailable. Keep your order reference.");
     return new Response(file.body,{headers:{...security,"Content-Type":"application/zip","Content-Disposition":`attachment; filename="${filename(p,cfg)}"`,"Content-Length":String(file.size)}});
   }
   return fail(404,"Page not found.");
  }catch(e){
   console.error("Store request failed",e?.name||"Error",e instanceof PaymentApiError?e.stage:stage,e instanceof PaymentApiError?e.status:"",e instanceof PaymentApiError?e.codes.join(","):"");
   const message="Checkout could not be verified. If payment was made, keep your PayPal receipt and try again from the same browser. No duplicate payment is required.";
   if(cfg.mode==="sandbox"){
      const diagnostic=e instanceof PaymentApiError?`${e.stage}: HTTP ${e.status}${e.codes.length?" — "+e.codes.join(", "):""}`:stage;
      return fail(503,message+" Sandbox diagnostic: "+diagnostic+".");
   }
   return fail(503,message);
  }
 }};
}
export default makeWorker();
