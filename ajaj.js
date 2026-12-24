"use strict";
(async()=>{
const C=window.Cesium,g=window.geofs;
function wait(){return new Promise((resolve,reject)=>{let n=0;const t=setInterval(()=>{if(g?.api?.viewer&&C){clearInterval(t);resolve();}else if(++n>=120){clearInterval(t);reject(Error("GeoFS initialization timeout"));}},500);});}
await wait();
const viewer=g.api.viewer,scene=viewer.scene;
const HF="https://huggingface.co/supermanone-boop/ITAMI/resolve/main/";
const GH="https://raw.githubusercontent.com/supermanone-boop/model/main/";
const KH="https://huggingface.co/supermanone-boop/kobe/resolve/main/";
const OH="https://huggingface.co/atmosphereatmosphere/oo/resolve/main/";
const OS="https://huggingface.co/supermanone-boop/osaka/resolve/main/";
const RADIUS=10000,REFLECTION=.15,HIGHLIGHT=.08;

const DELETE_IDS=[
"10_1794_314","12_7178_1256","13_14355_2512","13_14356_2512",
"11_3586_629","13_14346_2519","11_3572_634","12_7145_1269",
"12_7159_1271","13_14318_2542","11_3557_639","13_14231_2556",
"12_7115_1278","10_1773_321","12_7093_1286","13_14187_2572",
"10_1771_330","13_14174_2645","13_14173_2645","11_3536_650",
"12_7073_1300","13_14147_2601","10_1766_320","11_3538_638",
"12_7077_1277","13_14155_2555","12_7120_1264","10_1780_316",
"10_1793_316","12_7173_1264","11_3586_632","10_1802_313",
"10_1819_309","11_3638_619","12_7276_1238","11_3608_607",
"13_14435_2428","10_1815_296","13_14523_2368","10_1822_308",
"13_14581_2468","13_14580_2468","11_3645_617","12_7290_1234",
"11_3645_616","10_1830_268","11_3660_537","12_7320_1074",
"12_7319_1074","10_1750_362","13_14001_2903"
];
const DELETE_URLS=new Set(DELETE_IDS.map(id=>"https://data.geo-fs.com/buildings25/"+id+".glb"));
const hiddenTiles=new Map();
let tileScanStopped=false;
let removeTileListener=null;

function hideTargetTiles(){
if(tileScanStopped)return;
const visited=new WeakSet();
function hideModel(m){
const url=m?._resource?._url;
if(!url||!DELETE_URLS.has(url))return;
if(!hiddenTiles.has(m))hiddenTiles.set(m,{show:m.show,url});
m.show=false;
}
function visit(o){
if(!o||typeof o!=="object"||visited.has(o))return;
visited.add(o);
hideModel(o._model);
hideModel(o.model);
if(o.content){
hideModel(o.content._model);
hideModel(o.content.model);
visit(o.content);
}
for(const key of ["_root","_children","_content","_contents","_innerContents","_primitives","_tileset"]){
const a=o[key];
if(!a)continue;
if(Array.isArray(a)){
for(const x of a)visit(x);
}else if(typeof a.get==="function"&&typeof a.length==="number"){
for(let i=0;i<a.length;i++)visit(a.get(i));
}else visit(a);
}
}
const ps=scene.primitives;
for(let i=0;i<ps.length;i++)visit(ps.get(i));
}
removeTileListener=scene.postRender.addEventListener(hideTargetTiles);
hideTargetTiles();

const configs=[
{name:"KADO1",url:HF+"kado_01.glb",lon:135.442825,lat:34.788936,height:8.888973662526322,scale:9.9,rx:0,ry:0,rz:-135,light:1.565},
{name:"KADO2",url:GH+"kado_02.glb",lon:135.437349,lat:34.793579,height:8.888973662526322,scale:9.9,rx:0,ry:0,rz:-135,light:1.265},
{name:"KADO4",url:GH+"kado_04.glb",lon:135.442945,lat:34.791555,height:8.888973662526322,scale:9.9,rx:0,ry:0,rz:-135,light:1.565},
{name:"ht",url:KH+"ht.glb",lon:136.807419,lat:34.860192,east:290,north:-195,height:2,scale:9,rz:-11,rx:0,ry:0,light:2.73,sampleTerrain:true},
{name:"h",url:KH+"h.glb",lon:136.807419,lat:34.860192,east:737,north:351,height:2,scale:5,rz:-101,rx:0,ry:0,light:2.565,sampleTerrain:true},
{name:"ht2",url:KH+"ht2.glb",lon:136.807419,lat:34.860192,east:619,north:119,height:2,scale:9.8,rz:-101.5,rx:0,ry:0,light:3.565,sampleTerrain:true},
{name:"h051_terminal",url:KH+"h051_terminal_GeoFS.glb",lon:135.222751,lat:34.636090,east:768,north:200,height:2,scale:9.9,rz:85,rx:0,ry:0,light:1.765},
{name:"t4",url:GH+"t4.glb",lon:137.189491,lat:36.643629,east:-293,north:72,height:0,scale:4.9,rz:104,rx:0,ry:0,light:2.065,diffuse:2,specular:2,sampleTerrain:true},
{name:"t2",url:GH+"t2.glb",lon:137.189491,lat:36.643629,east:-332,north:-102,height:0,scale:14,rz:194,rx:0,ry:0,light:3.265,diffuse:2,specular:2,sampleTerrain:true},
{name:"N02A",url:KH+"h044_N02A.glb",lon:127.642279,lat:26.199309,east:-888,north:-2485,height:11.4,scale:10,rz:177.2,rx:0,ry:0,light:2.065,diffuse:2,specular:2,sampleTerrain:true},
{name:"bouha",url:KH+"h044_bouha.glb",lon:127.642279,lat:26.199309,east:53,north:2571,height:25.9,scale:15,rz:88,rx:0,ry:0,light:2.565,diffuse:2,specular:2,sampleTerrain:true},
{name:"mono",url:KH+"h044_mono.glb",lon:127.642279,lat:26.199309,east:770,north:658,height:2,scale:10,rz:88,rx:0,ry:0,light:2.565,diffuse:2,specular:2,sampleTerrain:true},
{name:"terminal",url:KH+"h044_terminal.glb",lon:127.642279,lat:26.199309,east:748,north:700,height:2,scale:10,rz:88,rx:0,ry:0,light:2.36,diffuse:2,specular:2,sampleTerrain:true},
{name:"yakyu",url:KH+"h044_yakyu.glb",lon:127.642279,lat:26.199309,east:329,north:-1864,height:1.6,scale:112,rz:88,rx:0,ry:0,light:7.47,diffuse:2,specular:2,sampleTerrain:true},
{name:"fukt",url:OH+"fukt.glb",lon:130.45009405093245,lat:33.586155822014035,east:-255,north:1320,height:2,scale:1,rz:150,rx:0,ry:0,light:1.5,diffuse:2,specular:2,sampleTerrain:true},
{name:"takt",url:OH+"takt.glb",lon:134.02152331413484,lat:34.215492210292446,east:-236,north:365,height:0,scale:5,rz:162.75,rx:0,ry:0,light:1.6,diffuse:2,specular:2,sampleTerrain:true},
{name:"matst",url:OH+"matst.glb",lon:132.70098316385918,lat:33.824806122095595,east:240,north:447,height:2,scale:10,rz:40,rx:0,ry:0,light:2.065,diffuse:2,specular:2,sampleTerrain:true},
{name:"hiro",url:OH+"hiro.glb",lon:132.9031383584126,lat:34.436063263929604,east:1583,north:389,height:2,scale:5,rz:0,rx:0,ry:0,light:1.18,diffuse:2,specular:2,sampleTerrain:true},
{name:"oit",url:OH+"oit.glb",lon:131.7372140724382,lat:33.492941420990306,east:-425,north:-1820,height:2,scale:1,rz:0,rx:0,ry:0,light:2.065,diffuse:2,specular:2,sampleTerrain:true},
{name:"kumat",url:OH+"kumat.glb",lon:130.84056581593663,lat:32.83148257127253,east:1720,north:370,height:0,scale:2.5,rz:-116,rx:0,ry:0,light:1,diffuse:2,specular:2,sampleTerrain:true},
{name:"miy",url:OH+"miy.glb",lon:131.46154998788117,lat:31.878060332017636,east:-1867,north:-548,height:0,scale:5,rz:-94,rx:0,ry:0,light:0.8,diffuse:2,specular:2,sampleTerrain:true},
{name:"mid",url:OH+"mid.glb",lon:131.46154998788117,lat:31.878060332017636,east:-1818,north:140,height:0,scale:4.5,rz:85,rx:0,ry:0,light:2.065,diffuse:2,specular:2,sampleTerrain:true},
{name:"matyy",url:OH+"matyy.glb",lon:137.92438038968027,lat:36.157946766019656,east:268,north:1236,height:2,scale:64.05,rz:85,rx:0,ry:0,light:0.6,diffuse:2,specular:2,sampleTerrain:true},
{name:"matt",url:OH+"matt.glb",lon:137.92438038968027,lat:36.157946766019656,east:141,north:715,height:0,scale:5.5,rz:-100,rx:0,ry:0,light:0.6,diffuse:2,specular:2,sampleTerrain:true},
{name:"tokj",url:OH+"tokj.glb",lon:134.6224291157218,lat:34.12982436368025,east:-2320,north:210,height:0,scale:10,rz:12,rx:0,ry:0,light:1,diffuse:2,specular:2,sampleTerrain:true},
{name:"tokt",url:OH+"tokt.glb",lon:134.6224291157218,lat:34.12982436368025,east:-412,north:514,height:0,scale:5,rz:12,rx:0,ry:0,light:0.6,diffuse:2,specular:2,sampleTerrain:true},
{name:"shiav",url:OH+"shiav.glb",lon:135.3577703953082,lat:33.66923922122424,east:147,north:-428,height:0,scale:1,rz:145,rx:0,ry:0,light:0.8,diffuse:2,specular:2,sampleTerrain:true},
{name:"shi",url:OH+"shi.glb",lon:135.3577703953082,lat:33.66923922122424,east:260,north:-782,height:0,scale:1,rz:141,rx:0,ry:0,light:0.6,diffuse:2,specular:2,sampleTerrain:true},
{name:"shia",url:OH+"shia.glb",lon:135.3577703953082,lat:33.66923922122424,east:-185,north:300,height:2,scale:1,rz:50.5,rx:0,ry:0,light:0.8,diffuse:2,specular:2,sampleTerrain:true},
{name:"honkan",url:OS+"honkan.glb",lon:113.917782,lat:22.309450,east:130,north:-710,height:2,scale:.95,rz:51,rx:0,ry:0,light:1.59,diffuse:2,specular:2,sampleTerrain:true},
{name:"honbuil",url:OS+"honbuil.glb",lon:113.917782,lat:22.309450,east:670,north:465,height:77.6,scale:.995,rz:51.5,rx:0,ry:0,light:1.28,diffuse:2,specular:2,sampleTerrain:true},
{name:"hont1",url:OS+"hont1.glb",lon:113.917782,lat:22.309450,east:165,north:-670,height:0,scale:.95,rz:52,rx:0,ry:0,light:.8,diffuse:2,specular:2,sampleTerrain:true},
{name:"hont2",url:OS+"hont2.glb",lon:113.917782,lat:22.309450,east:98,north:-700,height:0,scale:.95,rz:52,rx:0,ry:0,light:1,diffuse:2,specular:2,sampleTerrain:true},
{name:"hont3",url:OS+"hont3.glb",lon:113.917782,lat:22.309450,east:1350,north:760,height:21.5,scale:1,rz:51,rx:0,ry:0,light:1.26,diffuse:2,specular:2,sampleTerrain:true},
{name:"hont4",url:OS+"hont4.glb",lon:113.917782,lat:22.309450,east:820,north:-2520,height:0,scale:.97,rz:51,rx:0,ry:0,light:.8,diffuse:2,specular:2,sampleTerrain:true}
];

window.__airportModels?.destroy?.();

g.api.imageryProvider=new C.UrlTemplateImageryProvider({
maximumLevel:30,
url:"https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}"
});
g.api.setImageryProvider(g.api.imageryProvider,false);
g.mapXYZ="https://data.geo-fs.com/osm/{z}/{x}/{y}.png";

async function terrain(lon,lat){
try{
const r=await g.api.getGuarantiedGroundAltitude([lat,lon,0]);
if(Number.isFinite(r?.[0]?.height))return r[0].height;
}catch(e){}
const h=scene.globe.getHeight(C.Cartographic.fromDegrees(lon,lat));
return Number.isFinite(h)?h:0;
}

function resolveCoordinates(cfg){
const origin=C.Cartesian3.fromDegrees(cfg.lon,cfg.lat,0);
const frame=C.Transforms.eastNorthUpToFixedFrame(origin);
const local=new C.Cartesian3(cfg.east||0,cfg.north||0,0);
const horizontal=C.Matrix4.multiplyByPoint(frame,local,new C.Cartesian3());
const carto=C.Cartographic.fromCartesian(horizontal);
return{lon:C.Math.toDegrees(carto.longitude),lat:C.Math.toDegrees(carto.latitude)};
}

function aircraftPosition(){
const a=g.aircraft?.instance?.llaLocation||g.aircraft?.llaLocation;
return a&&Number.isFinite(a[0])&&Number.isFinite(a[1])?{lat:a[0],lon:a[1]}:null;
}

function distance(a,b){
const rad=x=>x*Math.PI/180;
const dLat=rad(b.lat-a.lat),dLon=rad(b.lon-a.lon);
const q=Math.sin(dLat/2)**2+Math.cos(rad(a.lat))*Math.cos(rad(b.lat))*Math.sin(dLon/2)**2;
return 6371000*2*Math.atan2(Math.sqrt(q),Math.sqrt(Math.max(0,1-q)));
}

const states=configs.map(cfg=>({cfg,coords:resolveCoordinates(cfg),model:null,loading:false,retryAt:0}));
let destroyed=false,queueBusy=false;

async function loadOne(st){
st.loading=true;
let model=null;
try{
let pos=aircraftPosition();
if(destroyed||!pos||distance(pos,st.coords)>RADIUS)return;
const ground=st.cfg.sampleTerrain?await terrain(st.coords.lon,st.coords.lat):0;
pos=aircraftPosition();
if(destroyed||!pos||distance(pos,st.coords)>RADIUS)return;
const cfg=st.cfg;
const position=C.Cartesian3.fromDegrees(st.coords.lon,st.coords.lat,ground+cfg.height);
const hpr=new C.HeadingPitchRoll(C.Math.toRadians(cfg.rz||0),C.Math.toRadians(cfg.rx||0),C.Math.toRadians(cfg.ry||0));
const rotation=C.Transforms.headingPitchRollQuaternion(position,hpr);
const modelMatrix=C.Matrix4.fromTranslationQuaternionRotationScale(position,rotation,new C.Cartesian3(cfg.scale,cfg.scale,cfg.scale));
model=await C.Model.fromGltfAsync({url:cfg.url,modelMatrix,scale:1});
pos=aircraftPosition();
if(destroyed||!pos||distance(pos,st.coords)>RADIUS){
model.destroy?.();
return;
}
model.color=new C.Color(cfg.light??1,cfg.light??1,cfg.light??1,1);
if(C.ModelColorBlendMode?.HIGHLIGHT!==undefined){
model.colorBlendMode=C.ModelColorBlendMode.HIGHLIGHT;
model.colorBlendAmount=HIGHLIGHT;
}
model.imageBasedLightingFactor=new C.Cartesian2(cfg.diffuse??1,cfg.specular??REFLECTION);
scene.primitives.add(model);
st.model=model;
model=null;
scene.requestRender();
console.log("[AIRPORT] Loaded:",cfg.name);
}catch(e){
st.retryAt=Date.now()+15000;
if(model&&!model.isDestroyed?.())model.destroy?.();
console.error("[AIRPORT] Failed:",st.cfg.name,e);
}finally{
st.loading=false;
}
}

async function loadNearby(){
if(queueBusy||destroyed)return;
queueBusy=true;
try{
while(!destroyed){
const pos=aircraftPosition();
if(!pos)break;
const next=states.filter(st=>!st.model&&!st.loading&&st.retryAt<=Date.now()&&distance(pos,st.coords)<=RADIUS).sort((a,b)=>distance(pos,a.coords)-distance(pos,b.coords))[0];
if(!next)break;
await loadOne(next);
}
}finally{
queueBusy=false;
}
}

function update(){
const pos=aircraftPosition();
if(!pos||destroyed)return;
for(const st of states){
if(st.model&&distance(pos,st.coords)>RADIUS){
scene.primitives.remove(st.model);
st.model=null;
console.log("[AIRPORT] Unloaded:",st.cfg.name);
scene.requestRender();
}
}
if(!queueBusy)loadNearby();
}

const timer=setInterval(update,1500);
window.__airportModels={
get items(){
return states.filter(st=>st.model).map(st=>({name:st.cfg.name,model:st.model,lat:st.coords.lat,lon:st.coords.lon}));
},
get status(){
const pos=aircraftPosition();
return states.map(st=>({name:st.cfg.name,loaded:!!st.model,loading:st.loading,distance:pos?Math.round(distance(pos,st.coords)):null}));
},
get hiddenTiles(){
return [...hiddenTiles.values()].map(x=>x.url);
},
get hiddenTileCount(){return hiddenTiles.size;},
scanHiddenTiles(){hideTargetTiles();return hiddenTiles.size;},
restoreHiddenTiles(){
for(const [model,data] of hiddenTiles){
if(model&&!model.isDestroyed?.())model.show=data.show;
}
hiddenTiles.clear();
scene.requestRender();
console.log("[AIRPORT] Original building tiles restored");
},
stopTileHiding(){
if(removeTileListener)removeTileListener();
removeTileListener=null;
tileScanStopped=true;
console.log("[AIRPORT] Building tile monitoring stopped");
},
destroy(){
destroyed=true;
clearInterval(timer);
if(removeTileListener)removeTileListener();
removeTileListener=null;
tileScanStopped=true;
for(const st of states){
if(st.model){
scene.primitives.remove(st.model);
st.model=null;
}
}
for(const [model,data] of hiddenTiles){
if(model&&!model.isDestroyed?.())model.show=data.show;
}
hiddenTiles.clear();
scene.requestRender();
console.log("[AIRPORT] Removed; original building tiles restored");
}
};
update();
console.log("[AIRPORT] Streaming enabled:",RADIUS/1000+"km");
console.log("[AIRPORT] Total models:",configs.length);
console.log("[AIRPORT] Building tiles targeted:",DELETE_URLS.size);
console.log("[AIRPORT] Hidden tiles detected:",hiddenTiles.size);
})().catch(e=>console.error("[AIRPORT SYSTEM ERROR]",e));