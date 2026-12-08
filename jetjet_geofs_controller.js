(() => {
  'use strict';

  const VERSION = '7.0.0';
  const KEY = '__JETJET_NATIVE_5073_V7__';
  const HOOK_KEY = '__JETJET_NATIVE_ADDPARTS_HOOK_V7__';
  const BASE_ID = '5073';
  const PART_NAME = 'JetJet_Visual_5073';
  const ROOT_NODE = 'Citation_Longitude_COMPLETE_ROOT';
  const MODEL_URL = '//huggingface.co/supermanone-boop/osaka/resolve/main/jetjet.glb';
  const MANIFEST_URL = 'https://raw.githubusercontent.com/supermanone-boop/model/main/jetjet_animations.json';
  const PREFIX = '[JetJet v7.0]';

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, Number.isFinite(+v) ? +v : lo));
  const idOf = ac => String(ac?.id ?? ac?.aircraftRecord?.id ?? ac?.definition?.id ?? '');
  const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const rawNum = (obj, keys, fallback = 0) => {
    for (const key of keys) {
      const x = obj?.[key];
      if (typeof x === 'number' && Number.isFinite(x)) return x;
      if (x && typeof x === 'object') {
        for (const prop of ['value', 'position', 'current', 'target', 'percent']) {
          const n = x[prop];
          if (typeof n === 'number' && Number.isFinite(n)) return n;
        }
      }
    }
    return fallback;
  };

  function stopState(state, removePanel = true) {
    if (!state) return;
    state.active = false;
    const api = state.G?.api;
    if (state.frameId != null && typeof api?.removeFrameCallback === 'function') {
      try { api.removeFrameCallback(state.frameId); } catch (_) {}
    }
    state.frameId = null;
    if (state.timer) clearInterval(state.timer);
    state.timer = null;
    if (state.model?.activeAnimations?.remove) {
      for (const animation of state.activeAnimations.values()) {
        try { state.model.activeAnimations.remove(animation); } catch (_) {}
      }
    }
    state.activeAnimations.clear();
    if (removePanel) {
      try { state.panel?.remove(); } catch (_) {}
    }
    if (window[KEY] === state) delete window[KEY];
  }

  function waitForGeoFS(timeoutMs = 30000) {
    const start = Date.now();
    return new Promise((resolve, reject) => {
      const poll = () => {
        const G = window.geofs;
        if (G?.aircraft?.instance && G?.aircraft?.Aircraft) return resolve(G);
        if (Date.now() - start > timeoutMs) return reject(new Error('GeoFS 3.9 aircraft API was not ready within 30 seconds.'));
        setTimeout(poll, 100);
      };
      poll();
    });
  }

  async function fetchManifest() {
    const response = await fetch(MANIFEST_URL + '?v=' + VERSION, {cache:'no-store', credentials:'omit'});
    if (!response.ok) throw new Error('Animation manifest HTTP ' + response.status);
    const data = await response.json();
    if (!Array.isArray(data) || data.length !== 208) throw new Error('Expected 208 JetJet animation records; received ' + (Array.isArray(data) ? data.length : 'non-array'));
    const names = new Set();
    for (const clip of data) {
      if (!clip || typeof clip.name !== 'string' || !clip.name || names.has(clip.name) || !Array.isArray(clip.targetChannels)) {
        throw new Error('Invalid or duplicate animation manifest entry: ' + String(clip?.name));
      }
      names.add(clip.name);
      if (!Number.isFinite(+clip.durationSeconds) || clip.durationSeconds <= 0) throw new Error('Invalid animation duration: ' + clip.name);
    }
    return data;
  }

  function installNativeAddPartsHook(G, state) {
    const proto = G.aircraft.Aircraft.prototype || Object.getPrototypeOf(G.aircraft.instance);
    if (!proto || typeof proto.addParts !== 'function') throw new Error('Native Aircraft.addParts is not available.');

    const current = proto.addParts;
    if (current[HOOK_KEY]) {
      current[HOOK_KEY].state = state;
      state.hook = current[HOOK_KEY];
      return;
    }

    const original = current;
    const hook = { state, original };
    function wrappedAddParts(parts, ...args) {
      const s = hook.state;
      const active = G.aircraft?.instance || this;
      const activeId = idOf(active) || idOf(this);
      if (s?.active && activeId === BASE_ID && Array.isArray(parts) && !parts.some(p => p?.name === PART_NAME)) {
        const rootPart = parts.find(p => p && (p.name === 'root' || p.type === 'root' || p.type === 'frameRoot'));
        if (rootPart) {
          const augmented = parts.slice();
          augmented.push({
            name: PART_NAME,
            node: ROOT_NODE,
            model: MODEL_URL,
            parent: rootPart.name,
            position: [0, 0, 0],
            rotation: [0, 0, 270],
            scale: [1, 1, 1]
          });
          s.addPartsIntercepts = (s.addPartsIntercepts || 0) + 1;
          s.addedDefinition = true;
          const result = original.call(this, augmented, ...args);
          const builtAc = G.aircraft?.instance || active;
          s.addedPart = builtAc?.parts?.[PART_NAME] || null;
          return result;
        }
        s.hookWarnings.push('The native 5073 addParts call had no root part; JetJet was not injected.');
      }
      return original.call(this, parts, ...args);
    }
    wrappedAddParts[HOOK_KEY] = hook;
    wrappedAddParts.__jetjetOriginal = original;
    proto.addParts = wrappedAddParts;
    state.hook = hook;
  }

  function makeConflictGroups(manifest) {
    const parent = new Map(manifest.map(a => [a.name, a.name]));
    const find = x => {
      let p = parent.get(x);
      while (p !== parent.get(p)) p = parent.get(p);
      let q = x;
      while (parent.get(q) !== p) { const n = parent.get(q); parent.set(q, p); q = n; }
      return p;
    };
    const union = (a, b) => {
      const ra = find(a), rb = find(b);
      if (ra !== rb) parent.set(rb, ra);
    };
    const channels = new Map();
    for (const clip of manifest) {
      for (const ch of clip.targetChannels) {
        const key = String(ch.nodeIndex) + ':' + String(ch.path);
        const list = channels.get(key) || [];
        list.push(clip.name);
        channels.set(key, list);
      }
    }
    for (const list of channels.values()) {
      for (let i = 1; i < list.length; i++) union(list[0], list[i]);
    }
    const groups = new Map();
    for (const clip of manifest) {
      const root = find(clip.name);
      if (!groups.has(root)) groups.set(root, new Set());
      groups.get(root).add(clip.name);
    }
    const byName = new Map();
    for (const group of groups.values()) if (group.size > 1) {
      const arr = [...group];
      for (const name of arr) byName.set(name, arr);
    }
    return byName;
  }

  function exactJetJetModel(ac) {
    const part = ac?.parts?.[PART_NAME];
    const wrapper = part?.['3dmodel'];
    const model = wrapper?._model;
    if (model?.activeAnimations?.add && model?.readyPromise) return {part, wrapper, model};
    return null;
  }

  function addClip(state, clip) {
    if (!clip || state.activeAnimations.has(clip.name)) return !!clip;
    const group = state.conflicts.get(clip.name) || [];
    for (const otherName of group) {
      if (otherName === clip.name) continue;
      const old = state.activeAnimations.get(otherName);
      if (old) {
        try { state.model.activeAnimations.remove(old); } catch (_) {}
        state.activeAnimations.delete(otherName);
      }
    }
    const loop = state.G.Cesium?.ModelAnimationLoop?.REPEAT ?? window.Cesium?.ModelAnimationLoop?.REPEAT;
    const active = state.model.activeAnimations.add({
      name: clip.name,
      loop,
      removeOnStop: false,
      animationTime: duration => Math.max(0, Math.min(duration, duration * clamp(state.phase.get(clip.name) ?? 0)))
    });
    if (!active) return false;
    state.activeAnimations.set(clip.name, active);
    return true;
  }

  function isManualConflict(state, name) {
    const group = state.conflicts.get(name) || [name];
    return group.some(member => state.manual.has(member));
  }

  function setPhase(state, name, value, manual = false) {
    if (!state.byName.has(name)) return false;
    if (manual) state.manual.add(name);
    if (!state.activeAnimations.has(name) && !addClip(state, state.byName.get(name))) return false;
    state.phase.set(name, clamp(value));
    return true;
  }

  function autoPhase(state, name, value) {
    if (!state.byName.has(name) || isManualConflict(state, name)) return;
    if (!state.activeAnimations.has(name) && !addClip(state, state.byName.get(name))) return;
    state.phase.set(name, clamp(value));
  }

  function getFlightValues(G) {
    const ac = G.aircraft?.instance;
    const controls = window.controls || G.controls || ac?.controls || {};
    const av = G.animation?.values || {};
    const throttle = clamp(rawNum(controls, ['throttle'], rawNum(av, ['throttle','throttlePosition','throttleValue'], 0)));
    const pitch = clamp(rawNum(controls, ['pitch'], rawNum(av, ['pitch','pitchInput','elevator','elevatorPosition'], 0)), -1, 1);
    const roll = clamp(rawNum(controls, ['roll'], rawNum(av, ['roll','rollInput','aileron','aileronPosition'], 0)), -1, 1);
    const yaw = clamp(rawNum(controls, ['yaw'], rawNum(av, ['yaw','yawInput','rudder','rudderPosition'], 0)), -1, 1);
    const trimRaw = rawNum(controls, ['elevatorTrim'], rawNum(av, ['trim','elevatorTrim','trimPosition'], 0));
    const trimMin = rawNum(controls, ['elevatorTrimMin'], -1);
    const trimMax = rawNum(controls, ['elevatorTrimMax'], 1);
    const trim = clamp((trimRaw - trimMin) / Math.max(0.0001, trimMax - trimMin));
    const flapObj = controls.flaps;
    const flapMax = Math.max(1, rawNum(flapObj, ['maxPosition'], 3));
    const flap = clamp(rawNum(flapObj, ['position','targetPosition'], rawNum(av, ['flapsPosition','flaps'], 0)) / flapMax);
    const spoiler = clamp(rawNum(controls.airbrakes, ['position','targetPosition'], rawNum(av, ['airbrakesPosition','airbrakes','spoilers'], 0)));
    const gear = clamp(rawNum(controls.gear, ['position','targetPosition'], rawNum(av, ['gearPosition','gear'], 1)));
    const brake = clamp(rawNum(controls, ['brakes','brake'], rawNum(av, ['brakes','brakePosition'], 0)));
    const groundContact = !!(av.onGround ?? av.groundContact ?? ac?.onGround ?? G.flight?.onGround ?? false);
    let rolling = rawNum(av, ['rollingSpeed','groundSpeedMps','groundspeedMps'], NaN);
    if (!Number.isFinite(rolling)) {
      const knots = rawNum(av, ['groundSpeedKnots','groundSpeedKts'], NaN);
      const kmh = rawNum(av, ['groundSpeedKmh','groundSpeedKph'], NaN);
      rolling = Number.isFinite(knots) ? knots * 0.514444 : Number.isFinite(kmh) ? kmh / 3.6 : 0;
    }
    rolling = Math.max(0, Number.isFinite(rolling) ? rolling : 0);
    const engines = ac?.engines || [];
    const rpm1raw = rawNum(engines[0] || ac, ['n1','N1','rpm','rpmPercent'], rawNum(av, ['engine1N1','n1_1','rpm1'], throttle * 100));
    const rpm2raw = rawNum(engines[1] || ac, ['n1','N1','rpm','rpmPercent'], rawNum(av, ['engine2N1','n1_2','rpm2'], throttle * 100));
    const normRpm = x => clamp(x > 100 ? x / 10000 : x / 100);
    return {throttle,pitch,roll,yaw,trim,flap,spoiler,gear,brake,groundContact,rolling,rpm1:normRpm(rpm1raw),rpm2:normRpm(rpm2raw)};
  }

  const AUTO_MAP = {
    HANDLING_Elevator: v => (v.pitch + 1) * 0.5,
    HANDLING_Aileron_L: v => (v.roll + 1) * 0.5,
    HANDLING_Aileron_R: v => (1 - v.roll) * 0.5,
    HANDLING_Rudder: v => (v.yaw + 1) * 0.5,
    HANDLING_ElevatorTrim: v => v.trim,
    HANDLING_Flaps_L: v => v.flap,
    HANDLING_Flaps_R: v => v.flap,
    HANDLING_Lever_Flaps: v => v.flap,
    HANDLING_Spoiler_L1: v => v.spoiler,
    HANDLING_Spoiler_L2: v => v.spoiler,
    HANDLING_Spoiler_L3: v => v.spoiler,
    HANDLING_Spoiler_R1: v => v.spoiler,
    HANDLING_Spoiler_R2: v => v.spoiler,
    HANDLING_Spoiler_R3: v => v.spoiler,
    HANDLING_Lever_Spoilers: v => v.spoiler,
    ENGINE_Lever_Throttle_1: v => v.throttle,
    ENGINE_Lever_Throttle_2: v => v.throttle,
    GEAR_Center: v => v.gear,
    GEAR_Left: v => v.gear,
    GEAR_Right: v => v.gear,
    GEAR_Steering: v => v.groundContact ? (v.yaw + 1) * 0.5 : 0.5,
    HANDLING_YOKE_Lever_StickForeAft: v => (v.pitch + 1) * 0.5,
    HANDLING_YOKE_Lever_StickLR: v => (v.roll + 1) * 0.5,
    HANDLING_Wheel_Steering: v => v.groundContact ? (v.yaw + 1) * 0.5 : 0.5,
    HANDLING_RudderPedals: v => (v.yaw + 1) * 0.5,
    HANDLING_RudderPedals_Brake_l: v => v.brake,
    HANDLING_RudderPedals_Brake_r: v => v.brake
  };

  function updateAnimations(state, now) {
    const dt = clamp((now - state.previousTime) / 1000, 0, 0.05);
    state.previousTime = now;
    const v = getFlightValues(state.G);
    for (const [name, fn] of state.autoMap) autoPhase(state, name, fn(v));

    state.turbine.left = (state.turbine.left + dt * (0.2 + 34 * Math.max(0.015, v.rpm1 || v.throttle * 0.94))) % 1;
    state.turbine.right = (state.turbine.right + dt * (0.2 + 34 * Math.max(0.015, v.rpm2 || v.throttle * 0.94))) % 1;
    autoPhase(state, 'ENGINE_Turbine_1', state.turbine.left);
    autoPhase(state, 'ENGINE_Turbine_2', state.turbine.right);

    const noseRps = v.groundContact ? v.rolling / (2 * Math.PI * 0.2049) : 0;
    const mainRps = v.groundContact ? v.rolling / (2 * Math.PI * 0.3311) : 0;
    state.wheels.nose = (state.wheels.nose + noseRps * dt) % 1;
    state.wheels.left = (state.wheels.left + mainRps * dt) % 1;
    state.wheels.right = (state.wheels.right + mainRps * dt) % 1;
    autoPhase(state, 'GEAR_Center_Tire', state.wheels.nose);
    autoPhase(state, 'GEAR_Left_Tire', state.wheels.left);
    autoPhase(state, 'GEAR_Right_Tire', state.wheels.right);
    state.lastValues = v;
  }

  function buildPanel(state) {
    const old = document.getElementById('jetjet-native-panel-v7');
    if (old) old.remove();
    const panel = document.createElement('section');
    panel.id = 'jetjet-native-panel-v7';
    panel.style.cssText = 'position:fixed;z-index:999999;right:10px;top:54px;width:min(360px,calc(100vw - 20px));max-height:76vh;overflow:hidden;background:rgba(15,22,30,.96);color:#eef4f8;border:1px solid #526779;border-radius:9px;box-shadow:0 5px 22px #0008;font:12px/1.4 system-ui,sans-serif;';
    panel.innerHTML = `<header style="display:flex;align-items:center;gap:8px;padding:9px 10px;background:#203447"><b style="font-size:14px">JETJET · Native addParts v${VERSION}</b><span id="jj-v7-status" style="margin-left:auto;color:#a8e5b5">5073</span><button data-close style="background:#405667;color:white;border:0;border-radius:5px;padding:4px 8px">×</button></header><div style="padding:8px 10px"><div id="jj-v7-readout" style="margin-bottom:7px;color:#c7d9e4">Throttle 0% · Flaps 0 · Spoilers 0% · Gear 100%</div><input id="jj-v7-search" placeholder="208個のアニメーションを検索" style="box-sizing:border-box;width:100%;padding:7px;border-radius:5px;border:1px solid #526779;background:#101923;color:white"><div id="jj-v7-list" style="overflow:auto;max-height:55vh;margin-top:7px"></div></div>`;
    document.body.appendChild(panel);
    state.panel = panel;
    const closeButton = panel.querySelector('[data-close]');
    if (closeButton) closeButton.addEventListener('click', () => { panel.style.display = 'none'; });
    const list = panel.querySelector('#jj-v7-list');
    const search = panel.querySelector('#jj-v7-search');
    if (!list || !search) throw new Error('JetJet panel controls could not be initialized.');
    const draw = () => {
      const q = search.value.trim().toLowerCase();
      const clips = state.manifest.filter(c => !q || c.name.toLowerCase().includes(q) || (c.targetNodes || []).some(n => n.name.toLowerCase().includes(q)));
      list.innerHTML = clips.map(c => `<div style="display:grid;grid-template-columns:minmax(0,1fr) 94px;gap:7px;align-items:center;padding:6px 2px;border-bottom:1px solid #344552"><div style="min-width:0"><div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(c.name)}">${esc(c.name)}</div><small style="color:#9eb1bd">${c.channels} ch · ${c.durationSeconds.toFixed(2)} s</small></div><div style="display:flex;gap:4px;align-items:center"><input data-phase="${esc(c.name)}" type="range" min="0" max="1" step="0.001" value="${clamp(state.phase.get(c.name) || 0)}" style="min-width:0;width:60px"><button data-play="${esc(c.name)}" title="Manual animation" style="background:#31536c;color:white;border:0;border-radius:4px;padding:4px 6px">▶</button></div></div>`).join('') || '<div style="padding:10px;color:#aebbc5">該当なし</div>';
      list.querySelectorAll('[data-phase]').forEach(el => el.addEventListener('input', () => setPhase(state, el.dataset.phase, +el.value, true)));
      list.querySelectorAll('[data-play]').forEach(el => el.addEventListener('click', () => {
        const name = el.dataset.play;
        state.manual.add(name);
        setPhase(state, name, state.phase.get(name) > 0.5 ? 0 : 1, true);
      }));
    };
    search.addEventListener('input', draw);
    draw();
    state.drawList = draw;
  }

  function updatePanel(state) {
    if (!state.panel?.isConnected) return;
    const v = state.lastValues || getFlightValues(state.G);
    const readout = state.panel.querySelector('#jj-v7-readout');
    if (readout) readout.textContent = `Throttle ${Math.round(v.throttle*100)}% · Flaps ${Math.round(v.flap*3)}/3 · Spoilers ${Math.round(v.spoiler*100)}% · Gear ${Math.round(v.gear*100)}% · Brake ${Math.round(v.brake*100)}%`;
    const status = state.panel.querySelector('#jj-v7-status');
    if (status) status.textContent = state.modelReady ? 'MODEL READY' : 'LOADING';
  }

  async function start() {
    const previous = window[KEY];
    if (previous) stopState(previous);
    try { window.JETJET_CITATION_LONGITUDE?.stop?.(); } catch (_) {}
    try { window.JETJET_ADD_PARTS?.stop?.(); } catch (_) {}

    const G = await waitForGeoFS();
    const manifest = await fetchManifest();
    const state = {
      G, manifest, byName: new Map(manifest.map(c => [c.name,c])),
      conflicts: makeConflictGroups(manifest), activeAnimations: new Map(),
      phase: new Map(manifest.map(c => [c.name,0])), manual: new Set(),
      turbine: {left:0,right:0}, wheels: {nose:0,left:0,right:0},
      previousTime: performance.now(), active:true, model:null, modelReady:false,
      frameId:null, timer:null, panel:null, hook:null, addedDefinition:false,
      addedPart:null, addPartsIntercepts:0, hookWarnings:[], statusErrors:[]
    };
    window[KEY] = state;
    window.JETJET_NATIVE = {
      version: VERSION,
      status: () => ({version:VERSION, baseId:idOf(G.aircraft.instance), injected:state.addedDefinition, partPresent:!!G.aircraft.instance?.parts?.[PART_NAME], modelReady:state.modelReady, activeClips:[...state.activeAnimations.keys()], animations:manifest.length, warnings:state.hookWarnings.slice(), errors:state.statusErrors.slice()}),
      setAnimation: (name, phase) => setPhase(state, String(name), phase, true),
      setManual: (name, enabled = true) => { if (enabled) state.manual.add(String(name)); else state.manual.delete(String(name)); return true; },
      stop: () => stopState(state)
    };

    installNativeAddPartsHook(G, state);
    const ac = G.aircraft.instance;
    if (typeof ac.change !== 'function') throw new Error('GeoFS Aircraft.change is unavailable; cannot load base aircraft 5073.');

    const currentId = idOf(ac);
    if (currentId !== BASE_ID) console.info(PREFIX, 'switching from base aircraft', currentId, 'to', BASE_ID);
    // GeoFS change(id, livery, force) reloads the selected native aircraft; the hook is already installed.
    const changeResult = ac.change(5073, null, true);
    if (changeResult && typeof changeResult.then === 'function') await changeResult;

    const started = Date.now();
    let found = null;
    while (Date.now() - started < 60000) {
      const current = G.aircraft.instance;
      if (idOf(current) === BASE_ID) found = exactJetJetModel(current);
      if (found) break;
      await sleep(150);
    }
    if (!found) {
      const report = {activeId:idOf(G.aircraft.instance), addPartsIntercepts:state.addPartsIntercepts, addedDefinition:state.addedDefinition, partNames:Object.keys(G.aircraft.instance?.parts || {}).slice(0,60), warnings:state.hookWarnings};
      throw new Error('Native 5073 load completed without a JetJet model part. ' + JSON.stringify(report));
    }

    state.ac = G.aircraft.instance;
    state.part = found.part;
    state.wrapper = found.wrapper;
    state.model = found.model;
    await state.model.readyPromise;
    if (!state.active) return;
    if (!state.model.activeAnimations?.add) throw new Error('JetJet part model has no Cesium activeAnimations API.');

    // Resolve automatic clips to one winner per shared glTF channel group.
    const autoEntries = Object.entries(AUTO_MAP).concat([
      ['ENGINE_Turbine_1', v => v.rpm1], ['ENGINE_Turbine_2', v => v.rpm2],
      ['GEAR_Center_Tire', v => 0], ['GEAR_Left_Tire', v => 0], ['GEAR_Right_Tire', v => 0]
    ]);
    const usedGroups = new Set();
    state.autoMap = [];
    for (const entry of autoEntries) {
      const [name] = entry;
      if (!state.byName.has(name)) continue;
      const group = state.conflicts.get(name);
      const groupKey = group ? group.slice().sort().join('|') : name;
      if (usedGroups.has(groupKey)) continue;
      usedGroups.add(groupKey);
      state.autoMap.push(entry);
      addClip(state, state.byName.get(name));
    }

    state.modelReady = true;
    if (typeof G.api?.addFrameCallback !== 'function') throw new Error('GeoFS api.addFrameCallback is unavailable.');
    state.frameId = G.api.addFrameCallback(() => {
      if (!state.active) return;
      try { updateAnimations(state, performance.now()); updatePanel(state); }
      catch (error) {
        if (!state.frameErrorLogged) { state.frameErrorLogged = true; console.error(PREFIX + ' frame update failed:', error); }
      }
    });
    buildPanel(state);
    updatePanel(state);

    console.info(PREFIX, 'ready', {
      baseAircraft:BASE_ID,
      modelUrl:'https://huggingface.co/supermanone-boop/osaka/resolve/main/jetjet.glb',
      part:PART_NAME,
      modelPath:'ac.parts["' + PART_NAME + '"]["3dmodel"]._model',
      rotationDegrees:[0,0,270],
      animations:manifest.length,
      activeFlightClips:state.activeAnimations.size,
      addPartsIntercepts:state.addPartsIntercepts,
      physicsChanged:false,
      cameraChanged:false
    });
  }

  start().catch(error => {
    console.error(PREFIX + ' start failed:', error);
    const old = window[KEY];
    if (old) {
      old.statusErrors.push(String(error?.stack || error));
      if (old.panel?.isConnected) {
        const status = old.panel.querySelector('#jj-v7-status');
        if (status) { status.textContent = 'ERROR'; status.style.color = '#ff9a9a'; }
      }
    }
  });
})();
