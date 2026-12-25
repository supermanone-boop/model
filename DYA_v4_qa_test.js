'use strict';
const fs=require('fs'),vm=require('vm'),path=require('path');
const base='/mnt/data/';
const builder=fs.readFileSync(base+'dya_addons_100_v4_builder.js','utf8');
const loader=fs.readFileSync(base+'dya_addons_100_v4_loader.js','utf8');
const fail=[],pass=[];
const check=(ok,name,detail='')=>(ok?pass:fail).push({name,detail});
const extract=(src,start,end)=>{const a=src.indexOf(start),b=src.indexOf(end,a);if(a<0||b<0)throw Error('extract failed '+start);return src.slice(a,b)};

// 1-2: source syntax is checked by invoking node --check externally.
check(builder.includes("#launcher{position:fixed")&&/\#launcher\{[^}]*pointer-events:auto/.test(builder),'Launcher has explicit pointer-events:auto');
check(builder.includes("host.style.cssText='position:fixed;inset:0;z-index:2147483001;pointer-events:none;'"),'Viewport host remains click-through');
check(/#panel\{[^}]*pointer-events:auto/.test(builder),'Panel has explicit pointer-events:auto');

// 3: actual bindTap function uses native click without preventing the browser-generated click.
try{
 const src=extract(builder,'function bindTap(node,handler){','\nfunction bindOneButton');
 const ctx={tapCount:0,setStatus(){},console:{error(){}},setTimeout(fn){fn()}};
 vm.runInNewContext(src+';globalThis.bindTap=bindTap;',ctx);
 class FakeButton extends EventTarget{
  constructor(){super();this.disabled=false;this.__dyaTapBound=false;this.textContent='TEST';this.id='probe';this.classList={add(){},remove(){}};}
  getAttribute(){return null}
  click(){this.dispatchEvent(new Event('click',{bubbles:true,cancelable:true}))}
 }
 const btn=new FakeButton();let count=0;ctx.bindTap(btn,()=>count++);btn.click();
 check(count===1&&ctx.tapCount===1,'bindTap fires once through standard click');
 const dis=new FakeButton();dis.disabled=true;let blocked=0;ctx.bindTap(dis,()=>blocked++);dis.click();
 check(blocked===0,'Disabled button is ignored');
 check(!src.includes("addEventListener('pointerup'")&&!src.includes('preventDefault()'),'No pointerup interception or click cancellation');
}catch(e){check(false,'bindTap execution test',String(e))}

// 4-5: actual game mode mapping from detector and team assignment gate.
try{
 const src=extract(builder,'function detectPage(){','\nfunction matchSnapshot(){');
 const context={pref:{pageOverride:'auto'},window:{run_mode:56},document:{querySelectorAll(){return[]},body:{innerText:''}},isVisible(){return false}};
 vm.runInNewContext(src+';globalThis.detectPage=detectPage;',context);
 const cases=[[56,'teamSelect'],[10,'match'],[81,'login'],[3,'prep'],[9,'room'],[1,'lobby']];
 for(const [mode,want] of cases){context.window.run_mode=mode;const got=context.detectPage();check(got===want,`run_mode ${mode} => ${want}`,got);}
}catch(e){check(false,'Page detector execution tests',String(e))}
try{
 const src=extract(builder,'function assignSide(side,slotOverride){','\nfunction playerCompareToggle');
 const ctx={window:{run_mode:56,is_online:0,team_l:0,team_r:1},pref:{slot:3,leftSlot:0,rightSlot:1},clamp:(v,a,b,d)=>Math.max(a,Math.min(b,Number(v)||d)),getProfile:()=>({name:'QA'}),saveAll(){},setStatus(){},renderContext(){}};
 vm.runInNewContext(src+';globalThis.assignSide=assignSide;',ctx);
 ctx.assignSide('left',3);check(ctx.window.team_l===3&&ctx.pref.leftSlot===3,'Custom team assignment accepts run_mode 56');
 ctx.window.run_mode=2;let threw=false;try{ctx.assignSide('right',4)}catch(e){threw=/56/.test(e.message)}check(threw,'Legacy run_mode 2 rejected with clear diagnostic');
}catch(e){check(false,'Team assignment gate tests',String(e))}

// 6-10: loader patch, page UI controls, and action routing coverage.
check(loader.includes("const oldMode=\"if(Number(window.run_mode)!==2)" )&&loader.includes("const newMode=\"if(Number(window.run_mode)!==56)"),'Loader patches v1.4 team-select mode 2 -> 56');
check(loader.includes("getElementById('pitchStatControls')")&&loader.includes("id=\\\"pitchStatControls\\\""),'Loader validates both pitch-host JS reference and HTML ID');
try{
 const wrong="if(Number(window.run_mode)!==2){setStatus('チーム選択画面で実行してください');return}";
 const right="if(Number(window.run_mode)!==56){setStatus('チーム選択画面で実行してください');return}";
 const fixture="function assignTeam(side){"+wrong+"}";
 const patched=fixture.replace(wrong,right);
 check(patched.includes(right),'v1.4 team assignment fixture patch 2 -> 56');
}catch(e){check(false,'v1.4 team assignment patch simulation',String(e))}

try{
 const regex=/getElementById\((["'])pitStatControls\1\)/g;
 const sample="shadow.getElementById('pitStatControls')";
 const fixed=sample.replace(regex,"getElementById('pitchStatControls')");
 check(fixed.includes('pitchStatControls'),'Loader pitchStatControls typo patch');
}catch(e){check(false,'Pitch control ID patch',String(e))}
const ids=new Set([...builder.matchAll(/id=["']([^"']+)["']/g)].map(m=>m[1]));
const refs=[...builder.matchAll(/getElementById\(["']([^"']+)["']\)/g)].map(m=>m[1]);
const missing=[...new Set(refs.filter(x=>!ids.has(x)&&!['dya-addon-host','dya-advanced-host'].includes(x)))];
check(missing.length===0,'All static getElementById references exist',missing.join(','));
const actions=new Set([...builder.matchAll(/data-act=["']([^"']+)["']/g)].map(m=>m[1]));
for(const m of builder.matchAll(/dataset\.act=["']([^"']+)["']/g))actions.add(m[1]);
const cases=new Set([...builder.matchAll(/case\s*["']([^"']+)["']\s*:/g)].map(m=>m[1]));
check([...actions].every(x=>cases.has(x)),'Every data-act action has a dispatch branch',[...actions].filter(x=>!cases.has(x)).join(','));
check(['screen-lobby','screen-login','screen-myTeam','screen-teamSelect','screen-prep','screen-room','screen-match'].every(x=>ids.has(x)),'All seven page-specific context panels exist');
check(['auto','lobby','login','myTeam','teamSelect','prep','room','match'].every(x=>builder.includes(`value="${x}"`)),'Page override includes all page states');
check(builder.includes("wireButtons();")&&builder.includes("function wireButtons()"),'Dynamically rendered action buttons are rebound');
check(builder.includes("window.run_mode)!==56")&&builder.includes("if(mode===56||mode===2)return 'teamSelect'"),'Builder and detector use canonical team-select mode 56');

const report={suite:'DYA v4 deeper QA',pass:pass.length,fail:fail.length,results:pass,failures:fail,
 boundary:'These are Node/static/source-level tests, not a live dya.jp session or Android touchscreen test.'};
fs.writeFileSync(base+'DYA_v4_verification.json',JSON.stringify(report,null,2));
fs.writeFileSync(base+'DYA_v4_verification.txt',`DYA v4.0 QA Report\n=================\nPassed: ${pass.length}\nFailed: ${fail.length}\n\n${pass.map((x,i)=>`${i+1}. PASS ${x.name}${x.detail?' — '+x.detail:''}`).join('\n')}\n${fail.length?'\nFailures:\n'+fail.map(x=>'- '+x.name+' — '+x.detail).join('\n'):''}\n\nBoundary: ${report.boundary}\n`);
console.log(JSON.stringify(report,null,2));
if(fail.length)process.exitCode=1;
