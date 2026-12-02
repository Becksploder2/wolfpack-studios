"use strict";
(() => {
  const API = "https://wolfpacktv.wolfpacktv.workers.dev";
  const $ = id => document.getElementById(id);
  const els = {channel:$("channel"),load:$("load"),refresh:$("refresh"),clock:$("clock"),player:$("player"),onAir:$("onAir"),status:$("status"),play:$("play"),external:$("external"),guide:$("guideItems"),station:$("stationName")};
  let active = null;
  let serverNow = 0;
  let requestSeq = 0;

  function channelNumber() {
    const number = Number(els.channel.value);
    return Number.isInteger(number) && number >= 1 && number <= 9999 ? number : null;
  }
  function toMs(value) {
    if (typeof value === "number" && Number.isFinite(value)) return value < 100000000000 ? value * 1000 : value;
    if (typeof value === "string" && /^\d+$/.test(value)) return toMs(Number(value));
    if (typeof value === "string") return Date.parse(value);
    return NaN;
  }
  function windowOf(slot) {
    return {
      start:toMs(slot.startMs ?? slot.start ?? slot.startsAt),
      end:toMs(slot.endMs ?? slot.end ?? slot.endsAt)
    };
  }
  function titleOf(slot) {
    return String(slot.title || slot.programTitle || slot.name || slot.episodeTitle || "Untitled program");
  }
  function videoIdOf(slot) {
    for(const entry of [slot.youtubeId,slot.videoId,slot.id,slot.youtubeVideoId]) {
      if(typeof entry === "string" && /^[a-zA-Z0-9_-]{11}$/.test(entry)) return entry;
      if(typeof entry === "string") {
        const match = entry.match(/(?:v=|youtu\.be\/|embed\/)([a-zA-Z0-9_-]{11})/);
        if(match) return match[1];
      }
    }
    return null;
  }
  function clock(ms) {
    if(!Number.isFinite(ms)) return "Time unavailable";
    return new Intl.DateTimeFormat(undefined,{hour:"numeric",minute:"2-digit"}).format(new Date(ms));
  }
  function setStatus(message, isError=false) {
    els.status.textContent = message;
    els.status.style.borderLeftColor = isError ? "#e33" : "#e64051";
  }
  function setEmpty(message) {
    els.player.classList.add("empty");
    els.player.replaceChildren();
    const div=document.createElement("div");
    div.className="placeholder";
    div.textContent=message;
    els.player.append(div);
  }
  function setWatchable(slot) {
    active = slot || null;
    const id = slot ? videoIdOf(slot) : null;
    els.play.disabled=!id;
    els.external.hidden=!id;
    if (id) els.external.href="https://www.youtube.com/watch?v="+encodeURIComponent(id);
    else els.external.removeAttribute("href");
  }
  function playNow() {
    if(!active) return;
    const id=videoIdOf(active);
    if(!id) return;
    const {start,end}=windowOf(active);
    const now=serverNow || Date.now();
    const elapsed=Number.isFinite(start) ? Math.max(0,Math.floor((now-start)/1000)) : 0;
    const url=new URL("https://www.youtube-nocookie.com/embed/"+encodeURIComponent(id));
    url.searchParams.set("autoplay","1");
    url.searchParams.set("controls","1");
    url.searchParams.set("playsinline","1");
    url.searchParams.set("rel","0");
    if(elapsed>0 && (!Number.isFinite(end)||now<end)) url.searchParams.set("start",String(elapsed));
    const iframe=document.createElement("iframe");
    iframe.title="WolfpackTV: "+titleOf(active);
    iframe.src=url.toString();
    iframe.allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; web-share";
    iframe.allowFullscreen=true;
    iframe.referrerPolicy="strict-origin-when-cross-origin";
    els.player.classList.remove("empty");
    els.player.replaceChildren(iframe);
    setStatus("Player loaded. If playback is blocked by the video owner or TV browser, use Open on YouTube.");
  }
  function showGuide(slots,now) {
    els.guide.replaceChildren();
    if (!slots.length) {
      const p=document.createElement("p");p.className="help";p.textContent="No programs were returned for this channel and time window.";els.guide.append(p);return;
    }
    for(const slot of slots.slice(0,25)) {
      const {start,end}=windowOf(slot);
      const isCurrent=Number.isFinite(start)&&Number.isFinite(end)&&start<=now&&end>now;
      const row=document.createElement("div");row.className="guide-item";
      const name=document.createElement("strong");name.textContent=(isCurrent?"● ON NOW · ":"")+titleOf(slot);
      if(isCurrent)name.style.color="#ff5660";
      const time=document.createElement("small");time.textContent=clock(start)+" – "+clock(end);
      row.append(name,time);els.guide.append(row);
    }
  }
  async function tune() {
    const channel=channelNumber();
    if(channel===null){setStatus("Enter a valid channel number (1–9999).",true);return;}
    const seq=++requestSeq;
    els.station.textContent="Channel "+channel;
    els.onAir.textContent="Loading channel "+channel+"…";
    els.guide.replaceChildren();
    setWatchable(null);
    setEmpty("Loading the live schedule…");
    setStatus("Contacting the WolfpackTV schedule service…");
    const url=new URL(API+"/schedule/"+encodeURIComponent(channel));
    url.searchParams.set("fromMs",String(Date.now()));
    url.searchParams.set("hours","8");
    try{
      const response=await fetch(url.toString(),{headers:{"Accept":"application/json"},cache:"no-store"});
      const raw=await response.text();
      if(seq!==requestSeq)return;
      if(!response.ok)throw new Error("Schedule service returned HTTP "+response.status+". "+raw.slice(0,150));
      let data;
      try{data=JSON.parse(raw);}catch{throw new Error("Schedule endpoint did not return JSON.");}
      const slots=(Array.isArray(data)?data:Array.isArray(data.slots)?data.slots:Array.isArray(data.schedule)?data.schedule:[])
        .filter(s=>s&&typeof s==="object")
        .sort((a,b)=>windowOf(a).start-windowOf(b).start);
      const candidate=toMs(data.serverNowMs??data.serverTimeMs??Date.now());
      serverNow=Number.isFinite(candidate)?candidate:Date.now();
      els.clock.textContent="Guide clock: "+clock(serverNow);
      showGuide(slots,serverNow);
      const playing=slots.find(slot=>{const t=windowOf(slot);return Number.isFinite(t.start)&&Number.isFinite(t.end)&&t.start<=serverNow&&serverNow<t.end;});
      if(playing){
        els.onAir.textContent=titleOf(playing);
        setWatchable(playing);
        setEmpty("Now showing: "+titleOf(playing)+". Press Play current program to begin.");
        const id=videoIdOf(playing);
        setStatus(id ? "Live program found. Press Play current program." : "Live program found, but the schedule does not contain a recognized YouTube video ID.",!id);
      }else{
        els.onAir.textContent="No current program on channel "+channel;
        setEmpty("No program is currently scheduled.");
        setStatus("The schedule request succeeded, but no active slot was found. Try another channel or refresh.");
      }
      const currentUrl=new URL(location.href);currentUrl.searchParams.set("channel",String(channel));history.replaceState(null,"",currentUrl.toString());
    }catch(err){
      if(seq!==requestSeq)return;
      els.onAir.textContent="Channel "+channel+" unavailable";
      setEmpty("Unable to load the current schedule.");
      setStatus("Could not read channel "+channel+": "+err.message+". The Worker might be unavailable or blocking this browser request.",true);
    }
  }
  els.load.addEventListener("click",tune);
  els.refresh.addEventListener("click",tune);
  els.play.addEventListener("click",playNow);
  els.channel.addEventListener("keydown",e=>{if(e.key==="Enter")tune();});
  document.querySelectorAll("[data-channel]").forEach(button=>button.addEventListener("click",()=>{els.channel.value=button.dataset.channel;tune();}));
  const initial=new URLSearchParams(location.search).get("channel");
  if(initial && /^\d{1,4}$/.test(initial))els.channel.value=initial;
  tune();
  setInterval(tune,120000);
})();