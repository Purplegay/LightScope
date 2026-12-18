(async()=>{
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
 return {pair:await run(source,ref),single:await run(ref,null)};
})()