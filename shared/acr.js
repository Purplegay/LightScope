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
 const primaries=['红','绿','蓝'];
 const lut=Array.from({length:360},(_,h)=>{
   let dh=0,ds=0;
   primaries.forEach((c,i)=>{
     const d=Math.abs(h-i*120),w=clamp(1-Math.min(d,360-d)/120);
     dh+=w*(values[c+'原色色相']||0)*.3;
     ds+=w*(values[c+'原色饱和度']||0)/100;
   });
   return [dh,ds];
 });
 return {lut,tint:(values['阴影色调']||0)/800};
}
function renderAcr(input,plan,group,probe){
 const has=k=>group==='all'||group===k,base=plan.basic||{},out=new ImageData(input.width,input.height);
 const calibration=has('calibration')&&calibrationLut(plan.calibration);
 const enabled=has('tone'),value=k=>enabled?base[k]||0:0;
 const {hsl,rgb,hues}=lensReader,scale=2**clamp(value('曝光 EV')/2.2,-5,5);
 // For a single-palette grade, suppress original colours before the
 // channel curves so the reference cast survives desaturation.
 const mono=plan.palette&&value('饱和度')<0?-value('饱和度')/100:0;
 const curves=Object.fromEntries(Object.entries(plan.curves||{}).map(([k,p])=>[k,table(p)]));
 const cr=(k,x)=>curves[k]?curves[k][round(clamp(x)*255)]/255:x;
 const ramps=plan.grades?.map(([h,s,l])=>rgb(h||0,clamp((s||0)/100),.5).map(v=>(v-.5)*.38+(l||0)/350));
 const weights=Array.from({length:360},(_,h)=>{
   let j=hues.findIndex(q=>q>h);if(j===-1)j=8;
   const k=j-1,w=(h-hues[k])/((hues[j]||360)-hues[k]);
   return plan.hsl?.map(row=>(row[k]||0)*(1-w)+(row[j%8]||0)*w)||[0,0,0];
 });
 function fall(v,[a,b,c,d]){
   if(v<b)return b===a?0:clamp((v-a)/(b-a));
   return v<=c?1:d===c?0:clamp((d-v)/(d-c));
 }
 for(let j=0;j<input.data.length;j+=4){
   let c=[input.data[j]/255,input.data[j+1]/255,input.data[j+2]/255];
   if(mono){
     const y=enc(.2126*lin[input.data[j]]+.7152*lin[input.data[j+1]]+.0722*lin[input.data[j+2]])/255;
     c=c.map(v=>v+(y-v)*mono);
   }
   let y=.213*c[0]+.715*c[1]+.072*c[2];
   if(enabled){
     const d=toneOffset(y,base);
     c=c.map(v=>clamp(v*scale+d));
   }
   if(has('curve')&&plan.curves){
     const hi=Math.max(...c),refine=(base['优化饱和度']??100)/100;
     c=c.map((v,k)=>cr(['红','绿','蓝'][k],cr('RGB',v)*refine+(hi?v*cr('RGB',hi)/hi:cr('RGB',0))*(1-refine)));
   }
   let [h,s,l]=hsl(c);
   if(has('mixer')){
     const [dh,ds,dl]=weights[Math.floor(h)%360],f=clamp(5*s);
     h=(h+dh*.35*f+360)%360;s=clamp(s*(1+ds/100));l=clamp(l+dl*f*.0025);
   }
   s=clamp(s*(1+(mono?0:value('饱和度'))/100+(1-s)*value('自然饱和度')/100));
   if(has('point')&&plan.points){
     const H=h,S=s,L=l;
     if(probe?.pick){probe.hsl=[H,S,L];return}
     for(const p of plan.points){
       const k=.5+p.RangeAmount,w=(p.neutral?1:fall(.5+(((H/360-p.SrcHue/6+1.5)%1)-.5)/k,p.HueRange)*clamp(S*5))*
         fall(p.SrcSat+(S-p.SrcSat)/k,p.SatRange)*fall(p.SrcLum+(L-p.SrcLum)/k,p.LumRange);
       if(probe?.point===p)probe.weights[j/4]=w;
       h=(h+w*p.HueShift*60+360)%360;s+=w*p.SatScale*S;l+=w*p.LumScale*.25;
     }
   }
   c=rgb(h,clamp(s),clamp(l));
   if(has('grade')&&ramps){
     const z=clamp(l-(base['平衡']||0)*.002),mix=clamp((base['混合']??50)/100);
     const w=[(1-z)**(3-mix),4*z*(1-z),z**(3-mix),1];
     ramps.forEach((v,i)=>{for(let k=0;k<3;k++)c[k]+=v[k]*w[i]});
   }
   if(calibration){
     const [h0,s0,l0]=hsl(c.map(v=>clamp(v)));
     const [dh,ds]=calibration.lut[Math.floor(h0)%360];
     const tint=calibration.tint*(1-l0)**3;
     c=rgb((h0+dh+360)%360,clamp(s0*(1+ds)),l0);
     c[0]+=tint*.5;c[1]-=tint*.5;c[2]+=tint*.5;
   }
   for(let k=0;k<3;k++)out.data[j+k]=255*c[k];
   out.data[j+3]=255;
 }
 if(plan.palette&&has('curve'))colorTransfer.recover(input,out,curves.RGB);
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
   rendered=renderAcr(img,plan,key);slider.oninput();
   $('acrCheck').innerHTML=previewCheck(before,previewStats(rendered));
 }
 show('all');dialog.showModal();
}
