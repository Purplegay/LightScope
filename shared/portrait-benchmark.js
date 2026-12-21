// SPDX-License-Identifier: GPL-3.0-only
// Called by verify.cjs in a clean profile. Labels stay outside the page.
async (b64,fit)=>{
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 change(8);
 while(rigState.busy)await wait(100);
 const bitmap=await createImageBitmap(new Blob([Uint8Array.from(atob(b64),c=>c.charCodeAt(0))]));
 const c=document.createElement('canvas');c.width=bitmap.width;c.height=bitmap.height;
 const ctx=c.getContext('2d');ctx.drawImage(bitmap,0,0);bitmap.close();
 rigState.targetCount=0;
 photos=[entry('Sample',ctx.getImageData(0,0,c.width,c.height))];loadStudy(0);
 await portrait.start();
 if(!portrait.ready())throw Error('Local face model unavailable');
 const rect=lightingRect();
 await depthLight.analyze(photo,rect,0);
 if(!reEstimateRig(0))throw Error('No automatic rig');
 const r=portrait.report(),s=portrait.shLight(),f=portrait.faceReading();
 const lamps=plan=>plan.map(l=>[l.role,l.angle,l.height,l.ev]);
 const result={width:c.width,height:c.height,faces:r.faces,points:r.points,span:f?.span,
   shades:f?.shades?.map(t=>t.diff),glints:f?.glints,votes:f?.votes,sh:s?.mainAngle,quality:s?.fit,
   evidence:f?.bearing,source:rigState.source,quick:lamps(rigState.lights)};
 if(fit){
   const run=await reviewFit.run({source:photo.image,rect,initial:structuredClone(rigState.lights),
     light:true,progress:()=>{},signal:new AbortController().signal});
   result.fit=lamps(run.best.plan);
   result.faceError=[run.first.portrait?.error,run.best.portrait?.error];
   result.score=[run.first.error,run.best.error];
 }
 return result;
}
