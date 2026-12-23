
// 所有平台共用的 sRGB 测量核心。几何坐标以分析图像素为单位。
const clamp=(n,a=0,b=1)=>Math.min(b,Math.max(a,n)),round=Math.round;
const lin=Float32Array.from({length:256},(_,i)=>i<=10?i/3294.6:((i/255+.055)/1.055)**2.4);
const enc=v=>clamp(round(255*(v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055)),0,255);
const zoneColors=['#392561','#4633b0','#235ddd','#1199e6','#36cdd3','#51bd80','#b4da62','#ffe367','#fea143','#f35c38','#c71f54'];
const zoneRgb=zoneColors.map(s=>s.slice(1).match(/../g).map(a=>parseInt(a,16)));
const cuts=[0,32,64,96,160,192,224,256],names=['深黑','暗部','中暗','中间','中亮','亮部','高光'];
const band=k=>k<96?k>>5:k<160?3:(k>>5)-1;
const ev=(v,z=.18)=>Math.log2(Math.max(1e-7,v)/z);
const hex=rgb=>'#'+rgb.map(n=>round(n).toString(16).padStart(2,'0')).join('').toUpperCase();
function describe([r,g,b]){
 const h=Math.max(r,g,b),d=h-Math.min(r,g,b);
 if(d<4||d/h<.04)return '近中性';
 const hue=(60*(h===r?(g-b)/d:h===g?2+(b-r)/d:4+(r-g)/d)+360)%360;
 return ['红','橙','黄','黄绿','绿','青绿','青','青蓝','蓝','紫','品红','玫红'][Math.floor((hue+15)/30)%12]+' '+round(hue)+'° · S '+round(100*d/h)+'%';
}
function imageCanvas(image){
 const c=document.createElement('canvas');c.width=image.width;c.height=image.height;
 c.getContext('2d').putImageData(image,0,0);return c;
}
function prepare(image){
 const {width:w,height:h,data:d}=image,y=new Float32Array(w*h),k=new Uint8Array(w*h);
 for(let i=0,j=0;i<k.length;i++,j+=4){
   y[i]=.2126*lin[d[j]]+.7152*lin[d[j+1]]+.0722*lin[d[j+2]];
   k[i]=enc(y[i]);
 }
 return {w,h,d,y,k,image};
}
function analyze(p,box=[0,0,p.w,p.h],step=1,zero=.18){
 const [l,t,r,b]=box,n=(r-l)*(b-t),hist=new Uint32Array(256),zones=Array(11).fill(0);
 const colors=names.map(()=>[0,0,0]),counts=names.map(()=>0);
 let clip=0,black=0;
 for(let v=t;v<b;v++)for(let i=v*p.w+l;i<v*p.w+r;i++){
   const j=i*4,k=p.k[i],a=band(k),c=colors[a];
   hist[k]++;counts[a]++;zones[clamp(Math.floor(ev(p.y[i],zero)/step+5.5),0,10)]++;
   for(let f=0;f<3;f++)c[f]+=p.d[j+f];
   if(Math.max(p.d[j],p.d[j+1],p.d[j+2])===255)clip++;
   if(!k&&!(p.d[j]+p.d[j+1]+p.d[j+2]))black++;
 }
 colors.forEach((c,i)=>c.forEach((a,f)=>c[f]=round(a/(counts[i]||1))));
 function q(x){let s=0;return hist.findIndex(c=>(s+=c)>=n*x/100)}
 return {n,colors,hist,counts,zones,clip,black,q};
}
const X=[0,32,64,96,128,160,192,224,255];
const shapes={'直线':X,'S 形':[0,17,43,79,128,178,214,239,255],'倒 S':[0,48,81,110,128,146,175,208,255],'双倒 S':[0,44,64,84,128,172,192,212,255],'双 S':[0,20,64,108,128,148,192,236,255],'柔和高光':[0,35,70,105,140,175,205,224,234],'抬黑收白':[20,35,57,92,128,165,201,225,239]};
function estimate({q}){
 const a=[1,5,15,30,50,70,85,95,99].map(q);
 return Object.entries(shapes).map(([name,s])=>{
   let best={name,error:Infinity};
   for(let m=4;m<=14;m++){
     const pts=X.map((x,i)=>[x,clamp(x+Math.trunc((s[i]-x)*m/10),0,255)]);
     if(pts.some((p,i)=>i&&p[1]<pts[i-1][1]))continue;
     let e=0;
     for(let i=1;i<8;i++)e+=(a[0]+(a[8]-a[0])*(pts[i][1]-pts[0][1])/(pts[8][1]-pts[0][1])-a[i])**2;
     if(Math.sqrt(e/7)<best.error)best={name,error:Math.sqrt(e/7),pts};
   }return best;
 }).sort((a,b)=>a.error-b.error);
}

function table(pts){
 const lut=new Uint8ClampedArray(256),d=[],m=[],n=pts.length-1;
 for(let i=0;i<n;i++)d.push((pts[i+1][1]-pts[i][1])/(pts[i+1][0]-pts[i][0]));
 m[0]=d[0];m[n]=d[n-1];
 for(let i=1;i<n;i++)m[i]=d[i]*d[i-1]<=0?0:2*d[i]*d[i-1]/(d[i]+d[i-1]);
 lut.fill(pts[0][1],0,pts[0][0]);lut.fill(pts[n][1],pts[n][0]);
 for(let i=0;i<n;i++){
   const [x,y]=pts[i],h=pts[i+1][0]-x;
   for(let j=0;j<=h;j++){
     const t=j/h,u=1-t;
     lut[j+x]=u*u*(1+2*t)*y+t*t*(1+2*u)*pts[i+1][1]+h*t*u*(u*m[i]-t*m[i+1]);
   }
 }return lut;
}
function profile(p,[A,B],rad){
 const dx=B[0]-A[0],dy=B[1]-A[1],len=Math.hypot(dx,dy),n=Math.max(1,Math.ceil(len)),ys=[],colors=[];
 for(let i=0;i<=n;i++){
   const c=[0,0,0];let count=0,sum=0;
   for(let j=-rad;j<=rad;j++){
     const x=round(A[0]+dx*i/n-dy*j/(len||1)),y=round(A[1]+dy*i/n+dx*j/(len||1));
     if(x<0||y<0||x>=p.w||y>=p.h)continue;
     const k=y*p.w+x;sum+=p.y[k];count++;
     for(let f=0;f<3;f++)c[f]+=lin[p.d[4*k+f]];
   }
   ys.push(sum/(count||1));colors.push(c.map(v=>enc(v/(count||1))));
 }
 const mean=a=>a.reduce((x,y)=>x+y)/a.length,e=clamp(Math.floor((n+1)/30),1,15);
 const a=mean(ys.slice(0,e)),b=mean(ys.slice(-e)),half=Math.min(2,Math.floor((n+1)/20));
 const sm=ys.map((v,i)=>mean(ys.slice(Math.max(i-half,0),i+half+1)));
 let back=0,peak=0;
 for(let i=1;i<=n;i++){
   if((sm[i]-sm[i-1])*(b-a)<0)back+=Math.abs(sm[i]-sm[i-1]);
   if(sm[i]*sm[i-1]&&len)peak=Math.max(peak,Math.abs(Math.log2(sm[i]/sm[i-1]))*n/len);
 }
 function cross(t){
   for(let i=1;i<=n;i++){
     const l=(sm[i-1]-a)/(b-a),r=(sm[i]-a)/(b-a);
     if(l<=t&&r>t)return (i-1+(t-l)/(r-l))*len/n;
   }
 }
 const multi=back>Math.abs(b-a)*.25,width=cross(.9)-cross(.1);
 return {len,ys,colors,peak,multi,width:!multi&&Math.abs(b-a)>.00001&&width>0&&len>=5?width:null,diff:a*b?Math.log2(b/a):null};
}
function synthetic(){
 const w=1200,h=800,img=new ImageData(w,h),data=img.data;
 const bell=(x,y)=>Math.exp(-x*x-y*y),soft=(d,r)=>clamp(.5+d/r);
 let seed=3185;
 for(let j=0,k=0;j<h;j++)for(let i=0;i<w;i++,k+=4){
   const x=i/w,y=j/w,s=x-.73*y;
   const beam=soft(s+.27,.055)*soft(.46-s,.05)*(1-.94*soft(.026-Math.abs(s-.04),.045));
   const wall=(.09+.85*beam)*bell((x-.23)/.42,(y-.08)/.62);
   let r=.012+wall*.23,g=.031+wall*.26,b=.034+wall*.23;
   if(y>.465){
     const a=(.23+.74*soft(.46-s,.13))*bell((x-.08)/.65,(y-.6)/.6)*(1-.81*bell((x-.73)/.28,(y-.53)/.056))*(1-.95*bell((x-.45)/.15,(y-.517)/.02));
     r=.023+.45*a;g=.032+.31*a;b=.033+.21*a;
   }
   const u=(x-.788)/.091,v=Math.sqrt(1-u*u);
   if(y>=.235-.018*v&&y<=.505+.018*v){
     const a=y<.235+.018*v?.85:soft(.28-u,.74)*(.9-.6*y);
     r=.016+.49*a;g=.04+.53*a;b=.045+.47*a;
   }
   const nx=(x-.45)/.22,ny=(y-.30)/.22,z=Math.sqrt(1-nx*nx-ny*ny);
   if(z>=0){
     const l=-.79*nx-.52*ny+.32*z,a=.5*(Math.sqrt(l*l+.027)+l);
     const shine=.31*Math.max(0,-.486*nx-.32*ny+.813*z)**25,edge=(1-z)**3*Math.max(0,nx),bounce=Math.max(0,ny)**4;
     r=.036+.8*a+shine+.21*bounce+.05*edge;g=.012+.241*a+.76*shine+.06*bounce+.076*edge;b=.012+.089*a+.51*shine+.028*bounce+.075*edge;
   }
   seed=seed*16807%2147483647;
   const a=(seed/2147483647-.5)*.043+1;
   data[k]=enc(r*a);data[k+1]=enc(g*a);data[k+2]=enc(b*a);data[k+3]=255;
 }return img;
}

// 2 阶 RGB 球谐光照求解与多灯阵反推（零外部依赖，支持白光与 RGB 彩色多灯）。
function shBasis(nx,ny,nz){
 return [1,ny,nz,nx,nx*ny,ny*nz,3*nz*nz-1,nx*nz,nx*nx-ny*ny];
}
function solveLinear9(M,b){
 const n=9,a=M.map((row,i)=>[...row,b[i]]);
 for(let i=0;i<n;i++){
   let p=i;
   for(let r=i+1;r<n;r++)if(Math.abs(a[r][i])>Math.abs(a[p][i]))p=r;
   if(Math.abs(a[p][i])<1e-12)return Array(n).fill(0);
   if(p!==i)[a[i],a[p]]=[a[p],a[i]];
   const piv=a[i][i];
   for(let c=i;c<=n;c++)a[i][c]/=piv;
   for(let r=0;r<n;r++){
     if(r===i)continue;
     const f=a[r][i];
     if(!f)continue;
     for(let c=i;c<=n;c++)a[r][c]-=f*a[i][c];
   }
 }
 return a.map(row=>row[n]);
}
function evalSH(coeffs,nx,ny,nz){
 const b=shBasis(nx,ny,nz),out=[0,0,0];
 for(let c=0;c<3;c++){
   let s=0;const L=coeffs[c];
   for(let k=0;k<9;k++)s+=L[k]*b[k];
   out[c]=Math.max(0,s);
 }
 return out;
}
function lightColorMeta(linRgb){
 const m=Math.max(linRgb[0],linRgb[1],linRgb[2],1e-6);
 const srgb=linRgb.map(v=>enc(clamp(v/m)));
 const hi=Math.max(...srgb),lo=Math.min(...srgb),d=hi-lo;
 const sat=hi?d/hi:0;
 const hue=d?(60*(hi===srgb[0]?(srgb[1]-srgb[2])/d:hi===srgb[1]?2+(srgb[2]-srgb[0])/d:4+(srgb[0]-srgb[1])/d)+360)%360:0;
 // 黑体色温线经过暖橙(20°-55°)与高色温冷白(200°-228°)：冷白主灯轻微受环境蓝溢光时不应被误判为青蓝 RGB 彩灯，提高冷白线 RGB 门槛至 0.38。
 const isWarmPlanck=hue>=20&&hue<=58;
 const isCoolPlanck=hue>=200&&hue<=228;
 const isRgb=isCoolPlanck?sat>=.38:(isWarmPlanck?sat>=.28:sat>=.18);
 let label;
 if(!isRgb){
   const wb=(linRgb[0]-linRgb[2])/(linRgb[0]+linRgb[2]+1e-6);
   const kelvin=round(clamp(5600-wb*3200,2600,9000)/100)*100;
   label=(kelvin<=4200?'暖白':kelvin>=6400?'冷白':'中性白')+' ~'+kelvin+'K';
 }else{
   const hueName=h=>h<24||h>=342?'红':h<42?'橙':h<66?'黄':h<92?'黄绿':h<150?'绿':h<176?'青绿':h<198?'青':h<218?'青蓝':h<238?'蓝':h<258?'蓝紫':h<272?'紫':h<306?'粉紫':h<325?'品红':'粉紫';
   label=hueName(hue)+' RGB '+round(hue)+'°';
 }
 return {rgb:srgb,hex:hex(srgb),sat,hue,isRgb,label};
}
function colorAngleDeg(a,b){
 const na=Math.hypot(...a),nb=Math.hypot(...b);
 if(na<1e-6||nb<1e-6)return 0;
 return Math.acos(clamp((a[0]*b[0]+a[1]*b[1]+a[2]*b[2])/(na*nb),-1,1))*180/Math.PI;
}
function solveRgbSH(samples,albedo=[1,1,1]){
 if(!samples||samples.length<16)return null;
 const M=Array.from({length:9},()=>new Float64Array(9));
 const rhs=[new Float64Array(9),new Float64Array(9),new Float64Array(9)];
 let wSum=0;
 for(const s of samples){
   const w=s.w||1;wSum+=w;
   const b=shBasis(s.n[0],s.n[1],s.n[2]);
   const r=s.rgb[0]/albedo[0],g=s.rgb[1]/albedo[1],bl=s.rgb[2]/albedo[2];
   for(let i=0;i<9;i++){
     const wi=w*b[i];
     rhs[0][i]+=wi*r;rhs[1][i]+=wi*g;rhs[2][i]+=wi*bl;
     for(let j=i;j<9;j++)M[i][j]+=wi*b[j];
   }
 }
 if(wSum<1e-6)return null;
 for(let i=0;i<9;i++)for(let j=0;j<i;j++)M[i][j]=M[j][i];
 // 自适应岭正则，防止人脸被刘海/侧影遮挡导致 2 阶高阶项震荡把主灯拉向 0°/72° 边界。
 const reg=[1e-6,.022,.022,.022,.22,.22,.22,.22,.22];
 for(let i=0;i<9;i++)M[i][i]+=reg[i]*wSum;
 const coeffs=[0,1,2].map(c=>solveLinear9(M,rhs[c]));
 // 拟合优度 R^2（亮度能量空间）
 let meanY=0,ssTot=0,ssRes=0;
 for(const s of samples)meanY+=(s.w||1)*(s.rgb[0]/albedo[0]+s.rgb[1]/albedo[1]+s.rgb[2]/albedo[2])/3;
 meanY/=wSum;
 for(const s of samples){
   const w=s.w||1,y=(s.rgb[0]/albedo[0]+s.rgb[1]/albedo[1]+s.rgb[2]/albedo[2])/3;
   const p=evalSH(coeffs,s.n[0],s.n[1],s.n[2]),py=(p[0]+p[1]+p[2])/3;
   ssTot+=w*(y-meanY)**2;ssRes+=w*(y-py)**2;
 }
 const fit=ssTot>1e-7?clamp(1-ssRes/ssTot,0,1):0;
 return {coeffs,fit,count:samples.length};
}
function decomposeLights(coeffs,rimHints=[],maxLights=0){
 // maxLights===0 表示自动判定灯数（最多 6 盏）；1..10 表示按用户指定的目标灯数尽量提取/裁剪。
 const limit=maxLights>0?clamp(round(maxLights),1,10):6;
 // 1 阶球谐物理方向向量 [Lx, Ly, Lz]：Lambertian 漫反射下与真实主光方向严格线性共线，绝无 2 阶边界角过冲！
 const l1=[0,1,2].map(c=>[coeffs[c][3],coeffs[c][1],coeffs[c][2]]);
 const lx=l1[0][0]+l1[1][0]+l1[2][0];
 const ly=l1[0][1]+l1[1][1]+l1[2][1];
 const lzRaw=l1[0][2]+l1[1][2]+l1[2][2];
 const l1Norm=Math.hypot(lx,ly,Math.max(0,lzRaw))||1e-5;
 const lz=Math.max(lzRaw,l1Norm*.55);
 // 连续物理主灯方位（-68°..+68°）与合理棚拍仰角（20°..52°）：下方浅色花丛/裙摆/反光地面导致 ly<0 时做阻尼，避免被压成贴地平光
 const keyAz=clamp(round(Math.atan2(lx,lz)*180/Math.PI),-68,68);
 const lyRatio=ly/l1Norm;
 const keyEl=clamp(round(28+(lyRatio<0?14:28)*lyRatio),20,52);
 const dirs=[];
 for(let az=-72;az<=72;az+=6){
   const a=az*Math.PI/180;
   for(let el=10;el<=56;el+=4){
     const e=el*Math.PI/180,ce=Math.cos(e);
     const d=[Math.sin(a)*ce,Math.sin(e),Math.cos(a)*ce];
     dirs.push({az,el,d,rgb:evalSH(coeffs,d[0],d[1],d[2])});
   }
 }
 // 10% 分位估计漫反射环境底光
 const amb=[0,1,2].map(c=>{
   const arr=dirs.map(p=>p.rgb[c]).sort((x,y)=>x-y);
   return arr[Math.floor(arr.length*.10)]*.85;
 });
 const rem=dirs.map(p=>p.rgb.map((v,c)=>Math.max(0,v-amb[c])));
 const lights=[];
 const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
 function pickPeak(minDeg){
   let best=-1,bestScore=0,bestE=0;
   for(let i=0;i<dirs.length;i++){
     const {az,el,d}=dirs[i];
     if(lights.some(L=>L.d&&Math.acos(clamp(dot(d,L.d),-1,1))*180/Math.PI<minDeg))continue;
     const e=Math.hypot(rem[i][0],rem[i][1],rem[i][2]);
     // 平滑内推窗压制 2 阶二次多项式在矩形四角（±72°, 10°/56°）的过冲
     const azWin=Math.exp(-((az/68)**4)*.38);
     const elWin=Math.exp(-(((el-30)/24)**4)*.45);
     const score=e*azWin*elWin;
     if(score>bestScore){bestScore=score;bestE=e;best=i}
   }
   return best<0?null:{idx:best,energy:bestE,rgb:rem[best].slice(),...dirs[best]};
 }
 function subtract(peak){
   const peakRgb=peak.rgb;
   for(let i=0;i<dirs.length;i++){
     const c=dot(dirs[i].d,peak.d);
     const k=clamp(.3125+.5*c+.1875*(2*c*c-1),0,1);
     for(let ch=0;ch<3;ch++)rem[i][ch]=Math.max(0,rem[i][ch]-peakRgb[ch]*k);
   }
 }
 // 直接按 1 阶物理方向取主灯颜色与能量（若正前方本身足够亮则说明存在正面柔光面光填充，避免被两侧大面积彩光拉成极端正侧光）
 let finalKeyAz=keyAz;
 const frontRgb=evalSH(coeffs,0,.45,.89).map((v,c)=>Math.max(0,v-amb[c]));
 const frontE=Math.hypot(...frontRgb);
 const ka0=keyAz*Math.PI/180,ke=keyEl*Math.PI/180;
 const keyE0=Math.hypot(...evalSH(coeffs,Math.sin(ka0)*Math.cos(ke),Math.sin(ke),Math.cos(ka0)*Math.cos(ke)).map((v,c)=>Math.max(0,v-amb[c])));
 if(frontE>=keyE0*.60&&Math.abs(keyAz)>36){
   finalKeyAz=round(keyAz*.48);
 }
 const ka=finalKeyAz*Math.PI/180;
 const keyD=[Math.sin(ka)*Math.cos(ke),Math.sin(ke),Math.cos(ka)*Math.cos(ke)];
 const keyRgbRaw=evalSH(coeffs,keyD[0],keyD[1],keyD[2]).map((v,c)=>Math.max(0,v-amb[c]));
 const keyE=Math.hypot(...keyRgbRaw);
 const key=keyE>1e-4?{az:finalKeyAz,el:keyEl,d:keyD,rgb:keyRgbRaw,energy:keyE}:pickPeak(0);
 const hDiff=(a,b)=>{const d=Math.abs(a-b)%360;return d>180?360-d:d};
 if(key&&key.energy>1e-4){
   const meta=lightColorMeta(key.rgb);
   lights.push({role:'主灯',angle:key.az,height:clamp(key.el,0,75),ev:0,energy:key.energy,linRgb:key.rgb,d:key.d,...meta});
   subtract(key);
   // 先提取前景球谐辅灯/色光（过滤掉同侧同色背景灯反打到人物身上的溢光，避免虚构多余辅灯）
   const rimMetas=(rimHints||[]).map(r=>({r,m:lightColorMeta(r.linRgb)}));
   let spillGuard=0;
   while(lights.length<limit&&spillGuard<6){
     spillGuard++;
     const isSecond=lights.length===1;
     const cand=pickPeak(maxLights>0?34:(isSecond?48:55));
     if(!cand||cand.energy<=1e-5)break;
     const ratio=cand.energy/key.energy;
     const metaC=lightColorMeta(cand.rgb);
     const isBgSpill=maxLights===0&&Math.abs(cand.az)>=30&&ratio<=1.05&&rimMetas.some(({r,m})=>{
       if(Math.sign(r.angle)!==Math.sign(cand.az))return false;
       const cDiff=colorAngleDeg(cand.rgb,r.linRgb);
       const hd=hDiff(metaC.hue,m.hue);
       return cDiff<28||(metaC.isRgb&&m.isRgb&&hd<52);
     });
     if(isBgSpill){subtract(cand);continue}
     const minColorDiff=Math.min(...lights.map(L=>colorAngleDeg(cand.rgb,L.linRgb)));
     const hasMatchingHint=rimMetas.some(({r,m})=>Math.sign(r.angle)===Math.sign(cand.az)&&(colorAngleDeg(cand.rgb,r.linRgb)<32||(metaC.isRgb&&m.isRgb&&hDiff(metaC.hue,m.hue)<48)));
     const isEdgeColorLeak=maxLights===0&&!lights[0].isRgb&&!hasMatchingHint&&(Math.abs(cand.az)>=62||cand.el<=12)&&metaC.isRgb&&(ratio<.35||metaC.sat<.52);
     const isSameSideLobe=maxLights===0&&isSecond&&!metaC.isRgb&&!lights[0].isRgb&&Math.sign(cand.az)===Math.sign(lights[0].angle)&&minColorDiff<14&&ratio<.36;
     if(isEdgeColorLeak||isSameSideLobe){subtract(cand);continue}
     const passAuto=isSecond
       ?(ratio>=.22||(ratio>=.14&&minColorDiff>=24&&metaC.sat>=.42&&hasMatchingHint)||(ratio>=.26&&minColorDiff>=26&&metaC.sat>=.50))
       :(ratio>=.32||(ratio>=.28&&minColorDiff>=30&&metaC.isRgb&&metaC.sat>=.50));
     // 若用户手动指定了更多灯数，放宽残差门槛，但先留出空位给 rimHints
     const reserveForRim=Math.min(rimHints?.length||0,Math.max(0,limit-lights.length));
     const forcedRoom=maxLights>0&&(lights.length+reserveForRim<limit)&&ratio>=.04;
     if(!maxLights&&reserveForRim>=limit-lights.length)break;
     if(!passAuto&&!forcedRoom)break;
     const evDiff=clamp(-Math.log2(key.energy/Math.max(1e-5,cand.energy)),-5,0);
     const role=minColorDiff>=22&&metaC.isRgb?'色光':(isSecond?'辅灯':'补光');
     lights.push({role,angle:cand.az,height:clamp(cand.el,0,75),ev:+evDiff.toFixed(2),energy:cand.energy,linRgb:cand.rgb,d:cand.d,...metaC});
     subtract(cand);
   }
   // 接纳轮廓光/背光/背景洗墙色光实测线索（HSV 色相明显不同的 RGB 灯允许更小夹角并存，防止紫光被相邻蓝灯吞掉）
   for(const rim of (rimHints||[])){
     if(lights.length>=limit)break;
     const a=rim.angle*Math.PI/180,e=rim.height*Math.PI/180,d=[Math.sin(a)*Math.cos(e),Math.sin(e),Math.cos(a)*Math.cos(e)];
     const metaR=lightColorMeta(rim.linRgb);
     const tooClose=lights.some(L=>{
       if(!L.d||lightTarget(rim)!==lightTarget(L))return false;
       const deg=Math.acos(clamp(dot(d,L.d),-1,1))*180/Math.PI;
       const cDiff=colorAngleDeg(rim.linRgb,L.linRgb);
       const hd=hDiff(metaR.hue,L.hue||0);
       if(rim.note&&metaR.isRgb&&(!L.isRgb||hd>=40))return false;
       return deg<(cDiff>=18||hd>=16?16:34);
     });
     if(tooClose)continue;
     const evDiff=clamp(-Math.log2(key.energy/Math.max(1e-5,rim.energy)),-4.5,1);
     lights.push({role:rim.role||'轮廓',angle:rim.angle,height:clamp(rim.height,0,75),ev:+evDiff.toFixed(2),energy:rim.energy,linRgb:rim.linRgb,d,note:rim.note||'',...metaR});
   }
   // 若用户强制指定了更多灯数且仍未满，再从残差补充至目标数量（保持最小 36° 间隔防重叠）
   while(maxLights>0&&lights.length<limit){
     const cand=pickPeak(36);
     if(!cand||cand.energy<=1e-5)break;
     const metaC=lightColorMeta(cand.rgb);
     const evDiff=clamp(-Math.log2(key.energy/Math.max(1e-5,cand.energy)),-5,0);
     lights.push({role:metaC.isRgb?'色光':'补光',angle:cand.az,height:clamp(cand.el,0,75),ev:+evDiff.toFixed(2),energy:cand.energy,linRgb:cand.rgb,d:cand.d,...metaC});
     subtract(cand);
   }
 }
 const ambMeta=lightColorMeta(amb),ambEnergy=Math.hypot(...amb);
 const keyEnergy=lights[0]?.energy||1;
 const fillLight=lights[1];
 const fillRatio=fillLight?clamp(Math.abs(fillLight.ev),0,5):clamp(Math.log2((keyEnergy+ambEnergy)/Math.max(1e-4,ambEnergy)),0,5);
 return {
   coeffs,lights,
   ambient:{linRgb:amb,energy:ambEnergy,...ambMeta},
   rgbMode:lights.some(l=>l.isRgb),
   mainAngle:lights[0]?lights[0].angle:0,
   mainHeight:lights[0]?lights[0].height:35,
   fillRatio:+clamp(round(fillRatio*4)/4,0,5).toFixed(2)
 };
}
function renderLightProbeDataUrl(coeffs,size=72){
 if(!coeffs)return '';
 const c=document.createElement('canvas');c.width=c.height=size;
 const ctx=c.getContext('2d'),img=ctx.createImageData(size,size),d=img.data;
 const buf=new Float32Array(size*size*3);
 let maxV=1e-5;
 for(let j=0;j<size;j++)for(let i=0;i<size;i++){
   const nx=(i+.5)/(size/2)-1,ny=1-(j+.5)/(size/2),r2=nx*nx+ny*ny;
   if(r2>1)continue;
   const nz=Math.sqrt(1-r2),rgb=evalSH(coeffs,nx,ny,nz),p=(j*size+i)*3;
   buf[p]=rgb[0];buf[p+1]=rgb[1];buf[p+2]=rgb[2];
   if(rgb[0]>maxV)maxV=rgb[0];if(rgb[1]>maxV)maxV=rgb[1];if(rgb[2]>maxV)maxV=rgb[2];
 }
 const gain=.92/maxV;
 for(let j=0;j<size;j++)for(let i=0;i<size;i++){
   const nx=(i+.5)/(size/2)-1,ny=1-(j+.5)/(size/2),r2=nx*nx+ny*ny;
   const k=(j*size+i)*4;
   if(r2>1){d[k+3]=0;continue}
   const edge=clamp((1-Math.sqrt(r2))*size*.65);
   const p=(j*size+i)*3;
   d[k]=enc(clamp(buf[p]*gain));d[k+1]=enc(clamp(buf[p+1]*gain));d[k+2]=enc(clamp(buf[p+2]*gain));d[k+3]=round(255*edge);
 }
 ctx.putImageData(img,0,0);
 const out=c.toDataURL('image/png');c.width=1;return out;
}
// 通用图像（非人像/无 AI 时）RGB 球谐布光估计：将选区/主体中心映射到半球代理做三通道球谐拟合。
// 通用物理线索补充：1）网格峰值高光打穿/透背强光核；2）左右冷/紫红双色簇独立分离（防止蓝光与品红/粉紫互相稀释）。
// Overlapping hue windows keep adjacent pink and blue casts separate. A
// clothing sample can reinforce a background cue, never create one by itself.
// The side of the stand does not specify the surface being lit. In
// particular, older saved rigs may tag a backlight as layer "背景".
function lightTarget(l){
 if(l.role==='背景'||!l.role&&l.layer==='背景')return '背景';
 if(l.role==='轮廓'||l.role==='背光')return l.role;
 return '主体';
}
function lightDistance(l,i){
 const fallback=lightTarget(l)!=='主体'?2.05:i===0?1.72:1.58;
 return Number.isFinite(l.dist)?clamp(l.dist,.85,3.2):fallback;
}
function lightAim(l){
 const role=lightTarget(l);
 const y=role==='背景'?1.12:role==='背光'?1.55:role==='轮廓'?1.24:1.38;
 return Number.isFinite(l.aimY)?clamp(l.aimY,.1,2.7):y;
}
const headAxes=[['headYaw','左右转向',180],['headPitch','上下俯仰',90],['headRoll','绕光轴旋转',180]];
function headAngle(l,key){
 const max=key==='headPitch'?90:180;
 return Number.isFinite(l[key])?clamp(Math.round(l[key]),-max,max):0;
}
function setHeadAngle(l,key,value){
 l[key]=value;
 const angle=headAngle(l,key);
 if(angle)l[key]=angle;else delete l[key];
}
function wrapHeadAngle(value){
 return value>180||value< -180?((value+180)%360+360)%360-180:value;
}
function lightGeometry(l){
 const head={};
 for(const [key] of headAxes)if(headAngle(l,key))head[key]=headAngle(l,key);
 return {...head,...([1,-1].includes(l.returnSide)&&lightTarget(l)==='背景'?{returnSide:l.returnSide,
     ...(l.returnMix&&[l.returnAngle,l.returnHeight,l.returnMix].every(Number.isFinite)?
       {returnAngle:l.returnAngle,returnHeight:l.returnHeight,returnMix:l.returnMix}:{})}:{}),
   ...(Number.isFinite(l.dist)?{dist:lightDistance(l,0)}:{}),
   ...(Number.isFinite(l.aimY)?{aimY:lightAim(l)}:{})};
}
// Refine an already detected rim. Direction is local to a limb: the
// right edge of a leg can be on the left half of the frame.
function skinRimColor(p,rect,seg,side,hue){
 const [l,t,r,b]=rect||[0,0,p.w,p.h],w=r-l,h=b-t;
 const [sl,st,sr,sb]=seg.rect,[bg,,skin]=seg.masks;
 if(!skin)return null;
 const index=(x,y)=>x<sl||x>=sr||y<st||y>=sb?-1:
   Math.floor((y-st)*seg.h/(sb-st))*seg.w+Math.floor((x-sl)*seg.w/(sr-sl));
 const step=Math.max(1,Math.floor(Math.max(w,h)/420));
 const inner=side*Math.max(2,round(w*.025)),outer=side*Math.max(2,round(w*.04));
 const rows=[],diff=(a,b)=>Math.abs((a-b+540)%360-180);
 for(let y=t+round(h*.09);y<t+h*.86;y+=step){
   let best=null;
   for(let x=l+Math.abs(outer);x<r-Math.abs(outer);x+=step){
     const j=index(x,y);
     // Segmentation often weakens on the saturated strip. Require a
     // continuous transition back to skin, and exclude background pixels.
     if(j<0||skin[j]<40||bg[j]>135||seg.masks[4]?.[j]>100)continue;
     const k=(p.w*y+x)*4,R=p.d[k],G=p.d[k+1],B=p.d[k+2];
     const hi=Math.max(R,G,B),sat=(hi-Math.min(R,G,B))/Math.max(1,hi);
     if(hi<140||sat<.55||(best&&sat<=best.sat))continue;
     const inside=index(x-inner,y),mid=index(x-side*round(Math.abs(inner)*.5),y),outside=index(x+outer,y);
     if(inside<0||mid<0||outside<0||skin[inside]<115||skin[mid]<70||skin[outside]>95)continue;
     const a=k-inner*4,c=p.d[a],d=p.d[a+1],e=p.d[a+2],peak=Math.max(c,d,e);
     if(peak<95||sat<1-Math.min(c,d,e)/peak+.16)continue;
     const rgb=[lin[R],lin[G],lin[B]],m=lightColorMeta(rgb);
     if(diff(m.hue,hue)>26)continue;
     best={x,sat,rgb,hue:m.hue};
   }
   if(best)rows.push(best);
 }
 const strong=rows.filter(q=>q.sat>=.70&&side*(q.x-l-w/2)>w*.06);
 if(strong.length<Math.max(2,h/step*.005))return null;
 const peak=strong.reduce((a,b)=>a.sat>b.sat?a:b);
 const close=rows.filter(q=>diff(q.hue,peak.hue)<=9);
 if(close.length<Math.max(3,h/step*.012)||strong.filter(q=>diff(q.hue,peak.hue)<=9).length<2)return null;
 const weight=q=>q.sat**6,total=close.reduce((sum,q)=>sum+weight(q),0);
 return [0,1,2].map(i=>close.reduce((sum,q)=>sum+weight(q)*q.rgb[i],0)/total);
}
// A small numerical gain must not push an observed rim into the next hue family.
function coversLampTint(h,c){
 const observed=lightColorMeta(h.linRgb);
 const drift=Math.abs((c.hue-h.hue+540)%360-180);
 if(!c.isRgb||c.sat<observed.sat*.8)return false;
 if(h.skinReturn)return drift<=6&&c.label.split(' ')[0]===observed.label.split(' ')[0];
 if(h.role!=='轮廓')return drift<=14;
 return drift<=4&&c.label.split(' ')[0]===observed.label.split(' ')[0];
}
function rimEvidence(p,rect,seg){
 if(!seg?.masks?.[0])return [];
 // A skin-toned still life can be labelled as skin. Require independent
 // foreground support from hair or clothing before inferring a portrait rim.
 const [background,hair,,,clothing]=seg.masks;
 if(hair&&clothing){
   let support=0;
   for(let i=0;i<background.length;i++)if(hair[i]>150||clothing[i]>150)support++;
   if(support<background.length*.001)return [];
 }
 const [l,t,r,b]=rect||[0,0,p.w,p.h],w=r-l,h=b-t;
 const [sl,st,sr,sb]=seg.rect;
 function bg(x,y){
   if(x<sl||x>=sr||y<st||y>=sb)return -1;
   return seg.masks[0][Math.floor((y-st)*seg.h/(sb-st))*seg.w+Math.floor((x-sl)*seg.w/(sr-sl))]/255;
 }
 const step=Math.max(1,Math.floor(Math.max(w,h)/420));
 const bins=Array.from({length:24},()=>({n:0,wall:0,contrast:0,rows:new Set(),rgb:[0,0,0]}));
 for(let y=t+round(h*.09);y<t+h*.8;y+=step)for(let x=l;x<r;x+=step){
   const u=(x-l)/w,side=u<.5?-1:1,k=(p.w*y+x)*4;
   if(Math.abs(u-.5)<.065||Math.abs(u-.5)>.44)continue;
   const R=p.d[k],G=p.d[k+1],B=p.d[k+2],hi=Math.max(R,G,B),d=hi-Math.min(R,G,B);
   if(p.k[k/4]<136||d<18||d>hi*.64)continue;
   const hue=(60*(hi===R?(G-B)/d:hi===G?2+(B-R)/d:4+(R-G)/d)+360)%360;
   const q=bins[(side>0?12:0)+round(hue/30)%12];
   const background=bg(x,y);
   if(background>.64){q.wall++;continue}
   if(background<0||background>.43)continue;
   // Foreground adjacent to the outer contour, supported by a brighter
   // edge than the surface a short distance inside the subject.
   if(![.012,.029,.05].some(v=>bg(x+side*round(v*w),y)>.58))continue;
   const inside=x-side*round(.047*w);
   if(bg(inside,y)>.5||p.k[k/4]-p.k[y*p.w+inside]<9)continue;
   const outside=clamp(x+side*round(.05*w),l,r-1);
   q.contrast+=p.k[k/4]-p.k[y*p.w+outside];
   q.n++;q.rows.add(Math.floor(12*(y-t)/h));
   q.rgb[0]+=lin[R];q.rgb[1]+=lin[G];q.rgb[2]+=lin[B];
 }
 const hits=[];
 for(const [i,q] of bins.entries()){
   const other=bins[(i+12)%24];
   if(q.rows.size<2||q.n<Math.max(6,h/step*.035)||q.wall<10||q.wall<1.5*other.wall)continue;
   const rgb=q.rgb.map(v=>v/q.n),m=lightColorMeta(rgb);
   if(!m.isRgb)continue;
   const side=i<12?-1:1;
   // Bright skin on the opposite side can outnumber a narrow coloured rim.
   // Retain the contrast check unless the skin gradient corroborates it.
   const tint=skinRimColor(p,rect,seg,side,m.hue);
   if(!tint&&q.n<=other.n*1.2)continue;
   // In high-key white studios, warm natural skin next to a bright white wall
   // is darker than the backdrop and must not be mistaken for a red rim lamp.
   if(!tint&&(m.hue<42||m.hue>342)&&m.sat<.46&&q.contrast/q.n<-10)continue;
   const color=tint?lightColorMeta(tint):m;
   hits.push({role:'轮廓',angle:side*106,height:24,energy:.65*Math.hypot(...rgb),linRgb:tint||rgb,hue:color.hue,skinRim:!!tint,local:true,
     edgeContrast:q.contrast/q.n,support:q.n,priority:(tint?q.n:q.n-other.n)*Math.min(2,q.wall/(other.wall+1)),
     note:(side>0?'右':'左')+(tint?'侧皮肤边缘相对内侧呈'+color.label+'染色，按轮廓光估计。':
       '侧人物边缘连续出现'+m.label+'亮边，推测为轮廓光。')});
 }
 return hits.sort((a,b)=>b.priority-a.priority).filter((v,i,all)=>!all.slice(0,i).some(o=>o.angle===v.angle));
}
// A strong wash can cross both sides of a portrait without a visible
// hotspot. Keep saturated samples separate from neighbouring hues until
// after checking spatial support: an orange frame can outvote red spill.
function sharedWash(bins,n){
 let best=null;
 for(let i=0;i<12;i++){
   const pair=[bins[i],bins[i+12]];
   const tiles=pair.map(q=>[...q.strong.values()].filter(t=>t.n>=Math.max(3,n*.0006)));
   if(tiles.some(side=>side.length<3))continue;
   const totals=tiles.map(side=>side.reduce((sum,t)=>sum+t.n,0));
   if(Math.min(...totals)<n*.006)continue;
   const peaks=tiles.map(side=>side.map(t=>t.peak/t.n));
   const spread=peaks.map(a=>Math.max(...a)-Math.min(...a));
   const means=tiles.map((side,j)=>side.reduce((sum,t)=>sum+t.peak,0)/totals[j]);
   if(Math.max(...spread)<32||Math.max(...means)<155||Math.abs(means[0]-means[1])<22)continue;
   const side=Number(means[1]>means[0]),strength=Math.min(...totals)*means[side];
   if(best&&best.strength>=strength)continue;
   const rgb=[0,1,2].map(k=>tiles[side].reduce((v,t)=>v+t.rgb[k],0)/totals[side]);
   const meta=lightColorMeta(rgb);
   best={role:'背景',angle:side?136:-136,height:22,linRgb:rgb,energy:Math.hypot(...rgb)*.9,
     hue:meta.hue,strength,note:'两侧背景多处呈'+meta.label+'，明暗有变化，按较亮一侧估计洗墙光。'};
 }
 return best;
}
function sceneColorCues(p,boxRect,seg=null){
 return backgroundEvidence(p,boxRect,seg).cues;
}
function backgroundEvidence(p,boxRect,seg){
 const [l,t,r,b]=boxRect||[0,0,p.w,p.h],w=r-l,h=b-t;
 if(w<24||h<24)return {cues:[],shared:null};
 const hasSeg=!!(seg?.masks?.[0]&&seg.w&&seg.h);
 const [sl,st,sr,sb]=hasSeg?seg.rect:[0,0,1,1];
 const step=Math.max(1,Math.floor(Math.max(w,h)/172));
 const bins=Array.from({length:24},()=>({bg:0,cloth:0,w:0,rgb:[0,0,0],y:0,tiles:new Map(),fabric:new Map(),strong:new Map()}));
 let n=0;
 for(let y=t;y<b;y+=step)for(let x=l;x<r;x+=step){
   n++;
   const u=(x-l)/w,v=(y-t)/h,side=u<.5?0:1;
   if(Math.abs(u-.5)<.075)continue;
   const k=4*(p.w*y+x),R=p.d[k],G=p.d[k+1],B=p.d[k+2];
   const hi=Math.max(R,G,B),lo=Math.min(R,G,B),d=hi-lo;
   // A single clipped channel still carries useful hue in the other two.
   if(hi<64||d<22||d<hi*.135||lo>=228)continue;
   let bg=Math.abs(u-.5)>.205,cloth=false;
   if(hasSeg){
     if(x<sl||x>=sr||y<st||y>=sb)continue;
     const mi=Math.floor((y-st)*seg.h/(sb-st))*seg.w+Math.floor((x-sl)*seg.w/(sr-sl));
     const cp=seg.masks[4]?.[mi]||0;
     bg=seg.masks[0][mi]>=128&&cp<90;
     cloth=cp>=128&&hi>=130;
   }
   if(!bg&&!cloth)continue;
   const hue=(60*(hi===R?(G-B)/d:hi===G?2+(B-R)/d:4+(R-G)/d)+360)%360;
   const tile=Math.floor(u*10)+10*Math.floor(v*10);
   if(bg&&d>=hi*.70&&hi>=90){
     const group=bins[side*12+round(hue/30)%12].strong;
     let t=group.get(tile);
     if(!t){t={n:0,peak:0,rgb:[0,0,0]};group.set(tile,t)}
     t.n++;t.peak+=hi;t.rgb[0]+=lin[R];t.rgb[1]+=lin[G];t.rgb[2]+=lin[B];
   }
   for(const j of [Math.floor(hue/30),Math.floor(hue/30)+1]){
     const a=1-Math.abs(j*30-hue)/30;
     if(a<.08)continue;
     const q=bins[side*12+j%12],tiles=bg?q.tiles:q.fabric;
     tiles.set(tile,(tiles.get(tile)||0)+a);
     if(bg)q.bg+=a;else q.cloth+=a;
     const weight=a*Math.min(.45,d/hi)*(hi/255)*(hi>=252?.76:1)*(bg?1:.28);
     q.w+=weight;q.y+=v*weight;
     q.rgb[0]+=lin[R]*weight;q.rgb[1]+=lin[G]*weight;q.rgb[2]+=lin[B]*weight;
   }
 }
 const candidates=[];
 for(const [i,q] of bins.entries()){
   const cells=[...q.tiles].filter(([,m])=>m>=Math.max(2,n*.0007)).map(([k])=>k);
   if(cells.length<3)continue;
   const linked=[...q.fabric].filter(([k,m])=>m>=Math.max(2,n*.00035)&&cells.some(c=>
     Math.abs(c%10-k%10)<=1&&Math.abs(Math.floor(c/10)-Math.floor(k/10))<=1)).length>=2;
   const other=bins[(i+12)%24],contrast=q.bg/(other.bg+n*.002);
   // A local cast may cover only a few percent of a high-key background.
   const local=cells.length>=4&&contrast>=2.1;
   if(q.bg<n*(linked?.005:local?.009:.018)||(!linked&&q.bg<n*.034&&contrast<1.65))continue;
   const rgb=q.rgb.map(v=>v/q.w),meta=lightColorMeta(rgb);
   if(!meta.isRgb)continue;
   const side=i<12?-1:1,meanY=q.y/q.w;
   // Prefer the distinctive end of a gradient over the shared ambient hue.
   const strength=Math.pow(q.w,.32)*(linked?1.5:1)*clamp(contrast,.5,3.5);
   candidates.push({role:'背景',local,angle:side*(linked?112:136),height:meanY>.55?18:25,
     linRgb:rgb,energy:Math.hypot(...rgb)*.90,hue:meta.hue,sat:meta.sat,linked,strength,
     note:(side>0?'右':'左')+'侧'+(linked?'背景与相邻衣物':'多处背景')+'呈'+meta.label+'，推测为染光，也可能来自反射或后期。'});
 }
 const kept=[];
 for(const c of candidates){
   const opposite=candidates.filter(o=>o.angle*c.angle<0).sort((a,b)=>b.strength-a.strength)[0];
   if(opposite&&c.local){
     const distance=Math.abs((opposite.hue-c.hue+540)%360-180);
     c.priority=c.strength*clamp((distance/35)**2,.7,4.0);
   }
 }
 for(const c of candidates.sort((a,b)=>(b.priority||b.strength)-(a.priority||a.strength))){
   const same=kept.filter(x=>x.angle*c.angle>0);
   if(same.length>=2||same.length&&c.strength<same[0].strength*.22)continue;
   if(kept.some(x=>Math.abs((x.hue-c.hue+540)%360-180)<(x.angle*c.angle>0?56:30)))continue;
   kept.push(c);
 }
 return {cues:kept,shared:sharedWash(bins,n)};
}
// A hue is a candidate, not proof of another emitter. Use the same
// decision for the planar, depth and numerical passes.
// Tiny foreground islands or weak skin/clothing guesses without a head
// can give a blank wall more weight than the subject in the SH solve.
function reliableLightMask(seg){
 if(!seg?.masks?.[0])return false;
 const [bg,hair,body,face,cloth]=seg.masks;
 let n=0,person=0,head=0,garment=0;
 for(let i=0;i<bg.length;i+=7){
   n++;
   if(bg[i]>80)continue;
   if(hair?.[i]>155||face?.[i]>155)head++;
   if(cloth?.[i]>200)garment++;
   if(Math.max(hair?.[i]||0,body?.[i]||0,face?.[i]||0,cloth?.[i]||0)>155)person++;
 }
 return person>=n*.02&&(head>=n*.003||garment>=n*.12);
}
// Local diffuse approximation in linear RGB. Inner skin supplies the
// albedo under the key. Divide it out before fitting edge / inner =
// a + b * wall radiance, with non-negative direct and returned light.
// Neither absolute wall reflectance nor source power is identifiable.
function skinReturnFit(ratio,wall){
 const mean=v=>(v[0]+v[1]+v[2])/3,dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
 const mu=mean(ratio),m=mean(wall),x=wall.map(v=>v-m);
 const variance=dot(x,x);
 if(variance<1e-7)return {gain:0,share:0};
 let b=Math.max(0,dot(ratio,x)/variance),a=mu-b*m;
 if(a<0){a=0;b=dot(ratio,wall)/dot(wall,wall)}
 const base=ratio.map(v=>v-mu),diff=ratio.map((v,i)=>v-a-b*wall[i]);
 return {gain:clamp(1-dot(diff,diff)/Math.max(1e-8,dot(base,base))),share:b*m/Math.max(mu,1e-6)};
}
function skinReturns(p,rect,seg){
 const [bg,,skin,,cloth,other]=seg?.masks||[];
 if(!skin||!bg||!reliableLightMask(seg))return [];
 const [l,t,r,b]=rect||[0,0,p.w,p.h],w=r-l,h=b-t;
 const [sl,st,sr,sb]=seg.rect;
 const index=(x,y)=>x<l||x>=r||y<t||y>=b||x<sl||x>=sr||y<st||y>=sb?-1:
   Math.floor((y-st)*seg.h/(sb-st))*seg.w+Math.floor((x-sl)*seg.w/(sr-sl));
 const onSkin=i=>i>=0&&skin[i]>=155&&bg[i]<65&&!(cloth?.[i]>65||other?.[i]>65);
 const onWall=i=>i>=0&&bg[i]>=160&&!(cloth?.[i]>65);
 const rgb=(x,y)=>{const j=(p.w*y+x)*4;return [lin[p.d[j]],lin[p.d[j+1]],lin[p.d[j+2]]]};
 const step=Math.max(1,Math.floor(Math.max(w,h)/320)),hits=[];
 const ratio=(a,b)=>a.map((v,i)=>v/b[i]);
 const chroma=v=>1-Math.min(...v)/Math.max(.001,...v);
 for(const [dx,dy] of [[0,1],[-1,0],[1,0]]){
   const size=dx?w:h,depth=Math.max(5,round(size*.055)),near=Math.max(2,round(depth*.36));
   const strips=[];
   for(let y=t+round(.18*h);y<b;y+=step)for(let x=l;x<r;x+=step){
     if(!onSkin(index(x,y))||onSkin(index(x+dx*step,y+dy*step)))continue;
     const at=n=>index(x+dx*n,y+dy*n),read=n=>rgb(x+dx*n,y+dy*n);
     if(!onSkin(at(-near))||!onSkin(at(-depth)))continue;
     const outside=[near,round(depth*.65),depth].find(n=>onWall(at(n)));
     if(!outside)continue;
     const inner=read(-depth),edge=read(0),wall=read(outside);
     if(Math.min(...inner)<.045||Math.max(...inner)>.999||Math.max(...edge)<.13||
       Math.max(...wall)<.09||chroma(wall)<.48)continue;
     const cast=ratio(edge,inner),mid=ratio(read(-near),inner);
     const change=chroma(cast);
     if(change<.46||chroma(mid)<.10||chroma(mid)>change-.045)continue;
     const fit=skinReturnFit(cast,wall),transition=skinReturnFit(mid,wall);
     if(fit.gain<.90||fit.share<.23||transition.gain<.7||transition.share>=fit.share-.035)continue;
     strips.push({pos:dx?y:x,cross:dx?x:y,wall,cast});
   }
   // Consecutive scan lines, never isolated jewellery or one anti-aliased pixel.
   strips.sort((a,b)=>a.pos-b.pos);
   let run=[];
   function finish(){
     if(run.length<Math.max(4,(dx?h:w)*.028/step))return;
     const avg=name=>[0,1,2].map(k=>run.reduce((s,v)=>s+v[name][k],0)/run.length);
     const wall=avg('wall'),cast=avg('cast'),fit=skinReturnFit(cast,wall);
     if(fit.gain<.90)return;
     hits.push({wall,cast,axis:dx?'侧缘':'下缘',side:dx||Math.sign(run[Math.floor(run.length/2)].pos-l-w*.5),
       count:run.length,gain:fit.gain});
   }
   for(const s of strips){
     const prev=run[run.length-1];
     if(prev&&(s.pos-prev.pos>2*step||Math.abs(s.cross-prev.cross)>4*step||colorAngleDeg(prev.wall,s.wall)>12)){
       finish();run=[];
     }
     if(!run.length||run[run.length-1].pos!==s.pos)run.push(s);
   }
   finish();
 }
 return hits.sort((a,b)=>b.count-a.count);
}
function matchSkinReturn(h,returns){
 const match=returns.find(q=>q.side*h.angle>0&&
   Math.abs((lightColorMeta(q.wall).hue-h.hue+540)%360-180)<=15&&skinReturnFit(q.cast,h.linRgb).gain>=.88);
 if(!match)return h;
 return {...h,skinReturn:match,note:h.note+'皮肤'+match.axis+'的连续染色与邻近背景反射相符，已与内侧肤色对照。'};
}
// An edge cast alone can also come from a rim or painted surface.
// Require a broad, changing wall intensity outside the skin samples.
function returnedWash(side,samples,returns){
 const angle=side?136:-136;
 for(const q of returns){
   if(q.side*angle<=0)continue;
   const hue=lightColorMeta(q.wall).hue;
   const field=samples.filter(c=>{
     if(c.peak<65||Math.min(...c.rgb)>c.peak*.65)return false;
     const m=lightColorMeta(c.rgb.map(v=>lin[v]));
     return Math.abs((m.hue-hue+540)%360-180)<13;
   });
   if(field.length<Math.max(35,samples.length*.15))continue;
   const tiles=new Map();
   for(const c of field){
     const key=Math.floor((side?c.i:55-c.i)/6)+10*Math.floor(c.j/6);
     const group=tiles.get(key)||[];
     group.push(c);tiles.set(key,group);
   }
   const broad=[...tiles.values()].filter(a=>a.length>=10);
   if(broad.length<5||new Set(broad.map(a=>Math.floor(a[0].j/6))).size<3)continue;
   const levels=broad.map(a=>a.reduce((s,c)=>s+c.peak,0)/a.length).sort((a,b)=>a-b);
   const lo=levels[Math.floor(levels.length*.12)],hi=levels[Math.floor(levels.length*.88)];
   if(hi<145||hi-lo<30||!levels.some(v=>v>lo+9&&v<hi-9))continue;
   const lit=field.filter(c=>c.peak>=hi);
   const rgb=[0,1,2].map(i=>lit.reduce((s,c)=>s+lin[c.rgb[i]],0)/lit.length);
   const m=lightColorMeta(rgb);
   const h=matchSkinReturn({role:'背景',angle,height:22,linRgb:rgb,hue:m.hue,energy:.9*Math.hypot(...rgb),
     note:(side?'右':'左')+'侧背景大范围呈'+m.label+'，明暗有变化，推测为洗墙光。'},[q]);
   if(h.skinReturn)return h;
 }
 return null;
}
// Bound the extra cost in the existing image-error units. Do not
// reward a wash whose colour fits less well than neutral shading.
function skinReturnLoss(evidence,radiance){
 const fit=skinReturnFit(evidence.cast,radiance);
 return 4*Math.max(0,evidence.gain-fit.gain);
}
function studyBackdrop(p,rect,seg=null,grid=null){
 const {cues,shared}=backgroundEvidence(p,rect,seg);
 if(!cues.length&&!shared)return null;
 const returns=skinReturns(p,rect,seg);
 if(shared)return {lights:[matchSkinReturn(shared,returns)],wall:[null,null],ambient:[]};
 const [l,t,r,b]=rect||[0,0,p.w,p.h],w=r-l,h=b-t;
 const semantic=seg?.masks?.[0],W=56,H=48;
 const cells=new Array(W*H),sides=[[],[]];
 for(let j=0;j<H*.83;j++)for(let i=0;i<W;i++){
   const u=(i+.5)/W,v=(j+.5)/H;
   const x=l+Math.floor(w*u),y=t+Math.floor(h*v);
   if(semantic){
     const [x0,y0,x1,y1]=seg.rect;
     if(x<x0||x>=x1||y<y0||y>=y1)continue;
     const idx=Math.floor((y-y0)*seg.h/(y1-y0))*seg.w+Math.floor((x-x0)*seg.w/(x1-x0));
     if(semantic[idx]<165)continue;
   }else if(Math.abs(u-.5)<.21)continue;
   if(grid&&!grid.weakMask&&!semantic&&grid.sm[Math.floor(v*grid.dh)*grid.dw+Math.floor(u*grid.dw)]>grid.fgCut)continue;
   const k=(y*p.w+x)*4,rgb=[p.d[k],p.d[k+1],p.d[k+2]];
   const peak=Math.max(...rgb);
   if(peak<16)continue;
   const cell={i,j,rgb,peak};
   cells[j*W+i]=cell;sides[Number(u>.5)].push(cell);
 }
 // Split paint has two colours too. Require a bright, continuous range
 // of intermediate hues on both sides before interpreting a split as light.
 const pair=[-1,1].map(sign=>cues.find(c=>(c.local||c.linked)&&c.angle*sign>0));
 if(pair.every(c=>c&&Math.max(...c.linRgb)>.48)&&pair.some(c=>c.local)){
   const distance=(a,b)=>Math.abs((a-b+540)%360-180);
   const span=distance(pair[0].hue,pair[1].hue);
   if(span>=38&&span<=120&&sides.every(samples=>{
     let middle=0,matching=0;
     for(const c of samples){
       if(c.peak<150)continue;
       const m=lightColorMeta(c.rgb.map(v=>lin[v]));
       if(m.sat<.18)continue;
       const a=distance(m.hue,pair[0].hue),b=distance(m.hue,pair[1].hue);
       if(a+b>span+4)continue;
       if(Math.min(a,b)>span*.2)middle++;
       matching++;
     }
     return middle>=Math.max(8,samples.length*.07)&&matching>=samples.length*.3;
   }))return {lights:pair.map(c=>matchSkinReturn({...c,note:(c.angle<0?"左":"右")+"侧背景呈"+lightColorMeta(c.linRgb).label+"，两侧有连续色相过渡，推测为渐变洗墙光。"},returns)),wall:[null,null],ambient:[]};
 }
 const ambient=[],lights=[],wall=[null,null];
 for(const [side,samples] of sides.entries()){
   if(samples.length<24)continue;
   // Require the estimated material to span the upper and lower margins.
   // A red prop in front of a grey backdrop must not repaint the whole room.
   const bounds=samples.filter(c=>c.j<6||c.j>=34);
   if(bounds.length<12)continue;
   const base=[0,1,2].map(k=>bounds.map(c=>c.rgb[k]).sort((a,b)=>a-b)[Math.floor(bounds.length*.42)]);
   const rgb=base.map(n=>lin[n]),meta=lightColorMeta(rgb);
   const match=c=>colorAngleDeg(c.rgb.map(n=>lin[n]),rgb)<16;
   const consistent=samples.filter(match);
   const broad=consistent.length>=samples.length*.34&&[c=>c.j<6,c=>c.j>=34].every(test=>{
     const edge=bounds.filter(test);
     return edge.length>=5&&edge.filter(match).length>=edge.length*.45;
   });
   const angle=side?136:-136;
   const peaks=samples.map(c=>c.peak).sort((a,b)=>a-b);
   const loPeak=peaks[Math.floor(peaks.length*.15)]||0,hiPeak=peaks[Math.floor(peaks.length*.92)]||0;
   const glowingWash=meta.isRgb&&meta.sat>=.22&&hiPeak>=225&&hiPeak-loPeak>=70;
   if(broad&&meta.sat>=.13&&Math.max(...base)>=48){
     if(glowingWash){
       const bright=samples.filter(c=>c.peak>=Math.max(200,hiPeak-25));
       const bRgb=bright.length?[0,1,2].map(k=>bright.reduce((s,c)=>s+lin[c.rgb[k]],0)/bright.length):rgb;
       const bm=lightColorMeta(bRgb);
       lights.push(matchSkinReturn({angle,height:26,role:'背景',linRgb:bRgb,energy:Math.hypot(...bRgb),hue:bm.hue,
         note:(side?'右':'左')+'侧背景高亮发光（'+hiPeak+'）且有明显光衰梯度，判定为独立背景透光/洗墙灯。'},returns));
     }else{
       wall[side]=rgb;
       if(meta.isRgb&&!ambient.some(c=>colorAngleDeg(c.linRgb,rgb)<18))
         ambient.push({angle,height:22,role:'背景',linRgb:rgb,hue:meta.hue,note:'大面积背景色，均匀洗墙光仍有可能。'});
     }
   }
   const possible=cues.find(c=>Number(c.angle>0)===side);
   const label=side?'右':'左';
   let spot;
   for(const hi of [0,1,2]){
     const rise=c=>c.rgb[hi]-base[hi];
     const ordered=samples.filter(c=>rise(c)>30&&c.peak>=65&&
       colorAngleDeg(c.rgb.map(n=>lin[n]),rgb)>16).sort((a,b)=>rise(b)-rise(a));
     if(ordered.length<6)continue;
     let hits=0,peak=null;
     for(const center of ordered.slice(0,24)){
       // A near-white highlight minus coloured paint creates the
       // complementary hue. Only use peaks with measurable chroma.
       if(center.peak-Math.min(...center.rgb)<center.peak*.14)continue;
       for(const radius of [5,10,16]){
         let rays=0,opposed=false;
         for(const [dx,dy] of [[1,0],[0,1],[1,1],[1,-1]]){
           let pair=0;
           for(const sign of [1,-1]){
             const at=d=>{
               const x=center.i+sign*dx*d,y=center.j+sign*dy*d;
               return x<0||x>=W?null:cells[y*W+x];
             };
             const edge=at(radius),mid=at(round(radius*.55));
             if(!edge||!mid||!at(round(radius*.25))||!at(round(radius*.8)))continue;
             const drop=rise(center)-rise(edge),half=rise(center)-rise(mid);
             if(drop<24||half<drop*.12||half>drop*.88)continue;
             if(colorAngleDeg(center.rgb,edge.rgb)<6||center.rgb.reduce((n,v,k)=>n+v-edge.rgb[k],0)<26)continue;
             rays++;pair++;
           }
           if(pair===2)opposed=true;
         }
         if(opposed&&rays>=4){hits++;peak??=center;break}
       }
       if(hits>=3)break;
     }
     if(hits<5||!peak||peak.peak<120)continue;
     const delta=peak.rgb.map((n,k)=>Math.max(0,lin[n]-rgb[k]));
     const m=lightColorMeta(delta),energy=Math.hypot(...delta);
     const darkFrac=samples.filter(c=>c.peak<36).length/Math.max(1,samples.length);
     if(!m.isRgb||m.sat<.30||energy<.18||(darkFrac>.55&&hits<8)||spot&&spot.energy>=energy)continue;
     spot={angle,height:25,role:'背景',linRgb:delta,energy,hue:m.hue,
       note:label+'侧有渐变亮斑，已扣除估计墙色，推测为独立背景灯。'};
   }
   if(spot)lights.push(matchSkinReturn(spot,returns));
   else{
     const wash=returnedWash(side,samples,returns);
     if(wash){
       lights.push(wash);
       // Avoid applying the same estimated wash as a second wall tint.
       if(wall[side]&&colorAngleDeg(wall[side],wash.linRgb)<14)wall[side]=null;
       for(let i=ambient.length-1;i>=0;i--)
         if(ambient[i].angle*angle>0&&colorAngleDeg(ambient[i].linRgb,wash.linRgb)<14)ambient.splice(i,1);
     }else if(!broad&&possible)ambient.push(possible);
   }
 }
 return {ambient,lights,wall};
}
function detectSceneExtraLights(p,boxRect,seg=null,study=studyBackdrop(p,boxRect,seg)){
 const [l,t,r,b]=boxRect||[0,0,p.w,p.h];
 const rw=r-l,rh=b-t;if(rw<24||rh<24)return [];
 const hasSeg=!!(seg?.masks?.[0]&&seg.w&&seg.h);
 const [sl,st,sr,sb]=hasSeg?seg.rect:[0,0,1,1];
 const srw=Math.max(1,sr-sl),srh=Math.max(1,sb-st);
 const segAt=(px,py,cls)=>{
   if(!hasSeg||px<sl||px>=sr||py<st||py>=sb)return -1;
   const mx=clamp(Math.floor((px-sl)*seg.w/srw),0,seg.w-1),my=clamp(Math.floor((py-st)*seg.h/srh),0,seg.h-1);
   return seg.masks[cls][my*seg.w+mx]/255;
 };
 const step=Math.max(2,round(Math.max(rw,rh)/96));
 // 6x4 网格定位最密集的高光打穿光核（避免左上零星亮边把右后强白光重心拉偏到左侧）
 const GW=6,GH=4,blowGrid=Array.from({length:GW*GH},()=>({n:0,x:0,y:0,r:0,g:0,b:0}));
 let totalN=0,bgYsum=0,bgYn=0;
 for(let y=t;y<b;y+=step)for(let x=l;x<r;x+=step){
   totalN++;
   const k=y*p.w+x,j=k*4,dr=p.d[j],dg=p.d[j+1],db=p.d[j+2];
   const nx=(x-l)/rw,ny=(y-t)/rh;
   const hi=Math.max(dr,dg,db);
   const isBgMask=hasSeg?(segAt(x,y,0)>=.45):(nx<.25||nx>.75||ny<.25);
   if(isBgMask&&hi<240){bgYsum+=.2126*lin[dr]+.7152*lin[dg]+.0722*lin[db];bgYn++}
   if(dr>=244&&dg>=244&&db>=244&&ny<.44){
     // 穿光背光只采上半区非皮肤/非服装区域（纯背景、发丝或透光道具），绝不采下半身皮肤/锁骨/裙摆高光
     let allowBlow=false;
     if(hasSeg){
       const skinP=Math.max(segAt(x,y,2),segAt(x,y,3)),clP=segAt(x,y,4);
       allowBlow=skinP<.15&&clP<.20;
     }else{
       allowBlow=nx<.26||nx>.74||ny<.26;
     }
     if(allowBlow){
       const gx=clamp(Math.floor(nx*GW),0,GW-1),gy=clamp(Math.floor(ny*GH),0,GH-1);
       const cell=blowGrid[gy*GW+gx];
       cell.n++;cell.x+=nx;cell.y+=ny;cell.r+=lin[dr];cell.g+=lin[dg];cell.b+=lin[db];
     }
   }
 }
 const extras=[];
 // 1. 找最密集的 2x2 邻域高光打穿光核（精准锁定右后或左后穿光主轴）
 let bestBlow=null;
 for(let gy=0;gy<GH-1;gy++)for(let gx=0;gx<GW-1;gx++){
   let n=0,sx=0,sy=0,sr=0,sg=0,sb=0;
   for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++){
     const c=blowGrid[(gy+dy)*GW+(gx+dx)];
     n+=c.n;sx+=c.x;sy+=c.y;sr+=c.r;sg+=c.g;sb+=c.b;
   }
   if(n>=(bestBlow?.n||0))bestBlow={n,sx,sy,sr,sg,sb};
 }
 const bgMeanY=bgYn?bgYsum/bgYn:.25;
 const blowMeanY=bestBlow&&bestBlow.n?(.2126*bestBlow.sr+.7152*bestBlow.sg+.0722*bestBlow.sb)/bestBlow.n:0;
 // 必须同时满足：纯背景穿光面积 >= 1.8% 且显著亮于周围背景均值（避免把局部饰品反光或普通亮背景当成固定背光）
 if(bestBlow&&totalN&&bestBlow.n/totalN>=.009&&blowMeanY>bgMeanY*1.25){
   const cx=bestBlow.sx/bestBlow.n,cy=bestBlow.sy/bestBlow.n,dx=cx-.5;
   const sideSign=dx>=0?1:-1;
   const ang=round(sideSign*clamp(174-Math.abs(dx)*110,128,176));
   const elev=clamp(round((1-cy)*55),16,60);
   const linRgb=[bestBlow.sr/bestBlow.n,bestBlow.sg/bestBlow.n,bestBlow.sb/bestBlow.n];
   extras.push({role:'背光',angle:ang,height:elev,linRgb,energy:Math.hypot(...linRgb)*1.2,
     note:(ang>0?'右':'左')+'上方有集中白色亮区，推测为头肩背光，也可能是背景透光。'});
 }
 const rims=rimEvidence(p,boxRect,seg),wallLights=study?.lights||[];
 for(const l of wallLights){
   if(!l.linked||Math.max(...l.linRgb)<=.48)continue;
   const side=l.angle<0?-1:1;
   if(rims.some(r=>r.angle*side>0))continue;
   const m=lightColorMeta(l.linRgb);
   rims.push({role:'轮廓',angle:side*106,height:l.height||24,energy:.65*Math.hypot(...l.linRgb),linRgb:l.linRgb,hue:m.hue,
     local:true,linked:true,note:(side>0?'右':'左')+'侧人物衣物与邻近背景同呈'+m.label+'，补充同侧主体染光。'});
 }
 extras.push(...rims,...wallLights);
 return extras;
}
function estimateSceneLighting(p,boxRect,maxLights=0,study=undefined,seg=null){
 if(study===undefined)study=studyBackdrop(p,boxRect,seg);
 const [l,t,r,b]=boxRect||[0,0,p.w,p.h];
 const rw=r-l,rh=b-t;if(rw<16||rh<16)return null;
 const segActive=study&&seg?.masks?.[0]?.some(v=>v<128);
 const cx=l+rw/2,cy=t+rh/2,rx=rw*.44,ry=rh*.44;
 const step=Math.max(2,round(Math.max(rw,rh)/44));
 const samples=[],lums=[];
 for(let y=t;y<b;y+=step)for(let x=l;x<r;x+=step){
   const nx=(x-cx)/rx,ny=(cy-y)/ry,r2=nx*nx+ny*ny;
   if(r2>.94)continue;
   const nz=Math.sqrt(Math.max(.04,1-r2));
   const k=y*p.w+x,j=k*4;
   const dr=p.d[j],dg=p.d[j+1],db=p.d[j+2];
   // Estimate the subject separately when substantial coloured side regions
   // are present. Prefer the actual foreground over the unmasked centre.
   if(!maxLights&&study){
     if(segActive){
       const [sl,st,sr,sb]=seg.rect;
       if(x<sl||y<st||x>=sr||y>=sb||seg.masks[0][Math.floor((y-st)*seg.h/(sb-st))*seg.w+Math.floor((x-sl)*seg.w/(sr-sl))]>127)continue;
     }else if((study.lights?.length||0)>0&&Math.abs(nx)>.68)continue;
   }
   const peak=Math.max(dr,dg,db);
   if(peak<=3)continue;
   // 保留受光过曝高光区（仅略降权），避免强硬光场景丢掉主光受光面导致主灯方向反转！
   const w=(.35+.65*(1-r2*.5))*(peak>=253?.82:1);
   samples.push({n:[nx,ny,nz],rgb:[lin[dr],lin[dg],lin[db]],w});
   lums.push(p.k[k]);
 }
 const sh=solveRgbSH(samples,[1,1,1]);
 if(!sh)return null;
 const extras=detectSceneExtraLights(p,boxRect,seg,study);
 const dec=decomposeLights(sh.coeffs,extras,maxLights);
 // 结合球谐高频比与前景明暗动态比估计主灯光质（硬光/中硬光/中柔光/柔光）
 if(dec.lights[0]&&lums.length>=20){
   lums.sort((a,b)=>a-b);
   const p15=lums[Math.floor(lums.length*.15)]||1,p92=lums[Math.floor(lums.length*.92)]||1;
   const contrast=p92/Math.max(8,p15);
   let e1=0,e2=0;
   for(let c=0;c<3;c++){
     const L=sh.coeffs[c];
     e1+=L[1]*L[1]+L[2]*L[2]+L[3]*L[3];
     e2+=L[4]*L[4]+L[5]*L[5]+L[6]*L[6]+L[7]*L[7]+L[8]*L[8];
   }
   const shR=Math.sqrt(e2)/Math.max(1e-5,Math.sqrt(e1));
   if(contrast>=5.5||shR>=.38){dec.lights[0].soft='硬光';dec.lights[0].spread=13}
   else if(contrast>=3.6||shR>=.31){dec.lights[0].soft='中硬光';dec.lights[0].spread=15}
   else if(contrast<=2.0&&shR<=.22){dec.lights[0].soft='柔光';dec.lights[0].spread=26}
   else{dec.lights[0].soft='中柔光';dec.lights[0].spread=20}
 }
 return {...dec,fit:sh.fit,count:sh.count,source:'画面 RGB 球谐'};
}
