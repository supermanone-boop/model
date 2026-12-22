(()=>{
"use strict";
const KEY="GeoFSStreetlights";
try{if(window[KEY]?.stop)window[KEY].stop();}catch(e){}
if(window.__GeoFSStreetlightsBooting)return;
window.__GeoFSStreetlightsBooting=true;
const BOOT=Date.now();
const finite=v=>Number.isFinite(Number(v));
function wait(){
 const G=window.geofs,C=window.Cesium;
 if(!G||!C||!G.api?.viewer?.scene||!G.api?.viewer?.clock||!G.camera?.lla){
  if(Date.now()-BOOT>90000){window.__GeoFSStreetlightsBooting=false;console.error("GeoFS Streetlights: GeoFS runtime not ready.");return;}
  setTimeout(wait,350);return;
 }
 const version=String(G.version??G.api?.version??"").trim().replace(/^v/i,"");
 if(!/^4(?:\.|$)/.test(version)){window.__GeoFSStreetlightsBooting=false;console.error("GeoFS Streetlights requires GeoFS 4.0+. Detected: "+(version||"unknown"));return;}
 try{boot(G,C,version);}catch(e){window.__GeoFSStreetlightsBooting=false;console.error("GeoFS Streetlights startup failed",e);}
}
function boot(G,C,version){
 const viewer=G.api.viewer,scene=viewer.scene,rad=Math.PI/180,deg=180/Math.PI;
 const ua=String(navigator.userAgent||"");
 const mobile=!!(G.isMobileDevice||G.api?.isMobileDevice||/Android|iPhone|iPad|Mobile/i.test(ua));
 const CFG={
  queryRadius:2550,renderRadius:2050,bodyRadius:640,refreshMove:780,refreshMs:150000,checkMs:1400,
  maxLights:mobile?205:330,maxCandidates:3600,maxAglFt:10000,bodyAglFt:3000,
  nightOn:-5,nightOff:2,cellSize:260,cacheMs:9*60*1000,cacheReuse:350,
  overpass:["https://overpass-api.de/api/interpreter","https://overpass.kumi.systems/api/interpreter","https://overpass.nchc.org.tw/api/interpreter"],
  roadRegex:"motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified|residential|living_street|service|pedestrian|footway|cycleway"
 };
 const scale=Number(G.api?.renderingSettings?.resolutionScale)||1;
 if(scale<.68)CFG.maxLights=Math.min(CFG.maxLights,105);
 else if(scale<.84)CFG.maxLights=Math.min(CFG.maxLights,145);
 const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
 let bodyPrimitive=null,groundPrimitive=null,bulbs=null,lamps=[],lastFetch=null,lastFetchAt=0,lastAttempt=null,lastAttemptAt=0;
 let requestId=0,timer=0,stopped=false,busy=false,isNight=false,lastRoadCount=0,lastBuildingCount=0,lastError=null,rawCache=null;
 const runtime={geofs:version,cesium:C.VERSION||"unknown",mobile,resolutionScale:scale,groundPrimitive:typeof C.GroundPrimitive==="function",materialAppearance:typeof C.MaterialAppearance==="function",perInstanceColor:typeof C.PerInstanceColorAppearance==="function",hdr:!!scene.highDynamicRange,globeLighting:!!scene.globe?.enableLighting,clock:!!viewer.clock?.currentTime};
 function distance(a,b){const p1=a.lat*rad,p2=b.lat*rad,dp=(b.lat-a.lat)*rad,dl=(((b.lon-a.lon+540)%360)-180)*rad,s=Math.sin(dp/2)**2+Math.cos(p1)*Math.cos(p2)*Math.sin(dl/2)**2;return 6371000*2*Math.atan2(Math.sqrt(s),Math.sqrt(Math.max(0,1-s)));}
 function bearing(a,b){const p1=a.lat*rad,p2=b.lat*rad,dl=(((b.lon-a.lon+540)%360)-180)*rad;return(Math.atan2(Math.sin(dl)*Math.cos(p2),Math.cos(p1)*Math.sin(p2)-Math.sin(p1)*Math.cos(p2)*Math.cos(dl))/rad+360)%360;}
 function interpolate(a,b,t){return{lat:a.lat+(b.lat-a.lat)*t,lon:a.lon+(((b.lon-a.lon+540)%360)-180)*t};}
 function offsetPoint(lat,lon,brg,meters){const a=brg*rad,d=meters/6378137,p=lat*rad,l=lon*rad,sp=Math.sin(p)*Math.cos(d)+Math.cos(p)*Math.sin(d)*Math.cos(a),p2=Math.asin(clamp(sp,-1,1)),l2=l+Math.atan2(Math.sin(a)*Math.sin(d)*Math.cos(p),Math.cos(d)-Math.sin(p)*Math.sin(p2));return{lat:p2/rad,lon:((l2/rad+540)%360)-180};}
 function getPose(){const ac=G.aircraft?.instance?.llaLocation,cam=G.camera?.lla,p=ac&&ac.length>=3&&Array.from(ac).slice(0,3).every(finite)?ac:cam;if(!p||p.length<3||!Array.from(p).slice(0,3).every(finite))return null;return{lat:Number(p[0]),lon:Number(p[1]),alt:Number(p[2])||0};}
 function groundHeight(lat,lon){try{const q=G.getGroundAltitude?.([lat,lon,0]),h=q?.location&&Number(q.location[2]);if(Number.isFinite(h))return h;}catch(e){}try{const h=scene.globe?.getHeight?.(C.Cartographic.fromDegrees(lon,lat));if(Number.isFinite(h))return h;}catch(e){}return 0;}
 function aglFeet(p){const v=G.animation?.values||{},a=Number(v.altitude),g=Number(v.groundElevationFeet);if(Number.isFinite(a)&&Number.isFinite(g)&&a>-10000&&a<150000)return Math.max(0,a-g);return Math.max(0,(p.alt-groundHeight(p.lat,p.lon))*3.280839895);}
 function simDate(){try{const t=viewer.clock?.currentTime;if(t&&C.JulianDate)return C.JulianDate.toDate(t);}catch(e){}return new Date();}
 function sunElevation(lat,lon,date){const d=date||new Date(),n=Math.floor((Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate())-Date.UTC(d.getUTCFullYear(),0,0))/86400000),hr=d.getUTCHours()+d.getUTCMinutes()/60+d.getUTCSeconds()/3600,gamma=2*Math.PI/365*(n-1+(hr-12)/24),eq=229.18*(.000075+.001868*Math.cos(gamma)-.032077*Math.sin(gamma)-.014615*Math.cos(2*gamma)-.040849*Math.sin(2*gamma)),decl=.006918-.399912*Math.cos(gamma)+.070257*Math.sin(gamma)-.006758*Math.cos(2*gamma)+.000907*Math.sin(2*gamma)-.002697*Math.cos(3*gamma)+.00148*Math.sin(3*gamma),solar=((hr*60+eq+4*lon)%1440+1440)%1440,ha=(solar/4-180)*rad,phi=lat*rad,cs=Math.sin(phi)*Math.sin(decl)+Math.cos(phi)*Math.cos(decl)*Math.cos(ha);return Math.asin(clamp(cs,-1,1))/rad;}
 function nightNow(p){const el=sunElevation(p.lat,p.lon,simDate());if(isNight){if(el>CFG.nightOff)isNight=false;}else if(el<CFG.nightOn)isNight=true;return isNight;}
 function baseClass(hw){return String(hw||"").replace(/_link$/,"");}
 function parseMeters(v){if(v==null)return 0;const s=String(v).trim().toLowerCase(),n=parseFloat(s);if(!Number.isFinite(n)||n<=0)return 0;return s.includes("ft")||s.includes("'")?n*.3048:n;}
 function roadWidth(tags,hw){
  const explicit=parseMeters(tags["width:carriageway"]||tags.width||tags.est_width);if(explicit>0)return clamp(explicit,2.8,64);
  let lanes=parseFloat(tags.lanes);if(!Number.isFinite(lanes)||lanes<=0){const f=parseFloat(tags["lanes:forward"])||0,b=parseFloat(tags["lanes:backward"])||0;lanes=f+b;}
  if(!Number.isFinite(lanes)||lanes<=0)lanes=({motorway:2,trunk:2,primary:2,secondary:2,tertiary:2,unclassified:2,residential:2,living_street:1,service:1,pedestrian:1,footway:1,cycleway:1})[hw]||2;
  lanes=clamp(lanes,1,16);const lane=hw==="motorway"||hw==="trunk"?3.55:hw==="primary"||hw==="secondary"?3.25:hw==="tertiary"?3.05:hw==="living_street"||hw==="service"?2.65:hw==="pedestrian"||hw==="footway"?1.8:hw==="cycleway"?2.0:2.85;
  const shoulder=hw==="motorway"?2.0:hw==="trunk"||hw==="primary"?1.15:hw==="secondary"?.8:.35;return clamp(lanes*lane+shoulder,2.8,64);
 }
 const ROAD={
  motorway:{space:54,height:13.5,arm:3.4,threshold:.10},trunk:{space:47,height:11.7,arm:3.0,threshold:.10},
  primary:{space:40,height:10.0,arm:2.8,threshold:.08},secondary:{space:36,height:9.0,arm:2.5,threshold:.10},
  tertiary:{space:33,height:8.2,arm:2.2,threshold:.13},unclassified:{space:34,height:7.7,arm:2.0,threshold:.16},
  residential:{space:31,height:7.0,arm:1.9,threshold:.16},living_street:{space:24,height:5.7,arm:1.5,threshold:.12},
  service:{space:34,height:6.3,arm:1.7,threshold:.31},pedestrian:{space:22,height:5.0,arm:1.35,threshold:.16},
  footway:{space:19,height:4.6,arm:1.15,threshold:.27},cycleway:{space:23,height:5.2,arm:1.35,threshold:.24}
 };
 function cell(p,center,size){return[Math.floor((p.lon-center.lon)*111320*Math.cos(center.lat*rad)/size),Math.floor((p.lat-center.lat)*111320/size)];}
 const cellKey=(x,y)=>x+":"+y;
 function hash(s){let h=2166136261;for(let i=0;i<String(s).length;i++){h^=String(s).charCodeAt(i);h=Math.imul(h,16777619);}return h>>>0;}
 function addCell(map,k,field,value){let v=map.get(k);if(!v){v={b:0,r:0};map.set(k,v);}v[field]+=value;}
 function densityAt(p,center,bgrid,rgrid){const c=cell(p,center,CFG.cellSize);let b=0,r=0;for(let x=-1;x<=1;x++)for(let y=-1;y<=1;y++){const k=cellKey(c[0]+x,c[1]+y),bb=bgrid.get(k),rr=rgrid.get(k);if(bb)b+=bb.b;if(rr)r+=rr.r;}const bd=clamp(b/27,0,1),rd=clamp(r/1850,0,1);return clamp(bd*.72+rd*.28,0,1);}
 function speedKmh(tags,hw){let s=String(tags.maxspeed||"").toLowerCase(),n=parseFloat(s);if(!Number.isFinite(n))n=hw==="motorway"?100:hw==="trunk"?70:hw==="primary"?50:hw==="residential"||hw==="living_street"?30:40;if(s.includes("mph"))n*=1.60934;return clamp(n,10,130);}
 function junctionId(p){return Math.round(p.lat*1e5)+":"+Math.round(p.lon*1e5);}
 function parseRoadData(json,center){
  const elems=Array.isArray(json.elements)?json.elements:[],roads=[],buildings=[],junctions=new Map();
  for(const e of elems){
   if(e.type!=="way"||!e.tags)continue;
   if(e.tags.highway&&Array.isArray(e.geometry)&&e.geometry.length>1){
    const raw=String(e.tags.highway),hw=baseClass(raw),meta=ROAD[hw];if(!meta)continue;
    const t=e.tags;if(t.tunnel==="yes"||t.covered==="yes"||t.access==="no"||t.lit==="no"||/^(construction|proposed|abandoned|razed)$/i.test(raw)||/^(gravel|ground|dirt|mud|sand|grass|unpaved|compacted)$/i.test(t.surface||""))continue;
    if(hw==="service"&&!/^(parking_aisle|driveway|drive-through|alley|emergency_access)$/i.test(t.service||""))continue;
    if((hw==="footway"||hw==="pedestrian")&&/^(crossing|steps)$/i.test(t.footway||""))continue;
    const pts=e.geometry.filter(q=>finite(q.lat)&&finite(q.lon)).map(q=>({lat:Number(q.lat),lon:Number(q.lon)}));if(pts.length<2)continue;
    const id=String(e.id??roads.length),road={id,tags:t,hw,link:raw.endsWith("_link"),pts};roads.push(road);
    for(const k of new Set(pts.map(junctionId)))junctions.set(k,(junctions.get(k)||0)+1);
   }else if(e.tags.building&&e.center&&finite(e.center.lat)&&finite(e.center.lon)){buildings.push({lat:Number(e.center.lat),lon:Number(e.center.lon)});}
  }
  const bgrid=new Map(),rgrid=new Map();
  for(const b of buildings){const c=cell(b,center,CFG.cellSize);addCell(bgrid,cellKey(c[0],c[1]),"b",1);}
  for(const r of roads){for(let i=1;i<r.pts.length;i++){const a=r.pts[i-1],b=r.pts[i],len=distance(a,b);if(len<2)continue;const c=cell(interpolate(a,b,.5),center,CFG.cellSize);addCell(rgrid,cellKey(c[0],c[1]),"r",len);}}
  const result=[],nearGrid=new Map();
  function addLamp(q,data){if(distance(q,center)>CFG.renderRadius||result.length>=CFG.maxCandidates)return;const c=cell(q,center,9),k=cellKey(c[0],c[1]);for(let x=-1;x<=1;x++)for(let y=-1;y<=1;y++){const a=nearGrid.get(cellKey(c[0]+x,c[1]+y));if(a&&a.some(z=>distance(z,q)<8.2))return;}let a=nearGrid.get(k);if(!a){a=[];nearGrid.set(k,a);}a.push(q);result.push({...q,...data});}
  for(const r of roads){
   const hw=r.hw,tags=r.tags,meta=ROAD[hw],width=roadWidth(tags,hw),speed=speedKmh(tags,hw),oneway=/^(yes|1|true)$/i.test(tags.oneway||""),litYes=tags.lit==="yes";
   const segs=[],junctionDistances=[];let total=0;for(let i=1;i<r.pts.length;i++){const a=r.pts[i-1],b=r.pts[i],len=distance(a,b);if(len<1)continue;segs.push({a,b,len,start:total,end:total+len});total+=len;if((junctions.get(junctionId(b))||0)>1)junctionDistances.push(total);}if((junctions.get(junctionId(r.pts[0]))||0)>1)junctionDistances.unshift(0);if(total<19)continue;
   const seed=hash(r.id),baseSpace=meta.space*(r.link?.88:1)*clamp(.98+speed/700,.96,1.13);let d=7+(seed%1000)/1000*baseSpace*.22,segIndex=0,ordinal=0;
   const sideWalk=(tags.sidewalk==="yes"||tags.sidewalk==="both"),swLeft=tags["sidewalk:left"]==="yes",swRight=tags["sidewalk:right"]==="yes";
   let layout="single";if((width>=13&&hw!=="service"&&hw!=="pedestrian"&&hw!=="footway")||(width>=10&&speed>=60&&urbanClassHint(tags)))layout="dual";else if(width>=7.4&&["primary","secondary","tertiary","residential","unclassified"].includes(hw))layout="stagger";
   if(oneway&&layout==="dual")layout="single";
   while(d<total-6&&result.length<CFG.maxCandidates){while(segIndex<segs.length&&d>segs[segIndex].end)segIndex++;if(segIndex>=segs.length)break;const s=segs[segIndex],t=clamp((d-s.start)/s.len,0,1),p=interpolate(s.a,s.b,t);
    const nearJunction=junctionDistances.some(jd=>Math.abs(d-jd)<14);
    const urban=densityAt(p,center,bgrid,rgrid),threshold=meta.threshold-(litYes?.075:0);
    if(!nearJunction&&urban>=threshold&&distance(p,center)<CFG.renderRadius+45){
     const spacing=clamp(baseSpace*(1.18-.43*urban),15,78),jitter=((hash(r.id+"/"+ordinal)%1000)/1000-.5)*Math.min(2.8,spacing*.07);
     const curb=tags["parking:lane:right"]||tags["parking:lane:left"]?1.0:0,sidewalkOffset=(sideWalk||swLeft||swRight)?1.65:urban>.46?1.15:.75,offset=clamp(width*.5+sidewalkOffset+curb,2.8,34);
     let sides=[];if(layout==="dual")sides=[-1,1];else if(layout==="stagger")sides=[((ordinal+seed)&1)?1:-1];else if(swLeft&&!swRight)sides=[-1];else if(swRight&&!swLeft)sides=[1];else sides=[(seed&1)?1:-1];
     const before=offsetPoint(p.lat,p.lon,bearingAt(segs,d,total),-2),after=offsetPoint(p.lat,p.lon,bearingAt(segs,d,total),2),heading=bearing(before,after);
     const style=hash(r.id+"/style")%3,height=meta.height*(.95+.10*((seed%17)/16)),arm=meta.arm+clamp(width*.035,0,.65);
     for(const side of sides){const q=offsetPoint(p.lat,p.lon,heading+side*90,offset);addLamp(q,{heading,side,width,height,arm,urban,road:hw,style,spacing,roadLat:p.lat,roadLon:p.lon,oneway,brightness:clamp(.76+urban*.22+(litYes?.12:0),.72,1.16)});}
     d+=spacing+jitter;
    }else d+=baseSpace;
    ordinal++;
   }
  }
  result.sort((a,b)=>distance(a,center)-distance(b,center));return{lamps:result.slice(0,CFG.maxLights),roads:roads.length,buildings:buildings.length};
 }
 function urbanClassHint(tags){return /^(motorway|trunk|primary|secondary|tertiary)$/.test(tags.highway||"");}
 function bearingAt(segs,d,total){let i=0;while(i<segs.length-1&&d>segs[i].end)i++;const s=segs[i];return bearing(s.a,s.b);}
 async function fetchRoadData(p){
  const r=CFG.queryRadius,q='[out:json][timeout:28];way(around:'+r+','+p.lat+','+p.lon+') ["highway"~"^('+CFG.roadRegex+')$"];out tags geom;way(around:'+r+','+p.lat+','+p.lon+') ["building"];out tags center;';
  let failures=[];
  for(const base of CFG.overpass){
   let controller=null,to=0;
   try{
    if(typeof AbortController!=="undefined"){controller=new AbortController();to=setTimeout(()=>controller.abort(),42000);}
    const url=base+(base.includes("?")?"&":"?")+"data="+encodeURIComponent(q);
    const res=await fetch(url,{method:"GET",mode:"cors",cache:"no-store",credentials:"omit",headers:{"Accept":"application/json"},signal:controller?.signal});
    if(!res.ok)throw new Error("HTTP "+res.status+" from "+new URL(base).host);
    const json=await res.json();
    if(!Array.isArray(json?.elements))throw new Error("Invalid Overpass JSON from "+new URL(base).host);
    if(!json.elements.length)throw new Error("Overpass returned no road/building elements from "+new URL(base).host);
    return json;
   }catch(e){
    const host=(()=>{try{return new URL(base).host}catch(_){return base}})();
    const msg=e?.name==="TypeError"?"Network/CORS failure":e?.name==="AbortError"?"request timeout":String(e?.message||e);
    failures.push(host+": "+msg);
   }finally{if(to)clearTimeout(to);}
  }
  throw new Error("All Overpass endpoints failed. This can be CORS, network filtering, or endpoint outage. "+failures.join(" | "));
 }
 function destroyable(p){try{return !!p&&(typeof p.isDestroyed!=="function"||!p.isDestroyed());}catch(e){return false;}}
 function clearDraw(){for(const p of [bodyPrimitive,groundPrimitive,bulbs]){try{if(destroyable(p))scene.primitives.remove(p);}catch(e){}}bodyPrimitive=groundPrimitive=bulbs=null;}
 function makeGlowCanvas(){const c=document.createElement("canvas");c.width=c.height=64;const x=c.getContext("2d"),g=x.createRadialGradient(32,32,0,32,32,31);g.addColorStop(0,"rgba(255,248,220,.98)");g.addColorStop(.10,"rgba(255,224,166,.76)");g.addColorStop(.25,"rgba(255,190,120,.25)");g.addColorStop(.55,"rgba(255,160,100,.055)");g.addColorStop(1,"rgba(255,145,80,0)");x.fillStyle=g;x.fillRect(0,0,64,64);return c;}
 function geomCache(){
  const vf=C.PerInstanceColorAppearance.VERTEX_FORMAT,cy=new Map(),bx=new Map(),el=new Map();
  return{
   cyl(length,bottom,top,slices=12){const k=[length.toFixed(2),bottom.toFixed(3),top.toFixed(3),slices].join(":");if(!cy.has(k))cy.set(k,new C.CylinderGeometry({length,bottomRadius:bottom,topRadius:top,slices,vertexFormat:vf}));return cy.get(k);},
   box(x,y,z){const k=[x,y,z].map(v=>v.toFixed(3)).join(":");if(!bx.has(k))bx.set(k,new C.BoxGeometry({dimensions:new C.Cartesian3(x,y,z),vertexFormat:vf}));return bx.get(k);},
   ell(x,y,z){const k=[x,y,z].map(v=>v.toFixed(3)).join(":");if(!el.has(k))el.set(k,new C.EllipsoidGeometry({radii:new C.Cartesian3(x,y,z),stackPartitions:6,slicePartitions:12,vertexFormat:vf}));return el.get(k);},
   vf
  };
 }
 function addInstance(list,geo,matrix,color){list.push(new C.GeometryInstance({geometry:geo,modelMatrix:matrix,attributes:{color:C.ColorGeometryInstanceAttribute.fromColor(color)}}));}
 function matrixAt(enu,x,y,z,angle=0){const r=C.Matrix3.fromRotationZ(angle),m=C.Matrix4.fromRotationTranslation(r,new C.Cartesian3(x,y,z));return C.Matrix4.multiply(enu,m,new C.Matrix4());}
 function matrixForSegment(enu,a,b,radius,cache,color){const A=new C.Cartesian3(a[0],a[1],a[2]),B=new C.Cartesian3(b[0],b[1],b[2]),dir=C.Cartesian3.subtract(B,A,new C.Cartesian3()),len=C.Cartesian3.magnitude(dir);if(len<.035)return;C.Cartesian3.normalize(dir,dir);const z=C.Cartesian3.UNIT_Z,axis=C.Cartesian3.cross(z,dir,new C.Cartesian3()),axisLen=C.Cartesian3.magnitude(axis),dot=clamp(C.Cartesian3.dot(z,dir),-1,1);let q;if(axisLen<1e-7)q=dot>=0?C.Quaternion.IDENTITY:C.Quaternion.fromAxisAngle(C.Cartesian3.UNIT_X,Math.PI);else{C.Cartesian3.divideByScalar(axis,axisLen,axis);q=C.Quaternion.fromAxisAngle(axis,Math.acos(dot));}const rot=C.Matrix3.fromQuaternion(q),mid=C.Cartesian3.midpoint(A,B,new C.Cartesian3()),local=C.Matrix4.fromRotationTranslation(rot,mid),world=C.Matrix4.multiply(enu,local,new C.Matrix4());addInstance(cache.list,cache.cyl(len,radius,radius*.88,8),world,color);}
 function makeGroundMaterial(){return new C.Material({fabric:{type:"GeoFS_AsymmetricRoadPhotometry",uniforms:{},source:"czm_material czm_getMaterial(czm_materialInput materialInput){czm_material m=czm_getDefaultMaterial(materialInput);vec2 p=(materialInput.st-vec2(0.5))*2.0;float u=p.x;float v=p.y;float core=exp(-2.35*(u-0.055)*(u-0.055)-5.4*(v+0.025)*(v+0.025));float shoulder=exp(-1.25*(u+0.11)*(u+0.11)-2.35*(v-0.02)*(v-0.02));float cutoff=1.0-smoothstep(0.82,1.0,abs(v));float energy=clamp(core*0.76+shoulder*0.24,0.0,1.0)*cutoff;m.diffuse=vec3(1.0,0.76,0.49);m.emission=vec3(1.0,0.56,0.25)*energy*0.095;m.alpha=clamp(energy*0.105,0.0,0.105);return m;}"}});}
 function makeGround(items){
  if(!C.EllipseGeometry||!C.MaterialAppearance||!C.GroundPrimitive)return null;
  const list=[],vf=C.MaterialAppearance.MaterialSupport?.TEXTURED?.vertexFormat;if(!vf)return null;
  for(const l of items){const center=C.Cartesian3.fromDegrees(l.roadLon,l.roadLat);const major=clamp(l.spacing*.57,10,39),minor=clamp(l.width*.43+2.0,3.8,14.5);list.push(new C.GeometryInstance({geometry:new C.EllipseGeometry({center,semiMajorAxis:major,semiMinorAxis:Math.min(major,minor),rotation:-l.heading*rad,granularity:C.Math.toRadians(12),vertexFormat:vf})}));}
  if(!list.length)return null;
  const appearance=new C.MaterialAppearance({material:makeGroundMaterial(),vertexFormat:vf,flat:true,faceForward:true,translucent:true,closed:false,renderState:{depthTest:{enabled:true},depthMask:false,blending:C.BlendingState.ALPHA_BLEND,cull:{enabled:false}}});
  const options={geometryInstances:list,appearance,asynchronous:true,allowPicking:false};if(C.ClassificationType?.TERRAIN!==undefined)options.classificationType=C.ClassificationType.TERRAIN;
  try{return scene.primitives.add(new C.GroundPrimitive(options));}catch(e){console.warn("GeoFS Streetlights: terrain decal renderer unavailable; pole and lamp emitters remain active.",e);return null;}
 }
 function buildBody(items,pose){
  const cache=geomCache();cache.list=[];const list=cache.list;
  const colors={steel:new C.Color(.25,.285,.30,1),galv:new C.Color(.39,.42,.42,1),dark:new C.Color(.105,.125,.14,1),base:new C.Color(.16,.18,.19,1),housing:[new C.Color(.43,.46,.47,1),new C.Color(.52,.54,.52,1),new C.Color(.36,.39,.40,1)],lens:new C.Color(.90,.84,.70,1),trim:new C.Color(.18,.20,.205,1)};
  const shown=items.filter(l=>distance(l,pose)<=CFG.bodyRadius);
  for(const l of shown){
   const h=groundHeight(l.lat,l.lon),base=C.Cartesian3.fromDegrees(l.lon,l.lat,h+.035),enu=C.Transforms.eastNorthUpToFixedFrame(base),height=l.height,ib=l.heading-l.side*90,ir=ib*rad,east=Math.sin(ir),north=Math.cos(ir),ax=east*l.arm,ay=north*l.arm,headZ=height-.06,headAngle=Math.PI/2-l.heading*rad;
   addInstance(list,cache.box(.40,.40,.045),matrixAt(enu,0,0,.045),colors.base);
   addInstance(list,cache.cyl(.17,.17,.128,14),matrixAt(enu,0,0,.13),colors.dark);
   addInstance(list,cache.cyl(height,.095,.036,14),matrixAt(enu,0,0,height/2+.18),colors.steel);
   addInstance(list,cache.cyl(.20,.075,.075,12),matrixAt(enu,0,0,height-.24),colors.galv);
   addInstance(list,cache.cyl(.075,.052,.044,10),matrixAt(enu,0,0,height-.095),colors.dark);
   const doorAngle=headAngle;
   addInstance(list,cache.box(.34,.024,.18),matrixAt(enu,.086,0,.77,doorAngle),colors.dark);
   addInstance(list,cache.box(.018,.030,.12),matrixAt(enu,.10,-.01,.77,doorAngle),colors.galv);
   for(const bx of [-.135,.135])for(const by of [-.135,.135])addInstance(list,cache.cyl(.045,.018,.018,8),matrixAt(enu,bx,by,.072),colors.galv);
   const path=[[0,0,height-.30],[east*l.arm*.22,north*l.arm*.22,height-.18],[east*l.arm*.48,north*l.arm*.48,height-.09],[east*l.arm*.76,north*l.arm*.76,height-.035],[ax,ay,height-.015]];
   for(let i=1;i<path.length;i++)matrixForSegment(enu,path[i-1],path[i],i===1?.045:.036,{...cache,list},i===2?colors.dark:colors.galv);
   const shellDims=l.style===0?[1.18,.34,.125]:l.style===1?[.98,.30,.11]:[.82,.28,.13],sx=shellDims[0],sy=shellDims[1],sz=shellDims[2];
   addInstance(list,cache.box(sx,sy,sz),matrixAt(enu,ax,ay,headZ,headAngle),colors.housing[l.style]);
   addInstance(list,cache.box(sx*.80,sy*.76,.018),matrixAt(enu,ax,ay,headZ-sz*.53,headAngle),colors.lens);
   addInstance(list,cache.box(sx*.76,sy*.72,.025),matrixAt(enu,ax,ay,headZ+sz*.48,headAngle),colors.trim);
   addInstance(list,cache.box(.23,.23,.045),matrixAt(enu,ax-sx*.20,ay,headZ+sz*.83,headAngle),colors.dark);
   for(let i=0;i<5;i++){const x=(i-2)*sx*.135;addInstance(list,cache.box(.095,sy*.43,.012),matrixAt(enu,ax+x*Math.cos(headAngle),ay+x*Math.sin(headAngle),headZ-sz*.70,headAngle),i%2?colors.lens:colors.galv);}
   for(const side of [-1,1])addInstance(list,cache.box(sx*.78,.025,.045),matrixAt(enu,ax,ay+side*sy*.49,headZ,headAngle),colors.dark);
   addInstance(list,cache.ell(.065,.055,.055),matrixAt(enu,ax-sx*.47*Math.cos(headAngle),ay-sx*.47*Math.sin(headAngle),headZ,0),colors.dark);
   addInstance(list,cache.ell(.065,.055,.055),matrixAt(enu,ax+sx*.47*Math.cos(headAngle),ay+sx*.47*Math.sin(headAngle),headZ,0),colors.dark);
  }
  if(!list.length)return null;
  const app=new C.PerInstanceColorAppearance({flat:false,faceForward:true,translucent:false,closed:true,renderState:{depthTest:{enabled:true},cull:{enabled:true}}});
  return scene.primitives.add(new C.Primitive({geometryInstances:list,appearance:app,asynchronous:true,releaseGeometryInstances:true,allowPicking:false,vertexCacheOptimize:true,interleave:true}));
 }
 function buildGlow(items){const collection=new C.BillboardCollection(),image=makeGlowCanvas();for(const l of items){const pos=C.Cartesian3.fromDegrees(l.lon,l.lat,l.ground+l.height-.09);collection.add({position:pos,image,width:8,height:8,color:new C.Color(1,.91,.76,clamp(l.brightness||1,.65,1.12)),scale:.82+(l.brightness||1)*.12,scaleByDistance:new C.NearFarScalar(18,.68,1900,.012),translucencyByDistance:new C.NearFarScalar(18,.78,2200,0),distanceDisplayCondition:new C.DistanceDisplayCondition(0,2250),disableDepthTestDistance:0});}return scene.primitives.add(collection);}
 function clearDraw(){for(const p of [bodyPrimitive,groundPrimitive,bulbs]){try{if(p&&!(typeof p.isDestroyed==="function"&&p.isDestroyed()))scene.primitives.remove(p);}catch(e){}}bodyPrimitive=groundPrimitive=bulbs=null;}
 function setVisible(night,altitude){const a=altitude<=CFG.maxAglFt;if(bodyPrimitive)bodyPrimitive.show=a&&altitude<=CFG.bodyAglFt;if(groundPrimitive)groundPrimitive.show=a&&night;if(bulbs)bulbs.show=a&&night;try{scene.requestRender?.();}catch(e){}}
 async function refresh(force){if(stopped||busy)return;const p=getPose();if(!p)return;const agl=aglFeet(p);if(agl>CFG.maxAglFt){setVisible(false,agl);return;}isNight=nightNow(p);if(!force&&lastFetch&&distance(p,lastFetch)<CFG.refreshMove&&Date.now()-lastFetchAt<CFG.refreshMs)return;busy=true;lastAttempt=p;lastAttemptAt=Date.now();const id=++requestId;
  try{let json;if(rawCache&&Date.now()-rawCache.at<CFG.cacheMs&&distance(p,rawCache.center)<CFG.cacheReuse)json=rawCache.json;else{json=await fetchRoadData(p);rawCache={json,center:p,at:Date.now()};}if(stopped||id!==requestId)return;const data=parseRoadData(json,p);if(stopped||id!==requestId)return;clearDraw();lamps=data.lamps;lastFetch=p;lastFetchAt=Date.now();lastRoadCount=data.roads;lastBuildingCount=data.buildings;lastError=null;bodyPrimitive=buildBody(lamps,p);groundPrimitive=makeGround(lamps);for(const l of lamps)l.ground=groundHeight(l.lat,l.lon);bulbs=buildGlow(lamps);setVisible(isNight,agl);console.info("GeoFS Streetlights: generated",lamps.length,"road-derived lamps from",data.roads,"roads and",data.buildings,"building centroids. GeoFS",runtime.geofs,"Cesium",runtime.cesium,"© OpenStreetMap contributors.");}
  catch(e){lastError=String(e?.message||e);console.warn("GeoFS Streetlights: road data refresh failed; previous scene retained.",e);}finally{busy=false;}
 }
 function tick(){if(stopped||document.hidden)return;const p=getPose();if(!p)return;const agl=aglFeet(p);isNight=nightNow(p);if(lastFetch&&distance(p,lastFetch)>CFG.renderRadius*1.55)setVisible(false,agl);else setVisible(isNight,agl);const anchor=lastFetch||lastAttempt,due=!anchor||distance(p,anchor)>CFG.refreshMove||Date.now()-(lastFetch?lastFetchAt:lastAttemptAt)>CFG.refreshMs;if(due)refresh(false);}
 function stop(){if(stopped)return;stopped=true;requestId++;if(timer)clearInterval(timer);timer=0;clearDraw();lamps=[];rawCache=null;if(window[KEY]===api)delete window[KEY];window.__GeoFSStreetlightsBooting=false;try{scene.requestRender?.();}catch(e){}}
 const api={stop,refresh:()=>refresh(true),status:()=>({running:!stopped,simulator:"GeoFS "+runtime.geofs,cesium:runtime.cesium,mobile:runtime.mobile,resolutionScale:runtime.resolutionScale,lights:lamps.length,roads:lastRoadCount,buildingCentroids:lastBuildingCount,night:isNight,fetching:busy,lastFetch,lastFetchAt,aglFeet:typeof getPose()==="object"?aglFeet(getPose()):null,detailPoleRadiusM:CFG.bodyRadius,maxAglFt:CFG.maxAglFt,bodyAglFt:CFG.bodyAglFt,maxLights:CFG.maxLights,groundDecals:!!groundPrimitive,lastError,runtime,method:"OSM road geometry + inferred width + built-density adaptive spacing; terrain-clamped photometric ellipse + batched detailed fixtures"}),config:CFG};
 window[KEY]=api;window.__GeoFSStreetlightsBooting=false;console.info("GeoFS Streetlights Realism Edition attached",runtime);refresh(true);timer=setInterval(tick,CFG.checkMs);
}
wait();
})();
