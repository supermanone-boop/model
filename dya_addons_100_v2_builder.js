(()=>{
'use strict';
if(window.__DYA_TEAM_BUILDER__?.destroy)window.__DYA_TEAM_BUILDER__.destroy();
const ADV_KEY='dya_advanced_v1',PREF_KEY='dya_team_builder_v2',BANK_KEY='dya_roster_bank_v1';
const TEAM_NAMES=['エレファンツ','ファルコンズ','モンキーズ','ドッグス','シャークス','リザーズ','タートルズ','クロウズ','アリゲーターズ','ラビッツ','レパーズ','ライノス'];
const BAT_LABELS=['打力','打撃範囲','カット','走力','守備1','守備2','守備3','守備4','守備5','守備6','守備7','守備8','守備9'];
const PIT_LABELS=['球速','コントロール','スタミナ','スライダー','カーブ','フォーク','スクリュー','シュート'];
const DEFAULT_ORDER=['768395421','549387621','548379621','568397421','956873421','985347261','945237681','564397821','435879621','647395821','754398621','879324561'];
const clamp=(v,min,max,def)=>{const n=Number(v);return Number.isFinite(n)?Math.max(min,Math.min(max,n)):def};
const clone=v=>JSON.parse(JSON.stringify(v));
const read=(key,def)=>{try{const v=localStorage.getItem(key);return v?JSON.parse(v):def}catch(_){return def}};
const adv=window.__DYA_ADVANCED__;
if(!adv?.state?.teams){console.error('[DYA Team Builder] v1.4拡張本体がありません');return;}
const gameState=adv.state;
const pref=Object.assign({favorites:[],compare:[],slot:0,target:0,base:0,teamFilter:'all',sort:'name',search:'',onlyFavorites:false,allowDuplicates:false,theme:'balanced',lastStatus:''},read(PREF_KEY,{}));
pref.favorites=Array.isArray(pref.favorites)?pref.favorites:[];
pref.slot=clamp(pref.slot,0,11,0);pref.target=clamp(pref.target,0,20,0);pref.base=clamp(pref.base,0,11,0);
pref.compare=Array.isArray(pref.compare)?pref.compare.slice(0,2):[];
let host=null,ui=null,visible=false,destroyed=false,tapCount=0,lastPool=[];
const getBank=()=>read(BANK_KEY,null);
const cleanRow=row=>{let s=String(row||'');if(!s.includes('#'))return s;const p=s.split('#');while(p.length<5)p.push('');p[4]='2';return p.join('#')};
const rowName=row=>String(row||'').split('#')[0]||'選手';
function decodeDigit(c){if(c==='0')return 10;const n=parseInt(c,10);return Number.isFinite(n)?clamp(n,1,9,1):1;}
function parseStats(row){const p=String(row||'').split('#'),b=String(p[1]||'11111111111111'),q=String(p[2]||'111111111');return {bat:Array.from({length:13},(_,i)=>decodeDigit(b[i]||'1')),pit:Array.from({length:8},(_,i)=>decodeDigit(q[i]||'1'))};}
function bankValid(bank){return !!(bank&&Array.isArray(bank.teams)&&bank.teams.length>=12&&bank.teams.every(t=>Array.isArray(t.rows)&&t.rows.length>=21));}
function getProfile(slot){return gameState.teams[String(slot)]||null;}
function makeProfile(slot,base,name){
 const bank=getBank();if(!bankValid(bank))throw new Error('選手データベースが未取得です。ゲームを開き直して再読込してください。');
 const src=bank.teams[base]||bank.teams[0];
 const rows=src.rows.slice(0,21).map(cleanRow);
 const stats100=rows.map((r,i)=>clone(src.stats100?.[i]||parseStats(r)));
 const profile={name:String(name||'マイチーム').replace(/[\r\n#]/g,'').slice(0,24)||'マイチーム',base,rows,stats100,pitchOrder:DEFAULT_ORDER[base]||DEFAULT_ORDER[0],pitcher:8,lineup:Array.from({length:21},(_,i)=>i),sources:src.rows.slice(0,21).map((_,i)=>`stock:${base}:${i}`)};
 gameState.teams[String(slot)]=profile;return profile;
}
function ensureProfile(){let p=getProfile(pref.slot);if(!p)p=makeProfile(pref.slot,pref.base||pref.slot,TEAM_NAMES[pref.slot]+'・改');p.rows=Array.from({length:21},(_,i)=>cleanRow(p.rows?.[i]||''));p.stats100=Array.from({length:21},(_,i)=>{const old=p.stats100?.[i]||parseStats(p.rows[i]);return {bat:Array.from({length:13},(_,j)=>clamp(old?.bat?.[j]??10,1,100,10)),pit:Array.from({length:8},(_,j)=>clamp(old?.pit?.[j]??10,1,100,10))}});if(!Array.isArray(p.lineup)||p.lineup.length!==21||new Set(p.lineup).size!==21||p.lineup.some(v=>!Number.isInteger(v)||v<0||v>20))p.lineup=Array.from({length:21},(_,i)=>i);if(!Array.isArray(p.sources)||p.sources.length!==21)p.sources=Array(21).fill('');return p;}
function saveAll(message){
 const a=JSON.stringify(gameState),b=JSON.stringify(pref);
 localStorage.setItem(ADV_KEY,a);localStorage.setItem(PREF_KEY,b);
 const va=JSON.parse(localStorage.getItem(ADV_KEY)||'null'),vb=JSON.parse(localStorage.getItem(PREF_KEY)||'null');
 if(!va?.teams||!vb||!Array.isArray(vb.favorites))throw new Error('保存後の読み戻し検証に失敗しました');
 if(message)setStatus(message+'（端末に保存済み）');
}
function getPool(){
 const bank=getBank(),pool=[];
 if(bankValid(bank))for(let t=0;t<bank.teams.length;t++){const team=bank.teams[t];for(let i=0;i<Math.min(21,team.rows.length);i++){const row=cleanRow(team.rows[i]);if(!row.includes('#'))continue;pool.push({id:`stock:${t}:${i}`,originId:`stock:${t}:${i}`,name:rowName(row),teamId:t,team:team.name||TEAM_NAMES[t]||`Team ${t}`,index:i,row,stats:clone(team.stats100?.[i]||parseStats(row)),kind:'stock'});}}
 for(const [slot,profile0] of Object.entries(gameState.teams||{})){const p=profile0;if(!p||!Array.isArray(p.rows))continue;const t=Number(slot);for(let i=0;i<Math.min(21,p.rows.length);i++){const row=cleanRow(p.rows[i]);if(!row.includes('#'))continue;pool.push({id:`custom:${slot}:${i}`,originId:p.sources?.[i]||`custom:${slot}:${i}`,name:rowName(row),teamId:t,team:`自作：${p.name||TEAM_NAMES[t]}`,index:i,row,stats:clone(p.stats100?.[i]||parseStats(row)),kind:'custom'});}}
 return pool;
}
function currentPool(){
 const q=(ui.getElementById('search').value||'').trim().toLocaleLowerCase('ja');
 const filter=ui.getElementById('teamFilter').value,sort=ui.getElementById('sortBy').value,only=ui.getElementById('onlyFav').checked;
 let list=getPool().filter(p=>(!q||p.name.toLocaleLowerCase('ja').includes(q))&&(filter==='all'||(filter==='custom'?p.kind==='custom':p.teamId===Number(filter)))&&(!only||pref.favorites.includes(p.id)));
 const score=p=>{const a=p.stats.bat,b=p.stats.pit;switch(sort){case'power':return a[0]||0;case'speed':return a[3]||0;case'defense':return a.slice(4).reduce((x,y)=>x+y,0)/9;case'pitch':return b.reduce((x,y)=>x+y,0)/8;case'overall':return [...a,...b].reduce((x,y)=>x+y,0)/21;default:return 0}};
 if(sort==='name')list.sort((a,b)=>a.name.localeCompare(b.name,'ja'));else list.sort((a,b)=>score(b)-score(a)||a.name.localeCompare(b.name,'ja'));
 lastPool=list;return list;
}
function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=String(text);return n;}
function statSummary(p){const a=p.stats.bat,b=p.stats.pit;return `打力 ${a[0]} / 走力 ${a[3]} / 守備 ${Math.round(a.slice(4).reduce((x,y)=>x+y,0)/9)} / 投手 ${Math.round(b.reduce((x,y)=>x+y,0)/8)}`;}
function setStatus(message){pref.lastStatus=String(message);const n=ui?.getElementById('status');if(n)n.textContent=pref.lastStatus;}
function teamListRender(){
 const p0=getProfile(pref.slot),p=p0?ensureProfile():null,list=ui.getElementById('teamRoster');list.replaceChildren();
 if(!p){list.append(el('div','empty','この枠はまだ未作成です。先に「ベースから作成」を押してください。'));ui.getElementById('teamCount').textContent='0 / 21';return;}
 const lineup=Array.isArray(p.lineup)&&p.lineup.length===21?p.lineup:Array.from({length:21},(_,i)=>i);
 lineup.forEach((idx,order)=>{
  const card=el('div','member');card.dataset.index=String(idx);
  const n=el('span','memberNo',String(order+1).padStart(2,'0'));const info=el('div','memberInfo');const name=el('b','',rowName(p.rows[idx]));const src=p.sources?.[idx]||'';const sourceMatch=String(src).match(/^(stock|custom):(\d+):(\d+)$/);const sourceLabel=sourceMatch?(sourceMatch[1]==='stock'?`${TEAM_NAMES[Number(sourceMatch[2])]||'標準チーム'} ${Number(sourceMatch[3])+1}番`:`マイチーム${Number(sourceMatch[2])} ${Number(sourceMatch[3])+1}番`):src;const small=el('small','',src?`獲得元 ${sourceLabel}`:`登録枠 ${idx+1}`);info.append(name,small);const actions=el('div','memberActions');
  const up=el('button','tiny','▲');up.type='button';up.dataset.act='move';up.dataset.index=String(idx);up.dataset.dir='-1';up.disabled=order===0;
  const down=el('button','tiny','▼');down.type='button';down.dataset.act='move';down.dataset.index=String(idx);down.dataset.dir='1';down.disabled=order===20;
  const edit=el('button','tiny','編集');edit.type='button';edit.dataset.act='edit';edit.dataset.order=String(order);
  actions.append(up,down,edit);card.append(n,info,actions);list.append(card);
 });
 ui.getElementById('teamCount').textContent='21 / 21';
}
function candidatesRender(){
 const list=ui.getElementById('candidates');list.replaceChildren();const all=currentPool();
 ui.getElementById('candidateCount').textContent=`${all.length}人`;
 const frag=document.createDocumentFragment();
 all.slice(0,120).forEach(p=>{
  const card=el('div','candidate');const main=el('div','candidateInfo');main.append(el('b','',p.name),el('small','',`${p.team} ・ ${p.index+1}番`),el('small','candidateStats',statSummary(p)));
  const actions=el('div','candidateActions');
  const fav=el('button',pref.favorites.includes(p.id)?'tiny chosen':'tiny','☆');fav.type='button';fav.title='お気に入り';fav.dataset.act='favorite';fav.dataset.id=p.id;
  const cmp=el('button',pref.compare.includes(p.id)?'tiny chosen':'tiny','比較');cmp.type='button';cmp.dataset.act='compare';cmp.dataset.id=p.id;
  const pick=el('button','tiny pick','指名獲得');pick.type='button';pick.dataset.act='pick';pick.dataset.id=p.id;
  actions.append(fav,cmp,pick);card.append(main,actions);frag.append(card);
 });
 list.append(frag);if(all.length>120)list.append(el('div','hint',`表示は先頭120人までです。検索・チーム絞り込みで探してください。`));if(!all.length)list.append(el('div','empty','該当する選手がいません。'));
 renderCompare();
}
function renderCompare(){const box=ui.getElementById('compareBox');box.replaceChildren();if(!pref.compare.length){box.hidden=true;return;}box.hidden=false;const pool=getPool(),chosen=pref.compare.map(id=>pool.find(x=>x.id===id)).filter(Boolean);const head=el('b','','選手比較');box.append(head);const grid=el('div','compareGrid');chosen.forEach(p=>{const col=el('div','compareCol');col.append(el('strong','',p.name),el('small','',p.team),el('small','',statSummary(p)));grid.append(col)});box.append(grid);const clear=el('button','tiny','比較を解除');clear.type='button';clear.dataset.act='clearCompare';box.append(clear);}
function renderStats(){const hostNode=ui.getElementById('statEditor');hostNode.replaceChildren();const p=getProfile(pref.slot)?ensureProfile():null;if(!p){ui.getElementById('editPlayerName').value='';ui.getElementById('editPlayerName').disabled=true;hostNode.append(el('div','empty','チームを作成すると能力編集できます。'));return;}ui.getElementById('editPlayerName').disabled=false;const slot=clamp(pref.target,0,20,0),idx=clamp(p.lineup[slot]??slot,0,20,slot);ui.getElementById('editPlayerName').value=rowName(p.rows[idx]);const stats=p.stats100?.[idx]||parseStats(p.rows[idx]);const addGroup=(title,key,labels)=>{hostNode.append(el('div','statTitle',title));const grid=el('div','statGrid');labels.forEach((label,i)=>{const wrap=el('div','statItem');const top=el('div','statItemTop');top.append(el('label','',label));const num=el('input','statNum');num.type='number';num.min='1';num.max='100';num.step='1';num.value=String(stats[key][i]);const range=el('input','statRange');range.type='range';range.min='1';range.max='100';range.step='1';range.value=String(stats[key][i]);const update=(value,commit)=>{const v=clamp(value,1,100,10);num.value=String(v);range.value=String(v);p.stats100[idx][key][i]=v;if(commit){try{saveAll('能力を保存しました');adv.applyBoost?.()}catch(e){setStatus('保存失敗：'+e.message)}}};num.addEventListener('change',()=>update(num.value,true));range.addEventListener('input',()=>update(range.value,false));range.addEventListener('change',()=>update(range.value,true));top.append(num);wrap.append(top,range);grid.append(wrap)});hostNode.append(grid)};
 addGroup('打撃・走塁・守備','bat',BAT_LABELS);addGroup('投手能力','pit',PIT_LABELS);
}
function renderAll(){
 ui.getElementById('teamSlot').value=String(pref.slot);ui.getElementById('baseTeam').value=String(pref.base);ui.getElementById('teamName').value=getProfile(pref.slot)?.name||'';
 const target=ui.getElementById('targetSlot');target.replaceChildren();for(let i=0;i<21;i++){const opt=el('option','',`${String(i+1).padStart(2,'0')}番枠`);opt.value=String(i);target.append(opt)}target.value=String(pref.target);ui.getElementById('editPlayer').value=String(pref.target);
 ui.getElementById('onlyFav').checked=!!pref.onlyFavorites;ui.getElementById('allowDuplicates').checked=!!pref.allowDuplicates;ui.getElementById('teamFilter').value=pref.teamFilter||'all';ui.getElementById('sortBy').value=pref.sort||'name';ui.getElementById('search').value=pref.search||'';
 const p=getProfile(pref.slot);const starter=ui.getElementById('starterPitcher');starter.replaceChildren();if(p){for(let i=0;i<21;i++){const o=el('option','',`${String(i+1).padStart(2,'0')}　${rowName(p.rows[i])}`);o.value=String(i);starter.append(o)}starter.value=String(clamp(p.pitcher,0,20,8))}else{const o=el('option','','チーム作成後に選択');o.value='8';starter.append(o)}
 teamListRender();renderStats();candidatesRender();
}
function pickPlayer(id){
 const player=getPool().find(p=>p.id===id);if(!player)throw new Error('選手データが見つかりません');const p=ensureProfile(),slot=clamp(pref.target,0,20,0),idx=clamp(p.lineup[slot]??slot,0,20,slot);
 const origin=player.originId||player.id;if(!pref.allowDuplicates&&p.sources?.some((v,i)=>i!==idx&&v===origin))throw new Error('この選手はすでにチームにいます。重複獲得を許可すると複数登録できます。');
 p.rows[idx]=cleanRow(player.row);p.stats100[idx]=clone(player.stats);p.sources[idx]=origin;
 saveAll(`${player.name}を${idx+1}番枠に指名獲得`);teamListRender();renderStats();
}
function autoDraft(theme){
 const pool=getPool().filter(p=>p.kind==='stock');if(pool.length<21)throw new Error('選手データが不足しています');const metric=p=>{const a=p.stats.bat,b=p.stats.pit;if(theme==='power')return a[0]*1.25+a[1]*.35;if(theme==='speed')return a[3]*1.5+a[2]*.25;if(theme==='defense')return a.slice(4).reduce((x,y)=>x+y,0)/9;if(theme==='pitch')return b.reduce((x,y)=>x+y,0)/8;return [...a,...b].reduce((x,y)=>x+y,0)/21};
 let selected;if(theme==='random'){const bag=pool.slice();for(let i=bag.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[bag[i],bag[j]]=[bag[j],bag[i]];}selected=bag.slice(0,21)}else selected=pool.slice().sort((a,b)=>metric(b)-metric(a)).slice(0,21);const p=ensureProfile();p.rows=selected.map(x=>cleanRow(x.row));p.stats100=selected.map(x=>clone(x.stats));p.sources=selected.map(x=>x.originId||x.id);p.lineup=Array.from({length:21},(_,i)=>i);saveAll(`${theme==='random'?'ランダム':theme==='power'?'強打':theme==='speed'?'俊足':theme==='defense'?'守備重視':theme==='pitch'?'投手重視':'総合'}ドラフトを保存しました`);renderAll();
}
function moveLineup(index,dir){const p=ensureProfile(),line=p.lineup.slice(),pos=line.indexOf(index);if(pos<0)return;const next=pos+dir;if(next<0||next>=line.length)return;[line[pos],line[next]]=[line[next],line[pos]];p.lineup=line;saveAll('オーダー順を保存しました');teamListRender();}
function resetSlot(){if(!confirm(`枠${pref.slot}「${TEAM_NAMES[pref.slot]}」のカスタム編成を削除して標準チームに戻しますか。`))return;delete gameState.teams[String(pref.slot)];saveAll('標準チームに戻しました');renderAll();}
function assignSide(side){
 if(Number(window.is_online)!==0)throw new Error('独自チームはオフラインCPU戦専用です');if(Number(window.run_mode)!==2)throw new Error('ゲームのチーム選択画面で実行してください');if(!getProfile(pref.slot))throw new Error('先にこの枠へマイチームを作成してください');
 if(side==='left')window.team_l=pref.slot;else window.team_r=pref.slot;setStatus((side==='left'?'左':'右')+'チームに設定しました');
}
function playerCompareToggle(id){const i=pref.compare.indexOf(id);if(i>=0)pref.compare.splice(i,1);else{if(pref.compare.length>=2)pref.compare.shift();pref.compare.push(id)}saveAll();renderCompare();candidatesRender();}
function favoriteToggle(id){const i=pref.favorites.indexOf(id);if(i>=0)pref.favorites.splice(i,1);else pref.favorites.push(id);saveAll('お気に入りを保存しました');candidatesRender();}
function selfTest(){
 const checks=[],fail=[];const bank=getBank();checks.push(`選手DB ${bankValid(bank)?bank.teams.reduce((n,t)=>n+t.rows.length,0):0}人`);if(!bankValid(bank))fail.push('選手DB');
 try{const k='__dya_test_storage__';localStorage.setItem(k,'ok');if(localStorage.getItem(k)!=='ok')throw Error('readback');localStorage.removeItem(k);saveAll();const stored=JSON.parse(localStorage.getItem(ADV_KEY)||'null');if(!stored?.teams)throw Error('team save readback');checks.push('チーム保存・読み戻し OK')}catch(e){fail.push('端末ストレージ');}
 try{tapCount=0;const probe=document.createElement('button');probe.type='button';probe.dataset.act='__selftest';ui.append(probe);probe.click();probe.remove();if(tapCount!==1)throw Error('delegated click');checks.push('画面タップ経路 OK')}catch(e){fail.push('画面タップ経路')}
 try{const p=getProfile(pref.slot);if(p&&(!Array.isArray(p.rows)||p.rows.length!==21))throw Error('roster');checks.push('チーム枠 OK')}catch(e){fail.push('チーム枠')}
 const msg=fail.length?`自己検査：要確認 ${fail.join(' / ')}`:`自己検査 OK：${checks.join(' ・ ')}`;setStatus(msg);return {ok:!fail.length,checks,fail};
}
function buildUI(){
 host=document.createElement('div');host.id='dya-team-builder-host';host.style.cssText='position:fixed;inset:0;z-index:2147483001;pointer-events:none;';ui=host.attachShadow({mode:'open'});
 ui.innerHTML=`<style>
 :host{all:initial;font-family:Arial,"Noto Sans JP",sans-serif;color:#1d2b24}*{box-sizing:border-box}button,input,select{font:inherit}#launcher{position:fixed;left:9px;top:9px;pointer-events:auto;background:#204b38;color:#fff;border:2px solid #d5c89a;border-radius:3px;padding:8px 13px;font-weight:700;letter-spacing:.04em;box-shadow:0 1px 4px #0005;min-height:38px;touch-action:manipulation}#panel{position:fixed;left:8px;top:54px;pointer-events:auto;width:min(460px,calc(100vw - 16px));max-height:calc(100dvh - 64px);display:none;flex-direction:column;background:#e9e5d5;border:2px solid #234b37;border-radius:3px;box-shadow:0 4px 18px #0008;overflow:hidden;font-size:13px}#panel.open{display:flex}.head{display:flex;align-items:center;gap:8px;padding:8px 10px;background:#254b38;color:#fff;border-bottom:3px solid #c8b77c}.head strong{font-size:14px;letter-spacing:.06em;flex:1}.head small{font-size:9px;color:#e4d9b2}.head button{background:#e9e5d5;color:#173b2b;border:1px solid #d0c59f;border-radius:2px;min-width:30px;padding:3px 8px}.tabs{display:flex;background:#d4cfbb;border-bottom:1px solid #9e987f;padding:4px;gap:3px}.tabs button{flex:1;background:#eeeadd;border:1px solid #aaa58e;border-radius:2px;color:#283a30;padding:6px 3px;min-height:32px;font-weight:700}.tabs button.active{background:#315b43;color:#fff;border-color:#20402e}.body{padding:7px;overflow:auto;overscroll-behavior:contain;max-height:calc(100dvh - 160px)}.page{display:none}.page.active{display:block}.band{margin:0 0 7px;background:#f7f4e9;border:1px solid #b9b39d;border-left:4px solid #315b43;padding:7px}.band>h3{margin:0 0 6px;font-size:12px;color:#274634;letter-spacing:.03em}.grid2{display:grid;grid-template-columns:1fr 1fr;gap:6px}.row{display:flex;gap:5px;align-items:center}.row>*{min-width:0;flex:1}.label{display:block;font-size:11px;font-weight:700;color:#4c584d;margin:4px 0 3px}input,select{width:100%;min-height:32px;padding:5px 6px;background:#fffdf6;color:#1d2b24;border:1px solid #aaa48d;border-radius:2px}input[type=checkbox]{width:auto;min-height:auto;accent-color:#315b43}input[type=range]{padding:0;min-height:22px;accent-color:#315b43}button{touch-action:manipulation;cursor:pointer} .act{background:#315b43;color:white;border:1px solid #1c3929;border-radius:2px;padding:6px 8px;min-height:31px;font-weight:700}.act.alt{background:#e3ddc9;color:#243a2b;border-color:#a8a088}.act.warn{background:#9a473d;color:#fff;border-color:#74352e}.act:disabled{opacity:.4}.hint{font-size:10px;line-height:1.4;color:#657063;margin:5px 0}.status{padding:6px 9px;background:#1d392a;color:#e7e1c9;font-size:10px;min-height:29px;border-top:2px solid #bfae75;overflow-wrap:anywhere}.candidateList,.rosterList{display:flex;flex-direction:column;gap:3px;margin-top:6px}.candidate,.member{display:flex;align-items:center;gap:6px;background:#fffdf5;border:1px solid #c4bea8;padding:5px 6px;min-width:0}.candidateInfo,.memberInfo{display:flex;flex:1;min-width:0;flex-direction:column;gap:1px}.candidateInfo b,.memberInfo b{font-size:12px;color:#263b2e;overflow-wrap:anywhere}.candidateInfo small,.memberInfo small{font-size:9px;color:#687064}.candidateStats{font-variant-numeric:tabular-nums}.candidateActions,.memberActions{display:flex;gap:3px;align-items:center}.tiny{background:#ebe6d5;color:#2c3c30;border:1px solid #aaa38b;border-radius:2px;padding:4px 5px;min-height:29px;font-size:10px;font-weight:700;white-space:nowrap}.tiny.chosen{background:#d7e3d4;border-color:#315b43}.tiny.pick{background:#315b43;color:#fff;border-color:#203c2c}.memberNo{width:24px;text-align:center;font-size:11px;font-weight:700;color:#49624e;font-variant-numeric:tabular-nums}.empty{padding:12px;text-align:center;background:#f7f4e9;border:1px dashed #b9b39d;color:#6f756a;font-size:11px}.count{font-size:10px;font-weight:700;color:#315b43}.compare{margin-top:6px;border:1px solid #a49d83;background:#ede6ce;padding:6px}.compareGrid{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:5px 0}.compareCol{display:flex;flex-direction:column;gap:2px;background:#fffdf5;padding:5px;border:1px solid #c4bea8}.compareCol strong{font-size:11px}.compareCol small{font-size:9px}.statTitle{font-weight:700;font-size:11px;color:#294b36;border-bottom:1px solid #c0b99f;margin:8px 0 5px;padding-bottom:3px}.statGrid{display:grid;grid-template-columns:1fr 1fr;gap:4px}.statItem{background:#fffdf5;border:1px solid #c8c1aa;padding:4px;min-width:0}.statItemTop{display:grid;grid-template-columns:minmax(0,1fr) 53px;align-items:center;gap:4px}.statItem label{font-size:10px;font-weight:700}.statNum{min-height:27px;padding:3px;text-align:right;font-size:11px}.statRange{display:block;width:100%;margin-top:2px}.details{border:1px solid #b9b39d;margin-top:6px;background:#f7f4e9}.details summary{cursor:pointer;font-weight:700;font-size:11px;padding:7px;color:#31523d;background:#e3ddc9}.detailsContent{padding:7px}.hide{display:none!important}@media(max-width:560px){#panel{left:4px;top:51px;width:calc(100vw - 8px);max-height:calc(100dvh - 58px)}.body{padding:5px}.candidate,.member{padding:4px}.tiny{padding:4px 4px;font-size:9px}.statGrid{grid-template-columns:1fr 1fr}}@media(max-width:350px){.statGrid,.grid2{grid-template-columns:1fr}}
 </style>
 <button id="launcher" type="button">選手編成 ▾</button>
 <section id="panel" aria-label="選手編成メニュー">
  <header class="head"><strong>DYNAMITE BASEBALL　選手編成</strong><small>CLUBHOUSE</small><button id="close" type="button">閉じる</button></header>
  <nav class="tabs"><button class="active" data-page="players" type="button">選手名鑑</button><button data-page="team" type="button">マイチーム</button><button data-page="fun" type="button">ドラフト・機能</button></nav>
  <main class="body">
   <section class="page active" id="page-players">
    <div class="band"><h3>選手検索・指名獲得</h3><input id="search" placeholder="選手名を検索" autocomplete="off"><div class="grid2"><div><span class="label">所属チーム</span><select id="teamFilter"><option value="all">全チーム</option><option value="custom">マイチームの選手</option></select></div><div><span class="label">並び順</span><select id="sortBy"><option value="name">名前順</option><option value="power">打力順</option><option value="speed">走力順</option><option value="defense">守備順</option><option value="pitch">投手能力順</option><option value="overall">総合能力順</option></select></div></div><label class="label"><input id="onlyFav" type="checkbox"> お気に入りだけ表示</label><div class="row"><span class="count" id="candidateCount">0人</span><span class="hint">指名した選手は右のマイチーム枠へ登録</span></div><div id="candidates" class="candidateList"></div><div id="compareBox" class="compare" hidden></div></div>
    <details class="details"><summary>お気に入りの管理</summary><div class="detailsContent"><p class="hint">☆で登録した選手は端末内に保存され、次回も呼び出せます。</p><button class="act alt" data-act="showFavorites" type="button">お気に入り一覧を表示</button><button class="act alt" data-act="clearFavorites" type="button">お気に入りを全解除</button></div></details>
   </section>
   <section class="page" id="page-team">
    <div class="band"><h3>マイチーム作成・保存</h3><div class="grid2"><div><span class="label">使用するチーム枠</span><select id="teamSlot"></select></div><div><span class="label">初期チーム</span><select id="baseTeam"></select></div></div><span class="label">チーム名</span><input id="teamName" maxlength="24" placeholder="チーム名"><div class="row" style="margin-top:6px"><button class="act" id="createTeam" data-act="createTeam" type="button">ベースから作成</button><button class="act alt" id="resetTeam" data-act="resetTeam" type="button">標準に戻す</button></div><p class="hint">12枠のうち選択した1枠を自分の編成にします。試合の公平性に関わるためオフラインCPU戦のみ反映します。</p></div>
    <div class="band"><h3>選手を入れ替える</h3><div class="grid2"><div><span class="label">獲得先の打順・枠</span><select id="targetSlot"></select></div><div><span class="label">重複登録</span><label class="label"><input id="allowDuplicates" type="checkbox"> 同じ選手を複数登録</label></div></div><div class="row"><button class="act" data-act="toPlayers" type="button">選手名鑑から指名</button><button class="act alt" data-act="saveTeam" type="button">チーム保存</button></div><span class="label">先発投手</span><select id="starterPitcher"></select><div class="row" style="margin-top:5px"><button class="act alt" data-act="assignLeft" type="button">左チームへ</button><button class="act alt" data-act="assignRight" type="button">右チームへ</button></div><div class="row" style="margin-top:5px"><span class="count" id="teamCount">0 / 21</span><span class="hint">▲▼でオーダーを並べ替え</span></div><div id="teamRoster" class="rosterList"></div></div>
    <div class="band"><h3>選手能力調整　1〜100</h3><span class="label">編集対象</span><select id="editPlayer"></select><label class="label">選手名</label><input id="editPlayerName" maxlength="24" placeholder="選手名"><div id="statEditor"></div><p class="hint">数値入力とスライダーは連動します。変更は端末内に保存され、オフライン試合の能力計算に反映されます。</p></div>
    <details class="details"><summary>保存データのバックアップ</summary><div class="detailsContent"><button class="act alt" data-act="export" type="button">チームをバックアップ</button><button class="act alt" data-act="import" type="button">バックアップを読み込む</button><input type="file" id="importFile" accept="application/json" hidden><p class="hint">通常の利用では不要です。端末変更時などの予備用です。</p></div></details>
   </section>
   <section class="page" id="page-fun">
    <div class="band"><h3>ドラフト会議</h3><p class="hint">好きな選手を直接指名するほか、能力テーマ別のチームを一括作成できます。</p><span class="label">ドラフトテーマ</span><select id="draftTheme"><option value="balanced">総合バランス</option><option value="power">強打重視</option><option value="speed">俊足重視</option><option value="defense">守備重視</option><option value="pitch">投手能力重視</option><option value="random">ランダム編成</option></select><button class="act" data-act="draft" type="button" style="width:100%;margin-top:6px">21人を自動指名して作成</button></div>
    <div class="band"><h3>チーム遊び機能</h3><div class="row"><button class="act alt" data-act="shuffleOrder" type="button">打順をシャッフル</button><button class="act alt" data-act="reverseOrder" type="button">打順を反転</button></div><div class="row" style="margin-top:5px"><button class="act alt" data-act="maxAll" type="button">全選手の能力100</button><button class="act alt" data-act="normalAll" type="button">標準能力に戻す</button></div><div class="row" style="margin-top:5px"><button class="act alt" data-act="compareTop" type="button">能力上位選手を見る</button><button class="act alt" data-act="selfTest" type="button">動作テスト</button></div></div>
    <div class="band"><h3>追加機能・動作確認</h3><div class="row"><button class="act alt" data-act="showBase" type="button">100機能メニュー</button><button class="act alt" data-act="showAdvanced" type="button">CPU・魔球設定</button></div><p class="hint" id="storageInfo">このブラウザの保存領域を確認しています。</p><button class="act alt" data-act="selfTest" type="button">保存・タップ・選手データを検査</button><p class="hint">チーム・お気に入り・能力はこの端末のブラウザに保存されます。ゲーム標準機能だけで独自チームを読む仕組みではないため、独自チームを試合で使う時は拡張機能の読み込みが必要です。</p></div>
   </section>
  </main>
  <footer class="status" id="status">準備中</footer>
 </section>`;
 document.body.appendChild(host);
 const slot=ui.getElementById('teamSlot');for(let i=0;i<12;i++){const o=el('option','',`${String(i).padStart(2,'0')}　${TEAM_NAMES[i]}`);o.value=String(i);slot.append(o)}
 const base=ui.getElementById('baseTeam');for(let i=0;i<12;i++){const o=el('option','',TEAM_NAMES[i]);o.value=String(i);base.append(o)}
 const teamFilter=ui.getElementById('teamFilter');for(let i=0;i<12;i++){const o=el('option','',TEAM_NAMES[i]);o.value=String(i);teamFilter.append(o)}
 const edit=ui.getElementById('editPlayer');for(let i=0;i<21;i++){const o=el('option','',`${String(i+1).padStart(2,'0')}番枠`);o.value=String(i);edit.append(o)}
}
function bind(){
 ui.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;const act=b.dataset.act;if(!act){if(b.dataset.page){ui.querySelectorAll('[data-page]').forEach(x=>x.classList.toggle('active',x===b));ui.querySelectorAll('.page').forEach(x=>x.classList.toggle('active',x.id==='page-'+b.dataset.page));}return;}try{switch(act){
 case'__selftest':tapCount++;break;
 case'favorite':favoriteToggle(b.dataset.id);break;
 case'compare':playerCompareToggle(b.dataset.id);break;
 case'pick':pickPlayer(b.dataset.id);break;
 case'clearCompare':pref.compare=[];saveAll();renderCompare();break;
 case'move':moveLineup(Number(b.dataset.index),Number(b.dataset.dir));break;
 case'edit':pref.target=Number(b.dataset.order);ui.getElementById('targetSlot').value=String(pref.target);ui.getElementById('editPlayer').value=String(pref.target);renderStats();ui.querySelector('[data-page="team"]').click();break;
 case'toPlayers':ui.querySelector('[data-page="players"]').click();ui.getElementById('search').focus();break;
 case'createTeam':{const slot=Number(pref.slot),base=Number(pref.base);makeProfile(slot,base,ui.getElementById('teamName').value||'マイチーム');saveAll('チームを作成しました');renderAll();break;}
 case'resetTeam':resetSlot();break;
 case'saveTeam':{const p=ensureProfile();p.name=String(ui.getElementById('teamName').value||'マイチーム').replace(/[\r\n#]/g,'').slice(0,24)||'マイチーム';saveAll('チームを保存しました');break;}
 case'assignLeft':assignSide('left');break;case'assignRight':assignSide('right');break;
 case'draft':autoDraft(ui.getElementById('draftTheme').value);break;
 case'shuffleOrder':{const p=ensureProfile();for(let i=p.lineup.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[p.lineup[i],p.lineup[j]]=[p.lineup[j],p.lineup[i]];}saveAll('打順をシャッフルしました');teamListRender();break;}
 case'reverseOrder':{const p=ensureProfile();p.lineup=p.lineup.slice().reverse();saveAll('打順を反転しました');teamListRender();break;}
 case'maxAll':{const p=ensureProfile();p.stats100=p.stats100.map(()=>({bat:Array(13).fill(100),pit:Array(8).fill(100)}));saveAll('全選手の能力を100にしました');renderStats();adv.applyBoost?.();break;}
 case'normalAll':{const p=ensureProfile();p.stats100=p.rows.map(parseStats);saveAll('全選手を元の能力に戻しました');renderStats();adv.applyBoost?.();break;}
 case'compareTop':ui.querySelector('[data-page="players"]').click();ui.getElementById('sortBy').value='overall';candidatesRender();break;
 case'selfTest':selfTest();break;
 case'showBase':{visible=false;ui.getElementById('panel').classList.remove('open');const h=document.getElementById('dya-addon-host');if(h){h.style.display='block';window.__DYA_ADDONS_100__?.show?.()}else setStatus('100機能メニューが見つかりません');break;}
 case'showAdvanced':{visible=false;ui.getElementById('panel').classList.remove('open');const h=document.getElementById('dya-advanced-host');if(h){h.style.display='block';const panel=h.shadowRoot?.getElementById('panel'),launcher=h.shadowRoot?.getElementById('launcher');if(panel)panel.style.display='flex';if(launcher)launcher.style.display='none'}else setStatus('CPU・魔球設定が見つかりません');break;}
 case'showFavorites':ui.querySelector('[data-page="players"]').click();ui.getElementById('onlyFav').checked=true;pref.onlyFavorites=true;candidatesRender();break;
 case'clearFavorites':if(confirm('お気に入りをすべて解除しますか。')){pref.favorites=[];saveAll('お気に入りを解除しました');candidatesRender()}break;
 case'export':{const data={format:'DYA-TEAM-BUILDER',version:2,teams:gameState.teams,favorites:pref.favorites};const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='dya-my-teams-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);setStatus('バックアップを書き出しました');break;}
 case'import':ui.getElementById('importFile').click();break;
 }}catch(err){setStatus('操作エラー：'+(err?.message||err));console.error('[DYA Team Builder]',err)}});
 ui.addEventListener('change',e=>{const t=e.target;if(t.id==='teamSlot'){pref.slot=Number(t.value);pref.target=0;ui.getElementById('targetSlot').value='0';ui.getElementById('editPlayer').value='0';saveAll();renderAll()}else if(t.id==='baseTeam'){pref.base=Number(t.value);saveAll()}else if(t.id==='targetSlot'){pref.target=Number(t.value);ui.getElementById('editPlayer').value=t.value;renderStats();saveAll()}else if(t.id==='editPlayer'){pref.target=Number(t.value);ui.getElementById('targetSlot').value=t.value;renderStats();saveAll()}else if(t.id==='starterPitcher'){const p=getProfile(pref.slot);if(p){p.pitcher=Number(t.value);saveAll('先発投手を保存しました')}}else if(t.id==='editPlayerName'){const p=getProfile(pref.slot);if(p){const rowIndex=clamp(p.lineup?.[pref.target]??pref.target,0,20,pref.target);const parts=cleanRow(p.rows[rowIndex]).split('#');while(parts.length<5)parts.push('');parts[0]=String(t.value||'選手').replace(/[\r\n#]/g,'').slice(0,24)||'選手';p.rows[rowIndex]=parts.join('#');saveAll('選手名を保存しました');teamListRender();const starter=ui.getElementById('starterPitcher');if(starter.options[pref.target])starter.options[pref.target].text=`${String(pref.target+1).padStart(2,'0')}　${parts[0]}`}}else if(t.id==='teamName'){const p=getProfile(pref.slot);if(p){p.name=String(t.value||'マイチーム').replace(/[\r\n#]/g,'').slice(0,24);saveAll('チーム名を保存しました')}}else if(t.id==='allowDuplicates'){pref.allowDuplicates=t.checked;saveAll()}else if(t.id==='onlyFav'){pref.onlyFavorites=t.checked;saveAll();candidatesRender()}else if(t.id==='teamFilter'||t.id==='sortBy'){pref.teamFilter=ui.getElementById('teamFilter').value;pref.sort=ui.getElementById('sortBy').value;saveAll();candidatesRender()}else if(t.id==='importFile'){const file=t.files?.[0];if(!file)return;const fr=new FileReader();fr.onload=()=>{try{const data=JSON.parse(String(fr.result));if(data.format!=='DYA-TEAM-BUILDER'||!data.teams||typeof data.teams!=='object')throw new Error('バックアップ形式が違います');for(const [k,p] of Object.entries(data.teams)){if(!/^([0-9]|1[01])$/.test(k)||!Array.isArray(p.rows)||p.rows.length!==21)continue;gameState.teams[k]=p;}pref.favorites=Array.isArray(data.favorites)?data.favorites:pref.favorites;saveAll('バックアップを読み込みました');renderAll()}catch(err){setStatus('読み込み失敗：'+err.message)}};fr.readAsText(file);t.value=''}});
 ui.getElementById('search').addEventListener('input',e=>{pref.search=e.target.value;candidatesRender()});
 ui.getElementById('launcher').addEventListener('click',()=>{visible=!visible;ui.getElementById('panel').classList.toggle('open',visible)});
 ui.getElementById('close').addEventListener('click',()=>{visible=false;ui.getElementById('panel').classList.remove('open')});
}
function destroy(){destroyed=true;if(host?.parentNode)host.parentNode.removeChild(host);delete window.__DYA_TEAM_BUILDER__;}
function init(){
 if(!getBank()||!bankValid(getBank())){setStatus('選手DBが未保存です。起動時のデータ取得を確認してください')}else setStatus(`準備完了：${getBank().teams.reduce((n,t)=>n+t.rows.length,0)}人の選手データを読み込みました`);
 renderAll();const result=selfTest();ui.getElementById('storageInfo').textContent=`保存領域：${localStorage.getItem(ADV_KEY)?.length||0}文字 / 選手DB：${bankValid(getBank())?'12チーム・252人':'未取得'} / 自己検査：${result.ok?'OK':'要確認'}`;
}
buildUI();bind();
for(const id of ['dya-addon-host','dya-advanced-host']){const legacy=document.getElementById(id);if(legacy)legacy.style.display='none'}
init();
window.__DYA_TEAM_BUILDER__={version:'2.0.0',destroy,selfTest,save:saveAll,refresh:renderAll,diagnostics:()=>({version:'2.0.0',bankValid:bankValid(getBank()),players:getPool().length,customTeams:Object.keys(gameState.teams||{}),favorites:pref.favorites.length,storage:!!localStorage.getItem(ADV_KEY),visible})};
})();
