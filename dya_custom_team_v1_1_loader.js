(()=>{
'use strict';
const url='https://raw.githubusercontent.com/supermanone-boop/model/main/dya_custom_team_v1_1.js';
fetch(url,{cache:'no-store'}).then(response=>{
  if(!response.ok) throw new Error('HTTP '+response.status);
  return response.text();
}).then(source=>{
  if(!source.includes("DYA_CUSTOM_TEAM_ONLY__")) throw new Error('取得したファイルがアドオン本体ではありません');
  (0,eval)(source);
}).catch(error=>alert('カスタムチームの読み込みに失敗しました: '+(error?.message||error)));
})();
