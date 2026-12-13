(()=>{
"use strict";
const C=window.Cesium,G=window.geofs,V=G?.api?.viewer||G?.viewer||window.viewer,S=V?.scene;
if(!C||!S?.primitives||!C.Matrix4||!C.Geometry)throw Error("GeoFS Cesium 1.136 scene not found");
window.__geofsAircraftRain3D?.destroy?.();
const OPT={maxSurfaceDrops:520,maxIncoming:56,spawnBase:3.2,spawnPerSpeed:.055,physicsStep:.04,geometryStep:.12,meshLimit:42000,segments:14,rings:4,minRadius:.0035,maxRadius:.0058,maxRadiusAfterMerge:.018,offset:.00045};
const state={model:null,triangles:[],totalArea:0,surfaceDrops:[],incoming:[],impactPool:[],impactTotal:0,surfaceCenter:v3(),surfaceExtent:1,primitive:null,appearance:null,lastFrame:0,physicsAcc:0,lastGeometry:0,lastScan:0,lastRainRead:0,lastImpactPool:0,lastMerge:0,lastPose:null,manualRain:null,rain:0,spawnAcc:0,running:true,error:"",meshCount:0,skipped:0,panel:null,panelInfo:null,framePhysics:null,frameSync:null,pickHandler:null,statsAt:0,env:{speed:0,air:v3(),gravity:v3(0,0,-9.81)}};
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const rand=(a,b)=>a+Math.random()*(b-a);
function v3(x=0,y=0,z=0){return new C.Cartesian3(x,y,z);}
const add=(a,b)=>C.Cartesian3.add(a,b,new C.Cartesian3());
const sub=(a,b)=>C.Cartesian3.subtract(a,b,new C.Cartesian3());
const mul=(a,s)=>C.Cartesian3.multiplyByScalar(a,s,new C.Cartesian3());
const dot=(a,b)=>C.Cartesian3.dot(a,b);
const cross=(a,b)=>C.Cartesian3.cross(a,b,new C.Cartesian3());
const mag=a=>Math.hypot(a.x,a.y,a.z);
const norm=a=>{const m=mag(a);return m>1e-12?mul(a,1/m):v3();};
const valid=a=>a&&Number.isFinite(a.x)&&Number.isFinite(a.y)&&Number.isFinite(a.z);
function modelLike(x){try{return !!(x&&x.modelMatrix&&x._sceneGraph?._runtimeNodes?.length&&(typeof x.isDestroyed!=="function"||!x.isDestroyed()));}catch(e){return false;}}
function findModel(){
 const roots=[G.aircraft?.instance?.model,G.aircraft?.instance?.cesiumModel,G.aircraft?.instance?.primitive,G.aircraft?.instance?.object3d,G.aircraft?.instance?.parts?.root?.object3d,G.aircraft?.instance];
 const seen=new Set(),queue=roots.filter(Boolean).map(x=>[x,0]),list=S.primitives?._primitives||[];
 for(const p of list)queue.push([p,0]);
 let visited=0;
 while(queue.length&&visited<7000){const [x,d]=queue.shift();if(!x||typeof x!=="object"||seen.has(x))continue;seen.add(x);visited++;if(modelLike(x))return x;if(d>=5)continue;
  let keys;try{keys=Object.keys(x);}catch(e){continue;}
  for(const k of keys){if(k==="_gl"||k==="_buffer"||k==="_context"||k==="_scene"||k==="_viewer"||k==="parent"||k==="_parent")continue;let y;try{y=x[k];}catch(e){continue;}if(y&&typeof y==="object"&&(Array.isArray(y)||y.modelMatrix||y._sceneGraph||k==="model"||k==="primitive"||k==="object3d"||k==="parts"))queue.push([y,d+1]);}
 }
 return null;
}
function getCompCount(type){if(typeof type==="number"&&C.AttributeType?.getNumberOfComponents)return C.AttributeType.getNumberOfComponents(type);return ({SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT2:4,MAT3:9,MAT4:16})[String(type||"")]||0;}
function bytesPer(ct){if(ct===C.ComponentDatatype.FLOAT||ct===C.ComponentDatatype.UNSIGNED_INT||ct===C.ComponentDatatype.INT)return 4;if(ct===C.ComponentDatatype.UNSIGNED_SHORT||ct===C.ComponentDatatype.SHORT)return 2;if(ct===C.ComponentDatatype.UNSIGNED_BYTE||ct===C.ComponentDatatype.BYTE)return 1;throw Error("unsupported vertex data type: "+ct);}
function readScalar(view,ct,o){if(ct===C.ComponentDatatype.FLOAT)return view.getFloat32(o,true);if(ct===C.ComponentDatatype.UNSIGNED_SHORT)return view.getUint16(o,true);if(ct===C.ComponentDatatype.SHORT)return view.getInt16(o,true);if(ct===C.ComponentDatatype.UNSIGNED_BYTE)return view.getUint8(o);if(ct===C.ComponentDatatype.BYTE)return view.getInt8(o);if(ct===C.ComponentDatatype.UNSIGNED_INT)return view.getUint32(o,true);if(ct===C.ComponentDatatype.INT)return view.getInt32(o,true);throw Error("unsupported vertex data type: "+ct);}
function dataBytes(buffer){if(!buffer)throw Error("vertex buffer unavailable");const n=buffer.sizeInBytes||buffer._sizeInBytes;if(!(n>0))throw Error("vertex buffer size unavailable");const out=new Uint8Array(n);if(typeof buffer.getBufferData!=="function")throw Error("GPU vertex readback is unavailable");const result=buffer.getBufferData(out,0,0,n);if(result&&ArrayBuffer.isView(result))return new Uint8Array(result.buffer,result.byteOffset,result.byteLength);return out;}
function readPositions(a){
 const count=a.count,components=getCompCount(a.type);if(!count||components<3)throw Error("invalid POSITION attribute");
 const q=a.quantization,ct=q?.componentDatatype??a.componentDatatype,bpe=bytesPer(ct),stride=a.byteStride||components*bpe,off=a.byteOffset||0;
 const bytes=a.typedArray?new Uint8Array(a.typedArray.buffer,a.typedArray.byteOffset,a.typedArray.byteLength):dataBytes(a.buffer),dv=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),out=new Array(count);
 for(let i=0;i<count;i++){const o=(a.typedArray&&!a.byteStride?0:off)+i*stride;let x=readScalar(dv,ct,o),y=readScalar(dv,ct,o+bpe),z=readScalar(dv,ct,o+bpe*2);if(q&&!q.octEncoded){const range=Number(q.normalizationRange)||65535,qo=q.quantizedVolumeOffset||{},qd=q.quantizedVolumeDimensions||{};x=(Number(qo.x)||0)+(x/range)*(Number(qd.x)||1);y=(Number(qo.y)||0)+(y/range)*(Number(qd.y)||1);z=(Number(qo.z)||0)+(z/range)*(Number(qd.z)||1);}out[i]=v3(x,y,z);}
 return out;
}
function readIndices(idx,count){
 if(!idx)return null;if(idx.typedArray)return idx.typedArray;
 const ct=idx.indexDatatype,bpe=ct===C.IndexDatatype.UNSIGNED_BYTE?1:ct===C.IndexDatatype.UNSIGNED_SHORT?2:ct===C.IndexDatatype.UNSIGNED_INT?4:0;if(!bpe)throw Error("unsupported index data type: "+ct);
 const n=idx.count||Math.floor((idx.buffer?.sizeInBytes||idx.buffer?._sizeInBytes||0)/bpe);if(!n)return null;
 const bytes=dataBytes(idx.buffer),dv=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),out=new Array(n);for(let i=0;i<n;i++)out[i]=bpe===1?dv.getUint8(i):bpe===2?dv.getUint16(i*2,true):dv.getUint32(i*4,true);return out;
}
function modelMatrix(){return state.model?._sceneGraph?.computedModelMatrix||state.model?.modelMatrix||null;}
function nodeMatrix(t){return t.node.computedTransform||t.node.transformToRoot||C.Matrix4.IDENTITY;}
function transformPoint(M,p){return C.Matrix4.multiplyByPoint(M,p,new C.Cartesian3());}
function transformTri(t){const M=nodeMatrix(t);return [transformPoint(M,t.a),transformPoint(M,t.b),transformPoint(M,t.c)];}
function triNormal(verts){return norm(cross(sub(verts[1],verts[0]),sub(verts[2],verts[0])));}
function triCenter(verts){return mul(add(add(verts[0],verts[1]),verts[2]),1/3);}
function surfaceNormal(t,verts){let n=triNormal(verts);if(dot(n,sub(triCenter(verts),state.surfaceCenter))<0)n=mul(n,-1);return n;}
function triangleArea(verts){return mag(cross(sub(verts[1],verts[0]),sub(verts[2],verts[0])))*.5;}
function edgeKey(pid,a,b){return pid+":"+(a<b?a+"_"+b:b+"_"+a);}
function connectEdge(map,t,pid,a,b,edge){const key=edgeKey(pid,a,b),old=map.get(key);if(old){t.neighbors[edge]=old.t;old.t.neighbors[old.edge]=t;}else map.set(key,{t,edge});}
function buildSurface(model){
 const sg=model._sceneGraph,rows=[],edgeMap=new Map();let total=0,triCount=0,skipped=0,primId=0;
 for(const node of sg._runtimeNodes){if(!node||node.show===false)continue;for(const rp of node.runtimePrimitives||[]){const p=rp.primitive;if(p.primitiveType!==C.PrimitiveType.TRIANGLES)continue;const attrs=Array.isArray(p.attributes)?p.attributes:Object.values(p.attributes||{}),attr=attrs.find(a=>a.semantic==="POSITION"||a.name==="POSITION");if(!attr)continue;primId++;
  try{const verts=readPositions(attr),indices=readIndices(p.indices,verts.length),idx=indices||Array.from({length:verts.length},(_,i)=>i),faceCount=Math.floor(idx.length/3),step=Math.max(1,Math.ceil(faceCount/Math.max(1,Math.floor(OPT.meshLimit/Math.max(1,sg._runtimeNodes.length))))),M=node.computedTransform||node.transformToRoot||C.Matrix4.IDENTITY;
   for(let f=0;f<faceCount&&rows.length<OPT.meshLimit;f+=step){const i=f*3,ia=idx[i],ib=idx[i+1],ic=idx[i+2];if(ia>=verts.length||ib>=verts.length||ic>=verts.length)continue;const a=verts[ia],b=verts[ib],c=verts[ic],wa=transformPoint(M,a),wb=transformPoint(M,b),wc=transformPoint(M,c),area=triangleArea([wa,wb,wc]);if(!(area>1e-8&&Number.isFinite(area)))continue;const t={node,a,b,c,ia,ib,ic,pid:primId,area,cum:0,neighbors:[null,null,null]};rows.push(t);connectEdge(edgeMap,t,primId,ib,ic,0);connectEdge(edgeMap,t,primId,ic,ia,1);connectEdge(edgeMap,t,primId,ia,ib,2);triCount++;}
  }catch(e){skipped++;console.warn("[AircraftRain3D] mesh skipped",node._name||node.name,e.message);}
 }}
 if(!rows.length)throw Error("機体メッシュを読み取れません。POSITION頂点データまたはGPUバッファ読出しが利用できません。");
 let min=v3(Number.MAX_VALUE,Number.MAX_VALUE,Number.MAX_VALUE),max=v3(-Number.MAX_VALUE,-Number.MAX_VALUE,-Number.MAX_VALUE);for(const t of rows){const c=triCenter(transformTri(t));min.x=Math.min(min.x,c.x);min.y=Math.min(min.y,c.y);min.z=Math.min(min.z,c.z);max.x=Math.max(max.x,c.x);max.y=Math.max(max.y,c.y);max.z=Math.max(max.z,c.z);}state.surfaceCenter=mul(add(min,max),.5);state.surfaceExtent=Math.max(max.x-min.x,max.y-min.y,max.z-min.z,1);for(const t of rows){total+=t.area;t.cum=total;}state.triangles=rows;state.totalArea=total;state.meshCount=triCount;state.skipped=skipped;state.impactPool=[];state.impactTotal=0;return {triangles:triCount,area:total,skipped,connectedEdges:rows.reduce((n,t)=>n+t.neighbors.filter(Boolean).length,0)/2};
}
function pointOn(t,u,v){const [a,b,c]=transformTri(t);return add(mul(a,1-u-v),add(mul(b,u),mul(c,v)));}
function barycentric(p,a,b,c){const e1=sub(b,a),e2=sub(c,a),q=sub(p,a),aa=dot(e1,e1),ab=dot(e1,e2),bb=dot(e2,e2),x=dot(q,e1),y=dot(q,e2),det=aa*bb-ab*ab;if(Math.abs(det)<1e-16)return null;return {u:(x*bb-y*ab)/det,v:(y*aa-x*ab)/det};}
function metric(vec,e1,e2){const aa=dot(e1,e1),ab=dot(e1,e2),bb=dot(e2,e2),x=dot(vec,e1),y=dot(vec,e2),det=aa*bb-ab*ab;if(Math.abs(det)<1e-16)return {u:0,v:0};return {u:(x*bb-y*ab)/det,v:(y*aa-x*ab)/det};}
function readRain(){
 if(state.manualRain!==null)return state.manualRain;const W=window.weather||G.weather||{},def=W.definition||W.manualDefinition||{},type=String(def.precipitationType||"").toLowerCase();
 if(type==="rain"){let amount=Number(def.precipitationAmount);if(!Number.isFinite(amount))return .55;const bounds=W.definitionBounds?.precipitationAmount;if(Array.isArray(bounds)&&bounds.length>=2&&Number.isFinite(Number(bounds[0]))&&Number.isFinite(Number(bounds[1]))&&Number(bounds[1])>Number(bounds[0]))amount=(amount-Number(bounds[0]))/(Number(bounds[1])-Number(bounds[0]));else if(amount>1)amount/=100;return clamp(amount,0,1);}return 0;
}
function firstNumber(objects,keys){for(const o of objects)for(const k of keys){const n=Number(o?.[k]);if(Number.isFinite(n)&&o?.[k]!==undefined&&o?.[k]!==null)return n;}return null;}
function readEnv(now){
 const M=modelMatrix();if(!M)return {gravity:v3(0,0,-9.81),air:v3(),speed:0,airDir:v3()};const origin=C.Matrix4.getTranslation(M,new C.Cartesian3()),up=norm(origin),inv=C.Matrix4.inverse(M,new C.Matrix4()),gravity=C.Matrix4.multiplyByPointAsVector(inv,mul(up,-9.81),new C.Cartesian3()),prev=state.lastPose,dt=prev?(now-prev.t)/1000:0;let measured=v3();
 if(prev&&dt>.008&&dt<.5){const raw=mul(sub(origin,prev.p),1/dt);if(mag(raw)<450)measured=raw;}state.lastPose={p:C.Cartesian3.clone(origin),t:now};
 const anim=G.animation?.values||G.animations?.values||{},W=window.weather||G.weather||{},def=W.definition||W.manualDefinition||{},atm=W.atmosphere||{},rhoRaw=Number(atm.airDensityAtAltitude),rho=Number.isFinite(rhoRaw)&&rhoRaw>0?clamp(rhoRaw,.2,1.35):1.225,tasKt=firstNumber([anim],["ktas","tas"]),iasKt=firstNumber([anim],["kias"]),tas=tasKt!==null?Math.max(0,tasKt)*.514444:Math.max(0,iasKt||0)*.514444*Math.sqrt(1.225/rho),heading=(firstNumber([anim],["heading360","heading"])||0)*Math.PI/180,pitch=clamp(firstNumber([anim],["pitch"])||0,-30,30)*Math.PI/180;
 const enu=C.Transforms?.eastNorthUpToFixedFrame?C.Transforms.eastNorthUpToFixedFrame(origin):C.Matrix4.IDENTITY,e4=C.Matrix4.getColumn(enu,0,new C.Cartesian4()),n4=C.Matrix4.getColumn(enu,1,new C.Cartesian4()),east=v3(e4.x,e4.y,e4.z),north=v3(n4.x,n4.y,n4.z),fallback=mul(norm(add(add(mul(north,Math.cos(heading)*Math.cos(pitch)),mul(east,Math.sin(heading)*Math.cos(pitch))),mul(up,Math.sin(pitch)))),tas),velocity=mag(measured)>1?measured:fallback;
 const windSpeed=Math.max(0,Number(W.currentWindSpeedMs??def.windSpeedMS)||0)+Math.max(0,Number(def.windGustMS)||0)*.2,windFrom=Number(W.currentWindDirection??def.windDirection)||0,windTo=(windFrom+180)*Math.PI/180,windWorld=mul(add(mul(east,Math.sin(windTo)),mul(north,Math.cos(windTo))),windSpeed),airWorld=sub(windWorld,velocity),air=C.Matrix4.multiplyByPointAsVector(inv,airWorld,new C.Cartesian3()),speed=mag(airWorld);return {gravity,air,speed,airDir:norm(air),windSpeed};
}
function refreshImpactPool(airDir){
 const incoming=mul(airDir,-1),pool=[];let total=0;for(const t of state.triangles){const verts=transformTri(t),center=triCenter(verts),n=surfaceNormal(t,verts),outer=dot(n,sub(center,state.surfaceCenter)),facing=dot(n,incoming);if(outer>-.01*state.surfaceExtent&&facing>.10){const w=t.area*Math.pow(facing,1.7);if(w>1e-8){total+=w;pool.push({t,cum:total});}}}state.impactPool=pool;state.impactTotal=total;state.lastImpactPool=performance.now();
}
function chooseImpact(){if(!state.impactPool.length||!(state.impactTotal>0))return null;const n=Math.random()*state.impactTotal;let lo=0,hi=state.impactPool.length-1;while(lo<hi){const m=(lo+hi)>>1;if(state.impactPool[m].cum<n)lo=m+1;else hi=m;}return state.impactPool[lo].t;}
function randomBary(){const s=Math.sqrt(Math.random()),u=s*(1-Math.random()),v=s-u;return {u,v};}
function spawnIncoming(env){
 if(state.incoming.length>=OPT.maxIncoming||env.speed<4||mag(env.airDir)<.5)return;const t=chooseImpact();if(!t)return;const bc=randomBary(),target=pointOn(t,bc.u,bc.v),verts=transformTri(t);let n=surfaceNormal(t,verts);if(dot(n,mul(env.airDir,-1))<0)n=mul(n,-1);
 const dir=norm(add(mul(env.airDir,rand(.94,1.06)),mul(n,rand(-.015,.015)))),distance=rand(18,46),pos=add(sub(target,mul(dir,distance)),mul(n,rand(.12,.75))),r=rand(OPT.minRadius,OPT.maxRadius),speed=clamp(env.speed*rand(.72,.96),18,260);
 state.incoming.push({t,u:bc.u,v:bc.v,pos,dir,speed,r,age:0,phase:rand(0,6.283)});
}
function addSurfaceDrop(t,u,v,r){if(state.surfaceDrops.length>=OPT.maxSurfaceDrops)return;state.surfaceDrops.push({t,u,v,r:r||rand(OPT.minRadius,OPT.maxRadius),theta:rand(.92,1.25),vel:v3(),age:0,phase:rand(0,6.283),elong:1});}
function advanceIncoming(dt,env){
 const keep=[];for(const d of state.incoming){const target=pointOn(d.t,d.u,d.v),to=sub(target,d.pos),dist=mag(to);if(dist<=d.speed*dt+.012){addSurfaceDrop(d.t,d.u,d.v,d.r);continue;}d.dir=norm(to);d.pos=add(d.pos,mul(d.dir,d.speed*dt));d.age+=dt;if(d.age<1.5)keep.push(d);}state.incoming=keep;
}
function stepSurfaceDrop(d,dt,env){
 let t=d.t,remaining=v3(d.vel.x*dt,d.vel.y*dt,d.vel.z*dt);
 for(let pass=0;pass<5;pass++){
  const verts=transformTri(t),[a,b,c]=verts,n=surfaceNormal(t,verts);if(mag(n)<.9)return false;
  const airT=sub(env.air,mul(n,dot(env.air,n))),gravityT=sub(env.gravity,mul(n,dot(env.gravity,n))),airDir=norm(airT),targetSpeed=clamp(env.speed*.0034,0,1.35),target=add(mul(airDir,targetSpeed),mul(gravityT,.035)),response=1-Math.exp(-dt*1.65);
  d.vel=add(d.vel,mul(sub(target,d.vel),response));d.vel=sub(d.vel,mul(n,dot(d.vel,n)));
  if(pass===0)remaining=mul(d.vel,dt);
  remaining=sub(remaining,mul(n,dot(remaining,n)));
  const e1=sub(b,a),e2=sub(c,a),delta=metric(remaining,e1,e2),u0=d.u,v0=d.v,w0=1-u0-v0,u1=u0+delta.u,v1=v0+delta.v,w1=1-u1-v1;
  if(u1>=0&&v1>=0&&w1>=0){d.t=t;d.u=u1;d.v=v1;d.age+=dt;d.elong=clamp(1+env.speed*.00085,1,1.34);return d.age<180;}
  let edge=-1,crossTime=1;
  for(const q of [{value:w1,old:w0,index:0},{value:u1,old:u0,index:1},{value:v1,old:v0,index:2}])if(q.value<0){const hit=q.old/(q.old-q.value);if(hit>=0&&hit<crossTime){crossTime=hit;edge=q.index;}}
  if(edge<0)return false;const cu=u0+(u1-u0)*crossTime,cv=v0+(v1-v0)*crossTime,edgePoint=add(mul(a,1-cu-cv),add(mul(b,cu),mul(c,cv))),neighbor=t.neighbors[edge];if(!neighbor)return false;
  remaining=mul(remaining,1-crossTime);const next=transformTri(neighbor),bc=barycentric(edgePoint,next[0],next[1],next[2]);if(!bc)return false;t=neighbor;d.t=t;d.u=clamp(bc.u,0,1);d.v=clamp(bc.v,0,1-d.u);if(mag(remaining)<1e-5)break;
 }
 d.age+=dt;d.elong=clamp(1+env.speed*.00085,1,1.34);return d.age<180;
}
function mergeDrops(){
 const drops=state.surfaceDrops,cell=.012,grid=new Map(),removed=new Set(),entries=[];
 for(let i=0;i<drops.length;i++){const d=drops[i],p=pointOn(d.t,d.u,d.v),x=Math.floor(p.x/cell),y=Math.floor(p.y/cell),z=Math.floor(p.z/cell),entry={i,d,p,x,y,z};entries.push(entry);const key=x+","+y+","+z;if(!grid.has(key))grid.set(key,[]);grid.get(key).push(entry);}
 for(const e of entries){if(removed.has(e.i))continue;const a=e.d,volA=a.r*a.r*a.r;let merged=false;for(let x=-1;x<=1&&!merged;x++)for(let y=-1;y<=1&&!merged;y++)for(let z=-1;z<=1&&!merged;z++){const list=grid.get((e.x+x)+","+(e.y+y)+","+(e.z+z));if(!list)continue;for(const f of list){if(f.i<=e.i||removed.has(f.i))continue;const b=f.d;if(a.t!==b.t&&a.t.neighbors.indexOf(b.t)<0&&b.t.neighbors.indexOf(a.t)<0)continue;const dist=mag(sub(e.p,f.p));if(dist>(a.r+b.r)*.78)continue;const volB=b.r*b.r*b.r,total=volA+volB,newR=Math.min(OPT.maxRadiusAfterMerge,Math.cbrt(total)),center=mul(add(mul(e.p,volA),mul(f.p,volB)),1/total),verts=transformTri(a.t),bc=barycentric(center,verts[0],verts[1],verts[2]);if(!bc||bc.u<-.02||bc.v<-.02||bc.u+bc.v>1.02)continue;a.u=clamp(bc.u,0,1);a.v=clamp(bc.v,0,1-a.u);a.vel=mul(add(mul(a.vel,volA),mul(b.vel,volB)),1/total);a.r=newR;a.phase=(a.phase+b.phase)*.5;removed.add(f.i);merged=true;break;}}}
 if(removed.size)state.surfaceDrops=drops.filter((_,i)=>!removed.has(i));
}
function addSurfaceMesh(d,positions,normals,indices){
 const [a,b,c]=transformTri(d.t),n=surfaceNormal(d.t,[a,b,c]);if(mag(n)<.9)return;let axis=norm(sub(envAirNow(),mul(n,dot(envAirNow(),n))));if(mag(axis)<.5)axis=norm(sub(b,a));let side=norm(cross(n,axis));if(mag(side)<.5)return;const base=add(pointOn(d.t,d.u,d.v),mul(n,OPT.offset)),theta=d.theta,R=d.r/Math.sin(theta),elong=d.elong||1,phase=d.phase,topHeight=R*(1-Math.cos(theta)),baseIndex=positions.length/3;positions.push(base.x,base.y,base.z+0);normals.push(n.x,n.y,n.z);
 const top=add(base,mul(n,topHeight));positions[baseIndex*3]=top.x;positions[baseIndex*3+1]=top.y;positions[baseIndex*3+2]=top.z;const starts=[];
 for(let ring=1;ring<=OPT.rings;ring++){starts.push(positions.length/3);const alpha=theta*ring/OPT.rings,sn=Math.sin(alpha),cs=Math.cos(alpha);for(let s=0;s<OPT.segments;s++){const ph=2*Math.PI*s/OPT.segments,cp=Math.cos(ph),sp=Math.sin(ph),wobble=1+.075*Math.sin(3*ph+phase)+.032*Math.cos(5*ph-phase*.7),rad=R*sn*wobble,x=rad*cp*elong,y=rad*sp/Math.sqrt(elong),z=R*(cs-Math.cos(theta)),q=add(base,add(mul(axis,x),add(mul(side,y),mul(n,z)))),nn=norm(add(mul(axis,sn*cp/elong),add(mul(side,sn*sp*Math.sqrt(elong)),mul(n,cs))));positions.push(q.x,q.y,q.z);normals.push(nn.x,nn.y,nn.z);}}
 for(let s=0;s<OPT.segments;s++)indices.push(baseIndex,starts[0]+s,starts[0]+(s+1)%OPT.segments);for(let r=1;r<OPT.rings;r++)for(let s=0;s<OPT.segments;s++){const x=starts[r-1]+s,y=starts[r]+s,z=starts[r]+(s+1)%OPT.segments,w=starts[r-1]+(s+1)%OPT.segments;indices.push(x,y,z,x,z,w);}
}
function envAirNow(){return state.env.air||v3(1,0,0);}
function addIncomingMesh(d,positions,normals,indices){
 const dir=norm(d.dir),side=norm(cross(dir,Math.abs(dir.z)<.85?v3(0,0,1):v3(0,1,0))),up=norm(cross(side,dir)),r=d.r,len=clamp(d.speed*.0011,.035,.19),base=positions.length/3,lat=6,seg=10;
 for(let i=0;i<=lat;i++){const t=-1+2*i/lat,rr=Math.sqrt(Math.max(0,1-t*t))*r,tail=1+.16*t;for(let j=0;j<seg;j++){const ph=2*Math.PI*j/seg,p=add(d.pos,add(mul(dir,t*len*.5),add(mul(side,rr*Math.cos(ph)*tail),mul(up,rr*Math.sin(ph)*tail)))),nn=norm(add(mul(dir,t*.55),add(mul(side,Math.cos(ph)),mul(up,Math.sin(ph)))));positions.push(p.x,p.y,p.z);normals.push(nn.x,nn.y,nn.z);}}
 for(let i=0;i<lat;i++)for(let j=0;j<seg;j++){const a=base+i*seg+j,b=base+i*seg+(j+1)%seg,c=base+(i+1)*seg+(j+1)%seg,e=base+(i+1)*seg+j;indices.push(a,b,c,a,c,e);}
}
function makeGeometry(){
 const p=[],n=[],idx=[];for(const d of state.surfaceDrops)addSurfaceMesh(d,p,n,idx);for(const d of state.incoming)addIncomingMesh(d,p,n,idx);if(!idx.length)return null;const pos=new Float64Array(p),normal=new Float32Array(n),indices=pos.length/3>65535?new Uint32Array(idx):new Uint16Array(idx);return new C.Geometry({attributes:{position:new C.GeometryAttribute({componentDatatype:C.ComponentDatatype.DOUBLE,componentsPerAttribute:3,values:pos}),normal:new C.GeometryAttribute({componentDatatype:C.ComponentDatatype.FLOAT,componentsPerAttribute:3,values:normal})},indices,primitiveType:C.PrimitiveType.TRIANGLES,boundingSphere:C.BoundingSphere.fromVertices(pos)});
}
function makeWaterAppearance(){
 const source=`czm_material czm_getMaterial(czm_materialInput i){
  czm_material m=czm_getDefaultMaterial(i);vec3 N=normalize(i.normalEC),V=normalize(i.positionToEyeEC),L=normalize(czm_sunDirectionEC),H=normalize(V+L);
  float NoV=max(dot(N,V),0.001),NoL=max(dot(N,L),0.0),NoH=max(dot(N,H),0.0),VoH=max(dot(V,H),0.0);
  float rough=0.035,a=rough*rough,a2=a*a,den=NoH*NoH*(a2-1.0)+1.0,D=a2/max(3.14159265*den*den,0.00001),k=pow(rough+1.0,2.0)/8.0;
  float Gv=NoV/(NoV*(1.0-k)+k),Gl=NoL/(NoL*(1.0-k)+k),F=0.0204+0.9796*pow(1.0-VoH,5.0),spec=D*Gv*Gl*F/max(4.0*NoV*max(NoL,0.001),0.001);
  float sky=pow(max(dot(N,normalize(vec3(-0.22,0.42,0.88))),0.0),20.0),rim=pow(1.0-NoV,3.2),sunGlint=pow(max(dot(reflect(-L,N),V),0.0),180.0);
  m.diffuse=vec3(0.66,0.82,0.91);m.specular=vec3(1.0,1.0,1.0);m.shininess=240.0;
  m.emission=vec3(spec*2.5+sunGlint*1.2)+vec3(0.30,0.52,0.70)*sky*0.22+vec3(0.34,0.49,0.59)*rim*0.26;
  m.alpha=clamp(0.28+F*0.34+spec*0.52+sunGlint*0.24+rim*0.10,0.24,0.94);return m;
 }`;
 const material=new C.Material({fabric:{type:"GeoFSAircraftRainWater136",uniforms:{},source}});return new C.MaterialAppearance({material,materialSupport:C.MaterialAppearance.MaterialSupport.BASIC,translucent:true,closed:false,faceForward:true,renderState:{depthTest:{enabled:true},depthMask:false,blending:C.BlendingState.ALPHA_BLEND,cull:{enabled:false}}});
}
function rebuildGeometry(){
 if(!state.model)return;let geo;try{geo=makeGeometry();}catch(e){state.error="geometry: "+e.message;console.error("[AircraftRain3D] geometry",e);return;}if(!geo){if(state.primitive){S.primitives.remove(state.primitive);state.primitive=null;}return;}
 try{state.appearance||=makeWaterAppearance();const next=S.primitives.add(new C.Primitive({geometryInstances:new C.GeometryInstance({geometry:geo}),appearance:state.appearance,modelMatrix:C.Matrix4.clone(modelMatrix(),new C.Matrix4()),asynchronous:false,compressVertices:false,allowPicking:false,releaseGeometryInstances:true}));const old=state.primitive;state.primitive=next;if(old)S.primitives.remove(old);state.error="";}catch(e){state.error="water rendering: "+e.message;console.error("[AircraftRain3D] primitive",e);}
}
function physicsStep(dt,now,env){
 if(now-state.lastImpactPool>700&&env.speed>3)refreshImpactPool(env.airDir);
 for(let i=state.incoming.length-1;i>=0;i--){const d=state.incoming[i],target=pointOn(d.t,d.u,d.v),to=sub(target,d.pos),dist=mag(to);if(dist<=d.speed*dt+.012){addSurfaceDrop(d.t,d.u,d.v,d.r);state.incoming.splice(i,1);}else{d.dir=norm(to);d.pos=add(d.pos,mul(d.dir,d.speed*dt));d.age+=dt;if(d.age>1.8)state.incoming.splice(i,1);}}
 if(state.rain>0&&env.speed>3&&state.impactPool.length){state.spawnAcc+=dt*state.rain*(OPT.spawnBase+Math.min(env.speed,260)*OPT.spawnPerSpeed);let guard=0;while(state.spawnAcc>=1&&state.incoming.length<OPT.maxIncoming&&guard++<8){spawnIncoming(env);state.spawnAcc--;}}
 for(let i=state.surfaceDrops.length-1;i>=0;i--){const d=state.surfaceDrops[i];if(!stepSurfaceDrop(d,dt,env)){state.surfaceDrops.splice(i,1);continue;}if(state.rain<=0)d.r*=Math.exp(-dt*.0009);if(d.r<OPT.minRadius*.65)state.surfaceDrops.splice(i,1);}
 if(now-state.lastMerge>160){mergeDrops();state.lastMerge=now;}
}
function attachModel(m){if(!modelLike(m))throw Error("選択対象がCesium Modelではありません");if(state.primitive){try{S.primitives.remove(state.primitive);}catch(e){}state.primitive=null;}state.model=m;state.surfaceDrops=[];state.incoming=[];state.lastPose=null;state.lastImpactPool=0;const r=buildSurface(m);const env=readEnv(performance.now());state.env=env;if(env.speed>3)refreshImpactPool(env.airDir);state.error="";return r;}
function scanModel(now){if(now-state.lastScan<900)return;state.lastScan=now;try{const m=findModel();if(m&&m!==state.model){const r=attachModel(m);console.info("[AircraftRain3D] attached",r);if(state.panelInfo)state.panelInfo.textContent=`機体 ${r.triangles.toLocaleString()}面 / 隣接 ${Math.round(r.connectedEdges).toLocaleString()}組`;}}catch(e){state.error=e.message;console.warn("[AircraftRain3D] model scan",e);if(state.panelInfo)state.panelInfo.textContent=e.message;}}
function updatePhysics(now){if(!state.running)return;if(!state.model||!state.model._sceneGraph){scanModel(now);return;}const frameDt=state.lastFrame?clamp((now-state.lastFrame)/1000,0,.2):.04;state.lastFrame=now;state.env=readEnv(now);if(now-state.lastRainRead>400){state.rain=readRain();state.lastRainRead=now;}state.physicsAcc+=frameDt;let steps=0;while(state.physicsAcc>=OPT.physicsStep&&steps<4){physicsStep(OPT.physicsStep,now,state.env);state.physicsAcc-=OPT.physicsStep;steps++;}if(now-state.lastGeometry>OPT.geometryStep*1000){rebuildGeometry();state.lastGeometry=now;}if(now-state.statsAt>450){if(state.panelInfo)state.panelInfo.textContent=`雨 ${Math.round(state.rain*100)}% / 表面 ${state.surfaceDrops.length} / 接近中 ${state.incoming.length} / 速度 ${Math.round(state.env.speed*3.6)} km/h`;state.statsAt=now;}if(S.requestRender)S.requestRender();}
function syncTransform(){if(state.primitive){const M=modelMatrix();if(M)C.Matrix4.clone(M,state.primitive.modelMatrix);}}
function makePanel(){
 if(state.panel)return;const box=document.createElement("div");box.id="geofs-aircraft-rain3d-panel";box.style.cssText="position:fixed;z-index:2147483000;top:74px;left:8px;width:214px;padding:9px;background:rgba(7,16,25,.94);color:#eef7ff;border:1px solid rgba(145,205,238,.65);border-radius:9px;font:12px/1.45 Arial,sans-serif;box-shadow:0 3px 14px #0008;";
 const head=document.createElement("div");head.textContent="AIRCRAFT SURFACE RAIN 3D";head.style.cssText="font-weight:700;letter-spacing:.3px;margin-bottom:5px;";const info=document.createElement("div");info.textContent="機体メッシュを検索中…";info.style.cssText="min-height:32px;color:#c5e0f1;margin-bottom:6px;word-break:break-word;";state.panelInfo=info;
 const btn=(label,fn)=>{const b=document.createElement("button");b.textContent=label;b.style.cssText="padding:5px 7px;margin:2px;border:1px solid #8aaabe;border-radius:5px;background:#20384b;color:white;font-size:11px;";b.onclick=fn;return b;};const row=document.createElement("div"),row2=document.createElement("div");row.append(btn("雨 ON",()=>api.setRain(.8)),btn("強雨",()=>api.setRain(1)),btn("自動",()=>api.autoRain()),btn("OFF",()=>api.setRain(0)));row2.append(btn("機体をクリック",()=>api.selectAircraft()),btn("再検出",()=>api.rebuild()),btn("閉じる",()=>{box.remove();state.panel=null;}));box.append(head,info,row,row2);document.body.append(box);state.panel=box;
}
const api={
 setRain(v){state.manualRain=clamp(Number(v)||0,0,1);state.rain=state.manualRain;if(state.rain===0){state.incoming.length=0;state.spawnAcc=0;}else if(state.model&&state.env.speed>3&&!state.impactPool.length)refreshImpactPool(state.env.airDir);},
 autoRain(){state.manualRain=null;state.rain=readRain();},
 status(){return {cesium:C.VERSION||"unknown",attached:!!state.model,triangles:state.meshCount,connectedEdges:Math.round(state.triangles.reduce((n,t)=>n+t.neighbors.filter(Boolean).length,0)/2),surfaceDrops:state.surfaceDrops.length,incomingDrops:state.incoming.length,rain:state.rain,manualRain:state.manualRain,speedMps:state.env.speed,skippedMeshes:state.skipped,error:state.error};},
 selectAircraft(){if(state.pickHandler){try{state.pickHandler.destroy();}catch(e){}state.pickHandler=null;}state.pickHandler=new C.ScreenSpaceEventHandler(S.canvas);if(state.panelInfo)state.panelInfo.textContent="機体の胴体・翼をクリックしてください";state.pickHandler.setInputAction(m=>{try{const hit=S.pick(m.position),found=[hit?.primitive,hit?.id,hit?.id?.primitive,hit?.primitive?._model,hit?.primitive?.model].find(modelLike);if(!found)throw Error("クリックした位置からCesium Modelを取得できません。機体の胴体か翼をクリックしてください。");state.pickHandler.destroy();state.pickHandler=null;const r=attachModel(found);if(state.panelInfo)state.panelInfo.textContent=`機体登録 ${r.triangles.toLocaleString()}面`;console.info("[AircraftRain3D] manual attach",r);}catch(e){state.error=e.message;if(state.panelInfo)state.panelInfo.textContent=e.message;console.warn("[AircraftRain3D] selection",e);}},C.ScreenSpaceEventType.LEFT_CLICK);},
 attach:attachModel,
 rebuild(){if(state.primitive){try{S.primitives.remove(state.primitive);}catch(e){}state.primitive=null;}state.model=null;state.triangles=[];state.surfaceDrops=[];state.incoming=[];state.lastScan=0;state.lastPose=null;},
 start(){state.running=true;state.lastFrame=0;},
 showPanel(){if(state.panel?.isConnected)return;state.panel=null;makePanel();},
 hidePanel(){if(state.panel)state.panel.remove();state.panel=null;},
 destroy(){state.running=false;if(state._raf)cancelAnimationFrame(state._raf);if(state.pickHandler){try{state.pickHandler.destroy();}catch(e){}state.pickHandler=null;}for(const k of ["framePhysics","frameSync"])if(state[k]){try{state[k]();}catch(e){}state[k]=null;}if(state.primitive){try{S.primitives.remove(state.primitive);}catch(e){}state.primitive=null;}if(state.panel)state.panel.remove();state.panel=null;if(window.__geofsAircraftRain3D===api)delete window.__geofsAircraftRain3D;console.info("[AircraftRain3D] removed");}
};
window.__geofsAircraftRain3D=api;makePanel();
if(S.preUpdate?.addEventListener)state.framePhysics=S.preUpdate.addEventListener((scene,time)=>updatePhysics(performance.now()));else{const loop=()=>{if(!state.running)return;updatePhysics(performance.now());state._raf=requestAnimationFrame(loop);};state._raf=requestAnimationFrame(loop);}
if(S.preRender?.addEventListener)state.frameSync=S.preRender.addEventListener(syncTransform);else if(S.postRender?.addEventListener)state.frameSync=S.postRender.addEventListener(syncTransform);
console.info("[GeoFS Aircraft Rain 3D] loaded; physics=25Hz, geometry rebuild=8.3Hz, transform sync=render frame. Use __geofsAircraftRain3D.status().");
})();
