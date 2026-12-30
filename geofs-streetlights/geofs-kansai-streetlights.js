(() => {
  'use strict';

  const SLOT = '__GEOFS_KANSAI_STREETLIGHTS__';
  const DATA_URL = 'https://raw.githubusercontent.com/supermanone-boop/model/main/geofs-streetlights/kansai-lights.bin.gz';
  const RADIUS_M = 15000;
  const MAX_ACTIVE_LIGHTS = 1800;
  const UPDATE_INTERVAL_MS = 1500;
  const MIN_MOVE_M = 260;
  const MIN_REFRESH_MS = 7000;
  const TILE_DEG = 0.1;
  const SPATIAL_CELL_M = 55;

  if (window[SLOT] && typeof window[SLOT].stop === 'function') {
    try { window[SLOT].stop(); } catch (_) {}
  }

  let stopped = false;
  let timer = null;
  let viewer = null;
  let scene = null;
  let Cesium = null;
  let groundIllumination = null;
  let dataView = null;
  let recordOffset = 0;
  let pointCount = 0;
  let tileIndex = new Map();
  let lastLat = NaN;
  let lastLon = NaN;
  let lastUpdate = 0;

  function log(...args) {
    console.log('[GeoFS Kansai Streetlights]', ...args);
  }

  function parseBinary(buffer) {
    const dv = new DataView(buffer);
    if (buffer.byteLength < 12) throw new Error('照明データが短すぎます');
    const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
    if (magic !== 'GFL2') throw new Error('照明データ形式が違います: ' + magic);

    pointCount = dv.getUint32(4, true);
    const tileCount = dv.getUint16(8, true);
    const tileCode = dv.getUint16(10, true);
    if (tileCode !== 1) throw new Error('未対応のタイル幅です');

    const directoryStart = 12;
    recordOffset = directoryStart + tileCount * 12;
    if (recordOffset + pointCount * 9 > buffer.byteLength) {
      throw new Error('照明データが途中で切れています');
    }

    tileIndex = new Map();
    for (let i = 0; i < tileCount; i++) {
      const p = directoryStart + i * 12;
      const ty = dv.getInt16(p, true);
      const tx = dv.getInt16(p + 2, true);
      const start = dv.getUint32(p + 4, true);
      const count = dv.getUint32(p + 8, true);
      if (start + count > pointCount) throw new Error('空間インデックスが壊れています');
      tileIndex.set(ty + ':' + tx, [start, count]);
    }
    dataView = dv;
  }

  function aircraftPosition() {
    const lla = window.geofs && window.geofs.aircraft &&
      window.geofs.aircraft.instance && window.geofs.aircraft.instance.llaLocation;
    if (!lla || lla.length < 2) return null;
    const lat = Number(lla[0]);
    const lon = Number(lla[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) ||
        Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return { lat, lon };
  }

  function classBand(cls) {
    if (cls <= 3) return 0;
    if (cls <= 7) return 1;
    if (cls <= 9) return 2;
    if (cls <= 12) return 3;
    return 4;
  }

  function footprintFor(code) {
    const cls = code & 0x7f;
    const explicitLit = (code & 0x80) !== 0;
    let major;
    let minor;

    if (cls <= 3) {
      major = 20;
      minor = 8.0;
    } else if (cls <= 7) {
      major = 17;
      minor = 6.5;
    } else if (cls <= 9) {
      major = 14;
      minor = 5.2;
    } else if (cls <= 12) {
      major = 11;
      minor = 4.2;
    } else {
      major = 8;
      minor = 3.4;
    }

    if (explicitLit) {
      major *= 1.06;
      minor *= 1.04;
    }
    return [major, minor];
  }

  function cellKey(x, y) {
    return x + ':' + y;
  }

  function buildSpatialIndex(candidates) {
    const cells = new Map();
    for (const p of candidates) {
      const cx = Math.floor(p.east / SPATIAL_CELL_M);
      const cy = Math.floor(p.north / SPATIAL_CELL_M);
      const key = cellKey(cx, cy);
      let bucket = cells.get(key);
      if (!bucket) cells.set(key, bucket = []);
      bucket.push(p);
    }
    return cells;
  }

  function inferRoadRotation(point, cells) {
    const cx = Math.floor(point.east / SPATIAL_CELL_M);
    const cy = Math.floor(point.north / SPATIAL_CELL_M);
    const band = classBand(point.code & 0x7f);
    const neighbours = [];

    for (let oy = -2; oy <= 2; oy++) {
      for (let ox = -2; ox <= 2; ox++) {
        const bucket = cells.get(cellKey(cx + ox, cy + oy));
        if (!bucket) continue;
        for (const other of bucket) {
          if (other === point || classBand(other.code & 0x7f) !== band) continue;
          const dx = other.east - point.east;
          const dy = other.north - point.north;
          const d2 = dx * dx + dy * dy;
          if (d2 >= 64 && d2 <= 8100) neighbours.push({ p: other, dx, dy, d2 });
        }
      }
    }

    if (neighbours.length === 0) return 0;
    neighbours.sort((a, b) => a.d2 - b.d2);
    if (neighbours.length > 10) neighbours.length = 10;

    let best = null;
    for (let i = 0; i < neighbours.length; i++) {
      const a = neighbours[i];
      const da = Math.sqrt(a.d2);
      for (let j = i + 1; j < neighbours.length; j++) {
        const b = neighbours[j];
        const db = Math.sqrt(b.d2);
        const cosine = (a.dx * b.dx + a.dy * b.dy) / (da * db);
        if (cosine > -0.72) continue;
        const score = (cosine + 1) * (cosine + 1) * 4 +
          Math.abs(da - db) / 90 + (da + db) / 260;
        if (!best || score < best.score) best = { a, b, score };
      }
    }

    let east;
    let north;
    if (best) {
      east = best.a.dx - best.b.dx;
      north = best.a.dy - best.b.dy;
    } else {
      east = neighbours[0].dx;
      north = neighbours[0].dy;
    }

    // EllipseGeometry.rotation is counter-clockwise from north.
    return Math.atan2(-east, north);
  }

  function collectCandidates(lat, lon, cosLat) {
    const latPad = RADIUS_M / 111320 + TILE_DEG;
    const lonPad = RADIUS_M / (111320 * cosLat) + TILE_DEG;
    const ty0 = Math.floor((lat - latPad) / TILE_DEG);
    const ty1 = Math.floor((lat + latPad) / TILE_DEG);
    const tx0 = Math.floor((lon - lonPad) / TILE_DEG);
    const tx1 = Math.floor((lon + lonPad) / TILE_DEG);
    const radius2 = RADIUS_M * RADIUS_M;
    const candidates = [];

    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const range = tileIndex.get(ty + ':' + tx);
        if (!range) continue;
        const start = range[0];
        const end = start + range[1];
        for (let j = start; j < end; j++) {
          const p = recordOffset + j * 9;
          const pLat = dataView.getInt32(p, true) / 1e7;
          const pLon = dataView.getInt32(p + 4, true) / 1e7;
          const north = (pLat - lat) * 111320;
          const east = (pLon - lon) * 111320 * cosLat;
          const d2 = north * north + east * east;
          if (d2 <= radius2) {
            candidates.push({
              index: j,
              d2,
              lat: pLat,
              lon: pLon,
              code: dataView.getUint8(p + 8),
              east,
              north
            });
          }
        }
      }
    }
    return candidates;
  }

  function thinCandidates(candidates) {
    if (candidates.length <= MAX_ACTIVE_LIGHTS) return candidates;
    candidates.sort((a, b) => a.d2 - b.d2);
    const stride = candidates.length / MAX_ACTIVE_LIGHTS;
    const selected = new Array(MAX_ACTIVE_LIGHTS);
    for (let i = 0; i < MAX_ACTIVE_LIGHTS; i++) {
      selected[i] = candidates[Math.min(candidates.length - 1, Math.floor((i + 0.5) * stride))];
    }
    return selected;
  }

  function createIlluminationMaterial() {
    return new Cesium.Material({
      fabric: {
        type: 'GeoFSKansaiSingleGroundLightV3',
        uniforms: {
          u_color: new Cesium.Color(1.0, 0.925, 0.79, 1.0),
          u_strength: 0.30
        },
        source: `
          czm_material czm_getMaterial(czm_materialInput materialInput)
          {
            czm_material material = czm_getDefaultMaterial(materialInput);
            vec2 p = (materialInput.st - vec2(0.5)) * 2.0;
            float r2 = dot(p, p);
            float r = sqrt(r2);
            float edge = 1.0 - smoothstep(0.72, 1.0, r);
            float inverseFalloff = 1.0 / (1.0 + 2.4 * r2 + 1.7 * r2 * r2);
            float nearField = pow(max(1.0 - r2, 0.0), 1.65);
            float energy = mix(inverseFalloff, nearField, 0.38) * edge;
            material.diffuse = u_color.rgb;
            material.emission = u_color.rgb * energy * 0.38;
            material.alpha = clamp(energy * u_strength, 0.0, 0.30);
            return material;
          }
        `
      }
    });
  }

  function removeIllumination() {
    if (scene && scene.primitives && groundIllumination) {
      try { scene.primitives.remove(groundIllumination); } catch (_) {}
    }
    groundIllumination = null;
  }

  function buildGroundIllumination(selected, allCandidates) {
    removeIllumination();
    if (selected.length === 0) {
      if (scene && typeof scene.requestRender === 'function') scene.requestRender();
      return;
    }

    const spatialIndex = buildSpatialIndex(allCandidates);
    const vertexFormat = Cesium.MaterialAppearance.MaterialSupport.TEXTURED.vertexFormat;
    const instances = new Array(selected.length);

    for (let i = 0; i < selected.length; i++) {
      const p = selected[i];
      const dimensions = footprintFor(p.code);
      const rotation = inferRoadRotation(p, spatialIndex);
      const geometry = new Cesium.EllipseGeometry({
        center: Cesium.Cartesian3.fromDegrees(p.lon, p.lat, 0),
        semiMajorAxis: dimensions[0],
        semiMinorAxis: dimensions[1],
        rotation,
        granularity: Cesium.Math.toRadians(15),
        vertexFormat
      });
      instances[i] = new Cesium.GeometryInstance({
        geometry,
        id: 'kansai-road-light-' + p.index
      });
    }

    const appearance = new Cesium.MaterialAppearance({
      material: createIlluminationMaterial(),
      flat: true,
      faceForward: true,
      translucent: true,
      closed: false,
      renderState: {
        depthTest: { enabled: true },
        depthMask: false,
        cull: { enabled: false }
      }
    });

    const classification = Cesium.ClassificationType &&
      (Cesium.ClassificationType.TERRAIN !== undefined
        ? Cesium.ClassificationType.TERRAIN
        : Cesium.ClassificationType.BOTH);

    groundIllumination = new Cesium.GroundPrimitive({
      geometryInstances: instances,
      appearance,
      classificationType: classification,
      asynchronous: true,
      interleave: true,
      releaseGeometryInstances: true,
      allowPicking: false,
      compressVertices: true
    });
    scene.primitives.add(groundIllumination);
    if (typeof scene.requestRender === 'function') scene.requestRender();
  }

  function update(force) {
    if (stopped || !dataView || !scene) return;
    const pos = aircraftPosition();
    if (!pos) return;

    const lat = pos.lat;
    const lon = pos.lon;
    const cosLat = Math.max(0.25, Math.cos(lat * Math.PI / 180));
    if (!force && Number.isFinite(lastLat)) {
      const north = (lat - lastLat) * 111320;
      const east = (lon - lastLon) * 111320 * cosLat;
      if (Math.hypot(north, east) < MIN_MOVE_M && Date.now() - lastUpdate < MIN_REFRESH_MS) return;
    }

    lastLat = lat;
    lastLon = lon;
    lastUpdate = Date.now();

    const candidates = collectCandidates(lat, lon, cosLat);
    const selected = thinCandidates(candidates);
    buildGroundIllumination(selected, candidates);
    log('地形照射を更新:', selected.length, '灯点 / 候補', candidates.length,
      '/ 半径', RADIUS_M / 1000, 'km / 全データ', pointCount.toLocaleString());
  }

  async function decompressGzip(buffer) {
    if (typeof DecompressionStream !== 'function') {
      throw new Error('このブラウザーはgzip展開に対応していません。最新版のChromeまたはFirefoxを使用してください');
    }
    const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
    return await new Response(stream).arrayBuffer();
  }

  async function start() {
    while (!stopped) {
      const g = window.geofs;
      Cesium = window.Cesium || (g && g.api && g.api.rendering && g.api.rendering.Cesium);
      viewer = g && g.api && (g.api.viewer || (g.api.rendering && g.api.rendering.viewer));
      if (g && Cesium && viewer && viewer.scene && g.aircraft && g.aircraft.instance) break;
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    if (stopped) return;

    scene = viewer.scene;
    if (!Cesium.GroundPrimitive || !Cesium.EllipseGeometry ||
        !Cesium.MaterialAppearance || !Cesium.Material || !Cesium.GeometryInstance) {
      throw new Error('必要なCesium描画APIがありません。Cesium 1.136以降を推奨します');
    }
    if (Cesium.GroundPrimitive.isSupported && !Cesium.GroundPrimitive.isSupported(scene)) {
      throw new Error('この端末のWebGL環境ではGroundPrimitiveを利用できません');
    }
    if (Cesium.GroundPrimitive.supportsMaterials && !Cesium.GroundPrimitive.supportsMaterials(scene)) {
      throw new Error('この端末のWebGL環境では地形へのマテリアル照射を利用できません');
    }
    if (!Cesium.MaterialAppearance.MaterialSupport || !Cesium.MaterialAppearance.MaterialSupport.TEXTURED) {
      throw new Error('CesiumのTEXTURED MaterialAppearanceがありません');
    }

    log('関西の照明データを取得中...');
    const response = await fetch(DATA_URL, { cache: 'force-cache' });
    if (stopped) return;
    if (!response.ok) throw new Error('データ取得失敗 HTTP ' + response.status + '。GitHubの配置先を確認してください');
    const compressed = await response.arrayBuffer();
    if (stopped) return;
    const buffer = await decompressGzip(compressed);
    if (stopped) return;
    parseBinary(buffer);

    update(true);
    timer = setInterval(() => update(false), UPDATE_INTERVAL_MS);
    log('有効化完了。ぼかしスプライト・二重発光は使用していません');
  }

  function stop() {
    stopped = true;
    if (timer) clearInterval(timer);
    timer = null;
    removeIllumination();
    dataView = null;
    tileIndex.clear();
    if (scene && typeof scene.requestRender === 'function') scene.requestRender();
    log('停止しました');
  }

  window[SLOT] = {
    stop,
    update: () => update(true),
    radius: RADIUS_M,
    maxLights: MAX_ACTIVE_LIGHTS,
    renderer: 'single Cesium GroundPrimitive + MaterialAppearance'
  };

  start().catch(error => {
    console.error('[GeoFS Kansai Streetlights]', error);
    alert('関西街灯アドオン: ' + (error && error.message ? error.message : error));
    stop();
  });
})();
