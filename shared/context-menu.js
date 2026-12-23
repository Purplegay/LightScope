// SPDX-License-Identifier: GPL-3.0-only
// Unified context menu for main canvas, bottom photo tray, and Inspiration Vault cards/collections.
const lsContextMenu=(()=>{
 let menuEl=null;

 function close(){
   if(menuEl){menuEl.hidden=true;menuEl.replaceChildren()}
 }

 function ensureEl(){
   if(menuEl)return menuEl;
   menuEl=document.createElement('div');
   menuEl.id='lsCtxMenu';
   menuEl.className='ls-ctx-menu';
   menuEl.hidden=true;
   document.body.appendChild(menuEl);
   window.addEventListener('pointerdown',e=>{if(!menuEl.hidden&&!menuEl.contains(e.target))close()},true);
   window.addEventListener('keydown',e=>{if(e.key==='Escape')close()});
   window.addEventListener('resize',close);
   window.addEventListener('blur',close);
   return menuEl;
 }

 function show(x,y,items,hostEl){
   const list=items.filter(Boolean);
   if(!list.length)return;
   const el=ensureEl();
   const parent=hostEl||document.body;
   if(el.parentElement!==parent)parent.appendChild(el);
   el.replaceChildren();
   for(const it of list){
     if(it.sep){
       const hr=document.createElement('div');
       hr.className='ls-ctx-sep';
       el.appendChild(hr);
       continue;
     }
     const b=document.createElement('button');
     b.type='button';
     b.className='ls-ctx-item'+(it.danger?' danger':'');
     if(it.disabled)b.disabled=true;
     b.textContent=it.label;
     b.onclick=e=>{e.stopPropagation();close();it.run?.()};
     el.appendChild(b);
   }
   el.hidden=false;
   const vw=window.innerWidth,vh=window.innerHeight;
   const rect=el.getBoundingClientRect();
   const left=Math.max(8,Math.min(x,vw-rect.width-8));
   const top=Math.max(8,Math.min(y,vh-rect.height-8));
   el.style.left=left+'px';
   el.style.top=top+'px';
 }

 function saveCanvasPng(){
   const c=document.getElementById('screen')||document.getElementById('raw');
   if(!c)return;
   const a=document.createElement('a');
   const name=(photos?.[active]?.name||'LightScope').replace(/\.[^.]+$/,'');
   a.download=name+'-preview.png';
   a.href=c.toDataURL('image/png');
   a.click();
 }

 async function copyCanvasImage(){
   const c=document.getElementById('screen')||document.getElementById('raw');
   if(!c||!navigator.clipboard||typeof ClipboardItem==='undefined'){
     toast('当前环境不支持直接复制图片，请使用另存为 PNG');
     return;
   }
   try{
     const blob=await new Promise(res=>c.toBlob(res,'image/png'));
     await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]);
     toast('已复制当前画面到剪贴板');
   }catch{
     toast('复制失败，请使用另存为 PNG');
   }
 }

 function removePhotoAt(idx){
   if(!photos||photos.length<=1){toast('至少保留 1 张照片');return}
   const removed=photos.splice(idx,1)[0];
   if(typeof refs!=='undefined'&&Array.isArray(refs)){
     refs=refs.filter(r=>r!==removed);
     if(!refs.length&&typeof paired!=='undefined'){paired=false;pairView='原图';mode='原片'}
   }
   const next=clamp(active>idx?active-1:active,0,photos.length-1);
   loadStudy(next);
   toast('已从组照移除：'+(removed?.name||'照片'));
 }

 function buildCanvasItems(){
   const hasVault=typeof inspirationVault!=='undefined'&&inspirationVault.available();
   const hasRef=typeof refs!=='undefined'&&refs.length>0;
   const curPhoto=photos?.[active];
   return [
     hasVault&&{label:'★ 收入灵感收藏夹',run:()=>inspirationVault.saveCurrentPhoto()},
     curPhoto&&{label:'设为仿色参考 B',run:()=>{setRefs([curPhoto]);change(4);toast('已设为仿色参考 B')}},
     hasRef&&{label:'交换 A / B 参考图',run:()=>$('swapAB')?.click()},
     {sep:true},
     typeof gridSplitter!=='undefined'&&{label:'自动去边（白边 / 黑边）',run:()=>gridSplitter.autoTrim()},
     typeof openCrop==='function'&&{label:'裁切当前图…',run:()=>openCrop(false)},
     typeof gridSplitter!=='undefined'&&{label:'切分拼图（九宫格 / 四宫格）…',run:()=>gridSplitter.openDialog()},
     typeof box!=='undefined'&&box&&{label:'清除分析选区',run:()=>$('roi')?.click()},
     {sep:true},
     {label:'原片视图',run:()=>{if(typeof setMode==='function')setMode('原片');else document.querySelector('[data-mode="原片"]')?.click()}},
     {label:'伪色曝光视图',run:()=>{if(typeof setMode==='function')setMode('伪色');else document.querySelector('[data-mode="伪色"]')?.click()}},
     {label:'灰度影调视图',run:()=>{if(typeof setMode==='function')setMode('灰度');else document.querySelector('[data-mode="灰度"]')?.click()}},
     typeof resetView==='function'&&{label:'适应窗口（重置缩放）',run:()=>resetView()},
     {sep:true},
     {label:'复制画面到剪贴板',run:copyCanvasImage},
     {label:'另存为 PNG 图片',run:saveCanvasPng}
   ];
 }

 function buildTrayItems(idx){
   const item=photos?.[idx];
   if(!item)return [];
   const hasVault=typeof inspirationVault!=='undefined'&&inspirationVault.available();
   return [
     idx!==active&&{label:'载入为主图 A',run:()=>loadStudy(idx)},
     {label:'设为仿色参考 B',run:()=>{setRefs([item]);change(4);toast('已设为仿色参考 B：'+item.name)}},
     hasVault&&{label:'★ 收入灵感收藏夹',run:async()=>{if(idx!==active)loadStudy(idx);setTimeout(()=>inspirationVault.saveCurrentPhoto(),60)}},
     {sep:true},
     typeof gridSplitter!=='undefined'&&{label:'自动去边',run:()=>{if(idx!==active)loadStudy(idx);setTimeout(()=>gridSplitter.autoTrim(),60)}},
     typeof gridSplitter!=='undefined'&&{label:'切分拼图…',run:()=>{if(idx!==active)loadStudy(idx);setTimeout(()=>gridSplitter.openDialog(),60)}},
     typeof openCrop==='function'&&{label:'裁切此图…',run:()=>{if(idx!==active)loadStudy(idx);setTimeout(()=>openCrop(false),60)}},
     {sep:true},
     {label:'从组照移除',danger:true,disabled:photos.length<=1,run:()=>removePhotoAt(idx)}
   ];
 }

 function buildVaultCardItems(card){
   const gid=card.dataset.gid;
   const trigger=act=>card.querySelector(`[data-vact="${act}"]`)?.click();
   if(gid){
     return [
       {label:'展开查看同组',run:()=>trigger('openGroup')},
       {label:'送入布光拆解',run:()=>trigger('toLight')},
       {label:'整组设为仿色参考 B',run:()=>trigger('groupToRef')},
       {label:'自动拆图 / 去边',run:()=>trigger('splitItem')},
       {sep:true},
       {label:'删除整组素材',danger:true,run:()=>trigger('delGroup')}
     ];
   }
   return [
     {label:'查看大图（支持 ← / → 翻页）',run:()=>trigger('openLightbox')},
     {label:'送入布光拆解',run:()=>trigger('toLight')},
     {label:'设为仿色参考 B',run:()=>trigger('toRef')},
     {label:'自动拆图 / 去边',run:()=>trigger('splitItem')},
     {label:'★ 切换星标',run:()=>trigger('star')},
     {sep:true},
     {label:'删除此素材',danger:true,run:()=>trigger('delItem')}
   ];
 }

 function buildVaultColItems(row){
   const nav=row.querySelector('.v-nav');
   const del=row.querySelector('.v-col-del');
   const name=del?.dataset.val||nav?.dataset.fv||'';
   if(!name)return [];
   return [
     {label:`筛选合集「${name}」`,run:()=>nav?.click()},
     {sep:true},
     {label:`删除合集「${name}」`,danger:true,run:()=>del?.click()}
   ];
 }

 document.addEventListener('contextmenu',e=>{
   // Allow default browser menu in text inputs/textareas
   if(e.target.closest('input,textarea,[contenteditable="true"]'))return;

   // 1. Inspiration Vault cards & collections (mount inside open dialog so it stays in Top Layer)
   const vDialog=e.target.closest('#vaultDialog');
   const vCard=e.target.closest('#vaultDialog .v-card');
   if(vCard){
     e.preventDefault();
     show(e.clientX,e.clientY,buildVaultCardItems(vCard),vDialog);
     return;
   }
   const vCol=e.target.closest('#vaultDialog .v-col-row');
   if(vCol){
     e.preventDefault();
     show(e.clientX,e.clientY,buildVaultColItems(vCol),vDialog);
     return;
   }

   // 2. Bottom photo tray thumbnails
   const trayBtn=e.target.closest('#tray > button');
   if(trayBtn){
     const btns=Array.from(document.querySelectorAll('#tray > button'));
     const idx=btns.indexOf(trayBtn);
     if(idx>=0&&idx<photos.length){
       e.preventDefault();
       show(e.clientX,e.clientY,buildTrayItems(idx));
       return;
     }
   }

   // 3. Main workspace canvas / stage
   const stage=e.target.closest('#stage,#screen,#frame,main canvas');
   if(stage&&!e.target.closest('dialog')){
     e.preventDefault();
     show(e.clientX,e.clientY,buildCanvasItems());
     return;
   }
 });

 return {close};
})();
