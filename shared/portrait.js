(()=>{
 // All resources are embedded locally. Model loading begins only on demand.
 let engine;
 function bytes(id){
   const data=$('asset-'+id).textContent;
   if(Uint8Array.fromBase64)return Uint8Array.fromBase64(data);
   const out=new Uint8Array(Math.floor(data.length*3/4)- (data.endsWith('==')?2:data.endsWith('=')?1:0));
   for(let p=0;p<data.length;p+=65536){
     const str=atob(data.slice(p,p+65536));
     for(let i=0;i<str.length;i++)out[p*3/4+i]=str.charCodeAt(i);
   }
   return out;
 }
 async function init(){
   const urls=[];
   const hasInline=!!$('asset-vision');
   const httpBase=(location.protocol==='http:'||location.protocol==='https:')?location.pathname.replace(/\/$/,'')+'/ai/':null;
   const url=(key,type='text/javascript')=>{
     const uri=URL.createObjectURL(new Blob([bytes(key)],{type}));urls.push(uri);return uri;
   };
   let face;
   try{
     const vision=await import(hasInline?url('vision'):httpBase+'vision_bundle.mjs');
     const type=await vision.FilesetResolver.isSimdSupported()?'simd':'scalar';
     const wasm=hasInline
       ?{wasmLoaderPath:url(type+'Js'),wasmBinaryPath:url(type+'Wasm','application/wasm')}
       :{wasmLoaderPath:httpBase+'vision_wasm_'+(type==='scalar'?'nosimd_':'')+'internal.js',wasmBinaryPath:httpBase+'vision_wasm_'+(type==='scalar'?'nosimd_':'')+'internal.wasm'};
     const options=id=>hasInline
       ?{baseOptions:{modelAssetBuffer:bytes(id),delegate:'CPU'},runningMode:'IMAGE'}
       :{baseOptions:{modelAssetPath:httpBase+(id==='face'?'face.task':'segment.tflite'),delegate:'CPU'},runningMode:'IMAGE'};
     face=await vision.FaceLandmarker.createFromOptions(wasm,{...options('face'),numFaces:4,minFaceDetectionConfidence:.45,minFacePresenceConfidence:.5});
     const segment=await vision.ImageSegmenter.createFromOptions(wasm,{...options('segment'),outputCategoryMask:true,outputConfidenceMasks:true});
     const contours=['FACE_OVAL','LEFT_EYE','RIGHT_EYE','LEFT_EYEBROW','RIGHT_EYEBROW','LIPS']
       .map(k=>[...new Set(vision.FaceLandmarker['FACE_LANDMARKS_'+k].flatMap(edge=>[edge.start,edge.end]))]);
     const exclude=new Set(contours.slice(1).flat());
     const adj=Array.from({length:478},()=>new Set());
     for(const {start,end} of (vision.FaceLandmarker.FACE_LANDMARKS_TESSELATION||[])){
       if(start<478&&end<478){adj[start].add(end);adj[end].add(start)}
     }
     const triangles=[];
     for(let u=0;u<478;u++)for(const v of adj[u]){
       if(v<=u)continue;
       for(const w of adj[v])if(w>v&&adj[u].has(w))triangles.push([u,v,w]);
     }
     return {face,segment,type,contours,triangles,exclude};
   }catch(e){face?.close();throw e}
   finally{urls.forEach(u=>URL.revokeObjectURL(u))}
 }

 const swatches=[['紫色','#B18DFF'],['红色','#FF394D'],['黄色','#FFDB38'],['绿色','#38F380'],['青色','#28DFFF'],['白色','#FFFFFF']];
 const colorKey='lightScope.portraitTint';
 let tint=swatches[0][1],opacity=85;
 try{
   const saved=localStorage.getItem(colorKey);
   if(/^#[0-9a-f]{6}$/i.test(saved))tint=saved.toUpperCase();
 }catch{}
 const overlayRGB=()=>tint.slice(1).match(/../g).map(v=>parseInt(v,16));
 function tintPanel(){
   return '<section id="portraitTint"><div class="row"><h3>叠加颜色</h3><label><input id="portraitColor" type="color" aria-label="自定义人像蒙版颜色" value="'+tint+'"><b>'+tint+'</b></label></div>'+
     '<div class="portraitSwatches">'+swatches.map(([name,c])=>'<button type="button" title="'+name+'" aria-label="'+name+'" aria-pressed="'+(c===tint)+'" data-tint="'+c+'" style="--tint:'+c+'"></button>').join('')+'</div>'+
     '<label>不透明度 <output>'+opacity+'%</output><input type="range" min="0" max="100" aria-label="人像蒙版不透明度" style="--v:'+opacity+'%" value="'+opacity+'"></label></section>';
 }
 function bindTint(){
   const panel=$('portraitTint');if(!panel)return;
   const picker=$('portraitColor'),slider=panel.querySelector('input[type=range]');
   const preview=()=>{if(mode!=='叠加'){mode='叠加';updateMode()}lazyPaint()};
   const select=c=>{
     tint=c.toUpperCase();picker.value=tint;picker.nextElementSibling.textContent=tint;
     panel.querySelectorAll('[data-tint]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tint===tint)));
     try{localStorage.setItem(colorKey,tint)}catch{}
     preview();
   };
   picker.oninput=()=>select(picker.value);
   panel.querySelectorAll('[data-tint]').forEach(b=>b.onclick=()=>select(b.dataset.tint));
   slider.oninput=()=>{opacity=+slider.value;panel.querySelector('output').textContent=opacity+'%';slider.style.setProperty('--v',opacity+'%');preview()};
 }
 const labels=['背景','头发','身体皮肤','面部皮肤','衣服','其他','人物','肤色过渡','暖暗肤色','冷色过渡','净肤'];
 let current=null,marker=-1;
 const key=()=>box?.join(',')||'full';
 function state(){
   if(!current||current.owner!==photo||current.key!==key())return null;
   return current;
 }
 function ready(){return !!state()?.result}
 function modes(){return ready()?['原片','定位','叠加','蒙版']:['原片','定位']}
 function crop(rect,maxSide){
   const [l,t,r,b]=rect,c=document.createElement('canvas'),s=Math.min(1,maxSide/Math.max(r-l,b-t));
   c.width=Math.max(1,round((r-l)*s));c.height=Math.max(1,round((b-t)*s));
   c.getContext('2d').drawImage($('raw'),l,t,r-l,b-t,0,0,c.width,c.height);
   return c;
 }
 function measureMask(res){
   const [l,t,r,b]=res.rect,w=res.w,h=res.h;
   const regions=Array.from({length:6},()=>({n:0,rgb:[0,0,0],sum:0}));
   for(let j=0;j<h;j++)for(let i=0;i<w;i++){
     const x=l+Math.floor((i+.5)*(r-l)/w),y=t+Math.floor((j+.5)*(b-t)/h);
     const region=regions[res.classes[j*w+i]],k=y*photo.w+x;
     region.n++;region.sum+=photo.y[k];
     for(let f=0;f<3;f++)region.rgb[f]+=photo.d[4*k+f];
   }
   return regions.map(({n,rgb,sum},i)=>({name:labels[i],fraction:n/(w*h),rgb:rgb.map(v=>round(v/(n||1))),ev:n?ev(sum/n):null}));
 }
 // A hull keeps unordered landmark connections from crossing inside the feature.
 function hull(points){
   const sorted=points.slice().sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
   function half(list){
     const h=[];
     for(const p of list){
       while(h.length>1){
         const a=h.at(-2),b=h.at(-1);
         if((b[0]-a[0])*(p[1]-a[1])>(b[1]-a[1])*(p[0]-a[0]))break;
         h.pop();
       }
       h.push(p);
     }
     return h.slice(0,-1);
   }
   return [...half(sorted),...half(sorted.reverse())];
 }
 function isolateSkin(ctx,a){
   const p=a.result.faces[a.face],edge=Math.max(1,Math.hypot(p[468][0]-p[473][0],p[468][1]-p[473][1])*.025);
   ctx.save();ctx.lineJoin='round';ctx.lineWidth=edge*2;
   for(const [i,indices] of a.result.contours.entries()){
     const poly=hull(indices.map(j=>p[j]));
     ctx.globalCompositeOperation=i?'destination-out':'destination-in';
     ctx.beginPath();
     for(const [x,y] of poly)ctx.lineTo(x,y);
     ctx.closePath();ctx.fill();
     if(i)ctx.stroke();
   }
   ctx.restore();
 }
 function refreshMask(){
   const a=state(),res=a.result,index=a.mask;
   const {w,h,rect:[l,t,r,b],masks}=res;
   const small=document.createElement('canvas');small.width=w;small.height=h;
   const ctx=small.getContext('2d'),data=ctx.createImageData(w,h);
   for(let i=0;i<w*h;i++){
     const score=index===6?255-masks[0][i]:masks[index>=7?3:index][i];
     data.data[i*4+3]=score;
   }
   ctx.putImageData(data,0,0);
   const out=document.createElement('canvas');out.width=photo.w;out.height=photo.h;
   const o=out.getContext('2d');o.drawImage(small,l,t,r-l,b-t);
   if(index===10)isolateSkin(o,a);
   const rgba=o.getImageData(0,0,photo.w,photo.h).data,weights=new Uint8ClampedArray(photo.k.length);
   const center=clamp(enc(.18*2**(res.regions[3].ev??0)),24,220);
   for(let i=0;i<weights.length;i++){
     let v=rgba[4*i+3];
     if(index>=7&&index<=9&&v){
       const k=photo.k[i],red=photo.d[4*i],blue=photo.d[4*i+2];
       const mid=clamp(1-Math.abs(k-center)/68);
       if(index===7)v*=mid;
       if(index===8)v*=clamp((center+8-k)/48)*clamp((red-blue-4)/38);
       if(index===9)v*=mid*clamp((blue-red+2)/26);
     }
     weights[i]=v;
   }
   out.width=small.width=1;
   a.weights=weights;
 }
 function alpha(i){return current.weights[i]/255}
 function estimateFaceSH(a){
   const res=a?.result,f3d=res?.faces3d?.[a.face],f2d=res?.faces?.[a.face];
   if(!f3d||!f2d||!res.triangles?.length)return null;
   const [l,t,r,b]=res.rect,rw=r-l,rh=b-t;
   // 转换到物理相机坐标：+X 向右，+Y 向上，+Z 指向相机（鼻尖 Z 最大）
   let zSign=-1;
   const earZ=(f3d[234][2]+f3d[454][2])/2;
   if((-f3d[1][2])<(-earZ))zSign=1;
   const P=f3d.map(([x,y,z])=>[x*rw,-y*rh,zSign*z*rw]);
   const nx=new Float64Array(478),ny=new Float64Array(478),nz=new Float64Array(478);
   const cx=P.reduce((s,p)=>s+p[0],0)/P.length,cy=P.reduce((s,p)=>s+p[1],0)/P.length,cz=P.reduce((s,p)=>s+p[2],0)/P.length-rw*.18;
   for(const [u,v,w] of res.triangles){
     const pu=P[u],pv=P[v],pw=P[w];
     const ax=pv[0]-pu[0],ay=pv[1]-pu[1],az=pv[2]-pu[2];
     const bx=pw[0]-pu[0],by=pw[1]-pu[1],bz=pw[2]-pu[2];
     let fx=ay*bz-az*by,fy=az*bx-ax*bz,fz=ax*by-ay*bx;
     const mx=(pu[0]+pv[0]+pw[0])/3-cx,my=(pu[1]+pv[1]+pw[1])/3-cy,mz=(pu[2]+pv[2]+pw[2])/3-cz;
     if(fx*mx+fy*my+fz*mz<0){fx=-fx;fy=-fy;fz=-fz}
     nx[u]+=fx;ny[u]+=fy;nz[u]+=fz;
     nx[v]+=fx;ny[v]+=fy;nz[v]+=fz;
     nx[w]+=fx;ny[w]+=fy;nz[w]+=fz;
   }
   const skinMask=res.masks?.[3],hairMask=res.masks?.[1],mw=res.w,mh=res.h;
   const sampleRgb=(px,py,rad=1)=>{
     let sr=0,sg=0,sb=0,n=0,peak=0;
     for(let dy=-rad;dy<=rad;dy++)for(let dx=-rad;dx<=rad;dx++){
       const x=px+dx,y=py+dy;
       if(x<l||x>=r||y<t||y>=b)continue;
       const j=(y*photo.w+x)*4,dr=photo.d[j],dg=photo.d[j+1],db=photo.d[j+2];
       peak=Math.max(peak,dr,dg,db);
       sr+=lin[dr];sg+=lin[dg];sb+=lin[db];n++;
     }
     return n?{rgb:[sr/n,sg/n,sb/n],peak}:null;
   };
   const samples=[];
   let faceMean=[0,0,0],faceN=0;
   for(let i=0;i<468;i++){
     if(res.exclude?.has(i))continue;
     const len=Math.hypot(nx[i],ny[i],nz[i]);
     if(len<1e-6)continue;
     const [px,py]=f2d[i];
     const s=sampleRgb(px,py,1);
     if(!s||s.peak<=4)continue;
     let skinW=1;
     if(skinMask){
       const mx=clamp(Math.floor((px-l)*mw/rw),0,mw-1),my=clamp(Math.floor((py-t)*mh/rh),0,mh-1);
       skinW=skinMask[my*mw+mx]/255;
       if(skinW<.22)continue;
     }
     const N=[nx[i]/len,ny[i]/len,nz[i]/len];
     // 保留受光高光面（高光是最强主光方向线索），仅对贴顶过曝像素略降权
     const specPenalty=s.peak>=254?.72:1;
     samples.push({n:N,rgb:s.rgb,w:skinW*specPenalty});
     for(let c=0;c<3;c++)faceMean[c]+=s.rgb[c];
     faceN++;
   }
   // 采用温和肤色反除系数，避免白皙/冷白肤色在白灯下被强行除成青蓝 RGB 光
   const sh=solveRgbSH(samples,[1.0,.88,.80]);
   if(!sh)return null;
   if(faceN)faceMean=faceMean.map(v=>v/faceN);
   // 轮廓光（Rim Light）检测：沿 FACE_OVAL 左右外沿采样，识别背侧高亮或高饱和 RGB 轮廓光
   const rimHints=[];
   const oval=res.contours?.[0]||[];
   if(oval.length&&faceN){
     const fcx=f2d[1][0],fcy=f2d[1][1],span=Math.max(16,Math.hypot(f2d[468][0]-f2d[473][0],f2d[468][1]-f2d[473][1]));
     const stepPx=clamp(round(span*.09),3,10);
     for(const side of [-1,1]){
       let bestRim=null;
       for(const idx of oval){
         const [ox,oy]=f2d[idx];
         if(Math.sign(ox-fcx)!==side||Math.abs(ox-fcx)<span*.32)continue;
         const vx=ox-fcx,vy=oy-fcy,vl=Math.hypot(vx,vy)||1;
         const rx=round(ox+vx/vl*stepPx),ry=round(oy+vy/vl*stepPx);
         if(rx<l||rx>=r||ry<t||ry>=b)continue;
         if(skinMask&&hairMask){
           const mx=clamp(Math.floor((rx-l)*mw/rw),0,mw-1),my=clamp(Math.floor((ry-t)*mh/rh),0,mh-1);
           const fg=Math.max(skinMask[my*mw+mx],hairMask[my*mw+mx])/255;
           if(fg<.20)continue;
         }
         const s=sampleRgb(rx,ry,1);if(!s)continue;
         const rimLin=[s.rgb[0],s.rgb[1]/.88,s.rgb[2]/.80];
         const e=Math.hypot(...rimLin),faceE=Math.hypot(faceMean[0],faceMean[1]/.88,faceMean[2]/.80);
         const meta=lightColorMeta(rimLin);
         const cDiff=colorAngleDeg(rimLin,[faceMean[0],faceMean[1]/.88,faceMean[2]/.80]);
         const score=(e>faceE*1.12?e/faceE:0)+(meta.isRgb&&cDiff>24&&e>faceE*.45?1.15*(e/faceE)*meta.sat:0);
         if(score>1.05&&(!bestRim||score>bestRim.score)){
           const elev=clamp(round((fcy-oy)/(span*1.2)*45),0,55);
           bestRim={score,angle:side*130,height:elev,linRgb:rimLin,energy:e};
         }
       }
       if(bestRim)rimHints.push(bestRim);
     }
   }
   const dec=decomposeLights(sh.coeffs,rimHints);
   return {...dec,diffuse:portraitBearing.solve(samples),fit:sh.fit,count:sh.count,probe:renderLightProbeDataUrl(sh.coeffs,72),source:'3D 面部 RGB 球谐'};
 }
 function measurePerson(a,id){
   const pts=a.result.faces[id],points=[...[pts[468],pts[473]].sort((x,y)=>x[0]-y[0]),pts[1]];
   const shLight=estimateFaceSH({...a,face:id});
   return {id,points,shLight,reading:readFace(points,shLight,false),pose:portraitGroup.pose(points,a.result.rect),
     report:{points,manual:false,faces:a.result.faces.length,retried:a.result.retryIds.includes(id)}};
 }
 function people(){
   const a=state();
   if(!a?.people)return null;
   const w=portraitGroup.weights(a.group);
   return a.people.map((p,i)=>({...p,weight:w[i]}));
 }
 function syncSkin(a){
   colorTransfer.setPeople(photo.image,a.people,a.result,a.group.skin);
 }
 function pickFace(n){
   const a=state();a.face=n;marker=-1;
   if(a.people){
     const p=a.people[n];
     Object.assign(a,{points:p.points,reading:p.reading,shLight:p.shLight,manual:p.report.manual});
     if(a.mask===10)refreshMask();
     return;
   }
   const pts=a.result.faces[n];
   a.points=pts?[...[pts[468],pts[473]].sort((x,y)=>x[0]-y[0]),pts[1]]:[null,null,null];
   a.manual=false;a.shLight=pts?estimateFaceSH(a):null;a.reading=readFace(a.points,a.shLight);
   if(a.mask===10)refreshMask();
 }
 const segments=new WeakMap();
 async function segmentImage(img){
   if(segments.has(img))return segments.get(img);
   if(!engine)engine=init().catch(e=>{engine=null;throw e});
   const {segment}=await engine;
   if(segments.has(img))return segments.get(img);
   const c=document.createElement('canvas'),scale=Math.min(1,512/Math.max(img.width,img.height));
   c.width=Math.max(1,round(img.width*scale));c.height=Math.max(1,round(img.height*scale));
   const src=imageCanvas(img);c.getContext('2d').drawImage(src,0,0,c.width,c.height);src.width=1;
   const seg=segment.segment(c);
   try{
     if(segment.getLabels().join(',')!=='background,hair,body-skin,face-skin,clothes,others')throw Error('labels');
     const masks=seg.confidenceMasks.map(m=>Uint8ClampedArray.from(m.getAsFloat32Array(),v=>v*255));
     const result={masks,w:seg.categoryMask.width,h:seg.categoryMask.height,rect:[0,0,img.width,img.height]};
     segments.set(img,result);colorTransfer.rememberSkin(img,result);return result;
   }finally{seg.close();c.width=1}
 }
 async function start(){
   bindTint();
   if(state())return state().pending;
   colorTransfer.setPeople(photo.image,null);
   const a=current={owner:photo,key:key(),mask:3,status:'正在载入本地模型…'};
   marker=-1;
   let finish;
   a.pending=new Promise(resolve=>{finish=resolve});
   try{
     if(!engine)engine=init().catch(e=>{engine=null;throw e});
     const {face,segment,type,contours,triangles,exclude}=await engine;
     if(state()!==a){finish();return}
     if(page===8&&$('aiBusy'))$('aiBusy').textContent='正在定位五官与分离人像…';
     await new Promise(resolve=>setTimeout(resolve,35));
     if(state()!==a){finish();return}
     const rect=lightingRect()||[0,0,photo.w,photo.h],[l,t,r,b]=rect;
     if(Math.min(r-l,b-t)<32)throw Error('tiny');
     const input=crop(rect,1024),segInput=crop(rect,512);
     const rawFaces=face.detect(input).faceLandmarks.filter(f=>f.length>=478);
     const pairs=rawFaces.map(f=>({
       pts2d:f.map(p=>[clamp(round(l+p.x*(r-l)),l,r-1),clamp(round(t+p.y*(b-t)),t,b-1)]),
       pts3d:f.map(p=>[p.x,p.y,p.z])
     }));
     const span=f=>Math.hypot(f.pts2d[468][0]-f.pts2d[473][0],f.pts2d[468][1]-f.pts2d[473][1]);
     pairs.sort((a,b)=>span(b)-span(a));
     const faces=pairs.map(p=>p.pts2d),faces3d=pairs.map(p=>p.pts3d);
     const seg=segment.segment(segInput);
     try{
       if(segment.getLabels().join(',')!=='background,hair,body-skin,face-skin,clothes,others')throw Error('labels');
       const classes=seg.categoryMask.getAsUint8Array().slice();
       const masks=seg.confidenceMasks.map(m=>Uint8ClampedArray.from(m.getAsFloat32Array(),v=>v*255));
       const result={type,faces,faces3d,contours,triangles,exclude,rect,w:seg.categoryMask.width,h:seg.categoryMask.height,masks,classes};
       result.retryIds=[];
       for(const c of portraitFit.clusters(result).slice(0,6)){
         if(faces.length>=4)break;
         if(c.size>=20&&!faces.some(f=>Math.hypot(f[1][0]-c.x,f[1][1]-c.y)<.62*c.size)){
           const x0=Math.max(l,round(c.x-1.25*c.size)),x1=Math.min(r,round(c.x+1.25*c.size));
           const y0=Math.max(t,round(c.y-1.4*c.size)),y1=Math.min(b,round(c.y+1.1*c.size));
           const zoom=crop([x0,y0,x1,y1],768),dx=x1-x0,dy=y1-y0;
           try{
             for(const f of face.detect(zoom).faceLandmarks){
               if(f.length<478)continue;
               const pts2d=f.map(p=>[clamp(round(x0+p.x*dx),l,r-1),clamp(round(y0+p.y*dy),t,b-1)]);
               const width=span({pts2d});
               if(width<.18*c.size||width>.95*c.size||Math.hypot(pts2d[1][0]-c.x,pts2d[1][1]-c.y)>.52*c.size)continue;
               if(faces.some(f=>Math.hypot(f[1][0]-pts2d[1][0],f[1][1]-pts2d[1][1])<.8*width))continue;
               result.retryIds.push(faces.length);
               faces.push(pts2d);
               faces3d.push(f.map(p=>[(x0-l+p.x*dx)/(r-l),(y0-t+p.y*dy)/(b-t),p.z*dx/(r-l)]));
               result.retried=true;break;
             }
           }catch(err){console.warn('Local face retry',err)}finally{zoom.width=1}
         }
       }
       result.regions=measureMask(result);
       if(!box)segments.set(photo.image,result);
       colorTransfer.rememberSkin(photo.image,result);
       a.result=result;
       if(faces.length>1){
         a.group=portraitGroup.init(photo.image,result);
         a.people=faces.map((_,id)=>measurePerson(a,id));
         a.layout=portraitGroup.layout(a.people,rect);
         syncSkin(a);
       }else colorTransfer.setPeople(photo.image,null);
     }finally{seg.close();input.width=segInput.width=1}
     pickFace(0);a.zone=!faces.length;
     if(a.result.regions[3].fraction===0)a.mask=6;
     refreshMask();
   }catch(e){
     console.error('Local vision',e);a.result=null;
     a.error=e.message==='tiny'?'选区太小，请放大选区。':'模型无法运行。请尝试新版浏览器，或继续用手动测光和亮度蒙版。';
   }
   finish();
   if(state()===a&&page===8){mode='定位';refresh()}
 }

 function readFace(points,shLight=null,manual=current.manual){
   if(points.some(p=>!p))return null;
   const [left,right,nose]=points,dx=right[0]-left[0],dy=right[1]-left[1],span=Math.hypot(dx,dy);
   const compact=span<24;
   if((compact&&!portraitFit.supportsSmall(current.result,points,span,manual))||dx<.60*span)return {error:'眼距偏小或标记顺序异常，请重新定位双眼。'};
   const mid=[(left[0]+right[0])/2,(left[1]+right[1])/2];
   const offset=(p,x,y)=>[round(p[0]+dx*x-dy*y),round(p[1]+dy*x+dx*y)];
   const side=(nose[0]-mid[0])*dx+(nose[1]-mid[1])*dy;
   const down=(nose[1]-mid[1])*dx-(nose[0]-mid[0])*dy;
   if(down<.13*span**2||down>1.2*span**2||Math.abs(side)>.55*span**2)return {error:'鼻尖与眼位关系异常，请调整标记或换正面人像。'};
   const rect=current.result.rect;
   function patch(center,radius){
     const ring=[],r=Math.max(1,round(radius*span));
     let peak=-1,hot;
     for(let j=-r;j<=r;j++)for(let i=-r;i<=r;i++){
       if(i*i+j*j>r*r)continue;
       const x=center[0]+i,y=center[1]+j;
       if(x<rect[0]||x>=rect[2]||y<rect[1]||y>=rect[3])continue;
       const k=photo.k[y*photo.w+x];
       ring.push(k);
       if(k>peak){peak=k;hot=[x,y]}
     }
     ring.sort((a,b)=>a-b);
     const median=ring[ring.length>>1];
     return {median,peak,hot,rise:peak-median};
   }

   const shades=[
     ['额头',offset(mid,-.34,-.27),offset(mid,.34,-.27)],
     ['颧骨',offset(mid,-.55,.32),offset(mid,.55,.32)],
     ['鼻侧',offset(nose,-.16,-.065),offset(nose,.16,-.065)],
     ['下颌',offset(mid,-.37,1.03),offset(mid,.37,1.03)]
   ].map(([name,a,b])=>{
     const inside=([x,y])=>x>=rect[0]&&x<rect[2]&&y>=rect[1]&&y<rect[3];
     if(!inside(a)||!inside(b))return null;
     const u=patch(a,.053).median,v=patch(b,.053).median;
     const trace=profile(photo,[a,b],tools.radius);
     return {name,a,b,diff:u&&v?Math.log2(lin[v]/lin[u]):null,width:trace.width};
   }).filter(Boolean);
   function glint(p){
     const {median,peak,hot,rise}=patch(p,.057);
     if(!hot||rise<36||peak<100)return null;
     const x=((hot[0]-p[0])*dx+(hot[1]-p[1])*dy)/span**2;
     const y=((hot[1]-p[1])*dx-(hot[0]-p[0])*dy)/span**2;
     return {hot,rise,side:Math.abs(x)>.009?Math.sign(x):0,y};
   }
   const glints=compact?[null,null]:[glint(left),glint(right)];
   const eye=glints[0]&&glints[1]&&glints[0].side===glints[1].side?glints[0].side:0;
   const vote=name=>{
     const d=shades.find(s=>s.name===name)?.diff;
     return Math.abs(d)>.32?Math.sign(d):0;
   };
   const votes=[vote('颧骨'),vote('鼻侧'),eye];
   const agreed=votes.filter(Boolean);
   let direction=agreed.length>=2&&new Set(agreed).size===1?agreed[0]:0;
   if(!direction&&shLight?.lights?.length&&Math.abs(shLight.mainAngle)>=12)direction=Math.sign(shLight.mainAngle);
   const bearing=manual?null:portraitBearing.estimate(shLight,shades,span);
   return {shades,glints,votes,direction,compact,span:round(span),shLight,bearing};
 }
 function overlay(w,h){
   const a=state();
   if(!a?.result)return '';
   const xy=([x,y])=>[x*w/photo.w,y*h/photo.h];
   let s=a.people?portraitGroup.overlay(a,xy):'';
   if(!a.manual&&a.mesh){
     for(const p of a.result.faces[a.face]||[]){
       const [x,y]=xy(p);
       s+='<circle cx="'+x+'" cy="'+y+'" r="1" fill="#91f9ff" opacity=".65"/>';
     }
   }
   for(const g of a.reading?.glints||[]){
     if(!g)continue;
     const [x,y]=xy(g.hot);
     s+='<circle cx="'+x+'" cy="'+y+'" r="3" fill="none" stroke="#ffc987"/>';
   }
   a.points.forEach((p,i)=>{
     if(!p)return;
     const [x,y]=xy(p),c=marker===i?'#ffd285':'#70fff4';
     s+='<g transform="translate('+x+' '+y+')" stroke="'+c+'" fill="none"><circle r="7"/><path d="M-11 0h6M5 0h6M0 -11v6M0 5v6"/></g>';
   });
   return s;
 }
 function adjust(p){
   const a=state();if(!a?.result)return;
   if(marker<0&&a.people){
     const i=portraitGroup.nearest(a.people,...p);
     if(i>=0)action('face'+i);
     return;
   }
   if(marker<0){toast('先选择画面左眼、右眼或鼻尖，再点按照片');return}
   const [l,t,r,b]=a.result.rect;
   if(p[0]<l||p[1]<t||p[0]>=r||p[1]>=b){toast('请在当前分析范围内定位');return}
   a.points[marker]=p;
   deepReview.invalidateLighting();a.manual=true;marker=-1;a.reading=readFace(a.points,a.shLight);
   if(a.people){
     const q=a.people[a.face];q.report.manual=true;q.reading=a.reading;
     q.pose=portraitGroup.pose(a.points,a.result.rect);
     a.quick=null;a.layout=portraitGroup.layout(a.people,a.result.rect);syncSkin(a);
   }
   refresh();
 }
 const act=(text,key,on=false)=>htmlBtn(text,'ai-'+key,on);
 const dir=x=>x<0?'画面左':x>0?'画面右':'未定';
 function faceCard(a){
   const {faces}=a.result,reading=a.reading;
   const info=faces.length?faces.length+' 张脸 · '+faces[a.face].length+' 点':'未检测到脸，可手动标三点';
   let s='<div class="card"><div class="row"><h3>面部定位</h3><small>'+info+'</small></div>';
   if(a.people)s+=portraitGroup.panel(a,act);
   s+='<div class="grid ai-tags">'+['左眼','右眼','鼻尖'].map((n,i)=>act(n+(a.points[i]?' ✓':''),'point'+i,marker===i)).join('')+
     (faces.length&&!a.manual?act('关键点','mesh',a.mesh):'')+'</div>';
   s+='<p>'+(marker>=0?'点按画面上的'+['左眼','右眼','鼻尖'][marker]+'位置。':a.manual?'已手动校准，以画面左右为准。':'按画面左右定位。选择眼位或鼻尖后点按照片可校准。')+'</p>';
   if(a.manual||a.result.faces.length)s+=act('重置定位','reset');
   s+='</div>';
   if(!reading)return s;
   if(reading.error)return s+'<p>'+reading.error+'</p>';
   const {votes,direction,shades}=reading,sh=a.shLight;
   if(reading.compact)s+='<p>小脸分区测光 · 眼距约 '+reading.span+' 像素，不用眼神光判向。</p>';
   if(reading.bearing){
     s+='<p>主灯水平角估计 <b class="mint">'+reading.bearing.angle+'°</b> · 以相机为 0°，左负右正。已分离环境补光。</p>';
   }
   if(sh?.lights?.length){
     s+='<div class="card"><div class="row"><h3>面部球谐初估</h3><b class="mint">'+(sh.rgbMode?'RGB 彩色光':'白光/色温')+' · '+sh.lights.length+' 盏</b></div>'+
       '<div class="sh-probe-row">'+(sh.probe?'<img class="sh-probe" src="'+sh.probe+'" alt="3D 球谐光照球">':'')+
       '<div class="stack fill">'+sh.lights.map(L=>'<div class="row sh-item"><i class="chip" style="background:'+L.hex+'"></i><span>'+L.role+'</span><small>'+L.label+'</small><b>'+(L.angle>0?'+':'')+L.angle+'° · 仰 '+L.height+'°'+(L.ev?' · '+L.ev+' EV':'')+'</b></div>').join('')+'</div></div>'+
       '<p>基于 478 点 3D 面部法线与 RGB 三通道球谐拟合（R² '+round(sh.fit*100)+'% · '+sh.count+' 皮肤点），可同时分离主灯、撞色 RGB 辅灯与轮廓光。</p>'+
       act('应用到灯位图','light')+'</div>';
   }
   s+='<div class="card"><div class="row"><h3>主灯方向线索</h3><b class="mint">'+dir(direction)+'</b></div>'+
     '<div class="stack">'+votes.map((v,i)=>'<div class="row"><small>'+['双颊亮差','鼻侧亮差','双眼亮斑'][i]+'</small><b>'+dir(v)+'</b></div>').join('')+'</div>'+
     '<p>灰度线索用于交叉核对；RGB 撞色光下以 3D 球谐结果为准。</p>'+
     (!sh?.lights?.length&&direction?act('应用到灯位图','light'):'')+'</div>';
   s+='<div class="stack"><div class="row"><h3>分区测光</h3><small>右 − 左 · 局部中值</small></div>'+
    shades.map((v,i)=>act(v.name+'<span class="end"></span><b>'+fmt(v.diff)+' EV</b>　↗','line'+i)).join('')+
    '<p>按眼距和鼻尖布点，点按可在「过渡测量」中微调。该工具按端点平均亮度计算，数值可能略有不同。</p></div>';
   return s;
 }

 function content(){
   const a=state();
   if(a?.error)return '<div class="card"><p>'+a.error+'</p>'+act('重新识别','retry')+'</div>';
   if(!a?.result)return '<div class="card"><h3 id="aiBusy">正在载入本地模型…</h3><p>照片只在当前设备分析，首次运行需要初始化。</p></div>';
   const {regions,faces}=a.result;
   const zones=tintPanel()+'<div class="stack ai-zones"><div class="row"><h3>人像分区</h3><small>面积 · 相对 18% 灰</small></div>'+
     regions.map(({name,fraction,rgb,ev},i)=>act('<i class="chip" style="background:'+hex(rgb)+'"></i><span>'+name+'</span><b>'+pct(fraction)+'　'+fmt(ev)+' EV</b>','mask'+i,a.mask===i)).join('')+
     '</div><div class="grid ai-tags">'+labels.slice(6,faces.length?11:10).map((n,i)=>act(n,'mask'+(i+6),a.mask===i+6)).join('')+'</div>'+
     '<p>点击分区查看概率蒙版。人物包含所有前景，三种肤色选区用面部概率和明暗色差推测。净肤按当前模型脸型排除眉眼与嘴唇。其余分区覆盖整个分析范围。</p>'+
     act('保存「'+labels[a.mask]+'」蒙版 PNG','save');
   return '<div class="seg">'+act('面部测光','measure',!a.zone)+act('人像蒙版','zones',a.zone)+'</div><div class="row"><small>MediaPipe · '+a.result.type.toUpperCase()+' · 本机</small>'+act('重新识别','retry')+'</div>'+
     (a.zone?zones:faceCard(a));
 }

 function action(k){
   const a=state();
   if(k==='retry'){current=null;marker=-1;mode='定位';refresh();return}
   if(!a?.result)return;
   if(a.people&&k.startsWith('group')){
     portraitGroup.switchMode(a.group,+k.slice(5));deepReview.invalidateLighting();refresh();return;
   }
   if(a.people&&k.startsWith('slot')){a.group.slot=+k.slice(4);refresh();return}
   if(k==='joint'){
     deepReview.invalidateLighting();change(6);deepReview.fitPeople();return;
   }
   if(k==='zones'||k==='measure'){
     a.zone=k==='zones';mode=a.zone?'叠加':'定位';aside.scrollTop=0;refresh(true);return;
   }
   if(k.startsWith('mask')){
     a.mask=+k.slice(4);a.zone=true;refreshMask();mode='叠加';refresh();return;
   }
   if(k==='save'){
     const old=mode;
     mode='蒙版';paint();
     const file='LightScope-'+labels[a.mask]+'.png';
     screenCanvas.toBlob(blob=>blob?download(file,blob):toast('蒙版保存失败'));
     mode=old;paint();return;
   }
   if(k==='light'&&a.people){action('joint');return}
   if(k==='light'&&(a.shLight?.lights?.length||a.reading?.direction)){
     editHistory.record('rig');
     if(typeof reEstimateRig==='function'&&reEstimateRig(rigState.targetCount)){
       if(!a.reading?.bearing&&a.reading?.direction&&rigState.lights[0]&&Math.sign(rigState.lights[0].angle)!==a.reading.direction){
         rigState.lights[0].angle=a.reading.direction*clamp(Math.abs(rigState.lights[0].angle)||45,25,75);
         syncToolsFromRig();
       }
       change(6);toast('已将面部测光与全图/背景线索融合（共 '+rigState.lights.length+' 盏灯）');return;
     }
     tools.angle=a.reading.direction*clamp(Math.abs(tools.angle),25,65);
     if(typeof syncRigFromTools==='function')syncRigFromTools();
     change(6);toast('主灯已按面部线索选侧，角度请结合实拍微调');return;
   }
   if(k.startsWith('line')){
     const pair=a.reading.shades[+k.slice(4)];ab=currentStudy().ab=[pair.a,pair.b];change(0);return;
   }
   mode='定位';
   if(k.startsWith('face')||k==='reset')deepReview.invalidateLighting();
   if(k.startsWith('face')){
     const id=+k.slice(4);
     if(a.group)portraitGroup.choose(a.group,id);
     pickFace(id);
   }
   if(k==='reset'){
     if(a.people){
       a.quick=null;a.people[a.face]=measurePerson(a,a.face);a.layout=portraitGroup.layout(a.people,a.result.rect);syncSkin(a);
     }
     pickFace(a.face);
   }
   if(k.startsWith('point'))marker=marker===+k.slice(5)?-1:+k.slice(5);
   if(k==='mesh')a.mesh=!a.mesh;
   refresh();
 }
 document.addEventListener('input',e=>{
   const el=e.target;
   if(el.matches?.('.personSlider input')){
     el.style.setProperty('--v',el.value+'%');
     el.nextElementSibling.textContent=el.value+'%';
   }
 });
 document.addEventListener('change',e=>{
   const el=e.target,a=state();
   if(!a?.group||!el.matches?.('.personSlider input'))return;
   const i=+el.dataset.person,g=a.group;
   if(el.dataset.param==='skin'){
     g.skin[i]=+el.value;syncSkin(a);deepReview.invalidateColor();
   }else{
     if(!+el.value&&!g.custom.some((v,j)=>j!==i&&v))toast('至少保留一人的拟合权重');
     else{g.custom[i]=+el.value;deepReview.invalidateLighting()}
   }
   refresh();
 });
 // The quick reference stays independent of the user's choice of hero.
 function shLight(){
   const a=state();
   if(!a?.people)return a?.shLight||null;
   return a.quick??=portraitGroup.combine(a.people.map(p=>({...p,weight:1})));
 }
 function faceReading(){
   const list=people();
   if(!list)return state()?.reading||null;
   const votes=list.reduce((s,p)=>s+(p.reading?.direction||0),0);
   return {direction:Math.sign(votes)};
 }
 function segMasks(){const r=state()?.result;return r?.masks?{rect:r.rect,w:r.w,h:r.h,masks:r.masks}:null}
 function report(){
   const a=state();if(!a?.result)return undefined;
   const {faces,type,regions,rect}=a.result;
   return {models:'MediaPipe Face Landmarker + Selfie Multiclass',type,rect,regions,faces:faces.length,
     people:people()?.map(p=>({id:p.id,points:p.points,pose:p.pose,weight:p.weight,skin:a.group.skin[p.id],
       manual:p.report.manual,direction:p.reading?.direction,span:p.reading?.span})),groupMode:a.group?.mode,
     landmarks:faces[a.face]?.length||0,selected:faces.length?a.face+1:null,points:a.points,manual:a.manual,retried:!!a.result.retried,
     lighting:a.reading,shLight:a.shLight?{source:a.shLight.source,fit:a.shLight.fit,rgbMode:a.shLight.rgbMode,lights:a.shLight.lights.map(({role,angle,height,ev,hex,label,isRgb})=>({role,angle,height,ev,hex,label,isRgb})),ambient:a.shLight.ambient?.hex}:null,
     mask:labels[a.mask]};
 }
 return {people,layout:()=>state()?.layout,overlayRGB,get opacity(){return opacity},start,ready,content,action,adjust,overlay,alpha,modes,report,shLight,faceReading,segMasks,segmentImage};
})()
