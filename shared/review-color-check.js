(async()=>{
 // Equal reference cast, different people. Face protection must not
 // change the grade outside skin, or bleed from one face into another.
 {
   const w=80,h=32,img=new ImageData(w,h),rect=[0,0,w,h],face=new Uint8Array(w*h);
   const people=[20,60].map((cx,id)=>({id,pose:{cx,cy:14,d:13}}));
   for(let i=0;i<w*h;i++){
     img.data.set(i%w<40?[185,120,80,255]:[125,87,69,255],i*4);
     if(i%w>8&&i%w<32||i%w>48&&i%w<72)face[i]=255;
   }
   const mask={w,h,rect,masks:[null,null,new Uint8Array(w*h),face]};
   const before=img.data.slice();
   for(const levels of [[100,0],[0,100],[50,0]]){
     colorTransfer.setPeople(img,people,mask,levels);
     const out=new ImageData(w,h);
     for(let j=0;j<out.data.length;j+=4)out.data.set([90,110,130,255],j);
     colorTransfer.protect(img,img,out);
     const chroma=x=>{const j=4*(14*w+x);return out.data[j]-out.data[j+2]};
     if(Math.abs(chroma(20)-(-40+1.45*levels[0]))>1||Math.abs(chroma(60)-(-40+.96*levels[1]))>1||chroma(40)!==-40)
       throw Error('Skin protection crossed the face boundary');
     const reduced=new ImageData(4,4);reduced.data.fill(110);
     const cropped=reviewFit.resize(img,[50,4,70,24],4);
     colorTransfer.protect(img,cropped,reduced,[50,4,70,24]);
     if((reduced.data[0]>reduced.data[2])!==!!levels[1])throw Error('Cropped skin alignment');
   }
   if(img.data.some((v,i)=>v!==before[i]))throw Error('Skin edits modified source');
 }
 const make=(target,flip)=>{
  const im=new ImageData(192,128);
  for(let y=0;y<128;y++)for(let x=0;x<192;x++){
    const u=flip?191-x:x,v=Math.round(24+y*1.4);
    let c=[v,v,v];
    if(y<38)c=[241,241,241];
    if(u>=96&&u<170&&y<34)c=[224,230,250];
    if(y>=38&&y<60)c=[218,209,201];
    if(u>=12&&u<36&&y<22)c=target?[237,241,247]:[237,241,243];
    if(u>149&&u<166&&y>=78&&y<101)c=target?[243,163,235]:[220,180,218];
    im.data.set([...c,255],(y*192+x)*4);
  }
  return im;
 };
 const source=make(false,false),ref=make(true,true),initial={basic:{},curves:{},grades:[]};
 const reply=JSON.stringify({basic:[0,0,0,0,0,0,0,-80],grades:[[0,0],[0,0],[45,25]]});
 const run=async(source,ref)=>{
   const r=await reviewFit.run({source,ref,initial,light:false,progress:()=>{},ask:async()=>reply,signal:new AbortController().signal});
   if(!r.analysis?.includes(ref?'参考图 B':'成片')||r.analysis.includes('主灯'))throw Error('Missing colour interpretation');
   const pixels=renderAcr(ref?source:reviewFit.neutral(source),r.best.plan,'all').data;
   const at=(x,y)=>Array.from(pixels.slice(4*(192*y+x),4*(192*y+x)+3));
   return {pink:at(ref?154:37,84),blue:at(ref?19:172,12),warm:at(56,48),white:at(ref?55:136,18),strong:at(ref?130:61,18),scores:[r.first.error,r.best.error],local:r.best.local,curves:r.best.plan.curves,points:r.best.plan.points?.length};
 };
 // Simulate an inset picture with a large white surround on both sides.
 {
   const print=(tinted)=>{
     const img=new ImageData(176,216);img.data.fill(255);
     for(let y=48;y<168;y++)for(let x=28;x<148;x++){
       const k=14+Math.floor(1.4*(x-28));
       img.data.set(tinted?[k+3,k,k+52,255]:[k+58,k,k+3,255],4*(y*176+x));
     }
     return img;
   };
   const a=print(false),b=print(true),area=printFrame(b);
   if(String(area)!=='28,48,148,168'||colorTransfer.area(b,null,true)||colorTransfer.area(b,area)!==area)
     throw Error('Manual reference crop must win');
   const fit=colorTransfer.fit(colorTransfer.profile(a,printFrame(a)),[colorTransfer.profile(b,area)]);
   const initial={palette:true,paper:true,basic:{'饱和度':-96},curves:fit.palette,grades:[]};
   const r=await reviewFit.run({source:a,ref:b,initial,light:false,progress:()=>{},ask:async()=>reply,signal:new AbortController().signal});
   const out=renderAcr(a,r.best.plan,'all');
   if(!fit.palette||r.target.width!==120||r.input.height!==120||!r.best.palette||
      !r.proof.includes('排除图版白边')||r.best.globalError>r.first.globalError+.001||
      r.best.error>r.first.error||out.data[0]!==255||out.data[1]!==255||out.data[2]!==255)
     throw Error('Paired print fit or paper preservation failed');
   const measured=reviewFit.resize(out,printFrame(a),96);
   if(measured.data.some((v,i)=>v!==r.best.image.data[i]))
     throw Error('Palette finalist differs from rendered ACR preview');
   if(r.rows.some(q=>!q.curve||q.probes||q.accepted))throw Error('Unexpected model gain without curve deltas');
   const proposed={tone:[0,0,5,0,0],red:[0,0,0,0],blue:[0,1,0,3],evidence:'局部测试'};
   const prompts=[];
   const result=await reviewFit.run({source:a,ref:b,initial,light:false,progress:()=>{},
     ask:async text=>{prompts.push(text);return JSON.stringify(prompts.length===1?proposed:{...proposed,tone:[0,0,0,0,0],blue:[0,0,0,0]})},
     signal:new AbortController().signal});
   const [first,next]=result.rows;
   if(result.rows.length!==4||prompts.length!==4||result.rows.some((r,i)=>i&&r.kept>result.rows[i-1].kept)||first.probes<3||next.probes||next.accepted||!prompts[1].includes('上一轮保留')||
     result.best.error>result.first.error||result.best.midGap>result.first.midGap||
     first.accepted!==(first.kept<first.previous))throw Error('Model curve isolation, feedback or attribution');
   if(colorReview.preserves({globalError:1,midGap:4},{palette:true,globalError:2,midGap:2}))
     throw Error('Global gain must not hide a median regression');
   const mid=4*(108*176+88);
   if(out.data[mid+2]-out.data[mid]<30)throw Error('Reference blue lost');
 }
 // Numerical-only colour refinement (no 7B model) must reduce error monotonically.
 {
   const num=await reviewFit.run({source,ref,initial,light:false,progress:()=>{},ask:null,signal:new AbortController().signal});
   if(num.rows.length!==4||num.rows.some((r,i)=>i&&r.kept>num.rows[i-1].kept)||
      !(num.best.error<num.first.error)||!num.best.plan.label.includes('数值精修'))
     throw Error('Numerical colour refinement failed: '+JSON.stringify({first:num.first.error,best:num.best.error,label:num.best.plan.label}));
 }
 return {pair:await run(source,ref),single:await run(ref,null)};
})()