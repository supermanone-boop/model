(()=>{
'use strict';
const BASE='https://raw.githubusercontent.com/supermanone-boop/model/main/dya_addons_100_v1_4.js';
const BUILDER='https://raw.githubusercontent.com/supermanone-boop/model/main/dya_addons_100_v2_builder.js';
const BANK_KEY='dya_roster_bank_v1';
const TEAMS=['エレファンツ','ファルコンズ','モンキーズ','ドッグス','シャークス','リザーズ','タートルズ','クロウズ','アリゲーターズ','ラビッツ','レパーズ','ライノス'];
const wait=(test,ms=30000)=>new Promise((resolve,reject)=>{const start=Date.now(),timer=setInterval(()=>{let ok=false;try{ok=!!test()}catch(_){}if(ok){clearInterval(timer);resolve(true)}else if(Date.now()-start>ms){clearInterval(timer);reject(Error('ゲームの初期化待ちがタイムアウトしました'))}},250)});
function findGameWindow(){
 const candidates=[window];
 for(const frame of document.querySelectorAll('iframe')){try{if(frame.contentWindow)candidates.push(frame.contentWindow)}catch(_){}}
 for(const w of candidates){try{if(w.document?.querySelector('#myCanvas')&&typeof w.team_data==='function'&&typeof w.team_line_up==='function'&&typeof w.team_data_set==='function')return w}catch(_){}}
 return null;
}
function cacheNativeRoster(w){
 let old=null;try{old=JSON.parse(w.localStorage.getItem(BANK_KEY)||'null')}catch(_){}
 if(old?.teams?.length>=12&&old.teams.every(t=>Array.isArray(t.rows)&&t.rows.length>=21))return '保存済みの選手データを使用';
 if(w.__DYA_ADVANCED__)throw Error('標準選手データを正確に保存するため、ゲームを一度再読み込みしてからこのブックマークレットを実行してください');
 const fn=w.team_data;if(typeof fn!=='function')throw Error('ゲームの選手データ関数 team_data がありません');
 const teams=[];for(let t=0;t<12;t++){const rows=[];for(let i=0;i<21;i++){const row=fn.call(w,t,100+i);if(typeof row!=='string'||!row.includes('#'))throw Error(`選手データ取得失敗：${TEAMS[t]} ${i+1}番`);rows.push(row)}teams.push({id:t,name:TEAMS[t],rows})}
 const data={format:'DYA-NATIVE-ROSTER',version:1,capturedAt:new Date().toISOString(),teams};w.localStorage.setItem(BANK_KEY,JSON.stringify(data));
 const chk=JSON.parse(w.localStorage.getItem(BANK_KEY)||'null');if(!chk?.teams||chk.teams.length!==12||chk.teams.some(t=>t.rows.length!==21))throw Error('選手データ保存後の検証に失敗しました');
 return '12チーム・252人の選手データを保存';
}
async function main(){
 let gameWin=null;await wait(()=>{gameWin=findGameWindow();return !!gameWin});
 const bankStatus=cacheNativeRoster(gameWin);
 const r=await fetch(BASE,{cache:'no-store'});if(!r.ok)throw Error('本体JS取得失敗 HTTP '+r.status);let source=await r.text();
 if(!source.includes("getElementById('pitStatControls')"))throw Error('本体JS内に既知のpitHost参照が見つかりません。誤った版を停止しました');
 source=source.replaceAll("getElementById('pitStatControls')","getElementById('pitchStatControls')");
 gameWin.eval(source);
 await wait(()=>!!gameWin.__DYA_ADVANCED__,12000);
 const x=await fetch(BUILDER,{cache:'no-store'});if(!x.ok)throw Error('チーム編成機能の取得失敗 HTTP '+x.status);const addon=await x.text();if(!addon.includes('DYA_TEAM_BUILDER'))throw Error('チーム編成ファイルの内容が不正です');gameWin.eval(addon);
 const d=gameWin.__DYA_TEAM_BUILDER__?.diagnostics?.();if(!d)throw Error('チーム編成機能の起動確認に失敗しました');
 console.info('[DYA v2]',{bankStatus,diagnostics:d});
 alert('ダイナマイト野球拡張 v2.0 読み込み完了\n'+bankStatus+'\n選手編成ボタンから操作できます。');
}
main().catch(e=>{console.error('[DYA v2 loader]',e);alert('読み込み失敗：'+(e?.message||e))});
})();
