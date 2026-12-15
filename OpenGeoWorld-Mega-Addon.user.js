// ==UserScript==
// @name         OpenGeoWorld Mega Add-on
// @namespace    https://github.com/supermanone-boop/model
// @version      1.3.1
// @description  OpenGeoWorld runtime extension: 200 km adaptive LOD, polygon selection, high-detail core imagery and enhanced facades.
// @match        *://*/*
// @run-at       document-idle
// @grant        none
// @downloadURL  https://raw.githubusercontent.com/supermanone-boop/model/main/OpenGeoWorld-Mega-Addon.user.js
// @updateURL    https://raw.githubusercontent.com/supermanone-boop/model/main/OpenGeoWorld-Mega-Addon.user.js
// ==/UserScript==
(() => {
  'use strict';
  const VERSION = '1.3.1';
  const BASE = 'https://raw.githubusercontent.com/supermanone-boop/model/main/';
  const ID = '__OGW_MEGA_ADDON_131__';
  // @match is intentionally broad for compatible self-hosted copies, but the addon
  // must remain completely inert on unrelated websites.
  const hasOpenGeoWorldApp = [...document.scripts].some((script) =>
    /(?:^|\/)src\/app\.js(?:[?#].*)?$/.test(script.src || '')
  ) || !!window.opengeoworld?.map;
  if (!hasOpenGeoWorldApp || window[ID]?.active) return;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const $ = (id) => document.getElementById(id);
  const fmtDistance = (m) => m >= 1000 ? `${(m / 1000).toFixed(m % 1000 ? 1 : 0)} km` : `${Math.round(m)} m`;
  const status = (msg, kind = 'info') => {
    const el = $('ogw-mega-status');
    if (!el) return;
    el.textContent = msg;
    el.dataset.kind = kind;
  };
  const addLog = (msg, kind = 'run') => {
    const list = $('log');
    if (list) {
      const li = document.createElement('li');
      li.className = kind === 'error' ? 'err' : kind === 'ok' ? 'ok' : 'run';
      li.textContent = `[Mega Add-on] ${msg}`;
      list.appendChild(li);
      li.scrollIntoView({ block: 'nearest' });
    }
    console[kind === 'error' ? 'error' : 'log']('[OGW Mega]', msg);
  };
  const waitForApp = async () => {
    for (let i = 0; i < 100; i++) {
      if (window.opengeoworld?.map && window.opengeoworld?.scene && window.opengeoworld?.state) return window.opengeoworld;
      await sleep(250);
    }
    throw new Error('OpenGeoWorldの初期化が確認できません。地図画面を開いてから実行してください。');
  };
  const getAppSrc = () => {
    const scripts = [...document.scripts].map((s) => s.src).filter(Boolean);
    const found = scripts.find((u) => /(?:^|\/)src\/app\.js(?:[?#].*)?$/.test(u));
    if (!found) throw new Error('OpenGeoWorldのsrc/app.jsを特定できません。対応するOpenGeoWorldページで実行してください。');
    return new URL('./', found).href;
  };
  const blobModule = (src) => URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
  const replaceImport = (src, specifier, target) => {
    const escaped = specifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return src.replace(new RegExp(`from\\s*(['"])${escaped}\\1`, 'g'), `from ${JSON.stringify(target)}`);
  };
  const RUNTIME_FILES = {
    data: 'OGW-Mega-data.js',
    mesh: 'OGW-Mega-mesh.js',
    facades: 'OGW-Mega-facades.js',
    vectortiles: 'OGW-Mega-vectortiles.js',
    export: 'OGW-Mega-export.js',
  };
  const fetchModuleText = async (name) => {
    const filename = RUNTIME_FILES[name];
    if (!filename) throw new Error(`未定義のランタイムモジュールです: ${name}`);
    const r = await fetch(`${BASE}${filename}`, { cache: 'no-cache' });
    if (!r.ok) throw new Error(`${filename} の取得に失敗しました (HTTP ${r.status})`);
    return r.text();
  };
  let runtimePromise;
  async function loadRuntime() {
    if (runtimePromise) return runtimePromise;
    runtimePromise = (async () => {
      const appSrc = getAppSrc();
      const pageModule = (name) => new URL(name, appSrc).href;
      const facadeAssets = new URL('../assets/facades/', appSrc).href;
      const [dataRaw, meshRaw, facadeRaw, vectorRaw, exportRaw] = await Promise.all([
        fetchModuleText('data'), fetchModuleText('mesh'), fetchModuleText('facades'),
        fetchModuleText('vectortiles'), fetchModuleText('export'),
      ]);
      let facadeSrc = facadeRaw.replace(/const LIB_BASE = new URL\(['"][^'"]+['"],\s*import\.meta\.url\);/, `const LIB_BASE = new URL(${JSON.stringify(facadeAssets)});`);
      const facadeUrl = blobModule(facadeSrc);
      const dataSrc = replaceImport(dataRaw, './geo.js', pageModule('geo.js'));
      const dataUrl = blobModule(dataSrc);
      const vectorSrc = replaceImport(vectorRaw, './basemap.js', pageModule('basemap.js'));
      const vectorUrl = blobModule(vectorSrc);
      let meshSrc = meshRaw;
      meshSrc = replaceImport(meshSrc, './facades.js', facadeUrl);
      meshSrc = replaceImport(meshSrc, './nature.js', pageModule('nature.js'));
      meshSrc = replaceImport(meshSrc, './roofs.js', pageModule('roofs.js'));
      meshSrc = replaceImport(meshSrc, './roads.js', pageModule('roads.js'));
      const meshUrl = blobModule(meshSrc);
      const exportSrc = replaceImport(exportRaw, './version.js', pageModule('version.js'));
      const exportUrl = blobModule(exportSrc);
      const [data, mesh, facades, vector, exporter, THREE, controlsModule] = await Promise.all([
        import(dataUrl), import(meshUrl), import(facadeUrl), import(vectorUrl), import(exportUrl),
        import('three'), import('three/addons/controls/OrbitControls.js'),
      ]);
      return { data, mesh, facades, vector, exporter, THREE, OrbitControls: controlsModule.OrbitControls, appSrc };
    })().catch((e) => { runtimePromise = null; throw e; });
    return runtimePromise;
  }
  const haversine = (a, b, c, d) => {
    const r = Math.PI / 180, p1 = a * r, p2 = c * r;
    const dp = (c - a) * r, dl = (d - b) * r;
    const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    return 6371008.8 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
  };
  const sphericalCentre = (points) => {
    let x = 0, y = 0, z = 0;
    for (const [lat, lon] of points) {
      const p = lat * Math.PI / 180, l = lon * Math.PI / 180;
      x += Math.cos(p) * Math.cos(l); y += Math.cos(p) * Math.sin(l); z += Math.sin(p);
    }
    const n = Math.hypot(x, y, z) || 1;
    return [Math.atan2(z, Math.hypot(x, y)) * 180 / Math.PI, Math.atan2(y, x) * 180 / Math.PI];
  };
  const circleRing = (proj, radius, segments = 96) => {
    const ring = [];
    for (let i = 0; i < segments; i++) {
      const a = 2 * Math.PI * i / segments;
      ring.push(proj.toLatLon(Math.cos(a) * radius, Math.sin(a) * radius));
    }
    return ring;
  };
  function ensurePolygonLayer(api) {
    const map = api.map;
    const add = () => {
      if (!map.getSource('ogw-mega-selection')) map.addSource('ogw-mega-selection', {
        type: 'geojson', data: { type: 'FeatureCollection', features: [] },
      });
      if (!map.getLayer('ogw-mega-selection-fill')) map.addLayer({
        id: 'ogw-mega-selection-fill', type: 'fill', source: 'ogw-mega-selection',
        paint: { 'fill-color': '#f59e0b', 'fill-opacity': 0.16 },
      });
      if (!map.getLayer('ogw-mega-selection-line')) map.addLayer({
        id: 'ogw-mega-selection-line', type: 'line', source: 'ogw-mega-selection',
        paint: { 'line-color': '#f59e0b', 'line-width': 3, 'line-dasharray': [2, 1] },
      });
    };
    if (map.isStyleLoaded()) add();
    map.on('style.load', add);
  }
  function featureFromRing(points) {
    if (!points?.length) return { type: 'FeatureCollection', features: [] };
    if (points.length < 3) return { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: points.map(([lat, lon]) => [lon, lat]) } };
    const coords = points.map(([lat, lon]) => [lon, lat]);
    coords.push(coords[0]);
    return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [coords] } };
  }
  function removeModel(group) {
    if (!group) return;
    group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of mats) m.dispose?.();
    });
  }
  function makeDetailOverlay(THREE, group, proj, ground, ortho, halfSize, polyLocal) {
    if (!ortho || !(halfSize > 0)) return null;
    const segments = 256;
    const positions = [], uvs = [], indices = [];
    for (let y = 0; y <= segments; y++) {
      const v = y / segments, n = halfSize * (1 - 2 * v);
      for (let x = 0; x <= segments; x++) {
        const u = x / segments, e = halfSize * (2 * u - 1);
        positions.push(e, ground(e, n) + 0.035, -n);
        uvs.push(u, 1 - v);
      }
    }
    const inside = (x, y) => {
      if (!polyLocal) return true;
      let yes = false;
      for (let i = 0, j = polyLocal.length - 1; i < polyLocal.length; j = i++) {
        const a = polyLocal[i], b = polyLocal[j];
        if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) yes = !yes;
      }
      return yes;
    };
    const row = segments + 1;
    for (let y = 0; y < segments; y++) for (let x = 0; x < segments; x++) {
      const e = halfSize * (2 * (x + 0.5) / segments - 1);
      const n = halfSize * (1 - 2 * (y + 0.5) / segments);
      if (!inside(e, n)) continue;
      const a = y * row + x, b = a + 1, c = a + row, d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
    if (!indices.length) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const texture = new THREE.CanvasTexture(ortho);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    texture.name = 'mega-high-resolution-centre-orthophoto';
    texture.userData.mimeType = 'image/jpeg';
    const material = new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    material.name = 'mega-high-resolution-centre-orthophoto';
    const overlay = new THREE.Mesh(geometry, material);
    overlay.name = 'terrain-imagery-detail';
    overlay.userData.detail_half_size_m = halfSize;
    group.add(overlay);
    return overlay;
  }
  let preview = null;
  const facadeOriginals = new WeakMap();
  function mountPreview(api, THREE, OrbitControls, group, radius) {
    const view = $('view');
    if (!view) return;
    if (preview) {
      preview.renderer.setAnimationLoop(null);
      preview.resize?.disconnect();
      preview.controls.dispose();
      preview.renderer.dispose();
      preview.host.remove();
      preview = null;
    }
    const nativeCanvas = view.querySelector('canvas');
    if (nativeCanvas) nativeCanvas.style.display = 'none';
    const host = document.createElement('div');
    host.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;min-height:280px;background:#bfd1e5;z-index:8;';
    view.style.position = 'relative';
    view.appendChild(host);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(Math.max(1, host.clientWidth), Math.max(1, host.clientHeight));
    renderer.setClearColor(0xbfd1e5, 1);
    host.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xbfd1e5);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x556655, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 2.0);
    sun.position.set(radius, radius * 1.5, radius * 0.6);
    scene.add(sun);
    const modelCopy = group.clone(true);
    scene.add(modelCopy);
    const box = new THREE.Box3().setFromObject(modelCopy);
    const centre = box.getCenter(new THREE.Vector3());
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const camera = new THREE.PerspectiveCamera(48, 1, 0.5, Math.max(20000, sphere.radius * 8));
    const distance = Math.max(120, sphere.radius * 2.35);
    camera.position.set(centre.x + distance, centre.y + distance * 0.78, centre.z + distance);
    camera.lookAt(centre);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(centre);
    controls.enableDamping = true;
    const resize = new ResizeObserver(() => {
      const w = Math.max(1, host.clientWidth), h = Math.max(1, host.clientHeight);
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    });
    resize.observe(host);
    renderer.setAnimationLoop(() => {
      controls.update();
      renderer.render(scene, camera);
    });
    preview = { host, renderer, controls, resize };
  }

  async function install() {
    const api = await waitForApp();
    if (window[ID]?.active) return;
    const radiusInput = $('radius'), buildButton = $('build');
    if (!radiusInput || !buildButton) throw new Error('OpenGeoWorldのBuild画面を確認できません。');
    const modules = await loadRuntime();
    const { data, mesh, facades, vector, THREE, OrbitControls } = modules;
    const state = api.state, map = api.map, scene = api.scene;
    const circleSelection = () => {
      if (!state.picked) return [];
      const proj = data.makeProjection(state.picked.lat, state.picked.lon);
      return circleRing(proj, Number(radiusInput.value) || 1000, 96);
    };
    let polygon = null, drawing = false, vertices = [];
    const panel = document.createElement('section');
    panel.id = 'ogw-mega-panel';
    panel.style.cssText = 'margin:12px 0;padding:12px;border:1px solid #d6a04a;border-radius:12px;background:rgba(245,158,11,.09);color:inherit;font:inherit;';
    panel.innerHTML = `
      <div style="font-weight:750;margin-bottom:6px">OpenGeoWorld Mega Add-on <span style="font-size:11px;opacity:.7">v${VERSION}</span></div>
      <div style="font-size:12px;line-height:1.5;margin-bottom:8px">最大200 km・多角形範囲選択・広域LOD・中心部高解像度航空写真</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin:7px 0">
        <button type="button" id="ogw-mega-draw">多角形を描く</button>
        <button type="button" id="ogw-mega-finish" disabled>選択を確定</button>
        <button type="button" id="ogw-mega-undo" disabled>頂点を戻す</button>
        <button type="button" id="ogw-mega-circle">円形選択に戻す</button>
      </div>
      <div id="ogw-mega-poly-info" style="font-size:12px;margin:4px 0">選択範囲：中心点からの円形</div>
      <div id="ogw-mega-status" data-kind="info" style="font-size:12px;line-height:1.45;padding:7px 8px;border-radius:7px;background:rgba(0,0,0,.06)">初期化完了。範囲を選んでBuildしてください。</div>
      <div style="font-size:11px;opacity:.68;margin-top:7px">広域外周は低密度、中心8 kmは高密度データを優先します。200 km全域が建物単位の最高LODになるわけではありません。</div>`;
    buildButton.parentElement.insertBefore(panel, buildButton);
    radiusInput.max = '200000';
    radiusInput.min = '100';
    radiusInput.step = '100';
    if (Number(radiusInput.value) > 200000) radiusInput.value = '200000';
    const imageSelect = $('imagery');
    if (imageSelect && ![...imageSelect.options].some((o) => o.value === 'esri')) {
      imageSelect.add(new Option('Esri World Imagery (利用条件を確認)', 'esri'));
      imageSelect.add(new Option('GSI 空中写真（日本・カバー範囲限定）', 'gsi-airphoto'));
    }
    const polySource = () => map.getSource('ogw-mega-selection');
    const updatePolygon = () => {
      const src = polySource();
      if (src) src.setData(featureFromRing(polygon || vertices));
      $('ogw-mega-undo').disabled = !vertices.length;
      $('ogw-mega-finish').disabled = vertices.length < 3;
      $('ogw-mega-poly-info').textContent = polygon ? `多角形選択：${polygon.length}頂点` : drawing ? `描画中：${vertices.length}頂点（地図をタップ）` : '選択範囲：中心点からの円形';
    };
    ensurePolygonLayer(api);
    map.on('click', (e) => {
      if (!drawing) return;
      vertices.push([e.lngLat.lat, e.lngLat.lng]);
      updatePolygon();
      status(`${vertices.length}頂点を追加しました。3頂点以上で確定できます。`);
    });
    const finishPolygon = () => {
      if (vertices.length < 3) { status('多角形には3頂点以上必要です。', 'error'); return; }
      const centre = sphericalCentre(vertices);
      const radius = Math.max(...vertices.map((p) => haversine(centre[0], centre[1], p[0], p[1])));
      if (radius > 200000) { status('多角形が200 kmの上限を超えています。頂点を内側に移動してください。', 'error'); return; }
      polygon = vertices.slice();
      drawing = false;
      map.doubleClickZoom.enable();
      api.pick(centre[0], centre[1], 'Polygon selection');
      radiusInput.value = String(Math.max(100, Math.min(200000, Math.ceil(radius / 100) * 100)));
      radiusInput.dispatchEvent(new Event('input', { bubbles: true }));
      $('radiusLabel').textContent = fmtDistance(Number(radiusInput.value));
      updatePolygon();
      status(`多角形を確定しました。外接半径 ${fmtDistance(radiusInput.value)}。Buildで生成できます。`, 'ok');
    };
    $('ogw-mega-draw').addEventListener('click', () => {
      vertices = [];
      polygon = null;
      drawing = true;
      map.doubleClickZoom.disable();
      updatePolygon();
      status('地図上をタップして頂点を追加してください。確定ボタンまたはダブルタップで終了します。');
    });
    $('ogw-mega-finish').addEventListener('click', finishPolygon);
    $('ogw-mega-undo').addEventListener('click', () => { vertices.pop(); updatePolygon(); });
    $('ogw-mega-circle').addEventListener('click', () => {
      drawing = false; vertices = []; polygon = null; map.doubleClickZoom.enable(); updatePolygon();
      status('円形選択に戻しました。');
    });
    map.on('dblclick', (e) => { if (drawing) { e.preventDefault(); finishPolygon(); } });
    radiusInput.addEventListener('input', () => {
      if (polygon) { polygon = null; vertices = []; updatePolygon(); }
      $('radiusLabel').textContent = fmtDistance(Number(radiusInput.value));
    });
    const setRadius = (m) => {
      radiusInput.value = String(Math.max(100, Math.min(200000, Math.round(m / 100) * 100)));
      radiusInput.dispatchEvent(new Event('input', { bubbles: true }));
      $('radiusLabel').textContent = fmtDistance(Number(radiusInput.value));
    };
    const selectionFor = (proj, R) => polygon?.length >= 3 ? polygon.slice() : circleRing(proj, R, 96);
    const getControl = (id, fallback = false) => $(id)?.checked ?? fallback;
    const imageChoice = () => imageSelect?.value || 'auto';
    function applyLayerVisibility(group) {
      const showRoads = getControl('roads', true), showNature = getControl('nature', true), showRails = getControl('rails', true);
      const showTrees = getControl('genTrees', true), showSidewalks = getControl('genSidewalks', true);
      group.traverse((o) => {
        if (o.name === 'roads') o.visible = showRoads;
        if (o.name === 'sidewalks' || o.name === 'genSidewalks') o.visible = showRoads && showSidewalks;
        if (o.name === 'railways') o.visible = showRails;
        if (o.name === 'trees' || o.name === 'water') o.visible = showNature;
        if (o.name === 'trees-generated') o.visible = showNature && showTrees;
      });
      let facadeOriginal = facadeOriginals.get(group);
      if (!facadeOriginal) {
        facadeOriginal = new Map();
        group.traverse((o) => {
          if (o.name === 'walls') {
            const plain = mesh.alternates.get(o);
            if (plain) facadeOriginal.set(o, { photo: o.material, plain });
          }
        });
        facadeOriginals.set(group, facadeOriginal);
      }
      for (const [o, v] of facadeOriginal) o.material = getControl('genFacades', true) ? v.photo : v.plain;
    }
    async function customBuild() {
      if (state.busy) return;
      if (!state.picked) { status('先に地図上で場所を選択してください。', 'error'); return; }
      const lat = Number(state.picked.lat), lon = Number(state.picked.lon);
      const R = Number(radiusInput.value);
      if (!(R >= 100 && R <= 200000)) { status('範囲は100 m〜200 kmで指定してください。', 'error'); return; }
      const key = `${lat.toFixed(6)},${lon.toFixed(6)},${R}`;
      const started = performance.now();
      state.busy = true;
      buildButton.disabled = true;
      buildButton.textContent = 'Mega Add-on: Building…';
      $('ogw-mega-draw').disabled = $('ogw-mega-circle').disabled = true;
      $('log').innerHTML = '';
      const log = (msg) => addLog(msg, 'run');
      status('データ取得を開始しています…');
      try {
        const proj = data.makeProjection(lat, lon);
        const selectionPolygon = selectionFor(proj, R);
        const selectionLocal = selectionPolygon.map(([a, b]) => proj.toLocal(a, b));
        log(`範囲 ${fmtDistance(R)}、${polygon ? `多角形 ${polygon.length} 頂点` : '円形'}。`);
        log('広域ベクタータイルをLOD・並列数制限付きで取得します。');
        const tileData = await vector.fetchOSMVectorTiles(lat, lon, R, log);
        let buildings = tileData.buildings || [];
        let buildingSource = 'OpenStreetMap vector tiles (adaptive LOD)';
        const buildingChoice = $('buildingsSrc')?.value || 'auto';
        if (buildingChoice === 'osm' && R <= 8000) {
          try {
            log('詳細な屋根・素材タグを含むOverpass建物データを取得します。');
            const detailed = await data.fetchBuildings(lat, lon, R, log);
            if (detailed.length) { buildings = detailed; buildingSource = 'OpenStreetMap Overpass (detailed tags)'; }
          } catch (e) { log(`Overpass建物データは利用できないためベクタータイルへ切り替えます: ${e.message}`); }
        }
        const useIgn = data.inFrance(lat, lon) && R <= 12000 && (buildingChoice === 'auto' || buildingChoice === 'ign');
        if (useIgn) {
          try {
            log('フランスの範囲内のため、測定高さを含むIGN建物データを優先します。');
            const national = await data.fetchBuildingsIGN(lat, lon, R, log);
            if (national.length) { buildings = national; buildingSource = 'IGN BD TOPO (measured)'; }
          } catch (e) { log(`IGN建物データは利用できないためOSMへ切り替えます: ${e.message}`); }
        }
        if (!buildings.length) throw new Error('この範囲で建物データを取得できませんでした。');
        log(`${buildings.length.toLocaleString()}棟の建物フットプリントを取得しました。`);
        let elev = null, terrainSource = 'none';
        if (getControl('terrain', true)) {
          const z = Math.max(9, Math.min(15, 15 - Math.ceil(Math.log2(Math.max(1, R / 1000)))));
          const attempts = [];
          if (R <= 12000 && data.inFrance(lat, lon)) attempts.push(['IGN RGE ALTI', () => data.fetchElevationIGN(proj, R, log)]);
          if (R <= 12000 && data.inUS(lat, lon)) attempts.push(['USGS 3DEP', () => data.fetchElevationUSGS(proj, R, log)]);
          if (R <= 8000 && data.inJapan(lat, lon)) attempts.push(['GSI DEM 5 m', () => data.fetchElevationGSI(proj, R, log)]);
          attempts.push([`AWS Terrain Tiles z${z} (adaptive)`, () => data.fetchElevation(proj, R, log, z)]);
          for (const [label, get] of attempts) {
            try { elev = await get(); terrainSource = label; break; }
            catch (e) { log(`${label}が利用できないため次の標高データへ: ${e.message}`); }
          }
        }
        const h0 = elev ? elev(lat, lon) : null;
        const ground = elev ? (e, n) => { const p = proj.toLatLon(e, n); return elev(p[0], p[1]) - h0; } : () => 0;
        let coreGround = null, coreTerrainSource = null;
        const imageKey = imageChoice();
        let ortho = null, coreOrtho = null;
        if (imageKey !== 'none') {
          try { log('広域航空写真を取得します。'); ortho = await data.fetchImagery(proj, mesh.terrainHalfSize(R), imageKey, log); }
          catch (e) { log(`広域航空写真は利用できませんでした: ${e.message}`); }
          if (R > 12000) {
            const coreSize = Math.min(8000, R * 0.24);
            try {
              log(`中心部 ${fmtDistance(coreSize * 2)} 四方の高解像度航空写真を追加取得します。`);
              coreOrtho = await data.fetchImagery(proj, coreSize, imageKey, log);
              window.__ogwMegaCoreImagery = coreOrtho;
            } catch (e) { log(`中心部の高解像度写真は利用できませんでした: ${e.message}`); }
            if (getControl('terrain', true)) {
              try {
                let coreElev;
                if (coreSize <= 8000 && data.inJapan(lat, lon)) { coreElev = await data.fetchElevationGSI(proj, coreSize, log); coreTerrainSource = 'GSI DEM 5 m (centre detail)'; }
                else if (coreSize <= 8000 && data.inFrance(lat, lon)) { coreElev = await data.fetchElevationIGN(proj, coreSize, log); coreTerrainSource = 'IGN RGE ALTI (centre detail)'; }
                else if (coreSize <= 8000 && data.inUS(lat, lon)) { coreElev = await data.fetchElevationUSGS(proj, coreSize, log); coreTerrainSource = 'USGS 3DEP (centre detail)'; }
                else { coreElev = await data.fetchElevation(proj, coreSize, log, 14); coreTerrainSource = 'AWS Terrain Tiles z14 (centre detail)'; }
                const coreH0 = coreElev(lat, lon);
                coreGround = (e, n) => {
                  const p = proj.toLatLon(e, n);
                  const detail = coreElev(p[0], p[1]) - coreH0 + (h0 ?? 0);
                  const base = ground(e, n);
                  const r = Math.hypot(e, n) / coreSize;
                  const t = Math.max(0, Math.min(1, (1 - r) / 0.18));
                  const blend = t * t * (3 - 2 * t);
                  return base + (detail - base) * blend;
                };
              } catch (e) { log(`中心部の高解像度標高は利用できませんでした: ${e.message}`); }
            }
          }
        }
        let nature = null;
        if (getControl('nature', true)) {
          nature = { water: tileData.water || [], vegetation: tileData.vegetation || [], trees: [], rows: [] };
          if (R <= 8000) {
            try {
              const trees = await data.fetchTreesOSM(lat, lon, R, log, 18000);
              nature.trees = trees.trees || []; nature.rows = trees.rows || [];
            } catch (e) { log(`街路樹データは利用できませんでした: ${e.message}`); }
          } else log('200 km級の範囲でOverpassへの巨大な樹木問い合わせを避け、ベクタータイルの緑地・水域を使用します。');
        }
        const roads = getControl('roads', true) ? (tileData.roads || []) : null;
        const rails = getControl('rails', true) ? (tileData.rails || []) : null;
        const fac = await facades.loadFacadeLibrary();
        const terrainRes = R <= 3000 ? 256 : R <= 12000 ? 200 : R <= 40000 ? 160 : 128;
        log(`地形・建物・道路・植生を生成します（地形グリッド ${terrainRes}×${terrainRes}）。`);
        const result = mesh.buildModel({
          buildings, proj, ground, radius: R, ortho, nature, roads, rails, facades: fac,
          terrainRes, guessRoofs: getControl('genRoofs', true), selectionPolygon,
        });
        if (coreOrtho && (coreGround || elev)) makeDetailOverlay(THREE, result.group, proj, coreGround || ground, coreOrtho, Math.min(8000, R * 0.24), selectionLocal);
        const { group, count, spawn, treeCount, water } = result;
        group.userData = {
          generator: `OpenGeoWorld Mega Add-on ${VERSION} (based on OpenGeoWorld 1.0.1)`,
          origin: { lat, lon }, origin_alt_m: h0 == null ? null : Math.round(h0 * 100) / 100,
          altitude_datum: terrainSource, frame: 'glTF Y-up, metres; X = east, -Z = north; origin = picked point at ground level',
          radius_m: R, spawn, water, ground_extent_m: mesh.terrainHalfSize(R),
          buildings_source: buildingSource,
          attribution: [
            'Buildings, roads, railways, water and green areas: © OpenStreetMap contributors (ODbL), via OpenFreeMap/CARTO vector tiles',
            elev && `Terrain: ${terrainSource}`,
            coreTerrainSource && `Centre terrain: ${coreTerrainSource}`,
            ortho?.attribution, coreOrtho?.attribution,
            nature?.trees?.length && 'Street trees: © OpenStreetMap contributors (ODbL), via Overpass',
          ].filter(Boolean),
        };
        group.userData.provenance = [
          `[mapped] Building footprints: ${count.toLocaleString()} from ${buildingSource}.`,
          `[estimated/generated] Regional detail density varies with vector-tile zoom; central detail is prioritized.`,
          `[generated] Facade colour distribution, two-tone finishes, PBR relief and weathering are procedurally applied.`,
          `[measured] Terrain source: ${terrainSource}.`,
        ];
        const exportSrc = {
          proj, h0, exportData: result.exportData, roads, rails,
          vegetation: nature?.vegetation || null,
          sources: { buildings: buildingSource, roads: 'OpenStreetMap vector tiles', rails: 'OpenStreetMap vector tiles', trees: 'OpenStreetMap / generated in mapped green areas', water: 'OpenStreetMap vector tiles', green: 'OpenStreetMap vector tiles' },
        };
        const currentKey = state.picked && `${state.picked.lat.toFixed(6)},${state.picked.lon.toFixed(6)},${Number(radiusInput.value)}`;
        if (currentKey !== key) { removeModel(group); throw new Error('生成中に場所または範囲が変更されました。新しい選択でBuildし直してください。'); }
        if (state.model) { scene.remove(state.model); removeModel(state.model); }
        state.model = group;
        state.exportSrc = exportSrc;
        state.builtFor = key;
        scene.add(group);
        state.stats = { count, trees: treeCount, water: water.length, seconds: (performance.now() - started) / 1000 };
        applyLayerVisibility(group);
        const viewTab = document.querySelector('.tabs [data-tab="view"]');
        if (viewTab) viewTab.disabled = false;
        const facts = $('facts');
        if (facts) facts.innerHTML = [
          `<li><span class="badge mapped">mapped</span> 建物フットプリント：${count.toLocaleString()}棟（${buildingSource}）</li>`,
          `<li><span class="badge measured">measured</span> 標高：${terrainSource}</li>`,
          `<li><span class="badge generated">generated</span> 外壁色分布、ツートーン、PBR凹凸、汚れをプロシージャル生成</li>`,
          `<li><span class="badge generated">generated</span> 広域は低LOD、中心は高密度タイルと高解像度航空写真を優先</li>`,
        ].join('');
        state.busy = false;
        api.goStep(2);
        mountPreview(api, THREE, OrbitControls, group, R);
        const seconds = ((performance.now() - started) / 1000).toFixed(1);
        log(`${count.toLocaleString()}棟、道路${result.roadCount || 0}区間、樹木${treeCount || 0}本、水域${water.length}件。${seconds}秒。`);
        status(`生成完了：${count.toLocaleString()}棟／範囲 ${fmtDistance(R)}。GLB・GeoJSON・3D Tilesへ出力できます。`, 'ok');
        $('sum2').textContent = `${count.toLocaleString()} buildings · Mega LOD`;
      } catch (e) {
        console.error(e);
        addLog(e?.stack || e?.message || String(e), 'error');
        status(`生成失敗：${e?.message || e}`, 'error');
      } finally {
        state.busy = false;
        buildButton.disabled = !state.picked;
        buildButton.textContent = 'Mega Add-onで3D生成';
        $('ogw-mega-draw').disabled = false;
        $('ogw-mega-circle').disabled = false;
        if (state.model && state.builtFor === key) api.goStep(2);
      }
    }
    buildButton.textContent = 'Mega Add-onで3D生成';
    buildButton.addEventListener('click', (e) => {
      e.preventDefault(); e.stopImmediatePropagation(); customBuild();
    }, true);
    $('next1')?.addEventListener('click', () => { setTimeout(() => { if (!state.model || state.builtFor !== `${state.picked?.lat?.toFixed(6)},${state.picked?.lon?.toFixed(6)},${Number(radiusInput.value)}`) buildButton.click(); }, 0); }, true);
    for (const id of ['terrain', 'imagery', 'buildingsSrc', 'genRoofs']) {
      $(id)?.addEventListener('change', (e) => {
        e.stopImmediatePropagation();
        if (state.model && state.picked) customBuild();
      }, true);
    }
    for (const id of ['genFacades', 'genTrees', 'genSidewalks', 'genMarkings', 'roads', 'nature', 'rails']) {
      $(id)?.addEventListener('change', () => { if (state.model) applyLayerVisibility(state.model); }, true);
    }
    radiusInput.dispatchEvent(new Event('input', { bubbles: true }));
    $('radiusLabel').textContent = fmtDistance(Number(radiusInput.value));
    updatePolygon();
    window[ID] = { active: true, version: VERSION, build: customBuild, api, get polygon() { return polygon; }, get radius() { return Number(radiusInput.value); } };
    status('起動しました。半径200 km・多角形選択・広域LODに対応しています。');
    addLog('runtime add-on v1.3.0 を接続しました。BuildボタンはMega Add-onの生成処理へ切り替わっています。', 'ok');
  }
  install().catch((e) => {
    console.error('[OGW Mega] install failed:', e);
    alert(`OpenGeoWorld Mega Add-on: ${e.message}`);
  });
})();
