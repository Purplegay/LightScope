// Offline interchange with LUTLens. Imported material is data, never executable markup.
const lensReader=(()=>{
 const colors=['红','橙','黄','绿','青','蓝','紫','洋红'],hues=[0,30,60,120,180,240,270,300];
 const tones=['阴影','中间调','高光'],finite=Number.isFinite;
 function expect(ok,message='格式或参数无效，请检查文件内容'){if(!ok)throw Error(message)}
 function tuple(v,n=3){return Array.isArray(v)&&v.length===n&&v.every(finite)}
 function cube(text,vlt){
   let size,dim,rows=0,data,start=0,seen=new Set(),lo=[0,0,0],hi=[1,1,1];
   const nums=a=>a.map(s=>/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(s)?Number(s):NaN);
   while(start<text.length){
     let end=text.indexOf('\n',start);if(end<0)end=text.length;
     const raw=text.slice(start,end).trim();start=end+1;
     if(vlt&&/^# Panasonic VLT File Version/i.test(raw)){
       expect(/^# Panasonic VLT File Version 1\.0$/i.test(raw)&&!seen.has('header'),'仅支持 Panasonic VLT 1.0');seen.add('header');
     }
     const line=raw.split('#',1)[0].trim();if(!line)continue;
     const [op,...args]=line.split(/\s+/);
     if(!vlt&&op==='TITLE')continue;
     if(/^LUT_[13]D_SIZE$/.test(op)){
       dim=+op[4];size=Number(args[0]);
       expect(!data&&args.length===1&&Number.isInteger(size)&&size>=2&&size<=(dim===3?129:65536)&&(!vlt||dim===3&&size===17),'请使用单个 1D 或 3D LUT，VLT 须为 17³');
       data=new Float32Array(3*size**dim);continue;
     }
     if(!vlt&&['DOMAIN_MIN','DOMAIN_MAX','LUT_1D_INPUT_RANGE','LUT_3D_INPUT_RANGE'].includes(op)){
       const range=op.endsWith('RANGE'),a=nums(args);
       expect(!rows&&!seen.has(op)&&tuple(a,range?2:3)&&!(range?seen.has('DOMAIN_MIN')||seen.has('DOMAIN_MAX')||seen.has('range'):seen.has('range')));
       if(range){lo.fill(a[0]);hi.fill(a[1]);seen.add('range')}
       else if(op==='DOMAIN_MIN')lo=a;else hi=a;
       seen.add(op);continue;
     }
     const a=nums([op,...args]);
     expect(data&&rows*3<data.length&&tuple(a)&&a.every(v=>vlt?Number.isInteger(v)&&v>=0&&v<=4095:Math.abs(v)<=1e6),'LUT 数据行无效或包含不支持的指令');
     for(let c=0;c<3;c++)data[rows*3+c]=a[c]/(vlt?4095:1);
     rows++;
   }
   expect(data&&rows*3===data.length&&hi.every((v,i)=>v>lo[i])&&(!vlt||seen.has('header'))&&!seen.has('LUT_'+(dim===3?1:3)+'D_INPUT_RANGE'),'LUT 行数、输入范围或 VLT 版本头有误');
   function apply(rgb){
     const coord=rgb.map((x,c)=>{
       const v=clamp((x-lo[c])/(hi[c]-lo[c]));
       return !vlt?v*(size-1):v*4095<=3840?v*4095/256:15+(v*4095-3840)/255;
     });
     const base=coord.map(v=>Math.min(size-2,Math.floor(v))),f=coord.map((v,i)=>v-base[i]);
     if(dim===1)return base.map((v,c)=>data[v*3+c]*(1-f[c])+data[(v+1)*3+c]*f[c]);
     const out=[0,0,0];
     for(let z=0;z<2;z++)for(let y=0;y<2;y++)for(let x=0;x<2;x++){
       const idx=3*(base[0]+x+size*(base[1]+y+size*(base[2]+z)));
       const w=(x?f[0]:1-f[0])*(y?f[1]:1-f[1])*(z?f[2]:1-f[2]);
       for(let c=0;c<3;c++)out[c]+=data[idx+c]*w;
     }
     return out;
   }
   return {source:vlt?'Panasonic VLT 1.0':'CUBE '+dim+'D · '+size,measured:measure(apply),raw:true};
 }
 function hsl([r,g,b]){
   const max=Math.max(r,g,b),min=Math.min(r,g,b),l=(max+min)/2,d=max-min;
   if(d<1e-7)return [0,0,l];
   return [((max===r?(g-b)/d:max===g?2+(b-r)/d:4+(r-g)/d)*60+360)%360,d/(1-Math.abs(2*l-1)),l];
 }
 function rgb(h,s,l){
   return [0,8,4].map(n=>{const k=(n+h/30)%12;return l-s*Math.min(l,1-l)*Math.max(-1,Math.min(k-3,9-k,1))});
 }
 function measure(apply){
   const run=a=>apply(a).map(v=>clamp(v)),gray=Array.from({length:101},(_,i)=>run(Array(3).fill(i/100)));
   const light=gray.map(a=>hsl(a)[2]);
   const bands=tones.map((name,j)=>{
     const start=10+30*j,range=gray.slice(start,start+21);
     const rgb=[0,1,2].map(c=>range.reduce((sum,v)=>sum+v[c],0)/21);
     const spread=Math.max(...rgb)-Math.min(...rgb);
     return {name,rgb,tint:spread>.015?describe(rgb.map(v=>v*255)).split(' ')[0]:null,
       delta:100*(light.slice(start,start+21).reduce((sum,v)=>sum+v,0)/21-(start+10)/100)};
   });
   const patches=colors.map((name,i)=>{
     let sat_delta=0,lum_delta=0;const angles=[];
     for(const s of [.3,.6,.85])for(const l of [.2,.5,.8]){
       const [h,ss,ll]=hsl(run(rgb(hues[i],s,l)));
       if(ss>.05&&ll>.02&&ll<.98)angles.push((h-hues[i]+360)%360);
       sat_delta+=(ss-s)*100/9;lum_delta+=(ll-l)*100/9;
     }
     angles.sort((a,b)=>a-b);
     let hue_delta=null;
     if(angles.length){
       const gaps=angles.map((v,i)=>(angles[i+1]??angles[0]+360)-v);
       const start=angles[(gaps.indexOf(Math.max(...gaps))+1)%angles.length];
       const list=angles.map(v=>(v-start+360)%360).sort((a,b)=>a-b);
       hue_delta=(start+(list[Math.floor(list.length/2)]+list[Math.floor((list.length-1)/2)])/2+180)%360-180;
     }
     return {name,hue_delta,sat_delta,lum_delta};
   });
   return {tones:bands,colors:patches,black:light[0]*100,white:light[100]*100,contrast_delta:100*(light[75]-light[25]-.5)};
 }

 const suffixes=['','Red','Green','Blue'],channels=['RGB','红','绿','蓝'];
 const pointKeys=['SrcHue','SrcSat','SrcLum','HueShift','SatScale','LumScale','RangeAmount'],ranges=['HueRange','SatRange','LumRange'];
 const gradeKeys=['shadows','midtones','highlights','global'];
 const calibration={RedHue:'红原色色相',RedSaturation:'红原色饱和度',GreenHue:'绿原色色相',GreenSaturation:'绿原色饱和度',BlueHue:'蓝原色色相',BlueSaturation:'蓝原色饱和度',ShadowTint:'阴影色调'};
 function readCalibration(get){
   const values={};
   for(const [key,label] of Object.entries(calibration)){
     const v=get(key);if(v==null)continue;
     expect(finite(v)&&Math.abs(v)<=100,'RGB 校准值无效');
     values[label]=v;
   }
   return values;
 }
 function validate(out){
   const m=out.measured;
   if(m){
     expect([m.black,m.white,m.contrast_delta].every(finite));
     expect(m.tones?.length===3&&m.colors?.length===8,'报告缺少三段明暗或八色测试结果');
     m.tones.forEach((t,i)=>expect(t.name===tones[i]&&finite(t.delta)&&tuple(t.rgb)&&t.rgb.every(v=>v>=0&&v<=1)));
     m.colors.forEach((c,i)=>expect(c.name===colors[i]&&[c.sat_delta,c.lum_delta].every(finite)&&(c.hue_delta==null||finite(c.hue_delta))));
   }
   for(const p of out.points||[]){
     expect(pointKeys.every((k,i)=>finite(p[k])&&p[k]>=(i>=3&&i<=5?-1:0)&&p[k]<=(i===0?6:1)),'点颜色参数无效');
     for(const k of ranges)expect(tuple(p[k],4)&&p[k].every((n,i,a)=>n>=0&&n<=1&&(!i||a[i-1]<=n)),'点颜色范围无效');
   }
   expect((out.points?.length||0)<=100,'点颜色数量超过上限');
   for(const pts of Object.values(out.curves||{})){
     expect(pts.length>=2&&pts.length<=256&&pts.every((p,i)=>tuple(p,2)&&p.every(n=>n>=0&&n<=255)&&(!i||p[0]>pts[i-1][0])),'曲线节点超出范围或顺序有误');
   }
   if(out.grades)expect(out.grades.every(g=>g.every((n,i)=>n==null||finite(n)&&n>=(i===2?-100:0)&&n<=(i===0?360:100))),'颜色分级参数无效');
   if(out.hsl)expect(out.hsl.length===3&&out.hsl.every(row=>row.length===8&&row.every(v=>v===null||finite(v)&&Math.abs(v)<=100)),'HSL 参数无效');
   expect(m||Object.keys(out.calibration||{}).length||Object.keys(out.curves||{}).length||out.points?.length||out.hsl?.some(r=>r.some(finite))||out.grades?.some(g=>g.some(finite))||Object.values(out.basic||{}).some(finite),'未找到可解读的 LUTLens 或全局 XMP 参数');
   return out;
 }
 function json(text){
   const a=JSON.parse(text),out={source:'LUTLens · 拟合参数',curves:{},basic:{}};
   if(a.lut_measurements){
     const m=a.lut_measurements;
     out.source='LUTLens · LUT 实测';
     out.measured={tones:m.tones.map(({name,rgb,delta,tint})=>({name,rgb,delta,tint})),
       colors:m.colors.map(({name,hue_delta,sat_delta,lum_delta})=>({name,hue_delta,sat_delta,lum_delta})),
       black:m.black,white:m.white,contrast_delta:m.contrast_delta};
   }
   if(a.master){
     expect(tuple(a.knots,a.master.length)&&tuple(a.master,a.knots.length)&&a.knots.length<=256);
     [a.master,...(a.channels||[])].forEach((v,i)=>{
       expect(i<4&&tuple(v,a.knots.length));
       out.curves[channels[i]]=v.map((n,j)=>[round(a.knots[j]*255),round(n*255)]);
     });
   }
   if(a.hsl)out.hsl=a.hsl.map(row=>row.map(v=>{expect(finite(v));return round(v*100)}));
   if(a.point_colors)out.points=a.point_colors;
   const g=a.color_adjustments;
   if(g){
     out.grades=gradeKeys.map(k=>['hue','saturation','luminance'].map(n=>g[k]?.[n]));
     out.basic={'饱和度':g.saturation,'自然饱和度':g.vibrance,'混合':g.blending,'平衡':g.balance};
   }
   out.calibration=readCalibration(key=>a.calibration?.[key]);
   out.p95=a.validation?.pixel_rmse_p95_percent;
   out.spaces=[a.input_space,a.output_space].map(v=>typeof v==='string'&&v!=='unknown'?v.slice(0,90):'未指定');
   return out;
 }
 function xmp(text){
   expect(!/<!DOCTYPE|<!ENTITY/i.test(text),'不支持含外部声明的 XMP');
   const doc=new DOMParser().parseFromString(text,'application/xml');
   const parents=[...doc.getElementsByTagNameNS(rdf,'Description')].filter(e=>e.parentElement?.namespaceURI===rdf&&e.parentElement.localName==='RDF'&&
     [...e.attributes,...e.children].some(n=>n.namespaceURI===crs));
   expect(!doc.querySelector('parsererror')&&parents.length===1,'需要一份包含单组全局 Camera Raw 参数的 XMP');
   const el=parents[0],node=k=>[...el.children].find(n=>n.namespaceURI===crs&&n.localName===k);
   const get=k=>{
     const value=el.getAttributeNS(crs,k)??node(k)?.textContent;
     if(value==null)return null;
     expect(value.trim()!==''&&finite(+value),'XMP 数值无效');return +value;
   };
   const seq=k=>[...node(k).getElementsByTagNameNS(rdf,'li')].map(e=>e.textContent.split(',').map(v=>v.trim()?+v:NaN));
   const out={xmp:true,source:'XMP · 全局参数',curves:{},basic:{},points:[]};
   suffixes.forEach((s,i)=>{const k='ToneCurvePV2012'+s;if(node(k))out.curves[channels[i]]=seq(k)});
   out.hsl=['Hue','Saturation','Luminance'].map(n=>['Red','Orange','Yellow','Green','Aqua','Blue','Purple','Magenta'].map(c=>get(n+'Adjustment'+c)));
   out.grades=['SplitToningShadow','ColorGradeMidtone','SplitToningHighlight','ColorGradeGlobal'].map((p,i)=>[
     get(p+'Hue'),get(p+([0,2].includes(i)?'Saturation':'Sat')),get('ColorGrade'+['Shadow','Midtone','Highlight','Global'][i]+'Lum')]);
   for(const [k,label] of Object.entries({Exposure2012:'曝光 EV',Contrast2012:'对比度',Shadows2012:'阴影',Highlights2012:'高光',Whites2012:'白色',Blacks2012:'黑色',Saturation:'饱和度',Vibrance:'自然饱和度',CurveRefineSaturation:'优化饱和度',ColorGradeBlending:'混合',SplitToningBalance:'平衡'})){
     out.basic[label]=get(k);
   }
   out.calibration=readCalibration(get);
   if(node('PointColors'))for(const row of seq('PointColors')){
     expect(tuple(row,19),'仅支持 19 值的点颜色记录');
     if(row.every(v=>v===-1))continue;
     const p=Object.fromEntries(pointKeys.map((k,i)=>[k,row[i]]));
     ranges.forEach((k,i)=>p[k]=row.slice(7+i*4,11+i*4));out.points.push(p);
   }
   return out;
 }
 function parse(text,name){
   const ext=name.toLowerCase().split('.').pop();
   expect(['json','xmp','cube','vlt'].includes(ext),'请选择 LUTLens JSON、XMP、CUBE 或 VLT');
   text=text.replace(/^\uFEFF/,'');
   return validate(ext==='json'?json(text):ext==='xmp'?xmp(text):cube(text,ext==='vlt'));
 }
 return {parse,colors,hues,tones,ranges,hsl,rgb};
})();
