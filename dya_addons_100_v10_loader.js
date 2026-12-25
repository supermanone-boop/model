(()=>{
'use strict';
const BASE='https://raw.githubusercontent.com/supermanone-boop/model/main/dya_addons_100_v1_4.js';
const BUILDER='https://raw.githubusercontent.com/supermanone-boop/model/main/dya_addons_100_v10_builder.js';
const BANK_KEY='dya_roster_bank_v1';
const TEAM_NAMES=['エレファンツ','ファルコンズ','モンキーズ','ドッグス','シャークス','リザーズ','タートルズ','クロウズ','アリゲーターズ','ラビッツ','レパーズ','ライノス'];
const REQUIRED=['伊達','ヴェラスケス','郷野','サザーランド','レノン','片倉','滝川','武嶋','南方','雑賀','笹原','渋谷','六反田'];
const wait=(test,ms=30000)=>new Promise((resolve,reject)=>{const start=Date.now(),timer=setInterval(()=>{let ok=false;try{ok=!!test()}catch(_){}if(ok){clearInterval(timer);resolve(true)}else if(Date.now()-start>ms){clearInterval(timer);reject(Error('ゲーム初期化待ちがタイムアウトしました'))}},250)});
function findGameWindow(){
 const candidates=[window];
 for(const frame of document.querySelectorAll('iframe')){try{if(frame.contentWindow)candidates.push(frame.contentWindow)}catch(_){}}
 for(const w of candidates){try{if(w.document?.querySelector('#myCanvas')&&typeof w.team_data==='function'&&typeof w.team_line_up==='function'&&typeof w.team_data_set==='function')return w}catch(_){}}
 return null;
}
function readBank(w){try{return JSON.parse(w.localStorage.getItem(BANK_KEY)||'null')}catch(_){return null}}
function validBank(b){return !!(b&&Array.isArray(b.teams)&&b.teams.length===12&&b.teams.every(t=>Array.isArray(t.rows)&&t.rows.length===21&&t.rows.every(x=>typeof x==='string'&&x.includes('#'))))}
function verifyRequestedPlayers(bank){
 const all=bank.teams.flatMap(t=>t.rows.map(r=>String(r||'').split('#')[0].trim().normalize('NFKC').replace(/[\s　]/g,'')));
 const missing=REQUIRED.filter(n=>!all.includes(n.normalize('NFKC').replace(/[\s　]/g,'')));
 const duplicates=REQUIRED.filter(n=>all.filter(x=>x===n.normalize('NFKC').replace(/[\s　]/g,'')).length!==1);
 if(missing.length||duplicates.length)throw Error('指定選手DBの照合に失敗しました。未登録：'+(missing.join('、')||'なし')+'／同名重複：'+(duplicates.join('、')||'なし'));
}
function cacheNativeRoster(w){
 const old=readBank(w);
 if(validBank(old)){verifyRequestedPlayers(old);return '保存済みの標準選手DB 252人を検証';}
 if(w.__DYA_ADVANCED__)throw Error('標準選手DBを安全に取得できません。ゲームを再読み込みしてから実行してください');
 const teams=[];
 for(let t=0;t<12;t++){
  const rows=[];
  for(let i=0;i<21;i++){
   const row=w.team_data.call(w,t,100+i);
   if(typeof row!=='string'||!row.includes('#'))throw Error(`選手データ取得失敗：${TEAM_NAMES[t]} ${i+1}番`);
   rows.push(row);
  }
  teams.push({id:t,name:TEAM_NAMES[t],rows});
 }
 const data={format:'DYA-NATIVE-ROSTER',version:1,capturedAt:new Date().toISOString(),teams};
 try{w.localStorage.setItem(BANK_KEY,JSON.stringify(data))}catch(e){throw Error('選手DBを端末へ保存できません：'+e.message)}
 const check=readBank(w);if(!validBank(check))throw Error('選手DBの保存後検証に失敗しました');verifyRequestedPlayers(check);
 return '標準12チーム・252人を取得し、保存後に再照合';
}
async function fetchText(url,label){const r=await fetch(url,{cache:'no-store'});if(!r.ok)throw Error(label+'取得失敗 HTTP '+r.status);const text=await r.text();if(text.length<1000)throw Error(label+'ファイルが短すぎます');return text}
function patchBase(source){
 let out=source.replace(/getElementById\((['"])pitStatControls\1\)/g,"getElementById('pitchStatControls')");
 if(!out.includes('id="pitchStatControls"')&&!out.includes("id='pitchStatControls'"))throw Error('投手能力UIのHTML IDが見つかりません');
 if(!out.includes("getElementById('pitchStatControls')"))throw Error('投手能力UI IDの参照修正を確認できません');
 const start=out.indexOf('function assignTeam(side)');if(start<0)throw Error('チーム割当関数 assignTeam が見つかりません');
 const end=out.indexOf('\n',start);const stop=end<0?out.length:end;let fn=out.slice(start,stop);
 if(fn.includes('Number(window.run_mode)!==2'))fn=fn.replace('Number(window.run_mode)!==2','Number(window.run_mode)!==56');
 if(!fn.includes('Number(window.run_mode)!==56'))throw Error('チーム選択画面の run_mode 56 条件へ修正できません');
 out=out.slice(0,start)+fn+out.slice(stop);
 if(!out.includes("56:'チーム選択'"))throw Error('run_mode 56のゲーム画面定義がありません');
 return out;
}
async function loadBase(w){
 const raw=await fetchText(BASE,'拡張エンジン');const source=patchBase(raw);w.eval(source);
 await wait(()=>!!w.__DYA_ADVANCED__,15000);
 return 'v1.4拡張エンジン読込・投手UI ID修正・チーム選択 run_mode 56対応';
}
async function main(){
 let gameWin=null;await wait(()=>{gameWin=findGameWindow();return !!gameWin});
 const bankStatus=cacheNativeRoster(gameWin);
 const baseStatus=await loadBase(gameWin);
 const addon=await fetchText(BUILDER,'v10チームUI');
 for(const token of ["version:'10.0.0'",'shadowroot-bubble-v10','dya_custom_team_library_v1','libraryCreate','applyRequestedOrder','fxValidateTeam','fxTrainPitching'])if(!addon.includes(token))throw Error('v10ファイル検証に失敗：'+token);
 gameWin.eval(addon);await wait(()=>!!gameWin.__DYA_TEAM_BUILDER__,15000);
 const api=gameWin.__DYA_TEAM_BUILDER__,diag=api.diagnostics?.(),test=api.selfTest?.();
 if(!diag)throw Error('v10画面の診断情報を取得できません');
 if(diag.actionButtons!==diag.mappedActions)throw Error(`操作ボタン接続不足：${diag.mappedActions}/${diag.actionButtons}`);
 if(!diag.delegatedReady||diag.inputMode!=='shadowroot-bubble-v10')throw Error('Shadow DOM入力委譲の起動確認に失敗');
 if(!diag.bankValid||diag.players<252)throw Error('選手DBが不足しています');
 if(diag.extendedFunctions!==76||diag.extendedMapped!==76)throw Error('追加機能接続不足：'+diag.extendedMapped+'/'+diag.extendedFunctions);
 if(!test?.ok)throw Error('起動時自己検査に未通過項目があります：'+(test?.fail||[]).join('、'));
 console.info('[DYA v10]',{bankStatus,baseStatus,diagnostics:diag,selfTest:test});
 alert('ダイナマイト野球拡張 v10 起動完了\n'+bankStatus+'\n'+baseStatus+'\n画面：'+diag.page+' / run_mode '+diag.runMode+'\n操作：'+diag.mappedActions+'/'+diag.actionButtons+'個\n保存庫：'+diag.libraryTeams+'チーム\n自己検査：PASS\n※実機タップ・実試合は別途確認が必要です');
}
main().catch(e=>{console.error('[DYA v10 loader]',e);alert('DYA v10 読み込み失敗：'+(e?.message||e))});
})();
