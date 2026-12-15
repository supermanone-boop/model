// OpenGeoWorld Mega Add-on: bounded, multi-resolution OpenStreetMap vector-tile fetcher.
// Based on the OpenGeoWorld / OpenMapTiles MVT decoder. Keeps the original data contract,
// but replaces the fixed z14 + Promise.all(all tiles) strategy with batched streamed parsing.
import { vectorTiles } from './basemap.js';

let tileUrl = null;
let tileProvider = null;
export let VECTOR_TILES_ATTRIBUTION = 'OpenStreetMap data from OpenFreeMap vector tiles (OpenMapTiles schema) – © OpenStreetMap contributors (ODbL)';

const MAX_OUTER_TILES = 220;
const MAX_CORE_TILES = 128;
const MAX_PARALLEL = 6;
const CORE_RADIUS_M = 8000;
const MIN_ZOOM = 7;
const MAX_ZOOM = 14;
const MAX_MERCATOR_LAT = 85.05112878;

// ---- Minimal protobuf / Mapbox Vector Tile decoder ----
function reader(buf) {
  const b = new Uint8Array(buf);
  let pos = 0;
  const varint = () => {
    let v = 0, mul = 1, byte;
    do {
      if (pos >= b.length) throw new Error('vector tile: truncated varint');
      byte = b[pos++]; v += (byte & 0x7f) * mul; mul *= 128;
    } while (byte & 0x80);
    return v;
  };
  return {
    get pos() { return pos; }, end: b.length, varint,
    skip(wire) {
      if (wire === 0) varint();
      else if (wire === 1) pos += 8;
      else if (wire === 2) pos += varint();
      else if (wire === 5) pos += 4;
      else throw new Error('vector tile: unknown wire type ' + wire);
      if (pos > b.length) throw new Error('vector tile: truncated field');
    },
    bytes() { const n = varint(); const s = b.subarray(pos, pos + n); pos += n; if (pos > b.length) throw new Error('vector tile: truncated bytes'); return s; },
    fixed32f() { const v = new DataView(b.buffer, b.byteOffset + pos, 4).getFloat32(0, true); pos += 4; return v; },
    fixed64f() { const v = new DataView(b.buffer, b.byteOffset + pos, 8).getFloat64(0, true); pos += 8; return v; },
  };
}
const utf8 = new TextDecoder();
const zigzag = (n) => (n % 2 ? -(n + 1) / 2 : n / 2);
function readValue(bytes) {
  const r = reader(bytes); let v = null;
  while (r.pos < r.end) {
    const tag = r.varint(), f = tag >> 3, w = tag & 7;
    if (f === 1) v = utf8.decode(r.bytes());
    else if (f === 2) v = r.fixed32f();
    else if (f === 3) v = r.fixed64f();
    else if (f === 4 || f === 5) v = r.varint();
    else if (f === 6) v = zigzag(r.varint());
    else if (f === 7) v = !!r.varint();
    else r.skip(w);
  }
  return v;
}
function packed(bytes) { const r = reader(bytes), out = []; while (r.pos < r.end) out.push(r.varint()); return out; }
function decodeGeometry(cmds) {
  const lines = []; let x = 0, y = 0, line = null;
  for (let i = 0; i < cmds.length;) {
    const c = cmds[i++], id = c & 7, count = c >> 3;
    if (id === 1 || id === 2) {
      for (let k = 0; k < count; k++) {
        x += zigzag(cmds[i++]); y += zigzag(cmds[i++]);
        if (id === 1) { line = []; lines.push(line); }
        if (!line) throw new Error('vector tile: LineTo before MoveTo');
        line.push([x, y]);
      }
    } else if (id !== 7) throw new Error('vector tile: invalid geometry command');
  }
  return lines;
}
function decodeTile(buf, wanted) {
  const layers = {}, r = reader(buf);
  while (r.pos < r.end) {
    const tag = r.varint();
    if (tag >> 3 !== 3) { r.skip(tag & 7); continue; }
    const lr = reader(r.bytes()); let name = '', extent = 4096;
    const keys = [], values = [], raw = [];
    while (lr.pos < lr.end) {
      const t = lr.varint(), f = t >> 3;
      if (f === 1) name = utf8.decode(lr.bytes());
      else if (f === 2) raw.push(lr.bytes());
      else if (f === 3) keys.push(utf8.decode(lr.bytes()));
      else if (f === 4) values.push(readValue(lr.bytes()));
      else if (f === 5) extent = lr.varint();
      else lr.skip(t & 7);
    }
    if (!wanted.includes(name)) continue;
    const features = raw.map((fb) => {
      const fr = reader(fb); let type = 0, tags = [], geometry = [];
      while (fr.pos < fr.end) {
        const t = fr.varint(), f = t >> 3;
        if (f === 2) tags = packed(fr.bytes());
        else if (f === 3) type = fr.varint();
        else if (f === 4) geometry = packed(fr.bytes());
        else fr.skip(t & 7);
      }
      const props = {};
      for (let i = 0; i + 1 < tags.length; i += 2) props[keys[tags[i]]] = values[tags[i + 1]];
      return { type, props, geom: decodeGeometry(geometry) };
    });
    layers[name] = { extent, features };
  }
  return layers;
}

// ---- Tile-local geometry clipping: preserve seam flags so the mesher does not create tile walls. ----
const ringArea = (r) => { let s = 0; for (let i = 0; i < r.length; i++) { const [x1, y1] = r[i], [x2, y2] = r[(i + 1) % r.length]; s += x1 * y2 - x2 * y1; } return s / 2; };
function polygons(rings) {
  const out = [];
  for (const r of rings) {
    if (r.length < 3) continue;
    const a = ringArea(r);
    if (a > 0) out.push({ outer: r, holes: [] });
    else if (a < 0 && out.length) out[out.length - 1].holes.push(r);
  }
  return out;
}
function clipRing(ring, E) {
  let out = ring.map((p) => [p[0], p[1]]);
  for (const [ax, v, keep] of [[0, 0, 1], [0, E, -1], [1, 0, 1], [1, E, -1]]) {
    const inp = out; out = []; if (!inp.length) break;
    for (let i = 0; i < inp.length; i++) {
      const a = inp[i], b = inp[(i + 1) % inp.length];
      const ina = (a[ax] - v) * keep >= 0, inb = (b[ax] - v) * keep >= 0;
      if (ina) out.push(a);
      if (ina !== inb) {
        const den = b[ax] - a[ax]; if (Math.abs(den) < 1e-12) continue;
        const t = (v - a[ax]) / den;
        const p = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]; p[ax] = v; out.push(p);
      }
    }
  }
  const on = (p, q) => (p[0] === q[0] && (p[0] === 0 || p[0] === E)) || (p[1] === q[1] && (p[1] === 0 || p[1] === E));
  for (let i = 0; i < out.length; i++) if (out.length > 1 && on(out[i], out[(i + 1) % out.length])) out[i].seam = true;
  return out;
}
function clipLine(line, E) {
  const pieces = []; let cur = null;
  for (let i = 0; i < line.length - 1; i++) {
    const [x0, y0] = line[i], [x1, y1] = line[i + 1];
    let t0 = 0, t1 = 1; const dx = x1 - x0, dy = y1 - y0; let ok = true;
    for (const [p, q] of [[-dx, x0], [dx, E - x0], [-dy, y0], [dy, E - y0]]) {
      if (p === 0) { if (q < 0) { ok = false; break; } continue; }
      const t = q / p;
      if (p < 0) { if (t > t1) { ok = false; break; } if (t > t0) t0 = t; }
      else { if (t < t0) { ok = false; break; } if (t < t1) t1 = t; }
    }
    if (!ok) { cur = null; continue; }
    const a = [x0 + t0 * dx, y0 + t0 * dy], b = [x0 + t1 * dx, y0 + t1 * dy];
    if (!cur || t0 > 0) { cur = [a]; pieces.push(cur); }
    cur.push(b); if (t1 < 1) cur = null;
  }
  return pieces.filter((p) => p.length >= 2);
}

const clampLat = (lat) => Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
const lon2x = (lon, z) => ((lon + 180) / 360) * 2 ** z;
const lat2y = (lat, z) => (1 - Math.asinh(Math.tan(clampLat(lat) * Math.PI / 180)) / Math.PI) / 2 * 2 ** z;
const x2lon = (x, z) => x / 2 ** z * 360 - 180;
const y2lat = (y, z) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / 2 ** z))) * 180 / Math.PI;
const LEFT_HAND = [[49.8, -10.7, 60.9, 1.8], [24, 122.9, 45.6, 146], [-44, 112, -10, 154], [-47.5, 166, -34, 179], [6, 68, 36, 92], [-35, 16, -22, 33], [-11, 95, 6, 141], [1, 99.5, 7.5, 119.5], [5.5, 97.3, 20.5, 105.7], [-21, 55, -19.9, 63.6]];
const leftHand = (lat, lon) => LEFT_HAND.some(([a, b, c, d]) => lat >= a && lat <= c && lon >= b && lon <= d);
const ROAD_WIDTH = { motorway: 14, trunk: 12, primary: 10, secondary: 8, tertiary: 7, minor: 6, service: 4, busway: 6, track: 3, path: 1.8, raceway: 0 };

async function ensureTileProvider() {
  if (tileUrl) return;
  const t = await vectorTiles();
  tileUrl = t.url; tileProvider = t.provider || 'openfreemap';
  if (tileProvider === 'carto') VECTOR_TILES_ATTRIBUTION = VECTOR_TILES_ATTRIBUTION.replace('OpenFreeMap vector tiles', 'CARTO vector tiles (OpenFreeMap blocked by the browser)');
}
async function tileBytes(z, x, y) {
  await ensureTileProvider();
  const n = 2 ** z;
  const wrappedX = ((x % n) + n) % n;
  const url = tileUrl.replace('{z}', z).replace('{x}', wrappedX).replace('{y}', y);
  const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (r.status === 204 || r.status === 404) return null;
  if (!r.ok) throw new Error(`vector tile ${z}/${x}/${y}: HTTP ${r.status}`);
  let buf = await r.arrayBuffer();
  if (buf.byteLength >= 2) {
    const head = new Uint8Array(buf, 0, 2);
    if (head[0] === 0x1f && head[1] === 0x8b) buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }
  return buf;
}
function tileRange(lat, lon, radius, z) {
  const d = radius * 1.15 / 111320;
  const cos = Math.max(0.12, Math.cos(lat * Math.PI / 180));
  const dl = Math.min(180, d / cos);
  // Keep unwrapped tile x indices across the antimeridian; tileBytes wraps them to the
  // provider's [0, 2^z) range, while geometry conversion retains the local world copy.
  const x0 = Math.floor(lon2x(lon - dl, z));
  const x1 = Math.floor(lon2x(lon + dl, z));
  const y0 = Math.max(0, Math.floor(lat2y(clampLat(lat + d), z)));
  const y1 = Math.min(2 ** z - 1, Math.floor(lat2y(clampLat(lat - d), z)));
  return { x0, x1, y0, y1, count: (x1 - x0 + 1) * (y1 - y0 + 1) };
}
function chooseZoom(lat, lon, radius, budget, preferred = MAX_ZOOM) {
  for (let z = preferred; z >= MIN_ZOOM; z--) if (tileRange(lat, lon, radius, z).count <= budget) return z;
  return MIN_ZOOM;
}
const haversine = (a, b, c, d) => {
  const r = Math.PI / 180, p1 = a * r, p2 = c * r, dp = (c - a) * r, dl = (d - b) * r;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 6371008.8 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
};
function inCore(point, centre, radius) { return radius > 0 && haversine(point[0], point[1], centre.lat, centre.lon) < radius; }
function ringCentre(ring) {
  let lat = 0, lon = 0; for (const p of ring) { lat += p[0]; lon += p[1]; }
  return [lat / ring.length, lon / ring.length];
}
function inRing(lat, lon, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [yi, xi] = ring[i], [yj, xj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/**
 * Returns OpenMapTiles-compatible data for OpenGeoWorld. For wide selections it fetches a bounded
 * low-zoom regional shell plus a high-detail centre core (where tile budget allows). Requests are
 * processed in small concurrent batches; it never creates a Promise for every tile at once.
 */
export async function fetchOSMVectorTiles(lat, lon, radius, log = () => {}) {
  const out = { buildings: [], roads: [], rails: [], water: [], vegetation: [], tileStats: null };
  const heritage = [], outlines = [];
  const left = leftHand(lat, lon);
  const coreRadius = radius > CORE_RADIUS_M ? Math.min(CORE_RADIUS_M, radius * 0.9) : 0;
  const outerZoom = chooseZoom(lat, lon, radius, MAX_OUTER_TILES, radius > CORE_RADIUS_M ? 12 : MAX_ZOOM);
  const outerRange = tileRange(lat, lon, radius, outerZoom);
  const coreZoom = coreRadius ? chooseZoom(lat, lon, coreRadius, MAX_CORE_TILES, MAX_ZOOM) : null;
  const coreRange = coreRadius ? tileRange(lat, lon, coreRadius, coreZoom) : null;
  let requested = 0, succeeded = 0, failed = 0, empty = 0;
  const passes = [{ name: 'regional', z: outerZoom, range: outerRange, skipCore: coreRadius > 0 }];
  if (coreRadius) passes.push({ name: 'detail-core', z: coreZoom, range: coreRange, skipCore: false });
  log(`OpenStreetMap vector tiles: regional z${outerZoom} (${outerRange.count} tiles)${coreRadius ? ` + centre detail z${coreZoom} (${coreRange.count} tiles)` : ''}.`);

  async function processTile(z, tx, ty, buf, skipCore, onlyCore) {
    if (!buf) { empty++; return; }
    const layers = decodeTile(buf, ['building', 'transportation', 'water', 'landcover', 'park', 'poi']);
    const toLL = (E) => (p) => {
      const q = [y2lat(ty + p[1] / E, z), x2lon(tx + p[0] / E, z)];
      if (p.seam) q.seam = true;
      return q;
    };
    for (const f of layers.poi?.features || []) {
      const c = f.props.class || '';
      if (f.type !== 1 || !/^(place_of_worship|castle|monument)$/.test(c)) continue;
      for (const g of f.geom) for (const pt of g) {
        const q = toLL(layers.poi.extent)(pt);
        const insideCore = inCore(q, { lat, lon }, coreRadius);
        if (!(skipCore && insideCore) && !(onlyCore && !insideCore)) heritage.push([...q, c === 'place_of_worship' ? 'church' : c]);
      }
    }
    const polys = (layer, each) => {
      const L = layers[layer]; if (!L) return; const ll = toLL(L.extent);
      for (const f of L.features) {
        if (f.type !== 3) continue;
        for (const p of polygons(f.geom)) {
          const outer = clipRing(p.outer, L.extent);
          if (outer.length < 3 || Math.abs(ringArea(outer)) < 1) continue;
          const outerLL = outer.map(ll), centre = ringCentre(outerLL);
          const insideCore = inCore(centre, { lat, lon }, coreRadius);
          if ((skipCore && insideCore) || (onlyCore && !insideCore)) continue;
          const holes = p.holes.map((h) => clipRing(h, L.extent)).filter((h) => h.length >= 3).map((h) => h.map(ll));
          each(f.props, outerLL, holes);
        }
      }
    };
    polys('building', (pr, outer, holes) => {
      if (pr.hide_3d) { outlines.push(outer); return; }
      const min = Number(pr.render_min_height) || 0, h = Number(pr.render_height) || 6;
      if (h - min < 0.5) return;
      out.buildings.push({ outer, holes, height: h - min, minHeight: min, floors: 0, roofShape: 'flat', roofRise: 0, heightIsTotal: true,
        heightSource: h === 5 && !min ? 'estimated' : 'mapped',
        tags: { building: 'yes', ...(pr.colour ? { 'building:colour': pr.colour } : {}) } });
    });
    polys('water', (pr, outer, holes) => { if (pr.class !== 'swimming_pool') out.water.push({ outer, holes, kind: 'water' }); });
    polys('landcover', (pr, outer, holes) => {
      const kind = pr.class === 'wood' ? 'wood' : pr.class === 'grass' ? 'grass' : pr.subclass === 'scrub' ? 'scrub' : null;
      if (kind) out.vegetation.push({ outer, holes, kind });
    });
    polys('park', (pr, outer, holes) => out.vegetation.push({ outer, holes, kind: 'park' }));
    const T = layers.transportation;
    if (T) {
      const ll = toLL(T.extent);
      for (const f of T.features) {
        if (f.type !== 2) continue;
        const pr = f.props, cls = pr.class || '', sub = pr.subclass || '';
        if (cls === 'rail' || cls === 'transit') {
          if (pr.brunnel === 'tunnel' || pr.indoor || /monorail|abandoned|disused|construction|platform|miniature/.test(sub)) continue;
          const kind = sub === 'tram' ? 'tram' : 'rail';
          for (const g of f.geom) for (const piece of clipLine(g, T.extent)) {
            const line = piece.map(ll), centre = ringCentre(line), insideCore = inCore(centre, { lat, lon }, coreRadius);
            if ((skipCore && insideCore) || (onlyCore && !insideCore)) continue;
            out.rails.push({ line, kind, width: kind === 'tram' ? 1.8 : sub === 'narrow_gauge' || sub === 'funicular' ? 2.6 : 3.4,
              bridge: pr.brunnel === 'bridge', tunnel: false, service: !!pr.service });
          }
          continue;
        }
        if (!(cls in ROAD_WIDTH) || !ROAD_WIDTH[cls] || pr.indoor || sub === 'steps' || sub === 'platform') continue;
        const pedestrian = sub === 'pedestrian';
        const unpaved = pr.surface === 'unpaved' || cls === 'track' || /bridleway/.test(sub) || (sub === 'path' && pr.surface !== 'paved');
        const kind = pedestrian ? 'pedestrian' : cls === 'path' || cls === 'track' ? (unpaved ? 'path' : 'footway') : 'road';
        const width = pedestrian ? 6 : cls === 'path' && /cycleway|footway/.test(sub) ? 2 : ROAD_WIDTH[cls];
        const street = /primary|secondary|tertiary|minor/.test(cls);
        const oneway = pr.oneway === 1 && /motorway|trunk|primary|secondary/.test(cls);
        const outer = left ? { left: true, right: false } : { left: false, right: true };
        const sides = !street ? { left: false, right: false } : oneway ? outer : { left: true, right: true };
        for (const g of f.geom) for (const piece of clipLine(g, T.extent)) {
          const line = piece.map(ll), centre = ringCentre(line), insideCore = inCore(centre, { lat, lon }, coreRadius);
          if ((skipCore && insideCore) || (onlyCore && !insideCore)) continue;
          out.roads.push({ line, width, lanes: width >= 8 ? 2 : 1, kind, sides, bridge: pr.brunnel === 'bridge', tunnel: pr.brunnel === 'tunnel' });
        }
      }
    }
  }

  for (const pass of passes) {
    const { z, range, skipCore } = pass;
    const jobs = [];
    for (let x = range.x0; x <= range.x1; x++) for (let y = range.y0; y <= range.y1; y++) jobs.push([x, y]);
    let cursor = 0, completed = 0;
    const onlyCore = pass.name === 'detail-core';
    const workers = Array.from({ length: Math.min(MAX_PARALLEL, jobs.length) }, async () => {
      while (true) {
        const index = cursor++; if (index >= jobs.length) return;
        const [tx, ty] = jobs[index]; requested++;
        try {
          const buf = await tileBytes(z, tx, ty);
          if (buf) { succeeded++; await processTile(z, tx, ty, buf, skipCore, onlyCore); }
          else empty++;
        } catch (err) {
          failed++;
          if (failed <= 4) console.warn(`[ogw] vector tile ${z}/${tx}/${ty}:`, err.message);
        }
        completed++;
        if (completed % 24 === 0 || completed === jobs.length) log(`${pass.name}: ${completed}/${jobs.length} tiles processed (${failed} failed)…`);
      }
    });
    await Promise.all(workers);
  }
  if (succeeded === 0 && requested > 0) throw new Error(`No vector tiles answered (${failed} failed)`);

  // Associate multi-part monuments/churches with the building footprints around their POI point.
  const has = (ring) => heritage.find(([la, lo]) => inRing(la, lo, ring));
  const marked = outlines.map((o) => [o, has(o)]).filter(([, h]) => h);
  for (const b of out.buildings) {
    const [la, lo] = ringCentre(b.outer);
    const hit = has(b.outer) || marked.find(([o]) => inRing(la, lo, o))?.[1];
    if (hit) b.tags.building = hit[2];
  }
  out.tileStats = { requested, succeeded, failed, empty, outerZoom, coreZoom, outerTiles: outerRange.count, coreTiles: coreRange?.count || 0, coreRadius };
  log(`Vector tile LOD complete: ${out.buildings.length.toLocaleString()} buildings, ${out.roads.length.toLocaleString()} roads, ${out.rails.length.toLocaleString()} rails; ${succeeded}/${requested} tiles answered.`);
  return out;
}
