/*
 * GeoFS WetGround 1.0.0
 * Adds weather-responsive wet overlays to GeoFS runway polygons and
 * user-drawn taxiway/apron/pavement areas. Does not modify GeoFS water FX.
 * Tested for syntax against the supplied GeoFS runtime source (Cesium 1.96-era APIs).
 */
(() => {
  'use strict';

  const VERSION = '1.0.0';
  const ROOT_ID = 'geofs-wetground-ui';
  const STORAGE_KEY = '__geofs_wetground_v100';
  const OLD = window.__GeoFSWetGround;
  if (OLD && typeof OLD.destroy === 'function') OLD.destroy();

  const C = window.Cesium;
  const g = window.geofs;
  const viewer = g && g.api && g.api.viewer;
  if (!C || !viewer || !viewer.scene || !viewer.entities) {
    alert('GeoFS WetGround: GeoFS / Cesium が読み込まれていません。');
    return;
  }

  const scene = viewer.scene;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const finite = (v, fallback = 0) => Number.isFinite(Number(v)) ? Number(v) : fallback;
  const state = {
    wet: 0,
    filmMm: 0,
    puddleMm: 0,
    deepMm: 0,
    lastTick: performance.now(),
    mode: 'auto',
    drawing: false,
    points: [],
    runwayEnabled: true,
    customAreas: [],
    records: new Map(),
    markerEntities: [],
    previewLine: null,
    frame: 0,
    lastUi: 0,
    lastTextureGloss: -1,
    lastSSRCheck: 0,
    ssrCache: [],
    texture: null,
    destroyed: false
  };
  const settings = {
    rainScale: 15,
    dryingScale: 1,
    gloss: 1,
    filmCapacity: 0.3,
    puddleCapacity: 3.7,
    deepCapacity: 15,
    puddleDrain: 0.3,
    deepDrain: 0.1,
    repeatX: 8,
    repeatY: 2
  };

  function loadSavedAreas() {
    try {
      const data = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (data && Array.isArray(data.areas)) {
        state.customAreas = data.areas.slice(0, 30).filter(a => Array.isArray(a.points) && a.points.length >= 3 && a.points.length <= 100)
          .map((a, i) => ({ id: String(a.id || ('custom-' + i)), name: String(a.name || ('手動エリア ' + (i + 1))), points: a.points.map(p => [finite(p[0]), finite(p[1])]) }));
      }
      if (data && data.settings) {
        settings.rainScale = clamp(finite(data.settings.rainScale, settings.rainScale), 0, 30);
        settings.dryingScale = clamp(finite(data.settings.dryingScale, settings.dryingScale), 0, 3);
        settings.gloss = clamp(finite(data.settings.gloss, settings.gloss), 0.3, 1.7);
      }
    } catch (_) {}
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        settings: { rainScale: settings.rainScale, dryingScale: settings.dryingScale, gloss: settings.gloss },
        areas: state.customAreas
      }));
    } catch (_) {}
  }
  loadSavedAreas();

  function buildWetTexture(gloss) {
    const canvas = document.createElement('canvas');
    canvas.width = 768;
    canvas.height = 768;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Transparent dark water film; the satellite/runway texture remains visible underneath.
    ctx.fillStyle = 'rgba(4,11,17,0.48)';
    ctx.fillRect(0, 0, 768, 768);

    // Soft, irregular shallow pools.
    for (let i = 0; i < 45; i++) {
      const x = Math.random() * 768;
      const y = Math.random() * 768;
      const rx = 10 + Math.random() * 65;
      const ry = 4 + Math.random() * 24;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate((Math.random() - 0.5) * 0.35);
      const grad = ctx.createRadialGradient(0, 0, 1, 0, 0, Math.max(rx, ry));
      grad.addColorStop(0, 'rgba(2,9,15,0.42)');
      grad.addColorStop(0.65, 'rgba(9,19,27,0.24)');
      grad.addColorStop(1, 'rgba(15,25,32,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Narrow broken highlights give a glossy pavement cue. Screen-space reflections,
    // when supplied by another addon, remain the responsibility of that addon.
    const shine = clamp(gloss, 0.3, 1.7);
    for (let i = 0; i < 115; i++) {
      const x = Math.random() * 768;
      const y = Math.random() * 768;
      const length = 12 + Math.random() * 115;
      const width = 0.5 + Math.random() * 2.0;
      const alpha = clamp((0.035 + Math.random() * 0.13) * shine, 0.01, 0.23);
      const grad = ctx.createLinearGradient(x - length / 2, y, x + length / 2, y);
      grad.addColorStop(0, 'rgba(205,225,236,0)');
      grad.addColorStop(0.5, `rgba(205,225,236,${alpha})`);
      grad.addColorStop(1, 'rgba(205,225,236,0)');
      ctx.strokeStyle = grad;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(x - length / 2, y + (Math.random() - 0.5) * 5);
      ctx.lineTo(x + length / 2, y + (Math.random() - 0.5) * 5);
      ctx.stroke();
    }
    return canvas;
  }

  function ensureTexture() {
    if (!state.texture || state.lastTextureGloss !== settings.gloss) {
      state.texture = buildWetTexture(settings.gloss);
      state.lastTextureGloss = settings.gloss;
      for (const rec of state.records.values()) rec.lastOpacity = -1;
    }
  }

  function wetLevel() {
    const wet = clamp(state.wet, 0, 1);
    const film = clamp(state.filmMm / Math.max(0.01, settings.filmCapacity), 0, 1);
    const puddle = clamp(state.puddleMm / Math.max(0.01, settings.puddleCapacity), 0, 1);
    const deep = clamp(state.deepMm / Math.max(0.01, settings.deepCapacity), 0, 1);
    return clamp(Math.max(wet, film * 0.5, puddle * 0.74, deep * 0.86), 0, 1);
  }

  function materialFor(level) {
    ensureTexture();
    const alpha = clamp((0.02 + level * 0.49) * settings.gloss, 0, 0.78);
    return new C.ImageMaterialProperty({
      image: state.texture,
      color: new C.Color(1, 1, 1, alpha),
      repeat: new C.Cartesian2(settings.repeatX, settings.repeatY),
      transparent: true
    });
  }

  function positionsFromLatLon(points) {
    return points.map(p => C.Cartesian3.fromDegrees(p[1], p[0], 0));
  }

  function addPolygonRecord(id, points, kind, name, rotation = 0) {
    if (!Array.isArray(points) || points.length < 3) return null;
    const idKey = String(id);
    const existing = state.records.get(idKey);
    if (existing) return existing;
    const positions = positionsFromLatLon(points);
    const level = wetLevel();
    const entity = viewer.entities.add({
      id: 'geofs-wetground-' + idKey,
      name: 'WetGround ' + (name || idKey),
      polygon: {
        hierarchy: new C.PolygonHierarchy(positions),
        material: materialFor(level),
        classificationType: C.ClassificationType.TERRAIN,
        perPositionHeight: false,
        outline: false,
        closeTop: true,
        stRotation: finite(rotation, 0)
      },
      show: level > 0.015
    });
    entity._geoFSWetGround = { id: idKey, kind, name: name || idKey, points, get wetness() { return wetLevel(); }, get roughness() { return 1 - wetLevel() * 0.82; } };
    const rec = { id: idKey, kind, name: name || idKey, points, entity, lastOpacity: level > 0.015 ? -1 : 0 };
    state.records.set(idKey, rec);
    return rec;
  }

  function updateRecordMaterials(force = false) {
    const level = wetLevel();
    const visible = level > 0.015;
    const alphaLevel = clamp((0.02 + level * 0.49) * settings.gloss, 0, 0.78);
    for (const rec of state.records.values()) {
      rec.entity.show = visible;
      if (force || Math.abs(alphaLevel - rec.lastOpacity) >= 0.018) {
        rec.entity.polygon.material = materialFor(level);
        rec.lastOpacity = alphaLevel;
      }
    }
  }

  function runwayPoints(r) {
    const a = r && r.threshold1;
    const len = r && r.lengthInLla;
    const w = r && r.widthInLla;
    if (!a || !len || !w) return null;
    const lat = finite(a[0]), lon = finite(a[1]);
    const hLat = finite(w[0]) * 0.5, hLon = finite(w[1]) * 0.5;
    const lLat = finite(len[0]), lLon = finite(len[1]);
    return [
      [lat - hLat, lon - hLon],
      [lat + lLat - hLat, lon + lLon - hLon],
      [lat + lLat + hLat, lon + lLon + hLon],
      [lat + hLat, lon + hLon]
    ];
  }

  function syncRunways() {
    if (!state.runwayEnabled || !g.runways || !g.runways.nearRunways) return;
    const current = new Set();
    for (const [key, r] of Object.entries(g.runways.nearRunways)) {
      if (!r || r.icao === 'FAKE') continue;
      const pts = runwayPoints(r);
      if (!pts) continue;
      const id = 'runway-' + String(r.id || key).replace(/[^a-z0-9_-]/gi, '_');
      current.add(id);
      addPolygonRecord(id, pts, 'runway', r.icao || key, finite(r.headingRad, 0) - Math.PI / 2);
    }
    // Remove overlays for runways which are no longer in GeoFS's current nearby set.
    for (const [id, rec] of state.records) {
      if (rec.kind === 'runway' && !current.has(id)) {
        viewer.entities.remove(rec.entity);
        state.records.delete(id);
      }
    }
  }

  function restoreCustomAreas() {
    for (const a of state.customAreas) addPolygonRecord(a.id, a.points, 'custom', a.name);
  }

  function setPreset(mode) {
    state.mode = mode;
    if (mode === 'auto') return;
    const presets = {
      dry: [0, 0, 0, 0],
      damp: [0.3, 0.05, 0, 0],
      wet: [0.75, 0.3, 0.7, 0],
      soaked: [1, 0.3, 3.7, 1.5]
    };
    const p = presets[mode] || presets.dry;
    state.wet = p[0]; state.filmMm = p[1]; state.puddleMm = p[2]; state.deepMm = p[3];
    updateRecordMaterials(true);
    updateUI();
  }

  function weatherValues() {
    const w = window.weather && window.weather.definition ? window.weather.definition : {};
    return {
      type: String(w.precipitationType || 'none').toLowerCase(),
      amount: clamp(finite(w.precipitationAmount, 0), 0, 1),
      tempC: finite(w.airTemperatureSL, 15),
      windMS: clamp(finite(w.windSpeedMS, 0), 0, 100),
      fog: clamp(finite(w.fogDensity, 0), 0, 1),
      cloud: clamp(finite(w.cloudCover, 0) / 100, 0, 1)
    };
  }

  function simulate(dtHours) {
    if (state.mode !== 'auto') return;
    const w = weatherValues();
    const isRain = w.type === 'rain' || w.type === 'freezingrain' || w.type === 'freezing rain';
    const rainMmH = isRain ? w.amount * settings.rainScale : 0;
    const rainMm = rainMmH * dtHours;

    if (rainMm > 0) {
      state.wet = 1 - (1 - state.wet) * Math.exp(-rainMm / 0.3);
      let film = state.filmMm + rainMm;
      if (film > settings.filmCapacity) {
        const fill = state.puddleMm + (film - settings.filmCapacity);
        state.puddleMm = Math.min(settings.puddleCapacity, fill);
        const spill = Math.max(0, fill - state.puddleMm);
        state.deepMm = Math.min(settings.deepCapacity, state.deepMm + spill);
        film = settings.filmCapacity;
      }
      state.filmMm = film;
    } else if (w.fog > 0.7 && state.mode === 'auto') {
      // GeoFS exposes fog density but not airport METAR FG/BR codes or dew point.
      // Keep this effect conservative: fog can leave dampness, not standing puddles.
      const fogMm = Math.min(0.01, (w.fog - 0.7) * 0.033) * dtHours;
      const add = Math.min(fogMm, Math.max(0, 0.05 - state.filmMm));
      if (add > 0) {
        state.filmMm += add;
        state.wet = Math.max(state.wet, Math.min(0.3, 1 - (1 - state.wet) * Math.exp(-add / 0.3)));
      }
    }

    // Lightweight evaporation estimate. GeoFS exposes temperature, wind and cloud cover,
    // but not the complete weather history / dew point / solar radiation used by Evaporate.
    const thermal = Math.max(0, w.tempC);
    const evaporationMmH = (0.035 + thermal * 0.0045 + w.windMS * 0.006) * (1 - 0.45 * w.cloud) * settings.dryingScale;
    const evap = Math.max(0, evaporationMmH * dtHours);
    if (evap > 0) {
      state.wet *= Math.exp(-evap / 0.5);
      state.filmMm = Math.max(0, state.filmMm - evap);
      state.puddleMm = Math.max(0, state.puddleMm - evap);
      state.deepMm = Math.max(0, state.deepMm - Math.min(evap, 1 * dtHours));
    }
    // Pavement drainage continues after rain stops; the thin film itself does not run off.
    state.puddleMm = Math.max(0, state.puddleMm - 0.3 * settings.dryingScale * dtHours);
    state.deepMm = Math.max(0, state.deepMm - 0.1 * settings.dryingScale * dtHours);
    if (state.filmMm < 0.003 && state.puddleMm < 0.02 && state.deepMm < 0.02 && state.wet < 0.025) {
      state.wet = 0; state.filmMm = 0; state.puddleMm = 0; state.deepMm = 0;
    }
  }

  function pickLatLon(position) {
    let cart;
    try { if (scene.pickPositionSupported) cart = scene.pickPosition(position); } catch (_) {}
    if (!C.defined(cart)) {
      try {
        const ray = viewer.camera.getPickRay(position);
        if (ray && scene.globe) cart = scene.globe.pick(ray, scene);
      } catch (_) {}
    }
    if (!C.defined(cart)) {
      try { cart = viewer.camera.pickEllipsoid(position, scene.globe && scene.globe.ellipsoid); } catch (_) {}
    }
    if (!C.defined(cart)) return null;
    const c = C.Cartographic.fromCartesian(cart);
    return [C.Math.toDegrees(c.latitude), C.Math.toDegrees(c.longitude)];
  }

  function redrawPreview() {
    if (state.previewLine) {
      viewer.entities.remove(state.previewLine);
      state.previewLine = null;
    }
    if (state.points.length >= 2) {
      state.previewLine = viewer.entities.add({
        polyline: {
          positions: new C.CallbackProperty(() => positionsFromLatLon(state.points), false),
          width: 3,
          material: C.Color.CYAN,
          clampToGround: true
        }
      });
    }
  }

  function beginDrawing() {
    state.drawing = true;
    state.points = [];
    state.markerEntities.forEach(e => viewer.entities.remove(e));
    state.markerEntities = [];
    redrawPreview();
    setStatus('地面の境界を3点以上タップし、「エリア確定」を押してください。');
    updateUI();
  }

  function addDrawPoint(latlon) {
    if (!state.drawing || !latlon) return;
    if (state.points.length >= 100) { setStatus('頂点上限（100点）です。エリアを確定してください。'); return; }
    state.points.push(latlon);
    const marker = viewer.entities.add({
      position: C.Cartesian3.fromDegrees(latlon[1], latlon[0], 0),
      point: { pixelSize: 9, color: C.Color.CYAN, outlineColor: C.Color.BLACK, outlineWidth: 1, heightReference: C.HeightReference.CLAMP_TO_GROUND }
    });
    state.markerEntities.push(marker);
    redrawPreview();
    updateUI();
  }

  function finishDrawing() {
    if (!state.drawing) return;
    state.drawing = false;
    if (state.previewLine) viewer.entities.remove(state.previewLine);
    state.previewLine = null;
    state.markerEntities.forEach(e => viewer.entities.remove(e));
    state.markerEntities = [];
    if (state.points.length < 3) {
      state.points = [];
      setStatus('3点以上必要です。描画をやり直してください。');
      updateUI();
      return;
    }
    const n = state.customAreas.length + 1;
    const area = { id: 'custom-' + Date.now().toString(36), name: '手動エリア ' + n, points: state.points.slice() };
    state.customAreas.push(area);
    addPolygonRecord(area.id, area.points, 'custom', area.name);
    state.points = [];
    save();
    setStatus(area.name + ' を追加しました。');
    updateUI();
  }

  function cancelDrawing() {
    state.drawing = false;
    state.points = [];
    if (state.previewLine) viewer.entities.remove(state.previewLine);
    state.previewLine = null;
    state.markerEntities.forEach(e => viewer.entities.remove(e));
    state.markerEntities = [];
    setStatus('描画をキャンセルしました。');
    updateUI();
  }

  function clearCustomAreas() {
    for (const a of state.customAreas) {
      const rec = state.records.get(a.id);
      if (rec) { viewer.entities.remove(rec.entity); state.records.delete(a.id); }
    }
    state.customAreas = [];
    save();
    setStatus('手動エリアをすべて削除しました。');
    updateUI();
  }

  function detectSSR() {
    const now = performance.now();
    if (now - state.lastSSRCheck < 5000) return state.ssrCache;
    state.lastSSRCheck = now;
    const hits = [];
    try {
      for (const key of Object.keys(window)) if (/water.?reflection.?ssr|waterreflectionssr/i.test(key)) hits.push('window.' + key);
    } catch (_) {}
    try {
      const stages = scene.postProcessStages && scene.postProcessStages._stages || [];
      for (const stage of stages) {
        const label = String(stage && (stage.name || stage._name || stage.id || '') || '');
        if (/ssr|reflection/i.test(label)) hits.push('stage:' + label);
      }
    } catch (_) {}
    state.ssrCache = [...new Set(hits)];
    return state.ssrCache;
  }

  function getSurfaces() {
    const surfaces = [];
    for (const rec of state.records.values()) {
      surfaces.push({ id: rec.id, kind: rec.kind, name: rec.name, points: rec.points, wetness: wetLevel() });
    }
    return surfaces;
  }

  function pointInPolygon(lat, lon, pts) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const yi = pts[i][0], xi = pts[i][1], yj = pts[j][0], xj = pts[j][1];
      const intersect = ((yi > lat) !== (yj > lat)) && (lon < (xj - xi) * (lat - yi) / ((yj - yi) || 1e-12) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  const bridge = {
    version: VERSION,
    getWetness: wetLevel,
    getSurfaces,
    isWetAt(lat, lon) { return getSurfaces().some(s => s.wetness > 0.02 && pointInPolygon(lat, lon, s.points)); },
    getSSRMask() { return getSurfaces().map(s => ({ id: s.id, wetness: s.wetness, points: s.points })); },
    getState() { return { ...state, records: undefined, texture: undefined, markerEntities: undefined, previewLine: undefined }; },
    destroy: null
  };
  window.__GeoFSWetGroundSSRMask = () => bridge.getSSRMask();

  function buildUI() {
    const old = document.getElementById(ROOT_ID);
    if (old) old.remove();
    const root = document.createElement('div');
    root.id = ROOT_ID;
    root.innerHTML = `
      <style>
        #${ROOT_ID}{position:fixed;z-index:2147483000;top:74px;right:10px;width:min(330px,calc(100vw - 20px));max-height:calc(100vh - 92px);font:13px/1.45 Arial,sans-serif;color:#eaf2f7;pointer-events:none;}
        #${ROOT_ID} *{box-sizing:border-box;font:inherit;}
        #${ROOT_ID} .wg-toggle{pointer-events:auto;display:block;margin-left:auto;border:1px solid #658198;background:#142637;color:#f2f7fa;border-radius:9px;padding:8px 12px;font-weight:700;box-shadow:0 3px 12px #0008;}
        #${ROOT_ID} .wg-panel{pointer-events:auto;margin-top:7px;background:rgba(11,23,34,.95);border:1px solid #496477;border-radius:12px;padding:12px;box-shadow:0 6px 24px #0009;overflow:auto;max-height:calc(100vh - 142px);backdrop-filter:blur(7px);}
        #${ROOT_ID} .wg-head{display:flex;align-items:center;justify-content:space-between;font-weight:700;font-size:15px;margin-bottom:8px;}
        #${ROOT_ID} .wg-small{color:#a9bac6;font-size:11px;}
        #${ROOT_ID} .wg-stat{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:8px 0;}
        #${ROOT_ID} .wg-card{background:#1a3042;border:1px solid #304a5d;border-radius:8px;padding:7px;min-width:0;}
        #${ROOT_ID} .wg-val{font-size:16px;font-weight:700;}
        #${ROOT_ID} label{display:block;margin:9px 0 4px;color:#d9e4eb;}
        #${ROOT_ID} select,#${ROOT_ID} input[type=range]{width:100%;}
        #${ROOT_ID} select{background:#20394c;color:#fff;border:1px solid #587386;border-radius:7px;padding:7px;}
        #${ROOT_ID} input[type=range]{accent-color:#63b9d0;}
        #${ROOT_ID} .wg-row{display:flex;gap:6px;margin-top:8px;}
        #${ROOT_ID} button.wg-btn{flex:1;min-width:0;background:#24475e;color:#fff;border:1px solid #57788d;border-radius:7px;padding:8px 6px;}
        #${ROOT_ID} button.wg-btn:disabled{opacity:.4;}
        #${ROOT_ID} .wg-status{margin-top:9px;padding:7px;border-radius:7px;background:#101d29;color:#bcd2df;min-height:34px;}
        #${ROOT_ID} .wg-meter{height:7px;border-radius:6px;background:#263a4a;overflow:hidden;margin-top:5px;}
        #${ROOT_ID} .wg-meter>i{display:block;height:100%;width:0;background:linear-gradient(90deg,#5c96a5,#c6e9f2);}
        #${ROOT_ID} .wg-check{display:flex;align-items:center;gap:7px;margin-top:8px;}
        #${ROOT_ID} .wg-check input{accent-color:#63b9d0;}
        @media(max-width:600px){#${ROOT_ID}{top:64px;right:6px;width:min(310px,calc(100vw - 12px));}#${ROOT_ID} .wg-panel{max-height:72vh;}}
      </style>
      <button class="wg-toggle" type="button">WetGround ▾</button>
      <div class="wg-panel">
        <div class="wg-head"><span>GeoFS WetGround</span><span class="wg-small">v${VERSION}</span></div>
        <div class="wg-stat">
          <div class="wg-card"><div class="wg-small">表面の濡れ</div><div class="wg-val" data-wg="wetText">0%</div><div class="wg-meter"><i data-wg="wetBar"></i></div></div>
          <div class="wg-card"><div class="wg-small">現在の降雨推定</div><div class="wg-val" data-wg="rainText">0.0 mm/h</div><div class="wg-small" data-wg="weatherText">天候取得中</div></div>
        </div>
        <label for="wg-mode">濡れ方</label>
        <select id="wg-mode" data-wg="mode">
          <option value="auto">自動（GeoFS天候）</option><option value="dry">乾燥</option><option value="damp">湿潤</option><option value="wet">濡れた路面</option><option value="soaked">水たまりあり</option>
        </select>
        <label>降雨量換算（降水強度100%時） <b data-wg="rainScaleText">15 mm/h</b></label>
        <input data-wg="rainScale" type="range" min="0" max="30" step="1" value="15">
        <label>乾燥速度 <b data-wg="dryText">1.0×</b></label>
        <input data-wg="dryingScale" type="range" min="0" max="3" step="0.1" value="1">
        <label>光沢・反射の見え方 <b data-wg="glossText">1.0×</b></label>
        <input data-wg="gloss" type="range" min="0.3" max="1.7" step="0.1" value="1">
        <div class="wg-check"><input id="wg-runways" data-wg="runways" type="checkbox" checked><label for="wg-runways" style="margin:0">近くの滑走路を自動で濡らす</label></div>
        <div class="wg-row"><button class="wg-btn" data-wg="draw">誘導路・エプロンを描画</button><button class="wg-btn" data-wg="finish" disabled>エリア確定</button></div>
        <div class="wg-row"><button class="wg-btn" data-wg="cancel" disabled>描画取消</button><button class="wg-btn" data-wg="clear">手動エリア削除</button></div>
        <div class="wg-status" data-wg="status">自動モード。滑走路は近くに来ると自動登録されます。</div>
        <div class="wg-small" style="margin-top:8px">SSR: <span data-wg="ssrText">検出中</span><br>滑走路・手動舗装エリアのみ描画。水面FXは変更しません。</div>
      </div>`;
    document.body.appendChild(root);
    const q = s => root.querySelector('[data-wg="' + s + '"]');
    const panel = root.querySelector('.wg-panel');
    root.querySelector('.wg-toggle').addEventListener('click', () => {
      panel.hidden = !panel.hidden;
      root.querySelector('.wg-toggle').textContent = panel.hidden ? 'WetGround ▸' : 'WetGround ▾';
    });
    q('mode').value = state.mode;
    q('mode').addEventListener('change', e => setPreset(e.target.value));
    q('rainScale').addEventListener('input', e => { settings.rainScale = finite(e.target.value, 15); save(); updateUI(); });
    q('dryingScale').addEventListener('input', e => { settings.dryingScale = finite(e.target.value, 1); save(); updateUI(); });
    q('gloss').addEventListener('input', e => { settings.gloss = finite(e.target.value, 1); state.lastTextureGloss = -1; ensureTexture(); updateRecordMaterials(true); save(); updateUI(); });
    q('runways').addEventListener('change', e => {
      state.runwayEnabled = e.target.checked;
      if (state.runwayEnabled) syncRunways();
      else {
        for (const [id, rec] of state.records) if (rec.kind === 'runway') { viewer.entities.remove(rec.entity); state.records.delete(id); }
      }
      updateUI();
    });
    q('draw').addEventListener('click', beginDrawing);
    q('finish').addEventListener('click', finishDrawing);
    q('cancel').addEventListener('click', cancelDrawing);
    q('clear').addEventListener('click', clearCustomAreas);
    return { root, q };
  }

  let ui = buildUI();
  restoreCustomAreas();
  const setStatus = message => { if (ui && ui.q('status')) ui.q('status').textContent = message; };

  const drawHandler = new C.ScreenSpaceEventHandler(scene.canvas);
  drawHandler.setInputAction(event => {
    if (!state.drawing) return;
    const latlon = pickLatLon(event.position);
    if (latlon) addDrawPoint(latlon);
    else setStatus('地面を取得できませんでした。別の舗装面をタップしてください。');
  }, C.ScreenSpaceEventType.LEFT_CLICK);

  function updateUI() {
    if (!ui || !ui.root.isConnected) return;
    const q = ui.q;
    const level = Math.round(wetLevel() * 100);
    q('wetText').textContent = level + '%';
    q('wetBar').style.width = level + '%';
    const w = weatherValues();
    const rain = (w.type === 'rain' || w.type === 'freezingrain' || w.type === 'freezing rain') ? w.amount * settings.rainScale : 0;
    q('rainText').textContent = rain.toFixed(1) + ' mm/h';
    q('weatherText').textContent = w.type + ' / 強度 ' + Math.round(w.amount * 100) + '%';
    q('rainScale').value = settings.rainScale;
    q('rainScaleText').textContent = settings.rainScale.toFixed(0) + ' mm/h';
    q('dryingScale').value = settings.dryingScale;
    q('dryText').textContent = settings.dryingScale.toFixed(1) + '×';
    q('gloss').value = settings.gloss;
    q('glossText').textContent = settings.gloss.toFixed(1) + '×';
    q('runways').checked = state.runwayEnabled;
    q('finish').disabled = !state.drawing || state.points.length < 3;
    q('cancel').disabled = !state.drawing;
    q('draw').disabled = state.drawing;
    q('mode').value = state.mode;
    const ssr = detectSSR();
    const geoWater = !!(g.fx && g.fx.water && (g.fx.water.postProcessingStage || g.fx.water.material));
    q('ssrText').textContent = ssr.length ? '検出: ' + ssr.join(', ') : (geoWater ? 'GeoFS水面FXあり（外部SSRは未確認）' : '外部SSR未検出');
  }

  function tick() {
    if (state.destroyed) return;
    const now = performance.now();
    const dt = clamp((now - state.lastTick) / 3600000, 0, 0.02);
    state.lastTick = now;
    simulate(dt);
    if (++state.frame % 3 === 0) syncRunways();
    updateRecordMaterials(false);
    if (now - state.lastUi > 700) { state.lastUi = now; updateUI(); }
  }
  const interval = setInterval(tick, 1000);
  syncRunways();
  updateUI();

  bridge.destroy = () => {
    if (state.destroyed) return;
    state.destroyed = true;
    clearInterval(interval);
    try { drawHandler.destroy(); } catch (_) {}
    if (state.previewLine) viewer.entities.remove(state.previewLine);
    state.markerEntities.forEach(e => viewer.entities.remove(e));
    for (const rec of state.records.values()) viewer.entities.remove(rec.entity);
    state.records.clear();
    const root = document.getElementById(ROOT_ID);
    if (root) root.remove();
    if (window.__GeoFSWetGround === bridge) delete window.__GeoFSWetGround;
    if (window.__GeoFSWetGroundSSRMask) delete window.__GeoFSWetGroundSSRMask;
  };
  window.__GeoFSWetGround = bridge;
  console.info('[GeoFS WetGround] v' + VERSION + ' loaded. Runway overlays + manual pavement polygons ready.');
})();
