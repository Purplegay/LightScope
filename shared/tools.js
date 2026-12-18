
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
 const max=Math.max(...info.hist);
 return '<svg class="rgbhist" viewBox="0 0 256 81"><g transform="scale(1 .28)">'+rgbScope()+'</g><defs><linearGradient id="ramp"><stop stop-color="#111"/><stop offset="1" stop-color="#fff"/></linearGradient></defs><rect y="76" width="256" height="5" fill="url(#ramp)"/></svg>';
}
function zones(){
 $('zones').innerHTML=info.zones.map((n,i)=>{
   const edge=(i-5.5)*tools.step,name=i===0?'&lt; '+(edge+tools.step):i===10?'≥ '+edge:edge+' ~ '+(edge+tools.step);
   return '<div class="row zone"><i class="chip" style="background:'+zoneColors[i]+'"></i><span style="width:85px">'+name+'</span><div class="meter"><div style="background:'+zoneColors[i]+';width:'+pct(n/info.n)+'"></div></div><b>'+pct(n/info.n)+'</b></div>';
 }).reverse().join('');
}

function styleMap(){
 if(page!==4)return null;
 const targets=refs.map(r=>r.stats);
 const qs=[1,5,15,30,50,70,85,95,99];
 const mean=a=>a.reduce((x,y)=>x+y,0)/a.length;
 const knots=qs.map(q=>[info.q(q),targets.length?round(mean(targets.map(s=>s.q(q)))):info.q(q)]).filter(([v],i,a)=>!i||a[i-1][0]!==v);
 const map=table(knots);
 const tints=names.map((_,i)=>{
   const sets=targets.filter(s=>s.counts[i]);
   const bias=info.colors[i].map((v,f)=>sets.length?mean(sets.map(s=>s.colors[i][f]))-v:0);
   return targets.length?bias.map(a=>clamp(a-mean(bias),-36,36)):[[3,0,-3],[14,0,-10],[11,-1,-9],[-8,1,14],[-4,0,6],[5,1,-3],[4,1,-1]][i];
 });
 return Array.from({length:256},(_,v)=>{
   const z=clamp((v-16)/32,0,7),i=Math.floor(z),a=band(i*32),b=band(Math.min(255,i*32+32));
   return tints[a].map((c,f)=>(c+(tints[b][f]-c)*(z-i))*tools.strength/100+clamp(map[v]-v,-48,48)*tools.tone/100);
 });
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
 sheet.dataset.page=page;
 let s='<div class="row"><div><div class="kicker"><span class="bars" aria-hidden="true"></span>'+pages[page][3]+'</div><h2>'+pages[page][2]+'</h2></div><small class="area">'+(box?'选区':'全图')+' · '+(info.n/10000).toFixed(1)+' 万像素</small></div>';
 if(page===0)s+='<div id="reading"></div><div class="scope"><div class="row"><h3><i>'+icon('activity')+'</i>亮度剖面</h3><b id="sampleRead">A → B</b></div><div id="plot" role="slider" tabindex="0" aria-label="沿线亮度取样" aria-valuemin="0" aria-valuemax="100" aria-valuenow="50"></div><div id="lineStats" class="row"></div></div><div class="row"><h3>沿线色样</h3><small>相对 18% 灰 · EV</small></div><div id="colors"></div><div class="card">'+range('采样半径','radius',0,15,1,' px')+'<p id="summary"></p></div><p>沿剖面移动查看照片上的对应点。选区只改变区域统计，测光线基于输入图。</p>';
 if(page===1)s+='<div class="card">'+histogram()+stats(['全黑',pct(info.black/info.n)],['中位码值',info.q(50)],['通道触顶',pct(info.clip/info.n)])+'</div><div class="row"><h3>曝光分布</h3><small>相对亮度 · EV</small></div><div class="stack" id="zones"></div>'+range('每档间隔','step',.25,1.5,.25,' EV')+range('中灰','zero',5,50,1,'%')+range('叠加强度','opacity',0,100,1,'%')+'<p>线性 sRGB 亮度相对中灰的比值，仅描述当前文件。任意通道达到 255 计作触顶。</p>';
 if(page===2){
   const fits=estimate(info);
   s+='<div class="card deep"><svg id="curve" viewBox="-9 -9 273 273"></svg><div class="row"><b id="node"></b>'+htmlBtn('删点','del')+'</div></div>'+
   '<div class="grid">'+htmlBtn('直线','linear')+htmlBtn('双倒 S','double')+htmlBtn('灰片建议','vision')+htmlBtn('读 XMP','read')+'</div>'+range('优化饱和度 · 近似','refine',0,100)+
   '<p>拖动节点或点按空白加点。0 按最大通道等比缩放，100 逐通道映射。适合 VisionLOG 导出的灰片预览。</p><h3>曲线推测 · 形状误差</h3><div class="stack">'+
   (info.q(99)-info.q(1)<20?'反差不足':fits.map((a,i)=>htmlBtn(thumbnailCurve(a.pts)+a.name+'<span class="end"></span><b>'+a.error.toFixed(1)+'</b>','fit'+i)).join(''))+'</div><p>假设输入的九个分位点等距。误差越小形状越接近，无法确定原作曲线。点击候选可试套到当前图。</p>';
 }
 if(page===3)s+='<div class="card">'+histogram()+stats(...[10,50,90].map(n=>['P'+n,info.q(n)]))+'</div><h3>七段平均色</h3>'+samples(info.colors.flatMap((c,i)=>info.counts[i]?[[names[i],c,pct(info.counts[i]/info.n)]]:[]))+'<p>按线性亮度转回的灰度码值分段，显示段内 sRGB 均值和色相。框选皮肤可减少背景干扰。</p>';
 if(page===4)s+='<div class="card"><div class="row"><h3>'+(refs.length?refs.length+' 张参考图':'暗橙 · 蓝过渡')+'</h3></div><div id="references" class="grid"></div><div class="grid">'+htmlBtn('选择参考图','ref')+htmlBtn('用组照','group')+htmlBtn('暗橙蓝','clear')+'</div></div>'+range('色彩迁移','strength',0,100,1,'%')+(refs.length?range('明暗迁移','tone',0,100,1,'%'):'')+'<p>'+(refs.length?'用参考组的亮度分位和各段平均色差调整全图。框选可改变底片统计范围。':'暗部加橙，中间调偏蓝。可导入同一作者多张照片生成新参考。')+' 这是分区统计匹配，复杂局部用光需另做蒙版。</p>';
 if(page===5)s+='<div class="grid">'+masks.map((m,i)=>htmlBtn(m,'mask'+i,i===mask)).join('')+'</div>'+
 range('叠加强度','opacity',0,100,1,'%')+'<div class="card"><h3>Photoshop · '+masks[mask]+'</h3><p>导出灰度蒙版，调整至原片尺寸。Alt 单击图层蒙版后粘贴，白显黑藏。</p><p>'+['曲线调成明度模式，64 → 74，黑场保持不变，先试 35% 不透明度。','建立两层明度曲线，128 → 140 和 128 → 116。组蒙版加载过渡带，再用黑色子蒙版和 3% 流量白笔塑形。','曲线 192 → 185、224 → 210，检查鼻梁和额头的纹理。已剪切高光无法恢复细节。','纯色填充 #AC674A，颜色模式 6% 起。手工排除嘴唇、衣料和背景。'][mask]+'</p></div><p>基于亮度或颜色的起始选区，框选后仅保留框内。建议值用于试调。</p>'+htmlBtn('保存蒙版 PNG','maskSave');
 if(page===6)s+='<div class="card deep"><svg id="rig" viewBox="0 0 300 265"></svg></div>'+htmlBtn('按左右亮度估计主灯','guess')+range('主灯方位','angle',-150,150,1,'°')+range('主灯仰角','height',0,75,1,'°')+range('主辅光差','ratio',0,5,.25,' EV')+'<p id="lightHint"></p>'+htmlBtn('导出灯阵 SVG','rigSave');
 if(page===7)s+='<div class="card">'+stats(['照片',photos.length+' / 12'],['平均 P50',round(photos.reduce((n,p)=>n+p.stats.q(50),0)/photos.length)])+'<p>每张照片等权。点按切换，左侧色块依次为深黑至高光，空段留空。</p></div><div id="series" class="stack"></div><div class="grid">'+htmlBtn('追加','add')+htmlBtn('移除当前','remove')+htmlBtn('作迁移参考','group')+'</div>';
 const top=aside.scrollTop;
 sheet.className='';sheet.innerHTML=s;
 if(enter){void sheet.offsetWidth;sheet.className='enter'}
 if(page===0){profileData();linkProfile()}
 if(page===1)zones();
 if(page===2)curveEvents();
 if(page===4)for(const r of refs){const c=r.thumb;c.style.cssText='width:45px;height:45px;object-fit:cover;border-radius:8px';c.title=r.name;$('references').append(c)}
 if(page===6)rigEvents();
 if(page===7)photos.forEach(({name,stats:t},i)=>{
   const b=btn('<div class="stack fill"><div class="row"><span style="overflow:hidden;text-overflow:ellipsis"></span><b>P50 '+t.q(50)+'</b></div><div class="palette">'+t.colors.map((c,j)=>'<div style="background:'+(t.counts[j]?hex(c):'transparent')+'"></div>').join('')+'</div></div>',()=>loadStudy(i),active===i?'sel':'');
   b.querySelector('span').textContent=name;$('series').append(b);
 });
 if(!enter)aside.scrollTop=top;
}

function remember(){
 photos[active].points=points;photos[active].refine=tools.refine;
}
function curve(){
 const lut=table(points);
 $('curve').innerHTML='<defs><linearGradient id="curveInk" href="#spectrumLine" gradientUnits="userSpaceOnUse" x2="255"/></defs><g opacity=".48">'+$('curve').background+'</g><path d="M0 255L255 0" stroke="#787f99" stroke-dasharray="3 5"/>'+
 [0,64,128,192,255].map(x=>'<path d="M0 '+x+'H255 M'+x+' 0V255" stroke="#ffffff22"/>').join('')+
 '<path fill="none" pathLength="1" stroke="url(#curveInk)" stroke-width="2.5" d="'+Array.from(lut,(y,x)=>(x?'L':'M')+x+' '+(255-y)).join('')+'"/>'+
 points.map(([x,y],i)=>'<circle stroke="#acfcff" stroke-width="1.6" fill="'+(i===selected?'#ffbc81':'#121e35')+'" cx="'+x+'" cy="'+(255-y)+'" r="'+(i===selected?6:4.5)+'"/>').join('');
 $('node').textContent=points[selected].join(' → ');remember();lazyPaint();
}
function svgXY(e,svg){
 const p=svg.createSVGPoint();p.x=e.clientX;p.y=e.clientY;const q=p.matrixTransform(svg.getScreenCTM().inverse());return [round(q.x),round(q.y)];
}
function curveEvents(){
 const svg=$('curve');svg.background=rgbScope();curve();
 svg.onpointerdown=e=>{
   if(!e.isPrimary)return;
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
 points=pts;selected=Math.floor(points.length/2);mode='对比';updateMode();curve();fade();
}
function rig(){
 const {height,angle,ratio}=tools,t=angle*Math.PI/180,r=106;
 const x=150+r*Math.sin(t),y=125+r*Math.cos(t);
 $('rig').innerHTML='<rect width="300" height="265" fill="#111216" rx="12"/>'+
 [44,75,106].map(v=>'<circle cx="150" cy="125" r="'+v+'" fill="none" stroke="#393843" stroke-dasharray="3 4"/>').join('')+
 '<path d="M150 15V235M29 125H271" stroke="#343440"/><path d="M150 125L'+x+' '+y+'M150 125L222 178" stroke="#9a9aaa" stroke-dasharray="4 4"/>'+
 '<g transform="translate('+x+' '+y+') rotate('+(-angle)+')"><path d="M-19 0L0 -106 19 0Z" fill="#ffc1862b"/><rect x="-20" y="-6" width="40" height="12" rx="4" fill="#ffc186"/></g>'+
 '<circle cx="222" cy="178" r="8" fill="#77dfcc"/><circle cx="150" cy="125" r="22" fill="#797e73"/><path d="M144 143l6 9 6-9" fill="#ddd4ff"/>'+
 '<g font-size="11" text-anchor="middle" fill="#d8d8ed"><text x="150" y="258">相机</text><text x="250" y="195" fill="#77dfcc">辅 −'+ratio+' EV</text><text x="150" y="12" fill="#ffc186">主灯 '+angle+'° · 仰角 '+height+'°</text></g>';
 $('lightHint').textContent='拖动琥珀色主灯。以相机为 0°，负角在画面左侧。若水平距离 1.5 m，灯心高于面部 '+(1.5*Math.tan(height*Math.PI/180)).toFixed(2)+' m。辅灯为示意位置，方位按画面亮度估计，仰角和光比为手调。';
}
function rigEvents(){
 const el=$('rig');rig();
 el.onpointerdown=e=>{el.setPointerCapture(e.pointerId);el.onpointermove(e)};
 el.onpointermove=e=>{
   if(!el.hasPointerCapture(e.pointerId))return;
   const [x,y]=svgXY(e,el);
   tools.angle=clamp(round(Math.atan2(x-150,y-125)*180/Math.PI),-150,150);
   $('vangle').textContent=tools.angle+'°';const input=sheet.querySelector('[data-key="angle"]');input.value=tools.angle;input.style.setProperty('--v',100*(tools.angle+150)/300+'%');rig();
 };
}
sheet.oninput=e=>{
 const {key,unit}=e.target.dataset;if(!key)return;
 tools[key]=+e.target.value;e.target.style.setProperty('--v',100*(tools[key]-e.target.min)/(e.target.max-e.target.min)+'%');$('v'+key).textContent=tools[key]+unit;
 if(page===6)return rig();
 if(key==='radius'){drawProfile();profileData();return}
 if(key==='step'||key==='zero'){recalc();zones()}
 if(key==='refine')remember();
 if(key==='opacity'){mode='叠加';updateMode()}
 lazyPaint();
};

sheet.onclick=e=>{
 const k=e.target.closest('button')?.dataset.do;if(!k)return;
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
 if(k==='del'){if(points.length<=2)return toast('至少保留两个点');points.splice(selected,1);selected=Math.max(0,selected-1);return curve()}
 if(k==='read')return $('xmp').click();
 if(k==='ref')return $('ref').click();
 if(k==='group'){refs=photos.map(({name,stats,thumb})=>({name,stats,thumb:thumbClone(thumb)}));change(4);toast('已锁定参考组，可导入另一张底片');return}
 if(k==='clear'){refs=[];return change(4)}
 if(k==='add')return $('files').click();
 if(k==='remove'){photos.splice(active,1);if(!photos.length)photos.push(entry('午后 · 侧光静物',synthetic(),{demo:true}));return loadStudy(Math.min(active,photos.length-1))}
 if(k==='maskSave')return exportView('蒙版');
 if(k.startsWith('mask')){mask=+k.slice(4);mode='蒙版';refresh();fade();return}
 if(k==='rigSave')return download('灯阵.svg','<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 265">'+$('rig').innerHTML+'</svg>','image/svg+xml');
 if(k==='guess'){
   const [l,t,r,b]=box||[0,0,photo.w,photo.h];
   let left=0,right=0;
   for(let y=t;y<b;y++)for(let x=0;x<Math.floor((r-l)/2);x++){
     left+=photo.y[y*photo.w+l+x];right+=photo.y[y*photo.w+r-1-x];
   }
   const v=(right-left)/(right+left||1);
   if(Math.abs(v)<.07)return toast('两侧明暗接近，方向未更新');
   tools.angle=round(Math.sign(v)*(25+45*Math.abs(v)));panel(false);toast('已按较亮一侧估计，请结合鼻影核对');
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
 const c=mode==='原片'?$('raw'):screenCanvas;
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
   const {pts,refine}=fromXmp(await f.text());tools.refine=refine;points=pts;selected=0;remember();change(2);toast('已载入 RGB 点曲线');
 }catch{toast('请使用小于 8 MB、含单条全局 RGB 曲线的 XMP')}
};
function acv(){
 const data=new DataView(new ArrayBuffer(6+points.length*4));data.setUint16(0,4);data.setUint16(2,1);data.setUint16(4,points.length);
 points.forEach(([x,y],i)=>{data.setUint16(6+i*4,y);data.setUint16(8+i*4,x)});
 return data.buffer;
}
function report(){
 return {file:photos[active].name,size:[photo.w,photo.h],box:box||null,zoneEV:tools.step,zero:tools.zero,zones:info.zones,color:info.colors,counts:info.counts,quantiles:[10,50,90].map(info.q),line:{ab,radius:tools.radius,diff:line.diff,width:line.width,peak:line.peak,colors:line.colors},candidates:estimate(info),curve:points,refine:tools.refine,lights:{azimuth:tools.angle,height:tools.height,fillEV:-tools.ratio},style:{refs:refs.map(r=>r.name),tone:tools.tone,strength:tools.strength},series:photos.map(p=>({name:p.name,p50:p.stats.q(50),colors:p.stats.colors,counts:p.stats.counts}))};
}
$('save').onclick=()=>{
 const d=$('exportBox'),view=mode==='对比'?'效果':mode;
 const options=[[view+' · PNG',()=>exportView(view)],['测光与组照数据 · JSON',()=>download('LightScope-测量.json',JSON.stringify(report(),null,2),'application/json')]];
 if(page===2)options.push(['ACR / Lightroom · XMP',()=>download('LightScope.xmp',toXmp(),'application/xml')],['Photoshop 曲线 · ACV',()=>download('LightScope.acv',acv(),'application/octet-stream')]);
 if(page===6)options.push(['灯阵图 · SVG',()=>sheet.querySelector('[data-do=rigSave]').click()]);
 $('downloads').replaceChildren(...options.map(([t,fn],i)=>btn(t,()=>{d.close();fn()},!i?'main':'')));
 const p=document.createElement('p');p.textContent='PNG 按分析图尺寸保存，不含测光线和界面。曲线文件可在曲线页导出。';$('downloads').append(p);d.showModal();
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
