// SPDX-License-Identifier: GPL-3.0-only
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const read=f=>fs.readFileSync(path.join(__dirname,f),'utf8');
const ai=process.argv.includes('--ai');
const aiDir=process.argv.includes('--ai-dir');
const withAi=ai||aiDir;
const lean=process.argv.includes('--skip-models');
const outIndex=process.argv.indexOf('--out-dir');
if(outIndex!==-1&&!process.argv[outIndex+1])throw Error('Missing --out-dir value');
const output=outIndex===-1?path.join(__dirname,'..',aiDir?'artifacts/desktop':''):path.resolve(process.argv[outIndex+1]);
function verifyAssets(keys){
 const cwd=path.join(__dirname,'../artifacts/ai-assets');
 const manifest=require('./ai-assets.json');
 for(const file of keys){
   const m=manifest[file];
   if(!m)continue;
   const full=path.join(cwd,file);
   if(!fs.existsSync(full))throw Error('Missing '+file+'; run ./fetch-ai.ps1');
   if(createHash('sha256').update(fs.readFileSync(full)).digest('hex')!==m.sha256.toLowerCase())throw Error('Invalid '+file+'; run ./fetch-ai.ps1');
 }
 return {cwd,manifest};
}
function bundle(){
 const {cwd,manifest}=verifyAssets(['vision.tgz','face.task','segment.tflite','apache.txt']);
 const bytes=f=>fs.readFileSync(path.join(cwd,f));
 const files={face:'face.task',segment:'segment.tflite',vision:'package/vision_bundle.mjs'};
 for(const type of ['simd','scalar']){
   const base='package/wasm/vision_wasm_'+(type==='scalar'?'nosimd_':'')+'internal';
   files[type+'Js']=base+'.js';files[type+'Wasm']=base+'.wasm';
 }
 const entries=Object.values(files).filter(f=>f.startsWith('package/'));
 execFileSync('tar',['-xzf','vision.tgz',...entries],{cwd});
 return '<!-- MediaPipe Tasks Vision 0.10.32 · Google LLC · Apache-2.0\n'+bytes('apache.txt').toString()+
   '\n'+JSON.stringify(manifest)+' -->\n'+Object.entries(files).map(([k,file])=>
    '<script type="application/octet-stream" id="asset-'+k+'">'+bytes(file).toString('base64')+'</script>').join('\n');
}
function stageAiDir(){
 const manifest=require('./ai-assets.json');
 const models=lean?[]:Object.keys(manifest).filter(k=>manifest[k].model);
 const {cwd}=verifyAssets(['vision.tgz',...models,'ort-web.tgz','three.module.min.js','three.core.min.js','RectAreaLightTexturesLib.js','GLTFLoader.js','LeePerrySmith.glb']);
 const out=path.join(output,'ai');
 fs.mkdirSync(out,{recursive:true});
 const visionEntries=['package/vision_bundle.mjs','package/wasm/vision_wasm_internal.js','package/wasm/vision_wasm_internal.wasm','package/wasm/vision_wasm_nosimd_internal.js','package/wasm/vision_wasm_nosimd_internal.wasm'];
 execFileSync('tar',['-xzf','vision.tgz',...visionEntries],{cwd});
 for(const src of [...models,'three.module.min.js','three.core.min.js','LeePerrySmith.glb',...visionEntries]){
   fs.copyFileSync(path.join(cwd,src),path.join(out,path.basename(src)));
 }
 fs.writeFileSync(path.join(out,'RectAreaLightTexturesLib.js'),
   fs.readFileSync(path.join(cwd,'RectAreaLightTexturesLib.js'),'utf8').replace("from 'three'","from './three.module.min.js'"));
 fs.writeFileSync(path.join(out,'GLTFLoader.js'),
   fs.readFileSync(path.join(cwd,'GLTFLoader.js'),'utf8')
     .replace("from 'three'","from './three.module.min.js'")
     .replace("import { toTrianglesDrawMode } from '../utils/BufferGeometryUtils.js';","const toTrianglesDrawMode=g=>g;"));
 const ortEntries=['package/dist/ort.webgpu.min.mjs','package/dist/ort-wasm-simd-threaded.asyncify.mjs','package/dist/ort-wasm-simd-threaded.asyncify.wasm'];
 execFileSync('tar',['-xzf','ort-web.tgz','--strip-components=2','-C',out,...ortEntries],{cwd});
 console.log('Staged offline AI assets in',out);
}
const js='\n"use strict";\n/* LightScope · SPDX-License-Identifier: GPL-3.0-only\n'+read('../LICENSE')+'\n*/\n/*'+read('Lucide-LICENSE.txt')+'*/\nconst glyph='+read('icons.json')+';\n'+
 'const portrait='+(withAi?read('portrait.js'):'null')+';\n'+
 'const depthLight='+(withAi?read('depth-light.js'):'null')+';\n'+
 'const studio3d='+(withAi?read('studio3d.js'):'null')+';\n'+
 ['compute','portrait-bearing','portrait-rear','portrait-fit','portrait-group','floor-light','transfer','relight','main','analysis','crop','grid-split','meter','lens','lesson','acr','desk','slides','rig-memory','color-review','review-surface','lighting-search','photographer','review-fit','deep-review','edit-history','tools','vault','context-menu'].map(f=>read(f+'.js')).join('\n');
new Function(js);
let html=read('index.tpl').replace('/*CSS*/',()=>read('style.css')+(withAi?read('portrait.css'):'')+read('studio.css')+read('lesson.css')+read('meter.css')+read('crop.css')+read('desk.css')+read('slides.css')+read('finish.css')+read('review.css')+read('vault.css')).replace('/*JS*/',()=>js);
if(ai)html=html.replace('</body>',()=>bundle()+'</body>').replace('<title>光谱暗房','<title>光谱暗房 AI');
if(aiDir){
 stageAiDir();
 html=html.replace('<title>光谱暗房','<title>光谱暗房 AI');
}
const target=path.join(output,ai?'LightScope-AI.html':'LightScope-Web.html');
fs.mkdirSync(output,{recursive:true});
fs.writeFileSync(target,html);
console.log(target,Buffer.byteLength(html),'bytes');
