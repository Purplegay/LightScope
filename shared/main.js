
const $=id=>document.getElementById(id),icon=k=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="'+glyph[k]+'"/></svg>';
document.querySelectorAll('[data-i]').forEach(el=>el.innerHTML=icon(el.dataset.i));
const pages=['过渡测量','曝光伪色','曲线推测','主色与暗部','ACR 面板','局部蒙版','灯位图','组照管理','人像测光'];
const sections=[
 ['布光拆解','lamp-desk','LIGHTING',[6,0,...(portrait?[8]:[])]],
 ['色彩拆解','palette','COLOR & TONE',[3,1,5]],
 ['复现教学','blend','STYLE GUIDE',[4,7,2]]
];
const section=()=>sections.findIndex(s=>s[3].includes(page));
if(portrait){
 document.body.classList.add('withAI');
}
const nav=document.querySelector('nav'),aside=document.querySelector('aside'),sheet=$('sheet'),stage=$('stage'),frame=$('frame'),screenCanvas=$('display');
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
// The beam is a small static vector mesh. Only the UI moves, never the source pixels.
function buildBeam(){
 const rows=Array.from({length:17},(_,i)=>{
   const t=i-8;
   const path='M-8 '+(43+t*2)+' C100 '+(43-t*5)+' 140 '+(-12+t*4.5)+' 248 '+(33+t*1.55)+
    ' S378 '+(65-t*5.2)+' 488 '+(26-t*1.7)+' S570 '+(38+t*6)+' 670 '+(36+t*2);
   return '<path d="'+path+'" opacity="'+(.12+.55*(1-Math.abs(t)/9)).toFixed(2)+'"/>';
 });
 $('beam').innerHTML='<svg viewBox="0 -10 650 92" preserveAspectRatio="none" fill="none" stroke="url(#spectrumLine)">'+
   '<g class="ripples">'+rows.slice(0,9).join('')+'</g><g class="ripples reverse">'+rows.slice(9).join('')+'</g>'+
   '<g class="glint" stroke="#e6feff" stroke-width="1.7">'+rows[8]+'</g>'+
   '<g class="spark">'+rows[6]+'</g><g class="spark">'+rows[11]+'</g></svg>';
}
buildBeam();
const motion=$('motion');
let subdued=false,litControl;
function clearLight(){
 if(!litControl)return;
 litControl.classList.remove('litControl');
 litControl=null;
}
document.addEventListener('pointermove',e=>{
 if(subdued||reduced.matches||e.buttons||e.pointerType!=='mouse')return;
 const button=e.target.closest('#sheet button:is(.slideLaunch,.sel),#acrDesk .deskActions button,header button#save,#compare');
 if(button!==litControl)clearLight();
 if(!button||button.disabled)return;
 const r=button.getBoundingClientRect();
 litControl=button;
 button.style.setProperty('--pointer-x',e.clientX-r.left+'px');
 button.style.setProperty('--pointer-y',e.clientY-r.top+'px');
 button.classList.add('litControl');
},{passive:true});
document.addEventListener('pointerleave',clearLight);
document.addEventListener('pointerdown',clearLight);
window.addEventListener('blur',clearLight);
try{subdued=localStorage.getItem('lightScope.motion')==='off'}catch{}
function syncMotion(){
 const running=!subdued&&!reduced.matches;
 if(!running)clearLight();
 document.documentElement.classList.toggle('still',!running);
 motion.setAttribute('aria-pressed',String(running));
 motion.title=reduced.matches?'系统已启用减少动态效果':running?'关闭流光动效':'开启流光动效';
 motion.disabled=reduced.matches;
}
motion.onclick=()=>{
 subdued=!subdued;syncMotion();
 try{localStorage.setItem('lightScope.motion',subdued?'off':'on')}catch{}
};
reduced.addEventListener('change',syncMotion);syncMotion();
let timer,renderId,frozen=false;
function toast(t){$('note').textContent=t;$('note').className='visible';clearTimeout(timer);timer=setTimeout(()=>$('note').className='',2600)}
function animate(el,frames,ms=320){if(!subdued&&!reduced.matches)el.animate(frames,{duration:ms,easing:'cubic-bezier(.2,.78,.24,1)'})}
function btn(text,fn,cls=''){
 const el=document.createElement('button');el.innerHTML=text;el.onclick=fn;el.className=cls;return el;
}
function htmlBtn(label,action,on=false){return '<button data-do="'+action+'" class="'+(on?'sel':'')+'">'+label+'</button>'}
function stats(...items){return '<div class="stats">'+items.map(([a,b,c=''])=>'<div class="stat"><small>'+a+'</small><strong class="'+c+'">'+b+'</strong></div>').join('')+'</div>'}
const fmt=v=>v==null?'—':(v>0?'+':'')+v.toFixed(2),pct=v=>(v*100).toFixed(1)+'%',px=v=>v==null?'—':v.toFixed(1)+' px';
const tools={step:1,zero:18,radius:3,opacity:85,refine:0,strength:70,tone:65,relight:70,angle:-45,height:35,ratio:2};
let photos=[],active=0,page=6,mode='原片',photo,info,line,box,region=false,ab,split=.5,drag,points,refs=[],mask=0,selected=4;
const modes=()=>page===3?['原片','暗部','灰度']:page===4&&!refs.length?['原片']:page===8?portrait.modes():['原片',...({1:['伪色','叠加'],2:['效果','对比'],4:['效果','对比'],5:['蒙版','叠加']}[page]||['伪色','灰度'])];
function selectPage(i){
 if(i!==4&&['迁移预览','对比','ACR 试看'].includes(pairView))pairView='原图';
 page=i;region=false;paired=!!refs.length&&(i===4||(paired&&[3,6].includes(i)));mode=({1:'伪色',2:'对比',5:'蒙版',8:'定位'})[page]||'原片';
 aside.scrollTop=0;position();
}
function change(i){
 selectPage(i);refresh(true);fade();
}
function position(resize=false){
 const b=nav.querySelectorAll('button')[section()],slider=$('slider');
 nav.querySelectorAll('button').forEach(el=>{el.classList.toggle('active',el===b);el.setAttribute('aria-pressed',el===b)});
 if(resize)slider.style.transition="none";
 Object.assign(slider.style,{transform:'translate('+b.offsetLeft+'px,'+b.offsetTop+'px)',width:b.offsetWidth+'px',height:b.offsetHeight+'px'});
 if(resize){void slider.offsetWidth;slider.style.transition=''}
}
sections.forEach(([title,k,,tabs])=>{
 const b=btn('<i>'+icon(k)+'</i><span>'+title+'</span>',()=>change(tabs[0]));
 b.title=title;b.setAttribute('aria-label',title);nav.append(b);
});
$('compare').onclick=()=>togglePair();
$('swapAB').onclick=()=>swapPair();
$('clearRefs').onclick=()=>{setRefs([]);change(page)};
function fade(){if(mode!=='原片')animate(screenCanvas,[{opacity:0},{opacity:1}]);animate($('overlay'),[{opacity:0},{opacity:1}])}
let zoom=1,panX=0,panY=0,pinch=null,prior;
const touches=new Map();
function distance(){const [a,b]=touches.values();return [Math.hypot(a.x-b.x,a.y-b.y),(a.x+b.x)/2,(a.y+b.y)/2]}
function resetView(){zoom=1;panX=panY=0;fit()}
function fit(){
 const s=zoom*Math.min(stage.clientWidth/photo.w,stage.clientHeight/photo.h);
 const maxX=Math.max(0,(photo.w*s-stage.clientWidth)/2),maxY=Math.max(0,(photo.h*s-stage.clientHeight)/2);
 panX=clamp(panX,-maxX,maxX);panY=clamp(panY,-maxY,maxY);
 frame.style.transform='translate('+panX+'px,'+panY+'px)';
 $('dims').textContent=photo.w+' × '+photo.h+(photos[active].scaled?'  · 缩图':'');
 $('fit').textContent=zoom>1?zoom.toFixed(1)+'×':'适应';
 $('smaller').disabled=zoom<=1;
 $('larger').disabled=zoom>=6;
 frame.style.width=photo.w*s+'px';frame.style.height=photo.h*s+'px';overlay();position(true);
}

function overlay(){
 const w=frame.clientWidth,h=frame.clientHeight;if(!w||!h)return;
 const xy=([x,y])=>[x*w/photo.w,y*h/photo.h];
 let s='';
 const overlay=$('overlay');
 screenCanvas.style.clipPath=(mode==='对比'||acrDesk.active())?'inset(0 0 0 '+(100*split)+'%)':'none';
 if(mode==='对比'||acrDesk.active()){
   const x=w*split,y=h*.79-panY-(h-stage.clientHeight>0?(h-stage.clientHeight)*.29:0);
   s='<path d="M'+x+' 0v'+h+'" stroke="white" stroke-width="1.6"/><g transform="translate('+x+' '+y+')"><circle r="17" fill="#b9f8ff"/><path d="M-4 -5l-5 5 5 5M4 -5l5 5 -5 5" fill="none" stroke="#282435" stroke-width="2"/></g>';
   if(w>155)s+='<g fill="white" font-size="12"><text x="12" y="22">原片</text><text x="'+(w-37)+'" y="22">'+(acrDesk.active()?'ACR':'效果')+'</text></g>';
 }
 if(box){
   const [x,y]=xy(box),[r,b]=xy(box.slice(2));
   s+='<path d="M0 0H'+w+'V'+h+'H0Z M'+x+' '+y+'H'+r+'V'+b+'H'+x+'Z" fill="#0005" fill-rule="evenodd"/><rect x="'+x+'" y="'+y+'" width="'+(r-x)+'" height="'+(b-y)+'" stroke="#90edff" stroke-dasharray="6 4" fill="none"/>';
 }
 if(page===0&&!region){
   const [[x,y],[u,v]]=ab.map(xy);
   s+='<path d="M'+x+' '+y+'L'+u+' '+v+'" stroke="white" stroke-width="1.25" stroke-dasharray="4 3"/>';
   for(const [a,b,c,t] of [[x,y,'#ffc186','A'],[u,v,'#77dfcc','B']]){
     s+='<g transform="translate('+a+' '+b+')"><circle r="11" stroke="#ffffffab" fill="'+c+'"/><text y="4" text-anchor="middle" font-size="12" font-weight="700" fill="#161419">'+t+'</text></g>';
   }
 }
 if(page===8&&mode==='定位'&&!region)s+=portrait.overlay(w,h);
 overlay.innerHTML=s;
}
function migratedPixels(){
 return migration.render();
}
function paint(){
 cancelAnimationFrame(renderId);
 const unprocessed=mode==='原片'||mode==='定位'||(page===8&&!portrait.ready());
 screenCanvas.style.visibility=unprocessed?'hidden':'visible';
 overlay();
 if(unprocessed)return;
 if(mode==='暗部'){screenCanvas.getContext('2d').putImageData(markPixels(photo.image,'暗部'),0,0);return}
 if(acrDesk.active()){screenCanvas.getContext('2d').drawImage(acrDesk.allOff()?$('raw'):acrDesk.pixels(),0,0,photo.w,photo.h);return}
 if(page===4){screenCanvas.getContext('2d').putImageData(migratedPixels(),0,0);return}
 const {w,h,d,y,k}=photo,out=new ImageData(w,h),data=out.data,lut=table(points);
 const amt=tools.refine/100,a=mode==='叠加'?(page===8?portrait.opacity:tools.opacity)/100:1;
 const maskRGB=page===8?portrait.overlayRGB():[177,141,255];
 for(let i=0,j=0;i<k.length;i++,j+=4){
   const code=k[i];
   if(mode==='伪色'||page===1){
     const c=falseRGB(photo,i);
     for(let f=0;f<3;f++)data[j+f]=d[j+f]*(1-a)+c[f]*a;
   }else if(page===2){
     const hi=Math.max(d[j],d[j+1],d[j+2]);
     for(let f=0;f<3;f++){
       const v=d[j+f];data[j+f]=amt*lut[v]+(1-amt)*(hi?round(v*lut[hi]/hi):lut[0]);
     }
   }else if(page===5||page===8){
     const m=page===8?portrait.alpha(i):maskValue(i,code,j);
     if(mode==='蒙版')data[j]=data[j+1]=data[j+2]=255*m;
     else for(let f=0;f<3;f++)data[j+f]=d[j+f]*(1-a*m)+maskRGB[f]*a*m;
   }else data[j]=data[j+1]=data[j+2]=code;
   data[j+3]=255;
 }
 screenCanvas.getContext('2d').putImageData(out,0,0);
}
function lazyPaint(){cancelAnimationFrame(renderId);renderId=requestAnimationFrame(paint)}
function updateMode(){
 updateStudyStatus();
 acrDesk.syncView();
 document.body.classList.toggle('paired',paired);
 $('compare').setAttribute('aria-pressed',String(paired));
 $('refActions').hidden=!(paired||page===4&&refs.length);
 const edited=!!currentStudy()?.crop;
 $('cropA').textContent=edited?'调整裁切':'裁切';
 $('cropA').classList.toggle('sel',edited);
 const cropped=!!currentRef()?.crop;
 $('cropB').textContent=cropped?'调整裁切':'裁切参考图';
 $('cropB').classList.toggle('sel',cropped);
 $('compare').title=paired?'返回单图':'双图对比';
 $('compare').setAttribute('aria-label',$('compare').title);
 $('compare').querySelector('span').textContent=$('compare').title;
 const choices=paired?['原图','暗部','伪色',...(page===4?['迁移预览','对比']:[])]:modes();
 $('modes').replaceChildren(...choices.map(m=>btn(page===4&&m==='对比'?'前后对比':page===4&&m==='效果'?'迁移预览':m,()=>{
   if(paired){pairView=m;updateMode();return}
   paired=false;mode=m;updateMode();paint();fade();
 },(paired?pairView:mode)===m?'active':'')));
 if(paired)drawPair();
 else clearPairSplit();
 if(page===4)acrDesk.sync();
 showStrip();
 $('roi').classList.toggle('active',region||!!box);
 $('roi').title=box?'清除选区':'拖出分析范围';
 $('hint').textContent=acrDesk.pointHint()||(acrDesk.active()?'左侧原片 · 右侧 ACR 本地模拟':paired?(pairView==='对比'?'拖动 A 图分割线 · B 图保持参考':pairView==='迁移预览'?(currentRef()?.crop?'A 迁移效果 · B 已裁切':'A 迁移效果 · B 参考原图'):pairView==='暗部'?'蓝色标记灰度低于 64 的区域':'双图 · 保持原比例'):region?'拖出分析范围':page===8?'框选可单独识别一张脸':mode==='对比'?'左右拖动 · 比较效果':page===0?'拖动端点或重新划线':box?'点击选区按钮清除':'拖入照片 · 支持多选');
}
function recalc(){
 info=analyze(photo,box,tools.step,tools.zero/100);
 study=box?signature(photo,info,box):currentStudy().study;
 resetRigForStudy();
 meter=measureScope(photo,box);
 const levels=$('levels'),size=meter.bins.length;
 const bins=Array.from({length:48},(_,i)=>{
   const group=meter.bins.slice(Math.floor(i*size/48),Math.floor((i+1)*size/48));
   return group.reduce((sum,n)=>sum+n,0)/group.length;
 });
 const max=Math.max(...bins,1);
 const bars=bins.map((n,i)=>'<rect x="'+(i*3)+'" y="'+(29-27*n/max)+'" width="2" height="'+(27*n/max)+'" rx=".7"/>').join('');
 levels.innerHTML='<svg viewBox="0 0 144 32" aria-hidden="true"><g fill="url(#spectrumLine)">'+bars+'</g></svg>'+
   '<span>'+(box?'选区':'全图')+'亮度 <b>'+meterUnit+' · P50 '+(meterUnit==='IRE'?(meter.median*100/255).toFixed(1):meter.labels[meterZone(meter.median)])+'</b></span>';
 levels.onclick=()=>change(1);
}
function refresh(enter=false){updateMode();drawProfile();paint();panel(enter)}
function drawProfile(){
 line=profile(photo,ab,tools.radius);

}
function plot(mobile){
 const w=mobile?320:680,h=mobile?93:108;
 const path=line.ys.map((v,i)=>(i?'L':'M')+(i*w/(line.ys.length-1)).toFixed(1)+' '+(h-17-enc(v)*(h-21)/255).toFixed(1)).join('');
 const id=mobile?'small':'large';
 const stops=Array.from({length:39},(_,i)=>'<stop offset="'+i/38+'" stop-color="'+hex(line.colors[round(i*(line.colors.length-1)/38)])+'"/>').join('');
 return '<svg viewBox="0 0 '+w+' '+h+'" preserveAspectRatio="none"><defs><linearGradient id="traceInk" gradientUnits="userSpaceOnUse" x2="'+w+'" href="#spectrumLine"/><linearGradient id="'+id+'">'+stops+'</linearGradient><linearGradient id="'+id+'fill" x2="0" y2="1"><stop stop-color="#50e5ff" stop-opacity=".34"/><stop offset="1" stop-color="#c3b6ff" stop-opacity="0"/></linearGradient></defs>'+
 [0,.25,.5,.75,1].map(n=>'<path stroke="#ffffff16" d="M0 '+(4+n*(h-21))+'H'+w+' M'+(n*w)+' 4V'+(h-17)+'"/>').join('')+
 '<path d="'+path+'V'+(h-17)+'H0Z" fill="url(#'+id+'fill)"/><path d="'+path+'" class="traceLine" stroke="url(#traceInk)" stroke-width="1.65" vector-effect="non-scaling-stroke" fill="none"/><rect width="'+w+'" height="10" y="'+(h-10)+'" rx="3" fill="url(#'+id+')"/></svg>';
}
function point(e,el=frame){
 const r=el.getBoundingClientRect();
 return [clamp((e.clientX-r.left)/r.width),clamp((e.clientY-r.top)/r.height)];
}
const pairSplit=$('pairSplit');
let pairEffect=null;
function pairSplitActive(){return paired&&page===4&&pairView==='对比'}
function pairMigration(){return pairSplitActive()||paired&&page===4&&pairView==='迁移预览'}
function clearPairSplit(){pairEffect=null;pairSplit.hidden=true}
function layoutPairSplit(){
 if(!pairEffect||!pairSplitActive())return;
 // Only the contained photo responds to dragging, excluding the letterbox.
 const canvas=$('pairA'),r=canvas.getBoundingClientRect(),host=$('duo').getBoundingClientRect();
 const scale=Math.min(r.width/canvas.width,r.height/canvas.height);
 const w=canvas.width*scale,h=canvas.height*scale;
 Object.assign(pairSplit.style,{width:w+'px',height:h+'px',
   left:r.left-host.left+(r.width-w)/2+'px',top:r.top-host.top+(r.height-h)/2+'px'});
 pairSplit.hidden=!scale;
}
const pairResize=new ResizeObserver(layoutPairSplit);
pairResize.observe($('pairA'));pairResize.observe($('duo'));
function paintPairSplit(position){
 if(!pairEffect||!pairSplitActive())return;
 split=clamp(position,.02,.98);
 const ctx=$('pairA').getContext('2d'),{width:w,height:h}=pairEffect,cut=Math.round(w*split);
 ctx.putImageData(photo.image,0,0,0,0,cut,h);
 ctx.putImageData(pairEffect,0,0,cut,0,w-cut,h);
 drawPairBox(ctx,w);
 pairSplit.style.setProperty('--cut',split*100+'%');
 pairSplit.setAttribute('aria-valuenow',Math.round(split*100));
}
pairSplit.onpointerdown=e=>{
 if(!e.isPrimary||e.button!==0)return;
 e.preventDefault();pairSplit.setPointerCapture(e.pointerId);
 paintPairSplit(point(e,pairSplit)[0]);
};
pairSplit.onpointermove=e=>{
 if(pairSplit.hasPointerCapture(e.pointerId))paintPairSplit(point(e,pairSplit)[0]);
};
pairSplit.onkeydown=e=>{
 const value={ArrowLeft:split-.01,ArrowRight:split+.01,Home:.02,End:.98}[e.key];
 if(value===undefined)return;
 e.preventDefault();e.stopPropagation();paintPairSplit(value);
};
function coord(e){const [x,y]=point(e);return [round(x*(photo.w-1)),round(y*(photo.h-1))]}
frame.onpointerdown=e=>{
 if(drag)return;
 if((hand||e.button===1)&&zoom>1){
   e.preventDefault();drag={pan:true,x:e.clientX-panX,y:e.clientY-panY,id:e.pointerId};frame.setPointerCapture(drag.id);return;
 }
 if(e.button!==0)return;
 if(acrDesk.takeSample(e,frame))return;
 const [x,y]=coord(e);
 if(region)drag={start:[x,y]};
 else if(page===8&&mode==='定位')return portrait.adjust([x,y]);
 else if(mode==='对比'||acrDesk.active())drag={compare:true};
 else if(page===0){
   const dist=ab.map(([a,b])=>Math.hypot(x-a,y-b)*frame.clientWidth/photo.w);
   if(Math.min(...dist)>30){drag={idx:1};ab[0]=[x,y]}
   else drag={idx:dist[0]<dist[1]?0:1};
 }else return;
 drag.id=e.pointerId;frame.setPointerCapture(drag.id);move(e);
};
function move(e){
 if(!drag||e.pointerId!==drag.id)return;
 if(drag.pan){panX=e.clientX-drag.x;panY=e.clientY-drag.y;fit();return}
 const [x,y]=coord(e);
 if(drag.start){
   const [l,t]=drag.start;box=[Math.min(l,x),Math.min(t,y),Math.max(l,x)+1,Math.max(t,y)+1];
 }else if(drag.compare)split=clamp(point(e)[0],.02,.98);
 else {ab[drag.idx]=[x,y];drawProfile();profileData()}
 overlay();
}
frame.onpointermove=move;
frame.onlostpointercapture=e=>{
 if(!drag||e.pointerId!==drag.id)return;
 drag=null;
 if(region&&box){region=false;if(box&&(box[2]-box[0]<3||box[3]-box[1]<3))box=undefined;recalc();refresh()}
};
$('roi').onclick=()=>{if(box){box=undefined;region=false;recalc();refresh()}else{region=!region;updateMode();overlay();if(region)toast('在照片上拖出矩形，再次点击可取消')}};
$('full').onclick=()=>{const f=document.body.classList.toggle('focus');$('full').innerHTML='<i>'+icon(f?'shrink':'maximize')+'</i>';fit();animate(frame,[{opacity:.4},{opacity:1}])};

function loadStudy(i,{lighting=false,swap=false}={}){
 const match=refs.indexOf(photos[i]);
 if(match>=0&&photos[active]!==photos[i]){
   // Only an explicit A/B swap should move the previous A into the reference set.
   if(swap)refs[match]=photos[active];
   else{
     refs=refs.filter(f=>f!==photos[i]);
     referenceIndex=clamp(referenceIndex-Number(match<referenceIndex),0,Math.max(0,refs.length-1));
     if(!refs.length){paired=false;pairView='原图';mode='原片'}
   }
   activeRefSet=-1;
 }
 migration.invalidate();
 if(lighting)selectPage(6);
 active=i;
 if(page===8)mode='定位';
 const f=studyView(photos[i]);
 photo=prepare(f.img);box=undefined;region=false;ab=f.ab||[[.345,.45],[.629,.45]].map(([x,y])=>[round(x*photo.w),round(y*photo.h)]);
 f.ab=ab;points=f.points||X.map(x=>[x,x]);selected=clamp(4,0,points.length-1);
 tools.refine=f.refine||0;
 $('filename').textContent=f.name;

 for(const c of [$('raw'),screenCanvas]){c.width=photo.w;c.height=photo.h}
 $('raw').getContext('2d').putImageData(f.img,0,0);
 if(typeof gridSplitter!=='undefined')gridSplitter.inspect(photo.image);
 const tray=$('tray');tray.replaceChildren();
 photos.forEach((f,j)=>{
   const b=btn('',()=>{if(j!==active)loadStudy(j);else showGallery()},j===active?'active':'');b.title=f.name;b.setAttribute('aria-label',f.name);
   b.append(studyView(f).thumb);if(j===active&&photos.length>1)b.dataset.count=photos.length;tray.append(b);
 });
 let plus=btn('<i>'+icon('plus')+'</i>',()=>$('files').click());plus.title='向组照添加照片';plus.setAttribute('aria-label',plus.title);tray.append(plus);
 const t=document.createElement('span');t.className='text';t.style.whiteSpace='nowrap';t.textContent=photos.length>1?(active+1)+' / '+photos.length:f.demo?'内置示例':'1 / 1';tray.append(t);
 tray.children[active].scrollIntoView({block:'nearest',inline:'nearest'});
 recalc();resetView();refresh(true);
 if(lighting)aside.scrollTop=0;
 animate(frame,[{opacity:.2,transform:'scale(.984)'},{opacity:1,transform:'none'}]);
}
function entry(name,img,extra={}){
 const p=prepare(img),thumb=document.createElement('canvas'),src=document.createElement('canvas');
 src.width=p.w;src.height=p.h;src.getContext('2d').putImageData(img,0,0);
 const s=108/Math.max(p.w,p.h);
 thumb.width=Math.max(1,round(p.w*s));thumb.height=Math.max(1,round(p.h*s));
 thumb.getContext('2d').drawImage(src,0,0,thumb.width,thumb.height);
 src.width=1;
 const stats=analyze(p);return {name,img,thumb,stats,study:signature(p,stats),...extra};
}
async function decode(file,limit){
 const url=URL.createObjectURL(file),img=new Image();
 try{
   img.src=url;await img.decode();
   const c=document.createElement('canvas'),s=Math.min(1,limit/Math.max(img.naturalWidth,img.naturalHeight));
   c.width=Math.max(1,round(img.naturalWidth*s));c.height=Math.max(1,round(img.naturalHeight*s));
   const ctx=c.getContext('2d');ctx.fillStyle='#000';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(img,0,0,c.width,c.height);
   const result=ctx.getImageData(0,0,c.width,c.height);c.width=1;
   return entry(file.name,result,{scaled:s<1});
 } finally {URL.revokeObjectURL(url);img.src=''}
}
async function importImages(files,reference=false){
 if(frozen||!files.length)return;
 const keep=photos.filter(f=>!f.demo),max=reference?12:12-keep.length;
 if(max<1){toast('已满 12 张，请在「组照管理」中移除照片');return}
 const list=Array.from(files).slice(0,max),batch=[];
 frozen=true;
 try{
   for(let i=0;i<list.length;i++){
     toast('正在读取 '+(i+1)+' / '+list.length);
     try{batch.push(await decode(list[i],reference?900:matchMedia('(max-width:840px)').matches?1440:2048))}catch{}
   }
   if(!batch.length){toast('浏览器无法解码，请改用 JPG、PNG 或 WebP');return}
   if(reference){
     if(typeof pendingNewSet!=='undefined'&&pendingNewSet){pendingNewSet=false;saveRefSet(batch)}
     else setRefs(batch);
     change(4);
   }
   else{
     photos=keep.concat(batch);
     loadStudy(keep.length,{lighting:page===6});
   }
   toast('已读取 '+batch.length+' 张'+(files.length>batch.length?'，跳过 '+(files.length-batch.length)+' 张（格式或数量限制）':''));
 }finally{frozen=false}
}
$('open').onclick=()=>$('files').click();
for(const id of ['files','ref'])$(id).onchange=e=>{importImages(e.target.files,id==='ref');e.target.value=''};
window.ondragover=e=>e.preventDefault();
window.ondrop=e=>{e.preventDefault();const files=Array.from(e.dataTransfer.files),file=files.find(f=>/\.(cube|vlt|json|xmp)$/i.test(f.name));if(file&&files.length>1)return toast("请单独拖入一个风格文件");if(file)readLens(file);else importImages(files)};
window.onkeydown=e=>{if(e.key==='Escape'&&document.body.classList.contains('focus')&&!document.querySelector('dialog[open]'))$('full').click()};

$('fit').onclick=resetView;
function zoomBy(k){
 const z=clamp(zoom*k,1,6);
 panX*=z/zoom;panY*=z/zoom;zoom=z;fit();
}
$('larger').onclick=()=>zoomBy(1.5);
$('smaller').onclick=()=>zoomBy(1/1.5);
$('precision').onclick=()=>{
 const {w,h}=photo;
 $('detailsBody').innerHTML='<div class="spectrum"></div>'+
 [['分析图',w+' × '+h+' px'],['工作色彩空间','sRGB'],['每通道采样','8 位 · 256 级'],['线性亮度计算','32 位浮点'],['曲线输入 / 输出','0 – 255'],['PNG 导出','8 位 / 通道']].map(([k,v])=>'<div class="row">'+k+'<b>'+v+'</b></div>').join('')+
 '<p>这里显示光谱暗房的分析精度。原文件位深与 Photoshop 文档设置可能不同。'+(photos[active].scaled?'当前为缩图，导出的像素尺寸与分析图一致。':'')+'</p><p>保留 16 位原片修图时，可在「复现教学 → 曲线推测」中导出 XMP 或 ACV，把节点应用到原片。</p>';
 $('details').showModal();
};
stage.addEventListener('wheel',e=>{
 if(paired||e.ctrlKey||e.metaKey)return;
 e.preventDefault();const old=zoom,z=clamp(zoom*Math.exp(-e.deltaY*.0015),1,6);
 const r=stage.getBoundingClientRect();
 panX=panX*z/old+(e.clientX-r.left-r.width/2)*(1-z/old);
 panY=panY*z/old+(e.clientY-r.top-r.height/2)*(1-z/old);
 zoom=z;fit();
},{passive:false});
let hand=false;
window.addEventListener('keydown',e=>{
 if(e.code==='Space'&&!e.target.closest('input,button,dialog')){e.preventDefault();hand=true;frame.classList.add('hand')}
});
function releaseHand(){hand=false;frame.classList.remove('hand')}
window.addEventListener('keyup',e=>{if(e.code==='Space')releaseHand()});
window.addEventListener('blur',releaseHand);

stage.addEventListener('pointerdown',e=>{
 if(paired||e.pointerType!=='touch'||e.target===$('dims'))return;
 if(!touches.size)prior={ab:ab.map(p=>[...p]),box,split};
 touches.set(e.pointerId,{x:e.clientX,y:e.clientY});
 if(touches.size!==2)return;
 e.stopPropagation();
 const r=stage.getBoundingClientRect();
 const [d,x,y]=distance();
 pinch={d:Math.max(d,1),x,y,cx:r.left+r.width/2,cy:r.top+r.height/2,panX,panY,zoom};
 drag=null;ab=currentStudy().ab=prior.ab;box=prior.box;split=prior.split;
 drawProfile();if(page===0)profileData();overlay();
 for(const id of touches.keys())stage.setPointerCapture(id);
},true);
stage.addEventListener('pointermove',e=>{
 if(!touches.has(e.pointerId))return;
 touches.set(e.pointerId,{x:e.clientX,y:e.clientY});
 if(!pinch||touches.size!==2)return;
 const p=pinch,[d,x,y]=distance();
 zoom=clamp(p.zoom*d/p.d,1,6);
 panX=x-p.cx-(p.x-p.cx-p.panX)*zoom/p.zoom;
 panY=y-p.cy-(p.y-p.cy-p.panY)*zoom/p.zoom;
 fit();
},true);
for(const event of ['pointerup','pointercancel'])window.addEventListener(event,e=>{
 touches.delete(e.pointerId);if(touches.size<2)pinch=null;
},true);

function peek(on){
 frame.classList.toggle('peeking',on);
 $('peek').classList.toggle('active',on);
}
$('peek').onpointerdown=e=>{$('peek').setPointerCapture(e.pointerId);peek(true)};
$('peek').onlostpointercapture=()=>peek(false);
$('peek').onkeydown=e=>{if(e.key==='Enter'||e.code==='Space')peek(true)};
$('peek').onkeyup=$('peek').onblur=()=>peek(false);
window.addEventListener('blur',()=>peek(false));

function showGallery(){
 const dialog=$('gallery');
 const controls=photos.map((f,j)=>{
   const b=btn('',()=>{dialog.close();if(active!==j)loadStudy(j)},j===active?'sel':'');
   const label=document.createElement('span');label.textContent=f.name;b.append(thumbClone(studyView(f).thumb),label);
   return b;
 });
 if(photos.length<12)controls.push(btn('<i>'+icon('image-plus')+'</i>添加照片',()=>{dialog.close();$('files').click()}));
 $('thumbnails').replaceChildren(...controls);dialog.showModal();
}
