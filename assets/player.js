"use strict";
(()=>{
const API="https://wolfpacktv.wolfpacktv.workers.dev", $=id=>document.getElementById(id);
let roster=[],station=null,slots=[],anchor=0,stamp=0,seq=0,loading=false,enabled=true,key="",revision="",yt=null,ytReady=false,mediaSeq=0,watchdog=null,apiPromise=null,activeSlot=null,activeUntil=0,guideKey="";
const playbackNote=document.createElement("p");playbackNote.className="help";playbackNote.setAttribute("role","status");$("status").insertAdjacentElement("afterend",playbackNote);
const playbackStatus=t=>playbackNote.textContent=t;
const languages=[["en","English"],["es","Spanish"],["fr","French"],["de","German"],["fi","Finnish"],["sv","Swedish"],["ja","Japanese"],["pt","Portuguese"],["it","Italian"]];
function preference(key,fallback,allowed){try{const v=localStorage.getItem(key);return allowed.includes(v)?v:fallback;}catch{return fallback;}}
const codes=languages.map(x=>x[0]);
let subtitleLanguage=preference("wptvSubtitleLanguage",preference("wptvEnglishCaptions","0",["0","1"])==="1"?"en":"off",["off",...codes]);
let audioLanguage=preference("wptvAudioLanguage","original",["original",...codes]);
const language=document.createElement("div");
function selector(label,choices,value,change){const l=document.createElement("label"),sel=document.createElement("select");l.append(document.createTextNode(label+" "));for(const [code,name] of choices){const o=document.createElement("option");o.value=code;o.textContent=name;sel.append(o);}sel.value=value;sel.onchange=()=>change(sel.value);l.append(sel);language.append(l);return sel;}
function save(k,v){try{localStorage.setItem(k,v);}catch{}}
selector("Subtitle preference",[["off","Off"],...languages],subtitleLanguage,v=>{subtitleLanguage=v;save("wptvSubtitleLanguage",v);if(activeSlot?.source==="youtube"){key="";resetMedia();tick();}});
selector("Audio preference",[["original","Original"],...languages],audioLanguage,v=>{audioLanguage=v;save("wptvAudioLanguage",v);updateAudioHelp();});
const audioHelp=document.createElement("p");audioHelp.className="help";
function updateAudioHelp(){audioHelp.textContent="Preferred audio: "+(audioLanguage==="original"?"Original":languages.find(x=>x[0]===audioLanguage)[1])+". Select available audio tracks and translated captions in the provider's player settings. Audio preference is saved only; automatic audio switching and AI dubbing are not available. Subtitle preferences apply to supported YouTube captions.";}
updateAudioHelp();language.append(audioHelp);playbackNote.insertAdjacentElement("afterend",language);

const now=()=>anchor+performance.now()-stamp;
const clock=t=>new Date(t).toLocaleTimeString("en-US",{timeZone:"America/Chicago",hour:"numeric",minute:"2-digit"});
const status=t=>$("status").textContent=t;
function resetMedia(){activeSlot=null;activeUntil=0;mediaSeq++;clearTimeout(watchdog);watchdog=null;ytReady=false;if(yt){try{yt.destroy();}catch{}yt=null;}$("play").textContent="▶ Play current program";playbackStatus("");}
function empty(t){$("player").classList.add("empty");const d=document.createElement("div");d.className="placeholder";d.textContent=t;$("player").replaceChildren(d);}
async function get(path){const r=await fetch(API+path,{cache:"no-store",credentials:"omit",signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error("Worker HTTP "+r.status);return r.json();}
function media(x,t){if(!x||t>=x.contentEndMs)return null;if(x.source==="youtube"&&/^[\w-]{11}$/.test(x.id))return {type:"youtube",url:"https://www.youtube.com/embed/"+x.id+"?autoplay=1&mute=0&controls=1&playsinline=1&enablejsapi=1&origin="+encodeURIComponent(location.origin)+(subtitleLanguage!=="off"?"&cc_load_policy=1&cc_lang_pref="+encodeURIComponent(subtitleLanguage):"")+"&start="+Math.max(0,Math.floor((t-x.startMs)/1000))};if(x.source==="archive"&&typeof x.url==="string"&&x.url.startsWith("https://archive.org/download/"))return {type:"archive",url:x.url};return null;}
function youtubeAPI(){
if(window.YT?.Player)return Promise.resolve(window.YT);
if(apiPromise)return apiPromise;
apiPromise=new Promise((resolve,reject)=>{
const script=document.createElement("script");script.src="https://www.youtube.com/iframe_api";script.referrerPolicy="strict-origin-when-cross-origin";
const timeout=setTimeout(()=>reject(Error("YouTube API did not respond")),12000);
window.onYouTubeIframeAPIReady=()=>{clearTimeout(timeout);resolve(window.YT);};
script.onerror=()=>{clearTimeout(timeout);reject(Error("YouTube API unavailable"));};document.head.append(script);
}).catch(e=>{apiPromise=null;throw e;});
return apiPromise;
}
function attachYouTube(el,x,joinedAt,joinedPosition){
const generation=mediaSeq;const active=()=>generation===mediaSeq&&el.isConnected;
playbackStatus("Connecting to YouTube…");
watchdog=setTimeout(()=>{if(active())playbackStatus("Playback has not started. Use the video controls, retry Play, or Open on YouTube if embedding is unavailable.");},15000);
youtubeAPI().then(YT=>{
if(!active())return;
yt=new YT.Player(el,{events:{
onReady:e=>{if(!active())return;ytReady=true;$("play").textContent="▶ Play / unmute";playbackStatus("Player ready. Starting with sound.");try{e.target.unMute();e.target.seekTo(joinedPosition+(performance.now()-joinedAt)/1000,true);e.target.playVideo();}catch{playbackStatus("Press Play / unmute or use the video controls.");}},
onStateChange:e=>{if(!active())return;if(e.data===1){clearTimeout(watchdog);playbackStatus(e.target.isMuted()?"Playing muted — press Play / unmute for sound.":"Playing live program.");}else if(e.data===2){playbackStatus("Paused — press Play / unmute to resume.");}else if(e.data===3){playbackStatus("Buffering…");}else if(e.data===0){playbackStatus("Video ended; waiting for the next scheduled program.");}},
onAutoplayBlocked:()=>{if(active())playbackStatus("Your browser blocked autoplay. Press Play / unmute or the play button inside the video.");},
onError:e=>{if(!active())return;clearTimeout(watchdog);ytReady=false;$("play").textContent="▶ Retry playback";const reasons={2:"Invalid video ID",5:"HTML5 playback error",100:"Video unavailable or private",101:"Owner does not allow embedding",150:"Owner does not allow embedding",153:"YouTube could not verify the embedding site"};playbackStatus((reasons[e.data]||"YouTube playback error")+" ("+e.data+"). Try Open on YouTube if permitted.");}
}});
}).catch(()=>{if(active())playbackStatus("YouTube player controls could not initialize. Try the controls inside the video, retry Play, or Open on YouTube.");});
}
// The guide is mutable. The mounted media owns its original playback boundary.
// Schedule repairs may change a slot's metadata or start time without changing the video.
function sameOccurrence(a,b){
return a&&b&&a.source===b.source&&(a.source==="youtube"?a.id===b.id:a.url===b.url)
&&a.startMs<b.contentEndMs&&b.startMs<a.contentEndMs;
}
function currentMedia(t,fresh,listing){
if(activeSlot){
    if(!fresh||!listing||performance.now()<activeUntil)return activeSlot;
    // If the same airing was extended, keep the buffer and original media position.
    if(sameOccurrence(activeSlot,listing)&&t<listing.contentEndMs){
        activeUntil=performance.now()+Math.max(0,listing.contentEndMs-t);
        activeSlot={...activeSlot,contentEndMs:Math.max(activeSlot.contentEndMs,listing.contentEndMs)};
        return activeSlot;
    }
}
return fresh?listing:null;
}
function tick(){
if(!station)return;
const fresh=!!stamp&&performance.now()-stamp<=90000,t=stamp?now():Date.now();
const listed=slots.find(s=>s.startMs<=t&&t<s.endMs);
const x=currentMedia(t,fresh,listed);
const m=x===activeSlot&&activeSlot?media(x,Math.min(t,x.contentEndMs-1)):media(x,t);
const k=JSON.stringify([station.number,x?.startMs,x?.id,x?.url,m?.type,enabled,m?.type==="youtube"?subtitleLanguage:null]);
$("clock").textContent="Guide clock: "+clock(t)+" CT";
$("onAir").textContent=(x?.premiere===true?"NEW UPLOAD · PREMIERE · ":"")+(x?.title||(fresh?"No current listing":"Schedule unavailable"));
$("play").disabled=!m;$("external").hidden=m?.type!=="youtube";
if(m?.type==="youtube")$("external").href="https://www.youtube.com/watch?v="+x.id;
if(k!==key){
    resetMedia();key=k;
    if(!m||!enabled)empty(!fresh?"Waiting for a fresh shared schedule":m?"Press Play current program":x&&t>=x.contentEndMs?"Station break":"No playable listing");
    else{
        activeSlot={...x};activeUntil=performance.now()+Math.max(0,x.contentEndMs-t);
        const el=document.createElement(m.type==="youtube"?"iframe":"video");
        const generation=mediaSeq,active=()=>generation===mediaSeq&&el.isConnected;
        const joinedAt=performance.now(),joinedPosition=Math.max(0,(t-x.startMs)/1000);
        el.src=m.url;el.title=x.title;
        if(m.type==="youtube"){
            el.allow="autoplay; encrypted-media; fullscreen; picture-in-picture";el.allowFullscreen=true;el.referrerPolicy="strict-origin-when-cross-origin";
        }else{
            el.controls=true;el.autoplay=true;el.muted=false;el.playsInline=true;
            el.addEventListener("loadedmetadata",()=>{if(!active())return;el.currentTime=joinedPosition+(performance.now()-joinedAt)/1000;el.play().catch(()=>{if(active())playbackStatus("Browser blocked autoplay. Press Play to start with sound.");});},{once:true});
            el.addEventListener("playing",()=>{if(active())playbackStatus("Playing live program.");});
            el.addEventListener("error",()=>{if(active())playbackStatus("Archive video failed to play; try retuning.");});
        }
        $("player").classList.remove("empty");$("player").replaceChildren(el);
        if(m.type==="youtube")attachYouTube(el,x,joinedAt,joinedPosition);
    }
}
// Render metadata only on a genuine listing change, not once per second.
const visible=slots.filter(s=>s.endMs>t).slice(0,25);
const nextGuideKey=JSON.stringify([fresh,listed?.startMs,visible.map(s=>[s.startMs,s.endMs,s.title,s.premiere])]);
if(nextGuideKey!==guideKey){guideKey=nextGuideKey;
$("guideItems").replaceChildren(...visible.map(s=>{const d=document.createElement("div");d.className="guide-item";const b=document.createElement("strong"),sm=document.createElement("small");b.textContent=(s===listed?"● ON NOW · ":"")+(s.premiere===true?"NEW UPLOAD · PREMIERE · ":"")+s.title;sm.textContent=clock(s.startMs)+" – "+clock(s.endMs)+" CT";d.append(b,sm);return d;}));}
}
async function refresh(change=false){if(!station||loading&&!change)return;const ticket=++seq,s=station;loading=true;if(change){resetMedia();slots=[];stamp=0;key="";guideKey="";tick();}try{const a=performance.now(),j=await get("/schedule/"+s.number+"?hours=6"),b=performance.now();if(ticket!==seq)return;if(j.schema!==1||j.channel!==s.number||j.channelId!==s.id||j.privateTest||!j.revision||!Number.isFinite(j.serverNowMs)||!Array.isArray(j.slots))throw Error("Schedule identity mismatch");let end=-Infinity;for(const x of j.slots){if(![x.startMs,x.endMs,x.contentEndMs].every(Number.isFinite)||x.startMs<end||x.contentEndMs<=x.startMs||x.endMs<x.contentEndMs)throw Error("Invalid schedule slot");end=x.endMs;}slots=j.slots;anchor=j.serverNowMs+(b-a)/2;stamp=b;revision=j.revision;status("Shared schedule · "+revision);tick();}catch(e){if(ticket===seq)status("Guide refresh failed · "+e.message+(activeSlot?" · playback kept":""));}finally{if(ticket===seq)loading=false;}}
async function tune(){try{if(!roster.length){const j=await get("/stations");if(j.schema!==1||!Array.isArray(j.stations))throw Error("Roster schema mismatch");roster=j.stations.filter(s=>s.active!==false);}const n=Number($("channel").value),s=roster.find(s=>s.number===n);if(!s)throw Error("Channel unavailable");const changed=station?.number!==s.number;station=s;$("stationName").textContent="CH "+s.display+" — "+s.name;await refresh(changed);}catch(e){status(e.message);}}
$("load").onclick=tune;$("refresh").onclick=()=>refresh();$("play").onclick=()=>{if(ytReady&&yt){try{yt.unMute();yt.playVideo();playbackStatus("Starting playback with sound…");return;}catch{}}const video=$("player").querySelector("video");if(video){video.muted=false;video.play().catch(()=>playbackStatus('Use the video controls to start playback.'));return;}enabled=true;key="";resetMedia();tick();};$("channel").onkeydown=e=>{if(e.key==="Enter")tune();};document.querySelectorAll("[data-channel]").forEach(b=>b.onclick=()=>{$("channel").value=b.dataset.channel;tune();});const initial=new URLSearchParams(location.search).get("channel");if(initial&&/^\d{1,4}$/.test(initial))$("channel").value=initial;
setInterval(tick,1000);setInterval(()=>refresh(),30000);document.addEventListener("visibilitychange",()=>{if(!document.hidden)refresh();});tune();
})();
