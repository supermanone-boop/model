(() => {
  'use strict';
  const KEY = '__JETJET_ADDPARTS_V62__';
  const BASE_ID = '5073';
  const CONFIG_URL = 'https://raw.githubusercontent.com/supermanone-boop/model/main/jetjet_addparts.json';
  const MODEL_BASE = 'https://huggingface.co/supermanone-boop/osaka/resolve/main/';
  const MODEL_FILE = 'jetjet.glb';
  const log = (...args) => console.info('[JetJet addParts v6.2]', ...args);
  const fail = error => {
    const message = error?.message || String(error);
    console.error('[JetJet addParts v6.2] ' + message, error?.stack || error);
  };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

  async function waitForBase(timeoutMs = 45000) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const G = window.geofs;
      const ac = G?.aircraft?.instance;
      if (ac && typeof ac.addParts === 'function' && ac.definition && G.api) {
        const rawId = ac.id ?? ac.aircraftRecord?.id;
        const id = rawId == null ? '' : String(rawId);
        if (id === BASE_ID) return { G, ac, id };
        if (id) throw new Error(`Base aircraft ID mismatch: required ${BASE_ID}, current ${id}.`);
      }
      await wait(250);
    }
    throw new Error(`Aircraft ${BASE_ID} was not detected. Select aircraft 5073 and run again.`);
  }

  async function fetchConfig() {
    const response = await fetch(CONFIG_URL, { cache: 'no-store', credentials: 'omit' });
    if (!response.ok) throw new Error(`Configuration HTTP ${response.status}: ${CONFIG_URL}`);
    const config = await response.json();
    if (String(config.baseAircraftId) !== BASE_ID) throw new Error(`Configuration baseAircraftId must be ${BASE_ID}.`);
    if (config.modelFile !== MODEL_FILE) throw new Error(`Expected model file ${MODEL_FILE}.`);
    if (!Array.isArray(config.parts) || !config.parts.length) throw new Error('Configuration has no part definitions.');
    const root = config.parts.find(part => part.name === 'JetJet_ModelRoot');
    const mount = config.parts.find(part => part.name === 'JetJet_MountRoot');
    if (!root || root.model !== MODEL_FILE || root.parent !== 'JetJet_MountRoot') throw new Error('Invalid JetJet GLB root definition.');
    if (!mount || mount.parent !== 'root') throw new Error('Invalid JetJet mount frame.');
    root.rotation = [0, 0, 270];
    return config;
  }

  function prepareNamespacedParts(sourceParts, oldParts, oldDefinitionParts) {
    const legacyNames = sourceParts.map(part => part.name).filter(name =>
      hasOwn(oldParts, name) || oldDefinitionParts.some(existing => existing?.name === name)
    );
    if (legacyNames.length) {
      throw new Error(
        `Previous JetJet parts are still present (${legacyNames.slice(0, 6).join(', ')}). ` +
        'Reload aircraft 5073 once to clear the failed v6.0/v6.1 attempt, then run v6.2.'
      );
    }

    const originalNames = new Set(sourceParts.map(part => String(part?.name || '')));
    if (originalNames.size !== sourceParts.length || originalNames.has('')) {
      throw new Error('Source configuration contains missing or duplicate part names.');
    }

    const existingNames = new Set([
      ...Object.keys(oldParts),
      ...oldDefinitionParts.map(part => String(part?.name || ''))
    ]);
    let namespace = `JJ62_${BASE_ID}_`;
    let suffix = 1;
    const hasNamespaceCollision = prefix => sourceParts.some(part =>
      existingNames.has(prefix + part.name)
    );
    while (hasNamespaceCollision(namespace)) namespace = `JJ62_${BASE_ID}_${suffix++}_`;

    const nameMap = new Map(sourceParts.map(part => [part.name, namespace + part.name]));
    const parts = sourceParts.map(source => {
      const part = JSON.parse(JSON.stringify(source));
      part.name = nameMap.get(source.name);
      part.parent = !source.parent || source.parent === 'root'
        ? 'root'
        : (nameMap.get(source.parent) || (() => { throw new Error(`Unknown parent ${source.parent} for ${source.name}.`); })());
      return part;
    });
    return { parts, namespace, nameMap };
  }

  async function start() {
    const prior = window[KEY];
    if (prior?.active) {
      log('Already attached; duplicate load prevented.', prior.status);
      return prior;
    }

    const [{ G, ac, id }, config] = await Promise.all([waitForBase(), fetchConfig()]);
    const oldParts = ac.parts;
    const oldDefinitionParts = Array.isArray(ac.definition.parts) ? ac.definition.parts.slice() : [];
    if (!oldParts || !oldParts.root?.object3d || typeof oldParts.root.object3d.addChild !== 'function') {
      throw new Error('Aircraft 5073 root/object3d is unavailable. No changes were made.');
    }

    const prepared = prepareNamespacedParts(config.parts, oldParts, oldDefinitionParts);
    const defs = prepared.parts;
    const runtimeMountName = prepared.nameMap.get('JetJet_MountRoot');
    const runtimeModelName = prepared.nameMap.get('JetJet_ModelRoot');
    if (!runtimeMountName || !runtimeModelName) throw new Error('Namespaced mount/model roots were not created.');

    const constructionRoot = { name: 'root', type: 'root', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
    let createdParts;
    try {
      // GeoFS 3.9 addParts replaces instance.parts with a fresh map. Use a temporary root,
      // then merge the newly created JetJet objects back into a copy of the original map.
      ac.addParts([constructionRoot, ...defs], MODEL_BASE, Number(config.scale) || 1);
      createdParts = ac.parts;
      if (!createdParts || createdParts === oldParts) {
        throw new Error('Native addParts did not create an independent parts map.');
      }

      const mountPart = createdParts[runtimeMountName];
      const modelPart = createdParts[runtimeModelName];
      if (!mountPart?.object3d || !modelPart?.object3d) {
        throw new Error(`Native addParts did not create ${runtimeMountName} / ${runtimeModelName}.`);
      }

      const mergedParts = { ...oldParts };
      const collisions = Object.keys(createdParts).filter(name =>
        name !== 'root' && hasOwn(mergedParts, name)
      );
      if (collisions.length) {
        throw new Error(`Unexpected runtime name collision: ${collisions.slice(0, 8).join(', ')}.`);
      }
      for (const [name, part] of Object.entries(createdParts)) {
        if (name !== 'root') mergedParts[name] = part;
      }

      // Attach only after every map/name check succeeds.
      oldParts.root.object3d.addChild(mountPart.object3d);
      ac.parts = mergedParts;
      ac.definition.parts = oldDefinitionParts.concat(defs);

      const state = {
        active: true,
        version: '6.2.0',
        baseAircraftId: BASE_ID,
        detectedId: id,
        modelUrl: MODEL_BASE + MODEL_FILE,
        namespace: prepared.namespace,
        partCount: defs.length,
        startedAt: new Date().toISOString(),
        ac,
        status: 'native addParts built; namespaced JetJet subtree mounted under aircraft 5073 root'
      };
      window[KEY] = state;
      log('JetJet visual parts attached to aircraft 5073.', state);
      return state;
    } catch (error) {
      ac.parts = oldParts;
      ac.definition.parts = oldDefinitionParts;
      throw error;
    }
  }

  window.JETJET_ADDPARTS = {
    version: '6.2.0',
    start,
    status: () => {
      const state = window[KEY];
      if (!state) return { active: false, version: '6.2.0' };
      return {
        active: state.active,
        version: state.version,
        baseAircraftId: state.baseAircraftId,
        detectedId: state.detectedId,
        modelUrl: state.modelUrl,
        namespace: state.namespace,
        partCount: state.partCount,
        status: state.status,
        modelRootPresent: !!state.ac?.parts?.[state.namespace + 'JetJet_ModelRoot'],
        mountRootPresent: !!state.ac?.parts?.[state.namespace + 'JetJet_MountRoot'],
        cameraUntouched: true,
        baseAircraftPhysicsUntouched: true
      };
    }
  };

  start().catch(fail);
})();
