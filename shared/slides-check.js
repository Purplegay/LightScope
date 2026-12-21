// Exercise the actual lesson canvases against the ACR desk, including replay and reset.
(async()=>{
 const w=192,h=128,img=new ImageData(w,h);
 img.data.fill(255);
 for(let y=16;y<h-16;y++)for(let x=16;x<w-16;x++){
   const v=30+x;
   img.data.set([v+14,v,v-12,255],4*(w*y+x));
 }
 const a=entry('slide-A',img),b=entry('slide-B',new ImageData(img.data.slice(),w,h));
 recipe=null;photos=[a];active=0;setRefs([b]);loadStudy(0);change(4);
 const blue=[0,12,27,46,75,107,138,162,185,206,224,237,247,253,253,253,255]
   .map((v,i)=>[Math.min(255,16*i),v]);
 const curves={RGB:[[0,0],[128,126],[255,255]],红:[[0,0],[160,135],[255,255]],绿:[[0,0],[160,131],[255,255]],蓝:blue};
 const basic={'曝光 EV':.02,'对比度':3,'高光':-5,'阴影':2,'饱和度':-96};
 const tick=()=>new Promise(resolve=>requestAnimationFrame(resolve));
 const pixels=canvas=>canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
 const right=()=>$('slideImages').lastChild.lastChild;
 for(const mode of ['palette','ordinary','paper','skin']){
   const plan={basic,curves,palette:mode!=='ordinary',paper:mode==='paper',grades:[],points:[]};
   if(mode==='skin'){
     const face=new Uint8Array(w*h);face.fill(255);
     colorTransfer.setPeople(img,[{id:0,pose:{cx:96,cy:64,d:25}}],
       {w,h,rect:[0,0,w,h],masks:[null,null,new Uint8Array(w*h),face]},[85]);
   }
   const snapshot=acrDesk.capture();
   Object.assign(snapshot.state,{plan:structuredClone(plan),dirty:true,off:new Set()});
   acrDesk.restoreReview(snapshot);
   const expected=pixels(acrDesk.pixels());
   const check=where=>{
     const actual=pixels(right());
     if(actual.length!==expected.length||actual.some((v,i)=>v!==expected[i]))
       throw Error(mode+' ACR / lesson mismatch at '+where);
   };
   sheet.querySelector('[data-slides=color]').click();
   const jump=$('slideIndex');
   if(jump.length!==9)throw Error('Expected nine cumulative ACR steps');
   jump.selectedIndex=8;jump.dispatchEvent(new Event('change'));
   if(!$('slideSettings').textContent.includes('160 → 输出 224'))throw Error('Missing blue curve node');
   check('last step');
   const prior=$('slideImages').firstChild.lastChild.toDataURL();
   $('slidePrev').click();
   if(right().toDataURL()!==prior)throw Error('Previous and cumulative canvases differ');
   $('slideNext').click();check('next');
   const field=$('slideControls').querySelector('.thisStep input');
   field.value=185;field.dispatchEvent(new Event('input',{bubbles:true}));await tick();
   if(!pixels(right()).some((v,i)=>v!==expected[i]))throw Error('Trial did not update the blue curve');
   $('slideRestore').click();check('restore');
   $('slideClose').click();await tick();
 }
 return true;
})()
