/*
 GeoFS Crash Physics Fusion 3.2.4
 - Hooks the exact 0.6.4 wheel-aware collision solver contact point, normal, point velocity and part reference.
 - Material response is differentiated for GeoFS building/tree tiles, with aircraft contact overrides preserved.
 - Local/remote damage hides only a mapped aircraft part/node; no random node selection.
 - Wind-layer-driven smoke/flame advection with local 100 m terrain-gradient lift; metre-sized metre-sized Canvas fire sprites bypass GeoFS cache-busting URL mutation; hot fragments use altitude-aware quadratic aerodynamic drag.
 - Surface-type gating suppresses sparks on vegetation and dust-only contacts.
 - Contact cooldown is keyed by collider and collision point so independent simultaneous hits are not suppressed.
 - Multiplayer is best-effort chat synchronization, not server-authoritative rigid-body networking.
 - Remote GLTF damage retries while the peer model finishes loading; contact kinematics are included in chat FX.
 - Progressive local engine/airfoil/fuselage damage modifies properties consumed by GeoFS 3.9 flight equations and restores on repair.
 - FX toggle suppresses particles only; collision damage and repair messages continue.
 - Gear damage disables all collision points owned by the exact failed gear part; hard-landing plume uses the real lowest gear point.
 - Peer hits sweep the local aircraft collision-point cloud against the remote model bounding sphere; remote mesh remains unavailable to this client.
*/
(async()=>{
"use strict";
const W=window,G=W.geofs,C=W.Cesium;
const PHYSICS_URL="https://raw.githubusercontent.com/supermanone-boop/Geofs-building-collidable/main/GeoFS39_GLBCollision_Physics_0.6.4.js";
const VERSION="3.2.4";
const safe=f=>{try{return f();}catch(_){return undefined;}};
if(!G?.api?.viewer||!C?.Cartesian3||!G?.aircraft?.instance){alert("GeoFSのワールド読み込み完了後に実行してください。");return;}
if(W.GeoFSCrashFusion?.destroy)safe(()=>W.GeoFSCrashFusion.destroy());
if(W.GeoFSCrashFX?.destroy)safe(()=>W.GeoFSCrashFX.destroy());
if(W.GeoFSGLBPhysics){alert("既存のGLB Physicsが先に起動しています。GeoFSを再読み込みし、この統合版だけを実行してください。");return;}
const contactQueue=[];
let contactQueueDrops=0;
const previousTap=W.__GeoFSGLBContactTap;
const tap=e=>{if(!e)return;if(e.motion!=="approaching"||Math.max(0,-Number(e.pointVelocityNormal||0))<1.25)return;if(contactQueue.length>=64){contactQueueDrops++;return;}contactQueue.push(e);};
W.__GeoFSGLBContactTap=tap;
function replaceOnce(src,find,repl,label){const i=src.indexOf(find);if(i<0)throw Error("物理エンジンのパッチ位置が見つかりません: "+label);if(src.indexOf(find,i+find.length)>=0)throw Error("物理エンジンのパッチ位置が重複しています: "+label);return src.slice(0,i)+repl+src.slice(i+find.length);}
try{
 let response=await fetch(PHYSICS_URL,{cache:"no-store"});
 if(!response.ok)throw Error("GLB Physics HTTP "+response.status);
 let source=await response.text();
 if(!source.includes('const VERSION = "0.6.4"')||!source.includes("function applyContact(aircraft,cp,collider,pointEcef,normalEcef,penetration,frame){")||!source.includes("function resolveContactMaterial(cp,normalEnu){")||!source.includes("function isWheelContactPoint(cp){")||!source.includes("function wheelContactAxes(cp,normalEnu){")||!source.includes("function applyAxisFriction(rb,arm,direction,speed,normalJ,staticCoefficient,dynamicCoefficient){"))throw Error("指定したGLB Physics 0.6.4のホイール補助関数またはソース構造が一致しません。安全のため停止しました。");
 source=replaceOnce(source,"function applyContact(aircraft,cp,collider,pointEcef,normalEcef,penetration,frame){","function applyContact(aircraft,cp,collider,pointEcef,normalEcef,penetration,frame,pointIndex){","contact signature");
 source=replaceOnce(source,"const correction=applyContact(aircraft,p.cp,col,worldPoint,stableNormal,realPenetration,current.frame);","const correction=applyContact(aircraft,p.cp,col,worldPoint,stableNormal,realPenetration,current.frame,p.index);","collision point index");
 source=replaceOnce(source,"function resolveContactMaterial(cp,normalEnu){","function resolveContactMaterial(cp,normalEnu,collider){","material resolver signature");
 const materialStart=source.indexOf("  function resolveContactMaterial(cp,normalEnu,collider){");
 const materialEnd=source.indexOf("\n  function isWheelContactPoint(cp){",materialStart);
 if(materialStart<0||materialEnd<0||materialEnd<=materialStart)throw Error("material resolver boundary not found");
 const materialBlock=`  function resolveContactMaterial(cp,normalEnu,collider){
    const support=normalEnu[2]>=state.settings.supportNormalZ;
    const kind=collider?.model?(state.modelTileInfo.get(collider.model)?.kind||state.modelKind.get(collider.model)||""):"";
    const tree=/tree/i.test(kind),building=/building/i.test(kind);
    const props=cp?.contactProperties||cp?.part?.contactProperties||{};
    const propNumber=(key,fallback,min=0,max=2)=>{const v=Number(props[key]);return Number.isFinite(v)&&v>=min&&v<=max?v:fallback;};
    const baseFriction=support?state.settings.supportFriction:(tree?0.42:building?0.68:state.settings.friction);
    const baseDynamic=support?state.settings.supportDynamicFriction:(tree?0.28:building?0.46:state.settings.dynamicFriction);
    const restitution=support?state.settings.supportRestitution:tree?0.015:building?0.035:state.settings.restitution;
    const friction=propNumber("frictionCoef",baseFriction);
    const dynamicFriction=Math.min(propNumber("dynamicFriction",baseDynamic),friction);
    const rollingFriction=propNumber("rollingFriction",state.settings.wheelRollingFriction,0,1);
    return {type:support?"support":"wall",surfaceKind:tree?"tree":building?"building":"static",restitution,friction,dynamicFriction,rollingFriction};
  }
`;
 source=source.slice(0,materialStart)+materialBlock+source.slice(materialEnd);
 source=replaceOnce(source,"const material=resolveContactMaterial(cp,n);","const material=resolveContactMaterial(cp,n,collider);","material call");
 source=replaceOnce(source,"const vn=V.dot(vel,n);\n    let normalJ=0;","const vn=V.dot(vel,n);\n    const impactVelocityEnu=vel.slice();\n    const impactTangentialVelocity=V.sub(vel,V.mul(n,vn));\n    const impactTangentialSpeed=V.len(impactTangentialVelocity);\n    let normalJ=0;","pre-impact kinematics");
 const contactEnd=`      friction:material.friction,dynamicFriction:material.dynamicFriction,rollingFriction:material.rollingFriction,time:Date.now()
    };
    return correction>.002?V.mul(n,correction):[0,0,0];`;
 const contactPatched=`      friction:material.friction,dynamicFriction:material.dynamicFriction,rollingFriction:material.rollingFriction,time:Date.now(),
      collisionPointIndex:Number.isInteger(pointIndex)?pointIndex:null,
      contactPointEcef:Array.isArray(pointEcef)?pointEcef.slice(0,3):null,
      contactPointLocal:Array.isArray(cp?.worldPosition)?cp.worldPosition.slice(0,3):null,
      normalEcef:Array.isArray(normalEcef)?normalEcef.slice(0,3):null,
      pointVelocityEnu:impactVelocityEnu,
      impactTangentialSpeed:Number(impactTangentialSpeed.toFixed(4)),
      impactSpeed:Number(Math.hypot(vn,impactTangentialSpeed).toFixed(4)),
      partName:String(cp?.part?.name||cp?.part?.node||cp?.name||cp?.id||"").slice(0,80),
      partNode:String(cp?.part?.node||cp?.part?.name||"").slice(0,80),
      partType:String(cp?.part?.type||cp?.part?.contactType||cp?.contactType||"").slice(0,40),
      colliderKind:collider?.model?(state.modelTileInfo.get(collider.model)?.kind||state.modelKind.get(collider.model)||"model"):"manual",
      colliderId:collider?.id??null,colliderUrl:collider?.source||null,materialKind:material.surfaceKind
    };
    try{
      const tap=W.__GeoFSGLBContactTap;
      if(typeof tap==="function"){
        const ve=C.Matrix4.multiplyByPointAsVector(frame,new C.Cartesian3(impactVelocityEnu[0],impactVelocityEnu[1],impactVelocityEnu[2]),new C.Cartesian3());
        tap({...state.lastContact,collisionPart:cp?.part||null,collisionPoint:cp||null,pointVelocityEcef:[ve.x,ve.y,ve.z]});
      }
    }catch(e){warn("Crash Fusion contact callback failed",e);}
    return correction>.002?V.mul(n,correction):[0,0,0];`;
 source=replaceOnce(source,contactEnd,contactPatched,"contact payload");
 await (0,eval)(source);
 const P=W.GeoFSGLBPhysics;
 if(!P||P.version!=="0.6.4")throw Error("GLB Physics 0.6.4の初期化を確認できませんでした。");
 const wheel=P._debug;
 if(typeof wheel?.isWheelContactPoint!=="function"||typeof wheel?.wheelContactAxes!=="function"||typeof wheel?.applyAxisFriction!=="function")throw Error("0.6.4のホイール接触補助関数が欠落しています。初期化を中止しました。");
 if(wheel.isWheelContactPoint({part:{type:"wheel"}})!==true||wheel.isWheelContactPoint({part:{type:"airfoil"}})!==false)throw Error("ホイール接触判定の自己検査に失敗しました。");
 const wheelAxesTest=wheel.wheelContactAxes({part:{type:"wheel",object3d:{getWorldFrame:()=>[[1,0,0],[0,1,0],[0,0,1]]}}},[0,0,1]);
 if(!wheelAxesTest?.valid)throw Error("ホイール軸の自己検査に失敗しました。");
 P.setSettings({restitution:0.055,friction:0.64,dynamicFriction:0.44,supportRestitution:0,supportFriction:0.84,supportDynamicFriction:0.60,wheelRollingFriction:0.025,penetrationSlop:0.006,correctionPercent:0.82});
 startFusion(P);
}catch(e){
 if(W.__GeoFSGLBContactTap===tap){if(previousTap===undefined)delete W.__GeoFSGLBContactTap;else W.__GeoFSGLBContactTap=previousTap;}
 safe(()=>W.GeoFSGLBPhysics?.destroy?.());
 console.error("[GeoFS Crash Physics Fusion]",e);
 alert("統合アドオンを起動できませんでした: "+(e?.message||e));
}
function startFusion(P){
 const CFG={peerRange:360,peerClosingSpeed:6.2,peerCooldown:7200,localCooldown:1900,groundSink:8.2,smokeLife:21000,maxEmitters:G.isMobileDevice?6:12,maxSparks:G.isMobileDevice?7:16,maxActiveSparks:G.isMobileDevice?24:72,maxFlames:G.isMobileDevice?10:24,maxFlashes:G.isMobileDevice?3:10,maxLocalNodes:1900,maxRemoteNodes:650,networkSendMs:650,maxChatQueue:36};
 const S={dead:false,fxEnabled:true,aircraft:G.aircraft?.instance||null,sample:null,lastCrash:false,lastCrashCheck:0,lastNativeGround:0,lastUi:0,lastSend:0,lastStats:0,lastPeerScan:0,lastChatPoll:0,lastEvent:"起動",hiddenLocal:new Map(),hiddenRemote:new Map(),disabledCollisionPoints:new Map(),remotePending:new Map(),damageScores:new Map(),flightDamage:new Map(),airframeDamage:new Map(),hitOwners:new Set(),runtimeErrors:0,lastError:"",lastErrorAt:0,emitters:[],sparks:[],flashes:[],flames:[],flameCollection:null,particleMotion:new WeakMap(),windCache:new Map(),windCacheAt:0,windSamples:0,windFallbacks:0,windComputeCalls:0,windCacheHits:0,windTerrainQueries:0,windTerrainFallbacks:0,particleAdvected:0,lastParticleScan:0,incomingChat:[],seenAuthMessages:new Set(),authChat:0,rejectedChat:0,mpUpdateObject:null,mpUpdateOriginal:null,mpUpdateWrapper:null,crashUiObject:null,crashUiOriginal:null,crashUiWrapper:null,nativeCrashEvents:0,lastNativeCrashAt:0,recentContact:null,flightSourceChecks:0,peerHistory:new Map(),peerCooldowns:new Map(),peerPairEvents:new Map(),seenEvents:new Map(),seenMessages:new Set(),localCooldowns:new Map(),contactActive:new Map(),outbox:[],lastImpact:0,hitCount:0,contacts:0,peerImpulses:0,peerImpulseSkips:0,partHideMisses:0,chatDrops:0,frameRemove:null,raf:null,stats:null};
 const now=()=>Date.now(),finite=n=>typeof n==="number"&&Number.isFinite(n),clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
 const v3=(x,y,z)=>new C.Cartesian3(x,y,z),add=(a,b)=>C.Cartesian3.add(a,b,new C.Cartesian3()),sub=(a,b)=>C.Cartesian3.subtract(a,b,new C.Cartesian3()),mul=(a,s)=>C.Cartesian3.multiplyByScalar(a,s,new C.Cartesian3()),mag=a=>C.Cartesian3.magnitude(a),dist=(a,b)=>C.Cartesian3.distance(a,b);
 const finite3=a=>Array.isArray(a)&&a.length>=3&&a.slice(0,3).every(finite);
 function createFireTexture(){try{const canvas=document.createElement("canvas");canvas.width=128;canvas.height=192;const ctx=canvas.getContext("2d");if(!ctx)return null;ctx.clearRect(0,0,128,192);ctx.save();ctx.globalCompositeOperation="lighter";let halo=ctx.createRadialGradient(64,150,4,64,139,68);halo.addColorStop(0,"rgba(255,214,104,.52)");halo.addColorStop(.38,"rgba(255,96,15,.30)");halo.addColorStop(1,"rgba(120,15,0,0)");ctx.fillStyle=halo;ctx.fillRect(0,48,128,144);const outer=ctx.createLinearGradient(0,190,0,4);outer.addColorStop(0,"rgba(255,246,184,1)");outer.addColorStop(.16,"rgba(255,185,53,.99)");outer.addColorStop(.48,"rgba(242,76,13,.91)");outer.addColorStop(.78,"rgba(155,28,5,.55)");outer.addColorStop(1,"rgba(92,8,0,0)");ctx.beginPath();ctx.moveTo(64,190);ctx.bezierCurveTo(20,168,25,130,38,99);ctx.bezierCurveTo(45,79,51,48,56,8);ctx.bezierCurveTo(75,42,97,68,94,105);ctx.bezierCurveTo(111,137,91,177,64,190);ctx.closePath();ctx.fillStyle=outer;ctx.fill();const inner=ctx.createLinearGradient(0,178,0,32);inner.addColorStop(0,"rgba(255,255,222,.99)");inner.addColorStop(.24,"rgba(255,216,94,.98)");inner.addColorStop(.63,"rgba(255,103,9,.78)");inner.addColorStop(1,"rgba(255,48,0,0)");ctx.beginPath();ctx.moveTo(64,181);ctx.bezierCurveTo(42,157,48,123,57,97);ctx.bezierCurveTo(64,74,65,50,66,32);ctx.bezierCurveTo(87,77,91,112,80,145);ctx.bezierCurveTo(75,165,70,176,64,181);ctx.closePath();ctx.fillStyle=inner;ctx.fill();ctx.restore();return canvas;}catch(_){return null;}}
 const FIRE_TEXTURE=createFireTexture();
 const validLla=a=>finite3(a)&&Math.abs(a[0])<=90&&Math.abs(a[1])<=180&&Math.abs(a[2])<100000;
 const worldFromLla=a=>C.Cartesian3.fromDegrees(a[1],a[0],a[2]);
 function llaFromWorld(p){try{const q=C.Cartographic.fromCartesian(p);if(!q)return null;const a=[C.Math.toDegrees(q.latitude),C.Math.toDegrees(q.longitude),q.height];return validLla(a)?a:null;}catch(_){return null;}}
 function getLla(ac){const a=ac?.llaLocation;if(validLla(a))return a.slice();return null;}
 function mp(){return W.multiplayer||G.multiplayer||null;}
 function myId(){const m=mp();return String(m?.myId||m?.lastResponse?.myId||"local");}
 function safeId(s){return String(s??"").replace(/[^a-zA-Z0-9_-]/g,"").slice(0,36)||"0";}
 function userEntries(users){if(users instanceof Map)return [...users.entries()];if(users&&typeof users==="object")return Object.entries(users);return [];}
 function resolveModel(x){return x?._model||x?.model?._model||x?.model||x||null;}
 function userModels(u){const a=[u?.model,u?.object3d?.model,u?.object3d?._model,...(Array.isArray(u?.models)?u.models:[])].map(resolveModel);return a.filter((x,i)=>x&&a.indexOf(x)===i);}
 function nodeEntries(model){const found=new Map();const sources=[model?._sceneGraph?._runtimeNodes,model?._sceneGraph?._nodes,model?._sceneGraph?._components?.nodes,model?._components?.nodes,model?._gltf?.nodes,model?._nodes,model?._nodesByName];for(const src of sources){if(!src)continue;let entries=[];if(Array.isArray(src))entries=src.map((x,i)=>[String(i),x]);else if(src instanceof Map)entries=[...src.entries()];else if(typeof src==="object")entries=Object.entries(src).slice(0,CFG.maxRemoteNodes);for(const [key,value] of entries){if(!value||typeof value!=="object")continue;const name=String(value.name||value._name||value._node?.name||value.node?.name||value._runtimeNode?.name||key||"");if(!name)continue;const n=safe(()=>model.getNode?.(name))||value.modelNode||value._modelNode||value;if(typeof n.show==="boolean")found.set(name,n);}}return [...found.entries()].slice(0,CFG.maxRemoteNodes);}
 function getVisibility(o){if(typeof o?.visible==="boolean")return o.visible;if(typeof o?.show==="boolean")return o.show;return true;}
 function setVisibility(o,value){try{if(typeof o?.setVisibility==="function"){o.setVisibility(value);return true;}if(o&&typeof o.visible==="boolean"){o.visible=value;return true;}if(o&&typeof o.show==="boolean"){o.show=value;return true;}}catch(_){}return false;}
 function objectWorld(o){if(!o)return null;for(const p of [o.worldPosition,safe(()=>o.getWorldPosition?.()),o._position,o.position]){if(p&&finite(p.x)&&finite(p.y)&&finite(p.z)){const v=v3(p.x,p.y,p.z);if(mag(v)>5000000)return v;}if(finite3(p)){const v=v3(p[0],p[1],p[2]);if(mag(v)>5000000)return v;}}return null;}
 function localParts(ac){const out=[],seen=new Set(),names=new Set();const push=(name,source,obj)=>{name=String(name||"");if(!name||!obj||typeof obj!=="object"||seen.has(obj)||names.has(name.toLowerCase())||/(^root$|cockpit|seat|instrument|hud|camera|interior|generic.?hud)/i.test(name))return;if(typeof obj.setVisibility!=="function"&&typeof obj.visible!=="boolean"&&typeof obj.show!=="boolean")return;seen.add(obj);names.add(name.toLowerCase());out.push({name,source,obj});};for(const [name,p] of Object.entries(ac?.parts||{}))push(name,p,p?.object3d||p);const root=ac?.object3d||ac?.parts?.root?.object3d,stack=root?[{o:root,d:0}]:[],walked=new WeakSet();let count=0;while(stack.length&&count<CFG.maxLocalNodes){const {o,d}=stack.pop();if(!o||typeof o!=="object"||walked.has(o)||d>10)continue;walked.add(o);count++;const name=String(o.name||o._name||o._options?.name||o._options?.node||o._node?.name||o._modelNode?.name||"");if(name)push(name,o,o);const children=o._children||o.children;if(Array.isArray(children))for(const c of children)stack.push({o:c,d:d+1});}const model=resolveModel(ac?.object3d?.model||ac?.object3d?._model||ac?.parts?.root?.object3d?.model);for(const [name,node] of nodeEntries(model))push(name,node,node);return out;}
 function normalizedName(v){return String(v||"").toLowerCase().replace(/[^a-z0-9]/g,"");}
 function partIdentity(part,cp){return {name:String(part?.name||cp?.name||cp?.id||"").slice(0,80),node:String(part?.node||part?.name||"").slice(0,80),type:String(part?.type||part?.contactType||cp?.contactType||"").slice(0,40)};}
 function localPartForEvent(ac,e){const cp=e?.collisionPoint||(Number.isInteger(e?.collisionPointIndex)?ac?.collisionPoints?.[e.collisionPointIndex]:null);if(e?.collisionPart)return {part:e.collisionPart,cp};if(cp?.part)return {part:cp.part,cp};const names=[e?.partName,e?.partNode].map(normalizedName).filter(Boolean);for(const [key,p] of Object.entries(ac?.parts||{})){const id=partIdentity(p);if(names.includes(normalizedName(key))||names.includes(normalizedName(id.name))||names.includes(normalizedName(id.node)))return {part:p,cp};}return {part:null,cp};}
 function partTargets(ac,part,e){const out=[],seen=new Set(),addTarget=(o)=>{if(!o||typeof o!=="object"||seen.has(o))return;const can=typeof o.setVisibility==="function"||typeof o.show==="boolean"||typeof o.visible==="boolean";if(can){seen.add(o);out.push(o);}};addTarget(part?.object3d);addTarget(part?.object3d?._object3d);addTarget(part?.["3dmodel"]);const models=[resolveModel(part?.["3dmodel"]),resolveModel(part?.model),resolveModel(ac?.object3d?.model),resolveModel(ac?.object3d?._model),resolveModel(ac?.parts?.root?.object3d?.model)].filter((m,i,a)=>m&&a.indexOf(m)===i);const names=[part?.node,part?.name,e?.partNode,e?.partName].filter(Boolean).map(x=>String(x).trim()).filter(Boolean);for(const model of models){for(const name of names){const n=safe(()=>model.getNode?.(name));if(n&&typeof n.show==="boolean")addTarget(n);}}return out;}
 function hideTarget(target,owner){if(!target)return false;if(S.hiddenLocal.has(target))return true;const old=getVisibility(target);if(!setVisibility(target,false))return false;S.hiddenLocal.set(target,{old,owner:String(owner||safeId(myId())),restore:()=>setVisibility(target,old)});return true;}
 function nearestCollisionPoint(ac,hitWorld){if(!ac||!hitWorld||!C.Transforms?.eastNorthUpToFixedFrame)return null;const lla=getLla(ac);if(!lla)return null;try{const origin=worldFromLla(lla),frame=C.Transforms.eastNorthUpToFixedFrame(origin);let best=null;for(let i=0;i<(ac.collisionPoints||[]).length;i++){const cp=ac.collisionPoints[i],p=cp?.worldPosition;if(!finite3(p))continue;const world=C.Matrix4.multiplyByPoint(frame,v3(p[0],p[1],p[2]),new C.Cartesian3()),d=dist(world,hitWorld);if(!best||d<best.distance)best={cp,index:i,distance:d,world};}return best&&best.distance<Math.max(45,aircraftRadius(ac)*1.35)?best:null;}catch(_){return null;}}
 function hideLocal(ac,e){const found=localPartForEvent(ac,e),part=found.part,cp=found.cp;let targets=partTargets(ac,part,e);if(!targets.length){const names=[e?.partNode,e?.partName,part?.node,part?.name].map(normalizedName).filter(Boolean);for(const x of localParts(ac)){const n=normalizedName(x.name);if(names.includes(n)){targets=[x.obj];break;}}}let done=0;for(const target of targets){if(hideTarget(target,myId())){done++;break;}}
  // A failed wheel/strut no longer supplies contact support. Disable all and only
  // hardpoints owned by this exact GeoFS part; restore their prior flags on repair.
  if(damageThreshold(e).key==="gear"){
   const points=part?(ac?.collisionPoints||[]).filter(x=>x?.part===part):(cp?[cp]:[]);
   for(const point of points){if(!point||S.disabledCollisionPoints.has(point))continue;S.disabledCollisionPoints.set(point,{had:Object.prototype.hasOwnProperty.call(point,"wrongAltitude"),old:point.wrongAltitude});point.wrongAltitude=true;}
  }
  if(!done)S.partHideMisses++;return {count:done,part,cp,identity:partIdentity(part,cp)};}

 function restoreLocal(){for(const x of S.hiddenLocal.values())safe(x.restore);S.hiddenLocal.clear();for(const [cp,x] of S.disabledCollisionPoints){safe(()=>{if(x.had)cp.wrongAltitude=x.old;else delete cp.wrongAltitude;});}S.disabledCollisionPoints.clear();}
 function queueRemoteDamage(owner,e){const part=String(e?.partNode||e?.partName||"");if(!part)return;const key=String(owner)+"/"+String(e?.id||"")+"/"+part;if(!S.remotePending.has(key))S.remotePending.set(key,{owner:String(owner),event:{id:String(e?.id||""),partName:String(e?.partName||"").slice(0,80),partNode:String(e?.partNode||"").slice(0,80),partType:String(e?.partType||"").slice(0,40)},nextAt:now()+350,expires:now()+12000});}
 function damageRemote(owner,e,retry=false){const m=mp(),users=m?.visibleUsers||m?.users,u=users instanceof Map?users.get(String(owner)):users?.[String(owner)],names=[e?.partNode,e?.partName].filter(Boolean).map(x=>String(x).trim()).filter(Boolean);if(!u||!names.length){if(!retry)queueRemoteDamage(owner,e);return 0;}let done=0;for(const model of userModels(u)){if(model.ready===false||safe(()=>model.isDestroyed?.())===true)continue;let node=null;for(const name of names){node=safe(()=>model.getNode?.(name));if(node&&typeof node.show==="boolean")break;node=null;}if(!node){const wanted=names.map(normalizedName);for(const [name,candidate] of nodeEntries(model)){if(wanted.includes(normalizedName(name))&&typeof candidate.show==="boolean"){node=candidate;break;}}}if(node&&!S.hiddenRemote.has(node)){const old=node.show!==false;try{node.show=false;S.hiddenRemote.set(node,{old,owner:String(owner),model});done++;}catch(_){}}}if(!done&&!retry)queueRemoteDamage(owner,e);return done;}
 function restoreRemoteOwner(owner){for(const [node,x] of S.hiddenRemote){if(x.owner!==String(owner))continue;safe(()=>node.show=x.old);S.hiddenRemote.delete(node);}for(const [key,x] of S.remotePending)if(x.owner===String(owner))S.remotePending.delete(key);for(const key of S.damageScores.keys())if(key.startsWith(String(owner)+"/"))S.damageScores.delete(key);}
 function restoreRemote(){for(const [node,x] of S.hiddenRemote)safe(()=>node.show=x.old);S.hiddenRemote.clear();S.remotePending.clear();}
 function restoreAll(){restoreLocal();restoreRemote();restoreFlightDamage();restoreAirframeDamage();S.damageScores.clear();S.lastEvent="損傷を修復";}
 function localTerrainLift(layer,lla){
  const base=finite3(layer?.vector)?layer.vector.slice(0,3):null;
  if(!base||typeof G.api?.xyz2lla!=="function")return null;
  const horizontal=Math.hypot(base[0],base[1]);if(horizontal<1e-6)return null;
  try{
   // GeoFS 3.9 computes terrain lift from a 100 m upwind sample. Reproduce
   // that formula at the particle location, rather than reusing the aircraft's
   // global geofs.groundElevation for smoke hundreds of metres away.
   const step=G.api.xyz2lla([base[0]/horizontal*100,base[1]/horizontal*100,0],lla.slice());
   if(!finite3(step))return null;
   const upwind=[lla[0]-step[0],lla[1]-step[1],lla[2]-step[2]];
   const sample=point=>{
    let h=NaN;
    if(typeof G.api.getFastTerrainElevation==="function")h=Number(safe(()=>G.api.getFastTerrainElevation(point.slice())));
    if(!Number.isFinite(h)&&typeof G.api.getGroundAltitude==="function")h=Number(safe(()=>G.api.getGroundAltitude(point.slice())));
    return h;
   };
   const here=sample(lla),upwindGround=sample(upwind);S.windTerrainQueries+=2;
   if(!Number.isFinite(here)||!Number.isFinite(upwindGround))return null;
   const rise=here-upwindGround,lift=clamp(rise*5,10,500),height=lla[2]-here;
   const angle=Math.atan(rise/100)*clamp(lift-height,0,lift)/lift;
   const e=base[0]/horizontal,n=base[1]/horizontal,c=Math.cos(angle);
   return [e*c,n*c,Math.sin(angle)];
  }catch(_){S.windTerrainFallbacks++;return null;}
 }
 function windComponentsAt(lla){
  const w=G.weather||W.weather||{},layers=Array.isArray(w.windLayers)?w.windLayers:[];
  if(!validLla(lla)||!layers.length){
   const v=w.currentWindVector;
   if(finite3(v)){S.windFallbacks++;return {east:v[0],north:v[1],up:v[2],layered:false,index:-1};}
   S.windFallbacks++;return {east:0,north:0,up:0,layered:false,index:-1};
  }
  const h=Number(lla[2])||0;
  // GeoFS 3.9 chooses the highest wind-layer floor not above aircraft altitude.
  let index=0;
  for(let i=1;i<layers.length;i++){if(h<Number(layers[i]?.floor))break;index=i;}
  const layer=layers[index];
  if(!layer){S.windFallbacks++;return {east:0,north:0,up:0,layered:false,index:-1};}
  // Local terrain-lift sampling is cached by ~200 m horizontal cells and 50 m altitude bands.
  const key=[index,Math.round(lla[0]*500),Math.round(lla[1]*500),Math.round(h/50)].join(":");
  const t=now(),cached=S.windCache.get(key);
  if(cached&&t-cached.time<300){S.windCacheHits++;return {...cached.value};}
  let vector=null,speed=Number(layer.speed);
  if(!Number.isFinite(speed))speed=Number(layer.speedMs)||0;
  speed=clamp(speed,0,80);
  vector=localTerrainLift(layer,lla);
  if(!vector&&finite3(layer.vector)){vector=layer.vector.slice(0,3);S.windTerrainFallbacks++;}
  if(!vector&&finite(Number(layer.direction))){const r=Number(layer.direction)*Math.PI/180;vector=[Math.sin(r),Math.cos(r),0];}
  if(!vector)vector=[0,0,0];
  // Wind.direction/vector already describe the direction air moves TO; do not reverse it again.
  const value={east:clamp((Number(vector[0])||0)*speed,-100,100),north:clamp((Number(vector[1])||0)*speed,-100,100),up:clamp((Number(vector[2])||0)*speed,-30,30),layered:true,index};
  S.windCache.set(key,{time:t,value});S.windSamples++;S.windComputeCalls++;
  if(S.windCache.size>256){for(const [k,v] of S.windCache){if(t-v.time>1200)S.windCache.delete(k);if(S.windCache.size<=224)break;}while(S.windCache.size>256)S.windCache.delete(S.windCache.keys().next().value);}
  return {...value};
 }
 function windAt(lla){
  const q=windComponentsAt(lla);let velocity=v3(0,0,0),up=v3(0,0,1);
  try{
   const origin=worldFromLla(lla),frame=C.Transforms.eastNorthUpToFixedFrame(origin);
   velocity=C.Matrix4.multiplyByPointAsVector(frame,v3(q.east,q.north,q.up),new C.Cartesian3());
   up=C.Matrix4.multiplyByPointAsVector(frame,v3(0,0,1),new C.Cartesian3());
   C.Cartesian3.normalize(up,up);
  }catch(_){ }
  return {velocity,up,east:q.east,north:q.north,upSpeed:q.up,layered:q.layered,layerIndex:q.index};
 }
 function dragPosition(origin,initialVelocity,airVelocity,acceleration,drag,age){
  const k=Math.max(.03,Number(drag)||.6),t=Math.max(0,Number(age)||0),decay=Math.exp(-k*t),oneMinus=1-decay;
  const relative=sub(initialVelocity,airVelocity);
  const relativeTravel=oneMinus/k;
  const accelerationTravel=t/k-oneMinus/(k*k);
  return add(add(add(origin,mul(airVelocity,t)),mul(relative,relativeTravel)),mul(acceleration,accelerationTravel));
 }
 function airDensityAt(altitude){
  const h=clamp(Number(altitude)||0,-500,30000);
  if(h<=11000){
   const temperature=288.15-.0065*h;
   const pressure=101325*Math.pow(temperature/288.15,5.25588);
   return clamp(pressure/(287.05*temperature),.015,1.35);
  }
  return clamp(.36391*Math.exp(-(h-11000)/6341.6),.015,1.35);
 }
 function advanceSpark(x,t){
   let remaining=clamp((t-x.lastUpdate)/1000,0,.22);x.lastUpdate=t;
   const accelerationAt=(position,velocity)=>{
    const lla=llaFromWorld(position)||x.originLla,air=windAt(lla),rho=airDensityAt(lla[2]),g=localGravity(lla[2]);
    const relative=sub(velocity,air.velocity),speed=mag(relative),beta=.5*rho*x.cd*x.area/x.mass;
    return add(mul(air.up,-g),mul(relative,-beta*speed));
   };
   while(remaining>1e-5){
    const h=Math.min(.02,remaining),a0=accelerationAt(x.position,x.velocity),midV=add(x.velocity,mul(a0,h*.5)),midP=add(x.position,mul(x.velocity,h*.5)),am=accelerationAt(midP,midV);
    x.position=add(x.position,mul(midV,h));x.velocity=add(x.velocity,mul(am,h));remaining-=h;
   }
   return x.position;
  }
 function advectEmitterParticle(p,x,t){
   if(!p||typeof p.setLocation!=="function")return;
   let state=x.motion.get(p);
   if(!state){
    const rnd=seededRandom(x.seed+"/particle/"+(++x.motionCount));
    const spread=clamp(.22+x.riseSpeed*.20,.20,.95);
    x.motion.set(p,{last:t,verticalSpeed:0,birth:t,rnd,riseFactor:.86+rnd()*.28,gustE:(rnd()-.5)*spread,gustN:(rnd()-.5)*spread});
    return;
   }
   const dt=clamp((t-state.last)/1000,0,.12);state.last=t;if(dt<.012)return;
   const loc=p.currentLocation;if(!validLla(loc))return;
   const w=windComponentsAt(loc),latRad=loc[0]*Math.PI/180,cosLat=Math.max(.05,Math.abs(Math.cos(latRad))),rho=airDensityAt(loc[2]);
   const gustTau=1.45,decay=Math.exp(-dt/gustTau),spread=clamp(.25+Math.hypot(w.east,w.north)*.055,.25,1.65);
   state.gustE=state.gustE*decay+(state.rnd()*2-1)*spread*(1-decay);
   state.gustN=state.gustN*decay+(state.rnd()*2-1)*spread*(1-decay);
   const terminal=clamp(x.riseSpeed*state.riseFactor*Math.pow(1.225/Math.max(.06,rho),.10),x.riseSpeed*.62,x.riseSpeed*1.48),tau=x.riseTau,verticalDecay=Math.exp(-dt/tau),v0=state.verticalSpeed,v1=terminal+(v0-terminal)*verticalDecay,rise=terminal*dt+(v0-terminal)*tau*(1-verticalDecay);state.verticalSpeed=v1;
   const next=[loc[0]+(w.north+state.gustN)*dt/111320,loc[1]+(w.east+state.gustE)*dt/(111320*cosLat),loc[2]+(rise+(Number(w.up)||0))*dt];
   if(validLla(next)){try{p.setLocation(next);S.particleAdvected++;}catch(_){}}
  }
 function seededRandom(seed){let h=2166136261;for(const c of String(seed||"impact")){h^=c.charCodeAt(0);h=Math.imul(h,16777619);}return ()=>{h=(h+0x6D2B79F5)|0;let t=Math.imul(h^(h>>>15),1|h);t^=t+Math.imul(t^(t>>>7),61|t);return ((t^(t>>>14))>>>0)/4294967296;};}
 function localGravity(altitude){const r=6371000+clamp(Number(altitude)||0,-500,50000);return 9.80665*Math.pow(6371000/r,2);}
 function destroyEmitterRecord(x){if(!x)return;for(const p of Object.values(G.fx?.particles||{})){if(p&&p._emitter===x.e)safe(()=>p.destroy?.());}safe(()=>x.e.destroy());}
 function makeEmitter(lla,color,opt,meta={}){
   const E=G.fx?.ParticleEmitter;if(typeof E!=="function"||!validLla(lla))return null;
   try{
    // GeoFS 3.9 getPointLla() interprets anchor.lla as an absolute location.
    // anchor.worldPosition is only a local ENU offset, never an ECEF position.
    const anchor={lla:lla.slice()};
    const e=new E({anchor,duration:Math.max(250,opt.emitFor),rate:opt.rate,life:opt.life,easing:"easeOutQuart",startScale:opt.startScale,endScale:opt.endScale,randomizeStartScale:opt.randomStart??.012,randomizeEndScale:opt.randomEnd??.10,startOpacity:opt.startOpacity,endOpacity:opt.endOpacity,startRotation:"random",endRotation:"random",texture:opt.texture||"smoke"});
    const rec={e,anchor,color:new C.Color(color[0],color[1],color[2],color[3]??1),endAt:now()+opt.emitFor+opt.life+1200,emitUntil:now()+opt.emitFor,painted:new WeakSet(),motion:new WeakMap(),motionCount:0,seed:String(meta?.id||meta?.eventSeed||"smoke"),riseSpeed:clamp(Number(opt.riseSpeed)||.6,.05,3.4),riseTau:clamp(Number(opt.riseTau)||.65,.2,2.5)};
    S.emitters.push(rec);
    while(S.emitters.length>CFG.maxEmitters){const x=S.emitters.shift();destroyEmitterRecord(x);}
    return e;
   }catch(e){console.warn("[Crash Fusion] ParticleEmitter",e);return null;}
  }
 function billboard(lla,scale,color,opacity,url="images/lights/yellowflare.png"){if(!G.api?.billboard||!validLla(lla))return null;try{const b=G.api.billboard(lla.slice(),url,{scale,opacity});safe(()=>b.setCssColor?.(color));return b;}catch(_){return null;}}
 function flameBillboard(lla,scale,opacity){
  if(!validLla(lla)||!FIRE_TEXTURE||!C.BillboardCollection)return billboard(lla,scale,"#ff9a32",opacity,"images/lights/yellowflare.png");
  try{
   if(!S.flameCollection){const scene=G.api.viewer.scene;S.flameCollection=scene.primitives.add(new C.BillboardCollection({scene,blendOption:C.BlendOption?.TRANSLUCENT}));}
   const item=S.flameCollection.add({position:worldFromLla(lla),image:FIRE_TEXTURE,width:Math.max(.7,scale*1.05),height:Math.max(1.4,scale*2.35),sizeInMeters:true,color:new C.Color(1,1,1,opacity),verticalOrigin:C.VerticalOrigin?.BOTTOM,translucencyByDistance:new C.NearFarScalar(250,1,18000,.12)});
   return {setLocation:a=>{if(validLla(a))item.position=worldFromLla(a);},setOpacity:a=>{item.color=new C.Color(1,1,1,clamp(Number(a)||0,0,1));},setScale:a=>{item.width=Math.max(.7,a*1.05);item.height=Math.max(1.4,a*2.35);},destroy:()=>safe(()=>S.flameCollection?.remove(item))};
  }catch(_){return billboard(lla,scale,"#ff9a32",opacity,"images/lights/yellowflare.png");}
 }
 function flash(lla,level){while(S.flashes.length>=CFG.maxFlashes){const old=S.flashes.shift();safe(()=>old.b.destroy());}const size=clamp(17+level*12,17,55),b=billboard(lla,size,"#ff842d",.94);if(b)S.flashes.push({b,start:now(),life:clamp(500+level*260,550,1500),base:size});}
 function typeIsPeer(meta){return meta?.type==="peer"||meta?.colliderKind==="aircraft";}
 function flames(lla,level,meta={},rnd=Math.random){
   const origin=worldFromLla(lla),wind=windAt(lla),count=G.isMobileDevice?2:Math.round(clamp(2+level,2,4));
   const normal=finite3(meta.normalEcef)?C.Cartesian3.normalize(v3(...meta.normalEcef),new C.Cartesian3()):v3(0,0,0);
   const allowed=Math.max(0,CFG.maxFlames-S.flames.length);
   for(let i=0;i<Math.min(count,allowed);i++){
    const frame=safe(()=>C.Transforms.eastNorthUpToFixedFrame(origin));let atWorld=origin;
    if(frame){const off=C.Matrix4.multiplyByPointAsVector(frame,v3((rnd()-.5)*1.1,(rnd()-.5)*1.1,rnd()*.9),new C.Cartesian3());atWorld=add(origin,off);}
    const at=llaFromWorld(atWorld)||lla,size=clamp(1.05+level*1.25+rnd()*.55,1.25,3.4),b=flameBillboard(at,size,.78);
    if(!b)continue;
    const up=wind.up,sourceVelocity=typeIsPeer(meta)?(S.sample?.velocity||(finite3(meta.pointVelocityEcef)?v3(...meta.pointVelocityEcef):v3(0,0,0))):(finite3(meta.pointVelocityEcef)?v3(...meta.pointVelocityEcef):v3(0,0,0));
    const velocity=add(add(sourceVelocity,mul(up,1.1+rnd()*1.5)),mul(normal,.25+level*.65));
    S.flames.push({b,origin:atWorld,originLla:at,position:atWorld,velocity,birth:now(),lastUpdate:now(),life:900+rnd()*1450,base:size,phase:rnd()*6.28,cd:.9,area:.025,mass:.08,thermal:12.0+rnd()*3.5,thermalTau:.90});
   }
  }
 function sparks(lla,e,type,meta={},rnd=Math.random){
   if(!G.api?.billboard||!C.Transforms?.eastNorthUpToFixedFrame||!validLla(lla))return;
   const tangentSpeed=Number(e?.impactTangentialSpeed??e?.tangentSpeed)||0,tangentImpulse=Number(e?.tangentImpulse)||0;
   const partText=(String(meta.partName||"")+" "+String(meta.partNode||"")+" "+String(meta.partType||"")).toLowerCase();
   const hardSurface=type==="peer"||type==="aircraft"||type==="building"||type==="structure"||type==="ground";
   const metallicPart=/(metal|alum|steel|airframe|fuselage|wing|engine|gear|wheel|strut|nacelle|tail|propeller)/i.test(partText);
   if(!hardSurface||type==="tree"||(!metallicPart&&!meta.test)||(tangentSpeed<7.5&&tangentImpulse<3200))return;
   const origin=worldFromLla(lla),wind=windAt(lla),up=wind.up;
   let n=finite3(e?.normalEcef)?v3(...e.normalEcef):up;n=C.Cartesian3.normalize(n,new C.Cartesian3());
   const velocity=finite3(e?.pointVelocityEcef)?v3(...e.pointVelocityEcef):v3(0,0,0),normalSpeed=C.Cartesian3.dot(velocity,n),tangent=sub(velocity,mul(n,normalSpeed)),tn=mag(tangent),tangentDir=tn>.01?mul(tangent,1/tn):v3(0,0,0);
   const sideRaw=C.Cartesian3.cross(n,tn>.01?tangentDir:up,new C.Cartesian3()),side=mag(sideRaw)>.01?C.Cartesian3.normalize(sideRaw,new C.Cartesian3()):v3(1,0,0);
   const activeRoom=Math.max(0,CFG.maxActiveSparks-S.sparks.length),count=Math.min(activeRoom,CFG.maxSparks,G.isMobileDevice?4:Math.round(clamp(tangentSpeed/6,3,9)));
   for(let i=0;i<count;i++){
    const radius=.00032+rnd()*.00048,normalKick=.8+rnd()*2.7;
    const inherited=type==="peer"?(S.sample?.velocity||wind.velocity):(finite3(e?.pointVelocityEcef)?v3(...e.pointVelocityEcef):wind.velocity);
    const initial=add(add(inherited,mul(n,normalKick)),add(mul(tangentDir,tangentSpeed*(.08+rnd()*.12)),mul(side,(rnd()-.5)*1.4)));
    const life=.22+rnd()*.38,size=.42+rnd()*.55,b=billboard(lla,size,"#fff0b0",.94);if(!b)continue;
    const solidDensity=7850,mass=(4/3)*Math.PI*radius*radius*radius*solidDensity,area=Math.PI*radius*radius;
    S.sparks.push({b,position:origin,originLla:lla.slice(),velocity:initial,birth:now(),lastUpdate:now(),life,size,radius,mass,area,cd:.47});
   }
  }
 function spawnImpact(lla,speed,type,meta={}){
   if(!S.fxEnabled||!validLla(lla))return;
   let originLla=lla;if(finite3(meta.normalEcef)){try{const surface=worldFromLla(lla),n=C.Cartesian3.normalize(v3(...meta.normalEcef),new C.Cartesian3());originLla=llaFromWorld(add(surface,mul(n,.18)))||lla;}catch(_){}}
   const rnd=seededRandom(meta.id||meta.eventSeed||[type,Math.round(lla[0]*1e5),Math.round(lla[1]*1e5),Math.round(now()/1000)].join("/"));
   const v=clamp(Number(speed)||0,0,260),specific=clamp(Number(meta.energyPerMass)||.5*v*v,0,12000),severity=clamp(Math.sqrt(specific)/10,.12,2.65),tangent=Number(meta.impactTangentialSpeed??meta.tangentSpeed)||0;
   const ground=type==="ground",tree=type==="tree",building=type==="building",partType=String(meta.partType||"").toLowerCase(),partText=(String(meta.partName||"")+" "+String(meta.partNode||"")+" "+partType).toLowerCase();
   const fuelSystem=/(fuel.?tank|fuel.?line|fuel.?pump|apu|fuel.?cell)/i.test(partText),enginePart=partType==="engine"||/(engine|turbine|nacelle)/i.test(partText);
   const fuelFire=!meta.test&&((fuelSystem&&v>=23&&specific>=230)||(enginePart&&v>=34&&specific>=520));
   const surfaceDust=ground||tree||building,dusty=surfaceDust&&!fuelFire,baseColor=fuelFire?[.09,.085,.08,.94]:dusty?(tree?[.33,.30,.24,.80]:ground?[.46,.39,.30,.78]:[.41,.38,.34,.80]):enginePart?[.095,.09,.085,.92]:[.19,.19,.185,.88];
   const emitFor=clamp(650+severity*1250,850,3900),life=clamp(7500+severity*3400,8000,16500),endScale=clamp(.42+severity*.27,.48,1.35);
   const mainTexture=(fuelFire||enginePart)?"darkSmoke":(dusty?"smoke":"whitesmoke");
   makeEmitter(originLla,baseColor,{texture:mainTexture,rate:clamp(.012+severity*.012,.014,.046),life,startScale:.045,endScale,startOpacity:dusty?.46:.64,endOpacity:.012,emitFor,randomStart:.018,randomEnd:.14,riseSpeed:dusty?.28:(fuelFire?1.55:1.02),riseTau:dusty?1.35:.82},meta);
   if(severity>1.05){const secondary=fuelFire?[.14,.13,.12,.52]:dusty?[.58,.54,.48,.30]:[.16,.16,.155,.36];makeEmitter(originLla,secondary,{texture:"whitesmoke",rate:clamp(.006+severity*.004,.008,.022),life:life*.88,startScale:.035,endScale:clamp(endScale*.76,.36,.95),startOpacity:.20,endOpacity:.006,emitFor:emitFor*.72,randomStart:.015,randomEnd:.12,riseSpeed:dusty?.20:(fuelFire?1.2:.68),riseTau:1.25},meta);}
   if(surfaceDust&&fuelFire){makeEmitter(originLla,[.48,.43,.34,.28],{texture:"smoke",rate:.008,life:6200,startScale:.035,endScale:.72,startOpacity:.26,endOpacity:.004,emitFor:900,randomStart:.01,randomEnd:.08,riseSpeed:.24,riseTau:1.5},meta);}
   if(fuelFire){makeEmitter(originLla,[.88,.25,.045,.78],{texture:"smoke",rate:clamp(.010+severity*.006,.012,.032),life:2600+severity*650,startScale:.025,endScale:.30+severity*.12,startOpacity:.72,endOpacity:.006,emitFor:850+severity*360,randomStart:.012,randomEnd:.07,riseSpeed:2.25,riseTau:.52},meta);flames(originLla,clamp(severity*.48,.45,1.25),meta,rnd);}
   if(tangent>7.5||Number(meta.tangentImpulse)>3200)sparks(originLla,meta,type,meta,rnd);
   if((tangent>13&&Number(meta.tangentImpulse)>18000)||(specific>220&&/(metal|alum|steel|gear|wheel|strut|airframe|fuselage|engine)/i.test(partText)))flash(originLla,clamp(severity*.38,.35,1.0));
  }
 function updateEffects(t){
   let byEmitter=new Map();
   if(t-S.lastParticleScan>=65){S.lastParticleScan=t;for(const p of Object.values(G.fx?.particles||{})){if(!p||typeof p!=="object"||!p._emitter)continue;let a=byEmitter.get(p._emitter);if(!a)byEmitter.set(p._emitter,a=[]);a.push(p);}}
   for(let i=S.emitters.length-1;i>=0;i--){const x=S.emitters[i];for(const p of byEmitter.get(x.e)||[]){if(!x.painted.has(p)){try{p.setColor?.(new C.Color(x.color.red,x.color.green,x.color.blue,1));x.painted.add(p);}catch(_){}}advectEmitterParticle(p,x,t);}if(t>=x.endAt){destroyEmitterRecord(x);S.emitters.splice(i,1);}}
   for(let i=S.sparks.length-1;i>=0;i--){const x=S.sparks[i],age=(t-x.birth)/1000;if(age>=x.life){safe(()=>x.b.destroy());S.sparks.splice(i,1);continue;}const p=advanceSpark(x,t),a=llaFromWorld(p),remain=1-age/x.life;if(a)safe(()=>x.b.setLocation(a));safe(()=>x.b.setOpacity(remain*remain));safe(()=>x.b.setScale(x.size*(.30+remain*.80)));safe(()=>x.b.setCssColor?.(age<.07?"#fff4cf":age<.20?"#ffbf67":"#a95b39"));}
   for(let i=S.flashes.length-1;i>=0;i--){const x=S.flashes[i],age=(t-x.start)/x.life;if(age>=1){safe(()=>x.b.destroy());S.flashes.splice(i,1);continue;}safe(()=>x.b.setOpacity((1-age)*.82));safe(()=>x.b.setScale(x.base*(.72+age*.95)));}
   for(let i=S.flames.length-1;i>=0;i--){const x=S.flames[i],age=(t-x.birth)/1000,life=age/x.life;if(life>=1){safe(()=>x.b.destroy());S.flames.splice(i,1);continue;}
    let remain=clamp((t-x.lastUpdate)/1000,0,.16);x.lastUpdate=t;
    while(remain>1e-5){const h=Math.min(.025,remain),loc=llaFromWorld(x.position)||x.originLla,air=windAt(loc),rho=airDensityAt(loc[2]),heat=x.thermal*Math.exp(-age/x.thermalTau),relative=sub(x.velocity,air.velocity),beta=.5*rho*x.cd*x.area/Math.max(.001,x.mass),a0=add(mul(air.up,heat-localGravity(loc[2])),mul(relative,-beta*mag(relative))),midV=add(x.velocity,mul(a0,h*.5)),midP=add(x.position,mul(x.velocity,h*.5)),midLla=llaFromWorld(midP)||loc,midAir=windAt(midLla),midRho=airDensityAt(midLla[2]),midRelative=sub(midV,midAir.velocity),midBeta=.5*midRho*x.cd*x.area/Math.max(.001,x.mass),midHeat=x.thermal*Math.exp(-age/x.thermalTau),am=add(mul(midAir.up,midHeat-localGravity(midLla[2])),mul(midRelative,-midBeta*mag(midRelative)));x.position=add(x.position,mul(midV,h));x.velocity=add(x.velocity,mul(am,h));remain-=h;}
    const a=llaFromWorld(x.position),pulse=.82+.18*Math.sin(life*16+x.phase);if(a)safe(()=>x.b.setLocation(a));safe(()=>x.b.setOpacity((1-life)*.70*pulse));safe(()=>x.b.setScale(x.base*(.78+.32*pulse)*(1-life*.38)));
   }
  }
 function clearEffects(){for(const x of S.emitters)destroyEmitterRecord(x);for(const x of S.sparks)safe(()=>x.b.destroy());for(const x of S.flashes)safe(()=>x.b.destroy());for(const x of S.flames)safe(()=>x.b.destroy());S.emitters.length=S.sparks.length=S.flashes.length=S.flames.length=0;}
 function eventId(type,target){const me=safeId(myId()||"local"),m=mp();let t=Number(safe(()=>m?.getServerTime?.())??m?.lastResponse?.serverTime);if(!Number.isFinite(t)||t<=0)t=now();else if(t<1e12)t*=1000;if(type==="peer"){const pair=[me,safeId(target)].sort();return "P"+pair.join("-")+"-"+Math.floor(t/2600);}return "E"+me+"-"+Math.floor(t)+"-"+Math.random().toString(36).slice(2,7);}
 function markSeen(id){if(!id||S.seenEvents.has(id))return false;S.seenEvents.set(id,now());if(S.seenEvents.size>320)for(const [k,t] of S.seenEvents)if(now()-t>180000)S.seenEvents.delete(k);return true;}
 function installMultiplayerHook(){
  try{
   const m=mp();if(!m||typeof m.updateCallback!=="function")return false;
   const original=m.updateCallback;
   const wrapper=function(response,...args){
    try{if(Array.isArray(response?.chatMessages)){for(const item of response.chatMessages){if(!item)continue;if(S.incomingChat.length>=180){S.incomingChat.shift();S.rejectedChat++;}S.incomingChat.push({uid:String(item.uid??""),acid:String(item.acid??""),msg:String(item.msg??item.message??""),retries:0});}}}catch(_){S.rejectedChat++;}
    return original.apply(this,[response,...args]);
   };
   m.updateCallback=wrapper;S.mpUpdateObject=m;S.mpUpdateOriginal=original;S.mpUpdateWrapper=wrapper;return true;
  }catch(_){S.rejectedChat++;return false;}
 }
 function sendChat(text,force=false){
  const m=mp();if(!m?.setChatMessage||m.on!==true||myId()==="local")return false;
  if(typeof text!=="string"||text.length>480){S.chatDrops++;return false;}
  if(S.outbox.length>=CFG.maxChatQueue){if(force)S.outbox.pop();else{S.chatDrops++;return false;}}
  S.outbox.push(text);return true;
 }
 function flushChat(){
  const m=mp();if(!m?.setChatMessage||m.on!==true||myId()==="local"||!S.outbox.length||now()-S.lastSend<CFG.networkSendMs)return;
  // GeoFS sendUpdate clears chatMessage before posting it. Never overwrite a player's message.
  if(typeof m.chatMessage==="string"&&m.chatMessage.length)return;
  const msg=S.outbox.shift();try{m.setChatMessage(msg);S.lastSend=now();}catch(e){S.outbox.unshift(msg);console.warn("[Crash Fusion] multiplayer send failed",e);}
 }
 const encField=s=>{let out="";for(const ch of String(s||"")){const part=encodeURIComponent(ch);if(out.length+part.length>54)break;out+=part;}return out;};
 function broadcastDamage(e){const n=e.normalEcef||[0,0,0],v=e.pointVelocityEcef||[0,0,0];sendChat(["GCFX5","D",e.id,e.sender,e.target,e.lla[0].toFixed(6),e.lla[1].toFixed(6),e.lla[2].toFixed(1),Math.round(e.speed*10),e.type,Number(n[0]||0).toFixed(6),Number(n[1]||0).toFixed(6),Number(n[2]||0).toFixed(6),encField(e.partName),encField(e.partNode),encField(e.partType),Math.round(Number(e.normalImpulse)||0),Math.round((Number(e.tangentSpeed)||0)*10),Math.round((Number(e.energyPerMass)||0)*10),...v.slice(0,3).map(x=>Math.round((Number(x)||0)*10)),Math.round(Number(e.tangentImpulse)||0)].join("|"));}
 function broadcastPartAck(id,owner,part){const x=partIdentity(part?.part,part?.cp);if(!x.node&&!x.name)return;sendChat(["GCFX5","P",id,safeId(owner),encField(x.name),encField(x.node),encField(x.type)].join("|"));}
 function broadcastRepair(owners){const ids=[...new Set((owners||[]).map(safeId).filter(x=>x!=="0"))].slice(0,5);if(ids.length)sendChat(["GCFX5","R",ids.join(","),now()].join("|"),true);}
 function applyPeerImpulse(e){
   const me=safeId(myId()),side=me===e.sender?-1:me===e.target?1:0;if(!side||!finite3(e.normalEcef)||mag(v3(...e.normalEcef))<.5){S.peerImpulseSkips++;return false;}
   const ac=G.aircraft?.instance,rb=ac?.rigidBody,hit=worldFromLla(e.lla);if(!rb||typeof rb.computeJacobian!=="function"||typeof rb.applyImpulse!=="function"){S.peerImpulseSkips++;return false;}
   const nearest=nearestCollisionPoint(ac,hit);if(!nearest){S.peerImpulseSkips++;return false;}
   try{const frame=C.Transforms.eastNorthUpToFixedFrame(worldFromLla(getLla(ac))),inv=C.Matrix4.inverseTransformation(frame,new C.Matrix4()),normal=mul(v3(...e.normalEcef),side),dir=C.Matrix4.multiplyByPointAsVector(inv,normal,new C.Cartesian3()),n=C.Cartesian3.normalize(dir,new C.Cartesian3()),arm=nearest.cp.worldPosition.slice(),closing=clamp(Number(e.speed)||0,0,140),j=Number(rb.computeJacobian(.045,-closing,arm,[n.x,n.y,n.z]));
    if(!Number.isFinite(j)||j<=0){S.peerImpulseSkips++;return false;}const invMass=Number(rb.s_inverseMass),mass=invMass>0&&Number.isFinite(invMass)?1/invMass:clamp(Number(ac?.definition?.mass||ac?.mass||10000),300,120000),impulse=Math.min(j*.5,mass*closing*.55);if(!Number.isFinite(impulse)||impulse<=0){S.peerImpulseSkips++;return false;}rb.applyImpulse([n.x*impulse,n.y*impulse,n.z*impulse],arm);S.peerImpulses++;return true;
   }catch(err){S.peerImpulseSkips++;console.warn("[Crash Fusion] peer impulse skipped",err);return false;}
  }
 function damageThreshold(e){const s=(String(e?.partName||"")+" "+String(e?.partNode||"")+" "+String(e?.partType||"")).toLowerCase();if(/wheel|tyre|tire|landing.?gear|gear|strut|bogey/.test(s))return {key:"gear",speed:16,energy:128};if(/aileron|elevator|rudder|flap|spoiler|control.?surface/.test(s))return {key:"control",speed:22,energy:240};if(/engine|nacelle|turbine|propeller|pylon/.test(s))return {key:"engine",speed:26,energy:330};if(/airfoil/.test(s))return {key:"airfoil",speed:28,energy:360};if(/wing|tail|stabilizer|fin/.test(s))return {key:"wing",speed:30,energy:450};if(/fuselage|body|cockpit|nose|frame/.test(s))return {key:"fuselage",speed:37,energy:680};return {key:"general",speed:25,energy:320};}
 function accumulatePartDamage(owner,e){const name=String(e?.partNode||e?.partName||"").trim();if(!name)return false;const q=damageThreshold(e),speed=clamp(Number(e?.speed)||0,0,260),energy=clamp(Number(e?.energyPerMass)||0,0,12000),increment=.58*Math.pow(speed/q.speed,2)+.42*(energy/q.energy),key=String(owner)+"/"+name.toLowerCase(),old=S.damageScores.get(key);if(old?.broken)return true;const score=clamp((old?.score||0)+increment,0,1.5),broken=score>=1;S.damageScores.set(key,{score,broken,category:q.key,last:now()});if(S.damageScores.size>600){for(const [k,v] of S.damageScores)if(now()-v.last>300000)S.damageScores.delete(k);}return broken;}
 function damageProgress(owner,e){const name=String(e?.partNode||e?.partName||"").trim();if(!name)return 0;return clamp(S.damageScores.get(String(owner)+"/"+name.toLowerCase())?.score||0,0,1);}
 function applyFlightDamage(part,score){
  if(!part||typeof part!=="object"||!finite(score)||score<=0)return false;
  const level=clamp(score,0,1),type=String(part.type||"").toLowerCase();if(type!=="engine"&&type!=="airfoil")return false;
  let row=S.flightDamage.get(part);
  if(!row){row={type,stalls:part.stalls===true,thrust:finite(part.thrust)?part.thrust:null,afterBurnerThrust:finite(part.afterBurnerThrust)?part.afterBurnerThrust:null,liftFactor:finite(part.liftFactor)?part.liftFactor:null,dragFactor:finite(part.dragFactor)?part.dragFactor:null,area:finite(part.area)?part.area:null,span:finite(part.span)?part.span:null,chord:finite(part.chord)?part.chord:null,aspectRatio:finite(part.aspectRatio)?part.aspectRatio:null};S.flightDamage.set(part,row);}
  try{
   let changed=false;
   if(type==="engine"){
    // GeoFS recalculates currentThrust each flight step from these source properties.
    const factor=Math.max(.025,1-.92*Math.pow(level,1.38));
    if(row.thrust!==null){part.thrust=row.thrust*factor;changed=true;}
    if(row.afterBurnerThrust!==null){part.afterBurnerThrust=row.afterBurnerThrust*factor;changed=true;}
   }else{
    // GeoFS selects span -> area -> liftFactor in that order. Change the properties
    // actually consumed by its active branch; never edit an unused coefficient.
    const areaFactor=Math.max(.04,1-.92*Math.pow(level,1.45));
    if(row.span!==null&&row.span>0){
     if(row.area!==null&&row.area>0){part.area=row.area*areaFactor;changed=true;}
     else{part.span=row.span*areaFactor;changed=true;}
     // Lower aspect ratio increases induced drag on the span-based lifting model.
     if(row.aspectRatio!==null&&row.aspectRatio>0){part.aspectRatio=row.aspectRatio*Math.max(.08,1-.72*level);changed=true;}
    }else if(row.area!==null&&row.area>0){part.area=row.area*areaFactor;changed=true;}
    else{
     const lift=Math.max(.04,1-.92*Math.pow(level,1.62)),drag=1+1.35*Math.pow(level,1.28);
     if(row.liftFactor!==null){part.liftFactor=row.liftFactor*lift;changed=true;}
     if(row.dragFactor!==null){part.dragFactor=row.dragFactor*drag;changed=true;}
    }
   }
   if(!changed)S.flightDamage.delete(part);return changed;
  }catch(_){return false;}
 }
 function restoreFlightDamage(){
  for(const [part,row] of S.flightDamage){try{if(row.thrust!==null)part.thrust=row.thrust;if(row.afterBurnerThrust!==null)part.afterBurnerThrust=row.afterBurnerThrust;if(row.liftFactor!==null)part.liftFactor=row.liftFactor;if(row.dragFactor!==null)part.dragFactor=row.dragFactor;if(row.area!==null)part.area=row.area;if(row.span!==null)part.span=row.span;if(row.chord!==null)part.chord=row.chord;if(row.aspectRatio!==null)part.aspectRatio=row.aspectRatio;}catch(_){}}
  S.flightDamage.clear();
 }
 function applyAirframeDragDamage(ac,owner){
  const definition=ac?.definition;if(!definition)return false;
  let severity=0;for(const [key,row] of S.damageScores){if(key.startsWith(String(owner)+"/")&&row.category==="fuselage")severity+=clamp(row.score,0,1);}
  if(severity<=0)return false;
  let record=S.airframeDamage.get(ac);
  if(!record){const property=finite(definition.dragCoefficient)&&definition.dragCoefficient>0?"dragCoefficient":finite(definition.dragFactor)&&definition.dragFactor>0?"dragFactor":null;if(!property)return false;record={definition,property,base:definition[property]};S.airframeDamage.set(ac,record);}
  try{definition[record.property]=record.base*(1+Math.min(.42,.14*severity));return true;}catch(_){return false;}
 }
 function restoreAirframeDamage(){for(const [ac,row] of S.airframeDamage){try{if(row.definition&&finite(row.base))row.definition[row.property]=row.base;}catch(_){}}S.airframeDamage.clear();}
 function applyEvent(e,fromNetwork=false){
   const me=safeId(myId()),senderDamageEvent=fromNetwork&&e.sender!==me?{...e}:null,hit=worldFromLla(e.lla);spawnImpact(e.lla,e.speed,e.type,e);
   for(const id of [e.sender,e.target])if(id&&id!=="0")S.hitOwners.add(id);
   if(e.type==="peer"&&(e.sender===me||e.target===me))applyPeerImpulse(e);
   if(me&&e.sender===me){const ac=G.aircraft?.instance,broken=accumulatePartDamage(me,e),level=damageProgress(me,e),part=e.collisionPart||localPartForEvent(ac,e).part;if(ac&&part)applyFlightDamage(part,level);if(ac)applyAirframeDragDamage(ac,me);if(ac&&broken){const r=hideLocal(ac,e);S.lastEvent=e.type+" / "+e.speed.toFixed(1)+" m/s / "+(r.identity.node||r.identity.name||"part?")+" / damage 100%";}else S.lastEvent=e.type+" / "+e.speed.toFixed(1)+" m/s / damage "+Math.round(level*100)+"%";}
   else if(me&&e.target===me&&e.type==="peer"){const ac=G.aircraft?.instance,near=nearestCollisionPoint(ac,hit);if(near){e.collisionPoint=near.cp;e.collisionPointIndex=near.index;e.collisionPart=near.cp.part||null;const id=partIdentity(near.cp.part,near.cp);e.partName=id.name;e.partNode=id.node;e.partType=id.type;const broken=accumulatePartDamage(me,e),level=damageProgress(me,e);if(near.cp.part)applyFlightDamage(near.cp.part,level);applyAirframeDragDamage(ac,me);if(broken){const r=hideLocal(ac,e);if(r.count)broadcastPartAck(e.id,me,{part:r.part,cp:r.cp});S.lastEvent="peer target / "+(id.node||id.name||"part?")+" / damaged";}else S.lastEvent="peer target / damage "+Math.round(level*100)+"%";}else S.lastEvent="peer target / contact point unavailable";}
   if(senderDamageEvent&&accumulatePartDamage(senderDamageEvent.sender,senderDamageEvent))damageRemote(senderDamageEvent.sender,senderDamageEvent);
   S.hitCount++;S.lastImpact=now();
  }
 function emit(type,lla,speed,target="0",id=null,normalEcef=null,meta={}){
   const at=validLla(lla)?lla.slice():getLla(G.aircraft?.instance);if(!at)return null;const t=now(),extra=meta&&typeof meta==="object"?meta:{},colliderKey=String(extra.colliderId??extra.colliderUrl??"native"),pointKey=String(Number.isInteger(extra.collisionPointIndex)?extra.collisionPointIndex:(extra.partNode||extra.partName||"root")),k=type+":"+target+":"+colliderKey+":"+pointKey;
   if(t-(S.localCooldowns.get(k)||0)<CFG.localCooldown)return null;if(S.localCooldowns.size>700){for(const [oldKey,stamp] of S.localCooldowns){if(t-stamp>120000)S.localCooldowns.delete(oldKey);if(S.localCooldowns.size<=560)break;}}const tangentSpeed=Number(extra.impactTangentialSpeed??extra.tangentSpeed)||0;
   const e={id:id||eventId(type,target),sender:safeId(myId()||"local"),target:safeId(target),lla:at,speed:clamp(Number(speed)||0,0,260),type,normalEcef:finite3(normalEcef||extra.normalEcef)?(normalEcef||extra.normalEcef).slice(0,3):null,normalImpulse:Number(extra.normalImpulse)||0,tangentImpulse:Number(extra.tangentImpulse)||0,tangentSpeed:clamp(tangentSpeed,0,260),impactTangentialSpeed:clamp(tangentSpeed,0,260),energyPerMass:Math.max(0,Number(extra.energyPerMass)||.5*Math.pow(Number(speed)||0,2)),pointVelocityEcef:finite3(extra.pointVelocityEcef)?extra.pointVelocityEcef.slice(0,3):null,partName:String(extra.partName||extra.collisionPart?.name||"").slice(0,80),partNode:String(extra.partNode||extra.collisionPart?.node||"").slice(0,80),partType:String(extra.partType||extra.collisionPart?.type||"").slice(0,40),collisionPointIndex:Number.isInteger(extra.collisionPointIndex)?extra.collisionPointIndex:null,collisionPointLocal:finite3(extra.contactPointLocal)?extra.contactPointLocal.slice(0,3):null,collisionPoint:extra.collisionPoint||null,collisionPart:extra.collisionPart||null,colliderKind:String(extra.colliderKind||""),materialKind:String(extra.materialKind||"")};
   if(type==="peer"){const pair=[e.sender,e.target].sort().join("|");if(t-(S.peerPairEvents.get(pair)||0)<CFG.peerCooldown)return null;S.peerPairEvents.set(pair,t);}if(!markSeen(e.id))return null;S.localCooldowns.set(k,t);applyEvent(e,false);broadcastDamage(e);return e;
  }
 function restoreOwner(owner){const me=safeId(myId());if(owner===me){restoreLocal();restoreFlightDamage();restoreAirframeDamage();}restoreRemoteOwner(owner);for(const key of S.damageScores.keys())if(key.startsWith(String(owner)+"/"))S.damageScores.delete(key);S.lastEvent="修理同期: "+owner;}
 function decodeField(s){try{return decodeURIComponent(String(s||""));}catch(_){return String(s||"");}}
 function parseChat(item){let text=String(item?.msg??item?.message??"");if(!text.startsWith("GCFX5|")){try{const d=decodeURIComponent(text);if(d.startsWith("GCFX5|"))text=d;}catch(_){}}if(!text.startsWith("GCFX5|"))return null;const p=text.split("|");if(p[1]==="R"&&p.length>=4){const owners=[...new Set(p[2].split(",").map(safeId).filter(x=>x!=="0"))].slice(0,5);return owners.length?{kind:"repair",owners}:null;}if(p[1]==="P"&&p.length>=7){const q={id:p[2],owner:safeId(p[3]),partName:decodeField(p[4]),partNode:decodeField(p[5]),partType:decodeField(p[6])};return q.id&&q.owner!=="0"&&(q.partNode||q.partName)?{kind:"part",ack:q}:null;}if(p[1]!=="D"||p.length<19)return null;const pv=p.length>=23?p.slice(19,22).map(x=>Number(x)/10):null;const e={id:p[2],sender:safeId(p[3]),target:safeId(p[4]),lla:[Number(p[5]),Number(p[6]),Number(p[7])],speed:Number(p[8])/10,type:p[9],normalEcef:[Number(p[10]),Number(p[11]),Number(p[12])],partName:decodeField(p[13]),partNode:decodeField(p[14]),partType:decodeField(p[15]),normalImpulse:Number(p[16])||0,tangentSpeed:Number(p[17])/10||0,energyPerMass:Number(p[18])/10||0,pointVelocityEcef:pv&&pv.every(Number.isFinite)?pv:null,tangentImpulse:Number(p[22])||0};if(!e.id||!e.sender||!validLla(e.lla)||!finite(e.speed)||!("peer building ground tree aircraft structure".split(" ").includes(e.type)))return null;if(e.type==="peer"&&(!finite3(e.normalEcef)||mag(v3(...e.normalEcef))<.5))return null;return {kind:"damage",event:e};}
 function authenticatedChatSender(item){
  const uid=safeId(item?.uid),acid=String(item?.acid||""),m=mp();if(!uid||uid==="0"||!acid)return null;
  if(uid===safeId(myId())&&acid===String(G.userRecord?.id||""))return {id:uid,self:true};
  const users=m?.users||{},visible=m?.visibleUsers||{};
  let u=users instanceof Map?users.get(uid):users?.[uid];if(!u)u=visible instanceof Map?visible.get(uid):visible?.[uid];
  if(!u||String(u.acid||"")!==acid||safeId(u.id||uid)!==uid)return null;
  return {id:uid,self:false};
 }
 function receiveChat(){
  if(!S.incomingChat.length)return;
  const batch=S.incomingChat.splice(0,48);
  for(const item of batch){
   const raw=String(item.msg||""),key=item.uid+"/"+item.acid+"/"+raw;if(S.seenMessages.has(key))continue;
   const q=parseChat(item);if(!q)continue;
   const auth=authenticatedChatSender(item);
   if(!auth){if((item.retries||0)<12&&S.incomingChat.length<180){item.retries=(item.retries||0)+1;S.incomingChat.push(item);}else S.rejectedChat++;continue;}
   S.seenMessages.add(key);S.authChat++;
   if(q.kind==="repair"){
    if(!q.owners.includes(auth.id)) {S.rejectedChat++;continue;}
    for(const owner of q.owners)restoreOwner(owner);for(const owner of q.owners)S.hitOwners.delete(owner);continue;
   }
   if(q.kind==="part"){
    const a=q.ack;if(a.owner!==auth.id){S.rejectedChat++;continue;}if(a.owner!==safeId(myId()))damageRemote(a.owner,a);continue;
   }
   const e=q.event;if(e.sender!==auth.id){S.rejectedChat++;continue;}if(auth.self||e.sender===safeId(myId()))continue;
   if(e.type==="peer"){const pair=[e.sender,e.target].sort().join("|");if(now()-(S.peerPairEvents.get(pair)||0)<CFG.peerCooldown)continue;S.peerPairEvents.set(pair,now());}
   if(!markSeen(e.id))continue;applyEvent(e,true);
  }
  if(S.seenMessages.size>900)S.seenMessages=new Set([...S.seenMessages].slice(-500));
 }
 function peerCoord(u){const c=u?.currentInterpolatedCoord||safe(()=>u?.getCoordinates?.())||u?.lastUpdate?.co||u?.referencePoint?.lla;if(validLla(c))return c.slice();if(c&&finite(c.lat)&&finite(c.lon))return [c.lat,c.lon,Number(c.alt)||0];return null;}
 function aircraftRadius(ac){let r=0;for(const p of ac?.collisionPoints||[]){const a=p?.worldPosition;if(finite3(a))r=Math.max(r,Math.hypot(a[0],a[1],a[2]));}return r?clamp(r*.78,5,70):18;}
 function remoteRadius(u){for(const m of userModels(u)){const r=Number(m?.boundingSphere?.radius??m?._boundingSphere?.radius);if(finite(r)&&r>3)return clamp(r*.72,5,70);}return 18;}
 function localCollisionSamples(ac,pos){const list=ac?.collisionPoints||[],out=[];if(!list.length)return out;try{const frame=C.Transforms.eastNorthUpToFixedFrame(pos);for(let i=0;i<list.length;i++){const cp=list[i],p=cp?.worldPosition;if(!finite3(p)||cp.wrongAltitude)continue;const world=C.Matrix4.multiplyByPoint(frame,v3(p[0],p[1],p[2]),new C.Cartesian3()),radius=clamp(Number(cp.radius)||Number(P.settings?.pointRadius)||.65,.2,8);out.push({index:i,cp,world,radius});}}catch(_){}return out;}
 function nearestOriginSegment(a,b){const d=sub(b,a),l2=C.Cartesian3.dot(d,d),t=l2>1e-8?clamp(-C.Cartesian3.dot(a,d)/l2,0,1):0,q=add(a,mul(d,t));return {t,distance:mag(q)};}
 function updatePeers(ac,pos,t){const m=mp(),me=safeId(myId()),users=m?.visibleUsers||m?.users;if(t-S.lastPeerScan<120)return;S.lastPeerScan=t;if(!m?.on||!me||!users)return;const samples=localCollisionSamples(ac,pos);if(!samples.length)return;const localR=aircraftRadius(ac);for(const [rawId,u] of userEntries(users)){const id=safeId(rawId);if(!u||id===me||u.isTraffic===true)continue;const lla=peerCoord(u);if(!lla)continue;const other=worldFromLla(lla),relative=sub(other,pos),d=mag(relative),old=S.peerHistory.get(id),remoteR=remoteRadius(u);if(d>CFG.peerRange){if(d>CFG.peerRange*1.7)S.peerHistory.delete(id);else S.peerHistory.set(id,{other,samples,time:t,distance:d});continue;}if(old){const dt=(t-old.time)/1000;if(dt>.06&&dt<1.8&&d<localR+remoteR+20){const previous=new Map((old.samples||[]).map(x=>[x.index,x]));let best=null;for(const cur of samples){const was=previous.get(cur.index);if(!was)continue;const r0=sub(old.other,was.world),r1=sub(other,cur.world),delta=sub(r1,r0),relSpeed=mul(delta,1/dt),closest=nearestOriginSegment(r0,r1),d0=mag(r0),d1=mag(r1),closing=Math.max(d0>.2?-C.Cartesian3.dot(r0,relSpeed)/d0:0,d1>.2?-C.Cartesian3.dot(r1,relSpeed)/d1:0),limit=remoteR+cur.radius,approaching=C.Cartesian3.dot(r0,delta)<0;if(closest.distance>limit||closing<CFG.peerClosingSpeed||!approaching)continue;const relAt=C.Cartesian3.lerp(r0,r1,closest.t,new C.Cartesian3()),len=mag(relAt),n=len>.02?mul(relAt,1/len):mul(relSpeed,-1/Math.max(.01,mag(relSpeed))),pAt=C.Cartesian3.lerp(was.world,cur.world,closest.t,new C.Cartesian3()),qAt=C.Cartesian3.lerp(old.other,other,closest.t,new C.Cartesian3()),surfaceA=add(pAt,mul(n,cur.radius)),surfaceB=sub(qAt,mul(n,remoteR)),hitWorld=mul(add(surfaceA,surfaceB),.5),score=closing*2+(limit-closest.distance)*.01;if(!best||score>best.score)best={score,closing,normal:n,hitWorld,relativeVelocity:relSpeed,cp:cur.cp,index:cur.index};}if(best&&t-(S.peerCooldowns.get(id)||0)>CFG.peerCooldown){const n=best.normal,vel=best.relativeVelocity,tangent=mag(sub(vel,mul(n,C.Cartesian3.dot(vel,n)))),hit=llaFromWorld(best.hitWorld)||getLla(ac),cp=best.cp,part=cp?.part,meta={normalEcef:[n.x,n.y,n.z],energyPerMass:.5*best.closing*best.closing,collisionPoint:cp,collisionPointIndex:best.index,collisionPart:part||null,partName:part?.name||cp?.name||cp?.id||"",partNode:part?.node||part?.name||"",partType:part?.type||part?.contactType||"airframe",pointVelocityEcef:[vel.x,vel.y,vel.z],tangentSpeed:tangent,contactPointLocal:cp?.worldPosition||null,sender:safeId(myId()),colliderKind:"aircraft"};const e=emit("peer",hit,best.closing,id,eventId("peer",id),meta.normalEcef,meta);if(e)S.peerCooldowns.set(id,t);}}S.peerHistory.set(id,{other,samples,time:t,distance:d});}}}
 function onPhysicsContact(e){
   if(S.dead||!e||!finite(e.time))return;S.contacts++;const key=String(e.colliderId??e.colliderUrl??e.collider??"mesh")+"/"+String(e.collisionPointIndex??"x"),t=Number(e.time)||now();
   let rec=S.contactActive.get(key);if(!rec||t-rec.seen>850)rec={seen:t,emitted:false,emittedAt:0};rec.seen=t;S.contactActive.set(key,rec);if(S.contactActive.size>520)for(const [k,v] of S.contactActive)if(t-v.seen>5000)S.contactActive.delete(k);if(rec.emitted)return;
   const normalSpeed=Math.max(0,-Number(e.pointVelocityNormal||0)),tangent=Math.max(0,Number(e.impactTangentialSpeed)||0),impulse=Math.max(0,Number(e.normalImpulse)||0),specific=clamp(.5*(normalSpeed*normalSpeed+tangent*tangent),0,12000);
   if(e.motion!=="approaching"||normalSpeed<(e.surface==="support"?5.8:3.4)||specific<(e.surface==="support"?17:7))return;
   const p=e.contactPointEcef;if(!finite3(p))return;const hit=llaFromWorld(v3(p[0],p[1],p[2]));if(!hit)return;
   const kind=String(e.colliderKind||"").toLowerCase(),type=kind.includes("tree")?"tree":kind.includes("building")?"building":e.surface==="support"?"ground":"structure",identity=partIdentity(e.collisionPart,e.collisionPoint),meta={...e,energyPerMass:specific,impactTangentialSpeed:tangent,tangentSpeed:tangent,normalImpulse:impulse,partName:e.partName||identity.name,partNode:e.partNode||identity.node,partType:e.partType||identity.type,colliderKind:e.colliderKind};
   S.recentContact={time:t,event:{...meta,lla:hit.slice(),speed:normalSpeed,type}};
   rec.emitted=true;rec.emittedAt=t;const event=emit(type,hit,normalSpeed,"0",eventId(type,"0"),e.normalEcef,meta);if(event)S.lastEvent=type+" / "+normalSpeed.toFixed(1)+" m/s / "+(meta.partNode||meta.partName||"part?")+" / "+Math.round(specific)+" J/kg";
  }
 function groundState(ac,lla,velocity,t){const g=G.animation?.values||{},ground=!!(ac?.groundContact||g.groundContact);if(!S.sample)return;const dt=(t-S.sample.time)/1000;if(dt<.025||dt>1.2)return;const vertical=(lla[2]-S.sample.lla[2])/dt,sink=Math.max(0,-vertical,-(Number(g.climbrate)||0)*.00508);if(ground&&!S.sample.ground&&t-S.lastNativeGround>3200&&sink>=CFG.groundSink){let best=null;for(let i=0;i<(ac.collisionPoints||[]).length;i++){const cp=ac.collisionPoints[i],part=cp?.part,name=String(part?.name||part?.node||cp?.name||"");if(!part||!/(wheel|gear|strut|bogey|tyre|tire|landing)/i.test(name+" "+String(part.type||"")+" "+String(part.contactType||"")))continue;const z=Number(cp?.worldPosition?.[2]);if(Number.isFinite(z)&&(!best||z<best.z))best={cp,part,index:i,z};}let impactLla=lla,normalEcef=null;if(best&&finite3(best.cp?.worldPosition)){try{const origin=worldFromLla(lla),frame=C.Transforms.eastNorthUpToFixedFrame(origin),hit=C.Matrix4.multiplyByPoint(frame,v3(...best.cp.worldPosition),new C.Cartesian3());impactLla=llaFromWorld(hit)||lla;const up=C.Cartesian3.normalize(origin,new C.Cartesian3());normalEcef=[up.x,up.y,up.z];}catch(_){}}const meta={energyPerMass:.5*sink*sink,normalEcef,partType:"landing-gear",partName:best?.part?.name||best?.cp?.name||"",partNode:best?.part?.node||best?.part?.name||"",collisionPointIndex:best?.index??null,collisionPoint:best?.cp||null,collisionPart:best?.part||null,contactPointLocal:best?.cp?.worldPosition||null,sender:safeId(myId())};const e=emit("ground",impactLla,sink,"0",null,normalEcef,meta);if(e)S.lastNativeGround=t;}}
 function crashed(ac){return !!(ac?.crashed||G.crashed||G.animation?.values?.crashed||ac?.animationValue?.crashed);}
 function impactFromCrash(ac,lla,speed){
  const t=now();if(t-S.lastNativeCrashAt<2200||t-S.lastImpact<1400)return;
  let at=validLla(lla)?lla.slice():getLla(ac),part=null,cp=null,index=null,pointVelocity=null,meta={};
  const recent=S.recentContact;
  if(recent&&t-recent.time<1800&&validLla(recent.event.lla)){
   const e=recent.event;at=e.lla.slice();part=e.collisionPart||null;cp=e.collisionPoint||null;index=e.collisionPointIndex??null;pointVelocity=finite3(e.pointVelocityEcef)?e.pointVelocityEcef:null;meta={...e};
  }else{
   let best=null;for(let i=0;i<(ac?.collisionPoints||[]).length;i++){
    const q=ac.collisionPoints[i],z=Number(q?.worldPosition?.[2]);if(q?.part&&finite(z)&&(!best||z<best.z))best={cp:q,index:i,z};
   }
   if(best){cp=best.cp;index=best.index;part=cp.part;
    try{const origin=worldFromLla(getLla(ac)||at),frame=C.Transforms.eastNorthUpToFixedFrame(origin),world=C.Matrix4.multiplyByPoint(frame,v3(...cp.worldPosition),new C.Cartesian3());at=llaFromWorld(world)||at;
     const rb=ac?.rigidBody,local=finite3(cp.worldPosition)?cp.worldPosition:[0,0,0],vel=typeof rb?.getVelocityInLocalPoint==="function"?rb.getVelocityInLocalPoint(local):rb?.getLinearVelocity?.();
     if(finite3(vel)){const ev=C.Matrix4.multiplyByPointAsVector(frame,v3(...vel),new C.Cartesian3());pointVelocity=[ev.x,ev.y,ev.z];}
    }catch(_){}
   }
  }
  if(!validLla(at))return;
  let v=Number(speed),impactNormal=finite3(meta.normalEcef)?v3(...meta.normalEcef):null,tangentSpeed=Number(meta.impactTangentialSpeed??meta.tangentSpeed)||0,energy=Number(meta.energyPerMass)||0;
  if(!impactNormal&&pointVelocity){try{const origin=worldFromLla(at),up=C.Cartesian3.normalize(origin,new C.Cartesian3());impactNormal=[up.x,up.y,up.z];impactNormal=v3(...impactNormal);}catch(_){}}
  if(pointVelocity&&impactNormal){const vv=v3(...pointVelocity),vn=C.Cartesian3.dot(vv,impactNormal);v=Math.max(0,-vn);tangentSpeed=Math.sqrt(Math.max(0,C.Cartesian3.dot(vv,vv)-vn*vn));energy=.5*(v*v+tangentSpeed*tangentSpeed);}
  else if(!finite(v)||v<=0){v=pointVelocity?Math.hypot(...pointVelocity):0;}
  if((!finite(v)||v<=0)&&S.sample)v=mag(S.sample.velocity||v3(0,0,0));
  v=clamp(finite(v)?v:0,0,260);
  const id=partIdentity(part,cp),specific=.5*v*v;
  S.lastNativeCrashAt=t;S.nativeCrashEvents++;
  emit("aircraft",at,v,"0",null,impactNormal?[impactNormal.x,impactNormal.y,impactNormal.z]:(finite3(meta.normalEcef)?meta.normalEcef:null),{...meta,impactTangentialSpeed:tangentSpeed,tangentSpeed,energyPerMass:energy||specific,pointVelocityEcef:pointVelocity,partType:id.type||"airframe",partName:id.name,partNode:id.node,collisionPoint:cp,collisionPart:part,collisionPointIndex:index,contactPointLocal:cp?.worldPosition||null,sender:safeId(myId())});
 }
 function installNativeCrashHook(){
  try{
   const u=W.ui||G.ui;if(!u||typeof u.showCrashNotification!=="function")return false;
   const original=u.showCrashNotification;
   const wrapper=function(...args){let result;try{result=original.apply(this,args);}finally{if(!S.dead){const ac=G.aircraft?.instance,at=getLla(ac);if(at)impactFromCrash(ac,at,0);}}
    return result;
   };
   u.showCrashNotification=wrapper;S.crashUiObject=u;S.crashUiOriginal=original;S.crashUiWrapper=wrapper;return true;
  }catch(_){return false;}
 }
 function cleanRemote(){const users=mp()?.visibleUsers||mp()?.users;for(const [node,x] of S.hiddenRemote){const u=users instanceof Map?users.get(x.owner):users?.[x.owner];if(!userModels(u).includes(x.model)){safe(()=>node.show=x.old);S.hiddenRemote.delete(node);}}const t=now();for(const [key,x] of S.remotePending){if(t>=x.expires){S.remotePending.delete(key);continue;}if(t>=x.nextAt){if(damageRemote(x.owner,x.event,true))S.remotePending.delete(key);else x.nextAt=t+500;}}}
 const panel=document.createElement("div");panel.style.cssText="position:fixed;right:10px;bottom:76px;z-index:2147483646;width:226px;padding:10px;border:1px solid #64748b;border-radius:10px;background:rgba(8,13,23,.94);color:#f8fafc;font:12px/1.45 Arial,sans-serif;box-shadow:0 4px 18px #0009";
 const title=document.createElement("div");title.textContent="GEOFS CRASH FUSION 3.2.4";title.style.cssText="font-weight:700;letter-spacing:.4px;margin-bottom:7px";
 const status=document.createElement("div");status.style.cssText="min-height:68px;margin-bottom:8px;color:#cbd5e1;white-space:pre-line";
 const row=document.createElement("div");row.style.cssText="display:flex;gap:5px";
 function button(label,bg){const b=document.createElement("button");b.textContent=label;b.style.cssText="flex:1;border:0;border-radius:5px;padding:7px 4px;background:"+bg+";color:white;font-size:11px;font-weight:700";return b;}
 const toggle=button("FX ON","#166534"),repair=button("REPAIR","#334155"),test=button("TEST","#1d4ed8");row.append(toggle,repair,test);panel.append(title,status,row);document.body.appendChild(panel);
 function updateUI(t){if(t-S.lastUi<800)return;S.lastUi=t;const m=mp(),connected=!!(m?.on&&myId()),st=S.stats||{};status.textContent=(S.fxEnabled?"FX: ON":"FX: OFF")+"\nMP: "+(connected?"connected":"offline")+"\nGLB: "+(st.colliderCount??"-")+" / triangles: "+(st.triangleCount??"-")+"\nparts: "+S.hiddenLocal.size+" / remote: "+S.hiddenRemote.size+" / aero: "+S.flightDamage.size+"\ncontact: "+S.contacts+" / FX: "+S.emitters.length+"\nchat queue: "+S.outbox.length+" / hide miss: "+S.partHideMisses+"\n"+S.lastEvent;toggle.textContent=S.fxEnabled?"FX ON":"FX OFF";toggle.style.background=S.fxEnabled?"#166534":"#7f1d1d";}
 function recordRuntimeError(where,error){S.runtimeErrors++;S.lastError=where+": "+String(error?.message||error||"unknown");const t=now();if(t-S.lastErrorAt>5000){S.lastErrorAt=t;console.warn("[GeoFS Crash Fusion] guarded runtime issue",S.lastError);}}
 function tick(){if(S.dead)return;const t=now();try{const acAtStart=G.aircraft?.instance;if(acAtStart&&acAtStart!==S.aircraft){contactQueueDrops+=contactQueue.length;contactQueue.length=0;restoreLocal();restoreFlightDamage();restoreAirframeDamage();S.aircraft=acAtStart;S.sample=null;S.lastCrash=crashed(acAtStart);S.peerHistory.clear();}try{updateEffects(t);}catch(err){recordRuntimeError("effects",err);}while(contactQueue.length){const e=contactQueue.shift();try{onPhysicsContact(e);}catch(err){recordRuntimeError("contact",err);}}if(t-S.lastChatPoll>=160){try{receiveChat();}catch(err){recordRuntimeError("chat receive",err);}S.lastChatPoll=t;}try{flushChat();}catch(err){recordRuntimeError("chat send",err);}try{cleanRemote();}catch(err){recordRuntimeError("remote cleanup",err);}const ac=G.aircraft?.instance;if(ac){const lla=getLla(ac);if(lla){const pos=worldFromLla(lla),vel=S.sample?mul(sub(pos,S.sample.pos),1/Math.max(.015,(t-S.sample.time)/1000)):v3(0,0,0);groundState(ac,lla,vel,t);const cr=crashed(ac);if(cr&&!S.lastCrash)impactFromCrash(ac,lla,mag(vel));S.lastCrash=cr;updatePeers(ac,pos,t);S.sample={pos:v3(pos.x,pos.y,pos.z),lla:lla.slice(),time:t,velocity:v3(vel.x,vel.y,vel.z),ground:!!(ac.groundContact||G.animation?.values?.groundContact)};}}if(t-S.lastStats>1300){S.stats=safe(()=>P.stats())||{};S.lastStats=t;}try{updateUI(t);}catch(err){recordRuntimeError("UI",err);}}catch(err){recordRuntimeError("frame",err);}}
 function bind(){const scene=G.api?.viewer?.scene;if(typeof G.api.addFrameCallback==="function"&&typeof G.api.removeFrameCallback==="function"){const id=G.api.addFrameCallback(tick);S.frameRemove=()=>safe(()=>G.api.removeFrameCallback(id));}else if(scene?.preUpdate?.addEventListener){scene.preUpdate.addEventListener(tick);S.frameRemove=()=>safe(()=>scene.preUpdate.removeEventListener(tick));}else if(typeof W.requestAnimationFrame==="function"){const loop=()=>{if(S.dead)return;tick();S.raf=W.requestAnimationFrame(loop);};S.raf=W.requestAnimationFrame(loop);}else throw Error("フレーム更新APIがありません。");}
 function repairAll(){const owners=new Set(S.hitOwners);const self=safeId(myId());if(self!=="0"&&(S.hiddenLocal.size||!owners.size))owners.add(self);for(const x of S.hiddenRemote.values())if(x.owner&&x.owner!=="0")owners.add(x.owner);const list=[...owners].slice(0,4);restoreAll();for(const owner of list)restoreOwner(owner);S.hitOwners.clear();S.lastEvent="損傷した参加機を修理";broadcastRepair(list);return true;}
 function testFX(){const lla=getLla(G.aircraft?.instance);if(!lla)return false;spawnImpact(lla,24,"building",{test:true,energyPerMass:288,tangentSpeed:0});S.lastEvent="TEST / visual only";return true;}
 function destroy(){if(S.dead)return;S.dead=true;if(S.frameRemove)safe(S.frameRemove);if(S.raf!==null)safe(()=>W.cancelAnimationFrame(S.raf));restoreAll();clearEffects();safe(()=>S.flameCollection&&G.api.viewer.scene.primitives.remove(S.flameCollection));S.flameCollection=null;safe(()=>panel.remove());if(S.mpUpdateObject?.updateCallback===S.mpUpdateWrapper)S.mpUpdateObject.updateCallback=S.mpUpdateOriginal;if(S.crashUiObject?.showCrashNotification===S.crashUiWrapper)S.crashUiObject.showCrashNotification=S.crashUiOriginal;if(W.__GeoFSGLBContactTap===tap){if(previousTap===undefined)delete W.__GeoFSGLBContactTap;else W.__GeoFSGLBContactTap=previousTap;}safe(()=>P.destroy());if(W.GeoFSCrashFX===W.GeoFSCrashFusion)delete W.GeoFSCrashFX;if(W.GeoFSCrashFusion?.destroy===destroy)delete W.GeoFSCrashFusion;console.info("[GeoFS Crash Fusion] removed");}
 toggle.addEventListener("click",()=>{S.fxEnabled=!S.fxEnabled;S.lastEvent=S.fxEnabled?"FX再開":"FX停止 (物理は継続)";updateUI(now());});
 repair.addEventListener("click",()=>{repairAll();updateUI(now());});
 test.addEventListener("click",()=>{testFX();updateUI(now());});
 installMultiplayerHook();installNativeCrashHook();
 try{bind();}catch(e){if(S.mpUpdateObject?.updateCallback===S.mpUpdateWrapper)S.mpUpdateObject.updateCallback=S.mpUpdateOriginal;if(S.crashUiObject?.showCrashNotification===S.crashUiWrapper)S.crashUiObject.showCrashNotification=S.crashUiOriginal;panel.remove();P.destroy();throw e;}
 W.GeoFSCrashFusion={version:VERSION,physicsVersion:P.version,physics:P,destroy,repair:repairAll,test:testFX,selfTest:async()=>await P.selfTest(),toggle:()=>{S.fxEnabled=!S.fxEnabled;},diagnostics:()=>({version:VERSION,runtimeErrors:S.runtimeErrors,lastError:S.lastError,disabledCollisionPoints:S.disabledCollisionPoints.size,geoFSVersion:G.version,cesiumVersion:C.VERSION||"unknown",physicsVersion:P.version,enabled:S.fxEnabled,physics:P.stats(),contacts:S.contacts,contactQueueDrops,peerImpulses:S.peerImpulses,peerImpulseSkips:S.peerImpulseSkips,hiddenLocal:S.hiddenLocal.size,hiddenRemote:S.hiddenRemote.size,damageStates:S.damageScores.size,flightDamagedParts:S.flightDamage.size,airframeDragDamage:S.airframeDamage.size,flameCollection:!!S.flameCollection,emitters:S.emitters.length,hitCount:S.hitCount,partHideMisses:S.partHideMisses,remotePending:S.remotePending.size,chatQueue:S.outbox.length,incomingChat:S.incomingChat.length,chatDrops:S.chatDrops,authChat:S.authChat,rejectedChat:S.rejectedChat,nativeCrashHook:!!S.crashUiWrapper,nativeCrashEvents:S.nativeCrashEvents,contactQueueDrops,windSamples:S.windSamples,windFallbacks:S.windFallbacks,windComputeCalls:S.windComputeCalls,windCacheHits:S.windCacheHits,windTerrainQueries:S.windTerrainQueries,windTerrainFallbacks:S.windTerrainFallbacks,particleAdvected:S.particleAdvected,smokeAnchor:"absolute LLA (verified against supplied geofs.zip Object3D.getPointLla)",windModel:"supplied geofs.zip wind floor selection + local 100 m upwind terrain gradient + dynamic gust speed",sparkModel:"ISA density; quadratic drag; midpoint integration",lastEvent:S.lastEvent,multiplayer:!!(mp()?.on&&myId()!=="local"),peerImpulseModel:"equal-effective-mass approximation; local rigid-body contact Jacobian"})};
 W.GeoFSCrashFX=W.GeoFSCrashFusion;
 for(const e of contactQueue.splice(0))onPhysicsContact(e);
 console.info("[GeoFS Crash Fusion] started",W.GeoFSCrashFusion.diagnostics());
}
})().catch(e=>{console.error("[GeoFS Crash Physics Fusion]",e);alert("GeoFS Crash Fusion: "+(e?.message||e));});
