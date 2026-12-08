/*
 * JetJet GLB -> GeoFS visual aircraft controller
 * Target: GeoFS 3.9 / Cesium 1.96
 *
 * Scope:
 * - Adds a user-selected GLB as a visual part through Aircraft.addParts.
 * - Parses the actual GLB animation/node names at runtime.
 * - Auto-links only the specifically requested physical groups: landing gear,
 *   flaps, spoilers/airbrakes, and throttle. Other clips stay disabled until
 *   the user explicitly maps them in the UI.
 * - Writes flaps/airbrakes into GeoFS native control targets so the sim's own
 *   control/flight model can process them. No made-up aerodynamic coefficients.
 * - Uses native GeoFS camera modes (cockpit/follow/chase); does not manipulate
 *   Cesium viewer.camera or FOV, so normal camera input remains GeoFS-owned.
 * - Intercepts clicks only when a configured JetJet node is picked.
 *
 * IMPORTANT: This controls the visual GLB + the currently selected GeoFS
 * aircraft's native physical controls. A GLB alone does not contain GeoFS
 * aerodynamic/weight/engine physics. If the selected GeoFS aircraft lacks a
 * flap/airbrake system, the UI reports that instead of inventing coefficients.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root && root.document && root.window === root) api.boot(root);
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VERSION = '2.1.0';
  const DEFAULT_MODEL_URL = 'https://huggingface.co/supermanone-boop/osaka/resolve/main/jetjet.glb';
  const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, Number.isFinite(Number(v)) ? Number(v) : lo));
  const num = (v, fallback = 0) => Number.isFinite(Number(v)) ? Number(v) : fallback;
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

  function parseGLB(buffer) {
    if (!(buffer instanceof ArrayBuffer)) throw new TypeError('GLB data must be an ArrayBuffer');
    if (buffer.byteLength < 20) throw new Error('GLB is too short');
    const dv = new DataView(buffer);
    if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('GLB magic is invalid');
    const version = dv.getUint32(4, true);
    const declaredLength = dv.getUint32(8, true);
    if (version !== 2) throw new Error('Only GLB 2.0 is supported');
    if (declaredLength > buffer.byteLength || declaredLength < 20) throw new Error('GLB declared length is invalid');

    let offset = 12;
    let json = null;
    while (offset + 8 <= declaredLength) {
      const length = dv.getUint32(offset, true);
      const type = dv.getUint32(offset + 4, true);
      offset += 8;
      if (length < 0 || offset + length > declaredLength) throw new Error('GLB chunk exceeds file bounds');
      if (type === 0x4e4f534a) {
        const bytes = new Uint8Array(buffer, offset, length);
        const text = new TextDecoder('utf-8').decode(bytes).replace(/[\u0000\u0020]+$/g, '');
        json = JSON.parse(text);
        break;
      }
      offset += length;
    }
    if (!json || !Array.isArray(json.nodes)) {
      throw new Error('GLB JSON does not contain a node array');
    }

    const animations = (Array.isArray(json.animations) ? json.animations : []).map((a, index) => {
      const targets = [];
      let minTime = Infinity;
      let maxTime = -Infinity;
      (a.channels || []).forEach((channel) => {
        const nodeIndex = channel?.target?.node;
        const path = channel?.target?.path || 'unknown';
        const node = Number.isInteger(nodeIndex) ? json.nodes[nodeIndex] : null;
        targets.push({
          nodeIndex: Number.isInteger(nodeIndex) ? nodeIndex : -1,
          nodeName: node?.name || (Number.isInteger(nodeIndex) ? `node_${nodeIndex}` : '(no node)'),
          path
        });
        const sampler = a.samplers?.[channel.sampler];
        const accessor = json.accessors?.[sampler?.input];
        if (Array.isArray(accessor?.min) && Number.isFinite(accessor.min[0])) minTime = Math.min(minTime, accessor.min[0]);
        if (Array.isArray(accessor?.max) && Number.isFinite(accessor.max[0])) maxTime = Math.max(maxTime, accessor.max[0]);
      });
      const duration = Number.isFinite(minTime) && Number.isFinite(maxTime) ? Math.max(0.0001, maxTime - minTime) : 1;
      const name = a.name || `Animation_${index}`;
      return {
        index,
        name,
        duration,
        channels: (a.channels || []).length,
        targets,
        targetKeys: [...new Set(targets.filter(t => t.nodeIndex >= 0).map(t => `${t.nodeIndex}:${t.path}`))]
      };
    });

    const nodes = json.nodes.map((n, index) => ({ index, name: n.name || `node_${index}` }));
    return { version, json, animations, nodes, byteLength: declaredLength };
  }

  function inferBinding(animation) {
    const text = norm([animation?.name, ...(animation?.targets || []).map(t => t.nodeName)].join(' '));
    // Priority order avoids mapping a gear-door/wheel clip to wheel spin.
    if (/(spoiler|speedbrake|airbrake|groundspoiler)/.test(text)) return 'spoilers';
    if (/(flap|slat)/.test(text)) return 'flaps';
    if (/(landinggear|gearleg|geardoor|gearstrut|undercarriage|nosegear|maingear|gear)/.test(text)) return 'gear';
    if (/(wheel|tire|tyre)/.test(text) && !/(spin|rolling|rotate|rotation)/.test(text)) return 'gear';
    if (/(throttle|thrustlever|powerlever)/.test(text)) return 'throttle';
    return 'none';
  }

  function animationProgress(binding, snapshot, manual = 0, invert = false) {
    let p = manual;
    switch (binding) {
      case 'gear': p = snapshot.gear; break;
      case 'flaps': p = snapshot.flaps; break;
      case 'spoilers': p = snapshot.spoilers; break;
      case 'throttle': p = snapshot.throttle; break;
      case 'pitch': p = (snapshot.pitch + 1) * 0.5; break;
      case 'roll': p = (snapshot.roll + 1) * 0.5; break;
      case 'yaw': p = (snapshot.yaw + 1) * 0.5; break;
      case 'trim': p = snapshot.trim; break;
      case 'brakes': p = snapshot.brakes; break;
      case 'parkingBrake': p = snapshot.parkingBrake; break;
      case 'reverse': p = snapshot.reverse; break;
      case 'manual': default: p = manual; break;
    }
    p = clamp(p);
    return invert ? 1 - p : p;
  }

  function writeAirbrakeTarget(controls, value) {
    const v = clamp(value);
    const air = controls?.airbrakes;
    if (!air || typeof air !== 'object') return false;
    air.target = v;
    if ('positionTarget' in air) air.positionTarget = v;
    else air.positionTarget = v;
    return true;
  }

  function writeFlapTarget(controls, value) {
    const flap = controls?.flaps;
    if (!flap || typeof flap !== 'object') return false;
    const max = Math.max(0, num(flap.maxPosition, 0));
    if (!(max > 0)) return false;
    const target = clamp(value) * max;
    flap.target = target;
    if ('positionTarget' in flap) flap.positionTarget = target;
    else flap.positionTarget = target;
    return true;
  }

  function invokeSetter(controls, name) {
    const setter = controls?.setters?.[name];
    if (setter && typeof setter.set === 'function') {
      setter.set();
      return true;
    }
    return false;
  }

  function findCameraIndex(camera, wanted) {
    const key = norm(wanted);
    const modes = Array.isArray(camera?.modes) ? camera.modes : [];
    let i = modes.findIndex(m => norm(m?.name) === key || norm(m?.view) === key || norm(m?.name).includes(key));
    if (i >= 0) return i;
    const def = camera?.definitions?.[wanted];
    if (def && Number.isInteger(def.mode)) return def.mode;
    return -1;
  }

  function clickActionGuess(nodeName) {
    const s = norm(nodeName);
    if (/throttle|thrustlever|powerlever|thrustcontrol/.test(s)) return 'throttle-drag';
    if (/spoiler|speedbrake|airbrake/.test(s)) return 'spoilers-toggle';
    if (/flap/.test(s)) return 'flaps-cycle';
    if (/gear.*(switch|lever|handle|selector)|(switch|lever|handle|selector).*gear/.test(s)) return 'gear-toggle';
    if (/parkingbrake/.test(s)) return 'parking-toggle';
    if (/autopilot|apdisconnect/.test(s)) return 'autopilot-toggle';
    if (/trim.*(up|increase)|elevatortrimup/.test(s)) return 'trim-up';
    if (/trim.*(down|decrease)|elevatortrimdown/.test(s)) return 'trim-down';
    if (/reverse|reverser/.test(s)) return 'reverse-toggle';
    if (/(push|button|switch|knob)/.test(s)) return 'play-node-animation';
    return 'none';
  }

  function pulseProgress(elapsedSeconds, durationSeconds) {
    const duration = Math.max(0.05, Number(durationSeconds) || 0.25);
    return clamp(Number(elapsedSeconds) / duration);
  }

  function createTestApi() {
    return {
      parseGLB,
      inferBinding,
      animationProgress,
      writeAirbrakeTarget,
      writeFlapTarget,
      invokeSetter,
      findCameraIndex,
      clickActionGuess,
      pulseProgress,
      clamp,
      VERSION,
      DEFAULT_MODEL_URL
    };
  }

  const TestAPI = createTestApi();

  function boot(win) {
    if (win.__JETJET_GEOFS_CONTROLLER__?.destroy) {
      try { win.__JETJET_GEOFS_CONTROLLER__.destroy(); } catch (_) {}
    }
    const doc = win.document;
    const state = {
      model: null,
      modelUrl: null,
      modelRootPart: null,
      newParts: null,
      oldParts: null,
      oldDefinitionParts: null,
      oldModels: [],
      hiddenStates: [],
      aircraft: null,
      parentObject: null,
      frameCallbackId: null,
      frameCallback: null,
      canvas: null,
      canvasHandlers: null,
      ui: null,
      metadata: null,
      entries: [],
      nodes: [],
      clickActions: new Map(),
      clickNodes: [],
      throttleDrag: null,
      snapshot: null,
      pulseClock: 0,
      lastFrame: 0,
      gearInvert: false,
      flapInvert: false,
      spoilerInvert: false,
      manualMappings: {},
      manualClickActions: {},
      modelName: '',
      destroyed: false
    };

    function geofs() { return win.geofs; }
    function controls() { return win.controls || geofs()?.controls || {}; }
    function currentAircraft() { return geofs()?.aircraft?.instance || null; }
    function getAnimValue(key, fallback = 0) {
      const g = geofs();
      const apis = [g?.animation, g?.animations, win.geofs?.animation, win.geofs?.animations];
      for (const api of apis) {
        try {
          const v = typeof api?.getValue === 'function' ? Number(api.getValue(key)) : Number(api?.values?.[key]);
          if (Number.isFinite(v)) return v;
        } catch (_) {}
      }
      return fallback;
    }
    function readSnapshot() {
      const c = controls();
      const ac = currentAircraft();
      const flapsMax = Math.max(0, num(c.flaps?.maxPosition, 0));
      const flapsPosition = num(c.flaps?.position, getAnimValue('flapsPosition', 0));
      const flapsTarget = num(c.flaps?.positionTarget, num(c.flaps?.target, flapsPosition));
      const gear = num(c.gear?.position, getAnimValue('gearPosition', 0));
      const spoilers = num(c.airbrakes?.position, getAnimValue('airbrakesPosition', 0));
      const throttle = num(c.throttle, getAnimValue('throttle', 0));
      const trimMin = num(c.elevatorTrimMin, -1);
      const trimMax = num(c.elevatorTrimMax, 1);
      const trim = (num(c.elevatorTrim, 0) - trimMin) / Math.max(0.0001, trimMax - trimMin);
      const engine = ac?.engine || c.engine || {};
      const speed = Math.max(0, num(ac?.trueAirSpeed, getAnimValue('rollingSpeed', 0)));
      return {
        throttle: clamp(throttle),
        pitch: clamp(num(c.pitch, getAnimValue('pitch', 0)), -1, 1),
        roll: clamp(num(c.roll, getAnimValue('roll', 0)), -1, 1),
        yaw: clamp(num(c.yaw, getAnimValue('yaw', 0)), -1, 1),
        trim: clamp(trim),
        gear: clamp(gear),
        gearTarget: clamp(num(c.gear?.positionTarget, num(c.gear?.target, gear))),
        flaps: flapsMax > 0 ? clamp(flapsPosition / flapsMax) : clamp(getAnimValue('flapsPosition', 0)),
        flapsTarget: flapsMax > 0 ? clamp(flapsTarget / flapsMax) : clamp(getAnimValue('flapsTarget', 0)),
        spoilers: clamp(spoilers),
        spoilerTarget: clamp(num(c.airbrakes?.positionTarget, num(c.airbrakes?.target, spoilers))),
        brakes: clamp(num(c.brakes, getAnimValue('brakes', 0))),
        parkingBrake: clamp(getAnimValue('parkingBrake', 0)),
        reverse: clamp(num(c.reverse, getAnimValue('reverse', 0))),
        rpm: Math.max(0, num(engine.rpm, getAnimValue('rpm', 0))),
        engineOn: !!engine.on,
        ground: !!ac?.groundContact || getAnimValue('groundContact', 0) > 0.5,
        speed
      };
    }

    function status(message, error = false) {
      if (!state.ui?.status) return;
      state.ui.status.textContent = message;
      state.ui.status.style.color = error ? '#ff9d9d' : '#a9e8bd';
    }

    function getEntryProgress(entry) {
      const binding = entry.binding;
      const s = state.snapshot || readSnapshot();
      const inverted = binding === 'gear' ? state.gearInvert : binding === 'flaps' ? state.flapInvert : binding === 'spoilers' ? state.spoilerInvert : false;
      return animationProgress(binding, s, entry.value, inverted);
    }

    function entryConflicts(entry, other) {
      if (!entry.targetKeys?.length || !other.targetKeys?.length) return false;
      const set = new Set(entry.targetKeys);
      return other.targetKeys.some(k => set.has(k));
    }

    function ensureAnimation(entry) {
      if (!state.model?.activeAnimations || entry.activeAnimation || entry.binding === 'none') return;
      const blocker = state.entries.find(other => other !== entry && other.activeAnimation && entryConflicts(entry, other));
      if (blocker) {
        entry.conflictBlocked = blocker.name;
        return;
      }
      try {
        const Cesium = win.Cesium || win.C;
        const loop = Cesium?.ModelAnimationLoop?.REPEAT ?? 1;
        entry.activeAnimation = state.model.activeAnimations.add({
          index: entry.index,
          loop,
          // Cesium expects normalized local time (0..1), not seconds.
          // The 1.95 docs' own examples return seconds / duration.
          animationTime: () => clamp(getEntryProgress(entry), 0, 0.999999)
        });
        entry.conflictBlocked = null;
      } catch (err) {
        entry.error = String(err?.message || err);
        console.warn('[JetJet] Could not activate animation', entry.name, err);
      }
    }

    function removeAnimation(entry) {
      if (!entry.activeAnimation || !state.model?.activeAnimations) return;
      try {
        if (typeof state.model.activeAnimations.remove === 'function') state.model.activeAnimations.remove(entry.activeAnimation);
        else if (typeof entry.activeAnimation.stop === 'function') entry.activeAnimation.stop();
      } catch (_) {}
      entry.activeAnimation = null;
      // Retry any previously blocked clips now that a target may be free.
      state.entries.filter(e => e.enabled && !e.activeAnimation && e.conflictBlocked).forEach(ensureAnimation);
    }

    function setAnimationBinding(entry, binding) {
      entry.binding = binding;
      entry.enabled = binding !== 'none';
      if (!entry.enabled) removeAnimation(entry);
      else ensureAnimation(entry);
      renderAnimations();
    }

    function setTargetWithNativeControls(kind, value) {
      const c = controls();
      const v = clamp(value);
      if (kind === 'spoilers') return writeAirbrakeTarget(c, v);
      if (kind === 'flaps') return writeFlapTarget(c, v);
      return false;
    }

    function toggleGear() {
      const c = controls();
      if (invokeSetter(c, 'setGear')) return true;
      const gear = c.gear;
      if (gear && typeof gear === 'object') {
        const target = num(gear.positionTarget, num(gear.target, num(gear.position, 0)));
        gear.target = target > 0.5 ? 0 : 1;
        if ('positionTarget' in gear) gear.positionTarget = gear.target;
        return true;
      }
      return false;
    }

    function stepFlaps(direction) {
      const c = controls();
      const name = direction < 0 ? 'setFlapsUp' : 'setFlapsDown';
      if (invokeSetter(c, name)) return true;
      if (invokeSetter(c, 'cycleFlaps')) return true;
      const f = c.flaps;
      if (f && Number(f.maxPosition) > 0) {
        const current = num(f.positionTarget, num(f.target, num(f.position, 0)));
        const step = num(f.delta, 1);
        const next = clamp((current + (direction < 0 ? -step : step)) / f.maxPosition) * f.maxPosition;
        f.target = next;
        f.positionTarget = next;
        return true;
      }
      return false;
    }

    function toggleSpoilers() {
      const c = controls();
      if (invokeSetter(c, 'setAirbrakes')) return true;
      if (!c.airbrakes) return false;
      const target = num(c.airbrakes.positionTarget, num(c.airbrakes.target, num(c.airbrakes.position, 0)));
      return writeAirbrakeTarget(c, target > 0.5 ? 0 : 1);
    }

    function toggleParkingBrake() { return invokeSetter(controls(), 'toggleParkingBrake'); }
    function toggleAutopilot() {
      const c = controls();
      if (invokeSetter(c, 'toggleAutoPilot')) return true;
      if (typeof c.autopilot?.toggle === 'function') { c.autopilot.toggle(); return true; }
      return false;
    }
    function setThrottle(value) {
      const c = controls();
      if (!Number.isFinite(Number(c.throttle))) return false;
      c.throttle = clamp(value);
      return true;
    }

    function runClickAction(action, nodeName) {
      switch (action) {
        case 'gear-toggle': return toggleGear();
        case 'flaps-cycle': return invokeSetter(controls(), 'cycleFlaps') || (stepFlaps(1));
        case 'flaps-up': return stepFlaps(-1);
        case 'flaps-down': return stepFlaps(1);
        case 'spoilers-toggle': return toggleSpoilers();
        case 'parking-toggle': return toggleParkingBrake();
        case 'autopilot-toggle': return toggleAutopilot();
        case 'trim-up': return invokeSetter(controls(), 'setElevatorTrimUp');
        case 'trim-down': return invokeSetter(controls(), 'setElevatorTrimDown');
        case 'trim-neutral': return invokeSetter(controls(), 'setElevatorTrimNeutral');
        case 'reverse-toggle': return invokeSetter(controls(), 'toggleReverse');
        case 'throttle-cut': return setThrottle(0);
        case 'throttle-full': return setThrottle(1);
        case 'play-node-animation': return playNodeAnimation(nodeName);
        default: return false;
      }
    }

    function playNodeAnimation(nodeName) {
      const affected = state.entries.filter(e => e.targets.some(t => t.nodeName === nodeName));
      if (!affected.length) return false;
      const now = win.performance?.now?.() || Date.now();
      affected.forEach(e => {
        e.binding = 'manual';
        e.enabled = true;
        e.value = 0;
        e.pulse = { startedAt: now, duration: Math.max(0.18, Math.min(2.5, e.duration || 0.35)) };
        ensureAnimation(e);
      });
      renderAnimations();
      return true;
    }

    function selectCamera(name) {
      const camera = geofs()?.camera;
      if (!camera || typeof camera.set !== 'function') { status('GeoFS camera APIが見つかりません。', true); return false; }
      const index = findCameraIndex(camera, name);
      if (index < 0) { status(`カメラモード「${name}」がGeoFS側にありません。`, true); return false; }
      try {
        camera.set(index);
        status(`カメラ: ${camera.modes?.[index]?.name || name}`);
        return true;
      } catch (err) {
        status(`カメラ切替失敗: ${err.message}`, true);
        return false;
      }
    }

    function attachModel(buffer, filename) {
      const g = geofs();
      const ac = currentAircraft();
      if (!g || !ac) throw new Error('GeoFSで機体を読み込んでから実行してください。');
      if (typeof ac.addParts !== 'function') throw new Error('現在のGeoFS環境にAircraft.addPartsがありません。');
      const metadata = parseGLB(buffer);
      detachModel(false);
      state.aircraft = ac;
      state.oldParts = ac.parts;
      state.oldDefinitionParts = ac.definition?.parts;
      state.oldModels = [];
      state.hiddenStates = [];
      Object.values(state.oldParts || {}).forEach(part => {
        const model = part?.['3dmodel']?._model;
        if (model && !state.oldModels.includes(model)) state.oldModels.push(model);
      });
      const oldRoot = state.oldParts?.root || Object.values(state.oldParts || {}).find(p => p?.object3d && !p.parent);
      state.parentObject = oldRoot?.object3d;
      if (!state.parentObject || typeof state.parentObject.addChild !== 'function') {
        throw new Error('現在のGeoFS機体rootを取得できません。機体変更後に再実行してください。');
      }

      const blob = new Blob([buffer], { type: 'model/gltf-binary' });
      state.modelUrl = URL.createObjectURL(blob);
      const rootDef = {
        name: 'root',
        model: state.modelUrl,
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        animations: []
      };

      try {
        ac.addParts([rootDef], '', 1);
        state.newParts = ac.parts;
        state.modelRootPart = state.newParts?.root;
        if (!state.modelRootPart?.object3d) throw new Error('addParts後にroot Object3Dが作られませんでした。');
        state.parentObject.addChild(state.modelRootPart.object3d);
        ac.parts = state.oldParts;
        if (state.oldDefinitionParts !== undefined && ac.definition) ac.definition.parts = state.oldDefinitionParts;
        state.model = state.modelRootPart?.['3dmodel']?._model;
        if (!state.model) throw new Error('addPartsからCesium Modelを取得できませんでした。');

        const ready = state.model.readyPromise;
        if (ready && typeof ready.then === 'function') {
          ready.then(onModelReady).catch(err => status(`GLB内部ロード失敗: ${err.message}`, true));
        } else {
          let attempts = 0;
          const wait = () => {
            if (state.model?.activeAnimations) onModelReady();
            else if (++attempts < 200) win.setTimeout(wait, 50);
            else status('Cesium ModelAnimationCollectionの準備待ちがタイムアウトしました。', true);
          };
          wait();
        }
      } catch (err) {
        try { detachModel(false); } catch (_) {}
        throw err;
      }

      state.metadata = metadata;
      state.modelName = filename || 'jetjet.glb';
      state.entries = metadata.animations.map(a => {
        const inferred = inferBinding(a);
        const binding = state.manualMappings[a.name] || inferred;
        return { ...a, binding, enabled: binding !== 'none', value: 0, activeAnimation: null, conflictBlocked: null, error: null };
      });
      state.nodes = metadata.nodes;
      buildClickNodeList();
      renderAnimations();
      renderCockpitNodes();
      status(`GLB登録: ${filename} / ${metadata.nodes.length} nodes / ${metadata.animations.length} animations`);
      return true;
    }

    function onModelReady() {
      if (!state.model || state.destroyed) return;
      if (!state.model.activeAnimations) { status('モデルにAnimationCollectionがありません。', true); return; }
      state.oldModels.forEach(m => {
        state.hiddenStates.push([m, m.show]);
        m.show = false;
      });
      state.entries.filter(e => e.enabled).forEach(ensureAnimation);
      installCanvasPicking();
      startFrameCallback();
      updatePhysicsSupport();
      status(`JetJet読み込み完了: ${state.metadata?.nodes?.length || 0} nodes / ${state.entries.length} clips / 自動物理連動 ${state.entries.filter(e => ['gear','flaps','spoilers','throttle'].includes(e.binding)).length} clips`);
    }

    function buildClickNodeList() {
      const names = new Set();
      const nodes = state.metadata?.json?.nodes || [];
      const parents = new Array(nodes.length).fill(-1);
      nodes.forEach((node, parent) => (node.children || []).forEach(child => { if (Number.isInteger(child)) parents[child] = parent; }));
      const isCockpitBranch = (index) => {
        let current = index;
        let depth = 0;
        while (current >= 0 && depth++ < 64) {
          if (/(cockpit|interior|flightdeck|dashboard|instrumentpanel)/i.test(nodes[current]?.name || '')) return true;
          current = parents[current];
        }
        return false;
      };
      (state.nodes || []).forEach(n => {
        if (/(cockpit|switch|button|push|knob|lever|throttle|gear|flap|spoiler|brake|autopilot|reverse|light|trim|starter|battery|avionics)/i.test(n.name) || isCockpitBranch(n.index)) names.add(n.name);
      });
      state.entries.forEach(e => e.targets.forEach(t => {
        if (/(cockpit|switch|button|push|knob|lever|throttle|gear|flap|spoiler|brake|autopilot|reverse|light|trim|starter|battery|avionics)/i.test(t.nodeName)) names.add(t.nodeName);
      }));
      state.clickNodes = [...names].slice(0, 500).sort((a,b) => a.localeCompare(b));
      state.clickNodes.forEach(name => {
        if (!state.clickActions.has(name)) state.clickActions.set(name, state.manualClickActions[name] || clickActionGuess(name));
      });
    }

    function updatePhysicsSupport() {
      const c = controls();
      const flapOK = !!(c.flaps && Number(c.flaps.maxPosition) > 0);
      const spoilerOK = !!c.airbrakes;
      const gearOK = !!c.setters?.setGear?.set || !!c.gear;
      const throttleOK = Number.isFinite(Number(c.throttle));
      if (state.ui?.physics) {
        state.ui.physics.textContent = `物理API: ギア ${gearOK ? '対応' : '未対応'} / フラップ ${flapOK ? '対応' : '未対応'} / スポイラー ${spoilerOK ? '対応' : '未対応'} / スロットル ${throttleOK ? '対応' : '未対応'}`;
        state.ui.physics.style.color = flapOK && spoilerOK ? '#a9e8bd' : '#ffd38a';
      }
    }

    function startFrameCallback() {
      const g = geofs();
      if (state.frameCallbackId !== null && state.frameCallbackId !== undefined) return;
      state.lastFrame = win.performance?.now?.() || Date.now();
      const callback = () => {
        if (state.destroyed || !state.model) return;
        if (currentAircraft() !== state.aircraft) {
          status('機体が変更されました。表示モデルは取り外し待ちです。', true);
          detachModel();
          return;
        }
        state.snapshot = readSnapshot();
        const now = win.performance?.now?.() || Date.now();
        state.entries.forEach(e => {
          if (e.pulse) {
            const elapsed = Math.max(0, (now - e.pulse.startedAt) / 1000);
            e.value = pulseProgress(elapsed, e.pulse.duration);
            if (elapsed >= e.pulse.duration) {
              e.value = 0;
              e.pulse = null;
            }
          }
          if (e.binding !== 'none' && e.binding !== 'manual') e.value = animationProgress(e.binding, state.snapshot, e.value,
            e.binding === 'gear' ? state.gearInvert : e.binding === 'flaps' ? state.flapInvert : e.binding === 'spoilers' ? state.spoilerInvert : false);
          if (e.enabled && !e.activeAnimation && !e.conflictBlocked) ensureAnimation(e);
        });
        refreshFlightUI();
      };
      state.frameCallback = callback;
      if (typeof g?.api?.addFrameCallback !== 'function') throw new Error('geofs.api.addFrameCallbackがありません。');
      state.frameCallbackId = g.api.addFrameCallback(callback);
    }

    function installCanvasPicking() {
      const canvas = geofs()?.api?.viewer?.canvas || doc.querySelector('canvas');
      if (!canvas || !state.model) { status('モデルクリック用canvasが見つかりません。', true); return; }
      if (state.canvas && state.canvasHandlers) removeCanvasPicking();
      const pointerDown = (event) => {
        if (!state.model || state.ui?.panel?.contains(event.target)) return;
        const picked = pickModelNode(event);
        if (!picked) return; // Never consume camera input for non-JetJet surfaces.
        const action = state.clickActions.get(picked.name) || 'none';
        if (action === 'none') return;
        if (action === 'throttle-drag') {
          const currentThrottle = num(controls().throttle, 0);
          state.throttleDrag = { pointerId: event.pointerId, startY: event.clientY, startThrottle: currentThrottle };
          consumePointer(event);
          try { canvas.setPointerCapture?.(event.pointerId); } catch (_) {}
          return;
        }
        const ok = runClickAction(action, picked.name);
        if (ok) {
          consumePointer(event);
          status(`Cockpit click: ${picked.name} → ${action}`);
        }
      };
      const pointerMove = (event) => {
        const drag = state.throttleDrag;
        if (!drag || drag.pointerId !== event.pointerId) return;
        const next = clamp(drag.startThrottle + (drag.startY - event.clientY) * 0.004);
        setThrottle(next);
        const slider = state.ui?.throttle;
        if (slider) slider.value = String(Math.round(next * 100));
        consumePointer(event);
      };
      const pointerUp = (event) => {
        if (state.throttleDrag && state.throttleDrag.pointerId === event.pointerId) {
          consumePointer(event);
          state.throttleDrag = null;
        }
      };
      const contextMenu = (event) => {
        if (state.throttleDrag) consumePointer(event);
      };
      state.canvas = canvas;
      state.canvasHandlers = { pointerDown, pointerMove, pointerUp, contextMenu };
      canvas.addEventListener('pointerdown', pointerDown, true);
      canvas.addEventListener('pointermove', pointerMove, true);
      canvas.addEventListener('pointerup', pointerUp, true);
      canvas.addEventListener('pointercancel', pointerUp, true);
      canvas.addEventListener('contextmenu', contextMenu, true);
    }

    function consumePointer(event) {
      event.preventDefault?.();
      event.stopPropagation?.();
      event.stopImmediatePropagation?.();
    }

    function pickModelNode(event) {
      const viewer = geofs()?.api?.viewer;
      const scene = viewer?.scene;
      if (!scene?.pick || !state.model) return null;
      const rect = (viewer.canvas || state.canvas)?.getBoundingClientRect?.();
      if (!rect) return null;
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      let picked = null;
      try {
        const Cesium = win.Cesium || win.C;
        picked = scene.pick(new Cesium.Cartesian2(x, y));
      } catch (_) {}
      if (!picked) return null;
      const primitive = picked.primitive || picked.id?.primitive || picked.id;
      if (primitive !== state.model && primitive !== state.modelRootPart?.['3dmodel']?._model) return null;
      const node = picked.node || picked.primitive?.node;
      if (!node) return null;
      return { name: node.name || '', node };
    }

    function removeCanvasPicking() {
      if (!state.canvas || !state.canvasHandlers) return;
      const h = state.canvasHandlers;
      state.canvas.removeEventListener('pointerdown', h.pointerDown, true);
      state.canvas.removeEventListener('pointermove', h.pointerMove, true);
      state.canvas.removeEventListener('pointerup', h.pointerUp, true);
      state.canvas.removeEventListener('pointercancel', h.pointerUp, true);
      state.canvas.removeEventListener('contextmenu', h.contextMenu, true);
      state.canvas = null;
      state.canvasHandlers = null;
      state.throttleDrag = null;
    }

    function detachModel(updateStatus = true) {
      const g = geofs();
      if (state.frameCallbackId !== null && state.frameCallbackId !== undefined) {
        try { g?.api?.removeFrameCallback?.(state.frameCallbackId); } catch (_) {}
      }
      state.frameCallbackId = null;
      state.frameCallback = null;
      removeCanvasPicking();
      try { if (state.modelRootPart?.object3d && state.parentObject?.removeChild) state.parentObject.removeChild(state.modelRootPart.object3d); } catch (_) {}
      try {
        if (state.aircraft && state.oldParts) state.aircraft.parts = state.oldParts;
        if (state.aircraft?.definition && state.oldDefinitionParts !== undefined) state.aircraft.definition.parts = state.oldDefinitionParts;
      } catch (_) {}
      state.hiddenStates.forEach(([m, show]) => { try { m.show = show; } catch (_) {} });
      try { if (state.model?.destroy && !state.model.isDestroyed?.()) state.model.destroy(); } catch (_) {}
      if (state.modelUrl) { try { URL.revokeObjectURL(state.modelUrl); } catch (_) {} }
      state.model = null;
      state.modelUrl = null;
      state.modelRootPart = null;
      state.newParts = null;
      state.oldParts = null;
      state.oldDefinitionParts = null;
      state.hiddenStates = [];
      state.oldModels = [];
      state.aircraft = null;
      state.parentObject = null;
      state.entries.forEach(e => { e.activeAnimation = null; e.conflictBlocked = null; e.pulse = null; });
      if (updateStatus) status('JetJetモデルを取り外しました。');
    }

    function refreshFlightUI() {
      if (!state.ui) return;
      const s = state.snapshot || readSnapshot();
      const values = {
        throttle: `${Math.round(s.throttle * 100)}%`, pitch: s.pitch.toFixed(2), roll: s.roll.toFixed(2), yaw: s.yaw.toFixed(2),
        gear: `${Math.round(s.gear * 100)}%`, flaps: `${Math.round(s.flaps * 100)}%`, spoilers: `${Math.round(s.spoilers * 100)}%`,
        rpm: `${Math.round(s.rpm)}`
      };
      Object.entries(values).forEach(([key, value]) => {
        const el = state.ui.values?.[key];
        if (el) el.textContent = value;
      });
      if (state.ui.throttle && doc.activeElement !== state.ui.throttle) state.ui.throttle.value = String(Math.round(s.throttle * 100));
      if (state.ui.spoiler && doc.activeElement !== state.ui.spoiler) state.ui.spoiler.value = String(Math.round(s.spoilers * 100));
      if (state.ui.flapsReadout) state.ui.flapsReadout.textContent = `${Math.round(s.flaps * 100)}% / ${Math.round(s.flapsTarget * 100)}% target`;
    }

    function renderAnimations() {
      const container = state.ui?.animationList;
      if (!container) return;
      container.textContent = '';
      const frag = doc.createDocumentFragment();
      state.entries.forEach(entry => {
        const row = doc.createElement('div');
        row.className = 'jj-row';
        const heading = doc.createElement('div'); heading.className = 'jj-rowhead';
        const name = doc.createElement('strong'); name.textContent = `${String(entry.index + 1).padStart(3, '0')} · ${entry.name}`;
        const meta = doc.createElement('small'); meta.textContent = `${entry.channels} channels · ${entry.duration.toFixed(3)} s · ${entry.targets.slice(0, 4).map(t => t.nodeName).join(', ')}${entry.targets.length > 4 ? ' …' : ''}`;
        heading.append(name, meta); row.append(heading);
        const select = doc.createElement('select'); select.className = 'jj-binding';
        const options = [
          ['none', '未指定（停止）'], ['manual', '手動スライダー'], ['gear', '脚 UP/DOWN'], ['flaps', 'フラップ（物理連動）'],
          ['spoilers', 'スポイラー（物理連動）'], ['throttle', 'スロットル'], ['pitch', 'ピッチ'], ['roll', 'ロール'],
          ['yaw', 'ラダー'], ['trim', 'トリム'], ['brakes', 'ブレーキ'], ['parkingBrake', '駐機ブレーキ'], ['reverse', 'リバース']
        ];
        options.forEach(([value, label]) => { const opt = doc.createElement('option'); opt.value = value; opt.textContent = label; select.append(opt); });
        select.value = entry.binding;
        select.onchange = () => {
          state.manualMappings[entry.name] = select.value;
          try { win.localStorage.setItem('jetjet-geofs-mappings', JSON.stringify(state.manualMappings)); } catch (_) {}
          setAnimationBinding(entry, select.value);
        };
        row.append(select);
        const slider = doc.createElement('input'); slider.type = 'range'; slider.min = '0'; slider.max = '100'; slider.step = '1'; slider.value = String(Math.round(entry.value * 100)); slider.disabled = entry.binding !== 'manual';
        slider.oninput = () => { entry.value = Number(slider.value) / 100; };
        row.append(slider);
        if (entry.conflictBlocked) { const warning = doc.createElement('small'); warning.className = 'jj-warn'; warning.textContent = `競合: ${entry.conflictBlocked} と同じノードを操作するため待機中`; row.append(warning); }
        if (entry.error) { const error = doc.createElement('small'); error.className = 'jj-warn'; error.textContent = entry.error; row.append(error); }
        frag.append(row);
      });
      container.append(frag);
      if (state.ui.animationCount) state.ui.animationCount.textContent = `${state.entries.length} animations / enabled ${state.entries.filter(e => e.enabled).length}`;
    }

    function renderCockpitNodes() {
      const container = state.ui?.cockpitList;
      if (!container) return;
      container.textContent = '';
      const frag = doc.createDocumentFragment();
      state.clickNodes.forEach(nodeName => {
        const row = doc.createElement('div'); row.className = 'jj-clickrow';
        const label = doc.createElement('span'); label.textContent = nodeName;
        const select = doc.createElement('select');
        const actions = [
          ['none', '何もしない'], ['gear-toggle', '脚 UP/DOWN'], ['flaps-cycle', 'フラップ段階切替'], ['flaps-up', 'フラップUP'],
          ['flaps-down', 'フラップDOWN'], ['spoilers-toggle', 'スポイラー切替'], ['parking-toggle', '駐機ブレーキ'],
          ['autopilot-toggle', 'オートパイロット'], ['trim-up', 'エレベータートリムUP'], ['trim-down', 'エレベータートリムDOWN'],
          ['trim-neutral', 'トリム中立'], ['reverse-toggle', 'リバース切替'], ['throttle-drag', 'スロットルをドラッグ'], ['throttle-cut', 'スロットル0%'],
          ['throttle-full', 'スロットル100%'], ['play-node-animation', '対応アニメーションを押す']
        ];
        actions.forEach(([value, text]) => { const opt = doc.createElement('option'); opt.value = value; opt.textContent = text; select.append(opt); });
        select.value = state.clickActions.get(nodeName) || 'none';
        select.onchange = () => {
          state.clickActions.set(nodeName, select.value);
          state.manualClickActions[nodeName] = select.value;
          try { win.localStorage.setItem('jetjet-geofs-click-actions', JSON.stringify(state.manualClickActions)); } catch (_) {}
        };
        row.append(label, select); frag.append(row);
      });
      container.append(frag);
      if (state.ui.cockpitCount) state.ui.cockpitCount.textContent = `${state.clickNodes.length} clickable nodes detected`;
    }

    function renderUI() {
      doc.getElementById('jetjet-geofs-style')?.remove();
      doc.getElementById('jetjet-geofs-panel')?.remove();
      const style = doc.createElement('style');
      style.id = 'jetjet-geofs-style';
      style.textContent = `
        #jetjet-geofs-panel{position:fixed;z-index:999998;top:58px;right:8px;width:min(440px,calc(100vw - 16px));max-height:calc(100vh - 70px);display:flex;flex-direction:column;background:rgba(11,18,28,.97);color:#edf4fc;border:1px solid #4d627a;border-radius:11px;box-shadow:0 8px 24px #000b;font:12px/1.4 Arial,sans-serif;overflow:hidden}
        #jetjet-geofs-panel *{box-sizing:border-box}#jetjet-geofs-panel .jj-head{display:flex;justify-content:space-between;align-items:center;background:#1b2d42;padding:10px 12px;font-size:14px;font-weight:700}
        #jetjet-geofs-panel button,#jetjet-geofs-panel select,#jetjet-geofs-panel input{font:inherit}#jetjet-geofs-panel button{border:1px solid #607993;background:#28415d;color:#fff;border-radius:6px;padding:6px 9px;cursor:pointer}#jetjet-geofs-panel button:active{background:#3e6287}
        #jetjet-geofs-panel .jj-status{padding:7px 10px;font-size:11px;color:#a9e8bd;border-bottom:1px solid #31465a;overflow-wrap:anywhere}#jetjet-geofs-panel .jj-tools{display:flex;gap:5px;padding:7px;flex-wrap:wrap;border-bottom:1px solid #31465a}
        #jetjet-geofs-panel .jj-url{width:100%;min-width:0;background:#0d1621;border:1px solid #50657b;border-radius:6px;color:#fff;padding:6px}#jetjet-geofs-panel .jj-tabs{display:flex;gap:4px;padding:7px;border-bottom:1px solid #31465a}#jetjet-geofs-panel .jj-tabs button{flex:1;padding:6px 3px}
        #jetjet-geofs-panel .jj-body{padding:8px;overflow:auto;overscroll-behavior:contain}#jetjet-geofs-panel .jj-hidden{display:none!important}#jetjet-geofs-panel .jj-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
        #jetjet-geofs-panel .jj-card{border:1px solid #3b5066;background:#162638;border-radius:7px;padding:7px;min-width:0}#jetjet-geofs-panel .jj-card strong{display:block;color:#b7cce1;font-size:11px}#jetjet-geofs-panel .jj-value{font-size:16px;font-weight:700;font-variant-numeric:tabular-nums}
        #jetjet-geofs-panel .jj-row{border:1px solid #374d63;background:#162536;border-radius:7px;padding:7px;margin:0 0 6px}#jetjet-geofs-panel .jj-rowhead{display:flex;flex-direction:column;gap:2px;margin-bottom:5px}#jetjet-geofs-panel .jj-rowhead small{font-size:10px;color:#a7bbcf;overflow-wrap:anywhere}#jetjet-geofs-panel .jj-row select,#jetjet-geofs-panel .jj-clickrow select{width:100%;background:#101c29;color:#fff;border:1px solid #536b83;border-radius:5px;padding:5px;margin:3px 0}
        #jetjet-geofs-panel input[type=range]{width:100%;accent-color:#57a6ee}#jetjet-geofs-panel .jj-clickrow{display:grid;grid-template-columns:minmax(0,1fr) minmax(145px,1.1fr);gap:6px;align-items:center;border-bottom:1px solid #2f4358;padding:4px 0}#jetjet-geofs-panel .jj-clickrow span{overflow-wrap:anywhere;font-size:11px}
        #jetjet-geofs-panel .jj-actions{display:flex;gap:5px;flex-wrap:wrap;margin:6px 0}#jetjet-geofs-panel .jj-note{font-size:10px;color:#a5b8ca;margin:7px 1px}#jetjet-geofs-panel .jj-warn{display:block;color:#ffcb80;font-size:10px}#jetjet-geofs-panel .jj-physics{font-size:10px;margin:7px 0;color:#a9e8bd}
        @media(max-width:520px){#jetjet-geofs-panel{top:42px;right:4px;width:calc(100vw - 8px);max-height:calc(100vh - 48px)}}
      `;
      doc.head.append(style);
      const panel = doc.createElement('section'); panel.id = 'jetjet-geofs-panel';
      panel.innerHTML = `
        <div class="jj-head"><span>JetJet · GeoFS Controller v${VERSION}</span><button id="jj-hide">×</button></div>
        <div class="jj-tools"><input id="jj-file" type="file" accept=".glb,model/gltf-binary" hidden><button id="jj-pick">GLBファイル</button><button id="jj-load-url">URLから読み込み</button><button id="jj-detach">取り外す</button></div>
        <div style="padding:0 8px 7px"><input id="jj-url" class="jj-url" value="${DEFAULT_MODEL_URL}" aria-label="GLB URL"></div>
        <div class="jj-status" id="jj-status">GeoFSの機体読み込み待ちです。model URLはHFのjetjet.glbを初期値にしています。</div>
        <div class="jj-tabs"><button data-tab="flight">飛行・物理</button><button data-tab="animations">アニメーション</button><button data-tab="cockpit">コックピット</button><button data-tab="camera">カメラ</button></div>
        <div class="jj-body" id="jj-flight">
          <div class="jj-grid">
            <div class="jj-card"><strong>Throttle</strong><span class="jj-value" id="jj-v-throttle">--</span><input id="jj-throttle" type="range" min="0" max="100" value="0"></div>
            <div class="jj-card"><strong>Gear</strong><span class="jj-value" id="jj-v-gear">--</span><button id="jj-gear">GEAR UP / DOWN</button></div>
            <div class="jj-card"><strong>Flaps</strong><span class="jj-value" id="jj-v-flaps">--</span><div class="jj-actions"><button id="jj-flap-up">UP</button><button id="jj-flap-down">DOWN</button><button id="jj-flap-cycle">CYCLE</button></div><small id="jj-flaps-readout"></small></div>
            <div class="jj-card"><strong>Spoilers / Airbrakes</strong><span class="jj-value" id="jj-v-spoilers">--</span><input id="jj-spoilers" type="range" min="0" max="100" value="0"><button id="jj-spoiler-toggle">TOGGLE</button></div>
            <div class="jj-card"><strong>Pitch / Roll</strong><span class="jj-value" id="jj-v-pitch">--</span> / <span class="jj-value" id="jj-v-roll">--</span></div>
            <div class="jj-card"><strong>Yaw / Rudder</strong><span class="jj-value" id="jj-v-yaw">--</span></div>
            <div class="jj-card"><strong>Engine RPM</strong><span class="jj-value" id="jj-v-rpm">--</span></div>
          </div>
          <div class="jj-actions"><button id="jj-parking">駐機ブレーキ切替</button><button id="jj-autopilot">AP切替</button></div>
          <div class="jj-physics" id="jj-physics">物理API: GeoFS接続待ち</div>
          <div class="jj-note">スポイラーはGeoFSのsetAirbrakes / airbrakes.target、フラップはsetFlapsUp/Down / flaps.targetへ接続します。実際の揚力・抗力変化は選択中のGeoFS機体に定義された空力部品が担当します。このGLBをaddPartsで重ねるだけではJetJet専用の空力係数は生成されません。</div>
        </div>
        <div class="jj-body jj-hidden" id="jj-animations"><div class="jj-note">Gear / Flaps / Spoilers / Throttleは名前から候補を推測して自動連動します。それ以外のアニメーションは「未指定」で停止し、操作を割り当てたものだけ動きます。</div><div id="jj-animation-count" class="jj-note"></div><div id="jj-animation-list"></div></div>
        <div class="jj-body jj-hidden" id="jj-cockpit"><div class="jj-note">モデル上をクリックすると、ここで割り当てたボタンだけ反応します。割り当てのない面はクリックを奪わないため、カメラのドラッグ操作はそのままです。スロットルノードはドラッグで操作できます。</div><div id="jj-cockpit-count" class="jj-note"></div><div id="jj-cockpit-list"></div></div>
        <div class="jj-body jj-hidden" id="jj-camera"><div class="jj-actions"><button data-camera="cockpit">COCKPIT</button><button data-camera="follow">FOLLOW CAM</button><button data-camera="chase">CHASE CAM</button></div><div class="jj-note">GeoFS標準カメラモードを選択します。Cesium viewer.camera / FOV / canvas input は直接変更しません。コックピット視点の位置はGeoFS側の選択機体のcockpit定義に依存します。</div></div>
      `;
      doc.body.append(panel);
      state.ui = {
        panel,
        status: panel.querySelector('#jj-status'),
        physics: panel.querySelector('#jj-physics'),
        throttle: panel.querySelector('#jj-throttle'),
        spoiler: panel.querySelector('#jj-spoilers'),
        flapsReadout: panel.querySelector('#jj-flaps-readout'),
        animationList: panel.querySelector('#jj-animation-list'),
        animationCount: panel.querySelector('#jj-animation-count'),
        cockpitList: panel.querySelector('#jj-cockpit-list'),
        cockpitCount: panel.querySelector('#jj-cockpit-count'),
        values: {
          throttle: panel.querySelector('#jj-v-throttle'), pitch: panel.querySelector('#jj-v-pitch'), roll: panel.querySelector('#jj-v-roll'), yaw: panel.querySelector('#jj-v-yaw'),
          gear: panel.querySelector('#jj-v-gear'), flaps: panel.querySelector('#jj-v-flaps'), spoilers: panel.querySelector('#jj-v-spoilers'), rpm: panel.querySelector('#jj-v-rpm')
        }
      };

      panel.querySelector('#jj-hide').onclick = () => panel.classList.add('jj-hidden');
      panel.querySelector('#jj-pick').onclick = () => panel.querySelector('#jj-file').click();
      panel.querySelector('#jj-file').onchange = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try { const data = await file.arrayBuffer(); attachModel(data, file.name); }
        catch (err) { console.error(err); status(`GLB読み込み失敗: ${err.message}`, true); }
      };
      panel.querySelector('#jj-load-url').onclick = async () => {
        const url = panel.querySelector('#jj-url').value.trim();
        if (!/^https:\/\//i.test(url)) { status('HTTPSのGLB URLを入力してください。', true); return; }
        status('GLB URLから取得中…');
        try {
          const response = await win.fetch(url, { mode: 'cors', cache: 'no-store' });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const data = await response.arrayBuffer();
          attachModel(data, url.split('/').pop().split('?')[0] || 'jetjet.glb');
        } catch (err) {
          status(`URL取得失敗: ${err.message}。Hugging FaceのCORS/URL制限の可能性があります。GLBファイルを端末へ保存して「GLBファイル」から選択してください。`, true);
        }
      };
      panel.querySelector('#jj-detach').onclick = () => detachModel();
      panel.querySelector('#jj-throttle').oninput = e => setThrottle(Number(e.target.value) / 100);
      panel.querySelector('#jj-spoilers').oninput = e => {
        const ok = setTargetWithNativeControls('spoilers', Number(e.target.value) / 100);
        if (!ok) status('このGeoFS機体にはairbrakesの物理controlがありません。', true);
      };
      panel.querySelector('#jj-gear').onclick = () => { if (!toggleGear()) status('Gear setter/controlがありません。', true); };
      panel.querySelector('#jj-flap-up').onclick = () => { if (!stepFlaps(-1)) status('このGeoFS機体にはflapsの物理controlがありません。', true); };
      panel.querySelector('#jj-flap-down').onclick = () => { if (!stepFlaps(1)) status('このGeoFS機体にはflapsの物理controlがありません。', true); };
      panel.querySelector('#jj-flap-cycle').onclick = () => { if (!invokeSetter(controls(), 'cycleFlaps') && !stepFlaps(1)) status('Flap controlがありません。', true); };
      panel.querySelector('#jj-spoiler-toggle').onclick = () => { if (!toggleSpoilers()) status('Airbrake controlがありません。', true); };
      panel.querySelector('#jj-parking').onclick = () => { if (!toggleParkingBrake()) status('Parking brake setterがありません。', true); };
      panel.querySelector('#jj-autopilot').onclick = () => { if (!toggleAutopilot()) status('Autopilot setterがありません。', true); };
      panel.querySelectorAll('[data-camera]').forEach(btn => btn.onclick = () => selectCamera(btn.dataset.camera));
      panel.querySelectorAll('[data-tab]').forEach(btn => btn.onclick = () => {
        ['flight','animations','cockpit','camera'].forEach(tab => panel.querySelector(`#jj-${tab}`).classList.toggle('jj-hidden', tab !== btn.dataset.tab));
      });

      try {
        const saved = JSON.parse(win.localStorage.getItem('jetjet-geofs-mappings') || '{}');
        if (saved && typeof saved === 'object') state.manualMappings = saved;
      } catch (_) {}
      try {
        const saved = JSON.parse(win.localStorage.getItem('jetjet-geofs-click-actions') || '{}');
        if (saved && typeof saved === 'object') state.manualClickActions = saved;
      } catch (_) {}
      refreshFlightUI();
    }

    function destroy() {
      state.destroyed = true;
      detachModel(false);
      state.ui?.panel?.remove();
      doc.getElementById('jetjet-geofs-style')?.remove();
      const reopen = doc.getElementById('jetjet-geofs-reopen');
      reopen?.remove();
    }

    renderUI();
    status(`起動しました。既定URL: ${DEFAULT_MODEL_URL} / GeoFS機体を読み込んでからGLBをロードしてください。`);
    win.__JETJET_GEOFS_CONTROLLER__ = {
      version: VERSION,
      destroy,
      detach: detachModel,
      loadBuffer: attachModel,
      getStatus: () => ({ modelLoaded: !!state.model, animations: state.entries.length, enabled: state.entries.filter(e => e.enabled).length, clickableNodes: state.clickNodes.length, model: state.modelName }),
      state
    };
    // Small reopen handle is kept outside the collapsible panel.
    const reopen = doc.createElement('button');
    reopen.id = 'jetjet-geofs-reopen';
    reopen.textContent = 'JetJet';
    reopen.style.cssText = 'position:fixed;z-index:999997;right:8px;top:25px;background:#203d5b;color:#fff;border:1px solid #6886a4;border-radius:6px;padding:5px 9px;font:12px Arial;';
    reopen.onclick = () => state.ui?.panel?.classList.remove('jj-hidden');
    doc.body.append(reopen);
    console.log(`[JetJet GeoFS] Controller ${VERSION} ready`);
  }

  return { ...TestAPI, boot };
});
