/*
 * GeoFS WetGround AutoReflect v3.0.1
 * UI-free procedural airport puddles with screen-space reflections.
 * Airport source: GeoFS mainAirportList + majorRunwayGrid/getNearRunways.
 * No OSM, Overpass, external geometry API, or airport UI.
 * Wetness model adapted from Evaporate 2.1.1 core ground model:
 * 0.3 mm film, 3.7 mm pocket store, 15 mm deep pools,
 * 0.3/0.1 mm h-1 drainage, Penman-Monteith/slab heat memory.
 */
(() => {
  'use strict';

  const VERSION = '3.0.1';
  const C = window.Cesium;
  const g = window.geofs;
  const viewer = g && g.api && g.api.viewer;
  if (!C || !viewer || !viewer.scene || !g.mainAirportList || !g.runways || typeof g.runways.getNearRunways !== 'function') {
    console.error('[WetGround] GeoFS airport/runway runtime is not ready.');
    return;
  }

  try { window.__GeoFSWetGroundAutoReflectV3?.destroy?.(); } catch (_) {}
  try { window.__GeoFSWetGroundAutoReflect?.destroy?.(); } catch (_) {}
  try { window.__GeoFSWetGround?.destroy?.(); } catch (_) {}

  const scene = viewer.scene;
  const EARTH = 6371008.8;
  const RADIUS = 4000;
  const MAP_SIZE = 2048;
  const MAP_SPAN = RADIUS * 2;
  const STAGE_NAME = 'GeoFS.WetGround.AutoReflect.SSR.v3_0_1';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rad = d => d * Math.PI / 180;
  const num = (v, d = 0) => Number.isFinite(Number(v)) ? Number(v) : d;
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  const SETTINGS = {
    activationRadius: 4250,
    unloadRadius: 4800,
    detectMs: 2500,
    updateMs: 400,
    mapSize: MAP_SIZE,
    mapSpan: MAP_SPAN,
    puddles: 310,
    runwayPuddlesPerKm: 8.5,
    textureScale: 0.5,
    maxRaySteps: 18,
    rayLengthM: 180,
    filmCapacityMm: 0.3,
    pocketCapacityMm: 3.7,
    deepCapacityMm: 15,
    patchMm: 0.3,
    pocketDepthMm: 0.5,
    pocketDrainMmH: 0.3,
    deepDrainMmH: 0.1,
    deepMaxEvapMmH: 1,
    fogMmH: 0.01,
    mistMmH: 0.005,
    asphaltAlbedo: 0.1,
    slabCapacity: 150000,
    maxDeltaSeconds: 8
  };

  const STATE = {
    airport: null,
    airportKey: '',
    stage: null,
    active: false,
    destroyed: false,
    lastDetect: 0,
    lastUpdate: performance.now(),
    lastWeatherSignature: '',
    airportStates: new Map(),
    timers: [],
    logs: { detected: false, shaderError: false }
  };

  function haversine(lat1, lon1, lat2, lon2) {
    const p1 = rad(lat1), p2 = rad(lat2);
    const dp = p2 - p1, dl = rad(lon2 - lon1);
    const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    return 2 * EARTH * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  function seeded(seed) {
    let x = seed >>> 0;
    return () => {
      x += 0x6D2B79F5;
      let t = x;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashString(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    return h >>> 0;
  }

  function getAircraftLLA() {
    const a = g.aircraft && g.aircraft.instance;
    const p = a && a.llaLocation;
    if (p && Number.isFinite(+p[0]) && Number.isFinite(+p[1])) return [+p[0], +p[1]];
    const c = g.camera && g.camera.lla;
    if (c && Number.isFinite(+c[0]) && Number.isFinite(+c[1])) return [+c[0], +c[1]];
    return null;
  }

  function locateAirport(ll) {
    let records;
    try { records = g.runways.getNearRunways(ll, 160, 1) || []; } catch (_) { records = []; }
    let best = null;
    const seen = new Set();
    for (const r of records) {
      if (!r || !r[0] || seen.has(r[0])) continue;
      seen.add(r[0]);
      const base = g.mainAirportList[r[0]];
      if (!base || !Number.isFinite(+base[0]) || !Number.isFinite(+base[1])) continue;
      const d = haversine(ll[0], ll[1], +base[0], +base[1]);
      if (d > SETTINGS.activationRadius) continue;
      if (!best || d < best.distance) best = { icao: String(r[0]), lat: +base[0], lon: +base[1], distance: d };
    }
    if (!best) return null;
    let airportGridRecords = records;
    try {
      const atBase = g.runways.getNearRunways([best.lat, best.lon], 300, 1) || [];
      if (atBase.length) airportGridRecords = atBase;
    } catch (_) {}
    const nearby = airportGridRecords.filter(r => r && String(r[0]) === best.icao);
    best.runways = nearby.map(r => ({
      icao: String(r[0]), lengthM: Math.max(100, num(r[1]) * 0.3048),
      widthM: clamp(num(r[2]) * 0.3048 || 45, 12, 110), heading: num(r[3]),
      lat: num(r[4]), lon: num(r[5])
    })).filter(r => Number.isFinite(r.lat) && Number.isFinite(r.lon));
    return best;
  }

  function toLocal(lat, lon, airport) {
    const c = Math.cos(rad(airport.lat));
    return {
      x: rad(lon - airport.lon) * EARTH * c,
      y: rad(lat - airport.lat) * EARTH
    };
  }

  function pointOnRunway(r, airport, along, lateral) {
    const p = toLocal(r.lat, r.lon, airport);
    const h = rad(r.heading);
    return {
      x: p.x + Math.sin(h) * along + Math.cos(h) * lateral,
      y: p.y + Math.cos(h) * along - Math.sin(h) * lateral,
      heading: r.heading
    };
  }

  function withinAirportDisk(p, margin = 0) {
    return Math.hypot(p.x, p.y) <= RADIUS - margin;
  }

  function addPuddle(list, p, rng, sizeClass, heading) {
    if (!withinAirportDisk(p, 85)) return;
    let length, width;
    const q = rng();
    if (sizeClass === 'large' || q > 0.972) {
      length = lerp(36, 92, rng()); width = lerp(5.5, 17, rng());
    } else if (sizeClass === 'medium' || q > 0.70) {
      length = lerp(14, 42, rng()); width = lerp(2.8, 9.5, rng());
    } else {
      length = lerp(6.5, 22, rng()); width = lerp(1.8, 6.2, rng());
    }
    const angle = rad((heading == null ? rng() * 360 : heading + (rng() - 0.5) * 100));
    const aspect = clamp(length / width, 1.4, 12);
    const roughness = lerp(0.18, 0.72, rng());
    const depthClass = rng();
    const phase = rng() * Math.PI * 2;
    const vertices = Math.round(14 + rng() * 13);
    list.push({ ...p, length, width, angle, aspect, roughness, depthClass, phase, vertices, seed: rng() });
  }

  function buildPuddleMap(airport) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SETTINGS.mapSize;
    const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: false });
    if (!ctx) throw new Error('Canvas 2D is unavailable');
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;

    const rng = seeded(hashString(airport.icao + ':GeoFS-WetGround-v3'));
    const pools = [];
    const runways = airport.runways || [];

    // Along actual GeoFS runway axes: elongated water streaks and shallow depressions.
    for (const r of runways) {
      const count = clamp(Math.round((r.lengthM / 1000) * SETTINGS.runwayPuddlesPerKm), 10, 48);
      const usable = Math.max(100, r.lengthM - 180);
      for (let i = 0; i < count; i++) {
        const along = 80 + rng() * usable;
        const lateral = (rng() - 0.5) * Math.max(8, r.widthM * 0.72);
        const p = pointOnRunway(r, airport, along, lateral);
        addPuddle(pools, p, rng, rng() > 0.84 ? 'medium' : 'small', r.heading + (rng() - 0.5) * 25);
      }

      // Taxiway/apron-like side bands beside each runway; deliberately irregular, not traced from external map data.
      const sideCount = clamp(Math.round(r.lengthM / 850), 4, 15);
      for (let i = 0; i < sideCount; i++) {
        const along = r.lengthM * (0.12 + rng() * 0.76);
        const side = rng() < 0.5 ? -1 : 1;
        const lateral = side * (r.widthM * 0.5 + 24 + rng() * 210);
        const p = pointOnRunway(r, airport, along, lateral);
        const clusterN = 2 + Math.floor(rng() * 5);
        for (let j = 0; j < clusterN; j++) {
          const a = rng() * Math.PI * 2, d = rng() * (45 + 150 * rng());
          addPuddle(pools, { x: p.x + Math.cos(a) * d, y: p.y + Math.sin(a) * d }, rng, rng() > 0.78 ? 'medium' : 'small', r.heading + (rng() - 0.5) * 90);
        }
      }
    }

    // Random irregular clusters around the airport reference point, imitating ramps, service aprons and drainage low spots.
    const clusterCount = 12 + Math.floor(rng() * 9);
    for (let c = 0; c < clusterCount; c++) {
      const a = rng() * Math.PI * 2;
      const d = 180 + Math.pow(rng(), 0.72) * 2250;
      const cx = Math.cos(a) * d, cy = Math.sin(a) * d;
      const clusterSize = 5 + Math.floor(rng() * 12);
      const clusterHeading = rng() * 180;
      for (let j = 0; j < clusterSize; j++) {
        const aa = rng() * Math.PI * 2;
        const dd = Math.sqrt(rng()) * lerp(55, 260, rng());
        addPuddle(pools, { x: cx + Math.cos(aa) * dd, y: cy + Math.sin(aa) * dd }, rng, rng() > 0.87 ? 'medium' : 'small', clusterHeading + (rng() - 0.5) * 85);
      }
      if (rng() > 0.78) addPuddle(pools, { x: cx, y: cy }, rng, 'large', clusterHeading);
    }

    // Low-density scatter fills gaps out to the full 4 km airport radius.
    while (pools.length < SETTINGS.puddles) {
      const a = rng() * Math.PI * 2;
      const d = Math.sqrt(rng()) * (RADIUS - 100);
      const p = { x: Math.cos(a) * d, y: Math.sin(a) * d };
      addPuddle(pools, p, rng, rng() > 0.96 ? 'large' : rng() > 0.70 ? 'medium' : 'small', null);
      if (pools.length > SETTINGS.puddles + 80) break;
    }

    const pxPerM = SETTINGS.mapSize / SETTINGS.mapSpan;
    for (const p of pools) {
      const cx = (p.x + RADIUS) * pxPerM;
      const cy = (RADIUS - p.y) * pxPerM;
      const rx = Math.max(1.25, p.length * 0.5 * pxPerM);
      const ry = Math.max(1.05, p.width * 0.5 * pxPerM);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-p.angle);
      const g = Math.round(50 + p.depthClass * 205); // local pocket depth potential
      const b = Math.round(p.roughness * 255);       // roughness/material variation
      ctx.fillStyle = `rgb(255,${g},${b})`;
      ctx.beginPath();
      for (let i = 0; i <= p.vertices; i++) {
        const a = (i / p.vertices) * Math.PI * 2;
        const wobble = 1
          + 0.16 * Math.sin(3 * a + p.phase)
          + 0.105 * Math.sin(5 * a - p.phase * 1.7)
          + 0.058 * Math.sin(8 * a + p.seed * 12.0)
          + 0.028 * Math.sin(13 * a - p.seed * 7.0);
        const x = Math.cos(a) * rx * wobble;
        const y = Math.sin(a) * ry * wobble;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    return { url: canvas.toDataURL('image/png'), count: pools.length, canvas };
  }

  function getWaterUniform(name, fallback) {
    try {
      const w = g.fx && g.fx.water;
      const s = w && w.postProcessingStage && w.postProcessingStage.uniforms;
      const m = w && w.material && w.material.uniforms;
      let v = s && s[name];
      if (typeof v === 'function') v = v();
      if (v === undefined || v === null) v = m && m[name];
      if (typeof v === 'function') v = v();
      return v == null ? fallback : v;
    } catch (_) { return fallback; }
  }

  function getWaterColor(name, fallback) {
    const v = getWaterUniform(name, null);
    if (v && Number.isFinite(v.red) && Number.isFinite(v.green) && Number.isFinite(v.blue)) return v;
    try { return C.Color.fromCssColorString(fallback); } catch (_) { return C.Color.WHITE; }
  }

  const SSR_FRAGMENT = `
    uniform sampler2D colorTexture;
    uniform sampler2D depthTexture;
    uniform sampler2D uPuddleMap;
    uniform sampler2D uNormalMap;
    uniform vec3 uAirportCenter;
    uniform vec3 uEast;
    uniform vec3 uNorth;
    uniform vec3 uUp;
    uniform vec4 uHorizonColor;
    uniform vec4 uAzimutColor;
    uniform vec2 uTexelSize;
    uniform float uFilm;
    uniform float uPocket;
    uniform float uDeep;
    uniform float uWetShare;
    uniform float uWind;
    uniform float uTime;
    uniform float uRayLength;
    in vec2 v_textureCoordinates;

    vec3 getEyePosition(vec2 uv, out float valid) {
      float rawDepth = texture(depthTexture, uv).r;
      float d = czm_readDepth(depthTexture, uv);
      valid = step(d, 0.999999);
      vec2 pixel = czm_viewport.xy + uv * czm_viewport.zw;
      vec4 eye = czm_windowToEyeCoordinates(pixel, rawDepth);
      return eye.xyz / max(abs(eye.w), 0.000001) * sign(eye.w);
    }

    vec3 getWorldPosition(vec3 eyePos) {
      vec4 w = czm_inverseView * vec4(eyePos, 1.0);
      return w.xyz / max(abs(w.w), 0.000001) * sign(w.w);
    }

    vec3 traceReflection(vec3 eyePos, vec3 normalEye, float roughness, out float confidence) {
      vec3 incident = normalize(eyePos);
      vec3 rayDir = normalize(reflect(incident, normalEye));
      vec3 origin = eyePos + normalEye * 0.12;
      vec3 hitColor = mix(uAzimutColor.rgb, uHorizonColor.rgb, 0.48);
      confidence = 0.0;
      float maxLen = uRayLength * (0.76 + (1.0 - roughness) * 0.55);
      for (int i = 0; i < 18; i++) {
        float fi = float(i + 1) / 18.0;
        float dist = maxLen * fi * fi;
        vec3 rayPoint = origin + rayDir * dist;
        vec4 clip = czm_projection * vec4(rayPoint, 1.0);
        if (clip.w <= 0.0) break;
        vec2 uv = clip.xy / clip.w * 0.5 + 0.5;
        if (uv.x < 0.004 || uv.y < 0.004 || uv.x > 0.996 || uv.y > 0.996) break;
        float valid;
        vec3 scenePoint = getEyePosition(uv, valid);
        if (valid < 0.5) continue;
        float rayDepth = -rayPoint.z;
        float sceneDepth = -scenePoint.z;
        float delta = rayDepth - sceneDepth;
        float thickness = 1.25 + roughness * 3.2 + dist * 0.012;
        if (delta > 0.0 && delta < thickness && sceneDepth > 0.5) {
          vec2 blur = uTexelSize * (1.0 + roughness * 3.8);
          vec3 c0 = texture(colorTexture, uv).rgb;
          vec3 c1 = texture(colorTexture, clamp(uv + vec2(blur.x, 0.0), 0.002, 0.998)).rgb;
          vec3 c2 = texture(colorTexture, clamp(uv - vec2(blur.x, 0.0), 0.002, 0.998)).rgb;
          vec3 c3 = texture(colorTexture, clamp(uv + vec2(0.0, blur.y), 0.002, 0.998)).rgb;
          vec3 c4 = texture(colorTexture, clamp(uv - vec2(0.0, blur.y), 0.002, 0.998)).rgb;
          hitColor = mix(c0, (c0 + c1 + c2 + c3 + c4) * 0.2, roughness * 0.72);
          confidence = (1.0 - fi * 0.48) * (1.0 - smoothstep(thickness * 0.45, thickness, delta));
          break;
        }
      }
      return hitColor;
    }

    void main() {
      vec4 base = texture(colorTexture, v_textureCoordinates);
      float valid;
      vec3 eyePos = getEyePosition(v_textureCoordinates, valid);
      if (valid < 0.5) { out_FragColor = base; return; }

      vec3 worldPos = getWorldPosition(eyePos);
      vec3 rel = worldPos - uAirportCenter;
      float east = dot(rel, uEast);
      float north = dot(rel, uNorth);
      if (east * east + north * north > 16000000.0) { out_FragColor = base; return; }

      vec2 mapUV = vec2(east, north) / 8000.0 + 0.5;
      if (mapUV.x < 0.001 || mapUV.y < 0.001 || mapUV.x > 0.999 || mapUV.y > 0.999) { out_FragColor = base; return; }
      vec4 pool = texture(uPuddleMap, mapUV);
      float footprint = smoothstep(0.055, 0.40, pool.r);
      if (footprint < 0.002) { out_FragColor = base; return; }

      float rightValid, upValid;
      vec3 pRight = getEyePosition(v_textureCoordinates + vec2(uTexelSize.x, 0.0), rightValid);
      vec3 pUp = getEyePosition(v_textureCoordinates + vec2(0.0, uTexelSize.y), upValid);
      if (rightValid < 0.5 || upValid < 0.5) { out_FragColor = base; return; }
      vec3 normalEye = normalize(cross(pRight - eyePos, pUp - eyePos));
      vec3 upEye = normalize((czm_view * vec4(uUp, 0.0)).xyz);
      if (dot(normalEye, upEye) < 0.0) normalEye = -normalEye;
      float flatness = dot(normalEye, upEye);
      if (flatness < 0.86) { out_FragColor = base; return; }

      float localDepthClass = pool.g;
      float roughness = clamp(pool.b * 0.78 + 0.12, 0.16, 0.88);
      float pocketFill = clamp(uPocket * (0.56 + localDepthClass * 0.44), 0.0, 1.0);
      float deepFill = clamp(uDeep * (0.68 + localDepthClass * 0.32), 0.0, 1.0);
      float filmSheen = clamp(uFilm * 0.13 + uWetShare * 0.035, 0.0, 0.17);
      float waterLevel = clamp(max(pocketFill * 0.70, deepFill) + filmSheen, 0.0, 1.0);
      float visibility = smoothstep(0.025, 0.22, waterLevel) * footprint;
      if (visibility < 0.003) { out_FragColor = base; return; }

      vec2 nUV = fract(mapUV * vec2(171.0, 139.0) + vec2(uTime * 0.000018, -uTime * 0.000013));
      vec3 ripple = texture(uNormalMap, nUV).xyz * 2.0 - 1.0;
      float rippleAmp = (0.014 + clamp(uWind / 24.0, 0.0, 1.0) * 0.024) * waterLevel;
      normalEye = normalize(normalEye + vec3(ripple.xy * rippleAmp, 0.0));

      float confidence;
      vec3 reflected = traceReflection(eyePos, normalEye, roughness, confidence);
      vec3 V = normalize(-eyePos);
      float fresnel = 0.025 + 0.975 * pow(1.0 - clamp(dot(normalEye, V), 0.0, 1.0), 5.0);
      vec3 skyFallback = mix(uAzimutColor.rgb, uHorizonColor.rgb, clamp(0.26 + fresnel * 0.9, 0.0, 1.0));
      reflected = mix(skyFallback, reflected, confidence);

      float reflectStrength = clamp((0.13 + waterLevel * 0.62) * (0.68 + fresnel * 0.72), 0.0, 0.84);
      reflectStrength *= visibility * smoothstep(0.78, 0.97, flatness);
      vec3 wetBase = base.rgb * (1.0 - waterLevel * 0.10);
      vec3 result = mix(wetBase, reflected, reflectStrength);
      float broadSpec = pow(max(dot(normalEye, normalize(vec3(0.25, 0.35, 0.90))), 0.0), mix(36.0, 120.0, 1.0 - roughness));
      result += vec3(0.46, 0.57, 0.67) * broadSpec * waterLevel * visibility * 0.055;
      out_FragColor = vec4(result, base.a);
    }
  `;

  function validateShaderDialect() {
    const forbidden = ['varying', 'texture2D(', 'gl_FragColor'];
    for (const token of forbidden) {
      if (SSR_FRAGMENT.includes(token)) {
        throw new Error(`GLSL ES 3.00 preflight rejected legacy token: ${token}`);
      }
    }
    if (!SSR_FRAGMENT.includes('in vec2 v_textureCoordinates;')) {
      throw new Error('GLSL ES 3.00 preflight: missing in vec2 v_textureCoordinates');
    }
    if (!SSR_FRAGMENT.includes('out_FragColor =')) {
      throw new Error('GLSL ES 3.00 preflight: missing out_FragColor output');
    }
  }

  function dewPointFromWeather(d, temp) {
    const direct = [d.dewPointC, d.dewpoint, d.dewPoint, d.dewpointC].find(v => v != null && Number.isFinite(+v));
    if (direct !== undefined) return clamp(+direct, -60, temp);
    const rhValue = [d.relativeHumidity, d.humidity, d.humidityPercent].find(v => v != null && Number.isFinite(+v));
    const rhN = rhValue === undefined ? undefined : +rhValue;
    const rh = clamp(rhN === undefined ? (0.42 + num(d.cloudCover, 0) / 100 * 0.40 + num(d.fogDensity, 0) * 0.18) : (rhN > 1 ? rhN / 100 : rhN), 0.08, 0.99);
    const a = 17.625, b = 243.04;
    const gamma = Math.log(rh) + (a * temp) / (b + temp);
    return (b * gamma) / (a - gamma);
  }

  function solarWm2(lat, lon, timeMs, cloud) {
    const date = new Date(timeMs);
    const yearStart = Date.UTC(date.getUTCFullYear(), 0, 0);
    const doy = Math.floor((timeMs - yearStart) / 86400000);
    const decl = rad(23.45) * Math.sin((2 * Math.PI / 365) * (284 + doy));
    const b = (2 * Math.PI / 364) * (doy - 81);
    const eot = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
    const utc = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
    const solarTime = utc + lon / 15 + eot / 60;
    const ha = rad(15 * (solarTime - 12));
    const cosZ = Math.sin(rad(lat)) * Math.sin(decl) + Math.cos(rad(lat)) * Math.cos(decl) * Math.cos(ha);
    if (cosZ <= 0.01) return 0;
    return 1098 * cosZ * Math.exp(-0.059 / cosZ) * (1 - 0.75 * Math.pow(clamp(cloud, 0, 1), 3.4));
  }

  function saturationVapourKpa(t) { return 0.6108 * Math.exp((17.27 * t) / (t + 237.3)); }
  function saturationSlope(t) { return 4098 * saturationVapourKpa(t) / Math.pow(t + 237.3, 2); }
  function latentHeat(t) { return 2.501e6 - 2361 * t; }
  function netLongwaveLoss(t, dew, cloud) {
    const ea = saturationVapourKpa(dew), tk = t + 273.15;
    return 5.67e-8 * Math.pow(tk, 4) * (0.34 - 0.14 * Math.sqrt(Math.max(0, ea))) * (1 - 0.75 * Math.pow(clamp(cloud, 0, 1), 3.4));
  }
  function aerodynamicResistance(wind) {
    const u2 = Math.max(0.788 * wind, 0.5);
    return Math.pow(Math.log(2 / 0.005), 2) / (0.41 * 0.41 * u2);
  }

  function weatherSample(airport) {
    const d = window.weather && window.weather.definition || {};
    const type = String(d.precipitationType || '').toLowerCase();
    const amount = clamp(num(d.precipitationAmount, 0), 0, 1);
    const temp = num(d.airTemperatureSL, 15);
    const wind = Math.max(0, num(window.weather && window.weather.currentWindSpeedMs, num(d.windSpeedMS, 0)));
    const cloud = clamp(num(d.cloudCover, 0) / (num(d.cloudCover, 0) > 1 ? 100 : 1), 0, 1);
    const dew = dewPointFromWeather(d, temp);
    const visibility = num(d.visibility, 10000);
    const fogDensity = clamp(num(d.fogDensity, 0), 0, 1);
    const fog = /fog|mist|br/.test(type) || visibility < 1200 || fogDensity > 0.55;
    const snow = /snow|sleet|ice/.test(type) || (temp <= 1.5 && /rain/.test(type));
    const rainType = /rain|drizzle|shower|thunder/.test(type);
    const rainMmH = rainType && !snow ? (amount > 0 ? 0.15 + 17.5 * Math.pow(amount, 1.15) : 0.35) : 0;
    const snowMmH = snow && amount > 0 ? (0.15 + 11 * Math.pow(amount, 1.15)) : 0;
    const rh = clamp(Math.pow(10, (7.5 * dew / (237.3 + dew)) - (7.5 * temp / (237.3 + temp))), 0.03, 1);
    const solar = solarWm2(airport.lat, airport.lon, Date.now(), cloud);
    return { type, amount, temp, dew, rh, wind, cloud, solar, rainMmH, snowMmH, fog, fogDensity, visibility };
  }

  function newGroundState() {
    return { wet: 0, filmMm: 0, pocketMm: 0, deepMm: 0, iceMm: 0, snowMm: 0, pavementC: null, lastMs: Date.now() };
  }

  function rainStep(s, rainMm) {
    if (!(rainMm > 0)) return;
    let film = s.filmMm + rainMm;
    if (film > SETTINGS.filmCapacityMm) {
      const spill = film - SETTINGS.filmCapacityMm;
      const pocketFill = Math.min(spill, SETTINGS.pocketCapacityMm - s.pocketMm);
      s.pocketMm += pocketFill;
      const deepSpill = spill - pocketFill;
      s.deepMm = Math.min(SETTINGS.deepCapacityMm, s.deepMm + deepSpill);
      film = SETTINGS.filmCapacityMm;
    }
    s.filmMm = film;
    s.wet = 1 - (1 - s.wet) * Math.exp(-rainMm / SETTINGS.patchMm);
  }

  function fogStep(s, mm) {
    if (!(mm > 0)) return;
    const add = Math.min(mm, Math.max(0, Math.min(0.05, SETTINGS.filmCapacityMm) - s.filmMm));
    if (add <= 0) return;
    s.filmMm += add;
    s.wet = Math.max(s.wet, Math.min(0.3, 1 - (1 - s.wet) * Math.exp(-add / SETTINGS.patchMm)));
  }

  function evaporationRate(s, w, dtS) {
    const gamma = 0.000665 * 101.3;
    const ra = aerodynamicResistance(w.wind);
    const hc = 1206 / ra;
    const hr = 4 * 0.95 * 5.67e-8 * Math.pow(w.temp + 273.15, 3);
    const ea = saturationVapourKpa(w.dew);
    const rn0 = (1 - SETTINGS.asphaltAlbedo) * w.solar - netLongwaveLoss(w.temp, w.dew, w.cloud);
    const k = 1206 / (gamma * ra);
    const le = t => w.temp <= 0 ? 0 : Math.max(0, k * (saturationVapourKpa(t) - ea));
    const dle = t => (w.temp <= 0 || saturationVapourKpa(t) <= ea) ? 0 : k * saturationSlope(t);
    const start = Number.isFinite(s.pavementC) ? s.pavementC : w.temp;
    const f = rn0 - (hc + hr) * (start - w.temp) - s.wet * le(start);
    const fp = -(hc + hr) - s.wet * dle(start);
    const next = clamp(start + (dtS * f) / (SETTINGS.slabCapacity - dtS * fp), w.temp - 15, w.temp + 45);
    s.pavementC = next;
    return (le(next) / latentHeat(next)) * 3600;
  }

  function simulateGround(s, w, dtS) {
    const dtH = dtS / 3600;
    if (w.rainMmH > 0) rainStep(s, w.rainMmH * dtH);
    if (w.snowMmH > 0) {
      if (w.temp > 0) rainStep(s, w.snowMmH * dtH * 0.14);
      else s.snowMm = Math.min(30, s.snowMm + w.snowMmH * dtH);
    }
    if (w.fog && w.temp - w.dew <= 1) fogStep(s, (w.visibility < 1000 ? SETTINGS.fogMmH : SETTINGS.mistMmH) * dtH);

    if (s.snowMm > 0 && (s.pavementC ?? w.temp) > 0) {
      const melt = Math.min(s.snowMm, ((s.pavementC ?? w.temp) * 6 / 24) * dtH);
      s.snowMm -= melt;
      rainStep(s, melt);
    }

    const evapRate = evaporationRate(s, w, dtS);
    const evaporated = Math.max(0, evapRate * dtH);
    s.filmMm = Math.max(0, s.filmMm - evaporated);
    s.pocketMm = Math.max(0, s.pocketMm - evaporated);
    s.deepMm = Math.max(0, s.deepMm - Math.min(evaporated, SETTINGS.deepMaxEvapMmH * dtH));
    s.wet *= Math.exp(-evaporated / SETTINGS.pocketDepthMm);

    const surfaceTemp = s.pavementC ?? w.temp;
    if (surfaceTemp < 0) {
      const freeze = Math.min(s.filmMm + s.pocketMm + s.deepMm, -surfaceTemp * 0.2 * dtH);
      let left = freeze;
      const f = Math.min(s.filmMm, left); s.filmMm -= f; left -= f;
      const p = Math.min(s.pocketMm, left); s.pocketMm -= p; left -= p;
      const d = Math.min(s.deepMm, left); s.deepMm -= d; left -= d;
      s.iceMm = Math.min(30, s.iceMm + f + p + d);
    } else {
      s.pocketMm = Math.max(0, s.pocketMm - SETTINGS.pocketDrainMmH * dtH);
      s.deepMm = Math.max(0, s.deepMm - SETTINGS.deepDrainMmH * dtH);
    }
    if (surfaceTemp >= 0 && s.iceMm > 0) {
      const meltIce = Math.min(s.iceMm, (surfaceTemp * 6 / 24) * dtH);
      s.iceMm -= meltIce;
      rainStep(s, meltIce);
    }
    s.lastMs += dtS * 1000;
  }

  function getOrCreateState(icao) {
    let s = STATE.airportStates.get(icao);
    if (!s) {
      s = newGroundState();
      STATE.airportStates.set(icao, s);
      while (STATE.airportStates.size > 8) STATE.airportStates.delete(STATE.airportStates.keys().next().value);
    }
    return s;
  }

  function updateGround(dtS) {
    if (!STATE.airport) return;
    const s = getOrCreateState(STATE.airport.icao);
    const w = weatherSample(STATE.airport);
    simulateGround(s, w, clamp(dtS, 0, SETTINGS.maxDeltaSeconds));
    const sig = `${w.type}:${w.amount.toFixed(2)}:${Math.round(w.temp)}:${Math.round(w.wind)}`;
    if (sig !== STATE.lastWeatherSignature) {
      STATE.lastWeatherSignature = sig;
      console.debug('[WetGround] GeoFS weather state:', sig);
    }
  }

  function setStageEnabled(on) {
    if (STATE.stage) STATE.stage.enabled = !!on;
    STATE.active = !!on;
  }

  function removeStage() {
    if (!STATE.stage) return;
    try { scene.postProcessStages.remove(STATE.stage); } catch (_) {}
    try { if (!STATE.stage.isDestroyed?.()) STATE.stage.destroy(); } catch (_) {}
    STATE.stage = null;
  }

  function makeBasis(airport) {
    const center = C.Cartesian3.fromDegrees(airport.lon, airport.lat, 0);
    const enu = C.Transforms.eastNorthUpToFixedFrame(center);
    const e4 = C.Matrix4.getColumn(enu, 0, new C.Cartesian4());
    const n4 = C.Matrix4.getColumn(enu, 1, new C.Cartesian4());
    const u4 = C.Matrix4.getColumn(enu, 2, new C.Cartesian4());
    return {
      center,
      east: new C.Cartesian3(e4.x, e4.y, e4.z),
      north: new C.Cartesian3(n4.x, n4.y, n4.z),
      up: new C.Cartesian3(u4.x, u4.y, u4.z)
    };
  }

  function addStage(airport) {
    validateShaderDialect();
    removeStage();
    const map = buildPuddleMap(airport);
    const basis = makeBasis(airport);
    const horizon = getWaterColor('horizonColor', '#d0eef1');
    const azimut = getWaterColor('azimutColor', '#28537b');
    const waterNormal = getWaterUniform('normalMap', '/shaders/oceannormal2.jpg');
    const wstate = getOrCreateState(airport.icao);

    const stage = new C.PostProcessStage({
      name: STAGE_NAME,
      fragmentShader: SSR_FRAGMENT,
      textureScale: SETTINGS.textureScale,
      uniforms: {
        uPuddleMap: map.url,
        uNormalMap: typeof waterNormal === 'string' ? waterNormal : '/shaders/oceannormal2.jpg',
        uAirportCenter: basis.center,
        uEast: basis.east,
        uNorth: basis.north,
        uUp: basis.up,
        uHorizonColor: horizon,
        uAzimutColor: azimut,
        uTexelSize: () => new C.Cartesian2(1 / Math.max(1, scene.drawingBufferWidth * SETTINGS.textureScale), 1 / Math.max(1, scene.drawingBufferHeight * SETTINGS.textureScale)),
        uFilm: () => clamp(wstate.filmMm / SETTINGS.filmCapacityMm, 0, 1),
        uPocket: () => clamp(wstate.pocketMm / SETTINGS.pocketCapacityMm, 0, 1),
        uDeep: () => clamp(wstate.deepMm / SETTINGS.deepCapacityMm, 0, 1),
        uWetShare: () => clamp(wstate.wet, 0, 1),
        uWind: () => Math.max(0, num(window.weather && window.weather.currentWindSpeedMs, 0)),
        uTime: () => num(g.fx && g.fx.precisionTime, performance.now()),
        uRayLength: SETTINGS.rayLengthM
      }
    });

    try {
      STATE.stage = scene.postProcessStages.add(stage);
      STATE.stage.enabled = true;
      STATE.airport = airport;
      STATE.airportKey = airport.icao;
      STATE.active = true;
      console.info(`[WetGround] ${airport.icao}: ${map.count} procedural irregular pools, ${RADIUS} m radius, screen-space reflections active.`);
    } catch (e) {
      try { stage.destroy(); } catch (_) {}
      STATE.stage = null;
      STATE.active = false;
      if (!STATE.logs.shaderError) {
        STATE.logs.shaderError = true;
        console.error('[WetGround] SSR stage creation failed:', e);
      }
    }
  }

  function detectAndUpdateAirport() {
    if (STATE.destroyed) return;
    const now = performance.now();
    if (now - STATE.lastDetect < SETTINGS.detectMs) return;
    STATE.lastDetect = now;
    const ll = getAircraftLLA();
    if (!ll) return;

    if (STATE.airport) {
      const d = haversine(ll[0], ll[1], STATE.airport.lat, STATE.airport.lon);
      if (d <= SETTINGS.unloadRadius) {
        if (d <= RADIUS) setStageEnabled(true);
        else setStageEnabled(false);
        return;
      }
    }

    const found = locateAirport(ll);
    if (!found) {
      setStageEnabled(false);
      STATE.airport = null;
      STATE.airportKey = '';
      removeStage();
      return;
    }
    if (found.icao !== STATE.airportKey || !STATE.stage) addStage(found);
    else setStageEnabled(found.distance <= RADIUS);
  }

  function tick() {
    if (STATE.destroyed) return;
    const now = performance.now();
    const dt = clamp((now - STATE.lastUpdate) / 1000, 0, SETTINGS.maxDeltaSeconds);
    STATE.lastUpdate = now;
    if (STATE.airport && STATE.active) updateGround(dt);
    detectAndUpdateAirport();
  }

  const timer = setInterval(tick, SETTINGS.updateMs);
  STATE.timers.push(timer);

  const controller = {
    version: VERSION,
    destroy() {
      if (STATE.destroyed) return;
      STATE.destroyed = true;
      STATE.timers.forEach(clearInterval);
      STATE.timers.length = 0;
      removeStage();
      STATE.airport = null;
      STATE.airportKey = '';
      STATE.active = false;
      console.info('[WetGround] v3 removed.');
    },
    inspect() {
      const s = STATE.airport ? getOrCreateState(STATE.airport.icao) : null;
      return {
        version: VERSION,
        active: STATE.active,
        airport: STATE.airport && STATE.airport.icao,
        center: STATE.airport && [STATE.airport.lat, STATE.airport.lon],
        rangeMeters: RADIUS,
        runwayCount: STATE.airport && STATE.airport.runways.length,
        water: s && { wet: s.wet, filmMm: s.filmMm, pocketMm: s.pocketMm, deepMm: s.deepMm, iceMm: s.iceMm, snowMm: s.snowMm, pavementC: s.pavementC },
        stage: !!STATE.stage
      };
    }
  };
  window.__GeoFSWetGroundAutoReflectV3 = controller;
  window.__GeoFSWetGroundAutoReflect = controller;

  console.info(`[WetGround] v${VERSION} loaded; airport auto-detection and no-UI SSR rendering started.`);
  detectAndUpdateAirport();
})();
