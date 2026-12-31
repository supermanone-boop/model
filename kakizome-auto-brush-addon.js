/*
 * だれかと書き初め - 自動筆書きアドオン
 * Version: 1.0.0
 * Uses the site's own pen input and KanjiVG stroke data when available.
 * KanjiVG data is supplied by the game (CC BY-SA 3.0).
 */
(()=>{
'use strict';
if(window.__KAKIZOME_AUTO_BRUSH__){console.warn('[Kakizome Brush] Already installed');return;}
window.__KAKIZOME_AUTO_BRUSH__=true;
const ID='kakizome-auto-brush';
const $=s=>document.querySelector(s);
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const frame=()=>new Promise(r=>requestAnimationFrame(r));
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const PAPER_W=960,PAPER_H=1280,U=PAPER_W/100,VMAX=PAPER_H/U;
let busy=false,cancelled=false,lastPaths=[],lastCanvas=null,kanjiData=null,currentMode='text',imageObject=null;
let savedModelVisibility=null;

const css=`
#${ID}-toggle{position:fixed;z-index:2147483646;right:12px;top:12px;border:1px solid #c9a55e;border-radius:8px;padding:10px 14px;background:#211815;color:#fff4df;font:600 14px system-ui;box-shadow:0 3px 14px #0008}
#${ID}-panel{position:fixed;z-index:2147483647;top:58px;right:10px;width:min(390px,calc(100vw - 20px));max-height:calc(100dvh - 76px);overflow:auto;padding:14px;border:1px solid #c9a55e;border-radius:10px;background:rgba(31,23,19,.97);color:#f8f0df;box-shadow:0 12px 36px #000b;font:14px/1.5 system-ui,-apple-system,sans-serif;overscroll-behavior:contain}
#${ID}-panel[hidden]{display:none}
#${ID}-panel *{box-sizing:border-box}
#${ID}-panel h2{font:600 19px/1.3 system-ui;margin:0 0 10px;color:#f5d58e}
#${ID}-panel label{display:block;margin:9px 0 4px;color:#eee1cc}
#${ID}-panel textarea,#${ID}-panel input[type=file],#${ID}-panel select{width:100%;padding:9px;border:1px solid #8b755c;border-radius:6px;background:#f7f1e3;color:#211815;font:14px system-ui}
#${ID}-panel textarea{min-height:74px;resize:vertical}
#${ID}-panel input[type=range]{width:100%;accent-color:#d9b05c}
#${ID}-panel .row{display:flex;gap:8px;align-items:center}
#${ID}-panel .row>*{flex:1;min-width:0}
#${ID}-panel button{border:1px solid #c9a55e;border-radius:6px;padding:10px;background:#e0bd71;color:#211815;font:600 14px system-ui;min-height:40px}
#${ID}-panel button.secondary{background:#3b2c25;color:#f7f1e3}
#${ID}-panel button:disabled{opacity:.45}
#${ID}-panel .note{font-size:12px;color:#c8baa6;margin:7px 0}
#${ID}-panel .status{min-height:38px;margin:9px 0;padding:8px;border-radius:6px;background:#140f0d;color:#f2d69e;white-space:pre-wrap;font-size:12px}
#${ID}-panel canvas{display:block;width:100%;height:auto;max-height:220px;object-fit:contain;background:#f7f1e3;border:1px solid #806b53;border-radius:5px}
#${ID}-panel .switch{display:flex;gap:6px}
#${ID}-panel .switch button{flex:1;background:#3b2c25;color:#f7f1e3}
#${ID}-panel .switch button.active{background:#e0bd71;color:#211815}
#${ID}-panel .small{font-size:11px;color:#b9aa96}
@media(max-width:520px){#${ID}-panel{top:54px;right:7px;width:calc(100vw - 14px);max-height:calc(100dvh - 64px);padding:11px}#${ID}-toggle{top:7px;right:7px;padding:8px 11px}}
`;
const style=document.createElement('style');style.textContent=css;document.head.append(style);
const toggle=document.createElement('button');toggle.id=ID+'-toggle';toggle.type='button';toggle.textContent='筆書きアドオン';
const panel=document.createElement('section');panel.id=ID+'-panel';panel.hidden=true;panel.innerHTML=`
<h2>自動筆書き</h2>
<div class="switch"><button type="button" data-mode="text" class="active">文字を書く</button><button type="button" data-mode="image">画像を筆書き</button></div>
<div id="${ID}-textBox">
<label for="${ID}-text">書きたい文字（最大20文字）</label>
<textarea id="${ID}-text" maxlength="20" placeholder="例：謹賀新年\nありがとう\nHello"></textarea>
<label>文字の並べ方</label>
<select id="${ID}-direction"><option value="vertical">縦書き（右から左）</option><option value="horizontal">横書き</option></select>
</div>
<div id="${ID}-imageBox" hidden>
<label for="${ID}-file">画像ファイル</label>
<input id="${ID}-file" type="file" accept="image/*">
<label>画像の変換方法</label>
<select id="${ID}-imageMode"><option value="line">黒い線・文字を筆線にする</option><option value="edge">写真などの輪郭を抽出する</option></select>
<label>抽出しきい値：<span id="${ID}-thresholdValue">145</span></label>
<input id="${ID}-threshold" type="range" min="35" max="230" value="145">
</div>
<div class="note">対応漢字はゲーム同梱の筆順データを使用します。未対応文字・画像は線を抽出して筆の動きに変換します。</div>
<div class="row"><button id="${ID}-preview" type="button" class="secondary">プレビュー作成</button><button id="${ID}-start" type="button">半紙に筆書き</button></div>
<div class="status" id="${ID}-status">文字または画像を指定してください。</div>
<canvas id="${ID}-previewCanvas" width="480" height="640"></canvas>
<div class="row" style="margin-top:9px"><button id="${ID}-stop" type="button" class="secondary" disabled>停止</button><button id="${ID}-save" type="button" class="secondary" disabled>PNG保存</button></div>
<div class="row" style="margin-top:7px"><button id="${ID}-reset" type="button" class="secondary">半紙を白紙に戻す</button><button id="${ID}-close" type="button" class="secondary">閉じる</button></div>
<div class="small">KanjiVG（筆順データ）: CC BY-SA 3.0。作品データはこの端末内で処理します。</div>`;
document.body.append(toggle,panel);
const el={text:$('#'+ID+'-text'),direction:$('#'+ID+'-direction'),file:$('#'+ID+'-file'),imageMode:$('#'+ID+'-imageMode'),threshold:$('#'+ID+'-threshold'),thresholdValue:$('#'+ID+'-thresholdValue'),textBox:$('#'+ID+'-textBox'),imageBox:$('#'+ID+'-imageBox'),status:$('#'+ID+'-status'),preview:$('#'+ID+'-previewCanvas'),start:$('#'+ID+'-start'),stop:$('#'+ID+'-stop'),save:$('#'+ID+'-save'),reset:$('#'+ID+'-reset')};
const setStatus=s=>{el.status.textContent=s;};
toggle.addEventListener('click',()=>panel.hidden=!panel.hidden);
$('#'+ID+'-close').addEventListener('click',()=>panel.hidden=true);
for(const b of panel.querySelectorAll('[data-mode]'))b.addEventListener('click',()=>{
 currentMode=b.dataset.mode;
 panel.querySelectorAll('[data-mode]').forEach(x=>x.classList.toggle('active',x===b));
 el.textBox.hidden=currentMode!=='text';el.imageBox.hidden=currentMode!=='image';
});
el.threshold.addEventListener('input',()=>el.thresholdValue.textContent=el.threshold.value);
el.file.addEventListener('change',()=>{imageObject=null;el.save.disabled=true;});

async function loadKanji(){
 if(kanjiData)return kanjiData;
 const gameScript=[...document.scripts].find(s=>s.type==='module'&&/game\.js(?:[?#]|$)/.test(s.src));
 const base=gameScript?.src||location.href;
 const u=new URL('./kanjivg.js',base);
 const m=await import(u.href);
 kanjiData=m.STROKES||{};
 return kanjiData;
}
function canvas(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;return c;}
function neighbors(i,w,h,bin){
 const x=i%w,y=(i/w)|0,out=[];
 for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
  if(!dx&&!dy)continue;const xx=x+dx,yy=y+dy;
  if(xx>=0&&xx<w&&yy>=0&&yy<h){const j=yy*w+xx;if(bin[j])out.push(j);}
 }
 return out;
}
function thinBinary(input,w,h){
 const a=new Uint8Array(input),N=w*h;
 for(let iter=0;iter<28;iter++){
  let changed=false;
  for(let pass=0;pass<2;pass++){
   const remove=[];
   for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
    const i=y*w+x;if(!a[i])continue;
    const p=[a[i-w],a[i-w+1],a[i+1],a[i+w+1],a[i+w],a[i+w-1],a[i-1],a[i-w-1]];
    const n=p.reduce((s,v)=>s+v,0);if(n<2||n>6)continue;
    let t=0;for(let k=0;k<8;k++)if(!p[k]&&p[(k+1)%8])t++;
    if(t!==1)continue;
    if(pass===0){if(p[0]*p[2]*p[4]||p[2]*p[4]*p[6])continue;}
    else{if(p[0]*p[2]*p[6]||p[0]*p[4]*p[6])continue;}
    remove.push(i);
   }
   if(remove.length){for(const i of remove)a[i]=0;changed=true;}
  }
  if(!changed)break;
 }
 return a;
}
function skeletonPaths(bin,w,h){
 const degree=new Uint8Array(w*h),used=new Set(),paths=[];
 for(let i=0;i<bin.length;i++)if(bin[i])degree[i]=neighbors(i,w,h,bin).length;
 const key=(a,b)=>a<b?a*(w*h)+b:b*(w*h)+a;
 function walk(start,next){
  const path=[start];let prev=start,cur=next;used.add(key(prev,cur));
  for(let guard=0;guard<w*h;guard++){
   path.push(cur);
   if(degree[cur]!==2)break;
   const opts=neighbors(cur,w,h,bin).filter(j=>j!==prev&&!used.has(key(cur,j)));
   if(!opts.length)break;
   const n=opts[0];used.add(key(cur,n));prev=cur;cur=n;
   if(cur===start){path.push(cur);break;}
  }
  if(path.length>=4)paths.push(path.map(i=>[i%w,(i/w)|0]));
 }
 for(let i=0;i<bin.length;i++)if(bin[i]&&degree[i]!==2){
  for(const n of neighbors(i,w,h,bin))if(!used.has(key(i,n)))walk(i,n);
 }
 for(let i=0;i<bin.length;i++)if(bin[i]){
  for(const n of neighbors(i,w,h,bin))if(!used.has(key(i,n)))walk(i,n);
 }
 return paths;
}
function maskFromCanvas(src,mode,threshold){
 const maxW=260,maxH=340,scale=Math.min(maxW/src.width,maxH/src.height,1);
 const w=Math.max(40,Math.round(src.width*scale)),h=Math.max(40,Math.round(src.height*scale));
 const c=canvas(w,h),ctx=c.getContext('2d',{willReadFrequently:true});
 ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h);ctx.drawImage(src,0,0,w,h);
 const d=ctx.getImageData(0,0,w,h).data,gray=new Uint8Array(w*h);
 for(let i=0;i<gray.length;i++)gray[i]=Math.round(.299*d[i*4]+.587*d[i*4+1]+.114*d[i*4+2]);
 const bin=new Uint8Array(w*h);
 if(mode==='edge'){
  for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
   const i=y*w+x;
   const gx=-gray[i-w-1]+gray[i-w+1]-2*gray[i-1]+2*gray[i+1]-gray[i+w-1]+gray[i+w+1];
   const gy=-gray[i-w-1]-2*gray[i-w]-gray[i-w+1]+gray[i+w-1]+2*gray[i+w]+gray[i+w+1];
   if(Math.hypot(gx,gy)/4>threshold)bin[i]=1;
  }
 }else{
  for(let i=0;i<gray.length;i++)if(gray[i]<threshold)bin[i]=1;
 }
 // 小さな孤立ノイズを先に除く。
 for(let i=0;i<bin.length;i++)if(bin[i]&&neighbors(i,w,h,bin).length===0)bin[i]=0;
 return {bin:thinBinary(bin,w,h),w,h};
}
function resample(points,spacing=1.4){
 if(points.length<2)return points;
 const dense=[];
 for(let i=0;i<points.length-1;i++){
  const p0=points[Math.max(0,i-1)],p1=points[i],p2=points[i+1],p3=points[Math.min(points.length-1,i+2)];
  const d=Math.hypot(p2[0]-p1[0],p2[1]-p1[1]);
  const n=Math.max(2,Math.ceil(d/2.5));
  for(let k=0;k<n;k++){
   const t=k/n,t2=t*t,t3=t2*t;
   const xy=[0,1].map(j=>.5*((2*p1[j])+(-p0[j]+p2[j])*t+(2*p0[j]-5*p1[j]+4*p2[j]-p3[j])*t2+(-p0[j]+3*p1[j]-3*p2[j]+p3[j])*t3));
   dense.push(xy);
  }
 }
 dense.push(points.at(-1));
 const out=[dense[0]];let carry=0,last=dense[0];
 for(let i=1;i<dense.length;i++){
  let cur=dense[i],dist=Math.hypot(cur[0]-last[0],cur[1]-last[1]);
  if(dist>=spacing||i===dense.length-1){out.push(cur);carry=0;last=cur;}
 }
 return out.length>=2?out:[points[0],points.at(-1)];
}
function toSheet(paths,box){
 const [x0,y0,x1,y1]=box;
 return paths.map(p=>resample(p.map(([x,y])=>[x0+x*x1,y0+y*y1]),1.15)).filter(p=>p.length>=2);
}
async function fallbackGlyph(ch){
 await document.fonts?.load('190px "Yuji Boku"');
 const c=canvas(220,220),ctx=c.getContext('2d');
 ctx.fillStyle='#fff';ctx.fillRect(0,0,220,220);
 ctx.fillStyle='#000';ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='190px "Yuji Boku", "Zen Old Mincho", serif';
 ctx.fillText(ch,110,112,205);
 const {bin,w,h}=maskFromCanvas(c,'line',180);
 return skeletonPaths(bin,w,h);
}
async function buildTextPaths(){
 const text=el.text.value.trim();if(!text)throw Error('文字を入力してください。');
 const chars=[...text].filter(ch=>!/[\s\u3000]/.test(ch));
 if(!chars.length)throw Error('書ける文字がありません。');
 if(chars.length>20)throw Error('文字数は20文字以内にしてください。');
 const data=await loadKanji();
 const vertical=el.direction.value==='vertical';
 const rows=vertical?Math.min(5,chars.length):Math.ceil(chars.length/6);
 const cols=vertical?Math.ceil(chars.length/rows):Math.min(6,chars.length);
 const cw=78/cols,ch=90/rows,all=[];
 for(let i=0;i<chars.length;i++){
  let col,row;
  if(vertical){col=cols-1-Math.floor(i/rows);row=i%rows;}
  else{col=i%cols;row=Math.floor(i/cols);}
  const box=[11+col*cw+2,20+row*ch+2,cw-4,ch-4];
  let strokes=data[chars[i]];
  if(!strokes){
   const fallback=await fallbackGlyph(chars[i]);
   for(const p of fallback){
    const pts=p.map(([x,y])=>[x/220*100,y/220*100]);
    all.push(...toSheet([pts],box));
   }
  }else{
   for(const p of strokes){
    if(!Array.isArray(p)||p.length<2)continue;
    const normalized=p.map(([x,y])=>[x/100,y/100]);
    all.push(resample(normalized.map(([x,y])=>[box[0]+x*box[2],box[1]+y*box[3]]),1.05));
   }
  }
  setStatus(`文字データを準備中：${i+1}/${chars.length}「${chars[i]}」`);
  await Promise.resolve();
 }
 return all;
}
async function readImagePaths(){
 const f=el.file.files?.[0];if(!f)throw Error('画像ファイルを選択してください。');
 if(!f.type.startsWith('image/'))throw Error('画像ファイルを選択してください。');
 if(f.size>12*1024*1024)throw Error('画像は12MB以下にしてください。');
 const url=URL.createObjectURL(f),img=new Image();
 try{await new Promise((ok,no)=>{img.onload=ok;img.onerror=()=>no(Error('画像を読み込めません。'));img.src=url;});}
 finally{URL.revokeObjectURL(url);}
 const {bin,w,h}=maskFromCanvas(img,el.imageMode.value,Number(el.threshold.value));
 let paths=skeletonPaths(bin,w,h);
 paths=paths.filter(p=>p.length>=5).sort((a,b)=>b.length-a.length).slice(0,260);
 const scale=Math.min(78/w,88/h),x0=50-w*scale/2,y0=66-h*scale/2;
 return paths.map(p=>resample(p.map(([x,y])=>[x0+x*scale,y0+y*scale]),1.1)).filter(p=>p.length>1);
}
function drawPreview(paths){
 const c=el.preview,ctx=c.getContext('2d');
 ctx.clearRect(0,0,c.width,c.height);ctx.fillStyle='#fbf8f0';ctx.fillRect(0,0,c.width,c.height);
 ctx.strokeStyle='rgba(120,95,60,.12)';ctx.lineWidth=1;
 for(let i=0;i<140;i++){const x=(i*97)%c.width,y=(i*173)%c.height;ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+18,y+4);ctx.stroke();}
 ctx.save();ctx.scale(c.width/100,c.height/VMAX);ctx.translate(0,0);
 for(const p of paths){if(p.length<2)continue;ctx.beginPath();ctx.moveTo(...p[0]);for(let i=1;i<p.length;i++)ctx.lineTo(...p[i]);ctx.lineCap=ctx.lineJoin='round';ctx.strokeStyle='rgba(24,20,22,.86)';ctx.lineWidth=.65;ctx.stroke();}
 ctx.restore();
}
function makeArtCanvas(paths){
 const c=canvas(PAPER_W,PAPER_H),ctx=c.getContext('2d');
 ctx.fillStyle='#fbf8f0';ctx.fillRect(0,0,PAPER_W,PAPER_H);
 let seed=0x1a2b3c4d;const rnd=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return(seed>>>0)/4294967296;};
 for(let i=0;i<1900;i++){
  const x=rnd()*PAPER_W,y=rnd()*PAPER_H,a=rnd()*Math.PI*2,l=3+rnd()*22;
  ctx.strokeStyle=rnd()<.5?'rgba(170,145,100,.11)':'rgba(255,255,255,.5)';ctx.lineWidth=.7;
  ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+Math.cos(a)*l,y+Math.sin(a)*l);ctx.stroke();
 }
 const base=25;
 for(let si=0;si<paths.length;si++){
  const p=paths[si].map(([x,y])=>[x*U,y*U]);if(p.length<2)continue;
  const hairs=46,radius=base*.85;
  for(let h=0;h<hairs;h++){
   const a=h*2.39996,d=Math.sqrt((h+.5)/hairs),ox=Math.cos(a)*d,oy=Math.sin(a)*d;
   const width=.2+rnd()*.16,offset=(rnd()-.5)*.4;
   ctx.beginPath();
   ctx.moveTo(p[0][0]+ox*radius,p[0][1]+oy*radius);
   for(let j=1;j<p.length;j++)ctx.lineTo(p[j][0]+ox*radius+offset,p[j][1]+oy*radius+offset);
   ctx.lineCap=ctx.lineJoin='round';ctx.lineWidth=Math.max(.8,radius*width*1.25);ctx.strokeStyle=`rgba(20,17,22,${.65+rnd()*.28})`;ctx.stroke();
  }
 }
 // Thin ink edge and subtle paper border.
 ctx.strokeStyle='rgba(125,99,65,.18)';ctx.lineWidth=2;ctx.strokeRect(12,12,PAPER_W-24,PAPER_H-24);
 return c;
}
function cameraProject(u,v){
 const canvasEl=$('#canvas');if(!canvasEl)throw Error('ゲームの3Dキャンバスが見つかりません。');
 const rect=canvasEl.getBoundingClientRect(),w=canvasEl.clientWidth,h=canvasEl.clientHeight;
 const top=$('#top')?.getBoundingClientRect(),bottom=$('#bottom')?.getBoundingClientRect();
 const t=top?top.bottom+4:0,b=bottom?innerHeight-bottom.top+6:0,r=0;
 const tan=Math.tan(34*Math.PI/360),aspect=w/h;
 const far=Math.max(4.35/2/tan*h/Math.max(h-t-b,300),3.45/2/tan*h/Math.max(w-r,120));
 const norm=1/Math.hypot(1,.34),zx=0,zy=norm,zz=.34*norm;
 const target=[0,0,.02],eye=[target[0]+zx*far,target[1]+zy*far,target[2]+zz*far];
 const point=[(u-50)*.03,.004,(v-VMAX/2)*.03];
 const dx=point[0]-eye[0],dy=point[1]-eye[1],dz=point[2]-eye[2];
 const xCam=dx;
 const yCam=dy*zz-dz*zy;
 const d=-(dx*zx+dy*zy+dz*zz);
 const px=w/2+w*xCam/(2*d*tan*aspect)-r/2;
 const py=(h-b+t)/2-h*yCam/(2*d*tan);
 return [rect.left+px,rect.top+py];
}
function pointerEvent(type,x,y,buttons){
 const C=window.PointerEvent||window.MouseEvent;
 return new C(type,{bubbles:true,cancelable:true,clientX:x,clientY:y,pointerId:77,pointerType:'pen',isPrimary:true,button:0,buttons,pressure:buttons ? .5 : 0});
}
async function drawOneStroke(canvasEl,path,index,total){
 if(cancelled)return;
 const p=path.map(([u,v])=>cameraProject(u,v));
 if(p.length<2)return;
 const old=canvasEl.setPointerCapture;
 let hadOwn=Object.prototype.hasOwnProperty.call(canvasEl,'setPointerCapture');
 let oldOwn=canvasEl.setPointerCapture;
 try{Object.defineProperty(canvasEl,'setPointerCapture',{value:()=>{},configurable:true});}catch{}
 try{
  canvasEl.dispatchEvent(pointerEvent('pointerdown',p[0][0],p[0][1],1));
  await frame();
  for(let i=1;i<p.length;i++){
   if(cancelled)break;
   canvasEl.dispatchEvent(pointerEvent('pointermove',p[i][0],p[i][1],1));
   await frame();
  }
  for(let k=0;k<3;k++)await frame();
 }finally{
  canvasEl.dispatchEvent(pointerEvent('pointerup',p.at(-1)[0],p.at(-1)[1],0));
  await frame();
  if(hadOwn){try{Object.defineProperty(canvasEl,'setPointerCapture',{value:oldOwn,configurable:true});}catch{}}
  else{try{delete canvasEl.setPointerCapture;}catch{}}
 }
 if(index%5===0||index===total-1)setStatus(`筆書き中：${index+1}/${total}画`);
}
async function waitPhase(phase,timeout=6500){
 const start=Date.now();while(Date.now()-start<timeout){if(document.body.dataset.phase===phase)return true;await wait(80);}return false;
}
async function enterWriting(){
 let phase=document.body.dataset.phase;
 if(phase==='title'){
  $('#nenga')?.click();
  if(!await waitPhase('cards'))throw Error('年賀状の準備画面に移動できません。');
  phase='cards';
 }
 if(phase==='card'){
  $('#other')?.click();
  if(!await waitPhase('title'))throw Error('タイトル画面へ戻れません。');
  $('#nenga')?.click();
  if(!await waitPhase('cards'))throw Error('年賀状の準備画面に移動できません。');
  phase='cards';
 }
 if(phase==='cards'){
  const select=$('#words');
  if(select&&[...select.options].some(o=>o.value==='kotobuki')){select.value='kotobuki';select.dispatchEvent(new Event('change',{bubbles:true}));}
  $('#main')?.click();
  if(!await waitPhase('pen'))throw Error('半紙を開けません。タイトル画面から実行してください。');
 }else if(phase==='pen'){
  $('#other')?.click();
  await wait(180);
  if(document.body.dataset.phase!=='pen')throw Error('半紙をリセットできません。');
 }else{
  throw Error('タイトル画面または年賀状の準備画面で実行してください。');
 }
 await wait(1200);
 const sample=$('#model');
 if(sample){savedModelVisibility=sample.style.visibility;sample.style.visibility='hidden';}
}
async function run(){
 if(busy)return;
 busy=true;cancelled=false;el.start.disabled=true;el.stop.disabled=false;el.save.disabled=true;
 try{
  setStatus('筆順・画像データを準備しています…');
  const paths=currentMode==='text'?await buildTextPaths():await readImagePaths();
  if(!paths.length)throw Error('筆線を作れませんでした。文字や画像を変えてください。');
  if(paths.length>320)throw Error(`画数が多すぎます（${paths.length}画）。文字数を減らすか、画像を簡略化してください。`);
  lastPaths=paths;drawPreview(paths);lastCanvas=makeArtCanvas(paths);
  el.save.disabled=false;
  setStatus(`${paths.length}画を作成しました。ゲームの半紙を準備します…`);
  await enterWriting();
  const canvasEl=$('#canvas');if(!canvasEl)throw Error('ゲームの筆入力キャンバスがありません。');
  for(let i=0;i<paths.length;i++){
   if(cancelled)break;
   await drawOneStroke(canvasEl,paths[i],i,paths.length);
   if(i%8===0)await wait(20);
  }
  if(cancelled)setStatus('停止しました。ここまでの筆跡は半紙に残っています。');
  else setStatus(`完了：${paths.length}画を書きました。PNG保存で作品を保存できます。ゲームの「できあがり」を押すと、この筆跡を使った年賀状にもできます。`);
 }catch(e){console.error('[Kakizome Brush]',e);setStatus('エラー：'+(e?.message||e));}
 finally{busy=false;el.start.disabled=false;el.stop.disabled=true;}
}
el.preview.addEventListener('click',()=>{});
$('#'+ID+'-preview').addEventListener('click',async()=>{
 try{setStatus('プレビューを作成しています…');const paths=currentMode==='text'?await buildTextPaths():await readImagePaths();if(!paths.length)throw Error('筆線を作成できませんでした。');lastPaths=paths;lastCanvas=makeArtCanvas(paths);drawPreview(paths);el.save.disabled=false;setStatus(`プレビュー完成：${paths.length}画。内容を確認して「半紙に筆書き」を押してください。`);}
 catch(e){setStatus('エラー：'+e.message);}
});
el.start.addEventListener('click',run);
el.stop.addEventListener('click',()=>{cancelled=true;setStatus('停止しています…');});
el.save.addEventListener('click',()=>{
 if(!lastCanvas){setStatus('先にプレビューまたは筆書きを実行してください。');return;}
 lastCanvas.toBlob(blob=>{if(!blob){setStatus('PNGを作成できませんでした。');return;}const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='kakizome-brush-art.png';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);},'image/png');
});
el.reset.addEventListener('click',async()=>{
 if(busy){cancelled=true;await wait(100);}
 if(document.body.dataset.phase==='pen'){$('#other')?.click();await wait(250);setStatus('半紙を白紙に戻しました。');}
 else setStatus('筆跡を消すには、年賀状の筆書き画面で使用してください。');
});
window.__KAKIZOME_AUTO_BRUSH__={open:()=>panel.hidden=false,close:()=>panel.hidden=true,stop:()=>{cancelled=true;},version:'1.0.0'};
console.log('[Kakizome Brush] v1.0.0 installed. Open the 筆書きアドオン button.');
})();
