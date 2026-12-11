(() => {
'use strict';

const KEY='__JETJET3_ADDON__';
const URL='https://huggingface.co/supermanone-boop/osaka/resolve/main/jetjet3.glb';
const PART='JETJET3_ADDON';
const UI_ID='jetjet3-re-category';

const CFG={
position:[0,0,-0.75],
rotation:[0,0,270],
scale:1,
gearSeconds:5,
flapSeconds:1.25,
reverseSeconds:1.15,
brightness:1.62545
};

const previous=window[KEY];
const saved=previous?{
flapsDown:previous.flapsDown,
reverseOn:previous.reverseOn
}:null;

if(previous?.model?.activeAnimations){
const oldHandles=[
...(previous.gearHandles||[]),
...Object.values(previous.animations||{}),
...Object.values(previous.controllers||{}).map(x=>x?.handle)
].filter(Boolean);

for(const h of oldHandles)
try{previous.model.activeAnimations.remove(h);}catch(_){}
}

try{previous?.stop?.();}catch(e){
console.warn('[JETJET3] previous cleanup',e);
}

const S=window[KEY]={
active:true,
ac:null,
part:null,
model:null,
base:null,
baseCollection:null,
baseVisible:true,
baseRemoved:false,
initialized:false,
missingKey:null,
gearDown:null,
baseGearDown:null,
gearPhase:{
GEAR_Center:1,
GEAR_Left:1,
GEAR_Right:1
},
gearBasePhase:null,
flapsDown:null,
reverseOn:null,
controllers:{},
timer:0,
readyTimer:0,
uiItem:null
};

const GEAR=['GEAR_Center','GEAR_Left','GEAR_Right'];

const GEAR_PHASE={
down:{
GEAR_Center:1,
GEAR_Left:1,
GEAR_Right:1
},
up:{
GEAR_Center:0,
GEAR_Left:0,
GEAR_Right:0
}
};

const FLAPS=[
'HANDLING_Flaps_L',
'HANDLING_Flaps_R'
];

const REV=[
'l_reverse_key',
'r_reverse_key'
];

const log=(...v)=>console.log('[JETJET3]',...v);
const warn=(...v)=>console.warn('[JETJET3]',...v);

const C=()=>window.controls||window.geofs?.controls;
const AC=()=>window.geofs?.aircraft?.instance;
const AV=()=>window.geofs?.animations?.values||window.geofs?.animation?.values;

const num=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))?Number(v):null;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));

function unwrap(v,d=0,seen=new Set()){
if(!v||d>6||seen.has(v))return null;
seen.add(v);

if(v.activeAnimations?.add)return v;

for(const k of ['model','_model','object3d','primitive','_primitive','3dmodel']){
let x;
try{x=v[k];}catch(_){}
const m=unwrap(x,d+1,seen);
if(m)return m;
}

return null;
}

function getModel(p){
return unwrap(p?.object3d)||
unwrap(p?.model)||
unwrap(p?.['3dmodel']);
}

function brightenModel(m){
if(!m)return;

try{
const C=window.Cesium;
if(!C)return;

const brightness=CFG.brightness;

m.color=new C.Color(
brightness,
brightness,
brightness,
1
);

if(C.ColorBlendMode?.HIGHLIGHT!==undefined){
m.colorBlendMode=C.ColorBlendMode.HIGHLIGHT;
m.colorBlendAmount=0.04;
}

}catch(e){
warn('brightness adjustment',e);
}
}

function addPart(ac){

if(!ac?.addParts)
throw Error('Aircraft.addPartsがありません');

const desc=Object.getOwnPropertyDescriptor(ac,'parts');
const original=ac.parts;

if(desc?.configurable===false||!original?.root?.object3d)
throw Error('parts/root.object3dを確認できません');

let store=original;

Object.defineProperty(ac,'parts',{
configurable:true,
enumerable:desc?.enumerable??true,
get(){return store;},
set(v){
if(v&&typeof v==='object'&&Object.keys(v).length)
store=v;
}
});

try{

ac.addParts([{
name:PART,
parent:'root',
model:URL,
position:CFG.position.slice(),
rotation:CFG.rotation.slice(),
scale:[CFG.scale,CFG.scale,CFG.scale],
animations:[]
}],'',num(ac.definition?.scale)||1,ac.definition?.orientation);

}finally{

if(desc){
if('value'in desc){
Object.defineProperty(ac,'parts',{...desc,value:store});
}else{
Object.defineProperty(ac,'parts',desc);
try{desc.set?.call(ac,store);}catch(_){}
}
}else{
delete ac.parts;
try{ac.parts=store;}catch(_){}
}

}

const p=store[PART]||ac.parts?.[PART];

if(!p?.object3d)
throw Error('追加パーツが生成されませんでした');

brightenModel(getModel(p));

return p;
}

function scenePrimitives(){
return window.geofs?.api?.viewer?.scene?.primitives||
window.geofs?.viewer?.scene?.primitives||
window.viewer?.scene?.primitives||
null;
}

function findCollection(c,target,d=0,seen=new Set()){
if(!c||d>8||seen.has(c))return null;
seen.add(c);

try{
if(c.contains?.(target))return c;
}catch(_){}

for(const x of c._primitives||[]){
if(x===target)return c;
const r=findCollection(x,target,d+1,seen);
if(r)return r;
}

return null;
}

function removeOriginal(ac){

if(S.baseRemoved)return true;

const r=ac.parts?.root;
let base=null;

for(const x of [
r?.['3dmodel'],
r?.object3d?.model,
r?.object3d,
ac.object3d?.model,
ac.object3d
]){
const m=unwrap(x);

if(m&&m!==getModel(S.part)){
base=m;
break;
}
}

if(!base)return false;

S.base=base;
S.baseVisible=base.show!==false;

const col=findCollection(scenePrimitives(),base);

if(col){

const old=col.destroyPrimitives;

try{
col.destroyPrimitives=false;
col.remove(base);
S.baseCollection=col;
S.baseRemoved=true;
}catch(e){
warn('元機体除去失敗',e);
}finally{
if(old!==undefined)col.destroyPrimitives=old;
}

}

if(!S.baseRemoved){
try{
base.show=false;
S.baseRemoved=true;
}catch(_){}
}

return S.baseRemoved;
}

function restoreOriginal(){

if(!S.base||!S.baseRemoved)return;

try{

if(S.baseCollection?.add){

const old=S.baseCollection.destroyPrimitives;

try{
S.baseCollection.destroyPrimitives=false;

if(!S.baseCollection.contains?.(S.base))
S.baseCollection.add(S.base);

}finally{
if(old!==undefined)S.baseCollection.destroyPrimitives=old;
}

}

S.base.show=S.baseVisible;

}catch(e){
warn('元機体復元失敗',e);
}

S.baseRemoved=false;
S.baseCollection=null;
}

function firstNum(...values){
for(const v of values){
const n=num(v);
if(n!==null)return n;
}
return null;
}

function readGearDown(initial=false){
const g=C()?.gear,v=AV();

let x=firstNum(
g?.positionTarget,
v?.gearTarget,
g?.target
);

if(x===null&&initial)
x=firstNum(g?.position,v?.gearPosition);

return x===null?null:x<0.5;
}

function readFlapsDown(initial=false){
const f=C()?.flaps,v=AV();

let x=firstNum(
f?.positionTarget,
v?.flapsTarget,
f?.target
);

if(x===null&&initial)
x=firstNum(f?.position,v?.flapsPosition);

return x===null?null:x>0.01;
}

function readReverse(){
const x=num(C()?.reverse);
return x===null?null:x>0.5;
}

function sampleDriver(st,seconds=st.lastSeconds){

if(!st)return 0;
if(!st.moving)return st.value;

const t=clamp(
(seconds-st.startSeconds)/st.moveSeconds,
0,1
);

const e=t*t*(3-2*t);
const p=st.from+(st.to-st.from)*e;

st.value=p;

if(t>=1){
st.value=st.to;
st.moving=false;
}

return st.value;
}

function makeDriver(name,initial,multiplier=1){

const loop=window.Cesium?.ModelAnimationLoop?.REPEAT;

if(loop===undefined)
throw Error('Cesium.ModelAnimationLoop.REPEATがありません');

const st={
name,
value:initial,
from:initial,
to:initial,
startSeconds:0,
lastSeconds:0,
moveSeconds:1,
moving:false,
handle:null
};

st.handle=S.model.activeAnimations.add({
name,
multiplier,
loop,
removeOnStop:false,
animationTime:(duration,seconds)=>{
st.lastSeconds=seconds;
const p=sampleDriver(st,seconds);
return clamp(p,0,0.999999);
}
});

return st;
}

function setDriver(st,target,seconds){

if(!st)return;

const from=sampleDriver(st,st.lastSeconds);

if(Math.abs(from-target)<0.00001){
st.value=target;
st.from=target;
st.to=target;
st.moving=false;
return;
}

st.from=from;
st.value=from;
st.to=target;
st.startSeconds=st.lastSeconds??seconds??0;
st.moveSeconds=seconds;
st.moving=true;
}

function driveGroup(names,target,duration){
for(const name of names)
setDriver(S.controllers[name],target,duration);
}

function driveGear(down){

const endpoint=GEAR_PHASE[down?'down':'up'];

for(const name of GEAR){
const target=endpoint[name];

setDriver(
S.controllers[name],
target,
CFG.gearSeconds
);

S.gearPhase[name]=
S.controllers[name]?.value??target;
}

log('gear target',down?'DOWN':'UP',
Object.fromEntries(GEAR.map(n=>[
n,{
phase:S.controllers[n]?.value,
target:S.controllers[n]?.to,
moving:S.controllers[n]?.moving
}
])));
}

function driveFlaps(down){
driveGroup(FLAPS,down?1:0,CFG.flapSeconds);
}

function driveReverse(on){
driveGroup(REV,on?1:0,CFG.reverseSeconds);
}

function setGear(){

const setter=C()?.setters?.setGear;

if(typeof setter?.set!=='function'){
warn('setGear Setterなし');
return;
}

try{setter.set();}
catch(e){warn('setGear',e);}
}

function setFlaps(down){

const s=C()?.setters;
const fn=down?s?.setFlapsDown:s?.setFlapsUp;

if(typeof fn?.set!=='function'){
warn('flap Setterなし');
return;
}

try{fn.set();}
catch(e){warn('flap setter',e);}
}

function setReverse(on){

const c=C();
const fn=on
?c?.setters?.setReverseFull
:c?.setters?.setReverseNone;

if(typeof fn?.set!=='function'){
warn('reverse Setterなし');
return;
}

if(on&&(num(c?.throttle)??0)>0.05){
log('逆噴射はスロットルをアイドルにしてから操作してください');
return;
}

try{
fn.set();

const state=readReverse();

if(state!==null&&state!==S.reverseOn){
S.reverseOn=state;
driveReverse(state);
updateUI();
}

}catch(e){
warn('reverse setter',e);
}
}

function syncControls(){

const g=readGearDown();

if(g!==null&&g!==S.gearDown){
S.gearDown=g;
driveGear(g);
}

const f=readFlapsDown();

if(f!==null&&f!==S.flapsDown){
S.flapsDown=f;
driveFlaps(f);
}

const r=readReverse();

if(r!==null&&r!==S.reverseOn){
S.reverseOn=r;
driveReverse(r);
}

for(const n of GEAR){
const st=S.controllers[n];

if(st){
sampleDriver(st);
S.gearPhase[n]=st.value;
}
}

updateUI();
}

function initModel(){

const m=getModel(S.part);

if(!m?.activeAnimations||m.ready===false)
return false;

const runtime=m._runtime?.animations;

if(!Array.isArray(runtime))
return false;

const names=new Set(runtime.map(a=>a?.name));

const required=[...GEAR,...FLAPS,...REV];
const missing=required.filter(n=>!names.has(n));

if(missing.length){

const key=missing.join('|');

if(S.missingKey!==key){
warn('GLB animation missing',missing);
S.missingKey=key;
}

return false;
}

S.missingKey=null;

const initialGear=readGearDown(true);

if(initialGear===null)return false;

const initialFlaps=
readFlapsDown(true)??saved?.flapsDown??false;

const initialReverse=
readReverse()??saved?.reverseOn??false;

S.model=m;

// 明るさ補正
brightenModel(m);

S.gearDown=initialGear;
S.baseGearDown=initialGear;
S.gearBasePhase={...GEAR_PHASE.down};

S.gearPhase={
...GEAR_PHASE[initialGear?'down':'up']
};

S.flapsDown=initialFlaps;
S.reverseOn=initialReverse;

try{

for(const n of GEAR)
S.controllers[n]=makeDriver(n,S.gearPhase[n],1);

for(const n of FLAPS)
S.controllers[n]=makeDriver(n,S.flapsDown?1:0,1);

for(const n of REV)
S.controllers[n]=makeDriver(n,S.reverseOn?1:0,1);

}catch(e){

for(const st of Object.values(S.controllers)){
try{S.model.activeAnimations.remove(st.handle);}catch(_){}
}

S.controllers={};
S.model=null;

warn('animation controller init',e);

return false;
}

S.initialized=true;

log('初期化完了・自動ギア再生なし',{
gearDown:S.gearDown,
baseGearDown:S.baseGearDown,
gearPhase:S.gearPhase,
animationDrivers:Object.keys(S.controllers),
brightness:CFG.brightness
});

updateUI();

return true;
}

function action(e){

const row=e.target.closest('[data-jetjet3-action]');

if(!row)return;

e.preventDefault();
e.stopPropagation();

switch(row.dataset.jetjet3Action){

case'gear':
setGear();
break;

case'flap-up':
setFlaps(false);
break;

case'flap-down':
setFlaps(true);
break;

case'reverse':
setReverse(!(readReverse()??S.reverseOn??false));
break;

}
}

function installRE(){

const list=document.querySelector('.geofs-aircraft-list');

if(!list)return false;

if(S.uiItem?.isConnected&&S.uiItem.parentElement===list)
return true;

document.getElementById(UI_ID)?.remove();

const cat=document.createElement('li');

cat.id=UI_ID;
cat.className='geofs-list-collapsible-item';
cat.appendChild(document.createTextNode('RE'));

const box=document.createElement('div');
box.className='geofs-collapsible';

const rows=document.createElement('ul');

for(const [id,label] of [
['gear','GEAR UP / DOWN'],
['flap-up','FLAPS UP'],
['flap-down','FLAPS DOWN'],
['reverse','THRUST REVERSER']
]){

const li=document.createElement('li');

li.dataset.jetjet3Action=id;
li.tabIndex=0;
li.setAttribute('role','button');
li.textContent=label;

li.addEventListener('click',action);

li.addEventListener('keydown',e=>{
if(e.key==='Enter'||e.key===' '){
action(e);
}
});

rows.appendChild(li);

}

box.appendChild(rows);
cat.appendChild(box);
list.appendChild(cat);

S.uiItem=cat;

updateUI();

return true;
}

function updateUI(){

if(!S.uiItem)return;

for(const li of S.uiItem.querySelectorAll('[data-jetjet3-action]')){

switch(li.dataset.jetjet3Action){

case'gear':
li.textContent='GEAR '+(
S.gearDown===null?'—':
S.gearDown?'DOWN':'UP'
);
break;

case'flap-up':
li.textContent='FLAPS '+(
S.flapsDown?'DOWN':'UP'
)+' / RETRACT';
break;

case'flap-down':
li.textContent='FLAPS '+(
S.flapsDown?'DOWN':'UP'
)+' / EXTEND';
break;

case'reverse':
li.textContent='THRUST REVERSER: '+(
S.reverseOn?'ON':'OFF'
);
break;

}

}

}

function attach(ac){

if(!ac?.addParts)return;

if(S.ac===ac&&S.part?.object3d)return;

restoreOriginal();

S.ac=ac;
S.part=null;
S.model=null;
S.base=null;
S.baseRemoved=false;
S.initialized=false;
S.controllers={};

try{

S.part=ac.parts?.[PART]?.object3d
?ac.parts[PART]
:addPart(ac);

removeOriginal(ac);

let tries=0;

clearInterval(S.readyTimer);

S.readyTimer=setInterval(()=>{

if(!S.active||S.ac!==ac){
clearInterval(S.readyTimer);
return;
}

removeOriginal(ac);

if(initModel()){
clearInterval(S.readyTimer);
return;
}

if(++tries>180){
clearInterval(S.readyTimer);
warn('GLB読込タイムアウト');
}

},500);

}catch(e){
console.error('[JETJET3] addParts失敗',e);
}

}

function sync(){

if(!S.active)return;

installRE();

const ac=AC();

if(!ac)return;

if(ac!==S.ac||!S.part?.object3d){
attach(ac);
return;
}

if(!S.baseRemoved)
removeOriginal(ac);

if(!S.initialized)
initModel();
else
syncControls();

}

function stop(){

S.active=false;

clearInterval(S.timer);
clearInterval(S.readyTimer);

for(const st of Object.values(S.controllers)){
try{S.model?.activeAnimations?.remove(st.handle);}catch(_){}
}

S.controllers={};

restoreOriginal();

S.uiItem?.remove();

delete window[KEY];

}

S.stop=stop;
S.sync=sync;
S.show=()=>installRE();

S.status=()=>({
active:S.active,
initialized:S.initialized,
gearDown:S.gearDown,
gearTarget:num(C()?.gear?.target),
gearPositionTarget:num(C()?.gear?.positionTarget),
gearPosition:num(C()?.gear?.position),
gearPhase:S.gearPhase,
controllers:Object.fromEntries(
Object.entries(S.controllers).map(([k,v])=>[
k,{
value:v.value,
target:v.to,
moving:v.moving
}
])
),
reverse:S.reverseOn,
reverseControl:C()?.reverse,
brightness:CFG.brightness,
activeAnimations:S.model?.activeAnimations?.length??null
});

sync();

S.timer=setInterval(sync,150);

log('起動 v5',{
position:CFG.position,
rotation:CFG.rotation,
gearSeconds:CFG.gearSeconds,
brightness:CFG.brightness,
gearEndpoints:GEAR_PHASE
});

})();