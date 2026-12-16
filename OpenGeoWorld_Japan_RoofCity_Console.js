(() => {
  'use strict';

  const APP = window.opengeoworld;
  if (!APP?.map || !APP?.scene || !APP?.state || typeof APP.pick !== 'function') {
    console.error('[OGW Roof/City] OpenGeoWorldの生成画面で実行してください。');
    return;
  }
  window.__OGW_ROOF_CITY__?.stop?.();

  const map = APP.map;
  const scene = APP.scene;
  const state = APP.state;
  const $ = (id) => document.getElementById(id);
  const radiusInput = $('radius');
  const imagerySelect = $('imagery');
  if (!radiusInput || !imagerySelect || !map.getSource) {
    console.error('[OGW Roof/City] 必要なUIまたはMapLibre APIが見つかりません。');
    return;
  }
  const imageryChoices=[['auto','Auto（日本はEsri / GSI比較）'],['esri','Esri World Imagery'],['gsi','国土地理院シームレス写真'],['s2','Sentinel-2（10 m）'],['ign','IGN BD ORTHO'],['naip','USGS NAIP'],['pdok','PDOK aerial'],['swiss','SWISSIMAGE'],['austria','basemap.at'],['pnoa','PNOA'],['none','画像なし']];
  for(const [value,label] of imageryChoices)if(![...imagerySelect.options].some(o=>o.value===value))imagerySelect.add(new Option(label,value));

  const MAX_RADIUS = 100000;
  const MAX_VERTICES = 120;
  const MAX_CITY_VERTICES = 100;
  const MAP_SOURCE = 'buffer';
  const MARKER_CLASS = 'ogw-roof-city-vertex';
  const originalFetch = window.fetch;
  const originalJson = Response.prototype.json;
  const originalRadius = { min: radiusInput.min, max: radiusInput.max, step: radiusInput.step, value: radiusInput.value };
  const originalModelDescriptor = Object.getOwnPropertyDescriptor(state, 'model');
  const osmRecords = [];
  const osmRecordIds = new Set();
  const markers = [];
  const polygonUndo = [];
  const polygonRedo = [];
  const generatedMeshes = [];
  const generatedTextures = [];
  const generatedMaterials = [];
  const modelMutations = [];
  const hiddenMutations = [];
  const counters = { roofMeshes: 0, roofBuildings: 0, sampledBuildings: 0, dirtyRoofs: 0, wallMeshes: 0, wallBuildings: 0, wallTriangles: 0, polygonClippedMeshes: 0, osmPolygonRequests: 0 };
  let active = true;
  let panel = null;
  let polygonMode = false;
  let addVertexArmed = false;
  let ring = null; // [lon,lat], open ring
  let lastAddedVertex = null;
  let origin = state.picked ? { ...state.picked } : null;
  let currentModel = null;
  let modelHooked = false;
  let processing = false;
  let brightness = 0.075;
  let patternStrength = 0.72;
  let wallResolution = 256;
  let lastRoofInfo = null;
  let lastWallInfo = null;
  let launcher = null;
  let lastCityMatches = [];

  const WALL_PALETTE = [
    { key:'ivory-cream', label:'アイボリー・クリーム', count:113, hex:'#e9ddc8' },
    { key:'white-off-white', label:'白・オフホワイト', count:110, hex:'#eeede8' },
    { key:'greige', label:'グレージュ', count:47, hex:'#bcb5aa' },
    { key:'beige', label:'ベージュ', count:42, hex:'#d7c2a2' },
    { key:'light-gray', label:'ライトグレー', count:40, hex:'#c7c9c8' },
    { key:'brown', label:'ブラウン・こげ茶', count:34, hex:'#765b49' },
    { key:'two-tone', label:'2色以上', count:33, hex:'#e8dfd1', secondary:'#948b80' },
    { key:'dark-gray-black', label:'ダークグレー・黒', count:23, hex:'#55575a' },
    { key:'green', label:'グリーン', count:20, hex:'#7e8b6e' },
    { key:'navy-blue', label:'ネイビー・青', count:19, hex:'#526b83' },
    { key:'terracotta-orange', label:'テラコッタ・オレンジ', count:4, hex:'#bf7658' },
  ];
  const WALL_SAMPLE_SIZE = WALL_PALETTE.reduce((s, x) => s + x.count, 0);

  const status = (message) => {
    const el = panel?.querySelector('[data-status]');
    if (el) el.textContent = message;
    console.info('[OGW Roof/City]', message);
  };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const hash = (s) => {
    let h = 2166136261;
    for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
    return h >>> 0;
  };
  function rng(seed) {
    let x = (seed >>> 0) || 1;
    return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 4294967296; };
  }
  function localPoint(lon, lat, center = origin) {
    const kx = 111320 * Math.cos(center.lat * Math.PI / 180), ky = 110574;
    return [(lon - center.lon) * kx, (lat - center.lat) * ky];
  }
  function geoPoint(e, n, center = origin) {
    const kx = 111320 * Math.cos(center.lat * Math.PI / 180), ky = 110574;
    return [center.lon + e / kx, center.lat + n / ky];
  }
  function maxRadius(vertices = ring) {
    if (!vertices?.length || !origin) return 0;
    return Math.max(...vertices.map(([lon, lat]) => Math.hypot(...localPoint(lon, lat))));
  }
  function currentRadius() { return Number(radiusInput.value) || 300; }
  function fmtDistance(m) { return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`; }
  function closedRing(points) {
    if (!points?.length) return [];
    const out = points.map(p => [p[0], p[1]]);
    if (out.length && (out[0][0] !== out[out.length - 1][0] || out[0][1] !== out[out.length - 1][1])) out.push([...out[0]]);
    return out;
  }
  function signedArea(points) {
    let a = 0;
    for (let i = 0; i < points.length; i++) { const p = points[i], q = points[(i + 1) % points.length]; a += p[0] * q[1] - q[0] * p[1]; }
    return a / 2;
  }
  function pointInRing(x, y, points) {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const a = points[i], b = points[j];
      if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
  }
  function segmentsCross(a, b, c, d) {
    const orient = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    const on = (p, q, r) => Math.abs(orient(p, q, r)) < 1e-8 && r[0] >= Math.min(p[0], q[0]) - 1e-8 && r[0] <= Math.max(p[0], q[0]) + 1e-8 && r[1] >= Math.min(p[1], q[1]) - 1e-8 && r[1] <= Math.max(p[1], q[1]) + 1e-8;
    const x1 = orient(a,b,c), x2 = orient(a,b,d), x3 = orient(c,d,a), x4 = orient(c,d,b);
    return (x1*x2 < 0 && x3*x4 < 0) || on(a,b,c) || on(a,b,d) || on(c,d,a) || on(c,d,b);
  }
  function isSimple(points) {
    if (!points || points.length < 3 || points.length > MAX_VERTICES) return false;
    if (Math.abs(signedArea(points)) < 1e-10) return false;
    for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) {
      if (j === i || j === (i + 1) % points.length || (j + 1) % points.length === i) continue;
      if (segmentsCross(points[i], points[(i+1)%points.length], points[j], points[(j+1)%points.length])) return false;
    }
    return true;
  }

  // --- geographic area selection / map preview ---
  function savePolygonHistory(){if(!polygonMode||!ring)return;polygonUndo.push(ring.map(p=>[...p]));if(polygonUndo.length>60)polygonUndo.shift();polygonRedo.length=0;}
  function restorePolygon(points){if(!points?.length)return;ring=points.map(p=>[...p]);syncRadiusFromRing();refreshMarkers();drawSelection();refreshPanel();}
  function undoPolygon(){if(!polygonUndo.length||!ring)return;polygonRedo.push(ring.map(p=>[...p]));restorePolygon(polygonUndo.pop());}
  function redoPolygon(){if(!polygonRedo.length||!ring)return;polygonUndo.push(ring.map(p=>[...p]));restorePolygon(polygonRedo.pop());}
  function circleRing(center, radius, steps = 64) {
    const pts = [];
    for (let i = 0; i < steps; i++) {
      const a = i / steps * Math.PI * 2;
      const [lon, lat] = geoPoint(Math.cos(a) * radius, Math.sin(a) * radius, center);
      pts.push([lon, lat]);
    }
    return pts;
  }
  function featureForSelection() {
    if (!origin) return { type:'FeatureCollection', features:[] };
    const points = polygonMode && ring?.length >= 3 ? ring : circleRing(origin, currentRadius());
    return { type:'Feature', properties:{ mode: polygonMode ? 'polygon' : 'circle' }, geometry:{ type:'Polygon', coordinates:[closedRing(points)] } };
  }
  function drawSelection() {
    const src = map.getSource(MAP_SOURCE);
    if (src) src.setData(featureForSelection());
  }
  function clearMarkers() { for (const m of markers) m.remove(); markers.length = 0; }
  function refreshMarkers() {
    clearMarkers();
    if (!polygonMode || !ring) return;
    ring.forEach(([lon, lat], i) => {
      const el = document.createElement('button');
      el.type = 'button'; el.textContent = String(i + 1); el.title = `頂点${i + 1}をドラッグ`;
      el.style.cssText = 'width:27px;height:27px;border-radius:50%;border:2px solid white;background:#0879d9;color:white;font:bold 12px system-ui;box-shadow:0 1px 6px #0009;padding:0;cursor:grab;touch-action:none';
      const marker = new maplibregl.Marker({ element:el, draggable:true, anchor:'center' }).setLngLat([lon,lat]).addTo(map);
      marker.on('dragstart', () => savePolygonHistory());
      marker.on('dragend', () => {
        const oldPoint=[...ring[i]];
        const p = marker.getLngLat();
        const [e,n] = localPoint(p.lng,p.lat);
        const d = Math.hypot(e,n);
        if (d > MAX_RADIUS) {
          const k = MAX_RADIUS / d; ring[i] = geoPoint(e*k,n*k);
          marker.setLngLat(ring[i]);
        } else ring[i] = [p.lng,p.lat];
        if(lastAddedVertex&&Math.hypot(...localPoint(oldPoint[0]-lastAddedVertex[0],oldPoint[1]-lastAddedVertex[1],{lat:0,lon:0}))<1e-7)lastAddedVertex=[...ring[i]];
        syncRadiusFromRing(); drawSelection(); refreshPanel();
      });
      markers.push(marker);
    });
  }
  function syncRadiusFromRing() {
    if (!ring?.length) return;
    const r = clamp(Math.ceil(maxRadius(ring) / 100) * 100, 100, MAX_RADIUS);
    radiusInput.value = String(r);
    const label = $('radiusLabel'); if (label) label.textContent = fmtDistance(r);
    updateSummary();
  }
  function updateSummary() {
    const label = $('sum1');
    if (label && origin) label.textContent = `${origin.label || `${origin.lat.toFixed(4)}, ${origin.lon.toFixed(4)}`} · ${polygonMode ? 'Polygon' : 'Circle'} · ${fmtDistance(polygonMode ? maxRadius() : currentRadius())}`;
  }
  function refreshPanel() {
    const info = panel?.querySelector('[data-area-info]');
    if (info) {
      const n = polygonMode ? (ring?.length || 0) : 0;
      const r = polygonMode ? maxRadius() : currentRadius();
      info.textContent = polygonMode ? `${n}頂点・中心から最大 ${fmtDistance(r)}・${isSimple(ring) ? '有効' : '頂点の交差を修正してください'}` : `円形・半径 ${fmtDistance(r)}`;
    }
    const add = panel?.querySelector('[data-add-vertex]');
    if (add) add.textContent = addVertexArmed ? '地図をクリックして追加中…' : '頂点を追加';
    const remove = panel?.querySelector('[data-remove-vertex]');
    if (remove) remove.disabled = !polygonMode || !ring || ring.length <= 3;
    const build = panel?.querySelector('[data-build-area]');
    if (build) build.disabled = polygonMode && !isSimple(ring);
    const undo=panel?.querySelector('[data-undo]');if(undo)undo.disabled=!polygonUndo.length;
    const redo=panel?.querySelector('[data-redo]');if(redo)redo.disabled=!polygonRedo.length;
  }
  function setOrigin(lat, lon, label) {
    const next={lat:Number(lat),lon:Number(lon),label:label||''};
    if(origin&&Math.hypot(...localPoint(next.lon,next.lat,origin))>500){osmRecords.length=0;osmRecordIds.clear();}
    origin=next;
    APP.pick(origin.lat, origin.lon, origin.label);
  }
  function activatePolygon(points = null) {
    if (!origin) { status('先に地図上で中心地点を選んでください。'); return; }
    ring = points ? points.map(p => [p[0],p[1]]) : circleRing(origin, Math.min(currentRadius(), 100000), 8);
    polygonUndo.length=0;polygonRedo.length=0;
    if (ring.length > MAX_VERTICES) ring = simplifyGeoRing(ring, MAX_VERTICES);
    if (maxRadius(ring) > MAX_RADIUS + 1) { ring = null; polygonMode = false; throw new Error('選択範囲は中心から100 km以内にしてください。'); }
    polygonMode = true; addVertexArmed = false; lastAddedVertex=null;
    syncRadiusFromRing(); refreshMarkers(); drawSelection(); refreshPanel();
    status(`多角形選択を有効化: ${ring.length}頂点`);
  }
  function deactivatePolygon() {
    polygonMode = false; ring = null; addVertexArmed = false; lastAddedVertex=null; polygonUndo.length=0;polygonRedo.length=0;
    clearMarkers(); drawSelection(); refreshPanel(); status('円形選択に戻しました。');
  }
  function addVertex(lon, lat) {
    if (!polygonMode || !ring || ring.length >= MAX_VERTICES) return;
    savePolygonHistory();
    const [e,n] = localPoint(lon,lat), d = Math.hypot(e,n);
    if (d > MAX_RADIUS) { const k=MAX_RADIUS/d; [lon,lat]=geoPoint(e*k,n*k); }
    const point=localPoint(lon,lat);let best=Infinity,insertAt=ring.length;
    for(let i=0;i<ring.length;i++){const a=localPoint(ring[i][0],ring[i][1]),b=localPoint(ring[(i+1)%ring.length][0],ring[(i+1)%ring.length][1]);const dx=b[0]-a[0],dy=b[1]-a[1],t=clamp(((point[0]-a[0])*dx+(point[1]-a[1])*dy)/(dx*dx+dy*dy||1),0,1),dist=Math.hypot(point[0]-a[0]-dx*t,point[1]-a[1]-dy*t);if(dist<best){best=dist;insertAt=i+1;}}
    ring.splice(insertAt,0,[lon,lat]); lastAddedVertex=[lon,lat]; addVertexArmed=false; syncRadiusFromRing(); refreshMarkers(); drawSelection(); refreshPanel();
  }
  function removeLastVertex() {
    if (!polygonMode || !ring || ring.length <= 3) return;
    savePolygonHistory();
    let removeAt=-1;if(lastAddedVertex){const p=localPoint(lastAddedVertex[0],lastAddedVertex[1]);let best=Infinity;for(let i=0;i<ring.length;i++){const q=localPoint(ring[i][0],ring[i][1]);const d=Math.hypot(q[0]-p[0],q[1]-p[1]);if(d<best){best=d;removeAt=i;}}if(best>1)removeAt=-1;}
    if(removeAt<0)removeAt=ring.length-1;ring.splice(removeAt,1);lastAddedVertex=null; syncRadiusFromRing(); refreshMarkers(); drawSelection(); refreshPanel();
  }
  function scaleRing(newRadius) {
    if (!polygonMode || !ring?.length) return;
    savePolygonHistory();
    const old = Math.max(1, maxRadius()); const k = newRadius / old;
    ring = ring.map(([lon,lat]) => { const [e,n]=localPoint(lon,lat); return geoPoint(e*k,n*k); });
    syncRadiusFromRing(); refreshMarkers(); drawSelection(); refreshPanel();
  }

  radiusInput.max = String(MAX_RADIUS); radiusInput.step = '100';
  radiusInput.addEventListener('input', () => {
    if (!active) return;
    const r = currentRadius();
    const label = $('radiusLabel'); if (label) label.textContent = fmtDistance(r);
    if (polygonMode) scaleRing(r); else { drawSelection(); updateSummary(); }
    refreshPanel();
  });
  // Original app click listener runs first and changes the picked point. Restore the old centre
  // immediately when the click is being used to add a polygon vertex.
  let addedVertexOnClick = false;
  map.on('click', (e) => {
    if (!active || !polygonMode || !addVertexArmed || !origin) return;
    const p = [e.lngLat.lng, e.lngLat.lat];
    APP.pick(origin.lat, origin.lon, origin.label);
    state.picked = { ...origin };
    addedVertexOnClick = true;
    addVertex(p[0], p[1]);
  });
  map.on('click', () => {
    if (!active) return;
    if (addedVertexOnClick) { addedVertexOnClick = false; return; }
    if (addVertexArmed) return;
    if (polygonMode) { polygonMode = false; ring = null; clearMarkers(); drawSelection(); refreshPanel(); }
    if (state.picked) { const next={...state.picked}; if(origin&&Math.hypot(...localPoint(next.lon,next.lat,origin))>500)osmRecords.length=0; origin=next; updateSummary(); }
  });
  // Reapply the selection after MapLibre style changes recreate the source.
  map.on('style.load', () => setTimeout(drawSelection, 0));

  // --- City boundary lookup (Nominatim) ---
  function simplifyGeoRing(points, maxPoints, center = origin) {
    if (points.length <= maxPoints) return points;
    // Douglas–Peucker in local metres; binary-search a tolerance that respects the vertex budget.
    const pts = points.slice();
    if (pts.length > 2 && pts[0][0] === pts[pts.length-1][0] && pts[0][1] === pts[pts.length-1][1]) pts.pop();
    const local = pts.map(p => localPoint(p[0],p[1],center));
    const distSeg = (p,a,b) => { const dx=b[0]-a[0],dy=b[1]-a[1],l=dx*dx+dy*dy||1,t=clamp(((p[0]-a[0])*dx+(p[1]-a[1])*dy)/l,0,1); return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy); };
    const dp = tol => {
      const keep = new Set([0,local.length-1]), stack=[[0,local.length-1]];
      while(stack.length){const [a,b]=stack.pop();let best=tol,idx=-1;for(let i=a+1;i<b;i++){const d=distSeg(local[i],local[a],local[b]);if(d>best){best=d;idx=i;}}if(idx>=0){keep.add(idx);stack.push([a,idx],[idx,b]);}}
      return [...keep].sort((a,b)=>a-b).map(i=>pts[i]);
    };
    let lo=0,hi=5000,best=dp(hi);
    for(let i=0;i<24;i++){const mid=(lo+hi)/2,candidate=dp(mid);if(candidate.length>maxPoints)lo=mid;else{hi=mid;best=candidate;}}
    if(best.length>maxPoints){const stride=Math.ceil(best.length/maxPoints);best=best.filter((_,i)=>i%stride===0);}
    return best;
  }
  function extractLargestRing(geo) {
    if (!geo) return null;
    let candidates=[];
    if (geo.type==='Polygon') candidates=[geo.coordinates?.[0]];
    else if (geo.type==='MultiPolygon') candidates=(geo.coordinates||[]).map(p=>p?.[0]);
    else if (geo.type==='GeometryCollection') for(const g of geo.geometries||[]){const x=extractLargestRing(g);if(x)candidates.push(x);}
    candidates=candidates.filter(x=>x?.length>=4);
    if(!candidates.length)return null;
    candidates.sort((a,b)=>Math.abs(signedArea(b))-Math.abs(signedArea(a)));
    let pts=candidates[0].map(p=>[Number(p[0]),Number(p[1])]);
    if(pts.length>3&&pts[0][0]===pts.at(-1)[0]&&pts[0][1]===pts.at(-1)[1])pts.pop();
    return pts;
  }
  function geoRingCentroid(points) {
    if (!points?.length) return null;
    const ref = { lat: points.reduce((a,p)=>a+p[1],0)/points.length, lon: points.reduce((a,p)=>a+p[0],0)/points.length };
    const xy = points.map(([lon,lat]) => localPoint(lon,lat,ref));
    let a2=0,cx=0,cy=0;
    for(let i=0;i<xy.length;i++){const p=xy[i],q=xy[(i+1)%xy.length],c=p[0]*q[1]-q[0]*p[1];a2+=c;cx+=(p[0]+q[0])*c;cy+=(p[1]+q[1])*c;}
    if(Math.abs(a2)<1e-6)return [ref.lon,ref.lat];
    return geoPoint(cx/(3*a2),cy/(3*a2),ref);
  }
  function applyCityMatch(index=0) {
    const item=lastCityMatches[index];
    if(!item)throw new Error('都市候補がありません。先に都市検索してください。');
    const {hit,ring:cityRing}=item;
    const centroid=geoRingCentroid(cityRing);
    const lon=centroid?.[0] ?? Number(hit.lon), lat=centroid?.[1] ?? Number(hit.lat);
    const cityCenter={lat,lon};
    const points=simplifyGeoRing(cityRing,MAX_CITY_VERTICES,cityCenter);
    const far=Math.max(...points.map(([x,y])=>Math.hypot(...localPoint(x,y,cityCenter))));
    if(far>MAX_RADIUS)throw new Error('この都市境界は中心から100 kmを超えています。市全域ではなく区・町などを指定してください。');
    setOrigin(lat,lon,hit.name||hit.display_name?.split(',').slice(0,2).join(',')||'選択した都市');
    activatePolygon(points);
    map.fitBounds(points.reduce((b,p)=>b.extend(p),new maplibregl.LngLatBounds(points[0],points[0])),{padding:55,maxZoom:13,duration:800});
    status(`都市境界を適用: ${origin.label}・${ring.length}頂点・中心から最大${fmtDistance(maxRadius())}`);
    return {name:origin.label,vertices:ring.length,radius_m:maxRadius()};
  }
  async function searchCity(query) {
    const q=query.trim(); if(!q)return;
    status(`都市境界を検索中: ${q}`);
    const url='https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&polygon_geojson=1&polygon_threshold=0.0005&limit=8&q='+encodeURIComponent(q);
    const res=await originalFetch(url,{headers:{'Accept-Language':'ja'}});
    if(!res.ok)throw new Error(`Nominatim HTTP ${res.status}`);
    const data=await res.json();
    const matches=data.map(x=>({hit:x,ring:extractLargestRing(x.geojson)})).filter(x=>x.ring?.length>=3);
    if(!matches.length)throw new Error('境界ポリゴンを取得できませんでした。都市名や行政区名を変えてください。');
    matches.sort((a,b)=>((/city|municipality|administrative/.test(b.hit.type||'')?1:0)-(/city|municipality|administrative/.test(a.hit.type||'')?1:0)));
    lastCityMatches=matches;
    const select=panel?.querySelector('[data-city-results]');
    if(select){select.innerHTML='';matches.forEach((m,i)=>{const name=m.hit.name||m.hit.display_name||`候補${i+1}`;const cc=geoRingCentroid(m.ring),center=cc?{lat:cc[1],lon:cc[0]}:origin;const distance=Math.max(...m.ring.map(([x,y])=>Math.hypot(...localPoint(x,y,center))));const opt=new Option(`${i+1}. ${name} · ${m.hit.type||'境界'} · ${fmtDistance(distance)}`,String(i));select.add(opt);});select.value='0';}
    const first=applyCityMatch(0);
    status(`${first.name}を適用。候補${matches.length}件。別の候補は下の一覧から選べます。`);
    return matches.map((m,i)=>({index:i,name:m.hit.name||m.hit.display_name,type:m.hit.type}));
  }

  // --- Overpass polygon query routing and raw OSM roof tags ---
  function overpassUrl(input) {
    try { const u=new URL(typeof input==='string'?input:input.url,location.href); return /overpass|interpreter/i.test(u.hostname+u.pathname); } catch { return false; }
  }
  function polyQueryString() {
    if(!polygonMode||!ring||ring.length<3||!origin)return null;
    if(!isSimple(ring))throw new Error('多角形が自己交差しています。頂点を修正してください。');
    return ring.map(([lon,lat])=>`${lat.toFixed(6)} ${lon.toFixed(6)}`).join(' ');
  }
  window.fetch = function(input, init) {
    if(!active||!polygonMode||!overpassUrl(input)||!init?.body||typeof init.body!=='string')return originalFetch.apply(this,arguments);
    let body=init.body, query=null;
    try { const params=new URLSearchParams(body); query=params.get('data'); if(!query)return originalFetch.apply(this,arguments); }
    catch { return originalFetch.apply(this,arguments); }
    let poly;
    try { poly=polyQueryString(); } catch(e) { status(e.message); return Promise.reject(e); }
    const replacement=`(poly:"${poly}")`;
    const rewritten=query.replace(/\(around\s*:\s*[^)]+\)/g,replacement);
    if(rewritten===query)return originalFetch.apply(this,arguments);
    const params=new URLSearchParams(body);params.set('data',rewritten);
    const nextInit={...init,body:params.toString()};
    counters.osmPolygonRequests++;
    return originalFetch.call(this,input,nextInit);
  };
  const jsonWrapper=async function(...args){
    const data=await originalJson.apply(this,args);
    if(active&&Array.isArray(data?.elements)&&overpassUrl(this.url)){
      for(const el of data.elements){
        if(!el?.tags?.building)continue;
        const pointSets=Array.isArray(el.geometry)?[{key:String(el.type)+':'+String(el.id),points:el.geometry}]:Array.isArray(el.members)?el.members.filter(m=>m.type==='way'&&Array.isArray(m.geometry)).map((m,i)=>({key:String(el.type)+':'+String(el.id)+':'+String(m.ref||m.id||i),points:m.geometry})):[];
        for(const set of pointSets){
          const pts=set.points.map(p=>[Number(p.lon),Number(p.lat)]).filter(p=>p.every(Number.isFinite));
          if(pts.length<3||osmRecordIds.has(set.key))continue;
          const c=pts.reduce((a,p)=>[a[0]+p[0]/pts.length,a[1]+p[1]/pts.length],[0,0]);
          osmRecordIds.add(set.key);osmRecords.push({id:el.id,type:el.type,key:set.key,center:c,points:pts,tags:{...el.tags}});
        }
        if(osmRecords.length>100000){const removed=osmRecords.splice(0,osmRecords.length-80000);for(const r of removed)osmRecordIds.delete(r.key||String(r.type)+':'+String(r.id));}
      }
    }
    return data;
  };
  Response.prototype.json=jsonWrapper;

  // --- roof satellite colour sampling / per-building procedural roof materials ---
  const MATERIAL_CONST={repeat:1000,clamp:1001,srgb:'srgb'};
  function findOrthoCanvas(model){
    let result=null;
    model.traverse(o=>{
      if(result||!o.isMesh||o.name!=='terrain')return;
      const mats=Array.isArray(o.material)?o.material:[o.material];
      const m=mats.find(x=>x?.map?.image);
      if(m)result={image:m.map.image,texture:m.map,material:m};
    });
    return result;
  }
  function rgbHex(c){return '#'+c.map(x=>clamp(Math.round(x),0,255).toString(16).padStart(2,'0')).join('');}
  function brightColor(c,seed){
    const variation=rng(seed)()*.025;
    return c.map(v=>clamp(Math.round(v+(255-v)*(brightness+variation)),0,255));
  }
  function roofFootprintSamples(building, sourceRes=1){
    const ring=building.ring,holes=building.holes||[],box=building.box,area=Math.max(1,building.area);
    const spacing=clamp(Math.sqrt(area/90),Math.max(0.75,sourceRes*1.25),18);
    const points=[];
    outer: for(let x=box[0]+spacing*.5;x<=box[2];x+=spacing)for(let y=box[1]+spacing*.5;y<=box[3];y+=spacing){
      if(!pointInRing(x,y,ring)||holes.some(h=>pointInRing(x,y,h)))continue;
      points.push([x,y]);
      if(points.length>=420)break outer;
    }
    if(points.length<9&&!holes.length)points.push(building.center);
    return points;
  }
  function averageImageColor(pixelData, W, H, samples, extent){
    const sums=[0,0,0];let count=0;
    const step=Math.max(1,Math.floor(samples.length/1600));
    for(let i=0;i<samples.length;i+=step){
      const p=samples[i];
      const u=clamp((p[0]+extent)/(2*extent),0,1),v=clamp((p[1]+extent)/(2*extent),0,1);
      const x=clamp(Math.floor(u*(W-1)),0,W-1),y=clamp(Math.floor((1-v)*(H-1)),0,H-1),at=(y*W+x)*4;
      const r=pixelData[at],g=pixelData[at+1],b=pixelData[at+2],a=pixelData[at+3];
      if(a<40)continue;
      sums[0]+=r;sums[1]+=g;sums[2]+=b;count++;
    }
    if(!count)return null;
    return {mean:sums.map(x=>x/count),samples:count};
  }
  function buildingLocalRecords(model){
    const list=state.exportSrc?.exportData?.buildings||[];
    const proj=state.exportSrc?.proj;
    if(!proj?.toLocal)return [];
    return list.map((b,i)=>{
      let ring=(b.outer||[]).map(([lat,lon])=>proj.toLocal(lat,lon));
      const holes=(b.holes||[]).map(h=>h.map(([lat,lon])=>proj.toLocal(lat,lon))).filter(h=>h.length>=3);
      if(ring.length>3&&Math.hypot(ring[0][0]-ring.at(-1)[0],ring[0][1]-ring.at(-1)[1])<.02)ring.pop();
      if(ring.length<3)return null;
      let x=0,y=0;for(const p of ring){x+=p[0]/ring.length;y+=p[1]/ring.length;}
      const xs=ring.map(p=>p[0]),ys=ring.map(p=>p[1]);
      return {index:i,source:b,ring,holes,center:[x,y],box:[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)],area:Math.abs(signedArea(ring))};
    }).filter(Boolean);
  }
  function signedArea(points){let a=0;for(let i=0;i<points.length;i++){const p=points[i],q=points[(i+1)%points.length];a+=p[0]*q[1]-q[0]*p[1];}return a/2;}
  function findBuildingAt(x,y,records,grid,cell,yWorld){
    const bucket=grid.get(`${Math.floor(x/cell)},${Math.floor(y/cell)}`)||[];
    let best=null,bestScore=Infinity;
    for(const b of bucket){const bb=b.box;if(x<bb[0]-.5||x>bb[2]+.5||y<bb[1]-.5||y>bb[3]+.5||!pointInRing(x,y,b.ring))continue;
      const expected=(Number(b.source.ground)||0)+(Number(b.source.minHeight)||0)+(Number(b.source.height)||0)+(Number(b.source.roofRise)||0)*.55;
      const score=Math.abs(yWorld-expected)*2+b.area*.0000001;
      if(score<bestScore){best=b;bestScore=score;}
    }
    return best;
  }
  function makeOSMRecordIndex(proj,cell=100){
    const grid=new Map();
    for(const r of osmRecords){
      const p=proj.toLocal(r.center[1],r.center[0]);r.__local=p;
      r.__ring=(r.points||[]).map(([lon,lat])=>proj.toLocal(lat,lon));
      if(r.__ring.length>3&&Math.hypot(r.__ring[0][0]-r.__ring.at(-1)[0],r.__ring[0][1]-r.__ring.at(-1)[1])<0.05)r.__ring.pop();
      r.__area=r.__ring.length>=3?Math.abs(signedArea(r.__ring)):Infinity;
      const key=`${Math.floor(p[0]/cell)},${Math.floor(p[1]/cell)}`;
      if(!grid.has(key))grid.set(key,[]);grid.get(key).push(r);
    }
    return {grid,cell};
  }
  function rawTagsForBuilding(record,index){
    if(!record||!index)return {};
    const [x,y]=record.center,c=index.cell;let contained=null,containedArea=Infinity,nearest=null,bestD=Infinity;
    for(let gx=Math.floor(x/c)-1;gx<=Math.floor(x/c)+1;gx++)for(let gy=Math.floor(y/c)-1;gy<=Math.floor(y/c)+1;gy++)for(const r of index.grid.get(`${gx},${gy}`)||[]){
      const d=Math.hypot(r.__local[0]-x,r.__local[1]-y);
      if(d<bestD){bestD=d;nearest=r;}
      if(r.__ring?.length>=3&&pointInRing(x,y,r.__ring)&&r.__area<containedArea){contained=r;containedArea=r.__area;}
    }
    // Exact outline containment is preferred; nearest-centre fallback is intentionally tight
    // to avoid assigning a neighbouring roof's tags in dense Japanese blocks.
    return (contained|| (bestD<10?nearest:null))?.tags||{};
  }
  function parseRoofColour(value){
    const v=String(value||'').trim().toLowerCase();if(!v)return null;
    const named={black:'#202020',white:'#eeeeea',grey:'#808080',gray:'#808080',darkgrey:'#55575a',darkgray:'#55575a',lightgrey:'#c7c9c8',lightgray:'#c7c9c8',silver:'#aeb5b8',red:'#a65345',darkred:'#78443c',brown:'#765b49',darkbrown:'#604b3d',green:'#71846b',blue:'#526b83',navy:'#394c60',terracotta:'#a9654e',orange:'#b97960',tile:'#765b49',concrete:'#a7a8a3',slate:'#59636a'};
    const key=v.replace(/[ _-]/g,'');if(named[key])return named[key];
    let m=v.match(/^#?([0-9a-f]{6})$/i);if(m)return '#'+m[1];m=v.match(/^#?([0-9a-f]{3})$/i);if(m)return '#'+[...m[1]].map(x=>x+x).join('');
    const c=document.createElement('canvas').getContext('2d');c.fillStyle='#010203';c.fillStyle=v;if(c.fillStyle==='#010203'&&v!=='#010203')return null;c.fillRect(0,0,1,1);const d=c.getImageData(0,0,1,1).data;return rgbHex([d[0],d[1],d[2]]);
  }
  function chooseRoofType(meta,tags,seed){
    const material=String(tags['roof:material']||tags['building:roof:material']||'').toLowerCase();
    const shape=String(tags['roof:shape']||meta?.roofShape||'flat').toLowerCase();
    if(/tile|ceramic|clay|kawara/.test(material))return 'kawara';
    if(/slate|shingle/.test(material))return 'slate';
    if(/metal|steel|zinc|tin|sheet/.test(material))return 'metal';
    if(/concrete|bitumen|asphalt|gravel|membrane|rubber/.test(material))return 'flat';
    const style=String(meta?.style||'').toLowerCase();
    if(/industrial|warehouse|factory|agriculture/.test(style))return 'metal';
    if(shape==='flat'||!shape||shape==='auto')return 'flat';
    const r=rng(seed)();
    if(/house|rowhouse|heritage|shrine/.test(style))return r<.76?'kawara':r<.9?'metal':'slate';
    return r<.58?'slate':r<.83?'metal':'kawara';
  }
  function adjustHex(hex,factor){const s=String(hex).replace('#','');const c=[0,2,4].map(i=>parseInt(s.slice(i,i+2),16));return rgbHex(c.map(v=>v*factor));}
  function createRoofCanvas(base,type,seed,extentW,extentH,requestedSize=64){
    const S=requestedSize;
    const canvas=document.createElement('canvas');canvas.width=canvas.height=S;
    const ctx=canvas.getContext('2d');
    const rand=rng(seed), b=base.map(x=>Math.round(x));
    const contrast=0.48+patternStrength*0.72;
    const shade=(f)=>rgbHex(b.map(v=>clamp(v*(1+(f-1)*contrast),0,255)));
    ctx.fillStyle=rgbHex(b);ctx.fillRect(0,0,S,S);
    if(type==='kawara'){
      const cols=clamp(Math.round(extentW/0.95),5,34),rows=clamp(Math.round(extentH/0.34),5,76);
      const cw=S/cols,rh=S/rows;
      for(let row=0;row<rows;row++){
        const off=row%2?cw*.5:0,y=row*rh;
        ctx.fillStyle=shade(.72);ctx.fillRect(0,y,S,Math.max(1,rh*.08));
        for(let col=-1;col<=cols;col++){
          const x=col*cw+off,variation=.89+rand()*.19;
          ctx.fillStyle=shade(variation);ctx.fillRect(x+1,y+rh*.10,cw-2,rh*.78);
          ctx.strokeStyle='rgba(20,25,28,.32)';ctx.lineWidth=1.6;
          ctx.beginPath();ctx.moveTo(x+cw*.12,y+rh*.12);ctx.quadraticCurveTo(x+cw*.5,y-rh*.02,x+cw*.88,y+rh*.12);ctx.stroke();
          ctx.strokeStyle='rgba(255,255,255,.24)';ctx.beginPath();ctx.moveTo(x+cw*.14,y+rh*.2);ctx.quadraticCurveTo(x+cw*.5,y+rh*.10,x+cw*.86,y+rh*.2);ctx.stroke();
          ctx.fillStyle='rgba(20,25,28,.14)';ctx.fillRect(x+cw*.92,y+rh*.12,cw*.035,rh*.65);
        }
      }
      ctx.fillStyle='rgba(255,255,255,.13)';ctx.fillRect(0,0,S,3);
    }else if(type==='metal'){
      const seams=clamp(Math.round(extentW/1.2),5,42),w=S/seams;
      for(let i=0;i<seams;i++){
        const x=i*w;
        ctx.fillStyle=shade(.94+rand()*.12);ctx.fillRect(x,0,w,S);
        ctx.fillStyle='rgba(15,22,26,.24)';ctx.fillRect(x+w*.83,0,2,S);
        ctx.fillStyle='rgba(255,255,255,.28)';ctx.fillRect(x+w*.10,0,2,S);
        for(let y=20;y<S;y+=Math.max(24,Math.round(S/10))){ctx.fillStyle='rgba(25,32,35,.27)';ctx.beginPath();ctx.arc(x+w*.5,y,1.5,0,Math.PI*2);ctx.fill();}
      }
      for(let y=0;y<S;y+=128){ctx.strokeStyle='rgba(45,52,55,.16)';ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(S,y);ctx.stroke();}
    }else if(type==='slate'){
      const cols=clamp(Math.round(extentW/0.8),5,36),rows=clamp(Math.round(extentH/0.48),4,62),cw=S/cols,rh=S/rows;
      for(let row=0;row<rows;row++)for(let col=-1;col<cols+1;col++){
        const x=col*cw+(row%2)*cw*.5,y=row*rh,v=.9+rand()*.2;
        ctx.fillStyle=shade(v);ctx.fillRect(x+1,y+1,cw-2,rh-1);
        ctx.strokeStyle='rgba(15,20,24,.32)';ctx.strokeRect(x+1,y+1,cw-2,rh-1);
        ctx.fillStyle='rgba(255,255,255,.15)';ctx.fillRect(x+2,y+2,cw-4,Math.max(1,rh*.08));
      }
    }else{
      // Flat roof: clean waterproofing membrane with restrained expansion joints; no stain or speckle layer.
      for(let x=0;x<=S;x+=clamp(S/(Math.max(2,Math.round(extentW/8))),35,120)){
        ctx.strokeStyle='rgba(25,31,34,.20)';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,S);ctx.stroke();
      }
      for(let y=0;y<=S;y+=clamp(S/(Math.max(2,Math.round(extentH/8))),35,120)){
        ctx.strokeStyle='rgba(255,255,255,.18)';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(S,y);ctx.stroke();
      }
    }
    return canvas;
  }
  function makeTextureFrom(sampleTexture,canvas,name){
    const T=sampleTexture?.constructor;
    if(!T)return null;
    const t=new T(canvas);
    t.colorSpace=sampleTexture.colorSpace||'srgb';t.wrapS=MATERIAL_CONST.repeat;t.wrapT=MATERIAL_CONST.repeat;
    t.anisotropy=Math.max(8,sampleTexture.anisotropy||1);t.generateMipmaps=true;t.name=name;t.userData ||= {};t.userData.mimeType='image/jpeg';t.needsUpdate=true;
    generatedTextures.push(t);return t;
  }
  function createPerBuildingRoofMeshes(model){
    const exports=state.exportSrc?.exportData?.buildings||[];
    const proj=state.exportSrc?.proj;
    if(!exports.length||!proj?.toLocal){status('屋根属性の対応データが見つからないため、衛星色サンプリングをスキップしました。');return;}
    const ortho=findOrthoCanvas(model);
    if(!ortho?.image){status('地表の衛星画像がないため、屋根の平均色を取得できません。Aerial imageryをAuto/Esri/GSIにして再生成してください。');return;}
    const naturalW=Number(ortho.image.width||ortho.image.naturalWidth)||1024,naturalH=Number(ortho.image.height||ortho.image.naturalHeight)||1024;
    const scale=Math.min(1,4096/Math.max(naturalW,naturalH));
    const sampleW=Math.max(1,Math.round(naturalW*scale)),sampleH=Math.max(1,Math.round(naturalH*scale));
    const sample=document.createElement('canvas');sample.width=sampleW;sample.height=sampleH;
    const sctx=sample.getContext('2d',{willReadFrequently:true});
    let pixelData;
    try{sctx.drawImage(ortho.image,0,0,sampleW,sampleH);pixelData=sctx.getImageData(0,0,sampleW,sampleH).data;}catch(e){status('衛星画像の画素を読み取れません（CORS制限）。元画像の屋根表示は維持します。');return;}
    const extent=Number(model.userData?.ground_extent_m)||Number(model.userData?.radius_m)*1.1||1000;
    const nativeSourceRes=Number(ortho.image.sourceRes||ortho.texture?.image?.sourceRes||0)||0;
    const textureResolution=Number(ortho.image.metresPerPixel||ortho.texture?.image?.metresPerPixel||0)||(2*extent/sampleW);
    const effectiveSourceRes=Math.max(nativeSourceRes,textureResolution,0.01);
    const records=buildingLocalRecords(model);
    const osmIndex=makeOSMRecordIndex(proj);
    const cell=160,grid=new Map();
    for(const b of records){
      for(let gx=Math.floor(b.box[0]/cell);gx<=Math.floor(b.box[2]/cell);gx++)for(let gy=Math.floor(b.box[1]/cell);gy<=Math.floor(b.box[3]/cell);gy++){
        const k=`${gx},${gy}`;if(!grid.has(k))grid.set(k,[]);grid.get(k).push(b);
      }
    }
    const roofObjects=[];
    model.traverse(o=>{if(o.isMesh&&o.visible&&o.name==='roofs'&&o.geometry?.attributes?.position)roofObjects.push(o);});
    if(!roofObjects.length){status('建物屋根メッシュがありません。');return;}

    // Keep unmatched / unsupported roof faces on their original satellite-photo material.
    const fallbackByObject=new Map();
    const addFallback=(obj,tri)=>{if(!fallbackByObject.has(obj))fallbackByObject.set(obj,[]);fallbackByObject.get(obj).push(tri);};
    const buckets=new Map();
    for(const obj of roofObjects){
      const g=obj.geometry,pos=g.attributes.position,idx=g.index?.array,uv=g.attributes.uv,norm=g.attributes.normal;
      const triCount=idx?idx.length/3:pos.count/3;
      for(let t=0;t<triCount;t++){
        const ids=idx?[idx[t*3],idx[t*3+1],idx[t*3+2]]:[t*3,t*3+1,t*3+2];
        const verts=ids.map(i=>({x:pos.getX(i),y:pos.getY(i),n:-pos.getZ(i),nx:norm?norm.getX(i):0,ny:norm?norm.getY(i):1,nz:norm?norm.getZ(i):0,u:uv?uv.getX(i):0,v:uv?uv.getY(i):0}));
        verts.sourceObj=obj;
        const cx=(verts[0].x+verts[1].x+verts[2].x)/3,cn=(verts[0].n+verts[1].n+verts[2].n)/3,cy=(verts[0].y+verts[1].y+verts[2].y)/3;
        const bucket=grid.get(`${Math.floor(cx/cell)},${Math.floor(cn/cell)}`)||[];
        let building=null,best=Infinity;
        for(const b of bucket){
          if(cx<b.box[0]-.5||cx>b.box[2]+.5||cn<b.box[1]-.5||cn>b.box[3]+.5||!pointInRing(cx,cn,b.ring))continue;
          const expected=(Number(b.source.ground)||0)+(Number(b.source.minHeight)||0)+(Number(b.source.height)||0)+(Number(b.source.roofRise)||0)*.5;
          const score=Math.abs(cy-expected)*2+b.area*1e-7;
          if(score<best){best=score;building=b;}
        }
        if(!building){addFallback(obj,verts);continue;}
        if(!buckets.has(building.index))buckets.set(building.index,{building,triangles:[],sourceObjects:new Set()});
        const entry=buckets.get(building.index);entry.triangles.push(verts);entry.sourceObjects.add(obj);
      }
    }

    const MAX_RETEXTURED_BUILDINGS=6000;
    const MAX_ATLAS_SIZE=2048,CELL_SIZE=(effectiveSourceRes<=.25&&buckets.size<=64)?256:(effectiveSourceRes<=.45&&buckets.size<=600)?128:64,PAD=2,INNER=CELL_SIZE-PAD*2,PAGE_CAPACITY=(MAX_ATLAS_SIZE/CELL_SIZE)**2;
    const nextPow2=n=>2**Math.ceil(Math.log2(Math.max(1,n)));
    const atlasDimensions=count=>{const columns=Math.min(MAX_ATLAS_SIZE/CELL_SIZE,nextPow2(Math.ceil(Math.sqrt(count))));const rows=nextPow2(Math.ceil(count/columns));return {columns,rows,width:columns*CELL_SIZE,height:rows*CELL_SIZE};};
    const pageGroups=new Map(),roofTypesByBuilding={},roofBuildingDetails=[],fallbackCountBefore=Array.from(fallbackByObject.values()).reduce((n,a)=>n+a.length,0);
    let converted=0,sampled=0,skippedForBudget=0;
    const entries=[...buckets.entries()];
    for(let bi=0;bi<entries.length;bi++){
      const [id,entry]=entries[bi],meta=entry.building.source;
      if(!entry.triangles.length)continue;
      if(converted>=MAX_RETEXTURED_BUILDINGS){for(const tri of entry.triangles)addFallback(tri.sourceObj||[...entry.sourceObjects][0],tri);skippedForBudget++;continue;}
      entry.samples=roofFootprintSamples(entry.building,effectiveSourceRes);
      const color=averageImageColor(pixelData,sampleW,sampleH,entry.samples,extent);
      if(!color){for(const tri of entry.triangles)addFallback(tri.sourceObj||[...entry.sourceObjects][0],tri);continue;}
      const center=entry.building.center,tag=rawTagsForBuilding(entry.building,osmIndex);
      const roofType=chooseRoofType(meta,tag,hash(`${id}:${center[0].toFixed(1)}:${center[1].toFixed(1)}`));
      let base=color.mean;
      const taggedColor=parseRoofColour(tag['roof:colour']||tag['roof:colour:rgb']);
      if(taggedColor){const h=taggedColor.replace('#','');base=[0,2,4].map(i=>parseInt(h.slice(i,i+2),16));}
      const brighter=brightColor(base,hash(`${id}:${roofType}`));
      let minX=Infinity,maxX=-Infinity,minN=Infinity,maxN=-Infinity;
      for(const tri of entry.triangles)for(const v of tri){minX=Math.min(minX,v.x);maxX=Math.max(maxX,v.x);minN=Math.min(minN,v.n);maxN=Math.max(maxN,v.n);}
      const w=Math.max(1,maxX-minX),h=Math.max(1,maxN-minN),seed=hash(`${id}|${meta.style}|${meta.roofShape}|${center.join(',')}`);
      const canvas=createRoofCanvas(brighter,roofType,seed,w,h,CELL_SIZE),isDirty=false;
      if(!pageGroups.has(roofType))pageGroups.set(roofType,[]);
      const pageList=pageGroups.get(roofType);
      let page=pageList[pageList.length-1];
      if(!page||page.entries.length>=PAGE_CAPACITY){page={entries:[],type:roofType};pageList.push(page);}
      const slot=page.entries.length;
      page.entries.push({id,entry,canvas,triangles:entry.triangles,minX,maxX,minN,maxN,w,h,roofType,base:color.mean,brightened:brighter,samples:color.samples,isDirty,meta});
      roofTypesByBuilding[id]=roofType;roofBuildingDetails.push({buildingIndex:id,roofType,satelliteMean:rgbHex(color.mean),brightened:rgbHex(brighter),samples:color.samples,dirty:isDirty,material:tag['roof:material']||null,shape:tag['roof:shape']||meta.roofShape||null});converted++;sampled+=color.samples;
    }

    const replacementMeshes=[],atlasPageInfo=[];
    for(const [roofType,pages] of pageGroups){
      for(let pageIndex=0;pageIndex<pages.length;pageIndex++){
        const page=pages[pageIndex],dims=atlasDimensions(page.entries.length),ATLAS_W=dims.width,ATLAS_H=dims.height,atlas=document.createElement('canvas');atlas.width=ATLAS_W;atlas.height=ATLAS_H;
        const ctx=atlas.getContext('2d');ctx.fillStyle='#777';ctx.fillRect(0,0,ATLAS_W,ATLAS_H);
        const posArray=[],normalArray=[],uvArray=[];
        for(let si=0;si<page.entries.length;si++){
          const item=page.entries[si],col=si%dims.columns,row=Math.floor(si/dims.columns);
          const x=col*CELL_SIZE,y=row*CELL_SIZE,src=item.canvas;
          ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
          ctx.drawImage(src,0,0,CELL_SIZE,CELL_SIZE,x+PAD,y+PAD,INNER,INNER);
          // 2 px edge gutters prevent bilinear filtering from bleeding into the neighbour tile.
          ctx.drawImage(src,0,0,CELL_SIZE,1,x+PAD,y,INNER,PAD);
          ctx.drawImage(src,0,CELL_SIZE-1,CELL_SIZE,1,x+PAD,y+PAD+INNER,INNER,PAD);
          ctx.drawImage(src,0,0,1,CELL_SIZE,x,y+PAD,PAD,INNER);
          ctx.drawImage(src,CELL_SIZE-1,0,1,CELL_SIZE,x+PAD+INNER,y+PAD,PAD,INNER);
          ctx.drawImage(src,0,0,1,1,x,y,PAD,PAD);
          ctx.drawImage(src,CELL_SIZE-1,0,1,1,x+PAD+INNER,y,PAD,PAD);
          ctx.drawImage(src,0,CELL_SIZE-1,1,1,x,y+PAD+INNER,PAD,PAD);
          ctx.drawImage(src,CELL_SIZE-1,CELL_SIZE-1,1,1,x+PAD+INNER,y+PAD+INNER,PAD,PAD);
          const u0=(x+PAD)/ATLAS_W,vTop=(y+PAD)/ATLAS_H;
          for(const tri of item.triangles)for(const v of tri){
            posArray.push(v.x,v.y,-v.n);normalArray.push(v.nx,v.ny,v.nz);
            const lu=clamp((v.x-item.minX)/item.w,0,1),lv=clamp((v.n-item.minN)/item.h,0,1);
            uvArray.push(u0+lu*INNER/ATLAS_W,1-(vTop+(1-lv)*INNER/ATLAS_H));
          }
        }
        const Geometry=roofObjects[0].geometry.constructor,PositionAttribute=roofObjects[0].geometry.attributes.position.constructor,NormalAttribute=roofObjects[0].geometry.attributes.normal?.constructor||PositionAttribute,UVAttribute=roofObjects[0].geometry.attributes.uv?.constructor||PositionAttribute;
        const geometry=new Geometry();
        geometry.setAttribute('position',new PositionAttribute(new Float32Array(posArray),3));
        geometry.setAttribute('normal',new NormalAttribute(new Float32Array(normalArray),3));
        geometry.setAttribute('uv',new UVAttribute(new Float32Array(uvArray),2));
        geometry.computeVertexNormals?.();geometry.computeBoundingSphere?.();
        const tex=makeTextureFrom(roofObjects[0].material?.map||ortho.texture,atlas,`ogw-jp-roof-atlas-${roofType}-${pageIndex}`);
        if(!tex)continue;tex.wrapS=MATERIAL_CONST.clamp;tex.wrapT=MATERIAL_CONST.clamp;
        const Material=roofObjects[0].material.constructor;
        const material=new Material({map:tex,color:0xffffff,roughness:roofType==='metal'?.58:roofType==='kawara'?.88:.94,metalness:roofType==='metal'?.22:0});
        material.name=`ogw-japan-roof-atlas-${roofType}-${pageIndex}`;generatedMaterials.push(material);
        material.userData={...(material.userData||{}),ogwJapanRoofAtlas:{roofType,buildings:page.entries.length,atlasSize:[ATLAS_W,ATLAS_H],tileSize:CELL_SIZE}};
        const mesh=new roofObjects[0].constructor(geometry,material);mesh.name='roofs';
        mesh.userData={ogwJapanRoofAtlas:{roofType,buildings:page.entries.length,atlasSize:[ATLAS_W,ATLAS_H],atlasColumns:dims.columns,atlasRows:dims.rows,tileSize:CELL_SIZE,buildingIds:page.entries.map(e=>e.id)}};
        replacementMeshes.push(mesh);generatedMeshes.push(mesh);atlasPageInfo.push({roofType,buildings:page.entries.length,width:ATLAS_W,height:ATLAS_H,columns:dims.columns,rows:dims.rows});
      }
    }

    // Rebuild any original faces that could not be tied confidently to an exported footprint,
    // or exceeded the atlas budget, using their original satellite photo material.
    for(const [obj,tris] of fallbackByObject){
      if(!tris.length)continue;
      const p=[],n=[],uv=[];
      for(const tri of tris)for(const v of tri){p.push(v.x,v.y,-v.n);n.push(v.nx,v.ny,v.nz);uv.push(v.u,v.v);}
      const Geometry=obj.geometry.constructor,PA=obj.geometry.attributes.position.constructor,NA=obj.geometry.attributes.normal?.constructor||PA,UA=obj.geometry.attributes.uv?.constructor||PA;
      const geometry=new Geometry();geometry.setAttribute('position',new PA(new Float32Array(p),3));if(n.length)geometry.setAttribute('normal',new NA(new Float32Array(n),3));if(uv.length)geometry.setAttribute('uv',new UA(new Float32Array(uv),2));geometry.computeVertexNormals?.();geometry.computeBoundingSphere?.();
      const fallback=new obj.constructor(geometry,obj.material);fallback.name='roofs';fallback.userData={ogwJapanRoofFallback:true};replacementMeshes.push(fallback);generatedMeshes.push(fallback);
    }
    if(!replacementMeshes.length){status('建物ごとの屋根再構成ができませんでした。元の衛星画像屋根を維持します。');return;}
    model.userData.__ogwRemovedRoofMeshes=roofObjects.slice();
    for(const obj of roofObjects)model.remove(obj);
    for(const m of replacementMeshes)model.add(m);
    counters.roofMeshes=roofObjects.length;counters.roofBuildings=converted;counters.sampledBuildings=sampled;
    lastRoofInfo={converted,sampled,fallbackFaces:Array.from(fallbackByObject.values()).reduce((n,a)=>n+a.length,0),initialFallbackFaces:fallbackCountBefore,skippedForBudget,atlasMeshes:replacementMeshes.length,atlasTileSize:CELL_SIZE,atlasPages:atlasPageInfo,meanSource:'terrain orthophoto; footprint interior pixels',imagery:ortho.image.label||ortho.texture?.image?.label||'selected aerial imagery',imageSize:`${sampleW}x${sampleH}`,sourceResolution_m_per_px:nativeSourceRes||null,effectiveRasterResolution_m_per_px:effectiveSourceRes,textureResolution_m_per_px:textureResolution,zoom:ortho.image.zoom??null};
    model.userData.ogwJapanRoofs={...lastRoofInfo,weathering:0,brightness,patternStrength,wallSurveyPeople:WALL_SAMPLE_SIZE,roofMaterials:roofTypesByBuilding,roofBuildingDetails};
    status(`屋根生成 ${converted}棟・${replacementMeshes.length}アトラス/残置Mesh・実効 ${effectiveSourceRes.toFixed(2)} m/px${skippedForBudget?`・上限により${skippedForBudget}棟は元画像`:''}`);
  }

  // --- Japanese exterior walls: exact 485-sample quotas, neutral siding/plaster/concrete and PBR maps ---
  const wallPaletteQuotas=(total)=>{
    const exact=WALL_PALETTE.map(x=>total*x.count/WALL_SAMPLE_SIZE),q=exact.map(Math.floor);
    let rest=total-q.reduce((a,b)=>a+b,0);
    const order=exact.map((v,i)=>({i,r:v-q[i]})).sort((a,b)=>b.r-a.r||a.i-b.i);
    for(let i=0;i<rest;i++)q[order[i%order.length].i]++;
    return q;
  };
  function clipWallUV(poly,axis,bound,keepGreater){
    if(!poly.length)return [];
    const out=[],eps=1e-8;
    const dist=p=>keepGreater?p[axis]-bound:bound-p[axis];
    const mix=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,n:a.n+(b.n-a.n)*t,u:a.u+(b.u-a.u)*t,v:a.v+(b.v-a.v)*t});
    let prev=poly[poly.length-1],dp=dist(prev),pin=dp>=-eps;
    for(const cur of poly){
      const dc=dist(cur),cin=dc>=-eps;
      if(cin!==pin){const t=dp/(dp-dc||1);out.push(mix(prev,cur,clamp(t,0,1)));}
      if(cin)out.push(cur);
      prev=cur;dp=dc;pin=cin;
    }
    return out;
  }
  function forEachWallTileTriangle(verts,callback){
    const us=verts.map(v=>v.u),vs=verts.map(v=>v.v),eps=1e-7;
    const u0=Math.floor(Math.min(...us)+eps),u1=Math.floor(Math.max(...us)-eps);
    const v0=Math.floor(Math.min(...vs)+eps),v1=Math.floor(Math.max(...vs)-eps);
    if(u1<u0||v1<v0)return true;
    const cells=(u1-u0+1)*(v1-v0+1);
    if(cells>4096)return false;
    for(let cu=u0;cu<=u1;cu++)for(let cv=v0;cv<=v1;cv++){
      let poly=clipWallUV(verts,'u',cu,true);poly=clipWallUV(poly,'u',cu+1,false);
      poly=clipWallUV(poly,'v',cv,true);poly=clipWallUV(poly,'v',cv+1,false);
      if(poly.length<3)continue;
      for(let i=1;i<poly.length-1;i++)callback(poly[0],poly[i],poly[i+1],cu,cv);
    }
    return true;
  }
  function wallRingDistance(x,y,pts){
    let best=Infinity;
    for(let i=0;i<pts.length;i++){
      const a=pts[i],b=pts[(i+1)%pts.length],dx=b[0]-a[0],dy=b[1]-a[1],l=dx*dx+dy*dy||1;
      const t=clamp(((x-a[0])*dx+(y-a[1])*dy)/l,0,1);
      best=Math.min(best,Math.hypot(x-a[0]-dx*t,y-a[1]-dy*t));
    }
    return best;
  }
  function buildWallBuildingIndex(records,cell=160){
    const grid=new Map();
    for(const b of records){
      for(let x=Math.floor((b.box[0]-5)/cell);x<=Math.floor((b.box[2]+5)/cell);x++)
        for(let y=Math.floor((b.box[1]-5)/cell);y<=Math.floor((b.box[3]+5)/cell);y++){
          const k=`${x},${y}`;if(!grid.has(k))grid.set(k,[]);grid.get(k).push(b);
        }
    }
    return {grid,cell};
  }
  function findWallBuilding(x,n,yWorld,index){
    const c=index.cell,bucket=index.grid.get(`${Math.floor(x/c)},${Math.floor(n/c)}`)||[];
    let best=null,bestScore=Infinity;
    for(const b of bucket){
      if(x<b.box[0]-5||x>b.box[2]+5||n<b.box[1]-5||n>b.box[3]+5)continue;
      const dOuter=wallRingDistance(x,n,b.ring);
      let d=dOuter;
      for(const h of b.holes||[])d=Math.min(d,wallRingDistance(x,n,h));
      if(d>3.5)continue;
      const ground=Number(b.source.ground)||0,minH=Number(b.source.minHeight)||0,height=Number(b.source.height)||8,rise=Number(b.source.roofRise)||0;
      const low=ground+minH-(minH?0:1)-1.0,high=ground+minH+height+rise+2.0;
      if(yWorld<low||yWorld>high)continue;
      const middle=ground+minH+height*.5;
      const score=d*3+Math.abs(yWorld-middle)*.055+b.area*1e-8;
      if(score<bestScore){bestScore=score;best=b;}
    }
    return best;
  }
  function wallCanUseSurveyColour(record,tags){
    const src=record.source||{},style=String(src.style|| (src.house?'house':'render')).toLowerCase();
    if(src.heritage||style==='modern'||style==='industrial'||style==='brick'||style==='stone')return false;
    const usage=String(src.usage||'').toLowerCase();
    if(/warehouse|hangar|industrial|factory|greenhouse|silo|farm building/.test(usage))return false;
    const mat=`${tags['building:material']||''} ${tags['building:facade:material']||''} ${tags['facade:material']||''} ${tags['wall:material']||''} ${tags.material||''}`.toLowerCase();
    if(/brick|stone|granite|marble|limestone|sandstone|wood|timber|glass|metal|steel|aluminium|aluminum|copper|zinc/.test(mat))return false;
    if(tags['building:colour']||tags['building:color']||tags['building:facade:colour']||tags['building:facade:color']||tags['facade:colour']||tags['wall:colour']||tags['wall:color']||tags['colour'])return false;
    return ['house','render','concrete','stone','brick',''].includes(style);
  }
  function wallPatternFor(record,seed){
    const style=String(record.source?.style||'').toLowerCase(),r=rng(seed)();
    if(style==='house')return r<.78?'siding':'stucco';
    if(style==='concrete')return 'panel';
    if(style==='stone')return r<.72?'stucco':'panel';
    return r<.42?'stucco':r<.78?'siding':'apartment';
  }
  function wallHexRgb(hex){const h=String(hex||'#ffffff').replace('#','');return [0,2,4].map(i=>parseInt(h.slice(i,i+2),16)||0);}
  function wallRgbHex(rgb){return '#'+rgb.map(v=>clamp(Math.round(v),0,255).toString(16).padStart(2,'0')).join('');}
  function wallShade(hex,amount){return wallRgbHex(wallHexRgb(hex).map(v=>v+(amount>=0?(255-v)*amount:v*amount)));}
  function makeWallCanvas(size){const c=document.createElement('canvas');c.width=c.height=size;return c;}
  function paintWallWindow(ctx,roughCtx,metalCtx,normalCtx,x,y,w,h,variant){
    const frame=variant?'#c4c9ca':'#d0d3d2';
    ctx.fillStyle='rgba(25,31,34,.18)';ctx.fillRect(x-7,y-6,w+14,h+14);
    ctx.fillStyle='#777f83';ctx.fillRect(x-4,y-4,w+8,h+8);
    ctx.fillStyle=frame;ctx.fillRect(x-3,y-3,w+6,h+6);
    const g=ctx.createLinearGradient(x,y,x+w,y+h);g.addColorStop(0,'#9baeb6');g.addColorStop(.48,variant?'#718994':'#7e949d');g.addColorStop(1,'#536c77');
    ctx.fillStyle=g;ctx.fillRect(x,y,w,h);
    ctx.fillStyle='rgba(236,244,245,.34)';ctx.beginPath();ctx.moveTo(x+w*.12,y+h*.08);ctx.lineTo(x+w*.42,y+h*.08);ctx.lineTo(x+w*.26,y+h*.88);ctx.lineTo(x+w*.08,y+h*.88);ctx.closePath();ctx.fill();
    ctx.fillStyle=frame;ctx.fillRect(x+w*.49-2,y,4,h);ctx.fillRect(x,y+h*.52-2,w,4);
    ctx.fillStyle='#aeb7ba';ctx.fillRect(x-5,y+h+2,w+10,4);
    ctx.strokeStyle='rgba(45,53,57,.65)';ctx.lineWidth=1.5;ctx.strokeRect(x,y,w,h);
    roughCtx.fillStyle='#a5a5a5';roughCtx.fillRect(x-4,y-4,w+8,h+8);roughCtx.fillStyle='#333';roughCtx.fillRect(x,y,w,h);
    metalCtx.fillStyle='#e4e4e4';metalCtx.fillRect(x-4,y-4,w+8,h+8);metalCtx.fillStyle='#000';metalCtx.fillRect(x,y,w,h);metalCtx.fillStyle='#e4e4e4';metalCtx.fillRect(x+w*.49-2,y,4,h);metalCtx.fillRect(x,y+h*.52-2,w,4);
    normalCtx.fillStyle='rgb(150,128,255)';normalCtx.fillRect(x-4,y-4,w+8,h+8);normalCtx.fillStyle='rgb(118,128,248)';normalCtx.fillRect(x,y,w,h);
    normalCtx.fillStyle='rgb(105,128,246)';normalCtx.fillRect(x+w*.49-2,y,4,h);normalCtx.fillRect(x,y+h*.52-2,w,4);
  }
  function makeJapaneseFacadeTile(palette,pattern,variant,size,strength){
    const color=makeWallCanvas(size),normal=makeWallCanvas(size),rough=makeWallCanvas(size),metal=makeWallCanvas(size);
    const c=color.getContext('2d'),n=normal.getContext('2d'),r=rough.getContext('2d'),m=metal.getContext('2d');
    n.fillStyle='rgb(128,128,255)';n.fillRect(0,0,size,size);
    const accent=palette.secondary||wallShade(palette.hex,-.10);
    const grad=c.createLinearGradient(0,0,0,size);grad.addColorStop(0,wallShade(palette.hex,.035));grad.addColorStop(.55,palette.hex);grad.addColorStop(1,wallShade(palette.hex,-.035));
    c.fillStyle=grad;c.fillRect(0,0,size,size);
    if(palette.key==='two-tone'){c.fillStyle=accent;c.fillRect(0,size*.77,size,size*.23);c.fillStyle='rgba(45,48,49,.16)';c.fillRect(0,size*.765,size,2);c.fillStyle='rgba(255,255,255,.18)';c.fillRect(0,size*.77,size,1);}
    if(pattern==='siding'){
      const step=size/8;
      for(let y=0;y<=size;y+=step){c.fillStyle=`rgba(35,42,44,${.07*strength})`;c.fillRect(0,y,size,1.5);c.fillStyle=`rgba(255,255,255,${.19*strength})`;c.fillRect(0,y+2,size,1);}
      const seam=variant?size*.72:size*.30;c.fillStyle='rgba(75,78,78,.045)';c.fillRect(seam,0,1.5,size);
      n.fillStyle='rgb(105,128,246)';for(let y=0;y<=size;y+=step)n.fillRect(0,y,size,2);
      r.fillStyle='#d8d8d8';for(let y=0;y<=size;y+=step)r.fillRect(0,y,size,1);
    }else if(pattern==='panel'){
      const x=variant?size*.62:size*.42,y=size*.52;
      c.strokeStyle='rgba(65,71,73,.17)';c.lineWidth=1.5;c.strokeRect(0,0,size-1,size-1);c.beginPath();c.moveTo(x,0);c.lineTo(x,size);c.moveTo(0,y);c.lineTo(size,y);c.stroke();
      c.strokeStyle='rgba(255,255,255,.28)';c.lineWidth=1;c.beginPath();c.moveTo(x+2,0);c.lineTo(x+2,size);c.moveTo(0,y+2);c.lineTo(size,y+2);c.stroke();
      n.strokeStyle='rgb(106,128,245)';n.lineWidth=2;n.strokeRect(0,0,size,size);n.beginPath();n.moveTo(x,0);n.lineTo(x,size);n.moveTo(0,y);n.lineTo(size,y);n.stroke();
      r.strokeStyle='#d2d2d2';r.lineWidth=2;r.strokeRect(0,0,size,size);r.beginPath();r.moveTo(x,0);r.lineTo(x,size);r.moveTo(0,y);r.lineTo(size,y);r.stroke();
    }else if(pattern==='stucco'){
      c.fillStyle=`rgba(255,255,255,${.07*strength})`;for(let y=8;y<size;y+=size/12)c.fillRect(0,y,size,1);
      c.fillStyle=`rgba(70,70,65,${.025*strength})`;for(let y=16;y<size;y+=size/10)c.fillRect(0,y,size,1);
      n.fillStyle='rgb(129,128,255)';n.fillRect(0,0,size,size);
    }else{
      const seam=size*.22;c.fillStyle='rgba(75,80,82,.055)';c.fillRect(0,seam,size,2);c.fillStyle='rgba(255,255,255,.22)';c.fillRect(0,seam+2,size,1);
      c.fillStyle='rgba(40,48,52,.07)';c.fillRect(0,size*.84,size,3);
      n.fillStyle='rgb(108,128,248)';n.fillRect(0,seam,size,2);
    }
    r.fillStyle='#e5e5e5';r.fillRect(0,0,size,size);m.fillStyle='#000';m.fillRect(0,0,size,size);
    const winW=size*(pattern==='panel'?.48:pattern==='apartment'?.50:.45),winH=size*(pattern==='siding'?.42:pattern==='apartment'?.47:.44);
    const x=(size-winW)*(variant?.58:.42),y=(size-winH)*(variant?.31:.37);
    paintWallWindow(c,r,m,n,x,y,winW,winH,variant);
    if(pattern==='apartment'&&variant){
      const yy=y+winH+size*.09;c.fillStyle='#bfc5c5';c.fillRect(x-size*.08,yy,winW+size*.16,size*.035);
      c.fillStyle='#8c969a';c.fillRect(x-size*.07,yy+size*.035,winW+size*.14,size*.012);
      n.fillStyle='rgb(105,128,246)';n.fillRect(x-size*.08,yy,winW+size*.16,size*.04);
      r.fillStyle='#bcbcbc';r.fillRect(x-size*.08,yy,winW+size*.16,size*.02);
      m.fillStyle='#aaa';m.fillRect(x-size*.08,yy,winW+size*.16,size*.025);
    }
    return {color,normal,rough,metal};
  }
  function drawAtlasTile(ctx,canvas,x,y,cell,pad){
    const inner=cell-pad*2;ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
    ctx.drawImage(canvas,0,0,canvas.width,canvas.height,x+pad,y+pad,inner,inner);
    ctx.drawImage(canvas,0,0,canvas.width,1,x+pad,y,inner,pad);
    ctx.drawImage(canvas,0,canvas.height-1,canvas.width,1,x+pad,y+pad+inner,inner,pad);
    ctx.drawImage(canvas,0,0,1,canvas.height,x,y+pad,pad,inner);
    ctx.drawImage(canvas,canvas.width-1,0,1,canvas.height,x+pad+inner,y+pad,pad,inner);
    ctx.drawImage(canvas,0,0,1,1,x,y,pad,pad);ctx.drawImage(canvas,canvas.width-1,0,1,1,x+pad+inner,y,pad,pad);
    ctx.drawImage(canvas,0,canvas.height-1,1,1,x,y+pad+inner,pad,pad);ctx.drawImage(canvas,canvas.width-1,canvas.height-1,1,1,x+pad+inner,y+pad+inner,pad,pad);
  }
  function createJapaneseWallMeshes(model){
    const exports=state.exportSrc?.exportData?.buildings||[],proj=state.exportSrc?.proj;
    if(!exports.length||!proj?.toLocal){lastWallInfo={assigned:0,reason:'building-footprints-unavailable'};model.userData.ogwJapanWalls=lastWallInfo;status('建物輪郭データがないため外壁の日本向け再構成をスキップしました。');return lastWallInfo;}
    const wallObjects=[];model.traverse(o=>{if(o.isMesh&&o.visible&&o.name==='walls'&&o.geometry?.attributes?.position)wallObjects.push(o);});
    if(!wallObjects.length){lastWallInfo={assigned:0,reason:'wall-meshes-unavailable'};model.userData.ogwJapanWalls=lastWallInfo;return lastWallInfo;}
    const records=buildingLocalRecords(model),osmIndex=makeOSMRecordIndex(proj),index=buildWallBuildingIndex(records);
    for(const b of records)b.tags=rawTagsForBuilding(b,osmIndex);
    const matchedProtected=new Set();
    const triItems=[],fallbackByObject=new Map(),usedRecords=new Map();
    const addFallback=(obj,ids)=>{
      if(!fallbackByObject.has(obj))fallbackByObject.set(obj,Object.keys(obj.geometry.attributes).reduce((o,k)=>(o[k]=[],o),{}));
      const out=fallbackByObject.get(obj),g=obj.geometry;
      for(const id of ids)for(const name of Object.keys(g.attributes)){
        const a=g.attributes[name],arr=out[name];for(let j=0;j<a.itemSize;j++)arr.push(a.array[id*a.itemSize+j]);
      }
    };
    for(const obj of wallObjects){
      if(Array.isArray(obj.material)&&obj.material.length>1)continue;
      const moved=!!(obj.position&&(Math.abs(obj.position.x)>1e-5||Math.abs(obj.position.y)>1e-5||Math.abs(obj.position.z)>1e-5))||!!(obj.scale&&(Math.abs(obj.scale.x-1)>1e-5||Math.abs(obj.scale.y-1)>1e-5||Math.abs(obj.scale.z-1)>1e-5))||!!(obj.quaternion&&(Math.abs(obj.quaternion.x)>1e-5||Math.abs(obj.quaternion.y)>1e-5||Math.abs(obj.quaternion.z)>1e-5||Math.abs(obj.quaternion.w-1)>1e-5));
      if(moved)continue;
      const mats=Array.isArray(obj.material)?obj.material:[obj.material];
      if(mats.some(m=>/shop|storefront/i.test(String(m?.name||'')))){
        const p=obj.geometry.index?.array,ct=p?p.length:obj.geometry.attributes.position.count;
        for(let i=0;i<ct;i+=3)addFallback(obj,p?[p[i],p[i+1],p[i+2]]:[i,i+1,i+2]);
        continue;
      }
      const g=obj.geometry,pos=g.attributes.position,uv=g.attributes.uv,idx=g.index?.array;
      if(!uv){const count=idx?idx.length:pos.count;for(let i=0;i<count;i+=3)addFallback(obj,idx?[idx[i],idx[i+1],idx[i+2]]:[i,i+1,i+2]);continue;}
      const triCount=(idx?idx.length:pos.count)/3;
      for(let t=0;t<triCount;t++){
        const ids=idx?[idx[t*3],idx[t*3+1],idx[t*3+2]]:[t*3,t*3+1,t*3+2];
        const verts=ids.map(id=>({id,x:pos.getX(id),y:pos.getY(id),n:-pos.getZ(id),u:uv.getX(id),v:uv.getY(id)}));
        const cx=(verts[0].x+verts[1].x+verts[2].x)/3,cn=(verts[0].n+verts[1].n+verts[2].n)/3,cy=(verts[0].y+verts[1].y+verts[2].y)/3;
        const record=findWallBuilding(cx,cn,cy,index);
        if(!record){addFallback(obj,ids);continue;}
        if(!wallCanUseSurveyColour(record,record.tags)){matchedProtected.add(record.index);addFallback(obj,ids);continue;}
        triItems.push({obj,ids,verts,record});usedRecords.set(record.index,record);
      }
    }
    const eligible=[...usedRecords.values()];
    if(!eligible.length){lastWallInfo={assigned:0,eligibleBuildings:0,protectedBuildingsMatched:matchedProtected.size,reason:'no-confident-wall-matches'};model.userData.ogwJapanWalls=lastWallInfo;status('外壁メッシュと建物輪郭を安全に対応付けできませんでした。既存外壁は変更していません。');return lastWallInfo;}
    const quotas=wallPaletteQuotas(eligible.length),ordered=eligible.slice().sort((a,b)=>hash(`${a.center[0].toFixed(2)},${a.center[1].toFixed(2)},${a.index}`)-hash(`${b.center[0].toFixed(2)},${b.center[1].toFixed(2)},${b.index}`));
    const assignments=new Map();let cursor=0;
    for(let category=0;category<quotas.length;category++)for(let j=0;j<quotas[category];j++){
      const b=ordered[cursor++],seed=hash(`${b.index}|${b.center.join(',')}|${b.source.style||''}`);
      const pattern=wallPatternFor(b,seed),variant=category%2;
      assignments.set(b.index,{palette:WALL_PALETTE[category],category,pattern,variant,seed});
    }
    const tileKeys=new Map();
    for(const a of assignments.values()){
      const key=`${a.category}|${a.pattern}|${a.variant}`;
      if(!tileKeys.has(key))tileKeys.set(key,{...a,key});
    }
    const wallSize=[128,256,512].includes(Number(wallResolution))?Number(wallResolution):256,detailSize=wallSize/2,pad=Math.max(2,Math.round(wallSize*.015)),detailPad=2;
    const nextPow2=n=>2**Math.ceil(Math.log2(Math.max(1,n))),keys=[...tileKeys.keys()];
    const maxAtlas=4096,columns=Math.min(maxAtlas/wallSize,nextPow2(Math.ceil(Math.sqrt(keys.length)))),rows=nextPow2(Math.ceil(keys.length/columns));
    if(rows*wallSize>maxAtlas){status('外壁アトラスがGPU上限を超えるため、元マテリアルを維持しました。');return lastWallInfo={assigned:0,eligibleBuildings:eligible.length,reason:'wall-atlas-exceeds-4096'};}
    const atlasW=columns*wallSize,atlasH=rows*wallSize,detailW=columns*detailSize,detailH=rows*detailSize;
    const colorAtlas=makeWallCanvas(atlasW),normalAtlas=makeWallCanvas(detailW),roughAtlas=makeWallCanvas(detailW),metalAtlas=makeWallCanvas(detailW);
    const cctx=colorAtlas.getContext('2d'),nctx=normalAtlas.getContext('2d'),rctx=roughAtlas.getContext('2d'),mctx=metalAtlas.getContext('2d');
    const keySlots=new Map();let slot=0;
    for(const [key,info] of tileKeys){
      const col=slot%columns,row=Math.floor(slot/columns),tile=makeJapaneseFacadeTile(info.palette,info.pattern,info.variant,wallSize,patternStrength);
      drawAtlasTile(cctx,tile.color,col*wallSize,row*wallSize,wallSize,pad);
      drawAtlasTile(nctx,tile.normal,col*detailSize,row*detailSize,detailSize,detailPad);
      drawAtlasTile(rctx,tile.rough,col*detailSize,row*detailSize,detailSize,detailPad);
      drawAtlasTile(mctx,tile.metal,col*detailSize,row*detailSize,detailSize,detailPad);
      keySlots.set(key,{col,row});slot++;
    }
    let template=null,sampleTexture=null;
    for(const obj of wallObjects){const mats=Array.isArray(obj.material)?obj.material:[obj.material];const m=mats.find(x=>x?.constructor);if(m){template=m;sampleTexture=m.map||null;break;}}
    sampleTexture ||= findOrthoCanvas(model)?.texture||null;
    if(!template||!sampleTexture?.constructor){lastWallInfo={assigned:0,eligibleBuildings:eligible.length,reason:'texture-or-material-constructor-unavailable'};model.userData.ogwJapanWalls=lastWallInfo;status('外壁テクスチャを作成できないため既存マテリアルを維持しました。');return lastWallInfo;}
    const colorTex=makeTextureFrom(sampleTexture,colorAtlas,'ogw-japan-wall-albedo');colorTex.wrapS=colorTex.wrapT=MATERIAL_CONST.clamp;
    const normalTex=makeTextureFrom(sampleTexture,normalAtlas,'ogw-japan-wall-normal');normalTex.wrapS=normalTex.wrapT=MATERIAL_CONST.clamp;normalTex.colorSpace='';
    const roughTex=makeTextureFrom(sampleTexture,roughAtlas,'ogw-japan-wall-roughness');roughTex.wrapS=roughTex.wrapT=MATERIAL_CONST.clamp;roughTex.colorSpace='';
    const metalTex=makeTextureFrom(sampleTexture,metalAtlas,'ogw-japan-wall-metalness');metalTex.wrapS=metalTex.wrapT=MATERIAL_CONST.clamp;metalTex.colorSpace='';
    const Material=template.constructor,material=new Material({map:colorTex,normalMap:normalTex,roughnessMap:roughTex,metalnessMap:metalTex,aoMap:roughTex,aoMapIntensity:.22,roughness:.92,metalness:1,color:0xffffff});
    material.name='ogw-japan-exterior-wall-pbr';generatedMaterials.push(material);material.userData={...(material.userData||{}),ogwJapanFacade:{surveySampleSize:WALL_SAMPLE_SIZE,assignedBuildings:eligible.length,textureResolution:wallSize,atlasSize:[atlasW,atlasH],patterns:[...new Set([...assignments.values()].map(x=>x.pattern))],maps:['albedo','normal','roughness','metalness','ambient-occlusion']}};
    if(material.normalScale?.set)material.normalScale.set(.24,.24);
    material.needsUpdate=true;
    const assignedTriangles=new Map();
    const paletteCounts=Array(WALL_PALETTE.length).fill(0),patternCounts={};
    for(const [id,a] of assignments){paletteCounts[a.category]++;patternCounts[a.pattern]=(patternCounts[a.pattern]||0)+1;}
    for(const tri of triItems){
      const a=assignments.get(tri.record.index);if(!a)continue;
      const key=`${a.category}|${a.pattern}|${a.variant}`,loc=keySlots.get(key),inner=wallSize-pad*2;
      const ok=forEachWallTileTriangle(tri.verts,(a0,a1,a2,cu,cv)=>{
        if(!assignedTriangles.has(tri.obj))assignedTriangles.set(tri.obj,{position:[],uv:[]});
        const out=assignedTriangles.get(tri.obj);
        for(const v of [a0,a1,a2]){
          out.position.push(v.x,v.y,-v.n);
          const fu=clamp(v.u-cu,0,1),fv=clamp(v.v-cv,0,1);
          out.uv.push((loc.col*wallSize+pad+fu*inner)/atlasW,1-(loc.row*wallSize+pad+(1-fv)*inner)/atlasH);
        }
      });
      if(!ok)addFallback(tri.obj,tri.ids);
    }
    const removed=[],additions=[];
    for(const obj of wallObjects){
      const p=assignedTriangles.get(obj),fallback=fallbackByObject.get(obj);
      if(!p)continue;
      const Geometry=obj.geometry.constructor,PA=obj.geometry.attributes.position.constructor,UA=obj.geometry.attributes.uv.constructor;
      const geometry=new Geometry();geometry.setAttribute('position',new PA(new Float32Array(p.position),3));geometry.setAttribute('uv',new UA(new Float32Array(p.uv),2));geometry.setAttribute('uv2',new UA(new Float32Array(p.uv),2));geometry.computeVertexNormals?.();geometry.computeBoundingSphere?.();
      const jp=new obj.constructor(geometry,material);jp.name='walls-japan';jp.userData={ogwJapanFacadeMesh:true};jp.castShadow=obj.castShadow;jp.receiveShadow=obj.receiveShadow;generatedMeshes.push(jp);additions.push(jp);
      if(fallback){
        const fg=new Geometry();
        for(const name of Object.keys(fallback)){
          const attr=obj.geometry.attributes[name],Ctor=attr.constructor;fg.setAttribute(name,new Ctor(new Float32Array(fallback[name]),attr.itemSize,attr.normalized));
        }
        fg.computeVertexNormals?.();fg.computeBoundingSphere?.();
        const fm=new obj.constructor(fg,obj.material);fm.name=obj.name;fm.castShadow=obj.castShadow;fm.receiveShadow=obj.receiveShadow;generatedMeshes.push(fm);additions.push(fm);
      }
      removed.push(obj);
    }
    if(removed.length){model.userData.__ogwRemovedWallMeshes=removed;for(const obj of removed)model.remove(obj);for(const obj of additions)model.add(obj);}
    counters.wallMeshes=removed.length;counters.wallBuildings=eligible.length;counters.wallTriangles=triItems.length;
    lastWallInfo={assignedBuildings:eligible.length,assignedTriangles:triItems.length,replacedMeshes:removed.length,protectedBuildingsMatched:matchedProtected.size,paletteSampleSize:WALL_SAMPLE_SIZE,paletteCounts:WALL_PALETTE.map((p,i)=>({key:p.key,label:p.label,targetCount:quotas[i],actualCount:paletteCounts[i],sourceCount:p.count,sourcePercent:+(p.count/WALL_SAMPLE_SIZE*100).toFixed(1),actualPercent:+(paletteCounts[i]/eligible.length*100).toFixed(2)})),patternCounts,textureResolution:wallSize,atlasSize:[atlasW,atlasH],pbrMaps:['albedo','normal','roughness','metalness','ambient-occlusion'],material:'painted siding / fine plaster / precast concrete with Japanese aluminum-sash windows'};
    model.userData.ogwJapanWalls=lastWallInfo;
    status(`日本向け外壁 ${eligible.length}棟に適用・${wallSize}px・485件比率を整数配分` );
    return lastWallInfo;
  }

  // --- polygon triangulation / mesh clipping ---
  function triangulateSimple(points){
    const pts=points.map(p=>[p[0],p[1]]);if(signedArea(pts)<0)pts.reverse();
    const ids=pts.map((_,i)=>i),tris=[];let guard=0;
    const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
    const inTri=(p,a,b,c)=>{const x=cross(a,b,p),y=cross(b,c,p),z=cross(c,a,p);return x>=-1e-8&&y>=-1e-8&&z>=-1e-8;};
    while(ids.length>3&&guard++<pts.length*pts.length){let cut=false;
      for(let i=0;i<ids.length;i++){
        const ia=ids[(i+ids.length-1)%ids.length],ib=ids[i],ic=ids[(i+1)%ids.length],a=pts[ia],b=pts[ib],c=pts[ic];
        if(cross(a,b,c)<=1e-8)continue;
        let occupied=false;for(const id of ids){if(id===ia||id===ib||id===ic)continue;if(inTri(pts[id],a,b,c)){occupied=true;break;}}
        if(occupied)continue;tris.push([a,b,c]);ids.splice(i,1);cut=true;break;
      }
      if(!cut)break;
    }
    if(ids.length===3)tris.push(ids.map(i=>pts[i]));
    return tris;
  }
  function buildPolygonGrid(tris,cell=500){
    const grid=new Map(),large=[];
    tris.forEach((tri,i)=>{
      const minX=Math.min(...tri.map(p=>p[0])),maxX=Math.max(...tri.map(p=>p[0])),minY=Math.min(...tri.map(p=>p[1])),maxY=Math.max(...tri.map(p=>p[1]));
      const t={tri,minX,maxX,minY,maxY};
      const x0=Math.floor(minX/cell),x1=Math.floor(maxX/cell),y0=Math.floor(minY/cell),y1=Math.floor(maxY/cell);
      if((x1-x0+1)*(y1-y0+1)>200){large.push(t);return;}
      for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++){const k=`${x},${y}`;if(!grid.has(k))grid.set(k,[]);grid.get(k).push(t);}
    });
    return {grid,large,cell};
  }
  function clipTriangle(subject,clip){
    let out=subject;
    const cross=(a,b,p)=>(b.x-a.x)*(p.n-a.n)-(b.n-a.n)*(p.x-a.x);
    for(let edge=0;edge<3&&out.length;edge++){
      const a={x:clip[edge][0],n:clip[edge][1]},b={x:clip[(edge+1)%3][0],n:clip[(edge+1)%3][1]};
      const input=out;out=[];let prev=input.at(-1),dp=cross(a,b,prev),pin=dp>=-1e-7;
      for(const cur of input){const dc=cross(a,b,cur),cin=dc>=-1e-7;
        if(cin!==pin){const t=dp/(dp-dc||1);out.push({x:prev.x+(cur.x-prev.x)*t,n:prev.n+(cur.n-prev.n)*t,attrs:prev.attrs.map((v,i)=>v+(cur.attrs[i]-v)*t)});}
        if(cin)out.push(cur);prev=cur;dp=dc;pin=cin;
      }
    }
    return out;
  }
  function pointOnBoundary(x,y,ring){for(let i=0;i<ring.length;i++){const a=ring[i],b=ring[(i+1)%ring.length];if(segmentsCross(a,b,[x-1e-6,y],[x+1e-6,y]))return true;}return false;}
  function clipModelToPolygon(model,worldRing){
    if(!worldRing||worldRing.length<3)return;
    const clipTris=triangulateSimple(worldRing);if(!clipTris.length)throw new Error('選択ポリゴンを三角形化できません。');
    const triGrid=buildPolygonGrid(clipTris),polyBox=[Math.min(...worldRing.map(p=>p[0])),Math.min(...worldRing.map(p=>p[1])),Math.max(...worldRing.map(p=>p[0])),Math.max(...worldRing.map(p=>p[1]))];
    const replacements=[];
    model.traverse(obj=>{
      if(!obj.isMesh||!obj.geometry?.attributes?.position)return;
      const src=obj.geometry,pos=src.attributes.position,idx=src.index?.array;
      const names=Object.keys(src.attributes),itemSizes=Object.fromEntries(names.map(k=>[k,src.attributes[k].itemSize]));
      const out=Object.fromEntries(names.map(k=>[k,[]]));
      const count=idx?idx.length/3:pos.count/3;
      const getIndex=(t,k)=>idx?idx[t*3+k]:t*3+k;
      let kept=0;
      function pushVertex(v){for(let ai=0;ai<names.length;ai++){const name=names[ai],size=itemSizes[name],arr=out[name];for(let j=0;j<size;j++)arr.push(v.attrs[ai][j]);}}
      for(let t=0;t<count;t++){
        const ids=[getIndex(t,0),getIndex(t,1),getIndex(t,2)];
        const verts=ids.map(id=>{
          const attrs=names.map(name=>{const a=src.attributes[name],v=[];for(let j=0;j<a.itemSize;j++)v.push(a.array[id*a.itemSize+j]);return v;});
          const p=attrs[names.indexOf('position')];return {x:p[0],n:-p[2],attrs};
        });
        const xs=verts.map(v=>v.x),ns=verts.map(v=>v.n),minX=Math.min(...xs),maxX=Math.max(...xs),minN=Math.min(...ns),maxN=Math.max(...ns);
        if(maxX<polyBox[0]||minX>polyBox[2]||maxN<polyBox[1]||minN>polyBox[3])continue;
        const inside=verts.map(v=>pointInRing(v.x,v.n,worldRing));
        const center=[(xs[0]+xs[1]+xs[2])/3,(ns[0]+ns[1]+ns[2])/3];
        if(inside.every(Boolean)&&pointInRing(center[0],center[1],worldRing)){
          for(const v of verts)pushVertex(v);kept++;continue;
        }
        const candidates=new Set(triGrid.large);
        const cell=triGrid.cell;
        for(let gx=Math.floor(minX/cell);gx<=Math.floor(maxX/cell);gx++)for(let gy=Math.floor(minN/cell);gy<=Math.floor(maxN/cell);gy++)for(const tri of triGrid.grid.get(`${gx},${gy}`)||[])candidates.add(tri);
        let crossed=false;
        for(let i=0;i<3&&!crossed;i++)for(let j=0;j<worldRing.length;j++)if(segmentsCross([xs[i],ns[i]],[xs[(i+1)%3],ns[(i+1)%3]],worldRing[j],worldRing[(j+1)%worldRing.length])){crossed=true;break;}
        const polygonInsideTriangle = !inside.some(Boolean) && worldRing.some(p => {
          const a=[xs[0],ns[0]],b=[xs[1],ns[1]],c=[xs[2],ns[2]];
          const cross=(u,v,w)=>(v[0]-u[0])*(w[1]-u[1])-(v[1]-u[1])*(w[0]-u[0]);
          const p1=cross(a,b,p),p2=cross(b,c,p),p3=cross(c,a,p);
          return (p1>=-1e-7&&p2>=-1e-7&&p3>=-1e-7)||(p1<=1e-7&&p2<=1e-7&&p3<=1e-7);
        });
        if(!inside.some(Boolean)&&!pointInRing(center[0],center[1],worldRing)&&!crossed&&!polygonInsideTriangle)continue;
        for(const candidate of candidates){
          if(maxX<candidate.minX||minX>candidate.maxX||maxN<candidate.minY||minN>candidate.maxY)continue;
          const poly=clipTriangle(verts,candidate.tri);
          for(let k=1;k+1<poly.length;k++){pushVertex(poly[0]);pushVertex(poly[k]);pushVertex(poly[k+1]);kept++;}
        }
      }
      if(!kept){hiddenMutations.push({obj,visible:obj.visible});obj.visible=false;return;}
      const Geometry=src.constructor,geometry=new Geometry();
      for(const name of names){const attr=src.attributes[name],Ctor=attr.constructor;geometry.setAttribute(name,new Ctor(new Float32Array(out[name]),attr.itemSize,false));}
      geometry.computeVertexNormals?.();geometry.computeBoundingSphere?.();
      replacements.push({obj,old:src,next:geometry});
    });
    for(const r of replacements){r.obj.geometry=r.next;modelMutations.push(r);counters.polygonClippedMeshes++;}
  }

  // --- model post-processing / reversible installation ---
  function restoreCurrentModel(){
    if(!currentModel)return;
    for(const m of modelMutations){try{if(m.obj.geometry!==m.old)m.obj.geometry?.dispose();m.obj.geometry=m.old;m.obj.visible=true;}catch{}}
    modelMutations.length=0;
    for(const m of generatedMeshes){if(m.parent===currentModel)currentModel.remove(m);try{m.geometry?.dispose();}catch{}}
    for(const mat of generatedMaterials){try{mat.dispose?.();}catch{}}for(const tex of generatedTextures){try{tex.dispose?.();}catch{}}
    generatedMeshes.length=0;generatedTextures.length=0;generatedMaterials.length=0;
    for(const m of hiddenMutations){try{m.obj.visible=m.visible;}catch{}}
    hiddenMutations.length=0;
    for(const m of currentModel.userData?.__ogwRemovedRoofMeshes||[])currentModel.add(m);
    for(const m of currentModel.userData?.__ogwRemovedWallMeshes||[])currentModel.add(m);
    delete currentModel.userData.__ogwRemovedRoofMeshes;delete currentModel.userData.__ogwRemovedWallMeshes;
    delete currentModel.userData.ogwJapanWalls;delete currentModel.userData.ogwJapanRoofs;delete currentModel.userData.ogwRoofCityAddon;delete currentModel.userData.ogwSelection;
    currentModel=null;
  }
  async function processModel(model){
    if(!active||!model||processing)return;
    processing=true;
    try{
      restoreCurrentModel();currentModel=model;
      counters.roofMeshes=0;counters.roofBuildings=0;counters.sampledBuildings=0;counters.dirtyRoofs=0;counters.wallMeshes=0;counters.wallBuildings=0;counters.wallTriangles=0;counters.polygonClippedMeshes=0;lastRoofInfo=null;lastWallInfo=null;
      status('衛星画像の屋根色をサンプリング中…');
      if(model.userData?.ground_extent_m && ring&&polygonMode){
        const proj=state.exportSrc?.proj;
        if(proj?.toLocal){
          const local=ring.map(([lon,lat])=>proj.toLocal(lat,lon));
          clipModelToPolygon(model,local);
          model.userData.ogwSelection={type:'Polygon',vertices:ring.length,maxRadius_m:maxRadius(),city:origin?.label||null};
        }
      }
      createJapaneseWallMeshes(model);
      createPerBuildingRoofMeshes(model);
      model.userData.ogwRoofCityAddon={version:'1.1.1',maxSelectionRadius_m:MAX_RADIUS,polygon:!!polygonMode,vertices:ring?.length||0,roofStats:lastRoofInfo,wallStats:lastWallInfo,wallPalettePeople:WALL_SAMPLE_SIZE};
    }catch(e){console.error('[OGW Roof/City] model processing failed',e);try{restoreCurrentModel();}catch(restoreError){console.error('[OGW Roof/City] restore failed',restoreError);}status('処理エラー: '+e.message+'。元のモデルへ戻しました。');}
    finally{processing=false;}
  }
  function hookModel(){
    const d=Object.getOwnPropertyDescriptor(state,'model');
    if(d&&!d.configurable){console.warn('[OGW Roof/City] state.modelをフックできません。Build後に「現在のモデルを処理」を押してください。');return;}
    let value=state.model;
    Object.defineProperty(state,'model',{configurable:true,enumerable:d?.enumerable??true,get(){return value;},set(next){value=next;if(next)setTimeout(()=>processModel(next),80);}});
    modelHooked=true;
  }

  // --- panel and extra functions ---
  function downloadGeoJSON(){
    if(!ring||ring.length<3)throw new Error('多角形を選択してください。');
    const feature={type:'Feature',properties:{name:origin?.label||'OpenGeoWorld selection',maxRadius_m:maxRadius(),roofBrightness:brightness,imagery:imagerySelect.value||'auto'},geometry:{type:'Polygon',coordinates:[closedRing(ring)]}};
    const blob=new Blob([JSON.stringify({type:'FeatureCollection',features:[feature]},null,2)],{type:'application/geo+json'});
    const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='opengeoworld-selection.geojson';a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);
  }
  async function importGeoJSON(file){
    const data=JSON.parse(await file.text());const geom=data.type==='FeatureCollection'?data.features?.[0]?.geometry:data.type==='Feature'?data.geometry:data;
    const pts=extractLargestRing(geom);if(!pts||pts.length<3)throw new Error('Polygon / MultiPolygon GeoJSONを選択してください。');
    if(!origin){const lon=pts.reduce((s,p)=>s+p[0],0)/pts.length,lat=pts.reduce((s,p)=>s+p[1],0)/pts.length;setOrigin(lat,lon,'Imported polygon');}
    const max=Math.max(...pts.map(([lon,lat])=>Math.hypot(...localPoint(lon,lat))));
    if(max>MAX_RADIUS)throw new Error('このポリゴンは中心から100 kmを超えています。');
    activatePolygon(simplifyGeoRing(pts,MAX_VERTICES));
    const bounds=ring.reduce((b,p)=>b.extend(p),new maplibregl.LngLatBounds(ring[0],ring[0]));map.fitBounds(bounds,{padding:50,maxZoom:14});
  }
  function fitSelection(){
    const pts=polygonMode&&ring?ring:circleRing(origin,currentRadius(),64);
    const b=pts.reduce((v,p)=>v.extend(p),new maplibregl.LngLatBounds(pts[0],pts[0]));map.fitBounds(b,{padding:60,maxZoom:15,duration:650});
  }
  function makePanel(){
    document.getElementById('__ogw_roof_city_panel')?.remove();
    const p=document.createElement('section');p.id='__ogw_roof_city_panel';
    p.style.cssText='position:fixed;right:12px;bottom:12px;z-index:2147483000;width:min(360px,calc(100vw - 24px));max-height:82vh;overflow:auto;padding:12px;background:rgba(18,24,29,.97);color:#f3f5f4;border:1px solid #59636a;border-radius:12px;box-shadow:0 8px 32px #0009;font:13px/1.45 system-ui,sans-serif';
    p.innerHTML=`<div style="display:flex;align-items:center;gap:8px"><b style="flex:1;font-size:14px">OpenGeoWorld · Roof & City</b><button data-hide style="padding:3px 8px;border:0;border-radius:5px">×</button></div>
      <div style="margin-top:9px;padding:8px;background:#2b343a;border-radius:7px"><b>地域選択（最大100 km）</b>
        <div data-area-info style="margin:5px 0;color:#cbd6dc">円形選択</div>
        <label style="display:block;margin:5px 0">半径 / 多角形の最大距離 <output data-radius>${fmtDistance(currentRadius())}</output></label>
        <input data-radius-range type="range" min="100" max="100000" step="100" value="${currentRadius()}" style="width:100%">
        <div style="display:flex;gap:5px;margin-top:7px;flex-wrap:wrap">
          <button data-circle>円形</button><button data-poly>多角形を編集</button><button data-add-vertex>頂点を追加</button><button data-remove-vertex>最後を削除</button><button data-undo>元に戻す</button><button data-redo>やり直す</button>
        </div>
        <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:6px"><button data-preset="1000">1 km</button><button data-preset="5000">5 km</button><button data-preset="10000">10 km</button><button data-preset="25000">25 km</button><button data-preset="50000">50 km</button><button data-preset="100000">100 km</button></div>
        <div style="display:flex;gap:5px;margin-top:6px"><button data-fit style="flex:1">範囲に合わせる</button><button data-export style="flex:1">GeoJSON保存</button><label style="flex:1;text-align:center;background:#46545d;padding:5px;border-radius:5px;cursor:pointer">GeoJSON読込<input data-import type="file" accept=".json,.geojson,application/geo+json" hidden></label></div>
      </div>
      <div style="margin-top:8px;padding:8px;background:#2b343a;border-radius:7px"><b>都市単位で取得</b><div style="display:flex;gap:5px;margin-top:6px"><input data-city placeholder="例: 豊中市 / Osaka" style="min-width:0;flex:1;padding:7px;border-radius:5px;border:1px solid #68747c;background:#1d252a;color:white"><button data-city-search>都市検索</button></div><select data-city-results size=3 style="width:100%;margin-top:6px;background:#1d252a;color:white;border:1px solid #68747c;border-radius:5px;padding:5px"></select><button data-city-apply style="width:100%;margin-top:5px;padding:7px;background:#566b75;color:#fff;border:0;border-radius:5px">選択した都市境界を適用</button><small style="color:#bfcbd1">Nominatimの行政境界ポリゴン候補を表示。中心から100 kmを超える都市は区・町などに分けて指定してください。</small></div>
      <div style="margin-top:8px;padding:8px;background:#2b343a;border-radius:7px"><b>日本向け外壁・PBRマテリアル</b>
        <label style="display:block;margin-top:6px">外壁テクスチャ解像度 <select data-wall-res style="width:100%;padding:6px;background:#1d252a;color:white;border:1px solid #68747c;border-radius:5px"><option value="128">128 px（軽量）</option><option value="256" selected>256 px（標準）</option><option value="512">512 px（高精細・メモリ使用増）</option></select></label>
        <div style="margin-top:6px;color:#cbd6dc">日本の一般的な塗装サイディング・左官・コンクリートパネル＋アルミサッシ窓。塗装対象棟数へ485件比率で整数配分：クリーム113(23.3%)、白110(22.7%)、グレージュ47(9.7%)、ベージュ42(8.7%)、薄灰40(8.2%)、茶34(7.0%)、2色33(6.8%)、濃灰23(4.7%)、緑20(4.1%)、青19(3.9%)、テラコッタ4(0.8%)。</div><small style="color:#aeb9bf">明示された色・レンガ・石・木・ガラス・金属は保持し、塗装系の建物だけを配分対象にします。</small>
        <button data-wall-now style="width:100%;margin-top:8px;padding:8px;background:#cbdedb;color:#17232a;border:0;border-radius:6px;font-weight:700">外壁マテリアルを現在のモデルに適用</button>
      </div>
      <div style="margin-top:8px;padding:8px;background:#2b343a;border-radius:7px"><b>屋根テクスチャ生成</b>
        <label style="display:block;margin-top:6px">衛星画像 <select data-imagery style="width:100%;padding:6px;background:#1d252a;color:white;border:1px solid #68747c;border-radius:5px"><option value="auto">Auto（日本はEsri / GSI比較）</option><option value="gsi">国土地理院</option><option value="esri">Esri World Imagery</option><option value="s2">Sentinel-2</option><option value="none">画像なし</option></select></label>
        <label style="display:block;margin-top:6px">衛星平均色からの明るさ <output data-bright-label>${Math.round(brightness*100)}%</output></label><input data-bright type="range" min="0" max="18" step="1" value="${brightness*100}" style="width:100%">
        <label style="display:block;margin-top:6px">屋根模様の強さ <output data-pattern-label>${Math.round(patternStrength*100)}%</output></label><input data-pattern type="range" min="10" max="100" step="5" value="${patternStrength*100}" style="width:100%">
        <button data-roof-now style="width:100%;margin-top:8px;padding:8px;background:#d6e4e9;color:#17232a;border:0;border-radius:6px;font-weight:700">現在のモデルに屋根生成を適用</button>
      </div>
      <div style="display:flex;gap:6px;margin-top:8px"><button data-build style="flex:1;padding:9px;background:#1e82c8;color:white;border:0;border-radius:7px;font-weight:700">この範囲で3D再生成</button><button data-stat style="padding:9px;background:#46545d;color:white;border:0;border-radius:7px">状態</button></div>
      <div data-status style="margin-top:8px;padding:8px;background:#303b42;border-radius:6px;color:#dae4e8;min-height:35px">準備完了。円形・多角形・都市境界を選択できます。</div><button data-report style="width:100%;margin-top:6px;padding:7px;background:#46545d;color:white;border:0;border-radius:6px">外壁・屋根レポートJSONを保存</button>
      <small style="display:block;color:#aeb9bf;margin-top:6px">屋根タイルは衛星画像の実解像度と棟数に応じて64/128/256pxを自動選択し、粗い画像を高解像度に見せかけません。実解像度はレポートに記録します。100 km級では画像が粗くなり、Overpassのタイムアウトも起こり得ます。</small>`;
    document.body.appendChild(p);panel=p;
    ensureLauncher();p.querySelector('[data-hide]').onclick=()=>{p.style.display='none';launcher.style.display='block';};
    p.querySelector('[data-radius-range]').addEventListener('input',e=>{radiusInput.value=e.target.value;radiusInput.dispatchEvent(new Event('input',{bubbles:true}));p.querySelector('[data-radius]').textContent=fmtDistance(currentRadius());});
    p.querySelector('[data-circle]').onclick=()=>deactivatePolygon();
    p.querySelector('[data-poly]').onclick=()=>activatePolygon();
    p.querySelector('[data-add-vertex]').onclick=()=>{if(!polygonMode)activatePolygon();addVertexArmed=true;refreshPanel();status('地図上をクリックすると頂点を追加します。');};
    p.querySelector('[data-remove-vertex]').onclick=removeLastVertex;
    p.querySelector('[data-undo]').onclick=undoPolygon;p.querySelector('[data-redo]').onclick=redoPolygon;
    p.querySelector('[data-report]').onclick=()=>{if(!state.model?.userData?.ogwRoofCityAddon){status('生成レポートがありません。先にモデルを生成してください。');return;}const payload={createdAt:new Date().toISOString(),origin,selection:{mode:polygonMode?'polygon':'circle',vertices:ring||null,radius_m:polygonMode?maxRadius():currentRadius()},roof:state.model.userData.ogwJapanRoofs||null,walls:state.model.userData.ogwJapanWalls||null,addon:state.model.userData.ogwRoofCityAddon,counters:{...counters},survey:{people:WALL_SAMPLE_SIZE,counts:WALL_PALETTE.map(x=>({key:x.key,label:x.label,count:x.count,hex:x.hex,secondary:x.secondary||null}))}};const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='opengeoworld-roof-report.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1200);};
    p.querySelectorAll('[data-preset]').forEach(b=>b.onclick=()=>{const v=Number(b.dataset.preset);if(polygonMode)scaleRing(v);else{radiusInput.value=String(v);radiusInput.dispatchEvent(new Event('input',{bubbles:true}));}p.querySelector('[data-radius]').textContent=fmtDistance(currentRadius());});
    p.querySelector('[data-fit]').onclick=fitSelection;
    p.querySelector('[data-export]').onclick=()=>{try{downloadGeoJSON();}catch(e){status(e.message);}};
    p.querySelector('[data-import]').onchange=async e=>{const f=e.target.files?.[0];if(f)try{await importGeoJSON(f);}catch(err){status(err.message);}};
    p.querySelector('[data-city-search]').onclick=async()=>{try{await searchCity(p.querySelector('[data-city]').value);}catch(e){status('都市検索失敗: '+e.message);}};
    p.querySelector('[data-city-apply]').onclick=()=>{try{applyCityMatch(Number(p.querySelector('[data-city-results]').value)||0);}catch(e){status('都市適用失敗: '+e.message);}};
    p.querySelector('[data-city]').addEventListener('keydown',e=>{if(e.key==='Enter')p.querySelector('[data-city-search]').click();});
    p.querySelector('[data-imagery]').value=imagerySelect.value||'auto';
    p.querySelector('[data-imagery]').addEventListener('change',e=>{imagerySelect.value=e.target.value;imagerySelect.dispatchEvent(new Event('change',{bubbles:true}));status('衛星画像を '+e.target.value+' に設定。Build時に取得します。');});
    p.querySelector('[data-bright]').oninput=e=>{brightness=Number(e.target.value)/100;p.querySelector('[data-bright-label]').textContent=e.target.value+'%';};
    p.querySelector('[data-pattern]').oninput=e=>{patternStrength=Number(e.target.value)/100;p.querySelector('[data-pattern-label]').textContent=e.target.value+'%';};
    p.querySelector('[data-wall-res]').value=String(wallResolution);
    p.querySelector('[data-wall-res]').onchange=e=>{wallResolution=[128,256,512].includes(Number(e.target.value))?Number(e.target.value):256;status(`外壁テクスチャを ${wallResolution}px に設定しました。適用ボタンで反映します。`);};
    p.querySelector('[data-wall-now]').onclick=()=>{if(state.model)processModel(state.model);else status('先に3Dモデルを生成してください。');};
    p.querySelector('[data-roof-now]').onclick=()=>{if(state.model)processModel(state.model);else status('先に3Dモデルを生成してください。');};
    p.querySelector('[data-build]').onclick=()=>{
      if(!state.picked){status('先に地図上で中心地点を選んでください。');return;}
      if(polygonMode&&!isSimple(ring)){status('多角形の頂点が交差しています。修正してください。');return;}
      if(maxRadius(polygonMode?ring:circleRing(origin,currentRadius()))>MAX_RADIUS+2){status('選択範囲が100 kmを超えています。');return;}
      // OpenGeoWorld's own data cache is keyed by centre + radius, not by polygon shape or imagery.
      // Force its normal start-over path so a circle/older polygon result is never reused for a new ring.
      if(currentModel)restoreCurrentModel();
      const buildingSource=$('buildingsSrc');if(buildingSource){buildingSource.value='osm';buildingSource.dispatchEvent(new Event('change',{bubbles:true}));}
      APP.goStep(2);APP.goStep(1);APP.goStep(2);
      setTimeout(()=>$('build')?.click(),160);
      status('既存キャッシュを消去。OSM建物を再取得し、日本向け外壁材質・485件比率・衛星色屋根・境界クリップを適用します。');
    };
  }

  // Restore helper. Original roof meshes are kept rather than disposed, so Stop can revert them.
  function stop(){
    if(!active)return;active=false;
    if(window.fetch!==originalFetch)window.fetch=originalFetch;
    if(Response.prototype.json===jsonWrapper)Response.prototype.json=originalJson;
    if(modelHooked){const value=state.model;try{if(originalModelDescriptor){if('value'in originalModelDescriptor)Object.defineProperty(state,'model',{...originalModelDescriptor,value});else Object.defineProperty(state,'model',originalModelDescriptor);}else{delete state.model;state.model=value;}}catch{}}
    if(currentModel){
      for(const m of modelMutations){try{if(m.obj.geometry!==m.old)m.obj.geometry?.dispose();m.obj.geometry=m.old;m.obj.visible=true;}catch{}}
      for(const m of generatedMeshes){try{currentModel.remove(m);m.geometry?.dispose();}catch{}}
      for(const mat of generatedMaterials){try{mat.dispose?.();}catch{}}for(const tex of generatedTextures){try{tex.dispose?.();}catch{}}
      for(const m of hiddenMutations){try{m.obj.visible=m.visible;}catch{}}
      for(const m of currentModel.userData?.__ogwRemovedRoofMeshes||[])currentModel.add(m);
      for(const m of currentModel.userData?.__ogwRemovedWallMeshes||[])currentModel.add(m);
      delete currentModel.userData.__ogwRemovedRoofMeshes;delete currentModel.userData.__ogwRemovedWallMeshes;
      delete currentModel.userData.ogwJapanWalls;delete currentModel.userData.ogwJapanRoofs;delete currentModel.userData.ogwRoofCityAddon;delete currentModel.userData.ogwSelection;
    }
    generatedMeshes.length=0;modelMutations.length=0;hiddenMutations.length=0;generatedTextures.length=0;generatedMaterials.length=0;osmRecords.length=0;osmRecordIds.clear();
    clearMarkers();document.getElementById('__ogw_roof_city_panel')?.remove();document.getElementById('__ogw_roof_city_launcher')?.remove();
    radiusInput.min=originalRadius.min;radiusInput.max=originalRadius.max;radiusInput.step=originalRadius.step;radiusInput.value=originalRadius.value;
    polygonMode=false;ring=null;addVertexArmed=false;lastAddedVertex=null;
    if(map.getSource(MAP_SOURCE))map.getSource(MAP_SOURCE).setData(featureForSelection());
    delete window.__OGW_ROOF_CITY__;
    console.info('[OGW Roof/City] 停止しました。通信フック・モデル材質・メッシュを復元しました。');
  }

  function ensureLauncher(){
    if(launcher?.isConnected)return launcher;
    launcher=document.getElementById('__ogw_roof_city_launcher');
    if(!launcher){launcher=document.createElement('button');launcher.id='__ogw_roof_city_launcher';launcher.type='button';launcher.textContent='OGW';launcher.title='OpenGeoWorldパネルを再表示';launcher.style.cssText='position:fixed;right:14px;bottom:14px;z-index:2147483001;border:1px solid #8da5ad;border-radius:999px;padding:11px 16px;background:#17252c;color:#fff;font:700 13px system-ui,sans-serif;box-shadow:0 4px 18px #0008;cursor:pointer;display:none';launcher.onclick=()=>{if(!panel?.isConnected)makePanel();panel.style.display='block';launcher.style.display='none';};document.body.appendChild(launcher);}return launcher;
  }
  const api={
    version:'1.1.1',
    show(){if(!panel?.isConnected)makePanel();panel.style.display='block';if(launcher)launcher.style.display='none';return true;},
    hide(){if(panel)panel.style.display='none';ensureLauncher().style.display='block';return true;},
    setCircle(r){deactivatePolygon();radiusInput.value=String(clamp(r,100,MAX_RADIUS));radiusInput.dispatchEvent(new Event('input',{bubbles:true}));},
    setPolygon(points){activatePolygon(points);},
    searchCity,applyCityMatch,
    addVertex,removeLastVertex,undoPolygon,redoPolygon,
    applyRoofs:()=>state.model?processModel(state.model):null,
    applyWalls:()=>state.model?processModel(state.model):null,
    setWallResolution(v){wallResolution=[128,256,512].includes(Number(v))?Number(v):256;if(panel?.querySelector('[data-wall-res]'))panel.querySelector('[data-wall-res]').value=String(wallResolution);return wallResolution;},
    setRoofBrightness(v){brightness=clamp(Number(v),0,.18);return brightness;},
    setDirtChance(){return 0;},
    setPatternStrength(v){patternStrength=clamp(Number(v),.1,1);return patternStrength;},
    status:()=>({active,origin,mode:polygonMode?'polygon':'circle',vertices:ring?.length||0,radius_m:polygonMode?maxRadius():currentRadius(),roof:lastRoofInfo,walls:lastWallInfo,counters:{...counters},palettePeople:WALL_SAMPLE_SIZE,wallResolution,osmRoofTagRecords:osmRecords.length,undoSteps:polygonUndo.length,redoSteps:polygonRedo.length}),
    stop,
  };
  window.__OGW_ROOF_CITY__=api;

  hookModel();
  makePanel();
  if(state.picked)origin={...state.picked};
  drawSelection();refreshPanel();
  console.info('[OGW Roof/City] Installed.',api.status());
  console.info('[OGW Roof/City] 100 km max · editable polygons · city boundaries · Japanese facade palette/PBR · satellite-colour roofs · hide/show panel.');
})();
