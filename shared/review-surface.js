// SPDX-License-Identifier: GPL-3.0-only
// A camera-facing depth surface, with no borrowed photo texture or invented back.
// Compare regional gradients independently. For floor studies the primary
// view uses the reconstructed surface; the mannequin is reported separately.
// A second pass varies the subject and backdrop footprints. Search may
// traverse intermediate compromises, but can only publish a strict improvement
// relative to the previous pass, with each measured region protected.
async function focusLighting({start,reference,impact,anchor,evaluate,surfaceScore,contributions,tint,pause,progress,fixedPose=false}){
 const lamps=start.plan,order=lamps.map((_,i)=>i);
 const walls=order.filter(i=>lightTarget(lamps[i])==='背景');
 const front=order.filter(i=>lightTarget(lamps[i])==='主体');
 const neutral=front.filter(i=>!hexToLightMeta(lamps[i].hex).isRgb);
 const initial={fit:start,detail:reference,impact};
 let chosen=initial,search=initial,probes=0,stalls=0;
 const history=[],limit=480;
 const penalty=(entry,strict)=>{
   const {fit,detail}=entry;
   let loss=fit.error+1.5*fit.zoneError+6*Math.max(0,fit.zoneError-start.zoneError);
   if(detail){
     loss+=1.1*detail.error+3*Math.max(0,detail.error-reference.error);
     for(const [j,q] of detail.rows.entries()){
       loss+=(strict?3:.6)*Math.max(0,q.error-reference.rows[j].error-(strict?0:.1));
     }
   }
   return loss;
 };
 function trial(i,lamp,strict){
   if(probes>=limit)return;
   const plan=search.fit.plan.slice();plan[i]=lamp;
   const fit=evaluate(plan);probes++;
   if((start.covered&~fit.covered)||fit.error>search.fit.error+2)return;
   const detail=surfaceScore(plan),candidate={fit,detail};
   if(penalty(candidate,strict)<penalty(search,strict))search=candidate;
   accept(fit,detail);
 }
 function accept(fit,detail){
   if(fixedPose&&(fit.portrait.error>chosen.fit.portrait.error||fit.plan.some((l,i)=>l.angle!==lamps[i].angle)))return;
   if(!portraitFit.preserves(fit,chosen.fit)||fit.error>=chosen.fit.error-.001||fit.zoneError>start.zoneError)return;
   if(detail&&detail.rows.some((q,j)=>q.error>reference.rows[j].error))return;
   const changes=contributions(fit);
   if(changes.some((v,j)=>impact[j]>1&&v<Math.max(impact[j]*.95,anchor[j]*.9)))return;
   chosen={fit,detail,impact:changes};
 }

 const steps=[1,.7,.5,.25,.125,.1,.25,.125,.065];
 if((walls.length||front.length)&&start.error>.05)for(const [roundIndex,step] of steps.entries()){
   if(probes>=limit||stalls>=2)break;
   const strict=roundIndex>=6,before=penalty(search,strict);
   progress('灯距与落点 · 第 '+(roundIndex+1)+' 轮 · 最佳 '+chosen.fit.error.toFixed(2),null,6);
   for(const i of [...walls,...front]){
     if(probes>=limit)break;
     await pause();
     const wall=lightTarget(lamps[i])==='背景',key=i===0;
     const [lo,hi]=wall?[100,154]:[5,87];
     const [min,max]=lamps[i].angle<0?[-hi,-lo]:[lo,hi];
     const axes=[['aimY',.45,key?.85:.15,key?1.85:2.6],['dist',.6,.9,3.1],
       ['ev',.6,-4,2],['height',12,0,75],['angle',14,min,max]];
     if(key&&start.readings&&headAngle(lamps[i],'headPitch')<0){
       axes.push(['headPitch',5,-65,-1],['headYaw',7,-90,90]);
     }
     for(const [k,delta,a,b] of axes){
       if(fixedPose&&k==='angle')continue;
       const active=search.fit.plan[i];
       const center=k.startsWith('head')?headAngle(active,k):active[k]??(k==='dist'?lightDistance(active,i):lightAim(active));
       for(const sign of [-1,1]){
         const value=+clamp(center+delta*step*sign,Math.min(a,center),Math.max(b,center)).toFixed(k==='height'||k==='angle'||k.startsWith('head')?0:2);
         if(value===center)continue;
         const lamp={...search.fit.plan[i],[k]:value};
         // Keep the emitter in front of the cyclorama.
         if(lightDistance(lamp,i)*Math.cos(lamp.height*Math.PI/180)*Math.cos(lamp.angle*Math.PI/180)<-2.1)continue;
         trial(i,lamp,strict);
       }
     }
   }
   for(const i of fixedPose?[]:neutral){
     if(probes>=limit)break;
     await pause();
     for(let k=0;k<3;k++)for(const sign of [-1,1]){
       const lamp=search.fit.plan[i],rgb=hexToLightMeta(lamp.hex).rgb.slice();
       rgb[k]=clamp(Math.round(rgb[k]+step*sign*26),0,255);
       const next=tint(lamp,hex(rgb));
       if(next.hex!==lamp.hex&&hexToLightMeta(next.hex).sat<.30)trial(i,next,strict);
     }
   }
   stalls=before-penalty(search,strict)<.01?stalls+1:0;
   history.push({probes,kept:chosen.fit.error});
 }
 const faces=!chosen.fit.readings&&chosen.fit.portrait?
   await lightingSearch.refineFaces(()=>chosen.fit,evaluate,q=>accept(q,surfaceScore(q.plan)),pause):null;
 return {...chosen,summary:{baseline:start.error,kept:chosen.fit.error,probes,history,faces,
   zoneBefore:start.zoneError,zoneAfter:chosen.fit.zoneError,
   regionalBefore:reference?.error,regionalAfter:chosen.detail?.error,
   regions:chosen.detail?.rows.map((q,i)=>({name:q.name,before:reference.rows[i].error,after:q.error})),
   protected:impact.flatMap((v,i)=>v==null?[]:[{role:lamps[i].role,index:i+1,before:v,after:chosen.impact[i]}])
 }};
}

async function refineLighting({base,stage,evaluate,hints,signal,progress,view,measure,tint,faceGuard}){
 const history=[];
 const pause=async()=>{await new Promise(r=>setTimeout(r,0));signal.throwIfAborted()};
 const locked=base.plan.map(l=>['背光','轮廓'].includes(l.role)&&hints.some(h=>h.role===l.role&&h.angle*l.angle>0));
 const groups=base.plan.map((l,i)=>locked[i]?stage.region(l):null);
 function contributions(candidate){
   return groups.map((indices,i)=>{
     if(!indices?.length)return null;
     const plan=candidate.plan.slice();
     // Leave shadow slots unchanged when switching off a lamp.
     plan[i]={...plan[i],hex:'#000000'};
     const off=stage.render(plan).data,on=candidate.image.data;
     let delta=0;
     for(const j of indices)for(let k=j;k<j+3;k++)delta+=Math.abs(on[k]-off[k]);
     return delta/indices.length;
   });
 }
 function surfaceScore(plan){
   if(!view)return null;
   const image=view.render(plan);
   return {...measure(image),image};
 }
 const original=surfaceScore(base.plan);
 const anchor=contributions(base);
 let winner=base,detail=original,impact=anchor,probes=0;

 function examine(candidate){
   if(!portraitFit.preserves(candidate,winner)||candidate.error>=winner.error-.001||candidate.zoneError>base.zoneError+.01)return;
   const test=surfaceScore(candidate.plan);
   if(test){
     if(test.error>original.error)return;
     if(test.rows.some((q,j)=>q.error>original.rows[j].error+Math.max(5,original.rows[j].error*.25)))return;
   }
   const changes=contributions(candidate);
   if(changes.some((v,i)=>anchor[i]>1&&v<anchor[i]*.9))return;
   winner=candidate;detail=test;impact=changes;
 }
 function bounds(l){
   const right=l.angle>=0;
   const range=l.role==='背景'?[105,165]:l.role==='轮廓'?[90,126]:l.role==='背光'?[110,175]:[0,90];
   const [lo,hi]=right?range:[-range[1],-range[0]];
   return [['ev',.4,-5,2],['angle',12,Math.min(lo,l.angle),Math.max(hi,l.angle)],['height',8,0,75]];
 }

 // Explore coupled adjustments first, then keep the protected emitters
 // fixed while refining the other lamps around that solution.
 let current=base;
 const order=base.plan.map((_,i)=>i);
 for(const fixed of (locked.some(Boolean)?[false,true]:[false])){
   if(probes>=360)break;
   if(fixed){
     probes++;
     const restored=evaluate(current.plan.map((l,i)=>locked[i]?base.plan[i]:l));
     current=restored.zoneError<=base.zoneError&&restored.error<base.error?restored:base;
     examine(current);
   }
   const sequence=fixed?order.filter(i=>!locked[i]).sort((i,j)=>Number(base.plan[j].role==='背景')-Number(base.plan[i].role==='背景')||base.plan[i].angle-base.plan[j].angle):order;
   let stalls=0;
   for(let step=1;step>=.0625&&stalls<2&&probes<360;step/=2){
     const before=current.error;
     progress('分区细调 · 第 '+(history.length+1)+' 轮 · 最佳 '+winner.error.toFixed(2),null,5);
     for(const i of sequence){
       await pause();
       for(const [k,d,min,max] of bounds(base.plan[i])){
         const center=current.plan[i][k];
         for(const sign of [-1,1]){
           const value=+clamp(center+sign*step*d,min,max).toFixed(k==='ev'?2:0);
           if(value===center||probes>=360)continue;
           const plan=current.plan.slice();
           plan[i]={...plan[i],[k]:value};
           const trial=evaluate(plan);probes++;
           if(portraitFit.preserves(trial,current)&&trial.error<current.error-.001&&trial.zoneError<=base.zoneError&&!(base.covered&~trial.covered)){
             current=trial;examine(trial);
           }
         }
       }
     }
     stalls=before-current.error<.05?stalls+1:0;
     history.push({fixed,kept:winner.error,probes});
   }
 }

 signal.throwIfAborted();
 const polish=(fixedPose=false)=>focusLighting({fixedPose,start:winner,reference:detail,impact,anchor,evaluate,surfaceScore,contributions,tint,pause,progress});
 let focus=await polish();
 signal.throwIfAborted();
 winner=focus.fit;detail=focus.detail;impact=focus.impact;
 // Use the polished rig to initialise a second, independent portrait
 // candidate. It must pass the same surface and contribution checks as
 // the first candidate, then complete its own distance and aim pass.
 let facePass;
 if(faceGuard&&winner.portrait?.parts.length>=3&&history.length<10){
   const start=winner;
   let samples=0;
   await portraitRear.finish(()=>winner,plan=>{
     const q=evaluate(plan);samples++;
     if(q.portrait.error>=winner.portrait.error||q.globalError>start.globalError+1||
       q.zoneError>start.zoneError||q.portrait.gap>Math.max(5,start.portrait.gap)||!faceGuard(q,winner))return;
     examine(q);
   },pause);
   facePass={probes:samples,before:start.portrait.error,after:start.portrait.error};
   if(winner!==start){
     const next=await polish(true);
     signal.throwIfAborted();
     const q=next.fit;
     if(q.error<start.error-.001&&q.portrait.error<start.portrait.error&&q.globalError<=start.globalError+1&&
        q.portrait.gap<=Math.max(5,start.portrait.gap)&&faceGuard(q,start)&&
        q.plan.every((l,i)=>l.angle===start.plan[i].angle&&l.hex===start.plan[i].hex)){
       history.push({fixed:false,kept:winner.error,probes,portrait:true});
       focus=next;facePass.after=q.portrait.error;
     }
   }
   winner=focus.fit;detail=focus.detail;impact=focus.impact;
 }
 return {winner,preview:detail?.image,initial:original?.image,summary:{
   focus:focus.summary,facePass,
   baseline:base.error,kept:winner.error,probes,history,
   regions:detail?.rows.map((r,i)=>({...r,before:original.rows[i].error})),
   regionalBefore:original?.error,regionalAfter:detail?.error,
   protected:anchor.flatMap((v,i)=>v==null?[]:[{role:base.plan[i].role,index:i+1,before:v,after:impact[i]}])
 }};
}

const reviewSurface=(()=>{
 // Estimate one diffuse ratio per material from robust luminance
 // statistics. Keep all vertex data independent of photo RGB.
 function materials(sample,fg,cls,hair,other){
   const p=prepare(sample),fabric=[],locks=[],extras=[],garment=[];
   for(let i=0;i<fg.length;i++)if(fg[i]){
     if(other[i]>.55)extras.push(p.k[i]);
     if(cls[i]===4&&other[i]<.15)garment.push(p.k[i]);
     if(hair[i]>.65)locks.push(p.k[i]);
     else if(cls[i]===4)fabric.push(p.k[i]);
   }
   if(fabric.length<64)return null;
   const quant=(a,f)=>a[Math.floor((a.length-1)*f)];
   fabric.sort((a,b)=>a-b);locks.sort((a,b)=>a-b);
   const ref=quant(fabric,.75),low=quant(fabric,.30);
   const ratio=ref>=32&&locks.length>=24?clamp(lin[quant(locks,.75)]/Math.max(.02,lin[ref]),.06,1.6):1;
   const shadow=[],lit=[];
   for(let i=0;i<fg.length;i++)if(fg[i]&&cls[i]===4){
     const k=p.k[i],group=k<=low?shadow:k>=ref?lit:null;
     if(!group||k<12||k>=245)continue;
     const j=4*i;
     group.push([p.d[j]-p.d[j+1],p.d[j+2]-p.d[j+1]]);
   }
   let response=null;
   if(ref-low>=52&&lit.length>=24&&shadow.length>=24){
     const cast=group=>[0,1].map(c=>quant(group.map(v=>v[c]).sort((a,b)=>a-b),.5));
     const a=cast(shadow),b=cast(lit);
     const spread=Math.hypot(...b);
     const shared=(a[0]*b[0]+a[1]*b[1])/Math.max(1,spread);
     const strength=clamp((spread-10)/20)*clamp(1-shared/Math.max(1,spread*low/ref));
     if(strength>.08)response={strength,low:low/255,high:ref/255,red:clamp(a[0],-16,16)/255,blue:clamp(a[1],-16,16)/255};
   }
   const mask=response?Float32Array.from(cls,c=>c===1||c===4?1:0):null;
   // The "other" label can include stray background highlights. Use
   // midtones instead of the hair highlight statistic and keep skin intact.
   let accessory=1;
   if(extras.length>=64&&garment.length>=64){
     const mid=a=>lin[quant(a.sort((x,y)=>x-y),.5)];
     const base=mid(garment);
     if(base>.03)accessory=clamp(mid(extras)/base,.25,1);
   }
   const albedo=ratio!==1||accessory!==1?Float32Array.from(hair,(v,i)=>{
     if(cls[i]===2||cls[i]===3)return 1;
     return clamp(1+v*(ratio-1)+other[i]*(accessory-1),.06,1.6);
   }):null;
   return {albedo,ratio,accessory,response,mask};
 }
 function estimate(grid,seg,sample,rect,floorStudy=false,measurement=sample){
   if(!grid||!seg?.masks?.[4]||!seg.rect||!rect||grid.rect.some((v,i)=>v!==rect[i]))return null;
   const {width:w,height:h}=sample,{dw,dh,sm}=grid;
   if(Math.min(w,h)<24||Math.min(dw,dh)<5)return null;
   const [l,t,r,b]=rect,[sl,st,sr,sb]=seg.rect;
   if(sl>l||st>t||sr<r||sb<b)return null;
   const n=w*h,fg=new Uint8Array(n),cls=new Uint8Array(n),z=new Float32Array(n);
   const hair=floorStudy?new Float32Array(n):null,other=floorStudy?new Float32Array(n):null;
   let count=0,identified=0,left=w,right=0,top=h,bottom=0;
   for(let y=0;y<h;y++)for(let x=0;x<w;x++){
     const i=y*w+x,u=(x+.5)/w,v=(y+.5)/h;
     const sx=Math.floor((l+u*(r-l)-sl)*seg.w/(sr-sl)),sy=Math.floor((t+v*(b-t)-st)*seg.h/(sb-st));
     const j=sx+sy*seg.w;
     if(seg.masks[0][j]>=182)continue;
     if(floorStudy){
       hair[i]=(seg.masks[1]?.[j]||0)/255;
       other[i]=(seg.masks[5]?.[j]||0)/255;
     }
     let d=sm[clamp(Math.floor(v*dh),1,dh-2)*dw+clamp(Math.floor(u*dw),1,dw-2)];
     if(floorStudy){
       // Smooth depth sampling within each surface, without bridging
       // foreground/background jumps at the edge of a garment.
       const fx=clamp(u*dw-.5,1,dw-2),fy=clamp(v*dh-.5,1,dh-2);
       const ix=Math.floor(fx),iy=Math.floor(fy);
       let sum=0,weight=0;
       for(let j=0;j<=1;j++)for(let k=0;k<=1;k++){
         const q=sm[(iy+j)*dw+ix+k];
         if(Math.abs(q-d)>.095)continue;
         const f=(1-Math.abs(fx-ix-k))*(1-Math.abs(fy-iy-j));
         sum+=f*q;weight+=f;
       }
       if(weight>0)d=sum/weight;
     }
     if(!Number.isFinite(d))continue;
     fg[i]=seg.masks[0][j]<128?1:2;z[i]=d;
     for(let c=1;c<=4;c++)if(seg.masks[c][j]>Math.max(55,cls[i]?seg.masks[cls[i]][j]:0))cls[i]=c;
     if([1,4].includes(cls[i])&&seg.masks[cls[i]][j]>150)identified++;
   }
   // Grow only out of confident semantic seeds, within three connected
   // pixels on the same depth surface. Reject isolated fragments.
   const visited=new Uint8Array(n);
   for(let i=0;i<n;i++)if(fg[i]===1&&!visited[i]){
     const queue=[i];visited[i]=1;
     for(let a=0;a<queue.length;a++){
       const k=queue[a],x=k%w;
       for(const j of [k-w,k+w,x?k-1:-1,x<w-1?k+1:-1]){
         if(!fg[j]||visited[j]||Math.abs(z[j]-z[k])>.095)continue;
         if(fg[j]>1&&fg[k]>=4)continue;
         if(fg[j]>1)fg[j]=fg[k]+1;
         visited[j]=1;queue.push(j);
       }
     }
     if(queue.length>=Math.max(8,n*.004))for(const k of queue)visited[k]=2;
   }
   for(let i=0;i<n;i++){
     fg[i]=Number(visited[i]===2);
     if(!fg[i])continue;
     const x=i%w,y=Math.floor(i/w);
     left=Math.min(x,left);right=Math.max(x,right);top=Math.min(y,top);bottom=Math.max(y,bottom);count++;
   }
   if(count<n*.025||count>n*.94||identified<Math.max(5,n*.001)||bottom-top<10)return null;

   const inside=(x,y)=>x>=0&&x<w&&y>=0&&y<h&&fg[y*w+x];
   const vertices=[],triangles=[],groups=new Map(),cx=(left+right)/2;
   function add(name,i){
     if(!groups.has(name))groups.set(name,new Set());
     const x=Math.floor((i%w+.5)*measurement.width/w);
     const y=Math.floor((Math.floor(i/w)+.5)*measurement.height/h);
     groups.get(name).add((y*measurement.width+x)*4);
   }
   // Under floor lighting a coherent dark-to-light transition can be
   // the ridge of a fold. Fit a shallow convex crease only on connected
   // cloth. The reverse transition forms the corresponding trough.
   const crease=new Float32Array(n);
   if(floorStudy){
     const luma=prepare(sample).k;
     const reach=clamp(round(h*.05),2,12);
     for(let y=reach;y<h-reach;y++)for(let x=1;x<w-1;x++){
       const i=y*w+x;
       if(!fg[i]||cls[i]!==4)continue;
       let sum=0;
       for(let r=1;r<=reach;r++){
         let votes=0,contrast=0;
         for(let u=x-1;u<=x+1;u++){
           const a=(y-r)*w+u,b=(y+r)*w+u;
           if(!fg[a]||!fg[b]||cls[a]!==4||cls[b]!==4||Math.abs(z[b]-z[a])>.14)continue;
           const grad=luma[b]-luma[a];
           if(Math.abs(grad)>32){contrast+=grad;votes++}
         }
         if(votes>=2)sum+=Math.sign(contrast)*clamp((Math.abs(contrast)/votes-32)/92);
       }
       crease[i]=.12*sum/reach;
     }
   }
   const distance=2.12,span=Math.tan(49*Math.PI/360);
   for(let y=0;y<h;y++)for(let x=0;x<w;x++){
     const i=y*w+x;
     if(!fg[i]){
       vertices.push(0,0,0);
       if(y<h*.90)add(x<w/2?'左背景':'右背景',i);
       continue;
     }
     let sum=0,total=0,ridge=0;
     for(let j=-1;j<=1;j++)for(let k=-1;k<=1;k++)if(inside(x+k,y+j)){
       const d=z[i+j*w+k],weight=1/(1+25*Math.abs(d-z[i]));
       sum+=weight*d;total+=weight;ridge+=weight*crease[i+j*w+k];
     }
     // A shallow rounded boundary gives the outer contour a side-facing normal.
     const edge=!inside(x-1,y)||!inside(x+1,y)||!inside(x,y-1)||!inside(x,y+1);
     const depth=.36*(sum/total-.5)-(edge?(floorStudy?.019:.045):0)+(cls[i]===4?ridge/total:0);
     const scale=(distance-depth)*span/h;
     vertices.push((2*x+1-w)*scale,.94+(h-2*y-1)*scale,depth);
     if(cls[i]===3)add('面部',i);
     if(cls[i]===4)add('服装',i);
     if(y<top+.32*(bottom-top)&&(cls[i]===1||!inside(x,y-2)))add('头肩',i);
     if(!inside(x+(x<cx?-2:2),y)&&y<top+.8*(bottom-top))add(x<cx?'左轮廓':'右轮廓',i);
   }

   function triangle(i,j,k){
     if(!fg[i]||!fg[j]||!fg[k])return;
     if(Math.max(z[i],z[j],z[k])-Math.min(z[i],z[j],z[k])<.15)triangles.push(i,j,k);
   }
   for(let y=0;y<h-1;y++)for(let x=0;x<w-1;x++){
     const i=y*w+x;
     triangle(i,i+w,i+1);triangle(i+1,i+w,i+w+1);
   }
   if(triangles.length<count)return null;
   for(const [name,ids] of groups)groups.set(name,[...ids]);
   const garment=!floorStudy&&groups.has('服装')?Float32Array.from(cls,(v,i)=>fg[i]&&v===4?1:0):null;
   const skin=garment?Float32Array.from(cls,(v,i)=>fg[i]&&v===3?1:0):null;
   // Hair fibres near the silhouette transmit light from behind. Fade the
   // response inwards, never assigning it to skin or clothing vertices.
   const fringe=skin?new Float32Array(n):null;
   const rimBand=skin?new Float32Array(n):null;
   const rimLift=skin?new Float32Array(n):null;
   const rimGap=skin?new Float32Array(n):null;
   const cheek=skin?new Float32Array(n):null;
   if(cheek){
     const xs=[];
     for(let i=0;i<n;i++)if(skin[i])xs.push(i%w);
     if(xs.length>=64){
       xs.sort((a,b)=>a-b);
       const lo=xs[Math.floor(.02*xs.length)],hi=xs[Math.floor(.98*xs.length)];
       const mid=(lo+hi)/2,half=(hi-lo)/2;
       if(half>=4)for(let i=0;i<n;i++)if(skin[i]){
         const x=i%w,y=Math.floor(i/w),u=clamp((x-mid)/half,-1,1),a=Math.abs(u);
         if(a<=.15)continue;
         let safe=true;
         for(let dy=-1;dy<=1&&safe;dy++)for(let dx=-1;dx<=1;dx++){
           if(inside(x+dx,y+dy)&&cls[i+dy*w+dx]===4)safe=false;
         }
         if(safe)cheek[i]=Math.sign(u)*(a-.15)/.85;
       }
     }
   }
   if(fringe){
     // A depth discontinuity may leave an isolated segmentation sample
     // beyond the last drawable vertex. Never bridge the depth jump.
     const linked=new Uint8Array(n);
     for(const v of triangles)linked[v]=1;
     const reach=Math.max(3,Math.round((right-left)*.12));
     for(let i=0;i<n;i++)if(fg[i]){
       const x=i%w,y=Math.floor(i/w),side=x<cx?-1:1;
       let d=1;
       while(d<=reach&&inside(x+d*side,y))d++;
       if(cls[i]===1)fringe[i]=side*clamp((reach+1-d)/(reach-1));
       // Narrower grazing band across the hairline, ear and jaw. Protect
       // clothing and keep both edges out of the cheek exposure adjustment.
       // Expanding a silhouette vertex also moves its incident triangles.
       // Do not expand across a shared skin/clothing boundary.
       if(cls[i]===4||d>3)continue;
       let extend=true;
       for(let dy=-1;dy<=1&&extend;dy++)for(let dx=-1;dx<=1;dx++){
         if(inside(x+dx,y+dy)&&cls[i+dy*w+dx]===4)extend=false;
       }
       rimBand[i]=side*(extend&&d===1?1:Math.min(.8,(4-d)*.4));
       if(extend&&skin[i]&&d===2&&linked[i]&&!linked[i+side])rimGap[i]=side;
       if(extend&&cls[i]===1&&!inside(x,y-1)&&inside(x,y+1))rimLift[i]=1;
       else if(extend&&skin[i]&&d>1&&linked[i]&&linked[i+side]&&!inside(x,y+1)&&inside(x,y-1))rimLift[i]=-1;
     }
   }
   return {rimBand,rimLift,rimGap,cheek,fringe,skin,vertices,triangles,groups,garment,finish:floorStudy?materials(sample,fg,cls,hair,other):null};
 }
 // Use within-region light gradients to attenuate the effect of dark fabric
 // and hair. Include the red and blue offsets for coloured rims and backdrop.
 function regions(surface,view,target){
   const {width:w,height:h}=target;
   const groups=[];
   for(const [name,points] of surface.groups){
     const indices=points.filter(j=>view.foreground(j)!==name.endsWith('背景'));
     if(indices.length<6)continue;
     const mx=indices.reduce((n,j)=>n+j/4%w,0)/indices.length;
     const my=indices.reduce((n,j)=>n+Math.floor(j/4/w),0)/indices.length;
     function stats(image){
       const d=image.data;
       let r=0,b=0,l=0,dx=0,dy=0,nx=0,ny=0;
       for(const j of indices){
         const y=.213*d[j]+.715*d[j+1]+.072*d[j+2];
         l+=y;r+=d[j]-d[j+1];b+=d[j+2]-d[j+1];
         if(j/4%w>=mx){dx+=y;nx++}
         if(Math.floor(j/4/w)>=my){dy+=y;ny++}
       }
       const n=indices.length;
       const delta=(s,k)=>k>=2&&n-k>=2?s/k-(l-s)/(n-k):0;
       return [l/n,delta(dx,nx),delta(dy,ny),r/n,b/n];
     }
     const ref=stats(target);
     groups.push(image=>{
       const e=stats(image).map((v,i)=>Math.abs(v-ref[i]));
       const cast=name.includes('背景')||name.includes('轮廓');
       const error=.2*e[0]+.24*(e[1]+e[2])+(cast?.24:.09)*(e[3]+e[4]);
       return {name,error,count:indices.length};
     });
   }
   return image=>{
     const rows=groups.map(f=>f(image));
     const weight=r=>Math.min(1,r.count/24);
     return {rows,error:rows.reduce((n,r)=>n+weight(r)*r.error,0)/Math.max(.01,rows.reduce((n,r)=>n+weight(r),0))};
   };
 }
 // Re-render the selected geometry. Keep the numerical result and its
 // image intact so that a later model pass sees exactly the same control.
 async function receivers({surface,view,stage,best,target,meter,grid,signal}){
   const {plan,reflect}=best;
   const render=(camera,p)=>camera.render(plan,reflect,p);
   const measure=regions(surface,view,target);
   const initial=render(view,null),before=measure(initial);
   const flux=view.flux();
   if(Math.max(...flux)<.01)return null;
   const luminance=(img,j)=>.213*img.data[j]+.715*img.data[j+1]+.072*img.data[j+2];
   const names=['左背景','右背景','服装'];
   const ids=names.map(n=>(surface.groups.get(n)||[]).filter(j=>view.foreground(j)===(n==='服装')));
   if(ids.some(a=>a.length<20))return null;
   const mean=(img,a)=>a.reduce((s,j)=>s+luminance(img,j),0)/a.length;
   const error=(img,a)=>a.reduce((s,j)=>s+Math.abs(luminance(img,j)-luminance(target,j)),0)/a.length;
   const summarize=(img,m)=>names.map((name,i)=>({name,target:mean(target,ids[i]),rendered:mean(img,ids[i]),
     mae:error(img,ids[i]),region:m.rows.find(q=>q.name===name).error}));
   const base=summarize(initial,before);
   let profile={},probes=0;
   for(const [kind,which] of [['wall',[0,1]],['cloth',[2]]]){
     const points=which.flatMap(i=>ids[i]);
     const y=mean(target,points);
     // One chromaticity per material, without photo textures or per-pixel
     // illumination. Divide out the measured colour of the incident light.
     const raw=[0,1,2].map(k=>points.reduce((s,j)=>s+lin[target.data[j+k]],0)/points.length/Math.max(.02,flux[k]));
     const tint=raw.map(v=>clamp(v/Math.max(.001,...raw),.25,1));
     let choice=null;
     for(const gain of [.12,.25,.45,.7,1,1.3]){
       await new Promise(r=>setTimeout(r,0));signal.throwIfAborted();
       let low=0,high=1;
       for(let n=0;n<9;n++){
         const bounce=n===0?0:(low+high)/2;
         const test={...profile,[kind]:{gain,bounce,tint}};
         const preview=render(view,test);probes++;
         const avg=mean(preview,points);
         if(avg<y)low=bounce;else high=bounce;
         const detail=measure(preview),stats=summarize(preview,detail);
         const score=which.reduce((s,i)=>s+stats[i].region+.35*stats[i].mae+.12*Math.abs(stats[i].rendered-stats[i].target),0);
         if((!choice||score<choice.score)&&which.every(i=>stats[i].region<base[i].region&&stats[i].mae<base[i].mae)){
           choice={score,test};
         }
         if(!n&&avg>=y)break;
       }
     }
     if(choice)profile=choice.test;
   }
   const floors=profile.wall&&profile.cloth?[.25,.5,.75,1]:[];
   const faceIds=(surface.groups.get('面部')||[]).filter(j=>view.foreground(j));
   if(faceIds.length<6)return null;
   const faceStats=img=>[mean(target,faceIds),mean(img,faceIds),error(img,faceIds)];
   const skin=faceStats(initial),faceRegion=m=>m.rows.find(q=>q.name==='面部')?.error;
   if(!Number.isFinite(faceRegion(before)))return null;
   const scaled=(p,x)=>({...p,bounce:Math.min(1,p.bounce*x)});
   let selected=null;
   for(const floor of floors){
     await new Promise(r=>setTimeout(r,0));signal.throwIfAborted();
     for(const wall of [.85,1,1.15])for(const cloth of [.8,1,1.2]){
       const test={wall:scaled(profile.wall,wall),cloth:scaled(profile.cloth,cloth),floor:scaled(profile.wall,floor)};
       const image=render(stage,test),finalGrid=grid(image);probes++;
       if(finalGrid>=best.globalError)continue;
       const face=meter.score(image);
       if(face.parts.some((q,i)=>q.rendered!==best.portrait.parts[i].rendered))continue;
       // A front-only depth mesh lacks the back of the head. Allow a
       // small garment return on underlit skin only, weakest first.
       for(const scatter of skin[1]<skin[0]?[0,.015,.04,.09,.16]:[0]){
         test.cloth.scatter=scatter;
         const preview=render(view,test),detail=measure(preview),visible=faceStats(preview);
         if(faceRegion(detail)>faceRegion(before)||visible[2]>skin[2]||
            Math.abs(visible[1]-skin[0])>Math.abs(skin[1]-skin[0]))continue;
         const after=summarize(preview,detail);
         if(detail.error>=before.error||after.some((q,i)=>q.region>=base[i].region||q.mae>=base[i].mae))break;
         const score=finalGrid+detail.error+after.reduce((s,q)=>s+.14*Math.abs(q.rendered-q.target)+.1*q.mae,0);
         if(!selected||score<selected.score){
           selected={profile:test,score,before:base,after,gridBefore:best.globalError,gridAfter:finalGrid,
             face:face.error,parts:face.parts,preview,image,detail,visible:[skin,visible],
             faceRegion:[faceRegion(before),faceRegion(detail)]};
         }
         break;
       }
     }
   }
   // In a close crop the depth mesh can interpret a face as a torso-sized
   // receiver. Keep the camera projection, lamp solution and garment fit fixed.
   const previous=selected?.visible[1]??skin;
   const frame=plan.some(l=>l.role==='主灯')&&faceIds.length>=64&&previous[0]-previous[1]>=20&&headFrame(surface);
   // Failure to improve the standard mannequin must not prevent a
   // skin-only correction. Leave all original materials intact in that case.
   const baseFit=selected??{profile:{},before:base,after:base,gridBefore:best.globalError,gridAfter:best.globalError,
     face:best.portrait.error,parts:best.portrait.parts,preview:initial,image:best.image,detail:before};
   // A small scalar accounts for the proxy's neutral skin reflectance.
   // Require a better brightness match and preserve the actual RGB samples,
   // including antialiased boundaries, rather than only comparing averages.
   const unchanged=img=>ids.every(group=>group.every(i=>{
     const a=img.data,b=baseFit.preview.data;
     return a[i]===b[i]&&a[i+1]===b[i+1]&&a[i+2]===b[i+2];
   }));
   if(frame){
     let low=.65,high=1.5,gap=Math.abs(previous[0]-previous[1]);
     for(let n=0;n<10;n++){
       if(n%4===0)await new Promise(r=>setTimeout(r,0));
       signal.throwIfAborted();
       const gain=n?(low+high)/2:1;
       const profile={...baseFit.profile,face:{frame,gain}};
       const preview=render(view,profile),visible=faceStats(preview);probes++;
       if(visible[1]<visible[0])low=gain;else high=gain;
       const delta=Math.abs(visible[0]-visible[1]);
       if(delta>=gap||visible[2]>=previous[2])continue;
       const detail=measure(preview);
       if(faceRegion(detail)>=faceRegion(baseFit.detail)||detail.error>=baseFit.detail.error||!unchanged(preview))continue;
       gap=delta;
       selected={...baseFit,profile,preview,detail,visible:[skin,visible],priorSkin:previous,
         faceRegion:[faceRegion(before),faceRegion(detail)]};
     }
   }
   // For dual-rear-only portraits (no frontal key), a flat front depth mesh
   // misses wrap lighting from broad side-rear softboxes across the cheeks.
   if(!frame&&selected&&surface.cheek&&!plan.some(l=>l.role==='主灯')&&faceIds.length>=64&&previous[0]-previous[1]>=15){
     const control=selected;
     const powers=view.rimPower();
     if(powers.every(p=>Math.max(...p)>.01)){
       const cheek=[[0,0,0],[0,0,0]],cheekPow=[1.8,1.8];
       const baseFace=control.visible[1],baseFaceErr=faceRegion(control.detail);
       const clippedFace=img=>faceIds.reduce((n,j)=>n+(luminance(img,j)>245),0);
       const darkFace=img=>faceIds.reduce((n,j)=>n+(luminance(target,j)-luminance(img,j)>60),0);
       const baseClip=clippedFace(control.preview);
       let ok=true;
       for(const i of [0,1]){
         const side=i?1:-1;
         const pts=faceIds.filter(j=>surface.cheek[j/4]*side>.08);
         if(pts.length<16){ok=false;break}
         const raw=powers[i].map((p,k)=>clamp(pts.reduce((s,j)=>
           s+lin[target.data[j+k]]-lin[control.preview.data[j+k]],0)/pts.length/Math.max(.02,p),0,3));
         const peak=Math.max(...raw);
         if(peak<.01){ok=false;break}
         let bestSide=null;
         for(const exp of [.7,1,1.35,1.8,2.3]){
           cheekPow[i]=exp;
           for(const gain of [.25,.45,.65,.85,1.05,1.3,1.6,2,2.5]){
             cheek[i]=raw.map(v=>v*gain);
             const preview=render(view,{...control.profile,cheek,cheekPow});probes++;
             if(!unchanged(preview)||clippedFace(preview)>baseClip)continue;
             const sideMae=error(preview,pts),sideGap=Math.abs(mean(preview,pts)-mean(target,pts));
             const score=sideMae+.35*sideGap+30*darkFace(preview)/faceIds.length;
             if(!bestSide||score<bestSide.score)bestSide={score,weight:cheek[i],exp};
           }
           await new Promise(r=>setTimeout(r,0));signal.throwIfAborted();
         }
         if(!bestSide){ok=false;break}
         cheek[i]=bestSide.weight;cheekPow[i]=bestSide.exp;
       }
       if(ok){
         const profile={...control.profile,cheek,cheekPow};
         const preview=render(view,profile),detail=measure(preview),visible=faceStats(preview);probes++;
         if(Math.abs(visible[1]-visible[0])<Math.abs(baseFace[1]-baseFace[0])&&
            visible[2]<baseFace[2]&&faceRegion(detail)<baseFaceErr&&detail.error<control.detail.error&&
            clippedFace(preview)<=baseClip&&unchanged(preview)){
           selected={...control,profile,preview,detail,visible:[skin,visible],priorSkin:previous,
             faceRegion:[faceRegion(before),faceRegion(detail)]};
         }
       }
     }
   }
   // Fit hair with independent rear emitters after material/close-up passes.
   // Compare against both the bare material result and the current fit.
   if(selected&&surface.fringe){
     const control=selected;
     const powers=view.rimPower();
     const sameFace=img=>faceIds.every(j=>[0,1,2].every(k=>img.data[j+k]===control.preview.data[j+k]));
     const fringe=[[0,0,0],[0,0,0]],sides=[];
     for(const [i,name] of ['左轮廓','右轮廓'].entries()){
       const pts=(surface.groups.get(name)||[]).filter(j=>view.foreground(j));
       const hair=pts.filter(j=>surface.fringe[j/4]*(i?1:-1)>.5);
       const value=m=>m.rows.find(q=>q.name===name)?.error;
       if(hair.length<8||Math.max(...powers[i])<.01)break;
       const raw=powers[i].map((v,k)=>hair.reduce((s,j)=>s+lin[target.data[j+k]],0)/hair.length/Math.max(.01,v));
       const tint=raw.map(v=>clamp(v/Math.max(.001,...raw),.1,1));
       const start=value(control.detail),limit=Math.min(start,value(baseFit.detail));
       const initialMae=error(control.preview,pts);
       let choice=null;
       for(const gain of [.05,.1,.2,.3,.4,.5,.6,.7,.8,.9,1,1.15,1.3,1.5,1.75,2]){
         fringe[i]=tint.map(x=>x*gain);
         const preview=render(view,{...control.profile,fringe});probes++;
         const detail=measure(preview),region=value(detail),mae=error(preview,pts);
         if(region>=limit||mae>=initialMae||!unchanged(preview)||!sameFace(preview))continue;
         const score=region+.2*mae;
         if(!choice||score<choice.score)choice={score,region,mae,weight:fringe[i]};
       }
       if(!choice)break;
       fringe[i]=choice.weight;
       sides.push({name,start,limit,initialMae,pts,value});
       await new Promise(r=>setTimeout(r,0));signal.throwIfAborted();
     }
     if(sides.length===2){
       const profile={...control.profile,fringe};
       const preview=render(view,profile),detail=measure(preview);probes++;
       const contours=sides.map(({name,start,limit,initialMae,pts,value})=>
         ({name,start,limit,initialMae,error:value(detail),mae:error(preview,pts)}));
       if(detail.error<control.detail.error&&unchanged(preview)&&sameFace(preview)&&
          contours.every(q=>q.error<q.limit&&q.mae<q.initialMae)){
         selected={...control,profile,preview,detail,contours};
       }
     }
   }
   if(selected?.contours&&surface.rimBand){
     const original=selected;
     const edges=original.contours.map(({name},i)=>{
       const points=surface.groups.get(name).filter(j=>view.foreground(j));
       const deficit=mean(target,points)-mean(original.preview,points);
       return {name,i,points,deficit};
     }).sort((a,b)=>b.deficit-a.deficit);
     const [{name,i,points,deficit},other]=edges;
     const power=view.rimPower()[i],reference=Math.max(...power);
     const side=i?1:-1;
     const eligible=points.filter(j=>surface.rimBand[j/4]*side>.5);
     const skinEdge=eligible.filter(j=>surface.skin[j/4]),outer=eligible.filter(j=>!surface.skin[j/4]);
     if(deficit>20&&deficit>other.deficit+10&&reference>.01&&skinEdge.length>=8&&outer.length>=8){
       // Estimate one spectral response per material from aggregate missing
       // linear light. Never sample the source image in the live shader.
       const missing=a=>power.map((p,k)=>clamp(a.reduce((s,j)=>
         s+lin[target.data[j+k]]-lin[original.preview.data[j+k]],0)/a.length/Math.max(.02,p),0,3));
       const patch={skin:missing(skinEdge),outer:missing(outer)};
       const oppositeUnchanged=img=>other.points.every(j=>[0,1,2].every(k=>img.data[j+k]===original.preview.data[j+k]));
       const region=m=>m.rows.find(q=>q.name===name).error;
       // No change to the opposite rim or to the existing material fit.
       // A pixel over 60 levels below its own target is
       // counted separately so a low mean cannot conceal a dark patch.
       const isDark=(img,j)=>luminance(target,j)-luminance(img,j)>60;
       const dark=img=>points.reduce((n,j)=>n+isDark(img,j),0);
       const clipped=img=>points.reduce((n,j)=>n+(luminance(img,j)>245),0);
       const darkBefore=dark(original.preview);
       const targetMean=mean(target,points);
       let bestScore=Infinity;
       async function balanceFace(params){
         // Redistribute only the brighter interior skin response. Keep
         // its mean at the measured target even after lifting the rim.
         let low=0,high=.6,closest;
         for(let n=0;n<15;n++){
           if(n%5===0)await new Promise(r=>setTimeout(r,0));
           signal.throwIfAborted();
           const balance=(low+high)/2;
           const rimDetail={...params,balance};
           const profile={...original.profile,rimDetail};
           const preview=render(view,profile),visible=faceStats(preview);probes++;
           const delta=visible[1]-visible[0];
           if(delta<0)high=balance;else low=balance;
           if(!closest||Math.abs(delta)<closest.gap)closest={profile,visible,preview,gap:Math.abs(delta)};
         }
         return closest;
       }
       function consider(control,{profile,visible,preview,gap}){
         const face=control.visible[1],limit=control.contours[i];
         const detail=measure(preview),mae=error(preview,points),e=region(detail);
         const rendered=mean(preview,points),darkAfter=dark(preview);
         const previous=control.rimLight;
         const meanGap=Math.abs(rendered-targetMean);
         const darkLimit=previous?.darkAfter??darkBefore;
         if(gap>Math.abs(face[1]-face[0])||visible[2]>face[2]||faceRegion(detail)>faceRegion(control.detail)||
            detail.error>=control.detail.error||e>=limit.error||mae>=limit.mae||
            meanGap>=(previous?Math.abs(previous.rendered-targetMean):deficit)||
            (darkLimit?darkAfter>=darkLimit:darkAfter>0)||clipped(preview)>clipped(control.preview)||
            !oppositeUnchanged(preview)||!unchanged(preview))return;
         if(previous&&points.some(j=>isDark(preview,j)&&!isDark(control.preview,j)))return;
         const score=e+mae+.4*meanGap+120*darkAfter/points.length;
         if(score>=bestScore)return;
         bestScore=score;
         const contours=original.contours.map((q,k)=>i===k?{...q,error:e,mae}:q);
         selected={...original,profile,preview,detail,contours,visible:[skin,visible],
           faceRegion:[faceRegion(before),faceRegion(detail)],
           rimLight:{name,targetMean,prior:targetMean-deficit,rendered,darkBefore,darkAfter,count:points.length}};
       }
       // Half a grid cell at unit depth in the photo camera.
       const span=Math.tan(49*Math.PI/360)/target.height;
       for(const gain of [.9,1.1,1.25,1.35,1.45]){
         const scale=v=>v*gain;
         consider(original,await balanceFace({side,reference,span,
           skin:patch.skin.map(scale),outer:patch.outer.map(scale)}));
       }
       // Revisit residual underexposure next to an unreferenced vertex,
       // even when below the 60-level threshold. Keep the accepted fit as
       // the stricter control for this pass.
       const control=selected;
       const darkGap=j=>surface.rimGap?.[j/4]===side&&luminance(target,j)-luminance(control.preview,j)>25;
       if(control.rimLight&&points.some(darkGap)){
         const prior=control.profile.rimDetail;
         // Search material response, not emitter power. Resolve the outer
         // response against the measured mean before balancing the face.
         for(const gain of [1,1.03,1.06,1.09]){
           const params={...prior,closeGap:true,skin:prior.skin.map(x=>x*gain)};
           let lo=.8,hi=1.1,closest=Infinity,outerFit;
           for(let step=0;step<8;step++){
             signal.throwIfAborted();
             const scale=(lo+hi)/2;
             params.outer=prior.outer.map(x=>x*scale);
             const img=render(view,{...control.profile,rimDetail:params});probes++;
             const delta=mean(img,points)-targetMean;
             if(delta>0)hi=scale;else lo=scale;
             if(Math.abs(delta)<closest){closest=Math.abs(delta);outerFit=params.outer}
           }
           consider(control,await balanceFace({...params,outer:outerFit}));
         }
       }
     }
   }
   return selected&&{...selected,probes};
 }
 function headFrame({skin,vertices}){
   const axes=[[],[],[]];
   skin.forEach((v,i)=>{
     if(v)axes.forEach((a,k)=>a.push(vertices[3*i+k]));
   });
   const count=axes[0].length;
   if(count<64)return null;
   axes.forEach(a=>a.sort((x,y)=>x-y));
   // Trim stray segmentation pixels. The 0.305 m mannequin head includes
   // hair and chin, while the visible skin spans about 0.24 m.
   const height=axes[1][Math.floor(.98*count)]-axes[1][Math.floor(.02*count)];
   if(height<=.4)return null;
   return [...axes.map(a=>a[count>>1]),.24/height];
 }
 return {estimate,regions,receivers};
})();
