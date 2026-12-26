(() => {
  'use strict';
  const VERSION = '1.1.1';
  try { window.__DYA_CUSTOM_TEAM_ONLY__?.destroy?.(); } catch (error) { console.warn('[DYA Custom Team] Previous instance cleanup failed', error); }
  const STORAGE_KEY = 'dya_custom_team_only_v1';
  const TEAM_NAMES = ['エレファンツ','ファルコンズ','モンキーズ','ドッグス','シャークス','リザーズ','タートルズ','クロウズ','アリゲーターズ','ラビッツ','レパーズ','ライノス'];
  const BAT_LABELS = ['打力','打撃範囲','カット','走力','肩力','捕球','一塁','二塁','三塁','遊撃','外野','捕手','投手'];
  const PIT_LABELS = ['球速','制球','スタミナ','スライダー','カーブ','フォーク','スクリュー','シュート'];
  const POSITION_NAMES = {'1':'投手','2':'捕手','3':'一塁','4':'二塁','5':'三塁','6':'遊撃','7':'左翼','8':'中堅','9':'右翼'};
  const DEFAULT_POSITIONS = ['7','6','8','3','9','5','4','2','1'];
  const ALPHABET = '0123456789ABCDEFGHIJK';
  const clamp = (v, min, max, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  };
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const safeJson = (value, fallback) => {
    try { return value ? JSON.parse(value) : fallback; } catch (_) { return fallback; }
  };
  const cleanName = value => String(value ?? '').replace(/[\r\n#]/g, ' ').trim().slice(0, 24) || 'カスタムチーム';
  const normRow = row => {
    // DYA native roster rows have exactly five fields. Ignore accidental trailing fields.
    const parts = String(row ?? '').split('#').slice(0, 5);
    while (parts.length < 5) parts.push('');
    parts[0] = String(parts[0] || '選手').slice(0, 48);
    parts[4] = '2';
    return parts.join('#');
  };
  const rowName = row => String(row || '').split('#')[0] || '選手';
  const decodeStat = ch => ch === '0' ? 10 : clamp(parseInt(ch, 10) || 1, 1, 9, 1);
  const parseStats = row => {
    const p = normRow(row).split('#');
    const bat = String(p[1] || '1111111111111');
    const pit = String(p[2] || '11111111');
    return {
      bat: Array.from({length:13}, (_, i) => decodeStat(bat[i] || '1')),
      pit: Array.from({length:8}, (_, i) => decodeStat(pit[i] || '1'))
    };
  };
  const newId = () => 'ct_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  const loadState = () => {
    let stored = null;
    try { stored = localStorage.getItem(STORAGE_KEY); } catch (e) { console.warn('[DYA Custom Team] 端末保存を読み込めません', e); }
    const raw = safeJson(stored, null);
    const s = raw && typeof raw === 'object' ? raw : {};
    const teams = Array.isArray(s.teams) ? s.teams : [];
    return {
      teams: teams.filter(t => t && typeof t === 'object').slice(0, 40).map(t => ({
        id: String(t.id || newId()),
        name: cleanName(t.name),
        players: Array.isArray(t.players) ? t.players.slice(0,21).map(p => ({
          id: String(p.id || ''), sourceTeam: clamp(p.sourceTeam, 0, 11, 0),
          sourceIndex: clamp(p.sourceIndex, 0, 20, 0), row: normRow(p.row)
        })) : [],
        positions: Array.from({length:9}, (_, i) => i === 8 ? '1' : String(t.positions?.[i] || DEFAULT_POSITIONS[i])),
        createdAt: Number(t.createdAt) || Date.now(), updatedAt: Number(t.updatedAt) || Date.now()
      })),
      assignments: s.assignments && typeof s.assignments === 'object' ? s.assignments : {},
      selectedTeamId: String(s.selectedTeamId || '')
    };
  };
  const state = loadState();
  let selectedTeamId = state.selectedTeamId && state.teams.some(t => t.id === state.selectedTeamId) ? state.selectedTeamId : (state.teams[0]?.id || '');
  let activeTab = 'players';
  let catalog = [];
  let catalogReady = false;
  let catalogError = '';
  let gameHooked = false;
  let pollTimer = 0;
  let statusMessage = 'ゲームデータの読み込み待ち';
  let persistenceError = '';
  let filterText = '';
  let filterTeam = 'all';
  let filterRole = 'all';
  let sortMode = 'default';
  let page = 0;
  const PAGE_SIZE = 36;
  const originals = Object.create(null);
  const wrappers = Object.create(null);
  let nextCatalogRetry = 0;
  let host = null;
  let shadow = null;
  let panelOpen = false;

  const getTeam = () => state.teams.find(t => t.id === selectedTeamId) || null;
  const assignedTeam = slot => {
    const id = String(state.assignments[String(slot)] || '');
    return id ? state.teams.find(t => t.id === id) || null : null;
  };
  const offline = () => Number(window.is_online) === 0;
  const nativeGameReady = () => typeof window.team_data === 'function' && typeof window.team_data_set === 'function' && typeof window.team_line_up === 'function';
  const persist = () => {
    try {
      state.selectedTeamId = selectedTeamId;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      persistenceError = '';
      return true;
    } catch (e) {
      console.warn('[DYA Custom Team] 保存失敗', e);
      persistenceError = '端末保存に失敗しました。空き容量を確認し、JSONバックアップを作成してください';
      setStatus(persistenceError);
      return false;
    }
  };
  const setStatus = message => {
    statusMessage = persistenceError || String(message || '');
    const node = shadow?.getElementById('ct-status');
    if (node) node.textContent = statusMessage;
  };
  const getSelectedIds = team => new Set((team?.players || []).map(p => p.id));

  function scanCatalog() {
    if (!nativeGameReady()) return false;
    const getter = gameHooked && typeof originals.team_data === 'function' ? originals.team_data : window.team_data;
    const found = [];
    let validRows = 0;
    for (let team = 0; team < 12; team++) {
      for (let index = 0; index < 21; index++) {
        let row = '';
        try { row = getter.call(window, team, 100 + index); } catch (_) { row = ''; }
        if (typeof row !== 'string' || !row.includes('#')) continue;
        row = normRow(row);
        const stats = parseStats(row);
        found.push({
          id: team + ':' + index,
          sourceTeam: team,
          sourceIndex: index,
          sourceName: TEAM_NAMES[team],
          row,
          name: rowName(row),
          stats,
          pitcher: stats.bat[12] >= 2,
          primaryPosition: ['一塁','二塁','三塁','遊撃','外野','捕手','投手'].reduce((best, label, i) => {
            const value = stats.bat[6 + i] || 1;
            return value > best.value ? {label, value} : best;
          }, {label:'野手', value:0}).label
        });
        validRows++;
      }
    }
    if (!validRows) {
      catalogError = '選手データを取得できません。ゲーム画面を再読み込みしてから再実行してください';
      return false;
    }
    catalog = found;
    catalogReady = true;
    catalogError = found.length < 252 ? `選手データ ${found.length}/252人を取得（読み込めない行あり）` : '';
    setStatus(found.length >= 252 ? '選手データ252人を取得しました' : catalogError);
    return true;
  }

  function normalizeTeam(team) {
    if (!team) return null;
    team.players = Array.isArray(team.players) ? team.players.slice(0,21) : [];
    team.positions = Array.from({length:9}, (_, i) => i === 8 ? '1' : String(team.positions?.[i] || DEFAULT_POSITIONS[i]));
    return team;
  }
  function validateTeam(team) {
    if (!team) return 'チームを選択してください';
    if (!Array.isArray(team.players) || team.players.length !== 21) return `選手は21人必要です（現在${team.players?.length || 0}人）`;
    const ids = team.players.map(p => p.id);
    if (new Set(ids).size !== 21) return '同じ選手が重複しています';
    if (team.players.some(p => !p || !String(p.id || '') || normRow(p.row).split('#').length !== 5 || normRow(p.row).split('#')[4] !== '2')) return '選手データの形式が不正です';
    if (!team.positions || team.positions.length !== 9 || team.positions[8] !== '1') return '守備位置の設定が不正です';
    if (new Set(team.positions).size !== 9) return '守備位置が重複しています';
    if (team.positions.some((v, i) => !POSITION_NAMES[v] || (i === 8 ? v !== '1' : v === '1'))) return '守備位置の割り当てが不正です';
    return '';
  }

  function createTeam() {
    if (state.teams.length >= 40) return setStatus('保存できるカスタムチームは最大40件です');
    const t = {id:newId(), name:'マイチーム ' + (state.teams.length + 1), players:[], positions:DEFAULT_POSITIONS.slice(), createdAt:Date.now(), updatedAt:Date.now()};
    state.teams.push(t);
    selectedTeamId = t.id;
    persist();
    render();
    setStatus('新しいカスタムチームを作成しました');
  }
  function saveTeam() {
    const t = getTeam();
    if (!t) return setStatus('先にチームを作成してください');
    t.name = cleanName(shadow.getElementById('ct-team-name')?.value || t.name);
    t.updatedAt = Date.now();
    const saved = persist();
    renderHeader();
    setStatus(saved ? '「' + t.name + '」を端末に保存しました' : '保存に失敗しました。JSONバックアップを作成してください');
  }
  function addPlayer(id) {
    const t = getTeam();
    if (!t) return setStatus('先にチームを作成してください');
    if (t.players.length >= 21) return setStatus('チームは21人までです');
    const item = catalog.find(p => p.id === id);
    if (!item) return setStatus('選手データが見つかりません');
    if (t.players.some(p => p.id === id)) return setStatus('この選手はすでに登録されています');
    t.players.push({id:item.id,sourceTeam:item.sourceTeam,sourceIndex:item.sourceIndex,row:item.row});
    // The ninth roster slot is reserved for the starting pitcher.
    if (t.players.length === 9) t.positions[8] = '1';
    t.updatedAt = Date.now();
    persist();
    renderPlayersList();
    renderRoster();
    renderHeader();
    setStatus(`${item.name}を登録しました（${t.players.length}/21人）`);
  }
  function removePlayer(index) {
    const t = getTeam();
    if (!t || index < 0 || index >= t.players.length) return;
    if (index === 8 && t.players.length <= 9) return setStatus('先発投手を外すには、代わりの投手候補を先に登録してください');
    const pitcherId = t.players[8]?.id;
    const removed = t.players.splice(index, 1)[0];
    // If a starter fielder was removed, move the original pitcher back to slot 9.
    if (index < 8 && pitcherId) {
      const pitcherIndex = t.players.findIndex(player => player.id === pitcherId);
      if (pitcherIndex >= 0) {
        const [pitcher] = t.players.splice(pitcherIndex, 1);
        t.players.splice(Math.min(8, t.players.length), 0, pitcher);
      }
    }
    t.updatedAt = Date.now();
    const saved = persist();
    renderRoster(); renderPlayersList(); renderHeader();
    setStatus(saved ? `${rowName(removed.row)}をチームから外しました` : '変更は画面内に残っていますが、端末保存に失敗しました');
  }
  function setPitcher(index) {
    const t = getTeam();
    if (!t || index < 0 || index >= t.players.length) return;
    if (t.players.length < 9) return setStatus('先発投手を設定するには選手を9人以上登録してください');
    if (index === 8) return setStatus('この選手はすでに先発投手です');
    const currentPitcher = t.players[8];
    const selected = t.players[index];
    t.players[8] = selected;
    t.players[index] = currentPitcher;
    t.positions[8] = '1';
    t.updatedAt = Date.now();
    persist(); renderRoster(); renderPlayersList();
    setStatus(`${rowName(selected.row)}を先発投手に設定しました`);
  }
  function movePlayer(index, delta) {
    const t = getTeam();
    if (!t || index < 0 || index >= t.players.length || index === 8) return;
    const next = index + delta;
    if (next < 0 || next >= t.players.length || next === 8) return;
    // Keep position players (1-8) and reserves (10-21) in their own groups.
    if ((index < 8) !== (next < 8)) return;
    [t.players[index], t.players[next]] = [t.players[next], t.players[index]];
    t.updatedAt = Date.now(); persist(); renderRoster();
  }
  function promoteReserve(index) {
    const t = getTeam();
    if (!t || index < 9 || index >= t.players.length) return;
    const starters = t.players.slice(0,8);
    const pitcher = t.players[8];
    const reserves = t.players.slice(9);
    const [promoted] = reserves.splice(index - 9, 1);
    const displaced = starters.pop();
    starters.unshift(promoted);
    reserves.unshift(displaced);
    t.players = [...starters, pitcher, ...reserves];
    t.updatedAt = Date.now(); persist(); renderRoster();
    setStatus(`${rowName(promoted.row)}をスタメンにしました`);
  }
  function sendToReserve(index) {
    const t = getTeam();
    if (!t || index < 0 || index > 7 || t.players.length < 9) return;
    const starters = t.players.slice(0,8);
    const pitcher = t.players[8];
    const reserves = t.players.slice(9);
    if (!reserves.length) return setStatus('控え選手がいません');
    const [removed] = starters.splice(index,1);
    const promoted = reserves.shift();
    starters.push(promoted);
    reserves.push(removed);
    t.players = [...starters,pitcher,...reserves];
    t.updatedAt = Date.now(); persist(); renderRoster();
    setStatus(`${rowName(removed.row)}を控えにしました`);
  }
  function setPosition(slot, position) {
    const t = getTeam();
    if (!t || slot < 0 || slot > 7 || !POSITION_NAMES[position] || position === '1') return;
    const other = t.positions.indexOf(position);
    const old = t.positions[slot];
    if (other >= 0 && other !== slot && other < 8) t.positions[other] = old;
    t.positions[slot] = position;
    t.positions[8] = '1';
    t.updatedAt = Date.now(); persist(); renderRoster();
  }
  function assignSlot(teamId, slot) {
    const t = state.teams.find(x => x.id === teamId);
    if (!t) return setStatus('保存チームが見つかりません');
    const error = validateTeam(t);
    if (error) return setStatus(error);
    state.assignments[String(slot)] = teamId;
    t.updatedAt = Date.now();
    persist(); renderSaved();
    setStatus(`「${t.name}」を${TEAM_NAMES[slot]}枠に割り当てました（オフラインのみ）`);
  }
  function unassignSlot(slot) {
    delete state.assignments[String(slot)];
    persist(); renderSaved();
    setStatus(`${TEAM_NAMES[slot]}枠のカスタム割り当てを解除しました`);
  }
  function deleteTeam(teamId) {
    const index = state.teams.findIndex(t => t.id === teamId);
    if (index < 0) return;
    const name = state.teams[index].name;
    state.teams.splice(index,1);
    for (let slot = 0; slot < 12; slot++) if (state.assignments[String(slot)] === teamId) delete state.assignments[String(slot)];
    if (selectedTeamId === teamId) selectedTeamId = state.teams[0]?.id || '';
    persist(); render(); setStatus(`「${name}」を削除しました`);
  }
  function duplicateTeam(teamId) {
    const original = state.teams.find(t => t.id === teamId);
    if (!original || state.teams.length >= 40) return setStatus('複製できません（保存上限40件）');
    const copy = JSON.parse(JSON.stringify(original));
    copy.id = newId(); copy.name = cleanName(original.name + ' コピー'); copy.createdAt = Date.now(); copy.updatedAt = Date.now();
    state.teams.push(copy); selectedTeamId = copy.id; persist(); render(); setStatus('チームを複製しました');
  }

  function exportBackup() {
    const box = shadow.getElementById('ct-backup');
    if (box) box.value = JSON.stringify({format:'dya-custom-team-only',version:1,teams:state.teams,assignments:state.assignments}, null, 2);
    setStatus('バックアップ用JSONを作成しました。テキスト欄からコピーできます');
  }
  function importBackup() {
    const box = shadow.getElementById('ct-backup');
    const raw = String(box?.value || '').trim();
    if (!raw) return setStatus('JSONを貼り付けてください');
    const parsed = safeJson(raw, null);
    if (!parsed || parsed.format !== 'dya-custom-team-only' || !Array.isArray(parsed.teams)) return setStatus('このアドオンのバックアップJSONではありません');
    const incoming = parsed.teams.filter(t => t && Array.isArray(t.players)).slice(0,40).map(t => ({
      id: String(t.id || newId()), name: cleanName(t.name),
      players: t.players.slice(0,21).map(p => ({id:String(p.id || ''),sourceTeam:clamp(p.sourceTeam,0,11,0),sourceIndex:clamp(p.sourceIndex,0,20,0),row:normRow(p.row)})),
      positions:Array.from({length:9},(_,i)=>i===8?'1':String(t.positions?.[i] || DEFAULT_POSITIONS[i])),
      createdAt:Number(t.createdAt)||Date.now(), updatedAt:Date.now()
    }));
    const ids = new Set();
    for (const t of incoming) {
      if (ids.has(t.id)) t.id = newId();
      ids.add(t.id);
      if (t.players.some(p => !p.row.includes('#'))) return setStatus('選手データ形式が不正です。読み込みを中止しました');
    }
    state.teams = incoming;
    state.assignments = {};
    if (parsed.assignments && typeof parsed.assignments === 'object') {
      for (let s=0;s<12;s++) {
        const id = parsed.assignments[String(s)];
        if (incoming.some(t=>t.id===id) && !validateTeam(incoming.find(t=>t.id===id))) state.assignments[String(s)] = id;
      }
    }
    selectedTeamId = incoming[0]?.id || '';
    persist(); render(); setStatus(`バックアップから${incoming.length}チームを読み込みました`);
  }

  function statsBrief(item) {
    const s = item.stats || parseStats(item.row);
    return `打${s.bat[0]}・範${s.bat[1]}・走${s.bat[3]}・投${s.pit[0]}`;
  }
  function filteredCatalog() {
    let list = catalog.filter(p => {
      if (filterTeam !== 'all' && String(p.sourceTeam) !== filterTeam) return false;
      if (filterRole === 'pitcher' && p.stats.bat[12] < 2) return false;
      if (filterRole === 'fielder' && p.stats.bat[12] >= 2) return false;
      const positionTests = {catcher:p.stats.bat[11], first:p.stats.bat[6], second:p.stats.bat[7], third:p.stats.bat[8], short:p.stats.bat[9], outfield:p.stats.bat[10]};
      if (Object.prototype.hasOwnProperty.call(positionTests, filterRole) && positionTests[filterRole] < 5) return false;
      if (filterRole === 'infield' && Math.max(p.stats.bat[6],p.stats.bat[7],p.stats.bat[8],p.stats.bat[9]) < 5) return false;
      if (filterText && !p.name.toLowerCase().includes(filterText.toLowerCase())) return false;
      return true;
    });
    if (sortMode === 'power') list.sort((a,b)=>b.stats.bat[0]-a.stats.bat[0]);
    if (sortMode === 'speed') list.sort((a,b)=>b.stats.bat[3]-a.stats.bat[3]);
    if (sortMode === 'pitch') list.sort((a,b)=>b.stats.pit[0]-a.stats.pit[0]);
    if (sortMode === 'name') list.sort((a,b)=>a.name.localeCompare(b.name,'ja'));
    return list;
  }

  function positionOptions(current) {
    return Object.entries(POSITION_NAMES).filter(([v]) => v !== '1').map(([v,n])=>`<option value="${v}" ${current===v?'selected':''}>${n}</option>`).join('');
  }
  function renderHeader() {
    if (!shadow) return;
    const t = getTeam();
    const name = shadow.getElementById('ct-selected-name');
    const count = shadow.getElementById('ct-selected-count');
    if (name) name.textContent = t ? t.name : 'チーム未作成';
    if (count) count.textContent = `${t?.players.length || 0}/21人`;
    const st = shadow.getElementById('ct-status'); if (st) st.textContent = statusMessage;
  }
  function renderPlayersList() {
    if (!shadow) return;
    const listNode = shadow.getElementById('ct-player-list');
    const countNode = shadow.getElementById('ct-player-result-count');
    if (!listNode) return;
    if (!catalogReady) {
      listNode.innerHTML = `<div class="empty">${esc(catalogError || 'ゲームの選手データを取得しています')}</div>`;
      return;
    }
    const t = getTeam();
    const selected = getSelectedIds(t);
    const results = filteredCatalog();
    const maxPage = Math.max(0, Math.ceil(results.length/PAGE_SIZE)-1);
    page = clamp(page,0,maxPage,0);
    const visible = results.slice(page*PAGE_SIZE,(page+1)*PAGE_SIZE);
    if (countNode) countNode.textContent = `${results.length}人中 ${Math.min(page*PAGE_SIZE+1,results.length)}〜${Math.min((page+1)*PAGE_SIZE,results.length)}人`;
    listNode.innerHTML = visible.map(p=>{
      const s=p.stats;
      const added=selected.has(p.id);
      const full=!t || (t.players.length||0)>=21;
      const positionStat = {'2':11,'3':6,'4':7,'5':8,'6':9,'7':10,'8':10,'9':10};
      const good = Object.keys(positionStat).filter(x=>(s.bat[positionStat[x]]||1)>=5).map(x=>POSITION_NAMES[x]).join('・');
      return `<article class="player-card">
        <div class="player-main"><strong>${esc(p.name)}</strong><small>${esc(p.sourceName)} / ${p.sourceIndex+1}番</small><small>${esc(statsBrief(p))}</small><small class="sub">守備適性 ${esc(good || p.primaryPosition)}</small></div>
        <button class="add-btn ${added?'muted':''}" data-action="add-player" data-id="${esc(p.id)}" ${added||full?'disabled':''}>${added?'登録済み':!t?'先に作成':full?'21人満員':'追加'}</button>
      </article>`;
    }).join('') || '<div class="empty">該当する選手はいません</div>';
    const pageNode = shadow.getElementById('ct-page-label'); if (pageNode) pageNode.textContent = `${page+1}/${maxPage+1}`;
    const prev = shadow.getElementById('ct-page-prev'); const next = shadow.getElementById('ct-page-next');
    if (prev) prev.disabled = page <= 0;
    if (next) next.disabled = page >= maxPage;
  }
  function renderRoster() {
    if (!shadow) return;
    const area = shadow.getElementById('ct-roster-area');
    if (!area) return;
    const t = getTeam();
    if (!t) { area.innerHTML = '<div class="empty">まず「新規チーム」を作成してください。</div>'; return; }
    const positions = t.positions || DEFAULT_POSITIONS;
    const cards = t.players.map((p,i)=>{
      const name = rowName(p.row);
      const src = TEAM_NAMES[p.sourceTeam] || '不明';
      const isPitcher = i === 8;
      const role = i < 8 ? 'スタメン' : isPitcher ? '先発投手' : '控え';
      const pos = i < 9 ? positions[i] : '';
      const stats = parseStats(p.row);
      const values = `打${stats.bat[0]} / 走${stats.bat[3]} / 投${stats.pit[0]}`;
      const positionSelect = i < 8 ? `<select class="position-select" data-position-slot="${i}" aria-label="${i+1}番の守備位置">${positionOptions(pos)}</select>` : isPitcher ? '<span class="fixed-position">投手</span>' : '<span class="bench-tag">控え</span>';
      const moveButtons = i === 8 ? '<span class="fixed-position">固定枠</span>' : `<button class="mini" data-action="move-player" data-index="${i}" data-delta="-1" ${i===0||i===9?'disabled':''}>↑</button><button class="mini" data-action="move-player" data-index="${i}" data-delta="1" ${i===7||i===t.players.length-1?'disabled':''}>↓</button>`;
      const special = i >= 9 ? `<button class="mini" data-action="promote" data-index="${i}">先発へ</button>` : i < 8 ? `<button class="mini" data-action="reserve" data-index="${i}">控えへ</button>` : '<span></span>';
      const pitcher = !isPitcher && i !== 8 ? `<button class="mini" data-action="set-pitcher" data-index="${i}">先発投手に</button>` : '';
      const remove = `<button class="mini danger" data-action="remove-player" data-index="${i}">外す</button>`;
      return `<article class="roster-card ${isPitcher?'pitcher-card':''}">
        <div class="roster-index">${String(i+1).padStart(2,'0')}</div>
        <div class="roster-main"><strong>${esc(name)}</strong><small>${esc(src)}・${esc(role)}・${esc(values)}</small></div>
        <div class="roster-position">${positionSelect}</div>
        <div class="roster-actions">${moveButtons}${special}${pitcher}${remove}</div>
      </article>`;
    }).join('');
    const empty = Array.from({length:Math.max(0,21-t.players.length)},(_,j)=>`<div class="empty-slot"><span>${t.players.length+j+1}</span><span>未登録</span></div>`).join('');
    area.innerHTML = `<div class="roster-summary"><b>スタメン野手 8人</b><b>投手 1人</b><b>控え 12人</b></div>${cards}${empty}`;
    const nameInput = shadow.getElementById('ct-team-name'); if (nameInput && nameInput.value !== t.name) nameInput.value = t.name;
    const count = shadow.getElementById('ct-roster-count'); if (count) count.textContent = `${t.players.length}/21人`;
    const invalid = validateTeam(t);
    const validation = shadow.getElementById('ct-roster-validation'); if (validation) validation.textContent = invalid || '編成OK：21人、守備位置9種類';
  }
  function renderSaved() {
    if (!shadow) return;
    const box = shadow.getElementById('ct-saved-list');
    if (!box) return;
    box.innerHTML = state.teams.map(t=>{
      const assigned = [];
      for(let i=0;i<12;i++) if(state.assignments[String(i)]===t.id) assigned.push(TEAM_NAMES[i]);
      return `<article class="saved-card"><div><strong>${esc(t.name)}</strong><small>${t.players.length}/21人・保存 ${new Date(t.updatedAt).toLocaleDateString('ja-JP')}</small><small>${assigned.length?'割当：'+esc(assigned.join('、')):'未割当'}</small></div><div class="saved-actions"><button class="mini" data-action="select-team" data-id="${esc(t.id)}">編集</button><button class="mini" data-action="duplicate-team" data-id="${esc(t.id)}">複製</button><button class="mini danger" data-action="delete-team" data-id="${esc(t.id)}">削除</button></div></article>`;
    }).join('') || '<div class="empty">保存チームはまだありません</div>';
    const teamSelect = shadow.getElementById('ct-assign-team');
    if (teamSelect) teamSelect.innerHTML = state.teams.map(t=>`<option value="${esc(t.id)}" ${selectedTeamId===t.id?'selected':''}>${esc(t.name)}（${t.players.length}/21）</option>`).join('') || '<option value="">チームなし</option>';
    const slotSelect = shadow.getElementById('ct-assign-slot');
    if (slotSelect) {
      const old = slotSelect.value;
      slotSelect.innerHTML = TEAM_NAMES.map((n,i)=>`<option value="${i}">${n}（枠${i}）${state.assignments[String(i)]?'・割当済':''}</option>`).join('');
      if (old !== '') slotSelect.value = old;
    }
    const assignmentBox = shadow.getElementById('ct-assignment-list');
    if (assignmentBox) assignmentBox.innerHTML = TEAM_NAMES.map((n,i)=>{
      const t=assignedTeam(i);
      return `<div class="assignment-row"><span>${esc(n)}（${i}）</span><span>${t?esc(t.name):'標準チーム'}</span>${t?`<button class="mini danger" data-action="unassign" data-slot="${i}">解除</button>`:'<span></span>'}</div>`;
    }).join('');
  }
  function render() {
    if (!shadow) return;
    const tabs = ['players','roster','saved'];
    for (const id of tabs) {
      const button = shadow.getElementById('ct-tab-' + id);
      if (button) button.classList.toggle('active',activeTab===id);
      const section = shadow.getElementById('ct-section-' + id);
      if (section) section.hidden = activeTab!==id;
    }
    renderHeader(); renderPlayersList(); renderRoster(); renderSaved();
  }

  function buildUI() {
    if (host) return;
    host = document.createElement('div');
    host.id = 'dya-custom-team-host';
    host.style.cssText = 'position:fixed;right:10px;bottom:10px;z-index:2147483000;pointer-events:none;';
    shadow = host.attachShadow({mode:'open'});
    shadow.innerHTML = `
      <style>
        :host{all:initial;color-scheme:dark;font-family:system-ui,-apple-system,"Noto Sans JP",sans-serif;font-size:14px;line-height:1.45;}
        *{box-sizing:border-box} button,input,select,textarea{font:inherit} button{cursor:pointer;touch-action:manipulation} button:disabled{opacity:.38;cursor:not-allowed}
        .launcher{pointer-events:auto;display:flex;justify-content:flex-end}
        #ct-open{border:1px solid #526174;border-radius:999px;background:#162333;color:#fff;padding:11px 16px;box-shadow:0 5px 20px #0008;font-weight:700;min-height:44px}
        .panel{pointer-events:auto;position:fixed;right:8px;bottom:64px;width:min(690px,calc(100vw - 16px));height:min(82dvh,820px);background:#101923;color:#ecf2f8;border:1px solid #435365;border-radius:15px;box-shadow:0 12px 40px #000b;display:flex;flex-direction:column;overflow:hidden}
        .panel[hidden]{display:none}.top{padding:10px 12px;background:#182638;border-bottom:1px solid #39495a;display:flex;align-items:center;gap:8px}.title{font-weight:800;font-size:16px;flex:1}.subline{font-size:12px;color:#b7c6d5}.close{background:#34465a;color:white;border:0;border-radius:8px;padding:7px 12px;min-height:38px}
        .status{padding:6px 12px;background:#1c2d3d;color:#bcd4e8;font-size:12px;min-height:28px}
        .tabs{display:flex;gap:5px;padding:8px;background:#121f2c;border-bottom:1px solid #344557}.tab{flex:1;padding:9px 4px;background:#263648;color:#d8e5f2;border:1px solid #40546a;border-radius:8px;min-height:40px}.tab.active{background:#315b7c;border-color:#75b3dc;color:#fff;font-weight:700}
        .content{padding:10px;overflow:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;touch-action:pan-y;flex:1;min-height:0}.content[hidden]{display:none}
        .row{display:flex;gap:7px;align-items:center;flex-wrap:wrap}.row>*{min-width:0}.field{display:flex;flex-direction:column;gap:4px;flex:1;min-width:115px}.field label,.hint{font-size:12px;color:#aec0d1}
        input,select,textarea{width:100%;min-height:42px;border:1px solid #506176;border-radius:8px;background:#0b131d;color:#f2f6fa;padding:8px 10px;outline:none;touch-action:manipulation}input:focus,select:focus,textarea:focus{border-color:#7ab8e4;box-shadow:0 0 0 2px #4587b533}textarea{min-height:145px;resize:vertical;font:12px ui-monospace,monospace}
        .btn{background:#24557a;color:white;border:1px solid #4d7da3;border-radius:8px;padding:9px 12px;min-height:40px}.btn.secondary{background:#2b3948;border-color:#526174}.btn.danger,.mini.danger{background:#512e36;border-color:#94505d}.btn.full{width:100%}
        .section-title{font-size:15px;font-weight:800;margin:12px 0 7px}.filters{display:grid;grid-template-columns:1fr 1fr;gap:7px;margin:9px 0}.player-card,.roster-card,.saved-card{display:flex;align-items:center;gap:8px;border:1px solid #34485b;border-radius:9px;background:#182534;padding:9px;margin:6px 0;min-width:0}.player-main,.roster-main,.saved-card>div:first-child{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}.player-main strong,.roster-main strong,.saved-card strong{font-size:14px;overflow-wrap:anywhere}.player-main small,.roster-main small,.saved-card small{font-size:11px;color:#afc0d0}.sub{color:#8ca7bd!important}.add-btn{background:#28633f;border:1px solid #4f9a68;color:white;border-radius:8px;padding:8px 11px;min-width:70px;min-height:38px}.add-btn.muted{background:#344453;border-color:#526174}
        .pager{display:flex;align-items:center;justify-content:center;gap:14px;padding:8px}.mini{border:1px solid #506174;border-radius:7px;background:#293b4e;color:#f0f4f8;padding:6px 8px;min-height:34px;font-size:12px}.roster-index{font-size:12px;font-weight:800;color:#b8d5eb;min-width:24px}.roster-position{width:70px;flex:0 0 70px}.position-select{min-height:36px;padding:4px;font-size:12px}.fixed-position,.bench-tag{font-size:11px;color:#b6c7d8;padding:5px}.roster-actions{display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end;max-width:190px}.pitcher-card{border-color:#b68c50;background:#2a261d}.roster-summary{display:flex;justify-content:space-between;gap:4px;flex-wrap:wrap;color:#b8d1e5;font-size:11px;padding:6px 2px}.empty-slot{display:flex;gap:12px;color:#75899c;border:1px dashed #405367;border-radius:7px;margin:5px 0;padding:9px;font-size:12px}.validation{padding:9px;border-radius:8px;background:#1b3040;color:#c7dced;font-size:12px;margin:8px 0}.saved-actions{display:flex;gap:5px;flex-wrap:wrap;justify-content:flex-end}.assignment-row{display:grid;grid-template-columns:1fr 1.3fr auto;align-items:center;gap:6px;padding:7px 2px;border-bottom:1px solid #314154;font-size:12px}.empty{padding:20px;text-align:center;color:#b4c4d3}.notice{background:#392f20;border:1px solid #76613d;color:#f5ddb1;border-radius:8px;padding:9px;font-size:12px;margin-bottom:9px}
        @media(max-width:480px){.panel{left:5px;right:5px;bottom:62px;width:auto;height:min(84dvh,820px);}.roster-card{flex-wrap:wrap}.roster-main{min-width:calc(100% - 45px)}.roster-actions{max-width:100%;width:100%;justify-content:flex-start}.filters{grid-template-columns:1fr 1fr}.player-card{align-items:flex-start}}
      </style>
      <div class="launcher"><button id="ct-open" type="button">マイチーム作成</button></div>
      <section class="panel" id="ct-panel" hidden>
        <div class="top"><div><div class="title">カスタムチーム</div><div class="subline"><span id="ct-selected-name">チーム未作成</span> ・ <span id="ct-selected-count">0/21人</span></div></div><button class="close" id="ct-close" type="button">閉じる</button></div>
        <div class="status" id="ct-status">${esc(statusMessage)}</div>
        <nav class="tabs"><button class="tab active" id="ct-tab-players" data-tab="players" type="button">選手を選ぶ</button><button class="tab" id="ct-tab-roster" data-tab="roster" type="button">チーム編成</button><button class="tab" id="ct-tab-saved" data-tab="saved" type="button">保存・適用</button></nav>
        <div class="content" id="ct-section-players">
          <div class="notice">12チームの選手データから選択します。同じ選手の重複登録はできません。最大21人です。</div>
          <div class="row"><button class="btn" data-action="new-team" type="button">新規チーム</button><button class="btn secondary" data-action="show-roster" type="button">編成を確認</button></div>
          <div class="filters">
            <div class="field"><label for="ct-search">選手名検索</label><input id="ct-search" type="search" placeholder="選手名を入力" autocomplete="off"></div>
            <div class="field"><label for="ct-filter-team">元チーム</label><select id="ct-filter-team"><option value="all">全12チーム</option>${TEAM_NAMES.map((n,i)=>`<option value="${i}">${esc(n)}</option>`).join('')}</select></div>
            <div class="field"><label for="ct-filter-role">選手区分</label><select id="ct-filter-role"><option value="all">すべて</option><option value="fielder">投手以外</option><option value="pitcher">投手適性</option><option value="catcher">捕手適性</option><option value="first">一塁適性</option><option value="second">二塁適性</option><option value="third">三塁適性</option><option value="short">遊撃適性</option><option value="outfield">外野適性</option><option value="infield">内野適性</option></select></div>
            <div class="field"><label for="ct-sort">並び替え</label><select id="ct-sort"><option value="default">元の順番</option><option value="power">打力順</option><option value="speed">走力順</option><option value="pitch">球速順</option><option value="name">名前順</option></select></div>
          </div>
          <div class="row"><span class="hint" id="ct-player-result-count">選手データ待ち</span><span class="hint" id="ct-page-label"></span></div>
          <div id="ct-player-list"><div class="empty">ゲームの読み込み待ち</div></div>
          <div class="pager"><button class="mini" id="ct-page-prev" data-action="page-prev" type="button">前へ</button><button class="mini" id="ct-page-next" data-action="page-next" type="button">次へ</button></div>
        </div>
        <div class="content" id="ct-section-roster" hidden>
          <div class="row"><div class="field"><label for="ct-team-name">チーム名</label><input id="ct-team-name" maxlength="24" placeholder="チーム名"></div><button class="btn" data-action="save-team" type="button">保存</button></div>
          <div class="validation" id="ct-roster-validation">21人を選択してください</div>
          <div class="hint">先発は野手8人＋投手1人です。投手は9番枠に固定。↑↓で順番を調整し、守備位置を選択してください。</div>
          <div id="ct-roster-area"><div class="empty">先にチームを作成してください</div></div>
        </div>
        <div class="content" id="ct-section-saved" hidden>
          <div class="row"><button class="btn" data-action="new-team" type="button">新規チーム</button><button class="btn secondary" data-action="save-team" type="button">現在のチームを保存</button></div>
          <div class="section-title">保存したチーム</div><div id="ct-saved-list"></div>
          <div class="section-title">ゲームへの割り当て</div>
          <div class="notice">割り当てたチームはオフライン試合で、選択した標準チーム枠の選手データを置き換えます。オンライン対戦には適用しません。</div>
          <div class="row"><div class="field"><label for="ct-assign-team">カスタムチーム</label><select id="ct-assign-team"></select></div><div class="field"><label for="ct-assign-slot">置き換えるチーム枠</label><select id="ct-assign-slot"></select></div><button class="btn" data-action="assign-team" type="button">割り当て</button></div>
          <div class="section-title">割り当て状況</div><div id="ct-assignment-list"></div>
          <div class="section-title">バックアップ・復元</div>
          <div class="hint">端末内保存に加え、JSONをコピーして別端末へ移すことができます。JSON読み込みは現在の保存チームを置き換えます。</div>
          <textarea id="ct-backup" spellcheck="false" placeholder="バックアップJSONをここに貼り付け"></textarea>
          <div class="row"><button class="btn secondary" data-action="export-backup" type="button">JSONを書き出す</button><button class="btn" data-action="import-backup" type="button">JSONを読み込む</button></div>
        </div>
      </section>`;
    document.documentElement.appendChild(host);
    bindUI();
    render();
  }

  function bindUI() {
    shadow.addEventListener('click', event => {
      event.stopPropagation();
      const target = event.target;
      const button = target && target.closest ? target.closest('button') : null;
      if (!button) return;
      event.preventDefault();
      event.stopPropagation();
      const action = button.dataset.action;
      if (button.id === 'ct-open') { panelOpen = !panelOpen; shadow.getElementById('ct-panel').hidden = !panelOpen; if(panelOpen)render(); return; }
      if (button.id === 'ct-close') { panelOpen = false; shadow.getElementById('ct-panel').hidden = true; return; }
      if (button.dataset.tab) { activeTab = button.dataset.tab; render(); return; }
      if (!action) return;
      switch(action) {
        case 'new-team': createTeam(); break;
        case 'save-team': saveTeam(); break;
        case 'show-roster': activeTab='roster'; render(); break;
        case 'add-player': addPlayer(button.dataset.id); break;
        case 'move-player': movePlayer(Number(button.dataset.index), Number(button.dataset.delta)); break;
        case 'remove-player': removePlayer(Number(button.dataset.index)); break;
        case 'set-pitcher': setPitcher(Number(button.dataset.index)); break;
        case 'promote': promoteReserve(Number(button.dataset.index)); break;
        case 'reserve': sendToReserve(Number(button.dataset.index)); break;
        case 'select-team': selectedTeamId=button.dataset.id; activeTab='roster'; persist(); render(); break;
        case 'duplicate-team': duplicateTeam(button.dataset.id); break;
        case 'delete-team': deleteTeam(button.dataset.id); break;
        case 'assign-team': {
          const id=shadow.getElementById('ct-assign-team')?.value || selectedTeamId;
          const slot=clamp(shadow.getElementById('ct-assign-slot')?.value,0,11,0);
          assignSlot(id,slot); break;
        }
        case 'unassign': unassignSlot(clamp(button.dataset.slot,0,11,0)); break;
        case 'export-backup': exportBackup(); break;
        case 'import-backup': importBackup(); break;
        case 'page-prev': page=Math.max(0,page-1); renderPlayersList(); break;
        case 'page-next': page++; renderPlayersList(); break;
        default: break;
      }
    });
    shadow.addEventListener('input', event => {
      event.stopPropagation();
      const target = event.target;
      if (target?.id === 'ct-search') { filterText=target.value; page=0; renderPlayersList(); }
      if (target?.id === 'ct-team-name') { const t=getTeam(); if(t) t.name=cleanName(target.value); renderHeader(); }
    });
    shadow.addEventListener('change', event => {
      event.stopPropagation();
      const target=event.target;
      if (target?.id === 'ct-filter-team') { filterTeam=target.value; page=0; renderPlayersList(); }
      if (target?.id === 'ct-filter-role') { filterRole=target.value; page=0; renderPlayersList(); }
      if (target?.id === 'ct-sort') { sortMode=target.value; page=0; renderPlayersList(); }
      if (target?.dataset?.positionSlot !== undefined) setPosition(Number(target.dataset.positionSlot),target.value);
      if (target?.id === 'ct-team-name') { const t=getTeam(); if(t){ t.name=cleanName(target.value); t.updatedAt=Date.now(); persist(); renderHeader(); } }
    });
    shadow.addEventListener('keydown', event => {
      const target=event.target;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) event.stopPropagation();
    });
    // Keep pointer/touch/wheel gestures inside the add-on while retaining native scrolling.
    for (const type of ['pointerdown','pointerup','pointermove','touchstart','touchmove','touchend','wheel']) {
      shadow.addEventListener(type, event => event.stopPropagation(), {passive:true});
    }
  }

  function getProfileForSlot(slot) {
    if (!offline()) return null;
    const p=assignedTeam(Number(slot));
    return p && p.players.length===21 && !validateTeam(p) ? p : null;
  }
  function teamLine(p) {
    let out='';
    for(let n=0;n<21;n++) out += '#' + ALPHABET[n] + '#' + rowName(p.players[n]?.row);
    return out;
  }
  function setRosterGlobals(p) {
    const rows=p.players.map(x=>normRow(x.row));
    const rotation=p.positions.slice();
    // Match DYA's native team_data(id, 1) contract: load the opposing side.
    const playerSide=Number(window.my_tb)===1?1:0;
    const side=1-playerSide;
    const pitcherSlot=rotation.indexOf('1');
    const pitcherIndex=8;
    if (pitcherSlot<0 || pitcherSlot!==8 || pitcherIndex>=rows.length) throw new Error('投手枠の設定が不正です');
    if (typeof window.team_data_set !== 'function') throw new Error('team_data_set が見つかりません');
    // The native team_data_set contract takes the nine-position array, not a string.
    window.team_data_set(side, rows, rotation);
  }
  function writeLineupGlobals(p) {
    // Native DYA roster rows have exactly five # separated fields:
    // name#bat/def#pitch/appearance#/0#2. Do not append a condition field.
    window.plr_dat = p.players.map(player => normRow(player.row));
    // The native lineup setup expects the position array, not a joined string.
    window.shibi_ps = p.positions.slice();
  }
  function installGameHooks() {
    if (gameHooked) return true;
    if (!nativeGameReady()) return false;
    originals.team_data = window.team_data;
    originals.team_line_up = window.team_line_up;

    wrappers.team_data = function(teamIndex, dataIndex) {
      const profile = getProfileForSlot(teamIndex);
      if (!profile) return originals.team_data.apply(this, arguments);
      const mode = Number(dataIndex);
      if (mode > 99) {
        const row = profile.players[mode - 100];
        return row ? normRow(row.row) : originals.team_data.apply(this, arguments);
      }
      if (mode === 1) {
        try {
          setRosterGlobals(profile);
        } catch (error) {
          console.warn('[DYA Custom Team] CPU roster application failed', error);
          setStatus('相手側チームの反映に失敗しました: ' + (error?.message || error));
          return originals.team_data.apply(this, arguments);
        }
        return;
      }
      writeLineupGlobals(profile);
      return;
    };

    wrappers.team_line_up = function(teamIndex) {
      const profile = getProfileForSlot(teamIndex);
      return profile ? teamLine(profile) : originals.team_line_up.apply(this, arguments);
    };

    window.team_data = wrappers.team_data;
    window.team_line_up = wrappers.team_line_up;
    gameHooked = true;
    setStatus('ゲーム連携済み。標準API形式でオフライン時のみ適用');
    return true;
  }
  function gameTick() {
    if (!gameHooked && !installGameHooks()) return;
    const now = Date.now();
    if (!catalogReady || (catalog.length < 252 && now >= nextCatalogRetry)) {
      scanCatalog();
      renderPlayersList();
      nextCatalogRetry = now + 2500;
    }
  }
  function destroy() {
    if (pollTimer) clearInterval(pollTimer);
    if (gameHooked) {
      // Restore only functions still owned by this add-on; do not overwrite a later plugin.
      if (window.team_data === wrappers.team_data) window.team_data = originals.team_data;
      if (window.team_line_up === wrappers.team_line_up) window.team_line_up = originals.team_line_up;
    }
    if (host?.parentNode) host.parentNode.removeChild(host);
    delete window.__DYA_CUSTOM_TEAM_ONLY__;
  }

  buildUI();
  if (nativeGameReady()) {
    if (installGameHooks()) { scanCatalog(); renderPlayersList(); }
  }
  pollTimer=setInterval(gameTick,500);
  window.__DYA_CUSTOM_TEAM_ONLY__={
    version:VERSION,
    destroy,
    state,
    diagnostics:()=>({version:VERSION,gameHooked,catalogCount:catalog.length,assignedSlots:Object.keys(state.assignments),offline:offline(),runMode:Number(window.run_mode),status:statusMessage}),
    refreshCatalog:()=>{catalogReady=false;scanCatalog();renderPlayersList();return catalog.length;},
    createTeam,
    assignSlot,
    validateTeam
  };
  setStatus(catalogReady ? `選手データ${catalog.length}人を取得済み。オフライン専用です` : nativeGameReady() ? 'ゲーム連携済み。選手データを取得中' : 'ゲームの読み込み待ち');
})();
