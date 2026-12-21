// SPDX-License-Identifier: GPL-3.0-only
// Fit a nonnegative ambient term and a directional, soft-edged diffuse
// lobe. In a split portrait the unlit cheek should not point the light
// towards the camera just because the reconstructed normals face forward.
const portraitBearing=(()=>{
 function solve(samples){
   const skin=samples.filter(s=>s.n[2]>.08&&s.w>=.25);
   if(skin.length<40)return null;
   const brightness=skin.map(s=>.2126*s.rgb[0]+.7152*s.rgb[1]+.0722*s.rgb[2]);
   const sorted=brightness.slice().sort((a,b)=>a-b);
   const top=sorted[Math.floor(sorted.length*.94)],low=sorted[Math.floor(sorted.length*.1)];
   if(top<.025||top-low<.035)return null;
   const y=brightness.map(v=>Math.min(v/top,1.1));
   const normals=skin.map(s=>s.n),weights=skin.map(s=>s.w);
   const predicted=new Float64Array(y.length);
   function probe(angle,height){
     const rad=Math.PI/180,el=height*rad,az=angle*rad;
     const x=Math.sin(az)*Math.cos(el),u=Math.sin(el),z=Math.cos(az)*Math.cos(el);
     let sx=0,sy=0,ss=0,sxy=0,w=0;
     for(let i=0;i<y.length;i++){
       const n=normals[i],d=x*n[0]+u*n[1]+z*n[2];
       const a=predicted[i]=.5*(d+Math.sqrt(d*d+.045)),v=weights[i];
       sx+=v*a;ss+=v*a*a;sy+=v*y[i];sxy+=v*a*y[i];w+=v;
     }
     const gain=Math.max(0,(sxy-sx*sy/w)/Math.max(.0001,ss-sx*sx/w));
     const ambient=Math.max(0,(sy-gain*sx)/w);
     const power=ambient>0?gain:sxy/Math.max(ss,.0001);
     let loss=0;
     for(let i=0;i<y.length;i++){
       const r=Math.abs(y[i]-ambient-power*predicted[i]);
       loss+=weights[i]*(r<=.15?r*r:.3*r-.0225);
     }
     return {angle,height,loss:loss/w,ambient,power};
   }
   let best;
   for(let a=-100;a<=100;a+=5)for(let h=0;h<=65;h+=5){
     const q=probe(a,h);
     if(!best||q.loss<best.loss)best=q;
   }
   const centre=best;
   for(let a=centre.angle-4;a<=centre.angle+4;a+=2)for(let h=Math.max(0,centre.height-4);h<=centre.height+4;h+=2){
     const q=probe(a,h);
     if(q.loss<best.loss)best=q;
   }
   const mean=y.reduce((s,v,i)=>s+v*weights[i],0)/weights.reduce((s,v)=>s+v,0);
   const flat=y.reduce((s,v,i)=>s+weights[i]*(v-mean)**2,0)/weights.reduce((s,v)=>s+v,0);
   return {...best,fit:1-best.loss/Math.max(1e-6,flat)};
 }
 function estimate(sh,shades,span){
   const direct=sh?.diffuse;
   if(!direct||span<24||direct.fit<.45||direct.loss>.04||direct.power<.28)return null;
   const valid=shades.filter(p=>Number.isFinite(p.diff));
   if(valid.length<3)return null;
   const side=Math.sign(direct.angle),prior=sh.mainAngle;
   const lit=valid.filter(p=>side*p.diff>.32);
   const centre=Math.abs(direct.angle)<=12&&Math.abs(prior)<=20;
   if(!centre&&(lit.length<2||prior*side<0))return null;
   const cheek=valid.find(p=>p.name==='颧骨'),forehead=valid.find(p=>p.name==='额头');
   const split=cheek&&forehead&&side*cheek.diff>3&&side*forehead.diff>1;
   // With a distinct terminator, front-fill attenuation in SH is unreliable.
   // Otherwise combine both fits to limit specular and skin-tone bias.
   const grazing=split||Math.abs(direct.angle)>=80;
   // At small disagreements, retain the stable SH estimate. Increase
   // reliance on the diffuse fit as the two solutions separate.
   const weight=grazing ? .87 : .55*clamp((Math.abs(direct.angle-prior)-8)/12,0,1);
   const angle=centre?0:Math.round(clamp(prior*(1-weight)+direct.angle*weight,-95,95));
   return {angle,prior,diffuse:direct.angle,quality:direct.fit,ambient:direct.ambient};
 }
 function apply(rig,bearing){
   const lamp=rig?.lights?.[0];
   if(!bearing||!lamp||lamp.role!=='主灯')return;
   const angle=bearing.angle,az=angle*Math.PI/180,el=lamp.height*Math.PI/180;
   rig.lights=[{...lamp,angle,d:[Math.sin(az)*Math.cos(el),Math.sin(el),Math.cos(az)*Math.cos(el)]},...rig.lights.slice(1)];
   rig.mainAngle=angle;
 }
 function penalty(bearing,plan,hints,locked){
   const key=plan[0];
   if(!bearing||!key||key.role!=='主灯')return 0;
   const gap=Math.abs((key.angle-bearing.angle+540)%360-180);
   const unsupported=locked?0:plan.slice(1).filter(l=>!l.isRgb&&
     !hints.some(h=>h.role===lightTarget(l)&&h.angle*l.angle>0)).length;
   // Penalise drifting away from a supported bearing and explaining
   // ambient fill with extra fixtures. Keep explicit lamp counts intact.
   return bearing.quality*(.55*Math.max(0,gap-3)+4*unsupported);
 }
 return {solve,estimate,apply,penalty};
})();
