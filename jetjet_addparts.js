(() => {
  'use strict';
  const KEY = '__JETJET_ADDPARTS_V61__';
  const BASE_ID = '5073';
  const CONFIG_URL = 'https://raw.githubusercontent.com/supermanone-boop/model/main/jetjet_addparts.json';
  const MODEL_BASE = 'https://huggingface.co/supermanone-boop/osaka/resolve/main/';
  const MODEL_FILE = 'jetjet.glb';
  const log = (...a) => console.info('[JetJet addParts v6.1]', ...a);
  const fail = e => console.error('[JetJet addParts v6.1]', e?.stack || e);
  const wait = ms => new Promise(r => setTimeout(r, ms));

  async function waitForBase(timeoutMs = 45000) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const G = window.geofs;
      const ac = G?.aircraft?.instance;
      if (ac && typeof ac.addParts === 'function' && ac.definition && G.api) {
        const rawId = ac.id ?? ac.aircraftRecord?.id;
        const id = rawId == null ? '' : String(rawId);
        if (id === BASE_ID) return { G, ac, id };
        if (id) throw new Error(`Base aircraft ID mismatch. Required ${BASE_ID}, current ${id}.`);
      }
      await wait(250);
    }
    throw new Error(`GeoFS aircraft ${BASE_ID} was not detected. Select aircraft 5073 and run again.`);
  }

  async function fetchConfig() {
    const response = await fetch(CONFIG_URL, { cache: 'no-store', credentials: 'omit' });
    if (!response.ok) throw new Error(`Configuration HTTP ${response.status}: ${CONFIG_URL}`);
    const config = await response.json();
    if (String(config.baseAircraftId) !== BASE_ID) throw new Error(`Configuration baseAircraftId must be ${BASE_ID}.`);
    if (config.modelFile !== MODEL_FILE) throw new Error(`Expected model file ${MODEL_FILE}.`);
    if (!Array.isArray(config.parts) || !config.parts.length) throw new Error('Configuration has no part definitions.');
    const root = config.parts.find(p => p.name === 'JetJet_ModelRoot');
    const mount = config.parts.find(p => p.name === 'JetJet_MountRoot');
    if (!root || root.model !== MODEL_FILE || root.parent !== 'JetJet_MountRoot') throw new Error('Invalid JetJet GLB root definition.');
    if (!mount || mount.parent !== 'root') throw new Error('Invalid JetJet mount frame.');
    root.rotation = [0, 0, 270];
    return config;
  }

  function uniqueNames(parts) {
    const seen = new Set();
    for (const part of parts) {
      if (!part?.name) throw new Error('A part definition has no name.');
      if (seen.has(part.name)) throw new Error(`Duplicate addParts name: ${part.name}`);
      seen.add(part.name);
    }
  }

  async function start() {
    const prior = window[KEY];
    if (prior?.active) {
      log('Already attached; duplicate load prevented.', prior.status);
      return prior;
    }

    const [{ G, ac, id }, config] = await Promise.all([waitForBase(), fetchConfig()]);
    const oldParts = ac.parts;
    const oldDefinitionParts = Array.isArray(ac.definition.parts) ? ac.definition.parts : [];
    if (!oldParts || !oldParts.root?.object3d || typeof oldParts.root.object3d.addChild !== 'function') {
      throw new Error('Base aircraft root part/object3d is unavailable. No changes were made.');
    }

    const defs = config.parts.map(p => JSON.parse(JSON.stringify(p)));
    uniqueNames(defs);
    const existingNames = new Set([
      ...Object.keys(oldParts),
      ...oldDefinitionParts.map(p => String(p?.name || ''))
    ]);
    const conflicts = defs.filter(p => existingNames.has(p.name)).map(p => p.name);
    if (conflicts.length) throw new Error(`JetJet part names already exist: ${conflicts.slice(0, 8).join(', ')}. Reload aircraft before retrying.`);

    // GeoFS addParts rebuilds geofs.aircraft.instance.parts from its input list.
    // Give it a temporary root, then restore the live base map and mount the new subtree to the real root.
    const constructionRoot = { name: 'root', type: 'root', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
    const buildList = [constructionRoot, ...defs];
    let createdParts = null;
    try {
      ac.addParts(buildList, MODEL_BASE, Number(config.scale) || 1);
      createdParts = ac.parts;
      const mountPart = createdParts?.JetJet_MountRoot;
      const modelRoot = createdParts?.JetJet_ModelRoot;
      if (!mountPart?.object3d || !modelRoot?.object3d) {
        throw new Error('Native addParts returned without JetJet_MountRoot / JetJet_ModelRoot.');
      }
      oldParts.root.object3d.addChild(mountPart.object3d);
      for (const [name, part] of Object.entries(createdParts)) {
        if (name === 'root') continue;
        if (oldParts[name]) throw new Error(`Runtime part collision after construction: ${name}`);
        oldParts[name] = part;
      }
      ac.parts = oldParts;
      ac.definition.parts = oldDefinitionParts.concat(defs);
    } catch (error) {
      ac.parts = oldParts;
      throw error;
    }

    const state = {
      active: true,
      version: '6.1.0',
      baseAircraftId: BASE_ID,
      detectedId: id,
      modelUrl: MODEL_BASE + MODEL_FILE,
      partCount: defs.length,
      beforePartCount: Object.keys(oldParts).length - defs.length,
      startedAt: new Date().toISOString(),
      ac,
      status: 'native addParts built; JetJet subtree mounted to base root'
    };
    window[KEY] = state;
    log('JetJet parts attached to aircraft 5073.', state);
    return state;
  }

  window.JETJET_ADDPARTS = {
    version: '6.1.0',
    start,
    status: () => {
      const s = window[KEY];
      if (!s) return { active: false };
      return {
        active: s.active,
        version: s.version,
        baseAircraftId: s.baseAircraftId,
        detectedId: s.detectedId,
        modelUrl: s.modelUrl,
        partCount: s.partCount,
        status: s.status,
        rootPartPresent: !!s.ac?.parts?.JetJet_ModelRoot,
        mountPartPresent: !!s.ac?.parts?.JetJet_MountRoot,
        cameraUntouched: true,
        physicsUntouched: true
      };
    }
  };

  start().catch(fail);
})();
