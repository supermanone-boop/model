"use strict";
(async()=>{
const C=window.Cesium,g=window.geofs;
function wait(){return new Promise((resolve,reject)=>{let n=0;const t=setInterval(()=>{if(g?.api?.viewer&&C){clearInterval(t);resolve();}else if(++n>=120){clearInterval(t);reject(Error("GeoFS initialization timeout"));}},500);});}
await wait();
const scene=g.api.viewer.scene;
const HF="https://huggingface.co/supermanone-boop/ITAMI/resolve/main/";
const GH="https://raw.githubusercontent.com/supermanone-boop/model/main/";
const KH="https://huggingface.co/supermanone-boop/kobe/resolve/main/";
const OH="https://huggingface.co/atmosphereatmosphere/oo/resolve/main/";
const OS="https://huggingface.co/supermanone-boop/osaka/resolve/main/";
const RADIUS=10000,REFLECTION=.15,HIGHLIGHT=.08;
const configs=[
{name:"KADO1",url:HF+"kado_01.glb",lon:135.442825,lat:34.788936,height:8.888973662526322,scale:9.9,rz:-135,light:1.565},
{name:"KADO2",url:GH+"kado_02.glb",lon:135.437349,lat:34.793579,height:8.888973662526322,scale:9.9,rz:-135,light:1.265},
{name:"KADO4",url:GH+"kado_04.glb",lon:135.442945,lat:34.791555,height:8.888973662526322,scale:9.9,rz:-135,light:1.565},
{name:"ht",url:KH+"ht.glb",lon:136.807419,lat:34.860192,east:290,north:-195,height:2,scale:9,rz:-11,light:2.73,sampleTerrain:true},
{name:"h",url:KH+"h.glb",lon:136.807419,lat:34.860192,east:737,north:351,height:2,scale:5,rz:-101,light:2.565,sampleTerrain:true},
{name:"ht2",url:KH+"ht2.glb",lon:136.807419,lat:34.860192,east:619,north:119,height:2,scale:9.8,rz:-101.5,light:3.565,sampleTerrain:true},
{name:"h051_terminal",url:KH+"h051_terminal_GeoFS.glb",lon:135.222751,lat:34.636090,east:768,north:200,height:2,scale:9.9,rz:85,light:1.765},
{name:"t4",url:GH+"t4.glb",lon:137.189491,lat:36.643629,east:-293,north:72,height:0,scale:4.9,rz:104,light:2.065,diffuse:2,specular:2,sampleTerrain:true},
{name:"t2",url:GH+"t2.glb",lon:137.189491,lat:36.643629,east:-332,north:-102,height:0,scale:14,rz:194,light:3.265,diffuse:2,specular:2,sampleTerrain:true},
{name:"N02A",url:KH+"h044_N02A.glb",lon:127.642279,lat:26.199309,east:-888,north:-2485,height:11.4,scale:10,rz:177.2,light:2.065,diffuse:2,specular:2,sampleTerrain:true},
{name:"bouha",url:KH+"h044_bouha.glb",lon:127.642279,lat:26.199309,east:53,north:2571,height:25.9,scale:15,rz:88,light:2.565,diffuse:2,specular:2,sampleTerrain:true},
{name:"mono",url:KH+"h044_mono.glb",lon:127.642279,lat:26.199309,east:770,north:658,height:2,scale:10,rz:88,light:2.565,diffuse:2,specular:2,sampleTerrain:true},
{name:"terminal",url:KH+"h044_terminal.glb",lon:127.642279,lat:26.199309,east:748,north:700,height:2,scale:10,rz:88,light:2.36,diffuse:2,specular:2,sampleTerrain:true},
{name:"yakyu",url:KH+"h044_yakyu.glb",lon:127.642279,lat:26.199309,east:329,north:-1864,height:1.6,scale:112,rz:88,light:7.47,diffuse:2,specular:2,sampleTerrain:true},
{name:"fukt",url:OH+"fukt.glb",lon:130.45009405093245,lat:33.586155822014035,east:-255,north:1320,height:2,scale:1,rz:150,light:1.5,diffuse:2,specular:2,sampleTerrain:true},
{name:"takt",url:OH+"takt.glb",lon:134.02152331413484,lat:34.215492210292446,east:-236,north:365,height:0,scale:5,rz:162.75,light:1.6,diffuse:2,specular:2,sampleTerrain:true},
{name:"matst",url:OH+"matst.glb",lon:132.70098316385918,lat:33.824806122095595,east:240,north:447,height:2,scale:10,rz:40,light:2.065,diffuse:2,specular:2,sampleTerrain:true},
{name:"hiro",url:OH+"hiro.glb",lon:132.9031383584126,lat:34.436063263929604,east:1583,north:389,height:2,scale:5,rz:0,light:1.18,diffuse:2,specular:2,sampleTerrain:true},
{name:"oit",url:OH+"oit.glb",lon:131.7372140724382,lat:33.492941420990306,east:-425,north:-1820,height:2,scale:1,rz:0,light:2.065,diffuse:2,specular:2,sampleTerrain:true},
{name:"kumat",url:OH+"kumat.glb",lon:130.84056581593663,lat:32.83148257127253,east:1720,north:370,height:0,scale:2.5,rz:-116,light:1,diffuse:2,specular:2,sampleTerrain:true},
{name:"miy",url:OH+"miy.glb",lon:131.46154998788117,lat:31.878060332017636,east:-1867,north:-548,height:0,scale:5,rz:-94,light:.8,diffuse:2,specular:2,sampleTerrain:true},
{name:"mid",url:OH+"mid.glb",lon:131.46154998788117,lat:31.878060332017636,east:-1818,north:140,height:0,scale:4.5,rz:85,light:2.065,diffuse:2,specular:2,sampleTerrain:true},
{name:"matyy",url:OH+"matyy.glb",lon:137.92438038968027,lat:36.157946766019656,east:268,north:1236,height:2,scale:64.05,rz:85,light:.6,diffuse:2,specular:2,sampleTerrain:true},
{name:"matt",url:OH+"matt.glb",lon:137.92438038968027,lat:36.157946766019656,east:141,north:715,height:0,scale:5.5,rz:-100,light:.6,diffuse:2,specular:2,sampleTerrain:true},
{name:"tokj",url:OH+"tokj.glb",lon:134.6224291157218,lat:34.12982436368025,east:-2320,north:210,height:0,scale:10,rz:12,light:1,diffuse:2,specular:2,sampleTerrain:true},
{name:"tokt",url:OH+"tokt.glb",lon:134.6224291157218,lat:34.12982436368025,east:-412,north:514,height:0,scale:5,rz:12,light:.6,diffuse:2,specular:2,sampleTerrain:true},
{name:"shiav",url:OH+"shiav.glb",lon:135.3577703953082,lat:33.66923922122424,east:147,north:-428,height:0,scale:1,rz:145,light:.8,diffuse:2,specular:2,sampleTerrain:true},
{name:"shi",url:OH+"shi.glb",lon:135.3577703953082,lat:33.66923922122424,east:260,north:-782,height:0,scale:1,rz:141,light:.6,diffuse:2,specular:2,sampleTerrain:true},
{name:"shia",url:OH+"shia.glb",lon:135.3577703953082,lat:33.66923922122424,east:-185,north:300,height:2,scale:1,rz:50.5,light:.8,diffuse:2,specular:2,sampleTerrain:true},
{name:"honkan",url:OS+"honkan.glb",lon:113.917782,lat:22.309450,east:130,north:-710,height:2,scale:.95,rz:51,light:1.59,diffuse:2,specular:2,sampleTerrain:true},
{name:"honbuil",url:OS+"honbuil.glb",lon:113.917782,lat:22.309450,east:670,north:465,height:77.6,scale:.995,rz:51.5,light:1.28,diffuse:2,specular:2,sampleTerrain:true},
{name:"hont1",url:OS+"hont1.glb",lon:113.917782,lat:22.309450,east:165,north:-670,height:0,scale:.95,rz:52,light:.8,diffuse:2,specular:2,sampleTerrain:true},
{name:"hont2",url:OS+"hont2.glb",lon:113.917782,lat:22.309450,east:98,north:-700,height:0,scale:.95,rz:52,light:1,diffuse:2,specular:2,sampleTerrain:true},
{name:"hont3",url:OS+"hont3.glb",lon:113.917782,lat:22.309450,east:1350,north:760,height:21.5,scale:1,rz:51,light:1.26,diffuse:2,specular:2,sampleTerrain:true},
{name:"hont4",url:OS+"hont4.glb",lon:113.917782,lat:22.309450,east:820,north:-2520,height:0,scale:.97,rz:51,light:.8,diffuse:2,specular:2,sampleTerrain:true},
{name:"nt1",url:OH+"nt1.glb",lon:140.38536077229068,lat:35.76285320438447,east:20,north:260,height:0,scale:1,rz:90,light:1.02,diffuse:2,specular:2,sampleTerrain:true},
{name:"nt2",url:OH+"nt2.glb",lon:140.38536077229068,lat:35.76285320438447,east:20,north:260,height:0,scale:1,rz:90,light:1.32,diffuse:2,specular:2,sampleTerrain:true},
{name:"nim",url:OH+"nim.glb",lon:139.09610610307647,lat:37.956843302742946,east:1065,north:-408,height:2,scale:.25,rz:182,light:2.61,diffuse:2,specular:2,sampleTerrain:true},
{name:"nit",url:OH+"nit.glb",lon:139.09610610307647,lat:37.956843302742946,east:1450,north:-470,height:0,scale:.4,rz:182,light:1.16,diffuse:2,specular:2,sampleTerrain:true},
{name:"set",url:OH+"set.glb",lon:140.8987893829438,lat:38.13876075331366,east:2660,north:-35,height:18.7,scale:9.75,rz:83,light:.94,diffuse:2,specular:2,sampleTerrain:true},
{name:"wat",url:OH+"wat.glb",lon:141.81514003508113,lat:45.408000117546806,east:-1387,north:-940,height:0,scale:5,rz:-21,light:1.08,diffuse:2,specular:2,sampleTerrain:true},
{name:"kitat",url:OH+"kitat.glb",lon:131.0328002478044,lat:33.85667910469157,east:-95,north:-1895,height:0,scale:1,rz:170,light:1.28,diffuse:2,specular:2,sampleTerrain:true},
{name:"odt",url:OH+"odt.glb",lon:140.38297936080204,lat:40.190290195906165,east:-880,north:565,height:0,scale:1,rz:100,light:1.06,diffuse:2,specular:2,sampleTerrain:true},
{name:"oka",url:OH+"oka.glb",lon:133.84144076542935,lat:34.75006043556158,east:1080,north:1140,height:0,scale:1,rz:-121,light:1.28,diffuse:2,specular:2,sampleTerrain:true},
{name:"ret",url:OH+"ret.glb",lon:141.0430892638247,lat:45.45262401119771,east:-128,north:-32,height:0,scale:1,rz:-90,light:.96,diffuse:2,specular:2,sampleTerrain:true},
{name:"tt",url:OH+"tt.glb",lon:134.15406078706715,lat:35.53065046056082,east:1292,north:-445,height:0,scale:5,rz:3,light:1.28,diffuse:2,specular:2,sampleTerrain:true},
{name:"yot",url:OH+"yot.glb",lon:133.25152925976963,lat:35.498299668442606,east:-620,north:215,height:.3,scale:1,rz:-116,light:.88,diffuse:2,specular:2,sampleTerrain:true},
{name:"chit",url:OH+"chit.glb",lon:141.69342041662944,lat:42.780283481714754,east:-1180,north:785,height:25,scale:1,rz:171,rx:0,ry:0,light:1.41,diffuse:2,specular:2,sampleTerrain:true},
{name:"tatt",url:OH+"tatt.glb",lon:134.7900874654123,lat:35.51244322674,east:-51,north:480,height:2,scale:1,rz:-178,rx:0,ry:0,light:.92,diffuse:2,specular:2,sampleTerrain:true},
{name:"isht",url:OH+"isht.glb",lon:124.23897114779614,lat:24.38870404478861,east:735,north:220,height:2,scale:1.3,rz:36,rx:0,ry:0,light:2.32,diffuse:2,specular:2,sampleTerrain:true},
{name:"izt",url:OH+"izt.glb",lon:132.8805802006096,lat:35.40914994525754,east:485,north:635,height:2,scale:1,rz:60,rx:0,ry:0,light:1.22,diffuse:2,specular:2,sampleTerrain:true},
{name:"iwat",url:OH+"iwat.glb",lon:131.77976047264394,lat:34.67867991049487,east:1615,north:-50,height:2,scale:1,rz:104,rx:0,ry:0,light:.98,diffuse:2,specular:2,sampleTerrain:true},
{name:"amat",url:OH+"amat.glb",lon:129.71696047101372,lat:28.43866997105674,east:-868,north:-775,height:0,scale:9,rz:-154,rx:0,ry:0,light:2.065,diffuse:2,specular:2,sampleTerrain:true},
{name:"komt",url:OH+"komt.glb",lon:136.39374769352497,lat:36.38628675646431,east:1780,north:1730,height:0,scale:1,rz:56,rx:0,ry:0,light:1.34,diffuse:2,specular:2,sampleTerrain:true}
];
window.__airportModels?.destroy?.();
const imagery=new C.UrlTemplateImageryProvider({maximumLevel:30,url:"https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}"});
g.api.setImageryProvider(imagery,false);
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
async function loadOne(s){
s.loading=true;
let model=null;
try{
let pos=aircraftPosition();
if(destroyed||!pos||distance(pos,s.coords)>RADIUS)return;
const ground=s.cfg.sampleTerrain?await terrain(s.coords.lon,s.coords.lat):0;
pos=aircraftPosition();
if(destroyed||!pos||distance(pos,s.coords)>RADIUS)return;
const cfg=s.cfg;
const position=C.Cartesian3.fromDegrees(s.coords.lon,s.coords.lat,ground+cfg.height);
const hpr=new C.HeadingPitchRoll(C.Math.toRadians(cfg.rz||0),C.Math.toRadians(cfg.rx||0),C.Math.toRadians(cfg.ry||0));
const rotation=C.Transforms.headingPitchRollQuaternion(position,hpr);
const modelMatrix=C.Matrix4.fromTranslationQuaternionRotationScale(position,rotation,new C.Cartesian3(cfg.scale,cfg.scale,cfg.scale));
model=await C.Model.fromGltfAsync({url:cfg.url,modelMatrix,scale:1});
pos=aircraftPosition();
if(destroyed||!pos||distance(pos,s.coords)>RADIUS){model.destroy?.();return;}
model.color=new C.Color(cfg.light??1,cfg.light??1,cfg.light??1,1);
if(C.ModelColorBlendMode?.HIGHLIGHT!==undefined){
model.colorBlendMode=C.ModelColorBlendMode.HIGHLIGHT;
model.colorBlendAmount=HIGHLIGHT;
}
model.imageBasedLightingFactor=new C.Cartesian2(cfg.diffuse??1,cfg.specular??REFLECTION);
scene.primitives.add(model);
s.model=model;
model=null;
scene.requestRender();
console.log("[AIRPORT] Loaded:",cfg.name);
}catch(e){
s.retryAt=Date.now()+15000;
if(model&&!model.isDestroyed?.())model.destroy?.();
console.error("[AIRPORT] Failed:",s.cfg.name,e);
}finally{
s.loading=false;
}
}
async function loadNearby(){
if(queueBusy||destroyed)return;
queueBusy=true;
try{
while(!destroyed){
const pos=aircraftPosition();
if(!pos)break;
const next=states.filter(s=>!s.model&&!s.loading&&s.retryAt<=Date.now()&&distance(pos,s.coords)<=RADIUS).sort((a,b)=>distance(pos,a.coords)-distance(pos,b.coords))[0];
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
for(const s of states){
if(s.model&&distance(pos,s.coords)>RADIUS){
scene.primitives.remove(s.model);
s.model=null;
console.log("[AIRPORT] Unloaded:",s.cfg.name);
scene.requestRender();
}
}
if(!queueBusy)loadNearby();
}
const timer=setInterval(update,1500);
window.__airportModels={
get items(){return states.filter(s=>s.model).map(s=>({name:s.cfg.name,model:s.model,lat:s.coords.lat,lon:s.coords.lon}));},
get status(){const pos=aircraftPosition();return states.map(s=>({name:s.cfg.name,loaded:!!s.model,loading:s.loading,distance:pos?Math.round(distance(pos,s.coords)):null}));},
get total(){return states.length;},
get loadedCount(){return states.filter(s=>s.model).length;},
destroy(){
destroyed=true;
clearInterval(timer);
for(const s of states){
if(s.model){scene.primitives.remove(s.model);s.model=null;}
}
scene.requestRender();
console.log("[AIRPORT] Removed");
}
};
update();
console.log("[AIRPORT] Streaming enabled:",RADIUS/1000+"km");
console.log("[AIRPORT] Total models:",configs.length);
console.log("[AIRPORT] OO models:",configs.filter(s=>s.url.startsWith(OH)).length);
})().catch(e=>console.error("[AIRPORT SYSTEM ERROR]",e));