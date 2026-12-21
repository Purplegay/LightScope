// In-app photo lessons. Snapshot the source, edits and rig when playback starts.
const photoSlides=(()=>{
 const dlg=document.createElement('dialog');
 dlg.id='photoSlides';
 dlg.setAttribute('aria-labelledby','slideTitle');
 dlg.innerHTML=`
 <div class="slideHead"><b id="slideKind"></b><span id="slideFile"></span>
 <button id="slideClose" aria-label="结束放映">退出放映 ×</button></div>
 <div id="slidePage">
  <div class="slideHeading"><h2 id="slideTitle"></h2><span id="slideSettings"></span></div>
  <div id="slideImages"></div>
  <section id="slideDesk" aria-label="本步 ACR 面板" hidden>
   <div class="lessonHeading"><strong>ACR 面板</strong><button id="slideRestore">还原本步</button></div>
   <div id="slideGroups"></div>
   <div id="slideControls" class="deskFields"></div>
   <p id="slideGuide"></p>
  </section>
  <div id="slideText" aria-live="polite"><strong id="slideEffect"></strong><div id="slideProof"></div></div>
 </div>
 <div class="slideNav"><select aria-label="跳至讲解页" id="slideIndex"></select>
 <button id="slideZoom">放大对照</button><button id="slideSpeak" title="语音自动播放并自动翻页">🔊 语音自动播放</button><span class="end"></span>
 <button id="slidePrev" aria-label="上一页">←</button><b id="slideCount"></b><button id="slideNext" aria-label="下一页">→</button></div>
 <div id="slideProgress"></div>`;
 document.body.append(dlg);
 const images=$('slideImages'),jump=$('slideIndex'),zoom=$('slideZoom'),speakBtn=$('slideSpeak');
 let slides=[],pos=0,speaking=false,speakTimer=null,speakToken=0;
 const ttsOk=typeof speechSynthesis!=='undefined'&&typeof SpeechSynthesisUtterance!=='undefined';
 if(!ttsOk)speakBtn.hidden=true;
 function pickZhVoice(){
   if(!ttsOk)return null;
   const vs=speechSynthesis.getVoices()||[];
   return vs.find(v=>/^zh[-_]CN/i.test(v.lang)&&/Xiaoxiao|Yunxi|Huihui|Yaoyao|Natural|Microsoft/i.test(v.name))
     ||vs.find(v=>/^zh/i.test(v.lang))||null;
 }
 function stopSpeak(){
   speaking=false;speakToken++;
   clearTimeout(speakTimer);speakTimer=null;
   if(ttsOk)try{speechSynthesis.cancel()}catch{}
   speakBtn.textContent='🔊 语音自动播放';
   speakBtn.classList.remove('sel');
 }
 function speakCurrent(){
   if(!ttsOk||!speaking||!dlg.open)return;
   const p=slides[pos];if(!p)return stopSpeak();
   const tok=++speakToken;
   clearTimeout(speakTimer);
   try{speechSynthesis.cancel()}catch{}
   const clean=s=>String(s||'').replace(/°/g,'度').replace(/±/g,'正负').replace(/~/g,'约').replace(/#/g,'第').replace(/\s+/g,' ');
   const script=[p.title,p.settings,p.colorName,p.effect].filter(Boolean).map(clean).join('。');
   if(!script)return stopSpeak();
   const u=new SpeechSynthesisUtterance(script);
   u.lang='zh-CN';u.rate=1.06;
   const v=pickZhVoice();if(v)u.voice=v;
   u.onend=()=>{
     if(!speaking||tok!==speakToken||!dlg.open)return;
     if(pos<slides.length-1)speakTimer=setTimeout(()=>{if(speaking&&tok===speakToken&&dlg.open)go(pos+1)},700);
     else stopSpeak();
   };
   u.onerror=()=>{if(tok===speakToken)stopSpeak()};
   speechSynthesis.speak(u);
 }
 const signed=n=>(n>0?'+':'')+n;
 function frame(img,rect){
   const [l,t,r,b]=rect||[0,0,img.width,img.height],w=r-l,h=b-t;
   const src=document.createElement('canvas'),c=document.createElement('canvas');
   src.width=w;src.height=h;src.getContext('2d').putImageData(img,-l,-t);
   const scale=Math.min(1,820/Math.max(w,h));
   c.width=Math.max(1,round(w*scale));c.height=Math.max(1,round(h*scale));
   const ctx=c.getContext('2d');ctx.drawImage(src,0,0,c.width,c.height);
   src.width=1;
   return ctx.getImageData(0,0,c.width,c.height);
 }
 // Supply an explicitly labelled exercise only when there is no reference or adjustment.
 function exercise(input){
   const s=analyze(prepare(input)),bright=s.q(50)>128;
   return {label:'单图练习 · 非原作参数',basic:{
     '曝光 EV':bright?-.25:.25,'高光':s.q(95)>210?-30:20,'阴影':20,'自然饱和度':12
   }};
 }
 function colorSteps(plan,summary=false){
   // Rendering mode belongs to every cumulative step, not to a single slider.
   const steps=[],p={palette:plan.palette,paper:plan.paper,
     basic:{},curves:{},hsl:Array.from({length:3},()=>Array(8).fill(0)),grades:Array.from({length:4},()=>[0,0,0]),points:[]};
   let group=0;
   const add=(title,settings,effect,focus={})=>steps.push({title,settings,effect,group,focus,plan:summary?null:structuredClone(p)});
   const basic=plan.basic||{};
   for(const [name,up,down] of [
     ['曝光 EV','整体提亮，注意最亮处是否丢失纹理。','整体压暗，观察亮部层次和暗部细节。'],
     ['对比度','拉开亮暗差距，明暗交界会更明显。','缩小亮暗差距，明暗过渡会更平缓。'],
     ['高光','提亮浅色区域，检查亮面是否连成一片。','压低浅色区域，观察亮面内的纹理。已经剪白的细节无法找回。'],
     ['阴影','提亮暗面，观察阴影内的细节。','加深暗面，观察细节是否并入黑色。'],
     ['白色','抬高最亮端，注意纯白面积。','压低最亮端，减弱最亮处的反光。'],
     ['黑色','抬起最暗端，让黑色更接近深灰。','压低最暗端，检查暗纹是否消失。'],
     ['自然饱和度','优先增强偏灰的颜色。','优先减弱低饱和区域的颜色。'],
     ['饱和度','整体加深颜色，留意高饱和区域。','整体减淡颜色，向灰色靠近。']
   ]){
     const v=basic[name];if(!v)continue;
     p.basic[name]=v;add(name,signed(v),v>0?up:down,{label:name});
   }
   group=1;
   for(const [key,pts] of Object.entries(plan.curves||{})){
     p.curves[key]=pts;
     const [x,y]=pts.reduce((a,b)=>Math.abs(a[0]-a[1])>Math.abs(b[0]-b[1])?a:b);
     if(x===y)continue;
     const tone=x<85?'暗部':x<170?'中间调':'亮部';
     add(key+' 曲线','输入 '+x+' → 输出 '+y,(key==='RGB'?(y>x?'提亮':'压暗'):(y>x?'增加':'减少'))+tone+(key==='RGB'?'的像素，观察相邻层次。':'的'+key+'色分量，观察中性色的偏移。'),{channel:['RGB','红','绿','蓝'].indexOf(key),node:pts.findIndex(t=>t[0]===x),label:'输出'});
   }
   if(p.curves.RGB&&basic['优化饱和度']!=null&&basic['优化饱和度']!==100){
     p.basic['优化饱和度']=basic['优化饱和度'];
     add('曲线 · 优化饱和度',basic['优化饱和度'],'数值越低，越倾向于按最亮通道等比缩放。观察高饱和颜色有没有偏色。',{label:'优化饱和度'});
   }
   group=2;
   lensReader.colors.forEach((name,i)=>{
     const edits=[];
     plan.hsl?.forEach((row,j)=>{
       const v=row[i];if(!v)return;
       p.hsl[j][i]=v;edits.push(['色相','饱和度','明亮度'][j]+' '+signed(v));
     });
     if(edits.length)add('混色 · '+name+'色',edits.join('   '),'对照'+name+'色和相邻颜色。同色物体也会随之变化，注意是否需要蒙版隔开。',{mixer:plan.hsl.findIndex(row=>row[i]),label:name+'色'});
   });
   group=4;
   plan.points?.forEach((point,i)=>{
     p.points.push(point);
     const changes=['HueShift','SatScale','LumScale'].map((k,j)=>point[k]?['色相','饱和度','明度'][j]+' '+signed(round(100*point[k])):'').filter(Boolean);
     if(changes.length)add('点颜色 '+(i+1),changes.join('   '),'只调整接近取样色相 '+round(point.SrcHue*60)+'° 且饱和度和明度落在范围内的像素。',{sample:i});
   });
   group=3;
   plan.grades?.forEach(([h,s,l],i)=>{
     if(!s&&!l)return;
     p.grades[i]=[h,s,l];
     const tone=[...lensReader.tones,'全局'][i];
     add('分级 · '+tone,'H '+(h||0)+'°   S '+(s||0)+'   L '+signed(l||0),
       (s?'给'+tone+'加入'+describe(lensReader.rgb(h||0,1,.5).map(v=>v*255)).split(' ')[0]+'色。':'调整'+tone+'的明度。')+'观察灰白区域和明暗交界是否一起偏色。',{wheel:i});
   });
   if(p.grades.slice(0,3).some(g=>g[1]||g[2])){
     for(const [name,base,tip] of [['混合',50,'观察阴影与高光的颜色在中间调如何交叠。'],['平衡',0,'观察阴影色与高光色的覆盖范围如何移动。']]){
       if(basic[name]==null||basic[name]===base)continue;
       p.basic[name]=basic[name];add('分级 · '+name,signed(basic[name]),tip,{label:name});
     }
   }
   const cal=Object.entries(plan.calibration||{}).filter(([,v])=>v);
   if(cal.length){
     group=5;p.calibration=plan.calibration;
     add('校准 · 只读文件参数','sRGB 近似',cal.map(([k,v])=>k+' '+signed(v)).join('　')+'。观察原色和阴影偏色，不含相机配置。');
   }
   return steps;
 }
 function cropAt(img,x,y){
   const w=Math.max(1,round(img.width*.3)),h=Math.max(1,round(img.height*.3));
   return [clamp(round(x-w/2),0,img.width-w),clamp(round(y-h/2),0,img.height-h),w,h];
 }
 function mean(img,[x,y,w,h]){
   const sums=[0,0,0];
   for(let row=y;row<y+h;row++)for(let j=4*(row*img.width+x);j<4*(row*img.width+x+w);j+=4)
     for(let k=0;k<3;k++)sums[k]+=img.data[j+k];
   return sums.map(v=>round(v/(w*h)));
 }
 function place([x,y,w,h],img){
   const a=(x+w/2)/img.width,b=(y+h/2)/img.height;
   return (a<.38?'左':a>.62?'右':'中')+(b<.38?'上':b>.62?'下':'部');
 }
 function tiles(img){
   const nx=Math.min(10,img.width),ny=Math.min(10,img.height);
   return Array.from({length:nx*ny},(_,i)=>{
     const x=i%nx,y=Math.floor(i/nx),X=n=>round(n*img.width/nx),Y=n=>round(n*img.height/ny);
     return {x:(x+.5)/nx,y:(y+.5)/ny,rect:[X(x),Y(y),X(x+1)-X(x),Y(y+1)-Y(y)]};
   });
 }
 function difference(a,b){
   let peak=-1,rect,changed=0;
   for(const {x,y,rect:[l,t,w,h]} of tiles(a)){
     let delta=0;
     for(let row=t;row<t+h;row++)for(let j=4*(row*a.width+l);j<4*(row*a.width+l+w);j+=4){
       const d=Math.abs(a.data[j]-b.data[j])+Math.abs(a.data[j+1]-b.data[j+1])+Math.abs(a.data[j+2]-b.data[j+2]);
       if(d)changed++;delta+=d;
     }
     if(delta/(w*h)>peak){peak=delta/(w*h);rect=cropAt(a,x*a.width,y*a.height)}
   }
   return {rect,changed:changed/(a.width*a.height)};
 }
 // 结合 MediaPipe 6 类语义分割（皮肤/头发/背景）与 Depth Anything V2 深度 3D 法线 N·L 精准定位每盏灯的实际受光光点。
 function lightingPages(input,rig,item){
   const nx=Math.min(16,input.width),ny=Math.min(16,input.height);
   const cells=Array.from({length:nx*ny},(_,i)=>{
     const x=i%nx,y=Math.floor(i/nx),X=n=>round(n*input.width/nx),Y=n=>round(n*input.height/ny);
     return {x:(x+.5)/nx,y:(y+.5)/ny,rect:[X(x),Y(y),X(x+1)-X(x),Y(y+1)-Y(y)]};
   });
   const isCurrent=item===currentStudy();
   const seg=isCurrent?lightingMask(lightingRect()):null;
   const dGrid=isCurrent&&typeof depthLight!=='undefined'?depthLight?.grid?.(photo,lightingRect()):null;
   const hasSeg=!!(seg?.masks?.[0]&&seg.w&&seg.h);
   const segAt=(fx,fy,cls)=>{
     if(!hasSeg)return -1;
     const region=lightingRect();
     if(region&&seg.rect){
       const [l,t,r,b]=region,[sl,st,sr,sb]=seg.rect;
       fx=(l+fx*(r-l)-sl)/(sr-sl);fy=(t+fy*(b-t)-st)/(sb-st);
     }
     const mx=clamp(Math.floor(fx*seg.w),0,seg.w-1),my=clamp(Math.floor(fy*seg.h),0,seg.h-1);
     return seg.masks[cls][my*seg.w+mx]/255;
   };
   const normalAt=(fx,fy)=>{
     if(!dGrid)return null;
     const {dw,dh,sm}=dGrid;
     const gx0=clamp(Math.floor(fx*dw),1,dw-2),gy0=clamp(Math.floor(fy*dh),1,dh-2),k=gy0*dw+gx0;
     const gx=(sm[k+1]-sm[k-1])*dw*.09,gy=(sm[k+dw]-sm[k-dw])*dw*.09;
     let nx0=-gx,ny0=gy,nz0=1,len=Math.hypot(nx0,ny0,nz0)||1;
     return [nx0/len,ny0/len,nz0/len];
   };
   for(const c of cells){
     const [r,g,b]=mean(input,c.rect);
     c.lum=.213*r+.715*g+.072*b;
     [c.hue,c.sat]=lensReader.hsl([r/255,g/255,b/255]);
     if(hasSeg){
       c.bg=segAt(c.x,c.y,0);c.hair=segAt(c.x,c.y,1);
       c.skin=Math.max(segAt(c.x,c.y,2),segAt(c.x,c.y,3));
       c.face=segAt(c.x,c.y,3);c.clothes=segAt(c.x,c.y,4);
     }
     c.N=normalAt(c.x,c.y);
   }
   const low=Math.min(...cells.map(c=>c.lum)),range=Math.max(...cells.map(c=>c.lum))-low;
   const pages=(rig?.lights||[]).map((light,i)=>{
     const {role,angle,height,hex:color}=light;
     const isKey=i===0||role==='主灯';
     const rim=/轮廓|发光|边缘/.test(role),fill=/补|反光/.test(role),bg=/背景/.test(role),back=/背光/.test(role);
     const hue=lensReader.hsl((color||'#ffffff').slice(1).match(/../g).map(s=>parseInt(s,16)/255))[0];
     const colored=light.isRgb||role==='色光';
     const side=Math.abs(angle)<12?'正前':Math.abs(angle)>168?'正后':(angle<0?'左':'右')+(Math.abs(angle)>100?'后':Math.abs(angle)<80?'前':'侧');
     const la=angle*Math.PI/180,le=height*Math.PI/180;
     const Lvec=[Math.sin(la)*Math.cos(le),Math.sin(le),Math.cos(la)*Math.cos(le)];
     let best=-Infinity,area;
     for(const c of cells){
       const x=2*c.x-1,y=1-2*c.y,d=Math.hypot(x,y);
       const lum=(c.lum-low)/Math.max(1,range);
       const hd=Math.abs(c.hue-hue);
       if(colored&&(c.sat<.10||Math.min(hd,360-hd)>55))continue;
       if(hasSeg){
         // 按语义严格分区，彻底避免主灯框到地板/背景、背景灯框到衣服、背光框到皮肤
         if(bg&&c.bg<.48)continue;
         if(isKey&&c.bg>.65)continue;
         if(back&&(c.skin>.45||c.y>.55||c.bg>.83))continue;
         if(rim&&(c.bg>.75||x*Math.sin(la)<0))continue;
       }else{
         if((bg&&d<.65)||(rim&&(d<.40||d>1.05)))continue;
       }
       if((fill&&(lum>.66||c.lum<12))||(!colored&&!fill&&lum<.42))continue;
       const edge=rim||back?Math.max(0,...cells.filter(q=>Math.hypot(q.x-c.x,q.y-c.y)<.14).map(q=>Math.abs(c.lum-q.lum)))/255:0;
       const match=colored?c.sat*(1-Math.min(hd,360-hd)/60):0;
       const luminance=fill?1-2*Math.abs(lum-.34):lum;
       // 深度 3D 法线与灯光方向的物理朗伯余弦点积 N·L
       const ndotl=c.N?clamp(c.N[0]*Lvec[0]+c.N[1]*Lvec[1]+c.N[2]*Lvec[2],0,1):clamp(.5+.5*(Math.sin(la)*x+Math.sin(le)*y),0,1);
       let semBonus=0;
       if(hasSeg){
         if(isKey)semBonus=c.face*1.45+c.skin*.95-c.hair*.55; // 主灯优先对准人物受光脸颊/皮肤！
         else if(bg)semBonus=c.bg*1.1-c.clothes*.8;           // 背景灯只对准纯背景墙/地面！
         else if(back)semBonus=c.hair+edge*.7+y*.5;
         else if(rim)semBonus=(1-Math.abs(c.bg-.45)*2)+edge*.7+Math.abs(x)*.5;
         else semBonus=(1-c.bg)*.45;
       }
       const direction=Math.sin(la)*x+Math.sin(le)*y;
       const score=luminance+(bg?d*.28:rim||back?edge*.65:0)+ndotl*.75+direction*.25+match*1.1+semBonus;
       if(score>best){best=score;area=cropAt(input,c.x*input.width,c.y*input.height)}
     }
     if(range<12||rig.source?.includes('线索不足'))area=null;
     const aim=fill?'保留暗面的层次。关掉它，比较阴影是否更深。':
       rim?'勾出亮边。关掉它，检查轮廓与背景是否更难分开。':
       bg?'控制背景的亮度和颜色。单独开灯，检查光有没有溢到主体。':
       back?'从后上方照亮头发和肩部。关掉它，比较头肩的亮度。':
       colored?'重现局部色调。关掉它，分辨物体本色与灯光染色。':
       '塑造亮面。单独开灯，比较亮面位置和明暗交界的方向。';
     return {title:'第 '+(i+1)+' 盏 · '+role,
       settings:side+' '+Math.abs(angle)+'°   仰角 '+height+'°   '+(light.modifier||defaultModifier(light,i)),
       swatch:color||'',colorName:light.label||'',
       lightIdx:i,rigLights:(rig?.lights||[]).map(l=>({...l})),
       effect:light.note?light.note+"　"+aim:aim,area};
   });
   return pages.length?pages:[{title:'缺少可靠的灯位线索',effect:'可点按原图，放大查看明暗交界。'}];
 }
 function figure(label,img,crop,outline){
   const fig=document.createElement('figure'),caption=document.createElement('figcaption'),canvas=document.createElement('canvas');
   caption.textContent=label;
   const [x,y,w,h]=crop||[0,0,img.width,img.height];
   canvas.width=w;canvas.height=h;
   const ctx=canvas.getContext('2d');ctx.putImageData(img,-x,-y);
   if(outline){
     const width=Math.max(1,Math.max(w,h)/360);
     for(const [ink,size] of [['#00111d',width*2],['#62faff',width]]){
       ctx.strokeStyle=ink;ctx.lineWidth=size;ctx.strokeRect(...outline);
     }
   }
   fig.append(caption,canvas);images.append(fig);return canvas;
 }
 function inspect(canvas,img,fn){
   canvas.title='点按照片，查看对应局部';
   canvas.style.cursor='crosshair';
   canvas.onclick=e=>{
     const r=canvas.getBoundingClientRect(),s=Math.min(r.width/img.width,r.height/img.height);
     const x=(e.clientX-r.left-r.width/2)/s+img.width/2,y=(e.clientY-r.top-r.height/2)/s+img.height/2;
     if(x>=0&&x<img.width&&y>=0&&y<img.height)fn(cropAt(img,x,y));
   };
 }
 function showLight(page){
   const {input,area}=page;
   function renderMiniRig3d(){
     if(typeof renderRigTo!=='function'||!page.rigLights?.length)return;
     const fig=document.createElement('figure');fig.className='slide-rig3d';
     const cap=document.createElement('figcaption');
     cap.textContent='3D 影棚位置 · 高亮第 '+((page.lightIdx||0)+1)+' 盏（可拖拽旋转）';
     const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
     svg.setAttribute('viewBox','0 0 360 280');
     let viewYaw=-26,viewPitch=24;
     const paintRig=()=>{
       const oldLights=rigState.lights,oldSel=rigState.selected,oldView=rigState.view;
       try{
         rigState.lights=page.rigLights;
         rigState.selected=clamp(page.lightIdx||0,0,page.rigLights.length-1);
         rigState.view={mode:'3d',yaw:viewYaw,pitch:viewPitch};
         renderRigTo(svg,360,280);
       }finally{
         rigState.lights=oldLights;rigState.selected=oldSel;rigState.view=oldView;
       }
     };
     paintRig();
     let drag=null;
     svg.onpointerdown=e=>{svg.setPointerCapture(e.pointerId);drag={x:e.clientX,y:e.clientY,yaw:viewYaw,pitch:viewPitch}};
     svg.onpointermove=e=>{
       if(!drag||!svg.hasPointerCapture(e.pointerId))return;
       viewYaw=round(drag.yaw+(e.clientX-drag.x)*.75);
       viewPitch=clamp(round(drag.pitch+(e.clientY-drag.y)*.45),6,84);
       paintRig();
     };
     svg.onlostpointercapture=()=>{drag=null};
     fig.append(cap,svg);images.append(fig);
   }
   function draw(rect,manual){
     images.replaceChildren();
     const original=figure(page.label+' · 点按查看局部',input,null,rect);
     inspect(original,input,r=>draw(r,true));
     if(rect)figure((manual?'手选区域':'候选区域')+' · '+place(rect,input)+'放大',input,rect);
     renderMiniRig3d();
     $('slideProof').textContent=(rect?'框内平均 RGB '+mean(input,rect).join(' / ')+'。':'缺少明显线索，未自动标框。')+
       '单张图只能推测照明范围，实际贡献需逐灯开关验证。';
     zoom.hidden=!manual;zoom.textContent='恢复定位';zoom.onclick=()=>draw(area,false);
   }
   draw(area,false);
 }
 let pendingPaint=0,undoStep;
 const desk=$('slideDesk'),controls=$('slideControls'),groups=$('slideGroups'),restore=$('slideRestore');
 function cleanDesk(){
   cancelAnimationFrame(pendingPaint);pendingPaint=0;
   desk.hidden=true;controls.replaceChildren();groups.replaceChildren();
   undoStep=controls.onclick=restore.onclick=null;
 }
 function showColor(page){
   const {input,prior}=page;
   const render=p=>renderAcrPreview(input,p,page.protectedSource,page.area);
   const a=prior?render(prior):input;
   let plan=structuredClone(page.plan),b=render(plan);
   const {rect,changed}=difference(a,b);
   let selected=null,after;
   function draw(crop){
     selected=crop;
     images.replaceChildren();
     const before=figure(page.compare?'关闭'+page.compare:prior?'上一步':'原片',a,crop);
     after=figure(page.compare?'开启'+page.compare:'应用本步',b,crop);
     if(!crop)for(const canvas of [before,after])inspect(canvas,input,draw);
     zoom.hidden=false;zoom.textContent=crop?'返回全图':'放大对照';zoom.onclick=()=>draw(crop?null:rect);
   }
   draw(null);
   $('slideProof').textContent=changed?'':'本步在当前预览中没有可见的变化。';
   if(page.compare)return;
   const tab=page.group,focus=page.focus;
   desk.hidden=false;
   acrDesk.groups.forEach((name,i)=>{
     const index=slides.findIndex(s=>s.group===i);
     const button=btn(name,()=>{if(tab!==i)go(index)});
     button.disabled=index<0;button.setAttribute('aria-pressed',String(i===tab));
     button.title=index<0?'这组没有调整':name;
     groups.append(button);
   });
   let view,modified=false;
   const history=[];
   function rememberStep(){
     history.push({plan:structuredClone(plan),view:{...view},modified});
     if(history.length>40)history.shift();
   }
   function trial(){
     if(speaking)stopSpeak();
     modified=true;restore.disabled=false;
     $('slideSettings').textContent='讲解值  '+page.settings;
     $('slideGuide').textContent='正在试调右图，翻页后恢复讲解值。';
     $('slideProof').textContent='';
     $('slideEffect').textContent='左图保留上一步。拖动滑杆，观察右图的变化。';
     after.parentNode.querySelector('figcaption').textContent='本步试调';
     cancelAnimationFrame(pendingPaint);
     pendingPaint=requestAnimationFrame(()=>{
       b=render(plan);
       after.getContext('2d').putImageData(b,-(selected?.[0]||0),-(selected?.[1]||0));
     });
   }
   function renderFields(){
     const ui=acrDesk.fields(plan,view,true);
     view.node=ui.selectedNode;
     controls.innerHTML=ui.body;
     ui.bind(controls,trial,()=>{if(editHistory.beginGesture('slide'))rememberStep()});
     controls.querySelectorAll('.deskLine').forEach((line,i)=>{
       const label=line.querySelector('input').getAttribute('aria-label');
       let current=focus.label===label;
       if(tab===3&&!focus.label)current=i<3&&focus.wheel===view.wheel;
       if(tab===4)current=focus.sample===view.sample;
       if(tab===1&&label==='输出')current=current&&view.channel===focus.channel&&view.node===focus.node;
       if(current)line.classList.add('thisStep');
     });
     if(tab===5)for(const row of controls.querySelectorAll('.deskCal')){
       if(plan.calibration[row.firstChild.textContent])row.classList.add('thisStep');
     }
     if(!modified){
       const label=controls.querySelector('.thisStep input')?.getAttribute('aria-label');
       $('slideGuide').textContent=tab===5?'校准值来自文件，仅供查看。':
         (label?'高亮处是本步调整项。':'')+'拖动滑杆试调右图，翻页后恢复。';
     }
   }
   controls.onclick=e=>{
     const target=e.target.closest('button,[data-node]');if(!target)return;
     const data=target.dataset;
     if(data.channel!=null){view.channel=+data.channel;view.node=1}
     if(data.node!=null)view.node=+data.node;
     if(data.mix!=null)view.mixer=+data.mix;
     if(data.wheel!=null)view.wheel=+data.wheel;
     if(data.sample!=null)view.sample=+data.sample;
     renderFields();
   };
   function locate(){
     view={tab,node:1,channel:0,wheel:0,mixer:0,sample:0,...focus};
     modified=false;restore.disabled=true;restore.hidden=tab===5;
     renderFields();
     controls.scrollTop=0;
     requestAnimationFrame(()=>{
       if(!dlg.open||page!==slides[pos])return;
       const line=controls.querySelector('.thisStep');
       if(line&&line.getBoundingClientRect().bottom>controls.getBoundingClientRect().bottom)
         controls.scrollTop=line.getBoundingClientRect().top-controls.getBoundingClientRect().top-50;
     });
   }
   function resetStep(){
     cancelAnimationFrame(pendingPaint);
     plan=structuredClone(page.plan);b=render(plan);
     $('slideSettings').textContent=page.settings;
     $('slideEffect').textContent=page.effect;
     $('slideProof').textContent=changed?'':'本步在当前预览中没有可见的变化。';
     draw(selected);locate();
   }
   restore.onclick=()=>{rememberStep();resetStep()};
   undoStep=()=>{
     const last=history.pop();if(!last)return;
     if(!last.modified){resetStep();return}
     ({view,plan}=last);trial();renderFields();
   };
   locate();
 }
 function go(index){
   if(index<0||index>=slides.length)return;
   pos=index;const page=slides[pos];
   cleanDesk();
   images.replaceChildren();zoom.hidden=true;
   const sample=page.input||page.views[0].input;
   images.classList.toggle('tallPhoto',sample.height>sample.width*1.25);zoom.onclick=null;
   $('slideTitle').textContent=page.title;
   const setEl=$('slideSettings');
   setEl.textContent=page.settings||'';
   if(page.swatch){
     const tag=document.createElement('span');
     tag.className='slide-color';
     tag.style.setProperty('--c',page.swatch);
     tag.title=page.swatch;
     const sw=document.createElement('i');sw.className='slide-swatch';
     const lb=document.createElement('b');lb.textContent=page.colorName||page.swatch;
     tag.append(sw,lb);
     setEl.append(tag);
   }
   $('slideEffect').textContent=page.effect||'';
   $('slideProof').textContent=page.proof||'';
   $('slideFile').textContent=page.label+' · '+page.source;
   $('slideFile').title=page.file+' · '+page.source;
   if(page.plan)showColor(page);
   else if(page.lamp)showLight(page);
   else for(const v of page.views)figure(v.label,v.input);
   $('slidePrev').disabled=!pos;$('slideNext').disabled=pos===slides.length-1;
   $('slideCount').textContent=(pos+1)+' / '+slides.length;
   $('slideProgress').style.width=100*(pos+1)/slides.length+'%';
   jump.selectedIndex=pos;$('slidePage').scrollTop=0;
   if(speaking)speakCurrent();
 }
 function open(kind,choices){
   const views=choices.map(({item,rect,label})=>({item,rect,input:frame(item.img,rect),label,file:item.name}));
   const first=views[0],pair=views.length>1;
   const label=views.map(v=>v.label).join(' → '),file=views.map(v=>v.file).join(' → ');
   const color=kind==='color';
   slides=[];
   if(color){
     const {item,rect}=first;
     const current=item===currentStudy()&&String(rect||null)===String(box||null);
     const input=current?deepReview.input(first.input):first.input;
     const desk=current&&(pair||!currentRef()||recipe||acrDesk.edited()||deepReview.applied(false));
     let plan=desk?acrDesk.plan():null,steps=plan?colorSteps(plan):[];
     const muted=desk?acrDesk.disabled():[];
     if(!steps.length&&!muted.length&&(!desk||(!recipe&&!acrDesk.edited()))&&!pair){
       plan=exercise(input);steps=colorSteps(plan);
     }
     const source=(plan?.label?.startsWith('单图')?plan.label:desk&&acrDesk.edited()?'当前试调':plan?.label||'当前照片')+' · sRGB 近似预览';
     const protectedSource=desk&&currentRef()?item.img:null;
     steps.forEach((s,i)=>slides.push({...s,input,prior:steps[i-1]?.plan,label,file,source,protectedSource,area:rect}));
     if(!steps.length)slides.push({label,file,source,views,title:'没有可演示的调整',
       effect:muted.length?'已关闭'+muted.join('、')+'。打开有调整值的组后再放映。':'请在 ACR 面板试调，或导入有调整值的配方。'});
   }else{
     // 若存在多组参考（refSets）或多张同组照片（refs / photos），在逐灯放映首屏插入多组布光整合说辞，并把组内交叉印证并入逐灯页
     let activeGroupPlan=null;
     if(typeof integrateGroupLighting==='function'){
       const curA=photos[active];
       let rawGroups=[];
       if(activeRefSet>=0&&refs.length&&refSets.length>1){
         rawGroups=refSets.map(g=>({name:g.name,items:g.items}));
       }else if(activeRefSet>=0&&refs.length&&refSets.length===1){
         const g=refSets[0],hasA=curA&&g.items.some(it=>it===curA||(referenceView(it)||it).name===curA.name);
         const mergedItems=(!hasA&&curA)?[curA,...g.items]:g.items;
         if(mergedItems.length>=2)rawGroups=[{name:(!hasA&&curA)?'A + '+g.name:g.name,items:mergedItems}];
       }else if(refs.length>=1&&curA){
         const mergedItems=[curA,...refs];
         if(mergedItems.length>=2)rawGroups=[{name:'A + 参考图',items:mergedItems}];
       }
       const groups=rawGroups.map(g=>({...g,plan:integrateGroupLighting(g.items)})).filter(g=>g.plan?.lights?.length);
       if(groups.length){
         activeGroupPlan=(typeof activeRefSet!=='undefined'&&activeRefSet>=0&&groups[activeRefSet]?.plan)||groups[0].plan;
         const totalPhotos=groups.reduce((s,g)=>s+g.items.length,0);
         const multi=groups.length>1;
         const describeGroup=g=>{
           const p=g.plan,k=p.lights[0],others=p.lights.slice(1);
           const side=Math.abs(k.angle)<15?'相机正前':(k.angle>0?'右侧 ':'左侧 ')+Math.abs(k.angle)+'°';
           const shiftTxt=p.shifted?`组内有换灯位（主灯波动 ±${p.keySpread}°），以高频主位为主`:`全组灯位稳定（波动 ±${p.keySpread}°）`;
           const ext=others.length?'；配合 '+others.slice(0,3).map(l=>l.role+'('+(l.label||'').split(' ')[0]+')').join('、'):'';
           return `${g.name}（${g.items.length} 张）：主灯在${side}仰角 ${k.height}°（${k.label}），${shiftTxt}${ext}。`;
         };
         const groupLines=groups.map(describeGroup);
         const crossNote=multi
           ?(()=>{
             const allKeys=groups.map(g=>g.plan.lights[0]);
             const sameSide=allKeys.every(k=>k.angle<=0)||allKeys.every(k=>k.angle>=0);
             const coreRoles=[...new Set(groups.flatMap(g=>g.plan.lights.map(l=>l.role)))];
             return (sameSide?'多组主灯整体保持在同一侧，复刻时可固定主灯架位、只切换辅灯/背景色光完成整套拍摄。':'多组之间主灯左右发生了换位，建议先按单组拍完一侧机位，再整体切换主灯方向。')
               +'整套涉及角色：'+coreRoles.join(' / ')+'。';
           })()
           :activeGroupPlan.guide;
         const repViews=multi
           ?groups.slice(0,3).map(g=>{
             const it=g.items[0],v=typeof referenceView==='function'?(referenceView(it)||it):it;
             return {label:g.name+'（'+g.items.length+' 张）',input:frame(v.img,v.crop)};
           })
           :groups[0].items.slice(0,3).map((it,idx)=>{
             const v=typeof referenceView==='function'?(referenceView(it)||it):it;
             return {label:(idx===0&&it===curA?'A 原片':'图 '+(idx+1))+' · '+it.name,input:frame(v.img,v.crop)};
           });
         slides.push({
           title:multi?`多组布光整合说辞（${groups.length} 组 · 共 ${totalPhotos} 张）`:`本组多图布光整合说辞（共 ${totalPhotos} 张）`,
           settings:multi?`${groups.length} 组横向对照 · 共同骨架`:`整合 ${activeGroupPlan.lights.length} 盏核心灯 · `+(activeGroupPlan.shifted?`换位 ±${activeGroupPlan.keySpread}°`:'灯位稳定'),
           effect:groupLines.join('\n')+'\n'+crossNote,
           proof:'多组整合已自动跨角色合并同侧反打光，并按组内出现率过滤偶发假灯；向后翻页可逐灯核对原片亮区与颜色。',
           label:groups.map(g=>g.name).join(' + '),
           file:groups.map(g=>g.name+'('+g.items.length+'张)').join(' / '),
           source:multi?'多组图交叉整合':'同组多图整合',
           views:repViews.length?repViews:views
         });
       }
     }
     for(const {input,item,label,file,rect} of views){
       const current=item===currentStudy()&&String(rect||null)===String(lightingRect()||null);
       const frame=current?null:prepare(input);
       const rig=current?rigState:estimateSceneLighting(frame,null,0);
       if(!current&&rig?.lights?.length){
         const cmp=floorLight.compare(frame,null,detectSceneExtraLights(frame,null),null,rig.lights);
         if(cmp?.prefer)rig.lights=cmp.bounce;
       }
       const source=current?'当前灯阵 · '+rig.source:'按此图估算灯位';
       const pages=lightingPages(input,rig,item);
       if(activeGroupPlan?.lights?.length){
         const angDiff=(a,b)=>{let d=Math.abs(a-b)%360;return d>180?360-d:d};
         pages.forEach((p,idx)=>{
           const L=(rig.lights||[])[idx];
           const hit=L&&activeGroupPlan.lights.find(g=>g.role===L.role||angDiff(g.angle,L.angle)<42);
           if(hit?.note&&!p.effect.includes(hit.note))p.effect=hit.note+'。'+p.effect;
         });
       }
       for(const p of pages)slides.push({...p,lamp:true,input,label,file,source});
     }
   }
   $('slideKind').textContent=color?'ACR 逐步讲解':slides[0]?.source==='多组图交叉整合'?'多组合并 · '+refSets.length+' 组':'逐灯讲解';
   jump.replaceChildren(...slides.map((s,i)=>new Option((i+1)+'  '+(!color&&pair?s.label+' · ':'')+s.title,i)));
   go(0);dlg.showModal();
 }
 sheet.addEventListener('click',e=>{
   const kind=e.target.closest('[data-slides]')?.dataset.slides;
   if(!kind)return;
   const rect=kind==='light'?lightingRect():box;
   const choices=[{item:currentStudy(),label:box?'A 选区':rect?'A 去白边':currentStudy().crop?'A 已裁切':'A 原片',rect}];
   if(currentRef()&&(kind==='light'||!recipe))choices.push({item:currentRef(),label:'B 参考'});
   open(kind,choices);
 });
 $('slidePrev').onclick=()=>go(pos-1);$('slideNext').onclick=()=>go(pos+1);
 speakBtn.onclick=()=>{
   if(speaking)return stopSpeak();
   if(!ttsOk||!slides.length)return;
   speaking=true;speakBtn.textContent='⏹ 停止语音';speakBtn.classList.add('sel');
   speakCurrent();
 };
 $('slideClose').onclick=()=>dlg.close();jump.onchange=()=>go(jump.selectedIndex);
 dlg.onkeydown=e=>{
   if(editHistory.shortcut(e)){e.preventDefault();if(!e.repeat)undoStep?.();return}
   if(e.target===jump||e.target.matches('input,select'))return;
   const n={ArrowRight:pos+1,ArrowLeft:pos-1,PageDown:pos+1,PageUp:pos-1,Home:0,End:slides.length-1}[e.key];
   if(n!=null){e.preventDefault();e.stopPropagation();go(n)}
 };
 dlg.onclose=()=>{
   if(dlg.open)return;
   stopSpeak();
   cleanDesk();
   slides=[];images.replaceChildren();jump.replaceChildren();zoom.onclick=null;
   for(const k of ['slideEffect','slideProof','slideFile','slideSettings','slideTitle'])$(k).textContent='';
   $('slideFile').title='';
 };
 function compare(group,prior,plan,effect){
   const title=group+' · 开关对照';
   slides=[{title,compare:group,input:deepReview.input(frame(photo.image)),prior,plan,effect,
     protectedSource:currentRef()?photo.image:null,
     label:'A 原片',file:photos[active].name,source:'其他组保持当前设置 · sRGB 近似预览'}];
   $('slideKind').textContent='ACR 本组对照';
   jump.replaceChildren(new Option(title,0));
   go(0);dlg.showModal();
 }
 return {open,compare,steps:plan=>colorSteps(plan,true)};
})();
