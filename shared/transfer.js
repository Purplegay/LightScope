// Brightness-conditioned color transfer in decoded sRGB. All fits use full precision
// until the final pixel write. RGB curves supply a small residual, never a second exposure.
const colorTransfer=(()=>{
 const edges=[0,12,28,48,72,96,120,144,168,184,196,208,216,224,232,240,244,248,252,256];
 const centers=edges.slice(1).map((v,i)=>(edges[i]+v-1)/2);
 const zone=new Uint8Array(256);
 edges.slice(1).forEach((end,i)=>zone.fill(i,edges[i],end));
 const profiles=new WeakMap(),masks=new WeakMap();
 let last;
 // Cache just one fit per live source. The weak key releases the full-size field
 // on photo changes. Changes to crops, masks or references produce a new fit.
 const fields=new WeakMap();
 const protections=new WeakMap();
 function setPeople(img,people,mask,strengths){
   if(!people){protections.delete(img);return}
   const {w,h,rect,masks:[,,body,face]}=mask,[l,t,r,b]=rect;
   const data=new Uint8ClampedArray(w*h);
   for(let i=0;i<data.length;i++){
     if(!face[i]&&!body[i])continue;
     const x=l+(i%w+.5)*(r-l)/w,y=t+(Math.floor(i/w)+.5)*(b-t)/h;
     let choice=-1,nearest=Infinity;
     for(const {pose:p,id} of people){
       const dx=(x-p.cx)/p.d,dy=(y-p.cy)/p.d;
       const dist=face[i]>=body[i]?Math.hypot(dx,(dy-.3)*.8):dy>.6?Math.hypot(dx,(dy-1.4)*.23):Infinity;
       if(dist<nearest){choice=id;nearest=dist}
     }
     if(choice>=0&&nearest<(face[i]>=body[i]?1.7:4.2))data[i]=Math.min(255,body[i]+face[i])*strengths[choice]/100;
   }
   protections.set(img,{rect,w,h,data});
 }
 function protect(img,input,out,area){
   const mask=protections.get(img);
   if(!mask)return out;
   const [l,t,r,b]=area||[0,0,img.width,img.height],{width:w,height:h,data:d}=out;
   for(let y=0;y<h;y++)for(let x=0;x<w;x++){
     const amount=probability(mask,mask.data,l+(x+.5)*(r-l)/w-.5,t+(y+.5)*(b-t)/h-.5);
     if(!amount)continue;
     const j=4*(y*w+x),src=input.data;
     // Keep the grade's luminance while interpolating chroma. Scale the
     // original colour differences together when close to gamut limits.
     const y0=.2126*src[j]+.7152*src[j+1]+.0722*src[j+2],y1=.2126*d[j]+.7152*d[j+1]+.0722*d[j+2];
     let gamut=1;
     for(let k=0;k<3;k++){
       const diff=src[j+k]-y0;
       if(diff)gamut=Math.min(gamut,(diff>0?255-y1:-y1)/diff);
     }
     for(let k=0;k<3;k++)d[j+k]+=amount*(y1+gamut*(src[j+k]-y0)-d[j+k]);
   }
   return out;
 }
 function rememberSkin(img,result){
   const {w,h,rect,masks:[,,body,face]}=result;
   const data=Uint8ClampedArray.from(body,(v,i)=>v+face[i]);
   const [background,hair,,,cloth]=result.masks;
   masks.set(img,{w,h,rect,data,background,hair,cloth});profiles.delete(img);
 }
 function probability(mask,channel,x,y){
   if(!channel)return 0;
   const {w,h,rect:[l,t,right,bottom]}=mask;
   if(x<l||x>=right||y<t||y>=bottom)return 0;
   const u=clamp((x-l+.5)*w/(right-l)-.5,0,w-1),v=clamp((y-t+.5)*h/(bottom-t)-.5,0,h-1);
   const a=Math.floor(u),c=Math.floor(v),p=c*w+a,q=a<w-1?p+1:p,dy=c<h-1?w:0;
   return ((channel[p]*(1-u+a)+channel[q]*(u-a))*(1-v+c)+(channel[p+dy]*(1-u+a)+channel[q+dy]*(u-a))*(v-c))/255;
 }
 function skinAt(mask,x,y,r,g,b){
   if(mask){
     const [l,t,r0,b0]=mask.rect;
     if(x>=l&&x<r0&&y>=t&&y<b0)return probability(mask,mask.data,x,y);
   }
   // Soft color-only fallback. Reject strongly saturated reds and yellows.
   const rg=r-g,gb=g-b;
   return clamp((r-20)/36)*clamp((rg+1)/11)*clamp((r-b+3)/14)*
     clamp((gb+17)/12)*clamp((rg*.92+24-gb)/22)*clamp((r*.57-rg)/34)*clamp((r*.68-r+b)/35);
 }
 const temperature=(r,g,b)=>clamp(round((r-b)*.55+(g-b)*.45),-96,96);
 // 6-sector soft hue weights (Red 0, Yellow 60, Green 120, Cyan 180, Blue 240, Magenta 300).
 // Returns [sectorA, weightA, sectorB, weightB] without allocating when writing into out array.
 function hueSectors(r,g,b,out){
   const hi=r>g?(r>b?r:b):(g>b?g:b),lo=r<g?(r<b?r:b):(g<b?g:b),d=hi-lo;
   if(d<4){out[0]=0;out[1]=0;out[2]=0;out[3]=0;return}
   let h=hi===r?(g-b)/d:hi===g?2+(b-r)/d:4+(r-g)/d;
   if(h<0)h+=6;
   const a=Math.floor(h)%6,f=h-Math.floor(h);
   out[0]=a;out[1]=1-f;out[2]=(a+1)%6;out[3]=f;
 }
 // Deterministic triangular-PDF dither in [-0.5, 0.5] to suppress 8-bit banding on gradients.
 function tpdf(i){
   let x=Math.imul(i^0x9e3779b9,0x85ebca6b);
   x=Math.imul(x^(x>>>13),0xc2b2ae35);
   const h=x^(x>>>16);
   return (((h&0xff)-((h>>>8)&0xff))/510);
 }
 // Softly scale chroma residuals into [0,255] around target luminance yt to avoid hue skew on clipping.
 function gamutFit(yt,dr,dg,db){
   let s=1;
   if(dr>0&&yt+dr>255)s=Math.min(s,(255-yt)/dr);else if(dr<0&&yt+dr<0)s=Math.min(s,-yt/dr);
   if(dg>0&&yt+dg>255)s=Math.min(s,(255-yt)/dg);else if(dg<0&&yt+dg<0)s=Math.min(s,-yt/dg);
   if(db>0&&yt+db>255)s=Math.min(s,(255-yt)/db);else if(db<0&&yt+db<0)s=Math.min(s,-yt/db);
   return s>0?s:0;
 }
 function split(hist){
   // Soft two-centroid clustering on the red/yellow to blue axis.
   let cool=-20,warm=20;
   for(let iter=0;iter<6;iter++){
     let left=0,right=0,n=0,m=0;
     for(let i=0;i<hist.length;i++){
       if(!hist[i])continue;
       const v=i-96,d=(v-cool)**2+4,e=(v-warm)**2+4,w=d/(d+e);
       left+=hist[i]*(1-w)*v;n+=hist[i]*(1-w);
       right+=hist[i]*w*v;m+=hist[i]*w;
     }
     cool=clamp(n?left/n:-20,-75,-6);warm=clamp(m?right/m:20,6,75);
   }
   return Float32Array.from(hist,(_,i)=>{
     const v=i-96;
     return clamp(.5+.5*v/(v<0?-cool:warm));
   });
 }
 function area(img,rect,manual=false){
   return rect||(!manual&&typeof printFrame==='function'?printFrame(img):null);
 }
 function restorePaper(img,out,bounds){
   if(!bounds)return out;
   const [l,t,r,b]=bounds,w=img.width;
   const copy=(a,z)=>out.data.set(img.data.subarray(4*a,4*z),4*a);
   copy(0,t*w);copy(b*w,w*img.height);
   for(let y=t;y<b;y++){copy(y*w,y*w+l);copy(y*w+r,(y+1)*w)}
   return out;
 }
 function profile(img,rect){
   const key=rect?.join(',')||'full',hit=profiles.get(img);
   if(hit?.key===key)return hit;
   const [l,t,right,bottom]=rect||[0,0,img.width,img.height],width=right-l,n=width*(bottom-t);
   const mask=masks.get(img),d=img.data,temper=new Float64Array(193);
   // Groups: 0=all, 1=neutral, 2=cool, 3=warm, 4=skin, 5=bg, 6=hair, 7=cloth, 8..13=6 hue sectors.
   const groups=centers.map(()=>Array.from({length:14},()=>({n:0,r:0,g:0,b:0})));
   const hist=Array.from({length:4},()=>new Uint32Array(256));
   const fgHist=mask?.background?new Float64Array(256):null;
   let fgMass=0;
   // A bounded stratified sample keeps a large set of references inexpensive.
   const count=Math.min(196608,n),sample=new Uint32Array(count);
   let totalChroma=0,vivid=0,ux=0,uy=0,mass=0;
   for(let s=0;s<count;s++){
     const i=Math.floor((s+(n===count ? .5:((Math.imul(s,2654435761)>>>0)+.5)/4294967296))*n/count);
     const j=4*((t+Math.floor(i/width))*img.width+l+i%width);
     sample[s]=j;
     const r=d[j],g=d[j+1],b=d[j+2];
     hist[0][enc(.2126*lin[r]+.7152*lin[g]+.0722*lin[b])]++;
     hist[1][r]++;hist[2][g]++;hist[3][b]++;
     const chroma=Math.max(r,g,b)-Math.min(r,g,b);
     totalChroma+=chroma;
     if(chroma>=24){
       vivid++;ux+=r-g;uy+=b-g;mass+=Math.hypot(r-g,b-g);
     }
     const temp=temperature(r,g,b);
     if(Math.abs(temp)>=4)temper[96+temp]++;
   }
   const warm=split(temper),hs=new Float32Array(4);
   function add(bin,w,r,g,b){
     if(w<=0)return;
     bin.n+=w;bin.r+=w*r;bin.g+=w*g;bin.b+=w*b;
   }
   for(const j of sample){
     const r=d[j],g=d[j+1],b=d[j+2],i=j/4;
     const k=enc(.2126*lin[r]+.7152*lin[g]+.0722*lin[b]);
     const bins=groups[zone[k]];
     add(bins[0],1,r,g,b);
     bins[0].sumY=(bins[0].sumY||0)+k;
     const x=i%img.width,y=Math.floor(i/img.width);
     const skin=skinAt(mask,x,y,r,g,b);
     const color=clamp((Math.max(r,g,b)-Math.min(r,g,b)-4)/26);
     const heat=warm[96+temperature(r,g,b)];
     add(bins[1],(1-skin)*(1-color),r,g,b);
     add(bins[2],(1-skin)*color*(1-heat),r,g,b);
     add(bins[3],(1-skin)*color*heat,r,g,b);
     add(bins[4],skin,r,g,b);
     if(color>0&&skin<1){
       hueSectors(r,g,b,hs);
       const cw=(1-skin)*color;
       add(bins[8+hs[0]],cw*hs[1],r,g,b);
       add(bins[8+hs[2]],cw*hs[3],r,g,b);
     }
     if(mask?.background){
       const bg=probability(mask,mask.background,x,y);
       const hr=probability(mask,mask.hair,x,y);
       const cl=probability(mask,mask.cloth,x,y);
       add(bins[5],bg,r,g,b);
       add(bins[6],hr,r,g,b);
       add(bins[7],cl,r,g,b);
       const fg=clamp(1-bg);
       if(fg>0){fgHist[k]+=fg;fgMass+=fg}
     }
   }
   for(const row of groups)for(const v of row)if(v.n)v.rgb=[v.r/v.n,v.g/v.n,v.b/v.n];
   const p={key,mask,hist,fgHist,fgMass,fgShare:fgMass/(count||1),groups,count,warm,totalChroma,vivid,direction:Math.hypot(ux,uy)/(mass||1)};
   profiles.set(img,p);return p;
 }
 // Corresponding percentiles produce monotone points even when source values repeat.
 // Interpolate the offsets, so a flat or clipped tail keeps its original gradation.
 function fitCurve(a,targets,channel){
   const quantiles=[0,.002,.01,.025,.05,.10,.16,.25,.36,.5,.64,.75,.84,.90,.94,.96,.975,.985,.993,.998,1];
   function build(readFn){
     const source=readFn(a),refs=targets.map(readFn),points=[];
     source.forEach((x,i)=>{
       const y=refs.reduce((v,r)=>v+r[i],0)/refs.length;
       const prev=points.at(-1);
       if(prev&&prev.x===x){prev.y+=(y-prev.y)/++prev.n}
       else points.push({x,y,n:1});
     });
     const curve=new Float32Array(256),cap=channel?56:48;
     let i=0;
     for(let x=0;x<=255;x++){
       while(i+1<points.length&&points[i+1].x<=x)i++;
       const left=points[i],right=points[i+1]||left;
       const amount=clamp((x-left.x)/(right.x-left.x||1));
       curve[x]=clamp((left.y-left.x)*(1-amount)+(right.y-right.x)*amount,-cap,cap);
     }
     return curve;
   }
   const globalCurve=build(p=>{
     const h=p.hist[channel];let i=0,sum=h[0];
     return quantiles.map(q=>{
       while(i<255&&sum<Math.max(1,q*p.count))sum+=h[++i];
       return i;
     });
   });
   // When both source and references have portrait masks with noticeably different
   // foreground shares, anchor the tone curve primarily to foreground quantiles so a
   // large bright/dark backdrop does not blow out or crush the subject.
   const useFg=!channel&&a.fgHist&&a.fgShare>=.08&&a.fgShare<=.92&&
     targets.every(t=>t.fgHist&&t.fgShare>=.08&&t.fgShare<=.92)&&
     targets.some(t=>Math.abs(t.fgShare-a.fgShare)>=.12);
   if(!useFg)return globalCurve;
   const fgCurve=build(p=>{
     const h=p.fgHist;let i=0,sum=h[0];
     return quantiles.map(q=>{
       const goal=Math.max(1e-6,q*p.fgMass);
       while(i<255&&sum<goal)sum+=h[++i];
       return i;
     });
   });
   for(let x=0;x<=255;x++)globalCurve[x]=fgCurve[x]*.75+globalCurve[x]*.25;
   return globalCurve;
 }
 function bias(rgb){
   const y=.2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
   return rgb.map(v=>v-y);
 }
 // A small exposure difference can put corresponding samples on opposite
 // sides of a boundary. Only borrow an adjacent occupied bin, never a distant cast.
 function nearest(p,i){
   if(p.groups[i][0].n)return p.groups[i];
   const left=p.groups[i-1],right=p.groups[i+1];
   if(left?.[0].n&&right?.[0].n)return centers[i]-centers[i-1]<centers[i+1]-centers[i]?left:right;
   return left?.[0].n?left:right?.[0].n?right:p.groups[i];
 }
 function zoneFit(a,targets,i,group){
   const src=nearest(a,i),shift=[0,0,0];
   let support=0;
   for(const target of targets){
     const dst=nearest(target,i);
     if(!src[0].n||!dst[0].n)continue;
     const from=src[group],to=dst[group];
     // No reliable counterpart for skin: protect it rather than borrowing the background.
     const minRef=group>=8?12:20;
     const weight=clamp(Math.min(from.n/Math.min(minRef,src[0].n*.12),to.n/Math.min(minRef,dst[0].n*.12)));
     support+=weight/targets.length;
     const fallback=bias(dst[0].rgb.map((v,c)=>v-src[0].rgb[c]));
     const paired=weight?bias(to.rgb.map((v,c)=>v-from.rgb[c])):[0,0,0];
     for(let c=0;c<3;c++){
       const base=group>=4?0:fallback[c];
       const limit=group===4?17:36;
       shift[c]+=clamp(base+(paired[c]-base)*weight,-limit,limit)/targets.length;
     }
   }
   return group>=8?[shift[0],shift[1],shift[2],support]:shift;
 }
 // A tightly graded reference can have no hue correspondence with the
 // source. Measure the spread around each luminance band's mean colour.
 function paletteFit(src,refs){
   if(refs.length!==1||src===refs[0])return null;
   const target=refs[0];
   if(target.count<1024||src.count<512)return null;
   const quantile=(p,q)=>{
     let n=0;
     return p.hist[0].findIndex(v=>(n+=v)>=q*p.count);
   };
   if(quantile(target,.95)-quantile(target,.05)<80||quantile(src,.95)-quantile(src,.05)<45)return null;
   const rows=target.groups.map(g=>g[0]).filter(v=>v.n>=target.count*.002);
   const chroma=rows.reduce((s,v)=>s+v.n*(Math.max(...v.rgb)-Math.min(...v.rgb)),0);
   // Flat patches, multi-colour scenes and identity transfers stay on
   // the paired, skin-aware path. Tiny saturated accents cannot trigger it.
   if(chroma<target.count*18||chroma<target.totalChroma*.90||
      target.vivid<target.count*.30||target.direction<.80)return null;
   // A nearly neutral input with a uniform white-balance shift needs
   // no suppression of competing hues. Keep the conventional ACR controls.
   if(src.vivid<src.count*.08){
     const middle=rows.filter(v=>v.sumY/v.n>=48&&v.sumY/v.n<=208);
     const casts=middle.map(v=>Math.max(...v.rgb)-Math.min(...v.rgb));
     if(casts.length<2||Math.max(...casts)-Math.min(...casts)<12)return null;
   }
   if(src.hist.every((h,c)=>h.every((v,i)=>v*target.count===target.hist[c][i]*src.count)))return null;
   const samples=rows.map(v=>({y:v.sumY/v.n,cast:v.rgb.map(x=>x-v.sumY/v.n)}));
   const curves={};
   // Clamp the local slope of the quantile map. Large uniform backgrounds
   // should not force a step in a face or flatten all of the cloth detail.
   const anchors=[];
   for(const q of [.01,.05,.15,.25,.4,.5,.6,.75,.9,.95,.99]){
     const x=quantile(src,q),y=quantile(target,q);
     if(x<5||x>250||x-(anchors.at(-1)?.[0]||0)<5)continue;
     anchors.push([x,y]);
   }
   if(anchors.length<3)return null;
   // A narrow upper quartile often represents the same lit backdrop.
   // Anchor its brightness before reserving headroom for speculars.
   const shoulder=quantile(target,.75);
   const start=quantile(src,.75);
   const compressed=quantile(target,.95)-shoulder<.55*(quantile(src,.95)-start);
   const lift=compressed?clamp((quantile(target,.5)-quantile(src,.5))/140):0;
   // A flat, bright backdrop can put P50 close to P75. In that case
   // follow the measured slope instead of imposing a dark midtone.
   const span=start-quantile(src,.5);
   const ratio=(shoulder-quantile(target,.5))/Math.max(1,span);
   const focus=lift*clamp((.28-ratio)/.18)*clamp(span/48);
   const midSlope=.28-focus*.215;
   const toe=quantile(src,.15);
   const tone=[[0,Math.min(16,round(quantile(target,.01)*.45))]];
   for(const [x,y] of anchors){
     const [px,py]=tone.at(-1),dx=x-px;
     const gain=compressed&&y>=shoulder?.97:.92;
     // Lift the transition toward the bright median without raising the toe.
     const adjust=lift*clamp((x-16)/16)*(13+focus*6)-3*focus*clamp((2*toe-x)/Math.max(1,toe));
     const v=clamp(x+gain*(y-x)+adjust,py+(.22-.14*focus)*dx,Math.min(py+(4.25+1.8*focus)*dx,252-.22*(255-x)));
     const ceiling=shoulder-2*lift+2*focus+(x-start)*(x<=start?midSlope:.25);
     const limit=255+lift*(ceiling-255);
     tone.push([x,round(Math.min(v,Math.max(0,limit)))]);
   }
   tone.push([255,Math.max(248,tone.at(-1)[1]+1)]);
   // Reserve contrast in the shoulder as well. Work backwards to avoid
   // lifting highlights when a large, flat backdrop dominates the histogram.
   for(let i=tone.length-2;i>=0;i--){
     const [x,y]=tone[i+1],pt=tone[i];
     const slope=compressed?(x<=start?midSlope:.22):.40;
     pt[1]=Math.min(pt[1],round(y-slope*(x-pt[0])));
   }
   curves.RGB=tone;
   for(const [c,key] of ['红','绿','蓝'].entries()){
     const pts=[];
     for(const x of [0,16,32,48,64,80,96,112,128,144,160,176,192,208,224,240,255]){
       let sum=0,n=0;
       for(const p of samples){
         const w=Math.exp(-.5*((x-p.y)/14)**2);
         sum+=w*p.cast[c];n+=w;
       }
       const fade=clamp(x/24)*clamp((255-x)/24);
       pts.push([x,clamp(round(x+fade*sum/(n||1)),pts.at(-1)?.[1]||0,255)]);
     }
     curves[key]=pts;
   }
   return curves;
 }
 function fit(src,refs){
   if(last&&src===last.src&&refs.length===last.refs.length&&refs.every((p,i)=>p===last.refs[i]))return last;
   const targets=refs.length?refs:[src];
   const [tone,...rgb]=[0,1,2,3].map(c=>fitCurve(src,targets,c));
   for(const channel of rgb)for(let v=0;v<256;v++)channel[v]=clamp(channel[v]-tone[v],-28,28);
   const knots=centers.map((_,i)=>[1,2,3,4,5,6,7,8,9,10,11,12,13].flatMap(g=>zoneFit(src,targets,i,g)));
   const offsets=Array.from({length:256},(_,k)=>{
     let i=zone[k];
     if(k<centers[i]&&i)i--;
     const j=Math.min(centers.length-1,i+1);
     const f=clamp((k-centers[i])/(centers[j]-centers[i]||1));
     return Float32Array.from(knots[i],(v,c)=>v+(knots[j][c]-v)*f);
   });
   last={src,refs,tone,rgb,offsets,palette:paletteFit(src,refs),semantic:!!src.mask?.background&&targets.every(t=>t.mask?.background)};
   return last;
 }
 function current(){
   return fit(profile(photo.image,area(photo.image,box,currentStudy()?.crop)),refs.map(r=>{
     const b=referenceView(r);return profile(b.img,area(b.img,null,b.crop));
   }));
 }
 function field(p,model){
   const hit=fields.get(p);
   if(hit?.model===model)return hit.delta;
   const {d,w,k}=p,{src,rgb:[red,green,blue],offsets}=model;
   const delta=new Float32Array(3*k.length),hs=new Float32Array(4);
   for(let i=0,j=0;i<k.length;i++,j+=4){
     const r=d[j],g=d[j+1],b=d[j+2],v=k[i];
     const x=i%w,y=Math.floor(i/w);
     const skin=skinAt(src.mask,x,y,r,g,b);
     const color=clamp((Math.max(r,g,b)-Math.min(r,g,b)-4)/26);
     const heat=src.warm[96+temperature(r,g,b)];
     const neutral=(1-skin)*(1-color),cool=(1-skin)*color*(1-heat),warm=(1-skin)*color*heat;
     const shift=offsets[v];
     let hueConf=0,hr0=0,hg0=0,hb0=0;
     if(color>0&&skin<1){
       hueSectors(r,g,b,hs);
       const oA=21+hs[0]*4,oB=21+hs[2]*4,wA=hs[1],wB=hs[3];
       const cA=shift[oA+3],cB=shift[oB+3];
       hueConf=clamp(wA*cA+wB*cB);
       if(hueConf>0){
         hr0=(wA*shift[oA]+wB*shift[oB])/hueConf;
         hg0=(wA*shift[oA+1]+wB*shift[oB+1])/hueConf;
         hb0=(wA*shift[oA+2]+wB*shift[oB+2])/hueConf;
       }
     }
     // RGB quantile residuals are unreliable on white and skin. Keep the local
     // measured casts dominant there, including differences of only a few codes.
     const bg=model.semantic?probability(src.mask,src.mask.background,x,y):0;
     const hair=model.semantic?probability(src.mask,src.mask.hair,x,y):0;
     const cloth=model.semantic?probability(src.mask,src.mask.cloth,x,y):0;
     const labeled=clamp(bg+hair+cloth);
     const mix=.21*(1-skin)*clamp((248-v)/44)*(1-.9*labeled);
     const mean=.2126*red[r]+.7152*green[g]+.0722*blue[b];
     const fade=clamp(v/6)*clamp((255-v)/4);
     const cw=(1-skin)*color;
     for(let c=0;c<3;c++){
       const coarse=cool*shift[c+3]+warm*shift[c+6];
       const hDelta=c===0?hr0:c===1?hg0:hb0;
       const colorPart=coarse+(cw*hDelta-coarse)*hueConf;
       const fallback=neutral*shift[c]+colorPart;
       const local=bg*shift[c+12]+hair*shift[c+15]+cloth*shift[c+18];
       const zoneDelta=fallback*(1-.88*labeled)+.88*local+skin*shift[c+9];
       const channel=(c===0?red[r]:c===1?green[g]:blue[b])-mean;
       delta[i*3+c]=fade*(zoneDelta+(channel-zoneDelta)*mix);
     }
   }
   fields.set(p,{model,delta});return delta;
 }
 // Restore only fine luminance variations compressed by the palette curve.
 // Ignore strong boundaries and keep the same offset in all three channels.
 function recover(input,out,lut,strength=1,levels){
   const {width:w,height:h}=input;
   if(!strength||w<16||h<16||!lut)return;
   const gain=new Float32Array(256);
   for(let v=8;v<248;v++)gain[v]=strength*(.75+.08*clamp((lut[64]-128)/64))*clamp((.9-(lut[v+8]-lut[v-8])/16)/.6);
   const k=levels||new Uint8Array(w*h),data=out.data;
   if(!levels){
     const d=input.data;
     for(let i=0,j=0;i<k.length;i++,j+=4)k[i]=enc(.2126*lin[d[j]]+.7152*lin[d[j+1]]+.0722*lin[d[j+2]]);
   }
   const offsets=[-1,1,-w,w,-2,2,-2*w,2*w];
   for(let y=2;y<h-2;y++)for(let i=y*w+2;i<y*w+w-2;i++){
     const v=k[i],a=gain[v];
     if(!a)continue;
     let sum=0,weight=1;
     for(const off of offsets){
       const diff=v-k[i+off],s=Math.max(0,1-Math.abs(diff)/72);
       sum+=diff*s;weight+=s;
     }
     const j=i*4,r=data[j],g=data[j+1],b=data[j+2];
     const delta=round(clamp(a*sum/weight,-Math.min(8,r,g,b),Math.min(8,255-r,255-g,255-b)));
     data[j]+=delta;data[j+1]+=delta;data[j+2]+=delta;
   }
 }
 function render(p,model,strength,toneAmount){
   const {d,w,h,k}=p,out=new ImageData(w,h),data=out.data;
   if(!strength&&!toneAmount){data.set(d);return out}
   const colorScale=strength/100,yScale=toneAmount/100;
   if(model.palette){
     const {RGB,红,绿,蓝}=model.palette;
     const luma=table(RGB),lut=[红,绿,蓝].map(table);
     // Suppress competing hues gradually before adding the reference cast.
     const blend=1-(1-colorScale)**2,match=1-(1-yScale)**(2+clamp((luma[64]-128)/64));
     for(let i=0,j=0;i<k.length;i++,j+=4){
       const y=clamp(k[i]+match*(luma[k[i]]-k[i]),0,255),v=round(y);
       const dr=(1-blend)*(d[j]-k[i])+blend*(lut[0][v]-v);
       const dg=(1-blend)*(d[j+1]-k[i])+blend*(lut[1][v]-v);
       const db=(1-blend)*(d[j+2]-k[i])+blend*(lut[2][v]-v);
       const gs=gamutFit(y,dr,dg,db);
       const r0=y+gs*dr,g0=y+gs*dg,b0=y+gs*db;
       const changed=Math.abs(r0-d[j])+Math.abs(g0-d[j+1])+Math.abs(b0-d[j+2])>1e-3;
       const n=changed?tpdf(i):0;
       data[j]=r0+n;data[j+1]=g0+n;data[j+2]=b0+n;
       data[j+3]=d[j+3];
     }
     recover(p.image,out,luma,match,k);
     return protect(p.image,p.image,out);
   }
   const delta=field(p,model),tone=model.tone;
   for(let i=0,j=0,u=0;i<k.length;i++,j+=4,u+=3){
     const ki=k[i],y=yScale*tone[ki],yt=clamp(ki+y,0,255);
     const dr=(d[j]-ki)+colorScale*delta[u];
     const dg=(d[j+1]-ki)+colorScale*delta[u+1];
     const db=(d[j+2]-ki)+colorScale*delta[u+2];
     const gs=gamutFit(yt,dr,dg,db);
     const r0=yt+gs*dr,g0=yt+gs*dg,b0=yt+gs*db;
     const changed=Math.abs(r0-d[j])+Math.abs(g0-d[j+1])+Math.abs(b0-d[j+2])>1e-3;
     const n=changed&&yt>1&&yt<254?tpdf(i):0;
     data[j]=r0+n;data[j+1]=g0+n;data[j+2]=b0+n;
     data[j+3]=d[j+3];
   }
   return protect(p.image,p.image,out);
 }
 function evidence(){
   const {src}=current(),b=currentRef(),target=profile(b.img,area(b.img,null,b.crop));
   const label=p=>p.mask?'人像分割＋范围外估计':'按颜色估计';
   const value=(row,i)=>{
     const bin=row[i];
     if(!bin.rgb)return '—';
     const rgb=bin.rgb.map(round),diff=bin.rgb[2]-bin.rgb[1];
     return '<i class="chip" title="RGB '+rgb.join(' / ')+'" style="background:'+hex(rgb)+'"></i> '+(diff>0?'+':'')+diff.toFixed(1);
   };
   const grid=centers.map((_,i)=>i<11?'':'<tr><td>'+edges[i]+'–'+(edges[i+1]-1)+'</td><td>'+
     value(src.groups[i],0)+'</td><td>'+value(target.groups[i],0)+'</td></tr>').join('');
   const fraction=p=>pct(p.groups.reduce((v,row)=>v+row[4].n,0)/p.count);
   return '<p>蓝减绿 · A 与当前 B 的原图采样。正值表示蓝高于绿，仍需看红通道。</p>'+
     '<table style="width:100%;font-variant-numeric:tabular-nums"><tbody><tr><td>亮度</td><td>A 原片</td><td>B 参考</td></tr>'+grid+'</tbody></table>'+
     '<p>肤色权重　A '+fraction(src)+'（'+label(src)+'） · B '+fraction(target)+'（'+label(target)+'）。颜色估计可能包含相近的物体。</p>';
 }
 return {setPeople,protect,protection:img=>protections.get(img),area,recover,restorePaper,rememberSkin,profile,fit,current,render,evidence};
})();
