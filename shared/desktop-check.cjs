const fs=require('fs'),{spawn}=require('child_process'),path=require('path');
const name=process.argv[2]||'artifacts/window';
fs.mkdirSync(name,{recursive:true});
const executable=process.env.CHROME_PATH||[process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA]
 .filter(Boolean).map(base=>path.join(base,'Google/Chrome/Application/chrome.exe')).find(f=>fs.existsSync(f));
if(!executable)throw Error('Set CHROME_PATH to a Chrome executable.');
const chrome=spawn(executable,['--headless=new','--no-first-run','--disable-extensions','--disable-background-networking','--disable-sync','--disable-gpu','--remote-debugging-pipe','--user-data-dir='+path.resolve(name,'profile'),'--app='+require('url').pathToFileURL(path.resolve(process.argv[3]||'artifacts/desktop/LightScope-Web.html')).href],{windowsHide:true,stdio:['ignore','ignore','pipe','pipe','pipe']});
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
const timeout=setTimeout(()=>{console.log('timeout');chrome.kill();process.exit(1)},14000);
(async()=>{

 await wait(2000);
 const all=(await call('Target.getTargets')).targetInfos;
 console.log(all.filter(t=>t.type==='page').map(t=>[t.url,t.title]));
 const target=all.find(t=>t.url.endsWith("LightScope-Web.html"));
 if(!target)throw Error('No app');
 sid=(await call('Target.attachToTarget',{targetId:target.targetId,flatten:true})).sessionId;
 require('node:assert/strict').equal(await js('page===6 && !!$("rig")'),true);
 await js('change(0)');
 const value=await js('document.querySelector("#reading .gold").textContent');console.log(value);require('node:assert/strict').equal(value,'-3.57 EV');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{clearTimeout(timeout);chrome.kill()});
