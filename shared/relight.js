// SPDX-License-Identifier: GPL-3.0-only
// Preserve edited lamp colours, including zero-valued channels.
function lampColor(lamp){
 if(lamp.linRgb)return lamp.linRgb;
 const rgb=/^#[0-9a-f]{6}$/i.test(lamp.hex||'')?lamp.hex.slice(1).match(/../g).map(x=>parseInt(x,16)):lamp.rgb;
 return [0,1,2].map(i=>lin[rgb?.[i]??255]);
}
const migration=(()=>{
 let generation=0,pending=null,applied=null,field=null,source=null,initial=null;
 let label='画面估计',autoTarget=null,onlyB=false,origin='';
 function invalidate(){
   initial={style:editHistory.style()};
   generation++;onlyB=false;origin='';pending=applied=field=autoTarget=source=null;label='画面估计';
   if(typeof rigState!=='undefined'&&rigState.transferred){
     rigState.transferred=false;rigPhoto=null;
     if(photo&&currentStudy()?.img===photo.image)resetRigForStudy();
   }
 }
 function studySource(){
   const k=String(box),grid=depthLight?.grid(photo,box);
   if(source?.owner!==photo||source.key!==k||source.grid!==grid){
     const rig=depthLight?.cached(photo,box)||estimateSceneLighting(photo,box);
     source={owner:photo,key:k,grid,planar:rig?.planar,lights:rig?.lights||[]};
   }
   return source;
 }
 function getPlan(kind){
   if(kind==='applyRefBLight'){
     const r=itemLighting(refSource());
     return r&&{...r,count:1,source:'单张参考图 B · '+currentRef().name};
   }
   return integrateGroupLighting(kind==='fuseAB'?[...new Set([photos[active],...refs])]:refs);
 }
 function showStatus(text){
   label=text;
   const el=$('migrationStatus');if(el)el.textContent=text;
 }
 function prepareViews(){
   const depth=depthLight?.available();
   if(!refs.length||(!depth&&!$('asset-vision')))return null;
   if(pending)return pending;
   const token=generation,owner=photo,region=box?.slice(),views=[...new Set(refs.map(referenceView))];
   pending=(async()=>{
     let used=0,segmented=0;
     for(const [i,item] of [null,...views].entries()){
       if(token!==generation)return null;
       showStatus('分析光向和人像 · '+(i+1)+' / '+(views.length+1));
       const p=item?prepare(item.img):owner;
       try{
         if(!item&&portrait&&!portrait.ready())await portrait.start();
         if(await portrait?.segmentImage(p.image))segmented++;
       }catch{}
       if(token!==generation)return null;
       try{
         if(!depth)continue;
         const result=await depthLight.analyze(p,item?null:region,0,false);
         if(result?.lights?.length&&!result.planar)used++;
       }catch(e){console.warn('深度分析已回退到画面估计',e)}
     }
     if(token!==generation)return null;
     const total=views.length+1;
     const summary='深度 '+used+'/'+total+' · 分割 '+segmented+'/'+total+
       (used<total?' · 深度不足时按画面估计':'');
     autoTarget=field=null;showStatus(summary);
     if(page===4){
       if(pairMigration())drawPair(true);
       else if(!paired&&['效果','对比'].includes(mode))paint();
       const detail=$('transferEvidence');if(detail?.open)detail.lastChild.innerHTML=colorTransfer.evidence();
     }
     return summary;
   })();
   return pending;
 }
 async function apply(kind){
   if(!refs.length)return toast('请先导入参考照片');
   const token=generation,ref=currentRef(),request=++sequence;
   const job=prepareViews();
   if(job)toast('正在逐张分析布光与色彩…');
   const status=job?await job:'画面估计';
   if(token!==generation||request!==sequence||ref!==currentRef())return;
   const plan=getPlan(kind);
   if(!plan?.lights?.length)return toast('有效像素不足，无法反推灯位');
   editHistory.record(kind==='applyGroupAll'?'group':'rig');
   applyShRig({...plan,transferred:true});
   onlyB=kind==='applyRefBLight';
   origin=onlyB?'已套用 B 灯位':kind==='fuseAB'?'A+B 已合并 · '+plan.count+' 张':
     plan.count>1?'本组合并 · '+plan.count+' 张':'已套用参考风格';
   applied=rigState.lights;field=null;
   if(kind==='applyGroupAll'){
     tools.relight||=70;
     initial={style:editHistory.style(),rig:editHistory.rigSnapshot()};
     if(!pairSplitActive())pairView='迁移预览';
     change(4);
   }else{initial={style:editHistory.style()};change(6)}
   showStatus(status);
   toast('已套用 '+plan.count+' 张图的灯位 · '+status);
 }
 let sequence=0;

 function lamps(list,matte=false){
   return list.map((l,i)=>{
     const a=l.angle*Math.PI/180,h=l.height*Math.PI/180,rgb=lampColor(l);
     const avg=Math.max(.01,.2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2]);
     return {x:Math.sin(a)*Math.cos(h),y:Math.sin(h),z:Math.cos(a)*Math.cos(h),
       kind:lightTarget(l),wrap:clamp((l.spread||55)/150,.08,.65),
       power:2**clamp(l.ev??(i?-1:0),-4,2),rgb:rgb.map(v=>matte?clamp(v/avg,.02,3):clamp(1+.35*(v/avg-1),.65,1.55))};
   });
 }
 function radiance(list,x,y,nx,ny,nz,fg){
   const c=[.38,.38,.38];
   for(const l of list){
     const dot=nx*l.x+ny*l.y+nz*l.z;
     const diffuse=Math.max(0,(dot+l.wrap)/(1+l.wrap));
     const pool=clamp(.52+.52*x*l.x+.38*y*l.y);
     const edge=fg*(1-nz);
     const power=l.power*(l.kind==='背景'?pool*(1-fg):
       l.kind==='背光'?edge*clamp(.45+y)*(.6+diffuse):
       l.kind==='轮廓'?edge*clamp(2*nx*l.x)*(.6+diffuse):
       (.78*diffuse+.22*pool)*(.30+.70*fg));
     for(let i=0;i<3;i++)c[i]+=power*l.rgb[i];
   }
   return c;
 }
 // Estimate the ratio of new and existing illumination, preserving albedo/detail.
 function buildField(src,target,mask,probe){
   const {grid}=src,{w,h}=photo;
   const scale=Math.min(1,320/Math.max(w,h)),W=probe?.w||Math.max(2,round(w*scale)),H=probe?.h||Math.max(2,round(h*scale));
   const [l0,t0,r0,b0]=probe?.rect||[0,0,w,h];
   const d=new Float32Array(W*H*3),before=lamps(src.lights),after=lamps(target);
   for(let j=0;j<H;j++)for(let i=0;i<W;i++){
     const x=2*i/Math.max(1,W-1)-1,y=1-2*j/Math.max(1,H-1),u=l0+(x+1)*.5*(r0-l0),v=t0+(1-y)*.5*(b0-t0);
     let nx=x*.84,ny=y*.70,fg=.72;
     if(grid&&!src.planar){
       const {dw,dh,rect:[l,t,r,b],sm,fgCut}=grid;
       if(u>=l&&u<r&&v>=t&&v<b){
         const k=clamp(round((v-t)*dh/(b-t)),3,dh-4)*dw+clamp(round((u-l)*dw/(r-l)),3,dw-4);
         nx=.30*nx+.7*clamp((sm[k-2]-sm[k+2])*dw*.035,-1.7,1.7);
         ny=.30*ny+.7*clamp((sm[k+2*dw]-sm[k-2*dw])*dw*.035,-1.7,1.7);
         fg=clamp(.5+(sm[k]-fgCut)*5);
       }
     }
     if(mask?.background){
       const [l,t,r,b]=mask.rect;
       if(u>=l&&u<r&&v>=t&&v<b)fg=1-mask.background[Math.floor((v-t)*mask.h/(b-t))*mask.w+Math.floor((u-l)*mask.w/(r-l))]/255;
     }
     const nz=1/Math.hypot(1,nx,ny);
     if(probe){probe.coords.set([x,y,nx*nz,ny*nz,nz,fg],6*(j*W+i));continue}
     const a=radiance(before,x,y,nx*nz,ny*nz,nz,fg),b=radiance(after,x,y,nx*nz,ny*nz,nz,fg);
     for(let c=0;c<3;c++)d[(j*W+i)*3+c]=clamp(Math.log2(b[c]/a[c]),-1.5,1.5);
   }
   return {W,H,d};
 }

 function render(){
   prepareViews();
   const model=colorTransfer.current();
   const img=colorTransfer.render(photo,model,tools.strength,tools.tone);
   const border=!box&&!currentStudy()?.crop?printFrame(photo.image):null;
   const finish=()=>colorTransfer.restorePaper(photo.image,img,border);
   const amount=tools.relight*tools.tone/10000;
   if(!amount||!refs.length)return finish();
   const target=applied===rigState.lights?applied:(autoTarget??=getPlan('applyGroupAll')?.lights);
   if(!target?.length)return finish();
   const src=studySource(),key=JSON.stringify(target);
   if(field?.src!==src||field.key!==key||field.mask!==model.src.mask)
     field={src,key,mask:model.src.mask,...buildField(src,target,model.src.mask)};
   const {W,H,d}=field,{width:w,height:h,data}=img;
   const gain=Float32Array.from({length:769},(_,i)=>2**((i-384)/256*amount));
   for(let y=0;y<h;y++){
     const v=y*(H-1)/Math.max(1,h-1),j=Math.min(H-2,Math.floor(v)),fy=v-j;
     for(let x=0;x<w;x++){
       const u=x*(W-1)/Math.max(1,w-1),i=Math.min(W-2,Math.floor(u)),fx=u-i;
       const idx=y*w+x,protect=clamp((255-photo.k[idx])/36)*clamp(photo.k[idx]/20);
       for(let c=0;c<3;c++){
         const k=3*(j*W+i)+c,q=k+3*W,off=4*idx+c;
         const ev=(d[k]*(1-fx)+d[k+3]*fx)*(1-fy)+(d[q]*(1-fx)+d[q+3]*fx)*fy;
         // Toned highlights can already have a nearly full blue channel.
         // Roll off positive gain as it approaches the available headroom.
         const v=lin[data[off]],g=gain[384+round(256*protect*ev)];
         const val=model.palette&&g>1?v*g/(1+v*(g-1)):v*g;
         data[off]=enc(val);
       }
     }
   }
   return finish();
 }
 function pickReference(){
   if(onlyB)invalidate();
   else sequence++;
 }
 // Render a matte proxy using the same per-pixel normals, masks and light
 // transport as the migration preview. No target RGB is copied into it.
 function simulator(img,rect){
   const {width:w,height:h}=img,src=studySource(),mask=colorTransfer.profile(photo.image,box).mask;
   const coords=new Float32Array(w*h*6);
   buildField(src,[],mask,{w,h,rect,coords});
   return lights=>{
     const out=new ImageData(w,h),set=lamps(lights,true);
     for(let i=0;i<w*h;i++){
       const k=i*6;
       const rgb=radiance(set,coords[k],coords[k+1],coords[k+2],coords[k+3],coords[k+4],coords[k+5]);
       for(let c=0;c<3;c++)out.data[i*4+c]=enc(rgb[c]*.29);
       out.data[i*4+3]=255;
     }
     return out;
   };
 }
 function capture(){return {linked:applied===rigState.lights,onlyB,initial,origin}}
 function restore(saved){
   sequence++;field=null;onlyB=saved.onlyB;initial=saved.initial;origin=saved.origin;
   applied=saved.linked?rigState.lights:null;
 }
 function hasInitial(){return !!initial?.rig&&applied===rigState.lights}
 function resetStyle(){
   Object.assign(tools,initial?.style||{strength:70,tone:65,relight:70});
   if(!hasInitial())return;
   Object.assign(rigState,initial.rig,{lights:structuredClone(initial.rig.lights)});
   applied=rigState.lights;field=null;
   syncToolsFromRig();studio3d?.applySceneMode();
 }
 return {render,apply,invalidate,pickReference,simulator,status:()=>label,origin:()=>applied===rigState.lights?origin:'',capture,restore,resetStyle,hasInitial};
})();
