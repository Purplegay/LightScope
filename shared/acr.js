// Explanatory preview in decoded sRGB. No Adobe profiles or RAW development.
// Fit a conservative part of the observed difference. Use the same neutral
// response as the preview, then fit the point curve only to remaining error.
function toneOffset(y,b){
 return (y-.5)*(b['对比度']||0)/100+
   ((b['阴影']||0)*(1-y)**3*y+(b['高光']||0)*y**3*(1-y))*.015+
   ((b['黑色']||0)*(1-y)**5+(b['白色']||0)*y**5)*.002;
}
function matchTones(basic,curves,ref,source=info){
 const samples=[1,5,15,30,50,70,85,95,99].map(q=>{
   const v=source.q(q);
   return [v,clamp(v+.6*(ref.stats.q(q)-v),v-55,v+55)];
 });
 const gray=x=>255*clamp(x/255*2**(basic['曝光 EV']/2.2)+toneOffset(x/255,basic));
 const params=['曝光 EV','对比度','高光','阴影','白色','黑色'];
 params.forEach(k=>basic[k]=0);
 function error(){
   return samples.reduce((sum,[x,y])=>sum+(gray(x)-y)**2,0)+
     params.reduce((sum,k,i)=>sum+.05*(basic[k]*(i?1:25))**2,0);
 }
 for(const step of [16,8,4,2,1]){
   for(let iter=0;iter<3;iter++)for(const key of params){
     const ev=key==='曝光 EV',old=basic[key];
     let best=old,cost=error();
     for(const delta of [-step,step]){
       basic[key]=ev?clamp(round(old*100+delta)/100,-1,1):clamp(old+delta,-35,35);
       const score=error();if(score<cost){cost=score;best=basic[key]}
     }
     basic[key]=best;
   }
 }
 const pts=[[0,0]];
 for(const [v,target] of samples){
   const x=round(gray(v)),[last,prev]=pts.at(-1);
   if(x<last+6||x>249)continue;
   const y=clamp(round(target),Math.max(prev,x-12),Math.min(255,x+12));
   pts.push([x,y]);
 }
 pts.push([255,255]);
 if(pts.length>2)curves.RGB=pts;
}
// Fit a reproducible global approximation to the same neutral response as
// colour transfer. Keep the highlight wheel independent of the warm roll-off.
function fitPhotoColor(ref,basic,curves,grades,srcRect=box){
 const source=colorTransfer.profile(photo.image,srcRect);
 const target=colorTransfer.profile(ref.img,ref.area);
 const model=colorTransfer.fit(source,[target]);
 const gray=new ImageData(256,1);
 for(let v=0;v<256;v++)gray.data.set([v,v,v,255],4*v);
 const desired=colorTransfer.render(prepare(gray),model,70,0).data;
 for(const [start,end] of [[8,64],[64,192],[224,253]]){
   const sum=[0,0,0];let n=0;
   for(let v=start;v<end;v++){
     const count=source.hist[0][v];
     for(let c=0;c<3;c++)sum[c]+=(desired[4*v+c]-v)*count;
     n+=count;
   }
   if(n<source.count*.002){grades.push([null,null,null]);continue}
   const delta=sum.map(s=>s/n);
   const [h]=lensReader.hsl(delta.map(d=>.5+d/255));
   grades.push([round(h)%360,clamp(round((Math.max(...delta)-Math.min(...delta))*1.05),0,24),0]);
 }
 // Subtract the effect of the wheels before fitting the residual. Curve
 // abscissae are values *after* basic adjustments and the composite curve.
 const base=renderAcr(gray,{basic,curves},'all').data;
 const graded=renderAcr(gray,{basic,curves,grades},'all').data;
 const bins=[0,12,28,48,72,96,120,144,168,184,196,208,216,224,232,240,244,248,252,256];
 for(const [c,label] of ['红','绿','蓝'].entries()){
   const points=[[0,0]];
   for(let i=1;i<bins.length;i++){
     let n=0,x=0,offset=0;
     for(let v=bins[i-1];v<bins[i];v++){
       const weight=source.hist[0][v],j=4*v+c;
       n+=weight;x+=base[j]*weight;
       offset+=((desired[j]-v)-(graded[j]-base[j]))*weight;
     }
     if(!n)continue;
     const k=round(x/n),[prev,out]=points.at(-1);
     if(k<prev+4||k>251)continue;
     points.push([k,clamp(k+round(offset/n),Math.max(out+1,k-16),Math.min(k+16,Math.floor(254-(251-k)/4)))]);
   }
   points.push([255,255]);
   if(points.some(([x,y])=>x!==y))curves[label]=points;
 }
}
function acrPlan(){
 const review=deepReview.applied(false);
 if(review)return structuredClone(review.best.plan);
 const file=recipe,ref=currentRef()?.study,m=file?.measured;
 const direct=file&&!file.raw&&(file.xmp||!m||Object.keys(file.curves||{}).length||file.hsl||file.grades||file.points?.length);
 if(direct)return {...file,label:file.xmp?'XMP 记录值':'LUTLens 拟合值'};
 const basic={},hsl=[[],[],[]],grades=[],curves={};
 const paper=!!(ref&&!box&&!currentStudy()?.crop&&printFrame(photo.image));
 let reference=ref,origin=study;
 const limit=x=>clamp(round(x),-35,35);
 if(m){
   basic['黑色']=limit(m.black*2);
   basic['白色']=limit((m.white-100)*2);
   basic['对比度']=limit(m.contrast_delta);
   ['阴影','曝光 EV','高光'].forEach((k,i)=>basic[k]=i===1?round(m.tones[i].delta*4)/100:limit(m.tones[i].delta*2));
   m.tones.forEach(t=>{
     const [h,s]=lensReader.hsl(t.rgb);
     grades.push([round(h)%360,clamp(round(s*70),0,45),0]);
   });
 }else if(ref){
   const b=currentRef(),area=colorTransfer.area(b.img,null,b.crop);
   const srcRect=colorTransfer.area(photo.image,box,currentStudy()?.crop);
   const model=colorTransfer.fit(colorTransfer.profile(photo.image,srcRect),[colorTransfer.profile(b.img,area)]);
   if(model.palette)return {paper,label:'参考色调曲线',suggested:true,palette:true,
     basic:{'饱和度':-96},curves:structuredClone(model.palette),points:[],grades:[]};
   const {stats,study:target}=styleView(b);
   const source=paper?styleView(currentStudy()).stats:info;
   reference=target;
   if(paper)origin=styleView(currentStudy()).study;
   matchTones(basic,curves,{stats},source);
   fitPhotoColor({...b,area},basic,curves,grades,srcRect);
 }
 lensReader.colors.forEach((_,i)=>{
   const a=origin.hsl[i],b=reference?.hsl[i],c=m?.colors[i];
   const v=c?[c.hue_delta,c.sat_delta,c.lum_delta]:
     a&&b&&Math.min(a.share,b.share)>=.003?[b.h-a.h,b.s-a.s,b.l-a.l]:[null,null,null];
   v.forEach((n,j)=>hsl[j].push(n==null?null:limit(n*(j===0?1.3:.65))));
 });
 return {paper,basic,hsl,grades,curves,points:[],label:m?'LUT 采样建议值':ref?'双图建议值':'未载入参考',suggested:true};
}
function acrRows(plan){
 const bar=(key,val,max=100,ink='var(--accent)')=>{
   const extent=clamp(val/max,-1,1)*50;
   return '<div class="acrLine"><span>'+key+'</span><i><u style="background:'+ink+';left:'+Math.min(50,50+extent)+'%;width:'+Math.abs(extent)+'%"></u></i><b>'+(val>0?'+':'')+val+'</b></div>';
 };
 const out=[];
 const basic=Object.entries(plan.basic||{}).filter(([k,v])=>Number.isFinite(v)&&!['混合','平衡','优化饱和度'].includes(k));
 if(basic.length)out.push(['tone','基本',basic.map(([k,v])=>bar(k,v,k==='曝光 EV'?5:100)).join(''),'先看灰阶和亮部纹理，再看色彩。']);
 const curves=Object.entries(plan.curves||{});
 if(curves.length){
   const ink={RGB:'#eef5ff',红:'#ff8884',绿:'#80e5ac',蓝:'#7bb7ff'};
   out.push(['curve','曲线','<svg class="acrPlot" viewBox="-5 -5 265 265"><path d="M0 255L255 0 M0 128H255 M128 0V255" stroke="#50617a" stroke-dasharray="4 3"/>'+
     curves.map(([n,pts])=>'<polyline fill="none" stroke="'+ink[n]+'" stroke-width="2.5" points="'+pts.map(([x,y])=>x+','+(255-y)).join(' ')+'"/>').join('')+'</svg>'+
     curves.map(([n,p])=>'<p style="color:'+ink[n]+'">'+n+'　'+p.map(q=>q.join('→')).join(' ')+'</p>').join(''),'横轴输入、纵轴输出。高光端过平时检查皮肤纹理。']);
 }
 if(plan.hsl?.some(row=>row.some(Number.isFinite)))out.push(['mixer','颜色混合器',plan.hsl.map((row,i)=>'<h3>'+['色相','饱和度','明亮度'][i]+'</h3>'+
   row.map((v,j)=>Number.isFinite(v)?bar(lensReader.colors[j],v,100,'hsl('+lensReader.hues[j]+' 75% 65%)'):'').join('')).join(''),'同色服装和皮肤会一起变化，先单独检查橙色。']);
 if(plan.grades?.some(g=>g.some(Number.isFinite)))out.push(['grade','颜色分级',plan.grades.map((g,i)=>g.some(Number.isFinite)?'<p><i class="chip" style="display:inline-block;background:hsl('+(g[0]||0)+' '+(g[1]||0)+'% 55%)"></i> '+[...lensReader.tones,'全局'][i]+'　H '+(g[0]??'—')+'°　S '+(g[1]??'—')+'　L '+(g[2]??'—')+'</p>':'').join(''),'看中性区域和明暗交界，检查阴影偏色是否侵入肤色。']);
 if(plan.points?.length)out.push(['point','点颜色',plan.points.map((p,i)=>'<h3><i class="chip" style="background:'+hex(lensReader.rgb(p.SrcHue*60,p.SrcSat,p.SrcLum).map(v=>255*v))+'"></i>点 '+(i+1)+' · '+round(p.SrcHue*60)+'°</h3>'+['HueShift','SatScale','LumScale'].map((k,j)=>bar(['色相偏移','饱和偏移','明度偏移'][j],round(p[k]*100))).join('')).join(''),'检查取样范围是否误选其他区域。只看点颜色时基于原片取样，叠加后选区可能改变。']);
 const cal=Object.entries(plan.calibration||{}).filter(([,v])=>v);
 if(cal.length)out.push(['calibration','校准',cal.map(([name,v])=>bar(name,v)).join(''),'按文件记录近似模拟原色和阴影偏色，不含相机配置。']);
 return out;
}

// Keep the stored edits intact. Three settings share the basic dictionary but
// belong to other groups in the UI and must follow their own switches.
function enabledAcr(plan,off){
 const p={...plan,basic:{...plan.basic}};
 if(off.has(0))for(const k of Object.keys(p.basic)){
   if(!['优化饱和度','混合','平衡'].includes(k))delete p.basic[k];
 }
 if(off.has(1)){delete p.curves;delete p.basic['优化饱和度']}
 if(off.has(2))delete p.hsl;
 if(off.has(3)){delete p.grades;delete p.basic['混合'];delete p.basic['平衡']}
 if(off.has(4))delete p.points;
 if(off.has(5))delete p.calibration;
 return p;
}
// A display-space approximation for the read-only primary settings. It does
// not reconstruct the camera profile or the raw sensor matrix.
function calibrationLut(values){
 if(!values||!Object.values(values).some(Boolean))return null;
 const rH=(values['红原色色相']||0)*.3,rS=(values['红原色饱和度']||0)/100;
 const gH=(values['绿原色色相']||0)*.3,gS=(values['绿原色饱和度']||0)/100;
 const bH=(values['蓝原色色相']||0)*.3,bS=(values['蓝原色饱和度']||0)/100;
 const lut=new Float32Array(720);
 for(let h=0;h<360;h++){
   const d0=Math.min(h,360-h),w0=d0<120?1-d0/120:0;
   const d1=Math.abs(h-120),w1=d1<120?1-d1/120:0;
   const d2=Math.abs(h-240),w2=d2<120?1-d2/120:0;
   lut[h*2]=w0*rH+w1*gH+w2*bH;
   lut[h*2+1]=w0*rS+w1*gS+w2*bS;
 }
 return {lut,tint:(values['阴影色调']||0)/800};
}
function renderAcr(input,plan,group,probe){
 const has=k=>group==='all'||group===k,base=plan.basic||{},out=new ImageData(input.width,input.height);
 const calibration=has('calibration')&&calibrationLut(plan.calibration);
 const enabled=has('tone'),value=k=>enabled?base[k]||0:0;
 const {rgb,hues}=lensReader;
 const evVal=value('曝光 EV'),scale=2**clamp(evVal/2.2,-5,5);
 const cCon=value('对比度')/100,cSh=value('阴影')*.015,cHi=value('高光')*.015;
 const cBlk=value('黑色')*.002,cWht=value('白色')*.002;
 const hasTone=enabled&&(evVal!==0||cCon!==0||cSh!==0||cHi!==0||cBlk!==0||cWht!==0);
 const satRaw=value('饱和度'),vibVal=value('自然饱和度')/100;
 // For a single-palette grade, suppress original colours before the
 // channel curves so the reference cast survives desaturation.
 const mono=plan.palette&&satRaw<0?-satRaw/100:0;
 const satAdd=(mono?0:satRaw)/100;
 const rawCurves=has('curve')&&plan.curves;
 const cRGB=rawCurves?.RGB?table(rawCurves.RGB):null;
 const cR=rawCurves?.['红']?table(rawCurves['红']):null;
 const cG=rawCurves?.['绿']?table(rawCurves['绿']):null;
 const cB=rawCurves?.['蓝']?table(rawCurves['蓝']):null;
 const hasCurve=!!(cRGB||cR||cG||cB);
 const refine=(base['优化饱和度']??100)/100,invRefine=1-refine;
 const cRGB0=cRGB?cRGB[0]/255:0;
 const hasMixer=!!(has('mixer')&&plan.hsl&&plan.hsl.some(row=>row&&row.some(Boolean)));
 let weights=null;
 if(hasMixer){
   weights=new Float32Array(1080);
   for(let h=0;h<360;h++){
     let j=hues.findIndex(q=>q>h);if(j===-1)j=8;
     const k=j-1,w=(h-hues[k])/((hues[j]||360)-hues[k]),j8=j%8,o=h*3;
     for(let m=0;m<3;m++)weights[o+m]=(plan.hsl[m]?.[k]||0)*(1-w)+(plan.hsl[m]?.[j8]||0)*w;
   }
 }
 const points=has('point')&&plan.points?.length?plan.points:null;
 const needHsl=!!(hasMixer||satAdd!==0||vibVal!==0||points||probe?.pick);
 const rawGrades=has('grade')&&plan.grades?.length?plan.grades:null;
 let ramps=null,rampCount=0;
 if(rawGrades){
   const tmp=[];
   for(let i=0;i<rawGrades.length;i++){
     const g=rawGrades[i];
     if(!g)continue;
     const rr=rgb(g[0]||0,clamp((g[1]||0)/100),.5),dl=(g[2]||0)/350;
     tmp.push((rr[0]-.5)*.38+dl,(rr[1]-.5)*.38+dl,(rr[2]-.5)*.38+dl);
   }
   if(tmp.some(Boolean)){ramps=new Float32Array(tmp);rampCount=tmp.length/3}
 }
 const gradeBal=(base['平衡']||0)*.002,gradePow=3-clamp((base['混合']??50)/100);
 function fall(v,r){
   const a=r[0],b=r[1],c=r[2],d=r[3];
   if(v<b)return b===a?0:clamp((v-a)/(b-a));
   return v<=c?1:d===c?0:clamp((d-v)/(d-c));
 }
 const src=input.data,dst=out.data,len=src.length;
 const calLut=calibration?calibration.lut:null,calTint=calibration?calibration.tint:0;
 for(let j=0;j<len;j+=4){
   const sr=src[j],sg=src[j+1],sb=src[j+2];
   let r=sr/255,g=sg/255,b=sb/255;
   if(mono){
     const ym=enc(.2126*lin[sr]+.7152*lin[sg]+.0722*lin[sb])/255;
     r+=(ym-r)*mono;g+=(ym-g)*mono;b+=(ym-b)*mono;
   }
   if(hasTone){
     const y=.213*r+.715*g+.072*b,iy=1-y,iy2=iy*iy,y2=y*y;
     const d=(y-.5)*cCon+(cSh*iy2*iy*y+cHi*y2*y*iy)+(cBlk*iy2*iy2*iy+cWht*y2*y2*y);
     r=clamp(r*scale+d);g=clamp(g*scale+d);b=clamp(b*scale+d);
   }
   if(hasCurve){
     if(cRGB){
       if(invRefine){
         const hi=r>g?(r>b?r:b):(g>b?g:b);
         const sHi=hi?cRGB[round(clamp(hi)*255)]/(255*hi):0;
         r=cRGB[round(clamp(r)*255)]/255*refine+(hi?r*sHi:cRGB0)*invRefine;
         g=cRGB[round(clamp(g)*255)]/255*refine+(hi?g*sHi:cRGB0)*invRefine;
         b=cRGB[round(clamp(b)*255)]/255*refine+(hi?b*sHi:cRGB0)*invRefine;
       }else{
         r=cRGB[round(clamp(r)*255)]/255;
         g=cRGB[round(clamp(g)*255)]/255;
         b=cRGB[round(clamp(b)*255)]/255;
       }
     }
     if(cR)r=cR[round(clamp(r)*255)]/255;
     if(cG)g=cG[round(clamp(g)*255)]/255;
     if(cB)b=cB[round(clamp(b)*255)]/255;
   }
   let l;
   if(needHsl){
     const max=r>g?(r>b?r:b):(g>b?g:b),min=r<g?(r<b?r:b):(g<b?g:b),d=max-min;
     l=(max+min)*.5;
     let h=0,s=0;
     if(d>=1e-7){
       h=((max===r?(g-b)/d:max===g?2+(b-r)/d:4+(r-g)/d)*60+360)%360;
       s=d/(1-Math.abs(2*l-1));
     }
     if(hasMixer){
       const o=(Math.floor(h)%360)*3,f=s<.2?5*s:1;
       h=(h+weights[o]*.35*f+360)%360;
       s=clamp(s*(1+weights[o+1]/100));
       l=clamp(l+weights[o+2]*f*.0025);
     }
     if(satAdd||vibVal)s=clamp(s*(1+satAdd+(1-s)*vibVal));
     if(points||probe?.pick){
       const H=h,S=s,L=l;
       if(probe?.pick){probe.hsl=[H,S,L];return}
       if(points){
         for(let pi=0;pi<points.length;pi++){
           const p=points[pi],k=.5+p.RangeAmount;
           const w=(p.neutral?1:fall(.5+(((H/360-p.SrcHue/6+1.5)%1)-.5)/k,p.HueRange)*clamp(S*5))*
             fall(p.SrcSat+(S-p.SrcSat)/k,p.SatRange)*fall(p.SrcLum+(L-p.SrcLum)/k,p.LumRange);
           if(probe?.point===p)probe.weights[j>>2]=w;
           if(w){h=(h+w*p.HueShift*60+360)%360;s+=w*p.SatScale*S;l+=w*p.LumScale*.25}
         }
       }
     }
     s=clamp(s);l=clamp(l);
     const a=s*(l<.5?l:1-l),h30=h/30;
     const k0=h30%12,k8=(8+h30)%12,k4=(4+h30)%12;
     r=l-a*Math.max(-1,Math.min(k0-3,9-k0,1));
     g=l-a*Math.max(-1,Math.min(k8-3,9-k8,1));
     b=l-a*Math.max(-1,Math.min(k4-3,9-k4,1));
   }else if(ramps){
     const max=r>g?(r>b?r:b):(g>b?g:b),min=r<g?(r<b?r:b):(g<b?g:b);
     l=(max+min)*.5;
   }
   if(ramps){
     const z=clamp(l-gradeBal),w0=(1-z)**gradePow,w1=4*z*(1-z),w2=z**gradePow;
     r+=ramps[0]*w0;g+=ramps[1]*w0;b+=ramps[2]*w0;
     if(rampCount>1){r+=ramps[3]*w1;g+=ramps[4]*w1;b+=ramps[5]*w1}
     if(rampCount>2){r+=ramps[6]*w2;g+=ramps[7]*w2;b+=ramps[8]*w2}
     if(rampCount>3){r+=ramps[9];g+=ramps[10];b+=ramps[11]}
   }
   if(calLut){
     const cr0=clamp(r),cg0=clamp(g),cb0=clamp(b);
     const max=cr0>cg0?(cr0>cb0?cr0:cb0):(cg0>cb0?cg0:cb0);
     const min=cr0<cg0?(cr0<cb0?cr0:cb0):(cg0<cb0?cg0:cb0);
     const l0=(max+min)*.5,d=max-min;
     let h0=0,s0=0;
     if(d>=1e-7){
       h0=((max===cr0?(cg0-cb0)/d:max===cg0?2+(cb0-cr0)/d:4+(cr0-cg0)/d)*60+360)%360;
       s0=d/(1-Math.abs(2*l0-1));
     }
     const o=(Math.floor(h0)%360)*2;
     const h1=(h0+calLut[o]+360)%360,s1=clamp(s0*(1+calLut[o+1]));
     const a=s1*(l0<.5?l0:1-l0),h30=h1/30;
     const k0=h30%12,k8=(8+h30)%12,k4=(4+h30)%12;
     const tint=calTint*(1-l0)**3;
     r=l0-a*Math.max(-1,Math.min(k0-3,9-k0,1))+tint*.5;
     g=l0-a*Math.max(-1,Math.min(k8-3,9-k8,1))-tint*.5;
     b=l0-a*Math.max(-1,Math.min(k4-3,9-k4,1))+tint*.5;
   }
   dst[j]=255*r;dst[j+1]=255*g;dst[j+2]=255*b;dst[j+3]=255;
 }
 if(plan.palette&&cRGB)colorTransfer.recover(input,out,cRGB);
 return plan.paper?colorTransfer.restorePaper(input,out,printFrame(input)):out;
}
// Apply the same reference-dependent skin protection in both ACR preview surfaces.
function renderAcrPreview(input,plan,source,area,probe){
 const out=renderAcr(input,plan,'all',probe);
 return source?colorTransfer.protect(source,input,out,area):out;
}
function previewStats(img){
 const p=prepare(img),bounds=colorTransfer.area(photo.image,box,currentStudy()?.crop)?.map((v,i)=>Math[i<2?'floor':'ceil'](v*(i%2?p.h/photo.h:p.w/photo.w)));
 const a=analyze(p,bounds);
 return {shadow:(a.counts[0]+a.counts[1])/a.n,median:a.q(50),high:a.q(95),clip:a.clip/a.n};
}
function previewCheck(before,after){
 const ref=styleView(currentRef())?.study;
 const row=(name,key,format=String)=>'<span>'+name+'</span><b>'+format(before[key])+'</b><b class="result">'+format(after[key])+'</b>'+(ref?'<b>'+format(ref[key])+'</b>':'');
 const risks=[];
 if(after.clip>before.clip+.005)risks.push('通道触顶增加，先回退曝光或高光。');
 if(ref&&Math.abs(after.shadow-ref.shadow)>Math.abs(before.shadow-ref.shadow)+.02)risks.push('暗部占比离 B 更远，检查补光或背景遮挡。');
 if(ref&&Math.abs(after.median-ref.median)>Math.abs(before.median-ref.median)+4)risks.push('中间调差距变大，先减弱整体影调调整。');
 if(!risks.length)risks.push('再核对肤色和鼻影边缘。灰度接近也可能来自不同的布光。');
 return '<div class="acrStats" style="--cols:'+(ref?3:2)+'"><span>'+(box?'A 选区':'缩图')+'</span><b>原图</b><b class="result">模拟</b>'+(ref?'<b>参考 B</b>':'')+
   row('暗部','shadow',pct)+row('中间调 P50','median')+row('亮部 P95','high')+'</div><p>'+risks.join('')+'</p>';
}
function openAcr(){
 const plan=acrDesk.plan(),rows=acrRows(plan),dialog=$('acr');
 if(!rows.length)return toast('暂无可模拟的参数，请在复现步骤查看文件记录');
 $('acrSource').textContent=($('deskStatus')?.textContent||plan.label)+' · 使用 A 图的缩略图，仅模拟列出的参数。'+(plan.suggested?'建议值按差异缩小，逐组试用。':'')+'不模拟 Adobe RAW、相机配置和局部蒙版。';
 const canvas=$('acrPhoto'),ctx=canvas.getContext('2d'),s=Math.min(1,760/Math.max(photo.w,photo.h));
 canvas.width=Math.max(1,round(photo.w*s));canvas.height=Math.max(1,round(photo.h*s));
 ctx.drawImage($('raw'),0,0,canvas.width,canvas.height);
 const img=deepReview.input(ctx.getImageData(0,0,canvas.width,canvas.height)),slider=$('acrSplit');
 const before=previewStats(img);
 let rendered;
 slider.value=50;
 slider.oninput=()=>{
   slider.style.setProperty('--v',slider.value+'%');
   const x=round(canvas.width*slider.value/100);
   ctx.putImageData(img,0,0);
   if(x<canvas.width)ctx.putImageData(rendered,0,0,x,0,canvas.width-x,canvas.height);
   if(x>0&&x<canvas.width){ctx.fillStyle='#f2ffff';ctx.fillRect(x,0,1,canvas.height)}
 };
 const tabs=[['all','全部'],...rows];
 function show(key){
   $('acrTabs').replaceChildren(...tabs.map(([k,t])=>btn(t,()=>show(k),k===key?'sel':'')));
   $('acrValues').innerHTML=rows.filter(([k])=>key==='all'||key===k).map(([,label,html,tip])=>'<section><h3>'+label+'</h3><p>'+tip+'</p>'+html+'</section>').join('');
   $('acrValues').scrollTop=0;
   rendered=renderAcr(img,plan,key);
   if(currentRef()&&photo?.image)colorTransfer.protect(photo.image,img,rendered);
   slider.oninput();
   $('acrCheck').innerHTML=previewCheck(before,previewStats(rendered));
 }
 show('all');dialog.showModal();
}
