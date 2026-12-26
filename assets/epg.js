"use strict";
(()=>{
const API="https://wolfpacktv.wolfpacktv.workers.dev", $=id=>document.getElementById(id);
const HALF=1800000,HOUR=3600000,PIXELS=150,MAX_HOURS=48,MIN_HOURS=6;
const timeFmt=new Intl.DateTimeFormat("en-US",{timeZone:"America/Chicago",hour:"numeric",minute:"2-digit"});
const dateFmt=new Intl.DateTimeFormat("en-US",{timeZone:"America/Chicago",month:"short",day:"numeric",weekday:"short"});
const grid=$("epg-grid"), header=$("epg-header"), rows=$("epg-rows"), panel=$("epg-scroll");
const browse=$("epg-browse"), layoutButton=$("epg-layout"), groups=new Map();
let layout="browse",browseObserver;
try{if(localStorage.getItem("wptvGuideLayout")==="grid")layout="grid";}catch{}
function guideNote(){return roster.length+" channels · "+(layout==="browse"?"Browse categories; select a channel to watch live.":"Scroll horizontally to browse published listings; choose any program to tune that channel live.");}
function setLayout(next,save=true){
  layout=next;panel.hidden=next!=="grid";browse.hidden=next!=="browse";
  layoutButton.textContent=next==="browse"?"Traditional guide":"Browse guide";
  layoutButton.setAttribute("aria-pressed",String(next==="browse"));
  $("epg-message").textContent=guideNote();
  if(save)try{localStorage.setItem("wptvGuideLayout",next);}catch{}
  for(const st of states.values()){st.visible=false;if(st.row.getBoundingClientRect().height>0&&layout==="grid"&&isVisible(st.row,panel)){st.visible=true;request(st);}if(layout==="browse"&&isVisible(st.card,browse)){st.visible=true;request(st);}}
  if(!observer)for(const st of states.values()){st.visible=true;request(st);}
  if(next==="grid"){updateHeader();for(const st of states.values())render(st);showNow();}
}
function isVisible(node,root){const a=node.getBoundingClientRect(),b=root.getBoundingClientRect();return a.height>0&&a.bottom>b.top&&a.top<b.bottom&&a.right>b.left&&a.left<b.right;}
function displayNumber(s){const n=Number(s.display??s.number);return Number.isFinite(n)?n:Number(s.number);}
function category(s){return String(s.category||"Other channels").trim()||"Other channels";}
function createCard(st){
  const s=st.station,c=category(s);
  if(!groups.has(c)){const section=el("section","browse-category"),heading=el("h3","",c),strip=el("div","browse-strip");section.append(heading,strip);browse.append(section);groups.set(c,strip);}
  const card=el("button","browse-card");card.type="button";card.onclick=()=>tune(s);
  const art=el("span","browse-art"),badge=el("span","browse-channel-tag","CH "+(s.display??s.number));art.append(badge,el("span","browse-channel-fallback",s.name||"Channel "+s.number));
  const l=logoURL(s);if(l){const img=el("img");img.src=l;img.alt="";img.loading="lazy";img.referrerPolicy="no-referrer";img.onerror=()=>img.remove();art.append(img);}
  const meta=el("span","browse-meta"),name=el("strong","browse-name",s.name||"Channel "+s.number),live=el("span","browse-live","LIVE NOW"),title=el("span","browse-title"),timing=el("small","browse-time"),up=el("span","browse-up");
  meta.append(name,live,title,timing,up);card.append(art,meta);groups.get(c).append(card);
  Object.assign(st,{card,live,title,timing,up});browseObserver?.observe(card);renderCard(st);
  card.addEventListener("keydown",e=>{
    if(!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key))return;
    const strip=card.parentElement,items=[...strip.children],i=items.indexOf(card);
    let target=e.key==="ArrowLeft"?items[i-1]:e.key==="ArrowRight"?items[i+1]:null;
    if(e.key==="ArrowUp"||e.key==="ArrowDown"){const sec=strip.parentElement,other=e.key==="ArrowUp"?sec.previousElementSibling:sec.nextElementSibling;if(other){const arr=[...other.querySelectorAll(".browse-card")];target=arr[Math.min(i,arr.length-1)];}}
    if(target){e.preventDefault();target.focus({preventScroll:true});target.scrollIntoView({block:"nearest",inline:"nearest"});}
  });
}
function renderCard(st){
  if(!st.card)return;
  const t=clock(),slots=st.slots||[],current=slots.find(x=>x.startMs<=t&&t<x.endMs),next=slots.find(x=>x.startMs>t),seasonal=st.station.seasonalOffAir===true;
  const offair=seasonal||current?.source==="offair";
  const title=seasonal?(st.station.seasonalMessage||current?.title||"Off Air"):current?(current.title||"Untitled listing"):st.error?"Listings unavailable":st.slots?"No published listing":"Loading listings…";
  const live=offair?"OFF AIR":current?.premiere?"NEW UPLOAD · PREMIERE":current?"LIVE NOW":"SCHEDULE";
  const timing=current?fmt(current.startMs)+" – "+fmt(current.endMs)+" CT":"";
  const up=next&&!seasonal?"UP NEXT · "+fmt(next.startMs)+" · "+(next.title||"Untitled listing"):seasonal?"Seasonal channel":st.slots?"No upcoming listing":"";
  const signature=JSON.stringify([title,live,timing,up]);if(signature===st.cardSignature)return;st.cardSignature=signature;
  st.live.textContent=live;st.title.textContent=title;st.timing.textContent=timing;st.up.textContent=up;st.card.title=title+(up?" · "+up:"");
  st.card.setAttribute("aria-label","CH "+(st.station.display??st.station.number)+" "+st.station.name+" · "+live+" · "+title+(up?" · "+up:""));
}
let start=Math.floor(Date.now()/HALF)*HALF,end=start+MIN_HOURS*HOUR,anchor=null,anchorAt=0,roster=[],states=new Map(),queue=[],active=0,observer;
const clock=()=>anchor===null?Date.now():anchor+performance.now()-anchorAt;
const pct=t=>((t-start)/HALF)*PIXELS;
const fmt=t=>timeFmt.format(new Date(t));
const el=(tag,cls,label)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(label!==undefined)e.textContent=label;return e;};
async function get(path){const r=await fetch(API+path,{cache:"no-store",credentials:"omit",signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error("HTTP "+r.status);return r.json();}
function validate(j,s){if(j.schema!==1||j.channel!==s.number||j.channelId!==s.id||j.privateTest||!j.revision||!Number.isFinite(j.serverNowMs)||!Array.isArray(j.slots))throw Error("Schedule unavailable");let prior=-Infinity;for(const x of j.slots){if(!Number.isFinite(x.startMs)||!Number.isFinite(x.endMs)||!Number.isFinite(x.contentEndMs)||x.startMs<prior||x.endMs<=x.startMs||x.contentEndMs<=x.startMs||x.contentEndMs>x.endMs)throw Error("Invalid schedule");prior=x.endMs;}return j.slots;}
function logoURL(s){if(String(s.name||"").trim().toLowerCase()==="wolfpack kids")return new URL("../assets/station-logos/wolfpack-kids.svg",document.baseURI).href;const value=s.logoUrl||s.logoURL||s.logo||s.iconUrl||s.imageUrl;if(typeof value!=="string")return null;try{const u=new URL(value,API);return u.protocol==="https:"?u.href:null;}catch{return null;}}
function tune(s){$("channel").value=String(s.number);$("load").click();updateSelection();}
function updateSelection(){const n=Number($("channel").value);for(const state of states.values()){const selected=state.station.number===n;state.row.classList.toggle("selected",selected);state.stationButton.setAttribute("aria-current",selected?"true":"false");if(state.card){state.card.classList.toggle("selected",selected);state.card.setAttribute("aria-current",selected?"true":"false");}}}
function updateHeader(){grid.style.setProperty("--timeline-width",pct(end)+"px");const t=el("div","epg-axis");for(let n=start;n<end;n+=HALF){const d=el("div","epg-time");d.style.left=pct(n)+"px";d.append(el("strong","",fmt(n)),el("small","",dateFmt.format(new Date(n))));t.append(d);}const nowLine=el("div","epg-now-head","NOW");nowLine.style.left=pct(clock())+"px";t.append(nowLine);header.replaceChildren(el("div","epg-channel epg-label","CHANNEL · CENTRAL TIME"),t);}
function range(){let newest=start+MIN_HOURS*HOUR;for(const st of states.values()){for(const x of st.slots||[])newest=Math.max(newest,x.endMs);}return Math.min(start+MAX_HOURS*HOUR,Math.ceil(newest/HALF)*HALF);}
function cell(state,x){const a=Math.max(x.startMs,start),b=Math.min(x.endMs,end);if(b<=a)return null;const button=el("button","epg-program");button.type="button";button.style.left=pct(a)+"px";button.style.width=Math.max(1,pct(b)-pct(a))+"px";const label=(x.premiere===true?"NEW UPLOAD · PREMIERE · ":"")+(x.title||"Untitled listing");button.append(el("strong","",label),el("small","",fmt(x.startMs)+" – "+fmt(x.endMs)));button.title=label+" · "+dateFmt.format(new Date(x.startMs))+" · "+fmt(x.startMs)+" – "+fmt(x.endMs)+" CT · "+Math.round((x.contentEndMs-x.startMs)/60000)+" min · Tune channel "+state.station.number+" live";button.setAttribute("aria-label",button.title);button.dataset.start=String(x.startMs);button.dataset.end=String(x.endMs);button.onclick=()=>tune(state.station);return button;}
function render(st){renderCard(st);if(layout==="browse")return;const track=st.track;track.replaceChildren();let count=0;if(st.slots){for(const x of st.slots){const c=cell(st,x);if(c){track.append(c);count++;}}}if(!count){const message=el("div","epg-empty",st.error?"Schedule unavailable · "+st.error:st.slots?"No published listings in this period":"Loading listings…");track.append(message);}const marker=el("div","epg-now");marker.style.left=pct(clock())+"px";track.append(marker);}
function refreshRange(){const next=range();if(next!==end){end=next;updateHeader();for(const st of states.values())render(st);}}
function tick(){const t=clock();$("epg-clock").textContent=fmt(t)+" CT · "+dateFmt.format(new Date(t));for(const line of grid.querySelectorAll(".epg-now,.epg-now-head")){line.style.left=pct(t)+"px";line.hidden=t<start||t>=end;}for(const p of grid.querySelectorAll(".epg-program"))p.classList.toggle("on-now",Number(p.dataset.start)<=t&&t<Number(p.dataset.end));for(const st of states.values())renderCard(st);updateSelection();}
function showNow(){if(layout==="browse"){const st=states.get(Number($("channel").value));if(st?.card)st.card.scrollIntoView({block:"nearest",inline:"nearest"});else browse.scrollTop=0;}else panel.scrollLeft=Math.max(0,pct(clock())-35);}
function request(st,force=false){if(st.pending||(!force&&st.updated&&Date.now()-st.updated<300000))return;st.pending=true;queue.push(st);pump();}
function pump(){while(active<3&&queue.length){const st=queue.shift();active++;(async()=>{try{const a=performance.now();let j;try{j=await get("/schedule/"+st.station.number+"?hours=48");}catch(e){if(!/HTTP (400|422)/.test(e.message))throw e;j=await get("/schedule/"+st.station.number+"?hours=6");}const validated=validate(j,st.station);if(anchor===null){anchor=j.serverNowMs+(performance.now()-a)/2;anchorAt=performance.now();start=Math.floor(clock()/HALF)*HALF;end=start+MIN_HOURS*HOUR;updateHeader();}st.slots=validated;st.error="";}catch(e){st.slots=null;st.error=e.message;}finally{st.pending=false;st.updated=Date.now();active--;render(st);refreshRange();tick();pump();}})();}}
function addRow(s){const row=el("div","epg-row"),stationButton=el("button","epg-channel");stationButton.type="button";stationButton.onclick=()=>tune(s);stationButton.title="Tune "+s.name+" live";const badge=el("span","epg-logo",String(s.display||s.number));const l=logoURL(s);if(l){const img=el("img");img.alt="";img.loading="lazy";img.referrerPolicy="no-referrer";img.src=l;img.onerror=()=>img.remove();badge.prepend(img);}const info=el("span","epg-station");info.append(el("strong","",s.name||"Channel "+s.number),el("small","","CH "+(s.display||s.number)));stationButton.append(badge,info);const track=el("div","epg-track");row.append(stationButton,track);rows.append(row);const st={station:s,row,stationButton,track,slots:null,error:"",pending:false,updated:0,visible:false};states.set(s.number,st);render(st);observer?.observe(row);createCard(st);}
async function init(){try{const j=await get("/stations");if(j.schema!==1||!Array.isArray(j.stations))throw Error("Station roster unavailable");roster=j.stations.filter(s=>s.active!==false).sort((a,b)=>displayNumber(a)-displayNumber(b)||a.number-b.number);$("epg-message").textContent=guideNote();if("IntersectionObserver" in window){observer=new IntersectionObserver(entries=>{for(const entry of entries){const st=[...states.values()].find(s=>s.row===entry.target);if(st){if(layout==="grid"){st.visible=entry.isIntersecting;if(st.visible)request(st);}}}},{root:panel,rootMargin:"180px 0px"});browseObserver=new IntersectionObserver(entries=>{for(const entry of entries){const st=[...states.values()].find(s=>s.card===entry.target);if(st&&layout==="browse"){st.visible=entry.isIntersecting;if(st.visible)request(st);}}},{root:browse,rootMargin:"160px 0px"});}for(const s of roster)addRow(s);if(!observer)for(const st of states.values()){st.visible=true;request(st);}setLayout(layout,false);updateSelection();if(layout==="grid")showNow();}catch(e){$("epg-message").textContent="Unable to load the shared station roster: "+e.message;}}
layoutButton.onclick=()=>setLayout(layout==="browse"?"grid":"browse");panel.hidden=layout!=="grid";browse.hidden=layout!=="browse";layoutButton.textContent=layout==="browse"?"Traditional guide":"Browse guide";layoutButton.setAttribute("aria-pressed",String(layout==="browse"));$("epg-now").onclick=showNow;$("epg-refresh").onclick=()=>{if(!states.size)init();else for(const st of states.values())if(st.visible||st.updated)request(st,true);};$("epg-toggle").onclick=()=>{const compact=grid.closest("main").classList.toggle("guide-expanded");$("epg-toggle").textContent=compact?"Full player":"Compact player";$("epg-toggle").setAttribute("aria-pressed",String(compact));};
$("channel").addEventListener("change",updateSelection);updateHeader();tick();setInterval(tick,1000);setInterval(()=>{if(!document.hidden)for(const st of states.values())if(st.visible)request(st);},300000);init();
})();