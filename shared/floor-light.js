// SPDX-License-Identifier: GPL-3.0-only
// Image evidence is a hypothesis about light transport, not a lamp counter.
const floorLight=(()=>{
 function inspect(p,rect,hints,seg){
   const [l,t,r,b]=rect||[0,0,p.w,p.h],w=r-l,h=b-t;
   if(Math.min(w,h)<48)return null;
   const at=(u,v)=>Math.floor(t+v*h)*p.w+Math.floor(l+u*w);
   const bg=(u,v)=>{
     if(!seg?.masks?.[0])return null;
     const [x,y,X,Y]=seg.rect;
     const a=Math.floor((l+u*w-x)*seg.w/(X-x)),d=Math.floor((t+v*h-y)*seg.h/(Y-y));
     return a<0||d<0||a>=seg.w||d>=seg.h?null:seg.masks[0][d*seg.w+a]>145;
   };
   const mean=ids=>[0,1,2].map(c=>ids.reduce((s,i)=>s+lin[p.d[4*i+c]],0)/ids.length);
   // Look for a connected pool of light growing towards the floor.
   // Search the whole width, including the centre and both sides.
   const columns=[],wall=[],folds=[],upper=[];
   let edges=0,reverse=0;
   for(let x=0;x<80;x++){
     const u=(x+.5)/80;
     const strip=(a,n)=>Array.from({length:n},(_,i)=>at(u,(a+i+.5)/80));
     const avg=arr=>arr.reduce((s,i)=>s+p.k[i],0)/arr.length;
     const mid=strip(64,5);
     // Allow the floor to end just before the image boundary (frame or crop).
     for(const end of [80,79,78]){
       const low=strip(end-4,4),lift=avg(low)-avg(mid);
       const ramp=strip(64,end-64).map(i=>p.k[i]);
       const step=Math.max(...ramp.slice(1).map((v,i)=>Math.abs(v-ramp[i])));
       if(step<lift*.56&&bg(u,(end-2)/80)!==false&&lift>17&&avg(low)>126&&Math.min(...low.map(i=>p.k[i]))>avg(low)-25){
         columns.push({x,lift,low});break;
       }
     }
     for(let y=6;y<66;y++){
       const v=(y+.5)/80,i=at(u,v),mask=bg(u,v);
       const a=p.k[at(u,v-.056)],z=p.k[i],c=p.k[at(u,v+.056)];
       if((mask??(u<.18||u>.82))&&z>85&&Math.abs(a-z)+Math.abs(c-z)<17)wall.push(i);
       if(mask===true)continue;
       if(z>120&&z-a>50){edges++;folds.push(i);upper.push(at(u,v-.056))}
       if(a>120&&a-z>50)reverse++;
     }
   }
   const pools=[];
   for(const col of columns){
     if(!pools.length||pools.at(-1).at(-1).x<col.x-2)pools.push([]);
     pools.at(-1).push(col);
   }
   const strength=group=>group.reduce((s,c)=>s+c.lift,0);
   const pool=pools.filter(g=>g.length>=5).sort((a,b)=>strength(b)-strength(a))[0];
   if(!pool||pool.length>65||wall.length<35||edges<22||edges<reverse*.55)return null;
   const patch=mean(pool.flatMap(c=>c.low)),cloth=mean(folds),back=mean(wall);
   const angle=colorAngleDeg(cloth,back);
   if(angle>19||colorAngleDeg(patch,back)>25)return null;
   const u=pool.reduce((s,c)=>s+(c.x+.5)*c.lift,0)/strength(pool)/80;
   const tint=lightColorMeta(back);
   // Independent casts, a blown backlight and a rim brighter than the
   // adjacent background are counter-evidence, even with a bright floor.
   // Two separate dark bands crossing the same lit background over
   // multiple rows can be double cast shadows. Don't merge on colour alone.
   let pairedRows=0,previous=[];
   for(let y=8;y<65;y++){
     const v=(y+.5)/80;
     const bands=[];
     for(let x=4;x<76;x++){
       const u=(x+.5)/80;
       if(!(bg(u,v)??(u<.25||u>.75)))continue;
       const z=p.k[at(u,v)],a=p.k[at(u-.048,v)],b=p.k[at(u+.048,v)];
       if(x-(bands.at(-1)?.x??-10)>=5&&z>30&&Math.min(a,b)-z>36&&Math.abs(a-b)<18){
         const shade=mean([at(u,v)]),lit=mean([at(u-.048,v),at(u+.048,v)]);
         if(colorAngleDeg(shade,lit)>12)continue;
         const run=1+Math.max(0,...previous.filter(q=>Math.abs(q.x-x)<=2).map(q=>q.run));
         bands.push({x,run});
       }
     }
     previous=bands;
     const lengths=bands.map(q=>q.run).sort((a,b)=>b-a);
     if(lengths.length>=2)pairedRows=Math.max(pairedRows,lengths[1]);
   }
   const independent=pairedRows>=5||hints.some(q=>q.skinReturn||q.role==='背光'||colorAngleDeg(q.linRgb,back)>13||
     q.role==='轮廓'&&q.edgeContrast>18);
   const regions=[folds,upper,pool.flatMap(c=>c.low),wall].map(ids=>ids.map(i=>
     [(i%p.w+.5-l)/w,(Math.floor(i/p.w)+.5-t)/h]));
   return {u,tint,shade:mean(upper),angle,independent,regions,lift:strength(pool)/pool.length,cloth,back,patch};
 }
 function compare(p,rect,hints,seg,lights){
   const e=inspect(p,rect,hints,seg);
   if(!e)return null;
   const {u,tint,independent,lift,cloth,back,patch}=e;
   const direct=[{...lights[0]}];
   // The unknown studio is underdetermined. Start all competing plans
   // with the same neutral diffuse surfaces and a single camera exposure.
   const Y=rgb=>.2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
   const ratio=clamp(Y(back)/Math.max(.01,Y(patch)));
   const aspect=rect?(rect[2]-rect[0])/(rect[3]-rect[1]):p.w/p.h;
   const spread=c=>Math.max(...c)-Math.min(...c);
   const chroma=clamp(spread(patch)/Math.max(.08,spread(back))*.55,0,.2)*clamp((Y(patch)-.6)/.2);
   const profile={aspect,chroma,floor:.72,wall:.8,wallShift:clamp(2*ratio,0,1.35),
     cloth:clamp(.09+.26*Y(e.shade)/Math.max(.01,Y(cloth)),.09,.35),
     exposure:clamp(Math.log2(Math.max(.01,Y(back))/.022),0,5.25)};
   // Broad returns lose saturation through highlight compression.
   const source=lightColorMeta(back.map(v=>v**(1+.6*ratio)));
   const bounce=[{role:'主灯',angle:clamp(round((u-.5)*200),-86,86),height:22,dist:1.85,aimY:.1,
     headPitch:round(-22+18*ratio),headYaw:round((.5-u)*14),
     modifier:'八角柔光箱',soft:'柔光',spread:27,ev:1.5,...source,
     note:'灯头朝向地面，地板散射可同时提亮衣服下沿和墙面。角度与功率为试拍起点。'}];
   const multi=lights.length>1?lights.map(l=>({...l})):[...direct,
     {...tint,role:'背景',angle:u>.5?125:-125,height:20,ev:0,modifier:'洗墙灯'}];
   // Compare local colour directions without assuming scene exposure.
   // A direct subject light leaves the floor gradient unexplained.
   const mismatch=plan=>[patch,cloth,back].reduce((s,v)=>s+Math.min(...plan.map(l=>colorAngleDeg(v,lampColor(l)))),0)/3;
   // Compare observed casts here. The compensated source belongs only
   // to the renderer, where the camera will compress it again.
   const scores=[mismatch(direct)+lift/8,mismatch([tint]),mismatch(multi)];
   const prefer=!independent&&scores[1]<=scores[0]&&scores[1]<=scores[2]+3;
   return {direct,bounce,multi,scores,prefer,independent,lift,profile,regions:e.regions};
 }
 function summary(c){
   if(!c)return '';
   const reason=c.independent?'另有双重阴影、背光、亮边、皮肤反射或异色线索，保留原灯阵。':c.prefer?
     '地面局部变亮，衣服下沿与墙面色偏接近，推测为同一盏灯的地板反射。':'单灯反射对局部色偏的解释较弱，保留原灯阵。';
   return '<p class="rig-note">自动初估 · 可信度低<br>'+reason+'</p>'+
     (c.prefer&&studio3d?.available()?'<p>模拟假设 · 墙距 '+(2.4-c.profile.wallShift).toFixed(2)+' m，地面反射率 '+round(c.profile.floor*100)+'%，相机曝光补偿 +'+c.profile.exposure.toFixed(1)+' EV。仅供对照。</p>':'')+'<div class="grid">'+
     ['单灯直射','单灯＋反射',c.multi.length+' 灯'].map((name,i)=>'<span>'+name+'<br><b>'+c.scores[i].toFixed(1)+'</b></span>').join('')+
     '</div><small>线索偏差越低越好，比较局部色偏和地面亮度梯度。没有独立光源线索时，反射方案与多灯相差 3 分以内优先少灯。单张照片无法确定实际灯数。</small>';
 }
 function localErrors(regions,target){
   const {width:w,height:h}=target;
   const channels=img=>{
     const m=prepare(img);
     const avg=ids=>{
       const v=[0,0,0];
       for(const i of ids){
         v[0]+=m.k[i];v[1]+=m.d[4*i]-m.d[4*i+1];v[2]+=m.d[4*i+2]-m.d[4*i+1];
       }
       return v.map(x=>x/ids.length);
     };
     const samples=groups.map(avg);
     return samples;
   };
   const groups=regions.map(points=>[...new Set(points.map(([u,v])=>Math.floor(v*h)*w+Math.floor(u*w)))]);
   const goal=channels(target);
   const compare=img=>{
     const samples=channels(img);
     const bias=samples.reduce((s,v,i)=>s+v[0]-goal[i][0],0)/groups.length;
     return samples.map(([y,r,b],i)=>{
       const [Y,R,B]=goal[i];
       const cast=.22*(Math.abs(r-R)+Math.abs(b-B));
       return {target:Y,rendered:y,cast,relative:Math.abs(y-Y-bias)+cast,absolute:Math.abs(y-Y)+cast};
     });
   };
   const errors=img=>compare(img).map(q=>q.relative);
   errors.compare=compare;
   return errors;
 }
 return {inspect,compare,summary,localErrors};
})();
