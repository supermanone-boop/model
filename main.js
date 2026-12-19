(()=>{
"use strict";
try{window.__GeoFSNightLightReflection?.stop?.()}catch(e){}
try{window.__geoBuildingsReflection?.stop?.()}catch(e){}
try{window.__aircraftAllFinish?.stop?.()}catch(e){}
try{window.__reflectionFinish?.stop?.()}catch(e){}
const W=window,C=W.Cesium,G=W.geofs;
if(!C||!G?.api?.viewer||!G.aircraft?.instance)throw Error("GeoFS / Cesium / aircraft not ready");
const viewer=G.api.viewer,scene=viewer.scene;
const MAX_LIGHTS=12,MAX_RANGE=1500,MAX_RUNWAY_PATCHES=42;
const active=new Map(),nativeBillboards=new Set(),runwayMeta=new Map(),groundPatches=new Map();
let currentAircraft=null,currentParts=null,sharedShader=null,sourceTimer=null,scanTimer=null,groundTimer=null,preRenderHandler=null,stage=null;
let originalBillboard=null,hookedBillboard=null,nightFactor=0,groundDir=new C.Cartesian2(0,-1),sourceCache=[],stopped=false,stageError=null;
const z4=()=>new C.Matrix4(0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0);
const positionMatrices=Array.from({length:3},z4),colorMatrices=Array.from({length:3},z4);
const invViewport=new C.Cartesian2(1,1),scratch4=new C.Cartesian4(),scratch3=new C.Cartesian3();
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const smooth=(a,b,x)=>{x=clamp((x-a)/(b-a),0,1);return x*x*(3-2*x)};
const log=(...a)=>console.info("[GeoFS Night Lighting]",...a);
function getNight(){
 const s=Number(G.fx?.sunDotNormal);
 if(!Number.isFinite(s))return G.isNight?1:0;
 const solar=1-smooth(-.18,.12,s);
 return clamp(G.isNight?Math.max(solar,.72):solar,0,1);
}
nightFactor=getNight();
function updateGroundDirection(){
 try{
  const cam=viewer.camera;
  const up=C.Ellipsoid.WGS84.geodeticSurfaceNormal(cam.positionWC,new C.Cartesian3());
  const down=C.Cartesian3.negate(up,new C.Cartesian3());
  const x=C.Cartesian3.dot(down,cam.rightWC),y=C.Cartesian3.dot(down,cam.upWC),m=Math.hypot(x,y);
  groundDir=m>.025?new C.Cartesian2(x/m,y/m):new C.Cartesian2(0,-1);
 }catch(e){groundDir=new C.Cartesian2(0,-1)}
}
function lightInfo(image){
 const s=String(image||"").toLowerCase();
 if(s.includes("redpapi"))return{rgb:[1,.12,.075],intensity:1.65,kind:"papi",range:900};
 if(s.includes("whitepapi"))return{rgb:[1,.88,.72],intensity:1.55,kind:"papi",range:900};
 if(s.includes("redlight")||s.includes("redflare"))return{rgb:[1,.10,.07],intensity:1.55,kind:"runway",range:1300};
 if(s.includes("greenlight")||s.includes("greenflare"))return{rgb:[.16,1,.30],intensity:1.50,kind:"runway",range:1300};
 if(s.includes("yellowlight")||s.includes("yellowflare"))return{rgb:[1,.70,.30],intensity:1.55,kind:"runway",range:1300};
 if(s.includes("orangelight"))return{rgb:[1,.40,.13],intensity:1.50,kind:"runway",range:1150};
 if(s.includes("whitelight"))return{rgb:[1,.94,.84],intensity:1.65,kind:"runway",range:1300};
 return null;
}
function billboardOf(w){return w?._billboard?._billboard||w?._billboard||null}
function registerBillboard(w,meta){
 if(!w)return;
 const info=lightInfo(w._options?.image||w._options?.url);
 if(!info)return;
 nativeBillboards.add(w);
 if(meta)runwayMeta.set(w,meta);
}
function hookBillboards(){
 const api=G.api;
 if(typeof api?.billboard!=="function")return;
 originalBillboard=api.billboard;
 hookedBillboard=function(){originalBillboard.apply(this,arguments);registerBillboard(this,null);return this};
 hookedBillboard.prototype=originalBillboard.prototype;
 try{Object.setPrototypeOf(hookedBillboard,originalBillboard)}catch(e){}
 api.billboard=hookedBillboard;
}
function seedRunwayLights(){
 const runways=G.runways?.nearRunways||{};
 for(const runway of Object.values(runways)){
  if(!runway||typeof runway!=="object")continue;
  const heading=Number(runway.headingRad??runway.heading)||0;
  for(const light of runway.lights||[])registerBillboard(light?._billboard,{kind:"runway",heading});
  for(const papi of runway.PAPIs||[])for(const row of papi?.lights||[]){
   registerBillboard(row?.white?._billboard,{kind:"papi",heading});
   registerBillboard(row?.red?._billboard,{kind:"papi",heading});
  }
 }
}
function billboardSource(w){
 const b=billboardOf(w);
 if(!b||b.show===false)return null;
 const info=lightInfo(w._options?.image||w._options?.url);
 if(!info)return null;
 let pos=b.position;
 if(!pos&&Array.isArray(w._lla))pos=C.Cartesian3.fromDegrees(Number(w._lla[1]),Number(w._lla[0]),Number(w._lla[2])||0);
 if(!pos||!Number.isFinite(pos.x))return null;
 const col=b.color,alpha=Number.isFinite(col?.alpha)?col.alpha:1,meta=runwayMeta.get(w);
 const rgb=info.rgb.map((x,i)=>x*clamp(Number(col?.[i===0?"red":i===1?"green":"blue"]??1),0,1));
 return{position:C.Cartesian3.clone(pos),rgb,intensity:info.intensity*clamp(alpha,0,1),range:info.range,kind:meta?.kind||info.kind,heading:meta?.heading||0};
}
function collectNativeSources(){
 seedRunwayLights();
 const out=[];
 for(const w of nativeBillboards){
  const s=billboardSource(w);
  if(s)out.push(s);
  else{const b=billboardOf(w);if(!b||b.isDestroyed?.()){nativeBillboards.delete(w);runwayMeta.delete(w)}}
 }
 return out;
}
function collectStreetSources(){
 const api=W.__GeoFSStreetlights;
 if(typeof api?.reflectionSources!=="function")return[];
 let arr=[];
 try{arr=api.reflectionSources()||[]}catch(e){return[]}
 return arr.filter(s=>s?.position&&Number.isFinite(s.position.x)).map(s=>({
  position:C.Cartesian3.clone(s.position),
  rgb:Array.isArray(s.rgb)?s.rgb.slice(0,3):[1,.88,.72],
  intensity:clamp(Number(s.intensity)||0,0,5),
  range:clamp(Number(s.range)||260,50,800),
  kind:"streetlight",heading:0
 }));
}
function aircraftPosition(){
 const l=G.aircraft?.instance?.llaLocation;
 if(!l||!Number.isFinite(Number(l[0]))||!Number.isFinite(Number(l[1])))return null;
 return C.Cartesian3.fromDegrees(Number(l[1]),Number(l[0]),Number(l[2])||0);
}
function collectSources(){
 const center=aircraftPosition();
 if(!center)return[];
 const all=collectStreetSources().concat(collectNativeSources()),unique=new Map();
 for(const s of all){
  const d=C.Cartesian3.distance(center,s.position);
  if(d>Math.min(s.range,MAX_RANGE)||s.intensity<=.01)continue;
  const key=[Math.round(s.position.x/1.5),Math.round(s.position.y/1.5),Math.round(s.position.z/1.5)].join(":");
  const prev=unique.get(key);
  if(!prev||s.intensity>prev.intensity)unique.set(key,{...s,distance:d});
 }
 return[...unique.values()].sort((a,b)=>a.distance-b.distance).slice(0,MAX_LIGHTS);
}
function packLights(items,start,colors,camera,matrix){
 for(let i=0;i<4;i++){
  const s=items[start+i];
  if(!s)scratch4.x=scratch4.y=scratch4.z=scratch4.w=0;
  else if(colors){scratch4.x=s.rgb[0];scratch4.y=s.rgb[1];scratch4.z=s.rgb[2];scratch4.w=s.intensity*nightFactor;}
  else{
   C.Matrix4.multiplyByPoint(camera.viewMatrix,s.position,scratch3);
   scratch4.x=scratch3.x;scratch4.y=scratch3.y;scratch4.z=scratch3.z;scratch4.w=s.range;
  }
  C.Matrix4.setColumn(matrix,i,scratch4,matrix);
 }
 return matrix;
}
const localLights=Array.from({length:MAX_LIGHTS},(_,i)=>{
 const g=Math.floor(i/4),j=i%4;
 return `{
vec4 lp=u_nlr_p${g}[${j}];
vec4 lc=u_nlr_c${g}[${j}];
if(lp.w>0.0&&lc.a>0.001){
 vec3 delta=lp.xyz-v_positionEC;
 float dist=length(delta);
 if(dist>0.05&&dist<lp.w){
  vec3 L=delta/dist;
  float NL=max(dot(N,L),0.0);
  float NV=max(abs(dot(N,V)),0.001);
  vec3 hv=L+V;
  float hlen=length(hv);
  vec3 H=hlen>0.001?hv/hlen:N;
  float NH=max(dot(N,H),0.0);
  float VH=max(dot(V,H),0.0);
  float rough=clamp(material.roughness,0.075,0.42);
  float a=rough*rough;
  float a2=a*a;
  float denom=NH*NH*(a2-1.0)+1.0;
  float D=a2/max(3.14159265*denom*denom,0.000001);
  float k=(rough+1.0)*(rough+1.0)*0.125;
  float GV=NV/(NV*(1.0-k)+k);
  float GL=NL/(NL*(1.0-k)+k);
  vec3 F0=clamp(material.specular,vec3(0.04),vec3(0.98));
  vec3 F=F0+(vec3(1.0)-F0)*pow(1.0-VH,5.0);
  vec3 spec=F*(D*GV*GL/max(4.0*NV*NL,0.001));
  vec3 diffuse=material.diffuse*(vec3(1.0)-F)*0.025;
  float fade=pow(max(1.0-dist/lp.w,0.0),1.35);
  float attenuation=fade/(1.0+dist*dist*0.000006);
  vec3 lightLinear=pow(max(lc.rgb,vec3(0.0)),vec3(2.2));
  localEmission+=(spec+diffuse)*lightLinear*lc.a*attenuation*NL*0.26;
 }
}
}`;
}).join("\n");
function createAircraftShader(){
 const uniforms={};
 for(let i=0;i<3;i++){
  uniforms["u_nlr_p"+i]={type:C.UniformType.MAT4,value:C.Matrix4.clone(positionMatrices[i])};
  uniforms["u_nlr_c"+i]={type:C.UniformType.MAT4,value:C.Matrix4.clone(colorMatrices[i])};
 }
 return new C.CustomShader({
  mode:C.CustomShaderMode.MODIFY_MATERIAL,
  lightingModel:C.LightingModel.PBR,
  uniforms,
  fragmentShaderText:`
void fragmentMain(FragmentInput fsInput,inout czm_modelMaterial material){
vec3 N=normalize(material.normalEC);
vec3 V=normalize(-v_positionEC);
vec3 localEmission=vec3(0.0);
${localLights}
material.emissive+=min(localEmission,vec3(1.15));
}
`
 });
}
function scanAircraft(){
 const inst=G.aircraft?.instance;
 if(!inst)return;
 if(inst!==currentAircraft||inst.parts!==currentParts){detachAircraft();currentAircraft=inst;currentParts=inst.parts}
 const parts=inst.parts||{},wheelList=Array.isArray(inst.wheels)?inst.wheels:Object.values(inst.wheels||{}),wheelRefs=new Set(wheelList),wheelModels=new Set(),candidates=new Map();
 for(const [name,p] of Object.entries(parts)){
  if(!p||typeof p!=="object")continue;
  const model=p["3dmodel"]?._model;
  const wheel=String(p.type||"").toLowerCase()==="wheel"||wheelRefs.has(p)||wheelRefs.has(name);
  if(wheel){if(model)wheelModels.add(model);continue}
  if(model){if(!candidates.has(model))candidates.set(model,[]);candidates.get(model).push(name)}
 }
 for(const m of wheelModels)candidates.delete(m);
 if(!sharedShader)sharedShader=createAircraftShader();
 for(const m of [...active.keys()])if(!candidates.has(m))detachModel(m);
 for(const [m,names] of candidates){
  if(active.has(m)||m.customShader)continue;
  try{m.customShader=sharedShader;active.set(m,{names})}catch(e){console.warn("[Night Lighting] Aircraft part skipped",names,e)}
 }
}
function detachModel(m){
 if(!active.has(m))return;
 try{if(m.customShader===sharedShader)m.customShader=undefined}catch(e){}
 active.delete(m);
}
function detachAircraft(){for(const m of [...active.keys()])detachModel(m);currentAircraft=null;currentParts=null}
function updateAircraftLights(){
 if(!sharedShader||!active.size)return;
 const cam=viewer.camera;
 try{
  for(let i=0;i<3;i++){
   sharedShader.setUniform("u_nlr_p"+i,packLights(sourceCache,i*4,false,cam,positionMatrices[i]));
   sharedShader.setUniform("u_nlr_c"+i,packLights(sourceCache,i*4,true,cam,colorMatrices[i]));
  }
 }catch(e){}
}
function makeGlowCanvas(){
 const c=document.createElement("canvas");c.width=128;c.height=128;
 const x=c.getContext("2d"),g=x.createRadialGradient(64,64,0,64,64,63);
 g.addColorStop(0,"rgba(255,255,255,0.58)");
 g.addColorStop(.12,"rgba(255,255,255,0.38)");
 g.addColorStop(.34,"rgba(255,255,255,0.15)");
 g.addColorStop(.68,"rgba(255,255,255,0.035)");
 g.addColorStop(1,"rgba(255,255,255,0)");
 x.fillStyle=g;x.fillRect(0,0,128,128);return c;
}
const glowCanvas=makeGlowCanvas();
function updateRunwayGround(){
 const center=aircraftPosition();
 if(!center||nightFactor<.06){for(const p of groundPatches.values())p.entity.show=false;return}
 const selected=collectNativeSources().filter(s=>s.kind==="runway").map(s=>({...s,d:C.Cartesian3.distance(center,s.position)})).filter(s=>s.d<1400).sort((a,b)=>a.d-b.d).slice(0,MAX_RUNWAY_PATCHES);
 const keep=new Set();
 for(let i=0;i<selected.length;i+=2){
  const s=selected[i],cart=C.Cartographic.fromCartesian(s.position);
  if(!cart)continue;
  const key=Math.round(cart.longitude*1e5)+":"+Math.round(cart.latitude*1e5);
  keep.add(key);
  let rec=groundPatches.get(key);
  const alpha=.13*nightFactor*clamp(s.intensity/1.5,.65,1.25);
  const color=new C.Color(s.rgb[0],s.rgb[1],s.rgb[2],alpha);
  if(!rec){
   const entity=viewer.entities.add({
    position:C.Cartesian3.fromRadians(cart.longitude,cart.latitude,0),
    ellipse:{semiMajorAxis:8,semiMinorAxis:3.5,height:0,heightReference:C.HeightReference.CLAMP_TO_GROUND,rotation:s.heading||0,material:new C.ImageMaterialProperty({image:glowCanvas,transparent:true,color}),granularity:C.Math.toRadians(3)}
   });
   rec={entity};groundPatches.set(key,rec);
  }else{
   rec.entity.show=true;
   try{rec.entity.ellipse.material.color=color}catch(e){}
  }
 }
 for(const [key,rec] of [...groundPatches])if(!keep.has(key)){viewer.entities.remove(rec.entity);groundPatches.delete(key)}
}
function calcGroundDirection(){
 const cam=viewer.camera;
 try{
  const up=C.Ellipsoid.WGS84.geodeticSurfaceNormal(cam.positionWC,new C.Cartesian3());
  const down=C.Cartesian3.negate(up,new C.Cartesian3());
  const x=C.Cartesian3.dot(down,cam.rightWC),y=C.Cartesian3.dot(down,cam.upWC),m=Math.hypot(x,y);
  if(m>.025)groundDir=new C.Cartesian2(x/m,y/m);
 }catch(e){}
 return groundDir;
}
function addBuildingWindowSpill(){
 if(stage||!C.PostProcessStage)return;
 if(scene.context?.depthTexture===false){stageError="Depth textures unavailable";return}
 const fragmentShader=`
precision highp float;
uniform sampler2D colorTexture;
uniform sampler2D depthTexture;
uniform float u_night;
uniform float u_strength;
uniform vec2 u_groundDir;
uniform vec2 u_invViewport;
in vec2 v_textureCoordinates;
vec3 worldAt(vec2 pixel,float depth){
 vec4 eye=czm_windowToEyeCoordinates(pixel,depth);
 vec4 world=czm_inverseView*eye;
 return world.xyz/world.w;
}
vec3 normalAt(vec2 pixel,float depth,out float valid){
 vec2 dx=vec2(2.0,0.0),dy=vec2(0.0,2.0);
 vec2 ux=(pixel+dx)*u_invViewport,uy=(pixel+dy)*u_invViewport;
 float zx=texture(depthTexture,ux).r;
 float zy=texture(depthTexture,uy).r;
 valid=0.0;
 if(zx>=0.999999||zy>=0.999999)return vec3(0.0);
 vec3 p=worldAt(pixel,depth);
 vec3 px=worldAt(pixel+dx,zx)-p;
 vec3 py=worldAt(pixel+dy,zy)-p;
 vec3 n=cross(px,py);
 float nl=length(n);
 if(nl<0.0001)return vec3(0.0);
 valid=1.0;
 return n/nl;
}
void main(){
 vec2 uv=v_textureCoordinates;
 vec4 base=texture(colorTexture,uv);
 if(u_night<0.12){gl_FragColor=base;return;}
 float targetDepth=texture(depthTexture,uv).r;
 if(targetDepth>=0.999999){gl_FragColor=base;return;}
 vec2 targetPixel=uv/u_invViewport;
 vec3 targetWorld=worldAt(targetPixel,targetDepth);
 vec3 up=normalize(targetWorld);
 float targetLum=dot(base.rgb,vec3(0.2126,0.7152,0.0722));
 float darkGround=1.0-smoothstep(0.12,0.48,targetLum);
 if(darkGround<0.01){gl_FragColor=base;return;}
 float targetNormalValid;
 vec3 targetNormal=normalAt(targetPixel,targetDepth,targetNormalValid);
 if(targetNormalValid<0.5){gl_FragColor=base;return;}
 vec3 cameraWorld=(czm_inverseView*vec4(0.0,0.0,0.0,1.0)).xyz;
 if(dot(targetNormal,cameraWorld-targetWorld)<0.0)targetNormal=-targetNormal;
 float groundMask=smoothstep(0.58,0.94,abs(dot(targetNormal,up)));
 if(groundMask<0.02){gl_FragColor=base;return;}
 vec2 texel=u_invViewport;
 vec3 spill=vec3(0.0);
 for(int i=1;i<=5;i++){
  float stepPixels=float(i)*4.0;
  vec2 sourceUV=uv-u_groundDir*texel*stepPixels;
  if(any(lessThan(sourceUV,vec2(0.002)))||any(greaterThan(sourceUV,vec2(0.998))))continue;
  vec4 sourceColor=texture(colorTexture,sourceUV);
  float lum=dot(sourceColor.rgb,vec3(0.2126,0.7152,0.0722));
  float windowMask=smoothstep(0.46,0.86,lum);
  if(windowMask<0.015)continue;
  float sourceDepth=texture(depthTexture,sourceUV).r;
  if(sourceDepth>=0.999999)continue;
  vec2 sourcePixel=sourceUV/texel;
  vec3 sourceWorld=worldAt(sourcePixel,sourceDepth);
  vec3 sourceUp=normalize(sourceWorld);
  float heightAbove=dot(sourceWorld-targetWorld,up);
  float heightMask=smoothstep(0.8,2.5,heightAbove)*(1.0-smoothstep(32.0,54.0,heightAbove));
  if(heightMask<0.01)continue;
  vec3 toTarget=targetWorld-sourceWorld;
  vec3 horizontal=toTarget-sourceUp*dot(toTarget,sourceUp);
  float horizontalDistance=length(horizontal);
  float distanceMask=1.0-smoothstep(5.0,58.0,horizontalDistance);
  if(distanceMask<0.01)continue;
  float sourceNormalValid;
  vec3 faceNormal=normalAt(sourcePixel,sourceDepth,sourceNormalValid);
  if(sourceNormalValid<0.5)continue;
  if(dot(faceNormal,cameraWorld-sourceWorld)<0.0)faceNormal=-faceNormal;
  float wallMask=1.0-smoothstep(0.20,0.78,abs(dot(faceNormal,sourceUp)));
  vec3 faceOut=faceNormal-sourceUp*dot(faceNormal,sourceUp);
  float faceLength=length(faceOut);
  if(faceLength<0.001)continue;
  float outward=smoothstep(-0.18,0.52,dot(faceOut/faceLength,horizontal/max(horizontalDistance,0.001)));
  float falloff=exp(-float(i)*0.22);
  float contribution=windowMask*heightMask*distanceMask*wallMask*outward*falloff;
  vec3 windowColor=max(sourceColor.rgb-vec3(0.025),vec3(0.0));
  spill+=windowColor*contribution;
 }
 vec3 addLight=min(spill*(0.27*u_strength),vec3(0.23))*darkGround*groundMask*u_night;
 gl_FragColor=vec4(base.rgb+addLight,base.a);
}
`;
 try{
  stage=new C.PostProcessStage({
   name:"geofs-night-window-ground-spill-v3",
   fragmentShader,
   textureScale:.75,
   sampleMode:C.PostProcessStageSampleMode?.LINEAR??0,
   uniforms:{
    u_night:()=>nightFactor,
    u_strength:1.0,
    u_groundDir:()=>calcGroundDirection(),
    u_invViewport:()=>{invViewport.x=1/Math.max(scene.drawingBufferWidth,1);invViewport.y=1/Math.max(scene.drawingBufferHeight,1);return invViewport}
   }
  });
  stage.enabled=!!G.buildings?.simple3DTileProvider&&nightFactor>.12;
  scene.postProcessStages.add(stage);
 }catch(e){stageError=String(e?.message||e);stage=null;console.warn("[Night Lighting] Window spill stage unavailable",e)}
}
function updateNight(){
 nightFactor=getNight();
 if(stage)stage.enabled=!!G.buildings?.simple3DTileProvider&&nightFactor>.12;
}
function rebuildSources(){sourceCache=collectSources()}
function preRender(){
 if(stopped)return;
 updateNight();
 updateAircraftLights();
 if(stage)stage.enabled=!!G.buildings?.simple3DTileProvider&&nightFactor>.12;
}
function scanAircraftSafe(){try{scanAircraft()}catch(e){console.warn("[Night Lighting] aircraft scan",e)}}
function refresh(){scanAircraftSafe();rebuildSources();updateRunwayGround();updateNight()}
function stop(){
 if(stopped)return;
 stopped=true;
 for(const t of [sourceTimer,scanTimer,groundTimer])if(t!==null)clearInterval(t);
 try{scene.preRender.removeEventListener(preRenderHandler)}catch(e){}
 try{if(originalBillboard&&G.api.billboard===hookedBillboard)G.api.billboard=originalBillboard}catch(e){}
 detachAircraft();
 for(const rec of groundPatches.values())try{viewer.entities.remove(rec.entity)}catch(e){}
 groundPatches.clear();
 try{if(stage)scene.postProcessStages.remove(stage)}catch(e){}
 try{sharedShader?.destroy()}catch(e){}
 nativeBillboards.clear();runwayMeta.clear();sourceCache=[];
 if(W.__GeoFSNightLightReflection===api)delete W.__GeoFSNightLightReflection;
 log("stopped");
}
const api={
 stop,refresh,status(){
  const street=collectStreetSources(),native=collectNativeSources();
  return{
   version:"2.0.0",
   nightFactor:+nightFactor.toFixed(3),
   nativeLightBillboards:native.length,
   runwayLights:native.filter(s=>s.kind==="runway").length,
   papiLights:native.filter(s=>s.kind==="papi").length,
   streetlights:street.length,
   aircraftModels:active.size,
   selectedAircraftLights:sourceCache.length,
   runwayGroundPatches:groundPatches.size,
   buildingProvider:!!G.buildings?.simple3DTileProvider,
   buildingNightTexture:G.buildings?.makeTextureURL?.()||null,
   windowGroundSpill:!!stage,
   windowSpillEnabled:!!stage?.enabled,
   windowSpillReady:!!stage?.ready,
   windowSpillScale:.75,
   depthTextureSupported:scene.context?.depthTexture!==false,
   windowSpillError:stageError
  };
 },get sources(){return sourceCache.length},get activeModels(){return active.size},get nightFactor(){return nightFactor}
};
W.__GeoFSNightLightReflection=api;
hookBillboards();
seedRunwayLights();
scanAircraftSafe();
rebuildSources();
addBuildingWindowSpill();
updateRunwayGround();
preRenderHandler=preRender;
scene.preRender.addEventListener(preRenderHandler);
sourceTimer=setInterval(()=>{if(!stopped)rebuildSources()},650);
scanTimer=setInterval(()=>{if(!stopped)scanAircraftSafe()},850);
groundTimer=setInterval(()=>{if(!stopped)updateRunwayGround()},1500);
log("started",api.status());
if(typeof W.__GeoFSStreetlights?.reflectionSources!=="function")console.warn("[Night Lighting] Load the supplied Streetlights ReflectionBridge to include streetlamp emitters.");
})();
