// SPDX-License-Identifier: GPL-3.0-only
// Automatic collage / 3x3 grid detector & splitter (handles both seamless and bordered grids).
const gridSplitter=(()=>{
 const PRESETS=[
   [3,3,'3×3 九宫格'],
   [2,2,'2×2 四宫格'],
   [2,3,'2×3 六宫格'],
   [3,2,'3×2 六宫格'],
   [1,3,'1×3 竖三联'],
   [3,1,'3×1 横三联'],
   [2,1,'2×1 左右双拼'],
   [1,2,'1×2 上下双拼']
 ];

 function axisProfiles(img){
   const {width:w,height:h,data:d}=img;
   const stepY=Math.max(1,Math.floor(h/240)),stepX=Math.max(1,Math.floor(w/240));
   const colEdge=new Float32Array(w),colCov=new Float32Array(w),colVar=new Float32Array(w);
   const rowEdge=new Float32Array(h),rowCov=new Float32Array(h),rowVar=new Float32Array(h);

   for(let x=1;x<w;x++){
     let diffSum=0,hits=0,n=0,mr=0,mg=0,mb=0,vr=0,vg=0,vb=0;
     for(let y=0;y<h;y+=stepY){
       const j=(y*w+x)*4,p=j-4;
       const r=d[j],g=d[j+1],b=d[j+2];
       const df=(Math.abs(r-d[p])+Math.abs(g-d[p+1])+Math.abs(b-d[p+2]))/3;
       diffSum+=df;if(df>=14)hits++;
       mr+=r;mg+=g;mb+=b;n++;
     }
     mr/=n;mg/=n;mb/=n;
     for(let y=0;y<h;y+=stepY){
       const j=(y*w+x)*4;
       vr+=(d[j]-mr)**2;vg+=(d[j+1]-mg)**2;vb+=(d[j+2]-mb)**2;
     }
     colEdge[x]=diffSum/n;
     colCov[x]=hits/n;
     colVar[x]=Math.sqrt((vr+vg+vb)/(3*n));
   }

   for(let y=1;y<h;y++){
     let diffSum=0,hits=0,n=0,mr=0,mg=0,mb=0,vr=0,vg=0,vb=0;
     for(let x=0;x<w;x+=stepX){
       const j=(y*w+x)*4,p=j-w*4;
       const r=d[j],g=d[j+1],b=d[j+2];
       const df=(Math.abs(r-d[p])+Math.abs(g-d[p+1])+Math.abs(b-d[p+2]))/3;
       diffSum+=df;if(df>=14)hits++;
       mr+=r;mg+=g;mb+=b;n++;
     }
     mr/=n;mg/=n;mb/=n;
     for(let x=0;x<w;x+=stepX){
       const j=(y*w+x)*4;
       vr+=(d[j]-mr)**2;vg+=(d[j+1]-mg)**2;vb+=(d[j+2]-mb)**2;
     }
     rowEdge[y]=diffSum/n;
     rowCov[y]=hits/n;
     rowVar[y]=Math.sqrt((vr+vg+vb)/(3*n));
   }
   return {colEdge,colCov,colVar,rowEdge,rowCov,rowVar};
 }

 function evalAxis(edge,cov,std,len,count){
   if(count<=1)return {ok:true,score:0,cuts:[0,len],gaps:[[0,0]]};
   const win=Math.max(4,Math.round(len*.035));
   const bgLo=Math.max(6,Math.round(len*.045)),bgHi=Math.max(12,Math.round(len*.11));
   const cuts=[0],gaps=[];
   let scoreSum=0;
   for(let k=1;k<count;k++){
     const expected=Math.round(k*len/count);
     const a=Math.max(2,expected-win),b=Math.min(len-2,expected+win);
     // 1. Check solid seam (white/black/uniform gutter)
     let seamBest=-1,seamStart=-1,seamEnd=-1,minVar=Infinity;
     for(let i=a;i<=b;i++){
       if(std[i]<minVar){minVar=std[i];seamBest=i}
     }
     let isSeam=false;
     if(minVar<7.5){
       seamStart=seamBest;seamEnd=seamBest;
       while(seamStart>2&&std[seamStart-1]<10&&seamBest-seamStart<len*.04)seamStart--;
       while(seamEnd<len-2&&std[seamEnd+1]<10&&seamEnd-seamBest<len*.04)seamEnd++;
       // Verify content exists on both sides of the seam
       const lCheck=Math.max(1,seamStart-Math.max(4,Math.round(len*.03)));
       const rCheck=Math.min(len-1,seamEnd+Math.max(4,Math.round(len*.03)));
       if(std[lCheck]>14&&std[rCheck]>14)isSeam=true;
     }
     // 2. Check sharp full-span seamless gradient step
     let bestPos=expected,bestEdge=0;
     for(let i=a;i<=b;i++){
       if(edge[i]>bestEdge){bestEdge=edge[i];bestPos=i}
     }
     const bgVals=[];
     for(let i=Math.max(1,bestPos-bgHi);i<=Math.min(len-1,bestPos-bgLo);i++)bgVals.push(edge[i]);
     for(let i=Math.max(1,bestPos+bgLo);i<=Math.min(len-1,bestPos+bgHi);i++)bgVals.push(edge[i]);
     bgVals.sort((x,y)=>x-y);
     const med=bgVals.length?bgVals[bgVals.length>>1]:8;
     const ratio=bestEdge/Math.max(2.5,med);
     const isStep=bestEdge>=14&&cov[bestPos]>=.48&&ratio>=2.1;

     if(!isSeam&&!isStep)return {ok:false,score:0};
     if(isSeam){
       const mid=Math.round((seamStart+seamEnd)/2);
       cuts.push(mid);
       gaps.push([seamStart,seamEnd+1]);
       scoreSum+=3.6;
     }else{
       cuts.push(bestPos);
       gaps.push([bestPos,bestPos]);
       scoreSum+=Math.min(4.5,ratio*.9+cov[bestPos]*1.6);
     }
   }
   cuts.push(len);
   return {ok:true,score:scoreSum/(count-1),cuts,gaps};
 }

 function trimOuter(std,len){
   let lo=0,hi=len;
   const maxTrim=Math.floor(len*.06);
   while(lo<maxTrim&&std[lo+1]<7.5)lo++;
   while(len-hi<maxTrim&&std[hi-1]<7.5)hi--;
   return [lo,hi];
 }

 function detect(img){
   if(!img||img.width<160||img.height<160)return null;
   const p=axisProfiles(img);
   const [x0,x1]=trimOuter(p.colVar,img.width);
   const [y0,y1]=trimOuter(p.rowVar,img.height);
   let best=null;
   for(const [cols,rows,label] of PRESETS){
     const ax=evalAxis(p.colEdge,p.colCov,p.colVar,img.width,cols);
     if(!ax.ok)continue;
     const ay=evalAxis(p.rowEdge,p.rowCov,p.rowVar,img.height,rows);
     if(!ay.ok)continue;
     const lines=(cols-1)+(rows-1);
     const totalScore=(ax.score*(cols-1)+ay.score*(rows-1))/lines+(cols>=2&&rows>=2?1.2:0)+(cols===3&&rows===3?.6:0);
     // Single-axis splits (1x2, 2x1, 1x3, 3x1) require stronger evidence to avoid splitting normal photos
     if((cols===1||rows===1)&&totalScore<2.8)continue;
     if(!best||totalScore>best.score){
       best={cols,rows,label,score:totalScore,xCuts:ax.cuts,yCuts:ay.cuts,xGaps:ax.gaps,yGaps:ay.gaps,outer:[x0,y0,x1,y1]};
     }
   }
   return best;
 }

 function buildRects(img,cols,rows,detected){
   const w=img.width,h=img.height;
   const useDet=detected&&detected.cols===cols&&detected.rows===rows;
   const xBounds=[],yBounds=[];
   const [ox0,oy0,ox1,oy1]=useDet?detected.outer:[0,0,w,h];
   for(let c=0;c<cols;c++){
     const l=c===0?ox0:(useDet?detected.xGaps[c-1][1]:Math.round(c*w/cols));
     const r=c===cols-1?ox1:(useDet?detected.xGaps[c][0]:Math.round((c+1)*w/cols));
     xBounds.push([clamp(l,0,w-2),clamp(r,l+2,w)]);
   }
   for(let r=0;r<rows;r++){
     const t=r===0?oy0:(useDet?detected.yGaps[r-1][1]:Math.round(r*h/rows));
     const b=r===rows-1?oy1:(useDet?detected.yGaps[r][0]:Math.round((r+1)*h/rows));
     yBounds.push([clamp(t,0,h-2),clamp(b,t+2,h)]);
   }
   const rects=[];
   for(let r=0;r<rows;r++)for(let c=0;c<cols;c++){
     const [l,right]=xBounds[c],[t,bottom]=yBounds[r];
     // Shave 1px seam artifact on seamless internal cuts if cell is large enough
     const padL=c>0&&right-l>24?1:0,padR=c<cols-1&&right-l>24?1:0;
     const padT=r>0&&bottom-t>24?1:0,padB=r<rows-1&&bottom-t>24?1:0;
     rects.push([l+padL,t+padT,right-padR,bottom-padB]);
   }
   return rects;
 }

 function sliceImage(img,rects){
   const src=imageCanvas(img);
   const out=[];
   for(const [l,t,r,b] of rects){
     const cw=Math.max(1,r-l),ch=Math.max(1,b-t);
     const c=document.createElement('canvas');c.width=cw;c.height=ch;
     const ctx=c.getContext('2d');
     ctx.drawImage(src,l,t,cw,ch,0,0,cw,ch);
     out.push(ctx.getImageData(0,0,cw,ch));
     c.width=1;
   }
   src.width=1;
   return out;
 }

 let lastImg=null,lastDet=null,dlg=null;
 function inspect(img){
   if(img!==lastImg){lastImg=img;lastDet=detect(img)}
   const b=$('gridSplit');
   if(b){
     if(lastDet){
       b.textContent='切分 '+lastDet.cols+'×'+lastDet.rows;
       b.classList.add('main');
       b.title='自动检测到 '+lastDet.label+'，点击一键切分为 '+(lastDet.cols*lastDet.rows)+' 张单图';
     }else{
       b.textContent='切分拼图';
       b.classList.remove('main');
       b.title='自动识别九宫格/四宫格拼图并切分为独立单图';
     }
   }
   return lastDet;
 }

 function openDialog(){
   if(!photo?.image)return;
   const det=inspect(photo.image);
   let cols=det?det.cols:3,rows=det?det.rows:3;
   if(!dlg){
     dlg=document.createElement('dialog');
     dlg.id='gridSplitDialog';
     dlg.style.cssText='max-width:680px;width:92vw;padding:16px';
     document.body.appendChild(dlg);
   }
   function render(){
     const rects=buildRects(photo.image,cols,rows,det);
     dlg.innerHTML=`
       <form method="dialog" style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">
         <h2 style="margin:0;font-size:15px">拼图自动识别与切分${det?' · 已检测到 '+det.label:' · 手动选择网格'}</h2>
         <button aria-label="关闭">×</button>
       </form>
       <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">
         ${PRESETS.map(([c,r,lbl])=>`<button type="button" data-gs="${c}x${r}" class="${c===cols&&r===rows?'main':''}">${lbl}</button>`).join('')}
       </div>
       <div style="text-align:center;background:#0a0f18;border-radius:10px;padding:8px;overflow:hidden">
         <canvas id="gsPreview" style="max-width:100%;max-height:54vh;border-radius:6px"></canvas>
       </div>
       <div style="display:flex;align-items:center;justify-content:space-between;margin-top:12px;gap:10px">
         <small style="color:var(--muted)">将切分为 ${cols*rows} 张独立单图加入底部组照，可逐张做布光拆解或仿色。</small>
         <div style="display:flex;gap:8px">
           <button type="button" data-gs-act="cancel">取消</button>
           <button type="button" class="main" data-gs-act="apply">一键切分为 ${cols*rows} 张单图</button>
         </div>
       </div>
     `;
     const cv=dlg.querySelector('#gsPreview'),ctx=cv.getContext('2d');
     const s=Math.min(1,560/Math.max(photo.w,photo.h));
     cv.width=Math.max(1,round(photo.w*s));cv.height=Math.max(1,round(photo.h*s));
     ctx.drawImage(imageCanvas(photo.image),0,0,cv.width,cv.height);
     ctx.strokeStyle='#4ef2b8';ctx.lineWidth=2;ctx.setLineDash([6,4]);
     ctx.font='bold 14px system-ui,sans-serif';
     rects.forEach(([l,t,r,b],idx)=>{
       const x=l*s,y=t*s,rw=(r-l)*s,rh=(b-t)*s;
       ctx.strokeRect(x+.5,y+.5,rw-1,rh-1);
       ctx.fillStyle='rgba(8,14,24,.72)';ctx.fillRect(x+4,y+4,24,20);
       ctx.fillStyle='#eaf5ff';ctx.fillText(String(idx+1),x+11,y+19);
     });
   }
   dlg.onclick=e=>{
     const btn=e.target.closest('[data-gs]');
     if(btn){
       const [c,r]=btn.dataset.gs.split('x').map(Number);
       cols=c;rows=r;render();return;
     }
     const act=e.target.closest('[data-gs-act]')?.dataset.gsAct;
     if(act==='cancel'){dlg.close();return}
     if(act==='apply'){
       const rects=buildRects(photo.image,cols,rows,det);
       const slices=sliceImage(photo.image,rects);
       const baseName=(photos[active]?.name||'拼图').replace(/\.[^.]+$/,'');
       const newEntries=slices.map((im,idx)=>entry(`${baseName} #${idx+1}`,im));
       const keep=photos.filter(f=>!f.demo);
       // Replace current collage or append while keeping within 12-photo tray limit
       const others=keep.filter((_,idx)=>photos[active]?.demo?true:keep[idx]!==photos[active]);
       const room=Math.max(0,12-newEntries.length);
       photos=others.slice(0,room).concat(newEntries);
       const startIdx=photos.length-newEntries.length;
       dlg.close();
       loadStudy(startIdx,{lighting:page===6});
       toast(`已切分为 ${newEntries.length} 张单图（${cols}×${rows}），可在底部切换逐张分析`);
     }
   };
   render();
   dlg.showModal();
 }

 if(typeof document!=='undefined'){
   const btnEl=document.getElementById('gridSplit');
   if(btnEl)btnEl.onclick=openDialog;
 }
 return {detect,buildRects,sliceImage,inspect,openDialog};
})();
