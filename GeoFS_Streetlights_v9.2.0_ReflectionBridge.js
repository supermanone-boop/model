(() => {
'use strict';
const W=window,C=W.Cesium,G=W.geofs;
if(!C||!G?.api?.viewer){console.error('[GeoFS Streetlights] GeoFS/Cesiumが未起動です。');return;}
try{W.__GeoFSStreetlights?.destroy?.();}catch(e){}
const viewer=G.api.viewer,scene=viewer.scene;
const VERSION='9.2.0';
const RAW='https://raw.githubusercontent.com/supermanone-boop/model/main/';
const DB='gftraffic2',STORE='tiles',TTL=14*86400000;
const D2R=Math.PI/180,DAY=86400000,FT=3.280839895;
const LOW_RADIUS=2700,HIGH_RADIUS=4650,LOW_LIMIT=250,HIGH_LIMIT=480,MAX_TILE_EXTRA=1450;
const ROAD=new Set(['motorway','trunk','primary','secondary','tertiary','unclassified','residential','living_street']);
const RANK={motorway:7,trunk:6,primary:5,secondary:4,tertiary:3,unclassified:2,residential:2,living_street:1};
const ASSETS={
 JP_MAIN:'Streetlight_JP_Arterial.glb',JP_WIDE:'Streetlight_JP_Wide.glb',JP_LOCAL:'Streetlight_JP_Local.glb',
 US_MAIN:'Streetlight_US_Cobra.glb',US_LOCAL:'Streetlight_US_Local.glb',
 UK_MAIN:'Streetlight_UK_Arterial.glb',UK_LOCAL:'Streetlight_UK_Local.glb',
 EU:'Streetlight_EU_Modern.glb',MEDIAN:'Streetlight_Median_Double.glb',HIGH:'Streetlight_Highmast.glb'
};
const PROFILES={
 JP:{id:'JP',main:ASSETS.JP_MAIN,wide:ASSETS.JP_WIDE,local:ASSETS.JP_LOCAL,median:ASSETS.MEDIAN,high:ASSETS.HIGH,left:false,cctMain:4000,cctLocal:3500,mainSpace:41,localSpace:28,urbanMotorway:true},
 US:{id:'US',main:ASSETS.US_MAIN,local:ASSETS.US_LOCAL,median:ASSETS.MEDIAN,high:ASSETS.HIGH,left:false,cctMain:4000,cctLocal:3000,mainSpace:44,localSpace:30,urbanMotorway:true},
 UK:{id:'UK',main:ASSETS.UK_MAIN,local:ASSETS.UK_LOCAL,median:ASSETS.MEDIAN,high:ASSETS.HIGH,left:true,cctMain:4000,cctLocal:3000,mainSpace:40,localSpace:25,urbanMotorway:true},
 AUS:{id:'AUS',main:ASSETS.US_MAIN,local:ASSETS.US_LOCAL,median:ASSETS.MEDIAN,high:ASSETS.HIGH,left:true,cctMain:4000,cctLocal:3000,mainSpace:44,localSpace:29,urbanMotorway:true},
 LEFT:{id:'LEFT',main:ASSETS.EU,local:ASSETS.EU,median:ASSETS.MEDIAN,high:ASSETS.HIGH,left:true,cctMain:4000,cctLocal:3000,mainSpace:40,localSpace:28,urbanMotorway:false},
 EU:{id:'EU',main:ASSETS.EU,local:ASSETS.EU,median:ASSETS.MEDIAN,high:ASSETS.HIGH,left:false,cctMain:4000,cctLocal:3000,mainSpace:40,localSpace:28,urbanMotorway:true},
 NORDIC:{id:'NORDIC',main:ASSETS.EU,local:ASSETS.EU,median:ASSETS.MEDIAN,high:ASSETS.HIGH,left:false,cctMain:3000,cctLocal:2700,mainSpace:40,localSpace:28,urbanMotorway:true},
 GLOBAL:{id:'GLOBAL',main:ASSETS.EU,local:ASSETS.EU,median:ASSETS.MEDIAN,high:ASSETS.HIGH,left:false,cctMain:3500,cctLocal:3000,mainSpace:42,localSpace:30,urbanMotorway:false}
};
let alive=true,working=false,highLOD=false,lastBuildPos=null,lastBuildAt=0,nightLevel=0,lastNightAt=0;
let currentProfile=PROFILES.GLOBAL,currentCountry='';
let lampsCurrent=[],polePrimitives=[],lightPrimitives=[],groundMaterials=[],ledMaterials=[],emitterCollection=null,emitterBillboards=[],reflectionEmitters=[];
let emitterSprites=null,photometricCache=new Map();
let modelPromises=new Map(),timer=0,retryTimer=0,refreshToken=0,poleToken=0;
const bloomStage=scene.postProcessStages?.bloom||null;
const bloomOriginal=bloomStage?{enabled:!!bloomStage.enabled,contrast:bloomStage.contrast,brightness:bloomStage.brightness,delta:bloomStage.delta,sigma:bloomStage.sigma,stepSize:bloomStage.stepSize}:null;
let stats={version:VERSION,roads:0,lamps:0,emitters:0,billboards:0,median:0,highmast:0,models:0,altitudeFt:0,lod:'models',country:'GLOBAL',bloom:false,cameraSwipeFix:false,cameraZoomBoost:false};
const cameraPatch={controls:null,camera:null,rotateOriginal:null,rotatePatched:null,dragOriginal:null,dragPatched:null,increaseOriginal:null,increasePatched:null,decreaseOriginal:null,decreasePatched:null,touchTarget:null,touchHandlers:null,pinch:null,retryTimer:0,retryCount:0,installed:false};
const PINCH_POWER=1.55,ZOOM_STEP_MULTIPLIER=1.45;
const logger=(...a)=>console.info('[GeoFS Streetlights '+VERSION+']',...a);
function player(){
 const p=G.aircraft?.instance?.llaLocation;if(!p||!Number.isFinite(+p[0])||!Number.isFinite(+p[1]))return null;
 const v=G.animation?.values?.altitude;
 const alt=v!==undefined&&v!==null&&Number.isFinite(Number(v))?Number(v)*FT:(Number.isFinite(+p[2])?+p[2]*FT:0);
 return {lat:+p[0],lon:+p[1],altFt:Math.max(0,alt)};
}
function distM(a,b){const lat=(a.lat+b.lat)*.5*D2R;return Math.hypot((b.lon-a.lon)*111320*Math.cos(lat),(b.lat-a.lat)*110540);}
function llToXY(lat,lon,o,kx){return {x:(lon-o.lon)*kx,y:(lat-o.lat)*110540};}
function xyToLL(x,y,o,kx){return {lat:o.lat+y/110540,lon:o.lon+x/kx};}
function clamp(v,a,b){return Math.max(a,Math.min(b,v));}
function keyInfo(key){
 if(typeof key!=='string')return null;let m=/^v(\d+)\/(\d+)\/(\d+)$/.exec(key);
 if(m){const z=+m[1],x=+m[2],y=+m[3],n=2**z,lon=(x+.5)/n*360-180,latY=v=>Math.atan(Math.sinh(Math.PI*(1-2*v/n)))/D2R,lat=latY(y+.5),north=latY(y),south=latY(y+1);return {lat,lon,half:Math.hypot((360/n)*111320*Math.cos(lat*D2R)*.5,Math.max(Math.abs(lat-north),Math.abs(lat-south))*110540)};}
 m=/^(near|main|local):(-?\d+),(-?\d+)$/.exec(key);
 if(m){const size=m[1]==='main'?.10:m[1]==='near'?.03:.025,ix=+m[2],iy=+m[3],lat=(iy+.5)*size,lon=(ix+.5)*size;return {lat,lon,half:Math.hypot(size*110540*.5,size*111320*Math.cos(lat*D2R)*.5)};}
 return null;
}
function wayFingerprint(w){const p=w.pts,n=p.length,a=p[0],b=p[n-1],m=p[n>>1],q=v=>Math.round(+v*1e5);return [w.id??'',w.cls,n,q(a[0]),q(a[1]),q(m[0]),q(m[1]),q(b[0]),q(b[1])].join('|');}
function collectRoads(center,radius){
 return new Promise((resolve,reject)=>{
  let req;try{req=indexedDB.open(DB,1);}catch(e){reject(e);return;}
  req.onupgradeneeded=e=>{try{e.target.transaction.abort();}catch(_){}reject(new Error('LivingWorldの道路DBがまだ作成されていません'));};
  req.onerror=()=>reject(req.error||new Error('LivingWorld IndexedDBを開けません'));
  req.onblocked=()=>reject(new Error('LivingWorld IndexedDBが他の処理でロックされています'));
  req.onsuccess=()=>{
   const db=req.result;if(!db.objectStoreNames.contains(STORE)){db.close();resolve([]);return;}
   let tx,store;try{tx=db.transaction(STORE,'readonly');store=tx.objectStore(STORE);}catch(e){db.close();reject(e);return;}
   const out=[],seen=new Set(),now=Date.now(),reach=radius+MAX_TILE_EXTRA;let failed=false;
   tx.oncomplete=()=>{db.close();resolve(out);};
   tx.onerror=tx.onabort=()=>{db.close();if(failed)reject(new Error('道路データの読み込みに失敗'));else resolve(out);};
   const keys=store.getAllKeys();keys.onerror=()=>{failed=true;try{tx.abort();}catch(e){db.close();reject(e);}};
   keys.onsuccess=()=>{for(const key of keys.result||[]){const k=keyInfo(key);if(!k||distM(center,k)>reach+k.half)continue;const get=store.get(key);get.onsuccess=()=>{
    const rec=get.result;if(!rec||!rec.ways||(rec.t&&now-rec.t>TTL))return;
    const add=w=>{if(!w||!Array.isArray(w.pts)||w.pts.length<2||!ROAD.has(w.cls)||(w.kind&&w.kind!=='road'))return;if(!w.pts.every(p=>Array.isArray(p)&&Number.isFinite(+p[0])&&Number.isFinite(+p[1])))return;const fp=wayFingerprint(w);if(!seen.has(fp)){seen.add(fp);out.push(w);}};
    if(Array.isArray(rec.ways))rec.ways.forEach(add);else if(rec.ways&&typeof rec.ways==='object'){(rec.ways.main||[]).forEach(add);(rec.ways.local||[]).forEach(add);}
   };}}
  };
 });
}
function resolveCountry(center){
 // Local coordinate-to-region lookup: no simulator coordinates are transmitted to a geocoding service.
 const lat=center.lat,lon=center.lon;let p=PROFILES.GLOBAL,cc='GLOBAL';
 if(lat>=24&&lat<=46&&lon>=122&&lon<=154){p=PROFILES.JP;cc='JP_REGION';}
 else if(lat>=15&&lat<=72&&lon>=-170&&lon<=-50){p=PROFILES.US;cc='NORTH_AMERICA';}
 else if(lat>=49.5&&lat<=60&&lon>=-11.5&&lon<=2.5){p=PROFILES.UK;cc='UK_IRELAND';}
 else if(lat>=55&&lat<=72&&lon>=4&&lon<=32){p=PROFILES.NORDIC;cc='NORDIC_REGION';}
 else if(lat>=35&&lat<=71&&lon>=-12&&lon<=32){p=PROFILES.EU;cc='EUROPE_REGION';}
 else if(lat>=-45&&lat<=-10&&lon>=112&&lon<=154){p=PROFILES.AUS;cc='AUSTRALASIA';}
 else if(lat>=-48&&lat<=-33&&lon>=165&&lon<=180){p=PROFILES.AUS;cc='NEW_ZEALAND';}
 else if(lat>=-35&&lat<=-22&&lon>=16&&lon<=33){p=PROFILES.LEFT;cc='SOUTH_AFRICA_REGION';}
 else if(lat>=6&&lat<=36&&lon>=68&&lon<=98){p=PROFILES.LEFT;cc='INDIA_REGION';}
 currentCountry=cc;currentProfile=p;stats.country=p.id;return p;
}
function prepareWays(raw,center,kx){
 const out=[];for(const source of raw){if(source.bridge||source.tunnel)continue;const pts=[];
  for(const p of source.pts){const lat=+p[0],lon=+p[1];if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>85||Math.abs(lon)>180)continue;const prev=pts[pts.length-1];if(!prev||distM({lat,lon},prev)>.65)pts.push({lat,lon,...llToXY(lat,lon,center,kx)});}
  if(pts.length<2)continue;const cum=[0];let len=0;for(let i=1;i<pts.length;i++){len+=Math.hypot(pts[i].x-pts[i-1].x,pts[i].y-pts[i-1].y);cum.push(len);}if(len<18)continue;
  const lanes=clamp(Math.round(+source.lanes||1),1,5),widthText=String(source.width||'').trim().toLowerCase(),widthValue=typeof source.width==='number'?source.width:parseFloat(widthText.replace(/[^0-9.]/g,'')),rawWidth=typeof source.width==='number'?source.width:((widthText.indexOf('ft')>=0||widthText.indexOf('feet')>=0||widthText.indexOf("'")>=0)?widthValue*.3048:widthValue),baseWidth=lanes*(source.oneway?1:2)*3.25,roadWidth=Number.isFinite(rawWidth)&&rawWidth>=2&&rawWidth<=60?rawWidth:clamp(baseWidth+(source.oneway?1.2:2.0),4.8,34);out.push({source,pts,cum,len,lanes,roadWidth,oneway:!!source.oneway,cls:source.cls,lit:String(source.lit??'').trim().toLowerCase(),rank:RANK[source.cls]||0,id:source.id,nodes:Array.isArray(source.nodes)?source.nodes:[]});
 }return out;
}
function pointAt(w,s){s=clamp(s,0,w.len);let lo=0,hi=w.cum.length-1;while(lo<hi-1){const m=(lo+hi)>>1;if(w.cum[m]<=s)lo=m;else hi=m;}const a=w.pts[lo],b=w.pts[lo+1],seg=w.cum[lo+1]-w.cum[lo],t=seg>0?(s-w.cum[lo])/seg:0,dx=b.x-a.x,dy=b.y-a.y,L=Math.hypot(dx,dy)||1;return {x:a.x+dx*t,y:a.y+dy*t,lat:a.lat+(b.lat-a.lat)*t,lon:a.lon+(b.lon-a.lon)*t,tx:dx/L,ty:dy/L};}
function urbanFactor(ways){let local=0,main=0;for(const w of ways){if(['residential','living_street','unclassified','tertiary'].includes(w.cls))local+=w.len;else main+=w.len;}return clamp((local+main*.2)/52000,0,1);}
function spacingFor(w,p,urban){
 const total=w.lanes*(w.oneway?1:2),local=['residential','living_street','unclassified'].includes(w.cls);
 if(w.lit==='no')return 0;
 if(w.cls==='motorway'&&urban<.13&&w.lit!=='yes')return 0;
 let v=local?p.localSpace:p.mainSpace;
 if(w.cls==='motorway')v=Math.max(52,p.mainSpace*1.28);
 else if(w.cls==='trunk')v=p.mainSpace*1.12;
 else if(w.cls==='secondary')v=p.mainSpace*.94;
 else if(w.cls==='tertiary')v=p.localSpace*1.16;
 else if(w.cls==='living_street')v=p.localSpace*.82;
 else if(w.cls==='unclassified')v=p.localSpace*1.12;
 if(total>=6)v*=.93;else if(total>=4)v*=.97;
 if(w.lit==='yes')v*=.90;else if(w.lit==='limited')v*=1.22;
 if(urban<.18&&local&&w.lit!=='yes')return 0;
 if(urban<.28&&['tertiary','unclassified'].includes(w.cls))v*=1.35;
 return clamp(v,19,72);
}
function segmentGrid(ways){
 const grid=new Map(),segments=[],cell=(x,y)=>Math.floor(x/90)+':'+Math.floor(y/90);
 for(let wi=0;wi<ways.length;wi++){const w=ways[wi];if(!w.oneway)continue;for(let j=0;j<w.pts.length-1;j++){const a=w.pts[j],b=w.pts[j+1],dx=b.x-a.x,dy=b.y-a.y,L=Math.hypot(dx,dy);if(L<5)continue;const si=segments.length;segments.push({wi,j,a,b,dx,dy,L,ux:dx/L,uy:dy/L});const n=Math.max(1,Math.ceil(L/35)),used=new Set();for(let s=0;s<=n;s++){const t=s/n,k=cell(a.x+dx*t,a.y+dy*t);if(used.has(k))continue;used.add(k);let arr=grid.get(k);if(!arr)grid.set(k,arr=[]);arr.push(si);}}}
 return {grid,segments};
}
function pairedCandidates(ways,profile,center,kx,urban,add){
 const {grid,segments}=segmentGrid(ways),paired=new Map(),cosLim=Math.cos(18*D2R),getCell=(x,y)=>[Math.floor(x/90),Math.floor(y/90)];
 const mark=(i,s)=>{let a=paired.get(i);if(!a)paired.set(i,a=[]);a.push(s);};
 for(let wi=0;wi<ways.length;wi++){const w=ways[wi];if(!w.oneway)continue;const spacing=spacingFor(w,profile,urban);if(!spacing)continue;
  for(let s=spacing*.5;s<w.len;s+=spacing){const p=pointAt(w,s),[cx,cy]=getCell(p.x,p.y),seen=new Set();let best=null,bestD=Infinity;
   for(let gx=cx-1;gx<=cx+1;gx++)for(let gy=cy-1;gy<=cy+1;gy++){const arr=grid.get(gx+':'+gy);if(!arr)continue;for(const sid of arr){if(seen.has(sid))continue;seen.add(sid);const seg=segments[sid],wj=seg.wi;if(wj<=wi)continue;const o=ways[wj];if(!o.oneway||Math.abs(w.rank-o.rank)>1||String(w.id??'')===String(o.id??''))continue;const parallel=Math.abs(p.tx*seg.ux+p.ty*seg.uy);if(parallel<cosLim)continue;const minSep=Math.max(8,(w.lanes+o.lanes)*2.55+2.2),l2=seg.L*seg.L,proj=((p.x-seg.a.x)*seg.dx+(p.y-seg.a.y)*seg.dy)/l2,t=clamp(proj,0,1),qx=seg.a.x+seg.dx*t,qy=seg.a.y+seg.dy*t,dot=p.tx*seg.ux+p.ty*seg.uy,d=Math.hypot(qx-p.x,qy-p.y);if(dot> -cosLim||d<minSep||d>16.5||d>=bestD)continue;best={seg,other:o,otherS:o.cum[seg.j]+t*seg.L,qx,qy,d};bestD=d;}}
   if(best){const mx=(p.x+best.qx)*.5,my=(p.y+best.qy)*.5,ll=xyToLL(mx,my,center,kx),heading=Math.atan2(p.y-my,p.x-mx);add(ll.lat,ll.lon,heading,true,w,spacing);mark(wi,s);mark(best.seg.wi,best.otherS);}
  }
 }
 for(const a of paired.values())a.sort((x,y)=>x-y);return paired;
}
function nearPaired(list,s,tol){if(!list?.length)return false;let lo=0,hi=list.length;while(lo<hi){const m=(lo+hi)>>1;if(list[m]<s)lo=m+1;else hi=m;}return (lo<list.length&&Math.abs(list[lo]-s)<=tol)||(lo>0&&Math.abs(list[lo-1]-s)<=tol);}
function assetForWay(w,p){const local=['residential','living_street','unclassified'].includes(w.cls);if(local)return p.local;if(p.wide&&w.lanes>=2)return p.wide;return p.main;}
function headSpecs(asset){
 const H={
 'Streetlight_JP_Arterial.glb':[[2.15,0,10.12]],'Streetlight_JP_Wide.glb':[[2.15,0,12.12]],'Streetlight_JP_Local.glb':[[.99,0,6.48]],
 'Streetlight_US_Cobra.glb':[[2.93,0,12.12]],'Streetlight_US_Local.glb':[[.99,0,7.98]],
 'Streetlight_UK_Local.glb':[[.10,0,5.78]],'Streetlight_UK_Arterial.glb':[[1.27,0,10.02]],
 'Streetlight_EU_Modern.glb':[[1.42,0,8.52]],
 'Streetlight_Median_Double.glb':[[-5.82,0,12.20],[5.82,0,12.20]],
 'Streetlight_Highmast.glb':[[-2.6,0,24.68],[2.6,0,24.68],[0,-2.6,24.68],[0,2.6,24.68]]
 };return H[asset]||[[1,0,8]];
}
function makeCandidates(raw,center,profile,radius,limit){
 const kx=111320*Math.max(.05,Math.cos(center.lat*D2R)),ways=prepareWays(raw,center,kx),urban=urbanFactor(ways),all=[],grid=new Map();
 function lampCCT(lat,lon,base){const h=Math.sin(lat*127.1+lon*311.7)*43758.5453,n=h-Math.floor(h);return clamp(Math.round((base+(n-.5)*220)/100)*100,2700,5000);}
 function add(lat,lon,heading,dual,way,spacing,highmast=false){if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>85)return;const d=distM(center,{lat,lon});if(d>radius)return;const xy=llToXY(lat,lon,center,kx),gx=Math.floor(xy.x/12),gy=Math.floor(xy.y/12);for(let x=gx-1;x<=gx+1;x++)for(let y=gy-1;y<=gy+1;y++){const arr=grid.get(x+':'+y);if(arr)for(const q of arr){const sep=Math.hypot(q.x-xy.x,q.y-xy.y);if(highmast&&sep<18&&!q.dual&&!q.highmast){const oldKey=Math.floor(q.x/12)+':'+Math.floor(q.y/12),oldArr=grid.get(oldKey);if(oldArr){const at=oldArr.indexOf(q);if(at>=0)oldArr.splice(at,1);}q.lat=lat;q.lon=lon;q.distance=d;q.x=xy.x;q.y=xy.y;q.heading=0;q.highmast=true;q.asset=profile.high;q.heads=headSpecs(profile.high);q.cct=lampCCT(lat,lon,profile.cctMain);q.spacing=180;q.lanes=0;q.roadWidth=0;q.cls='junction';const newKey=gx+':'+gy;let newArr=grid.get(newKey);if(!newArr)grid.set(newKey,newArr=[]);newArr.push(q);return;}if(sep<8)return;}}
  const local=way&&['residential','living_street','unclassified'].includes(way.cls),asset=highmast?profile.high:(dual?profile.median:assetForWay(way,profile));const q={lat,lon,heading,distance:d,x:xy.x,y:xy.y,dual,highmast,asset,cct:lampCCT(lat,lon,local?profile.cctLocal:profile.cctMain),spacing:spacing||38,lanes:way?way.lanes:0,roadWidth:way?way.roadWidth:0,cls:way?way.cls:'junction',heads:headSpecs(asset)};all.push(q);const key=gx+':'+gy;let a=grid.get(key);if(!a)grid.set(key,a=[]);a.push(q);
 }
 const paired=pairedCandidates(ways,profile,center,kx,urban,add);
 for(let wi=0;wi<ways.length;wi++){const w=ways[wi],spacing=spacingFor(w,profile,urban);if(!spacing)continue;const total=w.lanes*(w.oneway?1:2),pairedList=paired.get(wi),asset=assetForWay(w,profile);let station=0;
  for(let s=spacing*.5;s<w.len;s+=spacing,station++){if(nearPaired(pairedList,s,spacing*.58))continue;const p=pointAt(w,s),leftE=-p.ty,leftN=p.tx;let sides;if(total>=5)sides=[-1,1];else if(total>=3)sides=[station%2===0?1:-1];else sides=[profile.left?1:-1];
   const halfWidth=w.roadWidth*.5,shoulder=['motorway','trunk'].includes(w.cls)?3.3:2.25,offset=clamp(halfWidth+shoulder,4.4,18.5);
   for(const side of sides){const e=leftE*side*offset,n=leftN*side*offset,ll=xyToLL(p.x+e,p.y+n,center,kx),toRoadE=-leftE*side,toRoadN=-leftN*side,heading=Math.atan2(toRoadN,toRoadE);add(ll.lat,ll.lon,heading,false,w,spacing);}
  }
 }
 // True shared OSM node IDs identify real intersections; high-masts are limited to large junctions.
 const junctions=new Map();for(const w of ways){if(w.nodes.length!==w.pts.length||w.rank<5)continue;for(let i=0;i<w.nodes.length;i++){const id=w.nodes[i];if(id===undefined||id===null)continue;let rec=junctions.get(String(id));if(!rec)junctions.set(String(id),rec={ways:new Set(),pt:w.pts[i]});rec.ways.add(String(w.id??wayFingerprint(w)));}}
 for(const rec of junctions.values())if(rec.ways.size>=4&&urban>.30){add(rec.pt.lat,rec.pt.lon,0,false,null,180,true);}
 all.sort((a,b)=>a.distance-b.distance);return {items:all.slice(0,limit),roads:ways.length,urban};
}
async function sampleHeights(items){
 const provider=viewer.terrainProvider;if(typeof C.sampleTerrainMostDetailed==='function'&&provider){try{for(let i=0;i<items.length;i+=100){const part=items.slice(i,i+100),pos=part.map(q=>C.Cartographic.fromDegrees(q.lon,q.lat)),values=await C.sampleTerrainMostDetailed(provider,pos);for(let j=0;j<part.length;j++){let h=values?.[j]?.height;if(!Number.isFinite(h)){try{h=scene.globe.getHeight(pos[j]);}catch(e){h=0;}}part[j].height=Number.isFinite(h)?h:0;}}return;}catch(e){logger('terrain sample fallback',e?.message||e);}}
 for(const q of items){try{const h=scene.globe.getHeight(C.Cartographic.fromDegrees(q.lon,q.lat));q.height=Number.isFinite(h)?h:0;}catch(e){q.height=0;}}
}
function kelvinRGB(k){const t=clamp(k,1800,6500)/100,r=t<=66?255:329.698727446*Math.pow(t-60,-.1332047592),g=t<=66?99.4708025861*Math.log(t)-161.1195681661:288.1221695283*Math.pow(t-60,-.0755148492),b=t>=66?255:t<=19?0:138.5177312231*Math.log(t-10)-305.044792731;return [clamp(r/255,0,1),clamp(g/255,0,1),clamp(b/255,0,1)];}
function surfaceTexture(seed,rough,metal){const c=document.createElement('canvas');c.width=256;c.height=256;const x=c.getContext('2d');if(!x)throw new Error('Canvas unavailable');const im=x.createImageData(256,256),d=im.data;for(let y=0;y<256;y++)for(let xx=0;xx<256;xx++){const u=xx/256,v=y/256,n=Math.sin((u*173+v*91+seed)*Math.PI*2)*.006+Math.sin((u*31-v*47+seed*.3)*Math.PI*2)*.008+Math.sin(v*9*Math.PI*2)*.004,grain=Math.sin((u*127+seed)*Math.PI*2)*.004,shade=clamp(1+(n+grain)*(.65+rough),.94,1.025),i=(y*256+xx)*4,val=Math.round(250*shade);d[i]=val;d[i+1]=Math.round(val*.998);d[i+2]=Math.round(val*.994);d[i+3]=255;}x.putImageData(im,0,0);if(metal>.5){x.globalAlpha=.035;x.strokeStyle='#e7eef0';for(let i=0;i<40;i++){const y=(i*53+seed*13)%256;x.beginPath();x.moveTo(0,y);x.lineTo(256,y+1);x.stroke();}x.globalAlpha=1;}return c;}
function makeAppearance(mat,cct,seed){
 const pbr=mat.pbrMetallicRoughness||{},factor=pbr.baseColorFactor||[1,1,1,1],metal=clamp(Number(pbr.metallicFactor)||0,0,1),rough=clamp(Number.isFinite(pbr.roughnessFactor)?pbr.roughnessFactor:.5,.05,1),em=mat.emissiveFactor||[0,0,0],isLED=em.some(v=>v>.02),tex=surfaceTexture(seed,rough,metal),rgb=kelvinRGB(cct),baseColor=new C.Color(factor[0],factor[1],factor[2],factor[3]??1),emissionColor=isLED?new C.Color(rgb[0]*Math.max(.5,em[0]*1.8),rgb[1]*Math.max(.5,em[1]*1.8),rgb[2]*Math.max(.5,em[2]*1.8),1):new C.Color(0,0,0,1);
 const uniform={image:tex,baseColor,emissionColor,specularLevel:clamp(.06+metal*.48+(1-rough)*.10,.05,.75),shine:clamp(12+(1-rough)*96,8,120),lightLevel:isLED?nightLevel*1.85:0};
 const material=new C.Material({fabric:{uniforms:uniform,components:{diffuse:'texture(image, materialInput.st).rgb * baseColor.rgb',specular:'specularLevel',shininess:'shine',emission:'emissionColor.rgb * lightLevel'}}});
 return new C.MaterialAppearance({material,materialSupport:C.MaterialAppearance.MaterialSupport.TEXTURED,flat:false,closed:true,translucent:false,faceForward:false,renderState:{depthTest:{enabled:true},depthMask:true,cull:{enabled:true,face:C.CullFace.BACK}}});
}
function parseGLB(buffer,asset,cct){
 const bytes=new Uint8Array(buffer);if(bytes.length<20)throw new Error(asset+' is truncated');const dv=new DataView(buffer);if(dv.getUint32(0,true)!==0x46546c67||dv.getUint32(4,true)!==2||dv.getUint32(8,true)!==bytes.length)throw new Error(asset+' has invalid GLB header');let off=12,json=null,bin=null;while(off+8<=bytes.length){const n=dv.getUint32(off,true),type=dv.getUint32(off+4,true),s=off+8,e=s+n;if(e>bytes.length)throw new Error(asset+' chunk overflow');if(type===0x4e4f534a)json=JSON.parse(new TextDecoder().decode(bytes.subarray(s,e)));else if(type===0x004e4942)bin=bytes.slice(s,e);off=e;}
 if(!json||!bin||json.asset?.version!=='2.0'||!Array.isArray(json.meshes)||!Array.isArray(json.accessors)||!Array.isArray(json.bufferViews))throw new Error(asset+' has incomplete GLB content');
 const ab=bin.buffer.slice(bin.byteOffset,bin.byteOffset+bin.byteLength),meshes=[];
 function getAcc(index,components,types){const a=json.accessors[index];if(!a||a.type!==(components===3?'VEC3':components===2?'VEC2':'SCALAR')||!types.includes(a.componentType))throw new Error(asset+' unsupported accessor '+index);const bv=json.bufferViews[a.bufferView];if(!bv||bv.byteStride)throw new Error(asset+' unsupported bufferView');const size=a.componentType===5126||a.componentType===5125?4:a.componentType===5123?2:1,start=(bv.byteOffset||0)+(a.byteOffset||0),end=start+a.count*components*size;if(start<0||end>(bv.byteOffset||0)+bv.byteLength||end>ab.byteLength||start%size)throw new Error(asset+' accessor bounds/alignment error');return {a,start,size};}
 for(const mesh of json.meshes)for(const prim of mesh.primitives||[]){if(prim.mode!==undefined&&prim.mode!==4)throw new Error(asset+' non-triangle primitive');const pi=prim.attributes?.POSITION;if(pi===undefined)continue;const pv=getAcc(pi,3,[5126]),pos=new Float32Array(ab,pv.start,pv.a.count*3).slice();if(!pos.length||pos.some(v=>!Number.isFinite(v)))throw new Error(asset+' invalid positions');for(let i=0;i<pos.length;i+=3){const x=pos[i],y=pos[i+1],z=pos[i+2];pos[i]=x;pos[i+1]=-z;pos[i+2]=y;}
  const attrs={position:new C.GeometryAttribute({componentDatatype:C.ComponentDatatype.FLOAT,componentsPerAttribute:3,values:pos})};if(prim.attributes.NORMAL!==undefined){const nv=getAcc(prim.attributes.NORMAL,3,[5126]),nor=new Float32Array(ab,nv.start,nv.a.count*3).slice();if(nor.length!==pos.length||nor.some(v=>!Number.isFinite(v)))throw new Error(asset+' invalid normals');for(let i=0;i<nor.length;i+=3){const x=nor[i],y=nor[i+1],z=nor[i+2];nor[i]=x;nor[i+1]=-z;nor[i+2]=y;}attrs.normal=new C.GeometryAttribute({componentDatatype:C.ComponentDatatype.FLOAT,componentsPerAttribute:3,values:nor});}
  if(prim.attributes.TEXCOORD_0!==undefined){const tv=getAcc(prim.attributes.TEXCOORD_0,2,[5126]),uv=new Float32Array(ab,tv.start,tv.a.count*2).slice();if(uv.length!==pos.length/3*2||uv.some(v=>!Number.isFinite(v)))throw new Error(asset+' invalid UVs');attrs.st=new C.GeometryAttribute({componentDatatype:C.ComponentDatatype.FLOAT,componentsPerAttribute:2,values:uv});}
  if(!attrs.st)throw new Error(asset+' missing TEXCOORD_0');let indices;if(prim.indices!==undefined){const a=json.accessors[prim.indices],v=getAcc(prim.indices,1,[5121,5123,5125]);indices=a.componentType===5125?new Uint32Array(ab,v.start,a.count).slice():a.componentType===5123?new Uint16Array(ab,v.start,a.count).slice():new Uint8Array(ab,v.start,a.count).slice();}else{indices=new Uint16Array(pos.length/3);for(let i=0;i<indices.length;i++)indices[i]=i;}
  if(indices.length%3)throw new Error(asset+' index count is not triangles');for(const i of indices)if(i>=pos.length/3)throw new Error(asset+' index outside POSITION');const geom=new C.Geometry({attributes:attrs,indices,primitiveType:C.PrimitiveType.TRIANGLES,boundingSphere:C.BoundingSphere.fromVertices(pos)});const material=json.materials?.[prim.material]||{};const led=(material.emissiveFactor||[0,0,0]).some(v=>v>.02);meshes.push({geometry:geom,appearance:makeAppearance(material,cct,meshes.length+1),led});
 }
 if(!meshes.length)throw new Error(asset+' has no displayable primitives');return {meshes};
}
function getModel(asset,cct){const key=asset+'|'+cct;if(modelPromises.has(key))return modelPromises.get(key);const p=fetch(RAW+encodeURIComponent(asset),{cache:'force-cache'}).then(r=>{if(!r.ok)throw new Error(asset+' HTTP '+r.status);return r.arrayBuffer();}).then(b=>parseGLB(b,asset,cct)).catch(e=>{modelPromises.delete(key);throw e;});modelPromises.set(key,p);return p;}
function matrixFor(q){const base=C.Cartesian3.fromDegrees(q.lon,q.lat,(q.height||0));const enu=C.Transforms.eastNorthUpToFixedFrame(base,C.Ellipsoid.WGS84,new C.Matrix4());const rot=C.Matrix4.fromRotationTranslation(C.Matrix3.fromRotationZ(q.heading,new C.Matrix3()),C.Cartesian3.ZERO,new C.Matrix4());return C.Matrix4.multiply(enu,rot,new C.Matrix4());}
function removeList(list){for(const p of list){try{scene.primitives.remove(p);}catch(e){}}list.length=0;}
function clearPoleDraw(dropCache=false){poleToken++;removeList(polePrimitives);ledMaterials=[];stats.models=0;if(dropCache)modelPromises.clear();}
function clearIllumination(){removeList(lightPrimitives);groundMaterials.length=0;emitterCollection=null;emitterBillboards=[];reflectionEmitters=[];stats.emitters=0;stats.billboards=0;applyBloom();}
let bloomApplied=false;
function restoreBloomParameters(){
 if(!bloomStage||!bloomOriginal)return;
 try{bloomStage.contrast=bloomOriginal.contrast;bloomStage.brightness=bloomOriginal.brightness;bloomStage.delta=bloomOriginal.delta;bloomStage.sigma=bloomOriginal.sigma;bloomStage.stepSize=bloomOriginal.stepSize;}catch(e){}
 bloomApplied=false;
}
function applyBloom(){
 if(!bloomStage)return;
 try{
  const qualityAllows=G.api?.renderingSettings?.screenEffects!==false;
  const active=qualityAllows&&nightLevel>.025&&emitterBillboards.length>0;
  if(active){
   bloomStage.contrast=76;
   bloomStage.brightness=-.08;
   bloomStage.delta=1;
   bloomStage.sigma=1.65;
   bloomStage.stepSize=1.0;
   bloomStage.enabled=true;
   bloomApplied=true;
  }else{
   if(bloomApplied)restoreBloomParameters();
   bloomStage.enabled=!!bloomOriginal?.enabled;
  }
  stats.bloom=!!bloomStage.enabled;
 }catch(e){stats.bloom=false;}
}
function restoreBloom(){
 if(!bloomStage||!bloomOriginal)return;
 restoreBloomParameters();
 try{bloomStage.enabled=bloomOriginal.enabled;}catch(e){}
 stats.bloom=!!bloomOriginal.enabled;
}
function clearDraw(){clearPoleDraw();clearIllumination();}
async function buildPoleModels(items){
 clearPoleDraw();if(highLOD||!alive||!items.length)return;const token=++poleToken,groups=new Map();for(const q of items){if(!q.asset)continue;const k=q.asset+'|'+q.cct;let a=groups.get(k);if(!a)groups.set(k,a={asset:q.asset,cct:q.cct,items:[]});a.items.push(q);}
 for(const group of groups.values()){
  let model;try{model=await getModel(group.asset,group.cct);}catch(e){console.error('[GeoFS Streetlights] Model load failed:',e.message);continue;}
  if(!alive||highLOD||token!==poleToken)return;
  for(const mesh of model.meshes){try{const instances=group.items.map(q=>new C.GeometryInstance({geometry:mesh.geometry,modelMatrix:matrixFor(q)}));const prim=scene.primitives.add(new C.Primitive({geometryInstances:instances,appearance:mesh.appearance,asynchronous:true,releaseGeometryInstances:true,allowPicking:false}));polePrimitives.push(prim);if(mesh.led)ledMaterials.push(mesh.appearance.material);}catch(e){logger('pole primitive unavailable:',group.asset,e?.message||e);}}
 }
 stats.models=polePrimitives.length;
}
function photometricTexture(kelvin){
 const key=Math.round(kelvin/100)*100;if(photometricCache.has(key))return photometricCache.get(key);
 const c=document.createElement('canvas');c.width=384;c.height=384;const x=c.getContext('2d');if(!x)return null;
 const im=x.createImageData(384,384),d=im.data,rgb=kelvinRGB(key);
 for(let y=0;y<384;y++)for(let xx=0;xx<384;xx++){
  const u=(xx-191.5)/191.5,v=(y-191.5)/191.5;
  const broad=Math.exp(-((u/.96)**2+(v/.82)**2)*1.42);
  const forwardThrow=Math.exp(-((u/.48)**2+((v-.19)/.76)**2)*1.72);
  const hotSpot=Math.exp(-((u/.17)**2+((v+.035)/.25)**2)*1.85);
  const lateral=Math.exp(-(((Math.abs(u)-.52)/.28)**2)-(((v-.08)/.67)**2));
  const backSpill=Math.exp(-((u/.34)**2+((v+.48)/.30)**2)*2.2);
  const edge=clamp(1-Math.max(Math.abs(u),Math.abs(v))**7,0,1);
  const a=clamp((.085*broad+.215*forwardThrow+.240*hotSpot+.038*lateral+.018*backSpill)*edge,0,.56),i=(y*384+xx)*4;
  d[i]=Math.round(rgb[0]*255);d[i+1]=Math.round(rgb[1]*255);d[i+2]=Math.round(rgb[2]*255);d[i+3]=Math.round(a*255);
 }
 x.putImageData(im,0,0);photometricCache.set(key,c);return c;
}
function spillPolygon(q,head,spacing){const width=clamp((q.roadWidth||q.lanes*3.25)+2.8,6,26),length=clamp(spacing*.54,11,27),pts=[],cs=Math.cos(q.heading),sn=Math.sin(q.heading),kx=111320*Math.max(.05,Math.cos(q.lat*D2R));for(let i=0;i<40;i++){const a=i/40*Math.PI*2,lx=head[0]+Math.cos(a)*width*.5,ly=head[1]+Math.sin(a)*length,e=lx*cs-ly*sn,n=lx*sn+ly*cs,lat=q.lat+n/110540,lon=q.lon+e/kx;pts.push(C.Cartesian3.fromDegrees(lon,lat));}return new C.PolygonGeometry({polygonHierarchy:new C.PolygonHierarchy(pts),perPositionHeight:false,vertexFormat:C.MaterialAppearance.MaterialSupport.TEXTURED.vertexFormat});}
function headWorld(q,head){return C.Matrix4.multiplyByPoint(matrixFor(q),new C.Cartesian3(head[0],head[1],head[2]),new C.Cartesian3());}
function makeEmitterSprite(){
 if(emitterSprites)return emitterSprites;
 function canvas(draw){const c=document.createElement('canvas');c.width=256;c.height=256;const x=c.getContext('2d');if(!x)return null;x.clearRect(0,0,256,256);draw(x);return c;}
 const halo=canvas(x=>{
  const g=x.createRadialGradient(128,128,2,128,128,124);
  g.addColorStop(0,'rgba(255,255,255,0.19)');g.addColorStop(.055,'rgba(255,255,255,0.16)');g.addColorStop(.18,'rgba(255,255,255,0.085)');g.addColorStop(.40,'rgba(255,255,255,0.032)');g.addColorStop(.72,'rgba(255,255,255,0.008)');g.addColorStop(1,'rgba(255,255,255,0)');
  x.fillStyle=g;x.fillRect(0,0,256,256);
  x.save();x.translate(128,128);x.scale(1.22,.76);const e=x.createRadialGradient(0,0,3,0,0,112);e.addColorStop(0,'rgba(255,255,255,0.09)');e.addColorStop(.30,'rgba(255,255,255,0.034)');e.addColorStop(1,'rgba(255,255,255,0)');x.fillStyle=e;x.fillRect(-120,-120,240,240);x.restore();
 });
 const aura=canvas(x=>{
  const g=x.createRadialGradient(128,128,0,128,128,94);
  g.addColorStop(0,'rgba(255,255,255,0.72)');g.addColorStop(.055,'rgba(255,255,255,0.58)');g.addColorStop(.18,'rgba(255,255,255,0.34)');g.addColorStop(.40,'rgba(255,255,255,0.12)');g.addColorStop(.68,'rgba(255,255,255,0.025)');g.addColorStop(1,'rgba(255,255,255,0)');
  x.fillStyle=g;x.fillRect(0,0,256,256);
  x.save();x.translate(128,128);x.scale(1,.72);const h=x.createRadialGradient(0,0,0,0,0,60);h.addColorStop(0,'rgba(255,255,255,0.30)');h.addColorStop(.36,'rgba(255,255,255,0.10)');h.addColorStop(1,'rgba(255,255,255,0)');x.fillStyle=h;x.fillRect(-64,-64,128,128);x.restore();
 });
 const core=canvas(x=>{
  const g=x.createRadialGradient(128,128,0,128,128,52);
  g.addColorStop(0,'rgba(255,255,255,1)');g.addColorStop(.07,'rgba(255,255,255,1)');g.addColorStop(.18,'rgba(255,255,255,0.96)');g.addColorStop(.36,'rgba(255,255,255,0.62)');g.addColorStop(.62,'rgba(255,255,255,0.17)');g.addColorStop(1,'rgba(255,255,255,0)');
  x.fillStyle=g;x.fillRect(72,72,112,112);
  const h=x.createRadialGradient(128,128,0,128,128,18);h.addColorStop(0,'rgba(255,255,255,1)');h.addColorStop(.40,'rgba(255,255,255,1)');h.addColorStop(1,'rgba(255,255,255,0)');x.fillStyle=h;x.fillRect(108,108,40,40);
 });
 if(!halo||!aura||!core)return null;
 emitterSprites={halo,aura,core};return emitterSprites;
}
function buildIllumination(items){
 clearIllumination();if(!items.length)return;
 const rgbGroups=new Map(),emitters=[],sprites=makeEmitterSprite();
 for(const q of items){for(const head of q.heads){const pos=headWorld(q,head),rgb=kelvinRGB(q.cct);emitters.push({position:pos,rgb,cct:q.cct,highmast:!!q.highmast});if(!highLOD&&!q.highmast){let a=rgbGroups.get(q.cct);if(!a)rgbGroups.set(q.cct,a=[]);a.push(spillPolygon(q,[head[0],head[1]],q.spacing));}}}reflectionEmitters=emitters;
 // Photometric ground spill is terrain-conforming and fades with solar elevation.
 let groundSupported=false;try{groundSupported=!highLOD&&!!C.GroundPrimitive&&typeof C.GroundPrimitive.isSupported==='function'&&C.GroundPrimitive.isSupported(scene)&&typeof C.GroundPrimitive.supportsMaterials==='function'&&C.GroundPrimitive.supportsMaterials(scene)&&!!C.MaterialAppearance?.MaterialSupport?.TEXTURED;}catch(e){logger('ground-light capability check failed:',e?.message||e);}
 if(groundSupported){
  for(const [cct,geoms] of rgbGroups){try{const image=photometricTexture(cct);if(!image)continue;const mat=new C.Material({fabric:{uniforms:{image,intensity:nightLevel*1.35},components:{diffuse:'texture(image, materialInput.st).rgb * 0.095',emission:'texture(image, materialInput.st).rgb * intensity',alpha:'texture(image, materialInput.st).a * min(intensity, 1.0)'}}});const app=new C.MaterialAppearance({material:mat,materialSupport:C.MaterialAppearance.MaterialSupport.TEXTURED,flat:true,closed:false,translucent:true,faceForward:true,renderState:{depthTest:{enabled:true},depthMask:false,blending:C.BlendingState.ALPHA_BLEND,cull:{enabled:false}}});const instances=geoms.map(geometry=>new C.GeometryInstance({geometry}));const gp=scene.primitives.add(new C.GroundPrimitive({geometryInstances:instances,appearance:app,classificationType:C.ClassificationType.BOTH,asynchronous:true,releaseGeometryInstances:true,allowPicking:false}));lightPrimitives.push(gp);groundMaterials.push(mat);}catch(e){logger('ground light patch unavailable:',e?.message||e);}}
 }
 if(!sprites||!C.BillboardCollection){logger('BillboardCollection or Canvas unavailable; soft photometric ground lighting remains available.');applyBloom();return;}
 emitterCollection=scene.primitives.add(new C.BillboardCollection());
 const scales=highLOD?{
  halo:new C.NearFarScalar(650,.18,75000,.024),aura:new C.NearFarScalar(650,.27,75000,.036),core:new C.NearFarScalar(650,.46,75000,.060)
 }:{
  halo:new C.NearFarScalar(28,.28,12000,.027),aura:new C.NearFarScalar(28,.40,12000,.047),core:new C.NearFarScalar(28,.56,12000,.078)
 };
 const fade=highLOD?new C.NearFarScalar(650,.86,100000,.10):new C.NearFarScalar(28,.84,17000,.05);
 for(const e of emitters){
  const mast=e.highmast?1.24:1;
  const layers=highLOD?[
   {name:'halo',image:sprites.halo,width:58*mast,height:47*mast,alpha:e.highmast?.26:.20},
   {name:'aura',image:sprites.aura,width:24*mast,height:22*mast,alpha:e.highmast?.49:.40},
   {name:'core',image:sprites.core,width:8*mast,height:8*mast,alpha:e.highmast?.98:.95}
  ]:[
   {name:'halo',image:sprites.halo,width:50*mast,height:41*mast,alpha:e.highmast?.19:.14},
   {name:'aura',image:sprites.aura,width:22*mast,height:20*mast,alpha:e.highmast?.39:.30},
   {name:'core',image:sprites.core,width:7.5*mast,height:7.5*mast,alpha:e.highmast?.96:.90}
  ];
  for(const layer of layers){
   const b=emitterCollection.add({position:e.position,image:layer.image,width:layer.width,height:layer.height,color:new C.Color(e.rgb[0],e.rgb[1],e.rgb[2],layer.alpha*nightLevel),scaleByDistance:scales[layer.name],translucencyByDistance:fade,show:nightLevel>.015,disableDepthTestDistance:0});
   emitterBillboards.push({billboard:b,rgb:e.rgb,alpha:layer.alpha,layer:layer.name,highmast:e.highmast});
  }
 }
 lightPrimitives.push(emitterCollection);stats.emitters=emitters.length;stats.billboards=emitterBillboards.length;
 updateNight();
}
function sunElevation(date,lat,lon){const d=date.getTime()/DAY+2440587.5-2451545,g=(357.529+.98560028*d)*D2R,q=280.459+.98564736*d,L=(q+1.915*Math.sin(g)+.020*Math.sin(2*g))*D2R,e=(23.439-.00000036*d)*D2R,ra=Math.atan2(Math.cos(e)*Math.sin(L),Math.cos(L)),dec=Math.asin(Math.sin(e)*Math.sin(L)),gmst=((18.697374558+24.06570982441908*d)%24+24)%24,ha=(gmst*15+lon)*D2R-ra;return Math.asin(Math.sin(lat*D2R)*Math.sin(dec)+Math.cos(lat*D2R)*Math.cos(dec)*Math.cos(ha))/D2R;}
function updateNight(){const p=player();if(!p)return;let date=new Date();try{date=C.JulianDate.toDate(viewer.clock.currentTime);}catch(e){}const elevation=sunElevation(date,p.lat,p.lon),t=clamp((-elevation-.35)/7.2,0,1);nightLevel=t*t*(3-2*t);for(const m of groundMaterials){try{m.uniforms.intensity=nightLevel*1.35;}catch(e){}}for(const m of ledMaterials){try{m.uniforms.lightLevel=nightLevel*1.85;}catch(e){}}for(const e of emitterBillboards){try{e.billboard.show=nightLevel>.015;e.billboard.color=new C.Color(e.rgb[0],e.rgb[1],e.rgb[2],e.alpha*nightLevel);}catch(err){}}applyBloom();}
function altitudeMode(p){const ft=p?.altFt||0;if(!highLOD&&ft>=3000){highLOD=true;clearPoleDraw(true);logger('altitude LOD: '+Math.round(ft)+' ft; pole models and ground patches removed, soft light sprites retained.');buildIllumination(lampsCurrent);}else if(highLOD&&ft<=2880){highLOD=false;logger('altitude LOD: '+Math.round(ft)+' ft; pole models restored.');buildPoleModels(lampsCurrent);buildIllumination(lampsCurrent);}stats.altitudeFt=Math.round(ft);stats.lod=highLOD?'lights-only':'models';}
async function refresh(force){if(!alive||working)return;const p=player();if(!p)return;altitudeMode(p);const radius=highLOD?HIGH_RADIUS:LOW_RADIUS,limit=highLOD?HIGH_LIMIT:LOW_LIMIT;if(!force&&lastBuildPos&&distM(p,lastBuildPos)<(highLOD?850:520)&&Date.now()-lastBuildAt<100000)return;working=true;const token=++refreshToken;
 try{const profile=await resolveCountry(p);if(!alive||token!==refreshToken)return;const raw=await collectRoads(p,radius);if(!alive||token!==refreshToken)return;if(!raw.length){clearDraw();lampsCurrent=[];stats.roads=0;stats.lamps=0;logger('LivingWorld道路キャッシュが空です。周辺道路が読み込まれるまで待機します。');lastBuildPos=p;lastBuildAt=Date.now();return;}
  const result=makeCandidates(raw,p,profile,radius,limit),items=result.items;await sampleHeights(items);if(!alive||token!==refreshToken)return;clearDraw();lampsCurrent=items;const renderPlayer=player()||p;highLOD=renderPlayer.altFt>=3000;buildIllumination(items);if(!highLOD)await buildPoleModels(items);if(!alive||token!==refreshToken)return;lastBuildPos=p;lastBuildAt=Date.now();stats.roads=result.roads;stats.lamps=items.length;stats.median=items.filter(q=>q.dual).length;stats.highmast=items.filter(q=>q.highmast).length;stats.altitudeFt=Math.round(p.altFt);stats.lod=highLOD?'lights-only':'models';logger('rendered',items.length,'lights from',result.roads,'cached road ways; urban proxy',result.urban.toFixed(2),'profile',profile.id,'LOD',stats.lod);
 }catch(e){console.error('[GeoFS Streetlights] refresh failed:',e);}finally{working=false;}
}
function touchDistance(touches){if(!touches||touches.length<2)return 0;const a=touches[0],b=touches[1];return Math.hypot((b.clientX||0)-(a.clientX||0),(b.clientY||0)-(a.clientY||0));}
function isCameraTouchTarget(target){if(!target)return false;try{if(scene.canvas?.contains?.(target))return true;if(target.closest?.('.geofs-view-pad,.geofs-canvas-mouse-overlay,.geofs-canvas'))return true;}catch(e){}return false;}
function installCameraFix(){
 const controls=W.controls,cam=G.camera;
 if(!controls||!controls.mouse||!cam||(!cam.rotate&&!cam.dragRotate)||typeof cam.setFOV!=='function')return false;
 if(cameraPatch.installed)return true;
 cameraPatch.controls=controls;cameraPatch.camera=cam;
 if(typeof cam.rotate==='function'){
  const rawRotate=cam.rotate;cameraPatch.rotateOriginal=rawRotate;
  cameraPatch.rotatePatched=function(x,y,z){
   const active=cam.currentModeName!=='free'&&controls.mouse?.down===1&&!controls.controlKeyPressed&&!G.api?.nativeMouseHandling;
   if(active&&Number.isFinite(x))x=-x;
   return rawRotate.call(this,x,y,z);
  };
  cam.rotate=cameraPatch.rotatePatched;
 }
 if(typeof cam.dragRotate==='function'){
  const rawDrag=cam.dragRotate;cameraPatch.dragOriginal=rawDrag;
  cameraPatch.dragPatched=function(x,y){
   const m=controls.mouse;
   if(cam.currentModeName==='follow'&&m?.down===1&&m?.dragging&&Number.isFinite(x)&&Number.isFinite(m.originalX)){
    const startX=m.originalX-(Number(m.oX)||0);
    x=2*startX-x;
   }
   return rawDrag.call(this,x,y);
  };
  cam.dragRotate=cameraPatch.dragPatched;
 }
 function wrapZoom(name,slot){
  const raw=cam[name];if(typeof raw!=='function')return;
  cameraPatch[slot+'Original']=raw;
  const patched=function(step){
   if(cam.currentModeName!=='free'&&(step===undefined||step===null||step===0)){
    let f=NaN;try{f=G.api.getFOV?.(cam.cam);}catch(e){}
    if(!Number.isFinite(f)||f<=0)f=Number(cam.currentDefinition?.FOVCurrent)||Number(cam.defaultFOV)||1.4;
    const limit=Number(cam.FOVIncrementLimit)||.1,small=Number(cam.FOVSmallIncrement)||.01,large=Number(cam.FOVIncrement)||.1;
    step=(f<limit?small:large)*ZOOM_STEP_MULTIPLIER;
   }
   return raw.call(this,step);
  };
  cameraPatch[slot+'Patched']=patched;cam[name]=patched;
 }
 wrapZoom('increaseFOV','increase');wrapZoom('decreaseFOV','decrease');
 const onStart=e=>{
  if(cam.currentModeName==='free'||!isCameraTouchTarget(e.target)||!e.touches||e.touches.length<2){if(!e.touches||e.touches.length<2)cameraPatch.pinch=null;return;}
  const d=touchDistance(e.touches);if(d<8)return;
  let f=NaN;try{f=G.api.getFOV?.(cam.cam);}catch(err){}
  if(!Number.isFinite(f)||f<=0)f=Number(cam.currentDefinition?.FOVCurrent)||Number(cam.defaultFOV)||1.4;
  cameraPatch.pinch={baseFov:f,startDistance:d,currentScale:1,lastFov:f};
  if(e.cancelable)e.preventDefault();e.stopImmediatePropagation?.();
 };
 const onMove=e=>{
  const z=cameraPatch.pinch;if(!z||cam.currentModeName==='free'||!isCameraTouchTarget(e.target)||!e.touches||e.touches.length<2)return;
  const d=touchDistance(e.touches);if(d<8)return;
  const scale=clamp(d/z.startDistance,.42,2.4),min=Number(cam.minFOV)||.02,max=Number(cam.maxFOV)||2.5;
  const f=clamp(z.baseFov*Math.pow(1/scale,PINCH_POWER),min,max);z.currentScale=scale;
  if(Math.abs(f-z.lastFov)>.0001){try{cam.setFOV(f);z.lastFov=f;}catch(err){logger('pinch zoom failed:',err?.message||err);}}
  if(e.cancelable)e.preventDefault();e.stopImmediatePropagation?.();
 };
 const onEnd=e=>{if(!e.touches||e.touches.length<2)cameraPatch.pinch=null;};
 document.addEventListener('touchstart',onStart,{capture:true,passive:false});
 document.addEventListener('touchmove',onMove,{capture:true,passive:false});
 document.addEventListener('touchend',onEnd,{capture:true,passive:true});
 document.addEventListener('touchcancel',onEnd,{capture:true,passive:true});
 cameraPatch.touchTarget=document;cameraPatch.touchHandlers={onStart,onMove,onEnd};
 cameraPatch.installed=true;
 stats.cameraSwipeFix=!!(cameraPatch.rotatePatched||cameraPatch.dragPatched);stats.cameraZoomBoost=!!(cameraPatch.increasePatched||cameraPatch.decreasePatched||cameraPatch.touchHandlers);
 logger('camera input corrected for this GeoFS camera API; Free view unchanged; pinch zoom now updates FOV directly.');
 return true;
}
function restoreCameraFix(){
 const cam=cameraPatch.camera,target=cameraPatch.touchTarget,h=cameraPatch.touchHandlers;
 if(cam&&cam.rotate===cameraPatch.rotatePatched)cam.rotate=cameraPatch.rotateOriginal;
 if(cam&&cam.dragRotate===cameraPatch.dragPatched)cam.dragRotate=cameraPatch.dragOriginal;
 if(cam&&cam.increaseFOV===cameraPatch.increasePatched)cam.increaseFOV=cameraPatch.increaseOriginal;
 if(cam&&cam.decreaseFOV===cameraPatch.decreasePatched)cam.decreaseFOV=cameraPatch.decreaseOriginal;
 if(target&&h){target.removeEventListener('touchstart',h.onStart,true);target.removeEventListener('touchmove',h.onMove,true);target.removeEventListener('touchend',h.onEnd,true);target.removeEventListener('touchcancel',h.onEnd,true);}
 if(cameraPatch.retryTimer)clearInterval(cameraPatch.retryTimer);
 cameraPatch.pinch=null;cameraPatch.installed=false;stats.cameraSwipeFix=false;stats.cameraZoomBoost=false;
}
function destroy(){if(!alive)return;alive=false;refreshToken++;clearInterval(timer);clearInterval(retryTimer);if(cameraPatch.retryTimer)clearInterval(cameraPatch.retryTimer);restoreCameraFix();clearDraw();restoreBloom();lampsCurrent=[];modelPromises.clear();photometricCache.clear();emitterSprites=null;if(W.__GeoFSStreetlights?.destroy===destroy)delete W.__GeoFSStreetlights;logger('destroyed');}
W.__GeoFSStreetlights={destroy,refresh:()=>refresh(true),reflectionSources:()=>reflectionEmitters.map(e=>({position:C.Cartesian3.clone(e.position),rgb:e.rgb.slice(),intensity:e.highmast?4.2:3.0,nightFactor:nightLevel,range:e.highmast?520:260,kind:'streetlight'})),stats:()=>({...stats,emitters:stats.emitters,billboards:stats.billboards,bloom:!!bloomStage?.enabled,cameraSwipeFix:cameraPatch.installed,cameraZoomBoost:cameraPatch.installed}),version:VERSION};
if(!installCameraFix())cameraPatch.retryTimer=setInterval(()=>{if(!alive||++cameraPatch.retryCount>60||installCameraFix()){clearInterval(cameraPatch.retryTimer);cameraPatch.retryTimer=0;}},1000);
try{if(!C.GroundPrimitive)logger('GroundPrimitive unavailable; road-surface spill is disabled, but luminaire sprites remain available.');}catch(e){}
setTimeout(()=>{if(alive)refresh(true);},6500);
timer=setInterval(()=>{if(!alive)return;const p=player();if(!p)return;altitudeMode(p);if(Date.now()-lastNightAt>2500){updateNight();lastNightAt=Date.now();}if(!lastBuildPos||distM(p,lastBuildPos)>(highLOD?850:520)||Date.now()-lastBuildAt>100000)refresh(false);},3000);
retryTimer=setInterval(()=>{if(alive&&!working&&(!lastBuildPos||!lampsCurrent.length))refresh(true);},18000);
logger('v'+VERSION+' ready. Refined photometric spill, high-resolution layered emitters, restored bloom settings, and non-Free camera gesture fixes; no HDR override and no UI.');
})();
