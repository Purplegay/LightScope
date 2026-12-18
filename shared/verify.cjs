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
const timeout=setTimeout(()=>{console.log('timeout');chrome.kill();process.exit(1)},55000);
(async()=>{
 const {targetId}=await call('Target.createTarget',{url:'about:blank'});
 sid=(await call('Target.attachToTarget',{targetId,flatten:true})).sessionId;
 await call('Runtime.enable');await call('Page.enable');
 await size(1360,880);
 await call('Page.navigate',{url:require('url').pathToFileURL(path.resolve(process.argv[3]||'LightScope-Web.html')).href});
 await wait(700);console.log(await js('document.title+" "+document.body.innerText.slice(0,250)'));

 const assert=require('node:assert/strict');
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
await snap('studio');
await js("$('levels').click()");
await check('page===1&&$("levels").querySelectorAll("rect").length===48');
await js("change(0)");
await js("change(1);window.testCanvases=[$('raw').toDataURL(),$('display').toDataURL()];$('motion').click()");
await check("document.documentElement.classList.contains('still') && getComputedStyle(document.querySelector('.ripples')).animationName==='none'");
await check("testCanvases[0]===$('raw').toDataURL() && testCanvases[1]===$('display').toDataURL()");
await js("$('motion').click();change(0)");
await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
await wait(120);
await check("$('motion').disabled && getComputedStyle($('slider'),'::after').animationName==='none'");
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
await js('resizeSplit(56);change(2)');await wait(520);await check('$("curve").querySelectorAll("g path").length===3');
await swipe('#frame',[.4,.3],[.73,.3]);await check('Math.abs(split-.73)<.02');
await swipe('#curve',[.5,.5],[.5,.42]);await check('points.some(([x,y])=>x>=124&&x<132&&y>138)');
await js('sheet.querySelector("[data-do=double]").click()');
await check('points[1][1]===44&&JSON.stringify(fromXmp(toXmp()).pts)===JSON.stringify(points)&&new DataView(acv()).getUint16(10)===44');
await check('(()=>{try{fromXmp(toXmp().replace("32, 44","0, 44"));return false}catch{return true}})()');
await js('change(6)');await wait(500);await swipe('#rig',[.42,.6],[.7,.6]);await check('tools.angle>0');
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
await js('split=.51;change(2);sheet.querySelector("[data-do=double]").click()');await snap('curve');await js('$("precision").click()');await snap('settings');await js('$("details").close()');
await call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:path.resolve(name)});
for(let j=0;j<4;j++)await js('$("save").click();$("downloads").children['+j+'].click()');
await wait(500);for(let f of ['LightScope.xmp','LightScope.acv','LightScope-测量.json','LightScope-效果.png'])assert(fs.statSync(name+'/'+f).size>20);
await js('useCurve([[0,0],[255,255]])');await pick('xmp',[name+'/LightScope.xmp']);await wait(350);await check('points[1][1]===44');
await pick('ref',fixtures.slice(1));await check('refs.length===3&&page===4&&styleMap().some(c=>c[0]!==0)');
await pick('files',fixtures.slice(1,3));await check('photos.length===3&&refs.length===3');
await js('change(7);sheet.querySelector("[data-do=group]").click()');await check('refs.length===3&&$("tray").querySelectorAll("canvas").length===3');
await size(390,844,true);await js('document.querySelector("#tray button.active").click()');await check('$("gallery").open&&$("thumbnails").children.length===4');await js('$("thumbnails").firstChild.click()');await check('active===0&&!$("gallery").open');await js('change(5);sheet.querySelector("[data-do=mask2]").click()');await check('mask===2&&mode==="蒙版"');
for(const [w,h] of [[320,640],[390,844],[820,1180],[844,390],[1360,880]]){
 await size(w,h,w<900);
 for(let p=0;p<8;p++){
   const diffs=await js('(()=>{change('+p+');return [document.body,aside,nav,document.querySelector(".bar"),document.querySelector("header")].map(t=>t.scrollWidth-t.clientWidth)})()');
   assert.ok(Math.max(...diffs)<=2,'overflow '+w+' page '+p+' '+diffs);
 }
}
console.log('exports and all panel sizes checked');
 if(errors.length)throw Error(errors[0]);
 console.log('PASS');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{clearTimeout(timeout);chrome.kill()});
