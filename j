
"use strict";
(()=>{
const C=window.Cesium,g=window.geofs;
if(!C||!g?.api?.viewer){alert("GeoFSが読み込まれていません");return;}
window.__multiGLBEditor?.destroy?.();

const scene=g.api.viewer.scene;
const BASE="https://huggingface.co/supermanone-boop/osaka/resolve/main/";
const DEFAULT_LAT=36.643629,DEFAULT_LON=137.189491;
let BASE_LAT=DEFAULT_LAT,BASE_LON=DEFAULT_LON;
let maxRadius=2000,selected=0,destroyed=false;

const DEFAULT={east:0,north:0,height:2,scale:9.9,rz:85,rx:0,ry:0,light:2.065,diffuse:2,specular:2};

const items=[
{file:"t1.glb",settings:{...DEFAULT}},
{file:"t2.glb",settings:{...DEFAULT}},
{file:"t3.glb",settings:{...DEFAULT}},
{file:"t4.glb",settings:{...DEFAULT,east:-293,north:72,height:0,scale:4.9,rz:104}},
{file:"fukt.glb",settings:{...DEFAULT}},
{file:"takt.glb",settings:{...DEFAULT}},
{file:"matst.glb",settings:{...DEFAULT}},
{file:"kita.glb",settings:{...DEFAULT}},
{file:"hiro.glb",settings:{...DEFAULT}},
{file:"tokt.glb",settings:{...DEFAULT}},
{file:"tok.glb",settings:{...DEFAULT}},
{file:"tokj.glb",settings:{...DEFAULT}},
{file:"siz.glb",settings:{...DEFAULT}},
{file:"matt.glb",settings:{...DEFAULT}},
{file:"matyy.glb",settings:{...DEFAULT}},
{file:"mid.glb",settings:{...DEFAULT}},
{file:"miy.glb",settings:{...DEFAULT}},
{file:"kumat.glb",settings:{...DEFAULT}},
{file:"oit.glb",settings:{...DEFAULT}}
];

const fields=[
["east","東西",-maxRadius,maxRadius,1],
["north","南北",-maxRadius,maxRadius,1],
["height","高さ",-500,500,0.1],
["scale","スケール",0.01,100,0.01],
["rz","Z回転",-360,360,1],
["rx","X回転",-360,360,1],
["ry","Y回転",-360,360,1],
["light","明るさ",0,5,0.01],
["diffuse","Diffuse",0,5,0.01],
["specular","Specular",0,5,0.01]
];

function clampPosition(s){
const d=Math.hypot(s.east,s.north);
if(d>maxRadius){
const k=maxRadius/d;
s.east*=k;
s.north*=k;
}
}

function getPosition(s){
const origin=C.Cartesian3.fromDegrees(BASE_LON,BASE_LAT,0);
const frame=C.Transforms.eastNorthUpToFixedFrame(origin);
const local=new C.Cartesian3(s.east,s.north,0);
const horizontal=C.Matrix4.multiplyByPoint(frame,local,new C.Cartesian3());
const carto=C.Cartographic.fromCartesian(horizontal);
let terrain=scene.globe.getHeight(carto);
if(!Number.isFinite(terrain))terrain=0;
return C.Cartesian3.fromRadians(carto.longitude,carto.latitude,terrain+s.height);
}

function updateModel(item){
if(!item.model||destroyed)return;
const s=item.settings;
try{
const pos=getPosition(s);
const hpr=new C.HeadingPitchRoll(
C.Math.toRadians(s.rz),
C.Math.toRadians(s.rx),
C.Math.toRadians(s.ry)
);
item.model.modelMatrix=C.Transforms.headingPitchRollToFixedFrame(
pos,hpr,C.Ellipsoid.WGS84,C.Transforms.eastNorthUpToFixedFrame
);
item.model.scale=s.scale;
item.model.color=new C.Color(s.light,s.light,s.light,1);
item.model.imageBasedLightingFactor=new C.Cartesian2(s.diffuse,s.specular);
}catch(e){
console.error("モデル更新エラー:",item.file,e);
}
}

function refreshStatus(){
if(!status)return;
const item=items[selected];
status.textContent=item.error?"読み込みエラー":item.loaded?"読み込み完了":item.loading?"読み込み中":"未読み込み";
}

function loadOne(item){
if(destroyed||item.loading||item.loaded||item.error)return;
item.loading=true;
refreshStatus();
try{
clampPosition(item.settings);
const model=C.Model.fromGltf({
url:BASE+encodeURIComponent(item.file),
modelMatrix:C.Matrix4.IDENTITY,
scale:item.settings.scale
});
item.model=scene.primitives.add(model);
item.model.show=false;
const ready=item.model.readyPromise;
if(ready&&typeof ready.then==="function"){
ready.then(()=>{
if(destroyed)return;
item.loaded=true;
item.loading=false;
updateModel(item);
if(item.model)item.model.show=items[selected]===item;
refreshStatus();
}).catch(e=>{
item.loading=false;
item.error=true;
if(item.model){
scene.primitives.remove(item.model);
item.model=null;
}
console.error("GLB読み込み失敗:",item.file,e);
refreshStatus();
});
}else{
item.loaded=true;
item.loading=false;
updateModel(item);
item.model.show=items[selected]===item;
refreshStatus();
}
}catch(e){
item.loading=false;
item.error=true;
if(item.model){
scene.primitives.remove(item.model);
item.model=null;
}
console.error("GLB生成失敗:",item.file,e);
refreshStatus();
}
}

function showSelected(){
items.forEach((item,i)=>{
if(item.model)item.model.show=i===selected&&item.loaded===true&&!item.error;
});
const current=items[selected];
if(current&&!current.model&&!current.loading&&!current.error)loadOne(current);
refreshStatus();
}

const old=document.getElementById("multiGLBEditor");
if(old)old.remove();
const oldButton=document.getElementById("multiGLBEditorOpen");
if(oldButton)oldButton.remove();

const panel=document.createElement("div");
panel.id="multiGLBEditor";
panel.style.cssText="position:fixed;top:55px;left:10px;z-index:999999;background:rgba(15,18,25,.96);color:white;padding:12px;border:1px solid #666;border-radius:8px;width:310px;max-height:85vh;overflow-y:auto;font:13px Arial,sans-serif;box-sizing:border-box;";

panel.innerHTML=`
<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
<b style="font-size:15px">Multi GLB Editor</b>
<button id="mgClose">閉じる</button>
</div>
<div style="margin-bottom:10px;padding:8px;border:1px solid #555;border-radius:5px">
<b>基準座標</b>
<div style="margin-top:7px">緯度 (Latitude)</div>
<input id="mgLat" type="number" step="0.000001" min="-90" max="90" style="width:100%;box-sizing:border-box;padding:5px;margin-top:3px">
<div style="margin-top:7px">経度 (Longitude)</div>
<input id="mgLon" type="number" step="0.000001" min="-180" max="180" style="width:100%;box-sizing:border-box;padding:5px;margin-top:3px">
<button id="mgAircraft" style="width:100%;margin-top:8px;padding:7px">自機位置を基準座標に設定</button>
<button id="mgBaseReset" style="width:100%;margin-top:6px">基準座標リセット</button>
<div id="mgBaseStatus" style="margin-top:6px;color:#9ed0ff;font-size:11px"></div>
</div>
<div style="margin-bottom:8px">モデル
<select id="mgSelect" style="width:100%;padding:5px;margin-top:4px">
${items.map((item,i)=>`<option value="${i}">${item.file}</option>`).join("")}
</select>
</div>
<div id="mgStatus" style="margin-bottom:9px;color:#9ed0ff">未読み込み</div>
<div style="margin-bottom:10px">半径制限 (m)
<input id="mgRadius" type="number" min="1" max="100000" step="1" value="2000" style="width:100%;box-sizing:border-box;padding:5px;margin-top:4px">
</div>
<div id="mgFields"></div>
<div style="display:flex;gap:5px;margin-top:12px">
<button id="mgReset" style="flex:1">リセット</button>
<button id="mgCopy" style="flex:1">設定コピー</button>
</div>
<div style="margin-top:8px;font-size:11px;color:#aaa" id="mgBaseText"></div>
`;

document.body.appendChild(panel);

const status=panel.querySelector("#mgStatus");
const select=panel.querySelector("#mgSelect");
const fieldsBox=panel.querySelector("#mgFields");
const radiusInput=panel.querySelector("#mgRadius");
const latInput=panel.querySelector("#mgLat");
const lonInput=panel.querySelector("#mgLon");
const baseText=panel.querySelector("#mgBaseText");
const baseStatus=panel.querySelector("#mgBaseStatus");

const openButton=document.createElement("button");
openButton.id="multiGLBEditorOpen";
openButton.textContent="GLB Editor";
openButton.style.cssText="position:fixed;top:55px;left:10px;z-index:999998;padding:8px 12px;background:#202733;color:white;border:1px solid #777;border-radius:6px;display:none";
document.body.appendChild(openButton);

function updateBase(){
latInput.value=BASE_LAT;
lonInput.value=BASE_LON;
baseText.textContent=`基準座標: ${BASE_LAT}, ${BASE_LON}`;
}

function applyBase(lat,lon){
if(!Number.isFinite(lat)||!Number.isFinite(lon)||lat < -90||lat > 90||lon < -180||lon > 180){
baseStatus.textContent="座標が正しくありません";
return false;
}
BASE_LAT=lat;
BASE_LON=lon;
updateBase();
items.forEach(item=>{
if(item.model&&item.loaded)updateModel(item);
});
return true;
}

function toLatLon(value){
if(!value)return null;
if(Array.isArray(value)){
const lat=Number(value[0]),lon=Number(value[1]);
if(Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180)return {lat,lon};
}
if(typeof value==="object"){
const lat=Number(value.lat??value.latitude);
const lon=Number(value.lon??value.longitude);
if(Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180)return {lat,lon};
}
return null;
}

function getAircraftPosition(){
const a=g.aircraft?.instance;
if(!a)return null;

const candidates=[
a.llaLocation,
a.location,
a.geographicPosition,
a.geoLocation
];

for(const value of candidates){
const p=toLatLon(value);
if(p)return p;
}

const cartesianCandidates=[a.position,a.cartesianPosition];
for(const p of cartesianCandidates){
if(p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&Number.isFinite(p.z)){
try{
const magnitude=C.Cartesian3.magnitude(p);
if(magnitude>6000000){
const carto=C.Cartographic.fromCartesian(p);
if(carto){
return {
lat:C.Math.toDegrees(carto.latitude),
lon:C.Math.toDegrees(carto.longitude)
};
}
}
}catch(e){}
}
}

return null;
}

latInput.addEventListener("change",()=>{
applyBase(Number(latInput.value),Number(lonInput.value));
});

lonInput.addEventListener("change",()=>{
applyBase(Number(latInput.value),Number(lonInput.value));
});

panel.querySelector("#mgAircraft").addEventListener("click",()=>{
const p=getAircraftPosition();
if(!p){
baseStatus.textContent="自機位置を取得できません。機体位置情報を確認してください。";
return;
}
if(applyBase(p.lat,p.lon)){
baseStatus.textContent=`自機位置に設定しました: ${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}`;
}
});

panel.querySelector("#mgBaseReset").addEventListener("click",()=>{
applyBase(DEFAULT_LAT,DEFAULT_LON);
baseStatus.textContent="初期座標に戻しました";
});

function createFields(){
fieldsBox.innerHTML="";
fields.forEach(([key,label,min,max,step])=>{
const wrap=document.createElement("div");
wrap.style.cssText="margin:8px 0;padding-bottom:7px;border-bottom:1px solid #343943";
const title=document.createElement("div");
title.textContent=label;
title.style.cssText="margin-bottom:4px";
const row=document.createElement("div");
row.style.cssText="display:flex;gap:6px;align-items:center";
const range=document.createElement("input");
range.type="range";
range.step=step;
range.style.cssText="flex:1;min-width:0";
const number=document.createElement("input");
number.type="number";
number.step=step;
number.style.cssText="width:85px;box-sizing:border-box;padding:4px;background:#fff;color:#111;border:0;border-radius:3px";
range.dataset.key=key;
number.dataset.key=key;
range.addEventListener("input",()=>changeField(key,Number(range.value)));
number.addEventListener("change",()=>changeField(key,Number(number.value)));
row.append(range,number);
wrap.append(title,row);
fieldsBox.appendChild(wrap);
});
}

function updateFields(){
const s=items[selected].settings;
fieldsBox.querySelectorAll("input").forEach(input=>{
const key=input.dataset.key;
if(key==="east"||key==="north"){
input.min=-maxRadius;
input.max=maxRadius;
}
input.value=s[key];
});
}

function changeField(key,value){
if(!Number.isFinite(value))return;
const s=items[selected].settings;
s[key]=value;
if(key==="scale"&&s.scale<=0)s.scale=0.01;
clampPosition(s);
updateFields();
const item=items[selected];
if(item.model&&item.loaded)updateModel(item);
}

function setRadius(value){
if(!Number.isFinite(value))return;
maxRadius=Math.max(1,Math.min(100000,value));
radiusInput.value=maxRadius;
items.forEach(item=>{
clampPosition(item.settings);
if(item.model&&item.loaded)updateModel(item);
});
updateFields();
}

select.addEventListener("change",()=>{
selected=Number(select.value);
showSelected();
updateFields();
});

radiusInput.addEventListener("change",()=>setRadius(Number(radiusInput.value)));

panel.querySelector("#mgReset").addEventListener("click",()=>{
items[selected].settings={...DEFAULT};
if(selected===3){
items[selected].settings={...DEFAULT,east:-293,north:72,height:0,scale:4.9,rz:104};
}
clampPosition(items[selected].settings);
updateFields();
if(items[selected].model)updateModel(items[selected]);
});

panel.querySelector("#mgCopy").addEventListener("click",()=>{
const output=JSON.stringify({
file:items[selected].file,
baseLat:BASE_LAT,
baseLon:BASE_LON,
settings:items[selected].settings
},null,2);
if(navigator.clipboard?.writeText){
navigator.clipboard.writeText(output).then(()=>status.textContent="設定をコピーしました").catch(()=>window.prompt("設定をコピーしてください",output));
}else{
window.prompt("設定をコピーしてください",output);
}
});

panel.querySelector("#mgClose").addEventListener("click",()=>{
panel.style.display="none";
openButton.style.display="block";
});

openButton.addEventListener("click",()=>{
panel.style.display="block";
openButton.style.display="none";
});

updateBase();
createFields();
updateFields();

window.__multiGLBEditor={
destroy(){
destroyed=true;
items.forEach(item=>{
if(item.model){
scene.primitives.remove(item.model);
item.model=null;
}
});
panel.remove();
openButton.remove();
},
items,
get radius(){return maxRadius;},
set radius(v){setRadius(v);},
get base(){return {lat:BASE_LAT,lon:BASE_LON};},
set base(v){
if(v)applyBase(v.lat,v.lon);
}
};

showSelected();
})();
