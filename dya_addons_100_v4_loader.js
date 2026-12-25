(()=>{
'use strict';
const BASE='https://raw.githubusercontent.com/supermanone-boop/model/main/dya_addons_100_v1_4.js';
const BUILDER='https://raw.githubusercontent.com/supermanone-boop/model/main/dya_addons_100_v4_builder.js';
const BANK_KEY='dya_roster_bank_v1';
const TEAM_NAMES=['エレファンツ','ファルコンズ','モンキーズ','ドッグス','シャークス','リザーズ','タートルズ','クロウズ','アリゲーターズ','ラビッツ','レパーズ','ライノス'];
const wait=(test,ms=30000)=>new Promise((resolve,reject)=>{const start=Date.now(),timer=setInterval(()=>{let ok=false;try{ok=!!test()}catch(_){}if(ok){clearInterval(timer);resolve(true)}else if(Date.now()-start>ms){clearInterval(timer);reject(Error('ゲームの初期化待ちがタイムアウトしました'))}},250)});
function findGameWindow(){
 const candidates=[window];
 for(const frame of document.querySelectorAll('iframe')){try{if(frame.contentWindow)candidates.push(frame.contentWindow)}catch(_){}}
 for(const w of candidates){try{if(w.document?.querySelector('#myCanvas')&&typeof w.team_data==='function'&&typeof w.team_line_up==='function'&&typeof w.team_data_set==='function')return w}catch(_){}}
 return null;
}
function cacheNativeRoster(w){
 let old=null;try{old=JSON.parse(w.localStorage.getItem(BANK_KEY)||'null')}catch(_){}
 if(old?.teams?.length>=12&&old.teams.every(t=>Array.isArray(t.rows)&&t.rows.length>=21))return '保存済み選手データを使用';
 if(w.__DYA_ADVANCED__)throw Error('標準選手データを取得するには、ゲームを再読み込みしてから実行してください');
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
 w.localStorage.setItem(BANK_KEY,JSON.stringify(data));
 const chk=JSON.parse(w.localStorage.getItem(BANK_KEY)||'null');
 if(!chk?.teams||chk.teams.length!==12||chk.teams.some(t=>t.rows.length!==21))throw Error('選手データ保存後の検証に失敗しました');
 return '標準12チーム・252人を端末内に保存';
}
async function loadBase(w){
 const r=await fetch(BASE,{cache:'no-store'});if(!r.ok)throw Error('拡張エンジン取得失敗 HTTP '+r.status);
 let source=await r.text();
 const pitBefore=source;
 source=source.replace(/getElementById\(([\"'])pitStatControls\1\)/g,"getElementById('pitchStatControls')");
 const pitPatched=source!==pitBefore;
 if(!source.includes("getElementById('pitchStatControls')")||!source.includes('id=\"pitchStatControls\"'))throw Error('投手能力UIの参照先とHTML IDが一致しません');
 const oldMode="if(Number(window.run_mode)!==2){setStatus('チーム選択画面で実行してください');return}";
 const newMode="if(Number(window.run_mode)!==56){setStatus('チーム選択画面で実行してください');return}";
 let modePatched=false;
 if(source.includes(oldMode)){source=source.replace(oldMode,newMode);modePatched=true;}
 const assignStart=source.indexOf('function assignTeam(side)');
 const assignEnd=source.indexOf('\n',assignStart);
 const assignFn=assignStart>=0?source.slice(assignStart,assignEnd<0?source.length:assignEnd):'';
 if(!assignFn.includes('run_mode)!==56'))throw Error('チーム選択モード検査に失敗。v1.4側のassignTeam条件が56ではありません');
 if(!source.includes("56:'チーム選択'"))throw Error('ゲームのrun_mode一覧にチーム選択56がありません');
 w.eval(source);
 await wait(()=>!!w.__DYA_ADVANCED__,12000);
 return `v1.4読込${pitPatched?'・投手UI ID修正':''}${modePatched?'・チーム選択run_mode 56修正':''}`;
}
async function main(){
 let gameWin=null;await wait(()=>{gameWin=findGameWindow();return !!gameWin});
 const bankStatus=cacheNativeRoster(gameWin);
 const baseStatus=await loadBase(gameWin);
 const r=await fetch(BUILDER,{cache:'no-store'});if(!r.ok)throw Error('ページ別UI取得失敗 HTTP '+r.status);
 const addon=await r.text();if(!addon.includes('DYA_TEAM_BUILDER')||!addon.includes("pointer-events:auto"))throw Error('v4 UIファイルが不完全です');
 gameWin.eval(addon);
 const api=gameWin.__DYA_TEAM_BUILDER__,d=api?.diagnostics?.();
 if(!d)throw Error('ページ別UIの起動確認に失敗しました');
 if(d.actionButtons!==d.directlyBound)throw Error(`ボタン接続不足：${d.directlyBound}/${d.actionButtons}`);
 if(d.launcherPointerEvents!=='auto')throw Error('起動ボタンがタップ対象外です');
 console.info('[DYA v4]',{bankStatus,baseStatus,diagnostics:d});
 alert('ダイナマイト野球拡張 v4.0 読み込み完了\n'+bankStatus+'\n'+baseStatus+'\n画面：'+d.page+' / run_mode '+d.runMode+'\n操作ボタン：'+d.directlyBound+'個\nCLUBボタンをタップして開いてください。');
}
main().catch(e=>{console.error('[DYA v4 loader]',e);alert('読み込み失敗：'+(e?.message||e))});
})();