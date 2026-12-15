// Facades: one repeating tile per style (one bay wide x one storey high) plus shopfront tiles for
// ground floors and roofing textures.
// - Photo library (assets/facades/library.json): several photo tiles per style, generated for this
//   project and released with it (see assets/facades/README.md). Each tile knows its width/height
//   ratio, so a bay is as wide as the photo says, and its average colour, so a building with a known
//   colour gets the closest tile, nudged towards that colour.
// - Drawn tiles (canvas, below): the fallback when the library can't be loaded.
import * as THREE from 'three';

const LIB_BASE = new URL('../assets/facades/', import.meta.url);
const STOREY = 3; // metres: the storey height the photo tiles' aspect ratios refer to
let libPromise = null;

/** Load the photo facade library once (resolves to null if it is missing: drawn tiles are used). */
export function loadFacadeLibrary() {
  return (libPromise ??= (async () => {
    try {
      const r = await fetch(new URL('library.json', LIB_BASE));
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const lib = await r.json();
      const loader = new THREE.TextureLoader();
      const entries = [...Object.values(lib.walls).flat(), ...lib.shops, ...Object.values(lib.roofs)];
      await Promise.all(entries.map(async (e) => {
        const t = await loader.loadAsync(new URL(e.file, LIB_BASE).href);
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 8;
        t.name = `facade-${e.file.replace(/\.\w+$/, '')}`;
        t.userData.mimeType = 'image/jpeg';
        e.texture = t;
      }));
      return lib;
    } catch (err) {
      console.warn('Photo facade library unavailable, using drawn facades:', err);
      libPromise = null; // try again next build
      return null;
    }
  })());
}

const T = 256; // tile size in pixels

function canvas() {
  const c = document.createElement('canvas');
  c.width = c.height = T;
  return [c, c.getContext('2d')];
}
function noise(ctx, amount = 10, alpha = 0.06, seed = 1) {
  const rnd = seededRandom(seed);
  for (let i = 0; i < 1100; i++) {
    const g = 128 + (rnd() - 0.5) * 2 * amount * 8;
    ctx.fillStyle = `rgba(${g},${g},${g},${alpha})`;
    ctx.fillRect(rnd() * T, rnd() * T, 1 + rnd() * 3, 1 + rnd() * 3);
  }
}
function glass(ctx, x, y, w, h, top = '#3a4a58', bottom = '#1f2a33') {
  const g = ctx.createLinearGradient(x, y, x + w * 0.4, y + h);
  g.addColorStop(0, top); g.addColorStop(1, bottom);
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = 'rgba(255,255,255,0.08)'; // reflection streak
  ctx.beginPath(); ctx.moveTo(x, y + h * 0.65); ctx.lineTo(x + w * 0.55, y); ctx.lineTo(x + w * 0.75, y); ctx.lineTo(x, y + h * 0.9); ctx.fill();
}

const DRAW = {
  // Haussmann-like dressed stone: tall French windows, wrought-iron balcony, stone joints.
  stone(ctx) {
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, T, T);
    ctx.strokeStyle = 'rgba(120,110,95,0.35)'; ctx.lineWidth = 2;
    for (let y = 32; y < T; y += 48) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(T, y); ctx.stroke(); }
    noise(ctx, 6, 0.05, 101);
    ctx.fillStyle = '#f4efe6'; ctx.fillRect(0, 0, T, 12); // cornice line
    ctx.fillStyle = '#e9e1d2'; ctx.fillRect(72, 26, 112, 196); // surround
    glass(ctx, 82, 36, 92, 180);
    ctx.fillStyle = '#ece6da'; ctx.fillRect(125, 36, 6, 180); ctx.fillRect(82, 110, 92, 5); // mullions
    ctx.strokeStyle = '#2a2a2c'; ctx.lineWidth = 3; // balcony
    ctx.beginPath(); ctx.moveTo(64, 176); ctx.lineTo(192, 176); ctx.stroke();
    for (let x = 68; x <= 188; x += 8) { ctx.beginPath(); ctx.moveTo(x, 176); ctx.lineTo(x, 214); ctx.stroke(); }
    ctx.fillStyle = '#d9d0bf'; ctx.fillRect(60, 214, 136, 8);
  },
  // Painted render with wooden shutters and a sill.
  render(ctx) {
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, T, T);
    noise(ctx, 10, 0.07, 202);
    ctx.fillStyle = '#f2ede4'; ctx.fillRect(84, 52, 88, 150);
    glass(ctx, 92, 60, 72, 134);
    ctx.fillStyle = '#efe9df'; ctx.fillRect(126, 60, 5, 134); ctx.fillRect(92, 124, 72, 4);
    ctx.fillStyle = '#6f8a7a'; // shutters
    for (const x of [52, 172]) {
      ctx.fillRect(x, 56, 32, 142);
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      for (let y = 62; y < 194; y += 10) ctx.fillRect(x + 3, y, 26, 3);
      ctx.fillStyle = '#6f8a7a';
    }
    ctx.fillStyle = '#d6cfc2'; ctx.fillRect(78, 202, 100, 9); // sill
  },
  // Red brick with white frames and a stone lintel (the brick colour is in the tile).
  brick(ctx) {
    ctx.fillStyle = '#d9d6d0'; ctx.fillRect(0, 0, T, T); // neutral mortar, tinted by the sampled facade finish
    for (let r = 0; r < T / 16; r++) {
      for (let c = -1; c < T / 32 + 1; c++) {
        const x = c * 32 + (r % 2 ? 16 : 0), y = r * 16;
        const v = Math.sin((r + 1) * 127.1 + (c + 2) * 311.7) * 43758.5453;
        const s = 150 + (v - Math.floor(v)) * 35;
        ctx.fillStyle = `rgb(${s},${s * 0.98},${s * 0.94})`;
        ctx.fillRect(x + 1, y + 1, 30, 14);
      }
    }
    ctx.fillStyle = '#e8e2d8'; ctx.fillRect(80, 46, 96, 12); // lintel
    ctx.fillStyle = '#f6f4f0'; ctx.fillRect(84, 58, 88, 146);
    glass(ctx, 92, 66, 72, 130);
    ctx.fillStyle = '#f6f4f0'; ctx.fillRect(126, 66, 5, 130); ctx.fillRect(92, 128, 72, 4);
    ctx.fillStyle = '#e1dbd0'; ctx.fillRect(80, 204, 96, 8);
  },
  // Glass curtain wall with mullions and a floor slab band.
  modern(ctx) {
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, T, T);
    glass(ctx, 0, 0, T, 228, '#5b7387', '#2c3d4b');
    ctx.fillStyle = '#d7dde2';
    for (const x of [0, 126, 252]) ctx.fillRect(x - 3, 0, 7, 228);
    ctx.fillStyle = '#e9ecef'; ctx.fillRect(0, 228, T, 28);
    ctx.fillStyle = 'rgba(0,0,0,0.12)'; ctx.fillRect(0, 228, T, 4);
  },
  // 1960s precast concrete panels with square windows.
  concrete(ctx) {
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, T, T);
    noise(ctx, 12, 0.08, 404);
    ctx.strokeStyle = 'rgba(90,90,90,0.4)'; ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, T - 2, T - 2);
    ctx.fillStyle = '#e4e4e0'; ctx.fillRect(56, 50, 144, 140);
    glass(ctx, 64, 58, 128, 124);
    ctx.fillStyle = '#e4e4e0'; ctx.fillRect(126, 58, 5, 124);
  },
  // Corrugated cladding with a high strip window.
  industrial(ctx) {
    for (let x = 0; x < T; x += 12) {
      ctx.fillStyle = (x / 12) % 2 ? '#e6e8ea' : '#f7f8f9';
      ctx.fillRect(x, 0, 12, T);
    }
    glass(ctx, 0, 40, T, 44, '#56687a', '#36444f');
    ctx.fillStyle = '#c9ced3'; ctx.fillRect(0, 84, T, 6);
    for (let x = 0; x < T; x += 64) ctx.fillRect(x, 40, 4, 44);
  },
  // Ground-floor shopfront: sign band and large window (tile = one bay x ground-floor height).
  shop(ctx) {
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, T, T);
    noise(ctx, 8, 0.05, 303);
    ctx.fillStyle = '#c94f3d'; ctx.fillRect(10, 26, 236, 34); // sign / awning
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    for (let x = 10; x < 246; x += 24) ctx.fillRect(x, 26, 12, 34);
    ctx.fillStyle = '#2b2d30'; ctx.fillRect(14, 70, 228, 186); // frame
    glass(ctx, 20, 76, 216, 180, '#5f7280', '#25313a');
    ctx.fillStyle = '#2b2d30'; ctx.fillRect(160, 76, 6, 180);
  },
};

// bay/tints: drawn tiles only. roofKind: the roof covering when the data doesn't say (pitched roofs).
export const STYLES = {
  stone: { bay: 3.6, tints: ['#efe4cf', '#e8dcc4', '#f4ecdd'], roofKind: 'slate' },
  render: { bay: 3.4, tints: ['#f3e2c6', '#ecd0b0', '#dfe6e8', '#f6f1e8', '#eed9bd'], roofKind: 'tiles' },
  brick: { bay: 3.2, tints: ['#ffffff', '#f3e9e3', '#eadfd6'], roofKind: 'tiles' },
  modern: { bay: 3.0, tints: ['#e3ebf2', '#d4dde5', '#eef1f3'], roofKind: 'zinc' },
  concrete: { bay: 3.2, tints: ['#dcdad4', '#d2cfc6', '#e4e2dc'], roofKind: 'zinc' },
  industrial: { bay: 5.0, tints: ['#d2d6db', '#c4cad0', '#ddd8ce'], roofKind: 'zinc' },
  house: { bay: 3.8, tints: ['#efe3cc', '#f6f1e8', '#e8d6bb'], roofKind: 'tiles' },
};
DRAW.house = DRAW.render; // drawn fallback: the rendered wall with shutters
const SHOP_TINTS = ['#ffffff', '#f7e8c8', '#dbe8f2', '#e9f2dc'];

/** Deterministic 0..1 from a point (same building → same style every build). */
const rand01 = (x, y, k = 0) => {
  const s = Math.sin(x * 12.9898 + y * 78.233 + k * 37.719) * 43758.5453;
  return s - Math.floor(s);
};

// Exterior finish mix supplied for this add-on. The percentages are normalized because
// the source values sum to 99.9 due to rounding. A stable coordinate seed keeps colours
// unchanged when the same place is rebuilt.
export const EXTERIOR_COLOUR_DISTRIBUTION = [
  { name: 'ivory-cream', weight: 23.3, color: '#E9E0CF' },
  { name: 'white-offwhite', weight: 22.7, color: '#F2F1EC' },
  { name: 'greige', weight: 9.7, color: '#BDB5A7' },
  { name: 'beige', weight: 8.7, color: '#D8C4A4' },
  { name: 'light-gray', weight: 8.2, color: '#D0D0CC' },
  { name: 'brown', weight: 7.0, color: '#80634D' },
  { name: 'two-tone', weight: 6.8, color: null },
  { name: 'dark-gray-black', weight: 4.7, color: '#505254' },
  { name: 'green', weight: 4.1, color: '#7D8B70' },
  { name: 'navy-blue', weight: 3.9, color: '#526C84' },
  { name: 'terracotta-orange', weight: 0.8, color: '#B96D4E' },
];
const TWO_TONE_ACCENTS = ['#8B8174', '#9D8A72', '#777B7C', '#5F6E69', '#665B55', '#D4C9B7'];
function generatedExteriorFinish(x, y) {
  let pick = rand01(x, y, 11) * EXTERIOR_COLOUR_DISTRIBUTION.reduce((s, v) => s + v.weight, 0);
  let item = EXTERIOR_COLOUR_DISTRIBUTION[0];
  for (const v of EXTERIOR_COLOUR_DISTRIBUTION) { pick -= v.weight; if (pick <= 0) { item = v; break; } }
  if (item.name !== 'two-tone') return { color: item.color, accent: null, twoTone: false, family: item.name };
  const bases = ['#E9E0CF', '#F2F1EC', '#BDB5A7', '#D8C4A4', '#D0D0CC'];
  return {
    color: bases[Math.floor(rand01(x, y, 12) * bases.length)],
    accent: TWO_TONE_ACCENTS[Math.floor(rand01(x, y, 13) * TWO_TONE_ACCENTS.length)],
    twoTone: true,
    family: item.name,
  };
}
function seededRandom(seed) {
  let a = (Math.floor(Math.abs(seed) * 100000) ^ 0x9e3779b9) >>> 0;
  return () => { a += 0x6D2B79F5; let t = a; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

// Small, shared physically-based surface maps. These add subtle material relief without
// allocating a unique normal texture for every building. The main facade remains the
// photographic tile; these maps only supply fine mortar, plaster, panel and corrugation relief.
const RELIEF_SIZE = 256;
function reliefTexture(canvas, name, colourSpace = THREE.NoColorSpace) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = colourSpace;
  t.anisotropy = 8;
  t.name = name;
  return t;
}
function makeReliefMaps(style) {
  const heightCanvas = document.createElement('canvas');
  heightCanvas.width = heightCanvas.height = RELIEF_SIZE;
  const hctx = heightCanvas.getContext('2d', { willReadFrequently: true });
  hctx.fillStyle = '#808080'; hctx.fillRect(0, 0, RELIEF_SIZE, RELIEF_SIZE);
  const rnd = seededRandom(({ stone: 71, render: 72, brick: 73, modern: 74, concrete: 75, industrial: 76, house: 77 })[style] || 99);
  const line = (x1, y1, x2, y2, width, shade) => { hctx.strokeStyle = `rgb(${shade},${shade},${shade})`; hctx.lineWidth = width; hctx.beginPath(); hctx.moveTo(x1, y1); hctx.lineTo(x2, y2); hctx.stroke(); };
  if (style === 'brick') {
    for (let y = 0; y <= 256; y += 16) line(0, y, 256, y, 1.7, 76);
    for (let row = 0; row < 16; row++) {
      const off = row % 2 ? 16 : 0;
      for (let x = off; x <= 256; x += 32) line(x, row * 16, x, row * 16 + 16, 1.4, 88);
    }
  } else if (style === 'stone') {
    for (let row = 0; row < 4; row++) {
      const y = row * 64; line(0, y, 256, y, 2, 74);
      const off = row % 2 ? 38 : 0;
      for (let x = off; x <= 256; x += 76) line(x, y, x, y + 64, 1.6, 91);
    }
  } else if (style === 'concrete') {
    for (let y = 0; y <= 256; y += 128) line(0, y, 256, y, 2, 92);
    for (let x = 0; x <= 256; x += 128) line(x, 0, x, 256, 2, 92);
  } else if (style === 'industrial') {
    for (let x = 0; x <= 256; x += 12) { line(x, 0, x, 256, 1.4, 100); line(x + 3, 0, x + 3, 256, 1, 145); }
  } else if (style === 'modern') {
    for (let x = 0; x <= 256; x += 64) line(x, 0, x, 256, 2.4, 94);
    for (let y = 0; y <= 256; y += 96) line(0, y, 256, y, 2.2, 98);
  }
  // Micro-pitting / plaster grain; use wrapped coordinates so the map tiles cleanly.
  for (let i = 0; i < 1700; i++) {
    const x = rnd() * 256, y = rnd() * 256, r = style === 'render' || style === 'house' ? 0.4 + rnd() * 1.2 : 0.3 + rnd() * 0.8;
    const shade = 112 + Math.floor(rnd() * 32);
    hctx.fillStyle = `rgb(${shade},${shade},${shade})`;
    hctx.beginPath(); hctx.arc(x, y, r, 0, Math.PI * 2); hctx.fill();
  }
  const hd = hctx.getImageData(0, 0, 256, 256).data;
  const normalCanvas = document.createElement('canvas'); normalCanvas.width = normalCanvas.height = 256;
  const nctx = normalCanvas.getContext('2d'); const nd = nctx.createImageData(256, 256);
  const sample = (x, y) => hd[( ((y + 256) % 256) * 256 + ((x + 256) % 256)) * 4] / 255;
  const strength = style === 'modern' ? 0.28 : style === 'industrial' ? 0.52 : 0.42;
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    const dx = (sample(x - 1, y) - sample(x + 1, y)) * strength;
    const dy = (sample(x, y - 1) - sample(x, y + 1)) * strength;
    let nx = dx, ny = dy, nz = 1; const inv = 1 / Math.hypot(nx, ny, nz); nx *= inv; ny *= inv; nz *= inv;
    const i = (y * 256 + x) * 4; nd.data[i] = 128 + nx * 127; nd.data[i + 1] = 128 + ny * 127; nd.data[i + 2] = 128 + nz * 127; nd.data[i + 3] = 255;
  }
  nctx.putImageData(nd, 0, 0);
  const roughCanvas = document.createElement('canvas'); roughCanvas.width = roughCanvas.height = 256;
  const rctx = roughCanvas.getContext('2d'); const rd = rctx.createImageData(256, 256);
  const roughBase = style === 'modern' ? 125 : style === 'industrial' ? 175 : 220;
  for (let i = 0; i < rd.data.length; i += 4) {
    const v = Math.max(0, Math.min(255, roughBase + (hd[i] - 128) * 0.18));
    rd.data[i] = rd.data[i + 1] = rd.data[i + 2] = v; rd.data[i + 3] = 255;
  }
  rctx.putImageData(rd, 0, 0);
  return { normalMap: reliefTexture(normalCanvas, `facade-normal-${style}`), roughnessMap: reliefTexture(roughCanvas, `facade-roughness-${style}`) };
}
function appearanceTexture(source, { color = null, accent = null, weathering = 0, seed = 1 } = {}) {
  const image = source?.image;
  if (!image) return source;
  const iw = image.naturalWidth || image.videoWidth || image.width || 512;
  const ih = image.naturalHeight || image.videoHeight || image.height || 512;
  const scale = Math.min(1, 1024 / Math.max(iw, ih)); // cap memory, but preserve the source aspect ratio
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(iw * scale));
  c.height = Math.max(1, Math.round(ih * scale));
  const ctx = c.getContext('2d');
  // Appearance overlays are authored in a 512×512 virtual tile. Scaling both axes to the
  // image's native aspect keeps portrait and landscape facade photos from being squashed.
  ctx.scale(c.width / 512, c.height / 512);
  ctx.drawImage(image, 0, 0, 512, 512);
  if (color) {
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.globalAlpha = 0.34;
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 512, 512);
    ctx.restore();
  }
  if (accent) {
    ctx.save();
    const plinth = ctx.createLinearGradient(0, 420, 0, 512);
    plinth.addColorStop(0, 'rgba(255,255,255,0)');
    plinth.addColorStop(0.12, accent);
    plinth.addColorStop(1, accent);
    ctx.fillStyle = plinth;
    ctx.fillRect(0, 420, 512, 92);
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = '#F5F1E8';
    ctx.fillRect(0, 418, 512, 3);
    // Fine plinth grain makes the two-tone band read as a separate coating, not a flat sticker.
    const rnd = seededRandom(seed + 911);
    ctx.globalAlpha = 0.12;
    for (let i = 0; i < 650; i++) {
      const shade = Math.floor(100 + rnd() * 90);
      ctx.fillStyle = `rgba(${shade},${shade},${shade},0.24)`;
      ctx.fillRect(rnd() * 512, 426 + rnd() * 86, 1 + rnd() * 2, 1 + rnd() * 2);
    }
    ctx.restore();
  }
  if (weathering > 0.015) {
    const rnd = seededRandom(seed);
    const strength = Math.max(0, Math.min(1, weathering));
    ctx.save();
    // Dust, splash-back and damp staining at the base of the wall.
    const base = ctx.createLinearGradient(0, 330, 0, 512);
    base.addColorStop(0, 'rgba(75,68,58,0)');
    base.addColorStop(0.58, `rgba(75,68,58,${0.07 + strength * 0.11})`);
    base.addColorStop(1, `rgba(50,47,42,${0.08 + strength * 0.19})`);
    ctx.fillStyle = base; ctx.fillRect(0, 330, 512, 182);
    // Occasional rain-runoff streaks below sills and frame edges.
    const streaks = 3 + Math.floor(rnd() * (5 + strength * 10));
    for (let i = 0; i < streaks; i++) {
      const x = 18 + rnd() * 476;
      const y = 75 + rnd() * 300;
      const h = 28 + rnd() * (80 + strength * 120);
      const w = 1 + rnd() * 4;
      const g = ctx.createLinearGradient(x, y, x + w, y + h);
      g.addColorStop(0, `rgba(66,61,53,${0.015 + strength * 0.035})`);
      g.addColorStop(1, `rgba(66,61,53,0)`);
      ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
    }
    // Small, non-uniform grime patches: never applied to every building.
    for (let i = 0; i < 4 + Math.floor(rnd() * 8); i++) {
      const x = rnd() * 512, y = 315 + rnd() * 190, rx = 5 + rnd() * 28, ry = 3 + rnd() * 15;
      const g = ctx.createRadialGradient(x, y, 1, x, y, Math.max(rx, ry));
      g.addColorStop(0, `rgba(61,56,48,${0.025 + strength * 0.07})`);
      g.addColorStop(1, 'rgba(61,56,48,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(x, y, rx, ry, rnd() * 0.5, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.name = `facade-appearance-${Math.round(weathering * 10)}-${accent ? '2tone' : 'single'}`;
  t.userData.mimeType = 'image/jpeg';
  return t;
}

// IGN BD TOPO building materials (codes from the French land registry "fichiers fonciers"; each
// digit is a material, the first one is the main one). Walls: 1 stone, 2 millstone, 3 concrete,
// 4 brick, 5 breeze block, 6 wood, 9 other. Roofs: 1 tiles, 2 slate, 3 zinc/aluminium, 4 concrete.
const IGN_WALL = { 1: ['stone', null], 2: ['stone', '#d8bf9c'], 3: ['concrete', null], 4: ['brick', null], 5: ['render', '#d9d4c8'], 6: ['render', '#b08a62'] };
// roof kinds: tiles, slate, zinc, flat (gravel / concrete / membrane), grass, glass
const ROOF_COLOUR = { tiles: '#b5643f', slate: '#4f5861', zinc: '#9aa6b0', flat: '#9d9d98', grass: '#6f8f4e', glass: '#8fb3c8' };
const IGN_ROOF = { 1: 'tiles', 2: 'slate', 3: 'zinc', 4: 'flat' };
const OSM_ROOF_MATERIAL = [[/tile|clay/, 'tiles'], [/slate/, 'slate'], [/metal|tin|zinc|copper|steel/, 'zinc'], [/concrete|asphalt|tar|gravel|membrane|bitumen/, 'flat'], [/grass|plant/, 'grass'], [/glass/, 'glass']];

/** Any CSS colour (name or hex) → '#rrggbb' quantised to 4 bits per channel, or null. */
function cssColour(c) {
  if (!c) return null;
  try {
    const col = new THREE.Color().setStyle(String(c).trim().replace(/_/g, ''), THREE.SRGBColorSpace);
    const q = (x) => (Math.round(x * 15) * 17).toString(16).padStart(2, '0');
    return `#${q(col.r)}${q(col.g)}${q(col.b)}`;
  } catch { return null; }
}

/**
 * Pick a style for a building from its tags (IGN usage & materials / OSM building, material,
 * colours), its height and a stable pseudo-random number.
 * Returns { style, pick, shopPick, shop, wallColour?, roofKind?, roofColour? }: pick/shopPick are
 * stable 0..1 numbers the kit turns into a tile variant; colours come from the data only.
 */
export function chooseStyle(b, cx, cy, area = 0, attached = false) {
  const t = b.tags || {};
  const r = rand01(cx, cy), r2 = rand01(cx, cy, 1), r3 = rand01(cx, cy, 2), r4 = rand01(cx, cy, 3);
  const usage = `${t.usage || ''} ${t.building || ''} ${t.nature || ''}`.toLowerCase();
  const mat = `${t['building:material'] || ''} ${t['building:facade:material'] || ''}`.toLowerCase();
  const ignWall = IGN_WALL[String(t.wallMat || '')[0]];
  let style;
  const mappedWallColour = cssColour(t['building:colour'] || t['building:facade:colour']);
  const finish = mappedWallColour ? { color: mappedWallColour, accent: null, twoTone: false, family: 'mapped' } : generatedExteriorFinish(cx, cy);
  let wallColour = finish.color;
  // churches, castles, monuments: dressed stone whatever their height (a 66 m cathedral tower is not an office block)
  const heritage = /relig|eglise|église|chapelle|cathédrale|cathedral|church|chapel|castle|château|chateau|monument|tour, donjon|fort, blockhaus|arc de triomphe|temple|mosque|synagogue/.test(usage);
  // Single-family houses (and their garages / sheds, which look like them, not like warehouses):
  // OSM says so, or a small low building whose use is residential or unknown (IGN "Indifférencié",
  // OSM building=yes): at most 2 storeys, ~10 m, a few hundred m² on the ground.
  const ob = t.building || '', iu = (t.usage || '').trim().toLowerCase(), small = area > 0 && b.height > 0 && (b.floors || 0) <= 2;
  const osmHouse = /^(house|detached|semidetached_house|semi|bungalow|terrace|farm|farmhouse|cabin|villa|hut)$/.test(ob)
    || (/^(yes|residential)$/.test(ob) && !attached && small && b.height <= 9 && area >= 30 && area < 220) // generic: free-standing only
    || (/^(garage|garages|shed|carport)$/.test(ob) && small && area < 80);
  const ignHouse = 'usage' in t && small && (
    (/^(résidentiel|indifférencié|)$/.test(iu) && b.height <= 10 && area < 280)
    || (/annexe/.test(iu) && area < 80 && b.height <= 6)); // garages, sheds
  const house = !heritage && (osmHouse || ignHouse);
  let material = null; // for houses: which kind of house tile (render, brick, stone, wood)
  if (heritage && !/brick/.test(mat)) style = 'stone';
  else if (house) {
    style = 'house';
    material = /brick/.test(mat) ? 'brick' : /stone|sandstone|limestone/.test(mat) ? 'stone' : /wood|timber/.test(mat) ? 'wood'
      : /plaster|render|stucco|concrete|cement/.test(mat) ? 'render'
      : ignWall ? (ignWall[0] === 'render' && ignWall[1] === '#b08a62' ? 'wood' : ignWall[0] === 'concrete' ? 'render' : ignWall[0]) : null;
  }
  else if (/brick/.test(mat)) style = 'brick';
  else if (/glass/.test(mat)) style = 'modern';
  else if (/stone|sandstone|limestone/.test(mat)) style = 'stone';
  else if (/metal|steel|aluminium/.test(mat)) style = 'industrial';
  else if (/concrete|cement|panel/.test(mat)) style = 'concrete';
  else if (/plaster|render|stucco/.test(mat)) style = 'render';
  else if (/wood|timber/.test(mat)) { style = 'render'; }
  else if (/industr|agricol|warehouse|hangar|annexe|garage|shed|silo|serre/.test(usage)) style = 'industrial';
  else if (ignWall) { style = ignWall[0]; }
  else if (b.height > 32 || /office|commercial|retail|commerce|services/.test(usage) && r < 0.5) style = r < 0.25 && b.height > 32 ? 'concrete' : 'modern';
  else if (b.height >= 13) style = r < 0.5 ? 'stone' : r < 0.8 ? 'render' : r < 0.92 ? 'brick' : 'concrete';
  else style = r < 0.6 ? 'render' : r < 0.85 ? 'brick' : 'stone';
  // The sampled exterior palette is applied to brick too; the texture is intentionally neutral.

  const rm = (t['roof:material'] || '').toLowerCase();
  const hit = rm && OSM_ROOF_MATERIAL.find(([re]) => re.test(rm));
  const roofKind = hit ? hit[1] : IGN_ROOF[String(t.roofMat || '')[0]] || null;
  const roofColour = cssColour(t['roof:colour']);

  const shop = !heritage && !house && style !== 'industrial' && b.height >= 8 && (/commerc|retail|services|mixed/.test(usage) || (b.height >= 12 && r2 < 0.55));
  const weathering = rand01(cx, cy, 17) < 0.22 ? 0.55 : 0;
  // Only a small bank of shared weathering variants is used: a per-building canvas texture
  // would make large urban exports consume hundreds of MB of GPU memory.
  const weatheringVariant = weathering ? Math.floor(rand01(cx, cy, 19) * 3) : 0;
  return { style, house, material, pick: r3, shopPick: r4, shop, heritage, wallColour, wallColour2: finish.accent, twoTone: finish.twoTone, colourFamily: finish.family, weathering, weatheringVariant, roofKind, roofColour };
}

/** Material colour that makes a photo whose average is `mean` look like `colour` (softened, ≤ 1). */
function tintFor(colour, mean) {
  const c = new THREE.Color(colour), m = new THREE.Color(mean);
  let f = [c.r / Math.max(m.r, 0.02), c.g / Math.max(m.g, 0.02), c.b / Math.max(m.b, 0.02)].map((x) => 1 + (x - 1) * 0.75);
  const k = Math.max(1, ...f);
  f = f.map((x) => Math.max(0.25, x / k));
  return new THREE.Color(f[0], f[1], f[2]);
}
const colourDist = (a, b) => { const x = new THREE.Color(a), y = new THREE.Color(b); return (x.r - y.r) ** 2 + (x.g - y.g) ** 2 + (x.b - y.b) ** 2; };

/**
 * Lazily-built materials, shared by all buildings of one build.
 *   facade(style, pick, colour?) → { material, bay }      bay: metres per tile across
 *   shop(pick, height)           → { material, bay }      one shopfront, `height` metres tall
 *   roof(kind, colour?)          → { material, metres }   metres per texture repeat (0: plain colour)
 * lib: the photo library (loadFacadeLibrary), or null for drawn tiles.
 */
export function createFacadeKit(lib = null) {
  const drawn = drawnKit();
  const materials = {};
  const textureVariants = new Map();
  const reliefCache = new Map();
  const relief = (style) => { if (!reliefCache.has(style)) reliefCache.set(style, makeReliefMaps(style)); return reliefCache.get(style); };
  const appearanceMap = (source, appearance = {}) => {
    const key = [source?.uuid || source?.name || 'none', appearance.color || '', appearance.accent || '', (appearance.weathering ? 1 : 0), appearance.variant || 0].join('|');
    if (!appearance.color && !appearance.accent && !appearance.weathering) return source;
    if (!textureVariants.has(key)) textureVariants.set(key, appearanceTexture(source, appearance));
    return textureVariants.get(key);
  };
  const mat = (key, make) => (materials[key] ??= Object.assign(make(), { name: key }));
  return {
    facade(style, pick, colour = null, material = null, appearance = {}) {
      let list = lib?.walls[style];
      // tiles of the right material when the data says which (a brick house gets a brick house tile)
      if (material && list?.some((e) => e.material === material)) list = list.filter((e) => e.material === material);
      if (!list?.length) {
        const tint = Math.floor(pick * STYLES[style].tints.length);
        return { material: drawn.wall(style, tint, colour, appearance), bay: STYLES[style].bay };
      }
      // a known colour picks the closest photo; otherwise the stable random pick
      let i = Math.floor(pick * list.length) % list.length;
      if (colour) i = list.reduce((best, e, k) => (colourDist(e.mean, colour) < colourDist(list[best].mean, colour) ? k : best), 0);
      const e = list[i];
      const glassy = style === 'modern';
      const app = { color: appearance.twoTone ? colour : null, accent: appearance.twoTone ? appearance.accent : null, weathering: appearance.weathering || 0, variant: appearance.weatheringVariant || 0, seed: appearance.weatheringVariant || pick };
      const mapTexture = appearanceMap(e.texture, app);
      const maps = relief(style);
      const accentKey = appearance.twoTone ? `-two-${appearance.accent || 'none'}` : '';
      const wallMat = mat(`wall-${e.file.replace(/\.\w+$/, '')}${colour ? `-${colour}` : ''}${accentKey}-w${appearance.weathering ? 1 : 0}-v${appearance.weatheringVariant || 0}`, () => new THREE.MeshStandardMaterial({
        map: mapTexture, color: !appearance.twoTone && colour ? tintFor(colour, e.mean) : 0xffffff,
        normalMap: maps.normalMap, normalScale: new THREE.Vector2(glassy ? 0.035 : 0.085, glassy ? 0.035 : 0.085),
        roughnessMap: maps.roughnessMap, roughness: glassy ? 0.34 : 0.9, metalness: glassy ? 0.12 : 0,
        userData: { mean: e.mean }, // its wall colour, for the plain-walls option
      }));
      return { material: wallMat, bay: e.aspect * STOREY };
    },
    shop(pick, height) {
      if (!lib?.shops.length) return { material: drawn.shop(Math.floor(pick * 8)), bay: 3.4 };
      const e = lib.shops[Math.floor(pick * lib.shops.length) % lib.shops.length];
      const material = mat(e.file.replace(/\.\w+$/, ''), () => new THREE.MeshStandardMaterial({ map: e.texture, roughness: 0.6, userData: { mean: e.mean } }));
      return { material, bay: e.aspect * height };
    },
    roof(kind, colour = null) {
      const e = lib?.roofs[kind];
      if (!e) return { material: mat(`roof-${colour || kind}`, () => new THREE.MeshStandardMaterial({ color: colour || ROOF_COLOUR[kind] || ROOF_COLOUR.flat, roughness: 0.9 })), metres: 0 };
      const roofStyle = kind === 'tiles' ? 'brick' : kind === 'slate' ? 'stone' : kind === 'zinc' ? 'industrial' : kind === 'glass' ? 'modern' : 'concrete';
      const maps = relief(roofStyle);
      const material = mat(`roof-${kind}${colour ? `-${colour}` : ''}`, () => new THREE.MeshStandardMaterial({
        map: e.texture, color: colour ? tintFor(colour, e.mean) : 0xffffff, normalMap: maps.normalMap,
        normalScale: new THREE.Vector2(0.045, 0.045), roughnessMap: maps.roughnessMap,
        roughness: kind === 'zinc' ? 0.48 : kind === 'glass' ? 0.28 : 0.9, metalness: kind === 'zinc' ? 0.32 : kind === 'glass' ? 0.08 : 0,
      }));
      return { material, metres: e.metres };
    },
  };
}

/** The drawn (canvas) tiles. */
function drawnKit() {
  const textures = {}, materials = {}, reliefs = {};
  const relief = (style) => (reliefs[style] ??= makeReliefMaps(style));
  const tex = (name) => {
    if (textures[name]) return textures[name];
    const [c, ctx] = canvas();
    DRAW[name](ctx);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    t.name = `facade-${name}`;
    t.userData.mimeType = 'image/jpeg';
    return (textures[name] = t);
  };
  return {
    /** colour: a real wall colour from the data ('#rrggbb'), otherwise one of the style's tints. */
    wall(style, tint, colour = null, appearance = {}) {
      const variant = appearance.weatheringVariant || 0;
      const key = `wall-${style}-${colour || tint}-${appearance.twoTone ? appearance.accent : ''}-${appearance.weathering ? 1 : 0}-v${variant}`;
      if (!materials[key]) {
        const base = tex(style);
        const map = (appearance.twoTone || appearance.weathering) ? appearanceTexture(base, { color: appearance.twoTone ? colour : null, accent: appearance.twoTone ? appearance.accent : null, weathering: appearance.weathering || 0, seed: variant + tint * 17 }) : base;
        const maps = relief(style);
        materials[key] = new THREE.MeshStandardMaterial({ map, color: appearance.twoTone ? 0xffffff : (colour || STYLES[style].tints[tint]), normalMap: maps.normalMap, normalScale: new THREE.Vector2(0.08, 0.08), roughnessMap: maps.roughnessMap, roughness: style === 'modern' ? 0.35 : 0.88, metalness: style === 'modern' ? 0.12 : 0 });
        materials[key].name = key;
      }
      return materials[key];
    },
    shop(tint) {
      const key = `shop-${tint % SHOP_TINTS.length}`;
      if (!materials[key]) {
        materials[key] = new THREE.MeshStandardMaterial({ map: tex('shop'), color: SHOP_TINTS[tint % SHOP_TINTS.length], roughness: 0.6 });
        materials[key].name = key;
      }
      return materials[key];
    },
  };
}
