// A and B keep independent views, keyed by the original gallery item.
const referenceCrops=new WeakMap();
const referenceView=item=>referenceCrops.get(item)||item;

// Detect an inset rectangular print, allowing a small caption in the
// surrounding paper. Require four dense straight edges to distinguish a
// print from a white background, a bright floor or a single light source.
const printBounds=new WeakMap();
function printFrame(img){
 if(printBounds.has(img))return printBounds.get(img);
 const {width:w,height:h,data}=img;
 const inside=(x,y)=>{
   const j=4*(x+w*y);
   return Math.min(data[j],data[j+1],data[j+2])<245;
 };
 function find(){
   if(Math.min(w,h)<48)return null;
   const mx=Math.max(2,Math.floor(w*.015)),my=Math.max(2,Math.floor(h*.015));
   // Reject normal edge-to-edge photographs before scanning all pixels.
   let hits=0;
   for(let i=0;i<32;i++){
     const x=Math.floor(i*w/32),y=Math.floor(i*h/32);
     hits+=inside(x,0)+inside(x,h-1)+inside(0,y)+inside(w-1,y);
   }
   if(hits>3)return null;
   const rows=new Uint32Array(h),cols=new Uint32Array(w);
   for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(inside(x,y)){rows[y]++;cols[x]++}
   const denseRow=n=>n>w*.2,denseCol=n=>n>h*.2;
   const l=cols.findIndex(denseCol),r=cols.findLastIndex(denseCol)+1;
   const t=rows.findIndex(denseRow),b=rows.findLastIndex(denseRow)+1;
   if(l<mx||t<my||w-r<mx||h-b<my||r-l<w*.35||b-t<h*.35)return null;
   // Resampling can leave a partially covered outer row. Validate the
   // straight edges just inside that fringe without cutting it off.
   const fringe=clamp(Math.ceil(Math.min(w,h)*.002),1,4);
   for(let d=fringe;d<fringe+3;d++){
     if(Math.min(cols[l+d],cols[r-1-d])<(b-t)*.58||
        Math.min(rows[t+d],rows[b-1-d])<(r-l)*.58)return null;
   }
   let marks=0;
   for(let x=0;x<w;x++)if(x<l-fringe||x>=r+fringe)marks+=cols[x];
   for(let y=0;y<h;y++)if(y<t-fringe||y>=b+fringe)marks+=rows[y];
   return marks<.004*(w*h-(r-l)*(b-t))?[l,t,r,b]:null;
 }
 const result=find();printBounds.set(img,result);return result;
}
const studyCrops=new WeakMap();
const studyView=item=>studyCrops.get(item)||item;
const currentStudy=()=>studyView(photos[active]);
function lightingMask(area){
 const mask=depthLight?.grid?.(photo,area)?.printMask||portrait?.segMasks?.();
 return reliableLightMask(mask)?mask:null;
}
function lightingRect(){
 return box||(currentStudy()?.crop?null:printFrame(photo.image));
}

// Suggest only contiguous near-white rows/columns touching the outside.
function whiteMargins(img){
 const {data,width:w,height:h}=img,frame=printFrame(img);
 if(frame)return [frame[0],frame[1],w-frame[2],h-frame[3]];
 function scan(start,step,across,length,depth){
   for(let d=0;d<depth;d++){
     let misses=0;
     for(let i=0,j=4*(start+step*d);i<length;i++,j+=4*across){
       if(Math.min(data[j],data[j+1],data[j+2])<245&&++misses>length*.008)return d;
     }
   }
   return depth;
 }
 const l=scan(0,1,w,h,w),t=scan(0,w,1,w,h);
 const r=scan(w-1,-1,w,h,w),b=scan(w*(h-1),-w,1,w,h);
 if(w-l-r<Math.min(8,w)||h-t-b<Math.min(8,h))return null;
 return l+t+r+b?[l,t,r,b]:null;
}

const openCrop=(()=>{
 const dialog=$('cropDialog'),canvas=$('cropCanvas'),image=$('cropImage'),rect=$('cropRect');
 const ctx=canvas.getContext('2d'),hint=$('cropHint');
 let source,w,h,margins,gesture,isRef;
 const item=()=>isRef?refSource():photos[active];
 const inputs=['左','上','右','下'].map((title,i)=>{
   const label=document.createElement('label'),input=document.createElement('input');
   input.type='number';input.inputMode='numeric';input.min=0;
   input.oninput=()=>{
     if(!Number.isFinite(input.valueAsNumber))return;
     margins[i]=clamp(round(input.valueAsNumber),0,+input.max);
     render(i);
   };
   input.onchange=input.onblur=()=>render();
   label.append(title,input);$('cropMargins').append(label);
   return input;
 });
 for(const dir of ['nw','n','ne','e','se','s','sw','w']){
   const handle=document.createElement('i');
   handle.dataset.dir=dir;
   handle.style.cssText='left:'+(dir.includes('w')?0:dir.includes('e')?100:50)+'%;top:'+(dir.includes('n')?0:dir.includes('s')?100:50)+'%;cursor:'+dir+'-resize';
   rect.append(handle);
 }
 function limit(i){return Math.max(0,(i%2?h:w)-8)}
 function render(editing=-1){
   const [l,t,r,b]=margins;
   Object.assign(rect.style,{left:100*l/w+'%',top:100*t/h+'%',right:100*r/w+'%',bottom:100*b/h+'%'});
   $('cropSize').textContent=(w-l-r)+' × '+(h-t-b)+' px';
   inputs.forEach((input,i)=>{
     input.max=limit(i)-margins[i^2];
     if(editing!==i||input.valueAsNumber!==margins[i])input.value=margins[i];
   });
 }
 image.onpointerdown=e=>{
   if(gesture||e.button!==0)return;
   e.preventDefault();
   const bounds=image.getBoundingClientRect();
   const dir=e.target.dataset.dir||(e.target===rect&&margins.some(Boolean)?'move':'draw');
   gesture={id:e.pointerId,dir,start:margins.slice(),x:e.clientX,y:e.clientY,bounds};
   image.setPointerCapture(e.pointerId);
 };
 image.onpointermove=e=>{
   if(gesture?.id!==e.pointerId)return;
   const {dir,start,x,y,bounds}=gesture;
   const dx=round((e.clientX-x)*w/bounds.width),dy=round((e.clientY-y)*h/bounds.height);
   const [l,t,r,b]=start;
   if(dir==='move'){
     const u=clamp(dx,-l,r),v=clamp(dy,-t,b);
     margins=[l+u,t+v,r-u,b-v];
   }else if(dir==='draw'){
     const x0=clamp(round((x-bounds.left)*w/bounds.width),0,w),y0=clamp(round((y-bounds.top)*h/bounds.height),0,h);
     const x1=clamp(x0+dx,0,w),y1=clamp(y0+dy,0,h);
     if(Math.abs(x1-x0)<8||Math.abs(y1-y0)<8)return;
     margins=[Math.min(x0,x1),Math.min(y0,y1),w-Math.max(x0,x1),h-Math.max(y0,y1)];
   }else{
     margins=start.map((n,i)=>dir.includes('wnes'[i])?clamp(n+[dx,dy,-dx,-dy][i],0,limit(i)-start[i^2]):n);
   }
   render();
 };
 image.onlostpointercapture=e=>{if(gesture?.id===e.pointerId)gesture=null};
 $('cropAuto').onclick=()=>{
   const found=(typeof gridSplitter!=='undefined'&&gridSplitter.detectBorder(source.img))||whiteMargins(source.img);
   if(found)margins=found;
   hint.textContent=found?'已标出白边/黑边，请检查主体边缘，再应用裁切。':'未找到连续白边或黑边，可拖动边框或输入边距。';
   render();
 };
 $('cropReset').onclick=()=>{
   margins=[0,0,0,0];hint.textContent='已选全图，点「应用裁切」确认恢复。';render();
 };
 $('cropApply').onclick=()=>{
   if(item()!==source){dialog.close();return}
   const views=isRef?referenceCrops:studyCrops;
   const [left,top,right,bottom]=margins;
   if(margins.some(Boolean)){
     const img=ctx.getImageData(left,top,w-left-right,h-top-bottom);
     const crop={left,top,right,bottom,sourceWidth:w,sourceHeight:h};
     views.set(source,entry(source.name,img,{crop,scaled:source.scaled}));
   }else views.delete(source);
   dialog.close();
   if(isRef){migration.invalidate();refresh()}
   else loadStudy(active,{lighting:true});
 };
 dialog.onclose=()=>{if(dialog.open)return;gesture=source=null;canvas.width=canvas.height=1};
 return reference=>{
   isRef=reference;gesture=null;
   source=item();if(!source)return;
   $('cropTitle').textContent=isRef?'裁切参考图':'裁切当前图';
   $('cropNote').textContent=isRef?'仅用于 B 图分析，原文件不变':'更新当前图和分析结果，原文件不变';
   const crop=(isRef?referenceView(source):studyView(source)).crop;
   margins=crop?[crop.left,crop.top,crop.right,crop.bottom]:[0,0,0,0];
   w=canvas.width=source.img.width;h=canvas.height=source.img.height;
   ctx.putImageData(source.img,0,0);
   image.style.setProperty('--ratio',w/h);
   hint.textContent='拖出裁切框或选择「识别白边」。拖动边框调整范围，框内可移动。';
   render();dialog.showModal();
 };
})();
$('cropB').onclick=()=>openCrop(true);
$('cropA').onclick=()=>openCrop(false);
