(async()=>{
 // Blackout and overfill must fail even if the rest of the frame improves.
 {
   const w=96,h=96,rect=[0,0,w,h],camera={foreground:()=>true,projectFace:(x,y)=>[48+50*x,16+50*(1.56-y)]};
   const solid=v=>{const img=new ImageData(w,h);img.data.fill(v);return img};
   const mask={w,h,rect,masks:Array.from({length:6},()=>new Uint8Array(w*h))};
   const make=(v,extra={})=>portraitFit.create({photo:prepare(solid(v)),camera,mask,w,h,rect,...extra});
   if(make(200))throw Error('Face inferred without any evidence');
   for(let y=15;y<35;y++)mask.masks[3].fill(225,y*w+30,y*w+49);
   mask.masks[3][w*95+94]=255;
   const detected={...mask,faces:[{}]},small=[[31,22],[47,22],[39,30]];
   if(!portraitFit.supportsSmall(detected,small,16,false)||
     portraitFit.supportsSmall(detected,small,15,false)||portraitFit.supportsSmall(mask,small,16,false)||
     portraitFit.supportsSmall(detected,small,16,true)||portraitFit.supportsSmall(detected,[...small,[84,80]],16,false))
     throw Error('Compact face needs corroborating landmarks and a connected skin mask');
   if(make(200,{rect:[55,0,96,96]})||make(200,{camera:{...camera,foreground:()=>false}}))throw Error('Face outside crop or off mannequin');
   for(const [goal,bad] of [[210,36],[36,210]]){
     const meter=make(goal),a={portrait:meter.score(solid(goal))},b={portrait:meter.score(solid(bad))};
     if(a.portrait.error||a.portrait.parts.length!==1||portraitFit.preserves(b,a)||!portraitFit.preserves(a,b))
       throw Error('Face exposure protection failed');
   }
   const manual=make(180,{report:{manual:true,points:[[35,28],[65,28],[50,43]]},
     reading:{span:30,shades:[{name:'颧骨',a:[34,40],b:[66,40]}]}});
   const img=solid(180),a={portrait:manual.score(img)};
   const nose=4*(17*w+48);
   img.data.fill(0,nose,nose+3);
   if(a.portrait.parts.length!==3||portraitFit.preserves({portrait:manual.score(img)},a))
     throw Error('Nose shadow ignored');
 }
 // A sub-degree stand move and a compensating head turn are needed
 // together. Reject a lower total if it darkens a receiver.
 {
   const lamp={angle:0,height:8,ev:0,headYaw:0,role:'主灯',hex:'#FFFFFF'};
   function evaluate(plan){
     const l=plan[0],d=Math.abs(l.angle-.5)+Math.abs(headAngle(l,'headYaw')+1);
     const unsafe=l.ev>.01;
     return {plan,error:unsafe?0:1+d,readings:[0,unsafe?9:0,0,d].map(absolute=>({absolute,target:100,rendered:100-absolute}))};
   }
   const result=await lightingSearch.balance(evaluate([lamp]),evaluate,()=>true,async()=>{},true);
   if(result.best.readings[3].absolute||result.best.readings[1].absolute||result.best.plan.length!==1)
     throw Error('Joint wall and fold fit failed');
 }
 // Actual Qwen response shapes, with a single lamp number in brackets.
 {
   const lamp={angle:28,height:23,ev:-1,role:'主灯',hex:'#FFFFFF'};
   const score=plan=>({plan,error:Math.abs(plan[0].ev)});
   const offer=lampId=>lightingSearch.propose(JSON.stringify({lamp:lampId,search:['明暗调功率和距离','褶皱调入射角与阴影']}),
     score([lamp]),score,null,null,()=>true,async()=>{},false,0);
   const good=await offer([1]);
   if(!good.count||good.trials.length!==2||!good.winner||good.winner.error>=1||(await offer([1,2])).count||(await offer([99])).count)
     throw Error('Model lamp or search direction parsing');
 }
 // A smooth floor pool and a lower-facing fold, mirrored and recoloured.
 // Go through automatic selection, never a manual one-light cap.
 for(const sign of [-1,1]){
   const frame=new ImageData(160,160);
   for(let y=0;y<160;y++)for(let x=0;x<160;x++){
     const u=x/160,v=y/160,dx=u-.5;
     const body=Math.abs(dx)<.20&&v>.1&&v<.8;
     const pool=Math.exp(-((dx-sign*.35)**2)/.012);
     const k=body?(v<.47?43:v<.61?198:66):150+90*pool*clamp((v-.76)/.24);
     const color=sign>0?[k,k*.89,k*.79]:[k*.82,k,k*.95];
     frame.data.set([...color,255],4*(y*160+x));
   }
   // Printed photograph surrounded by a border and a sparse credit line.
   const paper=new ImageData(216,288);paper.data.fill(255);
   for(let y=0;y<160;y++)paper.data.set(frame.data.subarray(y*640,y*640+640),4*((y+64)*216+28));
   for(let x=94;x<122;x++)paper.data.set([160,160,160,255],4*(250*216+x));
   setRefs([]);photos=[entry('图版',paper)];loadStudy(0);change(6);
   if(box||String(lightingRect())!=='28,64,188,224'||rigState.lights.length!==1||!rigState.comparison?.prefer||
      !rigState.floorProfile||photo.w!==216||String(whiteMargins(paper))!=='28,64,28,64')throw Error('Border mistaken for backlight');
   const fringe=new ImageData(paper.data.slice(),216,288);
   // An interpolated outer row can be partially white.
   for(let x=28;x<118;x++)fringe.data.set([255,255,255,255],4*(64*216+x));
   if(String(printFrame(fringe))!=='28,64,188,224')throw Error('Lost resampled print edge');
   box=[30,66,180,220];
   if(lightingRect()!==box)throw Error('Ignored explicit selection');
   const white=new ImageData(216,288);white.data.fill(255);
   for(let y=0;y<288;y++)for(let x=0;x<216;x++)if((x-108)**2+(y-144)**2<80**2)
     white.data.set([16,26,36,255],4*(216*y+x));
   if(printFrame(white))throw Error('Cropped white backdrop');
   setRefs([]);photos=[entry('地板',frame)];loadStudy(0);change(6);
   reEstimateRig(0);
   const cmp=rigState.comparison;
   if(!cmp?.prefer||rigState.targetCount||rigState.lights.length!==1||rigState.lights[0].angle*sign<=0||
     rigState.lights[0].headPitch>=0)throw Error('Floor inference '+JSON.stringify([sign,cmp?.scores,rigState.source]));
   if(!cmp.multi[1]||cmp.scores.length!==3)throw Error('Lost comparison');
   const readings=floorLight.localErrors(cmp.regions,frame);
   if(readings.compare(frame).some(q=>q.absolute||q.relative)||!rigState.floorProfile)throw Error('Invalid receiver measurements');
   const p=prepare(frame);
   for(const hint of [{role:'背光',linRgb:[1,1,1]},{role:'背景',linRgb:[1,.15,.8]},
     {role:'轮廓',linRgb:lampColor(cmp.bounce[0]),edgeContrast:40}]){
     const alt=floorLight.compare(p,null,[hint],null,cmp.multi);
     if(!alt?.independent||alt.prefer)throw Error('Lost independent '+hint.role);
   }
   const shadow=new ImageData(frame.data.slice(),160,160);
   for(let y=25;y<66;y++)for(let x=0;x<160;x++){
     if(Math.abs(x-12)<3||Math.abs(x-29)<3)shadow.data.set([0,1,2].map(k=>frame.data[4*(y*160+x)+k]*.46),4*(y*160+x));
   }
   const shadowChoice=floorLight.compare(prepare(shadow),null,[],null,cmp.multi);
   if(!shadowChoice?.independent||shadowChoice.prefer)throw Error('Double shadow ignored');
   const extra=new ImageData(frame.data.slice(),160,160);
   for(let y=2;y<33;y++)for(let x=5;x<30;x++)extra.data.set([255,255,255,255],4*(y*160+x));
   photos=[entry('逆光与地板',extra)];loadStudy(0);reEstimateRig(0);
   if(!rigState.lights.some(l=>l.role==='背光')||rigState.lights.length<2)throw Error('Lost backlight in floor scene');
   photos=[entry('地板',frame)];loadStudy(0);
   reEstimateRig(3);
   if(rigState.comparison||rigState.floorProfile||rigState.floorSurface||rigState.targetCount!==3)throw Error('Manual count overridden');
   rigState.targetCount=0;
 }
 // Distinguish diffuse paint, an occluding red prop, and a coloured
 // spotlight on a different coloured wall. Check the actual automatic rig.
 for(const sign of [-1,1])for(const kind of ['paint','prop','spot','warm']){
   const width=240,height=180,frame=new ImageData(width,height);
   for(let y=0;y<height;y++)for(let x=0;x<width;x++){
     const u=sign<0?x:width-1-x,v=85+x*.28-y*.15;
     const g=Math.exp(-(((u-40)/32)**2+((y-60)/40)**2));
     const rgb=x>70&&x<170?[v,v,v]:kind==='prop'?(u>7&&u<52&&y>23&&y<146?[200,55,65]:[125,125,125]):
       kind==='warm'?[42+211*g,76+81*g,164+6*g]:kind==='spot'?[70+10*g,70+60*g,70+177*g]:[42,76,164];
     frame.data.set([...rgb,255],(y*width+x)*4);
   }
   setRefs([]);photos=[entry(kind,frame)];loadStudy(0);change(6);reEstimateRig(0);
   const expected=kind==='spot'||kind==='warm',walls=rigState.backdrop?.wall;
   const wash=rigState.lights.filter(l=>l.role==='背景');
   if(wash.length!==Number(expected)||expected&&wash[0].angle*sign<=0)throw Error('Wrong background count/side '+kind+' '+sign);
   if(kind==='prop'&&walls?.some(Boolean))throw Error('Prop coloured the wall');
   if((kind==='paint'||kind==='warm')&&!walls?.every(c=>c&&c[2]>c[0]*3))throw Error('Blue paint lost '+kind);
   if(kind==='warm'&&hexToLightMeta(wash[0].hex).rgb[2]>145)throw Error('Paint contaminated lamp');
   if(kind==='paint'){
     reEstimateRig(3);
     if(rigState.targetCount!==3||rigState.lights.length!==3)throw Error('Background changed fixed count');
     reEstimateRig(0);
   }
 }
 const sample=new ImageData(96,80);
 for(let y=0;y<80;y++)for(let x=0;x<96;x++){
   const c=x<38?[145,177,255]:x>58?[239,158,255]:[202,202,202];
   sample.data.set([...c,255],4*(y*96+x));
 }
 setRefs([]);photos=[entry('灯色测试',sample)];loadStudy(0);change(6);
 const cues=sceneColorCues(prepare(sample));
 const blue=l=>l.angle<0&&l.hue>200&&l.hue<252;
 const pink=l=>l.angle>0&&l.hue>270&&l.hue<325;
 if(!cues.some(pink)||!cues.some(blue))throw Error('Clipped pink or blue missed');
 const masks=Array.from({length:6},()=>new Uint8Array(96*80));
 for(let i=0;i<96*80;i++)masks[i%96>58?4:0][i]=255;
 const seg={masks,rect:[0,0,96,80],w:96,h:80};
 if(sceneColorCues(prepare(sample),null,seg).some(pink))throw Error('Clothing alone triggered pink');
 const portraitSample=new ImageData(96,80);
 for(let y=0;y<80;y++)for(let x=0;x<96;x++){
   const i=y*96+x,fg=x>=28&&x<=66;
   masks[0][i]=fg?0:255;masks[4][i]=fg?255:0;
   const rgb=fg?[84,84,84]:x>=67?[255,161,212]:[120,120,120];
   portraitSample.data.set([...rgb,255],i*4);
 }
 const edges=()=>rimEvidence(prepare(portraitSample),null,seg);
 if(edges().length)throw Error('Wall wash reported as rim');
 for(let y=20;y<=48;y++)for(let x=63;x<=66;x++)portraitSample.data.set([255,175,216,255],(y*96+x)*4);
 if(!edges().some(l=>l.angle>0&&l.role==='轮廓'&&l.hue>310))throw Error('Pink rim missed');
 for(let y=20;y<=48;y++)for(let x=47;x<=66;x++)portraitSample.data.set([255,175,216,255],(y*96+x)*4);
 if(edges().length)throw Error('Flat clothing misread as a bright edge');
 const key={role:'主灯',angle:0,height:25,ev:0,hex:'#FFFFFF',modifier:'八角柔光箱',spread:55};
 {
   const plan=[{...key,angle:-135}];
   const portrait={target:140,rendered:140,gap:0,parts:[
     {name:'左颧骨',target:180,rendered:180},{name:'右颧骨',target:170,rendered:170},
     {name:'鼻尖',target:70,rendered:135}]};
   const scene={side:54};
   const face=photographer.lighting(scene,{plan,portrait},{});
   if(!face.includes('左后方')||!face.includes('鼻尖')||!face.includes('偏亮')||face.includes('正前'))throw Error('Portrait lighting interpretation');
   const floor=photographer.lighting(scene,{plan,reflect:true,readings:[{target:92,rendered:50},null,null,{target:80,rendered:80}]},{sharedReturn:true,aligned:true});
   if(!floor.includes('反射光')||!floor.includes('衣摆偏暗')||floor.includes('鼻尖'))throw Error('Floor interpretation');
   const wall=photographer.lighting(scene,{plan},{limitWash:true});
   if(!wall.includes('墙面本身')||wall.includes('颊'))throw Error('Wall interpretation');
 }
 const green={role:'背景',angle:128,height:20,ev:1,hex:'#22FF44',modifier:'洗墙灯',layer:'背景',spread:55};
 async function checkRig(source,initial){
   const snapshot=JSON.stringify(initial);
   const r=await reviewFit.run({source,initial,light:true,progress:()=>{},ask:async()=>JSON.stringify({lights:initial}),signal:new AbortController().signal});
   if(!r.analysis||!r.analysis.includes('复拍'))throw Error('Missing lighting analysis');
   if(snapshot!==JSON.stringify(initial)||r.best.error>r.first.error)throw Error('Review regressed');
   return {changes:r.changes,score:[r.first.error,r.best.error],lamps:r.best.plan.map(l=>[l.angle,l.hex])};
 }
 if(rigState.lights.some(l=>l.role==='背景')||!rigState.backdrop?.wall.every(Boolean))throw Error('Flat split backdrop mistaken for lighting');
 const fake=await reviewFit.run({source:sample,initial:[key],light:true,progress:()=>{},signal:new AbortController().signal,
   ask:async()=>JSON.stringify({lights:[key,{...green,angle:136,hex:'#EF9EFF'}]})});
 if(fake.best.plan.some(l=>l.role==='背景'))throw Error('Model reintroduced background lamp');
 const paint=sheet.querySelector('[data-wall="0"]'),priorPaint=JSON.stringify(wallColors(rigState.backdrop,null));
 if(!paint)throw Error('Missing paint control');
 paint.value='#337755';paint.dispatchEvent(new Event('change',{bubbles:true}));
 if(hex(wallColors(rigState.backdrop,null)[0].map(enc))!=='#337755')throw Error('Wall paint failed');
 editHistory.undo();
 if(JSON.stringify(wallColors(rigState.backdrop,null))!==priorPaint)throw Error('Wall paint undo');
 const choose=()=>sheet.querySelector('[data-do=rigBackdrop]').click();
 choose();
 if(!rigState.backdrop.asLamp||rigState.lights.filter(l=>l.role==='背景').length!==2)throw Error('Missing wash alternative');
 editHistory.undo();
 if(rigState.backdrop.asLamp||rigState.lights.some(l=>l.role==='背景'))throw Error('Wash undo failed');
 choose();
 // With the explicit wash interpretation, retain the original colour
 // addition, coverage and hue protection checks for the same split image.
 const add=await checkRig(sample,[key]);
 // Replay a lower global-error proposal that drops the right-hand hue.
 const wash={...green,angle:136,hex:'#EF9EFF'};
 const rival={...wash,hex:'#9C86FF'};
 const protectedRig=await reviewFit.run({source:sample,initial:[key,wash],light:true,progress:()=>{},
   ask:async()=>JSON.stringify({lights:[key,rival]}),signal:new AbortController().signal});
 if(!protectedRig.first.covered||(protectedRig.first.covered&~protectedRig.best.covered)||
    !protectedRig.best.plan.some(l=>l.angle>0&&Math.abs(hexToLightMeta(l.hex).hue-290)<19))
    throw Error('Local pink cast lost during optimisation');
 const render=migration.simulator(sample,null);
 const del=await checkRig(render([key]),[key,green]);
 const color=await checkRig(render([{...key,hex:'#FFDBFF'}]),[key]);
 return {add,del,color};
})()