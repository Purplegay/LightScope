// SPDX-License-Identifier: GPL-3.0-only
// Describe the selected render, not the model's unverified proposals.
// Directions refer to image left/right throughout, including face samples.
const photographer=(()=>{
 function faceLight(face){
   const read=name=>face.parts.find(p=>p.name===name)?.target;
   const left=read('左颧骨'),right=read('右颧骨'),nose=read('鼻尖');
   if(left==null||right==null)return face.target<70?'原片把脸留在暗部，复拍时要保住这层阴影。':
     face.target>=180?'原片的脸部很亮，先按脸部定曝光。':'原片脸部以中间调为主，先按脸部定曝光。';
   const cheeks=(left+right)/2;
   const side=Math.abs(left-right)<18?'两颊受光接近':left>right?'画面左颊更亮，右颊相对暗一些':'画面右颊更亮，左颊相对暗一些';
   const shape=nose==null?'':nose<cheeks-25?'，鼻尖比两颊平均亮度低，留住这道阴影':nose>cheeks+25?'，鼻尖有一处明显的亮部':
     cheeks>=180?'，鼻尖也比较亮':cheeks<70?'，鼻尖也在暗部':'';
   return '原片里'+side+shape+'。';
 }
 function faceAdvice(face){
   const signed=p=>p.rendered-p.target;
   const parts=face.parts.slice().sort((a,b)=>signed(a)-signed(b));
   const low=parts[0],high=parts.at(-1);
   const dim=signed(low)<=-16,hot=signed(high)>=16;
   if(dim&&hot){
     const tip=high.name.endsWith('额头')?'先用遮扉收住额头的光，再微调灯头给'+low.name+'补一点。':
       '先把光斑从'+high.name+'往'+low.name+'移一点，保持整体曝光。';
     return '渲染里'+high.name+'偏亮、'+low.name+'偏暗，'+tip;
   }
   if(face.gap>=20)return face.rendered<face.target?'渲染里脸部偏暗，先检查主灯光斑是否落在脸上，再提高功率。':
     '渲染里脸部偏亮，先收一点主灯功率，保持背景曝光。';
   if(dim)return '渲染里'+low.name+'还偏暗，试着用小反光板给这里补一点光。';
   if(hot)return '渲染里'+high.name+'还偏亮，试着用遮扉收住这部分光。';
   return parts.length===1?'脸部平均亮度已经接近，拍摄时再看鼻影和眼窝的细节。':
     '面部各测光点已接近原片，试拍时再核对鼻影和眼神光。';
 }
 function placement(plan){
   const key=plan.find(l=>l.role==='主灯')||plan.find(l=>lightTarget(l)==='主体');
   if(!key)return '我会先逐盏查看轮廓和背景各自的受光范围。';
   const angle=Math.abs(key.angle),side=key.angle<0?'左':'右';
   const pos=angle<10?'镜头轴线附近':angle>=170?'主体正后方':
     '画面'+side+(angle<75?'前方':angle<=105?'侧':'后方')+' '+angle+'°';
   const color=hexToLightMeta(key.hex);
   const accessory=defaultModifier(key,plan.indexOf(key));
   return '复拍时我会把主灯放在'+pos+'，用'+accessory+(color.isRgb?'打出'+color.label.split(' ')[0]+'色光':'控光')+'。';
 }
 function lighting(goal,best,{sharedReturn,limitWash,aligned}){
   const face=best.portrait,plan=best.plan;
   const floor=sharedReturn&&best.reflect;
   const opening=face?faceLight(face):sharedReturn?'原片地面有渐变亮区，衣摆和对墙的颜色也相近。':
     Math.abs(goal.side)<10?'原片左右两半亮度接近，单看亮度很难判断主灯方向。':
       '原片画面'+(goal.side<0?'左':'右')+'半边更亮，亮区也可能来自背景。';
   const setup=floor?'复拍时我会先用'+(plan.length===1?'一盏主灯':'主灯')+'让部分光落到地面，借反射光带亮衣摆和对墙。':placement(plan);
   if(face)return opening+setup+faceAdvice(face);
   if(floor&&aligned&&best.readings){
     const [hem,,,wall]=best.readings;
     const gap=p=>Math.abs(p.target-p.rendered);
     const name=gap(hem)>=gap(wall)?'衣摆':'对墙',p=name==='衣摆'?hem:wall;
     if(gap(p)>=12)return opening+setup+'渲染里'+name+(p.rendered<p.target?'偏暗，试着把地面光斑移近一些。':'偏亮，试着把地面光斑移远一些。');
   }
   if(floor)return opening+setup+'试拍时挡住地面回光，看两处是否一起变暗。';
   if(limitWash&&!plan.some(l=>lightTarget(l)==='背景'))return opening+setup+'背景颜色可能来自墙面本身，先用相近底色试拍，再决定是否加灯。';
   if(plan.some(l=>l.role==='轮廓'))return opening+setup+'再单开轮廓灯，检查亮边是否溢到主体正面。';
   if(plan.some(l=>l.role==='背景'))return opening+setup+'单独开关背景灯，看光斑范围和墙面底色各占多少。';
   return opening+setup+'试拍时先看投影方向，再调灯距，让明暗过渡接近原片。';
 }
 function color(goal,rendered,best,single){
   const [black,,mid,,white]=goal.q;
   const mood=white-black<90?'明暗过渡集中在较窄的范围里':mid<85?'暗调占比较大':mid>170?'亮调占比较大':
     white-black>185?'亮部和暗部拉得很开':'中间调亮度适中';
   const opening=(single?'这张成片里，':'参考图 B 里，')+mood+'。';
   const cast=goal.cast[3]||goal.cast[2],tone=cast&&cast[1]-cast[0];
   const look=tone>8?'亮部偏冷，我会把冷色留在高光，避免整张图一起偏蓝。':
     tone< -8?'亮部偏暖，我会先调高光色调，保留暗部原有的颜色。':
     '我会先对齐明暗层次，再处理局部颜色。';
   const local=best.local?.find(p=>p.guard&&!p.retained);
   if(local)return opening+look+'预览里的'+local.name+'仍有偏差，适合单独取样微调。';
   const diff=goal.q.map((k,i)=>rendered.q[i]-k);
   const advice=Math.abs(diff[2])>12?'预览中间调偏'+(diff[2]>0?'亮，稍微压低':'暗，稍微抬高')+'曲线中段。':
     Math.abs(diff[4])>12?'预览高光偏'+(diff[4]>0?'亮，先压一点高光。':'暗，试着提亮曲线高光段。'):
     Math.abs(diff[0])>12?'预览暗部偏'+(diff[0]>0?'亮，稍微压低黑色。':'暗，稍微抬起黑位。'):
     single?'这是从成片反推的调色思路，换底片时要重新定曝光。':'预览的明暗层次已接近参考图，最后用双图对比检查细节。';
   return opening+look+advice;
 }
 return {lighting,color};
})();
