// SPDX-License-Identifier: GPL-3.0-only
// Use a connected face-skin region, never the union of separate people's faces.
const portraitFit=(()=>{
 function clusters(mask){
   if(!mask?.masks?.[3])return [];
   const {w,h,masks,rect:[l,t,r,b]}=mask,skin=masks[3],seen=new Uint8Array(w*h),q=new Int32Array(w*h);
   const found=[];
   for(let j=0;j<skin.length;j++){
     if(seen[j]||skin[j]<180)continue;
     let n=0,x0=w,x1=0,y0=h,y1=0;
     function add(k){if(!seen[k]&&skin[k]>=180){seen[k]=1;q[n++]=k}}
     add(j);
     for(let i=0;i<n;i++){
       const k=q[i],x=k%w,y=Math.floor(k/w);
       x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
       if(x)add(k-1);if(x+1<w)add(k+1);
       if(y)add(k-w);if(y+1<h)add(k+w);
     }
     const dx=x1-x0+1,dy=y1-y0+1;
     if(n<24||n<dx*dy*.19||dx<6||dy<6||dx<.34*dy||dx>2*dy)continue;
     found.push({ids:q.slice(0,n),x:l+(x0+x1+1)*.5*(r-l)/w,y:t+(y0+y1+1)*.5*(b-t)/h,
       size:Math.max(dx*(r-l)/w,dy*(b-t)/h)});
   }
   return found.sort((a,b)=>b.ids.length-a.ids.length);
 }
 const cluster=mask=>clusters(mask)[0]||null;
 const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
 const sites={'额头':[.031,1.627,.11],'颧骨':[.054,1.535,.117],'鼻侧':[.018,1.551,.138],
   '下颌':[.033,1.475,.088],'鼻尖':[0,1.54,.163]};
 function create({photo,rect,mask,reading,report,camera,w,h,aligned,person}){
   if(!camera||!aligned&&!camera.projectFace)return null;
   const [l,t,r,b]=rect||[0,0,photo.w,photo.h];
   const inside=(x,y)=>x>=l&&x<r&&y>=t&&y<b;
   function pixel(x,y){
     const i=Math.floor(x),j=Math.floor(y),p=4*(j*w+i);
     if(i>=0&&j>=0&&i<w&&j<h&&camera.foreground(p,person))return p;
   }
   function project(name,sign,x,y){
     if(aligned)return pixel((x-l)*w/(r-l),(y-t)*h/(b-t));
     const [dx,dy,dz]=sites[name];
     return pixel(...camera.projectFace(sign*dx,dy,dz,person));
   }
   let label,rows=[];
   const landmarks=reading?.span&&report?.points?.every(p=>p&&inside(...p));
   if(landmarks){
     label=report.manual?'手动定位':report.retried?'局部复检 · 478 点':'478 点';
     if(reading.compact)label+=' · 小脸';
     function sample(name,sign,[x,y]){
       const center=project(name,sign,x,y);
       if(center==null||!inside(x,y))return;
       const values=[],rad=Math.max(1,round(.09*reading.span));
       for(let i=-rad;i<=rad;i++)for(let j=-rad;j<=rad;j++){
         const u=x+i,v=y+j;
         if(i*i+j*j>rad*rad||!inside(u,v))continue;
         if(mask&&!report.manual){
           const [a,c,d,e]=mask.rect;
           const k=Math.floor((v-c)*mask.h/(e-c))*mask.w+Math.floor((u-a)*mask.w/(d-a));
           if(mask.masks[1][k]>128||mask.masks[0][k]>128)continue;
         }
         values.push(photo.k[v*photo.w+u]);
       }
       if(values.length<rad*rad)return;
       values.sort((a,b)=>a-b);
       rows.push({name:(sign?sign<0?'左':'右':'')+name,target:values[values.length>>1],ids:[center]});
     }
     for(const s of reading.shades){sample(s.name,-1,s.a);sample(s.name,1,s.b)}
     sample('鼻尖',0,report.points[2]);
   }
   if(rows.length<3){
     if(report?.manual||report?.faces>1)return null;
     const c=cluster(mask);
     if(!c||!inside(c.x,c.y))return null;
     const [a,d,e,f]=mask.rect,values=[],ids=new Set();
     for(const i of c.ids){
       const x=a+(i%mask.w+.5)*(e-a)/mask.w,y=d+(Math.floor(i/mask.w)+.5)*(f-d)/mask.h;
       if(!inside(x,y))continue;
       values.push(photo.k[Math.floor(y)*photo.w+Math.floor(x)]);
       if(aligned)ids.add(project('鼻尖',0,x,y));
     }
     if(!aligned)for(const name in sites)for(const sign of [-1,1])ids.add(project(name,sign));
     ids.delete(undefined);
     if(values.length<c.ids.length*.7||ids.size<3)return null;
     label='面部皮肤 · 未定位五官';
     rows=[{name:'面部',target:mean(values),ids:[...ids]}];
   }
   const target=mean(rows.map(q=>q.target));
   function score(image){
     const d=image.data;
     const parts=rows.map(({name,target,ids})=>{
       const rendered=mean(ids.map(j=>enc(.2126*lin[d[j]]+.7152*lin[d[j+1]]+.0722*lin[d[j+2]])));
       return {name,target,rendered};
     });
     const rendered=mean(parts.map(q=>q.rendered)),gap=Math.abs(target-rendered);
     const error=mean(parts.map(q=>Math.abs(q.target-q.rendered)));
     const contrast=mean(parts.map(q=>Math.abs((q.target-target)-(q.rendered-rendered))));
     const penalty=.35*error+.32*gap+.12*contrast+1.1*Math.max(0,gap-22);
     return {label,parts,target,rendered,gap,error,penalty};
   }
   return {score};
 }
 // Do not trade an exposed portrait for a better wall or costume. Apply
 // the same protection to a dark face and an intentionally shaded nose.
 function joint(options,people){
   if(!people?.length)return create(options);
   const meters=people.map(p=>({...p,meter:create({...options,reading:p.reading,report:p.report,person:p.id})})).filter(p=>p.meter);
   const total=meters.reduce((s,p)=>s+p.weight,0);
   if(!total)return null;
   return {score(image){
     const faces=meters.map(p=>({...p.meter.score(image),id:p.id,weight:p.weight/total}));
     const active=faces.filter(p=>p.weight>0);
     const avg=k=>active.reduce((s,p)=>s+p.weight*p[k],0);
     const worst=Math.max(...active.map(p=>p.error));
     const parts=active.flatMap(p=>p.parts.map(q=>({...q,name:'人物 '+(p.id+1)+' · '+q.name})));
     return {faces,parts,worst,label:'联合拟合 '+active.length+' / '+people.length+' 人',target:avg('target'),
       rendered:avg('rendered'),gap:avg('gap'),error:avg('error'),penalty:avg('penalty')+.14*worst};
   }};
 }
 function preserves(next,base){
   const a=next.portrait,b=base.portrait;
   if(!b)return true;
   if(b.faces)return b.faces.every(p=>!p.weight||preserves({portrait:a?.faces?.find(q=>q.id===p.id)},{portrait:p}));
   if(!a||a.gap>Math.max(22,b.gap)||a.error>Math.max(32,b.error))return false;
   return a.parts.every(({target,rendered},i)=>
     Math.abs(target-rendered)<=Math.max(58,Math.abs(target-b.parts[i].rendered)));
 }
 function supportsSmall(result,points,span,manual){
   if(manual||span<16||!result?.faces?.length)return false;
   return clusters(result).some(face=>span>=.28*face.size&&span<=.82*face.size&&
     points.every(([x,y])=>Math.hypot(x-face.x,y-face.y)<.62*face.size));
 }
 return {cluster,clusters,joint,create,preserves,supportsSmall};
})();
