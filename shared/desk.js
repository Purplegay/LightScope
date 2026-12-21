// Temporary study controls. Keep the imported recipe and the measured image untouched.
const acrDesk=(()=>{
 const groups=['基本','曲线','混色','分级','点颜色','校准'];
 const colors=['#e5edf8','#ff747d','#6ddda6','#7caaff'];
 const channels=['RGB','红','绿','蓝'];
 let state,tab=0,mixer=0,wheel=0,channel=0,node=1,sample=0,original,preview;
 function current(){
   const ref=currentRef();
   const review=deepReview.applied(false),skin=colorTransfer.protection(photo?.image);
   if(state&&state.skin!==skin){state.skin=skin;preview=null}
   if(!state||state.review!==review||study!==state.study||recipe!==state.recipe||ref!==state.ref||photo!==state.photo){
     const source=acrPlan();
     state={study,recipe,ref,photo,source,review,skin};
     reset();small=original=preview=null;
     const hasValues=rows=>rows?.some(row=>row.some(Number.isFinite));
     tab=Object.values(source.basic||{}).some(Number.isFinite)?0:
       Object.keys(source.curves||{}).length?1:hasValues(source.hsl)?2:
       hasValues(source.grades)?3:source.points?.length?4:Object.keys(source.calibration||{}).length?5:0;
   }
   return state;
 }
 let picking=false,maskOn=false,hitLabel='';
 const widths=new WeakMap();
 const selection=document.createElement('canvas');
 selection.id='pointMask';selection.hidden=true;
 const pairActive=()=>page===4&&paired&&pairView==='ACR 试看';
 function reset(){
   picking=maskOn=false;selection.hidden=true;
   const p=structuredClone(state.source);
   p.basic??={};p.curves??={};p.points??=[];
   state.initialPoints=structuredClone(p.points);
   p.hsl??=Array.from({length:3},()=>Array(8).fill(null));
   p.grades??=[];while(p.grades.length<4)p.grades.push([null,null,null]);
   state.plan=p;state.off=new Set();state.dirty=state.addedSample=false;preview=null;
   channel=Math.max(0,channels.findIndex(k=>p.curves[k]));node=1;sample=wheel=mixer=0;
 }
 const active=()=>page===4&&!paired&&mode==='ACR 试看';
 function sourcePixels(){
   current();
   if(!original){
     const c=document.createElement('canvas'),scale=Math.min(1,820/Math.max(photo.w,photo.h));
     c.width=Math.max(1,round(photo.w*scale));c.height=Math.max(1,round(photo.h*scale));
     const ctx=c.getContext('2d');ctx.drawImage($('raw'),0,0,c.width,c.height);
     original=deepReview.input(ctx.getImageData(0,0,c.width,c.height));
   }
   return original;
 }
 function pixels(){
   const plan=effective(),input=sourcePixels();
   if(!preview){
     const point=maskOn&&tab===4&&plan.points?.[sample];
     const probe=point?{point,weights:new Float32Array(input.width*input.height)}:null;
     const result=renderAcrPreview(input,plan,state.ref&&photo.image,null,probe);
     if(probe)drawSelection(probe.weights,input.width,input.height);
     preview=document.createElement('canvas');preview.width=result.width;preview.height=result.height;
     preview.getContext('2d').putImageData(result,0,0);
   }
   return preview;
 }
 // Keep the overlay out of the rendered image, exports and subsequent samples.
 function drawSelection(weights,w,h){
   const ink=new ImageData(w,h),d=ink.data;
   let hits=0;
   for(let i=0;i<weights.length;i++){
     const a=weights[i],j=i*4;
     if(a<=0){d[j+3]=148;continue}
     hits++;
     const edge=(i%w&&weights[i-1]===0)||(i%w<w-1&&weights[i+1]===0)||
       (i>=w&&weights[i-w]===0)||(i+w<weights.length&&weights[i+w]===0);
     d[j]=37;d[j+1]=238;d[j+2]=255;d[j+3]=edge?230:24+42*a;
   }
   selection.width=w;selection.height=h;
   selection.getContext('2d').putImageData(ink,0,0);
   selection.hidden=!hits;
   hitLabel=hits?'色样 '+(sample+1)+' · 命中 '+(hits*1000<w*h?'不到 0.1%':pct(hits/(w*h)))+' · Esc 隐藏':'当前色样没有命中，请扩大范围或重新取色';
   $('hint').textContent=hitLabel;
   if(hits){
     const host=pairActive()?$('pairA').parentNode:frame;
     if(selection.parentNode!==host)host.insertBefore(selection,pairActive()?null:$('overlay'));
   }
 }
 function toggle(){
   if(active()){paired=!!refs.length;mode='原片';pairView='原图'}
   else{paired=false;region=false;mode='ACR 试看';split=.5}
   updateMode();paint();sync();
 }
 function syncView(){
   if(!active()&&!pairActive()||tab!==4||region||state?.off.has(4))picking=maskOn=false;
   if(!maskOn){
     if(hitLabel&&active())$('hint').textContent='左侧原片 · 右侧 ACR 本地模拟';
     if(hitLabel&&pairActive())$('hint').textContent='A 当前试调 · B 参考图';
     hitLabel='';
     selection.hidden=true;
   }
   else if(selection.parentNode&&selection.parentNode!==(pairActive()?$('pairA').parentNode:frame))preview=null;
   frame.classList.toggle('takingColor',picking);
   $('pairA').classList.toggle('takingColor',picking);
   const pick=$('pointPick'),mask=$('pointShow');
   if(pick){
     pick.setAttribute('aria-pressed',String(picking));
     pick.textContent=picking?'取消取色':'吸管取色';
     mask.setAttribute('aria-pressed',String(maskOn));
     mask.textContent=maskOn?'隐藏选区':'显示选区';
   }
 }
 function pointView(){
   region=false;preview=null;
   if(paired)pairView='ACR 试看';
   else if(!active()){mode='ACR 试看';split=.5}
   updateMode();if(!paired)paint();
 }
 function createPoint([h,s,l]){
   const range=v=>[-.3,-.12,.12,.3].map(d=>clamp(v+d));
   return {SrcHue:h/60,SrcSat:s,SrcLum:l,HueShift:0,SatScale:0,LumScale:0,RangeAmount:.5,
     neutral:s<.015,HueRange:[.39,.46,.54,.61],SatRange:s<.015?[0,0,.025,.08]:range(s),LumRange:range(l)};
 }
 function ensurePoints(){
   const p=state.plan;
   if(p.points.length)return;
   p.points=study.palette.map(({color})=>createPoint(lensReader.hsl(color.map(v=>v/255))));
   state.initialPoints=structuredClone(p.points);
 }
 function takeSample(e,el){
   if(!picking||e.button!==0||page!==4||paired!==(el===$('pairA')))return false;
   const r=el.getBoundingClientRect(),input=sourcePixels();
   const scale=Math.min(r.width/photo.w,r.height/photo.h);
   if(!scale)return true;
   const u=(e.clientX-r.left-r.width/2)/(scale*photo.w)+.5;
   const v=(e.clientY-r.top-r.height/2)/(scale*photo.h)+.5;
   if(u<0||v<0||u>=1||v>=1){toast('请点在 A 图照片内');return true}
   const j=4*(Math.floor(v*input.height)*input.width+Math.floor(u*input.width));
   const probe={pick:true};
   renderAcr(new ImageData(input.data.slice(j,j+4),1,1),effective(),'all',probe);
   editHistory.record('desk');
   ensurePoints();
   const point=createPoint(probe.hsl);
   state.addedSample=true;
   sample=state.plan.points.push(point)-1;state.initialPoints.push(structuredClone(point));
   picking=false;maskOn=true;pointView();build();
   return true;
 }
 $('pairA').addEventListener('pointerdown',e=>takeSample(e,$('pairA')));
 document.addEventListener('keydown',e=>{
   if(e.key!=='Escape'||document.querySelector('dialog[open]')||!picking&&!maskOn)return;
   e.stopPropagation();
   if(picking)picking=false;else maskOn=false;
   syncView();updateMode();
 });
 function sync(){
   syncView();
   const button=$('deskLive');if(!button)return;
   button.textContent=active()?'退出试看':'分屏试看';
   button.setAttribute('aria-pressed',String(active()));
   $('deskReset').disabled=!state.dirty&&!state.off.size&&!state.addedSample;
   $('deskAll').textContent=state.off.size===groups.length?'全部开启':'全部关闭';
   $('deskAll').title=state.off.size?'已关闭 '+muted().join('、'):'暂停所有调整并保留数值';
   $('deskStatus').textContent=state.dirty?'临时试调':state.source.label;
 }
 function changed(){
   state.dirty=true;preview=null;explain();
   if(pairActive()){
     sync();cancelAnimationFrame(renderId);
     renderId=requestAnimationFrame(()=>{if(pairActive())drawPair(true)});
   }else if(!active())toggle();
   else{sync();lazyPaint()}
 }
 const buttons=(key,list,index)=>'<div class="deskSwitch">'+list.map((t,i)=>'<button type="button" data-'+key+'="'+i+'" aria-pressed="'+(i===index)+'">'+t+'</button>').join('')+'</div>';
 const effective=()=>{
   const s=current();return enabledAcr(s.plan,s.off);
 };
 const muted=()=>groups.filter((_,i)=>current().off.has(i));
 const tips=[
   '控制整体曝光、明暗层次和鲜艳程度。先看最亮和最暗处是否还留有纹理。',
   '曲线向上提亮，向下压暗。单色通道会改变对应亮度范围的偏色。',
   '只改变指定颜色及其邻近色。同色的皮肤、衣物和背景可能一起变化。',
   '给不同明暗区域加色。饱和度为零时，只改色相看不到变化。',
   '选择色样后查看命中区域。范围量控制选区，三个偏移都为零时颜色不变。',
   '根据导入文件近似模拟三原色和阴影偏色。原始记录保持只读。'
 ];
 let measureTimer,small;
 function explain(){
   const el=$('deskExplain');if(!el)return;
   const off=state.off.has(tab),point=tab===4&&state.plan.points[sample];
   const list=photoSlides.steps(state.plan).filter(s=>s.group===tab);
   $('deskTip').textContent=(off?'已关闭，保留数值。':'')+tips[tab];
   const items=$('deskStepsList');
   items.replaceChildren(...list.map(s=>{
     const line=document.createElement('p');
     line.textContent=s.title+' '+s.settings+'　'+s.effect;
     return line;
   }));
   $('deskStepsCount').textContent=(off?'已保留 ':'查看 ')+list.length+' 项调整';
   items.parentElement.hidden=!list.length;
   const label=$('deskImpact'),map=$('deskMap');
   clearTimeout(measureTimer);
   $('deskCompare').disabled=!list.length;
   if(!list.length&&!point){
     map.hidden=true;
     label.textContent=tab===5?'没有可模拟的校准记录。':'本组没有改变画面的参数。';
     return;
   }
   if(map.hidden)label.textContent='正在比较…';
   measureTimer=setTimeout(()=>{
     if(!el.isConnected||page!==4)return;
     if(!small){
       const c=document.createElement('canvas'),s=Math.min(1,300/Math.max(photo.w,photo.h));
       c.width=Math.max(1,round(photo.w*s));c.height=Math.max(1,round(photo.h*s));
       const ctx=c.getContext('2d');ctx.drawImage($('raw'),0,0,c.width,c.height);
       small=deepReview.input(ctx.getImageData(0,0,c.width,c.height));
     }
     const n=small.width*small.height,switches=new Set(state.off);
     const probe=point?{point,weights:new Float32Array(n)}:null;
     switches.delete(tab);
     const enabled=renderAcr(small,enabledAcr(state.plan,switches),'all',probe);
     switches.add(tab);
     const disabled=renderAcr(small,enabledAcr(state.plan,switches),'all');
     let hits=0,changed=0,peak=0;
     const marks=new Uint8ClampedArray(n);
     for(let i=0,j=0;i<n;i++,j+=4){
       const a=enabled.data,b=disabled.data;
       const d=Math.max(Math.abs(a[j]-b[j]),Math.abs(a[j+1]-b[j+1]),Math.abs(a[j+2]-b[j+2]));
       if(d)changed++;
       if(probe?.weights[i]>0)hits++;
       marks[i]=probe?round(probe.weights[i]*255):d;
       peak=Math.max(peak,marks[i]);
     }
     const ratio=q=>q&&q/n<.001?'不到 0.1%':pct(q/n);
     label.textContent=(probe?'色样 '+(sample+1)+' 命中 '+ratio(hits)+'。':'')+
       (changed?'本组开关影响 '+ratio(changed)+' 的预览像素。':'本组开关未产生可见变化。')+
       (peak?(probe?'青色标出选区。':'青色越亮，变化越大。'):'');
     if(!peak){map.hidden=true;return}
     map.hidden=false;map.width=small.width;map.height=small.height;
     const ink=[79,238,249];
     for(let i=0,j=0;i<n;i++,j+=4){
       const w=probe?marks[i]/255:Math.sqrt(marks[i]/peak);
       for(let c=0;c<3;c++)disabled.data[j+c]=disabled.data[j+c]*(.56-.36*w)+ink[c]*w*.8;
     }
     map.getContext('2d').putImageData(disabled,0,0);
   },100);
 }
 function switches(){
   return '<div class="deskGroups">'+groups.map((name,i)=>{
     const on=!state.off.has(i);
     return '<div><button data-group="'+i+'" aria-pressed="'+(tab===i)+'">'+name+'</button>'+
       '<button role="switch" aria-label="'+name+'效果" aria-checked="'+on+'" data-enable="'+i+'" title="'+(on?'关闭':'开启')+name+'"><i></i></button></div>';
   }).join('')+'</div>';
 }
 function toggleGroup(i){
   if(i<0){
     state.off=state.off.size===groups.length?new Set():new Set(groups.keys());
   }else{
     tab=i;
     if(state.off.has(i))state.off.delete(i);else state.off.add(i);
   }
   preview=null;
   build();
   if(pairActive())drawPair(true);else if(!active())toggle();else paint();
   if(i>=0){
     const control=$('deskControls').querySelector('[data-enable="'+i+'"]');
     control.classList.add('flipped');control.focus({preventScroll:true});
   }
 }
 // Both the main desk and the slide desk render the same ACR controls.
 function fields(p,{tab,mixer,wheel,channel,node,sample},lesson=false){
   const bindings=[];
   function slider(label,obj,key,min=-100,max=100,ink='',mult=1,step=1,initial=0){
     const raw=obj[key]??(lesson?initial/mult:null),v=Number.isFinite(raw)?+(raw*mult).toFixed(2):null;
     bindings.push({obj,key,mult,step,min});
     return '<label class="deskLine"><span>'+label+'</span><input aria-label="'+label+'" type="range" min="'+min+'" max="'+max+'" step="'+step+'" value="'+(v??initial)+'" style="--ink:'+ (ink||'linear-gradient(90deg,#242b36,#a5afbc,#f2f5fa)')+'"><output>'+format(v,min,step)+'</output></label>';
   }
   function format(v,min,step){return v==null?'—':(min<0&&v>0?'+':'')+(step===.01?v.toFixed(2):v)}
   const b=p.basic;
   let body='';
   if(tab===0){
     body=['曝光 EV','对比度','高光','阴影','白色','黑色','自然饱和度','饱和度'].map((k,i)=>
       i===0?slider(k,b,k,-5,5,'',1,.01):slider(k,b,k,-100,100,i<6?'':'linear-gradient(90deg,#777e89,#3cc9bd,#ed7e68)')).join('');
   }
   if(tab===1){
     const key=channels[channel],ink=colors[channel],line=p.curves[key],pts=line||X.map(x=>[x,x]);
     node=clamp(node,0,pts.length-1);
     const trace=Array.from(table(pts),(v,x)=>x+','+(255-v)).join(' ');
     body=buttons('channel',channels.map((k,i)=>'<i style="background:'+colors[i]+'"></i>'+k),channel)+
       '<svg id="'+(lesson?'slidePlot':'deskPlot')+'" viewBox="-6 -6 267 267" aria-label="点曲线"><path stroke="#384053" fill="none" d="M0 0H255V255H0Z M64 0V255 M128 0V255 M192 0V255 M0 64H255 M0 128H255 M0 192H255"/><path d="M0 255L255 0" stroke="#8995a9" stroke-dasharray="4 4"/><polyline fill="none" stroke="'+ink+'" stroke-width="2" points="'+trace+'"/>'+
       pts.map(([x,y],i)=>'<circle data-node="'+i+'" cx="'+x+'" cy="'+(255-y)+'" r="'+(i===node?5:3.6)+'" stroke="'+ink+'" fill="'+(i===node?ink:'#0e1520')+'"/>').join('')+'</svg>'+
       '<div class="deskNodes">'+pts.map(([x,y],i)=>'<button data-node="'+i+'" aria-pressed="'+(node===i)+'">'+x+'→'+y+'</button>').join('')+'</div>'+
       slider('输出',pts[node],1,0,255)+slider('优化饱和度',b,'优化饱和度',0,100,'',1,1,100)+
       '<p>'+(line?'选取节点，按输入 → 输出复现。':'该通道未提供曲线，直线仅用于试调。')+'</p>';
     bindings[0].curve={key,pts};
   }
   if(tab===2){
     body=buttons('mix',['色相','饱和度','明亮度'],mixer)+lensReader.colors.map((label,i)=>{
       const h=lensReader.hues[i],c=(x,s=76,l=58)=>'hsl('+x+' '+s+'% '+l+'%)';
       const ends=[[c(h-26),c(h+26)],['#75777d',c(h)],[c(h,65,16),c(h,74,84)]][mixer];
       return slider(label+'色',p.hsl[mixer],i,-100,100,'linear-gradient(90deg,'+ends.join(',')+')');
     }).join('');
   }
   if(tab===3){
     const grades=p.grades,g=grades[wheel];
     body='<div class="deskWheels">'+[...lensReader.tones,'全局'].map((label,i)=>{
       const [h,s]=grades[i],angle=(h||0)*Math.PI/180,r=clamp((s||0)/100)*45;
       return '<button data-wheel="'+i+'" aria-pressed="'+(wheel===i)+'"><i><b style="left:'+(50+r*Math.cos(angle))+'%;top:'+(50+r*Math.sin(angle))+'%"></b></i>'+label+'</button>';
     }).join('')+'</div>'+slider('色相 °',g,0,0,360,'linear-gradient(90deg,#f65,#fd5,#5e7,#4df,#56f,#e6c,#f65)')+
     slider('饱和度',g,1,0,100,'linear-gradient(90deg,#81858c,hsl('+(g[0]||0)+' 85% 55%))')+slider('明亮度',g,2)+
     slider('混合',b,'混合',0,100,'',1,1,50)+slider('平衡',b,'平衡');
   }
   if(tab===4){
     const points=p.points;
     const actions='<div class="pointActions"><button id="pointPick" title="在 A 图点击取色，Esc 取消">吸管取色</button>'+
       '<button id="pointShow" '+(!points.length?'disabled':'')+'>显示选区</button>'+
       '<button id="pointReset" '+(!points.length?'disabled':'')+'>还原此色</button></div>';
     const swatch=(color,i)=>'<button data-sample="'+i+'" aria-label="色样 '+(i+1)+'" aria-pressed="'+(i===sample)+'" style="--sample:'+hex(color)+'"></button>';
     if(points.length){
       const point=points[sample];
       body='<div class="deskSamples">'+points.map((q,i)=>swatch(lensReader.rgb(q.SrcHue*60,q.SrcSat,q.SrcLum).map(v=>255*v),i)).join('')+'</div>'+
       '<p>色样 '+(sample+1)+'　H '+round(point.SrcHue*60)+'°　S '+round(point.SrcSat*100)+'　L '+round(point.SrcLum*100)+'</p>'+
       ['HueShift','SatScale','LumScale','RangeAmount'].map((k,i)=>slider(['色相偏移','饱和偏移','明度偏移','范围量'][i],point,k,i===3?0:-100,100,'',100)).join('')+
       (point.neutral?'<p>接近灰色，按饱和度和明度选取。纯灰请调明度。</p>':'');
       if(!lesson){
       if(!widths.has(point))widths.set(point,{HueRange:100,SatRange:100,LumRange:100});
       body+='<details class="pointRanges"><summary>精细范围</summary><p>100% 为初始宽度。向左收窄，向右扩展。</p>'+
         lensReader.ranges.map((key,i)=>{
           if(i===0&&point.neutral)return '';
           const control=slider(['色相','饱和度','明度'][i]+'范围 %',widths.get(point),key,1,200);
           const center=[.5,point.SrcSat,point.SrcLum][i];
           bindings.at(-1).onWidth=v=>{
             point[key]=state.initialPoints[sample][key].map(x=>v===100?x:clamp(center+(x-center)*v/100));
             $('knots'+i).textContent=point[key].map(x=>round(x*100)).join(' / ');
           };
           return control+'<p>过渡边界　<span id="knots'+i+'">'+point[key].map(v=>round(v*100)).join(' / ')+'</span></p>';
         }).join('')+'</details>';
       }
     }else{
       body='<p>从 A 图主色中选一个色样，单独试调。</p><div class="deskSamples">'+study.palette.map(({color},i)=>swatch(color,i)).join('')+'</div>';
     }
     if(!lesson)body=actions+body;
   }
   if(tab===5){
     body=['阴影色调',...['红','绿','蓝'].flatMap(c=>[c+'原色色相',c+'原色饱和度'])].map(k=>'<div class="deskCal"><span>'+k+'</span><b>'+signedValue(p.calibration?.[k])+'</b></div>').join('')+
       '<p>文件记录只读。预览按 sRGB 估算，未使用相机配置。</p>';
   }
   function bind(el,changed,before){
     el.querySelectorAll('input').forEach((input,i)=>{
       const {obj,key,mult,step,min,curve}=bindings[i];
       input.oninput=()=>{
         before?.();
         obj[key]=+input.value/mult;
         bindings[i].onWidth?.(obj[key]);
         input.nextElementSibling.textContent=format(+input.value,min,step);
         if(curve){
           p.curves[curve.key]=curve.pts;
           el.querySelector('svg').querySelector('polyline').setAttribute('points',Array.from(table(curve.pts),(v,x)=>x+','+(255-v)).join(' '));
           el.querySelector('svg').querySelector('[data-node="'+node+'"]').setAttribute('cy',255-obj[key]);
           el.querySelector('.deskNodes [aria-pressed=true]').textContent=curve.pts[node].join('→');
         }
         if(tab===3&&i<2){
           const marker=el.querySelector('[data-wheel="'+wheel+'"] b'),[h,s]=p.grades[wheel],a=(h||0)*Math.PI/180;
           marker.style.left=50+(s||0)*.45*Math.cos(a)+'%';marker.style.top=50+(s||0)*.45*Math.sin(a)+'%';
           el.querySelectorAll('input')[1].style.setProperty('--ink','linear-gradient(90deg,#81858c,hsl('+(h||0)+' 85% 55%))');
         }
         changed(i);
       };
     });
   }
   return {body,bind,selectedNode:node};
 }
 function build(){
   const {plan:p}=current();
   const {body,bind,selectedNode}=fields(p,{tab,mixer,wheel,channel,node,sample});
   node=selectedNode;
   const el=$('deskControls');
   el.innerHTML=switches()+
     (p.palette?'<p>分段配色 · 先降低原色饱和度，再按明暗上色。将「饱和度」往 0 调可保留更多原色，通道曲线可微调参考色。</p>':'')+
     '<div id="deskExplain"><div class="impactRow"><canvas id="deskMap" aria-label="影响区域" hidden></canvas><div><p id="deskTip"></p><p id="deskImpact" aria-live="polite"></p></div></div>'+
     '<button id="deskCompare" type="button">本组对照</button><details><summary id="deskStepsCount"></summary><div id="deskStepsList"></div></details></div>'+
     '<fieldset class="deskFields" aria-label="'+groups[tab]+'" '+(state.off.has(tab)?'disabled':'')+'>'+body+'</fieldset>';
   if(tab===4){
     const list=el.querySelector('.deskSamples'),chosen=list.querySelector('[aria-pressed=true]');
     if(chosen)list.scrollTop=chosen.offsetTop-list.offsetTop;
   }
   explain();
   bind(el,changed);
   el.onclick=e=>{
     const target=e.target.closest('button,[data-node]');if(!target)return;
     const data=target.dataset;
     if(target.id==='deskCompare'){
       const off=new Set(state.off);off.add(tab);
       const prior=enabledAcr(state.plan,off);off.delete(tab);
       photoSlides.compare(groups[tab],prior,enabledAcr(state.plan,off),tips[tab]);
       return;
     }
     if(data.enable!=null)return toggleGroup(+data.enable);
     if(data.group!=null)tab=+data.group;
     else if(state.off.has(tab))return;
     if(data.mix!=null)mixer=+data.mix;
     if(data.channel!=null){channel=+data.channel;node=1}
     if(data.node!=null)node=+data.node;
     if(data.wheel!=null)wheel=+data.wheel;
     if(target.id==='pointPick'){
       picking=!picking;maskOn=false;pointView();return;
     }
     if(target.id==='pointShow'){
       picking=false;maskOn=!maskOn;pointView();return;
     }
     if(target.id==='pointReset'){
       p.points[sample]=structuredClone(state.initialPoints[sample]);
       picking=false;pointView();build();toast('已还原色样 '+(sample+1)+' 的偏移和范围');return;
     }
     if(data.sample!=null){
       sample=+data.sample;ensurePoints();
       picking=false;maskOn=true;pointView();
     }
     build();
     if(data.group!=null||data.mix!=null||data.channel!=null)
       el.querySelector('.deskFields').classList.add('reveal');
   };
   sync();
 }
 function mount(){
   const root=$('acrDesk');if(!root)return;
   root.innerHTML='<div class="deskActions">'+htmlBtn(currentRef()?'更换参考':'导入参考图','ref')+htmlBtn(recipe?'更换风格文件':'LUT / XMP / JSON','lens')+'<button id="deskSteps">复现步骤 ↓</button></div>'+
     '<div class="deskHead"><strong id="deskStatus"></strong><button id="deskAll"></button><button id="deskReset">重置</button><button id="deskLive"></button></div>'+
     '<div id="deskControls"></div><p class="deskNote">— 表示无数据。试调仅在本地模拟，讲义保留原分析值。</p>';
   $('deskSteps').onclick=()=>sheet.querySelector('.lesson').scrollIntoView({block:'start'});
   $('deskLive').onclick=toggle;
   $('deskAll').onclick=()=>toggleGroup(-1);
   $('deskReset').onclick=()=>{reset();build();if(pairActive())drawPair(true);else if(active())paint()};
   build();
 }
 const pointHint=()=>picking?'点击 A 图取色 · Esc 取消':maskOn?hitLabel||'正在计算选区…':pairActive()?'A 当前试调 · B 参考图':active()&&deepReview.applied(false)?.single?'左侧成片 · 右侧模拟底片调色（推测）':'';
 function saveReview(){return {state:current(),tab,mixer,wheel,channel,node,sample}}
 function capture(){
   const snapshot=saveReview();
   // Clone mutable controls only. Preserve source, review and photo identities.
   const {plan,off,initialPoints}=snapshot.state;
   snapshot.state={...snapshot.state,...structuredClone({plan,off,initialPoints})};
   plan.points.forEach((p,i)=>{
     if(widths.has(p))widths.set(snapshot.state.plan.points[i],{...widths.get(p)});
   });
   return snapshot;
 }
 function restoreReview(snapshot){
   ({state,tab,mixer,wheel,channel,node,sample}=snapshot);
   picking=maskOn=false;small=original=preview=null;
 }
 return {capture,saveReview,restoreReview,fields,groups,mount,active,pixels,sync,pairActive,syncView,takeSample,pointHint,plan:effective,disabled:muted,allOff:()=>current().off.size===groups.length,edited:()=>current().dirty||current().off.size>0};
})();
