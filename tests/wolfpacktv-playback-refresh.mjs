import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
const code=fs.readFileSync(new URL(process.env.WPTV_TEST_PLAYER || '../assets/player.js',import.meta.url),'utf8');
class Element {
  constructor(tag){this.tagName=tag;this.children=[];this.isConnected=true;this.events={};this.replacements=0;this.seeks=0;this._time=0;this.classList={add(){},remove(){}};}
  insertAdjacentElement(){} setAttribute(){} append(...items){this.children.push(...items);}
  replaceChildren(...items){for(const e of this.children)e.isConnected=false;this.children=items;this.replacements++;}
  addEventListener(n,fn){this.events[n]=fn;}
  querySelector(tag){return this.children.find(e=>e.tagName===tag)||null;}
  set currentTime(t){this._time=t;this.seeks++;} get currentTime(){return this._time;}
  play(){return Promise.resolve();}
}
const base=1_800_000_000_000;
const archive=(title,start,end,id=title)=>({source:'archive',title,id,url:'https://archive.org/download/synthetic/'+id+'.mp4',startMs:base+start,endMs:base+end,contentEndMs:base+end});
const youtube=(title,start,end,id='abcdefghijk')=>({source:'youtube',title,id,startMs:base+start,endMs:base+end,contentEndMs:base+end});
const flush=()=>new Promise(resolve=>setImmediate(resolve));
async function harness(initial){
 let time=1000,slots=initial,fail=false,rev=0,clockSkew=0;const ids=new Map(),intervals=new Map(),ys={create:0,destroy:0,seek:0,retry:0,latest:null},timeouts=new Map();const node=id=>{if(!ids.has(id))ids.set(id,new Element(id));return ids.get(id);};node('channel').value='50';
 const document={getElementById:node,createElement:t=>new Element(t),createTextNode:t=>t,querySelectorAll:()=>[],addEventListener(){},head:new Element('head')};
 class Player{constructor(el,{events}){ys.create++;ys.latest=this;this.el=el;this.events=events;queueMicrotask(()=>events.onReady({target:this}));}unMute(){}seekTo(){ys.seek++}playVideo(){}loadVideoById(){ys.retry++;}destroy(){ys.destroy++;}}
 const context={document,window:{YT:{Player}},location:{origin:'https://example.test',search:''},localStorage:{getItem:()=>null,setItem(){}},performance:{now:()=>time},URLSearchParams,AbortSignal,setInterval:(fn,n)=>intervals.set(n,fn),setTimeout:(fn,n)=>{timeouts.set(n,fn);return n;},clearTimeout:n=>timeouts.delete(n),fetch:async url=>{if(url.endsWith('/stations'))return {ok:true,json:async()=>({schema:1,stations:[{number:50,id:'test50',display:'50',name:'Test'},{number:141,id:'test141',display:'141',name:'Cinema'}]})};if(fail)throw Error('synthetic outage');const number=Number(url.match(/schedule\/(\d+)/)[1]);return {ok:true,json:async()=>({schema:1,channel:number,channelId:'test'+number,revision:String(++rev),serverNowMs:base+time-1000+clockSkew,slots})};}};
 vm.runInNewContext(code,context);await flush();await flush();
 return {node,ys,runTimeout(n){const fn=timeouts.get(n);timeouts.delete(n);fn?.();},get current(){return node('player').children[0]},set slots(v){slots=v},set fail(v){fail=v},set skew(v){clockSkew=v},async refresh(){await node('refresh').onclick();await flush();},async tune(n){node('channel').value=String(n);await node('load').onclick();await flush();},advance(ms){time+=ms;intervals.get(1000)();},guideCount:()=>node('guideItems').replacements};
}
const a=archive('Double Dare',-20000,180000,'dd'),b=archive('Next show',180000,360000,'next');
const h=await harness([a,b]);const video=h.current;assert.equal(video.tagName,'iframe');assert.equal(video.src,'https://archive.org/embed/synthetic/dd.mp4?autoplay=true&start=20');const initialURL=video.src;
const guide=h.guideCount();h.advance(1000);assert.equal(h.guideCount(),guide,'no per-second guide rebuild');
await h.refresh();assert.equal(h.current,video);assert.equal(video.src,initialURL);
h.slots=[{...a,startMs:a.startMs-10000,title:'Double Dare revised'},b];await h.refresh();assert.equal(h.current,video);
h.slots=[archive('Gap repair replacement',-5000,180000,'repair'),b];await h.refresh();assert.equal(h.current,video);assert.equal(h.node('onAir').textContent,'Double Dare');
h.slots=[];await h.refresh();assert.equal(h.current,video);
h.fail=true;h.advance(100000);await h.refresh();assert.equal(h.current,video);assert.equal(video.src,initialURL);
h.fail=false;h.slots=[a,b];await h.refresh();await h.tune(50);assert.equal(h.current,video,'same channel guide click does not retune');
h.advance(79000);assert.notEqual(h.current,video,'true boundary switches to next item');
assert.match(h.current.src,/\/embed\/synthetic\/next\.mp4\?/);
console.log('PASS archive refresh, edited start, gap repair, missing listing, outage, same-channel click, actual boundary');
const movie=archive('TMNT 2',-600000,3600000,'movie'),next=archive('Next movie',3600000,7200000,'movie2');
const m=await harness([movie,next]);const moviePlayer=m.current;const movieURL=moviePlayer.src;
for(let i=0;i<10;i++){m.advance(30000);m.slots=[{...movie,startMs:movie.startMs-i*1000},next];await m.refresh();assert.equal(m.current,moviePlayer);}
assert.equal(moviePlayer.src,movieURL);const extended={...movie,endMs:base+3700000,contentEndMs:base+3700000};m.slots=[extended,{...next,startMs:extended.endMs}];m.advance(3299000);await m.refresh();m.advance(1000);assert.equal(m.current,moviePlayer,'extension retains current buffer');
m.advance(100000);await m.refresh();assert.match(m.current.src,/\/embed\/synthetic\/movie2\.mp4\?/);
await m.tune(141);assert.notEqual(m.current,moviePlayer);console.log('PASS long movie repeated refresh, extension, next movie and explicit channel change');
const y=await harness([youtube('YouTube show',-1000,120000),youtube('Next',120000,240000,'12345678901')]);const iframe=y.current;assert.equal(y.ys.create,1);assert.equal(y.ys.seek,1);
await y.refresh();y.slots=[{...youtube('Updated',-10000,120000)},youtube('Next',120000,240000,'12345678901')];await y.refresh();assert.equal(y.current,iframe);assert.equal(y.ys.destroy,0);assert.equal(y.ys.seek,1);
y.advance(120000);await y.refresh();assert.equal(y.ys.create,2);assert.equal(y.ys.destroy,1);console.log('PASS YouTube session and boundary');
const repeat=await harness([archive('Repeat',-1000,60000,'same'),archive('Repeat',60000,120000,'same')]);const first=repeat.current;repeat.advance(60000);assert.notEqual(repeat.current,first);console.log('PASS adjacent repeat of same media starts a new session');
const stale=await harness([a,b]);const old=stale.current;stale.fail=true;stale.advance(190000);await stale.refresh();assert.equal(stale.current,old);stale.fail=false;await stale.refresh();assert.match(stale.current.src,/\/embed\/synthetic\/next\.mp4\?/);console.log('PASS stale boundary waits safely for a fresh schedule');
const missing=await harness([a,b]);const retained=missing.current;missing.slots=[];missing.advance(180000);await missing.refresh();assert.equal(missing.current,retained);missing.slots=[b];await missing.refresh();assert.match(missing.current.src,/\/embed\/synthetic\/next\.mp4\?/);console.log('PASS missing current slot at boundary waits for a valid listing');

const multi=await harness([{...archive("Part II",-42000,120000),url:"https://archive.org/download/multi/Season%201/Part%202.mp4"}]);assert.equal(multi.current.src,"https://archive.org/embed/multi/Season%201/Part%202.mp4?autoplay=true&start=42");await multi.refresh();assert.match(multi.current.src,/Part%202/);console.log("PASS exact multipart filename and initial scheduled offset");
const unsafe=await harness([{...a,url:"https://archive.org/download/multi/%2e%2e/other.mp4"}]);assert.notEqual(unsafe.current.tagName,"iframe");console.log("PASS unsafe Archive path rejected");
const blocked=await harness([youtube("Blocked",-1000,120000),youtube("Next",120000,240000,"12345678901")]);const blockedPlayer=blocked.ys.latest;blockedPlayer.events.onError({data:150,target:blockedPlayer});assert.equal(blocked.ys.destroy,1);assert.equal(blocked.node("play").disabled,true);await blocked.refresh();await blocked.tune(50);assert.equal(blocked.ys.create,1,"no blocked embed retry loop");assert.equal(blocked.node("external").hidden,false);blocked.advance(120000);await blocked.refresh();assert.equal(blocked.ys.create,2);console.log("PASS YouTube 150 friendly fallback without changing schedule");
const transient=await harness([youtube("Transient",-1000,120000)]);const tp=transient.ys.latest;tp.events.onError({data:-1,target:tp});transient.runTimeout(1500);assert.equal(transient.ys.retry,1);tp.events.onError({data:-1,target:tp});transient.runTimeout(1500);assert.equal(transient.ys.retry,1);assert.equal(transient.ys.create,1);console.log("PASS YouTube -1 bounded retry on existing player");
