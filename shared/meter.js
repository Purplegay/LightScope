// A full-range sRGB rendering has no superwhite or negative codes.
// Use 256 signal bins. Classify before rounding so fractional luma cannot cross a zone edge.
const ireEdges=[0,2,8,15,24,43,47,54,58,77,84,93,100,101];
const irePaint=['#51284d','#0b6592','#15859e','#46a3a9','#858585','#61b74a','#a2a2a2','#f58075','#cfcfcf','#f2e88d','#ffff00','#ff8b00','#ff0000'];
const ireLabels=['0–2','2–8','8–15','15–24','24–43','43–47','47–54','54–58','58–77','77–84','84–93','93–100','100'];
const ireZones=Uint8Array.from({length:101},(_,i)=>ireEdges.findIndex(v=>v>i)-1);
const codeEdges=ireEdges.map(v=>Math.min(256,Math.ceil(v*255/100)));
const codeZones=Uint8Array.from({length:256},(_,i)=>ireZones[Math.floor(i*100/255)]);
const ireRgb=irePaint.map(s=>s.slice(1).match(/../g).map(h=>parseInt(h,16)));
let meterUnit='IRE',meter;
function ireSignal(p,i){
 const j=i*4,d=p.d;
 return (2126*d[j]+7152*d[j+1]+722*d[j+2])/25500;
}
function evBin(p,i){
 return clamp(Math.floor((ev(p.y[i],tools.zero/100)/tools.step+5.5)*8),0,87);
}
function meterBin(p,i){
 if(meterUnit!=='IRE')return evBin(p,i);
 const v=ireSignal(p,i),z=ireZones[Math.floor(v)];
 return clamp(round(v*255/100),codeEdges[z],codeEdges[z+1]-1);
}
function meterZone(bin){return meterUnit==='IRE'?codeZones[bin]:bin>>3}
function falseRGB(p,i){return (meterUnit==='IRE'?ireRgb:zoneRgb)[meterZone(meterBin(p,i))]}
function measureScope(p,rect=[0,0,p.w,p.h]){
 const [l,t,r,b]=rect,ire=meterUnit==='IRE';
 const bins=new Uint32Array(ire?256:88),colors=ire?irePaint:zoneColors;
 const counts=colors.map(()=>0),edges=ire?codeEdges:Array.from({length:12},(_,i)=>i*8);
 const labels=ire?ireLabels:colors.map((_,i)=>{
   const lo=(i-5.5)*tools.step,hi=lo+tools.step;
   return i===0?'＜ '+hi:i===10?'≥ '+lo:lo+' – '+hi;
 });
 for(let y=t;y<b;y++)for(let i=y*p.w+l;i<y*p.w+r;i++)bins[meterBin(p,i)]++;
 const n=(r-l)*(b-t);
 let sum=0,median=-1;
 bins.forEach((value,i)=>{
   counts[meterZone(i)]+=value;sum+=value;
   if(median<0&&sum>=n/2)median=i;
 });
 return {unit:meterUnit,colors,counts,labels,edges,n,bins,median};
}
function scopeHistogram(){
 const {bins,colors,edges}=meter,max=Math.max(1,...bins),w=bins.length;
 const bars=Array.from(bins,(n,i)=>{
   const h=72*n/max;
   return '<rect x="'+i+'" y="'+(74-h)+'" width="1" height="'+h+'" fill="'+colors[meterZone(i)]+'"/>';
 }).join('');
 const strip=colors.map((c,i)=>'<rect x="'+edges[i]+'" y="78" width="'+(edges[i+1]-edges[i])+'" height="5" fill="'+c+'"/>').join('');
 const ticks=meterUnit==='IRE'?[0,25,50,75,100]:[-5,-2.5,0,2.5,5].map(x=>x*tools.step);
 return '<svg id="meterHist" role="img" aria-label="亮度直方图" viewBox="0 0 '+w+' 84" preserveAspectRatio="none" shape-rendering="crispEdges"><g>'+bars+'</g>'+strip+'</svg><div class="meterTicks">'+ticks.map(t=>'<span>'+t+'</span>').join('')+'</div>';
}
function scopePanel(){
 const ire=meterUnit==='IRE';
 return '<div class="seg meterModes">'+htmlBtn('IRE · 信号亮度','meterIRE',ire)+htmlBtn('EV · 相对中灰','meterEV',!ire)+'</div>'+
 '<div id="meterPlot"></div><div class="row"><h3>亮度分布</h3><small>'+meterUnit+' · '+(box?'选区':'全图')+'面积</small></div><div id="zones"></div>'+
 (ire?'<p>全范围 sRGB 按 0.2126 R′ + 0.7152 G′ + 0.0722 B′ 估算，黑为 0，白为 100 IRE。图例含下限、不含上限，100 单列。照片无法判断低于 0 或高于 100 的信号。</p>':
 range('每档间隔','step',.25,1.5,.25,' EV')+range('中灰','zero',5,50,1,'%')+'<p>线性亮度相对中灰的曝光差。两端包含超出刻度的像素。</p>')+
 range('叠加强度','opacity',0,100,1,'%')+'<p>柱高按像素数线性缩放，分区占比为该档内所有柱子的像素总和占比。通道触顶表示任一 RGB 通道达到 255。</p>';
}
function zones(){
 const {colors,labels,counts,n,median}=meter;
 const p50=meterUnit==='IRE'?(median*100/255).toFixed(1)+' IRE':labels[meterZone(median)]+' EV';
 $('meterPlot').innerHTML='<div class="row"><h3>亮度直方图</h3><small>'+meterUnit+'</small></div>'+scopeHistogram()+
   stats(['全黑',pct(info.black/n)],['中位亮度',p50],['通道触顶',pct(info.clip/n)]);
 $('zones').innerHTML=counts.map((v,i)=>'<div class="meterRow" data-band="'+i+'"><i style="background:'+colors[i]+'"></i><span>'+labels[i]+'</span>'+
   '<div class="meter"><div style="background:'+colors[i]+';width:'+pct(v/n)+'"></div></div><b>'+pct(v/n)+'</b></div>').reverse().join('');
}

const strip=$('scopeBar');
function showStrip(){
 const on=paired?pairView==='伪色':mode==='伪色'||(page===1&&mode==='叠加');
 document.body.classList.toggle('showMeter',on);
 if(!on)return;
 const {colors,labels,unit}=meter;
 strip.innerHTML='<div id="scopeSteps">'+colors.map((c,i)=>{
   const text=unit==='IRE'?ireEdges[i]:(i-5)*tools.step;
   return '<button data-band="'+i+'" title="'+labels[i]+' '+unit+'" aria-label="'+labels[i]+' '+unit+'" style="--ink:'+c+'"><span>'+text+'</span></button>';
 }).join('')+'</div><output id="scopeValue">'+unit+'</output>';
}
function highlightBand(i,reading){
 const value=$('scopeValue');if(!value)return;
 value.textContent=reading||(i==null?meter.unit:meter.labels[i]+' '+meter.unit);
 document.querySelectorAll('#scopeSteps [data-band],#zones [data-band]').forEach(el=>el.classList.toggle('lit',+el.dataset.band===i));
}
function inspectBand(e){
 const band=e.target.closest('[data-band]');
 if(band)highlightBand(+band.dataset.band);
 if(e.target.closest('#meterHist')){
   const x=point(e,$('meterHist'))[0];
   highlightBand(meterZone(Math.min(meter.bins.length-1,Math.floor(x*meter.bins.length))));
 }
}
for(const el of [strip,sheet]){
 for(const event of ['pointerover','pointerdown','focusin'])el.addEventListener(event,inspectBand);
 el.addEventListener('pointerleave',()=>highlightBand(null));
}
sheet.addEventListener('pointermove',e=>{if(e.target.closest('#meterHist'))inspectBand(e)});
function inspectPhoto(e){
 if(!document.body.classList.contains('showMeter')||region||drag||pinch)return;
 const target=paired?e.target:frame;
 if(paired&&target!==$('pairA')&&target!==$('pairB'))return;
 const img=target===$('pairB')?currentRef().img:photo.image;
 const r=target.getBoundingClientRect(),s=Math.min(r.width/img.width,r.height/img.height);
 if(!s)return;
 const x=Math.floor((e.clientX-r.left-r.width/2)/s+img.width/2);
 const y=Math.floor((e.clientY-r.top-r.height/2)/s+img.height/2);
 if(x<0||y<0||x>=img.width||y>=img.height)return highlightBand(null);
 const j=(y*img.width+x)*4,[red,green,blue]=img.data.subarray(j,j+3);
 const light=.2126*lin[red]+.7152*lin[green]+.0722*lin[blue];
 const p={d:img.data.subarray(j,j+3),y:[Math.fround(light)]};
 const v=meterUnit==='IRE'?ireSignal(p,0):ev(p.y[0],tools.zero/100);
 const read=meterUnit==='EV'&&!light?'−∞':(Math.floor(v*100)/100).toFixed(2);
 highlightBand(meterZone(meterBin(p,0)),read+' '+meterUnit);
}
stage.addEventListener('pointermove',inspectPhoto);
stage.addEventListener('pointerdown',inspectPhoto);
stage.addEventListener('pointerleave',()=>highlightBand(null));
