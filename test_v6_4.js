const fs=require('fs'),vm=require('vm');
const dir=__dirname;
const cfg=JSON.parse(fs.readFileSync(dir+'/jetjet_addparts.json','utf8'));
const source=fs.readFileSync(dir+'/jetjet_addparts.js','utf8');
function obj(){return {children:[],addChild(x){const p=x.parent||x._parent;if(p){for(const key of ['children','_children'])if(Array.isArray(p[key])){const i=p[key].indexOf(x);if(i>=0)p[key].splice(i,1);}}this.children.push(x);x.parent=this;x._parent=this;},removeChild(x){const i=this.children.indexOf(x);if(i>=0)this.children.splice(i,1);x.parent=null;x._parent=null;}}}
function makeAircraft(id,recordId,mode='replace'){
 const root={name:'root',object3d:obj()};
 const original={name:'OriginalWing',object3d:obj()};
 const oldDefRoot={name:'root',type:'root'};const oldDefWing={name:'OriginalWing',type:'frame'};oldDefWing.runtimeBackref=oldDefRoot;oldDefRoot.runtimeBackref=oldDefWing;
 const ac={id,aircraftRecord:{id:recordId,name:'Mock base 5073'},fullPath:'mock/',definition:{id:recordId,parts:[oldDefRoot,oldDefWing]},parts:{root,OriginalWing:original},models:[],addParts(list,base,scale){
   this.addPartsCalls=(this.addPartsCalls||0)+1;this.lastBase=base;this.lastScale=scale;
   if(mode==='noop')return;
   let map=this.parts;
   if(mode==='replace'||mode==='partialthrow')map={};
   else for(const k of Object.keys(map))delete map[k];
   for(const p of list){const q={...p,object3d:obj()};if(p.model)q['3dmodel']={_model:{destroy(){this.dead=true;}}};map[p.name]=q;}
   for(const p of list){if(p.name!=='root')map[p.parent||'root'].object3d.addChild(map[p.name].object3d);}
   if(list.some(p=>p.model))this.models.push(list.find(p=>p.model)['3dmodel']);
   this.parts=map;
   if(mode==='partialthrow')throw Error('mock partial failure');
 }};
 return ac;
}
async function run(mode='replace',id='6012',recordId='5073'){
 const ac=makeAircraft(id,recordId,mode);const G={aircraft:{instance:ac},api:{}};
 const context={window:{geofs:G},fetch:async()=>({ok:true,json:async()=>cfg}),console,setTimeout,clearTimeout,Date,Promise,Map,Set,Object,Array,JSON,Error,Number,String,RegExp};
 const testSource=source.replace('const WAIT_FOR_BASE_MS = 30000;','const WAIT_FOR_BASE_MS = 60;');
 vm.runInNewContext(testSource,context);
 for(let i=0;i<300;i++){const s=context.window.JETJET_ADDPARTS?.status();if(s?.active||s?.error)break;await new Promise(r=>setTimeout(r,2));}
 const s=context.window.JETJET_ADDPARTS.status();
 return {ac,s,api:context.window.JETJET_ADDPARTS};
}
(async()=>{
 for(const mode of ['replace','mutate']){
  const {ac,s,api}=await run(mode);
  if(!s.active)throw Error(mode+' map failed: '+JSON.stringify(s));
  if(s.partsMapMode!==(mode==='replace'?'replaced-map':'mutated-in-place-or-reused'))throw Error('wrong map mode '+s.partsMapMode);
  if(!ac.parts.OriginalWing||!ac.parts.root||!ac.parts[s.namespace+'JetJet_ModelRoot'])throw Error('base or JetJet parts lost '+mode);
  if(ac.definition.parts[0].runtimeBackref!==ac.definition.parts[1])throw Error('original cyclic definition refs were not preserved '+mode);
  if(ac.addPartsCalls!==1)throw Error('addParts call count '+mode);
  if(ac.models.length!==1)throw Error('model registry mismatch '+mode);
  if(ac.parts.root.object3d.children.length!==1)throw Error('mount attachment count '+mode);
  const mount=ac.parts[s.namespace+'JetJet_MountRoot'].object3d;
  if(mount.parent!==ac.parts.root.object3d)throw Error('mount has wrong parent '+mode);
  await api.start();if(ac.addPartsCalls!==1)throw Error('repeat execution not idempotent '+mode);
  console.log('PASS',mode,s.partCount,s.animationChannelCount,s.modelRotation);
 }
 for(const mode of ['noop','partialthrow']){
  const {ac,s}=await run(mode);
  if(s.active)throw Error(mode+' failure unexpectedly marked active');
  if(!ac.parts.OriginalWing||!ac.parts.root||Object.keys(ac.parts).some(k=>k.startsWith('JJ64_')))throw Error(mode+' rollback did not restore original parts');
  if(ac.models.length!==0)throw Error(mode+' rollback did not restore model registry');
  if(ac.definition.parts.length!==2)throw Error(mode+' rollback did not restore definition parts');
  console.log('PASS rollback',mode);
 }
 const {ac,s}=await run('replace','6012','6012');
 if(s.active||ac.addPartsCalls)throw Error('wrong aircraft accepted');
 console.log('PASS wrong aircraft rejected without addParts');
})();
