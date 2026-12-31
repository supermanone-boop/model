// ==UserScript==
// @name         GeoFS Extra Vehicles Add-on Loader
// @version      5.3.4
// @description  GeoFS Extra Vehicles Add-on Loader
// @match        https://geo-fs.com/geofs.php*
// @match        https://*.geo-fs.com/geofs.php*
// @grant        none
// ==/UserScript==

(function(){
"use strict";
const GLOBAL_KEY="__GeoFSExtraVehiclesLoader534";
if(window[GLOBAL_KEY])return;
const state=window[GLOBAL_KEY]={registered:false,loading:false,gearHook:false,syncPostHook:false,syncUserHook:false,syncUpdateHook:false,observer:null,registerTimer:null,recordTimer:null};
const AIRCRAFT_LIST=[
["Boeing RC-135U Combat Sent","https://raw.githubusercontent.com/OC135/test8/refs/heads/main/rc135uaircraft.json","9101"],
["Boeing RC-135W Rivet Joint","https://raw.githubusercontent.com/OC135/test8/refs/heads/main/rc135waircraft.json","9102"],
["Boeing E-3G Sentry","https://raw.githubusercontent.com/OC135/test8/refs/heads/main/e3gaircraft.json","9103"],
["Boeing E-8C Joint-STARS","https://raw.githubusercontent.com/OC135/test8/refs/heads/main/e8caircraft.json","9104"],
["Boeing KC-135E Stratotanker","https://raw.githubusercontent.com/OC135/test8/refs/heads/main/kc135eaircraft.json","9105"],
["Boeing KC-46A Pegasus","https://raw.githubusercontent.com/OC135/test8/refs/heads/main/kc46aircraft.json","9106"],
["Boeing KC-767","https://raw.githubusercontent.com/OC135/test8/refs/heads/main/kc767aircraft.json","9107"],
["Kawasaki C-1","https://raw.githubusercontent.com/OC135/test8/refs/heads/main/c1aircraft.json","9108"],
["NAMC YS-11A","https://raw.githubusercontent.com/OC135/test8/refs/heads/main/ys11aaircraft.json","9109"],
["Fuji UH-1J","https://raw.githubusercontent.com/OC135/test8/refs/heads/main/uh1jaircraft.json","9123"],
["HMV","https://raw.githubusercontent.com/OC135/test8/refs/heads/main/hmvaircraft.json","9117","","","Ground Vehicles"],
["HMV Cargo Bed","https://raw.githubusercontent.com/OC135/test8/refs/heads/main/hmvcvaircraft.json","9118","","","Ground Vehicles"],
["HMV Open Top","https://raw.githubusercontent.com/OC135/test8/refs/heads/main/hmvotaircraft.json","9119","","","Ground Vehicles"],
["3 1/2t Track","https://raw.githubusercontent.com/OC135/test8/refs/heads/main/312ttrackaircraft.json","9120","","","Ground Vehicles"],
["Heavy Wheeled Recovery Vehicle","https://raw.githubusercontent.com/OC135/test8/refs/heads/main/recoveryntaircraft.json","9124","","","Ground Vehicles"],
["N700S 16両 のぞみ","https://raw.githubusercontent.com/supermanone-boop/model/refs/heads/main/N700S_Nozomi_aircraft.json","9301","","","Ground Vehicles"],
["N700S 16両 ひかり","https://raw.githubusercontent.com/supermanone-boop/model/refs/heads/main/N700S_Hikari_aircraft.json","9302","","","Ground Vehicles"],
["N700S 16両 こだま","https://raw.githubusercontent.com/supermanone-boop/model/refs/heads/main/N700S_Kodama_aircraft.json","9303","","","Ground Vehicles"]
];
const EXTRAS_WAIT_MS=30000;
const DEFAULT_CATEGORY="Aircraft";
const ADDON_ICON="https://raw.githubusercontent.com/af267/GeoFS-Extra-Vehicles/refs/heads/main/addon.png";
const log=(...a)=>console.log("[GeoFS AddOn Loader]",...a);
const notify=m=>{try{window.ui?.notification?.show(m)}catch(e){log(m)}};
const baseOf=u=>u.slice(0,u.lastIndexOf("/")+1);
const absUrl=(u,b)=>/^(https?:|data:|blob:)/i.test(u)?u:new URL(u,b).href;
async function modelExists(url){
try{
const r=await fetch(url,{method:"HEAD",cache:"no-store"});
if(r.ok)return true;
if(r.status===404||r.status===410)return false;
return null;
}catch(e){return null}
}
async function fetchDefinition(url){
const r=await fetch(url,{cache:"no-store"});
if(!r.ok)throw new Error("aircraft.json取得失敗: "+r.status+" "+url);
let d;
try{d=JSON.parse(await r.text())}catch(e){throw new Error("JSON解析失敗: "+e.message)}
if(!Array.isArray(d))d=[d];
if(!d.length||!d[0]||typeof d[0]!=="object"||!Array.isArray(d[0].parts))throw new Error("機体定義の形式が不正です");
return d;
}
async function sanitizeModels(def,base){
const ac=def[0],removed=new Set(),cache=new Map(),kept=[];
for(const p of ac.parts||[]){
if(p.parent&&removed.has(p.parent)){if(p.name)removed.add(p.name);continue}
if(typeof p.model==="string"&&p.model){
if(p.model.startsWith(base))p.model=p.model.slice(base.length);
if(!/^(https?:|data:|blob:)/i.test(p.model)&&p.type!=="root"){
const url=absUrl(p.model,base);
let exists;
if(cache.has(url))exists=cache.get(url);
else{exists=await modelExists(url);cache.set(url,exists)}
if(exists===false){
log("存在しないモデル参照を除外:",p.model,p.name||"");
delete p.model;
if(p.name)removed.add(p.name);
}
}
}
kept.push(p);
}
ac.parts=kept;
}
function getMultiplayerUrls(def,base,mpModel,mpLowModel){
let main=mpModel?absUrl(mpModel,base):"";
if(!main){
const root=def[0].parts.find(p=>p.name==="root"||p.type==="root");
if(root?.model)main=absUrl(root.model,base);
}
if(!main)return null;
return[main,mpLowModel?absUrl(mpLowModel,base):main];
}
function collectGearNodes(def){
const nodes=new Set();
for(const p of def[0].parts||[]){
if(!p.node||/door/i.test(p.node)||/door/i.test(p.name||""))continue;
if((p.animations||[]).some(a=>(Array.isArray(a.value)?a.value:[a.value]).includes("gearPosition")))nodes.add(p.node);
}
if(!nodes.size&&(def[0].parts||[]).some(p=>p.node==="gear"))nodes.add("gear");
return Array.from(nodes);
}
const mpRecords=Object.create(null);
function putRecord(id){
const rec=mpRecords[id];
if(!rec||!window.geofs)return;
if(!geofs.aircraftList)geofs.aircraftList={};
const old=geofs.aircraftList[id];
if(old&&!old.__addon){
if(!rec.__warned){rec.__warned=true;log("機体ID重複:",id,old.name||"")}
return;
}
geofs.aircraftList[id]=rec;
}
function collectSync(def){
const ac=def[0],conf=ac.multiplayerSync;
if(!conf||!Array.isArray(conf.values)||!conf.values.length)return null;
if(!conf.values.every(v=>typeof v==="string"))return null;
const values=conf.values.slice();
const index=new Map();
values.forEach((v,i)=>{if(!index.has(v))index.set(v,i)});
const root=(ac.parts||[]).find(p=>p.name==="root"||p.type==="root")||{};
const parts=[];
for(const p of ac.parts||[]){
if(!p.node||!Array.isArray(p.animations))continue;
const anims=p.animations.filter(a=>index.has(a.value)&&/^(rotate|translate|show)$/.test(a.type));
if(!anims.length)continue;
parts.push({node:p.node,anims,indices:anims.map(a=>index.get(a.value))});
}
if(!parts.length)return null;
return{values,wrap:values.map(v=>(conf.wrap||[]).includes(v)),zup:!!(root.forceZup||(root.gltf2model&&root.gltf2model.forceZup)),parts};
}
async function registerForMultiplayer(name,url,id,mpModel,mpLowModel){
try{
const existing=geofs.aircraftList?.[id];
if(existing&&!existing.__addon){log("マルチプレイID重複:",id,name);return}
const def=await fetchDefinition(url);
const base=baseOf(url);
const urls=getMultiplayerUrls(def,base,mpModel,mpLowModel);
if(!urls){log("マルチ用モデルURLなし:",name);return}
mpRecords[id]={id,name,path:"",multiplayerFiles:urls.join(","),isPremium:false,community:false,gearNodes:collectGearNodes(def),sync:collectSync(def),__addon:true};
putRecord(id);
}catch(e){log("マルチ用登録失敗:",name,e)}
}
function installGearHook(){
if(state.gearHook||!window.multiplayer?.User?.prototype||typeof multiplayer.User.prototype.update!=="function")return;
state.gearHook=true;
const original=multiplayer.User.prototype.update;
multiplayer.User.prototype.update=function(){
const result=original.apply(this,arguments);
try{applyGear(this)}catch(e){if(!this.__addonGearError){this.__addonGearError=true;log("ギア同期エラー:",e)}}
return result;
};
}
function applyGear(u){
const rec=mpRecords[u.aircraft];
if(!rec||!rec.gearNodes?.length||!u.model||!u.lastUpdate?.st)return;
const down=!!u.lastUpdate.st.gr;
if(u.__addonGearModel===u.model&&u.__addonGearDown===down)return;
let applied=false;
for(const n of rec.gearNodes){
if(typeof u.model.getNode==="function"&&!u.model.getNode(n))continue;
if(typeof u.model.setNodeVisibilityByName==="function"){u.model.setNodeVisibilityByName(n,down);applied=true}
}
if(applied){u.__addonGearModel=u.model;u.__addonGearDown=down}
}
const SYNC_DELAY_MS=900;
const SYNC_APPLY_INTERVAL_MS=100;
const SYNC_WHEEL_INTERVAL_MS=250;
function ownSyncValues(){
const inst=geofs.aircraft?.instance;
const conf=inst?.definition?.multiplayerSync;
const source=geofs.animation?.values;
if(!conf||!Array.isArray(conf.values)||!source)return null;
return conf.values.map(n=>{
const v=Number(source[n]);
return Number.isFinite(v)?Number(v.toFixed(Math.abs(v)<2?3:1)):0;
});
}
function pushSyncSample(u,e){
const sync=mpRecords[u.aircraft]?.sync;
const a=e?.st?.axv;
const time=Number(e?.ti);
if(!sync||!Array.isArray(a)||a.length!==sync.values.length||!Number.isFinite(time))return;
if(!a.every(v=>typeof v==="number"&&Number.isFinite(v)&&Math.abs(v)<1e6))return;
let b=u.__addonSync;
if(!b||b.id!==u.aircraft)b=u.__addonSync={id:u.aircraft,s:[],at:0,clk:null,now:0,model:null,lastApply:0,partState:new Map()};
const last=b.s[b.s.length-1];
if(last&&time<=last.t){
if(last.t-time<10000)return;
b.s.length=0;b.clk=null;
}
const v=a.slice(),l=b.s[b.s.length-1],l2=b.s[b.s.length-2];
if(l){
for(let i=0;i<v.length;i++){
if(!sync.wrap[i])continue;
const dt=l.t-l2?.t;
const predicted=l2&&dt>0?(l.v[i]-l2.v[i])/dt*Math.min(time-l.t,4000):0;
const delta=v[i]-l.v[i];
v[i]=l.v[i]+delta+360*Math.round((predicted-delta)/360);
}
}
b.s.push({t:time,v});
if(b.s.length>6)b.s.shift();
b.at=Date.now();
}
function syncValuesNow(b,sync){
const s=b.s,n=s.length,last=s[n-1];
if(!n)return null;
if(n===1)return s[0].v;
const now=Date.now();
const dt=Math.max(0,Math.min(now-(b.now||now),500));
b.now=now;
const target=last.t+(now-b.at)-SYNC_DELAY_MS;
if(b.clk===null||Math.abs(target-b.clk)>3000)b.clk=target;
else{b.clk+=dt;b.clk+=(target-b.clk)*Math.min(1,dt/1500)}
const t=b.clk;
if(t<=s[0].t)return s[0].v;
if(t>=last.t){
const prev=s[n-2],span=last.t-prev.t;
if(span<=0)return last.v;
const k=Math.min(t-last.t,1500)/span;
return last.v.map((v,i)=>sync.wrap[i]?v+(v-prev.v[i])*k:v);
}
let i=n-2;
while(i>0&&s[i].t>t)i--;
const span=s[i+1].t-s[i].t;
if(span<=0)return s[i+1].v;
const k=(t-s[i].t)/span;
return s[i].v.map((v,j)=>v+(s[i+1].v[j]-v)*k);
}
function applySync(u){
const sync=mpRecords[u.aircraft]?.sync,b=u.__addonSync,m=u.model;
if(!sync||!b||b.id!==u.aircraft||!b.s.length||!m||typeof m.getNode!=="function")return;
const now=Date.now();
if(b.model!==m){b.model=m;b.partState=new Map();b.nodes=new Map();b.lastApply=0;b.lastWheelApply=0}
if(now-b.lastApply<SYNC_APPLY_INTERVAL_MS)return;
b.lastApply=now;
const applyWheelNodes=now-(b.lastWheelApply||0)>=SYNC_WHEEL_INTERVAL_MS;
let wheelNodesApplied=false;
const values=syncValuesNow(b,sync);
if(!values)return;
const matrix=typeof M33!=="undefined"?M33:null;
const setNode=geofs.api?.setNodeRotationTranslationScale;
if(!matrix||typeof matrix.identity!=="function"||typeof setNode!=="function"){
if(!b.warned){b.warned=true;log("マルチプレイ変形同期APIを利用できません")}
return;
}
for(let pi=0;pi<sync.parts.length;pi++){
const p=sync.parts[pi];
const wheelOnly=p.anims.length>0&&p.anims.every(a=>a.value==="maxAngularVRatio");
if(wheelOnly&&!applyWheelNodes)continue;
let node=b.nodes.get(p.node);
if(!node){node=m.getNode(p.node);if(node)b.nodes.set(p.node,node)}
if(!node)continue;
let R=matrix.identity(),P=[0,0,0],moved=false,valid=true;
const signature=[];
for(let j=0;j<p.anims.length;j++){
const a=p.anims[j],idx=p.indices[j];
let v=values[idx];
if(!Number.isFinite(v)){valid=false;break}
if(a.gt!==undefined)v=v>a.gt?1:0;
if(a.lt!==undefined)v=v<a.lt?1:0;
v=v*(a.ratio??1)+(a.offset??0);
if(a.fmin!==undefined&&v<a.fmin)v=a.fmin;
if(a.fmax!==undefined&&v>a.fmax)v=a.fmax;
signature.push(v);
if(a.type==="show"){node.show=v>0;continue}
moved=true;
if(a.type==="rotate"){
const key=(a.frame==="parent"?"rotationParentFrame":"rotation")+a.axis;
const fn=matrix[key];
if(typeof fn!=="function"){valid=false;break}
R=fn(R,v*Math.PI/180);
}else{
const axis=Array.isArray(a.axis)?a.axis:[a.axis==="X"?1:0,a.axis==="Y"?1:0,a.axis==="Z"?1:0];
P=[P[0]+axis[0]*v,P[1]+axis[1]*v,P[2]+axis[2]*v];
}
}
if(!valid)continue;
const old=b.partState.get(p.node);
if(old&&old.length===signature.length&&signature.every((v,i)=>Math.abs(v-old[i])<0.0005))continue;
try{
if(moved)setNode.call(geofs.api,node,R,P,[1,1,1],sync.zup);
if(wheelOnly&&moved)wheelNodesApplied=true;
b.partState.set(p.node,signature);
}catch(e){
if(!b.errorLogged){b.errorLogged=true;log("ノード同期エラー:",p.node,e)}
}
}
if(wheelNodesApplied)b.lastWheelApply=now;
}
function installSyncHooks(){
const mp=window.multiplayer;
if(!mp)return;
if(!state.syncPostHook&&geofs.ajax&&typeof geofs.ajax.post==="function"){
const original=geofs.ajax.post;
geofs.ajax.post=function(url,data){
try{
if(typeof url==="string"&&url.includes("/update")&&data?.st&&data.co){
const values=ownSyncValues();
if(values)data.st.axv=values;
}
}catch(e){}
return original.apply(this,arguments);
};
state.syncPostHook=true;
}
if(!state.syncUserHook&&mp.User?.prototype&&typeof mp.User.prototype.update==="function"){
const original=mp.User.prototype.update;
mp.User.prototype.update=function(e,fromMap){
const result=original.apply(this,arguments);
try{if(!fromMap)pushSyncSample(this,e)}catch(x){if(!this.__addonSyncError){this.__addonSyncError=true;log("同期受信エラー:",x)}}
return result;
};
state.syncUserHook=true;
}
if(!state.syncUpdateHook&&typeof mp.update==="function"){
const original=mp.update;
mp.update=function(){
const result=original.apply(this,arguments);
const users=mp.visibleUsers;
if(users)for(const key in users){const user=users[key];try{applySync(user)}catch(e){if(user&&!user.__addonApplyError){user.__addonApplyError=true;log("同期描画エラー:",e)}}}
return result;
};
state.syncUpdateHook=true;
}
}
function registerAll(){
const list=AIRCRAFT_LIST.slice();
let index=0;
const worker=async()=>{
while(index<list.length){
const item=list[index++];
await registerForMultiplayer(...item.slice(0,5));
}
};
return Promise.all([worker(),worker(),worker(),worker()]);
}
async function loadAircraft(name,url,id,mpModel,mpLowModel){
if(state.loading)return;
const existing=geofs.aircraftList?.[id];
if(existing&&!existing.__addon){notify(name+": 機体ID "+id+" が既存機体と重複しています");return}
const inst=geofs.aircraft?.instance;
if(!inst){notify("GeoFSの機体機能がまだ準備できていません");return}
if(String(inst.id)===String(id)){notify(name+" はすでに読み込み済みです");return}
state.loading=true;
try{
notify("Loading "+name+"...");
const def=await fetchDefinition(url);
const base=baseOf(url);
await sanitizeModels(def,base);
const urls=getMultiplayerUrls(def,base,mpModel,mpLowModel)||[];
if(!urls.length||!urls[0])throw new Error("root GLBのURLが定義されていません");
const rootModelStatus=await modelExists(urls[0]);
if(rootModelStatus===false)throw new Error("root GLBが見つかりません (404/410): "+urls[0]);
if(rootModelStatus===null)log("root GLBの事前確認は未確定のため続行します:",urls[0]);
const coordinates=inst.getCurrentCoordinates();
if(coordinates===undefined||coordinates===null)throw new Error("現在位置を取得できません");
const safeCoordinates=Array.isArray(coordinates)?coordinates.slice():coordinates&&typeof coordinates==="object"?{...coordinates}:coordinates;
const record={
id:String(id),
name,
fullPath:base,
isPremium:false,
isCommunity:false,
definition:btoa(unescape(encodeURIComponent(JSON.stringify(def)))),
multiplayerFiles:urls
};
const parsed=inst.parseRecord(JSON.stringify(record));
if(!parsed)throw new Error("定義の解析に失敗しました");
inst.unloadAircraft();
inst.id=String(id);
inst.fullPath=base;
inst.aircraftRecord=record;
inst.init(parsed,safeCoordinates);
log("loaded:",name,"(ID "+id+")");
notify(name+" を読み込みました");
}catch(e){
console.error("[GeoFS AddOn Loader] load error",e);
notify(name+": 読み込みエラー "+(e?.message||e));
}finally{
state.loading=false;
}
}
function createEntry(name,url,id,mpModel,mpLowModel){
const li=document.createElement("li");
li.setAttribute("data-addon-entry","1");
li.setAttribute("data-addon-name",name);
li.setAttribute("data-addon-json",url);
li.setAttribute("data-addon-id",id);
if(mpModel)li.setAttribute("data-addon-mp",mpModel);
if(mpLowModel)li.setAttribute("data-addon-mplow",mpLowModel);
const span=document.createElement("span");
span.appendChild(document.createTextNode(name));
const icon=document.createElement("img");
icon.src=ADDON_ICON;
icon.alt="";
icon.style.cssText="width:20px;height:20px;margin-left:8px";
span.appendChild(icon);
li.appendChild(span);
return li;
}
function categoryTitle(li){
return li.firstChild?.nodeType===3?li.firstChild.textContent.trim():"";
}
const normTitle=s=>(s||"").toLowerCase().replace(/\s+/g,"");
function findSublist(panel,title){
const cats=Array.from(panel.querySelectorAll(":scope > li.geofs-list-collapsible-item"));
const about=cats.find(li=>categoryTitle(li)==="About");
const real=cats.filter(li=>!li.hasAttribute("data-addon-category"));
const t=normTitle(title);
const cat=real.find(li=>normTitle(categoryTitle(li))===t)||real.find(li=>{
const c=normTitle(categoryTitle(li));
return c&&(c.includes(t)||t.includes(c));
});
if(cat)return cat.querySelector("ul.geofs-collapsible");
if(!about)return null;
let own=cats.find(li=>li.getAttribute("data-addon-category")===title);
if(!own){
own=document.createElement("li");
own.className="geofs-list-collapsible-item";
own.setAttribute("data-addon-category",title);
own.appendChild(document.createTextNode(title===DEFAULT_CATEGORY?"Add-on Aircraft":title));
const sub=document.createElement("ul");
sub.className="geofs-collapsible";
own.appendChild(sub);
panel.insertBefore(own,about);
}
return own.querySelector("ul.geofs-collapsible");
}
function ensureEntriesInExtras(){
const panel=document.querySelector(".geofs-extras-list");
if(!panel)return false;
const cats=Array.from(panel.querySelectorAll(":scope > li.geofs-list-collapsible-item"));
if(!cats.some(li=>categoryTitle(li)===DEFAULT_CATEGORY||categoryTitle(li)==="About"))return false;
for(const[name,url,id,mpModel,mpLowModel,category]of AIRCRAFT_LIST){
const present=Array.from(panel.querySelectorAll("[data-addon-entry]")).some(e=>e.getAttribute("data-addon-json")===url);
if(present)continue;
const sublist=findSublist(panel,category||DEFAULT_CATEGORY);
if(!sublist)continue;
const entry=createEntry(name,url,id,mpModel,mpLowModel);
const before=Array.from(sublist.children).find(c=>c.tagName==="LI"&&c.textContent.localeCompare(name,undefined,{sensitivity:"base"})>0);
sublist.insertBefore(entry,before||null);
}
return true;
}
function watchExtrasPanel(){
const panel=document.querySelector(".geofs-extras-list");
if(!panel||state.observer)return false;
ensureEntriesInExtras();
state.observer=new MutationObserver(()=>ensureEntriesInExtras());
state.observer.observe(panel,{childList:true,subtree:true});
return true;
}
document.addEventListener("click",e=>{
const t=e.target?.closest?.("[data-addon-entry]");
if(!t)return;
e.preventDefault();
e.stopPropagation();
loadAircraft(
t.getAttribute("data-addon-name"),
t.getAttribute("data-addon-json"),
t.getAttribute("data-addon-id"),
t.getAttribute("data-addon-mp")||"",
t.getAttribute("data-addon-mplow")||""
);
},true);
function setupStandaloneUI(){
const aircraftButton=document.querySelector('button[data-toggle-panel=".geofs-aircraft-list"]');
const aircraftPanel=document.querySelector(".geofs-aircraft-list");
if(!aircraftButton||!aircraftPanel||document.getElementById("addon-loader-button"))return false;
const btn=aircraftButton.cloneNode(true);
btn.textContent="Add-on";
btn.id="addon-loader-button";
btn.setAttribute("data-toggle-panel",".geofs-addon-loader-list");
aircraftButton.parentNode.insertBefore(btn,aircraftButton);
const panel=document.createElement("ul");
panel.className="geofs-list geofs-addon-loader-list geofs-toggle-panel";
const header=document.createElement("div");
header.style.paddingLeft="20px";
const h4=document.createElement("h4");
h4.style.margin="0 0 8px";
h4.textContent="Add-on Aircraft";
header.appendChild(h4);
panel.appendChild(header);
const category=document.createElement("li");
category.className="geofs-list-collapsible-item";
category.appendChild(document.createTextNode("Aircraft"));
const sub=document.createElement("ul");
sub.className="geofs-collapsible";
category.appendChild(sub);
panel.appendChild(category);
for(const[name,url,id,mpModel,mpLowModel]of AIRCRAFT_LIST)sub.appendChild(createEntry(name,url,id,mpModel,mpLowModel));
aircraftPanel.parentNode.insertBefore(panel,aircraftPanel.nextSibling);
return true;
}
let readySince=0;
let extrasReady=false;
let standaloneReady=false;
const startup=setInterval(()=>{
if(!(window.geofs&&geofs.aircraft?.instance&&window.$))return;
if(!readySince)readySince=Date.now();
installGearHook();
installSyncHooks();
if(!state.registered){
state.registered=true;
registerAll().catch(e=>log("機体登録エラー:",e));
state.recordTimer=setInterval(()=>{for(const id of Object.keys(mpRecords))putRecord(id)},5000);
}
if(!extrasReady)extrasReady=watchExtrasPanel();
if(!extrasReady&&!standaloneReady&&Date.now()-readySince>=EXTRAS_WAIT_MS)standaloneReady=setupStandaloneUI();
if((extrasReady||standaloneReady)&&state.gearHook&&state.syncPostHook&&state.syncUserHook&&state.syncUpdateHook)clearInterval(startup);
},750);
})();
