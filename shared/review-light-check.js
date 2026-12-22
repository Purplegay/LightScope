(async()=>{
 // An achromatic wall gradient and a thin shadow-side rim must remain
 // distinguishable after mirroring. Neither can be inferred from a flat wall.
 {
   const w=180,h=220,mask={w,h,rect:[0,0,w,h],masks:[new Uint8Array(w*h)]};
   const report={faces:1,points:[[65,80],[115,80]]};
   function scene(kind,side){
     const k=new Uint8Array(w*h),d=new Uint8ClampedArray(4*w*h);
     for(let y=0;y<h;y++)for(let x=0;x<w;x++){
       const i=y*w+x,dx=x-w/2,wall=Math.abs(dx)>42;
       mask.masks[0][i]=wall?255:0;
       let grey=wall?48:85;
       if(wall&&kind==='halo')grey+=Math.round(Math.max(0,y-65)*(.65+(side*dx>0 ? .26 : 0))*(1.35-Math.abs(dx)/w));
       if(wall&&kind==='white')grey=252;
       if(kind==='edge'&&dx===side*42)grey=220;
       k[i]=grey;d.fill(grey,4*i,4*i+3);
     }
     return {k,d,w,h};
   }
   for(const side of [-1,1]){
     const key={role:'主灯',angle:-45*side,ev:0,height:28},detect=kind=>portraitRear.detect(scene(kind,side),mask,report,key,[key,{role:'背光'}]);
     const rim=detect('edge'),wall=detect('halo'),white=detect('white');
     if(portraitRear.detect(scene('white',side),mask,report,key,[key]))throw Error('White wall alone became a lamp');
     if(detect('flat')||rim?.role!=='轮廓'||wall?.role!=='背景'||white?.role!=='背景'||
       rim.angle*side<150||wall.angle*side<150)throw Error('Incorrect neutral rear source');
     if(portraitRear.detect(scene('halo',side),mask,{...report,faces:2},key))throw Error('Group treated as one head');
     const rig={lights:[key,{role:'轮廓',isRgb:true,hex:'#ff0020'}]};
     portraitRear.apply(rig,wall);
     if(rig.lights[1].role!=='轮廓'||portraitRear.cost(white,[key,{...white,angle:-179}])!==0)
       throw Error('Gel lost or rear angle wrapping failed');
     const start={plan:[key,rim],error:2,portrait:{error:2},globalError:0,zoneError:0};
     const trial=await portraitRear.expose(start,plan=>{
       if(plan[0].angle!==key.angle||plan[1]!==rim||plan.length!==2)throw Error('Exposure moved a lamp');
       const error=Math.abs(plan[0].ev-.18);
       return {...start,error,plan,portrait:{error}};
     },()=>true,async()=>{});
     if(trial.portrait.error>=start.portrait.error)throw Error('No improvement in face exposure');
   }
 }
 // Two broad, bright cheeks around a dark face versus a hard key
 // framed by two thin rear highlights. Wall and hair alone are insufficient.
 {
   const w=220,h=230,k=new Uint8Array(w*h),d=new Uint8ClampedArray(4*w*h);
   const mask={rect:[0,0,w,h],w,h,masks:[new Uint8Array(w*h)]};
   const report={faces:1,points:[[85,105],[135,105]]};
   const key={role:'主灯',angle:22,ev:0,height:30};
   for(const broad of [true,false]){
     for(let i=0;i<k.length;i++){
       const depth=61-Math.abs(i%w-110);
       mask.masks[0][i]=depth<0?255:0;
       k[i]=depth<0?65:depth<5?225:broad?(depth<18?180:98):148;
       d.fill(k[i],4*i,4*i+3);
     }
     const rig={lights:[key,{role:'辅灯'}]};
     const detect=()=>portraitRear.detect({w,h,k,d},mask,report,rig.lights[0],rig.lights);
     const cue=detect();
     if(!cue?.pair||cue.broad!==broad)throw Error('Bilateral rim width misread');
     portraitRear.apply(rig,cue);
     if(rig.lights.length!==(broad?2:3)||!detect()?.pair||
       ![-1,1].every(s=>rig.lights.some(l=>l.role==='轮廓'&&l.angle*s>90))||
       (!broad&&rig.lights[0].role!=='主灯'))throw Error('Bilateral rim lost');
     if(portraitRear.cost(cue,rig.lights.slice(0,-1))<=portraitRear.cost(cue,rig.lights))
       throw Error('Missing rim was not penalised');
     for(let i=0;i<k.length;i++)if(i%w<110&&!mask.masks[0][i])k[i]=100;
     if(detect()?.pair)throw Error('Single edge became two rims');
   }
 }
 // Compare a localised hair highlight to the same blonde hair under
 // uniform illumination. Reflect both the light and key about the camera.
 {
   const w=200,h=240,k=new Uint8Array(w*h),d=new Uint8ClampedArray(4*w*h);
   const wall=new Uint8Array(w*h),hair=new Uint8Array(w*h);
   const mask={w,h,rect:[0,0,w,h],masks:[wall,hair]};
   const report={faces:1,points:[[75,120],[125,120]]};
   for(const side of [-1,1]){
     const key={role:'主灯',angle:-35*side},fill={role:'辅灯',angle:40*side};
     const detect=()=>portraitRear.detect({w,h,k,d},mask,report,key,[key,fill]);
     for(let y=0;y<h;y++)for(let x=0;x<w;x++){
       const i=y*w+x;
       wall[i]=Math.abs(x-100)>55?255:0;
       hair[i]=!wall[i]&&y<76?255:0;
       k[i]=wall[i]?44:hair[i]?175:112;
     }
     if(detect())throw Error('Even hair turned into a lamp');
     for(let i=0;i<k.length;i++){
       const y=Math.floor(i/w);
       if(hair[i]&&side*(i%w-100)>0)k[i]=y<30?224:y<50?181:133;
       d.fill(k[i],4*i,4*i+3);
     }
     const cue=detect(),out={lights:[key,fill]};
     portraitRear.apply(out,cue);
     if(cue?.role!=='背光'||cue.angle*side<=90||cue.angle*side>=180||
       out.lights[1]!==fill||out.lights.length!==3)throw Error('Off-axis hair light or fill lost');
     if(portraitRear.detect({w,h,k,d},mask,{...report,manual:true},key,[key,fill]))
       throw Error('Manual portrait triggered hair detection');
   }
 }
 // A known soft side light, mirrored and at two ambient levels.
 for(const angle of [-85,0,85])for(const fill of [.025,.24]){
   const samples=[],rad=Math.PI/180;
   for(let a=-60;a<=60;a+=10)for(let h=-40;h<=40;h+=10){
     const n=[Math.sin(a*rad)*Math.cos(h*rad),Math.sin(h*rad),Math.cos(a*rad)*Math.cos(h*rad)];
     const d=(n[0]*Math.sin(angle*rad)+n[2]*Math.cos(angle*rad))*Math.cos(20*rad)+n[1]*Math.sin(20*rad);
     samples.push({n,w:1,rgb:Array(3).fill(fill+.35*(d+Math.sqrt(d*d+.045)))});
   }
   const diffuse=portraitBearing.solve(samples),side=Math.sign(angle);
   const shades=['颧骨','额头','鼻侧'].map(name=>({name,diff:side*2}));
   const sh={diffuse,mainAngle:side*55};
   const bearing=portraitBearing.estimate(sh,shades,80);
   if(!bearing||Math.abs(bearing.angle-angle)>6)throw Error('Diffuse azimuth or fill bias');
   if(portraitBearing.solve(samples.slice(0,12))||portraitBearing.estimate(sh,shades,14)||
     (side&&portraitBearing.estimate(sh,shades.map(p=>({...p,diff:-p.diff})),80)))throw Error('Unreliable face accepted');
   const rig={lights:[{role:'主灯',angle:sh.mainAngle,height:20},{role:'辅灯',angle:35}]};
   portraitBearing.apply(rig,bearing);
   if(rig.lights[1].angle!==35||rig.lights[0].angle!==bearing.angle||
      portraitBearing.penalty(bearing,rig.lights,[],true)!==0)throw Error('Fixed lamp count or fill changed');
 }
 // Independent masks and projections must survive a left/right swap.
 {
   const w=128,h=80,rect=[0,0,w,h],masks=Array.from({length:6},()=>new Uint8Array(w*h));
   for(const [x,y,d] of [[10,10,40],[81,15,30]])for(let j=y;j<y+d;j++)masks[3].fill(255,j*w+x,j*w+x+d);
   const left=[[20,26],[40,26],[30,36]],right=[[86,26],[106,26],[96,36]];
   const mask={w,h,rect,masks,faces:[{},{}]};
   for(const pts of [left,right]){
     if(!portraitFit.supportsSmall(mask,pts,20,false))throw Error('Second small face rejected');
   }
   if(portraitFit.supportsSmall(mask,[left[0],right[1],right[2]],20,false))throw Error('Cross-person landmarks accepted');
   const people=[left,right].map((points,id)=>({id,weight:id?3:1,report:{faces:2,points},pose:portraitGroup.pose(points,rect),
     reading:{span:20,shades:[{name:'颧骨',a:points[0],b:points[1]}]}}));
   const camera={foreground:()=>true,projectFace:(x,y,z,id)=>[id?96:30,36]};
   const image=new ImageData(w,h);
   for(let i=0;i<w*h;i++)image.data.fill(i%w<60?70:210,4*i,4*i+4);
   const options={photo:prepare(image),w,h,mask,rect,camera};
   const meter=portraitFit.joint(options,people),original=meter.score(image);
   if(original.faces.length!==2||original.error||original.faces[1].weight!==.75)throw Error('Merged face projection');
   image.data.fill(0,4*(36*w+30),4*(36*w+30)+3);
   const changed=meter.score(image);
   if(changed.error!==17.5||changed.worst!==70||portraitFit.preserves({portrait:changed},{portrait:original}))throw Error('Face lost behind weighted mean');
   people[0].weight=0;
   if(portraitFit.joint(options,people).score(image).error)throw Error('Zero-weight face affected the score');
   const g={skin:[0,35,90,100],mode:0,single:0,pair:[0,1],slot:0};
   portraitGroup.switchMode(g,1);portraitGroup.choose(g,3);
   if(portraitGroup.weights(g).join()!=='1,1,1,3')throw Error('Single hero');
   portraitGroup.switchMode(g,2);
   portraitGroup.choose(g,3);portraitGroup.choose(g,2);portraitGroup.choose(g,3);
   if(g.pair.join()!=='3,2')throw Error('Cannot select both heroes independently');
   portraitGroup.switchMode(g,3);g.custom[2]=15;
   portraitGroup.switchMode(g,0);portraitGroup.switchMode(g,3);
   if(g.custom.join()!=='25,25,15,100'||g.skin.join()!=='0,35,90,100')throw Error('Lost independent settings');
 }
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
   const wash={...lamp,role:'背景',angle:136};
   const start=score([lamp,wash]);
   if(reviewFit.rounds(true)!==10||reviewFit.rounds(false)!==4)throw Error('Unexpected review length');
   const focus=new Set();
   for(let i=0;i<10;i++){
     const text=lightingSearch.prompt({...start,cells:[[0,0,0]]},i,[],[],[]);
     focus.add(text.split('轮，')[1]?.split('\n')[0]);
     if(!text.includes('第'+(i+1)+'轮')||/undefined|NaN/.test(text)||!(lightingSearch.passes[i].scale>0))
       throw Error('Invalid lighting pass '+i);
   }
   if(focus.size!==10)throw Error('Repeated lighting focus');
   // A gain is only possible if two EVs change together at fixed total power.
   const pairCost=plan=>{
     const power=plan.reduce((sum,l)=>sum+2**l.ev,0);
     return {plan,error:Math.abs(plan[0].ev+.9)+10*Math.abs(power-1)};
   };
   const fixed=pairCost([lamp,wash]);
   const exchange=await lightingSearch.coupled(fixed,[],pairCost,()=>true,async()=>{},4);
   const blocked=await lightingSearch.coupled(fixed,[],pairCost,()=>false,async()=>{},4);
   if(exchange.best.error>=fixed.error||exchange.trial?.name!=='双灯光比'||blocked.best!==fixed||
     fixed.plan.some(l=>l.ev!==-1)||exchange.best.plan.length!==2)throw Error('Power exchange or guard');
   // Individually useful moves can interfere. An overshoot must not be
   // accepted, and a measured colour guard can still veto the best score.
   const probes=[{i:1,delta:{height:3},error:2},{i:0,delta:{angle:2},error:3}];
   const aim=plan=>({plan,error:Math.abs(plan[0].angle-30)+Math.abs(plan[1].height-26)});
   const seed=aim([lamp,wash]);
   const combine=guard=>lightingSearch.combine(seed,probes,aim,null,guard,async()=>{});
   const together=await combine(()=>true),limited=await combine(q=>q.plan[0].angle<30);
   if(together.best.error!==0||together.trial?.lamps.join()!=='1,2'||together.count!==3||
      limited.best.error!==2||seed.plan[0].angle!==28||seed.plan[1].height!==23)
     throw Error('Combined probe failed to recheck the render or guard');
   if((await combine(()=>false)).best!==seed)throw Error('Combined probe ignored rejection');
   const near=await lightingSearch.coupled(score([lamp]),[],score,()=>true,async()=>{},9);
   if(!near.trial||near.best.plan[0].dist<=lightDistance(lamp,0)||near.best.error>=1)
     throw Error('Single light distance compensation');

   const check=(data,guard=()=>true,locked=false)=>lightingSearch.propose(JSON.stringify(data),start,
     plan=>({...score(plan),error:plan.length===1?0:score(plan).error}),null,null,guard,async()=>{},locked,2);
   const mixed=await check({subject:'人物染光',lamp:1,secondLamp:2,search:['明暗','墙面']});
   if(mixed.trials.map(t=>t.lamp).join()!=='1,2'||mixed.subject!=='人物染光')throw Error('Two-lamp proposal lost');
   const more=lightingSearch.alternative(start,mixed,[mixed],[{i:1,key:'red'}],[]);
   if(more?.lamp!==2||more.search[0]!=='色差'||lightingSearch.alternative(start,mixed,[],[],[]))
     throw Error('Repeated search did not try another measured direction');
   const remove={subject:'装饰本色',lamp:2};
   if((await check(remove)).winner?.plan.length!==1||(await check(remove,q=>q.plan.length===2)).winner||
      (await check(remove,()=>true,true)).winner||(await check({...remove,lamp:1})).winner)
     throw Error('Decoration test bypassed protected lamp or fixed count');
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
 // High-key white studio: warm natural skin next to a bright white backdrop
 // must not be mistaken for a red rim lamp.
 for(const sign of [-1,1]){
   const w=160,h=160,frame=new ImageData(w,h),masks=Array.from({length:6},()=>new Uint8Array(w*h));
   for(let y=0;y<h;y++)for(let x=0;x<w;x++){
     const u=sign>0?x:w-1-x,i=y*w+x,fg=u>=40&&u<112&&y>=20&&y<148;
     masks[fg?2:0][i]=255;
     const rgb=!fg?[248,248,250]:(u>=104?[228,176,160]:[208,158,144]);
     frame.data.set([...rgb,255],i*4);
   }
   const seg={w,h,rect:[0,0,w,h],masks};
   if(rimEvidence(prepare(frame),null,seg).length)throw Error('High-key warm skin mistaken for red rim '+sign);
 }
 // A broad two-colour wash illuminating both backdrop and adjacent clothing
 // (even when one side spills slightly past centre) must produce washes and
 // a matching subject rim without breaking single-side sleeve/paint guards.
 for(const sign of [-1,1]){
   const width=160,height=200,frame=new ImageData(width,height);
   const bg=new Uint8ClampedArray(width*height),cloth=new Uint8ClampedArray(width*height);
   for(let y=0;y<height;y++)for(let x=0;x<width;x++){
     const u=sign<0?x:width-1-x,i=y*width+x,fg=x>=52&&x<108&&y>=25&&y<190;
     if(fg)cloth[i]=255;else bg[i]=255;
     const a=Math.min(1,y/130);
     const rgb=!fg?(u<80?[125+56*a,175-16*a,255]:[164+86*a,150,255]):(u<76?[138,178,252]:[210,198,215]);
     frame.data.set([...rgb,255],i*4);
   }
   const p=prepare(frame),seg={w:width,h:height,rect:[0,0,width,height],masks:[bg,new Uint8ClampedArray(width*height),new Uint8ClampedArray(width*height),new Uint8ClampedArray(width*height),cloth]};
   const bd=studyBackdrop(p,null,seg),ex=detectSceneExtraLights(p,null,seg,bd);
   if(!bd?.lights?.some(l=>l.role==='背景'&&l.angle*sign>0))throw Error('Linked coloured wash missed '+sign);
   if(!ex.some(l=>l.role==='轮廓'&&l.angle*sign>0))throw Error('Linked coloured subject rim missed '+sign);
 }
 // A white highlight must not turn yellow on purple paint. A smooth
 // two-colour wash and a repeated saturated wash survive either orientation.
 for(const sign of [1,-1])for(const kind of ['white','mix','red']){
   const width=240,height=180,frame=new ImageData(width,height);
   for(let y=0;y<height;y++)for(let x=0;x<width;x++){
     const u=sign<0?width-1-x:x,left=u<120;
     const g=Math.exp(-(((u-198)/32)**2+((y-60)/40)**2));
     const a=Math.min(1,y/130),v=85+x*.28-y*.15;
     const base=kind==='white'?[147,134,236]:left?[125+56*a,175-16*a,255]:[164+86*a,150,255];
     const r=left?132:160+.45*y;
     const patch=left?u>22&&u<50&&y<135:u>178&&u<208&&y>27;
     const rgb=u>70&&u<170?[v,v,v]:kind==='red'?(patch?[r,r*.19,r*.12]:[127,74,30]):base.map(c=>c+(255-c)*g);
     frame.data.set([...rgb,255],4*(y*width+x));
   }
   const p=prepare(frame);
   const mask={w:width,h:height,rect:[0,0,width,height],masks:Array.from({length:6},()=>new Uint8Array(width*height))};
   for(let i=0;i<width*height;i++)mask.masks[0][i]=i%width>70&&i%width<170?0:255;
   for(const seg of [null,mask]){
     const study=studyBackdrop(p,null,seg);
     const wash=estimateSceneLighting(p,null,0,study,seg).lights.filter(l=>l.role==='背景');
     if(kind==='white'&&(wash.length||!study?.wall.every(Boolean)))throw Error('White highlight changed wall colour');
     if(kind==='mix'&&(wash.length!==2||!wash.some(l=>l.angle*sign<0&&l.hue>205&&l.hue<240)||
       !wash.some(l=>l.angle*sign>0&&l.hue>270&&l.hue<310)))throw Error('Gradient wash lost '+JSON.stringify(wash));
     if(kind==='red'&&(wash.length!==1||wash[0].angle*sign<=0||Math.min(wash[0].hue,360-wash[0].hue)>15))
       throw Error('Shared red wash lost to orange frame');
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
 // The same wall gradient can be paint. Require a cast inside the skin
 // boundary and independent wall support before promoting a weak wash.
 for(const sign of [-1,1])for(const kind of ['return','side','flat','sleeve','paint','sticker','wrong','neutral','tiny']){
   const w=160,h=160,frame=new ImageData(w,h),masks=Array.from({length:6},()=>new Uint8Array(w*h));
   for(let y=0;y<h;y++)for(let x=0;x<w;x++){
     const u=sign>0?x:w-1-x,i=y*w+x,body=u>=36&&u<116&&y<116;
     const skin=body&&y>=65&&u>=68&&kind!=='sleeve';
     masks[body?(skin?2:4):0][i]=255;
     const a=kind==='flat'?190:118+u*.74;
     let rgb=u<80?[95,95,95]:[a,a*.19,a*.11];
     if(body)rgb=skin?[222,192,166]:[93,94,98];
     const dist=kind==='side'?116-u:116-y;
     if(body&&u>=82&&dist<=6&&y>=74&&kind!=='paint'&&(kind!=='tiny'||u===99)){
       const f=kind==='sticker'?1:1-dist/7;
       const tint=kind==='wrong'?[.015,.06,.78]:kind==='neutral'?[.25,.25,.25]:[.78,.018,.01];
       rgb=[222,192,166].map((v,j)=>enc(lin[v]*(1-f+f*tint[j])));
     }
     frame.data.set([...rgb,255],4*i);
   }
   const p=prepare(frame),seg={w,h,rect:[0,0,w,h],masks};
   const study=studyBackdrop(p,null,seg),hits=study?.lights||[];
   const yes=kind==='return'||kind==='side';
   if(!yes&&hits.length)throw Error('False skin return '+kind);
   if(yes){
     const lamp=hits[0];
     if(hits.length!==1||lamp.angle*sign<=0||!lamp.skinReturn||lamp.hue>14||
       !lamp.note.includes('皮肤')||study.ambient.length)throw Error('Missing skin return '+kind+' '+sign);
     if(skinReturnLoss(lamp.skinReturn,lamp.linRgb)>.1||skinReturnLoss(lamp.skinReturn,[.1,.2,.9])<3||
       coversLampTint(lamp,lightColorMeta([1,.22,.01])))throw Error('Skin cast not protected');
     if((studyBackdrop(p,null,null)?.lights.length||0)>0)throw Error('Inferred skin without segmentation');
   }
 }
 // The warm skin just inside the shoulder is brighter than the
 // saturated strip. Neither a gold accessory nor the wall sets the tint.
 for(const side of [-1,1])for(const kind of ['red','orange','fabric','speck']){
   const w=160,h=160,frame=new ImageData(w,h);
   const masks=Array.from({length:6},()=>new Uint8Array(w*h));
   for(let y=0;y<h;y++)for(let x=0;x<w;x++){
     const u=side>0?x:w-1-x,index=w*y+x,edge=u===119&&y>=44&&y<88;
     const body=u>=40&&u<120,skin=body&&y>=36&&y<92&&kind!=='fabric';
     masks[body?(skin?2:4):0][index]=255;
     let rgb=body?[138,101,81]:u>=120?[215,161,110]:[110,110,110];
     if(body&&u>=114&&y>=44&&y<88)rgb=[230,170,126];
     if(edge&&(kind!=='speck'||y===57))rgb=kind==='orange'?[226,130,24]:[226,54,22];
     frame.data.set([...rgb,255],index*4);
   }
   const hits=rimEvidence(prepare(frame),null,{w,h,rect:[0,0,w,h],masks});
   const rim=hits.find(q=>q.angle*side>0);
   if(!rim||hits.length!==1)throw Error('Missing or duplicate rim '+kind);
   const expected=kind==='red'?9:kind==='orange'?31:25;
   if(Math.abs(rim.hue-expected)>3||rim.skinRim!==['red','orange'].includes(kind))
     throw Error('Incorrect skin or fabric rim '+kind+' '+rim.hue);
 }
 {
   const rim=hex=>({role:'轮廓',linRgb:lampColor({hex}),hue:hexToLightMeta(hex).hue});
   if(coversLampTint(rim('#FFC49C'),hexToLightMeta('#FFC466'))||
      coversLampTint(rim('#FFAA00'),hexToLightMeta('#FFB600'))||
      !coversLampTint(rim('#FF6844'),hexToLightMeta('#FF6A45')))
     throw Error('Rim fit drifted or rejected a small correction');
 }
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