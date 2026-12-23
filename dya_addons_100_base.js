(() => {
'use strict';
const VERSION = '1.0.0';
const KEY = 'dya_addons_100_v1';
if (!document.querySelector('#myCanvas')) { console.warn('[DYA Addons] ダイナマイト野球の画面が見つかりません'); return; }
if (window.__DYA_ADDONS_100__ && window.__DYA_ADDONS_100__.destroy) {
  window.__DYA_ADDONS_100__.destroy();
}
const $ = (q, r = document) => r.querySelector(q);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num = (v, d = 0) => Number.isFinite(Number(v)) ? Number(v) : d;
const gv = (k, d = undefined) => (typeof window[k] === 'undefined' ? d : window[k]);
const gameReady = () => !!(gv('THREE') && gv('scene') && gv('renderer'));
const cats = ['パネル','画質・演出','試合HUD','選手・チーム','記録・分析','練習ツール','便利ツール'];
const state = {
  tab: 'パネル', search: '', toggles: {}, compact: false, userHidden: false,
  notes: [], logs: [], practice: {swings:0,pitches:0,hits:0,goal:20},
  stopwatch: {running:false,started:0,elapsed:0}, timer: {end:0,label:'',active:false},
  metronome: {active:false,bpm:0}, rosterQuery:'', sortRoster:false,
  lastSnapshot:null, matchStarted:0, matchElapsed:0, lastRunMode:null,
  originals:null, timerHandle:null, audio:null, audioHandle:null,
  lastToast:0, hudVisible:true, drag:{x:0,y:0,active:false}
};
try {
  const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
  if (saved && typeof saved === 'object') {
    Object.assign(state, saved);
    state.stopwatch = Object.assign({running:false,started:0,elapsed:0}, saved.stopwatch || {});
    state.timer = Object.assign({end:0,label:'',active:false}, saved.timer || {});
    state.metronome = Object.assign({active:false,bpm:0}, saved.metronome || {});
    state.practice = Object.assign({swings:0,pitches:0,hits:0,goal:20}, saved.practice || {});
    state.logs = Array.isArray(saved.logs) ? saved.logs.slice(-300) : [];
    state.notes = Array.isArray(saved.notes) ? saved.notes.slice(-100) : [];
  }
} catch (_) {}
const defaults = {
  1:false,2:false,3:true,4:false,5:false,6:true,7:false,8:false,9:false,
  13:false,14:false,15:false,16:false,17:false,18:false,19:false,
  20:false,21:false,22:false,23:false,24:false,25:false,26:false,
  27:false,28:false,29:false,30:false,31:false,32:false,33:false,34:false,
  35:false,36:false,37:false,38:false,39:false,40:false,41:false,42:false,
  43:false,44:false,45:false,46:false,47:false,48:false,49:false,50:false,
  51:false,52:false,53:false,54:false,55:false,56:false,57:false,58:false,
  59:false,61:false,62:false,63:false,64:false,65:false,66:false,67:false,
  68:false,69:false,76:false,84:false,85:false,86:false,87:false,88:false
};
for (const [id, value] of Object.entries(defaults)) if (typeof state.toggles[id] !== 'boolean') state.toggles[id] = value;
function persist() {
  try {
    const s = {...state, originals:null, lastSnapshot:null, timerHandle:null, audio:null, audioHandle:null};
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch (_) {}
}
function toast(message) {
  const node = $('#toast', root);
  if (!node) return;
  node.textContent = message;
  node.classList.add('show');
  state.lastToast = Date.now();
  setTimeout(() => { if (Date.now() - state.lastToast >= 1500) node.classList.remove('show'); }, 1600);
}
function snapshot() {
  const w = window;
  const left = num(gv('score_l'));
  const right = num(gv('score_r'));
  const inning = num(gv('inning_cnt'));
  const half = num(gv('inning_tb'));
  const scoreLI = Array.isArray(gv('score_l_ing')) ? gv('score_l_ing').slice(0,9) : [];
  const scoreRI = Array.isArray(gv('score_r_ing')) ? gv('score_r_ing').slice(0,9) : [];
  const chr = gv('chr', {});
  const p = i => chr && chr[i] ? chr[i] : {};
  return {
    left,right,inning,half,balls:num(gv('cnt_ball')),strikes:num(gv('cnt_strike')),outs:num(gv('cnt_out')),
    hitL:num(gv('hit_l')),hitR:num(gv('hit_r')),pitchCount:num(gv('onl_pitch_cnt',gv('all_pitch_cnt',0))),
    runMode:num(gv('run_mode',-1)),online:num(gv('is_online',0)),teamL:num(gv('team_l',-1)),teamR:num(gv('team_r',-1)),
    nameL:String(gv('name_l','Team L')),nameR:String(gv('name_r','Team R')),
    batter:String(p(0).nm || ''),pitcher:String(p(1).nm || ''),catcher:String(p(2).nm || ''),
    batterStats:Array.isArray(gv('bt_pd')?.[num(gv('inning_tb'))]?.[num(gv('djn')?.[num(gv('inning_tb'))])]) ? gv('bt_pd')[num(gv('inning_tb'))][num(gv('djn')[num(gv('inning_tb'))])].slice(0,19) : null,
    scoreLI,scoreRI,svFps:num(gv('sv_flt',gv('flt',0))),
    ballMode:num(gv('ball_mode',0)),pitchType:num(gv('v_pitch_type',-1)),
    when:Date.now()
  };
}
function addLog(type, text) {
  state.logs.push({time:Date.now(),type,text});
  if (state.logs.length > 300) state.logs.splice(0,state.logs.length-300);
}
function trackChanges(s) {
  const p = state.lastSnapshot;
  if (!p) { state.lastSnapshot = s; return; }
  if (s.left !== p.left) addLog('score', `${s.nameL}: ${p.left} → ${s.left}`);
  if (s.right !== p.right) addLog('score', `${s.nameR}: ${p.right} → ${s.right}`);
  if (s.hitL !== p.hitL) addLog('hit', `${s.nameL} 安打数 ${p.hitL} → ${s.hitL}`);
  if (s.hitR !== p.hitR) addLog('hit', `${s.nameR} 安打数 ${p.hitR} → ${s.hitR}`);
  if (s.inning !== p.inning || s.half !== p.half) addLog('inning', `${s.inning}回${s.half === 0 ? '表' : '裏'}`);
  if (s.balls !== p.balls || s.strikes !== p.strikes || s.outs !== p.outs) {
    addLog('count', `B${s.balls}・S${s.strikes}・O${s.outs}`);
  }
  if (s.pitchCount > p.pitchCount) addLog('pitch', `投球カウント ${s.pitchCount}`);
  state.lastSnapshot = s;
}
function captureOriginals() {
  if (!gameReady() || state.originals) return;
  const scene = gv('scene'), renderer = gv('renderer');
  const amb = [];
  scene.traverse?.(o => { if (o && o.isAmbientLight) amb.push({object:o,intensity:o.intensity}); });
  state.originals = {
    fog: scene.fog ? scene.fog.clone?.() || scene.fog : null,
    background: scene.background?.clone?.() || scene.background,
    amb, pixelRatio: renderer.getPixelRatio?.() || window.devicePixelRatio || 1
  };
}
function setFog(enabled, far) {
  if (!gameReady()) return toast('ゲームの読み込み完了後に実行してください');
  captureOriginals();
  const scene = gv('scene'), THREE = gv('THREE');
  if (!enabled) { scene.fog = null; return; }
  if (!scene.fog) scene.fog = state.originals?.fog?.clone?.() || new THREE.Fog(0xcce0ff,1000,1001);
  scene.fog.near = Math.min(100, num(scene.fog.near,100));
  scene.fog.far = far || num(scene.fog.far,1001);
}
function setBackground(hex) {
  if (!gameReady()) return toast('ゲームの読み込み完了後に実行してください');
  captureOriginals();
  const THREE = gv('THREE');
  gv('scene').background = new THREE.Color(hex);
}
function setAmbient(intensity) {
  if (!gameReady()) return toast('ゲームの読み込み完了後に実行してください');
  captureOriginals();
  gv('scene').traverse?.(o => { if (o && o.isAmbientLight) o.intensity = intensity; });
}
function setPixelRatio(value) {
  if (!gameReady()) return toast('ゲームの読み込み完了後に実行してください');
  captureOriginals();
  const r = gv('renderer');
  r.setPixelRatio(Math.min(2, Math.max(.5, value)));
  toast(`描画倍率 ${value.toFixed(2)}x`);
}
function resetGraphics() {
  if (!gameReady()) return;
  captureOriginals();
  const o = state.originals, s = gv('scene'), r = gv('renderer');
  s.fog = o.fog?.clone?.() || o.fog || null;
  s.background = o.background?.clone?.() || o.background;
  for (const a of o.amb) if (a.object) a.object.intensity = a.intensity;
  r.setPixelRatio(o.pixelRatio);
  [13,14,15,16,17,18,19,20,21,22,23,24,25].forEach(id => state.toggles[id]=false);
  persist(); renderList(); toast('画質設定を初期状態に戻しました');
}
function getTeams() {
  const data = gv('bt_pd', []), tc = gv('team_color', []);
  const teams = [];
  for (let t=0;t<2;t++) {
    const source = Array.isArray(data?.[t]) ? data[t] : [];
    const players = source.slice(0,9).map((r,i) => ({
      order:i+1, name:String(r?.[14] || `選手${i+1}`), stats:Array.isArray(r) ? r.slice(0,14).map(v=>num(v)) : [],
      uniform:String(r?.[15] ?? ''), traits:String(r?.[16] ?? ''), number:r?.[17] ?? ''
    }));
    const teamId = num(gv(t===0?'team_l':'team_r',-1),-1);
    teams.push({side:t,id:teamId,name:String(gv(t===0?'name_l':'name_r',t===0?'Team L':'Team R')),color:Array.isArray(tc)?tc[teamId]||'#777777':'#777777',players});
  }
  return teams;
}
function rosterLines(which) {
  const teams = getTeams();
  let list = which === 'left' ? [teams[0]] : which === 'right' ? [teams[1]] : which === 'own' ? [teams[num(gv('my_tb',0))===0?0:1]] : which === 'opp' ? [teams[num(gv('my_tb',0))===0?1:0]] : teams;
  const out=[];
  for (const team of list) {
    let arr=team.players.slice();
    if (state.sortRoster) arr.sort((a,b)=>a.name.localeCompare(b.name,'ja'));
    const q=state.rosterQuery.trim().toLowerCase();
    if (q) arr=arr.filter(p=>p.name.toLowerCase().includes(q));
    out.push({team,players:arr});
  }
  return out;
}
function scoreInnings(s) {
  const n = Math.max(3,Math.min(9, s.inning || 3));
  const left = s.scoreLI.slice(0,n).map(x=>x ?? '-').join('  ');
  const right = s.scoreRI.slice(0,n).map(x=>x ?? '-').join('  ');
  return `L ${left}  |  R ${right}`;
}
function fmtTime(ms) {
  const t=Math.max(0,Math.floor(ms/1000));
  return `${String(Math.floor(t/3600)).padStart(2,'0')}:${String(Math.floor(t%3600/60)).padStart(2,'0')}:${String(t%60).padStart(2,'0')}`;
}
function matchElapsed() {
  if (state.matchStarted) return Date.now()-state.matchStarted;
  return state.matchElapsed || 0;
}
function onlineLabel(s) { return s.online===1 ? 'オンライン対戦' : s.online===0 ? 'オフライン／CPU' : '状態不明'; }
function gameModeLabel(s) {
  const m={1:'メニュー',3:'試合準備',4:'接続中',5:'通信終了',9:'ルーム設定',10:'試合中',56:'チーム選択',81:'登録画面',82:'保存処理'};
  return m[s.runMode] || `モード ${s.runMode}`;
}
function teamCard(which) {
  const teams=rosterLines(which);
  return teams.map(({team,players})=>`<section class="hudsection"><b><i style="background:${esc(team.color)}"></i>${esc(team.name)}（${team.players.length}人）</b>${players.map(p=>`<div class="hudrow"><span>${p.order}. ${esc(p.name)}</span><small>${p.stats.slice(0,5).join(' / ')}</small></div>`).join('')}</section>`).join('');
}
function buildHud(s) {
  if (!root || !$('#hud',root)) return;
  const on=id=>!!state.toggles[id];
  const blocks=[];
  if (on(1) || on(27)) blocks.push(`<section class="hudsection"><b>スコア</b><div class="scoreline"><strong>${esc(s.nameL)}</strong><strong>${s.left}</strong><span>－</span><strong>${s.right}</strong><strong>${esc(s.nameR)}</strong></div></section>`);
  if (on(28) || on(66)) blocks.push(`<section class="hudsection"><b>イニング別得点</b><div class="hudsmall">${esc(scoreInnings(s))}</div></section>`);
  if (on(29) || on(30) || on(1)) blocks.push(`<section class="hudsection"><b>${s.inning}回 ${s.half===0?'表':'裏'}</b><div class="hudsmall">${on(30)?`攻守コード: ${s.half}`:''}</div></section>`);
  if (on(31)||on(32)||on(33)||on(1)) blocks.push(`<section class="hudsection"><b>カウント</b><div class="countline">${on(31)||on(1)?`B ${s.balls}`:''} ${on(32)||on(1)?`S ${s.strikes}`:''} ${on(33)||on(1)?`O ${s.outs}`:''}</div></section>`);
  if (on(34)||on(57)||on(1)) {
    const bs=gv('bs_p',[]), names=['一塁','二塁','三塁'];
    blocks.push(`<section class="hudsection"><b>走者</b><div class="baseLine">${names.map((n,i)=>`<span class="base ${num(bs?.[i+1])? 'occupied':''}">${n} ${num(bs?.[i+1])?'●':'○'}</span>`).join('')}</div></section>`);
  }
  if (on(35)||on(36)||on(37)||on(1)) blocks.push(`<section class="hudsection"><b>選手</b>${on(35)||on(1)?`<div>打者：${esc(s.batter||'—')}</div>`:''}${on(36)||on(1)?`<div>投手：${esc(s.pitcher||'—')}</div>`:''}${on(37)?`<div>捕手：${esc(s.catcher||'—')}</div>`:''}</section>`);
  if (on(38)||on(39)||on(40)||on(41)||on(1)) blocks.push(`<section class="hudsection"><b>試合情報</b>${on(38)||on(1)?`<div>${esc(s.nameL)} vs ${esc(s.nameR)}</div>`:''}${on(39)?`<div>チームID ${s.teamL} / ${s.teamR}</div>`:''}${on(40)||on(1)?`<div>${esc(onlineLabel(s))}</div>`:''}${on(41)?`<div>${esc(gameModeLabel(s))}</div>`:''}</section>`);
  if (on(42)||on(43)||on(44)) blocks.push(`<section class="hudsection"><b>システム</b>${on(42)?`<div>試合時間 ${fmtTime(matchElapsed())}</div>`:''}${on(43)?`<div>FPS目安 ${s.svFps}</div>`:''}${on(44)?`<div>画面 ${window.innerWidth} × ${window.innerHeight}</div>`:''}</section>`);
  if (on(45)||on(46)||on(99)) {
    const inf=gv('renderer')?.info;
    blocks.push(`<section class="hudsection"><b>描画負荷</b>${on(45)?`<div>Draw Calls ${num(inf?.render?.calls)}</div>`:''}${on(46)?`<div>Triangles ${num(inf?.render?.triangles).toLocaleString()}</div>`:''}${on(99)?`<div>Geometries ${num(inf?.memory?.geometries)} / Textures ${num(inf?.memory?.textures)}</div>`:''}</section>`);
  }
  if (on(47)||on(48)||on(49)||on(50)||on(51)||on(52)||on(53)||on(54)||on(55)||on(56)||on(58)||on(59)) {
    const which=on(48)?'own':on(49)?'opp':on(47)?'both':(s.half===0?'left':'right');
    let html=teamCard(which);
    if (on(51) && s.batterStats) html+=`<section class="hudsection"><b>打者能力値（元データ）</b><div class="hudsmall">${s.batterStats.slice(0,14).map((v,i)=>`${i+1}:${v}`).join('　')}</div></section>`;
    if (on(52)) { const p=gv('pch_dat',[])?.[num(gv('inning_rv'))] || []; html+=`<section class="hudsection"><b>投手データ</b><div>${esc(p[9]||s.pitcher||'—')} / 能力コード ${esc((p.slice(0,9).join(','))||'—')}</div></section>`; }
    if (on(53)) { const p=gv('pch_dat',[])?.[num(gv('inning_rv'))] || []; html+=`<section class="hudsection"><b>投球属性コード</b><div>${esc(p[11] ?? '—')}</div></section>`; }
    if (on(54)) html+=`<section class="hudsection"><b>チームカラー</b><div class="colorrow"><span style="background:${esc(getTeams()[0].color)}"></span>${esc(getTeams()[0].name)} <span style="background:${esc(getTeams()[1].color)}"></span>${esc(getTeams()[1].name)}</div></section>`;
    if (on(55)||on(56)) { const ch=gv('chr',{}); const rows=[]; for(let i=3;i<=9;i++){const p=ch?.[i]||{};rows.push(`${esc(p.nm||`守備選手${i-2}`)}${on(56)?` / 速度 ${num(p.max_speed).toFixed(3)}`:''}`)} html+=`<section class="hudsection"><b>守備選手</b>${rows.map(x=>`<div class="hudsmall">${x}</div>`).join('')}</section>`; }
    if (on(58)) html+=`<section class="hudsection"><b>検索中</b>${esc(state.rosterQuery||'（すべて）')}</section>`;
    if (on(59)) html+=`<section class="hudsection"><b>並び順</b>選手名順</section>`;
    blocks.push(html);
  }
  if (on(61)||on(63)||on(64)||on(65)) {
    const filters=[on(63)&&'count',on(64)&&'score',on(65)&&'hit'].filter(Boolean);
    const entries=state.logs.slice(-7).filter(x=>filters.length===0||filters.includes(x.type));
    blocks.push(`<section class="hudsection"><b>イベント記録</b>${entries.length?entries.map(x=>`<div class="hudsmall">${new Date(x.time).toLocaleTimeString()} ${esc(x.text)}</div>`).join(''):'<div class="hudsmall">まだ記録はありません</div>'}</section>`);
  }
  if (on(62)||on(67)) blocks.push(`<section class="hudsection"><b>投球記録</b><div>${on(62)?`ゲーム側投球カウンター：${s.pitchCount}`:''}${on(67)?` / 1回平均：${(s.pitchCount/Math.max(1,s.inning)).toFixed(1)}`:''}</div></section>`);
  if (on(68)||on(69)) blocks.push(`<section class="hudsection"><b>セッション</b><div>経過 ${fmtTime(matchElapsed())} / ${on(69)?`ローカル記録 ${state.logs.length}件`:''}</div></section>`);
  if (on(76)) blocks.push(`<section class="hudsection"><b>ストップウォッチ</b>${fmtTime(state.stopwatch.elapsed+(state.stopwatch.running?Date.now()-state.stopwatch.started:0))}</section>`);
  if (state.timer.active) blocks.push(`<section class="hudsection timerbox"><b>${esc(state.timer.label)}</b><strong>${fmtTime(Math.max(0,state.timer.end-Date.now()))}</strong></section>`);
  if (on(84)||on(85)||on(86)||on(87)) blocks.push(`<section class="hudsection"><b>練習カウンター</b>${on(84)?`<div>スイング ${state.practice.swings}</div>`:''}${on(85)?`<div>投球 ${state.practice.pitches}</div>`:''}${on(86)?`<div>安打 ${state.practice.hits}</div>`:''}${on(87)?`<div>目標 ${state.practice.swings}/${state.practice.goal}</div>`:''}</section>`);
  $('#hud',root).innerHTML = blocks.length ? blocks.join('') : '';
  $('#hud',root).classList.toggle('visible', blocks.length>0 && state.hudVisible);
}
function saveBlob(name, text, type='text/plain;charset=utf-8') {
  const blob=new Blob([text],{type}); const url=URL.createObjectURL(blob);
  const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('クリップボードにコピーしました'); }
  catch (_) { const ta=document.createElement('textarea');ta.value=text;document.body.appendChild(ta);ta.select();try{document.execCommand('copy');toast('コピーしました')}catch(e){toast('コピーできませんでした')}ta.remove(); }
}
function gameReport() {
  const s=snapshot();
  return {addonVersion:VERSION,game:{version:gv('game_ver','unknown'),runMode:s.runMode,online:s.online,inning:s.inning,half:s.half,balls:s.balls,strikes:s.strikes,outs:s.outs,score:{left:s.left,right:s.right},teams:[s.nameL,s.nameR],hits:[s.hitL,s.hitR],pitchCount:s.pitchCount},logs:state.logs,notes:state.notes,practice:state.practice,createdAt:new Date().toISOString()};
}
function exportRoster() {
  const rows=[['side','team','order','name',...Array.from({length:14},(_,i)=>`stat${i+1}`),'uniform','traits','number']];
  for(const t of getTeams()) for(const p of t.players) rows.push([t.side===0?'L':'R',t.name,p.order,p.name,...p.stats,p.uniform,p.traits,p.number]);
  const csv=rows.map(r=>r.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\r\n');
  saveBlob('dya_roster.csv','\ufeff'+csv,'text/csv;charset=utf-8');
}
function exportMatchCSV() {
  const rows=[['time','type','event'],...state.logs.map(x=>[new Date(x.time).toISOString(),x.type,x.text])];
  const csv=rows.map(r=>r.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\r\n');
  saveBlob('dya_match_log.csv','\ufeff'+csv,'text/csv;charset=utf-8');
}
function downloadJson() { saveBlob('dya_match_data.json',JSON.stringify(gameReport(),null,2),'application/json;charset=utf-8'); }
function startCountdown(seconds,label) {
  const sec=Math.max(1,Math.min(3600,num(seconds,60)));
  state.timer={end:Date.now()+sec*1000,label:label||`${sec}秒タイマー`,active:true};
  persist(); toast(`${sec}秒タイマーを開始しました`);
}
function beep(freq=660,duration=.09) {
  try {
    const AC=window.AudioContext||window.webkitAudioContext;
    if(!AC)return;
    state.audio=state.audio||new AC();
    if(state.audio.state==='suspended')state.audio.resume();
    const osc=state.audio.createOscillator(),gain=state.audio.createGain();
    osc.frequency.value=freq;gain.gain.value=.055;osc.connect(gain);gain.connect(state.audio.destination);
    osc.start();gain.gain.exponentialRampToValueAtTime(.0001,state.audio.currentTime+duration);osc.stop(state.audio.currentTime+duration);
  } catch (_) {}
}
function stopMetronome() {
  state.metronome.active=false;
  if(state.audioHandle)clearInterval(state.audioHandle);
  state.audioHandle=null;persist();
}
function startMetronome(bpm) {
  stopMetronome();
  state.metronome={active:true,bpm};
  let beat=0;beep(880);
  state.audioHandle=setInterval(()=>{beep(++beat%4===0?880:620)},60000/bpm);
  persist();toast(`${bpm} BPM を開始しました。もう一度押すと停止します`);
}
function timerStop() { state.timer.active=false; state.timer.end=0; persist(); }
function startStopwatch() {
  if(state.stopwatch.running){state.stopwatch.elapsed+=Date.now()-state.stopwatch.started;state.stopwatch.running=false;state.toggles[76]=false;toast('ストップウォッチを停止しました')}
  else {state.stopwatch.started=Date.now();state.stopwatch.running=true;state.toggles[76]=true;toast('ストップウォッチを開始しました')}
  persist();buildHud(snapshot());
}
function addNote(text) {
  const t=String(text||'').trim();if(!t)return;
  state.notes.push({time:Date.now(),text:t});if(state.notes.length>100)state.notes.shift();persist();toast('メモを保存しました');
}
const featureDefs=[];
function toggle(id,cat,name,desc) { featureDefs.push({id,cat,name,desc,type:'toggle'}); }
function action(id,cat,name,desc,run) { featureDefs.push({id,cat,name,desc,type:'action',run}); }
// 1–12: Panel and accessibility
 toggle(1,'パネル','クイックHUD','有効にするとスコア・カウントなどの小型表示を出します。');
 toggle(2,'パネル','コンパクト表示','設定パネルの行間と余白を縮小します。');
 toggle(3,'パネル','ダークテーマ','暗色の設定パネルに切り替えます。');
 toggle(4,'パネル','大きな文字','設定パネルの文字を読みやすく拡大します。');
 toggle(5,'パネル','高コントラスト','文字と枠のコントラストを強めます。');
 toggle(6,'パネル','アニメーション軽減','パネルの動きを抑えます。');
 toggle(7,'パネル','半透明パネル','設定パネルの背景を半透明にします。');
 toggle(8,'パネル','パネル位置を固定','ヘッダーをドラッグして動かせないようにします。');
 toggle(9,'パネル','試合中だけパネル表示','run_modeが試合中のときだけパネルを表示します。');
 action(10,'パネル','パネルを隠す','右下の丸いボタン、またはAlt+Mで再表示できます。',()=>hidePanel());
 action(11,'パネル','設定を保存','現在の表示設定を端末内に保存します。',()=>{persist();toast('設定を保存しました')});
 action(12,'パネル','パネル設定を初期化','パネルの表示設定だけを初期状態に戻します。',()=>resetPanelSettings());
// 13–26: Visual settings
 toggle(13,'画質・演出','霧の表示','球場のフォグ表示を切り替えます。');
 action(14,'画質・演出','霧：近距離','フォグの遠方距離を700に設定します。',()=>setFog(true,700));
 action(15,'画質・演出','霧：標準','フォグの遠方距離を1200に設定します。',()=>setFog(true,1200));
 action(16,'画質・演出','霧：遠距離','フォグの遠方距離を1800に設定します。',()=>setFog(true,1800));
 action(17,'画質・演出','背景：晴天色','背景を晴天の青にします。',()=>setBackground(0xcce0ff));
 action(18,'画質・演出','背景：曇天色','背景を曇天のグレーにします。',()=>setBackground(0xb7c4d0));
 action(19,'画質・演出','背景：夕景色','背景を夕方の濃紺にします。',()=>setBackground(0x28364f));
 action(20,'画質・演出','環境光：明るい','AmbientLightの明るさを1.4にします。',()=>setAmbient(1.4));
 action(21,'画質・演出','環境光：標準','AmbientLightの明るさを1.2にします。',()=>setAmbient(1.2));
 action(22,'画質・演出','環境光：控えめ','AmbientLightの明るさを0.75にします。',()=>setAmbient(.75));
 action(23,'画質・演出','描画倍率：端末標準','端末のdevicePixelRatioに合わせます。',()=>setPixelRatio(Math.min(2,window.devicePixelRatio||1)));
 action(24,'画質・演出','描画倍率：1.0x','描画負荷を抑える標準倍率にします。',()=>setPixelRatio(1));
 action(25,'画質・演出','描画倍率：0.75x','描画負荷をさらに抑えます。画面は少し粗くなります。',()=>setPixelRatio(.75));
 action(26,'画質・演出','画質設定を復元','このアドオンを読み込んだ時点の画質設定に戻します。',resetGraphics);
// 27–46: HUD and runtime monitors
 toggle(27,'試合HUD','スコア表示','両チームの現在スコアをHUDに表示します。');
 toggle(28,'試合HUD','イニング別スコア','各イニングの得点配列を表示します。');
 toggle(29,'試合HUD','回・表裏表示','現在の回と表裏を表示します。');
 toggle(30,'試合HUD','攻守コード表示','inning_tbの値を確認できます。');
 toggle(31,'試合HUD','ボールカウント','Bカウントを表示します。');
 toggle(32,'試合HUD','ストライクカウント','Sカウントを表示します。');
 toggle(33,'試合HUD','アウトカウント','アウト数を表示します。');
 toggle(34,'試合HUD','走者状況','塁上の走者フラグを表示します。');
 toggle(35,'試合HUD','現在の打者','ゲーム内の打者名を表示します。');
 toggle(36,'試合HUD','現在の投手','ゲーム内の投手名を表示します。');
 toggle(37,'試合HUD','現在の捕手','ゲーム内の捕手名を表示します。');
 toggle(38,'試合HUD','チーム名','両チーム名を表示します。');
 toggle(39,'試合HUD','チームID','チームIDを表示します。');
 toggle(40,'試合HUD','対戦方式','オンライン／オフライン状態を表示します。');
 toggle(41,'試合HUD','ゲームモード','ゲーム内部のモード番号と概要を表示します。');
 toggle(42,'試合HUD','試合経過時間','アドオンが試合開始を検出してからの時間を表示します。');
 toggle(43,'試合HUD','FPS目安','ゲーム側が記録しているフレーム数の値を表示します。');
 toggle(44,'試合HUD','画面サイズ','画面の幅と高さを表示します。');
 toggle(45,'試合HUD','描画コール数','Three.jsのrenderer.info.render.callsを表示します。');
 toggle(46,'試合HUD','描画三角形数','Three.jsのrenderer.info.render.trianglesを表示します。');
// 47–60: Roster and player information
 toggle(47,'選手・チーム','両チームの先発一覧','ゲーム側の打順データから9人分を表示します。');
 toggle(48,'選手・チーム','自分側の先発一覧','my_tbを使って自分側の先発を表示します。');
 toggle(49,'選手・チーム','相手側の先発一覧','自分側と反対の先発を表示します。');
 toggle(50,'選手・チーム','打順一覧','現在読み込まれている打順データを表示します。');
 toggle(51,'選手・チーム','打者能力値','ゲーム内部に保存された14個の能力値を元データのまま表示します。');
 toggle(52,'選手・チーム','投手データ','投手配列の能力コードを表示します。');
 toggle(53,'選手・チーム','投球属性コード','投手の投球属性コードを表示します。');
 toggle(54,'選手・チーム','チームカラー','読み込まれているチームカラーを表示します。');
 toggle(55,'選手・チーム','守備選手一覧','守備側の選手名を表示します。');
 toggle(56,'選手・チーム','守備選手の速度値','守備選手のmax_speedを表示します。');
 toggle(57,'選手・チーム','走者詳細','一・二・三塁の走者フラグを表示します。');
 action(58,'選手・チーム','選手名検索','選手一覧の名前フィルターを設定します。',()=>{const q=prompt('検索する選手名を入力してください','');if(q!==null){state.rosterQuery=q;state.toggles[47]=true;persist();buildHud(snapshot());renderList()}});
 toggle(59,'選手・チーム','選手名順に並べ替え','表示する選手一覧を名前順にします。');
 action(60,'選手・チーム','先発一覧をCSV出力','両チームの9人分と未加工の能力値をCSVで保存します。',exportRoster);
// 61–75: Local logs and analysis
 toggle(61,'記録・分析','最近のイベント','スコア・安打・カウントの変化をローカル記録します。');
 toggle(62,'記録・分析','投球カウンター','ゲーム側の投球カウンターを表示します。');
 toggle(63,'記録・分析','カウント変化ログ','B/S/Oの変化だけを表示します。');
 toggle(64,'記録・分析','スコア変化ログ','スコアの変化だけを表示します。');
 toggle(65,'記録・分析','安打変化ログ','安打数の変化だけを表示します。');
 toggle(66,'記録・分析','イニング得点表','得点配列を簡易表示します。');
 toggle(67,'記録・分析','1回あたりの投球数','投球数を現在の回数で割った参考値を表示します。');
 toggle(68,'記録・分析','セッション時間','アドオンが検出した試合経過時間を表示します。');
 toggle(69,'記録・分析','記録件数','端末内のイベント記録件数を表示します。');
 action(70,'記録・分析','試合サマリーをコピー','現在のスコア・カウント・選手名をコピーします。',()=>{const s=snapshot();copyText(`${s.nameL} ${s.left} - ${s.right} ${s.nameR}\n${s.inning}回${s.half===0?'表':'裏'} B${s.balls} S${s.strikes} O${s.outs}\n打者:${s.batter} 投手:${s.pitcher}\n安打:${s.hitL}-${s.hitR}`)});
 action(71,'記録・分析','試合データをJSON出力','ゲーム状態のスナップショットとローカル記録を保存します。',downloadJson);
 action(72,'記録・分析','イベントログをCSV出力','記録されたイベントの時刻・種類・内容を保存します。',exportMatchCSV);
 action(73,'記録・分析','試合メモを追加','試合に関するメモを端末内に保存します。',()=>{const v=prompt('保存するメモを入力してください','');if(v!==null)addNote(v)});
 action(74,'記録・分析','クイックメモ','短いメモを1件追加します。',()=>{const v=prompt('メモ','');if(v!==null)addNote(v)});
 action(75,'記録・分析','イベント記録を消去','この端末のアドオン内に保存したイベント記録だけを消去します。',()=>{if(confirm('アドオンのイベント記録を消去しますか？')){state.logs=[];state.lastSnapshot=snapshot();persist();buildHud(snapshot());toast('イベント記録を消去しました')}});
// 76–90: Practice tools (no game inputs are automated)
 action(76,'練習ツール','ストップウォッチ開始／停止','手動練習の時間を計測します。',startStopwatch);
 action(77,'練習ツール','30秒タイマー','30秒のローカルタイマーを開始します。',()=>startCountdown(30,'30秒タイマー'));
 action(78,'練習ツール','60秒タイマー','60秒のローカルタイマーを開始します。',()=>startCountdown(60,'60秒タイマー'));
 action(79,'練習ツール','90秒タイマー','90秒のローカルタイマーを開始します。',()=>startCountdown(90,'90秒タイマー'));
 action(80,'練習ツール','カスタムタイマー','秒数を指定してタイマーを開始します。',()=>{const v=prompt('秒数を入力してください（1〜3600）','120');if(v!==null)startCountdown(num(v,120),'カスタムタイマー')});
 action(81,'練習ツール','メトロノーム 60 BPM','ローカル音で60 BPMを鳴らします。',()=>state.metronome.active&&state.metronome.bpm===60?stopMetronome():startMetronome(60));
 action(82,'練習ツール','メトロノーム 90 BPM','ローカル音で90 BPMを鳴らします。',()=>state.metronome.active&&state.metronome.bpm===90?stopMetronome():startMetronome(90));
 action(83,'練習ツール','メトロノーム 120 BPM','ローカル音で120 BPMを鳴らします。',()=>state.metronome.active&&state.metronome.bpm===120?stopMetronome():startMetronome(120));
 action(84,'練習ツール','スイング練習数 +1','手動でスイング練習回数を記録します。',()=>{state.practice.swings++;persist();buildHud(snapshot());toast(`スイング ${state.practice.swings}`)});
 action(85,'練習ツール','投球練習数 +1','手動で投球練習回数を記録します。',()=>{state.practice.pitches++;persist();buildHud(snapshot());toast(`投球 ${state.practice.pitches}`)});
 action(86,'練習ツール','安打練習数 +1','手動で安打練習回数を記録します。',()=>{state.practice.hits++;persist();buildHud(snapshot());toast(`安打 ${state.practice.hits}`)});
 action(87,'練習ツール','スイング目標を設定','スイング練習の目標回数を設定します。',()=>{const v=prompt('目標回数','20');if(v!==null){state.practice.goal=Math.max(1,Math.min(9999,num(v,20)));state.toggles[87]=true;persist();buildHud(snapshot())}});
 action(88,'練習ツール','練習メモ','練習内容をメモします。',()=>{const v=prompt('練習メモ','');if(v!==null)addNote(v)});
 action(89,'練習ツール','練習テーマをランダム選択','練習用のテーマを1つ表示します。',()=>{const a=['スイングのタイミングを一定にする','ストライクゾーンを意識して待つ','打順ごとの役割を確認する','守備位置と選手能力を見直す','投球数とカウントを記録する','1イニングごとに結果を振り返る'];toast('練習テーマ：'+a[Math.floor(Math.random()*a.length)])});
 action(90,'練習ツール','練習カウンターをリセット','手動で加算した練習回数を0にします。',()=>{if(confirm('練習カウンターをリセットしますか？')){state.practice={swings:0,pitches:0,hits:0,goal:20};persist();buildHud(snapshot());toast('練習カウンターをリセットしました')}});
// 91–100: Miscellaneous utilities
 action(91,'便利ツール','点差計算','現在のスコア差を表示します。',()=>{const s=snapshot();toast(`点差：${Math.abs(s.left-s.right)}点（${s.left===s.right?'同点':s.left>s.right?s.nameL+'がリード':s.nameR+'がリード'}）`)});
 action(92,'便利ツール','1回あたり得点','現在の総得点を回数で割った参考値を表示します。',()=>{const s=snapshot();toast(`平均得点：${((s.left+s.right)/Math.max(1,s.inning*2)).toFixed(2)}点／チーム・回`)});
 action(93,'便利ツール','野球用語ミニ辞典','基本用語の説明を表示します。',()=>showInfo('野球用語ミニ辞典','B：ボール。S：ストライク。O：アウト。\n先発：試合開始時に出場する選手。\n打順：攻撃する選手の順番。\n表／裏：各イニングの前半／後半。'));
 action(94,'便利ツール','塁座標リファレンス','ゲーム内の塁座標配列が存在する場合に値を表示します。',()=>{const x=gv('bs_x',[]),z=gv('bs_z',[]);const a=[];for(let i=1;i<=4;i++)a.push(`${i===4?'本塁':i+'塁'}: x=${num(x?.[i]).toFixed(2)}, z=${num(z?.[i]).toFixed(2)}`);showInfo('塁座標（ゲーム内部値）',a.join('\n'))});
 action(95,'便利ツール','操作メモ','ページが受け付けるタッチ／マウス操作の概要を表示します。',()=>showInfo('操作メモ','ゲーム画面はタッチ操作に対応しています。PC版ページではマウス入力を受け付けます。\nこのアドオンはゲーム操作を自動化せず、入力イベントも変更しません。'));
 action(96,'便利ツール','現在のゲーム状態をコピー','主要な試合状態をテキストでコピーします。',()=>{const s=snapshot();copyText(JSON.stringify(s,null,2))});
 action(97,'便利ツール','診断レポートをコピー','描画環境と読み込み状態をまとめてコピーします。',()=>{const r=gv('renderer'),i=r?.info;const d={addon:VERSION,ready:gameReady(),three:gv('THREE')?.REVISION,gameVersion:gv('game_ver'),runMode:gv('run_mode'),online:gv('is_online'),screen:[innerWidth,innerHeight],pixelRatio:r?.getPixelRatio?.(),render:i?.render,memory:i?.memory};copyText(JSON.stringify(d,null,2))});
 action(98,'便利ツール','ゲーム・アドオンのバージョン','ゲーム側とアドオン側のバージョンを表示します。',()=>showInfo('バージョン',`ダイナマイト野球 game_ver: ${esc(gv('game_ver','不明'))}\nThree.js: r${esc(gv('THREE')?.REVISION||'不明')}\nDYA Addons: ${VERSION}`));
 toggle(99,'便利ツール','パフォーマンスモニター','描画コール・三角形・メモリ使用数をHUDに追加します。');
 action(100,'便利ツール','アドオン動作チェック','ゲーム接続と主要データの取得可否を確認します。',()=>{const s=snapshot();const tests=[['Three.js',!!gv('THREE')],['Scene',!!gv('scene')],['Renderer',!!gv('renderer')],['選手データ',!!gv('chr')],['試合状態',typeof gv('run_mode')==='number'],['スコア',typeof gv('score_l')==='number'&&typeof gv('score_r')==='number']];showInfo('アドオン動作チェック',tests.map(([n,b])=>`${b?'OK':'未読込'}：${n}`).join('\n')+`\n現在のrun_mode：${s.runMode}`)});
function showInfo(title,text) { const box=$('#infoBox',root);$('#infoTitle',root).textContent=title;$('#infoText',root).textContent=text;box.classList.add('open'); }
function hideInfo() { $('#infoBox',root).classList.remove('open'); }
function resetPanelSettings() {
  [1,2,3,4,5,6,7,8,9].forEach(id=>state.toggles[id]=defaults[id]||false);
  state.compact=false;state.userHidden=false;state.tab='パネル';state.search='';
  persist();applyPanelStyle();renderList();showPanel();toast('パネル設定を初期化しました');
}
function applyPanelStyle() {
  const p=$('#panel',root);if(!p)return;
  p.classList.toggle('compact',!!state.toggles[2]);
  p.classList.toggle('light',!state.toggles[3]);
  p.classList.toggle('large',!!state.toggles[4]);
  p.classList.toggle('contrast',!!state.toggles[5]);
  p.classList.toggle('reduced',!!state.toggles[6]);
  p.classList.toggle('translucent',!!state.toggles[7]);
  $('#lockState',root).textContent=state.toggles[8]?'固定中':'移動可';
  $('#featureCount',root).textContent=`${featureDefs.length}項目`;
  const auto=!!state.toggles[9];
  if(state.userHidden || (auto && num(gv('run_mode',-1))!==10)){p.style.display='none';$('#launcher',root).style.display='block';}
  else {p.style.display='flex';$('#launcher',root).style.display='none';}
}
function showPanel() { state.userHidden=false;$('#panel',root).style.display='flex';$('#launcher',root).style.display='none';applyPanelStyle(); }
function hidePanel() { state.userHidden=true;$('#panel',root).style.display='none';$('#launcher',root).style.display='block'; }
function renderList() {
  const list=$('#featureList',root);if(!list)return;
  const q=state.search.trim().toLowerCase();
  const items=featureDefs.filter(f=>(state.tab==='すべて'||f.cat===state.tab) && (!q||`${f.id} ${f.name} ${f.desc}`.toLowerCase().includes(q)));
  list.innerHTML=items.map(f=>`<button class="feature ${f.type==='toggle'&&state.toggles[f.id]?'on':''}" data-id="${f.id}" type="button"><span class="featureNo">${f.id}</span><span class="featureText"><b>${esc(f.name)}</b><small>${esc(f.desc)}</small></span><span class="featureState">${f.type==='toggle'?(state.toggles[f.id]?'ON':'OFF'):'実行'}</span></button>`).join('')||'<div class="empty">該当する項目がありません。</div>';
  $('#tabTitle',root).textContent=state.tab;
}
function renderTabs() {
  const nav=$('#tabs',root);nav.innerHTML=['すべて',...cats].map(c=>`<button type="button" data-tab="${esc(c)}" class="tab ${state.tab===c?'active':''}">${esc(c)}</button>`).join('');
}
function toggleFeature(id) {
  const f=featureDefs.find(x=>x.id===id);if(!f)return;
  if(f.type==='action') { try { f.run(); } catch(e) { console.error('[DYA Addons]',e);toast(`実行エラー：${f.name}`); } }
  else {
    state.toggles[id]=!state.toggles[id];
    if(id===13) setFog(!!state.toggles[id]);
    if(id===59) state.sortRoster=!!state.toggles[id];
    if(id===1 && !state.toggles[id]) $('#hud',root).classList.remove('visible');
    persist();applyPanelStyle();buildHud(snapshot());
    toast(`${f.name}：${state.toggles[id]?'ON':'OFF'}`);
  }
  renderList();
}
const rootHost=document.createElement('div');rootHost.id='dya-addon-host';rootHost.style.cssText='position:fixed;inset:0;z-index:2147483000;pointer-events:none;';
document.body.appendChild(rootHost);
const root=rootHost.attachShadow({mode:'open'});
root.innerHTML=`
<style>
:host{all:initial}*{box-sizing:border-box}#panel,#launcher,#hud,#toast,#infoBox{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#e9eef5}#panel{pointer-events:auto;position:fixed;right:10px;bottom:10px;width:min(390px,calc(100vw - 20px));max-height:min(82vh,760px);display:flex;flex-direction:column;background:#151b24;border:1px solid #3b4656;border-radius:14px;box-shadow:0 8px 34px #0008;overflow:hidden;font-size:13px}#panel.light{background:#f8fafc;color:#1c2633;border-color:#b7c2cf}#panel.compact{font-size:12px}#panel.large{font-size:15px}#panel.translucent{background:rgba(15,21,30,.82);backdrop-filter:blur(10px)}#panel.light.translucent{background:rgba(248,250,252,.86)}#panel.contrast{border:2px solid #f5c451}#panel.reduced *{transition:none!important;animation:none!important}.head{display:flex;align-items:center;gap:8px;padding:10px 12px;background:#202a37;border-bottom:1px solid #394656;cursor:grab;user-select:none}.light .head{background:#e7edf4;border-color:#cbd5df}.headTitle{font-weight:800;font-size:14px;flex:1}.headSub{font-size:10px;opacity:.72}.head button,.miniBtn{border:1px solid #657184;background:#2c3949;color:inherit;border-radius:7px;padding:5px 8px;font:inherit}.light .head button,.light .miniBtn{background:#fff;color:#1c2633}.head button:active,.miniBtn:active{transform:translateY(1px)}.status{padding:5px 12px;font-size:10px;color:#a9bdd3;background:#111720}.light .status{background:#eef2f6;color:#46576b}.tabs{display:flex;gap:4px;padding:7px 8px;overflow:auto;border-bottom:1px solid #334051;scrollbar-width:thin}.tab{white-space:nowrap;border:1px solid #445164;background:#202b39;color:inherit;border-radius:7px;padding:6px 8px;font:inherit;font-size:11px}.light .tab{background:#fff;color:#243044;border-color:#c3ccd7}.tab.active{background:#38689b;border-color:#6fa5de;color:#fff}.search{padding:8px;border-bottom:1px solid #334051}.search input{width:100%;border:1px solid #566579;border-radius:8px;background:#0e141d;color:#fff;padding:8px;font:inherit}.light .search input{background:white;color:#182434;border-color:#b9c5d2}.sectionHead{padding:7px 10px;font-weight:700;display:flex;justify-content:space-between;color:#b7c8dc}.light .sectionHead{color:#32445b}#featureList{overflow:auto;overscroll-behavior:contain;max-height:55vh;padding:0 7px 7px;scrollbar-width:thin}.feature{width:100%;display:flex;align-items:center;gap:8px;text-align:left;background:#1d2632;color:inherit;border:1px solid #354354;border-radius:9px;padding:8px;margin:3px 0;font:inherit}.light .feature{background:#fff;border-color:#d5dde6}.feature.on{border-color:#5e9cdb;background:#203a55}.light .feature.on{background:#e7f2ff;border-color:#4a91d2}.featureNo{font-size:10px;color:#8fa9c8;min-width:22px}.featureText{display:flex;flex:1;min-width:0;flex-direction:column;gap:2px}.featureText b{font-size:12px}.featureText small{font-size:10px;opacity:.72;line-height:1.3}.featureState{font-size:10px;font-weight:800;min-width:34px;text-align:center;padding:4px 5px;border-radius:6px;background:#303b49}.feature.on .featureState{background:#2c6b9f;color:#fff}.light .featureState{background:#e9eef4;color:#28384a}.foot{padding:7px 10px;display:flex;justify-content:space-between;align-items:center;border-top:1px solid #354354;font-size:10px;opacity:.8}.empty{padding:20px;text-align:center;opacity:.65}.lock{font-size:10px;color:#a5b8cc}.light .lock{color:#52657c}#launcher{pointer-events:auto;display:none;position:fixed;right:14px;bottom:14px;border:1px solid #71839a;border-radius:50%;width:48px;height:48px;background:#243b55;color:#fff;font-size:12px;font-weight:800;box-shadow:0 4px 18px #0008}#hud{pointer-events:none;position:fixed;top:8px;left:8px;width:min(310px,calc(100vw - 16px));max-height:55vh;overflow:auto;display:none;background:rgba(10,16,24,.82);border:1px solid #69788a;border-radius:9px;padding:6px 8px;font-size:11px;line-height:1.4;backdrop-filter:blur(6px);text-shadow:0 1px 2px #000}#hud.visible{display:block}.hudsection{padding:4px 2px;border-bottom:1px solid #ffffff24}.hudsection:last-child{border:0}.hudsection>b{display:block;color:#bcd9f4;margin-bottom:3px}.scoreline{display:flex;align-items:center;justify-content:space-between;gap:5px}.scoreline strong:nth-child(2),.scoreline strong:nth-child(4){font-size:17px}.hudsmall{font-size:10px;opacity:.86;overflow-wrap:anywhere}.hudrow{display:flex;justify-content:space-between;gap:8px}.hudrow small{opacity:.7}.countline{font-weight:800;font-size:13px;letter-spacing:2px}.baseLine{display:flex;gap:8px}.base.occupied{color:#ffd66d}.colorrow{display:flex;align-items:center;gap:5px}.colorrow span{width:13px;height:13px;border:1px solid #fff8;border-radius:3px}.timerbox strong{font-size:17px;color:#ffda78}#toast{pointer-events:none;position:fixed;left:50%;bottom:18px;transform:translate(-50%,15px);opacity:0;background:#121923;color:#fff;border:1px solid #71839a;border-radius:9px;padding:8px 12px;font-size:12px;transition:opacity .15s,transform .15s;max-width:90vw;text-align:center}#toast.show{opacity:1;transform:translate(-50%,0)}#infoBox{pointer-events:auto;display:none;position:fixed;inset:0;background:#0009;align-items:center;justify-content:center;padding:18px}#infoBox.open{display:flex}.dialog{width:min(420px,100%);max-height:75vh;background:#17212e;border:1px solid #73859c;border-radius:12px;overflow:hidden;box-shadow:0 10px 40px #0009}.dialogHead{display:flex;justify-content:space-between;align-items:center;padding:10px 12px;background:#263447;font-weight:800}.dialog pre{white-space:pre-wrap;overflow:auto;max-height:60vh;padding:12px;margin:0;font:12px/1.5 ui-monospace,monospace}.dialog button{border:1px solid #71839a;border-radius:7px;background:#31445b;color:#fff;padding:4px 8px}
@media(max-width:520px){#panel{right:5px;bottom:5px;width:calc(100vw - 10px);max-height:78vh;border-radius:11px}.head{padding:8px 10px}#featureList{max-height:47vh}.feature{padding:7px}.tabs{padding:6px}}
</style>
<div id="panel">
 <div class="head" id="dragHandle"><div><div class="headTitle">Dynamite Baseball Addons</div><div class="headSub">100 local tools · v${VERSION}</div></div><span id="lockState" class="lock">移動可</span><button id="minimize" type="button">隠す</button></div>
 <div class="status" id="status">ゲーム接続を確認中</div>
 <div class="tabs" id="tabs"></div>
 <div class="search"><input id="search" type="search" placeholder="100項目を検索" autocomplete="off"></div>
 <div class="sectionHead"><span id="tabTitle">パネル</span><span id="featureCount">100項目</span></div>
 <div id="featureList"></div>
 <div class="foot"><span>Alt + M：表示切替</span><span>通信・操作の自動変更なし</span></div>
</div>
<button id="launcher" type="button">DYA<br>ADD</button>
<div id="hud"></div>
<div id="toast"></div>
<div id="infoBox"><div class="dialog"><div class="dialogHead"><span id="infoTitle"></span><button id="infoClose" type="button">閉じる</button></div><pre id="infoText"></pre></div></div>`;
renderTabs();renderList();applyPanelStyle();
$('#minimize',root).addEventListener('click',hidePanel);
$('#launcher',root).addEventListener('click',()=>{if(state.toggles[9] && num(gv('run_mode',-1))!==10){state.toggles[9]=false;persist();}showPanel()});
$('#infoClose',root).addEventListener('click',hideInfo);
$('#infoBox',root).addEventListener('click',e=>{if(e.target.id==='infoBox')hideInfo()});
$('#search',root).addEventListener('input',e=>{state.search=e.target.value;renderList()});
$('#tabs',root).addEventListener('click',e=>{const b=e.target.closest('[data-tab]');if(!b)return;state.tab=b.dataset.tab;renderTabs();renderList()});
$('#featureList',root).addEventListener('click',e=>{const b=e.target.closest('[data-id]');if(!b)return;toggleFeature(num(b.dataset.id))});
$('#dragHandle',root).addEventListener('pointerdown',e=>{
  if(state.toggles[8]||e.target.closest('button'))return;
  const p=$('#panel',root),r=p.getBoundingClientRect();state.drag={active:true,x:e.clientX-r.left,y:e.clientY-r.top};
  try{e.currentTarget.setPointerCapture(e.pointerId)}catch(_){}
});
$('#dragHandle',root).addEventListener('pointermove',e=>{
  if(!state.drag.active)return;
  const p=$('#panel',root);p.style.left=Math.max(0,Math.min(innerWidth-p.offsetWidth,e.clientX-state.drag.x))+'px';
  p.style.top=Math.max(0,Math.min(innerHeight-70,e.clientY-state.drag.y))+'px';p.style.right='auto';p.style.bottom='auto';
});
$('#dragHandle',root).addEventListener('pointerup',()=>{state.drag.active=false});
$('#dragHandle',root).addEventListener('pointercancel',()=>{state.drag.active=false});
document.addEventListener('keydown',e=>{
  if(e.altKey && (e.key==='m'||e.key==='M')){e.preventDefault();if($('#panel',root).style.display==='none'||$('#launcher',root).style.display==='block')showPanel();else hidePanel();}
  if(e.key==='Escape')hideInfo();
});
let previousRunMode=null;
function tick() {
  if(!rootHost.isConnected)return;
  const ready=gameReady();
  $('#status',root).textContent=ready?`接続済み · ${onlineLabel(snapshot())} · ${featureDefs.length}項目`:'ゲーム読込待ち · 100項目は使用できます';
  if(ready){
    captureOriginals();
    const s=snapshot();
    if(s.runMode===10 && previousRunMode!==10){state.matchStarted=Date.now();state.lastSnapshot=s;addLog('start','試合開始を検出')}
    if(previousRunMode===10 && s.runMode!==10){state.matchElapsed=matchElapsed();state.matchStarted=0;addLog('end','試合終了または画面遷移を検出')}
    previousRunMode=s.runMode;
    trackChanges(s);
    if(state.timer.active && Date.now()>=state.timer.end){state.timer.active=false;state.timer.end=0;beep(880,.25);toast('タイマー終了');persist()}
    if(state.toggles[13] && gv('scene').fog===null) setFog(true,1001);
    if(state.toggles[9])applyPanelStyle();
    buildHud(s);
  }
}
const loop=setInterval(tick,500);tick();
function destroy() {
  clearInterval(loop);if(state.audioHandle)clearInterval(state.audioHandle);
  try { if(state.originals && gameReady()) { const o=state.originals, sc=gv('scene'), rr=gv('renderer'); sc.fog=o.fog?.clone?.()||o.fog||null; sc.background=o.background?.clone?.()||o.background; for(const a of o.amb)if(a.object)a.object.intensity=a.intensity; rr.setPixelRatio(o.pixelRatio); } } catch(_){}
  if(rootHost.parentNode)rootHost.parentNode.removeChild(rootHost);
  delete window.__DYA_ADDONS_100__;
}
window.__DYA_ADDONS_100__={version:VERSION,destroy,features:featureDefs.length,show:showPanel,hide:hidePanel,exportJson:downloadJson};
})();
