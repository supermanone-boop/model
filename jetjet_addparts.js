(() => {
  'use strict';

  const VERSION = '6.4.0';
  const KEY = '__JETJET_ADDPARTS_V64__';
  const BASE_ID = '5073';
  const CONFIG_URL = 'https://raw.githubusercontent.com/supermanone-boop/model/main/jetjet_addparts.json';
  const MODEL_BASE = 'https://huggingface.co/supermanone-boop/osaka/resolve/main/';
  const MODEL_FILE = 'jetjet.glb';
  const MODEL_URL = MODEL_BASE + MODEL_FILE;
  const WAIT_FOR_BASE_MS = 30000;
  const POLL_MS = 250;
  const log = (...args) => console.info(`[JetJet addParts v${VERSION}]`, ...args);
  const fail = error => {
    const message = error?.message || String(error);
    if (window[KEY]) {
      window[KEY].loading = false;
      window[KEY].error = message;
      window[KEY].statusText = 'failed';
      window[KEY].promise = null;
    }
    console.error(`[JetJet addParts v${VERSION}] ${message}`, error?.stack || error);
  };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  const asId = value => value == null || value === '' ? null : String(value);

  function aircraftInfo(ac) {
    if (!ac) return null;
    const instanceId = asId(ac.id);
    const recordId = asId(ac.aircraftRecord?.id);
    const definitionId = asId(ac.definition?.aircraftId ?? ac.definition?.id);
    const candidates = [
      ['instance.id', instanceId],
      ['aircraftRecord.id', recordId],
      ['definition.id', definitionId]
    ].filter(([, value]) => value !== null);
    const match = candidates.find(([, value]) => value === BASE_ID) || null;
    return {
      instanceId,
      recordId,
      definitionId,
      recordName: ac.aircraftRecord?.name ?? ac.definition?.name ?? null,
      fullPath: ac.fullPath ?? ac.aircraftRecord?.fullPath ?? null,
      matchedBy: match?.[0] ?? null,
      matchedId: match?.[1] ?? null,
      candidates
    };
  }

  async function waitForBase(timeoutMs = WAIT_FOR_BASE_MS) {
    const started = Date.now();
    let lastLog = 0;
    let lastInfo = null;
    while (Date.now() - started < timeoutMs) {
      const G = window.geofs;
      const ac = G?.aircraft?.instance;
      if (ac) {
        const info = aircraftInfo(ac);
        lastInfo = info;
        const baseMatch = info?.matchedId === BASE_ID;
        const ready = typeof ac.addParts === 'function' &&
          !!ac.definition &&
          !!G?.api &&
          Array.isArray(ac.models) &&
          Array.isArray(ac.definition.parts) &&
          !!ac.parts?.root?.object3d &&
          typeof ac.parts.root.object3d.addChild === 'function';
        if (baseMatch && ready) return { G, ac, info };
        if (Date.now() - lastLog > 5000) {
          if (baseMatch) log('Aircraft 5073 found; waiting for aircraft internals to finish initializing.');
          else log('Waiting for base aircraft 5073. Current aircraft identity:', info);
          lastLog = Date.now();
        }
      }
      await wait(POLL_MS);
    }
    const detail = lastInfo
      ? `Current instance.id=${lastInfo.instanceId ?? 'n/a'}, aircraftRecord.id=${lastInfo.recordId ?? 'n/a'}, definition.id=${lastInfo.definitionId ?? 'n/a'}, name=${lastInfo.recordName ?? 'n/a'}.`
      : 'GeoFS aircraft instance is unavailable.';
    throw new Error(`Base aircraft ${BASE_ID} was not ready within ${Math.round(timeoutMs / 1000)} seconds. ${detail} Select aircraft 5073, then run again. No aircraft parts were changed.`);
  }

  const ALLOWED_ANIMATION_TYPES = new Set([
    'hide', 'show', 'rotate', 'scale', 'translate', 'sound', 'property',
    'justhide', 'justshow', 'translateX', 'translateY', 'scaleX', 'scaleY',
    'moveX', 'moveY', 'throttle', 'pitch', 'strobe'
  ]);
  const ALLOWED_ANIMATION_VALUES = new Set([
    '', 'trim', 'view', 'hours', 'minutes', 'throttle', 'pitch', 'strobe', 'strobe2', 'strobe3',
    'enginesOn', 'prop', 'thrust', 'rpm', 'roll', 'yaw', 'brakes', 'gearPosition', 'gearTarget',
    'flapsValue', 'flapsPosition', 'flapsTarget', 'airbrakesPosition', 'airbrakesTarget',
    'groundContact', 'rollingSpeed', 'maxAngularVRatio', 'kias', 'tas', 'mach', 'altitude',
    'tenFeet', 'hundredFeet', 'thousandFeet', 'climbrate', 'heading', 'heading360', 'atilt',
    'aroll', 'relativeWind', 'windSpeed', 'random', 'parkingBrake', 'stalls', 'aoa',
    'altThousands', 'climbrateABS', 'climbrateLog', 'night', 'optionalAnimatedPartPosition',
    'cameraMode', 'invGearPosition', 'altTensShift', 'altTens', 'altTenThousands', 'machUnits',
    'machTens', 'machTenth', 'machHundredth', 'arrestingHookTension', 'accX', 'accY', 'accZ',
    'rawPitch', 'rawpitch', 'rawYaw', 'envelopeTemp', 'function()', 'ktas', 'gearTraget', 'turnrate'
  ]);

  function validateConfig(config) {
    if (!config || typeof config !== 'object') throw new Error('Configuration is not a JSON object.');
    if (String(config.baseAircraftId) !== BASE_ID) throw new Error(`Configuration baseAircraftId must be ${BASE_ID}.`);
    if (config.modelRepository !== MODEL_BASE) throw new Error(`Configuration modelRepository must be ${MODEL_BASE}`);
    if (config.modelFile !== MODEL_FILE) throw new Error(`Configuration modelFile must be ${MODEL_FILE}.`);
    if (!Array.isArray(config.modelRotation) || config.modelRotation.length !== 3 ||
        config.modelRotation.some(v => !Number.isFinite(v)) ||
        config.modelRotation[0] !== 0 || config.modelRotation[1] !== 0 || config.modelRotation[2] !== 270) {
      throw new Error('Configuration modelRotation must be exactly [0, 0, 270].');
    }
    if (!Number.isFinite(Number(config.scale)) || Number(config.scale) <= 0) throw new Error('Configuration scale must be a positive finite number.');
    if (!Array.isArray(config.parts) || config.parts.length < 3) throw new Error('Configuration has too few part definitions.');

    const names = new Set();
    const nodeNames = new Set();
    const knownValues = new Set(ALLOWED_ANIMATION_VALUES);
    let modelParts = 0;
    for (const part of config.parts) {
      if (!part || typeof part !== 'object' || typeof part.name !== 'string' || !part.name.trim()) {
        throw new Error('A part definition has a missing or invalid name.');
      }
      if (names.has(part.name)) throw new Error(`Duplicate part name in JSON: ${part.name}.`);
      names.add(part.name);
      if (part.type !== 'frame') throw new Error(`Unexpected part type for ${part.name}: ${part.type}.`);
      if (part.node != null) {
        if (typeof part.node !== 'string' || !part.node.trim()) throw new Error(`Invalid GLB node name in ${part.name}.`);
        if (nodeNames.has(part.node)) throw new Error(`GLB node is mapped more than once: ${part.node}.`);
        nodeNames.add(part.node);
      }
      if (part.model != null) {
        modelParts++;
        if (part.model !== MODEL_FILE) throw new Error(`Unexpected model filename in ${part.name}.`);
      }
      for (const key of ['position', 'rotation', 'scale']) {
        if (part[key] != null && (!Array.isArray(part[key]) || part[key].length !== 3 || part[key].some(v => !Number.isFinite(v)))) {
          throw new Error(`Invalid ${key} vector in ${part.name}.`);
        }
      }
      if (part.animations != null && !Array.isArray(part.animations)) throw new Error(`Invalid animations array in ${part.name}.`);
      for (const animation of part.animations || []) {
        if (!ALLOWED_ANIMATION_TYPES.has(animation.type)) throw new Error(`Unsupported animation type ${animation.type} in ${part.name}.`);
        if (typeof animation.value !== 'string' || !knownValues.has(animation.value)) throw new Error(`Unsupported GeoFS animation value ${animation.value} in ${part.name}.`);
        if (!Number.isFinite(Number(animation.ratio ?? 1))) throw new Error(`Invalid animation ratio in ${part.name}.`);
        if (animation.offset != null && !Number.isFinite(Number(animation.offset))) throw new Error(`Invalid native animation offset in ${part.name}.`);
        if (Object.prototype.hasOwnProperty.call(animation, 'preoffset')) throw new Error(`Unsupported GeoFS animation field preoffset in ${part.name}; use offset.`);
        if (animation.type === 'rotate' && !['X', 'Y', 'Z'].includes(animation.axis)) throw new Error(`Invalid rotation axis in ${part.name}.`);
        if (animation.type === 'translate' && !(['X', 'Y', 'Z'].includes(animation.axis) || (Array.isArray(animation.axis) && animation.axis.length === 3 && animation.axis.every(Number.isFinite)))) {
          throw new Error(`Invalid translation axis in ${part.name}.`);
        }
      }
    }
    if (modelParts !== 1) throw new Error(`Expected exactly one GLB model part; found ${modelParts}.`);
    for (const part of config.parts) {
      const parent = part.parent || 'root';
      if (parent !== 'root' && !names.has(parent)) throw new Error(`Missing parent ${parent} for ${part.name}.`);
    }
    const root = config.parts.find(part => part.name === 'JetJet_ModelRoot');
    const mount = config.parts.find(part => part.name === 'JetJet_MountRoot');
    if (!root || root.model !== MODEL_FILE || root.parent !== 'JetJet_MountRoot' ||
        JSON.stringify(root.rotation) !== JSON.stringify(config.modelRotation)) {
      throw new Error('GLB model root or its 270-degree rotation is invalid.');
    }
    if (!mount || mount.parent !== 'root') throw new Error('JetJet mount root is invalid.');
    return config;
  }

  async function fetchConfig() {
    const response = await fetch(CONFIG_URL, { cache: 'no-store', credentials: 'omit' });
    if (!response.ok) throw new Error(`Configuration HTTP ${response.status}: ${CONFIG_URL}`);
    return validateConfig(await response.json());
  }

  function prepareNamespacedParts(sourceParts, oldParts, oldDefinitionParts) {
    const existingNames = new Set([
      ...Object.keys(oldParts),
      ...oldDefinitionParts.map(part => String(part?.name || ''))
    ]);
    const rawNames = new Set(sourceParts.map(part => part.name));
    const legacy = [...rawNames].filter(name => existingNames.has(name));
    if (legacy.length) {
      throw new Error(`Old unprefixed JetJet parts remain (${legacy.slice(0, 5).join(', ')}). Reload aircraft 5073 before retrying; no new parts were added.`);
    }
    const previousNamespace = [...existingNames].filter(name => /^JJ\d+_5073_(?:JetJet_|JetJetNode_)/.test(name));
    if (previousNamespace.length) {
      throw new Error(`A previous JetJet build is already present (${previousNamespace.slice(0, 4).join(', ')}). Reload aircraft 5073 once before installing v${VERSION}; no duplicate model was added.`);
    }

    let namespace = `JJ64_${BASE_ID}_`;
    let suffix = 1;
    while (sourceParts.some(part => existingNames.has(namespace + part.name))) {
      namespace = `JJ63_${BASE_ID}_${suffix++}_`;
    }
    const nameMap = new Map(sourceParts.map(part => [part.name, namespace + part.name]));
    const parts = sourceParts.map(source => {
      const part = JSON.parse(JSON.stringify(source));
      part.name = nameMap.get(source.name);
      const parent = source.parent || 'root';
      part.parent = parent === 'root' ? 'root' : nameMap.get(parent);
      if (parent !== 'root' && !part.parent) throw new Error(`Unmapped parent ${parent} for ${source.name}.`);
      return part;
    });
    return { parts, namespace, nameMap };
  }

  function detachObject3DChild(parent, child) {
    if (!parent || !child) return;
    try {
      if (typeof parent.removeChild === 'function') parent.removeChild(child);
    } catch (_) {}
    for (const key of ['_children', 'children']) {
      const list = parent[key];
      if (Array.isArray(list)) {
        for (let i = list.length - 1; i >= 0; i--) {
          if (list[i] === child) list.splice(i, 1);
        }
      }
    }
    if (child._parent === parent) child._parent = null;
    if (child.parent === parent) child.parent = null;
  }

  function restoreMapInPlace(target, snapshot, additions = {}) {
    for (const key of Object.keys(target)) delete target[key];
    Object.assign(target, snapshot, additions);
    return target;
  }

  function makePlainDefinition(parts) {
    return JSON.parse(JSON.stringify(parts));
  }

  async function execute() {
    const [{ G, ac, info }, config] = await Promise.all([waitForBase(), fetchConfig()]);
    if (window.geofs?.aircraft?.instance !== ac) throw new Error('Aircraft changed during setup. Select aircraft 5073 and run again; no parts were changed.');
    const currentInfo = aircraftInfo(ac);
    if (currentInfo?.matchedId !== BASE_ID) throw new Error(`Aircraft identity changed before attachment: ${JSON.stringify(currentInfo)}. No parts were changed.`);

    const oldPartsRef = ac.parts;
    const oldPartsSnapshot = { ...oldPartsRef };
    const oldRootPart = oldPartsSnapshot.root;
    const oldDefinitionParts = Array.isArray(ac.definition.parts) ? ac.definition.parts.slice() : [];
    const baseDefinitionsSnapshot = oldDefinitionParts;
    const oldModelsRef = ac.models;
    const oldModelsSnapshot = oldModelsRef.slice();
    if (!oldRootPart?.object3d || typeof oldRootPart.object3d.addChild !== 'function') {
      throw new Error('Aircraft 5073 original root/object3d is unavailable. No changes were made.');
    }
    if (!oldPartsRef || typeof oldPartsRef !== 'object') throw new Error('Aircraft 5073 parts map is unavailable. No changes were made.');
    if (!Array.isArray(oldModelsRef)) throw new Error('Aircraft 5073 model registry is unavailable. No changes were made.');

    const prepared = prepareNamespacedParts(config.parts, oldPartsSnapshot, oldDefinitionParts);
    const defs = prepared.parts;
    // addParts mutates each part definition (radians, scale, object3d, model, animation state),
    // so keep a clean serializable copy for ac.definition.parts before invoking it.
    const definitionsForAircraftRecord = makePlainDefinition(defs);
    const runtimeMountName = prepared.nameMap.get('JetJet_MountRoot');
    const runtimeModelName = prepared.nameMap.get('JetJet_ModelRoot');
    if (!runtimeMountName || !runtimeModelName) throw new Error('Namespaced mount/model roots were not created.');

    const constructionRoot = {
      name: 'root', type: 'root', position: [0, 0, 0],
      rotation: [0, 0, 0], scale: [1, 1, 1]
    };
    const modelsLength = oldModelsSnapshot.length;
    let mountPart = null;
    let newMapMode = 'unknown';
    try {
      if (window.geofs?.aircraft?.instance !== ac || aircraftInfo(ac)?.matchedId !== BASE_ID) {
        throw new Error('Aircraft 5073 is no longer the active instance. Aborted before addParts().');
      }

      // GeoFS builds parts against geofs.aircraft.instance; invoke the native method on the same active instance.
      ac.addParts([constructionRoot, ...defs], MODEL_BASE, Number(config.scale));
      const generatedParts = ac.parts;
      if (!generatedParts || typeof generatedParts !== 'object') {
        throw new Error('Native addParts returned no parts map. The original aircraft parts were not committed.');
      }
      newMapMode = generatedParts === oldPartsRef ? 'mutated-in-place-or-reused' : 'replaced-map';

      const missing = defs.filter(part => !generatedParts[part.name]?.object3d).map(part => part.name);
      if (missing.length) {
        const currentKeys = Object.keys(generatedParts).slice(0, 18).join(', ');
        throw new Error(`Native addParts did not build ${missing.length} JetJet part objects. First missing: ${missing.slice(0, 8).join(', ')}. Map mode: ${newMapMode}. Current keys: ${currentKeys || '(none)'}.`);
      }
      mountPart = generatedParts[runtimeMountName];
      const modelPart = generatedParts[runtimeModelName];
      if (!mountPart?.object3d || !modelPart?.object3d || !modelPart['3dmodel']) {
        throw new Error(`Native addParts did not create the GLB model/mount objects. Map mode: ${newMapMode}.`);
      }
      if (window.geofs?.aircraft?.instance !== ac) throw new Error('The active aircraft changed while addParts was running; changes were rolled back.');

      const additions = {};
      for (const part of defs) additions[part.name] = generatedParts[part.name];
      // The temporary construction root is not the aircraft root. Detach the JetJet mount from it,
      // then attach it exactly once to the original live aircraft root.
      const temporaryRoot = generatedParts.root?.object3d;
      if (temporaryRoot && temporaryRoot !== oldRootPart.object3d) {
        detachObject3DChild(temporaryRoot, mountPart.object3d);
      }

      // Commit into the original map object. This works whether native addParts replaced ac.parts
      // or cleared/reused the original map object in place.
      restoreMapInPlace(oldPartsRef, oldPartsSnapshot, additions);
      ac.parts = oldPartsRef;
      ac.definition.parts = baseDefinitionsSnapshot.concat(definitionsForAircraftRecord);
      oldRootPart.object3d.addChild(mountPart.object3d);

      return {
        active: true,
        version: VERSION,
        baseAircraftId: BASE_ID,
        baseInstanceId: info.instanceId,
        baseRecordId: info.recordId,
        baseMatchedBy: info.matchedBy,
        modelUrl: MODEL_URL,
        namespace: prepared.namespace,
        partCount: defs.length,
        animatedPartCount: defs.filter(part => (part.animations || []).length).length,
        animationChannelCount: defs.reduce((sum, part) => sum + (part.animations || []).length, 0),
        modelRotation: config.modelRotation.slice(),
        partsMapMode: newMapMode,
        startedAt: new Date().toISOString(),
        ac,
        statusText: `native addParts completed; ${newMapMode}; JetJet attached to original aircraft root`
      };
    } catch (error) {
      detachObject3DChild(oldRootPart.object3d, mountPart?.object3d);
      restoreMapInPlace(oldPartsRef, oldPartsSnapshot);
      ac.parts = oldPartsRef;
      ac.definition.parts = oldDefinitionParts;
      const addedModels = ac.models.filter(model => !oldModelsSnapshot.includes(model));
      for (const model of addedModels) {
        try { model?.destroy?.(); } catch (_) {}
      }
      oldModelsRef.length = 0;
      oldModelsRef.push(...oldModelsSnapshot);
      ac.models = oldModelsRef;
      throw error;
    }
  }

  function exposeApi(state) {
    window.JETJET_ADDPARTS = {
      version: VERSION,
      start,
      status: () => ({
        active: !!state.active,
        loading: !!state.loading,
        version: VERSION,
        baseAircraftId: BASE_ID,
        baseInstanceId: state.baseInstanceId ?? null,
        baseRecordId: state.baseRecordId ?? null,
        modelUrl: MODEL_URL,
        namespace: state.namespace ?? null,
        partCount: state.partCount ?? 0,
        animatedPartCount: state.animatedPartCount ?? 0,
        animationChannelCount: state.animationChannelCount ?? 0,
        partsMapMode: state.partsMapMode ?? null,
        modelRotation: [0, 0, 270],
        status: state.statusText ?? (state.loading ? 'waiting/building' : 'not started'),
        error: state.error ?? null,
        cameraUntouched: true,
        baseFlightPhysicsUntouched: true
      })
    };
  }

  const state = window[KEY] || {
    active: false, loading: false, version: VERSION, promise: null,
    error: null, statusText: 'ready'
  };
  window[KEY] = state;
  exposeApi(state);

  function start() {
    if (state.active) {
      const current = window.geofs?.aircraft?.instance;
      if (current === state.ac && aircraftInfo(current)?.matchedId === BASE_ID && current.parts?.[state.namespace + 'JetJet_ModelRoot']) {
        log('Already attached; duplicate load prevented.', window.JETJET_ADDPARTS.status());
        return Promise.resolve(state);
      }
      state.active = false;
    }
    if (state.promise) return state.promise;
    state.loading = true;
    state.error = null;
    state.statusText = 'waiting for base aircraft 5073';
    state.promise = execute().then(result => {
      Object.assign(state, result, { loading: false, error: null, promise: null });
      state.statusText = result.statusText;
      log('JetJet attached successfully.', window.JETJET_ADDPARTS.status());
      return state;
    }).catch(error => {
      state.loading = false;
      state.error = error?.message || String(error);
      state.statusText = 'failed';
      state.promise = null;
      throw error;
    });
    exposeApi(state);
    return state.promise;
  }

  // Do not run a second copy while a previous v6.3 load is active.
  if (state.active) {
    log('Already attached; duplicate evaluation ignored.');
    return;
  }
  if (state.promise) {
    log('Load already in progress; duplicate evaluation ignored.');
    return;
  }
  start().catch(fail);
})();
