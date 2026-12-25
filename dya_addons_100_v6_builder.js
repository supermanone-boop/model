(()=>{
'use strict';
if(window.__DYA_TEAM_BUILDER__?.destroy)window.__DYA_TEAM_BUILDER__.destroy();
const ADV_KEY='dya_advanced_v1',PREF_KEY='dya_team_builder_v6',LEGACY_PREF_KEY='dya_team_builder_v4',BANK_KEY='dya_roster_bank_v1',LIB_KEY='dya_custom_team_library_v1';
const TEAM_NAMES=['エレファンツ','ファルコンズ','モンキーズ','ドッグス','シャークス','リザーズ','タートルズ','クロウズ','アリゲーターズ','ラビッツ','レパーズ','ライノス'];
const BAT_LABELS=['打力','打撃範囲','カット','走力','守備1','守備2','守備3','守備4','守備5','守備6','守備7','守備8','守備9'];
const PIT_LABELS=['球速','コントロール','スタミナ','スライダー','カーブ','フォーク','スクリュー','シュート'];
const DEFAULT_ORDER=['768395421','549387621','548379621','568397421','956873421','985347261','945237681','564397821','435879621','647395821','754398621','879324561'];
const REQUESTED_STARTERS=[['伊達','中堅'],['ヴェラスケス','遊撃'],['郷野','一塁'],['サザーランド','捕手'],['レノン','右翼'],['片倉','三塁'],['滝川','左翼'],['武嶋','二塁'],['南方','投手']];
const REQUESTED_RESERVES=['雑賀','笹原','渋谷','六反田'];
const REQUESTED_POSITION_ORDER='863295741';
const PRESET_MARK_PREFIX='dya_lineup_preset_v6_slot_';
const clamp=(v,min,max,def)=>{const n=Number(v);return Number.isFinite(n)?Math.max(min,Math.min(max,n)):def};
const clone=v=>JSON.parse(JSON.stringify(v));
const read=(key,def)=>{try{const v=localStorage.getItem(key);return v?JSON.parse(v):def}catch(_){return def}};
const adv=window.__DYA_ADVANCED__;
if(!adv?.state?.teams){console.error('[DYA Team Builder] v1.4拡張本体がありません');return;}
const gameState=adv.state;
const pref=Object.assign({favorites:[],compare:[],slot:0,target:0,base:0,teamFilter:'all',sort:'name',search:'',onlyFavorites:false,allowDuplicates:false,theme:'balanced',lastStatus:'',matchMemo:'',pageOverride:'auto',librarySelected:''},read('dya_team_builder_v2',{}),read(LEGACY_PREF_KEY,{}),read(PREF_KEY,{}));
pref.favorites=Array.isArray(pref.favorites)?pref.favorites:[];
pref.slot=clamp(pref.slot,0,11,0);pref.target=clamp(pref.target,0,20,0);pref.base=clamp(pref.base,0,11,0);
pref.compare=Array.isArray(pref.compare)?pref.compare.slice(0,2):[];
pref.leftSlot=clamp(pref.leftSlot??window.team_l,0,11,0);pref.rightSlot=clamp(pref.rightSlot??window.team_r,0,11,1);if(!['auto','lobby','login','myTeam','teamSelect','prep','room','match'].includes(pref.pageOverride))pref.pageOverride='auto';
let host=null,ui=null,visible=false,destroyed=false,tapCount=0,lastPool=[];
const tapHandlers=new WeakMap();
let pointerDown=null,lastPointerHandled=null,delegatedReady=false;
let libraryState=read(LIB_KEY,{format:'DYA-CUSTOM-TEAM-LIBRARY',version:1,teams:[]});
if(!libraryState||!Array.isArray(libraryState.teams))libraryState={format:'DYA-CUSTOM-TEAM-LIBRARY',version:1,teams:[]};
const getBank=()=>read(BANK_KEY,null);
const cleanRow=row=>{let s=String(row||'');if(!s.includes('#'))return s;const p=s.split('#');while(p.length<5)p.push('');p[4]='2';return p.join('#')};
const rowName=row=>String(row||'').split('#')[0]||'選手';
function decodeDigit(c){if(c==='0')return 10;const n=parseInt(c,10);return Number.isFinite(n)?clamp(n,1,9,1):1;}
function parseStats(row){const p=String(row||'').split('#'),b=String(p[1]||'11111111111111'),q=String(p[2]||'111111111');return {bat:Array.from({length:13},(_,i)=>decodeDigit(b[i]||'1')),pit:Array.from({length:8},(_,i)=>decodeDigit(q[i]||'1'))};}
function bankValid(bank){return !!(bank&&Array.isArray(bank.teams)&&bank.teams.length>=12&&bank.teams.every(t=>Array.isArray(t.rows)&&t.rows.length>=21));}
function getProfile(slot){return gameState.teams[String(slot)]||null;}
function makeProfileData(base,name){
 const bank=getBank();if(!bankValid(bank))throw new Error('選手データベースが未取得です。ゲームを開き直して再読込してください。');
 const src=bank.teams[base]||bank.teams[0],rows=src.rows.slice(0,21).map(cleanRow);
 return {name:String(name||'マイチーム').replace(/[\r\n#]/g,'').slice(0,24)||'マイチーム',base,rows,stats100:rows.map((r,i)=>clone(src.stats100?.[i]||parseStats(r))),pitchOrder:DEFAULT_ORDER[base]||DEFAULT_ORDER[0],pitcher:8,lineup:Array.from({length:21},(_,i)=>i),sources:src.rows.slice(0,21).map((_,i)=>`stock:${base}:${i}`)};
}
function makeProfile(slot,base,name){const profile=makeProfileData(base,name);gameState.teams[String(slot)]=profile;return profile;}
function sanitizeProfile(raw,fallbackName='カスタムチーム'){
 if(!raw||!Array.isArray(raw.rows)||raw.rows.length!==21)throw new Error('選手配列は21人分必要です');
 const rows=raw.rows.map(cleanRow);if(rows.some(r=>!r.includes('#')))throw new Error('選手データ行の形式が不正です');
 const base=clamp(raw.base,0,11,0);
 const stats100=Array.from({length:21},(_,i)=>{const st=raw.stats100?.[i]||parseStats(rows[i]);return {bat:Array.from({length:13},(_,j)=>clamp(st?.bat?.[j]??parseStats(rows[i]).bat[j],1,100,10)),pit:Array.from({length:8},(_,j)=>clamp(st?.pit?.[j]??parseStats(rows[i]).pit[j],1,100,10))}});
 const candidate=Array.isArray(raw.lineup)?raw.lineup.slice():[];
 const lineup=candidate.length===21&&candidate.every(Number.isInteger)&&candidate.every(n=>n>=0&&n<21)&&new Set(candidate).size===21?candidate:Array.from({length:21},(_,i)=>i);
 const order=String(raw.pitchOrder||DEFAULT_ORDER[base]);
 return {name:String(raw.name||fallbackName).replace(/[\r\n#]/g,'').slice(0,24)||fallbackName,base,rows,stats100,pitchOrder:/^[1-9]{9}$/.test(order)&&new Set(order).size===9?order:(DEFAULT_ORDER[base]||DEFAULT_ORDER[0]),pitcher:clamp(raw.pitcher,0,20,8),lineup,sources:Array.from({length:21},(_,i)=>String(raw.sources?.[i]||''))};
}
function createLibraryId(){return 'team-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,8);}
function saveLibrary(){const payload={format:'DYA-CUSTOM-TEAM-LIBRARY',version:1,teams:libraryState.teams};localStorage.setItem(LIB_KEY,JSON.stringify(payload));const check=JSON.parse(localStorage.getItem(LIB_KEY)||'null');if(check?.format!==payload.format||!Array.isArray(check.teams)||check.teams.length!==payload.teams.length)throw new Error('カスタムチーム保存の読み戻し検証に失敗しました');libraryState=check;}
function mutateLibrary(update){const before=clone(libraryState);try{update();saveLibrary();}catch(e){libraryState=before;throw e;}}
function findLibraryTeam(id=pref.librarySelected){return libraryState.teams.find(t=>t.id===id)||null;}
function libraryRender(){
 const select=ui?.getElementById('libraryTeamSelect');if(!select)return;
 const selected=pref.librarySelected;select.replaceChildren();
 const empty=el('option','','保存チームを選択');empty.value='';select.append(empty);
 libraryState.teams.forEach(t=>{const o=el('option','',`${t.name}（21人）`);o.value=t.id;select.append(o)});
 if(selected&&!findLibraryTeam(selected))pref.librarySelected='';select.value=pref.librarySelected||'';
 const item=findLibraryTeam();const name=ui.getElementById('libraryTeamName');if(name&&document.activeElement!==name)name.value=item?.name||'';
 const info=ui.getElementById('libraryInfo');if(info)info.textContent=`保存庫 ${libraryState.teams.length}チーム｜試合用の枠は12枠。保存庫から選んで枠へ読み込めます。`;
 const load=ui.getElementById('libraryLoad');if(load)load.disabled=!item;
 const dup=ui.getElementById('libraryDuplicate');if(dup)dup.disabled=!item;
 const del=ui.getElementById('libraryDelete');if(del)del.disabled=!item;
}
function libraryCreate(){
 if(libraryState.teams.length>=100)throw new Error('保存庫は最大100チームです。不要なチームを削除してください');
 const base=clamp(ui.getElementById('baseTeam').value,0,11,0),name=String(ui.getElementById('libraryTeamName').value||ui.getElementById('teamName').value||'新チーム').trim().replace(/[\r\n#]/g,'').slice(0,24)||'新チーム';
 const profile=makeProfileData(base,name),item={id:createLibraryId(),name,profile,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
 mutateLibrary(()=>{libraryState.teams.push(item)});pref.librarySelected=item.id;saveAll('カスタムチーム「'+name+'」を作成しました');libraryRender();setStatus('保存庫に新規チームを作成しました。試合用枠へ読み込むと使用できます。');
}
function librarySaveCurrent(){
 const p=getProfile(pref.slot);if(!p)throw new Error('先に現在の枠へチームを作成してください');
 const name=String(ui.getElementById('libraryTeamName').value||p.name||'カスタムチーム').trim().replace(/[\r\n#]/g,'').slice(0,24)||'カスタムチーム';
 const existing=findLibraryTeam(pref.librarySelected);if(!existing&&libraryState.teams.length>=100)throw new Error('保存庫は最大100チームです。不要なチームを削除してください');
 const snapshot=clone(p);let newId=pref.librarySelected;
 mutateLibrary(()=>{let item=findLibraryTeam(newId);if(!item){item={id:createLibraryId(),name,createdAt:new Date().toISOString()};libraryState.teams.push(item)}item.name=name;item.profile=sanitizeProfile(snapshot,name);item.profile.name=name;item.updatedAt=new Date().toISOString();newId=item.id});
 pref.librarySelected=newId;saveAll('現在の枠をカスタムチーム保存庫へ保存しました');libraryRender();
}
function libraryLoad(){
 const item=findLibraryTeam();if(!item)throw new Error('読み込む保存チームを選択してください');
 const slot=String(pref.slot),before=getProfile(pref.slot)?clone(getProfile(pref.slot)):null;
 try{gameState.teams[slot]=sanitizeProfile(clone(item.profile),item.name);gameState.teams[slot].name=item.name;saveAll(`「${item.name}」を枠${pref.slot+1}へ読み込みました`);adv.applyBoost?.();renderAll();libraryRender();}
 catch(e){if(before)gameState.teams[slot]=before;else delete gameState.teams[slot];try{saveAll()}catch(_){}throw e;}
}
function libraryDuplicate(){
 const src=findLibraryTeam();if(!src)throw new Error('複製する保存チームを選択してください');if(libraryState.teams.length>=100)throw new Error('保存庫は最大100チームです。不要なチームを削除してください');
 const name=(src.name+'（複製）').slice(0,24),copy={id:createLibraryId(),name,profile:sanitizeProfile(clone(src.profile),name),createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};copy.profile.name=name;
 mutateLibrary(()=>{libraryState.teams.push(copy)});pref.librarySelected=copy.id;saveAll('カスタムチームを複製しました');libraryRender();
}
function libraryDelete(){
 const item=findLibraryTeam();if(!item)throw new Error('削除する保存チームを選択してください');if(!confirm(`保存庫から「${item.name}」を削除しますか。試合用枠に読み込み済みのデータは変更しません。`))return;
 mutateLibrary(()=>{libraryState.teams=libraryState.teams.filter(t=>t.id!==item.id)});pref.librarySelected='';saveAll('保存庫のチームを削除しました');libraryRender();
}
function libraryRename(){
 const item=findLibraryTeam();if(!item)throw new Error('名前を変更する保存チームを選択してください');const name=String(ui.getElementById('libraryTeamName').value||'').trim().replace(/[\r\n#]/g,'').slice(0,24);if(!name)throw new Error('チーム名を入力してください');
 mutateLibrary(()=>{const target=libraryState.teams.find(t=>t.id===item.id);target.name=name;target.profile=sanitizeProfile(target.profile,name);target.profile.name=name;target.updatedAt=new Date().toISOString()});saveAll('保存チーム名を変更しました');libraryRender();
}
function libraryExport(){
 const data={format:'DYA-CUSTOM-TEAM-LIBRARY',version:1,exportedAt:new Date().toISOString(),teams:libraryState.teams};const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='dya-custom-team-library.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);setStatus('カスタムチーム保存庫を書き出しました');
}
function libraryImportFile(file){
 return new Promise((resolve,reject)=>{if(!file){resolve(0);return}const reader=new FileReader();reader.onerror=()=>reject(new Error('ファイルを読み込めませんでした'));reader.onload=()=>{try{const data=JSON.parse(String(reader.result));if(data?.format!=='DYA-CUSTOM-TEAM-LIBRARY'||!Array.isArray(data.teams))throw new Error('保存庫バックアップ形式が違います');if(data.teams.length>100||libraryState.teams.length+data.teams.length>100)throw new Error('保存庫の上限100チームを超えます。先に不要なチームを削除してください');const items=data.teams.map((t,i)=>{const name=String(t.name||t.profile?.name||`チーム${i+1}`).replace(/[\r\n#]/g,'').slice(0,24)||`チーム${i+1}`;return {id:createLibraryId(),name,profile:sanitizeProfile(t.profile,name),createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()}});mutateLibrary(()=>{libraryState.teams=[...libraryState.teams,...items]});resolve(items.length)}catch(e){reject(e)}};reader.readAsText(file)});
}
function applyRequestedOrder(force=false){
 const bank=getBank();if(!bankValid(bank))throw new Error('標準選手DBが未取得です');
 const wanted=[...REQUESTED_STARTERS.map(x=>x[0]),...REQUESTED_RESERVES],found=new Map(wanted.map(n=>[n,[]]));
 bank.teams.forEach((team,teamIndex)=>team.rows.slice(0,21).forEach((raw,index)=>{const n=String(raw||'').split('#')[0].trim().normalize('NFKC').replace(/[\s　]/g,'');for(const name of wanted)if(n===name.normalize('NFKC').replace(/[\s　]/g,''))found.get(name).push({row:raw,teamIndex,index})}));
 const missing=wanted.filter(n=>!found.get(n).length),duplicates=wanted.filter(n=>found.get(n).length>1);if(missing.length)throw new Error('選手DBに見つからない選手：'+missing.join('、'));if(duplicates.length)throw new Error('同名選手が重複：'+duplicates.join('、'));
 const slot=pref.slot,marker=PRESET_MARK_PREFIX+slot;if(!force&&localStorage.getItem(marker)==='done')return `枠${slot+1}は指定オーダー適用済み`;
 const previous=getProfile(slot)?clone(getProfile(slot)):null,base=clamp(pref.base||slot,0,11,0),profile=previous?sanitizeProfile(previous):makeProfileData(base,TEAM_NAMES[slot]+'・改');
 wanted.forEach((name,i)=>{const src=found.get(name)[0];profile.rows[i]=cleanRow(src.row);profile.stats100[i]=parseStats(src.row);profile.sources[i]=`stock:${src.teamIndex}:${src.index}`});
 profile.pitchOrder=REQUESTED_POSITION_ORDER;profile.pitcher=8;
 const old=Array.isArray(profile.lineup)&&profile.lineup.length===21&&new Set(profile.lineup).size===21?profile.lineup.slice():Array.from({length:21},(_,i)=>i);
 profile.lineup=[...Array.from({length:13},(_,i)=>i),...old.filter(i=>i>=13)];
 try{gameState.teams[String(slot)]=profile;saveAll('指定オーダーを保存しました');const chk=JSON.parse(localStorage.getItem(ADV_KEY)||'null')?.teams?.[String(slot)];if(!chk||wanted.some((n,i)=>String(chk.rows?.[i]||'').split('#')[0].trim().normalize('NFKC')!==n.normalize('NFKC'))||chk.pitchOrder!==REQUESTED_POSITION_ORDER||chk.pitcher!==8)throw new Error('指定オーダー保存後の照合に失敗');localStorage.setItem(marker,'done');adv.applyBoost?.();renderAll();return '指定スタメン9人・投手控え4人を反映しました';}
 catch(e){if(previous)gameState.teams[String(slot)]=previous;else delete gameState.teams[String(slot)];try{saveAll()}catch(_){}throw e;}
}
function swapOrder(from,to){const p=ensureProfile(),a=clamp(from,0,20,0),b=clamp(to,0,20,0);if(a===b)return;const line=p.lineup.slice();[line[a],line[b]]=[line[b],line[a]];p.lineup=line;saveAll(`${a+1}番枠と${b+1}番枠を入れ替えました`);teamListRender();}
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
 ui.getElementById('teamCount').textContent='21 / 21';wireButtons();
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
 renderCompare();wireButtons();
}
function renderCompare(){const box=ui.getElementById('compareBox');box.replaceChildren();if(!pref.compare.length){box.hidden=true;return;}box.hidden=false;const pool=getPool(),chosen=pref.compare.map(id=>pool.find(x=>x.id===id)).filter(Boolean);const head=el('b','','選手比較');box.append(head);const grid=el('div','compareGrid');chosen.forEach(p=>{const col=el('div','compareCol');col.append(el('strong','',p.name),el('small','',p.team),el('small','',statSummary(p)));grid.append(col)});box.append(grid);const clear=el('button','tiny','比較を解除');clear.type='button';clear.dataset.act='clearCompare';box.append(clear);}
function renderStats(){const hostNode=ui.getElementById('statEditor');hostNode.replaceChildren();const p=getProfile(pref.slot)?ensureProfile():null;if(!p){ui.getElementById('editPlayerName').value='';ui.getElementById('editPlayerName').disabled=true;hostNode.append(el('div','empty','チームを作成すると能力編集できます。'));return;}ui.getElementById('editPlayerName').disabled=false;const slot=clamp(pref.target,0,20,0),idx=clamp(p.lineup[slot]??slot,0,20,slot);ui.getElementById('editPlayerName').value=rowName(p.rows[idx]);const stats=p.stats100?.[idx]||parseStats(p.rows[idx]);const addGroup=(title,key,labels)=>{hostNode.append(el('div','statTitle',title));const grid=el('div','statGrid');labels.forEach((label,i)=>{const wrap=el('div','statItem');const top=el('div','statItemTop');top.append(el('label','',label));const num=el('input','statNum');num.type='number';num.min='1';num.max='100';num.step='1';num.value=String(stats[key][i]);const range=el('input','statRange');range.type='range';range.min='1';range.max='100';range.step='1';range.value=String(stats[key][i]);const update=(value,commit)=>{const v=clamp(value,1,100,10);num.value=String(v);range.value=String(v);p.stats100[idx][key][i]=v;if(commit){try{saveAll('能力を保存しました');adv.applyBoost?.()}catch(e){setStatus('保存失敗：'+e.message)}}};num.addEventListener('change',()=>update(num.value,true));range.addEventListener('input',()=>update(range.value,false));range.addEventListener('change',()=>update(range.value,true));top.append(num);wrap.append(top,range);grid.append(wrap)});hostNode.append(grid)};
 addGroup('打撃・走塁・守備','bat',BAT_LABELS);addGroup('投手能力','pit',PIT_LABELS);
}
function renderAll(){
 ui.getElementById('teamSlot').value=String(pref.slot);ui.getElementById('baseTeam').value=String(pref.base);ui.getElementById('teamName').value=getProfile(pref.slot)?.name||'';ui.getElementById('positionOrder').value=getProfile(pref.slot)?.pitchOrder||DEFAULT_ORDER[pref.slot]||DEFAULT_ORDER[0];
 const target=ui.getElementById('targetSlot');target.replaceChildren();for(let i=0;i<21;i++){const opt=el('option','',`${String(i+1).padStart(2,'0')}番枠`);opt.value=String(i);target.append(opt)}target.value=String(pref.target);ui.getElementById('editPlayer').value=String(pref.target);
 ui.getElementById('onlyFav').checked=!!pref.onlyFavorites;ui.getElementById('allowDuplicates').checked=!!pref.allowDuplicates;ui.getElementById('teamFilter').value=pref.teamFilter||'all';ui.getElementById('sortBy').value=pref.sort||'name';ui.getElementById('search').value=pref.search||'';
 const p=getProfile(pref.slot);const starter=ui.getElementById('starterPitcher');starter.replaceChildren();if(p){for(let i=0;i<21;i++){const o=el('option','',`${String(i+1).padStart(2,'0')}　${rowName(p.rows[i])}`);o.value=String(i);starter.append(o)}starter.value=String(clamp(p.pitcher,0,20,8))}else{const o=el('option','','チーム作成後に選択');o.value='8';starter.append(o)}
 teamListRender();renderStats();candidatesRender();renderContext();libraryRender();wireButtons();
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
function resetSlot(){if(!confirm(`枠${pref.slot}「${TEAM_NAMES[pref.slot]}」のカスタム編成を削除して標準チームに戻しますか。`))return;delete gameState.teams[String(pref.slot)];saveAll('標準チームに戻しました');adv.restore?.();adv.applyBoost?.();renderAll();}
function assignSide(side,slotOverride){
 const slot=clamp(slotOverride??pref.slot,0,11,pref.slot);
 if(Number(window.is_online)!==0)throw new Error('独自チームはオフラインCPU戦専用です');
 if(Number(window.run_mode)!==56)throw new Error('ゲームのチーム選択画面（run_mode 56）で実行してください');
 if(!getProfile(slot))throw new Error('先に選択した枠へマイチームを作成してください');
 if(side==='left'){window.team_l=slot;pref.leftSlot=slot;}else{window.team_r=slot;pref.rightSlot=slot;}
 saveAll();setStatus((side==='left'?'左':'右')+'チームに「'+(getProfile(slot)?.name||TEAM_NAMES[slot])+'」を設定しました');renderContext();
}
function playerCompareToggle(id){const i=pref.compare.indexOf(id);if(i>=0)pref.compare.splice(i,1);else{if(pref.compare.length>=2)pref.compare.shift();pref.compare.push(id)}saveAll();renderCompare();candidatesRender();}
function favoriteToggle(id){const i=pref.favorites.indexOf(id);if(i>=0)pref.favorites.splice(i,1);else pref.favorites.push(id);saveAll('お気に入りを保存しました');candidatesRender();}
function selectPage(page){
 const allowed=['players','team','fun','match','settings'];if(!allowed.includes(page))page='players';
 ui.querySelectorAll('.tabs [data-page]').forEach(b=>b.classList.toggle('active',b.dataset.page===page));
 ui.querySelectorAll('.page').forEach(elm=>elm.classList.toggle('active',elm.id==='page-'+page));
 pref.activePage=page;
}
function dispatchAction(act,b){
 try{switch(act){
 case'openManager':visible=true;ui.getElementById('panel').classList.add('open');selectPage(b.dataset.page||'team');break;
 case'openPlayers':visible=true;ui.getElementById('panel').classList.add('open');selectPage('players');break;
 case'openTeam':visible=true;ui.getElementById('panel').classList.add('open');selectPage('team');break;
 case'openFun':visible=true;ui.getElementById('panel').classList.add('open');selectPage('fun');break;
 case'openMatch':visible=true;ui.getElementById('panel').classList.add('open');selectPage('match');renderMatch();break;
 case'refreshPage':refreshPageDisplay(true);setStatus('画面判定を更新しました：'+pageLabel(currentPage));break;
 case'favorite':favoriteToggle(b.dataset.id);break;
 case'compare':playerCompareToggle(b.dataset.id);break;
 case'pick':pickPlayer(b.dataset.id);break;
 case'applyRequestedOrder':{const msg=applyRequestedOrder(true);ui.getElementById('requestedOrderStatus').textContent=msg;break;}
 case'libraryCreate':libraryCreate();break;
 case'librarySaveCurrent':librarySaveCurrent();break;
 case'libraryLoad':libraryLoad();break;
 case'libraryDuplicate':libraryDuplicate();break;
 case'libraryDelete':libraryDelete();break;
 case'libraryRename':libraryRename();break;
 case'libraryExport':libraryExport();break;
 case'libraryImport':ui.getElementById('libraryImportFile').click();break;
 case'swapOrder':swapOrder(Number(ui.getElementById('swapFrom').value),Number(ui.getElementById('swapTo').value));break;
 case'clearCompare':pref.compare=[];saveAll();renderCompare();break;
 case'move':moveLineup(Number(b.dataset.index),Number(b.dataset.dir));break;
 case'edit':pref.target=Number(b.dataset.order);ui.getElementById('targetSlot').value=String(pref.target);ui.getElementById('editPlayer').value=String(pref.target);renderStats();selectPage('team');break;
 case'toPlayers':selectPage('players');ui.getElementById('search').focus();break;
 case'createTeam':{const slot=Number(pref.slot),base=Number(pref.base);makeProfile(slot,base,ui.getElementById('teamName').value||'マイチーム');saveAll('チームを作成しました');renderAll();break;}
 case'resetTeam':resetSlot();break;
 case'saveTeam':{const p=ensureProfile();p.name=String(ui.getElementById('teamName').value||'マイチーム').replace(/[\r\n#]/g,'').slice(0,24)||'マイチーム';saveAll('チームを保存しました');renderContext();break;}
 case'assignLeft':assignSide('left',pref.slot);break;
 case'assignRight':assignSide('right',pref.slot);break;
 case'assignLeftSelected':assignSide('left',Number(ui.getElementById('leftTeamSlot').value));break;
 case'assignRightSelected':assignSide('right',Number(ui.getElementById('rightTeamSlot').value));break;
 case'draft':autoDraft(ui.getElementById('draftTheme').value);break;
 case'shuffleOrder':{const p=ensureProfile();for(let i=p.lineup.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[p.lineup[i],p.lineup[j]]=[p.lineup[j],p.lineup[i]];}saveAll('打順をシャッフルしました');teamListRender();break;}
 case'reverseOrder':{const p=ensureProfile();p.lineup=p.lineup.slice().reverse();saveAll('打順を反転しました');teamListRender();break;}
 case'maxAll':{const p=ensureProfile();p.stats100=p.stats100.map(()=>({bat:Array(13).fill(100),pit:Array(8).fill(100)}));saveAll('全選手の能力を100にしました');renderStats();adv.applyBoost?.();break;}
 case'normalAll':{const p=ensureProfile();p.stats100=p.rows.map(parseStats);saveAll('全選手を標準能力に戻しました');renderStats();adv.applyBoost?.();break;}
 case'compareTop':selectPage('players');ui.getElementById('sortBy').value='overall';candidatesRender();break;
 case'selfTest':{const r=selfTest();ui.getElementById('testResults').textContent=(r.ok?'PASS':'CHECK')+'：'+r.checks.join(' / ')+(r.fail.length?'\n未通過：'+r.fail.join(' / '):'');break;}
 case'showBase':{visible=false;ui.getElementById('panel').classList.remove('open');const h=document.getElementById('dya-addon-host');if(h){h.style.display='block';window.__DYA_ADDONS_100__?.show?.()}else setStatus('100機能メニューが見つかりません');break;}
 case'showAdvanced':{visible=false;ui.getElementById('panel').classList.remove('open');const h=document.getElementById('dya-advanced-host');if(h){h.style.display='block';const panel=h.shadowRoot?.getElementById('panel'),launcher=h.shadowRoot?.getElementById('launcher');if(panel)panel.style.display='flex';if(launcher)launcher.style.display='none'}else setStatus('CPU・魔球設定が見つかりません');break;}
 case'showFavorites':selectPage('players');ui.getElementById('onlyFav').checked=true;pref.onlyFavorites=true;candidatesRender();break;
 case'clearFavorites':if(confirm('お気に入りをすべて解除しますか。')){pref.favorites=[];saveAll('お気に入りを解除しました');candidatesRender()}break;
 case'export':{const data={format:'DYA-TEAM-BUILDER',version:3,teams:gameState.teams,favorites:pref.favorites};const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='dya-my-teams-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);setStatus('バックアップを書き出しました');break;}
 case'import':ui.getElementById('importFile').click();break;
 case'saveMemo':pref.matchMemo=ui.getElementById('matchMemo').value;saveAll('試合メモを保存しました');break;
 case'clearMemo':if(confirm('試合メモを消去しますか。')){pref.matchMemo='';ui.getElementById('matchMemo').value='';saveAll('試合メモを消去しました')}break;
 }}catch(err){setStatus('操作エラー：'+(err?.message||err));console.error('[DYA Team Builder]',err)}
}
function findActionButton(e){
 const path=typeof e.composedPath==='function'?e.composedPath():[];
 for(const n of path){if(n&&n.nodeType===1&&n.tagName==='BUTTON'&&tapHandlers.has(n))return n}
 let n=e.target;if(n?.nodeType!==1)n=n?.parentElement;const b=n?.closest?.('button');return b&&tapHandlers.has(b)?b:null;
}
function invokeTap(button,event){
 const handler=tapHandlers.get(button);if(!handler||button.disabled||button.getAttribute?.('aria-disabled')==='true')return false;
 tapCount++;button.classList.add('tapFlash');setStatus('操作受信 '+tapCount+'：'+String(button.textContent||button.id||'操作').trim().slice(0,28));
 try{handler(event)}catch(err){setStatus('操作エラー：'+(err?.message||err));console.error('[DYA Team Builder]',err)}
 setTimeout(()=>button.classList.remove('tapFlash'),130);return true;
}
function bindTap(node,handler){if(!node)return;tapHandlers.set(node,handler);node.__dyaTapBound=true;}
function bindOneButton(b){if(tapHandlers.has(b))return;b.__dyaMapped=true;bindTap(b,()=>dispatchAction(b.dataset.act,b));}
function wireButtons(){if(!ui)return;ui.querySelectorAll('button[data-act]').forEach(bindOneButton)}
function installDelegatedInput(){
 if(delegatedReady)return;delegatedReady=true;
 ui.addEventListener('pointerdown',e=>{const b=findActionButton(e);if(!b||b.disabled||e.button!==undefined&&e.button!==0)return;pointerDown={id:e.pointerId,button:b,time:Date.now()};b.classList.add('tapFlash')},true);
 ui.addEventListener('pointercancel',e=>{if(pointerDown&&pointerDown.id===e.pointerId){pointerDown.button.classList.remove('tapFlash');pointerDown=null}},true);
 ui.addEventListener('pointerup',e=>{const b=findActionButton(e),down=pointerDown;if(!b||!down||down.button!==b||down.id!==e.pointerId)return;pointerDown=null;if(e.button!==undefined&&e.button!==0)return;lastPointerHandled={button:b,time:Date.now()};e.preventDefault?.();e.stopPropagation?.();e.stopImmediatePropagation?.();invokeTap(b,e)},true);
 ui.addEventListener('click',e=>{const b=findActionButton(e);if(!b)return;if(lastPointerHandled&&lastPointerHandled.button===b&&Date.now()-lastPointerHandled.time<900){e.preventDefault?.();e.stopPropagation?.();e.stopImmediatePropagation?.();return}if(e.detail>0&&e.isTrusted&&('PointerEvent'in window)){/* pointer sequence was unavailable; use the trusted click fallback */}invokeTap(b,e)},true);
 if(!('PointerEvent'in window)){
  let touchDown=null;ui.addEventListener('touchstart',e=>{touchDown=findActionButton(e)}, {capture:true,passive:true});
  ui.addEventListener('touchend',e=>{const b=findActionButton(e);if(!b||b!==touchDown)return;touchDown=null;lastPointerHandled={button:b,time:Date.now()};e.preventDefault?.();e.stopPropagation?.();e.stopImmediatePropagation?.();invokeTap(b,e)},{capture:true,passive:false});
 }
}
function listenChange(id,fn){const n=ui.getElementById(id);if(n)n.addEventListener('change',e=>{e.stopPropagation();try{fn(n,e)}catch(err){setStatus('入力エラー：'+(err?.message||err));console.error('[DYA Team Builder]',err)}})}
function bind(){
 installDelegatedInput();wireButtons();
 ui.querySelectorAll('button[data-page]').forEach(b=>{if(b.__dyaPageBound)return;b.__dyaPageBound=true;bindTap(b,()=>selectPage(b.dataset.page))});
 const launcher=ui.getElementById('launcher');bindTap(launcher,()=>{visible=!visible;ui.getElementById('panel').classList.toggle('open',visible);setStatus(visible?'メニューを開きました':'メニューを閉じました')});
 const close=ui.getElementById('close');bindTap(close,()=>{visible=false;ui.getElementById('panel').classList.remove('open');setStatus('メニューを閉じました')});
 const search=ui.getElementById('search');search.addEventListener('input',()=>{pref.search=search.value;candidatesRender()});
 listenChange('teamSlot',n=>{pref.slot=Number(n.value);pref.target=0;ui.getElementById('targetSlot').value='0';ui.getElementById('editPlayer').value='0';saveAll();renderAll()});
 listenChange('baseTeam',n=>{pref.base=Number(n.value);saveAll()});
 listenChange('targetSlot',n=>{pref.target=Number(n.value);ui.getElementById('editPlayer').value=n.value;renderStats();saveAll()});
 listenChange('editPlayer',n=>{pref.target=Number(n.value);ui.getElementById('targetSlot').value=n.value;renderStats();saveAll()});
 listenChange('starterPitcher',n=>{const p=getProfile(pref.slot);if(p){p.pitcher=Number(n.value);saveAll('先発投手を保存しました')}});
 listenChange('positionOrder',n=>{const p=getProfile(pref.slot);const v=String(n.value||'').trim();if(!p)return;if(!/^[1-9]{9}$/.test(v)||new Set(v).size!==9){n.value=p.pitchOrder||DEFAULT_ORDER[pref.slot]||DEFAULT_ORDER[0];setStatus('守備配置コードは1〜9を各1回使う9桁です');return}p.pitchOrder=v;saveAll('守備配置コードを保存しました');adv.applyBoost?.()});
 listenChange('libraryTeamSelect',n=>{pref.librarySelected=n.value;saveAll();libraryRender()});
 listenChange('libraryImportFile',n=>{const file=n.files?.[0];if(!file)return;libraryImportFile(file).then(count=>{pref.librarySelected=libraryState.teams.at(-1)?.id||'';saveAll(`${count}チームを保存庫へ読み込みました`);libraryRender()}).catch(e=>setStatus('保存庫読み込み失敗：'+e.message)).finally(()=>{n.value=''})});
 listenChange('editPlayerName',n=>{const p=getProfile(pref.slot);if(p){const rowIndex=clamp(p.lineup?.[pref.target]??pref.target,0,20,pref.target);const parts=cleanRow(p.rows[rowIndex]).split('#');while(parts.length<5)parts.push('');parts[0]=String(n.value||'選手').replace(/[\r\n#]/g,'').slice(0,24)||'選手';p.rows[rowIndex]=parts.join('#');saveAll('選手名を保存しました');teamListRender();const starter=ui.getElementById('starterPitcher');if(starter.options[pref.target])starter.options[pref.target].text=`${String(pref.target+1).padStart(2,'0')}　${parts[0]}`}});
 listenChange('teamName',n=>{const p=getProfile(pref.slot);if(p){p.name=String(n.value||'マイチーム').replace(/[\r\n#]/g,'').slice(0,24);saveAll('チーム名を保存しました');renderContext()}});
 listenChange('allowDuplicates',n=>{pref.allowDuplicates=n.checked;saveAll()});
 listenChange('onlyFav',n=>{pref.onlyFavorites=n.checked;saveAll();candidatesRender()});
 listenChange('teamFilter',()=>{pref.teamFilter=ui.getElementById('teamFilter').value;saveAll();candidatesRender()});
 listenChange('sortBy',()=>{pref.sort=ui.getElementById('sortBy').value;saveAll();candidatesRender()});
 listenChange('leftTeamSlot',n=>{pref.leftSlot=Number(n.value);saveAll()});listenChange('rightTeamSlot',n=>{pref.rightSlot=Number(n.value);saveAll()});listenChange('pageOverride',n=>{pref.pageOverride=n.value;saveAll();refreshPageDisplay(true)});
 listenChange('importFile',n=>{const file=n.files?.[0];if(!file)return;const fr=new FileReader();fr.onload=()=>{try{const data=JSON.parse(String(fr.result));if(data.format!=='DYA-TEAM-BUILDER'||!data.teams||typeof data.teams!=='object')throw new Error('バックアップ形式が違います');const imported={};for(const [k,p] of Object.entries(data.teams)){if(!/^([0-9]|1[01])$/.test(k))continue;imported[k]=sanitizeProfile(p,p?.name||TEAM_NAMES[Number(k)]+'・改')}const before=clone(gameState.teams),oldFav=pref.favorites.slice();try{for(const [k,p] of Object.entries(imported))gameState.teams[k]=p;if(Array.isArray(data.favorites))pref.favorites=data.favorites.filter(x=>typeof x==='string').slice(0,1000);saveAll('バックアップを読み込みました');renderAll()}catch(e){gameState.teams=before;pref.favorites=oldFav;try{saveAll()}catch(_){}throw e}}catch(err){setStatus('読み込み失敗：'+err.message)}};fr.readAsText(file);n.value=''});
}
function pageLabel(page){return ({lobby:'メニュー / 通常画面',login:'ログイン・登録画面',myTeam:'マイチーム画面',teamSelect:'チーム選択画面',prep:'試合準備画面',room:'ルーム設定画面',match:'試合中'})[page]||'画面判定中'}
function isVisible(node){if(!node)return false;const st=window.getComputedStyle?getComputedStyle(node):null;const r=node.getBoundingClientRect?.();return (!st||st.display!=='none'&&st.visibility!=='hidden')&&(!r||r.width>0&&r.height>0)}
function detectPage(){
 if(pref.pageOverride&&pref.pageOverride!=='auto')return pref.pageOverride;
 const mode=Number(window.run_mode);
 if(mode===10)return 'match';
 if(mode===56||mode===2)return 'teamSelect';
 if(mode===81)return 'login';
 if(mode===3)return 'prep';
 if(mode===9)return 'room';
 const pass=Array.from(document.querySelectorAll('input[type="password"]')).some(isVisible);
 const visibleText=String(document.body?.innerText||'').replace(/\s+/g,' ');
 if(pass||(/ログイン|サインイン|新規登録/.test(visibleText)&&/パスワード/.test(visibleText)))return 'login';
 const myTeamNode=Array.from(document.querySelectorAll('[id*="myTeam"],[class*="my-team"],[data-page*="my-team"]')).some(isVisible);
 if(myTeamNode||(/マイチーム/.test(visibleText)&&/(選手獲得|獲得選手|チーム編成|メンバー編成)/.test(visibleText)))return 'myTeam';
 return 'lobby';
}
function matchSnapshot(){
 const n=(v,d=0)=>Number.isFinite(Number(v))?Number(v):d;
 const half=n(window.inning_tb,0)===0?'表':'裏';
 return {left:n(window.score_l),right:n(window.score_r),inning:n(window.inning_cnt,1),half,balls:n(window.cnt_ball),strikes:n(window.cnt_strike),outs:n(window.cnt_out),nameL:String(window.name_l||'LEFT'),nameR:String(window.name_r||'RIGHT'),batter:String(window.chr?.[0]?.nm||''),pitcher:String(window.chr?.[1]?.nm||'')};
}
function renderMatch(){
 if(!ui)return;const m=matchSnapshot();
 ui.getElementById('matchScore').textContent=`${m.left}　－　${m.right}`;
 ui.getElementById('matchTeams').textContent=`${m.nameL}　/　${m.nameR}`;
 ui.getElementById('matchInning').textContent=`${m.inning}回 ${m.half}`;
 ui.getElementById('matchCount').textContent=`B ${m.balls}　S ${m.strikes}　O ${m.outs}`;
 ui.getElementById('matchBattery').textContent=`打者 ${m.batter||'—'}　投手 ${m.pitcher||'—'}`;
}
function renderContext(){
 if(!ui)return;const p=getProfile(pref.slot),count=Object.keys(gameState.teams||{}).length;
 const short=p?`${p.name} ・ ${p.rows?.length||0}人`:'チーム未作成';
 const home=ui.getElementById('homeSummary');if(home)home.textContent=`保存チーム ${count} / 12　｜　編集中：${short}`;
 const my=ui.getElementById('myTeamSummary');if(my)my.textContent=`${short}　｜　指名・能力・打順はこの端末に保存`;
 const select=ui.getElementById('selectSummary');if(select)select.textContent=`左：${window.team_l??'未選択'}　／　右：${window.team_r??'未選択'}　｜　現在：${short}`;
 const left=ui.getElementById('leftTeamSlot'),right=ui.getElementById('rightTeamSlot');if(left&&left.options.length)left.value=String(pref.leftSlot);if(right&&right.options.length)right.value=String(pref.rightSlot);
 renderMatch();
}
function refreshPageDisplay(force=false){
 if(!ui)return;const next=detectPage();
 if(force||next!==currentPage){currentPage=next;ui.getElementById('panel').dataset.mode=next;ui.getElementById('pageLabel').textContent=pageLabel(next);ui.getElementById('launcher').textContent=({teamSelect:'TEAM',match:'MATCH',myTeam:'MY TEAM',login:'LOGIN',prep:'PREP',room:'ROOM',lobby:'CLUB'})[next]||'CLUB';ui.querySelectorAll('.gameScreen').forEach(n=>n.classList.toggle('active',n.id==='screen-'+next));
  const defaults={teamSelect:'team',myTeam:'players',match:'match',login:'players',prep:'team',room:'team',lobby:'players'};selectPage(defaults[next]||'players');
 }
 renderContext();
}
function selfTest(){
 const checks=[],fail=[];const bank=getBank();
 checks.push(`選手DB ${bankValid(bank)?bank.teams.reduce((n,t)=>n+t.rows.length,0):0}人`);if(!bankValid(bank))fail.push('選手DB');
 try{const k='__dya_test_storage__';localStorage.setItem(k,'ok');if(localStorage.getItem(k)!=='ok')throw Error('readback');localStorage.removeItem(k);saveAll();const stored=JSON.parse(localStorage.getItem(ADV_KEY)||'null');if(!stored?.teams)throw Error('team save readback');checks.push('端末保存・読み戻し OK')}catch(e){fail.push('端末ストレージ')}
 try{
  let fired=0;const probe=document.createElement('button');probe.type='button';ui.append(probe);bindTap(probe,()=>fired++);probe.click();probe.remove();if(fired!==1)throw Error('bound click did not fire');checks.push('委譲click処理の合成イベント試験 OK')
 }catch(e){fail.push('clickイベント接続')}
 try{
  const launcher=ui.getElementById('launcher'),panel=ui.getElementById('panel');
  const lp=getComputedStyle(launcher).pointerEvents,pp=getComputedStyle(panel).pointerEvents;
  if(lp!=='auto'||pp!=='auto')throw Error(`launcher=${lp}, panel=${pp}`);
  checks.push('起動ボタン・パネルのpointer-events有効')
 }catch(e){fail.push('タップ可能領域')}
 try{
  const missing=[...ui.querySelectorAll('button[data-act]')].filter(b=>!b.__dyaMapped);
  const known=new Set(['applyRequestedOrder','assignLeft','assignLeftSelected','assignRight','assignRightSelected','clearFavorites','clearMemo','compareTop','createTeam','draft','export','import','libraryCreate','libraryDelete','libraryDuplicate','libraryExport','libraryImport','libraryLoad','libraryRename','librarySaveCurrent','maxAll','normalAll','openFun','openMatch','openPlayers','openTeam','refreshPage','resetTeam','reverseOrder','saveMemo','saveTeam','selfTest','showAdvanced','showBase','showFavorites','shuffleOrder','swapOrder','toPlayers','clearCompare','compare','edit','favorite','move','pick']);const unknown=[...new Set([...ui.querySelectorAll('button[data-act]')].map(b=>b.dataset.act).filter(a=>!known.has(a)))];
  const controls=[...ui.querySelectorAll('button[data-page]')];
  if(missing.length||unknown.length||controls.some(b=>!tapHandlers.has(b))||!tapHandlers.has(ui.getElementById('launcher'))||!tapHandlers.has(ui.getElementById('close')))throw Error('未接続／未登録ボタンあり：'+unknown.join(','));
  checks.push(`委譲操作ボタン ${ui.querySelectorAll('button[data-act]').length}個・タブ ${controls.length}個を接続`)
 }catch(e){fail.push('ボタン接続')}
 try{
  const ids=['screen-lobby','screen-login','screen-myTeam','screen-teamSelect','screen-match','screen-prep','screen-room','page-players','page-team','page-fun','page-match','page-settings','pageOverride'];
  const missing=ids.filter(id=>!ui.getElementById(id));if(missing.length)throw Error(missing.join(','));
  checks.push('画面別UI 7状態・管理ページ 5ページ OK')
 }catch(e){fail.push('画面ページ')}
 try{
  const old=window.run_mode;window.run_mode=56;const p=detectPage();window.run_mode=old;
  if(p!=='teamSelect')throw Error('run_mode 56 was '+p);
  checks.push('run_mode 56をチーム選択として判定')
 }catch(e){fail.push('ゲーム画面モード判定')}
 try{const p=getProfile(pref.slot);if(p&&(!Array.isArray(p.rows)||p.rows.length!==21))throw Error('roster');checks.push('チーム枠21人データ構造 OK')}catch(e){fail.push('チーム枠')}
 try{if(!Array.isArray(libraryState.teams)||libraryState.teams.length>100)throw Error('library');for(const item of libraryState.teams)sanitizeProfile(item.profile,item.name);checks.push(`カスタムチーム保存庫 ${libraryState.teams.length}件 OK`)}catch(e){fail.push('カスタムチーム保存庫')}
 try{if(!delegatedReady||!ui?.isConnected)throw Error('入力委譲ルートが未登録');checks.push('Shadow DOM入力委譲リスナー登録済み（実タップ試験は別途）')}catch(e){fail.push('入力委譲')}
 const msg=fail.length?`自己検査：要確認 ${fail.join(' / ')}`:`自己検査 OK：${checks.join(' ・ ')}`;setStatus(msg);return {ok:!fail.length,checks,fail};
}
function buildUI(){
 host=document.createElement('div');host.id='dya-team-builder-host';host.style.cssText='position:fixed;inset:0;z-index:2147483001;pointer-events:none;';ui=host.attachShadow({mode:'open'});
 ui.innerHTML=`<style>
 :host{all:initial;font-family:Arial,"Noto Sans JP",sans-serif;color:#233443}*{box-sizing:border-box}button,input,select,textarea{font:inherit}button{cursor:pointer;pointer-events:auto;touch-action:manipulation;-webkit-tap-highlight-color:transparent}#launcher{position:fixed;right:12px;bottom:12px;z-index:2147483646;pointer-events:auto;background:#1e4a69;color:#fff;border:2px solid #d5bd83;border-radius:4px;padding:8px 13px;min-width:72px;min-height:40px;font-weight:800;letter-spacing:.04em;box-shadow:0 2px 6px #0006}#launcher:active{background:#356d91}#panel{position:fixed;right:9px;bottom:60px;pointer-events:auto;width:min(440px,calc(100vw - 16px));max-height:calc(100dvh - 72px);display:none;flex-direction:column;background:#f1f2ef;border:2px solid #274a63;border-radius:4px;box-shadow:0 5px 20px #0008;overflow:hidden;font-size:13px}#panel.open{display:flex}.head{display:flex;align-items:center;gap:8px;padding:8px 10px;background:#214d6b;color:#fff;border-bottom:3px solid #c8ac6c;min-height:42px}.head strong{font-size:14px;letter-spacing:.05em;flex:1}.head small{font-size:9px;color:#d9e3e8}.head button{background:#e8ecee;color:#183b52;border:1px solid #9baab3;border-radius:3px;min-width:34px;min-height:30px;padding:3px 8px}.gameScreen{display:none;padding:7px 9px;background:#dfe8eb;border-bottom:1px solid #a4b5bd}.gameScreen.active{display:block}.screenTitle{display:flex;gap:9px;align-items:center;margin-bottom:5px}.screenTitle b{display:block;font-size:12px;color:#173d55}.screenTitle small{display:block;font-size:9px;color:#536875}.diamond{width:26px;height:26px;display:inline-block;transform:rotate(45deg);border:2px solid #fff;background:#6a9a5f;box-shadow:0 0 0 1px #57764c;flex:none}.screenText{font-size:10px;line-height:1.45;color:#3d5461;margin:4px 0}.quickRow{display:flex;gap:5px;align-items:center;margin-top:5px}.quickRow>*{flex:1;min-width:0}.tabs{display:flex;background:#cbd8de;border-bottom:1px solid #91a4ae;padding:4px;gap:3px;flex:none}.tabs button{flex:1;background:#edf1f2;border:1px solid #aab8be;border-radius:3px;color:#304c5b;padding:6px 3px;min-height:32px;font-size:11px;font-weight:800}.tabs button.active{background:#1f5a7a;color:#fff;border-color:#18445e}.body{padding:7px;overflow:auto;overscroll-behavior:contain;max-height:calc(100dvh - 250px);touch-action:pan-y}.page{display:none}.page.active{display:block}.band{margin:0 0 7px;background:#fff;border:1px solid #b5c1c6;border-top:3px solid #42728c;padding:7px}.band>h3{margin:0 0 6px;font-size:12px;color:#244c64;letter-spacing:.02em}.grid2{display:grid;grid-template-columns:1fr 1fr;gap:6px}.row{display:flex;gap:5px;align-items:center}.row>*{min-width:0;flex:1}.label{display:block;font-size:11px;font-weight:700;color:#435967;margin:4px 0 3px}input,select,textarea{width:100%;min-height:32px;padding:5px 6px;background:#fff;color:#263a45;border:1px solid #9eafb8;border-radius:3px}textarea{min-height:58px;resize:vertical}input[type=checkbox]{width:auto;min-height:auto;accent-color:#376a84}input[type=range]{padding:0;min-height:22px;accent-color:#3b7793}button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible{outline:2px solid #d69b37;outline-offset:1px}.act{background:#2e6685;color:white;border:1px solid #214b65;border-radius:3px;padding:6px 8px;min-height:32px;font-weight:700}.act.alt{background:#e6ecef;color:#294554;border-color:#9eafb8}.act.warn{background:#a34f45;color:#fff;border-color:#763b35}.act:disabled{opacity:.4}button.tapFlash{filter:brightness(1.16);transform:translateY(1px)}.hint{font-size:10px;line-height:1.4;color:#60727b;margin:5px 0}.status{padding:6px 9px;background:#1c3e55;color:#e7edf0;font-size:10px;min-height:29px;border-top:2px solid #c1a66c;overflow-wrap:anywhere}.candidateList,.rosterList{display:flex;flex-direction:column;gap:3px;margin-top:6px}.candidate,.member{display:flex;align-items:center;gap:6px;background:#fff;border:1px solid #c0cbd0;padding:5px 6px;min-width:0}.candidateInfo,.memberInfo{display:flex;flex:1;min-width:0;flex-direction:column;gap:1px}.candidateInfo b,.memberInfo b{font-size:12px;color:#223d4e;overflow-wrap:anywhere}.candidateInfo small,.memberInfo small{font-size:9px;color:#697c85}.candidateStats{font-variant-numeric:tabular-nums;color:#a15e23!important}.candidateActions,.memberActions{display:flex;gap:3px;align-items:center}.tiny{background:#e9eff1;color:#294554;border:1px solid #a5b4bc;border-radius:3px;padding:4px 5px;min-height:30px;font-size:10px;font-weight:700;white-space:nowrap}.tiny.chosen{background:#fff0cf;border-color:#c59c4e}.tiny.pick{background:#245e7c;color:#fff;border-color:#1c4a64}.memberNo{width:24px;text-align:center;font-size:11px;font-weight:800;color:#416178;font-variant-numeric:tabular-nums}.empty{padding:12px;text-align:center;background:#f8f9f7;border:1px dashed #adbbc1;color:#6d7b80;font-size:11px}.count{font-size:10px;font-weight:800;color:#2d6684}.compare{margin-top:6px;border:1px solid #9fb1ba;background:#e8eff2;padding:6px}.compareGrid{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:5px 0}.compareCol{display:flex;flex-direction:column;gap:2px;background:#fff;padding:5px;border:1px solid #c0cbd0}.compareCol strong{font-size:11px}.compareCol small{font-size:9px}.statTitle{font-weight:800;font-size:11px;color:#294f67;border-bottom:1px solid #bdc9ce;margin:8px 0 5px;padding-bottom:3px}.statGrid{display:grid;grid-template-columns:1fr 1fr;gap:4px}.statItem{background:#fff;border:1px solid #c5d0d4;padding:4px;min-width:0}.statItemTop{display:grid;grid-template-columns:minmax(0,1fr) 53px;align-items:center;gap:4px}.statItem label{font-size:10px;font-weight:700}.statNum{min-height:27px;padding:3px;text-align:right;font-size:11px}.statRange{display:block;width:100%;margin-top:2px}.details{border:1px solid #bdc9ce;margin-top:6px;background:#f8faf9}.details summary{cursor:pointer;font-weight:800;font-size:11px;padding:7px;color:#315c73;background:#e1e9ec}.detailsContent{padding:7px}.hide{display:none!important}.scoreboard{background:#173f59;color:white;border:2px solid #bda56f;padding:7px;text-align:center}.score{font-size:26px;font-weight:900;letter-spacing:.1em;color:#fff;font-variant-numeric:tabular-nums}.scoreMeta{font-size:10px;color:#d6e1e6}.screenGrid{display:grid;grid-template-columns:1fr 1fr;gap:5px}.screenGrid button{min-height:32px}.contextSelect{display:grid;grid-template-columns:1fr 1fr;gap:5px}.contextSelect select{font-weight:700}.testText{font-size:10px;color:#435a65;white-space:pre-wrap;line-height:1.45}.badgeLine{display:flex;justify-content:space-between;align-items:center;font-size:10px;color:#4d6674;margin-bottom:5px}@media(max-width:560px){#panel{right:4px;bottom:58px;width:calc(100vw - 8px);max-height:calc(100dvh - 66px)}.body{padding:5px;max-height:calc(100dvh - 235px)}.candidate,.member{padding:4px}.tiny{padding:4px 4px;font-size:9px}.statGrid{grid-template-columns:1fr 1fr}.gameScreen{padding:6px}.tabs button{font-size:10px;padding:6px 2px}}@media(max-width:350px){.statGrid,.grid2,.contextSelect{grid-template-columns:1fr}}
 </style>
 <button id="launcher" type="button" aria-label="拡張メニューを開く">CLUB</button>
 <section id="panel" aria-label="ダイナマイト野球 拡張メニュー">
  <header class="head"><strong id="brandTitle">DYNAMITE BASEBALL　CLUB HOUSE</strong><small id="pageLabel">ロビー / 通常画面</small><button id="close" type="button" aria-label="閉じる">閉</button></header>
  <section class="gameScreen active" id="screen-lobby"><div class="screenTitle"><i class="diamond"></i><div><b>クラブハウス</b><small>オフライン編成・選手名鑑・練習ツール</small></div></div><p class="screenText" id="homeSummary">保存チームを確認しています。</p><div class="screenGrid"><button class="act" data-act="openTeam" type="button">マイチーム管理</button><button class="act alt" data-act="openPlayers" type="button">選手名鑑</button><button class="act alt" data-act="openFun" type="button">ドラフト会議</button><button class="act alt" data-act="selfTest" type="button">動作検査</button></div></section>
  <section class="gameScreen" id="screen-login"><div class="screenTitle"><i class="diamond"></i><div><b>ログイン画面</b><small>公式アカウント連携はゲーム側で行います</small></div></div><p class="screenText">ログイン情報には触れません。ローカル保存の編成・お気に入りはこの端末に保持されます。</p><button class="act" data-act="openTeam" type="button">ローカルチーム管理を開く</button></section>
  <section class="gameScreen" id="screen-myTeam"><div class="screenTitle"><i class="diamond"></i><div><b>マイチーム・選手獲得</b><small>ローカル編成 / 手動ドラフト</small></div></div><p class="screenText" id="myTeamSummary">チームデータを読み込んでいます。</p><div class="screenGrid"><button class="act" data-act="openPlayers" type="button">選手を選んで加入</button><button class="act alt" data-act="openTeam" type="button">オーダー編集</button></div></section>
  <section class="gameScreen" id="screen-teamSelect"><div class="screenTitle"><i class="diamond"></i><div><b>チーム選択</b><small>オフラインCPU戦のみカスタムチームを適用</small></div></div><p class="screenText" id="selectSummary">左右のチームを選択してください。</p><div class="contextSelect"><div><span class="label">左チーム枠</span><select id="leftTeamSlot"></select><button class="act" style="width:100%;margin-top:4px" data-act="assignLeftSelected" type="button">左に設定</button></div><div><span class="label">右チーム枠</span><select id="rightTeamSlot"></select><button class="act" style="width:100%;margin-top:4px" data-act="assignRightSelected" type="button">右に設定</button></div></div><button class="act alt" style="width:100%;margin-top:5px" data-act="openTeam" type="button">選手・打順を編集</button></section>
  <section class="gameScreen" id="screen-match"><div class="screenTitle"><i class="diamond"></i><div><b>試合中・クイック情報</b><small>ゲーム状態を読み取り表示します</small></div></div><div class="scoreboard"><div class="score" id="matchScore">0　－　0</div><div class="scoreMeta" id="matchTeams">LEFT / RIGHT</div></div><div class="badgeLine"><b id="matchInning">1回 表</b><span id="matchCount">B 0　S 0　O 0</span></div><p class="screenText" id="matchBattery">打者 —　投手 —</p><div class="quickRow"><button class="act alt" data-act="openMatch" type="button">試合データ</button><button class="act alt" data-act="openTeam" type="button">編成を見る</button></div></section>
  <section class="gameScreen" id="screen-prep"><div class="screenTitle"><i class="diamond"></i><div><b>試合準備</b><small>オフライン戦のチーム・オーダー確認</small></div></div><p class="screenText">試合前にカスタム編成を確認します。公式オンライン戦では能力変更を適用しません。</p><div class="screenGrid"><button class="act" data-act="openTeam" type="button">オーダーを編集</button><button class="act alt" data-act="openPlayers" type="button">選手名鑑</button><button class="act alt" data-act="refreshPage" type="button">状態を再検出</button><button class="act alt" data-act="openMatch" type="button">試合情報</button></div></section>
  <section class="gameScreen" id="screen-room"><div class="screenTitle"><i class="diamond"></i><div><b>ルーム設定</b><small>対戦設定と端末内チーム</small></div></div><p class="screenText">ルーム設定はゲーム本体で行います。ここではローカルの編成と選手データだけを管理します。</p><div class="screenGrid"><button class="act" data-act="openTeam" type="button">マイチーム</button><button class="act alt" data-act="openPlayers" type="button">選手名鑑</button></div></section>
  <nav class="tabs"><button class="active" data-page="players" type="button">選手名鑑</button><button data-page="team" type="button">マイチーム</button><button data-page="fun" type="button">ドラフト・機能</button><button data-page="match" type="button">試合</button><button data-page="settings" type="button">設定</button></nav>
  <main class="body">
   <section class="page active" id="page-players">
    <div class="band"><h3>選手検索・指名獲得</h3><input id="search" placeholder="選手名を検索" autocomplete="off"><div class="grid2"><div><span class="label">所属チーム</span><select id="teamFilter"><option value="all">全チーム</option><option value="custom">マイチームの選手</option></select></div><div><span class="label">並び順</span><select id="sortBy"><option value="name">名前順</option><option value="power">打力順</option><option value="speed">走力順</option><option value="defense">守備順</option><option value="pitch">投手能力順</option><option value="overall">総合能力順</option></select></div></div><label class="label"><input id="onlyFav" type="checkbox"> お気に入りだけ表示</label><div class="row"><span class="count" id="candidateCount">0人</span><span class="hint">「指名獲得」で選択中の枠に登録</span></div><div id="candidates" class="candidateList"></div><div id="compareBox" class="compare" hidden></div></div>
    <details class="details"><summary>お気に入りの管理</summary><div class="detailsContent"><p class="hint">☆で登録した選手は端末内に保存されます。</p><button class="act alt" data-act="showFavorites" type="button">お気に入り一覧を表示</button><button class="act alt" data-act="clearFavorites" type="button">お気に入りを全解除</button></div></details>
   </section>
   <section class="page" id="page-team">
    <div class="band"><h3>マイチーム作成・保存</h3><div class="grid2"><div><span class="label">使用するチーム枠</span><select id="teamSlot"></select></div><div><span class="label">初期チーム</span><select id="baseTeam"></select></div></div><span class="label">チーム名</span><input id="teamName" maxlength="24" placeholder="チーム名"><div class="row" style="margin-top:6px"><button class="act" id="createTeam" data-act="createTeam" type="button">ベースから作成</button><button class="act alt" id="resetTeam" data-act="resetTeam" type="button">標準に戻す</button></div><p class="hint">選択した枠に21人の初期メンバーを作成します。独立したチームは下の保存庫で複数保存できます。</p></div>
    <div class="band"><h3>カスタムチーム保存庫</h3><span class="label">保存済みチーム</span><select id="libraryTeamSelect"><option value="">保存チームを選択</option></select><label class="label">保存庫内のチーム名</label><input id="libraryTeamName" maxlength="24" placeholder="新しいチーム名"><div class="grid2" style="margin-top:6px"><button class="act" data-act="libraryCreate" type="button">新規チーム作成</button><button class="act alt" data-act="librarySaveCurrent" type="button">現在の枠を保存</button><button class="act" id="libraryLoad" data-act="libraryLoad" type="button">選択チームを枠へ読み込む</button><button class="act alt" id="libraryDuplicate" data-act="libraryDuplicate" type="button">選択チームを複製</button><button class="act warn" id="libraryDelete" data-act="libraryDelete" type="button">保存庫から削除</button><button class="act alt" data-act="libraryRename" type="button">名前を保存</button><button class="act alt" data-act="libraryExport" type="button">保存庫を書き出す</button><button class="act alt" data-act="libraryImport" type="button">保存庫を読み込む</button></div><input type="file" id="libraryImportFile" accept="application/json,.json" hidden><p class="hint" id="libraryInfo">保存庫 0チーム</p><p class="hint">保存庫は端末内に保持されます。保存チームは12個の試合用枠のどれかに読み込んでから使用します。</p></div>
    <div class="band"><h3>指定スターティングオーダー</h3><p class="hint">伊達から南方までの指定スタメン9人と投手控え4人だけを更新します。ほかの選手枠・別チーム枠は維持します。</p><button class="act" data-act="applyRequestedOrder" type="button">指定オーダーを再反映</button><p class="hint" id="requestedOrderStatus">初回適用を確認しています。</p></div>
    <div class="band"><h3>選手を入れ替える</h3><div class="grid2"><div><span class="label">獲得先の打順・枠</span><select id="targetSlot"></select></div><div><span class="label">重複登録</span><label class="label"><input id="allowDuplicates" type="checkbox"> 同じ選手を複数登録</label></div></div><div class="row"><button class="act" data-act="toPlayers" type="button">選手名鑑から指名</button><button class="act alt" data-act="saveTeam" type="button">チーム保存</button></div><span class="label">先発投手</span><select id="starterPitcher"></select><label class="label">守備配置コード（1〜9を各1回、9桁）</label><input id="positionOrder" inputmode="numeric" maxlength="9" placeholder="例：863295741"><div class="row" style="margin-top:5px"><button class="act alt" data-act="assignLeft" type="button">左チームへ</button><button class="act alt" data-act="assignRight" type="button">右チームへ</button></div><div class="row" style="margin-top:5px"><span class="count" id="teamCount">0 / 21</span><span class="hint">▲▼で打順を変更</span></div><div id="teamRoster" class="rosterList"></div><div class="grid2" style="margin-top:7px"><div><span class="label">入替元の打順</span><select id="swapFrom"></select></div><div><span class="label">入替先の打順</span><select id="swapTo"></select></div></div><button class="act alt" data-act="swapOrder" type="button" style="width:100%;margin-top:5px">打順を入れ替える</button></div>
    <div class="band"><h3>選手能力調整　1〜100</h3><span class="label">編集対象</span><select id="editPlayer"></select><label class="label">選手名</label><input id="editPlayerName" maxlength="24" placeholder="選手名"><div id="statEditor"></div><p class="hint">数値入力とスライダーは連動します。保存値はオフラインCPU戦にのみ反映します。</p></div>
    <details class="details"><summary>保存データのバックアップ</summary><div class="detailsContent"><button class="act alt" data-act="export" type="button">チームをバックアップ</button><button class="act alt" data-act="import" type="button">バックアップを読み込む</button><input type="file" id="importFile" accept="application/json" hidden><p class="hint">端末変更時の予備用です。</p></div></details>
   </section>
   <section class="page" id="page-fun">
    <div class="band"><h3>ドラフト会議</h3><p class="hint">好きな選手を直接指名するか、テーマ別に21人を選出します。</p><span class="label">ドラフトテーマ</span><select id="draftTheme"><option value="balanced">総合バランス</option><option value="power">強打重視</option><option value="speed">俊足重視</option><option value="defense">守備重視</option><option value="pitch">投手能力重視</option><option value="random">ランダム編成</option></select><button class="act" data-act="draft" type="button" style="width:100%;margin-top:6px">21人を自動指名して作成</button></div>
    <div class="band"><h3>チーム遊び機能</h3><div class="row"><button class="act alt" data-act="shuffleOrder" type="button">打順シャッフル</button><button class="act alt" data-act="reverseOrder" type="button">打順反転</button></div><div class="row" style="margin-top:5px"><button class="act alt" data-act="maxAll" type="button">全選手の能力100</button><button class="act alt" data-act="normalAll" type="button">標準能力に戻す</button></div><div class="row" style="margin-top:5px"><button class="act alt" data-act="compareTop" type="button">能力上位選手</button><button class="act alt" data-act="selfTest" type="button">動作テスト</button></div></div>
   </section>
   <section class="page" id="page-match"><div class="band"><h3>試合データ</h3><div class="scoreboard"><div class="score" id="matchScore2">0　－　0</div><div class="scoreMeta" id="matchTeams2">LEFT / RIGHT</div></div><p class="screenText" id="matchReadout">試合画面で状態を読み取ります。</p><button class="act alt" data-act="refreshPage" type="button">画面状態を再検出</button></div><div class="band"><h3>試合メモ</h3><textarea id="matchMemo" placeholder="配球・打順・気づいたことを記録"></textarea><div class="row" style="margin-top:5px"><button class="act" data-act="saveMemo" type="button">メモを保存</button><button class="act alt" data-act="clearMemo" type="button">メモを消去</button></div></div></section>
   <section class="page" id="page-settings"><div class="band"><h3>ページ別表示・タップ診断</h3><span class="label">表示する画面</span><select id="pageOverride"><option value="auto">自動判定</option><option value="lobby">通常画面・ロビー</option><option value="login">ログイン画面</option><option value="myTeam">マイチーム画面</option><option value="teamSelect">チーム選択画面</option><option value="prep">試合準備</option><option value="room">ルーム設定</option><option value="match">試合中</option></select><p class="hint">試合画面などCanvas内の画面名を取得できない場合は、ここで表示を指定できます。</p><p class="screenText" id="detectInfo">画面状態を確認しています。</p><button class="act" data-act="refreshPage" type="button">画面を再検出</button><button class="act alt" data-act="selfTest" type="button" style="width:100%;margin-top:5px">保存・ボタン接続を検査</button><p id="testResults" class="testText">未実行</p></div><div class="band"><h3>ほかの機能</h3><div class="row"><button class="act alt" data-act="showBase" type="button">100機能メニュー</button><button class="act alt" data-act="showAdvanced" type="button">CPU・魔球設定</button></div><p class="hint" id="storageInfo">保存領域を検査しています。</p></div></section>
  </main>
  <footer class="status" id="status">準備中</footer>
 </section>`;
 const nativeStyle=document.createElement('style');nativeStyle.textContent=`#panel{border-radius:2px!important;border:2px solid #223d50!important;background:#e7e4d8!important;box-shadow:0 3px 14px #0008!important;color:#1c3444!important} .head{background:#173a53!important;border-bottom:3px solid #b59a62!important}.tabs{background:#c4d0d2!important}.tabs button{border-radius:1px!important}.band{border-radius:1px!important;border-color:#aab6b8!important;background:#f7f6ef!important}.act,.tiny,.tabs button{border-radius:1px!important}.act{background:#245a76!important}.act.alt{background:#dce5e4!important}.status{background:#173a53!important;border-top-color:#b59a62!important}#launcher{border-radius:2px!important;background:#173a53!important;border:2px solid #b59a62!important} .scoreboard{border-radius:1px!important;background:#173a53!important} `;ui.querySelector('style').after(nativeStyle);
 document.body.appendChild(host);
 const fill=(id,items)=>{const target=ui.getElementById(id);items.forEach((label,i)=>{const opt=el('option','',label);opt.value=String(i);target.append(opt)})};
 fill('teamSlot',TEAM_NAMES);fill('baseTeam',TEAM_NAMES);fill('leftTeamSlot',TEAM_NAMES);fill('rightTeamSlot',TEAM_NAMES);ui.getElementById('leftTeamSlot').value=String(pref.leftSlot);ui.getElementById('rightTeamSlot').value=String(pref.rightSlot);ui.getElementById('pageOverride').value=pref.pageOverride;
 const teamFilter=ui.getElementById('teamFilter');for(let i=0;i<12;i++){const o=el('option','',TEAM_NAMES[i]);o.value=String(i);teamFilter.append(o)}
 const edit=ui.getElementById('editPlayer');for(let i=0;i<21;i++){const label=`${String(i+1).padStart(2,'0')}番枠`;const o=el('option','',label);o.value=String(i);edit.append(o);for(const id of ['swapFrom','swapTo']){const q=el('option','',label);q.value=String(i);ui.getElementById(id).append(q)}}ui.getElementById('swapTo').value='1';
}
function destroy(){destroyed=true;if(pageTimer)clearInterval(pageTimer);if(host?.parentNode)host.parentNode.removeChild(host);delete window.__DYA_TEAM_BUILDER__;}
var pageTimer=0,currentPage='lobby';
function init(){
 {const clean=[];let rejected=0;for(const t of libraryState.teams){try{if(!t||typeof t!=='object'||typeof t.id!=='string'||!t.profile)throw Error('invalid');const name=String(t.name||t.profile.name||'カスタムチーム').replace(/[\r\n#]/g,'').slice(0,24)||'カスタムチーム';clean.push({id:t.id,name,profile:sanitizeProfile(t.profile,name),createdAt:t.createdAt||'',updatedAt:t.updatedAt||''})}catch(_){rejected++}}libraryState.teams=clean.slice(0,100);if(rejected)setStatus(`破損した保存チーム ${rejected}件を除外しました`);try{saveLibrary()}catch(e){setStatus('保存庫を読み取り専用で開きました：'+e.message)}}
 if(!getBank()||!bankValid(getBank()))setStatus('選手DBが未保存です。ゲームを再読み込みしてから再実行してください');
 else setStatus(`準備完了：${getBank().teams.reduce((n,t)=>n+t.rows.length,0)}人の選手データを読み込みました`);
 renderAll();ui.getElementById('matchMemo').value=pref.matchMemo||'';try{const preset=applyRequestedOrder(false);ui.getElementById('requestedOrderStatus').textContent=preset}catch(e){ui.getElementById('requestedOrderStatus').textContent='自動適用なし：'+e.message}refreshPageDisplay(true);const result=selfTest();ui.getElementById('testResults').textContent=(result.ok?'PASS':'CHECK')+'：'+result.checks.join(' / ')+(result.fail.length?'\n未通過：'+result.fail.join(' / '):'');
 ui.getElementById('storageInfo').textContent=`保存領域：${localStorage.getItem(ADV_KEY)?.length||0}文字 / 選手DB：${bankValid(getBank())?'12チーム・252人':'未取得'} / 自己検査：${result.ok?'OK':'要確認'}`;
 pageTimer=setInterval(()=>{if(destroyed)return;refreshPageDisplay();if(currentPage==='match')renderMatch();const m=matchSnapshot();ui.getElementById('matchScore2').textContent=`${m.left}　－　${m.right}`;ui.getElementById('matchTeams2').textContent=`${m.nameL}　/　${m.nameR}`;ui.getElementById('matchReadout').textContent=`${pageLabel(currentPage)}\nrun_mode=${window.run_mode} / online=${window.is_online}\n${m.inning}回${m.half}　B${m.balls} S${m.strikes} O${m.outs}`;ui.getElementById('detectInfo').textContent=`判定：${pageLabel(currentPage)}\nrun_mode=${window.run_mode} / is_online=${window.is_online}\nタップ受信回数=${tapCount}`},700);
}
buildUI();bind();
for(const id of ['dya-addon-host','dya-advanced-host']){const legacy=document.getElementById(id);if(legacy)legacy.style.display='none'}
init();
window.__DYA_TEAM_BUILDER__={version:'6.0.0',destroy,selfTest,save:saveAll,refresh:()=>{renderAll();refreshPageDisplay(true)},detectPage,diagnostics:()=>({version:'6.0.0',page:currentPage,runMode:Number(window.run_mode),online:Number(window.is_online),bankValid:bankValid(getBank()),players:getPool().length,customTeams:Object.keys(gameState.teams||{}),favorites:pref.favorites.length,storage:!!localStorage.getItem(ADV_KEY),visible,launcherPointerEvents:getComputedStyle(ui.getElementById('launcher')).pointerEvents,actionButtons:[...ui.querySelectorAll('button[data-act]')].length,mappedActions:[...ui.querySelectorAll('button[data-act]')].filter(b=>tapHandlers.has(b)).length,inputMode:'shadow-root-pointer-delegation',delegatedReady,tapCount,libraryTeams:libraryState.teams.length,requestedPreset:localStorage.getItem(PRESET_MARK_PREFIX+pref.slot)==='done'})};
})();
