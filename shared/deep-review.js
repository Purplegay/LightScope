// SPDX-License-Identifier: GPL-3.0-only
const deepReview=(()=>{
 const states=new Map();
 let job,autoTimer;
 function context(light){
   return {light,count:rigState.targetCount,transferred:!!rigState.transferred,reflect:rigState.floorEnabled!==false,scene:light?rigState.sceneMode:null,owner:photo,region:String(box),ref:light?null:currentRef(),file:light?null:recipe};
 }
 function valid(s){
   return s&&s.owner===photo&&s.region===String(box)&&(s.light?s.count===rigState.targetCount&&s.transferred===!!rigState.transferred&&s.scene===rigState.sceneMode&&(s.applied||s.reflect===(rigState.floorEnabled!==false)):s.ref===currentRef()&&s.file===recipe);
 }
 function state(light){
   const old=states.get(light);
   if(valid(old))return old;
   if(old===job?.state)cancel();
   const s=context(light);states.set(light,s);return s;
 }
 function applied(light){
   const s=states.get(light);
   return valid(s)&&s.applied?s.result:null;
 }
 // Stages reflect completed operations. Local inference has no token ETA.
 function elapsed(){
   const seconds=Math.floor((performance.now()-job.started)/1000);
   return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
 }
 function progressMarkup(current){
   const {step,total,state}=job;
   const name=current===state?'':state.light?'灯阵 · ':'仿色 · ';
   const label=name+state.message;
   const segments=Array.from({length:total},(_,i)=>
     '<i class="'+(i<step?'done':i===step?'active':'')+'"></i>').join('');
   return '<div class="reviewMeter"><div class="reviewProgress"><strong role="status">'+escHtml(label)+'</strong>'+
     '<span class="reviewElapsed" aria-label="已用时间">'+elapsed()+'</span></div>'+
     '<div class="reviewTrack" role="progressbar" aria-label="'+(job.fitting?'多方案拟合':'深度推理')+'" aria-valuemin="0" aria-valuemax="'+total+'" '+
     'aria-valuenow="'+step+'" aria-valuetext="第 '+(step+1)+' 阶段，共 '+total+' 阶段，'+escHtml(label)+'">'+segments+'</div></div>';
 }
 function cancel(){
   if(!job)return;
   clearInterval(job.timer);
   job.abort.abort();job.state.message=job.state.result?'已停止，保留上一步结果。':'已停止，本次未改动参数。';job=null;
 }
 async function localModel(signal){
   const config=rigMemory.getConfig(),host=location.hostname;
   let url,model=config.model;
   if(!config.endpoint||config.endpoint==='auto'){
     if(!['127.0.0.1','localhost','[::1]'].includes(host))throw Error('请从 LightScope.exe 打开本机网页版，再使用深度推理。');
     const base=location.pathname.replace(/\/$/,'')+'/api/rig-llm-';
     const response=await fetch(base+'status',{signal,cache:'no-store'});
     if(!response.ok)throw Error('启动器不支持视觉推理，请使用新版 LightScope.exe。');
     const data=await response.json();
     if(!data.available)throw Error('缺少本地视觉模型。请运行包内的「一键检查并下载离线大模型.bat」，或继续快速分析。');
     url=base+'chat';model=data.model;
   }else{
     const endpoint=new URL(config.endpoint);
     if(!['http:','https:'].includes(endpoint.protocol)||!['127.0.0.1','localhost','[::1]'].includes(endpoint.hostname))
       throw Error('深度推理仅连接本机，请在灯位图中将模型接口设为 auto 或本机地址。');
     url=endpoint.href;
   }
   async function ask(prompt,img,signal){
     const deadline=AbortSignal.timeout(180000);
     const res=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.any([deadline,signal]),
       headers:{'Content-Type':'application/json'},body:JSON.stringify({model,temperature:.1,max_tokens:850,
         messages:[{role:'user',content:[{type:'image_url',image_url:{url:img}},{type:'text',text:prompt}]}]})});
     if(!res.ok)throw Error('本机视觉推理失败（HTTP '+res.status+'）');
     const data=await res.json();
     const reply=data.choices?.[0]?.message?.content;
     if(typeof reply!=='string')throw Error('模型未返回方案');
     return reply;
   }
   return {model,ask};
 }
 function restore(s){
   if(!s.applied)return;
   s.applied=false;
   if(s.light){
     applyShRig(s.snapshot);rigState.probe=s.snapshot.probe;
   }else{
     acrDesk.restoreReview(s.snapshot);
     paired=!!refs.length;pairView='原图';mode='原片';
   }
   s.snapshot=null;
 }
 function apply(s){
   if(!s.result||s.applied||!valid(s))return;
   const r=s.result,plan=r.best.plan;
   if(s.light){
     const {lights,source,summary,guide,fit,ambient,probe,transferred,backdrop,comparison,floorEnabled,floorProfile,floorSurface}=rigState;
     s.snapshot=structuredClone({lights,source,summary,guide,fit,ambient,probe,transferred,backdrop,comparison,floorEnabled,floorProfile,floorSurface});
     s.applied=true;
     s.showSurface=!!r.aligned;
     applyShRig({lights:plan,backdrop,floorEnabled:r.best.reflect??floorEnabled,floorProfile,source:'深度复核 · 可信度'+r.confidence,summary:'复核灯阵 · '+plan.length+' 盏',guide:r.proof});
   }else{
     s.snapshot=acrDesk.saveReview();
     s.applied=true;
     paired=!!s.ref;pairView=paired?'ACR 试看':'原图';mode=paired?'原片':'ACR 试看';split=.5;
   }
   refresh();
 }
 // Only start once per analysis, after depth and the last input change settle.
 function scheduleFit(){
   clearTimeout(autoTimer);
   if(page!==6||job||rigState.busy||rigState.transferred||!studio3d?.available())return;
   const s=state(true);
   if(s.started||s.applied||s.result)return;
   autoTimer=setTimeout(()=>{
     if(page===6&&!job&&!rigState.busy&&states.get(true)===s&&valid(s)&&!s.started)run(true,true,true);
   },320);
 }
 function fitKey(){
   return JSON.stringify([lightingRect(),rigState.lights,rigState.backdrop,portrait?.report()?.points,portrait?.people?.()?.map(p=>[p.weight,p.points])]);
 }
 function reusable(s){
   return s.control&&s.key===fitKey()&&s.surface===rigState.floorSurface&&s.choices===rigState.comparison;
 }
 async function run(light,numerical=false,automatic=false){
   if(job)return;
   const s=state(light);
   if(s.applied){if(automatic)return;restore(s)}
   const staged=light&&studio3d?.available();
   const prior=staged&&!numerical&&!rigState.busy&&reusable(s)?s.control:null;
   const fitting=staged&&!prior;
   const colorNum=!light&&numerical;
   const abort=new AbortController(),{signal}=abort;
   s.started=true;
   if(fitting||!staged){s.result=null;s.control=null}
   const task=job={state:s,automatic,abort,fitting:fitting||colorNum,queued:fitting&&!numerical,
     started:performance.now(),step:0,total:fitting?3:colorNum?1+reviewFit.rounds(false):1+reviewFit.rounds(light)*2+(staged?2:0)};
   s.message=fitting?'准备多方案拟合…':colorNum?'准备数值精修…':prior?'沿用拟合结果 · 误差 '+prior.best.error.toFixed(2)+'，检查本地模型…':'检查本地视觉模型…';
   const timer=task.timer=setInterval(()=>{
     const clock=$('deepReview')?.querySelector('.reviewElapsed');
     if(job===task&&clock)clock.textContent=elapsed();
   },1000);
   let next=false;
   function progress(text,rows,step=0){
     if(!valid(s)||signal.aborted){abort.abort();signal.throwIfAborted()}
     task.step=fitting?Math.max(0,step-4):step;
     s.message=text+(rows?.length?' · 当前误差 '+rows.at(-1).kept.toFixed(2):'');
     update();
   }
   try{
     update();
     if(light&&rigState.busy){
       progress('等待本图的快速分析…');
       while(rigState.busy){
         await new Promise(r=>setTimeout(r,120));
         if(!valid(s))abort.abort();signal.throwIfAborted();
       }
     }
     const initial=light?structuredClone(rigState.lights):s.ref?acrDesk.plan():{basic:{},curves:{},grades:[]};
     const key=staged&&fitKey(),surface=rigState.floorSurface,choices=rigState.comparison;
     const changed=()=>staged&&(rigState.busy||key!==fitKey()||surface!==rigState.floorSurface||choices!==rigState.comparison);
     const {model,ask}=fitting?{model:'纯数值拟合',ask:null}:colorNum?{model:'纯数值精修',ask:null}:await localModel(signal);
     signal.throwIfAborted();
     if(changed())throw Error('灯位已调整，请重新拟合');
     progress(prior?'接续多方案拟合 · 起始误差 '+prior.best.error.toFixed(2):'测量目标图…');
     const result=await reviewFit.run({light,source:photo.image,ref:s.ref?.img,refCrop:s.ref?.crop,sourceCrop:currentStudy()?.crop,rect:(light?lightingRect():box)?.slice(),initial,ask,progress,signal,prior});
     if(valid(s)&&!signal.aborted){
       if(changed()){
         s.result=s.control=null;
         s.message='灯位已调整，已丢弃旧拟合。可点「多方案拟合」重新计算。';
       }else{
         s.result=result;s.message='';s.model=model;s.numerical=fitting||colorNum;
         if(fitting){
           Object.assign(s,{control:result,key,surface,choices});
           next=task.queued;
         }
       }
     }
   }catch(e){
     if(!signal.aborted){
       if(prior&&!reusable(s))s.result=s.control=null;
       s.message=(s.result?'保留已有结果 · ':'未应用 · ')+(e.message||'本机推理失败');
     }
   }finally{
     clearInterval(timer);
     if(job===task){
       job=null;
       if(next)run(true);
       else{update();scheduleFit()}
     }
   }
 }
 function summary(light){
   const s=states.get(light);
   if(!valid(s)||!s.result)return null;
   const r=s.result;
   return {model:s.model,analysis:r.analysis,applied:!!s.applied,source:r.single?'假设底片':light?r.renderer:'A → B',
     portrait:r.best.portrait?{before:r.first.portrait,after:r.best.portrait}:undefined,
     midtones:r.midtones,reflection:r.reflection&&(({image,preview,...metrics})=>metrics)(r.reflection),modelFit:r.modelFit,receivers:r.best.readings?{aligned:r.aligned,initial:r.first.readings,final:r.best.readings,grid:r.best.globalError,mannequin:r.best.mannequin}:undefined,comparison:r.comparison?.map(({image,...scores})=>scores),baseline:r.first.error,final:r.best.error,tuning:r.tuning?.summary,changes:r.changes,local:r.best.local,rounds:r.rows,confidence:r.confidence,evidence:r.proof,limitations:r.explain,observations:r.notes};
 }
 function mount(){
   if(job&&!valid(job.state))cancel();
   if(job?.automatic&&(page!==6||rigState.busy)){
     job.state.started=false;
     cancel();
   }
   update();scheduleFit();
 }
 function localTable(r){
   const rows=r.best.local?.filter(q=>q.guard)||[];
   if(!rows.length)return '';
   const sw=c=>'<span><i class="reviewChip" style="background:'+hex(c)+'"></i>'+hex(c)+'</span>';
   return '<div class="reviewDiff reviewLocal"><b>局部复核</b><b>目标</b><b>复核渲染</b>'+
     rows.map(q=>'<span>'+escHtml(q.name)+'</span>'+sw(q.goal)+(q.rgb?sw(q.rgb):'<span>样本不足</span>')+
       (q.name.endsWith('蓝高光')?'<small>蓝比绿高　目标 '+(q.goal[2]-q.goal[1])+' · 渲染 '+(q.rgb[2]-q.rgb[1])+'</small>':'')+
       (!q.retained?'<small>该色仍有偏差，可在 ACR 面板继续微调。</small>':'')).join('')+'</div>';
 }
 function receiverTable(r){
   const before=r.first.readings,after=r.best.readings;
   const control=r.modelFit?.requested&&r.modelFit.controlReadings;
   if(!r.aligned||!before||!after)return '';
   return '<details open><summary>反射受光 · 目标与渲染</summary>'+
     '<div class="reviewDiff"><table style="width:100%;text-align:right"><thead><tr><th>区域</th><th>目标</th><th>初估</th>'+(control?'<th>数值</th>':'')+'<th>最终</th></tr></thead><tbody>'+
     ['衣服下沿','上部暗褶','地面亮区','对墙'].map((name,i)=>
       '<tr><td>'+name+'</td><td>'+round(after[i].target)+'</td><td>'+round(before[i].rendered)+'</td>'+(control?'<td>'+round(control[i])+'</td>':'')+'<td>'+round(after[i].rendered)+'</td></tr>').join('')+
     '</tbody></table></div><p>各区平均亮度，范围 0–255。按深度和服装边缘估算褶皱。'+(r.surface?.finish?'按分区估算材质反射率，所有灯阵共用相同材质。':'')+'未使用原图贴图。应用后点「复核机位」可开关回光对照。</p>'+
     '<p>可见表面网格误差 '+r.first.globalError.toFixed(2)+' → '+r.best.globalError.toFixed(2)+
     '，标准人台网格误差 '+r.first.mannequin.grid.toFixed(2)+' → '+r.best.mannequin.grid.toFixed(2)+'。</p></details>';
 }
 function lightingDetail(r,s,btn){
   const t=r.tuning?.summary,reflection=r.reflection;
   if(!t)return '';
   const dp=x=>x.toFixed(2);
   const f=t.focus;
   const progress='<div class="reviewTop"><b>灯位细调 · '+t.history.length+' 轮</b><span>'+dp(t.baseline)+' → '+dp(f.baseline)+'</span></div>'+
     (f.probes?'<div class="reviewTop"><b>灯距与落点 · '+f.history.length+' 轮</b><span>'+dp(f.baseline)+' → '+dp(f.kept)+'</span></div>':'');
   const reason='<p>灯位细调试算 '+t.probes+' 次，灯距与落点试算 '+f.probes+' 次。'+
     (f.probes?(f.kept<f.baseline?'已采用更接近目标的方案。':'未找到更优的合格方案，沿用灯位细调结果。'):'')+'</p>';
   const protection=t.protected.map(p=>'#'+p.index+' '+p.role+'　'+dp(p.before)+' → '+dp(p.after)).join('<br>');
   const check=protection?'<p>逐灯关闭后，受光区的平均 RGB 变化量（细调前 → 后）<br>'+protection+'</p>':'';
   if(!r.surface)return progress+reason+'<p>人物或深度信息不足，使用标准人台复核。</p>'+check;
   const rows=reflection?reflection.detail.rows.map(q=>({...q,before:t.regions.find(v=>v.name===q.name)?.before??q.error})):t.regions;
   const materials=reflection?.profile.wall?'<p>灯位已锁定，按背景和衣料分别估算反射。人台全图误差 '+dp(reflection.gridBefore)+' → '+dp(reflection.gridAfter)+'，九点面部亮度不变。上方综合分仍用于比较原布光方案。</p>':'';
   const table='<div class="reviewDiff reviewLocal"><b>分区误差</b><b>细调前</b><b>细调后</b>'+
     rows.map(q=>'<span>'+q.name+'</span><span>'+dp(q.before)+'</span><span class="'+(q.error<=q.before?'better':'worse')+'">'+dp(q.error)+'</span>').join('')+'</div>';

   const skin=reflection?.priorSkin;
   const correction=skin?'<p>近景面部按人台尺寸计算受光。可见面部平均亮度 '+dp(skin[1])+' → '+
     dp(reflection.visible[1][1])+'，目标 '+dp(skin[0])+'。背景和服装采样不变。</p>':'';
   const rim=reflection?.rimLight;
   const fringe=reflection?.contours?'<p>发缘受光 · '+reflection.contours.map(q=>q.name+'误差 '+dp(q.start)+' → '+dp(q.error)).join('，')+
     (rim?'。</p><p>'+rim.name+'平均亮度 '+dp(rim.prior)+' → '+dp(rim.rendered)+'，目标 '+dp(rim.targetMean)+
       '。低于目标超过 60 级的采样点 '+rim.darkBefore+' → '+rim.darkAfter+'，共 '+rim.count+' 个。':'。面部采样不变。')+'</p>':'';
   return progress+materials+correction+fringe+'<details class="reviewAreas" open><summary>可见表面 · 分区误差 '+dp(t.regionalBefore)+' → '+dp(reflection?.detail.error??t.regionalAfter)+'</summary>'+
     '<div class="reviewImages"><figure><canvas></canvas><figcaption>目标照片</figcaption></figure>'+
     '<figure><canvas></canvas><figcaption>细调前</figcaption></figure><figure><canvas></canvas><figcaption>细调后</figcaption></figure></div>'+
     table+'<p>按照片深度估计可见表面，未补全背面。分区比较明暗、渐变和偏色，越低越接近。上方综合分使用'+(r.aligned?'照片可见表面':'标准人台')+'。</p>'+
     (s.applied?btn('surface',s.showSurface?'切回标准人台':'在影棚查看可见表面',s.showSurface):'')+
     '<details><summary>查看细调与逐灯检查</summary>'+reason+check+'</details></details>';
 }
 function changeList({added,removed,colors}){
   const swatch=value=>/^#[0-9a-f]{6}$/i.test(value)?
     '<i class="reviewChip" style="background:'+value+'"></i>'+value:'';
   const rows=[];
   for(const [items,action] of [[removed,'删灯'],[added,'补灯'],[colors,'改色']]){
     for(const l of items)rows.push(action+' · #'+l.index+' '+escHtml(l.role)+' '+
       (l.from?swatch(l.from)+' → ':'')+swatch(l.hex));
   }
   return rows.length?'<div class="reviewDiff">'+rows.join('<br>')+'</div>':'';
 }
 function portraitTable(r){
   const a=r.first.portrait,b=r.best.portrait;
   if(!b)return r.comparison?'<p>未可靠定位面部，沿用全图拟合。可在人像测光中标记双眼和鼻尖。</p>':'';
   const fmt=v=>v.toFixed(1);
   return '<div class="reviewDiff"><b>人像优先 · '+escHtml(b.label)+'</b><br>面部亮度（0–255） · 原图 '+fmt(b.target)+
     '<br>起始 '+fmt(a.rendered)+' → 拟合 '+fmt(b.rendered)+
     '<br>测光点平均绝对误差 '+fmt(a.error)+' → '+fmt(b.error)+
     (b.faces?'<p>最大五官平均误差 '+fmt(a.worst)+' → '+fmt(b.worst)+'</p>'+b.faces.map((p,i)=>
       '<p>人物 '+(p.id+1)+' · '+(p.weight?round(p.weight*100)+'%':'仅预览')+' · 原图 '+fmt(p.target)+' / 模拟 '+fmt(p.rendered)+
       '<br>五官误差 '+fmt(a.faces[i].error)+' → '+fmt(p.error)+'</p>').join(''):'')+
     (b.gap>22?'<p>面部仍偏'+(b.rendered<b.target?'暗':'亮')+'，请复核灯头落点与人脸定位。</p>':'')+
     (b.parts.length>1?'<details><summary>查看各部位亮度</summary><table><tr><th>画面</th><th>原图</th><th>起始</th><th>拟合</th></tr>'+
       b.parts.map((p,i)=>'<tr><td>'+escHtml(p.name)+'</td><td>'+fmt(p.target)+'</td><td>'+fmt(a.parts[i].rendered)+'</td><td>'+fmt(p.rendered)+'</td></tr>').join('')+
       '</table></details>':'')+'</div>';
 }
 function update(){
   const root=$('deepReview');if(!root||![6,4].includes(page))return;
   const light=page===6,s=state(light),running=job?.state===s,r=running?null:s.result;
   const fitting=running&&job.fitting,queued=fitting&&job.queued;
   const label=light?'单图灯阵':s.ref?'A → B 仿色':'单图仿色';
   const selected=running||r;
   const caption=light?(studio3d?.available()?'识别到人脸后自动优先拟合面部受光。自动拟合无需 7B。可提前点「深度推理」，拟合完成后再用本机模型复核十轮，优先核对人物染光和背景装饰':'根据图像估算灯阵。请使用桌面版进行多方案 3D 拟合'):s.ref?'将 A 调色后与当前 B 对照。可先点「数值精修」（无需 7B）快速压低色差':'用模拟底片复现 A 的色调，无法还原真实参数。可先点「数值精修」（无需 7B）';
   const btn=(id,text,on=false,disabled=false,cls='')=>'<button data-review="'+id+'" aria-pressed="'+!!on+'" '+(cls?'class="'+cls+'" ':'')+(disabled?'disabled':'')+'>'+text+'</button>';
   const fitDone=light&&studio3d?.available()&&!fitting&&(reusable(s)||s.applied&&s.control);
   const sep='<span class="reviewArrow" aria-hidden="true">→</span>';
   let html='<div class="reviewTabs">'+btn('quick','快速分析',!selected)+sep+
     (light&&studio3d?.available()?btn('fit',fitting?'拟合中…':fitDone?'✓ 多方案拟合':'多方案拟合',fitting||r&&s.numerical,!!job,fitDone&&!(r&&s.numerical)?'done':'')+sep:
       !light?btn('fit',fitting?'精修中…':'数值精修',fitting||r&&s.numerical,!!job)+sep:'')+
     btn('deep',queued?'排队接续':running&&!fitting?(fitDone?'接续推理中…':'推理中…'):'深度推理',queued||running&&!fitting||r&&!s.numerical,
       (!!job&&!(fitting&&light))||queued)+'</div>'+
     '<div class="reviewTop"><b>'+label+'</b><span>'+(s.applied?'已应用':running?(job.automatic?'自动拟合中':'本地计算'):r?'待确认':'本地处理')+'</span></div>';
   if(!r)html+='<p>'+caption+'。'+(running||light?'':'深度模式由本机视觉模型进行四轮复核。')+'</p>';
   if(job)html+=progressMarkup(s);
   else if(s.message)html+='<div role="status" class="reviewProgress">'+escHtml(s.message)+'</div>';
   if(job)html+=btn('stop',job.queued?'停止拟合和后续推理':job.fitting?'停止本次拟合':'停止本次推理');
   if(r){
     const dp=v=>Number.isFinite(v)?v.toFixed(2):'—';
     const detail=r.modelFit?.detailFit;
     const plan=r.best.plan;
     const info=light?plan.map((l,i)=>'#'+(i+1)+' '+l.role+' '+l.angle+'° / 仰 '+l.height+'° / '+l.ev+' EV · '+l.hex+headAxes.map(([key,label])=>headAngle(l,key)?' · '+label+' '+headAngle(l,key)+'°':'').join('')+(r.tuning?' · 灯距 '+lightDistance(l,i).toFixed(2)+' m · 照射高度 '+lightAim(l).toFixed(2)+' m':'')).join('　'):
       Object.entries(plan.basic).map(([k,v])=>k+' '+v).join('　');
     const names=[light?'目标 A':r.single?'成片 A':'目标 B',light?'起始灯阵':r.single?'模拟底片':'原片 A','复核渲染'];
     if(r.analysis)html+='<section class="reviewAnalysis" aria-label="摄影师视角">'+
       '<b>摄影师视角</b><p>'+escHtml(r.analysis)+'</p></section>';
     html+='<div class="reviewImages">'+names.map(n=>'<figure><canvas></canvas><figcaption>'+n+'</figcaption></figure>').join('')+'</div>'+
       '<div class="reviewTop"><b>误差 '+dp(r.first.error)+' → '+dp(r.best.error)+'</b><span>可信度 · '+r.confidence+'</span></div>'+
       (r.midtones?'<div class="reviewDiff"><b>中位亮度 '+r.midtones.before+' → '+r.midtones.after+'　参考 '+r.midtones.goal+'</b><br>'+
         r.rows.map((row,i)=>'第 '+(i+1)+' 轮 · '+escHtml(row.reason)).join('<br>')+'</div>':'')+
       (light?portraitTable(r):'')+
       (detail?'<p>'+detail.label+' · 联调 '+detail.probes+' 次，'+(detail.before-detail.after>=.005?'综合误差 '+dp(detail.before)+' → '+dp(detail.after):'综合误差改善不足 0.01')+'</p>':'')+
       (r.comparison?'<details open><summary>独立拟合 · 综合误差越低越好</summary><div class="reviewImages">'+
         r.comparison.map(q=>'<figure><canvas></canvas><figcaption>'+q.name+' · '+q.count+'盏<br>'+dp(q.initial)+' → '+dp(q.error)+'<br>网格 '+dp(q.globalError)+(q.faceGap!=null?'<br>脸部亮度差 '+dp(q.faceGap):'')+(q.eligible?'':q.faceRejected?'<br>面部受光偏离':'<br>缺少已识别光源')+'</figcaption></figure>').join('')+
         '</div><p>从「'+r.modelFit.origin+'」继续调灯。各方案先固定灯数，分别调整灯位、方向、距离和功率。</p></details>':'')+
       (r.modelFit?.requested?'<div class="reviewDiff"><b>接续拟合 '+dp(r.modelFit.control)+' → 十轮复核 '+dp(r.modelFit.withModel)+'</b><br>网格误差 '+dp(r.modelFit.controlGrid)+' / '+dp(r.modelFit.modelGrid)+'<br>'+
         (r.modelFit.gain>=.005?'复核后误差额外降低 '+dp(r.modelFit.gain):r.modelFit.gain>0?'复核改善不足 0.01。':'复核未带来额外改善，保留数值拟合结果。')+'</div>':'')+
       (light?receiverTable(r)+lightingDetail(r,s,btn):'')+
       (light?'<p>'+r.renderer+' · 背光照头肩，轮廓光照侧缘，背景灯照幕布。</p>'+changeList(r.changes):localTable(r))+
       '<p>'+(r.improvement<.005?'未测出明显改善，沿用起始方案。':light?'保留有局部依据的彩光，再比较渲染误差。':'先核对局部颜色，再比较整体误差。')+escHtml(r.proof)+'</p>'+
       '<details><summary>查看每轮误差与方案</summary><p>'+(s.numerical?'未调用模型':'本机模型 · '+escHtml(s.model))+'<br>预览采样误差，越低越接近目标。'+
       (light?r.renderer+'，采用中性材质，忽略原图纹理。':'比较亮度、彩度、分段偏色与溢出。')+'</p>'+
       r.rows.map((row,i)=>row.curve?
         '<p>第 '+(i+1)+' 轮 · 保留'+row.winner+'<br>数值对照 '+dp(row.previous)+' · 模型试算 '+row.probes+' 次<br>'+
         (row.delta?'模型建议量（从暗到亮）<br>亮度 '+row.delta.tone.join(' / ')+'<br>红 '+row.delta.red.join(' / ')+'　蓝 '+row.delta.blue.join(' / ')+'<br>':'')+
         (row.probes?'首次 '+dp(row.proposal)+' · 保留 '+dp(row.kept)+' · 拦下 '+row.blocked+' 次退步<br>':'')+
         escHtml(row.reason)+(r.notes[i]?'<br>模型依据 · '+escHtml(r.notes[i]):'')+'</p>':
         '<p>第 '+(i+1)+' 轮 · 保留'+row.winner+'<br>'+(row.subject?'模型判断 · '+escHtml(row.subject)+'<br>':'')+(row.trials?.some(t=>t.name)?row.trials.map(t=>(t.independent?'补试 ':'')+'#'+(t.lamps?t.lamps.join('、#'):t.lamp+(t.secondLamp&&t.secondLamp!==t.lamp?' 和 #'+t.secondLamp:''))+' '+escHtml(t.name)).join('、')+'<br>粗调 ':'模型 ')+dp(row.proposal)+' → 试算后 '+dp(row.refined)+'<br>对照 '+dp(row.previous)+(row.probes!=null?' · '+row.probes+' 次试算':'')+'<br>'+(row.probes===0?'未收到可用的模型方向。<br>':'')+(row.rejected?(light?'模型方案丢失有局部依据的受光区域，未采用。<br>':'模型方案让局部颜色偏差变大，未采用。<br>'):'')+(row.trials&&r.notes[i]?'模型依据 · '+escHtml(r.notes[i])+'<br>':'')+(row.trials?row.trials.map(t=>t.name?escHtml(t.name)+' · '+(t.error==null?'未改善':dp(t.error)):'').filter(Boolean).join('，'):escHtml(r.notes[i]||''))+'</p>'+(light?changeList(row.changes):'')).join('')+
       '<p>'+escHtml(info)+'</p></details><p>'+escHtml(r.explain)+'</p>'+
       (s.applied?btn('quick','撤回复核，恢复应用前参数'):btn('apply',light?'应用到灯阵':'应用到 ACR 面板',true,!!job));
   }
   root.innerHTML=html;
   if(r)root.querySelectorAll('canvas').forEach((c,i)=>{
     const img=[r.target,light?r.first.image:r.input,r.reflection?.image??r.best.image,...(r.comparison||[]).map(q=>q.image),r.target,r.tuning?.initial,r.reflection?.preview??r.tuning?.preview][i];
     c.width=img.width;c.height=img.height;c.getContext('2d').putImageData(img,0,0);
   });
   root.onclick=e=>{
     const k=e.target.closest('[data-review]')?.dataset.review;if(!k)return;
     e.stopPropagation();
     if(k==='stop'){cancel();update()}
     if(k==='fit')run(light,true);
     if(k==='deep'){
       if(fitting&&light){job.queued=true;update()}
       else run(light);
     }
     if(k==='apply')apply(s);
     if(k==='surface'&&light&&s.applied&&r?.surface){
       s.showSurface=!s.showSurface;studio3d.syncLights();update();
     }
     if(k==='quick'){
       if(running)cancel();
       restore(s);states.set(light,{...context(light),started:true});refresh();
     }
   };
 }
 function input(img){return applied(false)?.single?reviewFit.neutral(img):img}
 function surface(){
   const s=states.get(true);
   if(valid(s)&&s.applied)return s.showSurface?s.result?.surface:null;
   return rigState.sceneMode==='studio'?rigState.floorSurface:null;
 }
 function capture(light){
   const s=states.get(light);
   return valid(s)?{...s,message:job?.state===s?'':s.message}:null;
 }
 function restoreEdit(light,saved){
   if(job?.state.light===light)cancel();
   states.set(light,saved?{...saved}:{...context(light),started:true});
 }
 function invalidateLighting(){
   if(job?.state.light)cancel();
   states.delete(true);
 }
 function invalidateColor(){
   if(job&&!job.state.light)cancel();
   states.delete(false);
 }
 return {invalidateColor,fitPeople:()=>run(true,true),applied,mount,summary,input,surface,capture,restoreEdit,invalidateLighting};
})();
