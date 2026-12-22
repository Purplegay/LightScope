// 分析以解码后的文件为准。A 使用当前选区，B 使用已确认的参考范围。
function signature(p,stats,rect=[0,0,p.w,p.h]){
 const [l,t,r,b]=rect, buckets=new Map(), dark=Array(9).fill(0), total=Array(9).fill(0);
 const groups=Array.from({length:8},()=>[0,0,0,0]);
 let left=0,right=0,shadows=0;
 for(let y=t;y<b;y++)for(let x=l;x<r;x++){
   const i=y*p.w+x,j=i*4,k=p.k[i],cell=Math.floor(3*(y-t)/(b-t))*3+Math.floor(3*(x-l)/(r-l));
   total[cell]++;
   if(k<64){dark[cell]++;shadows++}
   if(x-l<r-1-x)left+=p.y[i];
   if(x-l>r-1-x)right+=p.y[i];
   const R=p.d[j],G=p.d[j+1],B=p.d[j+2],hi=Math.max(R,G,B),delta=hi-Math.min(R,G,B);
   let hue=12;
   if(delta>=8&&delta>=hi*.10){
     const h=(60*(hi===R?(G-B)/delta:hi===G?2+(B-R)/delta:4+(R-G)/delta)+360)%360;
     hue=Math.round(h/30)%12;
     const index=h<15||h>=330?0:h<45?1:h<90?2:h<150?3:h<210?4:h<255?5:h<285?6:7;
     const g=groups[index],sum=hi*2-delta;
     g[0]+=h>=330?h-360:h;g[1]+=delta/(255-Math.abs(sum-255));g[2]+=sum/510;g[3]++;
   }
   const id=hue*3+(k<64?0:k<160?1:2);
   let bin=buckets.get(id);
   if(!bin){bin=[0,0,0,0];buckets.set(id,bin)}
   bin[0]+=R;bin[1]+=G;bin[2]+=B;bin[3]++;
 }
 const palette=[...buckets.values()].sort((a,b)=>b[3]-a[3]).slice(0,5)
   .map(([r,g,b,n])=>({color:[r,g,b].map(v=>round(v/n)),share:n/stats.n}));
 const hsl=groups.map(([h,s,l,n])=>n?{h:h/n,s:s*100/n,l:l*100/n,share:n/stats.n}:null);
 return {palette,hsl,shadow:shadows/stats.n,grid:dark.map((v,i)=>total[i]?v/total[i]:null),
   side:left&&right?Math.log2(right/left):null,median:stats.q(50),high:stats.q(95),low:stats.q(5)};
}
function paletteBar(s){
 return '<div class="hues">'+s.palette.map(({color,share})=>'<div style="background:'+hex(color)+';width:'+pct(share)+'" title="'+hex(color)+' · '+pct(share)+'"></div>').join('')+'</div>';
}
function shadowGrid(s){
 return '<div class="shadowMap">'+s.grid.map(v=>'<b style="background:rgba(71,190,255,'+(v||0)*.56+')">'+(v==null?'—':round(v*100)+'%')+'</b>').join('')+'</div>';
}
function colorStudy(s){
 return '<div class="stack"><div class="row"><h3>主要色彩</h3><small>色相 × 明度 · 面积前五</small></div>'+paletteBar(s)+
 samples(s.palette.map(({color,share},i)=>['#'+(i+1),color,pct(share)]))+
 '<small>中性色单列，条形留白代表其他色彩。</small></div>'+
 '<div class="card"><div class="row"><h3>暗部分布</h3><b class="mint">'+pct(s.shadow)+'</b></div>'+shadowGrid(s)+
 '<p>九宫格对应画面位置，数字为格内灰度低于 64 的面积比例。点「暗部」可在图上查看。</p></div>'+
 '<details><summary>亮度分段与 RGB 直方图</summary>'+histogram()+samples(info.colors.flatMap((c,i)=>info.counts[i]?[[names[i],c,pct(info.counts[i]/info.n)]]:[]))+'</details>';
}
function escHtml(s){return String(s||'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]))}
function hlLighting(text){
 const s=escHtml(text);
 const re=/(八角柔光箱|深口抛物线|条形柔光箱|菲涅尔聚光灯|菲涅尔|束光筒\/裸灯|束光筒|柔光箱|雷达罩|RGB\s*灯管|洗墙灯|反光板|黑旗|裸灯|聚光筒)|(画面[左右]侧(?:后方|前方|正侧)?|相机正前|正后方|左前方|右前方|左后方|右后方|仰角\s*\d+°|[+-]?\d+°)|([+-]?\d+(?:\.\d+)?\s*EV|中硬光|硬光|中柔光|柔光|蓝紫\s*RGB|青蓝\s*RGB|粉紫\s*RGB|品红\s*RGB|蓝\s*RGB|紫\s*RGB|中性白|暖白|冷白|地面阴影|高光穿光|眼神光|鼻影)/g;
 return s.replace(re,(m,mod,pos,val)=>mod?'<u class="hl-mod" data-mod="'+mod+'">'+mod+'</u>':pos?'<u class="hl-pos">'+pos+'</u>':'<u class="hl-val">'+val+'</u>');
}
function lightReading(s){
 if(typeof rigState!=='undefined'&&rigState?.lights?.length){
   const ls=rigState.lights,key=ls[0];
   const count=['主体','背光','轮廓','背景'].map(role=>{
     const n=ls.filter(l=>lightTarget(l)===role).length;
     return n?role+' '+n:'';
   }).filter(Boolean);
   const badge=(ls.some(l=>l.isRgb)?'RGB · ':'')+ls.length+' 盏（'+count.join(' + ')+'）';
   if(rigState.guide){
     const steps=rigState.guide.split(/[。；;\n]+/).map(x=>x.trim()).filter(Boolean);
     const body=steps.length>1
       ?'<ol class="guide-list">'+steps.map(st=>'<li>'+hlLighting(st)+'</li>').join('')+'</ol>'
       :'<p>'+hlLighting(rigState.guide)+'</p>';
     return '<div class="insight"><div class="row"><h3>'+escHtml(rigState.summary||badge)+'</h3><b class="gold">'+ls.length+' 盏</b></div>'+body+
       '<div class="hl-legend"><span><u class="hl-mod">附件</u></span><span><u class="hl-pos">灯位角度</u></span><span><u class="hl-val">光比/光色</u></span></div>'+
       '<small>'+escHtml(rigState.source)+' · 点击下方灯位可查看每盏灯的柔光附件与作用</small></div>';
   }
   const pos=a=>{const ab=Math.abs(a),sd=a<0?'画面左侧':a>0?'画面右侧':'正前方';return ab<12?'相机正前':ab>120?sd+'后方 '+ab+'°':ab>75?sd+'正侧 '+ab+'°':sd+' '+ab+'°'};
   const kMod=key.modifier||(typeof defaultModifier==='function'?defaultModifier(key,0):'八角柔光箱');
   const lines=[
     '主灯用'+kMod+'放在'+pos(key.angle)+'（仰角 '+key.height+'°，'+(key.soft||'中柔光')+'，'+key.label+'）。',
     ...ls.slice(1,4).map((L,idx)=>{
       const m=L.modifier||(typeof defaultModifier==='function'?defaultModifier(L,idx+1):'');
       return L.role+(m?'用'+m:'')+'放在'+pos(L.angle)+'（'+L.label+(L.ev?(L.ev>0?'，+':'，')+L.ev+' EV':'')+'）。';
     })
   ];
   if(ls.length>4)lines.push('其余 '+(ls.length-4)+' 盏灯详见下方列表。');
   return '<div class="insight"><div class="row"><h3>'+badge+'</h3><b class="gold">'+(key.soft||rigState.source)+'</b></div><ol class="guide-list">'+lines.map(l=>'<li>'+hlLighting(l)+'</li>').join('')+'</ol>'+
     '<div class="hl-legend"><span><u class="hl-mod">柔光附件</u></span><span><u class="hl-pos">灯位角度</u></span><span><u class="hl-val">光比/光色</u></span></div>'+
     '<small>全局左右亮差 '+(s.side==null?'—':fmt(s.side)+' EV')+' · 可调 1–10 盏，点「逐灯放映」查看受光区域</small></div>';
 }
 const side=s.side==null?'无法判断':Math.abs(s.side)<.2?'左右接近':s.side>0?'右侧较亮':'左侧较亮';
 return '<div class="insight"><div class="row"><h3>'+side+'</h3><b class="gold">'+(s.side==null?'—':fmt(s.side)+' EV')+'</b></div><p>右半区相对左半区的平均亮度差。'+
 (s.side==null||Math.abs(s.side)<.2?'可框选主体，结合鼻影判断光向。':'先从画面'+(s.side>0?'右':'左')+'侧试灯，再核对鼻影和眼神光。')+'图中灯位为试拍建议，受材质和背景影响。</p></div>';
}

let study,paired=false,referenceIndex=0,pairView='原图';
const refSets=[];
let activeRefSet=-1;
const refSource=()=>refs[referenceIndex]||refs[0];
const currentRef=()=>referenceView(refSource());

// 组内多图布光整合：支持同组换灯位检测（计算主灯稳定度/换位跨度，聚类共同色光与背景灯，并保留单张机位切换）。
function itemLighting(item){
 if(!item)return null;
 const view=referenceView(item)||item;
 if(item===photos[active]&&rigState?.lights?.length&&!rigState.transferred){
   return {lights:rigState.lights,source:rigState.source};
 }
 const hit=depthLight?.cached?.({image:view.img},null,0);
 if(hit?.lights?.length)return hit;
 return view._rig??=estimateSceneLighting(prepare(view.img),null,0);
}
function integrateGroupLighting(items){
 const per=(items||[]).map(it=>({name:it.name,rig:itemLighting(it)})).filter(x=>x.rig?.lights?.length);
 if(!per.length)return null;
 const n=per.length;
 const circMean=angs=>{
   let sx=0,sy=0;
   for(const a of angs){const r=a*Math.PI/180;sx+=Math.cos(r);sy+=Math.sin(r)}
   return round(Math.atan2(sy,sx)*180/Math.PI);
 };
 const angDiff=(a,b)=>{let d=Math.abs(a-b)%360;return d>180?360-d:d};
 // 1. 聚合主灯并评估组内换灯位程度
 const keys=per.map(x=>x.rig.lights[0]);
 const keyAng=circMean(keys.map(k=>k.angle));
 const keySpread=round(Math.max(...keys.map(k=>angDiff(k.angle,keyAng))));
 const shifted=n>1&&keySpread>35;
 // 若发生大幅换位，取最接近中位众数的一侧为主灯，避免把左 -60° 和右 +60° 硬平均成 0°
 let mainAng=keyAng,mainSet=keys;
 if(shifted){
   const lefts=keys.filter(k=>k.angle<=0),rights=keys.filter(k=>k.angle>0);
   mainSet=lefts.length>=rights.length?lefts:rights;
   mainAng=circMean(mainSet.map(k=>k.angle));
 }
 const avgRgb=arr=>{
   const s=[0,0,0];
   for(const L of arr){const r=lampColor(L);for(let c=0;c<3;c++)s[c]+=r[c]/arr.length}
   return s;
 };
 const keyRgb=avgRgb(mainSet),keyMeta=lightColorMeta(keyRgb);
 const keyHeight=round(mainSet.reduce((s,k)=>s+k.height,0)/mainSet.length);
 const merged=[{
   role:'主灯',layer:'主体',angle:mainAng,height:keyHeight,ev:0,
   linRgb:keyRgb,...keyMeta,
   soft:mainSet[0].soft||'中柔光',
   note:shifted?`组内 ${mainSet.length}/${n} 张主灯在该侧（其余有换灯位，波动 ±${keySpread}°）`:`组内 ${n}/${n} 张主灯位稳定（波动 ±${keySpread}°）`
 }];
 // 2. 其余灯跨角色按方位 + 色相聚类（避免同一盏物理灯在不同张里被分别标成辅灯/色光/背景而重复拆灯）
 const clusters=[];
 const hDiff=(a,b)=>{const d=Math.abs(a-b)%360;return d>180?360-d:d};
 const roleRank={背光:4,背景:3,轮廓:3,色光:2,辅灯:1,补光:1};
 for(let pi=0;pi<per.length;pi++){
   for(const L of per[pi].rig.lights.slice(1)){
     const hit=clusters.find(c=>
       (c.role===L.role&&angDiff(c.angle,L.angle)<48&&hDiff(c.hue,L.hue||0)<42)||
       (lightTarget(c)===lightTarget(L)&&Math.sign(c.angle)===Math.sign(L.angle)&&angDiff(c.angle,L.angle)<54&&hDiff(c.hue,L.hue||0)<38&&(L.isRgb||c.isRgb))
     );
     if(hit){
       hit.items.push(L);hit.photos.add(pi);
       hit.angle=circMean(hit.items.map(x=>x.angle));
       if((roleRank[L.role]||0)>(roleRank[hit.role]||0))hit.role=L.role;
     }else{
       clusters.push({role:L.role,angle:L.angle,hue:L.hue||0,isRgb:!!L.isRgb,items:[L],photos:new Set([pi])});
     }
   }
 }
 // 多图投票过滤：n>=3 时淘汰仅在极少数张里偶发的反打假灯（至少需在 >=45% 照片中稳定出现）
 const minSupport=n>=3?Math.ceil(n*.45):1;
 const stable=clusters.filter(cl=>cl.photos.size>=minSupport).sort((a,b)=>b.photos.size-a.photos.size||b.items.length-a.items.length);
 // 组级背景反打溢光清理：若同侧已有稳定背景/色光灯且色相接近，剔除被误拆的同侧辅灯/补光
 const bgSides=stable.filter(c=>c.role==='背景'||c.role==='色光'||c.role==='轮廓');
 const deduped=stable.filter(cl=>{
   if(cl.role!=='辅灯'&&cl.role!=='补光')return true;
   return !bgSides.some(bg=>bg!==cl&&Math.sign(bg.angle)===Math.sign(cl.angle)&&hDiff(bg.hue,cl.hue)<48);
 });
 for(const cl of deduped.slice(0,5)){
   const rgb=avgRgb(cl.items),meta=lightColorMeta(rgb);
   const h=round(cl.items.reduce((s,x)=>s+x.height,0)/cl.items.length);
   const evAvg=+(cl.items.reduce((s,x)=>s+(x.ev||0),0)/cl.items.length).toFixed(2);
   merged.push({
     role:cl.role,layer:cl.role==='背景'?'背景':'主体',
     angle:cl.angle,height:h,ev:evAvg,linRgb:rgb,...meta,
     note:`组内稳定出现 ${cl.photos.size}/${n} 张`+(cl.photos.size<n?'（部分机位换灯）':'（全组常驻）')
   });
 }
 // 3. 组内平均 7 段色板
 const palette=names.map((_,idx)=>{
   const valid=items.map(referenceView).filter(it=>it.stats?.counts?.[idx]);
   if(!valid.length)return null;
   return [0,1,2].map(c=>round(valid.reduce((s,it)=>s+it.stats.colors[idx][c],0)/valid.length));
 });
 return {
   count:n,shifted,keySpread,lights:merged,palette,
   rgbMode:merged.some(l=>l.isRgb),
   source:`参考组整合（${n} 张）`,
   summary:shifted?`组内整合 ${merged.length} 盏灯（含换位提示）`:`组内一致布光 · ${merged.length} 盏灯`,
   guide:shifted
     ?`本组 ${n} 张参考图存在机位换灯（主灯跨度 ±${keySpread}°），已优先锁定高频主灯位（${mainAng>0?'+':''}${mainAng}°）并整合共同色光；如需精确复刻单张机位，可点「仅用当前参考图 B 的灯位」。`
     :`本组 ${n} 张参考图布光高度一致（主灯波动仅 ±${keySpread}°），已整合为 ${merged.length} 盏核心灯阵与组内平均色板，可直接一键同步到 3D 影棚与色彩迁移。`
 };
}
function saveRefSet(list,name){
 if(!list?.length)return;
 const items=list.slice(0,12);
 const label=name||('参考组 '+(refSets.length+1));
 refSets.push({id:Date.now()+Math.random(),name:label,items});
 selectRefSet(refSets.length-1);
}
function selectRefSet(idx){
 if(idx<0||idx>=refSets.length)return;
 setRefs(refSets[idx].items,idx);
}
function groupSetsCard(){
 const curSet=activeRefSet>=0?refSets[activeRefSet]:null;
 const curPlan=refs.length?integrateGroupLighting(refs):null;
 let s='<div class="card"><div class="row"><h3>多组图 · 布光与色彩整合</h3><small>'+(refSets.length?refSets.length+' 组参考':'未建组')+'</small></div>';
 if(refSets.length){
   s+='<div class="grid">'+refSets.map((g,i)=>htmlBtn(g.name+' ('+g.items.length+'张)','selSet'+i,i===activeRefSet)).join('')+'</div>';
 }
 s+='<div class="grid">'+
   (refs.length?htmlBtn('+ 存当前参考为新组','saveRefAsSet'):'')+
   (photos.length>1?htmlBtn('+ 存组照为新组','savePhotosAsSet'):'')+
   htmlBtn('+ 导入新参考组','importNewSet')+
   (curSet?htmlBtn('删当前组','delSet'):'')+'</div>';
 if(curPlan){
   s+='<div class="palette" style="height:24px">'+curPlan.palette.map(c=>'<div style="background:'+(c?hex(c):'transparent')+'"></div>').join('')+'</div>'+
     '<div class="row"><small>'+curPlan.summary+'</small><b class="'+(curPlan.shifted?'gold':'mint')+'">'+(curPlan.shifted?'有换灯位 ±'+curPlan.keySpread+'°':'灯位稳定 ±'+curPlan.keySpread+'°')+'</b></div>'+
     '<div class="grid">'+curPlan.lights.slice(0,6).map((L,i)=>'<span class="set-chip"><i class="chip" style="background:'+L.hex+'"></i>#'+(i+1)+' '+L.role+' '+(L.angle>0?'+':'')+L.angle+'°</span>').join('')+'</div>'+
     '<div class="grid">'+
     htmlBtn('一键套用本组布光 + 色彩','applyGroupAll')+
     (refs.length>1?htmlBtn('仅用当前图 B 灯位','applyRefBLight'):'')+'</div>';
 }else{
   s+='<p>导入多张参考图或添加多组套图后，可一键整合每组的共同布光与色彩风格（自动识别组内换灯位）。</p>';
 }
 return s+'</div>';
}
// All style readouts use the same area as the fitter. Keep the gallery
// entry intact for display, cropping, and other workspaces.
const styleStats=new WeakMap();
function styleView(item){
 if(!item||item.crop)return item;
 const area=printFrame(item.img);
 if(!area)return item;
 if(!styleStats.has(item.img)){
   const p=prepare(item.img),stats=analyze(p,area);
   styleStats.set(item.img,{area,stats,study:signature(p,stats,area)});
 }
 return styleStats.get(item.img);
}
function stylePair(){
 const b=styleView(currentRef()),a=box?null:styleView(currentStudy());
 return {a:a?.study||study,b:b?.study,framed:!!(a?.area||b?.area)};
}
function compareSummary(a,b,framed=false){
 const row=(k,x,y)=>'<span>'+k+'</span><b>'+x+'</b><b>'+y+'</b>';
 const side=v=>v==null?'—':fmt(v)+' EV';
 return '<div class="stack"><div class="comparison">'+row(framed?'画面内对比':currentRef()?.crop?(box?'选区 / 裁切':'全图 / 裁切'):box?'选区 / 全图':'全图对比','A · 当前','B · 参考')+
 row('主色',paletteBar(a),paletteBar(b))+row('暗部面积',pct(a.shadow),pct(b.shadow))+
 row('灰度中位',a.median,b.median)+row('右 − 左',side(a.side),side(b.side))+
 row('暗 / 亮 P5–95',a.low+' – '+a.high,b.low+' – '+b.high)+'</div>'+
 '<details><summary>两图暗部位置 · 灰度低于 64</summary><div class="maps">'+shadowGrid(a)+shadowGrid(b)+'</div></details></div>';
}
function referencePanel(){
 const ref=currentRef();
 if(!ref)return groupSetsCard()+(photos.length>1?'<div class="grid">'+htmlBtn('从组照选','library')+'</div>':'')+lessonPanel();
 const fit=colorTransfer.current(),pair=stylePair();
 const strategy=fit.palette?'参考图色调集中。按亮度映射各段颜色，先压低原片杂色，再用分通道曲线着色。':
   '预览对 '+refs.length+' 张参考等权匹配，按 19 个亮度区间分开处理冷暖色和肤色，并拟合 RGB 分通道曲线。';
 return groupSetsCard()+'<div id="references"></div>'+
 '<details id="migrationSettings" open><summary>迁移预览设置 · 色彩 / 明暗 / 重打光</summary><div class="grid">'+htmlBtn('还原初始迁移','restoreStyle')+htmlBtn('恢复 A 原片','originalStyle')+'</div><p>'+strategy+(pair.framed?'已排除图版白边。':'')+'双图数据仅比较当前 A 与所选 B。'+(box?'A 使用选区。':'')+(ref.crop?'当前 B 仅分析裁切范围。':'')+'</p>'+
 range('色彩匹配','strength',0,100,1,'%')+range('明暗匹配','tone',0,100,1,'%')+range('明暗中的重打光','relight',0,100,1,'%')+
 '<p>重打光只改变 A，设为 0 可单看风格。按灯位近似模拟，无法重建被遮挡的细节。<br><span id="migrationStatus">'+migration.status()+'</span></p><details id="transferEvidence"><summary>高光与过渡色取样</summary><div></div></details></details>'+
 lessonPanel()+'<details><summary>A/B 数据与暗部位置</summary>'+compareSummary(pair.a,pair.b,pair.framed)+'</details>';
}
function updateStudyStatus(){
 const bar=$('studyStatus'),badge=$('groupBadge'),ref=currentRef(),set=refSets[activeRefSet];
 const reference=ref?'参考 B'+(refs.length>1?' · '+(referenceIndex+1)+'/'+refs.length:''):'';
 const applied=migration.origin();
 const groups=set&&refSets.length>1?'多组参考 · '+refSets.length+' 组':'';
 const label=[applied,groups].filter(Boolean).join(' · ');
 const file=ref?[set?.name,ref.name,ref.crop?'已裁切':''].filter(Boolean).join(' · '):'';
 $('refBadge').textContent=reference;
 badge.hidden=!label;badge.textContent=label;
 $('refName').textContent=file;
 bar.title=[reference,label,file].filter(Boolean).join(' · ');
 bar.hidden=!ref;
}
function setRefs(list,group=-1){
 activeRefSet=group;
 refs=list.slice();migration.invalidate();referenceIndex=0;paired=!!list.length;pairView='原图';
}
function renderRefs(){
 const el=$('references');if(!el)return;
 refs.forEach((r,i)=>{
   const b=btn('',()=>{if(i!==referenceIndex)migration.pickReference();referenceIndex=i;paired=true;mode='原片';refresh()},i===referenceIndex?'sel':'');
   b.append(thumbClone(referenceView(r).thumb));b.title=r.name;b.setAttribute('aria-label','对比 '+r.name);el.append(b);
 });
}
function markPixels(img,view){
 if(view==='原图')return img;
 const p=prepare(img),out=new ImageData(p.w,p.h);
 for(let i=0,j=0;i<p.k.length;i++,j+=4){
   const c=view==='伪色'?falseRGB(p,i):
     view==='暗部'&&p.k[i]<64?[46,179,255]:null;
   for(let f=0;f<3;f++)out.data[j+f]=c?c[f]:p.k[i];
   out.data[j+3]=255;
 }
 return out;
}
function drawPairBox(ctx,width){
 if(!box)return;
 ctx.strokeStyle='#72edff';ctx.lineWidth=Math.max(2,width/240);
 ctx.strokeRect(box[0],box[1],box[2]-box[0],box[3]-box[1]);
}
function drawPair(onlyA=false){
 const adjusted=pairMigration(),compare=pairSplitActive();
 if(!compare)clearPairSplit();
 const ref=currentRef();
 $('duo').classList.toggle('landscapes',photo.w>photo.h&&ref.img.width>ref.img.height);
 for(const [id,item] of [['A',currentStudy()],['B',ref]]){
   if(onlyA&&id==='B')continue;
   const canvas=$('pair'+id);
   const trial=acrDesk.pairActive();
   const img=trial?item.img:adjusted?(id==='A'?migratedPixels():item.img):markPixels(item.img,pairView);
   canvas.width=img.width;canvas.height=img.height;
   const ctx=canvas.getContext('2d');
   if(compare&&id==='A'){
     pairEffect=img;paintPairSplit(split);
   }else{
     if(trial&&id==='A'&&!acrDesk.allOff())ctx.drawImage(acrDesk.pixels(),0,0,img.width,img.height);
     else ctx.putImageData(img,0,0);
     if(id==='A')drawPairBox(ctx,img.width);
   }
   const caption=id==='B'?(item.crop?'参考 · 已裁切':'参考'):trial?'ACR 试看':compare?'原片 | 迁移效果':adjusted?'调整后':'当前';
   $('tag'+id).textContent=id+'  '+caption+' · '+item.name;
 }
 if(compare)layoutPairSplit();
}
function swapPair(){
 const ref=refSource(),i=photos.indexOf(ref);
 if(!ref)return;
 if(i<0){
   activeRefSet=-1;
   refs[referenceIndex]=photos[active];
   photos[active]=ref;
 }
 paired=true;mode='原片';loadStudy(i<0?active:i,{swap:true});
}
function togglePair(){
 if(!refs.length){
   if(photos.length<2)return $('ref').click();
   setRefs([photos[active===0?1:0]]);
 }else paired=!paired;
 if(paired&&![3,4,6].includes(page))return change(4);
 // Preserve the migrated A when switching between split, full image and A/B.
 if(page===4&&paired){
   if(mode==='ACR 试看'||mode==='对比')pairView=mode;
   else if(mode==='效果')pairView='迁移预览';
   else if(pairMigration()||pairView==='ACR 试看')pairView='原图';
 }
 mode=page===4&&!paired&&['ACR 试看','对比'].includes(pairView)?pairView:
   page===4&&!paired&&pairView==='迁移预览'?'效果':'原片';
 region=false;refresh();
}

function savePair(){
 const c=document.createElement('canvas');c.width=2048;c.height=1120;
 const ctx=c.getContext('2d');ctx.fillStyle='#0b111b';ctx.fillRect(0,0,c.width,c.height);
 ctx.font='26px sans-serif';
 for(const [i,id] of ['A','B'].entries()){
   const src=$('pair'+id),scale=Math.min(1000/src.width,1000/src.height);
   const w=src.width*scale,h=src.height*scale;
   ctx.fillStyle=i?'#ffc389':'#65edff';
   ctx.fillText($('tag'+id).textContent,24+i*1024,50,972);
   ctx.drawImage(src,512+i*1024-w/2,595-h/2,w,h);
   if(!i&&pairSplitActive()){
     ctx.fillStyle='#fff';ctx.fillRect(Math.round(512+w*(split-.5))-1,595-h/2,2,h);
   }
 }
 c.toBlob(blob=>blob?download('LightScope-双图.png',blob):toast('对比图保存失败'));
}
