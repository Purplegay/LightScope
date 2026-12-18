(async()=>{
 const check=(ok,name)=>{if(!ok)throw Error('Undo check: '+name)};
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 const btn=k=>document.querySelector('[data-do="'+k+'"]').click();
 const input=(el,x)=>{el.value=x;el.dispatchEvent(new Event('input',{bubbles:true}))};
 const slider=(k,x)=>input(sheet.querySelector('[data-key="'+k+'"]'),x);
 const undo=(el=document.body)=>el.dispatchEvent(new KeyboardEvent('keydown',{key:'z',code:'KeyZ',ctrlKey:true,bubbles:true,cancelable:true}));
 const drag=(el,...values)=>{
   el.dispatchEvent(new PointerEvent('pointerdown',{pointerId:7,bubbles:true}));
   for(const v of values)input(el,v);
   el.dispatchEvent(new PointerEvent('pointerup',{pointerId:7,bubbles:true}));
 };
 const rigKey=()=>JSON.stringify([rigState.lights,rigState.targetCount,rigState.floorEnabled]);
 const deskKey=()=>JSON.stringify(acrDesk.plan());
 change(6);
 for(let i=0;i<240&&rigState.busy;i++)await wait(100);
 if(studio3d?.available()){
   // Hold exposure, lamps and camera fixed. Only the wall material changes.
   const key={role:'主灯',angle:18,height:22,ev:-1,hex:'#FFFFFF',modifier:'八角柔光箱'};
   // Deliberately miss a bright face, then retarget the same key. Verify
   // the real camera projection and the two-sided veto with rendered images.
   const faceStage=await studio3d.openReview(96,96,false,null,null,null);
   try{
     const img=new ImageData(96,96);img.data.fill(215);
     const meter=portraitFit.create({photo:prepare(img),camera:faceStage,w:96,h:96,
       report:{manual:true,points:[[32,28],[64,28],[48,45]]},reading:{span:32,
         shades:[{name:'颧骨',a:[30,38],b:[66,38]},{name:'额头',a:[37,19],b:[59,19]}]}});
     const evaluate=plan=>{
       const portrait=meter.score(faceStage.render(plan,false));
       return {portrait,plan,error:portrait.penalty};
     };
     const dark=evaluate([{...key,headPitch:-55,ev:-5}]);
     const fit=await lightingSearch.fit({plan:[{...key,aimY:1.56}],on:false},evaluate,portraitFit.preserves,async()=>{});
     check(dark.portrait.gap>75&&fit.best.portrait.gap<22&&!portraitFit.preserves(dark,fit.best),'portrait priority recovery');
   }finally{faceStage.close()}
   async function renderWall(paint){
     const stage=await studio3d.openReview(96,96,false,null,null,{paint,wall:[]});
     try{
       const pixels=stage.render([key],false).data;
       const means=[-1,1].map(angle=>{
         const ids=stage.region({angle,role:'背景'});
         return ids.reduce((n,i)=>n+pixels[i]-pixels[i+2],0)/ids.length;
       });
       const fg=[];
       for(let i=0;i<pixels.length;i+=4)if(stage.foreground(i))fg.push(pixels[i],pixels[i+1],pixels[i+2]);
       return {means,fg};
     }finally{stage.close()}
   }
   const red=[.8,.04,.04],blue=[.04,.04,.8];
   const a=await renderWall([red,blue]),b=await renderWall([blue,red]);
   check(a.means[0]>b.means[0]+5&&a.means[1]+5<b.means[1],'wall tint '+[...a.means,...b.means]);
   check(a.fg.length&&a.fg.reduce((n,x,i)=>n+Math.abs(x-b.fg[i]),0)/a.fg.length<2,'wall tint leaked onto subject');
 }
 const original=rigKey();
 drag(sheet.querySelector('[data-key="angle"]'),-19,-45,-33);
 const edited=rigKey();
 check(original!==edited,'change angle');
 btn('rigAdd');check(edited!==rigKey(),'add');
 undo();check(edited===rigKey(),'added lamp');
 undo();check(original===rigKey(),'one drag one step');
 openRigFloat();
 input(document.querySelector('[data-rf="angle"]'),-63);
 if(studio3d?.available()){
   const moved=rigKey();
   input(document.querySelector('[data-rf="dist"]'),2.71);
   check(rigKey()!==moved,'3D distance edit');undo();
   check(rigKey()===moved,'3D distance restore');
 }
 check(rigKey()!==original,'float edit');
 undo();check(original===rigKey(),'float restore');
 closeRigFloat();
 if(studio3d?.available()){
   btn('rigTurnMode');slider('headYaw',33);
   check(rigState.lights[rigState.selected].headYaw===33,'head angle');
   undo();check(original===rigKey(),'head restore');
   btn('rigFloor');undo();check(original===rigKey(),'floor switch');
 }
 change(2);
 const prior=JSON.stringify(points);
 btn('double');check(JSON.stringify(points)!==prior,'curve');
 undo();check(JSON.stringify(points)===prior,'curve restore');
 change(4);
 const basic=()=>document.querySelector('#deskControls input');
 const start=deskKey();
 drag(basic(),.13,.44,.79);
 const adjusted=deskKey(),preview=acrDesk.pixels().toDataURL();
 check(adjusted!==start,'ACR exposure');
 $('deskAll').click();check(acrDesk.allOff(),'all off');undo();
 check(!acrDesk.allOff()&&deskKey()===adjusted,'restore switches');
 $('deskReset').click();check(deskKey()===start,'reset');
 undo();check(deskKey()===adjusted&&acrDesk.pixels().toDataURL()===preview,'undo reset pixels');
 const text=document.createElement('textarea');document.body.append(text);
 check(undo(text)&&deskKey()===adjusted,'typing');text.remove();
 undo();check(deskKey()===start,'original ACR');
 const ref=synthetic();
 for(let i=0;i<ref.data.length;i+=4){ref.data[i]*=.67;ref.data[i+2]+=28}
 setRefs([entry('test B',ref)]);change(4);
 await migration.apply('applyGroupAll');
 const a=()=>$('pairA').toDataURL(),b=()=>$('pairB').toDataURL();
 const originalB=b(),initial=a(),lamps=rigKey();
 slider('strength',1);slider('tone',12);drawPair(true);
 const changed=a();
 check(initial!==changed&&b()===originalB,'transfer edit');
 btn('restoreStyle');check(a()===initial&&b()===originalB,'transfer reset');
 undo();check(a()===changed&&b()===originalB,'undo transfer reset');
 btn('originalStyle');check(a()===$('raw').toDataURL()&&b()===originalB,'original A');
 undo();check(a()===changed,'undo original');
 change(6);slider('angle',-57);const adjustedRig=rigKey();
 change(4);btn('restoreStyle');
 check(rigKey()===lamps&&a()===initial,'transfer lamp baseline');
 undo();check(rigKey()===adjustedRig,'undo lamp reset');
 undo();check(rigKey()===lamps,'undo edited lamp');
 loadStudy(0);change(4);
 const current=deskKey();undo();check(current===deskKey()&&page===4,'isolated study');
 if(studio3d?.available()){
   rigState.targetCount=0;
   // Distinguish diffuse paint, an occluding red prop, and a coloured
 // spotlight on a different coloured wall. Check the actual automatic rig.
 for(const kind of ['paint','prop','spot','warm']){
   const width=240,height=180,frame=new ImageData(width,height);
   for(let y=0;y<height;y++)for(let x=0;x<width;x++){
     const u=x,v=85+x*.28-y*.15;
     const g=Math.exp(-(((u-40)/32)**2+((y-60)/40)**2));
     const rgb=x>70&&x<170?[v,v,v]:kind==='prop'?(u>7&&u<52&&y>23&&y<146?[200,55,65]:[125,125,125]):
       kind==='warm'?[42+211*g,76+81*g,164+6*g]:kind==='spot'?[70+10*g,70+60*g,70+177*g]:[42,76,164];
     frame.data.set([...rgb,255],(y*width+x)*4);
   }
   setRefs([]);photos=[entry(kind,frame)];loadStudy(0);change(6);for(let i=0;i<250&&rigState.busy;i++)await wait(100);
     check(!rigState.busy,'deep scene timeout');
     const spots=rigState.lights.filter(l=>l.role==='背景');
     const expected=kind==='spot'||kind==='warm';
     check(spots.length===Number(expected),'deep wash '+kind+' '+JSON.stringify(rigState.lights.map(l=>[l.role,l.hex])));
     if(kind==='paint')check(!rigState.lights[0].isRgb,'paint contaminated key');
     if(kind==='warm')check(rigState.backdrop?.wall.every(c=>c&&c[2]>c[0]*3)&&hexToLightMeta(spots[0].hex).rgb[2]<145,'mixed wall and lamp');
   }
 }
 return true;
})()