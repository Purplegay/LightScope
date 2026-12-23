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
   const colEdge=new Float32Array(w),colCov=new Float32Array(w),colVar=new Float32Array(w),colChroma=new Float32Array(w),colLuma=new Float32Array(w);
   const rowEdge=new Float32Array(h),rowCov=new Float32Array(h),rowVar=new Float32Array(h),rowChroma=new Float32Array(h),rowLuma=new Float32Array(h);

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
     colChroma[x]=Math.max(mr,mg,mb)-Math.min(mr,mg,mb);
     colLuma[x]=(mr+mg+mb)/3;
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
     rowChroma[y]=Math.max(mr,mg,mb)-Math.min(mr,mg,mb);
     rowLuma[y]=(mr+mg+mb)/3;
   }
   return {colEdge,colCov,colVar,colChroma,colLuma,rowEdge,rowCov,rowVar,rowChroma,rowLuma};
 }

 function evalAxis(edge,cov,std,chroma,luma,len,count,singleAxis){
   if(count<=1)return {ok:true,score:0,cuts:[0,len],gaps:[[0,0]],seamOnly:true};
   const win=Math.max(4,Math.round(len*.035));
   const bgLo=Math.max(6,Math.round(len*.045)),bgHi=Math.max(12,Math.round(len*.11));
   const cuts=[0],gaps=[];
   let scoreSum=0,seamCount=0;
   for(let k=1;k<count;k++){
     const expected=Math.round(k*len/count);
     const a=Math.max(2,expected-win),b=Math.min(len-2,expected+win);
     // 1. Check solid seam (white/black/neutral uniform gutter; rejects colored wood frames, sky, etc.)
     let seamBest=-1,seamStart=-1,seamEnd=-1,minVar=Infinity;
     for(let i=a;i<=b;i++){
       if(std[i]<minVar){minVar=std[i];seamBest=i}
     }
     let isSeam=false;
     const seamIsNeutral=seamBest>0&&chroma[seamBest]<=18&&(luma[seamBest]>=222||luma[seamBest]<=34||(minVar<4.5&&chroma[seamBest]<=12));
     if(minVar<7.5&&seamIsNeutral){
       seamStart=seamBest;seamEnd=seamBest;
       while(seamStart>2&&std[seamStart-1]<10&&chroma[seamStart-1]<=20&&seamBest-seamStart<len*.04)seamStart--;
       while(seamEnd<len-2&&std[seamEnd+1]<10&&chroma[seamEnd+1]<=20&&seamEnd-seamBest<len*.04)seamEnd++;
       const seamW=seamEnd-seamStart+1;
       if(!singleAxis||seamW<=Math.max(24,len*.04)){
         // 检查左右两个格子内部区域（最多半格宽）是否各自存在真实主体内容，适配白棚/纯色背景留白较宽的人像九宫格
         const halfCell=Math.max(8,Math.round(len/(count*2)));
         let lMax=0,rMax=0;
         for(let i=Math.max(1,seamStart-halfCell);i<Math.max(1,seamStart-1);i++)if(std[i]>lMax)lMax=std[i];
         for(let i=Math.min(len-1,seamEnd+2);i<=Math.min(len-1,seamEnd+halfCell);i++)if(std[i]>rMax)rMax=std[i];
         if(lMax>14&&rMax>14)isSeam=true;
       }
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
     let isStep=false;
     if(singleAxis){
       // 单轴无缝拼图（仅用于 1×3 / 3×1 两条精确等分线；1×2 / 2×1 仅认纯色缝隙）
       const sideMax=Math.max(bestPos>=4?edge[bestPos-3]:0,bestPos+3<len?edge[bestPos+3]:0);
       isStep=bestEdge>=22&&cov[bestPos]>=.58&&ratio>=1.95&&bestEdge>=Math.max(6,sideMax)*1.6;
     }else{
       isStep=bestEdge>=16&&cov[bestPos]>=.52&&ratio>=2.2;
     }

     if(!isSeam&&!isStep)return {ok:false,score:0};
     if(isSeam){
       const mid=Math.round((seamStart+seamEnd)/2);
       cuts.push(mid);
       gaps.push([seamStart,seamEnd+1]);
       scoreSum+=3.6;
       seamCount++;
     }else{
       cuts.push(bestPos);
       gaps.push([bestPos,bestPos]);
       scoreSum+=Math.min(4.5,ratio*.9+cov[bestPos]*1.6);
     }
   }
   cuts.push(len);
   return {ok:true,score:scoreSum/(count-1),cuts,gaps,seamOnly:seamCount===count-1};
 }

 function trimOuter(std,len){
   let lo=0,hi=len;
   const maxTrim=Math.floor(len*.06);
   while(lo<maxTrim&&std[lo+1]<7.5)lo++;
   while(len-hi<maxTrim&&std[hi-1]<7.5)hi--;
   return [lo,hi];
 }

 // 递归 XY-Cut 智能检测不规则白缝/黑缝拼图（如：上3 + 左下1大 + 右下2小，杂志风自由拼贴）
 function detectIrregular(img){
   if(!img||img.width<160||img.height<160)return null;
   const {width:w,height:h,data:d}=img;
   const isSeamPixel=(j)=>{
     const r=d[j],g=d[j+1],b=d[j+2];
     const hi=r>g?(r>b?r:b):(g>b?g:b),lo=r<g?(r<b?r:b):(g<b?g:b);
     if(hi-lo>22)return 0;
     if(lo>=232)return 1; // white seam
     if(hi<=24)return 2;  // black seam
     return 0;
   };
   function findSeamRuns(l,t,r,b,horizontal){
     const len=horizontal?(b-t):(r-l),span=horizontal?(r-l):(b-t);
     if(len<90||span<60)return [];
     const step=Math.max(1,Math.floor(span/140));
     const margin=Math.max(18,Math.floor(len*.14));
     const runs=[];
     let inRun=false,start=0,kind=0;
     for(let i=margin;i<len-margin;i++){
       let wCnt=0,bCnt=0,n=0;
       for(let s=0;s<span;s+=step){
         const x=horizontal?(l+s):(l+i),y=horizontal?(t+i):(t+s);
         const k=isSeamPixel((y*w+x)*4);
         if(k===1)wCnt++;else if(k===2)bCnt++;
         n++;
       }
       const curKind=wCnt/n>=.94?1:(bCnt/n>=.94?2:0);
       if(curKind&&(!inRun||curKind===kind)){
         if(!inRun){inRun=true;start=i;kind=curKind}
       }else{
         if(inRun){
           const end=i-1;
           if(end-start+1>=2&&end-start+1<=Math.max(24,len*.08))runs.push([start,end]);
           inRun=false;
         }
         if(curKind){inRun=true;start=i;kind=curKind}
       }
     }
     if(inRun){
       const end=len-margin-1;
       if(end-start+1>=2&&end-start+1<=Math.max(24,len*.08))runs.push([start,end]);
     }
     return runs;
   }
   function splitBox(l,t,r,b,depth){
     if(depth>=4||(r-l)<90||(b-t)<90)return [[l,t,r,b]];
     const hRuns=findSeamRuns(l,t,r,b,true);
     const vRuns=findSeamRuns(l,t,r,b,false);
     if(!hRuns.length&&!vRuns.length)return [[l,t,r,b]];
     // 优先沿切缝数量更多或更长的轴先切一刀，再递归切子块
     const useH=hRuns.length>0&&(!vRuns.length||hRuns.length>=vRuns.length);
     const runs=useH?hRuns:vRuns;
     const origin=useH?t:l,limit=useH?b:r;
     const segs=[];
     let cur=origin;
     for(const [rs,re] of runs){
       const cutStart=origin+rs,cutEnd=origin+re+1;
       if(cutStart-cur>=50)segs.push([cur,cutStart]);
       cur=cutEnd;
     }
     if(limit-cur>=50)segs.push([cur,limit]);
     if(segs.length<=1)return [[l,t,r,b]];
     const out=[];
     for(const [a,z] of segs){
       const sub=useH?splitBox(l,a,r,z,depth+1):splitBox(a,t,z,b,depth+1);
       out.push(...sub);
     }
     return out;
   }
   const rawRects=splitBox(0,0,w,h,0);
   if(rawRects.length<2||rawRects.length>16)return null;
   // 轻度内收 1px 消除缝隙边缘毛边
   const rects=rawRects.map(([l,t,r,b])=>[
     l>0&&r-l>24?l+1:l,
     t>0&&b-t>24?t+1:t,
     r<w&&r-l>24?r-1:r,
     b<h&&b-t>24?b-1:b
   ]);
   return {irregular:true,count:rects.length,label:`智能不规则 ${rects.length} 图拼贴`,rects};
 }

 // 检测不等高/不等宽的无缝多联拼图（如电影感“小-大-小”无缝三联，至少 2 条像素级刀锋尖峰）
 function detectUnevenSeamless(img,p){
   const {width:w,height:h}=img;
   const scanAxis=(edge,cov,len,horizontal)=>{
     const margin=Math.max(28,Math.round(len*.12));
     const minGap=Math.max(44,Math.round(len*.15));
     const bgLo=Math.max(6,Math.round(len*.045)),bgHi=Math.max(12,Math.round(len*.11));
     const cands=[];
     for(let i=margin;i<=len-margin;i++){
       const e=edge[i];
       if(e<15||e<edge[i-1]||e<edge[i+1])continue;
       if(cov[i]<.36)continue;
       const sideMax=Math.max(i>=4?edge[i-3]:0,i+3<len?edge[i+3]:0);
       const peak=e/Math.max(4,sideMax);
       if(peak<2.6)continue;
       const bg=[];
       for(let k=Math.max(1,i-bgHi);k<=Math.min(len-1,i-bgLo);k++)bg.push(edge[k]);
       for(let k=Math.max(1,i+bgLo);k<=Math.min(len-1,i+bgHi);k++)bg.push(edge[k]);
       bg.sort((a,b)=>a-b);
       const med=bg.length?bg[bg.length>>1]:6;
       const ratio=e/Math.max(2.5,med);
       if(ratio<2.3)continue;
       cands.push({pos:i,edge:e,cov:cov[i],ratio,peak,score:ratio*.8+peak*.7+cov[i]*1.5});
     }
     if(cands.length<2)return null;
     // 按得分降序做非极大值抑制，最多取 4 条互距 >= minGap 的接缝
     cands.sort((a,b)=>b.score-a.score);
     const picked=[];
     for(const c of cands){
       if(picked.some(x=>Math.abs(x.pos-c.pos)<minGap))continue;
       picked.push(c);
       if(picked.length>=4)break;
     }
     if(picked.length<2)return null;
     const hasStrong=picked.some(c=>c.edge>=20&&c.cov>=.50&&c.ratio>=3.0);
     const avgPeak=picked.reduce((s,c)=>s+c.peak,0)/picked.length;
     if(!hasStrong&&avgPeak<3.5)return null;
     picked.sort((a,b)=>a.pos-b.pos);
     const cuts=[0,...picked.map(c=>c.pos),len];
     const rects=[];
     for(let k=0;k<cuts.length-1;k++){
       const a=cuts[k]+(k>0?1:0),b=cuts[k+1]-(k<cuts.length-2?1:0);
       if(b-a<36)return null;
       rects.push(horizontal?[0,a,w,b]:[a,0,b,h]);
     }
     const totalScore=picked.reduce((s,c)=>s+c.score,0)/picked.length;
     return {irregular:true,count:rects.length,label:`${horizontal?'不等高':'不等宽'}无缝 ${rects.length} 联拼图`,rects,score:totalScore};
   };
   const hy=scanAxis(p.rowEdge,p.rowCov,h,true);
   const hx=scanAxis(p.colEdge,p.colCov,w,false);
   if(hy&&hx)return hy.score>=hx.score?hy:hx;
   return hy||hx||null;
 }

 function detect(img){
   if(!img||img.width<160||img.height<160)return null;
   const p=axisProfiles(img);
   const [x0,x1]=trimOuter(p.colVar,img.width);
   const [y0,y1]=trimOuter(p.rowVar,img.height);
   let best=null;
   for(const [cols,rows,label] of PRESETS){
     const singleAxis=cols===1||rows===1;
     const ax=evalAxis(p.colEdge,p.colCov,p.colVar,p.colChroma,p.colLuma,img.width,cols,singleAxis);
     if(!ax.ok)continue;
     const ay=evalAxis(p.rowEdge,p.rowCov,p.rowVar,p.rowChroma,p.rowLuma,img.height,rows,singleAxis);
     if(!ay.ok)continue;
     const lines=(cols-1)+(rows-1);
     const totalScore=(ax.score*(cols-1)+ay.score*(rows-1))/lines+(cols>=2&&rows>=2?1.2:0)+(cols===3&&rows===3?.6:0);
     // Single-axis 1x2 / 2x1 have only 1 center line, which frequently hits 50/50 photography compositions (horizons, railings, window frames).
     // Only auto-split 1x2 / 2x1 when an actual neutral white/black gutter seam is present; 1x3 / 3x1 and multi-axis grids still support seamless splits.
     const seamOnly=(cols>1?ax.seamOnly:true)&&(rows>1?ay.seamOnly:true);
     if(singleAxis&&lines===1&&!seamOnly)continue;
     const minSingle=seamOnly?3.2:2.9;
     if(singleAxis&&totalScore<minSingle)continue;
     if(!best||totalScore>best.score){
       best={cols,rows,label,score:totalScore,xCuts:ax.cuts,yCuts:ay.cuts,xGaps:ax.gaps,yGaps:ay.gaps,outer:[x0,y0,x1,y1]};
     }
   }
   if(best)return best;
   const irreg=detectIrregular(img);
   if(irreg)return irreg;
   return detectUnevenSeamless(img,p);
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

 function detectBorder(img){
   if(!img||img.width<80||img.height<80)return null;
   const {width:w,height:h,data:d}=img;
   const stepY=Math.max(1,Math.floor(h/220)),stepX=Math.max(1,Math.floor(w/220));
   // Sample middle band [14%, 88%] to ignore corner watermarks (e.g. bilibili top-right logo)
   const yA=Math.floor(h*.14),yB=Math.ceil(h*.88);
   const xA=Math.floor(w*.14),xB=Math.ceil(w*.88);
   const sampleCol=(x)=>{
     const rs=[],gs=[],bs=[];
     for(let y=yA;y<yB;y+=stepY){const j=(y*w+x)*4;rs.push(d[j]);gs.push(d[j+1]);bs.push(d[j+2])}
     rs.sort((a,b)=>a-b);gs.sort((a,b)=>a-b);bs.sort((a,b)=>a-b);
     const m=rs.length>>1;return [rs[m],gs[m],bs[m]];
   };
   const sampleRow=(y)=>{
     const rs=[],gs=[],bs=[];
     for(let x=xA;x<xB;x+=stepX){const j=(y*w+x)*4;rs.push(d[j]);gs.push(d[j+1]);bs.push(d[j+2])}
     rs.sort((a,b)=>a-b);gs.sort((a,b)=>a-b);bs.sort((a,b)=>a-b);
     const m=rs.length>>1;return [rs[m],gs[m],bs[m]];
   };
   const colMatch=(x,ref)=>{
     let hit=0,n=0;
     for(let y=yA;y<yB;y+=stepY){
       const j=(y*w+x)*4;
       if(Math.abs(d[j]-ref[0])+Math.abs(d[j+1]-ref[1])+Math.abs(d[j+2]-ref[2])<=30)hit++;
       n++;
     }
     return hit/n;
   };
   const rowMatch=(y,ref)=>{
     let hit=0,n=0;
     for(let x=xA;x<xB;x+=stepX){
       const j=(y*w+x)*4;
       if(Math.abs(d[j]-ref[0])+Math.abs(d[j+1]-ref[1])+Math.abs(d[j+2]-ref[2])<=30)hit++;
       n++;
     }
     return hit/n;
   };
   const maxX=Math.floor(w*.44),maxY=Math.floor(h*.44);
   const scan=(limit,ref,matchFn,dir)=>{
     if(Math.max(...ref)-Math.min(...ref)>28)return 0;
     if(matchFn(dir>0?0:limit.end,ref)<.94)return 0;
     let run=0;
     for(let k=0;k<limit.max;k++){
       const idx=dir>0?k:limit.end-k;
       if(matchFn(idx,ref)>=.90)run=k+1;
       else break;
     }
     if(run>0&&run<limit.max){
       const inside=dir>0?run:limit.end-run;
       const inside2=dir>0?Math.min(limit.end,run+3):Math.max(0,limit.end-run-3);
       // Reject gradual vignetting: content just inside must drop off from border color
       if(matchFn(inside,ref)>.82&&matchFn(inside2,ref)>.72)return 0;
       // Trim 2px extra compression bleed / anti-aliased fringe at matte boundary
       run=Math.min(limit.max,run+2);
     }
     return run;
   };
   let left=scan({max:maxX,end:w-1},sampleCol(1),colMatch,1);
   let right=scan({max:maxX,end:w-1},sampleCol(w-2),colMatch,-1);
   let top=scan({max:maxY,end:h-1},sampleRow(1),rowMatch,1);
   let bottom=scan({max:maxY,end:h-1},sampleRow(h-2),rowMatch,-1);

   const activeSides=(left>=3?1:0)+(right>=3?1:0)+(top>=3?1:0)+(bottom>=3?1:0);
   if(activeSides>=2){
     // 四周细白框 / 对称细边框（>=3px 即可裁掉）
     if(left<3)left=0;if(right<3)right=0;if(top<3)top=0;if(bottom<3)bottom=0;
   }else{
     if(left<w*.018)left=0;if(right<w*.018)right=0;
     if(top<h*.018)top=0;if(bottom<h*.018)bottom=0;
   }
   const nw=w-left-right,nh=h-top-bottom;
   if(nw<w*.24||nh<h*.24)return null;
   const removed=1-(nw*nh)/(w*h);
   const minRemoved=activeSides>=2?.012:.05;
   if(removed<minRemoved)return null;
   return [left,top,right,bottom];
 }

 let lastImg=null,lastDet=null,lastBorder=null,dlg=null;
 function inspect(img){
   if(img!==lastImg){lastImg=img;lastDet=detect(img);lastBorder=detectBorder(img)}
   const b=$('gridSplit');
   if(b){
     if(lastDet){
       const tag=lastDet.irregular?(lastDet.count+'图'):(lastDet.cols+'×'+lastDet.rows);
       b.textContent='切分 '+tag;
       b.classList.add('main');
       b.title='自动检测到 '+lastDet.label+'，点击一键切分为 '+(lastDet.irregular?lastDet.count:lastDet.cols*lastDet.rows)+' 张单图';
     }else{
       b.textContent='切分拼图';
       b.classList.remove('main');
       b.title='自动识别九宫格/四宫格拼图并切分为独立单图';
     }
   }
   const tb=$('autoTrim');
   if(tb){
     if(lastBorder){
       tb.textContent='自动去边';
       tb.classList.add('main');
       tb.title='检测到白边/黑边（左 '+lastBorder[0]+' / 上 '+lastBorder[1]+' / 右 '+lastBorder[2]+' / 下 '+lastBorder[3]+' px），点击一键去边';
     }else{
       tb.textContent='去边';
       tb.classList.remove('main');
       tb.title='自动识别并裁掉画面四周的白边、黑边与水印留边';
     }
   }
   return lastDet;
 }

 function autoTrim(){
   const source=photos?.[active];
   if(!source?.img)return;
   const curImg=photo?.image||source.img;
   const found=detectBorder(curImg);
   if(!found){
     toast('未检测到明显白边或黑边，可点「裁切」手动调整');
     return;
   }
   const [left,top,right,bottom]=found;
   const nw=curImg.width-left-right,nh=curImg.height-top-bottom;
   const src=imageCanvas(curImg),c=document.createElement('canvas');
   c.width=nw;c.height=nh;
   const ctx=c.getContext('2d');
   ctx.drawImage(src,left,top,nw,nh,0,0,nw,nh);
   const croppedImg=ctx.getImageData(0,0,nw,nh);
   src.width=1;c.width=1;
   const existing=studyView(source).crop;
   const crop=existing
     ? {left:existing.left+left,top:existing.top+top,right:existing.right+right,bottom:existing.bottom+bottom,sourceWidth:existing.sourceWidth,sourceHeight:existing.sourceHeight}
     : {left,top,right,bottom,sourceWidth:source.img.width,sourceHeight:source.img.height};
   studyCrops.set(source,entry(source.name,croppedImg,{crop,scaled:source.scaled}));
   loadStudy(active,{lighting:page===6});
   toast(`已自动去边（新尺寸 ${nw} × ${nh}，可点「调整裁切」还原）`);
 }

 function openDialog(){
   if(!photo?.image)return;
   const det=inspect(photo.image);
   let cols=det&&!det.irregular?det.cols:3,rows=det&&!det.irregular?det.rows:3;
   let useIrregular=!!(det?.irregular);
   if(!dlg){
     dlg=document.createElement('dialog');
     dlg.id='gridSplitDialog';
     dlg.style.cssText='max-width:680px;width:92vw;padding:16px';
     document.body.appendChild(dlg);
   }
   function render(){
     const rects=useIrregular&&det?.rects?det.rects:buildRects(photo.image,cols,rows,det);
     const total=rects.length;
     dlg.innerHTML=`
       <form method="dialog" style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">
         <h2 style="margin:0;font-size:15px">拼图自动识别与切分${det?' · 已检测到 '+det.label:' · 手动选择网格'}</h2>
         <button aria-label="关闭">×</button>
       </form>
       <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">
         ${det?.irregular?`<button type="button" data-gs="auto" class="${useIrregular?'main':''}">智能不规则 (${det.count}图)</button>`:''}
         ${PRESETS.map(([c,r,lbl])=>`<button type="button" data-gs="${c}x${r}" class="${!useIrregular&&c===cols&&r===rows?'main':''}">${lbl}</button>`).join('')}
       </div>
       <div style="text-align:center;background:#0a0f18;border-radius:10px;padding:8px;overflow:hidden">
         <canvas id="gsPreview" style="max-width:100%;max-height:54vh;border-radius:6px"></canvas>
       </div>
       <div style="display:flex;align-items:center;justify-content:space-between;margin-top:12px;gap:10px">
         <small style="color:var(--muted)">将切分为 ${total} 张独立单图加入底部组照（保留原图），可逐张做布光拆解或仿色。</small>
         <div style="display:flex;gap:8px">
           <button type="button" data-gs-act="cancel">取消</button>
           <button type="button" class="main" data-gs-act="apply">一键切分为 ${total} 张单图</button>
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
       if(btn.dataset.gs==='auto'){useIrregular=true;render();return}
       useIrregular=false;
       const [c,r]=btn.dataset.gs.split('x').map(Number);
       cols=c;rows=r;render();return;
     }
     const act=e.target.closest('[data-gs-act]')?.dataset.gsAct;
     if(act==='cancel'){dlg.close();return}
     if(act==='apply'){
       const rects=useIrregular&&det?.rects?det.rects:buildRects(photo.image,cols,rows,det);
       const slices=sliceImage(photo.image,rects);
       const baseName=(photos[active]?.name||'拼图').replace(/\.[^.]+$/,'');
       const newEntries=slices.map((im,idx)=>entry(`${baseName} #${idx+1}`,im));
       const keep=photos.filter(f=>!f.demo);
       const room=Math.max(0,12-newEntries.length);
       photos=keep.slice(0,room).concat(newEntries);
       const startIdx=photos.length-newEntries.length;
       dlg.close();
       loadStudy(startIdx,{lighting:page===6});
       toast(`已切分为 ${newEntries.length} 张单图，可在底部切换逐张分析`);
     }
   };
   render();
   dlg.showModal();
 }

 if(typeof document!=='undefined'){
   const btnEl=document.getElementById('gridSplit');
   if(btnEl)btnEl.onclick=openDialog;
   const trimEl=document.getElementById('autoTrim');
   if(trimEl)trimEl.onclick=autoTrim;
 }
 return {detect,detectBorder,autoTrim,buildRects,sliceImage,inspect,openDialog};
})();
