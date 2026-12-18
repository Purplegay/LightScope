// SPDX-License-Identifier: GPL-3.0-only
// One history for explicit edits in the current A/B study. Images, measured
// surfaces and review results are immutable and shared, never cloned per drag.
const editHistory=(()=>{
 const stack=[];
 let owner,gesture;
 const style=()=>({strength:tools.strength,tone:tools.tone,relight:tools.relight});
 function context(){
   const key=[photo,String(box),refs,currentRef(),recipe];
   if(!owner||key.some((v,i)=>owner[i]!==v)){
     stack.length=0;owner=key;gesture=null;
   }
 }
 function rigSnapshot(){
   const {lights,selected,targetCount,sceneMode,source,summary,guide,fit,ambient,probe,transferred,
     backdrop,comparison,floorEnabled,floorProfile,floorSurface,photoFrame,autoLights}=rigState;
   return {lights:structuredClone(lights),selected,targetCount,sceneMode,source,summary,guide,fit,ambient,
     probe,transferred,backdrop,comparison,floorEnabled,floorProfile,floorSurface,photoFrame,autoLights};
 }
 function snapshot(kind){
   const s={kind,paired,pairView,mode,split};
   if(kind==='rig'||kind==='group'){
     s.rig=rigSnapshot();s.muted=rigState.lights.map(l=>mutedPreview.has(l));
     s.link=migration.capture();s.lightReview=deepReview.capture(true);
   }
   if(kind==='desk'){
     s.desk=acrDesk.capture();s.colorReview=deepReview.capture(false);
   }
   if(kind==='style'||kind==='group')s.style=style();
   if(kind==='curve')s.curve={points:structuredClone(points),selected,refine:tools.refine};
   return s;
 }
 function beginGesture(kind){
   if(!gesture)return true;
   if(gesture.kind===kind)return false;
   gesture.kind=kind;return true;
 }
 function record(kind,drag=false){
   context();
   if(drag&&!beginGesture(kind))return;
   stack.push(snapshot(kind));
   if(stack.length>40)stack.shift();
 }
 function undo(){
   context();gesture=null;
   const s=stack.pop();
   if(!s){toast('当前照片没有可撤回的调整');return}
   cancelAnimationFrame(renderId);
   const transferOpen=$('migrationSettings')?.open;
   const curveOpen=$('manualCurve')?.open;
   if(s.rig){
     Object.assign(rigState,s.rig);
     s.muted.forEach((v,i)=>{if(v)mutedPreview.add(rigState.lights[i])});
     migration.restore(s.link);
     deepReview.restoreEdit(true,s.lightReview);
     syncToolsFromRig();studio3d?.applySceneMode();
   }
   if(s.desk){
     deepReview.restoreEdit(false,s.colorReview);
     acrDesk.restoreReview(s.desk);
   }
   if(s.style)Object.assign(tools,s.style);
   if(s.curve){
     ({points,selected}=s.curve);tools.refine=s.curve.refine;remember();
   }
   const dest=s.curve?2:s.style||s.desk?4:6;
   if(dest!==page&&!(s.kind==='rig'&&rigState.detached))change(dest);
   if(dest===page)({paired,pairView,mode,split}=s);
   refresh();
   if(transferOpen&&$('migrationSettings'))$('migrationSettings').open=true;
   if(curveOpen&&$('manualCurve'))$('manualCurve').open=true;
   if(s.rig&&rigState.detached)renderRigModal();
   toast('已撤回'+({rig:'布灯',desk:'调色',style:'迁移调整',group:'布光与色彩迁移',curve:'曲线调整'})[s.kind]);
 }
 function resetStyle(original){
   record(original||!migration.hasInitial()?'style':'group');
   if(original)Object.assign(tools,{strength:0,tone:0,relight:0});
   else migration.resetStyle();
   if(paired){pairView=original?'原图':pairSplitActive()?'对比':'迁移预览';mode='原片'}
   else mode=original?'原片':'效果';
   refresh();$('migrationSettings').open=true;
   if(rigState.detached)renderRigModal();
   toast(original?'已恢复 A 原片':'已还原初始迁移效果');
 }
 // Capture before the panel handlers mutate their models. Pointer and key
 // repeats belong to one edit even when a slider refreshes the whole panel.
 document.addEventListener('pointerdown',e=>{gesture={id:e.pointerId}},true);
 for(const name of ['pointerup','pointercancel'])document.addEventListener(name,e=>{
   if(gesture?.id===e.pointerId)gesture=null;
 },true);
 window.addEventListener('blur',()=>{gesture=null});
 document.addEventListener('keyup',e=>{if(gesture?.key===e.key)gesture=null},true);
 function shortcut(e){
   return (e.ctrlKey||e.metaKey)&&!e.altKey&&!e.shiftKey&&!e.isComposing&&e.key.toLowerCase()==='z'&&
     !e.target.isContentEditable&&!e.target.closest?.('textarea,select,input:not([type=range]):not([type=color])');
 }
 document.addEventListener('keydown',e=>{
   if(e.target.type==='range'&&!e.repeat&&/^(Arrow|Home|End|Page)/.test(e.key))gesture={key:e.key};
   if(!shortcut(e)||e.defaultPrevented||frozen||document.querySelector('dialog[open]'))return;
   if(![2,4,6].includes(page)&&!rigState.detached)return;
   e.preventDefault();if(!e.repeat)undo();
 },true);
 document.addEventListener('input',e=>{
   const el=e.target,k=el.dataset.key;
   if(el.closest('dialog'))return;
   if(el.closest('#deskControls'))record('desk',true);
   else if(k==='refine')record('curve',true);
   else if(['strength','tone','relight'].includes(k))record('style',true);
   else if(el.dataset.rf||['rigColor','rfColor'].includes(el.id)||page===6&&k)record('rig',true);
 },true);
 document.addEventListener('click',e=>{
   const btn=e.target.closest('button');if(!btn||btn.disabled||btn.closest('dialog'))return;
   const k=btn.dataset.do||'';
   if(/^rig(WallReset|Backdrop|Add|Del|Count|Minus|Plus|Mod|Color|Role|Quarter|TurnReset|Floor|Mute|SceneToggle)/.test(k))record('rig');
   if(btn.matches('#deskAll,#deskReset,#pointReset,#deskControls [data-enable]'))record('desk');
   if(btn.dataset.review==='apply'||btn.dataset.review==='quick'&&deepReview.applied(page===6))
     record(page===6?'rig':'desk');
 },true);
 return {context,record,undo,resetStyle,shortcut,style,rigSnapshot,beginGesture};
})();
