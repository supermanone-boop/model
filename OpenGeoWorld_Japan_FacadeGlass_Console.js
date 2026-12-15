(() => {
  'use strict';

  const APP = window.opengeoworld;
  if (!APP?.state || !APP?.scene || !APP?.map) {
    console.error('[OGW-JP] OpenGeoWorldが見つかりません。3D生成画面で実行してください。');
    return;
  }
  try { window.__OGW_JAPAN_REALISM__?.stop?.(); } catch (e) { console.warn('[OGW-JP] 前版アドオン停止時の警告:', e); }
  try { window.__OGW_JAPAN_FACADE_GLASS__?.stop?.(); } catch (e) { console.warn('[OGW-JP] 旧Glassアドオン停止時の警告:', e); }

  const state = APP.state;
  const scene = APP.scene;
  const $ = (id) => document.getElementById(id);
  const originalJson = Response.prototype.json;
  const modelDescriptor = Object.getOwnPropertyDescriptor(state, 'model');
  const originalEnv = scene.environment;
  const patched = new WeakSet();
  const backups = [];
  const newTextures = new Set();
  const generatedCounts = Object.create(null);
  const inferCounts = Object.create(null);
  let installed = true;
  let modelHooked = false;
  let envTexture = null;
  let panel = null;
  let glassIntensity = 8.0;
  let applyCount = 0;

  // Exact integer counts from the user's 485-person exterior-wall-paint survey.
  // Percentages in the source are rounded to one decimal (sum 99.9); counts sum exactly 485.
  const PALETTE = Object.freeze([
    { key:'ivory-cream', label:'アイボリー・クリーム', count:113, percent:23.3, hex:'#e9ddc8' },
    { key:'white-off-white', label:'白・オフホワイト', count:110, percent:22.7, hex:'#eeede8' },
    { key:'greige', label:'グレージュ', count:47, percent:9.7, hex:'#bcb5aa' },
    { key:'beige', label:'ベージュ', count:42, percent:8.7, hex:'#d7c2a2' },
    { key:'light-gray', label:'ライトグレー', count:40, percent:8.2, hex:'#c7c9c8' },
    { key:'brown', label:'ブラウン・こげ茶', count:34, percent:7.0, hex:'#765b49' },
    { key:'two-tone', label:'2色以上の塗り分け', count:33, percent:6.8, hex:'#e8dfd1', secondary:'#948b80' },
    { key:'dark-gray-black', label:'ダークグレー・黒', count:23, percent:4.7, hex:'#55575a' },
    { key:'green', label:'グリーン', count:20, percent:4.1, hex:'#7e8b6e' },
    { key:'navy-blue', label:'ネイビー・青', count:19, percent:3.9, hex:'#526b83' },
    { key:'terracotta-orange', label:'テラコッタ・オレンジ', count:4, percent:0.8, hex:'#bf7658' },
  ]);
  const SAMPLE_SIZE = PALETTE.reduce((n, p) => n + p.count, 0);
  if (SAMPLE_SIZE !== 485) throw new Error('[OGW-JP] 色データ件数が485ではありません');

  const MATERIAL_RULES = [
    [/^(house|detached|semidetached_house|semi_detached|bungalow|terrace|residential|farmhouse|cabin|villa|dormitory|apartments)$/i, 'plaster', 'residential'],
    [/^(office|hotel|hotel_resort|commercial)$/i, 'glass', 'glass-office'],
    [/^(retail|supermarket|department_store|mall)$/i, 'glass', 'glass-commercial'],
    [/^(school|university|kindergarten|hospital|clinic|civic|public|government|library|museum|fire_station|police|sports_hall|sports_centre|stadium)$/i, 'concrete', 'public'],
    [/^(industrial|warehouse|factory|hangar|barn|farm_auxiliary|service|storage_tank)$/i, 'metal', 'industrial'],
    [/^(train_station|transportation|terminal|transportation_terminal)$/i, 'concrete', 'transport'],
    [/^(church|cathedral|chapel|temple|shrine|mosque|synagogue|religious)$/i, null, 'heritage'],
  ];

  function hash32(value) {
    let h = 2166136261;
    const s = String(value ?? '');
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function weightedPalette(seed) {
    let slot = hash32(seed) % SAMPLE_SIZE;
    for (const item of PALETTE) {
      if (slot < item.count) return item;
      slot -= item.count;
    }
    return PALETTE[0];
  }
  function isJapan(lat, lon) { return lat >= 24 && lat <= 46 && lon >= 122 && lon <= 147; }

  function inferBuilding(tags) {
    const b = String(tags.building || '').trim().toLowerCase();
    const levels = Number.parseFloat(tags['building:levels']) || 0;
    const height = Number.parseFloat(String(tags.height || '').replace(/\s*m$/i, '')) || levels * 3;
    const usage = `${tags.amenity || ''} ${tags.office || ''} ${tags.shop || ''} ${tags.tourism || ''} ${tags.landuse || ''}`.toLowerCase();
    for (const [re, material, kind] of MATERIAL_RULES) {
      if (!re.test(b)) continue;
      if (kind.startsWith('glass')) {
        if (height >= 20 || levels >= 6) return { material:'glass', kind };
        return { material:'concrete', kind:'low-rise-commercial' };
      }
      return { material, kind };
    }
    if (/office|hotel|commercial|retail|supermarket|department_store|mall/.test(usage)) {
      return height >= 20 || levels >= 6 ? { material:'glass', kind:'glass-usage' } : { material:'concrete', kind:'low-rise-commercial' };
    }
    if (/school|university|hospital|clinic|government|public_transport|train_station/.test(usage)) return { material:'concrete', kind:'public-usage' };
    return null;
  }

  // The original app uses Response.json() for Overpass. Preserve original OSM tags; only add
  // the separate facade-material hint that facades.js / chooseStyle() already understands.
  const jsonWrapper = async function (...args) {
    const data = await originalJson.apply(this, args);
    if (!installed || !data || !Array.isArray(data.elements) || !/overpass|interpreter/i.test(String(this.url || ''))) return data;
    const picked = state.picked;
    if (!picked || !isJapan(picked.lat, picked.lon)) return data;
    let changed = 0;
    for (const el of data.elements) {
      const tags = el?.tags;
      if (!tags?.building || tags['building:material'] || tags['building:facade:material']) continue;
      const inferred = inferBuilding(tags);
      if (!inferred?.material) continue;
      tags['building:facade:material'] = inferred.material;
      tags.__ogw_japan_facade_class = inferred.kind;
      inferCounts[inferred.kind] = (inferCounts[inferred.kind] || 0) + 1;
      changed++;
    }
    if (changed) console.info(`[OGW-JP] 建物用途から外壁クラスを補完: ${changed}件`, { ...inferCounts });
    return data;
  };
  Response.prototype.json = jsonWrapper;

  const SIZE = 512;
  const EQUIRECTANGULAR_REFLECTION_MAPPING = 303; // Three.js EquirectangularReflectionMapping
  const REPEAT_WRAPPING = 1000;
  const CLAMP_TO_EDGE = 1001;
  const GLASS_VARIANTS = [
    { key:'silver', label:'シルバー反射', base:'#8499a5', hi:'#e5edf0', low:'#394b57', roughness:0.045, env:7.0 },
    { key:'neutral', label:'標準グレーガラス', base:'#687780', hi:'#d5dfe3', low:'#29363e', roughness:0.035, env:7.5 },
    { key:'smoke', label:'スモークグレー', base:'#46515a', hi:'#b7c3c9', low:'#18232b', roughness:0.028, env:8.0 },
    { key:'dark', label:'ブラックミラー', base:'#202a32', hi:'#9eabb3', low:'#090f15', roughness:0.022, env:8.5 },
    { key:'blue', label:'ブルーグレー', base:'#627f91', hi:'#e1edf1', low:'#223846', roughness:0.04, env:7.2 },
  ];

  function rgb(hex) {
    const s = String(hex).replace('#','');
    return [parseInt(s.slice(0,2),16), parseInt(s.slice(2,4),16), parseInt(s.slice(4,6),16)];
  }
  function shade(hex, factor) {
    const c = rgb(hex).map(v => Math.max(0, Math.min(255, Math.round(v * factor))));
    return `rgb(${c[0]},${c[1]},${c[2]})`;
  }
  function textureCanvas() {
    const c = document.createElement('canvas'); c.width = c.height = SIZE;
    const ctx = c.getContext('2d', { alpha:false });
    return [c, ctx];
  }
  function noise(ctx, seed, count, alpha = 0.025) {
    let s = seed >>> 0;
    const rand = () => { s = (Math.imul(s,1664525)+1013904223)>>>0; return s/4294967296; };
    for (let i=0;i<count;i++) {
      const x=rand()*SIZE, y=rand()*SIZE, v=rand()>.5?255:35;
      ctx.fillStyle=`rgba(${v},${v},${v},${alpha*rand()})`;
      ctx.fillRect(x,y,1+rand()*3,1+rand()*2);
    }
  }
  function glassPane(ctx,x,y,w,h,variant,seed) {
    const g=ctx.createLinearGradient(x,y,x+w*.22,y+h);
    g.addColorStop(0,variant.hi); g.addColorStop(.2,variant.base); g.addColorStop(.72,variant.low); g.addColorStop(1,shade(variant.base,1.25));
    ctx.fillStyle=g; ctx.fillRect(x,y,w,h);
    // reflected sky and soft cloud bands are baked into the texture, so GLB viewers still show glass.
    ctx.save(); ctx.beginPath(); ctx.rect(x,y,w,h); ctx.clip();
    const rg=ctx.createLinearGradient(x+w*.04,y+h*.72,x+w*.8,y+h*.12);
    rg.addColorStop(0,'rgba(255,255,255,0)'); rg.addColorStop(.36,'rgba(245,250,252,.38)'); rg.addColorStop(.53,'rgba(255,255,255,.08)'); rg.addColorStop(1,'rgba(255,255,255,0)');
    ctx.fillStyle=rg; ctx.beginPath(); ctx.moveTo(x-w*.1,y+h*.9); ctx.lineTo(x+w*.42,y-h*.1); ctx.lineTo(x+w*.72,y-h*.1); ctx.lineTo(x+w*.05,y+h); ctx.closePath(); ctx.fill();
    ctx.fillStyle='rgba(225,237,243,.10)';
    for(let i=0;i<4;i++){const yy=y+h*(.18+i*.19+((seed+i*7)%11)/100);ctx.fillRect(x,yy,w,h*.018);}
    ctx.fillStyle='rgba(5,12,18,.12)'; ctx.fillRect(x,y+h*.78,w,h*.22);
    ctx.restore();
    ctx.strokeStyle='rgba(215,226,231,.55)'; ctx.lineWidth=Math.max(2,w*.012); ctx.strokeRect(x+1,y+1,w-2,h-2);
  }
  function drawWindow(ctx,x,y,w,h,seed,frame='#d8dcda',balcony=false) {
    ctx.fillStyle='rgba(0,0,0,.22)'; ctx.fillRect(x-8,y-7,w+16,h+16);
    ctx.fillStyle='#5b6265'; ctx.fillRect(x-5,y-5,w+10,h+10);
    const v=GLASS_VARIANTS[seed%GLASS_VARIANTS.length];
    glassPane(ctx,x,y,w,h,v,seed);
    ctx.fillStyle=frame;
    ctx.fillRect(x+w*.49-3,y,6,h); ctx.fillRect(x,y+h*.51-3,w,6);
    ctx.fillRect(x-3,y-3,w+6,5); ctx.fillRect(x-3,y+h-2,w+6,5);
    ctx.fillStyle='rgba(255,255,255,.5)'; ctx.fillRect(x+4,y+3,w*.12,2);
    if(balcony){
      ctx.fillStyle='#c4c9c8';ctx.fillRect(x-12,y+h+7,w+24,9);
      ctx.fillStyle='#70797d';ctx.fillRect(x-12,y+h+16,w+24,4);
      ctx.fillStyle='#aab3b5';ctx.fillRect(x-12,y+h+20,3,25);ctx.fillRect(x+w+9,y+h+20,3,25);
      for(let i=1;i<9;i++)ctx.fillRect(x-12+(w+24)*i/9,y+h+20,2,25);
    }
  }

  function drawFacade(style, base, seedText) {
    const [canvas,ctx]=textureCanvas();
    const seed=hash32(seedText);
    const wall=base || '#e9ddc8';
    ctx.fillStyle=wall;ctx.fillRect(0,0,SIZE,SIZE);
    const edge=shade(wall,.82), highlight=shade(wall,1.08);
    noise(ctx,seed,950,.018);

    if(style==='house'){
      // Japanese siding panel, one bay / one storey, with an aluminium sliding window.
      for(let y=12;y<SIZE;y+=34){ctx.fillStyle='rgba(80,84,84,.10)';ctx.fillRect(0,y,SIZE,2);ctx.fillStyle='rgba(255,255,255,.22)';ctx.fillRect(0,y+2,SIZE,2);}
      ctx.fillStyle=edge;ctx.fillRect(52,64,408,336);ctx.fillStyle=highlight;ctx.fillRect(58,70,396,324);
      drawWindow(ctx,112,112,288,230,seed,'#e5e6e2',false);
      ctx.fillStyle='#d0d4d1';ctx.fillRect(91,355,330,13);ctx.fillStyle='rgba(0,0,0,.12)';ctx.fillRect(91,368,330,4);
      ctx.fillStyle='rgba(255,255,255,.32)';ctx.fillRect(0,0,SIZE,12);
    }else if(style==='apartment'){
      // Painted Japanese low/mid-rise apartment: broad opening, slab, and balcony rail.
      ctx.fillStyle='rgba(75,82,84,.07)';for(let y=0;y<SIZE;y+=128)ctx.fillRect(0,y,SIZE,3);
      drawWindow(ctx,82,74,348,268,seed,'#dfe3e1',true);
      ctx.fillStyle='#d2d7d5';ctx.fillRect(34,410,444,20);ctx.fillStyle='#aab1b1';ctx.fillRect(34,430,444,5);
      ctx.fillStyle='rgba(255,255,255,.25)';ctx.fillRect(0,18,SIZE,5);
    }else if(style==='public'){
      ctx.fillStyle='rgba(90,96,98,.10)';for(let y=0;y<SIZE;y+=64)ctx.fillRect(0,y,SIZE,3);
      drawWindow(ctx,38,95,190,270,seed,'#d9dddb',false);
      drawWindow(ctx,280,95,190,270,seed+3,'#d9dddb',false);
      ctx.fillStyle='#c7ccca';ctx.fillRect(0,414,SIZE,22);
    }else if(style==='industrial'){
      ctx.fillStyle='#c7cdcf';ctx.fillRect(0,0,SIZE,SIZE);
      for(let x=0;x<SIZE;x+=22){ctx.fillStyle=x%44?'rgba(255,255,255,.38)':'rgba(42,54,60,.12)';ctx.fillRect(x,0,4,SIZE);}
      ctx.fillStyle='#aeb8bb';ctx.fillRect(0,65,SIZE,118);
      const v=GLASS_VARIANTS[seed%GLASS_VARIANTS.length];glassPane(ctx,16,76,SIZE-32,94,v,seed);
      ctx.fillStyle='#e6e9e7';ctx.fillRect(0,192,SIZE,10);ctx.fillRect(0,480,SIZE,32);
    }else if(style==='stone'){
      ctx.fillStyle=wall;ctx.fillRect(0,0,SIZE,SIZE);
      ctx.strokeStyle='rgba(77,80,78,.19)';ctx.lineWidth=2;
      for(let y=0;y<SIZE;y+=86){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(SIZE,y);ctx.stroke();}
      for(let y=0;y<SIZE;y+=172){for(let x=(y%344?0:128);x<SIZE;x+=256){ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x,y+86);ctx.stroke();}}
      drawWindow(ctx,154,118,204,238,seed,'#d9dddb',false);
    }else if(style==='brick'){
      // Explicitly tagged exposed masonry only; subdued grey-brown Japanese brick, never default.
      ctx.fillStyle='#d6d0c7';ctx.fillRect(0,0,SIZE,SIZE);
      for(let row=0;row<32;row++)for(let col=-1;col<18;col++){
        const x=col*32+(row%2)*16,y=row*16,v=128+((seed+row*13+col*17)&31);
        ctx.fillStyle=`rgb(${v+8},${v+5},${v})`;ctx.fillRect(x+1,y+1,30,14);
      }
      drawWindow(ctx,148,106,216,274,seed,'#e5e5e0',false);
    }else if(style==='shop'){
      ctx.fillStyle=wall;ctx.fillRect(0,0,SIZE,SIZE);
      ctx.fillStyle=shade(wall,.86);ctx.fillRect(18,24,SIZE-36,68);
      ctx.fillStyle='rgba(255,255,255,.24)';ctx.fillRect(22,28,SIZE-44,4);
      const v=GLASS_VARIANTS[(seed+1)%GLASS_VARIANTS.length];
      glassPane(ctx,25,108,462,365,v,seed);
      ctx.fillStyle='#cbd1d0';ctx.fillRect(247,108,9,365);ctx.fillRect(25,285,462,8);
      ctx.fillStyle='#636c70';ctx.fillRect(18,100,SIZE-36,8);
    }else{
      // Neutral plaster / render: tiled joints, deep aluminium window, sill and shading.
      ctx.strokeStyle='rgba(76,83,84,.12)';ctx.lineWidth=2;ctx.strokeRect(8,8,SIZE-16,SIZE-16);
      ctx.fillStyle='rgba(255,255,255,.30)';ctx.fillRect(0,0,SIZE,10);
      drawWindow(ctx,100,92,312,292,seed,'#e1e4e1',false);
      ctx.fillStyle='#c5cbc9';ctx.fillRect(84,390,344,13);ctx.fillStyle='rgba(0,0,0,.12)';ctx.fillRect(84,403,344,4);
    }
    return canvas;
  }

  function glassVariant(name){return GLASS_VARIANTS[hash32(name)%GLASS_VARIANTS.length];}
  function drawGlassTower(variant, seedText){
    const [canvas,ctx]=textureCanvas();
    const seed=hash32(seedText);
    const bg=ctx.createLinearGradient(0,0,SIZE,SIZE);
    bg.addColorStop(0,variant.hi);bg.addColorStop(.3,variant.base);bg.addColorStop(.75,variant.low);bg.addColorStop(1,shade(variant.base,1.18));
    ctx.fillStyle=bg;ctx.fillRect(0,0,SIZE,SIZE);
    // Continuous curtain wall: no painted-wall blocks, only glass, thin mullions and floor spandrels.
    for(let x=0;x<=SIZE;x+=128)for(let y=0;y<SIZE;y+=128){
      glassPane(ctx,x+5,y+5,118,118,variant,seed+x+y);
      ctx.fillStyle='rgba(14,24,31,.14)';ctx.fillRect(x+5,y+112,118,11);
    }
    for(let x=0;x<=SIZE;x+=128){ctx.fillStyle='rgba(215,226,230,.72)';ctx.fillRect(x,0,7,SIZE);ctx.fillStyle='rgba(10,18,24,.32)';ctx.fillRect(x+7,0,3,SIZE);}
    for(let y=0;y<=SIZE;y+=128){ctx.fillStyle='rgba(215,224,228,.78)';ctx.fillRect(0,y,SIZE,8);ctx.fillStyle='rgba(8,14,20,.28)';ctx.fillRect(0,y+8,SIZE,3);}
    // Soft reflected skyline near the lower quarter, baked to remain visible in exported GLB.
    ctx.save();ctx.globalAlpha=.22;ctx.fillStyle=variant.hi;
    for(let i=0;i<13;i++){const x=(seed+i*73)%SIZE,w=18+(i*17)%54,h=30+(i*29)%95;ctx.fillRect(x,400-h,w,h);}
    ctx.restore();
    return canvas;
  }

  function makeEnvironmentCanvas(){
    const c=document.createElement('canvas');c.width=1024;c.height=512;
    const x=c.getContext('2d');
    const sky=x.createLinearGradient(0,0,0,512);
    sky.addColorStop(0,'#dce9f1');sky.addColorStop(.34,'#aabecb');sky.addColorStop(.55,'#647783');sky.addColorStop(.72,'#35434b');sky.addColorStop(1,'#182126');
    x.fillStyle=sky;x.fillRect(0,0,1024,512);
    // Bright broad sky bands produce strong readable architectural reflections.
    for(let i=0;i<10;i++){
      const y=65+i*29;x.fillStyle=`rgba(255,255,255,${.035+(i%3)*.018})`;
      x.beginPath();x.ellipse(180+(i*137)%760,y,90+(i*31)%180,7+(i%4)*4,-.05,0,Math.PI*2);x.fill();
    }
    x.fillStyle='rgba(18,27,33,.7)';
    for(let i=0;i<42;i++){
      const bx=i*25, bw=12+(i*7)%21, bh=35+(i*31)%150;
      x.fillRect(bx,420-bh,bw,bh);
    }
    x.fillStyle='rgba(220,233,239,.20)';x.fillRect(0,390,1024,5);
    x.fillStyle='rgba(255,255,255,.25)';x.fillRect(0,120,1024,3);
    return c;
  }

  function textureFrom(template, canvas, name, mapping){
    if(!template?.clone) return null;
    const t=template.clone();
    t.image=canvas;
    if(t.source) t.source.data=canvas;
    if(mapping!==undefined)t.mapping=mapping;
    t.wrapS=mapping===undefined?REPEAT_WRAPPING:CLAMP_TO_EDGE;
    t.wrapT=mapping===undefined?REPEAT_WRAPPING:CLAMP_TO_EDGE;
    t.colorSpace=mapping===undefined?(template.colorSpace||'') : '';
    t.name=name;
    t.needsUpdate=true;
    newTextures.add(t);
    return t;
  }

  function getBaseColour(mat,name){
    const m=String(name).match(/#([0-9a-f]{6})/i);
    if(m)return `#${m[1].toLowerCase()}`;
    if(mat.color?.getHexString){
      const c=`#${mat.color.getHexString()}`;
      if(c.toLowerCase()!=='#ffffff' && c.toLowerCase()!=='#fff')return c;
    }
    return weightedPalette(name).hex;
  }
  function classifyMaterial(name){
    const n=String(name||'').toLowerCase();
    if(/modern|glass|curtain/.test(n))return 'glass';
    if(/shop/.test(n))return 'shop';
    if(/industrial|warehouse|factory|hangar|metal/.test(n))return 'industrial';
    if(/public|school|hospital|civic|concrete/.test(n))return 'public';
    if(/stone/.test(n))return 'stone';
    if(/brick/.test(n))return 'brick';
    if(/house/.test(n))return 'house';
    if(/apartment|residential/.test(n))return 'apartment';
    return 'render';
  }

  function materialBackup(mat){
    return {
      mat,map:mat.map,color:mat.color?.clone?.()||null,envMap:mat.envMap,
      roughness:mat.roughness,metalness:mat.metalness,envMapIntensity:mat.envMapIntensity,
      reflectivity:mat.reflectivity,clearcoat:mat.clearcoat,clearcoatRoughness:mat.clearcoatRoughness,
      specularIntensity:mat.specularIntensity,ior:mat.ior,transparent:mat.transparent,
      opacity:mat.opacity,depthWrite:mat.depthWrite,metalnessMap:mat.metalnessMap,
      roughnessMap:mat.roughnessMap,userData:{...(mat.userData||{})}
    };
  }
  function saveBackup(mat){const b=materialBackup(mat);backups.push(b);return b;}
  function setWhite(mat){if(mat.color?.set)mat.color.set('#ffffff');}

  function ensureEnvironment(template){
    if(envTexture)return envTexture;
    envTexture=textureFrom(template,makeEnvironmentCanvas(),'ogw-jp-static-architecture-reflection',EQUIRECTANGULAR_REFLECTION_MAPPING);
    if(!envTexture)console.warn('[OGW-JP] Environment textureを作れませんでした。テクスチャ内の反射表現のみになります。');
    return envTexture;
  }

  function patchGlass(mat,name,template){
    const variant=glassVariant(name);
    const canvas=drawGlassTower(variant,name);
    const tex=textureFrom(template,canvas,`ogw-jp-glass-${variant.key}-${hash32(name).toString(16)}`);
    if(!tex)return false;
    mat.map=tex;setWhite(mat);
    mat.envMap=ensureEnvironment(template);
    const envScale=variant.env/8.0;
    mat.envMapIntensity=glassIntensity*envScale;
    // Strong mirror-like facade. Low metalness keeps dielectric glass from turning black
    // when a GLB viewer has a weak environment; the baked reflection texture remains visible.
    mat.roughness=variant.roughness;
    mat.metalness=.12;
    mat.reflectivity=1;
    if('clearcoat' in mat)mat.clearcoat=1;
    if('clearcoatRoughness' in mat)mat.clearcoatRoughness=.018;
    if('specularIntensity' in mat)mat.specularIntensity=1;
    if('ior' in mat)mat.ior=1.52;
    mat.transparent=false;mat.opacity=1;mat.depthWrite=true;mat.needsUpdate=true;
    mat.userData={...(mat.userData||{}),ogwJapan:{type:'reflective-glass',variant:variant.key,roughness:variant.roughness,metalness:.12,envMapIntensity:glassIntensity*envScale,envScale,bakedReflection:true}};
    generatedCounts[`glass-${variant.key}`]=(generatedCounts[`glass-${variant.key}`]||0)+1;
    return true;
  }

  function patchShop(mat,name,template){
    const base=getBaseColour(mat,name);const canvas=drawFacade('shop',base,name);
    const tex=textureFrom(template,canvas,`ogw-jp-shopfront-${hash32(name).toString(16)}`);
    if(!tex)return false;
    mat.map=tex;setWhite(mat);mat.envMap=ensureEnvironment(template);mat.envMapIntensity=Math.max(3.2,glassIntensity*.58);
    mat.roughness=.075;mat.metalness=.10;mat.reflectivity=.95;mat.transparent=false;mat.opacity=1;mat.depthWrite=true;mat.needsUpdate=true;
    mat.userData={...(mat.userData||{}),ogwJapan:{type:'shopfront-glass',roughness:.075,envMapIntensity:Math.max(3.2,glassIntensity*.58),bakedReflection:true}};
    generatedCounts.shop=(generatedCounts.shop||0)+1;return true;
  }

  function patchPaintedWall(mat,name,style,template){
    const base=getBaseColour(mat,name);
    const seed=hash32(name);
    const canvas=drawFacade(style,base,name);
    const tex=textureFrom(template,canvas,`ogw-jp-${style}-${base.slice(1)}-${seed.toString(16)}`);
    if(!tex)return false;
    mat.map=tex;setWhite(mat);
    if(style==='industrial'){mat.roughness=.48;mat.metalness=.28;}
    else if(style==='stone'){mat.roughness=.82;mat.metalness=.02;}
    else if(style==='brick'){mat.roughness=.88;mat.metalness=0;}
    else{mat.roughness=.86;mat.metalness=.015;}
    mat.transparent=false;mat.opacity=1;mat.depthWrite=true;mat.needsUpdate=true;
    const category=PALETTE.find(p=>p.hex.toLowerCase()===base.toLowerCase())?.key||'source-tint';
    mat.userData={...(mat.userData||{}),ogwJapan:{type:style,wallColour:base,paletteCategory:category,sourceSample:category==='source-tint'?null:485,windowed:true}};
    generatedCounts[style]=(generatedCounts[style]||0)+1;return true;
  }

  function patchModel(group){
    if(!installed||!group?.traverse)return {meshes:0,materials:0,glass:0};
    let meshes=0,materials=0,glass=0,skipped=0;
    const targets=new Set();
    group.traverse(obj=>{
      if(!obj.isMesh||obj.name!=='walls'||!obj.material)return;
      meshes++;
      for(const m of (Array.isArray(obj.material)?obj.material:[obj.material]))if(m)targets.add(m);
    });
    for(const mat of targets){
      if(patched.has(mat))continue;
      const name=mat.name||mat.map?.name||'facade-render';
      const style=classifyMaterial(name);
      const template=mat.map;
      if(!template?.clone){skipped++;continue;}
      saveBackup(mat);
      let ok=false;
      try{
        if(style==='glass'){ok=patchGlass(mat,name,template);if(ok)glass++;}
        else if(style==='shop')ok=patchShop(mat,name,template);
        else ok=patchPaintedWall(mat,name,style,template);
      }catch(err){console.warn('[OGW-JP] 材質変更失敗:',name,err);}
      if(ok){patched.add(mat);materials++;}
      else{const b=backups.pop();if(b){mat.map=b.map;if(b.color&&mat.color?.copy)mat.color.copy(b.color);}}
    }
    group.userData ||= {};
    group.userData.ogwJapanFacadeGlass={
      addon:'OpenGeoWorld Japan Facade & Reflective Glass Console',
      sampleSize:SAMPLE_SIZE,
      palette:PALETTE.map(p=>({key:p.key,count:p.count,percent:p.percent,hex:p.hex})),
      generatedMaterials:materials,glassMaterials:glass,buildingsInference:{...inferCounts},
      glassReflection:'static equirectangular studio environment + baked reflection texture',
      glassEnvMapIntensity:glassIntensity,
    };
    applyCount++;
    showStatus(`適用完了: 壁メッシュ${meshes} / 材質${materials} / ガラス${glass} / 未対応${skipped}`);
    console.info('[OGW-JP] モデルへ日本向け外壁・反射ガラスを適用',group.userData.ogwJapanFacadeGlass);
    return {meshes,materials,glass,skipped};
  }

  function hookModel(){
    const d=Object.getOwnPropertyDescriptor(state,'model');
    if(d&&!d.configurable){console.warn('[OGW-JP] state.modelをフックできません。現在のモデルのみ適用します。');return;}
    let value=state.model;
    Object.defineProperty(state,'model',{
      configurable:true,enumerable:d?.enumerable??true,
      get(){return value;},
      set(next){value=next;if(next)setTimeout(()=>{if(installed)patchModel(next);},0);}
    });
    modelHooked=true;
  }

  function showStatus(s){const e=panel?.querySelector('[data-ogw-jp-status]');if(e)e.textContent=s;}
  function applyIntensity(v){
    glassIntensity=Math.max(1,Math.min(12,Number(v)||6.5));
    for(const b of backups){const m=b.mat;if(m.userData?.ogwJapan?.type==='reflective-glass'||m.userData?.ogwJapan?.type==='shopfront-glass'){m.envMapIntensity=glassIntensity*(m.userData.ogwJapan.envScale||1);m.userData.ogwJapan.envMapIntensity=m.envMapIntensity;m.needsUpdate=true;}}
    showStatus(`ガラス反射強度: ${glassIntensity.toFixed(1)} / 12`);
  }
  function makePanel(){
    document.getElementById('__ogw_japan_facade_glass_panel')?.remove();
    const p=document.createElement('section');p.id='__ogw_japan_facade_glass_panel';
    p.style.cssText='position:fixed;right:12px;bottom:12px;z-index:2147483000;width:min(340px,calc(100vw - 24px));max-height:78vh;overflow:auto;padding:13px;background:rgba(18,23,27,.97);color:#f3f4f1;border:1px solid #56616a;border-radius:12px;box-shadow:0 8px 32px #0008;font:13px/1.45 system-ui,sans-serif';
    const paletteRows=PALETTE.map(p=>`<div style="display:grid;grid-template-columns:15px 1fr 47px 42px;gap:7px;align-items:center;margin:3px 0"><i style="width:14px;height:14px;background:${p.hex};border:1px solid #8a8a8a;border-radius:3px"></i><span>${p.label}</span><b style="text-align:right">${p.percent.toFixed(1)}%</b><small style="text-align:right;color:#bfc7cb">${p.count}人</small></div>`).join('');
    p.innerHTML=`<div style="display:flex;align-items:center;gap:8px"><b style="font-size:14px;flex:1">Japan Facade / Glass</b><button data-close style="padding:3px 8px;border:0;border-radius:5px">×</button></div>
      <div style="margin:8px 0;padding:8px;background:#2b343a;border-radius:7px"><b>外壁色データ（485人）</b>${paletteRows}<div style="font-size:10px;color:#b9c2c7;margin-top:5px">割合は提示された調査値。明示的なOSM色・材質タグを優先。</div></div>
      <label style="display:block;margin:8px 0 4px">ガラス反射強度 <b data-int-label>${glassIntensity.toFixed(1)}</b> / 12</label><input data-int type="range" min="1" max="12" step="0.25" value="${glassIntensity}" style="width:100%">
      <div style="display:flex;gap:6px;margin-top:8px"><button data-apply style="flex:1;padding:9px;background:#dce7eb;color:#18232a;border:0;border-radius:7px;font-weight:700">現在のモデルに適用</button><button data-refresh style="padding:9px;background:#53616a;color:#fff;border:0;border-radius:7px">再適用</button></div>
      <div data-ogw-jp-status style="padding:8px;margin-top:8px;background:#2b343a;border-radius:6px;color:#e0e8ea">準備完了。生成済みモデルにも適用できます。</div>
      <details style="margin-top:8px"><summary>ガラスの種類</summary><div style="font-size:11px;color:#c6d0d5;margin-top:5px">シルバー反射 / 標準グレー / スモークグレー / ブラックミラー / ブルーグレー。材質名ごとに安定した割り当て。ガラスは不透明の鏡面ガラスとして描画し、窓抜けを防止します。</div></details>
      <button data-stop style="width:100%;padding:7px;margin-top:9px;background:#713e3e;color:white;border:0;border-radius:6px">アドオン停止・元に戻す</button>`;
    document.body.appendChild(p);panel=p;
    p.querySelector('[data-close]').onclick=()=>p.remove();
    p.querySelector('[data-int]').addEventListener('input',e=>{p.querySelector('[data-int-label]').textContent=Number(e.target.value).toFixed(1);applyIntensity(e.target.value);});
    p.querySelector('[data-apply]').onclick=()=>{const r=state.model?patchModel(state.model):null;if(!r)showStatus('モデルがありません。先にBuildしてください。');};
    p.querySelector('[data-refresh]').onclick=()=>{if(state.model){applyIntensity(glassIntensity);showStatus('現在のモデルの反射設定を更新しました。新しいBuildにも自動適用します。');}else showStatus('モデルがありません。');};
    p.querySelector('[data-stop]').onclick=()=>api.stop();
  }

  function stop(){
    if(!installed)return;installed=false;
    if(Response.prototype.json===jsonWrapper)Response.prototype.json=originalJson;
    const current=state.model;
    if(modelHooked){
      try{if(modelDescriptor){if('value'in modelDescriptor)Object.defineProperty(state,'model',{...modelDescriptor,value:current});else Object.defineProperty(state,'model',modelDescriptor);}else{delete state.model;state.model=current;}}catch(e){console.warn('[OGW-JP] model property restore failed',e);}
    }
    for(const b of backups){
      const m=b.mat;
      try{
        m.map=b.map;if(b.color&&m.color?.copy)m.color.copy(b.color);m.envMap=b.envMap;
        for(const k of ['roughness','metalness','envMapIntensity','reflectivity','clearcoat','clearcoatRoughness','specularIntensity','ior','transparent','opacity','depthWrite','metalnessMap','roughnessMap'])if(b[k]!==undefined)m[k]=b[k];
        m.userData={...b.userData};m.needsUpdate=true;
      }catch{}
    }
    scene.environment=originalEnv;
    for(const t of newTextures){try{t.dispose?.();}catch{}}
    document.getElementById('__ogw_japan_facade_glass_panel')?.remove();
    delete window.__OGW_JAPAN_FACADE_GLASS__;
    console.info('[OGW-JP] 停止しました。元の材質とシーン環境を復元しました。');
  }

  hookModel();
  makePanel();
  const api={
    version:'2.0.0',palette:PALETTE.map(p=>({...p})),sampleSize:SAMPLE_SIZE,
    apply:()=>state.model?patchModel(state.model):null,
    setGlassReflection:applyIntensity,
    status:()=>({installed,model:!!state.model,glassIntensity,applied:applyCount,generated:{...generatedCounts},inferred:{...inferCounts},palettePeople:SAMPLE_SIZE}),
    stop,
  };
  window.__OGW_JAPAN_FACADE_GLASS__=api;
  if(state.model)patchModel(state.model);
  console.info('[OGW-JP] Japan Facade & Reflective Glass Console installed.',api.status());
  console.info('[OGW-JP] 反射強度はパネルで調整可能。新しいモデルにも自動適用します。停止: window.__OGW_JAPAN_FACADE_GLASS__.stop()');
})();
