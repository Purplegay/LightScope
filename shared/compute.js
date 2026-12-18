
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
