// SPDX-License-Identifier: GPL-3.0-only
// Measure fixed source samples on every render. Reclassifying the output
// would make a lost colour disappear from the error calculation.
const colorReview=(()=>{
 const hueGap=(a,b)=>(a-b+540)%360-180;
 const label=['红','橙','黄','黄绿','绿','青绿','青','青蓝','蓝','紫','粉紫','玫红'];
 const mean=rows=>[0,1,2].map(c=>rows.reduce((s,r)=>s+r[c],0)/rows.length);
 const hs=c=>lensReader.hsl(c.map(v=>v/255));
 function samples(img){
   const d=img.data,out=[];
   for(let j=0;j<d.length;j+=4){
     const r=d[j],g=d[j+1],b=d[j+2],y=.213*r+.715*g+.072*b;
     const hi=Math.max(r,g,b),lo=Math.min(r,g,b),chroma=hi-lo;
     if(y<35||lo>=254||d[j+3]<224)continue;
     const hue=chroma?(60*(hi===r?(g-b)/chroma:hi===g?2+(b-r)/chroma:4+(r-g)/chroma)+360)%360:0;
     out.push({j,y,hue,chroma,r,g,b,tile:Math.floor((j/4%img.width)*10/img.width)+
       10*Math.floor(Math.floor(j/4/img.width)*10/img.height)});
   }
   return out;
 }
 function anchors(target,input,single){
   const groups=new Map(),source=single?null:samples(input),out=[],missing=[];
   for(const p of samples(target)){
     const {chroma,hue,r,g,b,y}=p;
     let k;
     if(y>=222&&chroma<=36&&b-g>=2&&b-r>=1)k=b-g<=7?'微蓝高光':'浅蓝高光';
     else if(y>=222&&chroma<=2)k='中性高光';
     else if(y>=190&&y<222&&chroma<=44&&r-b>=4&&g+2>=b)k='暖色过渡';
     else if(y>=222&&chroma<=36&&r-b>=3&&g+2>=b)k='暖色高光';
     else if(chroma>=14&&r-g>=5&&b-g>=4&&hue>=277)k=hue<315?'粉紫':'玫红';
     else if(chroma>=18)k=label[round(hue/30)%12];
     else continue;
     if(!groups.has(k))groups.set(k,[]);
     groups.get(k).push(p);
   }
   const priority=k=>k.length>=4||k==='粉紫'||k==='玫红'?1:0;
   const sorted=[...groups].sort(([a,x],[b,y])=>priority(b)-priority(a)||y.length-x.length);
   for(const [name,all] of sorted){
     if(out.length>=7)break;
     const tiles=new Map();
     for(const p of all)tiles.set(p.tile,(tiles.get(p.tile)||0)+1);
     // Reject isolated pixels. Keep coherent patches even if area < 0.5%.
     const min=Math.max(4,Math.floor(target.width*target.height/16000));
     const patch=all.filter(p=>tiles.get(p.tile)>=min);
     if(patch.length<Math.max(8,min*2))continue;
     const goal=mean(patch.map(p=>[p.r,p.g,p.b])),[h]=hs(goal);
     const y0=.213*goal[0]+.715*goal[1]+.072*goal[2];
     const ch=Math.max(...goal)-Math.min(...goal);
     const cool=name.endsWith('蓝高光'),white=name==='中性高光',warm=name.startsWith('暖色');
     let pool=patch;
     if(!single){
       // Match by hue and brightness, never by position across different photos.
       pool=source.filter(p=>{
         if(Math.abs(p.y-y0)>(white||cool||warm?28:65))return false;
         if(white)return p.chroma<=2;
         if(cool)return p.y>=202&&p.chroma<=48&&p.b>p.g&&p.b>p.r&&
           (name==='微蓝高光'?p.b-p.g<=10:p.b-p.g>=5);
         if(warm)return p.r>p.b&&p.g+2>=p.b&&p.chroma<=55&&p.y>=170;
         return p.chroma>=8&&Math.abs(hueGap(p.hue,h))<30;
       });
       if(pool.length<6){if(priority(name)&&!white)missing.push(name);continue}
       const cost=p=>Math.abs(p.y-y0)+Math.abs(p.chroma-ch)*.35+(white?0:Math.abs(hueGap(p.hue,h))*.5);
       pool.sort((a,b)=>cost(a)-cost(b));
       pool=pool.slice(0,Math.max(32,Math.ceil(pool.length*.5)));
     }
     const count=Math.min(80,pool.length);
     const pixels=Array.from({length:count},(_,i)=>{
       const j=pool[Math.floor((i+.5)*pool.length/count)].j;
       return Array.from(input.data.subarray(j,j+3));
     });
     out.push({name,goal,pixels,src:mean(pixels),cool,white,warm,priority:priority(name)});
   }
   return {out,missing};
 }
 // In a toned monochrome print, source and target hue names do not
 // identify corresponding objects. Compare casts at like luminance instead.
 function paletteReview(target){
   const bands=[0,64,128,188,212,236,256],names=['暗部','暗中调','中间调','亮中调','高光','最亮部'];
   function sample(img){
     const a=names.map(()=>[0,0,0,0]),{data:d}=img;
     for(let i=0;i<d.length;i+=4){
       const y=enc(.2126*lin[d[i]]+.7152*lin[d[i+1]]+.0722*lin[d[i+2]]);
       let b=0;while(y>=bands[b+1])b++;
       const p=a[b];p[0]+=d[i];p[1]+=d[i+1];p[2]+=d[i+2];p[3]++;
     }
     return a.map(p=>p[3]<Math.max(4,d.length*.001)?null:p.slice(0,3).map(x=>round(x/p[3])));
   }
   const goals=sample(target);
   function assess(plan,result,image){
     const render=sample(image);
     result.palette=true;
     result.local=goals.flatMap((goal,i)=>{
       if(!goal)return [];
       const rgb=render[i],delta=rgb&&goal.map((n,j)=>n-rgb[j]);
       const error=delta?Math.abs(delta[0]-delta[1])+Math.abs(delta[2]-delta[1]):48;
       result.error+=error*.12;
       return [{name:names[i],goal,rgb,error,guard:true,retained:error<=12}];
     });
     result.hint+='，按同亮度段匹配参考图主色。原片杂色已在通道曲线前压低。';
   }
   function tune(best,step,evaluate,accept){
     // Adjust the middle of the tone curve without clipping the endpoints
     // or reversing the gradient. The user can edit every knot in the desk.
     const pts=best.plan.curves.RGB;
     for(const center of [144,80,200]){
       const base=best.plan;
       for(const sign of [-1,1]){
         const curve=base.curves.RGB.map(([x,y],i)=>[x,!i||i===pts.length-1?y:
           round(y+sign*step*14*Math.max(0,1-Math.abs(y-center)/75))]);
         if(curve.some(([x,y],i)=>i&&(y-curve[i-1][1]<Math.min(.32*(x-curve[i-1][0]),base.curves.RGB[i][1]-base.curves.RGB[i-1][1])||y-curve[i-1][1]>4.6*(x-curve[i-1][0]))))continue;
         const trial=evaluate({...base,curves:{...base.curves,RGB:curve}});
         if(trial.error<best.error-.001&&accept(trial,best))best=trial;
       }
     }
     return best;
   }
   return {assess,tune,missing:[]};
 }
 function create(target,input,single,palette=false){
   if(palette)return paletteReview(target);
   const {out,missing}=anchors(target,input,single);
   if(!out.length&&!missing.length)return null;
   const atlas=new ImageData(Math.max(1,out.reduce((n,q)=>n+q.pixels.length,0)),1);
   let pos=0;
   for(const q of out){
     q.start=pos;
     for(const c of q.pixels){atlas.data.set([...c,255],pos);pos+=4}
   }
   function assess(plan,result){
     const data=renderAcr(atlas,plan,'all').data;
     result.local=out.map(q=>{
       const c=[0,0,0];
       for(let j=q.start;j<q.start+4*q.pixels.length;j+=4)for(let i=0;i<3;i++)c[i]+=data[j+i]/q.pixels.length;
       const [r,g,b]=q.goal.map((v,i)=>v-c[i]);
       const dr=r-g,db=b-g;
       const error=Math.abs(dr)+Math.abs(db);
       const [R,G,B]=q.goal;
       const retained=q.cool?c[2]-c[1]>=Math.max(1,.6*(B-G))&&c[2]>c[0]:
         q.white?Math.max(...c)-Math.min(...c)<=3:
         q.warm?c[0]-c[2]>=.55*(R-B):
         Math.abs(hueGap(hs(c)[0],hs(q.goal)[0]))<23&&Math.max(...c)-Math.min(...c)>.56*(Math.max(...q.goal)-Math.min(...q.goal));
       result.error+=(q.priority?.26:.085)*(error+.10*Math.abs(g))/Math.sqrt(out.length);
       if(q.priority)result.hint+='，'+q.name+' 红减绿/蓝减绿需补 '+round(dr)+'/'+round(db);
       return {name:q.name,goal:q.goal.map(round),rgb:c.map(round),error,retained,guard:!!q.priority};
     });
   }
   function tune(best,step,evaluate,accept){
     function tryPlan(plan){
       const trial=evaluate(plan);
       if(trial.error<best.error-.001&&accept(trial,best))best=trial;
     }
     for(const [index,q] of out.entries()){
       if(!q.priority||q.white||best.local[index].error<1)continue;
       // Measure the input just before Point Color, with this exact plan.
       const pixel=new ImageData(1,1);pixel.data.set([...q.src,255]);
       const probe={pick:true};
       renderAcr(pixel,{...best.plan,points:[]},'all',probe);
       const [h,s,l]=probe.hsl;
       if(s<.015)continue;
       const [th,ts,tl]=hs(q.goal),[oh,os,ol]=hs(best.local[index].rgb);
       const range=(v,d)=>[-1,-.5,.5,1].map(t=>clamp(v+t*d));
       const base=best.plan,slot=base.points?.findIndex(p=>p.reviewAnchor===q.name)??-1;
       const point=slot>=0?base.points[slot]:{SrcHue:h/60,SrcSat:s,SrcLum:l,HueShift:0,SatScale:0,LumScale:0,
         RangeAmount:.5,HueRange:[.407,.46,.54,.593],SatRange:range(s,.32),LumRange:range(l,q.cool?.12:.24),reviewAnchor:q.name};
       const strength=Math.max(.15,Math.min(1,s*5));
       for(const gain of [1,.5,1.5]){
         const p=structuredClone(base);p.points??=[];
         const v={...point};
         v.HueShift=clamp(v.HueShift+gain*hueGap(th,oh)/(60*strength),-1,1);
         v.SatScale=clamp(v.SatScale+gain*(ts-os)/(s*strength),-1,1);
         v.LumScale=clamp(v.LumScale+gain*4*(tl-ol)/strength,-1,1);
         p.points[slot>=0?slot:p.points.length]=v;
         tryPlan(p);
       }
     }
     // Only bend the high end of the channel curves. Keep the white
     // endpoint and any existing hand-edited curve nodes outside the band.
     if(out.some(q=>q.cool||q.warm)){
       for(const channel of ['蓝','红','绿']){
         for(const x of [211,240]){
           const base=best.plan,pts=base.curves?.[channel]||[[0,0],[255,255]];
           const lut=table(pts);
           for(const delta of [-4,-2,2,4]){
             const nodes=new Map(pts);
             for(const k of [176,224,251])if(!nodes.has(k))nodes.set(k,lut[k]);
             const left=Math.max(...[...nodes.keys()].filter(k=>k<x)),right=Math.min(...[...nodes.keys()].filter(k=>k>x));
             if(!Number.isFinite(left+right)||nodes.get(left)>nodes.get(right))continue;
             const value=clamp(lut[x]+round(delta*step),nodes.get(left),nodes.get(right));
             if(value===lut[x])continue;
             nodes.set(x,value);
             const p=structuredClone(base);p.curves??={};
             p.curves[channel]=[...nodes].sort((a,b)=>a[0]-b[0]);
             tryPlan(p);
           }
         }
       }
     }
     return best;
   }
   return {assess,tune,missing};
 }
 function preserves(next,base){
   if(base.palette&&(next.globalError>base.globalError+.001||next.midGap>base.midGap))return false;
   return !base.local||base.local.every((q,i)=>{
     if(!q.guard)return true;
     const v=next.local[i];
     return (!q.retained||v.retained)&&v.error<=Math.max(2,q.error+1);
   });
 }
 return {create,preserves};
})();
