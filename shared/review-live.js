(async()=>{
const wait=ms=>new Promise(r=>setTimeout(r,ms));
// Verify the same geometry that "apply" passes to the live studio.
{
 const wall={role:'背景',modifier:'洗墙灯',angle:180,height:12,ev:.65,dist:1.05,hex:'#FFFFFF',returnSide:1};
 const reflected={...wall,returnMix:.35,returnAngle:105,returnHeight:0};
 if(lightGeometry(reflected).returnHeight!==0||lightGeometry(reflected).returnAngle!==105||
    lightGeometry(reflected).returnMix!==.35)throw Error('Reflector direction lost');
 if(lightGeometry(wall).returnSide!==1||lightGeometry({...wall,returnSide:-1}).returnSide!==-1||lightGeometry({...wall,role:'主灯'}).returnSide)
   throw Error('White sweep return lost or applied to the key');
 const stage=await studio3d.openReview(72,96,false,null,null,null);
 try{
   const response=lamp=>{
     const a=stage.render([{...lamp,returnSide:0}],false).data;
     const b=stage.render([lamp],false).data;
     let gain=0;
     for(let i=0;i<a.length;i+=4)if(stage.foreground(i))gain+=b[i]-a[i];
     return gain;
   };
   if(response(reflected)<=0||response({...reflected,headYaw:180})||response({...reflected,hex:'#000000'}))
     throw Error('Directional return independent of the wall');
   if(response(wall)<=0||response({...wall,headYaw:180})||response({...wall,hex:'#000000'}))
     throw Error('White sweep response inconsistent with incident light');
 }finally{stage.close()}
}
// Material return must track the source, and resetting it must restore the original frame.
{
 const stage=await studio3d.openReview(72,96,false,null,null,null);
 try{
   const plan=[-110,110].map(angle=>({role:'轮廓',modifier:'条形柔光箱',angle,height:12,ev:0,dist:1.5,hex:'#FFFFFF'}));
   const material={gain:1,tint:[1,.8,.7],bounce:.2};
   const profile={wall:material,floor:material,cloth:material};
   const changed=lamps=>{
     const base=stage.render(lamps,false).data;
     const lit=stage.render(lamps,false,profile).data;
     const reset=stage.render(lamps,false).data;
     if(reset.some((v,i)=>v!==base[i]))throw Error('Material response survived reset');
     return lit.some((v,i)=>v!==base[i]);
   };
   if(!changed(plan)||changed(plan.map(l=>({...l,hex:'#000000'}))))throw Error('Material return independent of incident light');
 }finally{stage.close()}
}
const logs=[],fetch0=window.fetch;
window.fetch=async(...args)=>{const res=await fetch0(...args);if(String(args[0]).includes('chat'))logs.push(res.status);return res};
const button=id=>$('deepReview').querySelector('[data-review="'+id+'"]');
const test=async light=>{
 change(light?6:4);
 for(let i=0;i<180&&rigState.busy;i++)await wait(150);
 const key=()=>JSON.stringify(light?rigState.lights:acrDesk.plan()),before=key(),start=Date.now();
 const steps=[];
 const watch=new MutationObserver(()=>{
   const bar=$('deepReview')?.querySelector('[role=progressbar]');
   if(!bar)return;
   const value=Number(bar.getAttribute('aria-valuenow'));
   const valid=bar.children.length===(light?23:9)&&bar.querySelectorAll('.done').length===value&&
     bar.children[value]?.classList.contains('active')&&bar.getBoundingClientRect().height>0;
   if(steps.at(-1)!==value)steps.push(valid?value:-1);
 });
 watch.observe(document.body,{subtree:true,childList:true});
 button('deep').click();
 for(let i=0;i<1200&&button('stop');i++)await wait(150);
 watch.disconnect();
 if($('deepReview').querySelector('.reviewMeter'))throw Error('Progress still visible after completion');
 const result=deepReview.summary(light),message=$('deepReview').innerText.slice(0,240);
 const clean=key()===before;let applied=false,restored=false;
 if(button('apply')){
   button('apply').click();applied=!!deepReview.applied(light);
   if(light){
     const expected=deepReview.applied(true).best;
     const v=await studio3d.openReview(expected.image.width,expected.image.height,false,
       deepReview.surface(),rigState.floorProfile,rigState.backdrop,portrait?.layout?.());
     try{
       const appliedFrame=v.render(rigState.lights);
       if(expected.image.data.some((v,i)=>v!==appliedFrame.data[i]))throw Error('Preview does not match applied lights');
     }finally{v.close()}
   }
   button('quick').click();restored=key()===before;
 }
 return {result,message,clean,applied,restored,steps,seconds:(Date.now()-start)/1000};
};
// Fixed-count fits and an independent model-free control.
{
 const lamp={role:'主灯',angle:26,height:22,ev:-.5,hex:'#DEF3FF',modifier:'八角柔光箱'};
 const second={...lamp,role:'辅灯',angle:-55};
 const plans=lightingSearch.families([lamp,second],null,true,false);
 if(plans.length<3||plans.some(s=>s.plan.length!==2||s.on))throw Error('Manual count or floor setting changed');
 const parsed=reviewFit.parse(JSON.stringify({lights:[{...lamp,dist:2.5,aimY:.6,headPitch:-14,headYaw:12,headRoll:21}]}),[lamp],true).plan[0];
 if(parsed.dist!==2.5||parsed.aimY!==.6||parsed.headPitch!==-14||parsed.headYaw!==12||parsed.headRoll!==21)
   throw Error('Model geometry discarded');
 const evaluate=plan=>({plan,error:Math.abs(plan[0].ev)+Math.abs(plan[0].height-25)/10});
 const base=evaluate([lamp,second]);
 const offer=raw=>lightingSearch.propose(raw,base,evaluate,reviewFit.parse,(l,hex)=>({...l,hex}),()=>true,async()=>{},true,0);
 if((await offer('invalid')).count||(await offer('{"lamp":99,"search":["明暗"]}')).winner||
   (await offer(JSON.stringify({lights:[lamp]}))).winner)throw Error('Bad model response accepted');
 const trial=await offer('{"lamp":1,"search":["明暗","明暗","未知"]}');
 if(!trial.winner||trial.winner.error>=base.error||trial.trials.length!==1||trial.count>64||lamp.ev!==-.5)
   throw Error('Guided search not bounded or ineffective');
}
// Physical return is tied to the source, independent of its entry in
// the editable list. Compare the actual foreground and background.
{
 const v=await studio3d.openReview(96,96,false);
 const lamp={role:'主灯',ev:1.5,angle:38,height:22,hex:'#FFF4F2',aimY:.1,headPitch:-21,modifier:'八角柔光箱'};
 try{
   const delta=l=>{
     const on=v.render([l],true),off=v.render([l],false),d=[0,0],n=[0,0];
     for(let j=0;j<on.data.length;j+=4){
       const y=Math.floor(j/384),i=v.foreground(j)?0:1;
       if(y>=76||y<36)continue;
       n[i]++;
       for(let k=0;k<3;k++)d[i]+=Math.abs(on.data[j+k]-off.data[j+k])/3;
     }
     return d.map((x,i)=>x/n[i]);
   };
   const bright=delta(lamp),dim=delta({...lamp,ev:0}),off=delta({...lamp,hex:'#000000'}),away=delta({...lamp,headPitch:50});
   if(bright.some((v,i)=>!(v>1&&v>dim[i]&&dim[i]>away[i]&&off[i]===0)))
     throw Error('Floor flux '+JSON.stringify({bright,dim,off,away}));
   const ten=Array.from({length:10},(_,i)=>({...lamp,angle:i*36-170,ev:-3}));
   if(!v.render(ten,true).data.some((n,i)=>i%4!==3&&n>40))throw Error('Ten light render');
 }finally{v.close()}
}
// Two independently projected heads must be measured under the same
// light. Run a known-angle round trip from a perturbed single-lamp rig.
{
 const layout=[-.38,.38].map((x,id)=>({id,x,y:1.56,z:0,yaw:id?-.22:.22,pitch:0,roll:0}));
 const view=await studio3d.openReview(96,80,false,null,null,null,layout);
 try{
   const indices=layout.map(({id})=>{
     const [x,y]=view.projectFace(0,1.54,.163,id);
     const j=4*(Math.floor(y)*96+Math.floor(x));
     if(!view.foreground(j,id)||view.foreground(j,1-id))throw Error('Cross-person projection');
     return j;
   });
   const key={role:'主灯',ev:0,angle:36,height:25,hex:'#FFF4F2',aimY:1.56,modifier:'八角柔光箱'};
   const target=view.render([key],false).data;
   const score=plan=>{
     const d=view.render(plan,false).data;
     const error=indices.reduce((v,j)=>v+Math.abs(target[j]-d[j]),0);
     const global=d.reduce((v,x,j)=>v+Math.abs(x-target[j]),0)/d.length;
     return {plan,portrait:{parts:[1,2,3],error},error:error+global};
   };
   let current=score([{...key,angle:38}]);
   const initial=current.error;
   await lightingSearch.refineFaces(()=>current,score,q=>{current=q},async()=>{});
   if(!initial||current.error!==0||current.plan[0].angle!==36)throw Error('Known-angle refinement failed');
 }finally{view.close()}
}
// Isolate each emitter on the very surfaces measured by the review.
// This rig assumes the standard 2.4 m backdrop. The default still life's
// auto-fit moves it to 1.05 m, in front of the wash at z = -1.34 m.
const stage=await studio3d.openReview(58,96,false,null,null,null);
try{
 const plan=[
   {role:'主灯',angle:-42,height:16,ev:0,hex:'#FFECEF',modifier:'深口抛物线'},
   {role:'背光',angle:141,height:45,ev:1,hex:'#FDFEFF',layer:'背景'},
   {role:'轮廓',angle:106,height:24,ev:1,hex:'#FFC3E7'},
   {role:'背景',angle:136,height:25,ev:1,hex:'#F1A0FF'}
 ];
 const full=stage.render(plan);
 const withGeometry=patch=>stage.render(plan.map((l,i)=>i?l:{...l,...patch}));
 const identical=image=>full.data.every((v,j)=>v===image.data[j]);
 if(!identical(withGeometry({dist:1.72,aimY:1.38})))throw Error('Legacy light geometry altered');
 if(identical(withGeometry({aimY:1.75}))||identical(withGeometry({dist:2.3})))throw Error('Stale spot cache');
 if(identical(withGeometry({headYaw:30}))||identical(withGeometry({headPitch:-25})))throw Error('Head aim ignored');
 if(!identical(withGeometry({headRoll:90})))throw Error('Round source changed aim on roll');
 for(const modifier of ['条形柔光箱','RGB 灯管','洗墙灯']){
   const vertical=withGeometry({modifier}),horizontal=withGeometry({modifier,headRoll:90});
   if(!vertical.data.some((v,i)=>Math.abs(v-horizontal.data[i])>3))throw Error('No profile rotation '+modifier);
 }
 if(!identical(stage.render(plan)))throw Error('Geometry restore failed');
 const areas=plan.slice(1).map(stage.region);
 for(let i=1;i<plan.length;i++){
   const off=stage.render(plan.filter((_,j)=>i!==j));
   const diffs=areas.map(indices=>indices.reduce((s,j)=>s+[0,1,2].reduce(
     (v,k)=>v+Math.abs(full.data[j+k]-off.data[j+k]),0),0)/indices.length);
   if(!(diffs[i-1]>1&&diffs[i-1]===Math.max(...diffs)))throw Error(plan[i].role+' 分区不符 '+diffs);
 }
}finally{stage.close()}
// A curved, offset silhouette with separate facial and clothing masks.
{
 const w=58,h=96,n=w*h,rect=[12,16,12+w,16+h],sample=new ImageData(w,h);
 const masks=Array.from({length:6},()=>new Uint8Array(n)),sm=new Float32Array(n);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const i=y*w+x,inside=x>=14&&x<=38&&y>12&&y<85;
   masks[inside?(y<28?3:4):0][i]=255;
   sm[i]=.55-.0008*(x-26)**2;
 }
 const grid={dw:w,dh:h,rect,sm},seg={w,h,rect,masks};
 if(reviewSurface.estimate(grid,null,sample,rect)||reviewSurface.estimate(grid,seg,sample,[0,0,w,h]))throw Error('Invalid surface fallback');
 const data=reviewSurface.estimate(grid,seg,sample,rect);
 if(!data||data.triangles.length<500||data.vertices.some(v=>!Number.isFinite(v)))throw Error('Invalid geometry');
 const view=await studio3d.openReview(w,h,false,data);
 try{
   const plan=[{role:'主灯',angle:-24,height:22,ev:0,hex:'#FFFFFF'}];
   const image=view.render(plan),score=reviewSurface.regions(data,view,image);
   const check=score(image);
   if(check.error!==0||!['面部','服装','左背景','右轮廓'].every(name=>check.rows.some(q=>q.name===name)))throw Error('Regional alignment failed');
   if(!(score(view.render([{...plan[0],angle:60}])).error>0))throw Error('No effect on projected surface');
 }finally{view.close()}
 // A close crop puts the chin below the narrow key's footprint. Changing
 // the receiving coordinates should recover skin without lighting the shirt.
 const closeMasks=masks.map(a=>a.slice());
 for(let i=0;i<n;i++)if(closeMasks[4][i]&&i<w*66){
   closeMasks[4][i]=0;closeMasks[3][i]=255;
 }
 const close=reviewSurface.estimate(grid,{...seg,masks:closeMasks},sample,rect);
 const crop=await studio3d.openReview(w,h,false,close);
 try{
   const key=[{role:'主灯',modifier:'束光筒/裸灯',angle:10,height:16,aimY:1.56,dist:1.8,ev:-1,hex:'#FFFFFF'}];
   const p={cloth:{gain:.65,bounce:.2,tint:[1,.8,.7]}};
   const adjusted={...p,face:{frame:[-.05,1.1,.015,.24],gain:1}};
   const plain=crop.render(key,false),skinOnly=crop.render(key,false,{face:adjusted.face});
   if(!close.groups.get('面部').some(j=>skinOnly.data[j]>plain.data[j]+20))throw Error('Skin requires garment fit');
   const base=crop.render(key,false,p),lit=crop.render(key,false,adjusted);
   const delta=j=>lit.data[j]-base.data[j];
   const lower=close.groups.get('面部').filter(j=>j>4*w*45);
   if(!lower.length||lower.reduce((s,j)=>s+delta(j),0)<20*lower.length)throw Error('Close-up skin underlit');
   for(const name of ['左背景','右背景','服装']){
     if(close.groups.get(name).some(j=>[0,1,2].some(k=>delta(j+k))))throw Error('Face light leaked to '+name);
   }
   if(crop.render(key,false,p).data.some((v,i)=>base.data[i]!==v))throw Error('Face correction survived reset');
 }finally{crop.close()}
 // Exercise the actual silhouette mask, including independent lamp muting.
 const hairMasks=closeMasks.map(a=>a.slice());
 for(let y=13;y<37;y++)for(let x=14;x<=38;x++)if(x<20||x>32){
   const i=y*w+x;hairMasks[3][i]=0;hairMasks[1][i]=255;
 }
 const hairMesh=reviewSurface.estimate(grid,{...seg,masks:hairMasks},sample,rect);
 const hairView=await studio3d.openReview(w,h,false,hairMesh);
 try{
   const lamps=[-125,125].map(angle=>({role:'轮廓',modifier:'八角柔光箱',angle,height:18,ev:0,dist:2,hex:'#FFFFFF'}));
   const face={frame:[0,1.1,0,.25],gain:1};
   const profile={face,fringe:[[.7,.6,.5],[.5,.6,.7]]};
   for(const off of [-1,0,1]){
     const plan=lamps.map((l,i)=>i===off?{...l,hex:'#000000'}:l);
     const base=hairView.render(plan,false,{face}),lit=hairView.render(plan,false,profile);
     const changed=name=>hairMesh.groups.get(name).some(j=>[0,1,2].some(c=>base.data[j+c]!==lit.data[j+c]));
     if(['面部','服装','左背景','右背景'].some(changed))throw Error('Hair response crossed a material boundary');
     if(changed('左轮廓')!==(off!==0)||changed('右轮廓')!==(off!==1))throw Error('Hair response ignored rear lamp');
     for(const side of [-1,1]){
       const rimDetail={side,span:Math.tan(49*Math.PI/360)/h,reference:.4,outer:[.5,.45,.4],skin:[.6,.42,.36],balance:.1};
       const adjusted=hairView.render(plan,false,{...profile,rimDetail});
       const differs=name=>hairMesh.groups.get(name).some(j=>[0,1,2].some(k=>lit.data[j+k]!==adjusted.data[j+k]));
       const opposite=side>0?'左轮廓':'右轮廓';
       if([opposite,'左背景','右背景','服装'].some(differs))throw Error('Local rim changed protected samples');
       if(differs(side>0?'右轮廓':'左轮廓')!==(off!==(side>0?1:0)))throw Error('Local rim ignored source state');
       if(off===(side>0?1:0)&&adjusted.data.some((v,i)=>v!==lit.data[i]))throw Error('Rim balance survived mute');
     }
     if(hairView.render(plan,false,{face}).data.some((v,i)=>v!==base.data[i]))throw Error('Fringe response survived reset');
     const bare=hairView.render(plan,false,{}),bareLit=hairView.render(plan,false,{fringe:profile.fringe});
     const bareDiff=name=>hairMesh.groups.get(name).some(j=>[0,1,2].some(c=>bare.data[j+c]!==bareLit.data[j+c]));
     if(['面部','服装','左背景','右背景'].some(bareDiff))throw Error('Standalone fringe crossed a material boundary');
     if(bareDiff('左轮廓')!==(off!==0)||bareDiff('右轮廓')!==(off!==1))throw Error('Standalone fringe ignored rear lamp');
     const cheekProf={cheek:[[.5,.4,.35],[.35,.4,.5]],cheekPow:[1,1]};
     const cheekLit=hairView.render(plan,false,cheekProf);
     const cheekSteep=hairView.render(plan,false,{...cheekProf,cheekPow:[2.3,2.3]});
     const cheekDiff=name=>hairMesh.groups.get(name).some(j=>[0,1,2].some(c=>bare.data[j+c]!==cheekLit.data[j+c]));
     if(['服装','左背景','右背景'].some(cheekDiff))throw Error('Cheek wrap crossed a material boundary');
     const facePts=hairMesh.groups.get('面部');
     const leftCheek=facePts.some(j=>hairMesh.cheek[j/4]<-.3&&cheekLit.data[j+1]>bare.data[j+1]);
     const rightCheek=facePts.some(j=>hairMesh.cheek[j/4]>.3&&cheekLit.data[j+1]>bare.data[j+1]);
     if(leftCheek!==(off!==0)||rightCheek!==(off!==1))throw Error('Cheek wrap ignored rear lamp');
     if(off<0&&!facePts.some(j=>Math.abs(hairMesh.cheek[j/4])>.2&&Math.abs(hairMesh.cheek[j/4])<.7&&cheekLit.data[j+1]>cheekSteep.data[j+1]))
       throw Error('Cheek wrap falloff power had no effect');
     if(hairView.render(plan,false,{}).data.some((v,i)=>v!==bare.data[i]))throw Error('Cheek wrap survived reset');
   }
 }finally{hairView.close()}
 // A steep but connected depth ramp leaves a segmented skin column
 // without triangles. Cover only the last drawable half-cell on the lit side.
 const ramp=sm.slice();
 for(const x of [14,38])for(let y=41;y<=53;y++){
   ramp[y*w+x]-=.08*Math.min(4,y-40,54-y);
 }
 const broken=reviewSurface.estimate({...grid,sm:ramp},{...seg,masks:closeMasks},sample,rect);
 const brokenView=await studio3d.openReview(w,h,false,broken);
 try{
   const plan=[-125,125].map(angle=>({role:'轮廓',modifier:'八角柔光箱',angle,height:18,ev:0,dist:2,hex:'#FFFFFF'}));
   for(const side of [-1,1]){
     const i=w*47+(side<0?15:37);
     if(close.rimGap.some(Boolean)||broken.rimGap[i]!==side||broken.triangles.includes(i+side))throw Error('Depth gap not isolated');
     const rimDetail={side,span:Math.tan(49*Math.PI/360)/h,reference:.01,outer:[.5,.45,.4],skin:[.6,.42,.36],balance:0};
     const profile={face:{frame:[0,1.1,0,.25],gain:1},fringe:[[0,0,0],[0,0,0]],rimDetail};
     const fill={...profile,rimDetail:{...rimDetail,closeGap:true}};
     const before=brokenView.render(plan,false,profile),after=brokenView.render(plan,false,fill);
     if(after.data[i*4+1]<=before.data[i*4+1])throw Error('Skin gap remains dark');
     for(const name of [side<0?'右轮廓':'左轮廓','左背景','右背景','服装']){
       if(broken.groups.get(name).some(j=>[0,1,2].some(k=>before.data[j+k]!==after.data[j+k])))throw Error('Depth gap leaked to '+name);
     }
     const off=plan.filter(l=>l.angle*side<0);
     const muted=brokenView.render(off,false,fill),plain=brokenView.render(off,false,profile);
     if(muted.data.some((v,j)=>v!==plain.data[j]))throw Error('Depth gap remained lit');
   }
 }finally{brokenView.close()}
 // A horizontal skin step leaves the lower half of the inner overhang pixel
 // exposed to the backdrop. Cover only that half-cell on the illuminated side.
 const shelfMasks=closeMasks.map(a=>a.slice());
 for(let y=55;y<=59;y++)for(const x of [14,15,37,38]){
   const i=y*w+x;shelfMasks[0][i]=255;shelfMasks[3][i]=0;
 }
 const shelf=reviewSurface.estimate(grid,{...seg,masks:shelfMasks},sample,rect);
 const flatShelf={...shelf,rimLift:new Float32Array(n)};
 const shelfView=await studio3d.openReview(w,h,false,shelf);
 const flatView=await studio3d.openReview(w,h,false,flatShelf);
 try{
   const plan=[-125,125].map(angle=>({role:'轮廓',modifier:'八角柔光箱',angle,height:18,ev:0,dist:2,hex:'#FFFFFF'}));
   for(const side of [-1,1]){
     const i=w*54+(side<0?15:37);
     if(shelf.rimLift[i]!==-1)throw Error('Skin lower edge not marked');
     const rimDetail={side,span:Math.tan(49*Math.PI/360)/h,reference:.01,outer:[.5,.45,.4],skin:[.6,.42,.36],balance:0};
     const base={face:{frame:[0,1.1,0,.25],gain:1},fringe:[[0,0,0],[0,0,0]]};
     const lit=shelfView.render(plan,false,{...base,rimDetail});
     const flat=flatView.render(plan,false,{...base,rimDetail});
     if(lit.data[i*4+1]<=flat.data[i*4+1])throw Error('Skin lower edge remained dark');
     const plain=shelfView.render(plan,false,base);
     for(const name of [side<0?'右轮廓':'左轮廓','左背景','右背景','服装']){
       if(shelf.groups.get(name).some(j=>[0,1,2].some(k=>plain.data[j+k]!==lit.data[j+k])))throw Error('Skin lower edge leaked to '+name);
     }
     const off=plan.filter(l=>l.angle*side<0);
     const muted=shelfView.render(off,false,{...base,rimDetail}),ref=shelfView.render(off,false,base);
     if(muted.data.some((v,j)=>v!==ref.data[j]))throw Error('Skin lower edge remained lit');
   }
 }finally{shelfView.close();flatView.close()}
 // Project a dark upper fold above a light hem. Geometry may change
 // only on cloth; validate the actual response with and without return.
 const band=new ImageData(w,h);
 for(let i=0;i<n;i++){
   const v=insideFold(i)?(Math.floor(i/w)<52?40:184):150;
   band.data.set([v,v,v,255],4*i);
 }
 function insideFold(i){return masks[4][i]>0}
 const folded=reviewSurface.estimate(grid,seg,band,rect,true);
 const plain=reviewSurface.estimate(grid,seg,sample,rect,true);
 if(!folded.vertices.some((v,j)=>j%3===2&&v>plain.vertices[j]+.035)||
    folded.vertices.some((v,j)=>!insideFold(Math.floor(j/3))&&v!==plain.vertices[j]))throw Error('Cloth crease bounds');
 const profile={floor:.7,wall:.8,wallShift:1,cloth:.08,exposure:3,aspect:w/h};
 if(data.finish||folded.finish.response||folded.finish.ratio!==1)throw Error('Unexpected material calibration');
 // Hair reflectance and chroma response need separate, confident samples.
 const dyed=new ImageData(band.data.slice(),w,h),labels=masks.map(q=>q.slice());
 for(let i=0;i<n;i++){
   if(labels[4][i]&&i>=76*w){
     labels[4][i]=0;labels[5][i]=255;dyed.data.set([30,27,25,255],4*i);
   }
   if(labels[3][i]&&i<20*w){
     labels[3][i]=0;labels[1][i]=255;dyed.data.set([29,29,29,255],4*i);
   }
   if(labels[4][i]&&i>=52*w)dyed.data.set([135,148,232,255],4*i);
 }
 // At exactly half dark cloth the lower median has too little signal.
 const dim=reviewSurface.estimate(grid,{...seg,masks:labels},dyed,rect,true);
 if(dim.finish.accessory!==1)throw Error('Unstable dark accessory estimate');
 // Supply enough well-lit fabric to establish relative reflectance.
 const bright=new ImageData(dyed.data.slice(),w,h);
 for(let i=48*w;i<52*w;i++)if(labels[4][i])bright.data.set([135,148,232,255],4*i);
 const coloredSurface=reviewSurface.estimate(grid,{...seg,masks:labels},bright,rect,true);
 const finish=coloredSurface.finish;
 if(!(finish.ratio<.5&&finish.accessory<.6&&finish.albedo[24*w+25]===1&&finish.response?.strength>.5&&finish.mask[24*w+25]===0&&finish.mask[56*w+25]===1))
   throw Error('Hair or shadow estimate');
 const compare=async (finish,chroma)=>{
   const stage=await studio3d.openReview(w,h,false,{...coloredSurface,finish},{...profile,chroma});
   try{
     const plan=[{role:'主灯',angle:-38,height:14,hex:'#ADB7FF',ev:2,aimY:.1,headPitch:-8,modifier:'八角柔光箱'}];
     return stage.render(plan).data;
   }finally{stage.close()}
 };
 const raw=await compare({...finish,response:null},0);
 const mapped=await compare(finish,0),highlight=await compare(finish,.15);
 let shadowDelta=0,peakDelta=0;
 for(let i=0;i<n;i++){
   const j=4*i;
   if(i>=22*w&&i<26*w&&labels[3][i]&&Math.abs(mapped[j]-raw[j])>1)throw Error('Skin tint leak');
   if(insideFold(i))shadowDelta+=Math.abs(mapped[j]-raw[j]);
   if(labels[0][i])peakDelta+=Math.abs(mapped[j]-highlight[j]);
 }
 if(shadowDelta<50||peakDelta<50)throw Error('Missing colour response '+[shadowDelta,peakDelta]);
 const room=await studio3d.openReview(w,h,false,folded,profile);
 try{
   const plan=[{role:'主灯',angle:74,height:22,hex:'#FEF1FA',ev:1.5,aimY:.1,headPitch:-14,modifier:'八角柔光箱'}];
   const on=room.render(plan,true),off=room.render(plan,false),back=room.render(plan,true);
   if(on.data.some((v,i)=>v!==back.data[i]))throw Error('Unstable return');
   const avg=(image,ids)=>ids.reduce((s,i)=>s+image.data[i*4+1],0)/ids.length;
   const ids=Array.from({length:n},(_,i)=>i);
   const hem=ids.filter(i=>insideFold(i)&&i>=52*w&&i<56*w);
   const dark=ids.filter(i=>insideFold(i)&&i>=48*w&&i<52*w);
   const wall=ids.filter(i=>!room.foreground(i*4)&&i<.65*n);
   if(![hem,wall].every(zone=>avg(on,zone)>avg(off,zone)+4)||avg(on,hem)<=avg(on,dark)+10)
     throw Error('Weak return or crushed fold '+JSON.stringify([hem,dark,wall].map(q=>[avg(off,q),avg(on,q)])));
 }finally{room.close()}
 const ctrl=new AbortController();
 try{
   await refineLighting({base:{error:1,plan:[{role:'主灯'}]},hints:[],signal:ctrl.signal,progress:()=>ctrl.abort()});
   throw Error('Ignored cancellation');
 }catch(e){if(e.name!=='AbortError')throw e}
}
for(let i=0;i<180&&rigState.busy;i++)await wait(150);
const edit=(which,key,value)=>{
 const input=document.querySelector('[data-'+which+'="'+key+'"]');
 if(!input)throw Error('Missing control '+key);
 input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));
 if(rigState.lights[rigState.selected][key]!==value)throw Error('Not applied '+which+key);
};
const awaitAuto=async()=>{
 for(let i=0;i<100&&!button('stop')&&!deepReview.summary(true);i++)await wait(50);
 if(!button('stop')||!button('fit').disabled||button('deep').disabled||
    !$('deepReview').innerText.includes('自动拟合中'))throw Error('Auto fit did not start');
};
await awaitAuto();
button('stop').click();panel(false);await wait(550);
if(button('stop')||deepReview.summary(true)||logs.length)throw Error('Stop restarted automatic fit');
const beforeManual=structuredClone(rigState.lights);
edit('key','dist',2.14);edit('key','aimY',1.26);
const clickHead=action=>document.querySelector('.head-toolbar [data-do="'+action+'"]').click();
clickHead('rigFloor');
if(rigState.floorEnabled!==false)throw Error('Cannot isolate direct light');
clickHead('rigFloor');
if(!rigState.floorEnabled)throw Error('Cannot restore floor light');
const original=rigState.lights[rigState.selected],settings=JSON.stringify(original);
clickHead('rigMute');
if(!mutedPreview.has(original))throw Error('Mute');
clickHead('rigMute');
if(mutedPreview.has(original)||JSON.stringify(original)!==settings)throw Error('Mute changed source');
clickHead('rigTurnMode');
const selected=rigState.lights[rigState.selected];
 // A floor-return seed starts pitched down. Reset means zero rotation,
 // not restoration of the seed. Keep the stand and both edited distances.
 const upright=structuredClone(selected);
 for(const [axis] of headAxes)delete upright[axis];
 const stand=JSON.stringify(upright);
edit('key','headYaw',33);edit('key','headPitch',-19);
clickHead('rigQuarter');
if(selected.headRoll!==90)throw Error('Quarter turn');
openRigFloat();await wait(150);
if(+document.querySelector('[data-rf="headPitch"]').value!==-19)throw Error('Lost pitch opening float');
edit('rf','headRoll',-48);
edit('rf','dist',2.57);edit('rf','aimY',1.44);
closeRigFloat();await wait(150);
if(+document.querySelector('[data-key="dist"]').value!==2.57||+document.querySelector('[data-key="aimY"]').value!==1.44)throw Error('Lost aim when docking');
if(!document.querySelector('.head-dial')||+document.querySelector('[data-key="headRoll"]').value!==-48)throw Error('Lost roll on dock');
clickHead('rigTurnReset');clickHead('rigMoveMode');
if(selected.dist!==2.57||selected.aimY!==1.44||JSON.stringify({...selected,dist:2.14,aimY:1.26})!==stand)throw Error('Reset disturbed stand');
rigState.lights=beforeManual;syncToolsFromRig();panel(false);
// Same starting rig, one run without calling a model and another with
// inference. No mutation of lights, floor mode or model traffic in control.
change(6);for(let i=0;i<180&&rigState.busy;i++)await wait(150);
const beforeControl=JSON.stringify([rigState.lights,rigState.floorEnabled]);
clickHead('rigFloor');clickHead('rigFloor');
await awaitAuto();
change(4);
if(button('stop'))throw Error('Auto fit blocked colour review');
change(6);await awaitAuto();
for(let i=0;i<1200&&button('stop');i++)await wait(150);
const ctrlFit=deepReview.summary(true);
if(logs.length||!ctrlFit||ctrlFit.modelFit.requested||ctrlFit.rounds.length||
  ctrlFit.comparison.length<3||ctrlFit.comparison.some(q=>q.probes<=0||q.initial<q.error)||
  beforeControl!==JSON.stringify([rigState.lights,rigState.floorEnabled]))throw Error('Independent fit failed');
panel(false);await wait(500);
if(button('stop')||!button('apply'))throw Error('Completed fit restarted on panel refresh');
button('quick').click();panel(false);await wait(500);
if(button('stop')||deepReview.summary(true))throw Error('Quick mode restarted automatic fit');
button('fit').click();
if(!button('stop'))throw Error('Manual retry failed');
button('stop').click();
// Queue a continuation before fitting finishes. Simulate a model outage
// and retry from the completed fit without running any families twice.
const fit0=lightingSearch.fit,fetchLive=window.fetch;
let families=0,attempts=0,readyAtCheck=false;
lightingSearch.fit=(...args)=>{families++;return fit0(...args)};
window.fetch=async(...args)=>{
 if(String(args[0]).includes('rig-llm-status')||args[1]?.method==='POST'){
   attempts++;readyAtCheck=deepReview.summary(true)?.final===ctrlFit.final;
   throw Error('test model unavailable');
 }
 return fetchLive(...args);
};
button('fit').click();
for(let i=0;i<300&&!families;i++)await wait(50);
if(!families||!button('stop'))throw Error('No active numerical stage');
button('deep').click();
if(!button('deep').disabled||!button('deep').textContent.includes('排队'))throw Error('Not queued');
for(let i=0;i<1200&&button('stop');i++)await wait(150);
window.fetch=fetchLive;
const kept=deepReview.summary(true);
if(!readyAtCheck||attempts!==1||!kept||kept.final!==ctrlFit.final||families!==ctrlFit.comparison.length||
   !button('apply')||!$('deepReview').innerText.includes('保留已有结果'))throw Error('Lost fit or repeated search '+JSON.stringify({readyAtCheck,attempts,families,message:$('deepReview').innerText.slice(0,180)}));
const l=await test(true);
lightingSearch.fit=fit0;
if(families!==ctrlFit.comparison.length||l.result?.rounds[0]?.previous!==ctrlFit.final||
 l.result.modelFit.continuedFrom!==ctrlFit.final)throw Error('Inference did not resume completed fit');
if(!l.result||Math.abs(ctrlFit.final-l.result.modelFit.control)>.0001||
  l.result.final>ctrlFit.final+.0001||Math.abs(l.result.modelFit.gain-(ctrlFit.final-l.result.final))>.0001)
  throw Error('Control diverged '+JSON.stringify([ctrlFit.final,l.result?.modelFit,l.message]));
console.log('Control compared');
const single=await test(false);
const im=synthetic();for(let i=0;i<im.data.length;i+=4){im.data[i]*=.83;im.data[i+2]+=15}
setRefs([entry('cool',im)]);
const pair=await test(false);
return {l,single,pair,calls:logs.length,log:l.result&&single.result&&pair.result?null:logs};})()