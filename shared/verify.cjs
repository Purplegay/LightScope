const fs=require('fs'),{spawn}=require('child_process'),path=require('path');
const name=process.argv[2]||'artifacts/web';
fs.mkdirSync(name,{recursive:true});
const executable=process.env.CHROME_PATH||[process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA]
 .filter(Boolean).map(base=>path.join(base,'Google/Chrome/Application/chrome.exe')).find(f=>fs.existsSync(f));
if(!executable)throw Error('Set CHROME_PATH to a Chrome executable.');
const chrome=spawn(executable,['--headless=new','--no-first-run','--disable-extensions','--disable-background-networking','--disable-sync','--disable-gpu','--remote-debugging-pipe','--user-data-dir='+path.resolve(name,'profile'),'about:blank'],{windowsHide:true,stdio:['ignore','ignore','pipe','pipe','pipe']});
const wait=n=>new Promise(r=>setTimeout(r,n));
let count=0,buf='',jobs={},sid,errors=[];
chrome.stdio[4].setEncoding('utf8');chrome.stdio[4].on('data',s=>{
 buf+=s;let i;while((i=buf.indexOf('\0'))>=0){
 const msg=JSON.parse(buf.slice(0,i));buf=buf.slice(i+1);
 if(msg.id)jobs[msg.id](msg);else if(msg.method==='Runtime.exceptionThrown'){errors.push(msg.params.exceptionDetails.exception?.description);console.error(errors.at(-1))}
 }
});
chrome.stderr.on('data',s=>{if(!count||s.toString().includes('FATAL'))console.log(s.toString().slice(0,500))});
const call=(method,params={},sessionId=sid)=>new Promise((res,rej)=>{jobs[++count]=msg=>msg.error?rej(Error(msg.error.message)):res(msg.result);chrome.stdio[3].write(JSON.stringify({id:count,method,params,sessionId})+'\0')});
const js=async expression=>{let v=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(v.exceptionDetails)throw Error(v.exceptionDetails.exception?.description||v.exceptionDetails.text);return v.result.value};
const size=async(width,height,mobile=false)=>{await call('Emulation.setDeviceMetricsOverride',{width,height,mobile,deviceScaleFactor:1});await wait(180)};
const snap=async file=>{await wait(550);fs.writeFileSync(name+'/'+file+'.png',Buffer.from((await call('Page.captureScreenshot')).data,'base64'))};
const live=process.argv[3]==='--review-live';
let service;
async function testUrl(){
 if(!live)return require('url').pathToFileURL(path.resolve(process.argv[3]||'LightScope-Web.html')).href;
 service=spawn(path.resolve(process.argv[4]),['--serve-stdio'],{windowsHide:true,stdio:['pipe','pipe','inherit']});
 return new Promise((resolve,reject)=>{
   service.once('error',reject);
   service.once('exit',code=>reject(Error('Launcher exited '+code)));
   require('node:readline').createInterface({input:service.stdout}).once('line',url=>{
     if(url.startsWith('http://127.0.0.1:'))resolve(url.trim());
     else reject(Error('Expected loopback URL'));
   });
 });
}
const timeout=setTimeout(()=>{console.log('timeout');chrome.kill();process.exit(1)},live?600000:110000);
(async()=>{
 const {targetId}=await call('Target.createTarget',{url:'about:blank'});
 sid=(await call('Target.attachToTarget',{targetId,flatten:true})).sessionId;
 await call('Runtime.enable');await call('Page.enable');
 await size(1360,880);
 await call('Page.navigate',{url:await testUrl()});
 await wait(700);console.log(await js('document.title+" "+document.body.innerText.slice(0,250)'));

 const assert=require('node:assert/strict');
const checkSlides=async()=>{
 assert.equal(await js(fs.readFileSync(path.join(__dirname,'slides-check.js'),'utf8')),true);
 assert.deepEqual(errors,[]);
 console.log('PASS nine-step ACR replay, palette, ordinary curves, paper, skin, navigation and restore');
};
if(process.argv.includes('--slides')){await checkSlides();return}
const samples=process.argv.indexOf('--portraits');
if(live&&samples>=0){
 const input=process.argv[samples+1],script=fs.readFileSync(path.join(__dirname,'portrait-benchmark.js'),'utf8');
 const rows=[],filter=new Set((process.argv[samples+2]||'').split(',').filter(Boolean));
 const files=fs.readdirSync(input).filter(f=>/\.(png|jpe?g)$/i.test(f)).sort();
 assert.ok(files.length,'No portrait samples');
 for(const file of files){
   const data=fs.readFileSync(path.join(input,file));
   const fit=filter.has('*')||filter.has(path.parse(file).name);
   const row=await js('('+script+')("'+data.toString('base64')+'",'+fit+')');
   rows.push({file,sha256:require('crypto').createHash('sha256').update(data).digest('hex'),...row});
   console.log(file,row.faces,row.quick.map(q=>q[1]),row.fit?.map(q=>q[1]));
   fs.writeFileSync(path.join(name,'angles.json'),JSON.stringify(rows,null,2));
 }
 assert.deepEqual(errors,[]);
 return;
}
if(process.argv.includes('--edits')){
 assert.equal(await js(fs.readFileSync(path.join(__dirname,'edit-check.js'),'utf8')),true);
 assert.deepEqual(errors,[]);
 console.log('PASS 3D wall paint isolation, desktop background inference and mixed light');
 console.log('PASS Ctrl+Z, isolated text, lamp drag, floating panel, curve, ACR reset, group transfer and original A');
 return;
}
if(live){
 const result=await js(fs.readFileSync(path.join(__dirname,'review-live.js'),'utf8'));
 for(const test of [result.l,result.single,result.pair]){
   assert.ok(test.clean&&test.applied&&test.restored&&test.result,test.message);
   const {source,baseline,rounds,confidence}=test.result;
   assert.equal(rounds.length,test===result.l?10:4);
   assert.ok(rounds.every((r,i)=>r.kept<=(i?rounds[i-1].kept:baseline)));
   console.log(JSON.stringify({source,baseline,rounds,confidence,seconds:test.seconds}));
 }
 assert.deepEqual(result.l.steps,Array.from({length:23},(_,i)=>i));
 for(const t of [result.single,result.pair])assert.deepEqual(t.steps,[0,1,2,3,4,5,6,7,8]);
 console.log('PASS lighting and color progress stages and completion');
 assert.match(result.l.result.source,/3D 影棚/);
 const {modelFit:branch}=result.l.result;
 console.log('3D control / model / final',branch.control,branch.withModel,result.l.result.final);
 assert.equal(result.l.result.final,branch.selected==='数值拟合'?branch.control:branch.withModel);
 assert.ok(result.l.result.final<=branch.control);
 assert.equal(branch.continuedFrom,branch.control);
 assert.equal(result.l.result.rounds[0].previous,branch.control);
 console.log('PASS queued inference, missing model fallback and retry without a new search');
 assert.deepEqual(result.l.result.tuning,branch.selected==='数值拟合'?branch.controlTuning:branch.modelTuning);
 function checkTuning(tuning,final,rounds){
 assert.equal(tuning.baseline,rounds.at(-1).kept);
 assert.ok(tuning.probes>0&&tuning.probes<=360&&tuning.history.length<=10);
 assert.ok(tuning.history.every((r,i)=>r.kept<=(i?tuning.history[i-1].kept:tuning.baseline)));
 assert.equal(tuning.kept,final);
 const f=tuning.focus;
 assert.equal(f.baseline,tuning.history.at(-1).kept);
 assert.ok(f.probes<=480&&f.history.length<=9);
 assert.ok(f.history.every((r,i)=>r.kept<=(i?f.history[i-1].kept:f.baseline)));
 assert.equal(f.kept,final);
 assert.ok(f.kept<=f.baseline&&f.zoneAfter<=f.zoneBefore);
 assert.ok(f.protected.every(x=>x.before<=1||x.after>=x.before*.95));
 if(f.regions)assert.ok(f.regions.every(q=>q.after<=q.before));
 console.log('PASS distance and aim optimization',f.probes,f.baseline,final);
 assert.ok(tuning.protected.every(x=>x.before<=1||x.after>=x.before*.9));
 console.log('PASS adaptive refinement, regional mesh and cancellation',tuning.probes,final);
 }
 checkTuning(branch.modelTuning,branch.withModel,result.l.result.rounds);
 checkTuning(branch.controlTuning,branch.control,[{kept:branch.automatic}]);
 console.log('PASS folded cloth and wall, floor return, ten lamps, shared studio render and separate head, rim and backdrop lighting');
 console.log('PASS three head axes, shaped projection, dock and reset');
 assert.equal(result.single.result.confidence,'低');
 assert.equal(result.calls,18);
 assert.deepEqual(errors,[]);
 console.log('PASS live vision rounds, rendering, apply and undo');
 return;
}
const pick=async(id,files)=>{
 const {root}=await call('DOM.getDocument');
 const {nodeId}=await call('DOM.querySelector',{nodeId:root.nodeId,selector:'#'+id});
 await call('DOM.setFileInputFiles',{nodeId,files:files.map(f=>path.resolve(f))});
 for(let i=0;i<60&&await js('frozen');i++)await wait(80);
};
const check=async expression=>assert.ok(await js(expression),expression);
await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
await js("localStorage.removeItem('lightScope.motion');subdued=false;syncMotion()");
await check("getComputedStyle(document.querySelector('.ripples')).animationName==='flux'");
await check("page===6&&!!$('rig')&&study.palette.length>0");
await check("getComputedStyle(document.body).fontFamily.includes('Noto Sans SC')&&getComputedStyle(document.querySelector('h2')).fontFamily.includes('Noto Serif SC')");
await check("getComputedStyle(document.querySelector('.spark')).animationName==='run'&&getComputedStyle(document.querySelector('.subtabs .sel'),'::after').animationName==='openTab'");
await js(`$('save').dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerType:'mouse',clientX:1,clientY:1}))`);
await check('$("save").classList.contains("litControl")');
await js("document.dispatchEvent(new PointerEvent('pointerleave'))");
await check('!$("save").classList.contains("litControl")');
await check('!document.querySelector("#coach,.coachActions,[data-coach],[data-do=vlmGuess]")&&typeof vlmLight==="undefined"&&typeof photoCoach==="undefined"');
await check('sheet.querySelector(".subtabs").nextElementSibling.matches(".lampLaunch")&&!!sheet.querySelector("[data-mod]")');
await snap('studio');
await js(`window.openSlides=k=>sheet.querySelector('[data-slides='+k+']').click();
 window.turnSlides=key=>$('photoSlides').dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true}));
 window.untouched=$('raw').toDataURL();openSlides('light')`);
await check('$("photoSlides").open&&$("slideIndex").length===rigState.lights.length&&$("slideTitle").textContent.includes(rigState.lights[0].role)');
await js(`window.originalSlide=$('slideImages').querySelector('canvas');
 const bounds=originalSlide.getBoundingClientRect();
 originalSlide.dispatchEvent(new MouseEvent('click',{clientX:bounds.left+bounds.width*.5,clientY:bounds.top+bounds.height*.5}))`);
await check('$("slideImages").innerText.includes("手选区域")&&$("slideProof").innerText.includes("平均 RGB")&&[...$("slideImages").querySelectorAll("figure")].find(f=>f.querySelector("figcaption")?.textContent.includes("手选区域"))?.querySelector("canvas")?.width===Math.round(originalSlide.width*.3)');
await js('$("slideZoom").click();turnSlides("End")');
await check('$("slideNext").disabled&&$("slideIndex").selectedIndex===rigState.lights.length-1');
await js('turnSlides("Home");$("slideClose").click()');await wait(80);
await check('!$("photoSlides").open&&!$("slideImages").children.length&&$("raw").toDataURL()===untouched');
console.log('PASS light slides, manual detail, key navigation and cleanup');
await js('change(4)');
await check('!sheet.querySelector(".coachActions,[data-coach]")&&!!sheet.querySelector("[data-slides=color]")');
await check('!currentRef()&&!recipe&&$("deskStatus").innerText==="未载入参考"&&$("deskControls").querySelectorAll("input").length===8');
await js(`$('deskControls').querySelector('[data-group="4"]').click();$('deskControls').querySelector('[data-sample]').click()`);
await wait(400);
await check('!$("deskMap").hidden&&$("deskImpact").textContent.includes("命中")&&$("deskImpact").textContent.includes("未产生可见变化")');
await check('!$("pointMask").hidden&&$("pointMask").parentNode===frame&&getComputedStyle($("pointMask")).pointerEvents==="none"');
await check(`getComputedStyle(document.querySelector('.deskSamples [aria-pressed=true]'),'::after').animationName==='samplePulse'&&getComputedStyle(document.querySelector('.deskLine output')).fontFamily.includes('Bahnschrift')`);
await snap('point-selection');
await js(`window.pointCount=acrDesk.plan().points.length;
 window.tapA=(el,u,v)=>{
    const r=el.getBoundingClientRect(),s=Math.min(r.width/photo.w,r.height/photo.h);
    el.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,button:0,clientX:r.left+r.width/2+(u-.5)*s*photo.w,clientY:r.top+r.height/2+(v-.5)*s*photo.h}));
 };
 window.pointAdjust=(i,v)=>{const el=$("deskControls").querySelectorAll("input")[i];el.value=v;el.dispatchEvent(new Event("input",{bubbles:true}))};
 zoomBy(1.5);$("pointPick").click();tapA(frame,.45,.42)`);
await check('acrDesk.plan().points.length===pointCount+1&&!$("pointMask").hidden&&!frame.classList.contains("takingColor")&&zoom>1');
await js(`window.beforeEdit=acrDesk.pixels().toDataURL();window.prevMask=$("pointMask").toDataURL();
 window.savedPoints=JSON.stringify(acrDesk.plan().points);
 pointAdjust(2,40);pointAdjust(3,4)`);
await wait(400);
await check('acrDesk.pixels().toDataURL()!==beforeEdit&&$("pointMask").toDataURL()!==prevMask');
await js('document.querySelector(".pointRanges summary").click();pointAdjust(4,70);pointAdjust(5,80);pointAdjust(6,90)');
await check('["HueRange","SatRange","LumRange"].every(k=>JSON.stringify(acrDesk.plan().points.at(-1)[k])!==JSON.stringify(JSON.parse(savedPoints).at(-1)[k]))');
await js('$("pointShow").click()');
await check('$("pointMask").hidden&&acrDesk.pixels().toDataURL()!==beforeEdit');
await js('$("pointReset").click()');
await check('JSON.stringify(acrDesk.plan().points)===savedPoints&&acrDesk.pixels().toDataURL()===beforeEdit&&$("raw").toDataURL()===untouched');
await js('$("deskReset").click();resetView()');
console.log("PASS zoomed point selection, live range, unmasked preview and single reset");
await js(`$('deskControls').querySelector('[data-group="0"]').click()`);
await js('openSlides("color")');
await check('$("slideFile").textContent.includes("单图练习")&&$("slideImages").children.length===2');
await check('$("slideControls").querySelectorAll("output")[1].textContent==="0"');
await snap("slide-panel");
await js('$("slideClose").click()');
await js('change(6)');
await js("$('levels').click()");
await check('page===1&&$("levels").querySelectorAll("rect").length===48');
await js("change(0)");
await js("change(1);window.testCanvases=[$('raw').toDataURL(),$('display').toDataURL()];$('motion').click()");
await check("document.documentElement.classList.contains('still') && getComputedStyle(document.querySelector('.ripples')).animationName==='none'");
await check("getComputedStyle(document.querySelector('.spark')).animationName==='none'&&getComputedStyle(document.querySelector('.status em'),'::before').animationName==='none'");
await check("testCanvases[0]===$('raw').toDataURL() && testCanvases[1]===$('display').toDataURL()");
await js("$('motion').click();change(0)");
await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
await wait(120);
await check("$('motion').disabled && getComputedStyle($('slider'),'::after').animationName==='none'");
await check("getComputedStyle(document.querySelector('.spark')).animationName==='none'&&getComputedStyle(document.querySelector('.subtabs .sel'),'::after').animationName==='none'");
console.log('PASS type hierarchy, pointer lighting, swatch and tab feedback, motion opt-out');
await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
await size(390,844,true);await snap('phone');
console.log('PASS motion controls, reduced motion and canvas integrity');
await call('Emulation.setTouchEmulationEnabled',{enabled:true});
const swipe=async(sel,from,to)=>{
 const [l,t,w,h]=await js('(()=>{const r=document.querySelector("'+sel+'").getBoundingClientRect();return [r.left,r.top,r.width,r.height]})()');
 for(let i=0;i<=5;i++)await call('Input.dispatchTouchEvent',{type:i?'touchMove':'touchStart',touchPoints:[{x:l+w*(from[0]+i/5*(to[0]-from[0])),y:t+h*(from[1]+i/5*(to[1]-from[1]))}]});
 await call('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await wait(100);
};
await js('$("precision").click()');await check('$("details").open&&$("detailsBody").innerText.includes("8 位")');await js('$("details").close()');
await js('$("larger").click()');await check('zoom===1.5');await js('$("fit").click()');await check('zoom===1');
await js('document.querySelector("aside").scrollTop=110');await wait(100);
await swipe('#plot',[.22,.42],[.7,.42]);await check('+$("plot").getAttribute("aria-valuenow")===70');
await js('document.querySelector("aside").scrollTop=0');
await swipe('#frame',[.22,.33],[.54,.4]);await check('Math.abs(ab[1][0]/photo.w-.54)<.015');
const before=await js('JSON.stringify(ab)');
for(const [type,a,b] of [['touchStart',155,235],['touchMove',102,288],['touchMove',80,310],['touchEnd']]){
 await call('Input.dispatchTouchEvent',{type,touchPoints:a?[{x:a,y:240,id:1},{x:b,y:240,id:2}]:[]});
}
await wait(150);await check('zoom>2');assert.equal(await js('JSON.stringify(ab)'),before);
await js('resetView()');
const touchButton=async (id,down)=>{
 const [x,y]=await js('(()=>{const r=$("'+id+'").getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()');
 await call('Input.dispatchTouchEvent',{type:down?'touchStart':'touchEnd',touchPoints:down?[{x,y}]:[]});await wait(75);
};
await touchButton('peek',true);await check('getComputedStyle($("overlay")).visibility==="hidden"');await touchButton('peek',false);await check('getComputedStyle($("overlay")).visibility==="visible"');

await swipe('#grab',[.5,.5],[.5,-3]);await check('parseFloat(work.style.getPropertyValue("--split"))<55');
await js('resizeSplit(56);change(2)');await check('!$("manualCurve").open');await js('$("manualCurve").open=true;$("curve").scrollIntoView({block:"center"})');await wait(520);await check('$("curve").querySelectorAll("g path").length===3');
await swipe('#frame',[.4,.3],[.73,.3]);await check('Math.abs(split-.73)<.02');
await swipe('#curve',[.5,.5],[.5,.42]);await check('points.some(([x,y])=>x>=124&&x<132&&y>138)');
await js('sheet.querySelector("[data-do=double]").click()');
await check('points[1][1]===44&&JSON.stringify(fromXmp(toXmp()).pts)===JSON.stringify(points)&&new DataView(acv()).getUint16(10)===44');
await check('(()=>{try{fromXmp(toXmp().replace("32, 44","0, 44"));return false}catch{return true}})()');
await js('change(6);sheet.querySelector("[data-do=rigViewtop]").click();$("rig").scrollIntoView({block:"center"})');await wait(500);await swipe('#rig',[.42,.6],[.7,.6]);await check('tools.angle>0');
console.log('touch, curve, XML, ACV and lighting passed');
// Four generated PNGs exercise actual file import without distributing any photographs.
const fixtures=[];
for(const offset of [0,12,22,32]){
 const png=await js(`(()=>{
   const c=document.createElement('canvas');c.width=1024;c.height=768;
   const ctx=c.getContext('2d');
   for(let i=0;i<256;i++){
     ctx.fillStyle='rgb('+(i+${offset})+','+i+','+(i-${offset})+')';
     ctx.fillRect(4*i,0,4,768);
   }
   return c.toDataURL('image/png').split(',')[1];
 })()`);
 const file=path.join(name,'chart-'+offset+'.png');
 fs.writeFileSync(file,Buffer.from(png,'base64'));fixtures.push(file);
}
await pick('files',[fixtures[0]]);
const q=await js('[[1,10,50,90,99].map(info.q),[10,50,90].map(analyze(photo,[288,265,568,569]).q)]');
console.log('Gray ramp',q);assert.deepEqual(q,[[2,25,127,230,253],[78,106,134]]);
await js(`clearTimeout(timer);$('note').className=''`);await wait(320);await js('change(0);ab=[[350,441],[540,441]];refresh()');await snap('ramp-phone');
await size(1360,880);await snap('ramp');await js('change(1)');await snap('false-color');
await check('meter.unit==="IRE"&&meter.bins.length===256&&meter.bins.every(n=>n===4*768)&&$("scopeSteps").children.length===13');
await check('$("meterHist").querySelectorAll("g rect").length===256&&$("zones").children.length===13');
await check(`(()=>{
 const d=$('display').getContext('2d').getImageData(0,0,1024,1).data;
 const bins=[2,8,15,24,43,47,54,58,77,84,93,100,101],counts=bins.map(()=>0);
 for(let k=0;k<256;k++){
   const zone=bins.findIndex(t=>100*k/255<t);
   counts[zone]+=4*768;
   if(ireRgb[zone].some((v,c)=>v!==d[16*k+c]))return false;
 }
 return counts.every((v,i)=>meter.counts[i]===v&&v===meter.bins.slice(meter.edges[i],meter.edges[i+1]).reduce((a,b)=>a+b,0));
})()`);
await check(`(()=>{
 const p=prepare({width:3,height:1,data:new Uint8ClampedArray([255,0,0,255,0,255,0,255,0,0,255,255])});
 return [3,8,1].every((v,i)=>meterZone(meterBin(p,i))===v);
})()`);
await js('box=[0,0,256,768];recalc();refresh()');
await check('meter.n===256*768&&meter.bins.slice(64).every(n=>!n)&&meter.counts.reduce((a,b)=>a+b)===meter.n');
await js('$("roi").click();sheet.querySelector("[data-do=meterEV]").click()');
await check('meter.unit==="EV"&&meter.counts.every((n,i)=>n===info.zones[i])&&$("scopeSteps").children.length===11');
await js('sheet.querySelector("[data-do=meterIRE]").click();$("scopeSteps").children[5].focus()');
await check('$("scopeValue").textContent==="43–47 IRE"&&$("zones").querySelector(".lit").dataset.band==="5"');
console.log('PASS 256-step signal ramp, primary colors, IRE/EV legend and ROI');
await js('split=.51;change(2);sheet.querySelector("[data-do=double]").click()');await snap('curve');await js('$("precision").click()');await snap('settings');await js('$("details").close()');
await call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:path.resolve(name)});
for(let j=0;j<4;j++)await js('$("save").click();$("downloads").children['+j+'].click()');
async function completedExport(filename){
 const file=path.join(name,filename);
 for(let i=0;i<100&&!fs.existsSync(file);i++)await wait(50);
 assert.ok(fs.existsSync(file),'Export did not finish: '+filename);
 return file;
}
for(let f of ['LightScope.xmp','LightScope.acv','LightScope-测量.json','LightScope-效果.png'])assert(fs.statSync(await completedExport(f)).size>20);
await js('useCurve([[0,0],[255,255]])');await pick('xmp',[name+'/LightScope.xmp']);await wait(350);await check('points[1][1]===44');
await pick('ref',fixtures.slice(1));await check('refs.length===3&&page===4&&styleMap().some(c=>c[0]!==0)');
await check('!$("studyStatus").hidden&&$("refBadge").textContent.includes("参考 B")&&$("refName").textContent.includes("chart-12")');
await check('paired&&$("pairA").width===1024&&$("pairB").width===900&&$("tagB").textContent.includes("chart-12")');
await js('$("references").lastChild.click()');await check('currentRef().name.includes("chart-32")&&$("tagB").textContent.includes("chart-32")');
await js('$("swapAB").click()');
await check('photo.w===900&&currentRef().name.includes("chart-0")');
await js('nav.querySelector("button").click()');
await check('page===6&&paired&&!!$("rig")&&study===photos[active].study');
await js('$("swapAB").click();change(3)');
await check('photo.w===1024&&sheet.querySelectorAll(".shadowMap b").length===9');
await js('change(4);clearTimeout(timer);$("note").className=""');await snap('pair');
await js(`window.pairGeometry=()=>{
 const bounds=id=>$(id).getBoundingClientRect(),mid=r=>(r.left+r.right)/2;
 const a=bounds('pairA'),b=bounds('pairB'),top=bounds('compare'),controls=bounds('refActions');
 return Math.abs(mid(top)-(a.right+b.left)/2)<1&&top.bottom<=a.top&&
  Math.abs(mid(controls)-mid(b))<3&&controls.top>=b.bottom&&controls.width>0&&
  ['modes','full'].every(id=>bounds(id).right<=top.left||bounds(id).left>=top.right||bounds(id).bottom<=top.top);
}`);
await check('document.querySelectorAll("#compare").length===1&&document.querySelectorAll("#cropB").length===1&&pairGeometry()&&!sheet.querySelector("[data-do=swap],[data-do=clear],[data-do=cropRef]")');

await js('$("full").click()');await check('document.body.classList.contains("focus")&&pairGeometry()');
await js('$("full").click()');
await check('$("acrDesk")&&$("deskStatus").textContent==="双图建议值"&&$("deskControls").querySelectorAll("input").length===8');
await check('acrPlan().curves.RGB.length>2&&Object.keys(acrPlan().basic).length===6&&acrPlan().grades.length===3');
await js(`window.deskTab=i=>$("deskControls").querySelector("[data-group='"+i+"']").click();
 window.deskSlide=(i,v)=>{const a=$("deskControls").querySelectorAll("input")[i];a.value=v;a.dispatchEvent(new Event("input",{bubbles:true}))};
 window.initialPlan=JSON.stringify(acrPlan());deskSlide(0,.6)`);
await check('acrDesk.active()&&screenCanvas.style.clipPath.includes("50%")&&acrDesk.plan().basic["曝光 EV"]===.6&&JSON.stringify(acrPlan())===initialPlan');
await js('window.deskBefore=screenCanvas.toDataURL();deskSlide(0,-.6)');await wait(260);
await check('screenCanvas.toDataURL()!==deskBefore&&JSON.stringify(acrPlan())===initialPlan');
await js('deskTab(1);deskSlide(0,48);deskSlide(1,0)');
await check('acrDesk.plan().basic["优化饱和度"]===0&&acrDesk.plan().curves.RGB[1][1]===48');
await js('deskTab(2);deskSlide(1,25);deskTab(3);deskSlide(0,210);deskSlide(1,20);deskTab(4);$("deskControls").querySelector("[data-sample]").click();deskSlide(0,15)');
await check('acrDesk.plan().hsl[0][1]===25&&acrDesk.plan().grades[0][0]===210&&acrDesk.plan().points[0].HueShift===.15');
await js(`window.switchGroup=i=>$("deskControls").querySelector("[data-enable='"+i+"']").click();
 window.beforeMute=acrDesk.pixels().toDataURL();window.savedEdits=JSON.stringify(acrDesk.plan())`);
await check('document.querySelectorAll("#deskControls [role=switch][aria-checked=true]").length===6');
for(let i=0;i<6;i++){
 await js('switchGroup('+i+')');
 await check('document.querySelectorAll("#deskControls [role=switch][aria-checked=false]").length===1&&document.querySelector(".deskFields").disabled');
 await check(['!("曝光 EV" in acrDesk.plan().basic)&&acrDesk.plan().basic["优化饱和度"]===0',
   '!acrDesk.plan().curves&&!("优化饱和度" in acrDesk.plan().basic)',
   '!acrDesk.plan().hsl','!acrDesk.plan().grades','!acrDesk.plan().points','!acrDesk.plan().calibration'][i]);
 if(i===0)await check('acrDesk.pixels().toDataURL()!==beforeMute');
 await js('switchGroup('+i+')');
 await check('JSON.stringify(acrDesk.plan())===savedEdits&&JSON.stringify(acrPlan())===initialPlan');
}
await check('beforeMute===acrDesk.pixels().toDataURL()');
await js('deskTab(4);$("deskStepsCount").click()');await wait(380);
await check('$("deskImpact").textContent.includes("色样 1 命中")&&$("deskStepsList").innerText.includes("点颜色 1")');
await js('deskTab(0);$("deskCompare").click()');
await check('$("photoSlides").open&&$("slideImages").innerText.includes("关闭基本")&&$("slideImages").lastChild.lastChild.toDataURL()===beforeMute&&$("slideImages").firstChild.lastChild.toDataURL()!==beforeMute');
await js('$("slideClose").click();$("deskAll").click()');
await check('acrDesk.allOff()&&screenCanvas.toDataURL()===$("raw").toDataURL()&&$("deskAll").textContent==="全部开启"');
await js('openSlides("color")');
await check('$("slideIndex").options.length===1&&$("slideEffect").textContent.includes("已关闭")');
await js('$("slideClose").click();$("deskAll").click()');
await check('beforeMute===acrDesk.pixels().toDataURL()');
console.log('PASS six non-destructive group switches, original view, step explanation and muted slides');
await js('openSlides("color")');
await check('$("photoSlides").open&&$("slideSettings").textContent==="-0.6"&&$("slideFile").textContent.includes("当前试调")');
await check('!$("slideDesk").hidden&&$("slideControls").querySelectorAll("input").length===8&&$("slideControls").querySelector(".thisStep input").ariaLabel==="曝光 EV"&&!$("slideProof").textContent.includes("RGB")');
await js(`window.beforeLesson=$("slideImages").firstChild.lastChild.toDataURL();
window.afterLesson=$("slideImages").lastChild.lastChild.toDataURL();
window.trySlide=v=>{const el=$("slideControls").querySelector(".thisStep input");el.value=v;el.dispatchEvent(new Event("input",{bubbles:true}))};
trySlide(.7)`);
await wait(450);
await check('$("slideImages").firstChild.lastChild.toDataURL()===beforeLesson&&$("slideImages").lastChild.lastChild.toDataURL()!==afterLesson&&acrDesk.plan().basic["曝光 EV"]===-.6');
const pressUndo=async()=>{
 for(const type of ['keyDown','keyUp'])await call('Input.dispatchKeyEvent',{type,modifiers:2,key:'z',code:'KeyZ',windowsVirtualKeyCode:90});
};
await js('$("slideControls").querySelector(".thisStep input").focus()');
await pressUndo();
await check('$("slideImages").lastChild.lastChild.toDataURL()===afterLesson&&$("slideRestore").disabled&&acrDesk.plan().basic["曝光 EV"]===-.6');
await js('trySlide(.7);$("slideRestore").click()');
await check('$("slideImages").lastChild.lastChild.toDataURL()===afterLesson&&$("slideRestore").disabled');
for(const [i,selector] of [[1,'#slidePlot'],[2,'[data-mix]'],[3,'[data-wheel]'],[4,'[data-sample]']]){
 await js('$("slideGroups").children['+i+'].click()');
 await check('$("slideControls").querySelector("'+selector+'")!==null&&!!$("slideControls").querySelector(".thisStep input")');
}
await js('turnSlides("Home")');
await check('$("slideImages").lastChild.lastChild.toDataURL()===afterLesson&&JSON.stringify(acrDesk.plan())===savedEdits');
console.log('PASS shared ACR teaching panel, isolated trial, restore and group navigation');
await js('window.stepAfter=$("slideImages").lastChild.lastChild.toDataURL();$("slideZoom").click()');
await check('$("slideImages").lastChild.lastChild.width===246&&$("slideZoom").textContent==="返回全图"');
await js('$("slideNext").click()');
await check('$("slideImages").firstChild.lastChild.toDataURL()===stepAfter');
await js('turnSlides("End")');
await check('$("slideImages").lastChild.lastChild.toDataURL()===acrDesk.pixels().toDataURL()');
await size(390,844,true);
await check('$("photoSlides").scrollWidth<=$("photoSlides").clientWidth+1&&$("slideImages").lastChild.lastChild.clientHeight>70');
await size(1360,880);
await js('$("slideClose").click()');
await check('acrDesk.active()&&acrDesk.plan().hsl[0][1]===25&&JSON.stringify(acrPlan())===initialPlan');
console.log('PASS cumulative ACR steps match live preview, zoom and mobile layout');
await js('$("deskReset").click();deskTab(0);$("deskLive").click()');
await check('paired&&$("deskReset").disabled&&acrDesk.plan().basic["曝光 EV"]===acrPlan().basic["曝光 EV"]');
await js(`window.stableB=$('pairB').toDataURL();deskTab(4);$('pointPick').click();tapA($('pairA'),.43,.47)`);
await check('paired&&acrDesk.pairActive()&&!$("pointMask").hidden&&$("pointMask").parentNode===$("pairA").parentNode&&$("pairB").toDataURL()===stableB');
await js('window.initialPair=$("pairA").toDataURL();deskSlide(2,27);window.changedPoint=JSON.stringify(acrDesk.plan().points.at(-1))');
await wait(450);
await check('$("pairA").toDataURL()!==initialPair&&$("pairB").toDataURL()===stableB');
await js(`$("pointPick").click();tapA($("pairA"),.8,.75);deskSlide(3,91);$("pointReset").click()`);
await check('JSON.stringify(acrDesk.plan().points.at(-2))===changedPoint&&acrDesk.plan().points.at(-1).RangeAmount===.5');
await js('$("deskReset").click();deskTab(0);$("modes").firstChild.click()');
await check('$("pointMask").hidden&&paired&&pairView==="原图"');
console.log("PASS paired eyedropper, live A, unchanged B and independent samples");
console.log('PASS inline ACR controls, split preview, source isolation and reset');
await js(`window.originalA=$('pairA').toDataURL();window.originalB=$('pairB').toDataURL();
 window.showMatch=()=>[...$('modes').children].find(b=>b.textContent==='迁移预览').click();
 window.setMatch=(key,v)=>{const slider=sheet.querySelector('[data-key='+key+']');slider.value=v;slider.dispatchEvent(new Event('input',{bubbles:true}))};
 showMatch()`);
await check('paired&&$("tagA").textContent.includes("调整后")&&$("pairA").toDataURL()!==originalA&&$("pairB").toDataURL()===originalB');
await js('setMatch("strength",0);setMatch("tone",0)');await wait(150);
await check('paired&&$("pairA").toDataURL()===originalA&&$("pairB").toDataURL()===originalB');
await js('setMatch("strength",70);setMatch("tone",65)');await wait(150);
await check('paired&&$("pairA").toDataURL()!==originalA&&$("pairB").toDataURL()===originalB');
await js('window.adjustedA=$("pairA").toDataURL();$("modes").firstChild.click()');
await check('$("pairA").toDataURL()===originalA&&$("pairB").toDataURL()===originalB');
await js('$("modes").children[1].click()');
await check('["pairA","pairB"].every(id=>$(id).getContext("2d").getImageData(0,0,1,1).data[2]===255)');
await check('study.shadow===.25&&study.palette.reduce((n,b)=>n+b.share,0)===1');
await js('showMatch()');
await check('paired&&$("modes").querySelector(".active").textContent==="迁移预览"&&$("pairA").toDataURL()===adjustedA&&$("pairB").toDataURL()===originalB');
await js('$("save").click();$("downloads").firstChild.click()');assert.ok(fs.statSync(await completedExport('LightScope-双图.png')).size>1000);
await js(`window.expectedEffect=document.createElement('canvas');
 expectedEffect.width=photo.w;expectedEffect.height=photo.h;
 expectedEffect.getContext('2d').drawImage($('pairA'),0,0);
 window.splitOK=()=>{
   const a=$('pairA'),r=$('pairSplit').getBoundingClientRect(),cut=Math.round(split*a.width);
   const c=document.createElement('canvas');c.width=a.width;c.height=a.height;
   const ctx=c.getContext('2d');
   ctx.drawImage(expectedEffect,0,0);ctx.drawImage($('raw'),0,0,cut,c.height,0,0,cut,c.height);
   return paired&&pairView==='对比'&&r.width>50&&Math.abs(r.height*a.width/a.height-r.width)<1&&
     a.toDataURL()===c.toDataURL()&&$('pairB').toDataURL()===originalB;
 };
 $('modes').lastChild.click()`);
await check('splitOK()');
const splitRect=await js('document.getElementById("pairSplit").getBoundingClientRect().toJSON()');
for(const [type,p] of [['mousePressed',.66],['mouseMoved',.27],['mouseReleased',.27]]){
 await call('Input.dispatchMouseEvent',{type,x:splitRect.x+p*splitRect.width,y:splitRect.y+.55*splitRect.height,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1});
}
await check('Math.abs(split-.27)<.01&&splitOK()');
await js('window.splitBefore=$("pairA").toDataURL();setMatch("tone",24)');await wait(180);
await check('pairSplitActive()&&$("pairA").toDataURL()!==splitBefore&&$("pairB").toDataURL()===originalB');
await pressUndo();await wait(100);
await check('tools.tone===65&&Math.abs(split-.27)<.01&&splitOK()');
await size(390,844,true);await check('splitOK()');await size(1360,880);
await js('$("compare").click()');await check('!paired&&mode==="对比"&&$("pairSplit").hidden&&Math.abs(split-.27)<.01&&$("display").style.clipPath.includes("inset")');
await check('$("display").toDataURL()===adjustedA');
console.log('PASS adjusted A matches migration preview, reference B unchanged');
await js('$("compare").click()');
await check('Math.abs(split-.27)<.01&&splitOK()');
await js('showMatch()');await check('$("pairSplit").hidden');
console.log('PASS split A/B pixels, drag, tuning, undo, phone layout and single/pair switching');
await check('paired&&pairView==="迁移预览"&&$("pairA").toDataURL()===adjustedA&&$("pairB").toDataURL()===originalB');
await js('$("compare").click()');
await check('!paired&&mode==="效果"&&$("display").toDataURL()===adjustedA');
await js('$("compare").click();$("modes").firstChild.click();setMatch("tone",65)');
await check('paired&&pairView==="迁移预览"&&$("pairA").toDataURL()===adjustedA&&$("pairB").toDataURL()===originalB');
await js('setMatch("tone",24);sheet.querySelector("[data-key=tone]").focus()');
await pressUndo();
await check('tools.tone===65&&$("pairA").toDataURL()===adjustedA&&$("pairB").toDataURL()===originalB');
console.log('PASS keyboard undo in slide and migration preview');
console.log('PASS migration A/B, single effect, split and slider transitions');
await js('$("transferEvidence").open=true');await wait(70);
await check('$("transferEvidence").querySelectorAll("tr").length===9&&$("transferEvidence").textContent.includes("244–247")');
await js('$("transferEvidence").open=false');
await js('window.keptRef=currentRef()');
await pick('files',fixtures.slice(1,3));await check('photos.length===3&&refs.length===3&&active===1&&currentRef()===keptRef&&$("refName").textContent.includes(keptRef.name)');
await js('change(7);sheet.querySelector("[data-do=group]").click()');await check('refs.length===2&&!refs.includes(photos[active])&&$("tray").querySelectorAll("canvas").length===3');
await size(390,844,true);await js('document.querySelector("#tray button.active").click()');await check('$("gallery").open&&$("thumbnails").children.length===4');await js('$("thumbnails").firstChild.click()');await check('active===0&&!$("gallery").open');await js('change(5);sheet.querySelector("[data-do=mask2]").click()');await check('mask===2&&mode==="蒙版"');
const ai=await js('!!portrait');
assert.equal(await js('document.title'),(ai?'光谱暗房 AI':'光谱暗房')+' · 布光与风格分析');
await check('document.querySelector(".brand").textContent.trim()==="光谱暗房"');
const labels=['布光拆解','色彩拆解','复现教学'];
assert.deepEqual(await js('[...nav.querySelectorAll("button")].map(b=>b.getAttribute("aria-label"))'),labels);
if(ai){
 await call('Network.enable');
 await call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
 const awaitModel=async()=>{
   for(let j=0;j<200&&!await js('portrait.ready()');j++)await wait(100);
   await check('portrait.ready() && portrait.report().regions.length===6');
 };
 await js('change(8)');await awaitModel();
 await check('portrait.report().faces===0 && portrait.report().lighting===null');
 await js("portrait.action('measure');[[315,224],[510,230],[428,376]].forEach((p,i)=>{portrait.action('point'+i);portrait.adjust(p)})");
 await check('portrait.report().manual && portrait.report().lighting.shades.length===4');
 await js("portrait.action('line0')");
 await check("page===0 && line.len>20");
 await js(`change(8);portrait.action('mask0');window.maskOriginal=$('raw').toDataURL();
 $('portraitTint').querySelectorAll('[data-tint]')[3].click();
 window.tintSlider=v=>{const a=$('portraitTint').querySelector('input[type=range]');a.value=v;a.dispatchEvent(new Event("input",{bubbles:true}))};
 tintSlider(100)`);
 await wait(160);
 await check('portrait.overlayRGB().join()==="56,243,128"&&portrait.opacity===100&&$("raw").toDataURL()===maskOriginal');
 await js(`window.testTint=rgb=>{
   const d=screenCanvas.getContext('2d').getImageData(0,0,photo.w,photo.h).data;
   return photo.k.every((_,i)=>{
     const a=portrait.alpha(i)*portrait.opacity/100;
     return rgb.every((v,k)=>Math.abs(d[4*i+k]-photo.d[4*i+k]*(1-a)-v*a)<=.501);
   });
 }`);
 await check('testTint([56,243,128])');
 await js('tintSlider(0)');await wait(160);await check('testTint([56,243,128])');
 await js(`tintSlider(65);mode='蒙版';updateMode();paint();$('portraitColor').value='#12ab9f';$('portraitColor').dispatchEvent(new Event('input',{bubbles:true}))`);
 await wait(160);await check('mode==="叠加"&&testTint([18,171,159])&&localStorage.getItem("lightScope.portraitTint")==="#12AB9F"');
 await check('$("portraitTint").scrollWidth<=$("portraitTint").clientWidth+1');
 await js("portrait.action('save')");
 console.log('PASS mask preset, custom tint, opacity and unmodified source');
 async function confirmMask(label){
   const f=path.join(name,'LightScope-'+label+'.png');
   for(let i=0;i<80&&!fs.existsSync(f);i++)await wait(60);
   const buf=fs.readFileSync(f);
   assert.deepEqual([buf.readUInt32BE(16),buf.readUInt32BE(20)],await js('[photo.w,photo.h]'));
 }
 await confirmMask('背景');
 await js("box=[80,82,660,524];recalc();refresh()");
 await awaitModel();
 await check("portrait.alpha(0)===0&&portrait.report().rect[0]===80");
 await js("loadStudy(1)");await awaitModel();
 await check("!portrait.report().manual&&!box");
 if(process.env.LIGHTSCOPE_TEST_PORTRAIT){
   await pick('files',[process.env.LIGHTSCOPE_TEST_PORTRAIT]);await awaitModel();
   await check('portrait.report().landmarks===478');
   await js("portrait.action('mask10');portrait.action('save')");
   await check('portrait.overlayRGB().join()==="18,171,159"&&portrait.opacity===65&&testTint([18,171,159])');
   await js('aside.scrollTop=0');await snap('portrait-tint');
   await check("portrait.report().points.slice(0,2).every(([x,y])=>255*portrait.alpha(y*photo.w+x)<20)");
   await check("photo.k.some((k,i)=>255*portrait.alpha(i)>200)");
   await confirmMask('净肤');
   const png=fs.readFileSync(path.join(name,'LightScope-净肤.png')).toString('base64');
   const roundtrip=await js(`(async()=>{
     const img=new Image();img.src='data:image/png;base64,${png}';await img.decode();
     const c=document.createElement('canvas');c.width=photo.w;c.height=photo.h;
     const ctx=c.getContext('2d');ctx.drawImage(img,0,0);
     const d=ctx.getImageData(0,0,c.width,c.height).data;
     return photo.k.every((_,i)=>d[i*4]===d[i*4+1]&&d[i*4]===d[i*4+2]&&d[i*4+3]===255&&d[i*4]===Math.round(255*portrait.alpha(i)));
   })()`);
   assert.ok(roundtrip,'mask PNG pixels differ');
   const sign=await js('portrait.report().lighting?.direction||0');
   if(sign){await js("portrait.action('measure');portrait.action('light')");assert.equal(await js("page===6&&Math.sign(tools.angle)"),sign)}
   console.log('PASS offline portrait, mesh, skin, lighting direction',sign);
 }
 console.log('PASS AI offline inference, calibration, PNG, region, photo switching');
}
const styleFile=async(file,text)=>{
 const target=path.join(name,file);fs.writeFileSync(target,text);await pick('lens',[target]);
};
await js('change(4);window.beforeAcr=$("raw").toDataURL();sheet.querySelector("[data-do=acrPreview]").click()');
await check('sheet.querySelector(".lesson .numbers[open]")?.innerText.includes("双图建议值")&&sheet.querySelector(".lesson u.amount")&&sheet.querySelector(".lesson u.term")');
await check('lessonData()[0].rows[0].includes("曝光 EV "+signedValue(acrPlan().basic["曝光 EV"]))');
await check('markLesson("偏蓝 <b>阴影 +12</b>").includes("&lt;b&gt;")');
await check('$("acr").open&&acrPlan().suggested&&$("acrCheck").innerText.includes("参考 B")');
await js('$("acrSplit").value=100;$("acrSplit").oninput()');
await check('(()=>{const original=$("raw"),can=$("acrPhoto"),tmp=document.createElement("canvas");tmp.width=can.width;tmp.height=can.height;tmp.getContext("2d").drawImage(original,0,0,tmp.width,tmp.height);return tmp.toDataURL()===can.toDataURL()})()');await js('$("acr").close()');
await check('sheet.querySelector(".lesson .numbers .lessonSwatches")!==null');
await styleFile('swatches.json',JSON.stringify({
 hsl:[-.35,-.04,-.35].map(v=>[0,0,0,0,v,0,0,0]),
 color_adjustments:{shadows:{hue:53,saturation:24,luminance:0},midtones:{hue:40,saturation:24,luminance:0},highlights:{hue:37,saturation:21,luminance:0},global:{hue:260,saturation:0,luminance:0}},
 point_colors:[{SrcHue:4,SrcSat:1,SrcLum:.5,HueShift:0,SatScale:0,LumScale:0,RangeAmount:.5,HueRange:[0,.3,.7,1],SatRange:[0,.3,.7,1],LumRange:[0,.3,.7,1]}]
}));
await js(`window.lessonSection=name=>[...sheet.querySelectorAll('.lesson details')].find(d=>d.firstChild.textContent.includes(name));
window.colorCodes=name=>[...lessonSection(name).querySelectorAll('.lessonSwatches i')].map(c=>c.style.backgroundColor);
lessonSection('颜色混合器').open=lessonSection('颜色分级').open=true;
lessonSection('颜色混合器').scrollIntoView({block:'start'})`);
await check('colorCodes("颜色混合器").length===8&&new Set(colorCodes("颜色混合器")).size===8&&colorCodes("颜色混合器")[4]==="rgb(46, 234, 234)"&&colorCodes("参数速览")[0]===colorCodes("颜色混合器")[4]');
await check('colorCodes("颜色分级")[3]==="rgb(140, 140, 140)"&&new Set(colorCodes("颜色分级")).size===4&&colorCodes("点颜色")[0]==="rgb(0, 0, 255)"');
await check('lessonData().every(s=>s.rows.every(r=>typeof r==="string"&&!r.includes("lessonSwatches")))&&lessonSection("颜色混合器").scrollWidth<=lessonSection("颜色混合器").clientWidth+1');
await snap('lesson-colors');
console.log('PASS mixer, grades, neutral, sample and plain-text lesson');
await styleFile('identity.cube','LUT_1D_SIZE 2\n0 0 0\n1 1 1');
await check('sheet.querySelector(".numbers").innerText.includes("LUT 采样建议值")&&lessonData().some(g=>g.title.startsWith("颜色混合器"))');
await check('recipe.measured.colors.every(c=>Math.abs(c.sat_delta)<.0001)&&recipe.measured.white===100');
const axis=Array.from({length:17},(_,i)=>Math.min(4095,i*256));
const vlt=axis.flatMap(b=>axis.flatMap(g=>axis.map(r=>[r,g,b].join(' ')))).join('\n');
await styleFile('identity.vlt','# Panasonic VLT File Version 1.0\nLUT_3D_SIZE 17\n'+vlt);
await check('recipe.name==="identity.vlt"&&recipe.measured.tones.every(t=>Math.abs(t.delta)<.00001)');
await styleFile('broken.cube','LUT_3D_SIZE 33\n0 0 0');
await check('recipe.name==="identity.vlt"');
await styleFile('fit.json',JSON.stringify({knots:[0,.5,1],master:[0,.7,1],hsl:[[0,.1,0,0,0,0,0,0],Array(8).fill(0),Array(8).fill(0)]}));
await check('recipe.hsl[0][1]===10&&recipe.curves.RGB[1][1]===179&&!recipe.measured');
await check('$("deskStatus").innerText==="LUTLens 拟合值"');
await check('$("deskPlot")!==null');await snap('desk-curve');await js('deskTab(1)');await check('$("deskControls").innerText.includes("128→179")');
await js('deskTab(2);deskSlide(1,32)');await check('recipe.hsl[0][1]===10&&acrDesk.plan().hsl[0][1]===32');
await styleFile('desk.xmp','<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"><rdf:Description crs:Exposure2012="+0.85" crs:Contrast2012="-22" crs:HueAdjustmentOrange="-13" crs:BlueHue="16" crs:CurveRefineSaturation="0"/></rdf:RDF>');
await check('paired&&$("deskStatus").textContent==="XMP 记录值"&&$("deskControls").innerText.includes("+0.85")&&acrDesk.plan().hsl[0][1]===-13');
await js('deskTab(5)');await check('$("deskControls").innerText.includes("+16")');await js('deskTab(0)');
await js('openSlides("color");turnSlides("End")');
await check('$("slideTitle").textContent.includes("只读")&&$("slideEffect").textContent.includes("蓝原色色相 +16")');
await check('$("slideControls").querySelector(".deskCal.thisStep").textContent.includes("+16")&&$("slideRestore").hidden');
await js('$("slideClose").click()');
await js('switchGroup(5)');
await check('!acrDesk.plan().calibration&&recipe.calibration["蓝原色色相"]===16');
await js('switchGroup(5);deskTab(0)');
await check('acrDesk.plan().calibration["蓝原色色相"]===16');
await check(`(()=>{
 const img=new ImageData(1,1);img.data.set([36,82,230,255]);
 const p=acrDesk.plan(),c=renderAcr(img,p,'calibration').data;
 return c[1]!==82&&renderAcr(img,enabledAcr(p,new Set([5])),'calibration').data[1]===82;
})()`);
console.log('PASS LUTLens JSON and XMP parameter readouts');
if(process.env.LIGHTSCOPE_LENS_REPORT){
 const file=process.env.LIGHTSCOPE_LENS_REPORT;
 await pick('lens',[process.env.LIGHTSCOPE_LENS_CUBE]);
 await check('recipe.raw&&recipe.measured.tones.length===3&&recipe.measured.white>10');
 await pick('lens',[file]);
 await check('recipe.measured.colors.length===8&&recipe.curves.RGB.length>=2&&recipe.points.length>0');
 await check('sheet.querySelector(".numbers").innerText.includes("LUTLens 拟合值")&&lessonData().some(g=>g.title.startsWith("RGB 校准"))');
 await js('window.expectedLens=recipe');
 await pick('lens',[path.join(path.dirname(file),'preset.xmp')]);
 await check('sheet.querySelector(".numbers").innerText.includes("XMP 记录值")&&JSON.stringify(expectedLens.calibration)===JSON.stringify(recipe.calibration)');
 await check('recipe.xmp&&JSON.stringify(expectedLens.curves)===JSON.stringify(recipe.curves)&&JSON.stringify(expectedLens.hsl)===JSON.stringify(recipe.hsl)');
 await check('expectedLens.points.length===recipe.points.length&&expectedLens.points.every((p,i)=>Object.keys(p).every(k=>[p[k]].flat().every((n,j)=>Math.abs(n-[recipe.points[i][k]].flat()[j])<1e-5)))');
 await js('sheet.querySelector("[data-do=acrPreview]").click()');
 await check('$("acrTabs").children.length===6&&$("acr").open');
 await snap('acr');
 const hashes=await js('Array.from($("acrTabs").children,(_,i)=>{$("acrTabs").children[i].click();return $("acrPhoto").toDataURL().slice(-7000)})');
 assert.ok(new Set(hashes).size>=3);
 await js('$("acr").close();sheet.querySelector("[data-do=handout]").click()');await wait(450);
 assert.ok(fs.readFileSync(path.join(name,'光谱暗房-复现讲义.txt'),'utf8').includes('点颜色'));
 console.log('PASS LUTLens desktop report vs XMP, preview layers and handout');
}
await check('window.beforeAcr===$("raw").toDataURL()');
for(const [w,h] of [[320,640],[390,844],[820,1180],[844,390],[1360,880]]){
 await size(w,h,w<900);
 await check('[...nav.querySelectorAll("button")].every(b=>b.scrollWidth<=b.clientWidth+1&&b.scrollHeight<=b.clientHeight+1)');
 const visible=await js('[...nav.querySelectorAll("button")].map(b=>b.innerText.trim())');
 assert.deepEqual(visible,labels);
 await js('change(4)');
 for(let i=0;i<6;i++){
   await js('deskTab('+i+')');
   await check('$("acrDesk").scrollWidth<=$("acrDesk").clientWidth+1');
 }
 await js('deskTab(0)');if(w===390)await snap('phone-desk');
 await js('openAcr()');
 await check('$("acr").open&&$("acr").scrollWidth<=$("acr").clientWidth+1');
 await js('$("acr").close()');
 await check('paired&&$("pairA").clientWidth>80&&$("pairB").clientWidth>80');
 await js('showMatch()');
 await check('document.querySelector(".bar").scrollWidth<=document.querySelector(".bar").clientWidth+1&&$("modes").lastChild.getBoundingClientRect().right<=$("full").getBoundingClientRect().left+1');
 await check('["compare","swapAB","clearRefs","cropB"].every(id=>{const b=$(id),r=b.getBoundingClientRect();return r.width>0&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})');
 if(w===390)await snap('phone-pair');
 await js('change(1)');
 await check('page===1&&$("scopeBar").scrollWidth<=$("scopeBar").clientWidth+1&&$("meterHist").clientWidth>150');
 if(w===390)await snap('phone-meter');
 for(let p=0;p<(ai?9:8);p++){
   const diffs=await js('(()=>{change('+p+');return [document.body,aside,nav,document.querySelector(".bar"),document.querySelector("header")].map(t=>t.scrollWidth-t.clientWidth)})()');
   assert.ok(Math.max(...diffs)<=2,'overflow '+w+' page '+p+' '+diffs);
   if(p===6)await check('["cropA","roi","compare"].every(id=>{const el=$(id),r=el.getBoundingClientRect();return r.width>0&&el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})');
 }
}
await js('change(6);setRefs([]);photos=[]');
await pick('files',fixtures.slice(0,1));
await pick('files',fixtures.slice(1,2));
await check('active===1&&photos.length===2&&currentStudy().name==="chart-12.png"&&!paired&&!refs.length&&page===6&&$("studyStatus").hidden');
await js('change(4);aside.scrollTop=aside.scrollHeight;$("cropA").click();$("cropApply").click()');
await check('active===1&&page===6&&aside.scrollTop===0&&nav.querySelector("button.active").textContent==="布光拆解"&&!!$("rig")');
await js('photos=[]');
await pick('files',fixtures.slice(0,2));
await check('active===0&&photos.length===2&&!refs.length&&page===6');
await js('$("compare").click()');
await check('paired&&page===6&&currentRef()===photos[1]&&!$("studyStatus").hidden');
await js('change(4)');
await check('paired&&page===4&&currentRef()===photos[1]&&photos[active]===photos[0]');
await js('$("swapAB").click()');await check('active===1&&currentRef()===photos[0]&&$("refName").textContent===photos[0].name');
await js('loadStudy(0)');await check('!refs.length&&!paired&&$("studyStatus").hidden');
console.log('PASS successive imports, batch A, explicit reference, swap, gallery and lighting crop destination');
console.log('exports, two-photo comparison and all panel sizes checked');
await size(390,844,true);
await js(`window.frameSample=(()=>{
 const c=document.createElement('canvas');c.width=200;c.height=160;
 const g=c.getContext('2d');g.fillStyle='#fcfcfc';g.fillRect(0,0,200,160);
 const white=g.getImageData(0,0,200,160);
 if(whiteMargins(white))throw Error('all white');
 g.fillStyle='#181326';g.fillRect(17,11,160,120);
 g.fillStyle='#cc572a';g.fillRect(97,11,80,120);
 return entry('带白边.png',g.getImageData(0,0,200,160));
})();
photos[1]=frameSample;loadStudy(0);setRefs([frameSample]);change(4);
showMatch();window.beforeCrop=JSON.stringify(styleMap());$('cropB').click();$('cropAuto').click()`);
await check('$("cropSize").textContent==="160 × 120 px"&&currentRef().img.width===200');
await snap('phone-crop');
await check('$("cropDialog").scrollWidth<=$("cropDialog").clientWidth+1');
await js('$("cropApply").click()');
await check('paired&&pairView==="迁移预览"&&$("tagB").textContent.includes("已裁切")');
await check('currentRef().study.shadow===.5&&currentRef().stats.n===19200&&currentRef().stats.q(99)<200&&$("pairB").width===160&&$("pairB").height===120');
// Automatic border exclusion and an identical explicit crop must agree.
await check('report().comparison.crop.bottom===29&&frameSample.img.width===200&&beforeCrop===JSON.stringify(styleMap())&&colorTransfer.current().refs[0].count===19200');
await js('swapPair()');await check('photo.w===200&&currentRef()===photos[0]');
await js('swapPair();window.otherB=entry("另一张.png",photos[0].img);setRefs([frameSample,otherB]);refresh();$("references").lastChild.click()');
await check('currentRef()===otherB&&report().style.crops[0].left===17&&!report().style.crops[1]');
await js('$("references").firstChild.click();$("cropB").click()');
await wait(420);
const handle=await js('(()=>{const r=$("cropRect").querySelector("[data-dir=e]").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()');
for(const [type,offset] of [['mousePressed',0],['mouseMoved',30],['mouseReleased',30]]){
 await call('Input.dispatchMouseEvent',{type,x:handle.x-offset,y:handle.y,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1});
}
await check('+$("cropMargins").children[2].querySelector("input").value>23');
await js('$("cropDialog").close()');await check('currentRef().img.width===160');
// A real content crop must still invalidate the transfer, when the same reference is reselected.
await js('setRefs([frameSample]);refresh();window.beforeCrop=JSON.stringify(styleMap());window.beforeTone=JSON.stringify(colorTransfer.current().tone);$("cropB").click();const rightEdgeInput=$("cropMargins").children[2].querySelector("input");rightEdgeInput.value=63;rightEdgeInput.dispatchEvent(new Event("input",{bubbles:true}));$("cropApply").click()');
// Changing only patch area changes the distribution but not the two patch colours.
await check('currentRef().img.width===120&&colorTransfer.current().refs[0].count===14400&&beforeTone!==JSON.stringify(colorTransfer.current().tone)&&currentRef().study.shadow===2/3');
// Removing the orange patch entirely also changes the per-band colour offsets.
await js('$("cropB").click();const removeOrange=$("cropMargins").children[2].querySelector("input");removeOrange.value=103;removeOrange.dispatchEvent(new Event("input",{bubbles:true}));$("cropApply").click()');
await check('currentRef().img.width===80&&colorTransfer.current().refs[0].count===9600&&beforeCrop!==JSON.stringify(styleMap())&&currentRef().study.shadow===1');
await js('$("cropB").click();$("cropReset").click();$("cropApply").click()');
await check('currentRef()===frameSample&&$("pairB").width===200');
console.log('PASS reference crop, white margins, comparison, migration, drag, cancel and reset');
await js('$("clearRefs").click()');
await check('!paired&&!refs.length&&$("refActions").hidden&&$("compare").textContent==="双图对比"');
console.log('PASS centered pair switch, actions below B and clear references');
// Single-image cropping is independent of the reference view of the same item.
await js('setRefs([]);loadStudy(1);change(6);$("cropA").click()');
await check('$("cropDialog").open&&$("cropTitle").textContent==="裁切当前图"');
await wait(250);
const bounds=await js('(()=>{const r=$("cropImage").getBoundingClientRect();return [r.x,r.y,r.width,r.height]})()');
for(const [type,frac] of [['mousePressed',.15],['mouseMoved',.8],['mouseReleased',.8]]){
 await call('Input.dispatchMouseEvent',{type,x:bounds[0]+bounds[2]*frac,y:bounds[1]+bounds[3]*frac,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1});
}
await check('+$("cropMargins").querySelector("input").value>0');
await js('$("cropDialog").close()');
await check('photo.w===200&&photo.h===160');
await js('$("cropA").click();$("cropAuto").click();$("cropApply").click()');
await check('!paired&&!box&&photo.w===160&&photo.h===120&&report().crop.left===17&&info.n===19200&&frameSample.img.width===200');
await js('loadStudy(0);setRefs([frameSample]);change(4)');
await check('currentRef()===frameSample&&$("pairB").width===200');
await js('swapPair()');
await check('photo.w===160&&$("pairA").width===160');
await js('setRefs([]);change(6);$("cropA").click();$("cropReset").click();$("cropApply").click()');
await check('photo.image===frameSample.img&&!report().crop&&!box');
console.log('PASS single crop, draw, cancel, switch, A/B isolation, reset');
// Saved references must survive swaps. A new reference must replace both the
// previous light direction and the colour target. Mirror-only inputs isolate the lighting pass.
await js(`(async()=>{
 const img=photos[0].img;
 const c=entry("长文件名".repeat(16)+".png",img),d=entry("另一个参考",img);
 saveRefSet([c]);saveRefSet([d,c]);change(6);
 await migration.apply("fuseAB");
})()`);
await check('!$("studyStatus").hidden&&$("groupBadge").textContent.includes("多组参考")&&$("groupBadge").textContent.includes("A+B 已合并")&&$("refName").textContent.includes("参考组 2")');
await check('$("studyStatus").scrollWidth<=$("studyStatus").clientWidth+1&&$("studyStatus").getBoundingClientRect().bottom<=$("stage").getBoundingClientRect().top');
await js('openSlides("light")');await check('$("slideKind").textContent.includes("多组合并")');await js('$("slideClose").click()');
await pressUndo();
await check('!$("groupBadge").textContent.includes("已合并")&&$("groupBadge").textContent.includes("多组参考")');
await js('migration.apply("applyGroupAll")');
await check('$("groupBadge").textContent.includes("本组合并")');
await js('$("clearRefs").click()');await check('$("studyStatus").hidden&&!refs.length&&!rigState.transferred');
await js('refSets.length=0;change(6)');
console.log('PASS upper-left B/group status, merged plan, slides, undo and clear');
const migrationChecks=await js(`(async()=>{
 recipe=null;
 const make=(name,right,cast)=>{
   const img=new ImageData(240,160);
   for(let i=0;i<240*160;i++){
     const x=i%240,v=round(34+192*(right?x:239-x)/239);
     img.data.set([v-cast,v,v+cast,255],4*i);
   }
   return entry(name,img);
 };
 const a=make('A',false,0),b=make('B',false,16),c=make('C',true,16);
 photos=[a];active=0;tools.strength=70;tools.tone=65;tools.relight=70;
 setRefs([b]);loadStudy(0);change(4);saveRefSet([b]);const index=activeRefSet;
 await migration.apply('applyGroupAll');
 const first=rigState.lights[0].angle;
 const hueOK=lightColorMeta(lampColor({hex:'#FFEFDE'})).hex==='#FFEFDE'&&lampColor({rgb:[0,0,255]})[0]===0;
 const previous=$('pairA').toDataURL();
 setRefs([c]);change(4);await migration.apply('applyGroupAll');
 const second=rigState.lights[0].angle;
 const effect=$('pairA').toDataURL();
 const changed=previous!==effect&&$('tagB').textContent.includes('C');
 const before=$('pairB').toDataURL();
 setMatch('relight',0);drawPair(true);
 const style=$('pairA').toDataURL();
 const isolated=style!==effect&&before===$('pairB').toDataURL();
 selectRefSet(index);change(4);
 pairView='迁移预览';drawPair();
 const sameStyle=style===$('pairA').toDataURL();
 referenceCrops.set(b,entry('crop',c.img,{crop:{left:0,top:0,right:0,bottom:0}}));
 migration.invalidate();await migration.apply('applyGroupAll');
 const crop=rigState.lights[0].angle;
 referenceCrops.delete(b);swapPair();
 return {first,second,changed,isolated,sameStyle,crop,hueOK,intact:refSets[index].items[0]===b};
})()`);
assert.ok(migrationChecks.first<0&&migrationChecks.second>0&&migrationChecks.crop>0,JSON.stringify(migrationChecks));
assert.ok(migrationChecks.hueOK&&migrationChecks.changed&&migrationChecks.isolated&&migrationChecks.sameStyle&&migrationChecks.intact,JSON.stringify(migrationChecks));
console.log('PASS light reversal, colour-only preview, cropped lighting, reference replacement and saved group isolation');
 const review=await js(`(async()=>{
   const source=synthetic(),ref=synthetic(),asks=[];
   for(let i=0;i<ref.data.length;i+=4)ref.data[i+2]+=30;
   const initial={basic:{},curves:{},grades:[]};
   const ask=async(prompt,image)=>{
     asks.push([prompt,image]);
     return JSON.stringify({basic:[90,0,0,0,0,0,0,0]});
   };
   const r=await reviewFit.run({source,ref,initial,ask,light:false,progress:()=>{},signal:new AbortController().signal});
   change(4);
   const panel=$('deepReview');
   panel.querySelector('[data-review=deep]').click();
   await new Promise(r=>setTimeout(r,80));
   return {rounds:r.rows,baseline:r.first.error,second:asks.length===4&&asks.every(([prompt],i)=>prompt.includes('第'+(i+1)+'轮')&&prompt.includes('目标减渲染'))&&asks[0][1]!==asks[1][1],
    untouched:!Object.keys(initial.basic).length,missing:panel.innerText.includes('本机网页')&&!deepReview.applied(false)};
 })()`);
 assert.ok(review.second&&review.untouched&&review.missing,JSON.stringify(review));
 let prev=review.baseline;
 for(const row of review.rounds){
   assert.ok(row.kept<=prev&&row.kept===Math.min(row.refined,row.previous));
   prev=row.kept;
 }
 console.log('PASS rendered feedback, bad proposal rejection and no-model fallback');
 const rigReview=await js(fs.readFileSync(path.join(__dirname,'review-light-check.js'),'utf8'));
 const {add,del,color}=rigReview;
 assert.ok(add.changes.added.length&&add.lamps.some(([angle,c])=>angle>0&&parseInt(c.slice(1,3),16)>parseInt(c.slice(3,5),16)+25),JSON.stringify(add));
 assert.equal(del.changes.removed.length,1);
 assert.equal(del.lamps.length,1);
 assert.equal(del.score[1],0);
 assert.equal(color.changes.colors[0].hex,'#FFDBFF');
 assert.equal(color.score[1],0);
 console.log('PASS mirrored floor inference, manual count, independent sources, clipped pink, blue, clothing rejection, lamp addition, removal and colour correction');
 const tintReview=await js(fs.readFileSync(path.join(__dirname,'review-color-check.js'),'utf8'));
 for(const trial of [tintReview.single,tintReview.pair]){
   const {pink,blue,white,warm,scores,local}=trial;
   assert.ok(scores[1]<scores[0]&&local.every(q=>!q.guard||q.retained),JSON.stringify(trial));
   assert.ok(local.some(q=>q.name==='微蓝高光')&&local.some(q=>q.name==='浅蓝高光'),JSON.stringify(local));
   assert.ok(Math.abs(blue[2]-blue[1]-6)<=1&&blue[2]>blue[0],JSON.stringify(blue));
   assert.ok(pink[0]-pink[1]>=70&&pink[2]-pink[1]>=65,JSON.stringify(pink));
   assert.ok(warm[0]>warm[1]&&warm[1]>warm[2]&&Math.max(...white)-Math.min(...white)<=2,JSON.stringify(trial));
   assert.ok(Math.abs(trial.strong[2]-trial.strong[1]-20)<=2,JSON.stringify(trial));
 }
 console.log('PASS local pink, subtle blue highlights, neutral whites and warm transitions on mirrored and single inputs');
 await checkSlides();
 if(errors.length)throw Error(errors[0]);
 console.log('PASS');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{clearTimeout(timeout);service?.stdin.end('stop\n');chrome.kill()});
