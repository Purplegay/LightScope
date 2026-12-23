(()=>{
 // 全图深度 → 3D 法线 → 前景主体（融合人像 478 点与镜面高光）+ 背景洗墙灯双层 RGB 球谐反推。
 let ortMod,session,backend='',queue=Promise.resolve();
 const cache=new WeakMap();
 function assetBase(){
   if(location.protocol==='http:'||location.protocol==='https:')return location.pathname.replace(/\/$/,'')+'/ai/';
   return null;
 }
 function available(){return !!assetBase()}
 function cacheKey(boxRect){return boxRect?boxRect.join(','):'full'}
 function cached(p,boxRect){return cache.get(p.image)?.get(cacheKey(boxRect))||null}

 async function init(){
   const base=assetBase();
   if(!base)throw Error('请运行「启动网页版.exe」启用本地深度模型');
   if(!ortMod){
     ortMod=await import(base+'ort.webgpu.min.mjs');
     ortMod.env.wasm.wasmPaths=base;
     ortMod.env.wasm.numThreads=1;
     ortMod.env.wasm.proxy=false;
   }
   if(!session){
     const modelUrl=base+'depth-v2-small.onnx';
     const providers=(navigator.gpu?[['webgpu','wasm'],['wasm']]:[['wasm']]);
     let lastErr;
     for(const ep of providers){
       try{
         session=await ortMod.InferenceSession.create(modelUrl,{executionProviders:ep,graphOptimizationLevel:'all'});
         backend=ep[0]==='webgpu'?'WebGPU':'WASM';
         break;
       }catch(e){lastErr=e}
     }
     if(!session)throw lastErr||Error('无法初始化 Depth Anything V2 模型');
   }
   return {ort:ortMod,session,backend};
 }

 function hardnessLabel(coeffs){
   let e1=0,e2=0;
   for(let c=0;c<3;c++){
     const L=coeffs[c];
     e1+=L[1]*L[1]+L[2]*L[2]+L[3]*L[3];
     e2+=L[4]*L[4]+L[5]*L[5]+L[6]*L[6]+L[7]*L[7]+L[8]*L[8];
   }
   const r=Math.sqrt(e2)/Math.max(1e-5,Math.sqrt(e1));
   if(r>=.36)return {tag:'硬光',ratio:+r.toFixed(2),spread:13};
   if(r>=.30)return {tag:'中硬光',ratio:+r.toFixed(2),spread:15};
   if(r<=.22)return {tag:'柔光',ratio:+r.toFixed(2),spread:26};
   return {tag:'中柔光',ratio:+r.toFixed(2),spread:20};
 }

 // 镜面高光色校准：高光反射色直接反映真实光源颜色，可缓解物体固有色（如橙球、彩衣）把白光拉偏。
 function calibrateWithSpecular(light,specSamples){
   if(!specSamples.length||!light.d)return;
   let sr=0,sg=0,sb=0,sw=0;
   for(const sp of specSamples){
     const align=sp.n[0]*light.d[0]+sp.n[1]*light.d[1]+sp.n[2]*light.d[2];
     if(align<.45)continue;
     const w=sp.w*(align-.4);
     sr+=sp.rgb[0]*w;sg+=sp.rgb[1]*w;sb+=sp.rgb[2]*w;sw+=w;
   }
   if(sw<1e-4)return;
   const specRgb=[sr/sw,sg/sw,sb/sw];
   const specMeta=lightColorMeta(specRgb);
   // 当高光显著比漫反射更中性（白光打在有色物体上）时，用高光色温和修正，避免误判成 RGB 彩灯
   if(specMeta.sat<light.sat*.72){
     const sm=Math.max(...specRgb,1e-5),lm=Math.max(...light.linRgb,1e-5);
     const blend=[0,1,2].map(c=>light.linRgb[c]/lm*.35+specRgb[c]/sm*.65);
     const meta=lightColorMeta(blend);
     light.hex=meta.hex;light.rgb=meta.rgb;light.sat=meta.sat;light.hue=meta.hue;light.isRgb=meta.isRgb;light.label=meta.label;
   }
 }

 // A failed view must not block subsequent requests to this session.
 function enqueue(p,rect,n,force){
   const bounds=rect?.slice()||null;
   const job=queue.then(()=>analyzeFullScene(p,bounds,n,force));
   queue=job.catch(()=>{});
   return job;
 }
 async function analyzeFullScene(p,boxRect,maxLights=0,force=false){
   if(!force){
     const hit=cached(p,boxRect);
     if(hit)return recompose(hit,maxLights);
   }
   {
     const {ort,session,backend}=await init();
     const [l,t,r,b]=boxRect||[0,0,p.w,p.h];
     const S=336;
     const c=document.createElement('canvas');c.width=c.height=S;
     const ctx=c.getContext('2d');
     const source=imageCanvas(p.image);
     ctx.drawImage(source,l,t,r-l,b-t,0,0,S,S);
     source.width=1;
     const img=ctx.getImageData(0,0,S,S).data;
     c.width=1;
     const input=new Float32Array(3*S*S);
     const mean=[.485,.456,.406],std=[.229,.224,.225],plane=S*S;
     for(let i=0;i<plane;i++){
       const j=i*4;
       input[i]=(img[j]/255-mean[0])/std[0];
       input[plane+i]=(img[j+1]/255-mean[1])/std[1];
       input[2*plane+i]=(img[j+2]/255-mean[2])/std[2];
     }
     const inName=session.inputNames[0];
     const tensor=new ort.Tensor('float32',input,[1,3,S,S]);
     const outMap=await session.run({[inName]:tensor});
     const outTensor=outMap[session.outputNames[0]];
     const dims=outTensor.dims,dh=dims[dims.length-2],dw=dims[dims.length-1];
     const raw=outTensor.data;
     let lo=Infinity,hi=-Infinity;
     for(let i=0;i<raw.length;i++){const v=raw[i];if(v<lo)lo=v;if(v>hi)hi=v}
     const span=Math.max(1e-6,hi-lo);
     const dep=new Float32Array(dw*dh);
     for(let i=0;i<dep.length;i++)dep[i]=(raw[i]-lo)/span;
     const sm=new Float32Array(dw*dh);
     for(let y=1;y<dh-1;y++)for(let x=1;x<dw-1;x++){
       const k=y*dw+x;
       sm[k]=(dep[k-dw-1]+2*dep[k-dw]+dep[k-dw+1]+2*dep[k-1]+4*dep[k]+2*dep[k+1]+dep[k+dw-1]+2*dep[k+dw]+dep[k+dw+1])/16;
     }
     const sorted=Array.from(sm).sort((a,b)=>a-b);
     const fgCut=sorted[Math.floor(sorted.length*.55)];
     const samples=[],specSamples=[];

     const step=Math.max(2,round(dw/76));
     const normalScale=dw*.14;
     // 计算前景亮度 90% 分位用于识别镜面高光斑
     const fgLums=[];
     for(let y=3;y<dh-3;y+=step*2)for(let x=3;x<dw-3;x+=step*2){
       if(sm[y*dw+x]<fgCut)continue;
       const px=clamp(round(l+(x+.5)*(r-l)/dw),l,r-1),py=clamp(round(t+(y+.5)*(b-t)/dh),t,b-1);
       fgLums.push(p.k[py*p.w+px]);
     }
     fgLums.sort((a,b)=>a-b);
     const specCut=Math.max(185,fgLums[Math.floor(fgLums.length*.92)]||210);

     // The outer print margins are UI content, not part of the scene.
     // Keep the segmentation in source coordinates for all consumers.
     const framed=p===photo&&!box&&boxRect&&cacheKey(boxRect)===cacheKey(lightingRect());
     const cut=framed?reviewFit.resize(p.image,boxRect,512):null;
     const local=cut&&await portrait?.segmentImage(cut).catch(()=>null);
     const seg=local?{...local,rect:boxRect.slice()}:
       (p===photo&&cacheKey(boxRect)===cacheKey(box)&&portrait?.segMasks?.())||
       await portrait?.segmentImage(p.image).catch(()=>null);
     const hasSeg=reliableLightMask(seg);
     const [sl,st,sr,sb]=hasSeg?seg.rect:[0,0,1,1];
     const srw=Math.max(1,sr-sl),srh=Math.max(1,sb-st);
     const segP=(px,py,cls)=>{
       if(!hasSeg||px<sl||px>=sr||py<st||py>=sb)return -1;
       const mx=clamp(Math.floor((px-sl)*seg.w/srw),0,seg.w-1),my=clamp(Math.floor((py-st)*seg.h/srh),0,seg.h-1);
       return seg.masks[cls][my*seg.w+mx]/255;
     };
     for(let y=3;y<dh-3;y+=step)for(let x=3;x<dw-3;x+=step){
       const k=y*dw+x,z=sm[k];
       const px=clamp(round(l+(x+.5)*(r-l)/dw),l,r-1);
       const py=clamp(round(t+(y+.5)*(b-t)/dh),t,b-1);
       const pi=py*p.w+px,pj=pi*4,dr=p.d[pj],dg=p.d[pj+1],db=p.d[pj+2];
       const peak=Math.max(dr,dg,db),rgb=[lin[dr],lin[dg],lin[db]];
       const bgProb=hasSeg?segP(px,py,0):-1;
       if(peak<=4)continue;
       let semW=1;
       if(hasSeg){
         const hairP=segP(px,py,1),bodyP=segP(px,py,2),faceP=segP(px,py,3),clP=segP(px,py,4);
         if(bgProb>=.50||hairP>=.50)continue; // 剔除纯背景墙与黑发阴影，不污染前景主灯！
         const skinP=Math.max(faceP,bodyP);
         if(skinP>=.30)semW=2.2; // 皮肤受光面给予最高权重
         else if(clP>=.30)semW=.42; // 服装固有色降权仅作法线辅助
         else if(z<fgCut)continue;
       }else if(z<fgCut){
         continue;
       }
       const gx=(3*sm[k-dw+1]+10*sm[k+1]+3*sm[k+dw+1]-3*sm[k-dw-1]-10*sm[k-1]-3*sm[k+dw-1])/32;
       const gy=(3*sm[k+dw-1]+10*sm[k+dw]+3*sm[k+dw+1]-3*sm[k-dw-1]-10*sm[k-dw]-3*sm[k-dw+1])/32;
       let nx=-gx*normalScale,ny=gy*normalScale,nz=1;
       const len=Math.hypot(nx,ny,nz)||1;
       nx/=len;ny/=len;nz/=len;
       if(nz<.18)continue;
       if(p.k[pi]>=specCut&&peak<254){
         specSamples.push({n:[nx,ny,nz],rgb,w:(p.k[pi]-specCut+10)/50*semW});
       }
       const w=(.4+.6*clamp((z-fgCut)/(1-fgCut+1e-4)))*(peak>=254?.75:1)*semW;
       samples.push({n:[nx,ny,nz],rgb,w});
     }
     const sh=solveRgbSH(samples,[1,1,1]);
     if(!sh)return null;
     const soft=hardnessLabel(sh.coeffs);

     // Average chroma alone is not evidence of an independent wall light.
     const mask=hasSeg?seg:null;
     const backdrop=studyBackdrop(p,boxRect,mask,hasSeg?{sm,dw,dh,fgCut}:null);
     const allHints=detectSceneExtraLights(p,boxRect,mask,backdrop);
     // A smooth 2D luminance ramp can induce spurious depth with a reversed
     // normal. Prefer a strongly supported image fit over a weak depth fit.
     const uncertain=!hasSeg&&backdrop;
     const planar=uncertain||sh.fit<.30?estimateSceneLighting(p,boxRect,0,backdrop,mask):null;
     const fallback=uncertain||planar?.fit>=.70?planar:null;
     const rawPack={fallback,
       owner:p.image,region:cacheKey(boxRect),shCoeffs:sh.coeffs,shFit:sh.fit,count:sh.count,soft,bgLights:allHints,specSamples,backend,hasSeg,
       grid:{dw,dh,sm,fgCut,rect:[l,t,r,b],printMask:seg||null,weakMask:!hasSeg}
     };
     if(!cache.has(p.image))cache.set(p.image,new Map());
     const entries=cache.get(p.image);
     for(const key of entries.keys())if(key!=='full')entries.delete(key);
     entries.set(cacheKey(boxRect),rawPack);
     return recompose(rawPack,maxLights);
   }
 }
 function recompose(pack,maxLights=0){
   if(!pack)return null;
   const {shCoeffs,shFit,count,soft,bgLights,specSamples,backend,hasSeg}=pack;
   const faceSh=pack.owner===photo.image&&pack.region===cacheKey(box)?portrait?.shLight?.():null;
   let dec,finalCoeffs=shCoeffs,finalFit=shFit,source=(hasSeg?'深度 3D + 6类语义分割':'全图深度 RGB 球谐')+' ('+backend+')';
   if(faceSh?.coeffs&&(faceSh.fit??0)>=Math.max(.48,(shFit??0)-.12)){
     const faceDec=decomposeLights(faceSh.coeffs,bgLights,maxLights);
     dec=faceDec;
     finalCoeffs=faceSh.coeffs;finalFit=faceSh.fit;
     source='人脸 3D + 深度背景融合 ('+backend+')';
   }else if(pack.fallback){
     const flat=pack.fallback;
     const lights=maxLights?decomposeLights(flat.coeffs,[],maxLights):structuredClone(flat);
     return {...flat,...lights,planar:true,source:pack.grid.weakMask?'画面估计 · 前景分割依据不足':'画面估计 · 深度拟合不足',probe:renderLightProbeDataUrl(flat.coeffs,72)};
   }else{
     dec=decomposeLights(shCoeffs,bgLights,maxLights);
     dec.lights.forEach((L,i)=>{
       if(i===0)calibrateWithSpecular(L,specSamples);
     });
     dec.rgbMode=dec.lights.some(l=>l.isRgb);
   }
   dec.lights.forEach((L,i)=>{
     if(i===0){L.soft=soft.tag;L.spread=soft.spread}
   });
   return {
     ...dec,coeffs:finalCoeffs,fit:finalFit,count,soft,
     probe:renderLightProbeDataUrl(finalCoeffs,72),
     source
   };
 }
 return {
   available,
   cached:(p,b,n=0)=>recompose(cached(p,b),n),
   grid:(p,b)=>cached(p,b)?.grid||null,
   analyze:enqueue
 };
})()
