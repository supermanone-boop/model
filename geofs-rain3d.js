(() => {
"use strict";
const C=window.Cesium,G=window.geofs,V=G?.api?.viewer||G?.viewer||window.viewer,S=V?.scene;
if(!C||!S?.primitives||!C.Matrix4||!C.PostProcessStage)throw Error("GeoFS Cesium 1.136 scene not found");
window.__geofsRain3D?.destroy?.();
const MAX_SCREEN=32,GRAVITY=9.80665,RHO_WATER=998,SIGMA=0.072,MU_AIR=1.81e-5;
const state={running:true,panes:[],handler:null,calModel:null,points:[],oldPickTranslucent:null,oldUseDepth:null,stage:null,preRemove:null,raf:0,last:0,manualRain:null,manualWind:null,screenCount:0,screenA:[],screenB:[],screenC:[],invViewport:new C.Cartesian2(1,1),rain:0,opticalStrength:1,debug:false,motion:new WeakMap(),frameVelocity:new Map(),framePose:new Map(),surfaceOffset:.00012};
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const rnd=(a,b)=>a+Math.random()*(b-a);
const v3=(x=0,y=0,z=0)=>new C.Cartesian3(x,y,z);
const mag=a=>Math.hypot(a.x,a.y,a.z);
const norm=a=>{const m=mag(a);return m>1e-12?C.Cartesian3.multiplyByScalar(a,1/m,new C.Cartesian3()):v3();};
const dot=(a,b)=>C.Cartesian3.dot(a,b);
const add=(a,b)=>C.Cartesian3.add(a,b,new C.Cartesian3());
const sub=(a,b)=>C.Cartesian3.subtract(a,b,new C.Cartesian3());
const mul=(a,s)=>C.Cartesian3.multiplyByScalar(a,s,new C.Cartesian3());
const cross=(a,b)=>C.Cartesian3.cross(a,b,new C.Cartesian3());
const finite=n=>Number.isFinite(n);
const modelMatrix=m=>{const a=m?.modelMatrix;return a&&typeof a==="object"&&finite(Number(a[0]))&&finite(Number(a[5]))&&finite(Number(a[10]))&&finite(Number(a[15]))?m:null;};
function weatherObjects(){
 const roots=[window.weather,G.weather,G.environment?.weather,G.settings?.weather,G.weatherManager,G.environment,G.settings];
 const out=[];
 for(const x of roots){if(!x||typeof x!=="object")continue;out.push(x);for(const k of ["definition","current","currentWeather","weather","conditions","preset"])if(x[k]&&typeof x[k]==="object")out.push(x[k]);}
 return out;
}
function numberFrom(objects,keys){for(const o of objects)for(const k of keys){const v=o?.[k];if(v!==undefined&&v!==null&&v!==""&&finite(Number(v)))return Number(v);}return null;}
function readRain(){
 if(state.manualRain!==null)return state.manualRain;
 const W=window.weather||G.weather||{},def=W.definition||W.manualDefinition||{};
 const type=String(def.precipitationType||"").toLowerCase();
 if(type!=="rain")return 0;
 let amount=Number(def.precipitationAmount);
 if(!finite(amount))return .4;
 const bounds=W.definitionBounds?.precipitationAmount;
 if(Array.isArray(bounds)&&bounds.length>=2&&finite(Number(bounds[0]))&&finite(Number(bounds[1]))&&Number(bounds[1])>Number(bounds[0]))amount=(amount-Number(bounds[0]))/(Number(bounds[1])-Number(bounds[0]));
 else if(amount>1)amount/=100;
 return clamp(amount,0,1);
}
function readEnvironment(){
 const a=G.animation?.values||G.animations?.values||{},W=window.weather||G.weather||{},def=W.definition||W.manualDefinition||{},atm=W.atmosphere||{};
 const rhoRaw=Number(atm.airDensityAtAltitude),rho=finite(rhoRaw)&&rhoRaw>0?clamp(rhoRaw,.2,1.35):1.225;
 const tasKt=numberFrom([a],["ktas","tas"]),iasKt=numberFrom([a],["kias"]);
 const tas=tasKt!==null?Math.max(0,tasKt)*.514444:Math.max(0,iasKt||0)*.514444*Math.sqrt(1.225/rho);
 const heading=numberFrom([a],["heading360","heading"])||0;
 const pitch=numberFrom([a],["pitch"])||0;
 const currentSpeed=Number(W.currentWindSpeedMs),definedSpeed=Number(def.windSpeedMS),currentDirection=Number(W.currentWindDirection),definedDirection=Number(def.windDirection);
 const ws=state.manualWind?.speed??(finite(currentSpeed)?currentSpeed:(finite(definedSpeed)?definedSpeed:0));
 const wd=state.manualWind?.from??(finite(currentDirection)?currentDirection:(finite(definedDirection)?definedDirection:0));
 const gust=Math.max(0,Number(def.windGustMS)||0);
 const tempK=Number(atm.airTempAtAltitudeKelvin),tempC=finite(tempK)&&tempK>150?tempK-273.15:(Number(atm.airTempAtAltitude)||15);
 let humidityRaw=numberFrom([W,def,atm],["relativeHumidity","humidity"]);
 let humidity=humidityRaw===null?.72:(humidityRaw>1?humidityRaw/100:humidityRaw);
 humidity=clamp(humidity,0,1);
 const turbulence=clamp(Number(def.turbulences)||0,0,10);
 return {rain:readRain(),tas,heading,pitch,windSpeed:Math.max(0,ws),windFrom:wd,gust,rho,tempC,humidity,turbulence};
}
function isUsableModel(x){return !!modelMatrix(x)&&!(typeof x.isDestroyed==="function"&&x.isDestroyed());}
function modelFromPick(p){
 const list=[p?.primitive,p?.id,p?.collection,p?.primitive?.model,p?.primitive?._model,p?.id?.model,p?.id?.primitive];
 for(const x of list)if(isUsableModel(x))return x;
 return null;
}
function sameMatrix(a,b){const x=a?.modelMatrix,y=b?.modelMatrix;if(!x||!y)return false;for(let i=0;i<16;i++)if(Math.abs(x[i]-y[i])>1e-5)return false;return true;}
function restorePickFlags(){if(state.oldPickTranslucent!==null){try{S.pickTranslucentDepth=state.oldPickTranslucent;}catch(e){}state.oldPickTranslucent=null;}if(state.oldUseDepth!==null){try{S.useDepthPicking=state.oldUseDepth;}catch(e){}state.oldUseDepth=null;}}
function stopCalibration(){if(state.handler){try{if(!state.handler.isDestroyed())state.handler.destroy();}catch(e){}state.handler=null;}restorePickFlags();state.calModel=null;state.points=[];}
function cameraLocalPoint(inv){const cam=S.camera?.positionWC||S.camera?.position;if(!cam)return null;return C.Matrix4.multiplyByPoint(inv,cam,new C.Cartesian3());}
function calibrate(modelOverride=null){
 if(!S.pickPositionSupported)throw Error("scene.pickPosition is unsupported by this WebGL context");
 stopCalibration();state.points=[];state.calModel=null;
 state.oldPickTranslucent=S.pickTranslucentDepth;state.oldUseDepth=S.useDepthPicking;
 try{S.useDepthPicking=true;S.pickTranslucentDepth=true;}catch(e){}
 state.handler=new C.ScreenSpaceEventHandler(S.canvas);
 state.handler.setInputAction(m=>{
  try{
   const picked=S.pick(m.position),model=(modelOverride&&isUsableModel(modelOverride)?modelOverride:null)||modelFromPick(picked);
   if(!model){console.warn("[Rain3D] クリック位置からCesium Modelを特定できません。窓ガラスの中央をクリックしてください。");return;}
   if(state.calModel&&!sameMatrix(state.calModel,model)){console.warn("[Rain3D] 同じ窓・同じ機体を続けて選択してください。");return;}
   const world=S.pickPosition(m.position);
   if(!world){console.warn("[Rain3D] 深度座標を取得できません。透明ガラスが深度を書き込まない場合は外側からクリックしてください。");return;}
   state.calModel ||= model;
   const inv=C.Matrix4.inverse(model.modelMatrix,new C.Matrix4());
   const local=C.Matrix4.multiplyByPoint(inv,world,new C.Cartesian3());
   state.points.push(local);
   console.log(`[Rain3D] 窓面測定 ${state.points.length}/9`);
   if(state.points.length===9){
    const pane=makePane(model,state.points);
    state.panes.push(pane);stopCalibration();
    console.info(`[Rain3D] 窓面登録完了: ${pane.width.toFixed(3)} × ${pane.height.toFixed(3)} m / 窓数 ${state.panes.length}`);
   }
  }catch(e){console.error("[Rain3D] Calibration error",e);}
 },C.ScreenSpaceEventType.LEFT_CLICK);
 console.info("[Rain3D] 9点を同一の窓に順番にクリック: 左上→上中央→右上→右中央→右下→下中央→左下→左中央→中央。可能なら外側から窓面を選択してください。");
}
const basis=t=>[2*(t-.5)*(t-1),4*t*(1-t),2*t*(t-.5)];
function makePane(model,pts){
 const grid=[[pts[0],pts[1],pts[2]],[pts[7],pts[8],pts[3]],[pts[6],pts[5],pts[4]]];
 function surf(u,v){const U=basis(clamp(u,0,1)),W=basis(clamp(v,0,1));let p=v3();for(let j=0;j<3;j++)for(let i=0;i<3;i++)p=add(p,mul(grid[j][i],U[i]*W[j]));return p;}
 const c=surf(.5,.5),du=sub(surf(.501,.5),surf(.499,.5)),dv=sub(surf(.5,.501),surf(.5,.499));
 let normal=norm(cross(du,dv));
 const inv=C.Matrix4.inverse(model.modelMatrix,new C.Matrix4()),cam=cameraLocalPoint(inv);
 if(cam&&dot(normal,sub(c,cam))>0)normal=mul(normal,-1);
 const width=mag(sub(surf(1,.5),surf(0,.5))),height=mag(sub(surf(.5,1),surf(.5,0)));
 if(!(width>.01&&height>.01&&width<100&&height<100))throw Error("窓面寸法が不正です。9点を窓の縁に沿って取り直してください。");
 return {model,grid,surf,normal,width,height,area:width*height,minDim:Math.min(width,height),drops:[],primitive:null,lastBuild:0,spawn:0,merge:0,wasWet:false,appearance:null};
}
function metric(vec,du,dv){const a=dot(du,du),b=dot(du,dv),c=dot(dv,dv),x=dot(vec,du),y=dot(vec,dv),det=a*c-b*b;if(Math.abs(det)<1e-12)return {u:0,v:0};return {u:(x*c-y*b)/det,v:(y*a-x*b)/det};}
function surfaceFrame(pane,u,v){const e=.001,u0=Math.max(0,u-e),u1=Math.min(1,u+e),v0=Math.max(0,v-e),v1=Math.min(1,v+e);const du=mul(sub(pane.surf(u1,v),pane.surf(u0,v)),1/(u1-u0));const dv=mul(sub(pane.surf(u,v1),pane.surf(u,v0)),1/(v1-v0));let n=norm(cross(du,dv));if(dot(n,pane.normal)<0)n=mul(n,-1);return {p:pane.surf(u,v),du,dv,n};}
function actualAircraftVelocity(model,now,env){
 const matrix=C.Matrix4.clone(model.modelMatrix,new C.Matrix4()),origin=C.Matrix4.getTranslation(matrix,new C.Cartesian3()),old=state.motion.get(model);
 let measured=null,previousMatrix=null,motionDt=0;
 if(old){const dt=(now-old.t)/1000;if(dt>.008&&dt<.5){previousMatrix=old.matrix;motionDt=dt;const raw=mul(sub(origin,old.p),1/dt),speed=mag(raw);if(speed<420){const previous=old.v||raw;measured=add(mul(previous,.68),mul(raw,.32));}}}
 const up=norm(origin),enu=C.Transforms.eastNorthUpToFixedFrame(origin),ec=C.Matrix4.getColumn(enu,0,new C.Cartesian4()),nc=C.Matrix4.getColumn(enu,1,new C.Cartesian4()),east=v3(ec.x,ec.y,ec.z),north=v3(nc.x,nc.y,nc.z);
 const heading=env.heading*Math.PI/180,pitch=clamp(env.pitch,-30,30)*Math.PI/180;
 const fallback=mul(norm(add(add(mul(north,Math.cos(heading)*Math.cos(pitch)),mul(east,Math.sin(heading)*Math.cos(pitch))),mul(up,Math.sin(pitch)))),env.tas);
 const result=measured&&mag(measured)>1?measured:fallback;
 state.motion.set(model,{p:origin,t:now,v:result,matrix});
 state.framePose.set(model,{previousMatrix,motionDt});
 return result;
}
function makeFlowContext(pane,env,now){
 const M=pane.model.modelMatrix,inv=C.Matrix4.inverse(M,new C.Matrix4()),origin=C.Matrix4.getTranslation(M,new C.Cartesian3()),up=norm(origin);
 const enu=C.Transforms.eastNorthUpToFixedFrame(origin),ec=C.Matrix4.getColumn(enu,0,new C.Cartesian4()),nc=C.Matrix4.getColumn(enu,1,new C.Cartesian4());
 const east=v3(ec.x,ec.y,ec.z),north=v3(nc.x,nc.y,nc.z);
 const gust=env.gust*(.45+.30*Math.sin(now*.00073+origin.x*.00001));
 const turbulence=env.turbulence*(.12+.018*env.tas)*Math.sin(now*.0019+origin.y*.00001);
 const ws=Math.max(0,env.windSpeed+gust+turbulence),wf=(env.windFrom+180)*Math.PI/180;
 const wind=add(mul(east,Math.sin(wf)*ws),mul(north,Math.cos(wf)*ws));
 const pose=state.framePose.get(pane.model),gravity=C.Matrix4.multiplyByPointAsVector(inv,mul(up,-GRAVITY),new C.Cartesian3());
 return {M,inv,pose,wind,gravity,fallbackVelocity:state.frameVelocity.get(pane.model)||v3(),rho:env.rho};
}
function localFlow(context,localPoint){
 let surfaceVelocity=context.fallbackVelocity;
 if(context.pose?.previousMatrix&&context.pose.motionDt>0&&localPoint){
  const current=C.Matrix4.multiplyByPoint(context.M,localPoint,new C.Cartesian3()),previous=C.Matrix4.multiplyByPoint(context.pose.previousMatrix,localPoint,new C.Cartesian3()),measured=mul(sub(current,previous),1/context.pose.motionDt);
  if(mag(measured)>1&&mag(measured)<450)surfaceVelocity=measured;
 }
 const airWorld=sub(context.wind,surfaceVelocity),air=C.Matrix4.multiplyByPointAsVector(context.inv,airWorld,new C.Cartesian3());
 return {gravity:context.gravity,air,airSpeed:mag(airWorld),rho:context.rho};
}
function randomPoint(){return {u:rnd(.018,.982),v:rnd(.018,.982)};}
function newDrop(pane,flow){
 const r=clamp(.00022+Math.pow(Math.random(),2.05)*.00155,.00022,.0022);
 let p=randomPoint();
 if(flow&&flow.airSpeed>5){
  const f=surfaceFrame(pane,.5,.5),tangent=sub(flow.air,mul(f.n,dot(flow.air,f.n))),uv=metric(tangent,f.du,f.dv);
  if(Math.max(Math.abs(uv.u),Math.abs(uv.v))>.3){
   if(Math.abs(uv.u)>Math.abs(uv.v))p.u=uv.u>0?.012:.988;
   else p.v=uv.v>0?.012:.988;
   if(Math.random()<.16)p=randomPoint();
  }
 }
 return {u:p.u,v:p.v,vu:0,vv:0,r,contact:rnd(1.02,1.32),age:0,phase:rnd(0,Math.PI*2),path:[],pathClock:0,elong:1};
}
function capVolume(r,theta){const R=r/Math.sin(theta),h=R*(1-Math.cos(theta));return Math.PI*h*(3*r*r+h*h)/6;}
function addPath(d,now){
 const last=d.path[d.path.length-1];
 if(!last||Math.hypot((d.u-last.u),(d.v-last.v))>.00016){d.path.push({u:d.u,v:d.v,t:now});if(d.path.length>9)d.path.shift();}
}
function coalesce(pane,now){
 const d=pane.drops;
 for(let i=0;i<d.length;i++){
  const a=d[i],f=surfaceFrame(pane,a.u,a.v);
  for(let j=i+1;j<d.length;j++){
   const b=d[j],delta=add(mul(f.du,b.u-a.u),mul(f.dv,b.v-a.v));
   if(mag(delta)<(a.r+b.r)*.82){
    const va=capVolume(a.r,a.contact),vb=capVolume(b.r,b.contact),total=va+vb,theta=(a.contact*va+b.contact*vb)/total;
    const wa=va/total,wb=vb/total;
    a.u=a.u*wa+b.u*wb;a.v=a.v*wa+b.v*wb;a.vu=a.vu*wa+b.vu*wb;a.vv=a.vv*wa+b.vv*wb;
    a.r=Math.min(pane.minDim*.012,Math.cbrt(total/Math.max(.01,capVolume(1,theta))));
    a.contact=theta;a.age=Math.min(a.age,b.age);addPath(a,now);
    d.splice(j,1);j--;
   }
  }
 }
}
function driveDrop(pane,d,f,flow,dt,env,now){
 const g=sub(flow.gravity,mul(f.n,dot(flow.gravity,f.n))),airT=sub(flow.air,mul(f.n,dot(flow.air,f.n)));
 const airTangent=mag(airT),r=Math.max(.00018,d.r),theta=d.contact;
 const reynolds=Math.max(100,flow.rho*flow.airSpeed*Math.sqrt(pane.area)/MU_AIR);
 const cf=clamp(.074/Math.pow(reynolds,.2),.0012,.008);
 const shear=.5*flow.rho*cf*flow.airSpeed*flow.airSpeed;
 const mass=RHO_WATER*capVolume(r,theta),projected=Math.PI*r*r;
 const shearAccel=mass>1e-12?clamp(shear*projected*1.35/mass,0,42):0;
 const airAcc=airTangent>1e-6?mul(airT, shearAccel/airTangent):v3();
 let drive=add(g,airAcc);const driveMag=mag(drive);
 const hysteresis=.018;
 const pin=3*SIGMA*hysteresis/(2*RHO_WATER*r*r);
 if(driveMag>pin)drive=mul(drive,(driveMag-pin)/driveMag);else drive=v3();
 const gustSide=Math.sin(now*.0014+d.phase)*env.turbulence*.035;
 drive=add(drive,mul(f.du,gustSide));
 const acc=metric(drive,f.du,f.dv);
 d.vu+=acc.u*dt;d.vv+=acc.v*dt;
 const drag=Math.exp(-dt*(2.1+Math.min(5,.0008/r)));
 d.vu*=drag;d.vv*=drag;
 let vel=add(mul(f.du,d.vu),mul(f.dv,d.vv)),speed=mag(vel);
 const maxSpeed=2.6;if(speed>maxSpeed){const k=maxSpeed/speed;d.vu*=k;d.vv*=k;vel=mul(vel,k);speed=maxSpeed;}
 const oldU=d.u,oldV=d.v;
 d.u+=d.vu*dt;d.v+=d.vv*dt;d.age+=dt;d.pathClock+=dt;
 if(d.pathClock>.10){d.pathClock=0;if(Math.hypot(d.u-oldU,d.v-oldV)>.000015)addPath(d,now);}
 for(let i=d.path.length-1;i>=0;i--)if(now-d.path[i].t>8500||env.rain<=0&&now-d.path[i].t>3600)d.path.splice(i,1);
 const weber=flow.rho*flow.airSpeed*flow.airSpeed*(2*r)/SIGMA;
 d.elong=clamp(1+Math.sqrt(Math.max(0,weber))*.045,1,2.35);
 if(env.rain<=0){const evap=1.5e-9*(1+flow.airSpeed/35)*clamp((env.tempC+8)/28,.25,1.8)*(1-env.humidity);d.r=Math.sqrt(Math.max(0,d.r*d.r-evap*dt));}
 if(d.u<.006||d.u>.994||d.v<.006||d.v>.994||d.r<.00013)return false;
 return true;
}
function updatePane(pane,dt,env,now){
 const center=surfaceFrame(pane,.5,.5),flowContext=makeFlowContext(pane,env,now),centerFlow=localFlow(flowContext,center.p),wet=env.rain,maxDrops=clamp(Math.round(48+pane.area*470),48,210);
 if(wet>0&&!pane.wasWet&&!pane.drops.length){const count=Math.min(maxDrops,Math.round(12+wet*50));for(let i=0;i<count;i++)pane.drops.push(newDrop(pane,centerFlow));}
 pane.wasWet=wet>0;
 if(wet>0&&pane.drops.length<maxDrops){pane.spawn+=dt*(5+wet*50);while(pane.spawn>=1&&pane.drops.length<maxDrops){pane.drops.push(newDrop(pane,centerFlow));pane.spawn--;}}
 for(let i=pane.drops.length-1;i>=0;i--){const d=pane.drops[i],f=surfaceFrame(pane,d.u,d.v),flow=localFlow(pane,env,now,f.p);if(!driveDrop(pane,d,f,flow,dt,env,now))pane.drops.splice(i,1);}
 pane.merge+=dt;if(pane.merge>.32){pane.merge=0;coalesce(pane,now);}
 if(pane.primitive&&pane.model.modelMatrix)C.Matrix4.clone(pane.model.modelMatrix,pane.primitive.modelMatrix);
 if(now-pane.lastBuild>145){rebuildPane(pane,env);pane.lastBuild=now;}
}
function appendVertex(pos,normals,p,n){pos.push(p.x,p.y,p.z);normals.push(n.x,n.y,n.z);return pos.length/3-1;}
function buildGeometry(pane,env){
 const positions=[],normals=[],indices=[],segs=14,rings=4,offset=state.surfaceOffset;
 for(const d of pane.drops){
  const f=surfaceFrame(pane,d.u,d.v);let axis=add(mul(f.du,d.vu),mul(f.dv,d.vv));axis=sub(axis,mul(f.n,dot(axis,f.n)));
  if(mag(axis)<1e-7){axis= f.du;axis=sub(axis,mul(f.n,dot(axis,f.n)));}axis=norm(axis);
  let side=norm(cross(f.n,axis));if(mag(side)<1e-8)continue;
  const elong=d.elong||1,theta=clamp(d.contact,.85,1.42),R=d.r/Math.sin(theta),base=add(f.p,mul(f.n,offset)),top=add(base,mul(f.n,R*(1-Math.cos(theta))));
  const ci=appendVertex(positions,normals,top,f.n),starts=[];
  for(let ring=1;ring<=rings;ring++){
   starts.push(positions.length/3);const alpha=theta*ring/rings,sn=Math.sin(alpha),cs=Math.cos(alpha);
   for(let s=0;s<segs;s++){
    const ph=2*Math.PI*s/segs,cp=Math.cos(ph),sp=Math.sin(ph),major=R*sn*cp*elong,minor=R*sn*sp/Math.sqrt(elong);
    const p=add(base,add(mul(axis,major),add(mul(side,minor),mul(f.n,R*(cs-Math.cos(theta))))));
    const n=norm(add(mul(axis,sn*cp/elong),add(mul(side,sn*sp*Math.sqrt(elong)),mul(f.n,cs))));
    appendVertex(positions,normals,p,n);
   }
  }
  for(let s=0;s<segs;s++)indices.push(ci,starts[0]+s,starts[0]+(s+1)%segs);
  for(let r=1;r<rings;r++)for(let s=0;s<segs;s++){const a=starts[r-1]+s,b=starts[r]+s,c=starts[r]+(s+1)%segs,e=starts[r-1]+(s+1)%segs;indices.push(a,b,c,a,c,e);}
  if(d.path.length>1){
   for(let k=1;k<d.path.length;k++){
    const p0=d.path[k-1],p1=d.path[k],f0=surfaceFrame(pane,p0.u,p0.v),f1=surfaceFrame(pane,p1.u,p1.v);
    const tangent=sub(f1.p,f0.p);if(mag(tangent)<1e-7)continue;
    const n=norm(add(f0.n,f1.n)),sideRibbon=norm(cross(n,tangent));if(mag(sideRibbon)<1e-7)continue;
    const fade=k/d.path.length,width=d.r*(.08+.12*fade),q0=add(f0.p,mul(n,offset*1.5)),q1=add(f1.p,mul(n,offset*1.5));
    const a=appendVertex(positions,normals,add(q0,mul(sideRibbon,width)),n),b=appendVertex(positions,normals,sub(q0,mul(sideRibbon,width)),n),c=appendVertex(positions,normals,add(q1,mul(sideRibbon,width*.78)),n),e=appendVertex(positions,normals,sub(q1,mul(sideRibbon,width*.78)),n);
    indices.push(a,b,c,b,e,c);
   }
  }
 }
 if(!indices.length)return null;
 const pos=new Float64Array(positions),nrm=new Float32Array(normals);
 return new C.Geometry({attributes:{position:new C.GeometryAttribute({componentDatatype:C.ComponentDatatype.DOUBLE,componentsPerAttribute:3,values:pos}),normal:new C.GeometryAttribute({componentDatatype:C.ComponentDatatype.FLOAT,componentsPerAttribute:3,values:nrm})},indices:new Uint16Array(indices),primitiveType:C.PrimitiveType.TRIANGLES,boundingSphere:C.BoundingSphere.fromVertices(pos)});
}
function makeWaterAppearance(){
 try{
  const material=new C.Material({fabric:{type:"GeoFSPhysicalRainWater",uniforms:{},source:`czm_material czm_getMaterial(czm_materialInput i){
   czm_material m=czm_getDefaultMaterial(i);
   vec3 N=normalize(i.normalEC),V=normalize(i.positionToEyeEC),L=normalize(czm_sunDirectionEC),H=normalize(V+L);
   float NoV=max(dot(N,V),0.001),NoL=max(dot(N,L),0.0),NoH=max(dot(N,H),0.0),VoH=max(dot(V,H),0.0);
   float rough=0.055,a=rough*rough,a2=a*a,den=NoH*NoH*(a2-1.0)+1.0;
   float D=a2/max(3.14159265*den*den,0.00001),k=pow(rough+1.0,2.0)/8.0;
   float Gv=NoV/(NoV*(1.0-k)+k),Gl=NoL/(NoL*(1.0-k)+k);
   float F=0.0204+0.9796*pow(1.0-VoH,5.0);
   float spec=D*Gv*Gl*F/max(4.0*NoV*max(NoL,0.001),0.001);
   float broad=pow(max(dot(N,normalize(L+vec3(0.0,0.0,1.0))),0.0),28.0);
   m.diffuse=vec3(0.008,0.014,0.019);m.specular=vec3(0.92,0.97,1.0);m.shininess=180.0;
   m.emission=vec3(spec*1.9)+vec3(0.16,0.22,0.27)*broad;
   m.alpha=clamp(0.045+F*0.25+spec*0.42+broad*0.13,0.035,0.78);
   return m;
  }`}});
  return new C.MaterialAppearance({material,materialSupport:C.MaterialAppearance.MaterialSupport.BASIC,translucent:true,closed:false,faceForward:true,renderState:{depthTest:{enabled:true},depthMask:false,blending:C.BlendingState.ALPHA_BLEND,cull:{enabled:false}}});
 }catch(e){console.warn("[Rain3D] Water material fallback",e);return new C.MaterialAppearance({material:C.Material.fromType("Color",{color:new C.Color(.72,.87,.95,.26)}),materialSupport:C.MaterialAppearance.MaterialSupport.BASIC,translucent:true,closed:false,faceForward:true,renderState:{depthTest:{enabled:true},depthMask:false,blending:C.BlendingState.ALPHA_BLEND,cull:{enabled:false}}});}
}
function rebuildPane(pane,env){
 const geo=buildGeometry(pane,env);
 if(pane.primitive){try{S.primitives.remove(pane.primitive);}catch(e){}pane.primitive=null;}
 if(!geo)return;
 pane.appearance ||= makeWaterAppearance();
 pane.primitive=S.primitives.add(new C.Primitive({geometryInstances:new C.GeometryInstance({geometry:geo}),appearance:pane.appearance,modelMatrix:C.Matrix4.clone(pane.model.modelMatrix,new C.Matrix4()),asynchronous:false,compressVertices:false,allowPicking:false}));
}
const postFragment=`uniform sampler2D colorTexture;
uniform sampler2D depthTexture;
in vec2 v_textureCoordinates;
out vec4 out_FragColor;
uniform float u_dropCount;
uniform vec2 u_invViewport;
uniform float u_opticalStrength;
__DROPLET_UNIFORMS__
void main(){
 vec2 uv=v_textureCoordinates;vec3 result=texture(colorTexture,uv).rgb;
 for(int i=0;i<${MAX_SCREEN};i++){
  if(float(i)>=u_dropCount)break;
  vec4 a=getDropA(i);vec4 b=getDropB(i);vec4 c=getDropC(i);
  if(a.z<0.65||a.w<0.65)continue;
  float sceneZ=czm_readDepth(depthTexture,uv);
  if(sceneZ<0.999999){
   vec4 sceneEC=czm_inverseProjection*vec4(uv*2.0-1.0,sceneZ,1.0);sceneEC/=max(abs(sceneEC.w),0.000001);
   float sceneDepth=-sceneEC.z;
   if(sceneDepth+max(0.012,c.x*0.00004)<c.x)continue;
  }
  vec2 delta=(uv-a.xy)/u_invViewport;float co=b.x,si=b.y;
  vec2 p=vec2(co*delta.x+si*delta.y,-si*delta.x+co*delta.y);
  vec2 q=p/a.zw;float r2=dot(q,q);if(r2>=1.0)continue;
  float dome=sqrt(max(0.0,1.0-r2));
  float edge=1.0-smoothstep(0.72,1.0,r2);
  float rim=smoothstep(0.70,0.92,r2)*(1.0-smoothstep(0.94,1.0,r2));
  vec3 baseN=normalize(c.yzw);
  vec3 rightRaw=vec3(1.0,0.0,0.0)-baseN*baseN.x;
  if(dot(rightRaw,rightRaw)<0.0001)rightRaw=vec3(0.0,1.0,0.0)-baseN*baseN.y;
  vec3 viewRight=normalize(rightRaw);
  vec3 viewUp=normalize(cross(baseN,viewRight));
  vec3 tangentAxis=normalize(viewRight*co+viewUp*si);
  vec3 tangentSide=normalize(-viewRight*si+viewUp*co);
  vec3 N=normalize(baseN*dome+(tangentAxis*q.x+tangentSide*q.y)*0.88);
  float NoV=clamp(dot(N,vec3(0.0,0.0,1.0)),0.0,1.0);
  float fresnel=0.0204+0.9796*pow(1.0-NoV,5.0);
  float optical=clamp(b.z,0.0,1.8)*u_opticalStrength;
  vec2 shiftP=q*(1.0-dome)*(0.45+0.38*optical);
  vec2 shiftRot=vec2(co*shiftP.x-si*shiftP.y,si*shiftP.x+co*shiftP.y);
  vec2 refractUV=clamp(uv+shiftRot*a.zw*u_invViewport,vec2(0.001),vec2(0.999));
  vec3 refracted=texture(colorTexture,refractUV).rgb;
  vec3 incident=normalize(vec3(-q*0.12,-1.0));vec3 reflectedDir=reflect(incident,N);
  vec2 reflectShift=reflectedDir.xy*(max(a.z,a.w)*1.15/max(abs(reflectedDir.z),0.22))*u_invViewport;
  vec3 reflected=texture(colorTexture,clamp(uv+reflectShift,vec2(0.001),vec2(0.999))).rgb;
  vec3 reflected2=texture(colorTexture,clamp(uv+reflectShift*1.8,vec2(0.001),vec2(0.999))).rgb;
  reflected=mix(reflected,reflected2,0.22);
  vec3 L=normalize(czm_sunDirectionEC);vec3 H=normalize(L+vec3(0.0,0.0,1.0));
  float sunGlint=pow(max(dot(N,H),0.0),190.0);
  float skyGlint=pow(max(dot(N,normalize(vec3(-0.20,0.48,0.86))),0.0),26.0);
  float body=clamp(b.w,0.12,0.88)*edge;
  vec3 water=mix(refracted,reflected,clamp(fresnel*0.72+rim*0.08,0.0,0.82));
  water+=vec3(1.0,0.98,0.94)*sunGlint*0.72;
  water+=vec3(0.53,0.72,0.84)*skyGlint*0.14;
  water*=1.0-rim*0.13;
  water=mix(water,water+vec3(0.50,0.70,0.82)*rim*0.12,0.55);
  result=mix(result,water,body);
 }
 out_FragColor=vec4(result,1.0);
}`;
function makePostStage(){
 const decl=[],uniforms={u_dropCount:()=>state.screenCount,u_invViewport:()=>state.invViewport,u_opticalStrength:()=>state.opticalStrength};
 const gettersA=[],gettersB=[],gettersC=[];
 for(let i=0;i<MAX_SCREEN;i++){
  decl.push(`uniform vec4 u_dropA${i};uniform vec4 u_dropB${i};uniform vec4 u_dropC${i};`);
  gettersA.push(`if(i==${i})return u_dropA${i};`);gettersB.push(`if(i==${i})return u_dropB${i};`);gettersC.push(`if(i==${i})return u_dropC${i};`);
  state.screenA.push(new C.Cartesian4(0,0,0,0));state.screenB.push(new C.Cartesian4(0,0,0,0));state.screenC.push(new C.Cartesian4(0,0,0,0));
  uniforms[`u_dropA${i}`]=()=>state.screenA[i];uniforms[`u_dropB${i}`]=()=>state.screenB[i];uniforms[`u_dropC${i}`]=()=>state.screenC[i];
 }
 const shader=postFragment.replace("__DROPLET_UNIFORMS__",`${decl.join("\n")}\nvec4 getDropA(int i){${gettersA.join("")}return vec4(0.0);}\nvec4 getDropB(int i){${gettersB.join("")}return vec4(0.0);}\nvec4 getDropC(int i){${gettersC.join("")}return vec4(0.0);}`);
 const stage=new C.PostProcessStage({name:"geofs-physical-rain-glass-1-136",fragmentShader:shader,uniforms,enabled:false});
 S.postProcessStages.add(stage);return stage;
}
function worldToBuffer(p){
 const fn=C.SceneTransforms?.worldToDrawingBufferCoordinates;
 if(fn)return fn(S,p,new C.Cartesian2());
 const q=C.SceneTransforms?.worldToWindowCoordinates?.(S,p,new C.Cartesian2());if(!q)return undefined;
 const cw=S.canvas.clientWidth||S.canvas.width,ch=S.canvas.clientHeight||S.canvas.height;
 return new C.Cartesian2(q.x*S.drawingBufferWidth/cw,q.y*S.drawingBufferHeight/ch);
}
function projectLocal(pane,local){return worldToBuffer(C.Matrix4.multiplyByPoint(pane.model.modelMatrix,local,new C.Cartesian3()));}
function projectDrops(){
 const W=Math.max(1,S.drawingBufferWidth||S.canvas.width),H=Math.max(1,S.drawingBufferHeight||S.canvas.height),list=[];
 state.invViewport.x=1/W;state.invViewport.y=1/H;
 for(const pane of state.panes){
  if(!isUsableModel(pane.model))continue;
  const M=pane.model.modelMatrix;
  for(const d of pane.drops){
   const f=surfaceFrame(pane,d.u,d.v),world=C.Matrix4.multiplyByPoint(pane.model.modelMatrix,f.p,new C.Cartesian3()),center=worldToBuffer(world);if(!center||center.x<0||center.y<0||center.x>W||center.y>H)continue;
   const eye=C.Matrix4.multiplyByPoint(S.camera.viewMatrix,world,new C.Cartesian3()),eyeDepth=-eye.z;if(eyeDepth<=0)continue;
   let axis=add(mul(f.du,d.vu),mul(f.dv,d.vv));axis=sub(axis,mul(f.n,dot(axis,f.n)));if(mag(axis)<1e-7)axis=f.du;axis=norm(axis);
   const side=norm(cross(f.n,axis)),elong=d.elong||1,major=d.r*elong,minor=d.r/Math.sqrt(elong);
   const pa=projectLocal(pane,add(f.p,mul(axis,major))),pb=projectLocal(pane,add(f.p,mul(side,minor)));if(!pa||!pb)continue;
   const ax=(pa.x-center.x),ay=-(pa.y-center.y),bx=(pb.x-center.x),by=-(pb.y-center.y);
   const ra=Math.max(.2,Math.hypot(ax,ay)),rb=Math.max(.2,Math.hypot(bx,by));if(Math.max(ra,rb)<.7||ra>90||rb>90)continue;
   const angle=Math.atan2(ay,ax),cos=Math.cos(angle),sin=Math.sin(angle);
   const uvx=center.x/W,uvy=1-center.y/H;
   const normalWorld=C.Matrix4.multiplyByPointAsVector(M,f.n,new C.Cartesian3());let normalEye=norm(C.Matrix4.multiplyByPointAsVector(S.camera.viewMatrix,normalWorld,new C.Cartesian3()));if(normalEye.z<0)normalEye=mul(normalEye,-1);
   const opacity=clamp(.28+state.rain*.42,.18,.78),weber=clamp((d.elong-1)*.85,0,1.4);
   list.push({area:ra*rb,a:new C.Cartesian4(uvx,uvy,ra,rb),b:new C.Cartesian4(cos,sin,weber,opacity),c:new C.Cartesian4(eyeDepth,normalEye.x,normalEye.y,normalEye.z)});
  }
 }
 list.sort((a,b)=>b.area-a.area);state.screenCount=Math.min(MAX_SCREEN,list.length);
 for(let i=0;i<MAX_SCREEN;i++){if(i<state.screenCount){state.screenA[i]=list[i].a;state.screenB[i]=list[i].b;state.screenC[i]=list[i].c;}else{state.screenA[i].x=0;state.screenA[i].y=0;state.screenA[i].z=0;state.screenA[i].w=0;state.screenB[i].x=0;state.screenB[i].y=0;state.screenB[i].z=0;state.screenB[i].w=0;state.screenC[i].x=0;state.screenC[i].y=0;state.screenC[i].z=0;state.screenC[i].w=0;}}
 if(state.stage)state.stage.enabled=state.screenCount>0;
}
function update(now){
 if(!state.running)return;
 const dt=state.last?clamp((now-state.last)/1000,.001,.05):.016;state.last=now;
 const env=readEnvironment();state.rain=env.rain;state.frameVelocity.clear();state.framePose.clear();for(const pane of state.panes)if(isUsableModel(pane.model)&&!state.frameVelocity.has(pane.model))state.frameVelocity.set(pane.model,actualAircraftVelocity(pane.model,now,env));
 for(const pane of state.panes){try{if(!isUsableModel(pane.model)){if(pane.primitive)S.primitives.remove(pane.primitive);pane.primitive=null;continue;}updatePane(pane,dt,env,now);}catch(e){if(pane.lastError!==String(e)){pane.lastError=String(e);console.error("[Rain3D] pane update failed",e);}}}
 projectDrops();
 if(S.requestRender)S.requestRender();
}
function frame(){if(!state.running)return;update(performance.now());state.raf=requestAnimationFrame(frame);}
function clear(){stopCalibration();for(const p of state.panes)if(p.primitive){try{S.primitives.remove(p.primitive);}catch(e){}}state.panes=[];state.screenCount=0;state.framePose.clear();state.frameVelocity.clear();state.motion=new WeakMap();if(state.stage)state.stage.enabled=false;}
function exportCalibration(){return state.panes.map(p=>({points:[p.grid[0][0],p.grid[0][1],p.grid[0][2],p.grid[1][2],p.grid[2][2],p.grid[2][1],p.grid[2][0],p.grid[1][0],p.grid[1][1]].map(v=>({x:v.x,y:v.y,z:v.z})),width:p.width,height:p.height}));}
function findAircraftModel(){const xs=[G.aircraft?.instance?.model,G.aircraft?.instance?.cesiumModel,G.aircraft?.instance?.primitive,G.aircraft?.instance];for(const x of xs)if(isUsableModel(x))return x;return null;}
function loadCalibration(data,model=findAircraftModel()){
 if(!model||!isUsableModel(model))throw Error("Cesium機体モデルを取得できません。calibrate()で窓面を再測定してください。");
 const entries=Array.isArray(data)?data:[data];let added=0;
 for(const entry of entries){const pts=entry?.points;if(!Array.isArray(pts)||pts.length!==9)continue;const local=pts.map(p=>v3(Number(p.x),Number(p.y),Number(p.z)));if(local.some(p=>![p.x,p.y,p.z].every(finite)))continue;state.panes.push(makePane(model,local));added++;}
 if(!added)throw Error("校正データが不正です。exportCalibration()の戻り値を渡してください。");return added;
}
function saveCalibration(key="geofs-rain3d-calibration"){
 const data=exportCalibration();try{localStorage.setItem(key,JSON.stringify(data));return data.length;}catch(e){throw Error("校正データを保存できません: "+e.message);}
}
function loadSavedCalibration(key="geofs-rain3d-calibration",model=findAircraftModel()){
 let data;try{data=JSON.parse(localStorage.getItem(key)||"null");}catch(e){throw Error("保存された校正データを読み込めません。");}
 if(!data)throw Error("保存された窓面校正データがありません。");return loadCalibration(data,model);
}
function status(){return {cesium:C.VERSION||"unknown",panes:state.panes.length,drops:state.panes.reduce((n,p)=>n+p.drops.length,0),screenDrops:state.screenCount,rain:state.rain,calibrating:!!state.handler,wind:state.manualWind||"automatic"};}
function inspect(){const e=readEnvironment();console.log("[Rain3D] Environment",e,"GeoFS",{camera:G.camera?.currentModeName,animation:G.animation?.values,weather:weatherObjects()});console.log("[Rain3D] status",status());return status();}
const api={
 calibrate,addPane:calibrate,
 setRain(v){state.manualRain=clamp(Number(v)||0,0,1);},autoRain(){state.manualRain=null;},
 setWind(speed,fromDeg){state.manualWind={speed:Math.max(0,Number(speed)||0),from:Number(fromDeg)||0};},autoWind(){state.manualWind=null;},
 setOpticalStrength(v){state.opticalStrength=clamp(Number(v)||0,0,2);},
 setSurfaceOffset(metres){state.surfaceOffset=clamp(Number(metres)||0,.00001,.003);for(const p of state.panes)p.lastBuild=0;},
 stopCalibration,clear,exportCalibration,loadCalibration,saveCalibration,loadSavedCalibration,status,inspect,
 destroy(){state.running=false;stopCalibration();cancelAnimationFrame(state.raf);if(state.preRemove){try{state.preRemove();}catch(e){}state.preRemove=null;}for(const p of state.panes)if(p.primitive){try{S.primitives.remove(p.primitive);}catch(e){}}state.panes=[];if(state.stage){try{S.postProcessStages.remove(state.stage);}catch(e){}state.stage=null;}state.screenCount=0;if(window.__geofsRain3D===api)delete window.__geofsRain3D;}
};
state.stage=makePostStage();
const updateEvent=S.preUpdate||S.preRender;
if(updateEvent?.addEventListener){state.preRemove=updateEvent.addEventListener(()=>update(performance.now()));}
else state.raf=requestAnimationFrame(frame);
window.__geofsRain3D=api;
console.info("[GeoFS Rain3D] Cesium 1.136 physical glass-water system loaded. Run __geofsRain3D.calibrate() to register a real windshield surface.");
})();
