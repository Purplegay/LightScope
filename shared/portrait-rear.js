// SPDX-License-Identifier: GPL-3.0-only
// Infer a neutral rear source only when both margins of a single head are
// visible. The mask separates an illuminated wall from a thin silhouette.
const portraitRear=(()=>{
 function profile(p,mask,report){
   if(!mask?.masks?.[0]||report?.manual||report?.faces!==1||!report.points?.[1])return null;
   const [l,t,r,b]=mask.rect,w=r-l,h=b-t,[a,c]=report.points;
   const span=Math.hypot(a[0]-c[0],a[1]-c[1]);
   if(span<24||span<w*.13||span>w*.55)return null;
   const cx=(a[0]+c[0])/2,cy=(a[1]+c[1])/2;
   const bg=(x,y)=>mask.masks[0][Math.floor((y-t)*mask.h/h)*mask.w+Math.floor((x-l)*mask.w/w)]>168;
   const step=Math.max(1,Math.round(span/100));
   const sides=[-1,1].map(sign=>{
     const rows=[],edge=[],temple=[],cheek=[];
     let whites=0,total=0,colour=0;
     for(let i=-30;i<=46;i++){
       const y=Math.round(cy+i*span/20);
       if(y<t||y>=b)continue;
       const line=[];
       for(let x=sign<0?l:r-1;sign*(x-cx)>span*.42;x-=step*sign){
         const k=y*p.w+x;
         const j=4*k;
         line.push({y:p.k[k],wall:bg(x,y),chroma:Math.max(p.d[j],p.d[j+1],p.d[j+2])-Math.min(p.d[j],p.d[j+1],p.d[j+2])});
       }
       const cut=line.findIndex(s=>!s.wall);
       const width=Math.round(span/step*.06);
       if(cut<width||cut+width>=line.length)continue;
       const strip=line.slice(0,cut-Math.floor(width*.45));
       const mean=v=>v.reduce((s,q)=>s+q.y,0)/v.length;
       colour+=strip.filter(q=>q.chroma>48).length;
       whites+=strip.filter(q=>q.y>240).length;total+=strip.length;
       if(strip.length>=width*2){
         const outer=mean(strip.slice(0,width)),inner=mean(strip.slice(-width));
         rows.push({i,outer,inner,mean:mean(strip)});
       }
       // The thin ridge test below misses broad light wrapping around
       // the temples. Compare to both the wall and the face interior.
       const u=span/step;
       const start=sign<0?l:r-1;
       if(i>=-26&&i<=11&&cut>=width&&(cut+.8*u)*step<Math.abs(cx-start)){
         const band=(a,b)=>{
           let sum=0,n=0;
           for(let j=cut+Math.round(a*u);j<cut+Math.round(b*u);j++){
             sum+=p.k[y*p.w+start-sign*j*step];n++;
           }
           return sum/n;
         };
         const outer=band(-.05,0),inner=band(.17,.35),core=band(.6,.8);
         const peak=Math.max(...line.slice(cut-1,cut+Math.round(.13*u)).map(q=>q.y));
         if(i<=0)temple.push(peak>outer+30&&peak>inner+12&&peak>core+12);
         else cheek.push(inner-core);
       }
       if(i>22||i< -24)continue;
       let ridge=0,extent=0;
       for(let j=Math.max(width,cut-width);j<Math.min(line.length-width,cut+width);j++){
         const base=Math.max(line[j-width].y,line[j+width].y);
         if(line[j].y-base<=ridge)continue;
         ridge=line[j].y-base;
         extent=1;
         for(const dir of [-1,1]){
           for(let d=1;d<width&&line[j+d*dir].y>base+ridge*.5;d++)extent++;
         }
       }
       if(ridge>=34)edge.push({i,thickness:extent*step/span});
     }
     const avg=v=>Math.round(v.reduce((a,b)=>a+b,0)/Math.max(1,v.length));
     const bands=[-30,-14,2,18,34].map(k=>{
       const band=rows.filter(q=>q.i>=k&&q.i<k+16);
       return [band.length,avg(band.map(q=>q.mean)),avg(band.map(q=>q.inner-q.outer))];
     });
     return {bands,edge,temple,cheek,white:total?whites/total:0,valid:total>80&&colour<total*.25};
   });
   return sides;
 }
 function infer(sides,angle){
   if(!sides?.every(s=>s.valid))return null;
   // White walls lose all position information on clipping. In this case
   // use the axis as a low-confidence prior, never the brightest corner.
   if(sides.every(s=>s.white>.82))return {role:'背景',angle:180,clipped:true,height:12,dist:1.05,ev:.65,
     note:'两侧背景接近纯白，试用居中洗墙灯。白墙、过曝也可能产生此效果，具体方位不确定。'};
   // Compare rise against the upper wall on the SAME side. This removes
   // much of the lateral gradient due to spill from the key.
   const rise=sides.map(({bands})=>{
     const usable=bands.filter(([n])=>n>=4);
     if(usable.length<3||bands[0][0]<4)return 0;
     const base=bands[0][1],lower=bands.slice(3).filter(([n])=>n>=4);
     if(!lower.length||bands[2][1]<base-3)return 0;
     return Math.max(...lower.map(([,m])=>m-base));
   });
   if(Math.min(...rise)>30&&Math.max(...rise)>48&&sides.some(s=>s.bands.slice(3).some(([n,,d])=>n>=4&&d>5))){
     const dx=(rise[1]-rise[0])/(rise[0]+rise[1]);
     return {role:'背景',angle:(dx<0?-1:1)*(180-Math.round(Math.atan(Math.abs(dx)*.55)*180/Math.PI)),
       height:8,dist:1.55,ev:-.45,note:'两侧墙面向人物身后逐渐变亮，按亮度增量估算背景灯位置。'};
   }
   // On a rounded surface a grazing beam produces a sliver of apparent
   // width R(1-cos(theta)). Bilateral slivers favour a central rear source.
   const rims=sides.map(({edge})=>{
     const widths=edge.filter((e,k)=>edge[k+1]?.i-e.i<=2||e.i-edge[k-1]?.i<=2)
       .map(e=>e.thickness).sort((a,b)=>a-b);
     return {n:widths.length,thickness:widths[Math.floor(widths.length/2)]||0};
   });
   const shadow=angle<0?1:0;
   if(Math.abs(angle)<12||rims[shadow].n<12)return null;
   const dx=rims[1].n-rims[0].n;
   const offset=Math.acos(1-Math.min(.16,rims[shadow].thickness))*180/Math.PI;
   return {role:'轮廓',angle:(dx<0?-1:1)*(180-Math.round(Math.abs(dx)*offset/(rims[0].n+rims[1].n))),
     height:25,dist:1.7,ev:-.65,note:'暗侧轮廓有连续窄亮边，按亮边宽度和两侧分布估算后方轮廓光。'};
 }
 // A crown highlight on the side opposite the key can reveal a hair
 // light even without a bright ear or a full-height rim. Compare hair
 // with hair, requiring both a lateral reversal and local falloff.
 function hairLight(p,mask,report,angle){
   if(!mask.masks[1]||Math.abs(angle)<15)return null;
   const [a,c]=report.points,span=Math.hypot(a[0]-c[0],a[1]-c[1]);
   const cx=(a[0]+c[0])/2,cy=(a[1]+c[1])/2,side=-Math.sign(angle);
   const [l,t,r,b]=mask.rect,step=Math.max(1,Math.floor(span/90));
   function sample(sign,top){
     const v=[];
     for(let y=Math.max(t,Math.round(cy-span*top));y<Math.min(b,cy-span*(top-.4));y+=step){
       for(let x=Math.max(l,Math.round(cx-1.8*span));x<Math.min(r,cx+1.8*span);x+=step){
         if((x-cx)*sign<.48*span)continue;
         const j=Math.floor((y-t)*mask.h/(b-t))*mask.w+Math.floor((x-l)*mask.w/(r-l));
         if(mask.masks[1][j]>168)v.push(p.k[y*p.w+x]);
       }
     }
     if(v.length<Math.max(12,.025*(span/step)**2))return null;
     v.sort((a,b)=>a-b);
     return v[v.length>>1];
   }
   const top=sample(side,2.2),lit=sample(-side,2.2),mid=sample(side,1.8),low=sample(side,1.4);
   if([top,lit,mid,low].includes(null)||top<165||top-lit<25||top-mid<12||mid-low<15)return null;
   return {role:'背光',angle:side*135,height:42,dist:1.7,ev:-.75,
     note:'暗侧发顶比主灯侧更亮，向下逐渐变暗。试用侧后方发灯，具体角度不确定。'};
 }
 // A dark centre with broad lit cheeks suggests two rear softboxes.
 // With narrow edges and a lit centre, retain the separately measured key.
 function bilateral(sides){
   if(!sides?.every(s=>s.valid&&s.white<.25&&s.temple.length>=18&&s.cheek.length>=6))return null;
   const strong=sides.every(({temple})=>temple.filter(Boolean).length>=temple.length*.44);
   if(!strong)return null;
   const broad=sides.every(({cheek})=>cheek.filter(v=>v>40).length>=cheek.length*.6);
   return {role:'轮廓',pair:true,broad,angle:broad?110:135};
 }
 function detect(p,mask,report,key,lamps=[]){
   if(lamps.slice(1).some(l=>l.isRgb&&hexToLightMeta(l.hex).sat>.3))return null;
   if(!key||!['主灯','轮廓'].includes(key.role))return null;
   const sides=profile(p,mask,report);
   const pair=bilateral(sides);
   if(pair&&lamps.length<=3&&lamps.slice(1).every(l=>['背光','辅灯','轮廓'].includes(l.role))&&!lamps.some(l=>l.isRgb&&hexToLightMeta(l.hex).sat>.3))return pair;
   if(key.role!=='主灯')return null;
   const cue=infer(sides,key.angle);
   if(!cue&&sides?.every(s=>s.valid)&&lamps.length<=3&&lamps.some(l=>l.role==='辅灯')&&lamps.slice(1).every(l=>['辅灯','背光'].includes(l.role))){
     return hairLight(p,mask,report,key.angle);
   }
   // Clipping alone cannot distinguish a white wall from a lamp.
   if(cue?.clipped&&!lamps.some(l=>['背光','背景'].includes(l.role)))return null;
   return cue;
 }
 function apply(out,cue){
   if(!cue||out.lights.length>3||out.lights.slice(1).some(l=>(l.isRgb&&hexToLightMeta(l.hex).sat>.3)||!['背光','辅灯','轮廓'].includes(l.role)))return;
   if(cue.pair){
     const rims=[-1,1].map(sign=>({role:'轮廓',angle:sign*cue.angle,height:24,dist:1.65,ev:cue.broad?0:-.85,
       modifier:'八角柔光箱',...lightColorMeta([1,1,1]),linRgb:[1,1,1],
       note:cue.broad?'双侧面颊外亮内暗，试用两盏侧后柔光。':'双侧发缘有连续亮带，保留正面主灯，试用两盏侧后轮廓灯。'}));
     const front=out.lights[0];
     const modifier='束光筒/裸灯',{soft,spread}=modifierSpec(modifier);
     out.lights=cue.broad?rims:[{...front,modifier,soft,spread},...rims];
     out.mainAngle=out.lights[0].angle;
     return;
   }
   const lamp={...cue,...lightColorMeta([1,1,1]),linRgb:[1,1,1],
     modifier:cue.role==='背景'?'洗墙灯':'条形柔光箱'};
   if(cue.role==='背光'){
     const fill=out.lights.find(l=>l.role==='辅灯');
     if(!fill)return;
     lamp.modifier='束光筒/裸灯';
     out.lights=[out.lights[0],fill,lamp];
   }else out.lights=[out.lights[0],lamp];
 }
 function cost(cue,plan){
   if(!cue)return 0;
   if(cue.pair){
     return [-1,1].reduce((loss,side)=>{
       const rim=plan.find(l=>l.role==='轮廓'&&l.angle*side>90);
       if(!rim)return loss+48;
       return loss+Math.max(0,Math.abs(rim.angle*side-cue.angle)-4)+10*Math.max(0,-2.5-rim.ev);
     },0);
   }
   // Losing the observed receiving surface entirely costs more than
   // shifting a plausible emitter. Require two cues before treating a
   // clipped wall as illuminated (see detect). This is still a soft prior.
   let loss=48;
   for(const lamp of plan.slice(1)){
     if(lamp.role!==cue.role)continue;
     const gap=Math.abs((lamp.angle-cue.angle+540)%360-180);
     loss=Math.min(loss,.68*Math.max(0,gap-3)+5*Math.max(0,-2.5-lamp.ev));
   }
   return loss;
 }
 // Once the lamp count and azimuths are chosen, fit the exposure of
 // facial landmarks with fixed colours. Couple pitch with EV, since moving
 // a beam across a cheek also changes the incident intensity.
 async function expose(start,evaluate,preserves,pause){
   let best=start;
   const moves=[[0,0,0,.18],[0,0,0,-.18],[0,0,.12,0],[0,0,-.12,0]];
   for(const axis of [-6,6])for(const ev of [-.34,0,.34]){
     moves.push([axis,0,0,ev],[0,axis,0,ev],[0,0,0,ev,axis],[-axis,0,0,ev,axis]);
   }
   for(const scale of [1,.4,.15]){
     for(let i=0;i<Math.min(3,start.plan.length);i++){
       const seed=best.plan,lamp=seed[i];
       if(lightTarget(lamp)!=='主体'&&!(seed[0].role==='轮廓'&&lamp.role==='轮廓'))continue;
       await pause();
       for(const [pitch,yaw,d,exposure,elevation=0] of moves){
         const plan=seed.slice();
         const dist=lightDistance(lamp,i),next=+clamp(dist+d*scale,.85,3.2).toFixed(2);
         plan[i]={...lamp,height:clamp(lamp.height+elevation*scale,0,75),dist:next,ev:+clamp(lamp.ev+exposure*scale+2*Math.log2(next/dist),-5,2).toFixed(2),
           headPitch:clamp(headAngle(lamp,'headPitch')+Math.round(pitch*scale),-90,90),
           headYaw:clamp(headAngle(lamp,'headYaw')+Math.round(yaw*scale),-180,180)};
         const q=evaluate(plan);
         if(q.error<best.error-.001&&q.portrait.error<best.portrait.error&&q.zoneError<=start.zoneError+.1&&
           q.globalError<=start.globalError+1&&preserves(q,best))best=q;
       }
     }
   }
   return best;
 }
 // Re-meter after the last surface/aim pass. Keep azimuths, colours
 // and lamp roles fixed. Centre each axis on the last accepted render.
 async function finish(current,test,pause){
   const plan=current().plan;
   const wi=plan.findIndex(l=>l.role==='背景'&&l.returnSide);
   if(wi>=0){
     const wall=plan[wi];
     for(const returnAngle of [45,75,90,105,120]){
       await pause();
       // Compensate the diffuse share in quarter stops, then bracket it.
       for(const returnHeight of [0,15,30,45])for(const returnMix of [.2,.35,.5]){
         const ev=wall.ev+Math.round(-4*Math.log2(1-returnMix))/4;
         for(const d of [-.12,0,.12]){
           const trial=plan.slice();
           trial[wi]={...wall,returnAngle,returnHeight,returnMix,ev:+clamp(ev+d,-5,2).toFixed(2)};
           test(trial);
         }
       }
     }
   }
   for(const scale of [1,.35]){
     // Vary distance and elevation together, compensating direct
     // irradiance and trying both sides of the current exposure.
     const base=current().plan,key=base[0],d=lightDistance(key,0);
     for(const shift of [-.5,0,.5]){
       const dist=+clamp(d+shift*scale,.85,3.2).toFixed(2);
       for(const tilt of [-15,-5,5,15]){
         const height=+clamp(key.height+tilt*scale,0,75).toFixed(2);
         for(const delta of [-.45,0,.45]){
           const ev=+clamp(key.ev+1.15*Math.log2(dist/d)+delta*scale,-5,2).toFixed(2);
           test([{...key,dist,height,ev},...base.slice(1)]);
         }
       }
       await pause();
     }
     const seed=current().plan;
     for(let i=0;i<Math.min(3,seed.length);i++){
       if(lightTarget(seed[i])!=='主体'&&!seed[i].returnSide&&seed[0].role!=='轮廓')continue;
       await pause();
       const axes=seed[i].returnSide?[]:[['height',9,0,75],['headPitch',9,-65,65],['headYaw',10,-90,90],['dist',.36,.85,3.2]];
       axes.push(['ev',.18,-5,2]);
       for(const [k,step,lo,hi] of axes){
         const plan=current().plan,l=plan[i];
         const x=k==='dist'?lightDistance(l,i):k.startsWith('head')?headAngle(l,k):l[k];
         for(const sign of [-1,1]){
           const v=+clamp(x+sign*step*scale,lo,hi).toFixed(k==='dist'||k==='ev'?2:0);
           if(v===x)continue;
           for(const shift of k==='ev'?[0]:[0,-.38,.38]){
             const trial=plan.slice(),ev=k==='ev'?v:l.ev+shift*scale+(k==='dist'?1.15*Math.log2(v/x):0);
             trial[i]={...l,[k]:v,ev:+clamp(ev,-5,2).toFixed(2)};
             test(trial);
           }
         }
       }
     }
   }
 }
 return {detect,apply,cost,expose,finish};
})();
