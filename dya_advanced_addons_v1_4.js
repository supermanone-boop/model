(() => {
'use strict';
if (window.__DYA_ADVANCED__?.destroy) window.__DYA_ADVANCED__.destroy();
const KEY='dya_advanced_v1';
const DEFAULT_ORDER=['768395421','549387621','548379621','568397421','956873421','985347261','945237681','564397821','435879621','647395821','754398621','879324561'];
const PITCHES=['直球','スライダー','カーブ','フォーク','スクリュー','シュート'];
const TEAM_LABELS=['エレファンツ','ファルコンズ','モンキーズ','ドッグス','シャークス','リザーズ','タートルズ','クロウズ','アリゲーターズ','ラビッツ','レパーズ','ライノス'];
const BAT_LABELS=['打力','打撃範囲','カット能力','走力','守備能力1','守備能力2','守備能力3','守備能力4','守備能力5','守備能力6','守備能力7','守備能力8','守備能力9'];
const PIT_LABELS=['球速','コントロール','スタミナ','スライダー','カーブ','フォーク','スクリュー','シュート'];
const clamp=(v,min,max,def)=>{const n=Number(v);return Number.isFinite(n)?Math.max(min,Math.min(max,n)):def};
const clone=x=>JSON.parse(JSON.stringify(x));
const get=(k,def)=>{try{const v=localStorage.getItem(k);return v?JSON.parse(v):def}catch(_){return def}};
const state=get(KEY,{teams:{},training:{enabled:false,target:'cpu',level:100,cpuLevel:2},curve:{enabled:false,factors:[1,8,10,10,8,8]}});
state.teams=state.teams||{};
state.training=Object.assign({enabled:false,target:'cpu',level:100,cpuLevel:2},state.training||{});
state.training.level=clamp(state.training.level,1,100,100);
state.curve=Object.assign({enabled:false,factors:[1,8,10,10,8,8]},state.curve||{});
state.curve.factors=Array.from({length:6},(_,i)=>clamp(state.curve.factors?.[i]??1,1,100,1));
const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(state))}catch(e){console.warn('[DYA Advanced] 保存失敗',e)}};
const game=()=>typeof window.team_data==='function'&&typeof window.team_data_set==='function'&&typeof window.team_line_up==='function';
const offline=()=>Number(window.is_online)===0;
const inMatch=()=>Number(window.run_mode)===10;
const alphabet='0123456789ABCDEFGHIJK';
const rowName=r=>String(r||'').split('#')[0]||'選手';
const normRow=r=>{let s=String(r||'');if(!s.includes('#'))return s;let p=s.split('#');while(p.length<5)p.push('');p[4]='2';return p.join('#')};
const profileFor=i=>state.teams[String(i)]||null;
const encodeStat=v=>{const n=clamp(Math.round(Number(v)),1,10,1);return n===10?'0':String(n)};
const decodeStat=c=>c==='0'?10:clamp(parseInt(c,10)||1,1,9,1);
const parseRowStats=row=>{const p=normRow(row).split('#');return {bat:Array.from({length:13},(_,i)=>decodeStat(String(p[1]||'11111111111111')[i]||'1')),pit:Array.from({length:8},(_,i)=>decodeStat(String(p[2]||'111111111')[i]||'1'))}};
function ensureProfile(p){
 if(!p||!Array.isArray(p.rows))return p;
 if(!Array.isArray(p.stats100)||p.stats100.length!==21)p.stats100=p.rows.slice(0,21).map(parseRowStats);
 p.stats100=p.stats100.slice(0,21).map((st,i)=>{const base=parseRowStats(p.rows[i]);return {bat:Array.from({length:13},(_,j)=>clamp(st?.bat?.[j]??base.bat[j],1,100,base.bat[j])),pit:Array.from({length:8},(_,j)=>clamp(st?.pit?.[j]??base.pit[j],1,100,base.pit[j]))}});
 return p;
}
Object.values(state.teams).forEach(ensureProfile);
const teamLine=p=>{const order=Array.isArray(p.lineup)&&p.lineup.length===21?p.lineup:Array.from({length:21},(_,i)=>i);let out='';for(let n=0;n<21;n++){const idx=clamp(order[n],0,20,n);out+='#'+alphabet[n]+'#'+rowName(p.rows[idx]);}return out};
const originals={team_data:window.team_data,team_line_up:window.team_line_up,team_data_set:window.team_data_set,pitch_cpu:window.pitch_cpu,stset_c:window.stset_c,batting_dst:window.batting_dst,fielder_reset:window.fielder_reset,gam:window.gam};
const baseline={};
const activeProfiles={};
const activeMaps={};
const pendingProfiles={};
const pendingMaps={};
const savedLookup={};
let patchStatus=[];
let poll=0,root=null,shadow=null,currentSlot=0,currentPlayer=0,statusText='ゲーム読み込み待ち',draftStats=null;
const cloneDigits=v=>Array.isArray(v)?v.slice():[];
function captureNative(side){
 const hitters=window.bt_pd?.[side]?.slice(0,9).map(r=>Array.isArray(r)?r.slice(0,13):null);
 const pitcher=cloneDigits(window.pch_dat?.[side]);
 if(hitters?.length===9&&hitters.every(Boolean)&&pitcher.length>=8)baseline[side]={hitters,pitcher};
}
function currentTargets(){const me=Number(window.my_tb)===1?1:0;if(state.training.target==='both')return [0,1];if(state.training.target==='self')return [me];return [1-me]}
function trainingActive(side){return !!(state.training.enabled&&offline()&&inMatch()&&currentTargets().includes(Number(side)))}
function mappedPlayer(side,idx){return clamp(activeMaps[side]?.[idx]??idx,0,20,idx)}
function effectiveBatterStats(side,idx){
 if(trainingActive(side))return {bat:Array(13).fill(clamp(state.training.level,1,100,100)),pit:Array(8).fill(clamp(state.training.level,1,100,100))};
 const p=activeProfiles[side];if(p){ensureProfile(p);return p.stats100[mappedPlayer(side,idx)]||parseRowStats(p.rows[mappedPlayer(side,idx)])}
 const native=baseline[side]?.hitters?.[idx];return {bat:Array.from({length:13},(_,j)=>clamp(native?.[j]??1,1,100,1)),pit:Array(8).fill(10)};
}
function currentPitcherStats(side){
 if(trainingActive(side))return Array(8).fill(clamp(state.training.level,1,100,100));
 const pitcherSlot=String(window.shb_ps?.[side]||'').indexOf('1');
 const slot=clamp(pitcherSlot<0?0:pitcherSlot,0,8,0);
 const p=activeProfiles[side];
 if(p){ensureProfile(p);return p.stats100[mappedPlayer(side,slot)]?.pit||Array(8).fill(10)}
 const raw=baseline[side]?.pitcher||window.pch_dat?.[side]||[];
 return Array.from({length:8},(_,i)=>clamp(raw[i]??1,1,100,1));
}
function restoreSide(side){
 const b=baseline[side];if(!b)return;
 try{for(let i=0;i<9;i++)for(let j=0;j<13;j++)if(window.bt_pd?.[side]?.[i])window.bt_pd[side][i][j]=b.hitters[i][j];if(window.pch_dat?.[side])for(let i=0;i<8;i++)window.pch_dat[side][i]=b.pitcher[i]}catch(_){ }
}
function restoreAll(){Object.keys(baseline).forEach(k=>restoreSide(Number(k)))}
function applyVirtualSide(side){
 if(!offline()||!Array.isArray(window.bt_pd?.[side]))return;
 const custom=!!activeProfiles[side],boost=trainingActive(side);
 if(!custom&&!boost){restoreSide(side);return}
 if(!baseline[side])captureNative(side);
 try{
  for(let i=0;i<9;i++){
   const stats=effectiveBatterStats(side,i);
   const row=window.bt_pd[side][i];
   if(!Array.isArray(row))continue;
   for(let j=0;j<13;j++)row[j]=clamp(stats.bat[j],1,100,10);
  }
  const ps=currentPitcherStats(side);
  if(Array.isArray(window.pch_dat?.[side]))for(let i=0;i<8;i++)window.pch_dat[side][i]=clamp(ps[i],1,100,10);
 }catch(e){console.warn('[DYA] 1〜100能力の実データ適用失敗',side,e)}
}
function applyAllSides(){for(let s=0;s<2;s++)applyVirtualSide(s)}
function updatePitchPhysics(ret){
 if(!offline()||!inMatch())return ret;
 const side=clamp(window.inning_rv,0,1,0),stats=currentPitcherStats(side),type=clamp(window.pitch_type,0,5,0);
 const raw=baseline[side]?.pitcher||window.pch_dat?.[side]||[];
 const baseSpeed=clamp(raw[0]??10,1,10,10),baseControl=clamp(raw[1]??10,1,10,10);
 const speed=clamp(stats[0]??baseSpeed,1,100,baseSpeed),control=clamp(stats[1]??baseControl,1,100,baseControl);
 const speedFactor=clamp(1+((speed-baseSpeed)/90)*1.5,.35,3.2,1);
 if(Number.isFinite(Number(window.schd_z)))window.schd_z=Math.max(.1,Math.min(5,Number(window.schd_z)*speedFactor));
 if(Number(window.opr_mode)===1&&Number.isFinite(Number(window.schd_x))&&Number.isFinite(Number(window.schd_y))){
  const precision=clamp(1-((control-baseControl)/90)*.85,.08,1.5,1);
  window.schd_x*=precision;window.schd_y=1.5+(window.schd_y-1.5)*precision;
 }
 if(type>0){
  const rating=clamp(stats[type+2]??1,1,100,1),basePitch=clamp(raw[type+2]??10,1,10,10);
  const abilityFactor=clamp(rating/basePitch,.05,100,1);
  const extra=state.curve.enabled?clamp(state.curve.factors[type],1,100,1):1;
  const pw=Number(window.pitch_pw);
  if(Number.isFinite(pw)&&pw>0)window.pitch_pw=Math.min(100,pw*abilityFactor*extra);
 }
 return ret;
}
function extendGlobalArray(name,fn){
 const old=window[name];if(!Array.isArray(old))return false;
 if(!savedLookup[name])savedLookup[name]=old;
 const arr=old.slice();for(let i=arr.length;i<=100;i++)arr[i]=fn(i,arr);
 window[name]=arr;return true;
}
function patchFunction(name,transform,required,label){
 const fn=window[name];if(typeof fn!=='function')throw new Error(name+' がありません');
 let source=fn.toString();
 const result=transform(source);
 if(!result||result.source===source||result.count<(required||1))throw new Error(name+' の100段階パッチ不成立: '+(label||'対象コード')+' ('+(result?.count||0)+'件)');
 const patched=(new Function('return ('+result.source+')'))();
 if(typeof patched!=='function')throw new Error(name+' の再構築に失敗');
 window[name]=patched;patchedOriginals[name]=patched;patchStatus.push(name+'：'+result.count+'箇所適用');return fn;
}
function transformArrays(source,defs){
 let count=0;
 for(const d of defs){
  const re=d.regex;let n=0;
  source=source.replace(re,(...args)=>{n++;return d.make(...args)});
  if(d.required&&n<d.required)throw new Error(d.label+' のテーブルが見つかりません ('+n+'/'+d.required+')');
  count+=n;
 }
 return {source,count};
}
function patchPitchCpu(){
 const old=window.pitch_cpu;if(typeof old!=='function')throw new Error('pitch_cpu がありません');
 let source=old.toString(),count=0;
 const control='var control_cir=Array.from({length:101},function(_,i){var a=[120,120,58,57,56,40,35,27,22,18,8];return i<a.length?a[i]:Math.max(.18,8*Math.pow(.94,i-10))});';
 source=source.replace('var control_cir=new Array(120,120,58,57,56,40,35,27,22,18,8);',control);if(source.includes(control))count++;
 const ballRe=/var ball_speed_pw=new Array\(([^)]*)\);/;
 source=source.replace(ballRe,(m,vals)=>{count++;return 'var speed_base=new Array('+vals+');var ball_speed_pw=Array.from({length:101},function(_,i){return i<speed_base.length?speed_base[i]:Math.min(4.5,2.2+(i-65)*.035)});'});
 const hnRe=/var hnkk_pw=new Array\(\s*([^)]*)\);pitch_pw=hnkk_pw\[pch_dat\[inning_rv\]\[(\d+)\]\];/g;
 let hnCount=0;
 source=source.replace(hnRe,(m,vals,idx)=>{hnCount++;return 'var hnkk_base=new Array('+vals+');var hnkk_pw=Array.from({length:101},function(_,i){return i<hnkk_base.length?hnkk_base[i]:Math.min(60,hnkk_base[10]+(i-10)*Math.max(.025,hnkk_base[10]*.055))});pitch_pw=hnkk_pw[Math.min(100,Math.max(0,pch_dat[inning_rv]['+idx+']))]*((window.__DYA_CURVE_BOOST__&&window.__DYA_CURVE_BOOST__.enabled)?Math.max(1,Math.min(100,Number(window.__DYA_CURVE_BOOST__.factors[pitch_type])||1)):1);'});
 if(hnCount!==5)throw new Error('投球変化テーブルは5個必要です。検出='+hnCount);
 const fastRe=/var pit_spd=25;switch\(pch_dat\[inning_rv\]\[0\]\)\{([\s\S]*?)\};schd_z=ball_speed_pw\[pit_spd\];/;
 const fast=source.match(fastRe);if(!fast)throw new Error('直球速度テーブルが見つかりません');
 source=source.replace(fastRe,'var fastballRating=Math.max(1,Math.min(100,Number(pch_dat[inning_rv][0])||1));var pit_spd=25;if(fastballRating>10){pit_spd=Math.min(100,Math.round(62-pitch_stop*3+(fastballRating-10)*.42+Math.random()))}else{switch(pch_dat[inning_rv][0]){'+fast[1]+'}};schd_z=ball_speed_pw[Math.min(100,Math.max(0,pit_spd))];');count++;
 const lookups=source.match(/schd_z=ball_speed_pw\[set_bll_spd\]/g)||[];
 source=source.replace(/schd_z=ball_speed_pw\[set_bll_spd\]/g,'schd_z=ball_speed_pw[Math.min(100,Math.max(0,set_bll_spd))]');
 const patched=(new Function('return ('+source+')'))();window.pitch_cpu=patched;patchedOriginals.pitch_cpu=patched;patchStatus.push('pitch_cpu：球速・制球・5球種の変化を1〜100段階化（'+lookups.length+'箇所の球速参照を保護）');return old;
}
function patchGameTables(){
 const failures=[];
 const globalDefs=[
  ['ht_sp',(i)=>Math.min(1.12,.5+(i-10)*.0069)],
  ['ht_pw',(i,a)=>Math.min(12,a[15]+(i-15)*.095)],
  ['ht_ht',(i,a)=>Math.min(9,a[15]+(i-15)*.062)],
  ['ht_sph_z',(i,a)=>Math.min(7,a[15]+(i-15)*.053)],
  ['ct_rt',(i,a)=>Math.min(.99999,a[i-1]??.999)],
  ['stamina_num',(i,a)=>Math.min(1800,a[10]+(i-10)*16)]
 ];
 for(const [name,fn] of globalDefs){try{if(extendGlobalArray(name,fn))patchStatus.push(name+'：1〜100参照表を101要素に拡張');else failures.push(name+' が見つかりません')}catch(e){failures.push(name+': '+e.message)}}
 try{
  patchFunction('batting_dst',source=>transformArrays(source,[
   {label:'打撃範囲',required:1,regex:/var bat_sz3=new Array\(([^)]*)\);/g,make:(m,vals)=>'var bat_sz_base=new Array('+vals+');var bat_sz3=Array.from({length:101},function(_,i){return i<bat_sz_base.length?bat_sz_base[i]:Math.min(90,bat_sz_base[15]+(i-15)*.73)});'},
   {label:'バント補正',required:1,regex:/var bunt_adj=new Array\(([^)]*)\);/g,make:(m,vals)=>'var bunt_adj_base=new Array('+vals+');var bunt_adj=Array.from({length:101},function(_,i){return i<bunt_adj_base.length?bunt_adj_base[i]:Math.max(.55,bunt_adj_base[10]-(i-10)*.006)});'},
   {label:'バント飛球率',required:1,regex:/var bunt_fly=new Array\(([^)]*)\);/g,make:(m,vals)=>'var bunt_fly_base=new Array('+vals+');var bunt_fly=Array.from({length:101},function(_,i){return i<bunt_fly_base.length?bunt_fly_base[i]:0});'}
  ]),3,'打撃計算');
 }catch(e){failures.push(e.message)}
 try{
  patchFunction('fielder_reset',source=>transformArrays(source,[
   {label:'捕球・一塁送球',required:1,regex:/var set_prm_thr1=new Array\(([^)]*)\);/g,make:(m,v)=>'var base_thr1=new Array('+v+');var set_prm_thr1=Array.from({length:101},function(_,i){return i<base_thr1.length?base_thr1[i]:Math.min(8,3.5+(i-10)*.05)});'},
   {label:'内外野送球',required:1,regex:/var set_prm_thr2=new Array\(([^)]*)\);/g,make:(m,v)=>'var base_thr2=new Array('+v+');var set_prm_thr2=Array.from({length:101},function(_,i){return i<base_thr2.length?base_thr2[i]:Math.min(8,2.5+(i-10)*.055)});'},
   {label:'内野走力',required:1,regex:/var set_prm_spd1=new Array\(([^)]*)\);/g,make:(m,v)=>'var base_spd1=new Array('+v+');var set_prm_spd1=Array.from({length:101},function(_,i){return i<base_spd1.length?base_spd1[i]:Math.min(1.12,.5+(i-10)*.0069)});'},
   {label:'外野走力',required:1,regex:/var set_prm_spd2=new Array\(([^)]*)\);/g,make:(m,v)=>'var base_spd2=new Array('+v+');var set_prm_spd2=Array.from({length:101},function(_,i){return i<base_spd2.length?base_spd2[i]:Math.min(1.12,.55+(i-10)*.0063)});'},
   {label:'内野加速',required:1,regex:/var set_prm_acc1=new Array\(([^)]*)\);/g,make:(m,v)=>'var base_acc1=new Array('+v+');var set_prm_acc1=Array.from({length:101},function(_,i){return i<base_acc1.length?base_acc1[i]:Math.min(.075,.02+(i-10)*.00061)});'},
   {label:'外野加速',required:1,regex:/var set_prm_acc2=new Array\(([^)]*)\);/g,make:(m,v)=>'var base_acc2=new Array('+v+');var set_prm_acc2=Array.from({length:101},function(_,i){return i<base_acc2.length?base_acc2[i]:Math.min(.075,.02+(i-10)*.00061)});'},
   {label:'守備捕球',required:1,regex:/var set_prm_ths=new Array\(([^)]*)\);/g,make:(m,v)=>'var base_ths=new Array('+v+');var set_prm_ths=Array.from({length:101},function(_,i){return i<base_ths.length?base_ths[i]:Math.max(.15,1-(i-10)*.0085)});'}
  ]),7,'守備計算');
 }catch(e){failures.push(e.message)}
 try{patchPitchCpu()}catch(e){failures.push(e.message)}
 try{
  patchFunction('gam',source=>{
   let out=source,count=0;
   const clamp15='if(prm_pw>15){prm_pw=15};if(prm_ht>15){prm_ht=15};if(prm_kd>15){prm_kd=15}';
   if(!out.includes(clamp15))throw new Error('打撃能力の15上限が見つかりません');
   out=out.replace(clamp15,'if(prm_pw>100){prm_pw=100};if(prm_ht>100){prm_ht=100};if(prm_kd>100){prm_kd=100}');count++;
   // The native 10-point helpers are visual indicators only; keep them capped to avoid invalid sprite IDs.
   out=out.replace(/spt_cs1_c\(111\+([^,]+),/g,(m,expr)=>{count++;return 'spt_cs1_c(111+Math.min(10,Math.max(1,('+expr+'))),'});
   const cr='pch_cr_ap_pr[bt_pd[inning_tb][djn[inning_tb]][2]]';
   if(out.includes(cr)){out=out.replaceAll(cr,'pch_cr_ap_pr[Math.min(10,Math.max(1,bt_pd[inning_tb][djn[inning_tb]][2]))]');count++}
   const param='var set_param=107+pt_param[pt_hk]';
   if(out.includes(param)){out=out.replaceAll(param,'var set_param=107+Math.min(10,Math.max(1,pt_param[pt_hk]))');count++}
   return {source:out,count};
  },1,'試合ループの実能力上限・表示安全化');
 }catch(e){failures.push(e.message)}
 if(failures.length){patchStatus.push('未適用箇所あり：'+failures.join(' / '));console.warn('[DYA] 100段階パッチ一部未適用',failures)}
}
const patchedOriginals={};
function wrapGlobals(){
 if(!game())return false;
 window.team_data=function(i,i2){
  const p=offline()?profileFor(i):null;
  if(!p||!Array.isArray(p.rows)||p.rows.length<21)return originals.team_data.apply(this,arguments);
  ensureProfile(p);
  if(Number(i2)>99)return normRow(p.rows[Number(i2)-100]||'');
  if(Number(i2)===1){
   const side=Number(window.my_tb)===1?0:1;
   const rows=p.rows.slice(0,21).map(normRow),mapping=Array.from({length:21},(_,n)=>n);
   const rotation=p.pitchOrder||DEFAULT_ORDER[Number(i)]||DEFAULT_ORDER[0];
   const pitcherSlot=Math.max(0,rotation.indexOf('1')),pitcherIndex=clamp(p.pitcher,0,20,8);
   if(pitcherIndex!==pitcherSlot&&rows[pitcherIndex]&&rows[pitcherSlot]){[rows[pitcherIndex],rows[pitcherSlot]]=[rows[pitcherSlot],rows[pitcherIndex]];[mapping[pitcherIndex],mapping[pitcherSlot]]=[mapping[pitcherSlot],mapping[pitcherIndex]]}
   pendingProfiles[side]=p;pendingMaps[side]=mapping;
   window.team_data_set(side,rows,rotation);return;
  }
  const order=Array.isArray(p.lineup)&&p.lineup.length===21?p.lineup:Array.from({length:21},(_,n)=>n);
  for(let n=0;n<21;n++){const pos=order.indexOf(n),cond=String(window.total_condition||'').substr(Number(i)*21+Math.max(0,pos),1)||'0';window.plr_dat[n]=normRow(p.rows[n])+'#'+cond}
  window.shibi_ps=p.pitchOrder||DEFAULT_ORDER[Number(i)]||DEFAULT_ORDER[0];
 };
 window.team_line_up=function(i){const p=offline()?profileFor(i):null;return p?teamLine(p):originals.team_line_up.apply(this,arguments)};
 if(typeof originals.stset_c==='function')window.stset_c=function(text){const id=TEAM_LABELS.indexOf(String(text)),p=offline()&&id>=0?profileFor(id):null,args=Array.from(arguments);if(p)args[0]=p.name;return originals.stset_c.apply(this,args)};
 window.team_data_set=function(side,rows,order){
  const n=Number(side),ret=originals.team_data_set.apply(this,arguments);
  activeProfiles[n]=pendingProfiles[n]||profileFor(n===0?window.team_l:window.team_r)||null;
  activeMaps[n]=pendingMaps[n]||Array.from({length:21},(_,i)=>i);
  delete pendingProfiles[n];delete pendingMaps[n];
  captureNative(n);if(offline())applyVirtualSide(n);
  return ret;
 };
 if(typeof originals.pitch_cpu==='function')window.pitch_cpu=function(){
  window.__DYA_CURVE_BOOST__={enabled:!!(state.curve.enabled&&offline()&&inMatch()),factors:state.curve.factors.slice()};
  return (patchedOriginals.pitch_cpu||originals.pitch_cpu).apply(this,arguments);
 };
 if(typeof originals.fielder_reset==='function')window.fielder_reset=function(){if(offline())applyAllSides();return (patchedOriginals.fielder_reset||originals.fielder_reset).apply(this,arguments)};
 if(typeof originals.batting_dst==='function'){
  window.batting_dst=function(){
   if(!offline()||!inMatch())return (patchedOriginals.batting_dst||originals.batting_dst).apply(this,arguments);
   const side=clamp(window.inning_tb,0,1,0),idx=clamp(window.djn?.[side],0,8,0),stats=effectiveBatterStats(side,idx),row=window.bt_pd?.[side]?.[idx]||[];
   const trait=Number(row[17]),delta=trait===0?1:trait===1?0:trait===3?-1:trait===4?-1:0;
   const old=[window.prm_pw,window.prm_ht,window.prm_kd];
   try{window.prm_pw=clamp(stats.bat[0]+delta,1,100,10);window.prm_ht=clamp(stats.bat[1]+delta,1,100,10);window.prm_kd=clamp(stats.bat[2],1,100,10);return (patchedOriginals.batting_dst||originals.batting_dst).apply(this,arguments)}
   finally{[window.prm_pw,window.prm_ht,window.prm_kd]=old}
  };
 }
 return true;
}
function stockRows(team){if(typeof originals.team_data!=='function')throw new Error('ゲームのチームデータが見つかりません');const a=[];for(let i=0;i<21;i++){const r=originals.team_data(team,100+i);if(!r||typeof r!=='string')throw new Error('標準チームデータの取得に失敗: '+team);a.push(normRow(r))}return a}
function createTeam(slot,base,name){
 const rows=stockRows(base),stats100=rows.map(parseRowStats);
 state.teams[String(slot)]={name:(name||'カスタムチーム').trim().slice(0,24)||'カスタムチーム',base:Number(base),rows,stats100,pitchOrder:DEFAULT_ORDER[base]||DEFAULT_ORDER[0],pitcher:8,lineup:Array.from({length:21},(_,i)=>i)};
 save();currentSlot=Number(slot);renderEditor();setStatus('チーム「'+state.teams[String(slot)].name+'」を保存しました');
}
function readDraft(){if(!draftStats)return;const p=profileFor(currentSlot);if(!p)return;ensureProfile(p);p.stats100[currentPlayer]={bat:draftStats.bat.map(v=>clamp(v,1,100,10)),pit:draftStats.pit.map(v=>clamp(v,1,100,10))};const parts=normRow(p.rows[currentPlayer]).split('#');while(parts.length<5)parts.push('');const name=String(shadow.getElementById('playerName').value||'選手').replace(/[\r\n#]/g,'').slice(0,24);parts[0]=name;const oldBat=String(parts[1]||'11111111111111'),oldPit=String(parts[2]||'111111111');parts[1]=draftStats.bat.map(encodeStat).join('')+(oldBat[13]||'1');parts[2]=draftStats.pit.map(encodeStat).join('')+(oldPit[8]||'1')+oldPit.slice(9);parts[4]='2';p.rows[currentPlayer]=parts.join('#');save();applyAllSides();renderEditor();setStatus('選手データを1〜100で保存しました')}
function maxRoster(){const p=profileFor(currentSlot);if(!p)return;ensureProfile(p);for(let i=0;i<21;i++){p.stats100[i]={bat:Array(13).fill(100),pit:Array(8).fill(100)};const a=normRow(p.rows[i]).split('#');while(a.length<5)a.push('');a[1]='0'.repeat(13)+(a[1]?.[13]||'1');a[2]='0'.repeat(8)+(a[2]?.[8]||'1')+String(a[2]||'').slice(9);a[4]='2';p.rows[i]=a.join('#')}save();applyAllSides();renderEditor();setStatus('全21選手の能力を100にしました')}
function assignTeam(side){if(!offline()){setStatus('カスタムチームはオフラインCPU戦のみ対応です');return}if(Number(window.run_mode)!==2){setStatus('チーム選択画面で実行してください');return}if(!profileFor(currentSlot)){setStatus('先にカスタムチームを作成してください');return}if(side==='left')window.team_l=currentSlot;else window.team_r=currentSlot;setStatus((side==='left'?'左':'右')+'チームを枠'+currentSlot+'に設定しました')}
function setStatus(s){statusText=s;updateStatus()}
function updateStatus(){const el=shadow?.getElementById('status');if(el)el.textContent=statusText;const badge=shadow?.getElementById('onlineBadge');if(badge)badge.textContent=offline()?'OFFLINE':'ONLINE'}
function makePair(container,id,label,value,min,max,step,onValue){
 const wrap=document.createElement('div');wrap.className='statControl';
 const top=document.createElement('div');top.className='statTop';const l=document.createElement('label');l.textContent=label;const num=document.createElement('input');num.type='number';num.min=String(min);num.max=String(max);num.step=String(step);num.inputMode='numeric';num.className='statNumber';num.value=String(value);const val=document.createElement('span');val.className='statValue';val.textContent=String(value);top.append(l,num);const range=document.createElement('input');range.type='range';range.min=String(min);range.max=String(max);range.step=String(step);range.value=String(value);range.className='statRange';
 const sync=(v,commit=false)=>{const n=clamp(v,min,max,value);if(String(num.value)!==String(n))num.value=String(n);range.value=String(n);val.textContent=String(n);if(commit&&onValue)onValue(n)};
 num.addEventListener('input',()=>{if(num.value==='')return;sync(num.value,true)});num.addEventListener('change',()=>sync(num.value||min,true));range.addEventListener('input',()=>sync(range.value,true));wrap.append(top,range);container.appendChild(wrap);return {set:v=>sync(v,false),get:()=>clamp(num.value,min,max,value),number:num,range,value:val};
}
function renderStatEditors(p){
 const batHost=shadow.getElementById('batStatControls'),pitHost=shadow.getElementById('pitStatControls');batHost.innerHTML='';pitHost.innerHTML='';
 const stats=p?ensureProfile(p).stats100[currentPlayer]:{bat:Array(13).fill(10),pit:Array(8).fill(10)};
 draftStats={bat:stats.bat.slice(),pit:stats.pit.slice()};
 BAT_LABELS.forEach((label,i)=>makePair(batHost,'bat'+i,label,draftStats.bat[i],1,100,1,v=>draftStats.bat[i]=v));
 PIT_LABELS.forEach((label,i)=>makePair(pitHost,'pit'+i,label,draftStats.pit[i],1,100,1,v=>draftStats.pit[i]=v));
}
function renderEditor(){
 if(!shadow)return;
 const slots=shadow.getElementById('slot');if(slots)slots.value=String(currentSlot);const p=profileFor(currentSlot);if(p)ensureProfile(p);
 const teamName=shadow.getElementById('teamName');if(teamName)teamName.value=p?.name||'';
 const pitchOrder=shadow.getElementById('pitchOrder');if(pitchOrder)pitchOrder.value=p?.pitchOrder||DEFAULT_ORDER[currentSlot]||DEFAULT_ORDER[0];
 const list=shadow.getElementById('player');if(list){list.innerHTML='';for(let i=0;i<21;i++){const opt=document.createElement('option');opt.value=String(i);opt.textContent=String(i+1).padStart(2,'0')+'  '+(p?rowName(p.rows[i]):'未作成');list.appendChild(opt)}list.value=String(currentPlayer)}
 const pitcher=shadow.getElementById('pitcher');if(pitcher){pitcher.innerHTML='';for(let i=0;i<21;i++){const opt=document.createElement('option');opt.value=String(i);opt.textContent=String(i+1).padStart(2,'0')+'  '+(p?rowName(p.rows[i]):'未作成');pitcher.appendChild(opt)}pitcher.value=String(p?.pitcher??8)}
 const row=p?normRow(p.rows[currentPlayer]).split('#'):['','','','',''];const name=shadow.getElementById('playerName');if(name)name.value=row[0]||'';
 renderStatEditors(p);
 const exists=shadow.getElementById('teamExists');if(exists)exists.textContent=p?'編集中：'+p.name+'（元チーム '+p.base+'）':'この枠は標準チーム';
 shadow.getElementById('boostEnabled').checked=!!state.training.enabled;setPairValue('boostPair',state.training.level);shadow.getElementById('boostTarget').value=state.training.target;shadow.getElementById('cpuLevel').value=String(state.training.cpuLevel);
 shadow.getElementById('curveEnabled').checked=!!state.curve.enabled;for(let i=1;i<=5;i++)setPairValue('curvePair'+i,state.curve.factors[i]);updateStatus();
}
const pairs={};function setPairValue(id,v){const p=pairs[id];if(p)p.set(v)}
function downloadJson(obj,name){const blob=new Blob([JSON.stringify(obj,null,2)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1500)}
function buildUI(){
 root=document.createElement('div');root.id='dya-advanced-host';shadow=root.attachShadow({mode:'open'});
 shadow.innerHTML=`<style>
 :host{all:initial;display:block;position:fixed;inset:0;z-index:2147483000;pointer-events:none;font-family:system-ui,-apple-system,sans-serif}*{box-sizing:border-box}#panel{pointer-events:auto;position:fixed;z-index:2;right:10px;top:10px;width:min(470px,calc(100vw - 20px));max-height:calc(100dvh - 20px);color:#edf2f7;background:#151b25;border:1px solid #475569;border-radius:12px;box-shadow:0 12px 38px #0009;font:13px/1.45 system-ui,-apple-system,sans-serif;overflow:hidden;display:flex;flex-direction:column}#head{display:flex;align-items:center;gap:8px;padding:10px 12px;background:#202a39;cursor:move;user-select:none;touch-action:none;flex:none}#head strong{font-size:14px;flex:1}#onlineBadge{font-size:10px;padding:2px 6px;border:1px solid #64748b;border-radius:10px}button,select,input{font:inherit;color:inherit}button{background:#2b3c53;border:1px solid #52647a;border-radius:7px;padding:7px 10px;min-height:34px;cursor:pointer}button:hover{background:#3b516e}button.primary{background:#245d8d;border-color:#478ac1}button.danger{background:#653a42;border-color:#a65b66}input,select{background:#0f1620;border:1px solid #526174;border-radius:6px;padding:7px;width:100%;min-width:0;min-height:34px}input[type=checkbox]{width:auto;min-height:0}input[type=range]{padding:0;min-height:24px;accent-color:#64b5f6}label{display:block;color:#c7d2df;font-size:12px;margin:6px 0 4px}.tabs{display:flex;gap:5px;padding:8px;border-bottom:1px solid #364152;flex:none}.tabs button{flex:1;padding:7px 4px}.tabs button.active{background:#24608e;border-color:#68a8db}.body{padding:10px;overflow:auto;overscroll-behavior:contain;touch-action:pan-y;max-height:calc(100dvh - 120px)}.page{display:none}.page.active{display:block}.grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}.row{display:flex;gap:7px;align-items:center}.row>*{flex:1}.row button{flex:none}.hint{font-size:11px;color:#9eacbd;margin-top:5px}.group{padding:9px;border:1px solid #354253;border-radius:9px;margin-bottom:9px}.group h3{font-size:13px;margin:0 0 6px;color:#e2e8f0}.check{display:flex;align-items:center;gap:7px;margin:5px 0}.check label{margin:0}.stat{font-variant-numeric:tabular-nums;color:#9bd3ff}.actions{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}.actions button{flex:1}.line{height:1px;background:#354253;margin:9px 0}#status{padding:8px 10px;background:#0e141c;color:#a9d4f7;font-size:11px;border-top:1px solid #364152;min-height:31px;flex:none}#close{padding:3px 9px;min-height:30px}.statGrid{display:grid;grid-template-columns:1fr 1fr;gap:7px}.statControl{border:1px solid #2e3b4d;border-radius:7px;padding:6px;background:#111923;min-width:0}.statTop{display:grid;grid-template-columns:minmax(0,1fr) 66px;gap:7px;align-items:center}.statTop label{margin:0;font-size:11px;overflow-wrap:anywhere}.statNumber{padding:4px 5px;min-height:31px;text-align:right;font-variant-numeric:tabular-nums}.statRange{display:block;margin-top:3px;width:100%}.sectionTitle{font-size:12px;color:#9bd3ff;margin:10px 0 5px}.pairLine{display:grid;grid-template-columns:minmax(0,1fr) 70px;gap:8px;align-items:center}.pairLine input[type=number]{text-align:right}.pairLine input[type=range]{grid-column:1 / -1}.launcher{pointer-events:auto;display:none;position:fixed;right:12px;bottom:12px;width:48px;height:48px;border-radius:50%;font-size:20px;box-shadow:0 3px 16px #0009;z-index:3}@media(max-width:560px){#panel{right:5px;top:5px;width:calc(100vw - 10px);max-height:calc(100dvh - 10px)}.body{max-height:calc(100dvh - 116px);padding:8px}.statGrid{grid-template-columns:1fr 1fr}.group{padding:8px}.tabs{padding:6px}.tabs button{font-size:12px}}@media(max-width:360px){.statGrid{grid-template-columns:1fr}.grid{grid-template-columns:1fr}}
 </style>
 <section id="panel"><header id="head"><strong>ダイナマイト野球・拡張ラボ</strong><span id="onlineBadge">OFFLINE</span><button id="close" type="button" title="閉じる">×</button></header>
 <nav class="tabs"><button data-page="team" class="active">チーム・能力</button><button data-page="cpu">CPU練習</button><button data-page="curve">魔球</button></nav><main class="body">
 <section class="page active" id="page-team">
 <div class="group"><h3>チームスロット</h3><div class="grid"><div><label>置き換える枠</label><select id="slot"></select></div><div><label>コピー元</label><select id="baseTeam"></select></div></div><label>チーム名</label><input id="teamName" maxlength="24" placeholder="オリジナルチーム"><div class="actions"><button id="createTeam" class="primary">作成・上書き</button><button id="saveTeamMeta">名前保存</button><button id="deleteTeam" class="danger">標準に戻す</button></div><div id="teamExists" class="hint"></div><div class="actions"><button id="leftTeam">左チームに設定</button><button id="rightTeam">右チームに設定</button></div><p class="hint">ゲームの12枠のうち1枠を置き換えます。変更はオフライン試合用です。</p></div>
 <div class="group"><h3>選手データ・能力1〜100</h3><label>編集する選手</label><select id="player"></select><label>先発投手</label><select id="pitcher"></select><label>選手名</label><input id="playerName" maxlength="24"><div class="sectionTitle">打撃・走塁・守備</div><div id="batStatControls" class="statGrid"></div><div class="sectionTitle">投手能力</div><div id="pitchStatControls" class="statGrid"></div><div class="actions"><button id="savePlayer" class="primary">能力を保存</button><button id="maxRoster">全21選手を100</button></div><label>投手起用順（0〜8を各1回）</label><input id="pitchOrder" maxlength="9" inputmode="numeric"><button id="saveOrder" style="width:100%;margin-top:7px">投手起用順を保存</button><p class="hint">各能力は数値入力とスライダーが連動します。1〜100の値を別保存し、試合中の打撃・走塁・守備・投球計算にも100段階を適用します。旧データ形式の1桁能力欄は互換用です。</p></div>
 <div class="group"><h3>チームデータ</h3><div class="actions"><button id="exportTeams">JSONを書き出す</button><button id="importTeams">JSONを読み込む</button></div><input id="importFile" type="file" accept="application/json" hidden></div>
 </section>
 <section class="page" id="page-cpu"><div class="group"><h3>オフラインCPU練習</h3><div class="check"><input id="boostEnabled" type="checkbox"><label for="boostEnabled">能力強化を有効にする</label></div><label>強化対象</label><select id="boostTarget"><option value="cpu">CPU側だけ</option><option value="self">自分側だけ</option><option value="both">両チーム</option></select><div id="boostPairHost"></div><div class="actions"><button id="boostMax" class="primary">能力100</button><button id="boostRestore">元の能力に戻す</button></div><div class="line"></div><label>CPU思考レベル</label><select id="cpuLevel"><option value="0">0：弱い</option><option value="1">1：普通</option><option value="2">2：強い</option><option value="3">3：最強</option></select><p class="hint">強化はオフライン試合中のみ有効です。走力・打撃・守備・投手の各計算テーブルを100段階に拡張して適用します。</p></div></section>
 <section class="page" id="page-curve"><div class="group"><h3>変化球・魔球エディター</h3><div class="check"><input id="curveEnabled" type="checkbox"><label for="curveEnabled">球種別の変化倍率を有効にする</label></div><p class="hint">変化球能力100段階と球種別倍率を投球計算に適用します。オンラインでは変更しません。</p><div id="curveControls" class="statGrid"></div><div class="actions"><button id="curveMax" class="primary">全変化球100倍</button><button id="curveReset">全て1倍</button></div></div></section>
 </main><footer id="status">初期化中</footer></section><button class="launcher" id="launcher" title="拡張ラボを開く">⚙</button>`;
 document.body.appendChild(root);
 for(let i=0;i<12;i++){const o=document.createElement('option');o.value=String(i);o.textContent='チーム枠 '+i;shadow.getElementById('slot').appendChild(o);const b=document.createElement('option');b.value=String(i);b.textContent='標準チーム '+i;shadow.getElementById('baseTeam').appendChild(b)}
 const boostHost=shadow.getElementById('boostPairHost');pairs.boostPair=makePair(boostHost,'boost','能力レベル',state.training.level,1,100,1,v=>{state.training.level=v;save();applyAllSides();setStatus('練習能力レベル '+v+'/100')});
 const curveHost=shadow.getElementById('curveControls');for(let i=1;i<=5;i++){pairs['curvePair'+i]=makePair(curveHost,'curve'+i,PITCHES[i],state.curve.factors[i],1,100,1,v=>{state.curve.factors[i]=v;save()})}
 shadow.querySelectorAll('[data-page]').forEach(btn=>btn.addEventListener('click',()=>{shadow.querySelectorAll('[data-page]').forEach(x=>x.classList.toggle('active',x===btn));shadow.querySelectorAll('.page').forEach(x=>x.classList.toggle('active',x.id==='page-'+btn.dataset.page))}));
 shadow.getElementById('close').addEventListener('click',()=>{shadow.getElementById('panel').style.display='none';shadow.getElementById('launcher').style.display='block'});
 shadow.getElementById('launcher').addEventListener('click',()=>{shadow.getElementById('panel').style.display='flex';shadow.getElementById('launcher').style.display='none'});
 shadow.getElementById('slot').addEventListener('change',e=>{currentSlot=Number(e.target.value);currentPlayer=0;renderEditor()});shadow.getElementById('player').addEventListener('change',e=>{currentPlayer=Number(e.target.value);renderEditor()});
 shadow.getElementById('pitcher').addEventListener('change',e=>{const p=profileFor(currentSlot);if(!p)return;p.pitcher=Number(e.target.value);save();setStatus('先発投手を変更しました')});
 shadow.getElementById('createTeam').addEventListener('click',()=>{try{createTeam(Number(shadow.getElementById('slot').value),Number(shadow.getElementById('baseTeam').value),shadow.getElementById('teamName').value)}catch(e){setStatus(e.message)}});
 shadow.getElementById('saveTeamMeta').addEventListener('click',()=>{const p=profileFor(currentSlot);if(!p){setStatus('先にカスタムチームを作成してください');return}p.name=String(shadow.getElementById('teamName').value||'カスタムチーム').replace(/[\r\n#]/g,'').slice(0,24)||'カスタムチーム';save();renderEditor();setStatus('チーム名を保存しました')});
 shadow.getElementById('deleteTeam').addEventListener('click',()=>{delete state.teams[String(currentSlot)];save();renderEditor();setStatus('枠'+currentSlot+'を標準に戻しました')});shadow.getElementById('savePlayer').addEventListener('click',readDraft);shadow.getElementById('maxRoster').addEventListener('click',maxRoster);
 shadow.getElementById('saveOrder').addEventListener('click',()=>{const p=profileFor(currentSlot);if(!p)return;const v=shadow.getElementById('pitchOrder').value;if(!/^[0-8]{9}$/.test(v)||new Set(v).size!==9){setStatus('投手起用順は0〜8を1回ずつ使う9桁にしてください');return}p.pitchOrder=v;save();setStatus('投手起用順を保存しました')});
 shadow.getElementById('leftTeam').addEventListener('click',()=>assignTeam('left'));shadow.getElementById('rightTeam').addEventListener('click',()=>assignTeam('right'));
 shadow.getElementById('exportTeams').addEventListener('click',()=>downloadJson({format:'DYA-CUSTOM-TEAMS',version:2,teams:state.teams},'dya-custom-teams-v2.json'));shadow.getElementById('importTeams').addEventListener('click',()=>shadow.getElementById('importFile').click());
 shadow.getElementById('importFile').addEventListener('change',e=>{const file=e.target.files?.[0];if(!file)return;const fr=new FileReader();fr.onload=()=>{try{const data=JSON.parse(String(fr.result)),items=data.teams||data;if(!items||typeof items!=='object')throw new Error('形式が違います');for(const [slot,p] of Object.entries(items)){if(!/^([0-9]|1[01])$/.test(slot)||!Array.isArray(p.rows)||p.rows.length!==21)continue;state.teams[slot]=ensureProfile(p)}save();renderEditor();setStatus('カスタムチームを読み込みました')}catch(err){setStatus('読み込み失敗：'+err.message)}};fr.readAsText(file);e.target.value=''});
 shadow.getElementById('boostEnabled').addEventListener('change',e=>{state.training.enabled=e.target.checked;save();applyAllSides();setStatus(e.target.checked?'能力強化を有効にしました':'能力強化を解除しました')});shadow.getElementById('boostTarget').addEventListener('change',e=>{state.training.target=e.target.value;save();applyAllSides();setStatus('強化対象を変更しました')});
 shadow.getElementById('boostMax').addEventListener('click',()=>{state.training.enabled=true;state.training.level=100;shadow.getElementById('boostEnabled').checked=true;setPairValue('boostPair',100);save();applyAllSides();setStatus('対象チームの全能力を100にしました')});shadow.getElementById('boostRestore').addEventListener('click',()=>{state.training.enabled=false;shadow.getElementById('boostEnabled').checked=false;save();applyAllSides();setStatus('カスタムチームの保存値に戻しました')});
 shadow.getElementById('cpuLevel').addEventListener('change',e=>{state.training.cpuLevel=Number(e.target.value);save();if(offline())window.cpu_lv=state.training.cpuLevel;setStatus('CPUレベルを'+state.training.cpuLevel+'に設定しました')});shadow.getElementById('curveEnabled').addEventListener('change',e=>{state.curve.enabled=e.target.checked;save();setStatus(e.target.checked?'変化球倍率を有効にしました':'変化球倍率を解除しました')});
 shadow.getElementById('curveMax').addEventListener('click',()=>{state.curve.enabled=true;for(let i=1;i<=5;i++){state.curve.factors[i]=100;setPairValue('curvePair'+i,100)}shadow.getElementById('curveEnabled').checked=true;save();setStatus('全変化球を100倍に設定しました')});shadow.getElementById('curveReset').addEventListener('click',()=>{for(let i=1;i<=5;i++){state.curve.factors[i]=1;setPairValue('curvePair'+i,1)}save();setStatus('全変化球を1倍に戻しました')});
 let drag=null;const head=shadow.getElementById('head');head.addEventListener('pointerdown',e=>{if(e.target.id==='close')return;const panel=shadow.getElementById('panel'),r=panel.getBoundingClientRect();drag={x:e.clientX-r.left,y:e.clientY-r.top};head.setPointerCapture?.(e.pointerId)});head.addEventListener('pointermove',e=>{if(!drag)return;const panel=shadow.getElementById('panel');panel.style.left=Math.max(0,Math.min(innerWidth-panel.offsetWidth,e.clientX-drag.x))+'px';panel.style.top=Math.max(0,Math.min(innerHeight-60,e.clientY-drag.y))+'px';panel.style.right='auto'});head.addEventListener('pointerup',()=>drag=null);head.addEventListener('pointercancel',()=>drag=null);
 renderEditor();
}
function tick(){
 if(!offline()){restoreAll();if(state.training.enabled||state.curve.enabled){statusText='オンライン中は能力補正・魔球倍率を停止';updateStatus()}return}
 if(!game())return;
 if(!inMatch())return;
 applyAllSides();if(state.training.cpuLevel!==undefined)window.cpu_lv=state.training.cpuLevel;
}
function destroy(){
 if(poll)clearInterval(poll);restoreAll();
 if(originals.team_data)window.team_data=originals.team_data;if(originals.team_line_up)window.team_line_up=originals.team_line_up;if(originals.stset_c)window.stset_c=originals.stset_c;if(originals.team_data_set)window.team_data_set=originals.team_data_set;if(originals.pitch_cpu)window.pitch_cpu=originals.pitch_cpu;if(originals.batting_dst)window.batting_dst=originals.batting_dst;if(originals.fielder_reset)window.fielder_reset=originals.fielder_reset;if(originals.gam)window.gam=originals.gam;
 for(const [k,v] of Object.entries(savedLookup))window[k]=v;delete window.__DYA_CURVE_BOOST__;
 if(root?.parentNode)root.parentNode.removeChild(root);delete window.__DYA_ADVANCED__;
}
patchGameTables();
if(!wrapGlobals())statusText='ゲーム本体の関数が見つかりません。ゲーム読み込み後に再実行してください';
buildUI();poll=setInterval(tick,500);
const base=window.__DYA_ADDONS_100__;if(base&&typeof base.destroy==='function'&&!base.__advancedWrapped){const old=base.destroy;base.destroy=function(){try{destroy()}catch(_){}return old.apply(this,arguments)};base.__advancedWrapped=true}
window.__DYA_ADVANCED__={version:'1.4.0',destroy,applyBoost:applyAllSides,restore:restoreAll,state,patchStatus,diagnostics:()=>({version:'1.4.0',patchStatus:patchStatus.slice(),activeTeams:Object.keys(activeProfiles).map(k=>({side:Number(k),custom:!!activeProfiles[k]})),inMatch:inMatch(),offline:offline()})};
if(!game())setStatus(statusText);else setStatus('v1.4.0 読み込み済み：能力上限100をゲーム内部計算へ適用');
})();
