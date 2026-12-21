// SPDX-License-Identifier: GPL-3.0-only
const portraitGroup=(()=>{
 const modes=['全员均衡','单主角','双主角','自定义'];
 const settings=new WeakMap();
 function init(img,result){
   const key=result.rect.join(','),faces=result.faces;
   let byCrop=settings.get(img);
   if(!byCrop)settings.set(img,byCrop=new Map());
   const fingerprint=faces.map(f=>f[1].join(',')).join(';');
   if(byCrop.get(key)?.fingerprint===fingerprint)return byCrop.get(key);
   const g={fingerprint,mode:0,single:0,pair:[0,1],slot:0,custom:null,skin:faces.map(()=>75)};
   if(byCrop.size>=8&&!byCrop.has(key))byCrop.delete(byCrop.keys().next().value);
   byCrop.set(key,g);
   return g;
 }
 function weights(g){
   return g.skin.map((_,i)=>g.mode===3?g.custom[i]:g.mode===2?(g.pair.includes(i)?4:1):g.mode===1&&i===g.single?3:1);
 }
 function choose(g,i){
   if(g.mode===1)g.single=i;
   if(g.mode===2){
     const pos=g.pair.indexOf(i);
     if(pos>=0)g.slot=pos;
     else{g.pair[g.slot]=i;g.slot=1-g.slot}
   }
 }
 function switchMode(g,m){
   if(m===3&&!g.custom){
     const w=weights(g);
     g.custom=w.map(v=>Math.round(100*v/Math.max(...w)));
   }
   g.mode=m;
 }
 function pose(points,rect){
   const [[x,y],[u,v],[nx,ny]]=points,dx=u-x,dy=v-y,d=Math.max(1,Math.hypot(dx,dy));
   const cx=(x+u)/2,cy=(y+v)/2,[l,t,r,b]=rect;
   const yaw=clamp(((nx-cx)*dx+(ny-cy)*dy)*1.95/(d*d),-.98,.98);
   const pitch=clamp((((ny-cy)*dx-(nx-cx)*dy)/(d*d)-.51)*1.15,-.48,.48);
   return {cx,cy,d,x:(cx-l)/(r-l),y:(cy-t)/(b-t),yaw,pitch,roll:-Math.atan2(dy,dx)};
 }
 function layout(people,rect){
   const aspect=(rect[2]-rect[0])/(rect[3]-rect[1]);
   const spans=people.map(p=>p.pose.d/Math.max(.72,Math.cos(p.pose.yaw)));
   const max=Math.max(...spans),anchor=people[spans.indexOf(max)].pose;
   // Anchor the largest head at the existing camera distance. The other
   // depths are relative estimates; an image has no absolute metric scale.
   const scale=Math.min(1.95,Math.max(.6,.076*(rect[3]-rect[1])/max));
   return people.map(({pose:p,id},i)=>{
     const z=Math.max(-.85,2.02*(1-max/spans[i]));
     const depth=(2.02-z)/2.02;
     return {id,x:clamp((p.x-.5)*aspect*scale*depth,-1.5,1.5),y:clamp(1.56+(anchor.y-p.y)*scale*depth,.78,1.92),
       z,yaw:p.yaw,pitch:p.pitch,roll:p.roll};
   });
 }
 function combine(people){
   const useful=people.filter(p=>p.weight&&p.shLight?.coeffs&&p.shLight.fit>=.38&&p.reading?.span);
   if(!useful.length)return null;
   const total=useful.reduce((s,p)=>s+p.weight*p.shLight.fit,0);
   const avg=f=>useful.reduce((s,p)=>s+f(p.shLight)*p.weight*p.shLight.fit/total,0);
   const coeffs=useful[0].shLight.coeffs.map((row,c)=>Array.from(row,(_,k)=>avg(sh=>sh.coeffs[c][k])));
   return {...decomposeLights(coeffs),fit:avg(sh=>sh.fit),count:useful.reduce((s,p)=>s+p.shLight.count,0),
     probe:renderLightProbeDataUrl(coeffs,72),source:'多人面部球谐'};
 }
 function panel(a,act){
   const g=a.group,w=weights(g),sum=w.reduce((s,v)=>s+v,0);
   const controls=(name,kind,i,v)=>'<label class="personSlider">'+name+'<input type="range" min="0" max="100" style="--v:'+v+'%" value="'+v+
     '" data-person="'+i+'" data-param="'+kind+'" aria-label="人物 '+(i+1)+name+'"><output>'+v+'%</output></label>';
   return '<div class="groupFit"><div class="grid">'+modes.map((m,i)=>act(m,'group'+i,g.mode===i)).join('')+'</div>'+
     (g.mode===2?'<div class="grid">'+g.pair.map((v,i)=>act('替换主角 '+(i+1)+' · 人物 '+(v+1),'slot'+i,g.slot===i)).join('')+'</div>':'')+
     '<p>点选照片中的脸或下方人物。'+(g.mode===2?'选择替换位，再点另一人。':'')+'拟合权重按比例计算，肤色保护单独生效。</p>'+
     a.people.map((p,i)=>{
       const hero=g.mode===1&&i===g.single||g.mode===2&&g.pair.includes(i);
       return '<section><div class="row">'+act((hero?'♛ ':'')+'人物 '+(i+1),'face'+i,a.face===i)+
         '<small>'+(p.reading?.span?'偏转 '+Math.round(p.pose.yaw*180/Math.PI)+'° · 权重 '+(100*w[i]/sum).toFixed(1)+'%':'定位待校准')+'</small></div>'+
         (g.mode===3?controls('拟合权重','weight',i,w[i]):'')+controls('肤色保护','skin',i,g.skin[i])+'</section>';
     }).join('')+act('用当前权重拟合灯阵','joint')+'</div>';
 }
 function overlay(a,xy){
   return a.people.map(({pose:p,id},i)=>{
     const [x,y]=xy([p.cx,p.cy]),rx=xy([p.d*1.18,0])[0],ry=xy([0,p.d*1.5])[1];
     const g=a.group,hero=g.mode===1&&g.single===id||g.mode===2&&g.pair.includes(id);
     const color=hero?'#ffd277':a.face===id?'#70fff4':'#fff';
     return '<g transform="translate('+x+' '+y+')" stroke="'+color+'"><ellipse rx="'+rx+'" ry="'+ry+'" cy="'+ry*.22+
       '" fill="none" stroke-dasharray="5 4"/><text text-anchor="middle" y="'+Math.max(16-y,-ry*.85)+'" fill="'+color+
       '" stroke="#151923" stroke-width="3" paint-order="stroke" font-size="15">'+(hero?'♛ ':'')+(i+1)+'</text></g>';
   }).join('');
 }
 function nearest(people,x,y){
   let chosen=-1,min=1.52;
   for(const {pose:p,id} of people){
     const dist=Math.hypot(x-p.cx,(y-p.cy-.28*p.d)*.8)/p.d;
     if(dist<min){chosen=id;min=dist}
   }
   return chosen;
 }
 return {init,weights,choose,switchMode,pose,layout,combine,panel,overlay,nearest};
})();
