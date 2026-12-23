
function range(label,key,min,max,step=1,unit=''){
 return '<label class="range"><div class="row">'+label+'<b id="v'+key+'">'+tools[key]+unit+'</b></div><input style="--v:'+100*(tools[key]-min)/(max-min)+'%" data-key="'+key+'" data-unit="'+unit+'" type="range" value="'+tools[key]+'" min="'+min+'" max="'+max+'" step="'+step+'"></label>';
}
function samples(items){
 return '<div class="stack">'+items.map(([n,c,tail])=>'<div class="row"><i class="swatch" style="background:'+hex(c)+'"></i><div>'+n+' <b>'+hex(c)+'</b><br><small>'+describe(c)+'</small></div><b>'+tail+'</b></div>').join('')+'</div>';
}
function profileData(){
 const c=line.colors,q=c.length-1;
 $('reading').innerHTML=stats(['B − A',fmt(line.diff)+' EV','gold'],['10–90% 宽度',px(line.width),'mint']);
 $('plot').innerHTML=plot(true);
 $('lineStats').innerHTML='<small>线长 '+px(line.len)+'</small><small>峰值 '+line.peak.toFixed(2)+' EV/px</small>';
 $('colors').innerHTML=samples([['A',c[0],fmt(ev(line.ys[0]))],['中点',c[round(q/2)],fmt(ev(line.ys[round(q/2)]))],['B',c[q],fmt(ev(line.ys[q]))]]);
 $('summary').textContent=line.multi?'沿线有多次明暗反转。缩短到一处明暗交界后再看宽度。':line.width?'从 A 到 B 亮度'+(line.diff>0?'升高':'降低')+'，中间 80% 的变化占线长 '+pct(line.width/line.len)+'。':'两端亮度差或距离不足，请拉长测光线。';
}
function rgbScope(){
 const {d,w,h}=photo,arr=[new Uint32Array(128),new Uint32Array(128),new Uint32Array(128)];
 const [l,t,r,b]=box||[0,0,w,h];
 for(let y=t;y<b;y++)for(let j=(y*w+l)*4;j<(y*w+r)*4;j+=4){
   arr[0][d[j]>>1]++;arr[1][d[j+1]>>1]++;arr[2][d[j+2]>>1]++;
 }
 const max=Math.sqrt(Math.max(1,...arr.flatMap(a=>Array.from(a))));
 return arr.map((a,i)=>'<path fill="'+['#ff6551','#48d49e','#687dfd'][i]+'" style="mix-blend-mode:screen" opacity=".59" d="M0 255'+Array.from(a,(n,j)=>'L'+(2*j)+' '+round(255-238*Math.sqrt(n)/max)).join('')+'V255Z"/>').join('');
}
function histogram(){
 return '<svg class="rgbhist" viewBox="0 0 256 81"><g transform="scale(1 .28)">'+rgbScope()+'</g><defs><linearGradient id="ramp"><stop stop-color="#111"/><stop offset="1" stop-color="#fff"/></linearGradient></defs><rect y="76" width="256" height="5" fill="url(#ramp)"/></svg>';
}

function styleMap(){
 if(page!==4)return null;
 return colorTransfer.current().offsets;
}

const masks=['暗部','过渡带','高光','暖色区'];
function maskValue(i,k,j){
 if(box&&(i%photo.w<box[0]||i%photo.w>=box[2]||Math.floor(i/photo.w)<box[1]||Math.floor(i/photo.w)>=box[3]))return 0;
 const d=photo.d;
 return [clamp((128-k)/96),clamp(1-Math.abs(k-info.q(50))/65),clamp((k-145)/90),clamp((d[j]-d[j+2])/60)*clamp((d[j]-d[j+1])/25)*clamp(k/60)][mask];
}
function thumbnailCurve(pts){
 const path=Array.from(table(pts),(v,x)=>(x?'L':'M')+x+' '+(255-v)).join('');
 return '<svg class="curveMini" viewBox="0 0 256 256" aria-hidden="true"><path d="M0 255L255 0" stroke="#777" stroke-width="8"/><path d="'+path+'" fill="none" stroke="currentColor" stroke-width="16"/></svg>';
}
function panel(enter){
 editHistory.context();
 sheet.dataset.page=page;
 updateStudyStatus();
 const [title,,code,tabs]=sections[section()];
 let s='<div class="row"><div><div class="kicker"><span class="bars" aria-hidden="true"></span>'+code+'</div><h2>'+title+'</h2></div><small class="area">'+(box?'选区':'全图')+' · '+(info.n/10000).toFixed(1)+' 万像素</small></div>'+
 '<div class="seg subtabs">'+tabs.map(t=>htmlBtn(pages[t],'tab'+t,page===t)).join('')+'</div>';
 if(page===6)s+='<button class="slideLaunch lampLaunch" data-slides="light"><span aria-hidden="true">▶</span>逐灯放映<small>看每盏灯照亮哪里</small></button>';
 if(page===4)s+='<button class="slideLaunch" data-slides="color">▷　ACR 逐步放映</button>';
 if(page===4||page===6)s+='<section id="deepReview" aria-label="分析模式"></section>';
 if([2,4,6].includes(page))s+='<button data-do="undoEdit" title="撤回上一步调整">↶　撤回　Ctrl+Z</button>';
 if(paired&&page!==4)s+='<div class="row"><small>当前分析 A 图</small></div>';
 if(page===8)s+=portrait.content();
 if(page===0)s+='<div id="reading"></div><div class="scope"><div class="row"><h3><i>'+icon('activity')+'</i>沿线亮度</h3><b id="sampleRead">A → B</b></div><div id="plot" role="slider" tabindex="0" aria-label="沿线亮度取样" aria-valuemin="0" aria-valuemax="100" aria-valuenow="50"></div><div id="lineStats" class="row"></div></div><div class="row"><h3>沿线色样</h3><small>相对 18% 灰 · EV</small></div><div id="colors"></div><div class="card">'+range('采样半径','radius',0,15,1,' px')+'<p id="summary"></p></div><p>沿剖面移动查看照片上的对应点。选区只改变区域统计，测光线基于输入图。</p>';
 if(page===1)s+=scopePanel();
 if(page===2){
   const fits=estimate(info);
   const advanced='<details id="manualCurve"><summary>曲线试用与 VisionLOG 还原</summary><div class="card deep"><svg id="curve" viewBox="-9 -9 273 273"></svg><div class="row"><b id="node"></b>'+htmlBtn('删除节点','del')+'</div></div>'+
   '<div class="grid">'+htmlBtn('直线','linear')+htmlBtn('双倒 S','double')+htmlBtn('灰片还原','vision')+htmlBtn('导入 XMP','read')+'</div>'+range('优化饱和度 · 近似','refine',0,100)+
   '<p>拖动节点或点按空白加点。0 按最大通道等比缩放，100 逐通道映射。适合 VisionLOG 导出的灰片预览。</p></details>';
   s+='<h3>候选曲线 · 拟合误差</h3><div class="stack">'+
   (info.q(99)-info.q(1)<20?'反差不足':fits.map((a,i)=>htmlBtn(thumbnailCurve(a.pts)+a.name+'<span class="end"></span><b>'+a.error.toFixed(1)+'</b>','fit'+i)).join(''))+'</div><p>假设输入的九个分位点等距。误差越小形状越接近，无法确定原作曲线。点击候选可试套到当前图。</p>'+advanced;
 }
 if(page===3)s+=colorStudy(study);
 if(page===4)s+='<section id="acrDesk" aria-label="ACR 参数面板"></section>'+referencePanel();
 if(page===5)s+='<div class="grid">'+masks.map((m,i)=>htmlBtn(m,'mask'+i,i===mask)).join('')+'</div>'+
 range('叠加强度','opacity',0,100,1,'%')+'<div class="card"><h3>Photoshop · '+masks[mask]+'</h3><p>导出灰度蒙版，调整至原片尺寸。Alt 单击图层蒙版后粘贴，白显黑藏。</p><p>'+['曲线调成明度模式，64 → 74，黑场保持不变，先试 35% 不透明度。','建立两层明度曲线，128 → 140 和 128 → 116。组蒙版加载过渡带，再用黑色子蒙版和 3% 流量白笔塑形。','曲线 192 → 185、224 → 210，检查鼻梁和额头的纹理。已剪切高光无法恢复细节。','纯色填充 #AC674A，颜色模式 6% 起。手工排除嘴唇、衣料和背景。'][mask]+'</p></div><p>基于亮度或颜色的起始选区，框选后仅保留框内。建议值用于试调。</p>'+htmlBtn('保存蒙版 PNG','maskSave');
 if(page===6)s+=rigPanel();
 if(page===7)s+=groupSetsCard()+'<div class="card">'+stats(['照片',photos.length+' / 12'],['平均 P50',round(photos.reduce((n,p)=>n+p.stats.q(50),0)/photos.length)])+'<p>每张照片等权。点按切换，左侧色块依次为深黑至高光，空段留空。</p></div><div id="series" class="stack"></div><div class="grid">'+htmlBtn('添加照片','add')+htmlBtn('移除当前照片','remove')+htmlBtn('其余照片作参考','group')+'</div>';
 const top=aside.scrollTop;
 sheet.className='';sheet.innerHTML=s;
 deepReview.mount();
 if(enter){void sheet.offsetWidth;sheet.className='enter'}
 if(page===0){profileData();linkProfile()}
 if(page===1)zones();
 if(page===2){$('manualCurve').open=!!photos[active].points;curveEvents()}
 if(page===4){renderRefs();acrDesk.mount()}
 if(page===6){rigEvents();if(typeof depthLight!=='undefined'&&depthLight?.available?.()&&!rigState.transferred&&!deepReview.applied(true)&&!depthLight.cached(photo,lightingRect())&&!rigState.busy&&study.high-study.low>12)runDepthAuto(false)}
 if(page===8)portrait.start();
 if(page===7)photos.forEach(({name,stats:t},i)=>{
   const b=btn('<div class="stack fill"><div class="row"><span style="overflow:hidden;text-overflow:ellipsis"></span><b>P50 '+t.q(50)+'</b></div><div class="palette">'+t.colors.map((c,j)=>'<div style="background:'+(t.counts[j]?hex(c):'transparent')+'"></div>').join('')+'</div></div>',()=>loadStudy(i),active===i?'sel':'');
   b.querySelector('span').textContent=name;
   const row=document.createElement('div');row.className='seriesRow';row.append(b);
   if(i!==active)row.insertAdjacentHTML('beforeend',htmlBtn('设为 B','choose'+i));
   $('series').append(row);
 });
 if(!enter)aside.scrollTop=top;
}

function remember(){
 currentStudy().points=points;currentStudy().refine=tools.refine;
}
function curve(changed=true){
 const lut=table(points);
 $('curve').innerHTML='<defs><linearGradient id="curveInk" href="#spectrumLine" gradientUnits="userSpaceOnUse" x2="255"/></defs><g opacity=".48">'+$('curve').background+'</g><path d="M0 255L255 0" stroke="#787f99" stroke-dasharray="3 5"/>'+
 [0,64,128,192,255].map(x=>'<path d="M0 '+x+'H255 M'+x+' 0V255" stroke="#ffffff22"/>').join('')+
 '<path fill="none" pathLength="1" stroke="url(#curveInk)" stroke-width="2.5" d="'+Array.from(lut,(y,x)=>(x?'L':'M')+x+' '+(255-y)).join('')+'"/>'+
 points.map(([x,y],i)=>'<circle stroke="#acfcff" stroke-width="1.6" fill="'+(i===selected?'#ffbc81':'#121e35')+'" cx="'+x+'" cy="'+(255-y)+'" r="'+(i===selected?6:4.5)+'"/>').join('');
 $('node').textContent=points[selected].join(' → ');if(changed)remember();lazyPaint();
}
function svgXY(e,svg){
 const p=svg.createSVGPoint();p.x=e.clientX;p.y=e.clientY;const q=p.matrixTransform(svg.getScreenCTM().inverse());return [round(q.x),round(q.y)];
}
function curveEvents(){
 const svg=$('curve');svg.background=rgbScope();curve(false);
 svg.onpointerdown=e=>{
   if(!e.isPrimary)return;
   editHistory.record('curve',true);
   const [u,v]=svgXY(e,svg),x=clamp(u,0,255),y=clamp(255-v,0,255);
   const d=points.map(([a,b])=>Math.hypot(x-a,y-b));
   selected=d.indexOf(Math.min(...d));
   if(d[selected]>12){
     selected=points.findIndex(p=>p[0]===x);
     if(selected<0){points.push([x,y]);points.sort((a,b)=>a[0]-b[0]);selected=points.findIndex(p=>p[0]===x)}
     else points[selected][1]=y;
   }
   svg.setPointerCapture(e.pointerId);curve();
 };
 svg.onpointermove=e=>{
   if(!svg.hasPointerCapture(e.pointerId))return;
   const [x,y]=svgXY(e,svg);
   points[selected]=[clamp(x,selected?points[selected-1][0]+1:0,selected===points.length-1?255:points[selected+1][0]-1),clamp(255-y,0,255)];curve();
 };
}
function useCurve(pts){
 editHistory.record('curve');
 $('manualCurve').open=true;
 points=pts;selected=Math.floor(points.length/2);mode='对比';updateMode();curve();fade();
}
const rigPresets=[['暖白','#ffd29d'],['日光','#f4f7ff'],['冷白','#a8d4ff'],['琥珀','#ff9436'],['红光','#ff435a'],['品红','#f04dff'],['青蓝','#38d8ff'],['深蓝','#4c6fff']];
const rigRoles=['主灯','辅灯','色光','轮廓','背光','背景'];
const rigModifiers=[
 {name:'八角柔光箱',shape:'octa',spread:27,soft:'柔光',desc:'大面积八边形双层柔光布，过渡细腻柔和、眼神光圆润，最适合人像主灯。'},
 {name:'深口抛物线',shape:'para',spread:22,soft:'中柔光',desc:'深抛物面聚拢光线，既有柔光过渡又有立体反差，适合商业人像主/辅灯。'},
 {name:'条形柔光箱',shape:'strip',spread:16,soft:'中柔光',desc:'细长竖向控光，光线集中不乱溢，最适合侧逆轮廓光与发丝勾边。'},
 {name:'雷达罩',shape:'dish',spread:18,soft:'中柔光',desc:'硬中带柔的时尚人像神器，中心遮光片让高光通透、阴影边缘利落。'},
 {name:'菲涅尔聚光灯',shape:'fresnel',spread:14,soft:'中硬光',desc:'同心阶梯菲涅尔透镜，中心光核聚拢、边缘柔和羽化，电影级主光与强轮廓光利器。'},
 {name:'束光筒/裸灯',shape:'snoot',spread:11,soft:'硬光',desc:'强方向性硬光，阴影锐利、穿透力极强，适合打穿背光与局部强聚光。'},
 {name:'RGB 灯管',shape:'tube',spread:24,soft:'柔光',desc:'便携细长彩色发光管，适合近距离氛围染色、地面/侧脸 RGB 撞色补光。'},
 {name:'洗墙灯',shape:'wash',spread:32,soft:'柔光',desc:'低位宽幅均匀铺色，专门打在背景墙/幕布上制造大面积色彩渐变。'},
 {name:'反光板',shape:'bounce',spread:28,soft:'柔光',desc:'无源反射主灯光线，温和提亮暗部阴影，降低面部光比不破坏主光向。'}
];
function defaultModifier(L,i){
 if(L.modifier&&rigModifiers.some(m=>m.name===L.modifier))return L.modifier;
 if(L.role==='背光')return '束光筒/裸灯';
 if(L.role==='背景')return '洗墙灯';
 if(L.role==='轮廓')return '条形柔光箱';
 if(L.role==='色光'||(L.isRgb&&i>0))return 'RGB 灯管';
 if(L.soft==='硬光')return i===0?'菲涅尔聚光灯':'束光筒/裸灯';
 if(L.soft==='中硬光')return '菲涅尔聚光灯';
 if(i===0)return L.soft==='柔光'?'八角柔光箱':'深口抛物线';
 return '深口抛物线';
}
function modifierSpec(name){
 const s=String(name||'');
 if(s.includes('八角')||s==='柔光箱')return rigModifiers[0];
 if(s.includes('抛物'))return rigModifiers[1];
 if(s.includes('条形'))return rigModifiers[2];
 if(s.includes('雷达'))return rigModifiers[3];
 if(s.includes('菲涅尔')||/fresnel/i.test(s))return rigModifiers[4];
 if(s.includes('束光')||s.includes('裸灯')||s.includes('聚光'))return rigModifiers[5];
 if(s.includes('灯管')||s.includes('RGB'))return rigModifiers[6];
 if(s.includes('洗墙'))return rigModifiers[7];
 if(s.includes('反光'))return rigModifiers[8];
 if(s.includes('黑旗'))return {name:'黑旗/吸光板',shape:'flag',spread:0,soft:'控溢光',desc:'黑色吸光布挡住多余溢光，压暗阴影面、提升画面立体反差。'};
 return rigModifiers[0];
}
function modifierPreviewSvg(shape,hex='#65EDFF'){
 const beam=shape==='flag'?'':'<defs><linearGradient id="tipBm" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="'+hex+'" stop-opacity=".55"/><stop offset="100%" stop-color="'+hex+'" stop-opacity="0"/></linearGradient></defs>';
 let art='';
 if(shape==='octa'){
   art='<polygon points="62,22 76,30 76,56 62,64 46,56 46,30" fill="#1e293d" stroke="#7ea2d6" stroke-width="1.4"/>'+
     '<polygon points="66,24 76,31 76,55 66,62" fill="'+hex+'" fill-opacity=".9"/>'+
     '<path d="M76,26 L186,8 L186,78 L76,60 Z" fill="url(#tipBm)"/>'+
     '<path d="M36,43 L46,43 M46,62 L38,80 M46,62 L54,80" stroke="#62789a" stroke-width="2" stroke-linecap="round"/>';
 }else if(shape==='para'){
   art='<path d="M40,43 Q58,18 76,22 L76,64 Q58,68 40,43 Z" fill="#1e293d" stroke="#7ea2d6" stroke-width="1.4"/>'+
     '<ellipse cx="76" cy="43" rx="5" ry="21" fill="'+hex+'"/>'+
     '<path d="M78,22 L186,12 L186,74 L78,64 Z" fill="url(#tipBm)"/>'+
     '<path d="M52,60 L44,80 M52,60 L60,80" stroke="#62789a" stroke-width="2" stroke-linecap="round"/>';
 }else if(shape==='strip'){
   art='<rect x="58" y="14" width="16" height="58" rx="3" fill="#1e293d" stroke="#7ea2d6" stroke-width="1.4"/>'+
     '<rect x="70" y="17" width="5" height="52" rx="1.5" fill="'+hex+'"/>'+
     '<path d="M75,18 L186,20 L186,66 L75,68 Z" fill="url(#tipBm)"/>'+
     '<path d="M64,72 L56,82 M64,72 L72,82" stroke="#62789a" stroke-width="2"/>';
 }else if(shape==='dish'){
   art='<path d="M54,43 L74,23 L74,63 Z" fill="#6b7f9e" stroke="#a6bfe3" stroke-width="1.4"/>'+
     '<ellipse cx="74" cy="43" rx="4" ry="20" fill="'+hex+'" fill-opacity=".9"/>'+
     '<circle cx="77" cy="43" r="4.5" fill="#1f293b" stroke="#c8daf5" stroke-width="1"/>'+
     '<path d="M76,24 L186,18 L186,68 L76,62 Z" fill="url(#tipBm)"/>';
 }else if(shape==='snoot'){
   art='<path d="M42,33 L78,37 L78,49 L42,53 Z" fill="#232f45" stroke="#85a5d4" stroke-width="1.4"/>'+
     '<ellipse cx="78" cy="43" rx="3" ry="6" fill="'+hex+'"/>'+
     '<path d="M80,37 L186,28 L186,58 L80,49 Z" fill="url(#tipBm)"/>'+
     '<path d="M52,52 L45,80 M52,52 L59,80" stroke="#62789a" stroke-width="2"/>';
 }else if(shape==='tube'){
   art='<rect x="64" y="14" width="10" height="58" rx="4" fill="'+hex+'" stroke="#ffffff88" stroke-width="1"/>'+
     '<rect x="63" y="12" width="12" height="5" rx="1.5" fill="#32425e"/><rect x="63" y="69" width="12" height="5" rx="1.5" fill="#32425e"/>'+
     '<path d="M74,16 L186,6 L186,80 L74,70 Z" fill="url(#tipBm)"/>';
 }else if(shape==='wash'){
   art='<rect x="34" y="62" width="48" height="12" rx="3" fill="#1e293d" stroke="#7ea2d6" stroke-width="1.3"/>'+
     '<rect x="38" y="60" width="40" height="4" rx="1.5" fill="'+hex+'"/>'+
     '<path d="M38,60 L20,8 L186,8 L78,60 Z" fill="url(#tipBm)"/>';
 }else if(shape==='bounce'){
   art='<ellipse cx="72" cy="43" rx="9" ry="27" fill="#dce8f8" stroke="'+hex+'" stroke-width="2"/>'+
     '<path d="M81,22 L186,10 L186,76 L81,64 Z" fill="url(#tipBm)"/>';
 }else{
   art='<rect x="64" y="16" width="12" height="54" rx="2" fill="#0d111a" stroke="#5b7091" stroke-width="1.5"/>'+
     '<path d="M24,28 L60,36 M24,43 L60,43 M24,58 L60,50" stroke="#ffd28a" stroke-width="1.5" stroke-dasharray="3 3"/>'+
     '<text x="128" y="47" font-size="11" fill="#8ea4c4" text-anchor="middle">阻挡溢光 · 压暗阴影</text>';
 }
 return '<svg viewBox="0 0 196 86" class="tip-svg">'+beam+'<rect width="196" height="86" rx="8" fill="#0a101d"/>'+art+'</svg>';
}
// 全局悬浮预览卡片：悬浮在任意带下划线的附件词、附件按钮或灯位按钮上实时预览器材外观与光路
(() => {
 let tip=null;
 const ensure=()=>{if(!tip){tip=document.createElement('div');tip.id='rigTipCard';tip.hidden=true;document.body.append(tip)}return tip};
 function place(el){
   const r=el.getBoundingClientRect(),tw=236,th=tip.offsetHeight||170;
   let left=r.left-tw-12;
   if(left<10)left=Math.min(window.innerWidth-tw-10,r.right+12);
   let top=clamp(r.top-12,10,window.innerHeight-th-10);
   tip.style.left=left+'px';tip.style.top=top+'px';
 }
 document.addEventListener('pointerover',e=>{
   const modEl=e.target.closest('[data-mod]');
   const lightBtn=e.target.closest('button[data-do^="rigSel"]');
   if(!modEl&&!lightBtn)return;
   const card=ensure();
   if(lightBtn){
     const idx=+lightBtn.dataset.do.slice(6),L=rigState.lights[idx];
     if(!L)return;
     const modName=L.modifier||defaultModifier(L,idx),ms=modifierSpec(modName);
     card.innerHTML=modifierPreviewSvg(ms.shape,L.hex)+
       '<div class="row"><i class="chip" style="background:'+L.hex+'"></i><b>#'+(idx+1)+' '+L.role+' · '+ms.name+'</b><span class="end"></span><small class="mint">'+ms.soft+'</small></div>'+
       '<small>'+(L.angle>0?'+':'')+L.angle+'° · 仰角 '+L.height+'° · '+((L.ev>0?'+':'')+L.ev+' EV')+' · '+L.label+'</small>'+
       '<small>'+escHtml(L.note||ms.desc)+'</small>';
     card.hidden=false;place(lightBtn);return;
   }
   const ms=modifierSpec(modEl.dataset.mod);
   const curHex=rigState.lights[rigState.selected]?.hex||'#65EDFF';
   card.innerHTML=modifierPreviewSvg(ms.shape,curHex)+
     '<div class="row"><b>'+ms.name+'</b><span class="end"></span><small class="mint">'+ms.soft+'</small></div>'+
     '<small>'+ms.desc+'</small>';
   card.hidden=false;place(modEl);
 });
 document.addEventListener('pointerout',e=>{
   if(!tip||tip.hidden)return;
   if(!e.relatedTarget||!e.relatedTarget.closest?.('[data-mod],button[data-do^="rigSel"]'))tip.hidden=true;
 });
})();
const rigViews={
 '3d':{yaw:-26,pitch:22,name:'3D 影棚'},
 'face':{yaw:-10,pitch:6,name:'面部特写'},
 'top':{yaw:0,pitch:84,name:'顶视'},
 'front':{yaw:0,pitch:8,name:'正面'},
 'side':{yaw:-78,pitch:14,name:'侧视'}
};
const rigState={
 photoFrame:false,backdrop:null,comparison:null,floorProfile:null,floorSurface:null,floorEnabled:true,selected:0,targetCount:0,busy:false,source:'手动',fit:null,probe:'',ambient:null,summary:'',guide:'',
 view:{mode:'3d',yaw:-26,pitch:26},
 turnHead:false,detached:false,maximized:false,pip:'mini',sceneMode:'studio',
 prog:{on:false,pct:0,stage:'',t0:0,timer:null},
 lights:[
   {role:'主灯',layer:'主体',angle:tools.angle,height:tools.height,ev:0,hex:'#FFC186',label:'暖白 ~3800K',isRgb:false,modifier:'八角柔光箱',soft:'柔光',spread:27},
   {role:'辅灯',layer:'主体',angle:55,height:20,ev:-tools.ratio,hex:'#77DFCC',label:'冷青 RGB',isRgb:true,modifier:'RGB 灯管',soft:'柔光',spread:24}
 ]
};
function syncProgDom(){
 const wrap=$('rigProg'),bar=$('rigProgBar'),txt=$('rigProgText'),num=$('rigProgPct');
 if(!wrap)return;
 wrap.hidden=!rigState.prog.on;
 if(!rigState.prog.on)return;
 const sec=((Date.now()-rigState.prog.t0)/1000).toFixed(1)+'s';
 bar.style.width=clamp(rigState.prog.pct,2,100).toFixed(1)+'%';
 txt.textContent=rigState.prog.stage;
 num.textContent=round(rigState.prog.pct)+'% · '+sec;
}
function startRigProg(){
 clearInterval(rigState.prog.timer);
 rigState.prog={on:true,pct:8,stage:'正在加载 Depth Anything V2…',t0:Date.now(),timer:null};
 rigState.prog.timer=setInterval(()=>{
   const dt=(Date.now()-rigState.prog.t0)/1000;
   if(dt<1.5){rigState.prog.pct=15+dt*25;rigState.prog.stage='正在加载 Depth Anything V2 (WebGPU)…'}
   else{rigState.prog.pct=Math.min(93,52+41*(1-Math.exp(-(dt-1.5)/3.2)));rigState.prog.stage='正在计算全图 3D 法线与双层 RGB 球谐…'}
   syncProgDom();
 },180);
 syncProgDom();
}
function stopRigProg(){
 clearInterval(rigState.prog.timer);
 rigState.prog.timer=null;rigState.prog.on=false;rigState.prog.pct=0;
 syncProgDom();
}
const manualRig=structuredClone(rigState);
let rigPhoto,rigRegion;
function runDepthAuto(force=false){
 if(typeof depthLight==='undefined'||!depthLight?.available?.()||rigState.busy)return;
 const snapPhoto=photo,snapBox=lightingRect()?.slice()||null,snapKey=String(box);
 if(!force){
   const hit=depthLight.cached(snapPhoto,snapBox,rigState.targetCount);
   if(hit?.lights?.length&&(!portrait||portrait.ready())){reEstimateRig(rigState.targetCount);if(page===6)panel(false);return}
 }
 rigState.busy=true;startRigProg();if(page===6)panel(false);
 const faceTask=(portrait&&!portrait.ready())?portrait.start().catch(()=>null):Promise.resolve();
 // 先完成 MediaPipe 6 类语义分割与人脸定位，再把语义掩码喂给深度 3D 法线联合采样
 faceTask.then(()=>depthLight.analyze(snapPhoto,snapBox,rigState.targetCount,force)).then(sh=>{
   rigState.busy=false;stopRigProg();
   if(photo!==snapPhoto||String(box)!==snapKey){if(page===6)runDepthAuto(false);return}
   if(rigState.transferred)return;
   if(!reEstimateRig(rigState.targetCount)&&sh?.lights?.length)applyShRig(sh);
   if(page===6){panel(false);toast('已完成'+rigState.source+'（'+rigState.lights.length+' 盏灯）')}
 }).catch(err=>{
   rigState.busy=false;stopRigProg();console.error('DepthLight',err);
   if(photo!==snapPhoto||String(box)!==snapKey){if(page===6)runDepthAuto(false);return}
   if(page===6)panel(false);
 });
}
rigState.llmProg={on:false,pct:0,stage:'',t0:0,timer:null};
function syncLlmProgDom(){
 const wrap=$('llmProg'),bar=$('llmProgBar'),txt=$('llmProgText'),num=$('llmProgPct');
 if(!wrap)return;
 wrap.hidden=!rigState.llmProg.on;
 if(!rigState.llmProg.on)return;
 const sec=((Date.now()-rigState.llmProg.t0)/1000).toFixed(1)+'s';
 bar.style.width=clamp(rigState.llmProg.pct,3,100).toFixed(1)+'%';
 txt.textContent=rigState.llmProg.stage;
 num.textContent=round(rigState.llmProg.pct)+'% · '+sec;
}
function startLlmProg(){
 clearInterval(rigState.llmProg.timer);
 rigState.llmProg={on:true,pct:8,stage:'正在准备原图与历史矫正记忆…',t0:Date.now(),timer:null};
 rigState.llmProg.timer=setInterval(()=>{
   const dt=(Date.now()-rigState.llmProg.t0)/1000;
   if(dt<1.2){rigState.llmProg.pct=10+dt*10;rigState.llmProg.stage='正在准备原图与历史矫正记忆…'}
   else if(dt<8.5){rigState.llmProg.pct=22+(dt-1.2)/7.3*36;rigState.llmProg.stage='正在唤醒本地 7B 视觉模型（Vulkan 独显）…'}
   else{rigState.llmProg.pct=Math.min(95,58+37*(1-Math.exp(-(dt-8.5)/10)));rigState.llmProg.stage='7B 视觉模型正在看图理解你的口语并重排灯阵…'}
   syncLlmProgDom();
 },160);
 syncLlmProgDom();
}
function stopLlmProg(){
 clearInterval(rigState.llmProg.timer);
 rigState.llmProg.timer=null;rigState.llmProg.on=false;rigState.llmProg.pct=0;
 syncLlmProgDom();
}
function wallColors(study,profile){
 const auto=study&&!study.asLamp&&!profile?study.wall:null;
 return [0,1].map(i=>study?.paint?.[i]||auto?.[i]||null);
}
function backdropCard(study){
 const colors=wallColors(study,rigState.floorProfile);
 const names=list=>list.map(c=>(c.angle>0?'右':'左')+'侧 '+lightColorMeta(c.linRgb).label).join('、');
 let s='<div class="card" id="backdropStudy"><h3>背景颜色来源</h3>';
 if(study?.lights.length&&!rigState.targetCount)s+='<p>疑似背景灯 · '+names(study.lights)+'。</p>'+study.lights.map(l=>'<p>'+escHtml(l.note)+'</p>').join('');
 if(study?.ambient.length&&!rigState.targetCount){
   const both=study.wall[0]&&study.wall[1]&&colorAngleDeg(...study.wall)<10;
   s+='<p>'+(study.asLamp?'正试用背景灯备选':'优先按环境色处理')+' · '+
     (both?'两侧 '+lightColorMeta(study.ambient[0].linRgb).label:names(study.ambient))+
     '。没有足够的独立光斑证据，均匀洗墙光和墙面底色仍可能混淆。</p>';
   if(study.asLamp)s+='<p>按 Ctrl+Z 可撤回试灯。</p>';
   else if(rigState.lights.length+study.ambient.length<=10&&!rigState.busy)
     s+='<div class="grid">'+htmlBtn('试用背景灯备选（+'+study.ambient.length+' 盏）','rigBackdrop')+'</div>';
 }
 const fallback=rigState.floorProfile?Array(3).fill(enc(rigState.floorProfile.wall)):[168,178,194];
 return s+'<div class="grid">'+colors.map((color,i)=>'<label class="rig-color">'+(i?'右墙':'左墙')+'<input type="color" data-wall="'+i+'" value="'+hex(color?color.map(enc):fallback)+'"></label>').join('')+
   (study?.paint?htmlBtn('恢复估计','rigWallReset'):'')+'</div><p>墙面底色 · '+(study?.paint?'手动指定':colors.some(Boolean)?'按背景大面积颜色估计':'默认影棚')+'，随灯光明暗变化，不计灯数。</p></div>';
}
function setWallPaint(paint){
 const base=rigState.backdrop||{ambient:[],lights:[],wall:[null,null]};
 rigState.backdrop={...base,paint};
 deepReview.invalidateLighting();panel(false);
 if(rigState.detached)renderRigModal();
}
function tryBackdrop(){
 const study=rigState.backdrop;
 if(!study?.ambient.length||study.asLamp||rigState.busy||rigState.targetCount||rigState.lights.length+study.ambient.length>10)return;
 const added=study.ambient.map(c=>({...lightColorMeta(c.linRgb),role:'背景',layer:'背景',angle:c.angle,
   height:c.height,ev:-.5,modifier:'洗墙灯',spread:modifierSpec('洗墙灯').spread,
   note:'背景灯备选，供比较均匀洗墙光与环境底色。'}));
 deepReview.invalidateLighting();
 rigState.backdrop={...study,asLamp:true};
 rigState.selected=rigState.lights.length;
 rigState.lights.push(...added);
 rigState.source='背景灯备选';rigState.summary='';rigState.guide='';
 syncToolsFromRig();panel(false);
 if(rigState.detached)renderRigModal();
}
function reEstimateRig(count=rigState.targetCount){
 rigState.targetCount=count;
 const area=lightingRect();
 const depthHit=typeof depthLight!=='undefined'&&depthLight?.cached?.(photo,area,count);
 const faceSh=portrait?.shLight?.();
 const faceRd=portrait?.faceReading?.();
 const mask=lightingMask(area);
 const backdrop=studyBackdrop(photo,area,mask,depthLight?.grid(photo,area));
 const extras=detectSceneExtraLights(photo,area,mask,backdrop);
 // 双向融合策略：人脸 478 点仅在拟合优度可靠（R²≥38%，且有深度时不明显差于深度）时主导主灯，否则以深度 3D / 全图球谐为主并用人脸测光校准方向。
 let out=null;
 const faceFit=faceSh?.fit??0;
 const useFaceSh=faceSh?.coeffs&&faceFit>=.38&&(!depthHit||faceFit>=Math.max(.48,(depthHit.fit??0)-.12));
 if(useFaceSh){
   const bgFromDepth=(depthHit?.lights||[]).filter(l=>lightTarget(l)!=='主体');
   const mergedHints=[...extras,...bgFromDepth.map(l=>({role:l.role,angle:l.angle,height:l.height,linRgb:lampColor(l),energy:l.energy||.8}))];
   const dec=decomposeLights(faceSh.coeffs,mergedHints,count);
   if(depthHit?.soft&&dec.lights[0]){dec.lights[0].soft=depthHit.soft.tag;dec.lights[0].spread=depthHit.soft.spread}
   // 若人像三点测光给出明确主灯左右，交叉印证主灯方向（修复极端侧角或反向）
   if(faceRd?.direction&&dec.lights[0]){
     if(Math.abs(dec.lights[0].angle)<18)dec.lights[0].angle=faceRd.direction*35;
     else if(Math.sign(dec.lights[0].angle)!==faceRd.direction&&Math.abs(dec.lights[0].angle)>72)dec.lights[0].angle=faceRd.direction*45;
   }
   out={...faceSh,...dec,source:depthHit?'人脸 3D + 深度背景融合':'人脸 3D + 全图线索融合'};
 }else if(depthHit?.lights?.length){
   out={...depthHit,lights:depthHit.lights.map(l=>({...l}))};
   if(faceRd?.direction&&out.lights[0]){
     if(Math.sign(out.lights[0].angle)!==faceRd.direction||Math.abs(out.lights[0].angle)>82){
       out.lights[0].angle=faceRd.direction*clamp(Math.abs(out.lights[0].angle)||42,24,62);
       out.source='深度 3D + 人像测光融合';
     }
     if(out.lights[0].height<10)out.lights[0].height=26;
   }
 }else{
   const guess=estimateSceneLighting(photo,area,count,backdrop,mask);
   if(guess?.lights?.length){
     out={...guess,source:faceRd?.direction?'全图 + 人像测光融合':(box?'选区 RGB 球谐':'画面 RGB 球谐')};
     if(faceRd?.direction&&out.lights[0]){
       if(Math.sign(out.lights[0].angle)!==faceRd.direction||Math.abs(out.lights[0].angle)>82){
         out.lights[0].angle=faceRd.direction*clamp(Math.abs(out.lights[0].angle)||42,24,62);
       }
       if(out.lights[0].height<10||out.lights[0].height>65)out.lights[0].height=26;
     }
   }
 }
 if(!out?.lights?.length)return false;
 if(!count&&rigState.sceneMode==='studio'){
   const comparison=floorLight.compare(photo,area,extras,mask,out.lights);
   if(comparison)out={...out,comparison};
   if(comparison?.prefer){
     const grid=depthLight?.grid(photo,area);
     const frame=grid?reviewFit.resize(photo.image,area,384):null;
     const floorSurface=grid?reviewSurface.estimate(grid,mask,reviewFit.resize(frame,null,224),
       area||[0,0,photo.w,photo.h],true,reviewFit.resize(frame,null,96)):null;
     out={...out,lights:comparison.bounce,source:'单灯＋地板反射',fit:null,probe:'',coeffs:null,
       floorProfile:comparison.profile,floorSurface};
   }
 }
 if(!count&&backdrop&&!out.comparison?.prefer)out.backdrop=backdrop;
 if(rigState.sceneMode==='studio'&&!out.comparison?.prefer&&faceRd?.bearing){
   portraitBearing.apply(out,faceRd.bearing);
 }
 if(!count&&rigState.sceneMode==='studio'&&!out.comparison?.prefer&&faceRd&&!backdrop?.lights.length){
   const cue=portraitRear.detect(photo,portrait.segMasks(),portrait.report(),out.lights[0],out.lights);
   portraitRear.apply(out,cue);
 }
 rigState.autoLights=out.lights.map(l=>({...l}));
 if(typeof rigMemory!=='undefined')out=rigMemory.calibrate(photo,area,out);
 applyShRig(out);
 return true;
}
function resetRigForStudy(){
 const regionKey=String(box);
 if(rigPhoto===photo&&rigRegion!==regionKey){rigState.transferred=false;migration.invalidate()}
 if(rigPhoto===photo&&rigRegion===regionKey)return;
 rigPhoto=photo;rigRegion=regionKey;
 if(!(study.high-study.low>12&&reEstimateRig(rigState.targetCount))){
   Object.assign(rigState,structuredClone(manualRig),{transferred:false,targetCount:rigState.targetCount,source:'示意灯位 · 线索不足'});
   syncToolsFromRig();
 }
 if(typeof depthLight!=='undefined'&&depthLight?.available?.()&&study.high-study.low>12)runDepthAuto(false);
}
function syncToolsFromRig(){
 const key=rigState.lights[0];
 if(key){tools.angle=key.angle;tools.height=key.height}
 const fill=rigState.lights[1];
 if(!fill)tools.ratio=2;
 if(fill)tools.ratio=+clamp(Math.abs(fill.ev),0,5).toFixed(2);
}
function syncRigFromTools(){
 if(!rigState.lights.length)rigState.lights.push({role:'主灯',angle:tools.angle,height:tools.height,ev:0,hex:'#FFC186',label:'暖白 ~3800K',isRgb:false});
 rigState.lights[0].angle=tools.angle;rigState.lights[0].height=tools.height;
 if(rigState.lights[1]&&Math.abs(rigState.lights[1].ev)!==tools.ratio&&!rigState.transferred&&!deepReview.applied(true))rigState.lights[1].ev=-tools.ratio;
}
function applyShRig(sh){
 if(!sh?.lights?.length)return;
 rigState.lights=sh.lights.slice(0,10).map((L,i)=>{
   const mod=L.modifier||defaultModifier(L,i),ms=modifierSpec(mod);
   return {
     role:L.role,layer:lightTarget(L)==='背景'?'背景':'主体',...lightGeometry(L),
     angle:L.angle,height:L.height,ev:L.ev||0,hex:L.hex,label:L.label,isRgb:L.isRgb,
     soft:L.soft||ms.soft,spread:L.spread||ms.spread,modifier:mod,note:L.note||''
   };
 });
 if(!sh.floorProfile)rigState.photoFrame=false;
 rigState.backdrop=sh.backdrop||null;
 rigState.floorProfile=sh.floorProfile||null;rigState.floorSurface=sh.floorSurface||null;
 rigState.comparison=sh.comparison||null;rigState.floorEnabled=sh.floorEnabled!==false;
 rigState.transferred=!!sh.transferred;
 rigState.selected=0;rigState.source=sh.source||'RGB 球谐';rigState.fit=sh.fit??null;
 rigState.summary=sh.summary||'';rigState.guide=sh.guide||'';
 rigState.probe=sh.probe||(sh.coeffs?renderLightProbeDataUrl(sh.coeffs,72):'');
 rigState.ambient=sh.ambient||null;
 syncToolsFromRig();
 if(rigState.detached)renderRigModal();
}
function hexToLightMeta(h){
 const m=/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(h);
 if(!m)return {hex:'#FFC186',label:'自定义',isRgb:false};
 const rgb=[1,2,3].map(i=>lin[parseInt(m[i],16)]);
 return lightColorMeta(rgb);
}
function focusControls(l,i,popup=false){
 const items=[['灯距','dist',.85,3.2,lightDistance(l,i)],['照射高度','aimY',.1,2.7,lightAim(l)]];
 return items.map(([title,k,min,max,value])=>{
   const id=(popup?'rfV':'v')+k,attr=popup?'data-rf':'data-key',cls=popup?'rf-slider':'range';
   return '<label class="'+cls+'"><div class="row"><span>'+title+'</span><b id="'+id+'">'+value.toFixed(2)+' m</b></div>'+
     '<input type="range" '+attr+'="'+k+'" data-unit=" m" min="'+min+'" max="'+max+'" step="0.01" value="'+value+'" style="--v:'+100*(value-min)/(max-min)+'%"></label>';
 }).join('');
}
function syncFocusControls(l,i){
 for(const k of ['dist','aimY']){
   const value=k==='dist'?lightDistance(l,i):lightAim(l);
   for(const el of document.querySelectorAll('[data-key="'+k+'"],[data-rf="'+k+'"]')){
     el.value=value;el.style.setProperty('--v',100*(value-el.min)/(el.max-el.min)+'%');
     const text=$((el.dataset.rf?'rfV':'v')+k);
     if(text)text.textContent=value.toFixed(2)+' m';
   }
 }
}
function rigHud(l,i){
 const name='#'+(i+1)+' '+l.role+' · '+(l.modifier||defaultModifier(l,i));
 const stand='灯架 '+l.angle+'° / 仰 '+l.height+'°';
 return name+' · '+stand+(rigState.turnHead?'':' · '+(l.ev||0)+' EV · '+l.label);
}
// Temporary studio solo checks must not alter the saved rig or review.
const mutedPreview=new WeakSet();
function headToolbar(l,popup=false){
 const turning=rigState.turnHead;
 let html='<div class="head-toolbar">'+(rigState.floorProfile&&rigState.sceneMode==='studio'?htmlBtn(rigState.photoFrame?'返回影棚':'复核机位','rigFrame',rigState.photoFrame):'')+htmlBtn(mutedPreview.has(l)?'开当前灯':'关当前灯','rigMute',mutedPreview.has(l))+(rigState.sceneMode==='studio'?htmlBtn(rigState.floorEnabled===false?'地板反射 · 关':'地板反射 · 开','rigFloor',rigState.floorEnabled!==false):'')+'<div class="seg">'+htmlBtn('移动灯架','rigMoveMode',!turning)+htmlBtn('旋转灯头','rigTurnMode',turning)+'</div>';
 if(turning){
   html+=htmlBtn('转 90°','rigQuarter')+htmlBtn('回正','rigTurnReset');
   html+='<div class="head-sliders">'+headAxes.map(([key,label,max])=>{
     const angle=headAngle(l,key);
     return '<label><span>'+label+'</span><input type="range" '+(popup?'data-rf':'data-key')+'="'+key+'" data-unit="°" min="-'+max+'" max="'+max+'" step="1" value="'+angle+'" style="--v:'+(50+50*angle/max)+'%"><b id="'+(popup?'rfV':'v')+key+'">'+angle+'°</b></label>';
   }).join('')+'</div>';
 }
 return html+'</div>';
}
function syncHeadControls(l){
 for(const [key,,max] of headAxes){
   const angle=headAngle(l,key);
   for(const input of document.querySelectorAll('[data-key="'+key+'"],[data-rf="'+key+'"]')){
     input.value=angle;input.style.setProperty('--v',(50+50*angle/max)+'%');
     input.nextElementSibling.textContent=angle+'°';
   }
 }
}
function headAction(k){
 if(k==='rigFrame'){
   rigState.photoFrame=!rigState.photoFrame;
   if(rigState.detached)renderRigModal();
   panel(false);rig();return true;
 }
 if(k==='rigMute'){
   const l=rigState.lights[rigState.selected];
   if(mutedPreview.has(l))mutedPreview.delete(l);else mutedPreview.add(l);
   if(rigState.detached)renderRigModal();
   panel(false);rig();return true;
 }
 if(k==='rigFloor'){
   rigState.floorEnabled=rigState.floorEnabled===false;
   if(rigState.detached)renderRigModal();
   panel(false);rig();return true;
 }
 if(k==='rigMoveMode'||k==='rigTurnMode'){
   rigState.turnHead=k==='rigTurnMode';
   if(rigState.detached)renderRigModal();else panel(false);
 }else if(k==='rigQuarter'||k==='rigTurnReset'){
   const l=rigState.lights[rigState.selected];
   if(k==='rigQuarter')setHeadAngle(l,'headRoll',wrapHeadAngle(headAngle(l,'headRoll')+90));
   else for(const [key] of headAxes)setHeadAngle(l,key,0);
   syncHeadControls(l);rig();
 }else return false;
 return true;
}
function rigTip(){
 return rigState.turnHead?'拖圆心调方向 · 拖外环转灯头 · 灯架锁定':'拖红环移动 · 拖绿箭头升降 · 拖空白旋转';
}
function rigPanel(){
 syncRigFromTools();
 const sel=clamp(rigState.selected,0,rigState.lights.length-1);rigState.selected=sel;
 const cur=rigState.lights[sel];
 const use3d=typeof studio3d!=='undefined'&&studio3d?.available?.();
 const curMod=cur.modifier||defaultModifier(cur,sel);
 let s=rigState.detached
   ?'<div class="card deep"><div class="row"><h3>3D 影棚已独立弹出</h3>'+htmlBtn('放回面板 ↙','rigDock')+'</div><p>当前可在独立 3D 影棚窗口中旋转查看真实光影与鼻影，随时可点此放回。</p></div>'
   :'<div class="card deep"><div class="row"><h3>'+(use3d?'真 3D 物理影棚':'3D 影棚舞台')+'</h3>'+htmlBtn('独立弹出 ↗','rigPop')+'</div>'+
     (use3d?'<div class="rig3d-box"><div id="rig3dHost" class="rig3d-host"></div><div id="rig3dHud" class="rig3d-hud">'+rigHud(cur,sel)+'</div><div class="rig3d-tip">'+rigTip()+'</div></div>'+headToolbar(cur):'<svg id="rig" viewBox="0 0 360 280"></svg>')+
     '<div class="seg">'+Object.entries(rigViews).map(([k,v])=>htmlBtn(v.name,'rigView'+k,rigState.view.mode===k)).join('')+'</div></div>';
 const area=lightingRect();
 if(!box&&area)s='<p class="rig-note">布光已忽略排版白边 · '+(area[2]-area[0])+' × '+(area[3]-area[1])+' px。可用「裁切」调整范围。</p>'+s;
 s+=lightReading(study);
 if(rigState.sceneMode==='studio')s+=backdropCard(rigState.backdrop);
 if(rigState.comparison&&rigState.sceneMode==='studio')s+='<div class="card">'+floorLight.summary(rigState.comparison)+'</div>';
 s+='<div class="card"><div class="row"><h3>灯阵数量</h3><small>'+(rigState.busy?'深度模型分析中…':rigState.lights.length+' 盏 · 最多 10 盏')+'</small></div>'+
   '<div class="grid">'+
   htmlBtn('自动','rigCount0',rigState.targetCount===0)+
   htmlBtn('−','rigMinus')+
   '<b style="align-self:center;padding:0 6px">'+(rigState.targetCount?rigState.targetCount+' 盏':'自动('+rigState.lights.length+')')+'</b>'+
   htmlBtn('+','rigPlus')+
   (rigState.lights.length<10?htmlBtn('+ 手动加灯','rigAdd'):'')+
   (rigState.lights.length>1&&sel>0?htmlBtn('删当前灯','rigDel'):'')+'</div>'+
   '<div class="grid">'+
   htmlBtn(rigState.busy?'单图反推中…':(refs.length?'单图重算灯位 (仅 A)':'重算灯位 (深度+人脸)'),'fullFuse',rigState.busy)+
   (refs.length?htmlBtn('多图整合灯位 (A+B · '+(refs.length+1)+'张)','fuseAB'):'')+
   '</div>'+
   '<div id="rigProg" class="rig-prog"'+(rigState.prog.on?'':' hidden')+'><div class="row"><small id="rigProgText">'+rigState.prog.stage+'</small><b id="rigProgPct">'+round(rigState.prog.pct)+'%</b></div><div class="rig-bar"><div id="rigProgBar" style="width:'+clamp(rigState.prog.pct,2,100)+'%"></div></div></div></div>';
 s+='<div class="card"><div class="row"><h3>建议灯位</h3><small>'+rigState.source+(rigState.fit!=null?' · R² '+round(rigState.fit*100)+'%':'')+'</small></div>'+
   (rigState.fit!=null&&rigState.fit<.3?'<p class="rig-note">光照拟合较弱，灯数、方向和灯色均为推测。可使用深度推理复核。</p>':'')+
   '<div class="sh-probe-row">'+(rigState.probe?'<img class="sh-probe" src="'+rigState.probe+'" alt="球谐光照球">':'')+
   '<div class="stack fill">'+rigState.lights.map((L,i)=>htmlBtn('<i class="chip" style="background:'+L.hex+'"></i><span class="hl-u">#'+(i+1)+' '+L.role+'</span><small class="hl-u" data-mod="'+(L.modifier||defaultModifier(L,i))+'">'+(L.modifier||defaultModifier(L,i))+'</small><span class="end"></span><b>'+(L.angle>0?'+':'')+L.angle+'° · '+((L.ev>0?'+':'')+L.ev+' EV')+'</b>','rigSel'+i,i===sel)).join('')+'</div></div>'+
   (cur.note?'<p class="rig-note"><b>#'+(sel+1)+' '+cur.role+(cur.modifier?' · <u class="hl-mod">'+escHtml(cur.modifier)+'</u>':'')+'：</b>'+hlLighting(cur.note)+'</p>':'')+'</div>';
 if(typeof groupSetsCard==='function')s+=groupSetsCard();
 if(typeof rigMemory!=='undefined'){
   const mCfg=rigMemory.getConfig(),mList=rigMemory.list(),mHits=rigMemory.findSimilar(photo,lightingRect(),2),mBuilt=rigMemory.getBuiltin();
   const chatLog=rigState.llmChat||[];
   s+='<div class="card"><div class="row"><h3>说话调灯 · 多轮对话与矫正库</h3><small>'+(mBuilt.available?'本地 7B 已就绪':'已记 '+mList.length+' 条')+(mHits.length?' · 命中 '+round(mHits[0].sim*100)+'%':'')+'</small></div>'+
     (chatLog.length?'<div id="rigChatLog" class="rig-chat-log">'+chatLog.map(m=>'<div class="rig-msg '+(m.role==='user'?'user':'ai')+'"><b>'+(m.role==='user'?'我':'本地 7B 灯光指导')+'</b>'+escHtml(m.text)+'</div>').join('')+'</div>':'')+
     '<textarea id="rigCmdInput" class="rig-cmd-box" rows="4" placeholder="支持多轮连续说话调灯（如先说整体布局，下句再说“再往右偏一点、把主灯压暗”）：&#10;例如：明显后面是大片亮背景光打剪影，下面地面有反光打亮下摆，把右侧假辅灯删掉重摆">'+(escHtml(rigState.lastCmd||''))+'</textarea>'+
     '<div class="grid">'+
     htmlBtn(rigState.llmBusy?'7B 正在看图调灯…':'发送指令调灯','llmAutoRig',rigState.llmBusy)+
     (chatLog.length?htmlBtn('清空对话','llmClearChat'):'')+
     htmlBtn('★ 记住本次矫正','memSave')+
     htmlBtn(mCfg.enabled?'自动纠偏：开':'自动纠偏：关','memToggle',mCfg.enabled)+'</div>'+
     '<div id="llmProg" class="rig-prog"'+(rigState.llmProg?.on?'':' hidden')+'><div class="row"><small id="llmProgText">'+(rigState.llmProg?.stage||'')+'</small><b id="llmProgPct">'+round(rigState.llmProg?.pct||0)+'%</b></div><div class="rig-bar"><div id="llmProgBar" style="width:'+clamp(rigState.llmProg?.pct||0,3,100)+'%"></div></div></div>'+
     '<div class="grid">'+
     (mList.length?htmlBtn('导出训练集 · JSONL','memExport'):'')+
     htmlBtn('导入矫正库','memImport')+
     (mList.length?htmlBtn('清空记忆','memClear'):'')+'</div>'+
     (mList.length?'<details><summary>已记住的矫正样本（'+mList.length+' 条）</summary><div class="stack" style="margin-top:6px">'+
       mList.slice(-8).reverse().map(e=>'<div class="row"><small style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+(e.note||e.photo)+'（'+e.lights.length+'盏）</small>'+htmlBtn('套用','memUse'+e.id)+htmlBtn('删','memDel'+e.id)+'</div>').join('')+
       '</div></details>':'<p>手动把 3D 影棚灯位调准后点「记住本次矫正」，下次遇到相似布光会自动按你的习惯纠偏，并可随时导出 JSONL 训练集做 LoRA / ONNX 训练。</p>')+
     '<details><summary>本地视觉大模型接口设置（Ollama / LM Studio）</summary><div class="stack" style="margin-top:6px">'+
     '<label style="font-size:11px;color:#9eb5d6">接口地址<input id="llmUrl" value="'+escHtml(mCfg.endpoint)+'" style="width:100%;margin-top:3px;padding:5px 7px;border-radius:6px;border:1px solid #2b3f63;background:#0a1222;color:#eef4ff"></label>'+
     '<label style="font-size:11px;color:#9eb5d6">视觉模型名<input id="llmModel" value="'+escHtml(mCfg.model)+'" style="width:100%;margin-top:3px;padding:5px 7px;border-radius:6px;border:1px solid #2b3f63;background:#0a1222;color:#eef4ff"></label>'+
     htmlBtn('保存模型配置','llmSaveCfg')+'</div></details></div>';
 }
 s+='<details open><summary>手动调光 · 编辑 #'+(sel+1)+' '+cur.role+'（方位 / 仰角 / 亮度 / 光色 / 附件）</summary><div class="card"><div class="row"><h3>编辑 · #'+(sel+1)+' '+cur.role+'</h3><label class="rig-color"><input type="color" id="rigColor" value="'+cur.hex+'"><b>'+cur.hex+'</b></label></div>'+
   (sel>0?'<div class="grid">'+rigRoles.slice(1).map(r=>htmlBtn(r,'rigRole'+r,cur.role===r)).join('')+'</div>':'')+
   '<div class="row"><small>控光 / 柔光附件</small><b class="mint">'+(cur.modifier||defaultModifier(cur,sel))+'</b></div>'+
   '<div class="grid rig-mods">'+rigModifiers.map(m=>'<button type="button" data-do="rigMod'+m.name+'" data-mod="'+m.name+'" class="hl-u '+((cur.modifier||defaultModifier(cur,sel))===m.name?'sel':'')+'">'+m.name+'</button>').join('')+'</div>'+
   '<div class="rig-swatches">'+rigPresets.map(([n,c])=>'<button type="button" data-do="rigColor'+c+'" title="'+n+'" style="background:'+c+'" class="'+(cur.hex.toUpperCase()===c.toUpperCase()?'sel':'')+'"></button>').join('')+'</div>'+
   range(cur.role+'方位','angle',-180,180,1,'°')+
   range(cur.role+'仰角','height',0,75,1,'°')+
   range(cur.role+'亮度','ev',-5,2,.01,' EV')+(use3d?focusControls(cur,sel):'')+'</div>';
 s+='<p id="lightHint"></p></details>'+htmlBtn('导出布光图 · SVG','rigSave');
 return s;
}
let rigHitList=[];
function rigProject(wx,wy,wz,W=360,H=280){
 const yaw=rigState.view.yaw*Math.PI/180,pitch=rigState.view.pitch*Math.PI/180;
 const cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
 const y0=wy-.38;
 const rx=wx*cy+wz*sy, rz=-wx*sy+wz*cy;
 const ry=y0*cp-rz*sp, rz2=y0*sp+rz*cp;
 const dist=3.45,sc=(Math.min(W,H)*.88)/Math.max(.85,dist-rz2);
 return {x:W*.5+rx*sc,y:H*.54-ry*sc,z:rz2,s:sc};
}
function rigLightPos3D(L,i){
 const isBack=L.layer==='背景'||L.role==='轮廓'||L.role==='背光'||L.role==='背景';
 const r=isBack?1.22:(i===0?1.04:.94);
 const a=L.angle*Math.PI/180,e=L.height*Math.PI/180;
 const horiz=r*Math.cos(e);
 return {wx:horiz*Math.sin(a),wy:clamp(.26+r*Math.sin(e),.16,1.38),wz:horiz*Math.cos(a),r,isBack};
}
// 根据不同柔光/控光附件绘制真实 3D 灯具造型
function rigFixtureShape(shape,hex,hw,hh,active){
 const ring=active?' stroke="#ffffffdd" stroke-width="1.6"':' stroke="#0b101c" stroke-width="1.15"';
 const f=v=>v.toFixed(1);
 if(shape==='octa'){
   const rx=hw*1.15,ry=hh*1.45,pts=[];
   for(let k=0;k<8;k++){const a=(k*45+22.5)*Math.PI/180;pts.push(f(rx*Math.cos(a))+','+f(ry*Math.sin(a)))}
   return '<polygon points="'+pts.join(' ')+'" fill="#1c2434"'+ring+'/>'+
     '<polygon points="'+pts.map(p=>p.split(',').map(v=>f(+v*.76)).join(',')).join(' ')+'" fill="'+hex+'" fill-opacity=".95"/>';
 }
 if(shape==='para'){
   const rx=hw*1.08,ry=hh*1.32;
   return '<ellipse cx="0" cy="0" rx="'+f(rx)+'" ry="'+f(ry)+'" fill="#1b2333"'+ring+'/>'+
     '<ellipse cx="0" cy="0" rx="'+f(rx*.76)+'" ry="'+f(ry*.76)+'" fill="'+hex+'" fill-opacity=".94"/>'+
     '<circle cx="0" cy="0" r="'+f(Math.min(rx,ry)*.26)+'" fill="#ffffffcc"/>';
 }
 if(shape==='strip'){
   const sw=hw*.55,sh=hh*1.9;
   return '<rect x="'+f(-sw)+'" y="'+f(-sh)+'" width="'+f(sw*2)+'" height="'+f(sh*2)+'" rx="3" fill="#1b2333"'+ring+'/>'+
     '<rect x="'+f(-sw*.7)+'" y="'+f(-sh*.82)+'" width="'+f(sw*1.4)+'" height="'+f(sh*1.64)+'" rx="2" fill="'+hex+'"/>';
 }
 if(shape==='dish'){
   const r=Math.max(hw,hh)*.95;
   return '<circle cx="0" cy="0" r="'+f(r)+'" fill="#3b485e"'+ring+'/>'+
     '<circle cx="0" cy="0" r="'+f(r*.72)+'" fill="'+hex+'" fill-opacity=".9"/>'+
     '<circle cx="0" cy="0" r="'+f(r*.28)+'" fill="#232c3d" stroke="#ffffffaa" stroke-width=".9"/>';
 }
 if(shape==='snoot'){
   return '<path d="M'+f(-hw*.55)+' '+f(-hh*.7)+'L'+f(hw*.55)+' '+f(-hh*.7)+'L'+f(hw*.32)+' '+f(hh*.95)+'L'+f(-hw*.32)+' '+f(hh*.95)+'Z" fill="#232b3b"'+ring+'/>'+
     '<ellipse cx="0" cy="'+f(hh*.92)+'" rx="'+f(hw*.34)+'" ry="'+f(hh*.26)+'" fill="'+hex+'"/>';
 }
 if(shape==='tube'){
   const tw=hw*.24,th=hh*2.2;
   return '<rect x="'+f(-tw)+'" y="'+f(-th)+'" width="'+f(tw*2)+'" height="'+f(th*2)+'" rx="3" fill="'+hex+'"'+ring+'/>'+
     '<rect x="'+f(-tw*1.15)+'" y="'+f(-th)+'" width="'+f(tw*2.3)+'" height="3.2" fill="#2b364a"/>'+
     '<rect x="'+f(-tw*1.15)+'" y="'+f(th-3.2)+'" width="'+f(tw*2.3)+'" height="3.2" fill="#2b364a"/>';
 }
 if(shape==='wash'){
   const ww=hw*1.35,wh=hh*.62;
   return '<rect x="'+f(-ww)+'" y="'+f(-wh)+'" width="'+f(ww*2)+'" height="'+f(wh*2)+'" rx="3" fill="#1e2738"'+ring+'/>'+
     '<rect x="'+f(-ww*.84)+'" y="'+f(-wh*.55)+'" width="'+f(ww*1.68)+'" height="'+f(wh*1.1)+'" rx="2" fill="'+hex+'"/>';
 }
 // bounce 反光板
 return '<ellipse cx="0" cy="0" rx="'+f(hw*1.15)+'" ry="'+f(hh*1.55)+'" fill="#dce7f7" fill-opacity=".82" stroke="'+hex+'" stroke-width="'+(active?2.4:1.6)+'"/>';
}
function renderRigTo(svgEl,W=360,H=280){
 if(!svgEl)return;
 const sel=clamp(rigState.selected,0,rigState.lights.length-1),cur=rigState.lights[sel];
 const curMod=cur.modifier||defaultModifier(cur,sel);
 const P=(x,y,z)=>rigProject(x,y,z,W,H),f=v=>v.toFixed(1);
 const ringPath=(rad,y=0,seg=52)=>{
   let d='';
   for(let i=0;i<=seg;i++){
     const t=i/seg*Math.PI*2,p=P(rad*Math.sin(t),y,rad*Math.cos(t));
     d+=(i?'L':'M')+f(p.x)+' '+f(p.y);
   }
   return d+'Z';
 };
 // 1. 影棚地台、地板砖网格、1m/2m 距离刻度
 const c1=P(-1.35,0,-1.35),c2=P(1.35,0,-1.35),c3=P(1.35,0,1.35),c4=P(-1.35,0,1.35);
 let floor='<path d="M'+f(c1.x)+' '+f(c1.y)+'L'+f(c2.x)+' '+f(c2.y)+'L'+f(c3.x)+' '+f(c3.y)+'L'+f(c4.x)+' '+f(c4.y)+'Z" fill="#0d1525" stroke="#2c3e5e" stroke-width="1"/>';
 for(let g=-1.2;g<=1.21;g+=.3){
   const a=P(g,0,-1.32),b=P(g,0,1.32),c=P(-1.32,0,g),d=P(1.32,0,g);
   const major=Math.abs(g)<.05;
   floor+='<path d="M'+f(a.x)+' '+f(a.y)+'L'+f(b.x)+' '+f(b.y)+'M'+f(c.x)+' '+f(c.y)+'L'+f(d.x)+' '+f(d.y)+'" stroke="'+(major?'#324a6e':'#1d2b44')+'" stroke-width="'+(major?1:.75)+'"/>';
 }
 floor+=[.55,.95,1.30].map(r=>'<path d="'+ringPath(r,0)+'" fill="none" stroke="#344c70" stroke-dasharray="3 4" stroke-width=".9"/>').join('');
 const m1=P(.95,0,0),m2=P(1.30,0,0);
 floor+='<text x="'+f(m1.x)+'" y="'+f(m1.y+10)+'" font-size="8.5" fill="#6882a8" text-anchor="middle">1.5m</text>'+
   '<text x="'+f(m2.x)+'" y="'+f(m2.y+10)+'" font-size="8.5" fill="#6882a8" text-anchor="middle">2.2m</text>';

 // 2. 后方 3D 弧形无影背景墙 + 顶部桁架横杆 + 高斯模糊洗墙光斑
 let wall='';
 {
   const topPts=[],botPts=[];
   for(let deg=112;deg<=248;deg+=8){
     const t=deg*Math.PI/180;
     topPts.push(P(1.38*Math.sin(t),1.42,1.38*Math.cos(t)));
     botPts.push(P(1.38*Math.sin(t),0,1.38*Math.cos(t)));
   }
   const poly=topPts.map((p,i)=>(i?'L':'M')+f(p.x)+' '+f(p.y)).join('')+
     botPts.slice().reverse().map(p=>'L'+f(p.x)+' '+f(p.y)).join('')+'Z';
   const barLine=topPts.map((p,i)=>(i?'L':'M')+f(p.x)+' '+f(p.y)).join('');
   wall+='<path d="'+poly+'" fill="url(#cycGrad)" stroke="#344a6d" stroke-width="1"/>'+
     '<path d="'+barLine+'" fill="none" stroke="#536e96" stroke-width="2.2"/>';
   // 仅背景灯在幕布上绘制洗墙光晕
   let wallGlows='';
   rigState.lights.forEach(L=>{
     if(lightTarget(L)!=='背景')return;
     const t=L.angle*Math.PI/180,wy=clamp(.32+Math.sin(L.height*Math.PI/180)*.9,.22,1.22);
     const wp=P(1.35*Math.sin(t),wy,1.35*Math.cos(t));
     const rad=clamp(wp.s*.42,20,56);
     wallGlows+='<circle cx="'+f(wp.x)+'" cy="'+f(wp.y)+'" r="'+f(rad)+'" fill="'+L.hex+'" fill-opacity=".36"/>';
   });
   if(wallGlows)wall+='<g filter="url(#rigGlow)">'+wallGlows+'</g>';
 }

 // 3. 收集所有按 3D 深度排序绘制的舞台物体
 const items=[];
 let beamDefs='';
 const headCenter=P(0,.82,0),footCenter=P(0,0,0),headR=clamp(headCenter.s*.165,11,24);

 // 3A. 根据主灯方向在地面投射的斜向真实人影 + 立体 3D 模特
 {
   const keyA=rigState.lights[0].angle*Math.PI/180,keyE=Math.max(15,rigState.lights[0].height)*Math.PI/180;
   const shLen=clamp(.78/Math.tan(keyE),.35,1.15);
   const shTip=P(-shLen*Math.sin(keyA),0,-shLen*Math.cos(keyA));
   const shSideL=P(-.18*Math.cos(keyA),0,.18*Math.sin(keyA)),shSideR=P(.18*Math.cos(keyA),0,-.18*Math.sin(keyA));
   const neckT=P(0,.66,0),shL=P(-.24,.54,0),shR=P(.24,.54,0),waistL=P(-.16,.24,0),waistR=P(.16,.24,0),footL=P(-.11,0,0),footR=P(.11,0,0);
   const nose=P(0,.80,.20);
   let glows='';
   rigState.lights.forEach((L,i)=>{
     const a=L.angle*Math.PI/180,e=L.height*Math.PI/180;
     const gp=P(.17*Math.sin(a)*Math.cos(e),.82+.17*Math.sin(e),.17*Math.cos(a)*Math.cos(e));
     const gx=headCenter.x+(gp.x-headCenter.x)*.82,gy=headCenter.y+(gp.y-headCenter.y)*.82;
     glows+='<circle cx="'+f(gx)+'" cy="'+f(gy)+'" r="'+f(headR*.82)+'" fill="'+L.hex+'" fill-opacity="'+(i===0?.62:.38)+'"/>';
   });
   const bodySvg=
     '<path d="M'+f(shSideL.x)+' '+f(shSideL.y)+'L'+f(shTip.x)+' '+f(shTip.y)+'L'+f(shSideR.x)+' '+f(shSideR.y)+'Z" fill="#050810" fill-opacity=".55" filter="url(#rigSoft)"/>'+
     '<ellipse cx="'+f(footCenter.x)+'" cy="'+f(footCenter.y)+'" rx="'+f(headR*1.05)+'" ry="'+f(headR*.42)+'" fill="#050810" fill-opacity=".6"/>'+
     // 腿与躯干
     '<path d="M'+f(waistL.x)+' '+f(waistL.y)+'L'+f(footL.x)+' '+f(footL.y)+'M'+f(waistR.x)+' '+f(waistR.y)+'L'+f(footR.x)+' '+f(footR.y)+'" stroke="#556680" stroke-width="'+f(clamp(headR*.36,3.5,7))+'" stroke-linecap="round"/>'+
     '<path d="M'+f(shL.x)+' '+f(shL.y)+'Q'+f(neckT.x)+' '+f(neckT.y-3)+' '+f(shR.x)+' '+f(shR.y)+'L'+f(waistR.x)+' '+f(waistR.y)+'L'+f(waistL.x)+' '+f(waistL.y)+'Z" fill="url(#torsoGrad)" stroke="#7c92b3" stroke-width="1"/>'+
     '<circle cx="'+f(headCenter.x)+'" cy="'+f(headCenter.y)+'" r="'+f(headR)+'" fill="#556275"/>'+
     '<g clip-path="url(#subjClip3d)" filter="url(#rigSoft)">'+glows+'</g>'+
     '<circle cx="'+f(headCenter.x)+'" cy="'+f(headCenter.y)+'" r="'+f(headR)+'" fill="none" stroke="#ffffff55" stroke-width="1"/>'+
     '<circle cx="'+f(nose.x)+'" cy="'+f(nose.y)+'" r="2.6" fill="#eef7ff"/>';
   items.push({z:headCenter.z,svg:bodySvg});
 }

 // 3B. 前方 3D 专业相机 + 三脚架 + 镜头取景视锥
 {
   const camTop=P(0,.48,1.30),camFoot=P(0,0,1.30),lens=P(0,.48,1.12);
   const leg1=P(-.16,0,1.40),leg2=P(.16,0,1.40),leg3=P(0,0,1.14);
   const fovL=P(-.55,.65,.1),fovR=P(.55,.65,.1);
   const camSvg=
     '<path d="M'+f(lens.x)+' '+f(lens.y)+'L'+f(fovL.x)+' '+f(fovL.y)+'M'+f(lens.x)+' '+f(lens.y)+'L'+f(fovR.x)+' '+f(fovR.y)+'" stroke="#72b6ff" stroke-opacity=".24" stroke-dasharray="4 4"/>'+
     '<path d="M'+f(camTop.x)+' '+f(camTop.y)+'L'+f(leg1.x)+' '+f(leg1.y)+'M'+f(camTop.x)+' '+f(camTop.y)+'L'+f(leg2.x)+' '+f(leg2.y)+'M'+f(camTop.x)+' '+f(camTop.y)+'L'+f(leg3.x)+' '+f(leg3.y)+'" stroke="#5e7496" stroke-width="1.2"/>'+
     '<path d="M'+f(camTop.x)+' '+f(camTop.y)+'L'+f(lens.x)+' '+f(lens.y)+'" stroke="#a3ceff" stroke-width="4.2" stroke-linecap="round"/>'+
     '<rect x="'+f(camTop.x-10)+'" y="'+f(camTop.y-6.5)+'" width="20" height="13" rx="3" fill="#22344f" stroke="#8fb8eb" stroke-width="1.2"/>'+
     '<text x="'+f(camFoot.x)+'" y="'+f(camFoot.y+14)+'" text-anchor="middle" font-size="10" fill="#a8bedd">相机 0°</text>';
   items.push({z:camTop.z,svg:camSvg});
 }

 // 3C. 1-10 盏 3D 灯光（三脚架 + 立杆 + 渐隐体积光束 + 按附件真实造型的 3D 灯具）
 rigHitList=[];
 rigState.lights.forEach((L,i)=>{
   const pos=rigLightPos3D(L,i);
   const modName=L.modifier||defaultModifier(L,i),ms=modifierSpec(modName);
   const top=P(pos.wx,pos.wy,pos.wz),bot=P(pos.wx,0,pos.wz);
   const active=i===sel;
   rigHitList.push({i,x:top.x,y:top.y,z:top.z});
   const tgt=L.role==='背景'?P(pos.wx*.45,.55,pos.wz*.95):headCenter;
   const dx=tgt.x-top.x,dy=tgt.y-top.y,len=Math.hypot(dx,dy)||1;
   const nx=-dy/len,ny=dx/len;
   const spread=(L.spread||ms.spread)*(top.s/88);
   const p1x=tgt.x+nx*spread,p1y=tgt.y+ny*spread,p2x=tgt.x-nx*spread,p2y=tgt.y-ny*spread;
   const hw=clamp(top.s*.15,8.5,18),hh=clamp(top.s*.095,5.5,11.5);
   const deg=Math.atan2(dy,dx)*180/Math.PI+90;
   const gid='bm'+i;
   beamDefs+='<linearGradient id="'+gid+'" gradientUnits="userSpaceOnUse" x1="'+f(top.x)+'" y1="'+f(top.y)+'" x2="'+f(tgt.x)+'" y2="'+f(tgt.y)+'">'+
     '<stop offset="0%" stop-color="'+L.hex+'" stop-opacity="'+(active?.42:.24)+'"/>'+
     '<stop offset="100%" stop-color="'+L.hex+'" stop-opacity="0.01"/></linearGradient>';
   // 三脚架 3 条展开脚架腿
   const tr=0.14;
   const legPts=[0,120,240].map(a=>P(pos.wx+tr*Math.sin(a*Math.PI/180),0,pos.wz+tr*Math.cos(a*Math.PI/180)));
   const hub=P(pos.wx,.15,pos.wz);
   const tripod=legPts.map(lp=>'M'+f(hub.x)+' '+f(hub.y)+'L'+f(lp.x)+' '+f(lp.y)).join('');
   const hMeter=(1.15+1.5*Math.tan(L.height*Math.PI/180)).toFixed(1)+'m';
   const lightSvg=
     '<path d="M'+f(footCenter.x)+' '+f(footCenter.y)+'L'+f(bot.x)+' '+f(bot.y)+'" stroke="'+L.hex+'" stroke-opacity="'+(active?.46:.15)+'" stroke-dasharray="3 3"/>'+
     '<path d="'+tripod+'M'+f(bot.x)+' '+f(bot.y)+'L'+f(top.x)+' '+f(top.y)+'" stroke="'+(active?'#d4e4fa':'#526582')+'" stroke-width="'+(active?1.7:1.15)+'"/>'+
     '<ellipse cx="'+f(bot.x)+'" cy="'+f(bot.y)+'" rx="3.5" ry="1.8" fill="'+L.hex+'" fill-opacity=".65"/>'+
     '<path d="M'+f(top.x)+' '+f(top.y)+'L'+f(p1x)+' '+f(p1y)+'L'+f(p2x)+' '+f(p2y)+'Z" fill="url(#'+gid+')"/>'+
     '<g transform="translate('+f(top.x)+' '+f(top.y)+') rotate('+f(deg)+')">'+rigFixtureShape(ms.shape,L.hex,hw,hh,active)+'</g>'+
     '<text x="'+f(clamp(top.x,26,W-26))+'" y="'+f(clamp(top.y-hh*1.65-4,24,H-14))+'" text-anchor="middle" stroke="#0b111b" stroke-width="3" paint-order="stroke" fill="'+L.hex+'" font-size="10" font-weight="650">#'+(i+1)+' '+L.role+(W>420?' · '+modName:'')+'</text>'+
     (active?'<text x="'+f(clamp(bot.x+16,24,W-24))+'" y="'+f(clamp((bot.y+top.y)/2,24,H-14))+'" font-size="8.5" fill="#9fb8db">'+hMeter+'</text>':'');
   items.push({z:top.z,svg:lightSvg});
 });

 items.sort((a,b)=>a.z-b.z);
 svgEl.innerHTML=
   '<defs>'+
   '<clipPath id="subjClip3d"><circle cx="'+f(headCenter.x)+'" cy="'+f(headCenter.y)+'" r="'+f(headR)+'"/></clipPath>'+
   '<filter id="rigGlow" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="8"/></filter>'+
   '<filter id="rigSoft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="3"/></filter>'+
   '<radialGradient id="studioBg" cx="50%" cy="38%" r="72%"><stop offset="0%" stop-color="#192742"/><stop offset="100%" stop-color="#090e18"/></radialGradient>'+
   '<linearGradient id="cycGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#1c2a42" stop-opacity=".75"/><stop offset="100%" stop-color="#0e1728" stop-opacity=".9"/></linearGradient>'+
   '<linearGradient id="torsoGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#5d6f89"/><stop offset="100%" stop-color="#344054"/></linearGradient>'+
   beamDefs+'</defs>'+
   '<rect width="'+W+'" height="'+H+'" fill="url(#studioBg)" rx="12"/>'+
   floor+wall+items.map(it=>it.svg).join('')+
   '<text x="'+f(W/2)+'" y="15" text-anchor="middle" font-size="11" fill="'+cur.hex+'">#'+(sel+1)+' '+cur.role+' · '+curMod+' · '+(cur.angle>0?'+':'')+cur.angle+'° · 仰 '+cur.height+'° · '+cur.label+'</text>'+
   '<text x="'+f(W-10)+'" y="'+f(H-8)+'" text-anchor="end" font-size="9.5" fill="#7c93b5">拖灯头调方位/仰角 · 拖空白旋转 3D</text>';
}
function rig(){
 const sel=clamp(rigState.selected,0,rigState.lights.length-1),cur=rigState.lights[sel];
 const curMod=cur.modifier||defaultModifier(cur,sel);
 if(typeof studio3d!=='undefined'&&studio3d?.available?.()){
   const host=rigState.detached?$('rigFloat3dHost'):$('rig3dHost');
   if(host){
     if(host.querySelector('.studio3d-canvas')){studio3d.applySceneMode?.();studio3d.syncLights()}
     else studio3d.mount(host).then(()=>{studio3d.applySceneMode?.();studio3d.syncLights()}).catch(()=>{});
   }
   if($('rig3dHud'))$('rig3dHud').textContent=rigHud(cur,sel);
 }else{
   const inline=$('rig');
   if(inline)renderRigTo(inline,360,280);
   const popSvg=$('rigFloatSvg');
   if(popSvg)renderRigTo(popSvg,560,390);
 }
 if($('lightHint'))$('lightHint').textContent=studio3d?.available()?
   '灯距从人台中心量起。照射高度决定回正后的瞄准点，旋转灯头可单独改变方向。':
   '拖动灯头调整方位和仰角。';
}
function bindRigSvgEvents(el,W=360,H=280){
 if(!el)return;
 let dragMode=null;
 el.onpointerdown=e=>{
   const [x,y]=svgXY(e,el);
   let hit=-1,best=28;
   for(const h of rigHitList){
     const d=Math.hypot(x-h.x,y-h.y);
     if(d<best){best=d;hit=h.i}
   }
   el.setPointerCapture(e.pointerId);
   if(hit>=0){
     if(hit!==rigState.selected){
       rigState.selected=hit;
       if(rigState.detached)renderRigModal();
       else panel(false);
       const curEl=rigState.detached?$('rigFloatSvg'):$('rig');
       if(curEl)curEl.setPointerCapture(e.pointerId);
     }
     const L=rigState.lights[rigState.selected];
     dragMode={type:'light',x0:x,y0:y,ang0:L.angle,el0:L.height};
   }else if(rigState.view.pitch>=68){
     dragMode={type:'topLight'};
     el.onpointermove(e);
   }else{
     dragMode={type:'orbit',x0:x,y0:y,yaw0:rigState.view.yaw,pitch0:rigState.view.pitch};
   }
 };
 el.onpointermove=e=>{
   if(!dragMode||!el.hasPointerCapture(e.pointerId))return;
   const [x,y]=svgXY(e,el);
   if(dragMode.type==='orbit'){
     rigState.view.yaw=round(dragMode.yaw0+(x-dragMode.x0)*.75);
     rigState.view.pitch=clamp(round(dragMode.pitch0+(y-dragMode.y0)*.5),6,86);
     rigState.view.mode='custom';
     rig();
     return;
   }
   const L=rigState.lights[rigState.selected];
   editHistory.record('rig',true);
   if(dragMode.type==='topLight'){
     L.angle=clamp(round(Math.atan2(x-W/2,y-H*.54)*180/Math.PI),-180,180);
   }else{
     let ang=round(dragMode.ang0+(x-dragMode.x0)*(W>420?.95:1.35));
     if(ang>180)ang-=360;if(ang<-180)ang+=360;
     L.angle=clamp(ang,-180,180);
     L.height=clamp(round(dragMode.el0-(y-dragMode.y0)*(W>420?.48:.65)),0,75);
   }
   if(rigState.selected===0){tools.angle=L.angle;tools.height=L.height}
   const a=$('vangle'),ia=sheet.querySelector('[data-key="angle"]');
   if(a&&ia){a.textContent=L.angle+'°';ia.value=L.angle;ia.style.setProperty('--v',100*(L.angle+180)/360+'%')}
   const h=$('vheight'),ih=sheet.querySelector('[data-key="height"]');
   if(h&&ih){h.textContent=L.height+'°';ih.value=L.height;ih.style.setProperty('--v',100*L.height/75+'%')}
   rig();
 };
 el.onlostpointercapture=()=>{dragMode=null};
}
function ensureRigFloat(){
 let win=$('rigFloat');
 if(win)return win;
 win=document.createElement('section');
 win.id='rigFloat';
 document.body.append(win);
 win.onclick=e=>{
   const k=e.target.closest('button')?.dataset.do;if(!k)return;
   if(headAction(k))return;
   if(k==='rigDock')return closeRigFloat();
   if(k==='rigSceneToggle'){rigState.sceneMode=rigState.sceneMode==='outdoor'?'studio':'outdoor';studio3d?.applySceneMode?.();renderRigModal();if(page===6)panel(false);return}
   if(k==='rigPip'){rigState.pip=rigState.pip==='off'?'mini':rigState.pip==='mini'?'large':'off';renderRigModal();return}
   if(k==='rigMax'){rigState.maximized=!rigState.maximized;win.classList.toggle('max',rigState.maximized);return}
   if(k.startsWith('rigView')){
     const m=k.slice(7),v=rigViews[m];
     if(v){
       if(typeof studio3d!=='undefined'&&studio3d?.available?.())studio3d.setPreset(m);
       else rigState.view={mode:m,yaw:v.yaw,pitch:v.pitch};
       renderRigModal();
     }
     return;
   }
   if(k.startsWith('rigSel')){rigState.selected=+k.slice(6);renderRigModal();if(page===6)panel(false);return}
   if(k.startsWith('rigMod')){
     const name=k.slice(6),ms=modifierSpec(name),L=rigState.lights[rigState.selected];
     if(L){L.modifier=ms.name;L.soft=ms.soft;L.spread=ms.spread;renderRigModal();if(page===6)panel(false)}
     return;
   }
   if(k.startsWith('rigColor')){
     const L=rigState.lights[rigState.selected],meta=hexToLightMeta(k.slice(8));
     if(L){L.hex=meta.hex;L.label=meta.label;L.isRgb=meta.isRgb;renderRigModal();if(page===6)panel(false)}
     return;
   }
   if(k.startsWith('rigRole')){
     const L=rigState.lights[rigState.selected];
     if(L&&rigState.selected>0){L.role=k.slice(7);delete L.aimY;L.layer=L.role==='背景'?'背景':'主体';renderRigModal();if(page===6)panel(false)}
     return;
   }
   if(k==='rigAdd'&&rigState.lights.length<10){
     const n=rigState.lights.length;
     const defaults=[
       {role:'辅灯',layer:'主体',angle:60,height:20,ev:-1.5,hex:'#38D8FF',label:'青蓝 RGB 192°',isRgb:true},
       {role:'背光',layer:'主体',angle:158,height:35,ev:.5,hex:'#F5F8FF',label:'冷白 ~6600K',isRgb:false},
       {role:'背景',layer:'背景',angle:-145,height:18,ev:-1,hex:'#4C6FFF',label:'蓝 RGB 228°',isRgb:true},
       {role:'背景',layer:'背景',angle:142,height:18,ev:-1,hex:'#F04DFF',label:'品红 RGB 295°',isRgb:true},
       {role:'轮廓',layer:'主体',angle:-125,height:30,ev:-.75,hex:'#FFD29D',label:'暖白 ~3800K',isRgb:false},
       {role:'色光',layer:'主体',angle:105,height:22,ev:-1.25,hex:'#FF9436',label:'琥珀 RGB 28°',isRgb:true}
     ];
     rigState.lights.push({...defaults[(n-1)%defaults.length]});
     rigState.targetCount=rigState.lights.length;rigState.selected=n;
     syncToolsFromRig();renderRigModal();if(page===6)panel(false);return;
   }
   if(k==='rigDel'&&rigState.lights.length>1&&rigState.selected>0){
     rigState.lights.splice(rigState.selected,1);
     rigState.targetCount=rigState.lights.length;rigState.selected=0;
     syncToolsFromRig();renderRigModal();if(page===6)panel(false);return;
   }
   if(k==='memSave'&&typeof rigMemory!=='undefined'){
     const note=window.prompt('给本次矫正写个简短场景标签（可选）：',photos[active]?.name||'')??'';
     const rec=rigMemory.remember(photo,lightingRect(),rigState.lights,note,rigState.autoLights);
     if(rec){if(page===6)panel(false);toast('已记住本次矫正（共 '+rigMemory.count()+' 条）')}
     return;
   }
 };
 win.oninput=e=>{
   const t=e.target;
   const L=rigState.lights[rigState.selected];if(!L)return;
   if(t.id==='rfColor'){
     const meta=hexToLightMeta(t.value);
     L.hex=meta.hex;L.label=meta.label;L.isRgb=meta.isRgb;
     rig();if(page===6)panel(false);return;
   }
   const rf=t.dataset?.rf;if(!rf)return;
   const val=+t.value;
   t.style.setProperty('--v',100*(val-+t.min)/(+t.max-+t.min)+'%');
   if(headAxes.some(([axis])=>axis===rf)){setHeadAngle(L,rf,val);syncHeadControls(L)}
   if(rf==='dist'||rf==='aimY'){L[rf]=val;syncFocusControls(L,rigState.selected)}
   if(rf==='angle'){L.angle=val;if(rigState.selected===0)tools.angle=val;if($('rfVangle'))$('rfVangle').textContent=(val>0?'+':'')+val+'°'}
   if(rf==='height'){L.height=val;if(rigState.selected===0)tools.height=val;if($('rfVheight'))$('rfVheight').textContent=val+'°'}
   if(rf==='ev'){L.ev=val;if(rigState.selected===1)tools.ratio=Math.abs(val);if($('rfVev'))$('rfVev').textContent=(val>0?'+':'')+val+' EV'}
   rig();
 };
 return win;
}
function renderRigModal(keepHost=false){
 if(!rigState.detached)return;
 const win=ensureRigFloat();
 const sel=clamp(rigState.selected,0,rigState.lights.length-1),cur=rigState.lights[sel];
 const curMod=cur.modifier||defaultModifier(cur,sel);
 const use3d=typeof studio3d!=='undefined'&&studio3d?.available?.();
 win.classList.toggle('max',rigState.maximized);
 win.innerHTML=
   '<div class="rf-head" id="rigFloatHead"><b>'+(use3d?'真 3D 物理影棚独立舞台':'3D 影棚独立舞台')+' · '+rigState.lights.length+' 盏灯</b><div class="end"></div>'+
   htmlBtn(rigState.sceneMode==='outdoor'?'外景模式':'棚拍模式','rigSceneToggle',rigState.sceneMode==='outdoor')+
   htmlBtn(rigState.pip==='off'?'显示原片':'原片对照','rigPip',rigState.pip!=='off')+
   htmlBtn(rigState.maximized?'还原大小':'全屏大舞台','rigMax')+
   htmlBtn('放回面板 ↙','rigDock')+'</div>'+
   '<div class="rf-body">'+
   (rigState.pip!=='off'?'<div class="rf-pip'+(rigState.pip==='large'?' large':'')+'" id="rigPipBox" title="点击切换小图 / 大图"><canvas id="rigPipCanvas"></canvas><span>原片对照（点按'+(rigState.pip==='large'?'缩小':'放大')+'）</span></div>':'')+
   (use3d?'<div class="rig3d-box rf-3d"><div id="rigFloat3dHost" class="rig3d-host"></div><div id="rig3dHud" class="rig3d-hud">'+rigHud(cur,sel)+'</div><div class="rig3d-tip">'+rigTip()+' · 右键平移 · 滚轮缩放</div></div>':'<svg id="rigFloatSvg" viewBox="0 0 560 390"></svg>')+'</div>'+
   '<div class="rf-foot">'+(use3d?headToolbar(cur,true):'')+
   '<div class="seg">'+Object.entries(rigViews).map(([k,v])=>htmlBtn(v.name,'rigView'+k,rigState.view.mode===k)).join('')+'</div>'+
   '<div class="grid rf-lights">'+rigState.lights.map((L,i)=>htmlBtn('<i class="chip" style="background:'+L.hex+'"></i><span class="hl-u">#'+(i+1)+' '+L.role+'</span> · '+(L.modifier||defaultModifier(L,i))+' · '+L.label.split(' ')[0],'rigSel'+i,i===sel)).join('')+'</div>'+
   '<div class="rf-sliders">'+
     '<label class="rf-slider"><div class="row"><span>'+cur.role+'方位</span><b id="rfVangle">'+(cur.angle>0?'+':'')+cur.angle+'°</b></div><input type="range" data-rf="angle" min="-180" max="180" step="1" value="'+cur.angle+'" style="--v:'+(100*(cur.angle+180)/360)+'%"></label>'+
     '<label class="rf-slider"><div class="row"><span>'+cur.role+'仰角</span><b id="rfVheight">'+cur.height+'°</b></div><input type="range" data-rf="height" min="0" max="75" step="1" value="'+cur.height+'" style="--v:'+(100*cur.height/75)+'%"></label>'+
     '<label class="rf-slider"><div class="row"><span>'+cur.role+'亮度</span><b id="rfVev">'+((cur.ev||0)>0?'+':'')+(cur.ev||0)+' EV</b></div><input type="range" data-rf="ev" min="-5" max="2" step="0.01" value="'+clamp(cur.ev||0,-5,2)+'" style="--v:'+(100*(clamp(cur.ev||0,-5,2)+5)/7)+'%"></label>'+
     (use3d?focusControls(cur,sel,true):'')+
   '</div>'+
   '<div class="rf-ctrl-row">'+
     '<label class="rig-color" style="margin-left:0"><input type="color" id="rfColor" value="'+cur.hex+'"><b>'+cur.hex+'</b></label>'+
     '<div class="rig-swatches">'+rigPresets.map(([n,c])=>'<button type="button" data-do="rigColor'+c+'" title="'+n+'" style="background:'+c+'" class="'+(cur.hex.toUpperCase()===c.toUpperCase()?'sel':'')+'"></button>').join('')+'</div>'+
     (sel>0?'<div class="row" style="gap:4px">'+rigRoles.slice(1).map(r=>htmlBtn(r,'rigRole'+r,cur.role===r)).join('')+'</div>':'')+
     '<span class="end"></span>'+
     (rigState.lights.length<10?htmlBtn('+ 加灯','rigAdd'):'')+
     (rigState.lights.length>1&&sel>0?htmlBtn('删此灯','rigDel'):'')+
     (typeof rigMemory!=='undefined'?htmlBtn('★ 记住矫正','memSave'):'')+
   '</div>'+
   '<div class="grid rig-mods">'+rigModifiers.map(m=>'<button type="button" data-do="rigMod'+m.name+'" data-mod="'+m.name+'" class="hl-u '+(curMod===m.name?'sel':'')+'">'+m.name+'</button>').join('')+'</div></div>';
 const pipCv=$('rigPipCanvas'),rawCv=$('raw');
 if(pipCv&&rawCv&&rawCv.width&&rawCv.height){
   const maxW=rigState.pip==='large'?460:220,sc=Math.min(1,maxW/rawCv.width);
   pipCv.width=Math.max(1,round(rawCv.width*sc));pipCv.height=Math.max(1,round(rawCv.height*sc));
   pipCv.getContext('2d').drawImage(rawCv,0,0,pipCv.width,pipCv.height);
   const pipBox=$('rigPipBox');
   if(pipBox)pipBox.onclick=()=>{rigState.pip=rigState.pip==='large'?'mini':'large';renderRigModal()};
 }
 if(use3d){
   studio3d.mount($('rigFloat3dHost')).then(()=>studio3d.syncLights()).catch(()=>{});
 }else{
   renderRigTo($('rigFloatSvg'),560,390);
   bindRigSvgEvents($('rigFloatSvg'),560,390);
 }
 const head=$('rigFloatHead');
 head.onpointerdown=e=>{
   if(e.target.closest('button')||rigState.maximized)return;
   const r=win.getBoundingClientRect(),ox=e.clientX-r.left,oy=e.clientY-r.top;
   head.setPointerCapture(e.pointerId);
   head.onpointermove=ev=>{
     if(!head.hasPointerCapture(ev.pointerId))return;
     win.style.left=clamp(ev.clientX-ox,8,window.innerWidth-160)+'px';
     win.style.top=clamp(ev.clientY-oy,8,window.innerHeight-90)+'px';
     win.style.right='auto';win.style.bottom='auto';
   };
 };
}
function openRigFloat(){
 rigState.detached=true;
 renderRigModal();
 if(page===6)panel(false);
}
function closeRigFloat(){
 rigState.detached=false;rigState.maximized=false;
 $('rigFloat')?.remove();
 if(page===6)panel(false);
}
function rigEvents(){
 const el=$('rig'),sel=clamp(rigState.selected,0,rigState.lights.length-1),cur=rigState.lights[sel];
 const syncSliders=()=>{
   const a=$('vangle'),h=$('vheight'),evEl=$('vev');
   const ia=sheet.querySelector('[data-key="angle"]'),ih=sheet.querySelector('[data-key="height"]'),iev=sheet.querySelector('[data-key="ev"]');
   if(a&&ia){ia.value=cur.angle;a.textContent=cur.angle+'°';ia.style.setProperty('--v',100*(cur.angle+180)/360+'%')}
   if(h&&ih){ih.value=cur.height;h.textContent=cur.height+'°';ih.style.setProperty('--v',100*cur.height/75+'%')}
   const evVal=clamp(cur.ev||0,-5,2);
   if(evEl&&iev){iev.value=evVal;evEl.textContent=(evVal>0?'+':'')+evVal+' EV';iev.style.setProperty('--v',100*(evVal+5)/7+'%')}
 };
 syncSliders();rig();
 const picker=$('rigColor');
 if(picker)picker.oninput=e=>{
   const meta=hexToLightMeta(e.target.value);
   cur.hex=meta.hex;cur.label=meta.label;cur.isRgb=meta.isRgb;
   panel(false);if(rigState.detached)renderRigModal();
 };
 bindRigSvgEvents(el,360,280);
}
sheet.addEventListener('change',e=>{
 if(e.target.dataset.wall===undefined)return;
 editHistory.record('rig');
 const paint=rigState.backdrop?.paint?.slice()||[null,null];
 paint[+e.target.dataset.wall]=e.target.value.slice(1).match(/../g).map(n=>lin[parseInt(n,16)]);
 setWallPaint(paint);
});
sheet.oninput=e=>{
 const {key,unit}=e.target.dataset;if(!key)return;
 const val=+e.target.value;
 e.target.style.setProperty('--v',100*(val-e.target.min)/(e.target.max-e.target.min)+'%');$('v'+key).textContent=val+unit;
 if(page===6){
   const L=rigState.lights[rigState.selected];
   if(headAxes.some(([axis])=>axis===key)){setHeadAngle(L,key,val);syncHeadControls(L)}
   if(key==='dist'||key==='aimY'){L[key]=val;syncFocusControls(L,rigState.selected)}
   if(key==='angle'){L.angle=val;if(rigState.selected===0)tools.angle=val}
   if(key==='height'){L.height=val;if(rigState.selected===0)tools.height=val}
   if(key==='ev'){L.ev=val;$('vev').textContent=(val>0?'+':'')+val+' EV';if(rigState.selected===1)tools.ratio=Math.abs(val)}
   return rig();
 }
 tools[key]=val;
 if(key==='radius'){drawProfile();profileData();return}
 if(key==='step'||key==='zero'){recalc();zones();showStrip()}
 if(page===4&&refs.length&&(key==='strength'||key==='tone'||key==='relight')){
   if(paired){
     cancelAnimationFrame(renderId);
     if(!pairMigration()){pairView='迁移预览';updateMode()}
     else renderId=requestAnimationFrame(()=>{if(pairMigration())drawPair(true)});
     return;
   }
   if(mode==='原片'||acrDesk.active()){mode='对比';updateMode()}
 }
 if(key==='refine')remember();
 if(key==='opacity'){mode='叠加';updateMode()}
 lazyPaint();
};

 let pendingNewSet=false;
 sheet.addEventListener('toggle',e=>{
   const detail=e.target;
   if(detail.id==='transferEvidence'&&detail.open&&detail.isConnected)detail.lastChild.innerHTML=colorTransfer.evidence();
 },true);
 sheet.onclick=e=>{
 const k=e.target.closest('button')?.dataset.do;if(!k)return;
 if(k==='undoEdit')return editHistory.undo();
 if(k==='restoreStyle'||k==='originalStyle')return editHistory.resetStyle(k==='originalStyle');
 if(k.startsWith('selSet')){selectRefSet(+k.slice(6));refresh();toast('已切换到 '+refSets[activeRefSet].name);return}
 if(k==='saveRefAsSet'&&refs.length){saveRefSet(refs);refresh();toast('已保存为 '+refSets[activeRefSet].name);return}
 if(k==='savePhotosAsSet'&&photos.length){saveRefSet(photos);refresh();toast('已将当前组照保存为 '+refSets[activeRefSet].name);return}
 if(k==='importNewSet'){pendingNewSet=true;return $('ref').click()}
 if(k==='delSet'&&activeRefSet>=0){
   refSets.splice(activeRefSet,1);
   if(refSets.length)selectRefSet(Math.min(activeRefSet,refSets.length-1));
   else{activeRefSet=-1;setRefs([])}
   refresh();return;
 }
 if(['fuseAB','applyGroupAll','applyRefBLight'].includes(k))return migration.apply(k);
 if(k==='meterEV'||k==='meterIRE'){
   meterUnit=k.slice(5);recalc();refresh();return;
 }
 if(k==='lens')return $('lens').click();
 if(k==='handout')return handout();
 if(k==='forgetLens'){recipe=null;return change(4)}
 if(k==='acrPreview')return openAcr();
 if(k.startsWith('tab'))return change(+k.slice(3));
 if(k==='library')return change(7);
 if(k.startsWith('choose')){setRefs([photos[+k.slice(6)]]);return change(4)}
 if(k.startsWith('ai-'))return portrait.action(k.slice(3));
 if(k.startsWith('fit'))return useCurve(estimate(info)[+k.slice(3)].pts);
 if(k==='linear'||k==='double')return useCurve(X.map((x,i)=>[x,k==='linear'?x:shapes['双倒 S'][i]]));
 if(k==='vision'){
   const [lo,mid,hi]=[1,50,99].map(info.q);
   if(hi-lo<36)return toast('亮度跨度不足，请手动布点');
   const a=[[0,0]];
   if(lo>=5)a.push([lo,lo-Math.min(55,round(.7*lo))]);
   if(mid>lo+10&&mid<hi-10)a.push([mid,mid]);
   if(hi<=250)a.push([hi,hi+Math.min(52,round((255-hi)*.68))]);
   return useCurve([...a,[255,255]]);
 }
 if(k==='del'){if(points.length<=2)return toast('至少保留两个点');editHistory.record('curve');points.splice(selected,1);selected=Math.max(0,selected-1);return curve()}
 if(k==='read')return $('xmp').click();
 if(k==='ref')return $('ref').click();
 if(k==='group'){
   if(photos.length<2)return toast('请再添加至少一张参考照片');
   setRefs(photos.filter((_,i)=>i!==active));change(4);return;
 }
 if(k==='add')return $('files').click();
 if(k==='remove'){const removed=photos.splice(active,1)[0];setRefs(refs.filter(f=>f!==removed&&f!==photos[Math.min(active,photos.length-1)]));paired=false;if(!photos.length)photos.push(entry('午后 · 侧光静物',synthetic(),{demo:true}));return loadStudy(Math.min(active,photos.length-1))}
 if(k==='maskSave')return exportView('蒙版');
 if(k.startsWith('mask')){mask=+k.slice(4);mode='蒙版';refresh();fade();return}
 if(k==='memSave'&&typeof rigMemory!=='undefined'){
   const note=window.prompt('给本次矫正写个简短场景标签（可选，方便相似匹配）：',photos[active]?.name||'')??'';
   const rec=rigMemory.remember(photo,lightingRect(),rigState.lights,note,rigState.autoLights);
   if(rec){panel(false);toast('已记住本次矫正（共 '+rigMemory.count()+' 条），下次相似布光将自动学习')}
   return;
 }
 if(k==='memToggle'&&typeof rigMemory!=='undefined'){
   const on=!rigMemory.getConfig().enabled;
   rigMemory.setConfig({enabled:on});
   reEstimateRig(rigState.targetCount);panel(false);
   toast(on?'已开启自动应用历史矫正':'已关闭自动应用历史矫正（恢复原始算法估算）');
   return;
 }
 if(k==='memExport'&&typeof rigMemory!=='undefined'){
   const txt=rigMemory.exportJsonl();
   if(!txt)return toast('矫正库为空');
   download('LightScope-布光矫正训练集.jsonl',txt,'application/x-ndjson');
   toast('已导出 '+rigMemory.count()+' 条 JSONL 训练集');
   return;
 }
 if(k==='memImport'&&typeof rigMemory!=='undefined'){
   const inp=document.createElement('input');inp.type='file';inp.accept='.jsonl,.json,.txt';
   inp.onchange=async()=>{
     const f=inp.files?.[0];if(!f)return;
     const added=rigMemory.importJsonl(await f.text());
     panel(false);toast(added?'已导入 '+added+' 条历史矫正':'未找到可导入的新矫正记录');
   };
   inp.click();return;
 }
 if(k==='memClear'&&typeof rigMemory!=='undefined'){
   rigMemory.clear();reEstimateRig(rigState.targetCount);panel(false);toast('已清空本地矫正记忆库');return;
 }
 if(k.startsWith('memDel')&&typeof rigMemory!=='undefined'){
   rigMemory.remove(k.slice(6));panel(false);toast('已删除该条矫正记录');return;
 }
 if(k.startsWith('memUse')&&typeof rigMemory!=='undefined'){
   const e=rigMemory.list().find(x=>x.id===k.slice(6));
   if(e?.lights?.length){editHistory.record('rig');applyShRig({lights:e.lights,source:'套用历史矫正 · '+(e.note||e.photo)});panel(false);toast('已套用历史矫正灯阵')}
   return;
 }
 if(k==='llmSaveCfg'&&typeof rigMemory!=='undefined'){
   const u=$('llmUrl')?.value?.trim(),m=$('llmModel')?.value?.trim();
   if(u&&m){rigMemory.setConfig({endpoint:u,model:m});toast('已保存本地视觉大模型配置')}
   return;
 }
 if(k==='llmClearChat'){
   rigState.llmChat=[];panel(false);toast('已清空多轮调灯对话');return;
 }
 if(k==='llmAutoRig'&&typeof rigMemory!=='undefined'){
   if(rigState.llmBusy)return;
   const cmd=($('rigCmdInput')?.value||'').trim();
   rigState.lastCmd='';
   if(!rigState.llmChat)rigState.llmChat=[];
   const prevHist=rigState.llmChat.slice();
   if(cmd)rigState.llmChat.push({role:'user',text:cmd});
   rigState.llmBusy=true;startLlmProg();panel(false);
   rigMemory.autoAdjustWithLocalLlm(photo,lightingRect(),rigState.lights,cmd,prevHist).then(res=>{
     rigState.llmBusy=false;stopLlmProg();
     const detail=res.lights.map((l,i)=>'#'+(i+1)+' '+l.role+'('+(l.angle>0?'+':'')+l.angle+'° 仰'+l.height+'° '+(l.ev>0?'+':'')+l.ev+'EV '+l.modifier+')').join(' · ');
     rigState.llmChat.push({role:'assistant',text:(res.reply||res.summary)+'\n当前灯阵：'+detail});
     if(rigState.llmChat.length>16)rigState.llmChat=rigState.llmChat.slice(-16);
     editHistory.record('rig');applyShRig(res);panel(false);
     const log=$('rigChatLog');if(log)log.scrollTop=log.scrollHeight;
     toast('已按指令调整灯阵（'+res.lights.length+' 盏）');
   }).catch(err=>{
     rigState.llmBusy=false;stopLlmProg();
     rigState.llmChat.push({role:'assistant',text:'[执行失败] '+(err?.message||'调灯失败')});
     panel(false);
     toast(err?.message||'调灯失败');
   });
   return;
 }
 if(k==='rigSave'){const el=$('rig')||$('rigFloatSvg');if(!el)return;return download('灯阵.svg','<svg xmlns="http://www.w3.org/2000/svg" viewBox="'+el.getAttribute('viewBox')+'">'+el.innerHTML+'</svg>','image/svg+xml')}
 if(k==='rigSceneToggle'){
   rigState.sceneMode=rigState.sceneMode==='outdoor'?'studio':'outdoor';
   studio3d?.applySceneMode?.();panel(false);
   toast(rigState.sceneMode==='outdoor'?'已切换为外景自然光 3D 舞台（蓝天环境光）':'已切换为室内暗房棚拍 3D 舞台');
   return;
 }
 if(headAction(k))return;
 if(k==='rigPop')return openRigFloat();
 if(k==='rigDock')return closeRigFloat();
 if(k.startsWith('rigMod')){
   const ms=modifierSpec(k.slice(6)),L=rigState.lights[rigState.selected];
   if(L){L.modifier=ms.name;L.soft=ms.soft;L.spread=ms.spread;panel(false);if(rigState.detached)renderRigModal()}
   return;
 }
 if(k.startsWith('rigView')){
   const m=k.slice(7),v=rigViews[m];
   if(v){
     if(typeof studio3d!=='undefined'&&studio3d?.available?.())studio3d.setPreset(m);
     else rigState.view={mode:m,yaw:v.yaw,pitch:v.pitch};
     panel(false);
   }
   return;
 }
 if(k==='rigWallReset')return setWallPaint(null);
 if(k==='rigBackdrop')return tryBackdrop();
 if(k.startsWith('rigCount')){
   const n=+k.slice(8);
   reEstimateRig(n);panel(false);
   toast(n?'已按 '+n+' 盏灯重新拆解布光':'已切回自动灯数（当前 '+rigState.lights.length+' 盏）');
   return;
 }
 if(k==='rigMinus'||k==='rigPlus'){
   const curN=rigState.targetCount||rigState.lights.length;
   const next=clamp(curN+(k==='rigPlus'?1:-1),1,10);
   reEstimateRig(next);panel(false);
   toast('目标灯数已调整为 '+next+' 盏（当前 '+rigState.lights.length+' 盏）');
   return;
 }
 if(k.startsWith('rigRole')){
   const L=rigState.lights[rigState.selected];
   if(L&&rigState.selected>0){L.role=k.slice(7);delete L.aimY;L.layer=L.role==='背景'?'背景':'主体';panel(false)}
   return;
 }
 if(k.startsWith('rigSel')){rigState.selected=+k.slice(6);return panel(false)}
 if(k==='rigAdd'&&rigState.lights.length<10){
   const n=rigState.lights.length;
   const defaults=[
     {role:'辅灯',layer:'主体',angle:60,height:20,ev:-1.5,hex:'#38D8FF',label:'青蓝 RGB 192°',isRgb:true},
     {role:'背光',layer:'主体',angle:158,height:35,ev:.5,hex:'#F5F8FF',label:'冷白 ~6600K',isRgb:false},
     {role:'背景',layer:'背景',angle:-145,height:18,ev:-1,hex:'#4C6FFF',label:'蓝 RGB 228°',isRgb:true},
     {role:'背景',layer:'背景',angle:142,height:18,ev:-1,hex:'#F04DFF',label:'品红 RGB 295°',isRgb:true},
     {role:'轮廓',layer:'主体',angle:-125,height:30,ev:-.75,hex:'#FFD29D',label:'暖白 ~3800K',isRgb:false},
     {role:'色光',layer:'主体',angle:105,height:22,ev:-1.25,hex:'#FF9436',label:'琥珀 RGB 28°',isRgb:true}
   ];
   rigState.lights.push({...defaults[(n-1)%defaults.length]});
   rigState.targetCount=rigState.lights.length;
   rigState.selected=n;syncToolsFromRig();return panel(false);
 }
 if(k==='rigDel'&&rigState.lights.length>1&&rigState.selected>0){
   rigState.lights.splice(rigState.selected,1);
   rigState.targetCount=rigState.lights.length;
   rigState.selected=0;syncToolsFromRig();return panel(false);
 }
 if(k.startsWith('rigColor')){
   const L=rigState.lights[rigState.selected],meta=hexToLightMeta(k.slice(8));
   L.hex=meta.hex;L.label=meta.label;L.isRgb=meta.isRgb;return panel(false);
 }
 if(k==='fullFuse'||k==='depthGuess'||k==='guess'){
   // 统一全融合反推：并行跑 Depth Anything V2 深度 3D 法线 + MediaPipe 人脸 478 点 3D 测光 + 全图外围 RGB 氛围色光，彻底合并无需二选一
   const hasDepth=typeof depthLight!=='undefined'&&depthLight?.available?.();
   const snapPhoto=photo,snapBox=lightingRect()?.slice()||null,snapKey=String(box);
   const faceTask=(portrait&&!portrait.ready())?portrait.start().catch(()=>null):Promise.resolve();
   if(hasDepth){
     if(rigState.busy)return;
     rigState.busy=true;startRigProg();panel(false);
     faceTask.then(()=>depthLight.analyze(snapPhoto,snapBox,rigState.targetCount,k==='fullFuse'||k==='depthGuess').catch(()=>null)).then(sh=>{
       rigState.busy=false;stopRigProg();
       if(photo!==snapPhoto||String(box)!==snapKey){if(page===6)runDepthAuto(false);return}
       editHistory.record('rig');
       if(!reEstimateRig(rigState.targetCount)&&sh?.lights?.length)applyShRig(sh);
       panel(false);
       toast('已完成全融合反推：'+rigState.source+'（'+rigState.lights.length+' 盏灯）');
     });
     return;
   }
   faceTask.then(()=>{
     if(photo!==snapPhoto||String(box)!==snapKey)return;
     editHistory.record('rig');
     if(!reEstimateRig(rigState.targetCount))return toast('有效像素不足，无法反推球谐灯阵');
     panel(false);
     toast('已通过'+rigState.source+'反推 '+rigState.lights.length+' 盏灯');
   });
   return;
 }
};
function thumbClone(src){const c=src.cloneNode();c.getContext('2d').drawImage(src,0,0);return c}

photos=[entry('午后 · 侧光静物',synthetic(),{demo:true})];loadStudy(0);new ResizeObserver(fit).observe(stage);

function download(name,content,type){
 const a=document.createElement('a');a.download=name;
 a.href=URL.createObjectURL(content instanceof Blob?content:new Blob([content],{type}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
}
function exportView(view){
 const old=mode;mode=view;paint();
 const c=mode==='原片'||mode==='定位'||(page===8&&!portrait.ready())?$('raw'):screenCanvas;
 c.toBlob(blob=>{if(blob)download('LightScope-'+view+'.png',blob);else toast('图像导出失败')});
 mode=old;paint();
}
const crs='http://ns.adobe.com/camera-raw-settings/1.0/',rdf='http://www.w3.org/1999/02/22-rdf-syntax-ns#';
function toXmp(){
 const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('').toUpperCase();
 return '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="'+rdf+'"><rdf:Description rdf:about="" xmlns:crs="'+crs+'" crs:PresetType="Normal" crs:Version="15.3" crs:UUID="'+id+'" crs:SupportsAmount="False" crs:SupportsColor="True" crs:SupportsMonochrome="True" crs:SupportsNormalDynamicRange="True" crs:HasSettings="True" crs:ToneCurveName2012="Custom" crs:CurveRefineSaturation="'+tools.refine+'"><crs:Name><rdf:Alt><rdf:li xml:lang="x-default">LightScope RGB '+id.slice(0,6)+'</rdf:li></rdf:Alt></crs:Name><crs:ToneCurvePV2012><rdf:Seq>'+points.map(p=>'<rdf:li>'+p.join(', ')+'</rdf:li>').join('')+'</rdf:Seq></crs:ToneCurvePV2012></rdf:Description></rdf:RDF></x:xmpmeta>';
}
function fromXmp(s){
 if(/<!DOCTYPE/i.test(s))throw Error();
 const doc=new DOMParser().parseFromString(s,'application/xml');
 const list=Array.from(doc.getElementsByTagNameNS(crs,'ToneCurvePV2012')).filter(t=>t.parentElement.parentElement.localName==='RDF');
 if(list.length!==1)throw Error();
 const node=list[0],parent=node.parentElement;
 const pts=Array.from(node.getElementsByTagNameNS(rdf,'li'),t=>t.textContent.split(',').map(n=>/^\s*\d+\s*$/.test(n)?Number(n):NaN));
 const refine=Number(parent.getAttributeNS(crs,'CurveRefineSaturation')??parent.getElementsByTagNameNS(crs,'CurveRefineSaturation')[0]?.textContent??100);
 if(pts.length<2||pts.length>256||pts.some((p,i)=>p.length!==2||p.some(n=>!Number.isInteger(n)||n<0||n>255)||i&&p[0]<=pts[i-1][0])||!Number.isInteger(refine)||refine<0||refine>100)throw Error();
 return {pts,refine};
}
$('xmp').onchange=async e=>{
 const f=e.target.files[0];e.target.value='';if(!f)return;
 try{
   if(f.size>8*1024*1024)throw Error();
   const {pts,refine}=fromXmp(await f.text());editHistory.record('curve');tools.refine=refine;points=pts;selected=0;remember();change(2);toast('已载入 RGB 点曲线');
 }catch{toast('请使用小于 8 MB、含单条全局 RGB 曲线的 XMP')}
};
function acv(){
 const data=new DataView(new ArrayBuffer(6+points.length*4));data.setUint16(0,4);data.setUint16(2,1);data.setUint16(4,points.length);
 points.forEach(([x,y],i)=>{data.setUint16(6+i*4,y);data.setUint16(8+i*4,x)});
 return data.buffer;
}
function report(){
 return {review:{lighting:deepReview.summary(true),color:deepReview.summary(false)},lesson:lessonData(),styleEvidence:recipe,distribution:study,comparison:currentRef()?{name:currentRef().name,crop:currentRef().crop||null,distribution:currentRef().study}:null,portrait:portrait?.report(),file:photos[active].name,size:[photo.w,photo.h],crop:currentStudy().crop||null,box:box||null,exposure:{unit:meter.unit,labels:meter.labels,colors:meter.colors,counts:meter.counts,bins:Array.from(meter.bins)},zoneEV:tools.step,zero:tools.zero,zones:info.zones,color:info.colors,counts:info.counts,quantiles:[10,50,90].map(info.q),line:{ab,radius:tools.radius,diff:line.diff,width:line.width,peak:line.peak,colors:line.colors},candidates:estimate(info),curve:points,refine:tools.refine,lights:{area:lightingRect()||null,azimuth:tools.angle,height:tools.height,fillEV:-tools.ratio,source:rigState.source,fit:rigState.fit,multi:rigState.lights},style:{refs:refs.map(r=>r.name),crops:refs.map(r=>referenceView(r).crop||null),tone:tools.tone,strength:tools.strength,relight:tools.relight},series:photos.map(p=>({name:p.name,p50:p.stats.q(50),colors:p.stats.colors,counts:p.stats.counts}))};
}
$('save').onclick=()=>{
 const d=$('exportBox'),view=mode==='对比'?'效果':mode==='定位'?'原片':mode;
 const options=[[view+' · PNG',()=>exportView(view)],['测光与组照数据 · JSON',()=>download('LightScope-测量.json',JSON.stringify(report(),null,2),'application/json')]];
 if(paired)options[0]=['双图对比 · PNG',savePair];
 if(page===8&&portrait.ready())options.push(['人像蒙版 · PNG',()=>portrait.action('save')]);
 if(page===2)options.push(['ACR / Lightroom · XMP',()=>download('LightScope.xmp',toXmp(),'application/xml')],['Photoshop 曲线 · ACV',()=>download('LightScope.acv',acv(),'application/octet-stream')]);
 if(page===6)options.push(['布光图 · SVG',()=>sheet.querySelector('[data-do=rigSave]').click()]);
 if(page===4)options.push(['复现讲义 · TXT',handout]);
 $('downloads').replaceChildren(...options.map(([t,fn],i)=>btn(t,()=>{d.close();fn()},!i?'main':'')));
 const p=document.createElement('p');p.textContent='PNG 按分析图尺寸保存，不含测光线和界面。曲线文件可在「复现教学 → 曲线推测」中导出。';$('downloads').append(p);d.showModal();
};

const grab=$('grab'),work=document.querySelector('main');
function resizeSplit(f){
 work.style.setProperty('--split',clamp(f,34,76)+'%');
}
grab.onpointerdown=e=>grab.setPointerCapture(e.pointerId);
grab.onpointermove=e=>{if(grab.hasPointerCapture(e.pointerId))resizeSplit(100*point(e,work)[1])};
grab.onclick=e=>{if(e.detail===0)resizeSplit(frame.clientHeight/work.clientHeight>.44?39:72)};
grab.ondblclick=()=>resizeSplit(56);

function linkProfile(){
 const el=$('plot'),read=$('sampleRead');
 let f=.5;
 function inspect(t){
   f=clamp(t);
   const n=round(f*(line.ys.length-1)),value=line.ys[n],color=hex(line.colors[n]);
   const x=f*320,y=76-enc(value)*72/255;
   el.setAttribute('aria-valuenow',round(f*100));
   el.setAttribute('aria-valuetext',round(f*100)+'% · '+fmt(ev(value))+' EV');
   read.innerHTML='<i class="chip" style="background:'+color+'"></i>'+color+'　'+fmt(ev(value))+' EV';
   el.querySelector('.cursor')?.remove();
   el.firstElementChild.insertAdjacentHTML('beforeend','<g class="cursor"><path stroke="#ffffff88" d="M'+x+' 0V93"/><circle cx="'+x+'" cy="'+y+'" r="4" stroke="white" fill="'+color+'"/></g>');
   const [a,b]=ab;
   const [u,v]=a.map((c,i)=>(c+(b[i]-c)*f)*(i?frame.clientHeight/photo.h:frame.clientWidth/photo.w));
   $('overlay').querySelector('#spot')?.remove();
   $('overlay').insertAdjacentHTML('beforeend','<circle id="spot" cx="'+u+'" cy="'+v+'" r="7" stroke="white" stroke-width="2" fill="'+color+'"/>');
 }
 function clear(){
   $('overlay').querySelector('#spot')?.remove();
   el.querySelector('.cursor')?.remove();read.textContent='A → B';
 }
 el.onpointerdown=e=>{el.setPointerCapture(e.pointerId);inspect(point(e,el)[0])};
 el.onpointermove=e=>inspect(point(e,el)[0]);
 el.onpointerleave=e=>{if(!el.hasPointerCapture(e.pointerId))clear()};
 el.onpointercancel=el.onblur=clear;
 el.onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();inspect(f+(e.key==='ArrowLeft'?-.01:.01))}};
}
