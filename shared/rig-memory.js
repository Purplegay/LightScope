// 本地布光矫正学习库：记录每次手动矫正、用光照指纹 k-NN 即时纠偏新图、导出标准 JSONL 训练集，并支持连接本机视觉大模型自动调灯。
const rigMemory=(()=>{
 const KEY='lightscope_rig_memory_v1';
 const CFG_KEY='lightscope_rig_memory_cfg_v1';
 let entries=[];
 let cfg={enabled:true,endpoint:'auto',model:'qwen2.5vl-7b-q4'};
 let builtin={checked:false,available:false,model:''};
 const builtinBase=()=>location.protocol==='http:'||location.protocol==='https:'?location.pathname.replace(/\/$/,''):'';
 async function probeBuiltin(){
   const base=builtinBase();
   if(!base)return builtin;
   try{
     const r=await fetch(base+'/api/rig-llm-status');
     if(r.ok){const j=await r.json();builtin={checked:true,available:!!j.available,model:j.model||''}}
   }catch{}
   return builtin;
 }
 probeBuiltin();
 try{
   const raw=localStorage.getItem(KEY);
   if(raw)entries=JSON.parse(raw)||[];
   const c=localStorage.getItem(CFG_KEY);
   if(c)cfg={...cfg,...JSON.parse(c)};
 }catch{}

 function save(){
   try{
     // 限制最多保留 80 条带缩略图的本地记录，避免超出 localStorage 配额
     if(entries.length>80)entries=entries.slice(-80);
     localStorage.setItem(KEY,JSON.stringify(entries));
     localStorage.setItem(CFG_KEY,JSON.stringify(cfg));
   }catch{
     // 若配额不足，剥离较早记录的缩略图后重试
     for(let i=0;i<Math.max(0,entries.length-15);i++)delete entries[i].thumb;
     try{localStorage.setItem(KEY,JSON.stringify(entries))}catch{}
   }
 }

 // 提取 32 维光照指纹向量（4x3 空间亮度/色度 + 上下左右梯度 + 暗部/高光占比 + 6 类语义占比）
 function extractFeature(p,boxRect){
   if(!p?.d||!p.w||!p.h)return null;
   const [l,t,r,b]=boxRect||[0,0,p.w,p.h];
   const rw=Math.max(1,r-l),rh=Math.max(1,b-t);
   const step=Math.max(2,round(Math.max(rw,rh)/64));
   const gw=4,gh=3;
   const gridY=new Float64Array(gw*gh),gridN=new Float64Array(gw*gh);
   const gridR=new Float64Array(gw*gh),gridB=new Float64Array(gw*gh);
   let dark=0,bright=0,tot=0,leftY=0,rightY=0,topY=0,botY=0;
   for(let y=t;y<b;y+=step)for(let x=l;x<r;x+=step){
     const nx=(x-l)/rw,ny=(y-t)/rh;
     const j=(y*p.w+x)*4,dr=p.d[j],dg=p.d[j+1],db=p.d[j+2];
     const Y=(.2126*lin[dr]+.7152*lin[dg]+.0722*lin[db]);
     const gx=clamp(Math.floor(nx*gw),0,gw-1),gy=clamp(Math.floor(ny*gh),0,gh-1),gi=gy*gw+gx;
     gridY[gi]+=Y;gridR[gi]+=lin[dr]-lin[dg];gridB[gi]+=lin[db]-lin[dg];gridN[gi]++;
     if(Math.max(dr,dg,db)<55)dark++;
     if(Math.max(dr,dg,db)>235)bright++;
     if(nx<.5)leftY+=Y;else rightY+=Y;
     if(ny<.5)topY+=Y;else botY+=Y;
     tot++;
   }
   if(!tot)return null;
   const vec=[];
   for(let i=0;i<gw*gh;i++){
     const n=Math.max(1,gridN[i]);
     vec.push(+(gridY[i]/n).toFixed(4));
   }
   for(let i=0;i<gw*gh;i++){
     const n=Math.max(1,gridN[i]);
     vec.push(+clamp((gridR[i]/n)*1.5,-1,1).toFixed(4));
   }
   vec.push(+(dark/tot).toFixed(4),+(bright/tot).toFixed(4));
   const lr=(rightY-leftY)/Math.max(1e-4,rightY+leftY);
   const tb=(topY-botY)/Math.max(1e-4,topY+botY);
   vec.push(+lr.toFixed(4),+tb.toFixed(4));
   // 补充 4 个色偏全局均值（左/右 蓝偏）
   let lBlue=0,rBlue=0,lRed=0,rRed=0;
   for(let gy=0;gy<gh;gy++){
     for(let gx=0;gx<2;gx++){const i=gy*gw+gx,n=Math.max(1,gridN[i]);lBlue+=gridB[i]/n;lRed+=gridR[i]/n}
     for(let gx=2;gx<4;gx++){const i=gy*gw+gx,n=Math.max(1,gridN[i]);rBlue+=gridB[i]/n;rRed+=gridR[i]/n}
   }
   vec.push(+(lBlue/6).toFixed(4),+(rBlue/6).toFixed(4),+(lRed/6).toFixed(4),+(rRed/6).toFixed(4));
   return vec;
 }

 function cosine(a,b){
   if(!a||!b||a.length!==b.length)return 0;
   let dot=0,na=0,nb=0;
   for(let i=0;i<a.length;i++){dot+=a[i]*b[i];na+=a[i]*a[i];nb+=b[i]*b[i]}
   return na>1e-8&&nb>1e-8?dot/Math.sqrt(na*nb):0;
 }

 function snapThumb(p,boxRect){
   try{
     const [l,t,r,b]=boxRect||[0,0,p.w,p.h];
     const rw=r-l,rh=b-t,sc=Math.min(1,384/Math.max(rw,rh));
     const src=document.createElement('canvas');src.width=p.w;src.height=p.h;
     src.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(p.d),p.w,p.h),0,0);
     const dst=document.createElement('canvas');dst.width=Math.max(1,round(rw*sc));dst.height=Math.max(1,round(rh*sc));
     dst.getContext('2d').drawImage(src,l,t,rw,rh,0,0,dst.width,dst.height);
     src.width=1;
     return dst.toDataURL('image/jpeg',.82);
   }catch{return ''}
 }

 function cleanLights(list){
   return (list||[]).slice(0,10).map(L=>({
     role:L.role||'辅灯',layer:lightTarget(L)==='背景'?'背景':'主体',...lightGeometry(L),
     angle:round(clamp(L.angle||0,-180,180)),
     height:round(clamp(L.height||20,0,75)),
     ev:+(clamp(L.ev||0,-5,2)).toFixed(2),
     hex:L.hex||'#FFF4E8',label:L.label||'中性白 ~5600K',isRgb:!!L.isRgb,
     modifier:L.modifier||defaultModifier(L,0),soft:L.soft||'中柔光',note:L.note||''
   }));
 }

 function remember(p,boxRect,lights,note='',autoLights=null){
   const feat=extractFeature(p,boxRect);
   if(!feat||!lights?.length)return null;
   const rec={
     id:'c_'+Date.now().toString(36),
     ts:new Date().toISOString(),
     photo:photos[active]?.name||'未命名',
     note:(note||'').trim(),
     feature:feat,
     autoLights:autoLights?cleanLights(autoLights):null,
     lights:cleanLights(lights),
     thumb:snapThumb(p,boxRect)
   };
   entries.push(rec);
   save();
   return rec;
 }

 function findSimilar(p,boxRect,topK=3){
   if(!entries.length)return [];
   const feat=extractFeature(p,boxRect);
   if(!feat)return [];
   return entries.map(e=>({entry:e,sim:cosine(feat,e.feature)}))
     .filter(x=>x.sim>=.82)
     .sort((a,b)=>b.sim-a.sim)
     .slice(0,topK);
 }

 // 用历史矫正库对自动反推结果做即时相似纠偏
 function calibrate(p,boxRect,autoOut){
   if(!cfg.enabled||!entries.length||!autoOut?.lights?.length)return autoOut;
   const hits=findSimilar(p,boxRect,2);
   if(!hits.length||hits[0].sim<.88)return autoOut;
   const best=hits[0];
   const learned=best.entry.lights.map((L,i)=>{
     const meta=hexToLightMeta(L.hex);
     return {
       ...L,...meta,
       note:(L.note?L.note+' · ':'')+`参考历史矫正「${best.entry.note||best.entry.photo}」（相似度 ${round(best.sim*100)}%）`
     };
   });
   return {
     ...autoOut,comparison:null,floorProfile:null,floorSurface:null,
     lights:learned,
     source:`历史矫正学习（${round(best.sim*100)}% 匹配）`,
     summary:`已套用你之前矫正的相似布光「${best.entry.note||best.entry.photo}」（${learned.length} 盏灯）`
   };
 }

 function exportJsonl(){
   if(!entries.length)return '';
   return entries.map(e=>JSON.stringify({
     id:e.id,ts:e.ts,photo:e.photo,note:e.note,
     feature:e.feature,auto_lights:e.autoLights,corrected_lights:e.lights,
     image:e.thumb||undefined
   })).join('\n');
 }

 function importJsonl(text){
   let added=0;
   for(const line of String(text||'').split(/\r?\n/)){
     const s=line.trim();if(!s)continue;
     try{
       const o=JSON.parse(s);
       const lights=o.corrected_lights||o.lights;
       if(!Array.isArray(lights)||!lights.length||!Array.isArray(o.feature))continue;
       if(entries.some(e=>e.id===o.id))continue;
       entries.push({
         id:o.id||'imp_'+Date.now().toString(36)+'_'+added,
         ts:o.ts||new Date().toISOString(),
         photo:o.photo||'导入样本',note:o.note||'',
         feature:o.feature,autoLights:o.auto_lights||null,
         lights:cleanLights(lights),thumb:o.image||''
       });
       added++;
     }catch{}
   }
   if(added)save();
   return added;
 }

 // 内置离线中文自然语言调灯解析器（即使未启动 Ollama/LM Studio 也能秒执行常见口令）
 function applyVoiceCommand(instruction,curLights){
   const text=String(instruction||'').trim();
   if(!text)return null;
   let lights=(curLights||[]).map(l=>({...l}));
   const changes=[];
   const colorMap=[
     [/中性白|正白|自然白|白光/, '#FFF8F2'],
     [/暖白|暖光|偏暖|暖黄/, '#FFC186'],
     [/冷白|偏冷/, '#E4F0FF'],
     [/品红|洋红|粉紫|玫红|粉红|粉色/, '#F058E8'],
     [/紫色|紫光|蓝紫|紫/, '#A86BFF'],
     [/青蓝|青色|青光|冰蓝/, '#38D8FF'],
     [/蓝色|蓝光|蓝/, '#4C7EFF'],
     [/红色|红光|暗红|红/, '#FF4545'],
     [/橙色|橙光|琥珀|橙/, '#FF8B38'],
     [/绿色|绿光|绿/, '#44E688'],
     [/黄色|黄光|黄/, '#FFE055']
   ];
   const modMap=[
     [/八角|大柔光/, '八角柔光箱'],
     [/抛物线|深口/, '深口抛物线'],
     [/条形|长条/, '条形柔光箱'],
     [/雷达罩|美人碟/, '雷达罩'],
     [/菲涅尔|fresnel/i, '菲涅尔聚光灯'],
     [/束光筒|猪嘴|裸灯|硬光/, '束光筒/裸灯'],
     [/灯管|棒灯|光棒/, 'RGB 灯管'],
     [/洗墙|背景灯/, '洗墙灯'],
     [/反光板|白板|米菠萝/, '反光板']
   ];
   const findTarget=(seg)=>{
     const mNum=seg.match(/(?:#|第)?\s*([1-9]|10)\s*号?/);
     if(mNum){const idx=+mNum[1]-1;if(idx>=0&&idx<lights.length)return idx}
     for(const r of ['主灯','辅灯','背光','轮廓','背景','色光','补光']){
       if(seg.includes(r)){const idx=lights.findIndex(l=>l.role===r);if(idx>=0)return idx}
     }
     return clamp(rigState?.selected||0,0,Math.max(0,lights.length-1));
   };
   const parseDir=(seg)=>{
     const mDeg=seg.match(/([+-]?\d{1,3})\s*度|([+-]?\d{1,3})°/);
     if(mDeg){
       let v=+(mDeg[1]??mDeg[2]);
       if(/左/.test(seg)&&v>0)v=-v;
       if(/右/.test(seg)&&v<0)v=-v;
       return clamp(v,-180,180);
     }
     if(/正前|相机前|正面/.test(seg))return 0;
     if(/正后|背后正中/.test(seg))return 175;
     if(/左后|左背/.test(seg))return -140;
     if(/右后|右背/.test(seg))return 140;
     if(/左前/.test(seg))return -42;
     if(/右前/.test(seg))return 42;
     if(/左侧|左边|往左|偏左/.test(seg))return -65;
     if(/右侧|右边|往右|偏右/.test(seg))return 65;
     return null;
   };
   const clauses=text.split(/[，,。；;！!\n]+/).map(s=>s.trim()).filter(Boolean);
   for(const seg of clauses){
     // 1. 删除灯
     if(/删|去掉|移除|不要|没有这个|没有这盏/.test(seg)&&lights.length>1){
       const idx=findTarget(seg);
       if(idx>0||(idx===0&&/1|主灯/.test(seg)&&lights.length>1)){
         const rm=lights.splice(idx,1)[0];
         changes.push('删除 '+rm.role);
         continue;
       }
     }
     // 2. 新增灯
     if(/加一盏|加个|新增|补一盏|增加/.test(seg)&&lights.length<10){
       const role=['背光','背景','轮廓','色光','辅灯','补光'].find(r=>seg.includes(r))||'辅灯';
       const ang=parseDir(seg)??(role==='轮廓'?106:role==='背光'||role==='背景'?145:55);
       const mH=seg.match(/(?:仰角|高度|抬高到|高)\s*(\d{1,2})/);
       const h=mH?clamp(+mH[1],0,75):(/底光|地面|低/.test(seg)?6:/高|顶/.test(seg)?48:26);
       const hexHit=colorMap.find(([re])=>re.test(seg))?.[1]||'#FFF4E8';
       const meta=hexToLightMeta(hexHit);
       const mod=modMap.find(([re])=>re.test(seg))?.[1]||defaultModifier({role,...meta},lights.length);
       lights.push({role,layer:role==='背景'?'背景':'主体',angle:ang,height:h,ev:role==='背光'?.5:-.8,...meta,modifier:mod,soft:modifierSpec(mod).soft,note:'按口令新增'});
       changes.push('新增 '+role+'('+ang+'°)');
       continue;
     }
     // 3. 修改指定灯位属性
     const idx=findTarget(seg),L=lights[idx];
     if(!L)continue;
     let touched=false;
     const dir=parseDir(seg);
     if(dir!=null){L.angle=dir;touched=true;changes.push('#'+(idx+1)+L.role+'→'+dir+'°')}
     const mEl=seg.match(/(?:仰角|高度|抬到|降到)\s*(\d{1,2})/);
     if(mEl){L.height=clamp(+mEl[1],0,75);touched=true;changes.push('#'+(idx+1)+'仰角→'+L.height+'°')}
     else if(/抬高|调高|高一点|高位|顶光/.test(seg)){L.height=clamp(L.height+15,0,75);touched=true;changes.push('#'+(idx+1)+'调高')}
     else if(/压低|调低|低一点|底光|地面反/.test(seg)){L.height=clamp(Math.min(L.height-15,12),0,75);touched=true;changes.push('#'+(idx+1)+'调低')}
     const colHit=colorMap.find(([re])=>re.test(seg));
     if(colHit){const meta=hexToLightMeta(colHit[1]);Object.assign(L,meta);touched=true;changes.push('#'+(idx+1)+'改色→'+meta.label)}
     const modHit=modMap.find(([re])=>re.test(seg));
     if(modHit){L.modifier=modHit[1];L.soft=modifierSpec(modHit[1]).soft;touched=true;changes.push('#'+(idx+1)+'换'+modHit[1])}
     if(/调亮|亮一点|加强|加亮/.test(seg)){L.ev=+(clamp((L.ev||0)+.6,-5,2)).toFixed(2);touched=true;changes.push('#'+(idx+1)+'加亮')}
     if(/调暗|暗一点|减弱|压暗/.test(seg)){L.ev=+(clamp((L.ev||0)-.6,-5,2)).toFixed(2);touched=true;changes.push('#'+(idx+1)+'压暗')}
     for(const r of ['背光','背景','轮廓','色光','辅灯','补光']){
       if(seg.includes('改成'+r)||seg.includes('改为'+r)){L.role=r;L.layer=r==='背景'?'背景':'主体';touched=true;changes.push('#'+(idx+1)+'→'+r)}
     }
     if(touched)L.note='已按指令微调：'+seg;
   }
   return changes.length?{lights,summary:changes.join('、'),source:'口令智能调灯'}:null;
 }

 // 调用本机 OpenAI 兼容视觉大模型（Ollama / LM Studio / llama-server），支持多轮上下句对话上下文 + 历史矫正 Few-Shot 自动调整灯阵
 async function autoAdjustWithLocalLlm(p,boxRect,curLights,userInstruction='',chatHistory=[]){
   const thumb=snapThumb(p,boxRect);
   const hits=findSimilar(p,boxRect,2);
   const fewShot=hits.length
     ?'以下是摄影师之前对相似画面的真实矫正案例（请严格学习他的布光判断习惯）：\n'+
       hits.map((h,i)=>`案例${i+1}(相似度${round(h.sim*100)}% ${h.entry.note||''}): `+JSON.stringify(h.entry.lights.map(l=>({role:l.role,angle:l.angle,height:l.height,ev:l.ev,hex:l.hex,modifier:l.modifier})))).join('\n')
     :'';
   const histText=(chatHistory||[]).length
     ?'【此前多轮对话上下文（请结合上下文理解“它/再调高一点/偏右一点”等指代）】：\n'+
       chatHistory.slice(-6).map(m=>(m.role==='user'?'摄影师：':'灯光指导：')+m.text).join('\n')
     :'';
   const curJson=JSON.stringify((curLights||[]).map(l=>({role:l.role,angle:l.angle,height:l.height,ev:l.ev,hex:l.hex,modifier:l.modifier,...lightGeometry(l)})));
   const prompt=[
     '你是专业商业棚拍灯光指导。请看这张照片和【当前灯阵】，只按摄影师的最新口头指令对灯阵做精准修改，并用简洁中文回复说明改了什么。',
     histText,
     userInstruction?'【摄影师最新指令（最高优先级）】：'+userInstruction:'【任务】：审查画面受光、阴影与背景染色，修正明显不合理的灯位。',
     '【严格左右坐标系（切勿搞反！）】：',
     '- 照片/画面左侧（= 面对镜头人物的右手边）：一律用负角（左前 -30到-60，正左 -90，左后 -125到-165）。',
     '- 照片/画面右侧（= 面对镜头人物的左手边）：一律用正角（右前 +30到+60，正右 +90，右后 +125到+165）。',
     '- 相机正前 0°，人物正后 ±175°；height 为仰角 0~75（底光/地面反光 0~10）；ev 为亮度 -5~+2。',
     '【严格最小改动原则】：',
     '1) 摄影师没要求删除、没要求改色的灯（尤其是背景染色灯、红/蓝/紫 RGB 灯的 hex 颜色与位置），必须原样完整保留在 lights 数组中，严禁擅自删掉或洗成白光！',
     '2) 只有摄影师明确要求删除的灯才从数组移除；绝不能输出“删除xxx”作为数组元素。',
     '3) role 只能填：主灯、辅灯、补光、背光、轮廓、背景、色光；modifier 只能填：八角柔光箱、深口抛物线、条形柔光箱、雷达罩、菲涅尔聚光灯、束光筒/裸灯、RGB 灯管、洗墙灯、反光板。',
     fewShot,
     '【当前灯阵（请在此基础上做增量修改，保留未提及的灯和颜色）】：'+curJson,
     '只返回合法 JSON（不要 Markdown 代码块，不要抄占位符）：{"reply":"2句中文说明你改了哪盏灯到什么位置","summary":"一句话改动摘要","lights":[{"role":"<角色>","angle":<整数>,"height":<整数>,"ev":<数值>,"hex":"<#RRGGBB>","modifier":"<附件>","note":"<简短说明>"}]}'
   ].filter(Boolean).join('\n');
   try{
     let targetUrl=cfg.endpoint;
     let targetModel=cfg.model||'qwen2.5vl-7b-q4';
     if(!targetUrl||targetUrl==='auto'||targetUrl.includes('11434')){
       const b=await probeBuiltin();
       if(b.available){targetUrl=builtinBase()+'/api/rig-llm-chat';targetModel=b.model||targetModel}
       else if(!targetUrl||targetUrl==='auto')targetUrl='http://127.0.0.1:11434/v1/chat/completions';
     }
     const res=await fetch(targetUrl,{
       method:'POST',headers:{'Content-Type':'application/json'},
       body:JSON.stringify({
         model:targetModel,temperature:0.15,max_tokens:1000,
         messages:[{role:'user',content:[{type:'text',text:prompt},...(thumb?[{type:'image_url',image_url:{url:thumb}}]:[])]}]
       })
     });
     if(!res.ok)throw Error('HTTP '+res.status);
     const data=await res.json();
     const text=data?.choices?.[0]?.message?.content||'';
     const m=text.match(/\{[\s\S]*\}/);
     if(!m)throw Error('未返回有效 JSON');
     const parsed=JSON.parse(m[0]);
     const validRaw=(parsed.lights||[]).filter(L=>L&&typeof L.angle==='number'&&Number.isFinite(L.angle)&&!/删|移除|去掉/.test(String(L.role||'')));
     if(!validRaw.length)throw Error('返回灯阵为空');
     const normRole=(r,i)=>{
       const s=String(r||'');
       if(i===0&&/主/.test(s))return '主灯';
       if(/背光/.test(s))return '背光';
       if(/背景|洗墙/.test(s))return '背景';
       if(/轮廓|发丝/.test(s))return '轮廓';
       if(/反光|底光|补/.test(s))return '补光';
       if(/色/.test(s))return '色光';
       return /辅/.test(s)?'辅灯':(i===0?'主灯':'辅灯');
     };
     const remaining=new Set(curLights||[]);
     const lights=validRaw.slice(0,10).map((L,i)=>{
       const role=normRole(L.role,i);
       const delta=l=>Math.abs(wrapHeadAngle(l.angle-L.angle));
       const old=[...remaining].filter(l=>l.role===role).sort((a,b)=>delta(a)-delta(b))[0];
       remaining.delete(old);
       const meta=hexToLightMeta(L.hex||'#FFF4E8');
       const mod=(/反光|底光/.test(String(L.role||''))&&!L.modifier)?'反光板':(L.modifier||defaultModifier({role,...meta},i));
       return {
         role,
         layer:role==='背景'?'背景':'主体',
         ...lightGeometry(old||{}),
         angle:round(clamp(+L.angle||0,-180,180)),
         height:round(clamp(+L.height||25,0,75)),
         ev:+(clamp(+L.ev||0,-5,2)).toFixed(2),
         ...meta,
         modifier:mod,
         soft:modifierSpec(mod).soft,
         note:L.note||''
       };
     });
     // 防丢失安全网：若用户未要求删除/去色，自动补回被模型意外遗漏的原有背景染色/RGB色光灯
     const askedDelete=/删|去掉|移除|不要|清空|取消/.test(userInstruction||'');
     if(!askedDelete&&(curLights||[]).length){
       for(const old of curLights){
         if(lightTarget(old)==='主体'&&!old.isRgb)continue;
         const exists=lights.some(n=>lightTarget(n)===lightTarget(old)&&Math.sign(n.angle)===Math.sign(old.angle)&&(n.role===old.role||(n.isRgb&&old.isRgb&&Math.abs((n.hue||0)-(old.hue||0))<40)));
         if(!exists&&lights.length<10)lights.push({...old});
       }
     }
     const summary=parsed.summary||'本地 7B 视觉模型已按指令调整灯阵';
     const reply=parsed.reply||summary;
     return {lights,summary,reply,source:'本地 7B 视觉模型调灯'};
   }catch(err){
     // 若本机未启动 7B 服务，但用户给了具体口令，自动回退到内置离线自然语言解析器立刻执行！
     if(userInstruction){
       const local=applyVoiceCommand(userInstruction,curLights);
       if(local)return {...local,reply:'已通过离线口令引擎执行：'+local.summary};
     }
     throw Error('本机视觉大模型未连接（'+err.message+'），可直接在输入框用具体指令如「删掉2号灯，主灯改左前45度中性白」离线即时调整');
   }
 }

 return {
   list:()=>entries,
   count:()=>entries.length,
   getConfig:()=>({...cfg}),
   getBuiltin:()=>({...builtin}),
   probeBuiltin,
   setConfig:patch=>{cfg={...cfg,...patch};save()},
   remember,
   remove:id=>{entries=entries.filter(e=>e.id!==id);save()},
   clear:()=>{entries=[];save()},
   findSimilar,
   calibrate,
   exportJsonl,
   importJsonl,
   applyVoiceCommand,
   autoAdjustWithLocalLlm
 };
})()
