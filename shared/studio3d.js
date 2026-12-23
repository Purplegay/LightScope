(()=>{
 // 基于 Three.js 的真实物理光影 3D 影棚引擎：带真实五官起伏的雕塑人像模型、8 种实体控光附件、实时阴影与无影幕布。
 let THREE=null,loading=null,renderer=null,scene=null,camera=null,hostEl=null;
 let lightGroup=null,pickables=[],labelAnchors=[],camDist=5.0,camTargetX=0,camTargetY=1.22,camTargetZ=0,activeCanvas=null;
 let subject=null,subjectData=null;
 let roomGroup=null,hemiLight=null,probeLight=null,envCache=new WeakMap(),outdoorMode=false,ltcReady=false,headScanGeo=null;
 let skinNormTex=null,glowSpriteTex=null,roomRoughTex={},liveRigCache=[],liveCacheSubject=null,syncRaf=0;
 const presets={
   '3d':{yaw:-26,pitch:22,dist:5.0,ty:1.22},
   'face':{yaw:-10,pitch:6,dist:1.45,ty:1.54},
   'top':{yaw:0,pitch:84,dist:5.1,ty:1.0},
   'front':{yaw:0,pitch:8,dist:3.6,ty:1.25},
   'side':{yaw:-78,pitch:14,dist:4.1,ty:1.20}
 };
 function assetBase(){
   if(location.protocol==='http:'||location.protocol==='https:')return location.pathname.replace(/\/$/,'')+'/ai/';
   return null;
 }
 function available(){return !!assetBase()}

 async function ensureThree(){
   if(THREE)return THREE;
   const base=assetBase();
   if(!base)throw Error('no-http');
   if(!loading)loading=import(base+'three.module.min.js').then(async m=>{
     THREE=m;
     try{
       const {RectAreaLightTexturesLib}=await import(base+'RectAreaLightTexturesLib.js');
       RectAreaLightTexturesLib.init();
       m.UniformsLib.LTC_FLOAT_1=RectAreaLightTexturesLib.LTC_FLOAT_1;
       m.UniformsLib.LTC_FLOAT_2=RectAreaLightTexturesLib.LTC_FLOAT_2;
       m.UniformsLib.LTC_HALF_1=RectAreaLightTexturesLib.LTC_HALF_1;
       m.UniformsLib.LTC_HALF_2=RectAreaLightTexturesLib.LTC_HALF_2;
       ltcReady=true;
     }catch(e){console.warn('RectAreaLight LTC unavailable',e)}
     try{
       const {GLTFLoader}=await import(base+'GLTFLoader.js');
       const gltf=await new GLTFLoader().loadAsync(base+'LeePerrySmith.glb');
       gltf.scene.traverse(o=>{
         if(o.isMesh&&!headScanGeo){
           const g=o.geometry.clone();
           const s=.060;
           g.scale(s,s,s);
           g.translate(.0053,-.0858,.0076);
           g.computeVertexNormals();
           headScanGeo=g;
         }
       });
     }catch(e){console.warn('3D head scan unavailable, using procedural mannequin',e)}
     return m;
   });
   return loading;
 }

 // Procedural studio PMREM environment for physically based specular & skin sheen (IBL).
 function studioEnv(T,r,outdoor){
   let entry=envCache.get(r);
   if(!entry){entry={};envCache.set(r,entry)}
   const key=outdoor?'out':'in';
   if(entry[key])return entry[key];
   const pmrem=new T.PMREMGenerator(r);
   const env=new T.Scene();
   env.background=new T.Color(outdoor?0x7e99b8:0x101624);
   const box=(w,h,d,x,y,z,hex,em)=>{
     const m=new T.Mesh(new T.BoxGeometry(w,h,d),new T.MeshBasicMaterial({color:em??hex}));
     m.position.set(x,y,z);env.add(m);
   };
   if(outdoor){
     box(12,.2,12,0,5,0,0xe6f0ff);
     box(12,.2,12,0,-3,0,0x49443e);
     box(4,3,.2,2,2.5,5,0xfff3de);
   }else{
     // Subtle overhead studio skylight + neutral cyclorama & matte dark sides.
     box(4.5,.15,4.5,0,4.2,0,0x485870);
     box(6,3.5,.2,0,1.4,-4.2,0x2a3344);
     box(.2,3.5,6,-4.2,1.4,0,0x1c2432);
     box(.2,3.5,6,4.2,1.4,0,0x1c2432);
     box(8,.2,8,0,-2.6,0,0x181f2c);
   }
   const rt=pmrem.fromScene(env,.04);
   pmrem.dispose();disposeTree(env);
   entry[key]=rt.texture;
   return rt.texture;
 }

 // Real-time 1st-order SH LightProbe summarizing active studio fixtures for subtle GI.
 function updateLightProbe(T,probe,spots){
   const sh=probe.sh;
   sh.zero();
   if(!spots.length){probe.intensity=0;return}
   const dir=new T.Vector3(),c0=[0,0,0],cx=[0,0,0],cy=[0,0,0],cz=[0,0,0];
   for(const s of spots){
     if(!s.intensity)continue;
     const dist=Math.max(.8,s.position.length());
     const w=Math.min(1.6,s.intensity/(dist*dist*10));
     dir.copy(s.position).normalize();
     const r=s.color.r*w,g=s.color.g*w,b=s.color.b*w;
     c0[0]+=r;c0[1]+=g;c0[2]+=b;
     cx[0]+=r*dir.x;cx[1]+=g*dir.x;cx[2]+=b*dir.x;
     cy[0]+=r*dir.y;cy[1]+=g*dir.y;cy[2]+=b*dir.y;
     cz[0]+=r*dir.z;cz[1]+=g*dir.z;cz[2]+=b*dir.z;
   }
   const k0=.886227,k1=.511664;
   sh.coefficients[0].set(c0[0]*k0,c0[1]*k0,c0[2]*k0);
   sh.coefficients[1].set(cy[0]*k1,cy[1]*k1,cy[2]*k1);
   sh.coefficients[2].set(cz[0]*k1,cz[1]*k1,cz[2]*k1);
   sh.coefficients[3].set(cx[0]*k1,cx[1]*k1,cx[2]*k1);
   probe.intensity=.11;
 }

 // Procedural seamless micro-skin pore normal map (zero external asset cost)
 // so RectAreaLight & PMREM highlights break up like real skin instead of smooth plaster.
 function skinMicroNormal(T){
   if(skinNormTex)return skinNormTex;
   const n=128,h=new Float32Array(n*n);
   const hash=(x,y)=>{
     const s=Math.sin(((x%n+n)%n)*127.1+((y%n+n)%n)*311.7)*43758.5453;
     return s-Math.floor(s);
   };
   const vnoise=(x,y,freq)=>{
     const fx=x*freq/n,fy=y*freq/n,ix=Math.floor(fx),iy=Math.floor(fy);
     const ux=fx-ix,uy=fy-iy,sx=ux*ux*(3-2*ux),sy=uy*uy*(3-2*uy);
     const a=hash(ix,iy),b=hash(ix+1,iy),c=hash(ix,iy+1),d=hash(ix+1,iy+1);
     return a+(b-a)*sx+(c-a)*sy+(a-b-c+d)*sx*sy;
   };
   for(let y=0;y<n;y++)for(let x=0;x<n;x++){
     h[y*n+x]=.55*vnoise(x,y,32)+.30*vnoise(x,y,64)+.15*hash(x,y);
   }
   const data=new Uint8Array(n*n*4);
   for(let y=0;y<n;y++)for(let x=0;x<n;x++){
     const xm=(x-1+n)%n,xp=(x+1)%n,ym=(y-1+n)%n,yp=(y+1)%n;
     const dx=(h[y*n+xp]-h[y*n+xm])*1.35,dy=(h[yp*n+x]-h[ym*n+x])*1.35;
     const len=Math.hypot(dx,dy,1);
     data.set([
       Math.round(((-dx/len)*.5+.5)*255),
       Math.round(((-dy/len)*.5+.5)*255),
       Math.round(((1/len)*.5+.5)*255),
       255
     ],(y*n+x)*4);
   }
   const tex=new T.DataTexture(data,n,n,T.RGBAFormat);
   tex.wrapS=tex.wrapT=T.RepeatWrapping;
   tex.repeat.set(14,14);
   tex.magFilter=tex.minFilter=T.LinearFilter;
   tex.needsUpdate=true;
   skinNormTex=tex;
   return tex;
 }

 // Procedural seamless studio floor & cyclorama roughness textures (display-only,
 // keeps albedo identical while giving RectAreaLight & PMREM realistic matte variation).
 function studioRoughTex(T,kind){
   if(roomRoughTex[kind])return roomRoughTex[kind];
   const n=128,data=new Uint8Array(n*n*4);
   const hash=(x,y)=>{
     const s=Math.sin(((x%n+n)%n)*91.7+((y%n+n)%n)*269.5)*43758.5453;
     return s-Math.floor(s);
   };
   const vnoise=(x,y,freq)=>{
     const fx=x*freq/n,fy=y*freq/n,ix=Math.floor(fx),iy=Math.floor(fy);
     const ux=fx-ix,uy=fy-iy,sx=ux*ux*(3-2*ux),sy=uy*uy*(3-2*uy);
     const a=hash(ix,iy),b=hash(ix+1,iy),c=hash(ix,iy+1),d=hash(ix+1,iy+1);
     return a+(b-a)*sx+(c-a)*sy+(a-b-c+d)*sx*sy;
   };
   const lo=kind==='floor'?.70:.84,hi=kind==='floor'?.84:.93;
   for(let y=0;y<n;y++)for(let x=0;x<n;x++){
     const v=kind==='floor'
       ?(.50*vnoise(x,y,8)+.32*vnoise(x,y,24)+.18*hash(x,y))
       :(.60*vnoise(x,y,16)+.25*vnoise(x,y,48)+.15*hash(x,y));
     const g=Math.round((lo+(hi-lo)*clamp(v,0,1))*255);
     data.set([g,g,g,255],(y*n+x)*4);
   }
   const tex=new T.DataTexture(data,n,n,T.RGBAFormat);
   tex.wrapS=tex.wrapT=T.RepeatWrapping;
   tex.repeat.set(kind==='floor'?6:5,kind==='floor'?6:3);
   tex.magFilter=tex.minFilter=T.LinearFilter;
   tex.needsUpdate=true;
   roomRoughTex[kind]=tex;
   return tex;
 }

 // Soft radial Gaussian glow sprite texture for studio fixture optical bloom (display-only).
 function fixtureGlowTex(T){
   if(glowSpriteTex)return glowSpriteTex;
   const n=64,data=new Uint8Array(n*n*4);
   for(let y=0;y<n;y++)for(let x=0;x<n;x++){
     const dx=(x+.5)*2/n-1,dy=(y+.5)*2/n-1,r2=dx*dx+dy*dy;
     const a=r2>=1?0:Math.exp(-4.6*r2)*Math.pow(1-r2,1.6);
     const v=Math.round(clamp(a,0,1)*255);
     data.set([255,255,255,v],(y*n+x)*4);
   }
   const tex=new T.DataTexture(data,n,n,T.RGBAFormat);
   tex.magFilter=tex.minFilter=T.LinearFilter;
   tex.needsUpdate=true;
   glowSpriteTex=tex;
   return tex;
 }

 // Physically-driven dermal Subsurface Scattering (SSS) terminator warmth.
 // Modulates real shadowed directDiffuse near the shadow terminator & grazing edges
 // while preserving overall luminance; strictly zero when lights are off.
 function applySkinSSS(T,mat,strength=.26){
   const u=mat.userData.sss={value:strength};
   const previous=mat.onBeforeCompile,key=mat.customProgramCacheKey();
   mat.customProgramCacheKey=()=>key+'-sss';
   mat.onBeforeCompile=function(shader,renderer){
     previous.call(this,shader,renderer);
     shader.uniforms.sssStrength=u;
     shader.fragmentShader='uniform float sssStrength;\n'+shader.fragmentShader.replace(
       '#include <lights_fragment_end>',`#include <lights_fragment_end>
       {
         float diffLum = dot(reflectedLight.directDiffuse, vec3(.2126, .7152, .0722));
         float termBand = smoothstep(.012, .20, diffLum) * (1. - smoothstep(.18, .62, diffLum));
         float nv = clamp(dot(normalize(geometryNormal), normalize(geometryViewDir)), 0., 1.);
         float edgeScatter = .55 + .45 * pow(1. - nv, 2.2);
         vec3 warmShift = vec3(1.18, .96, .84);
         float w = clamp(sssStrength * termBand * edgeScatter, 0., .38);
         reflectedLight.directDiffuse = mix(reflectedLight.directDiffuse, reflectedLight.directDiffuse * warmShift, w);
       }`);
   };
   mat.needsUpdate=true;
 }

 // Physical grazing-angle Fresnel rim on skin and fabric. Multiplies
 // real shadowed directDiffuse so unlit backs never glow artificially.
 function applyFresnel(T,mat,strength,power){
   const u=mat.userData.fresnel={value:new T.Vector2(strength,power)};
   const previous=mat.onBeforeCompile,key=mat.customProgramCacheKey();
   mat.customProgramCacheKey=()=>key+'-fresnel';
   mat.onBeforeCompile=function(shader,renderer){
     previous.call(this,shader,renderer);
     shader.uniforms.fresnelParams=u;
     shader.fragmentShader='uniform vec2 fresnelParams;\n'+shader.fragmentShader.replace(
       '#include <lights_fragment_end>',`#include <lights_fragment_end>
       {
         float nv = clamp(dot(normalize(geometryNormal), normalize(geometryViewDir)), 0., 1.);
         float rim = pow(1. - nv, fresnelParams.y) * fresnelParams.x;
         reflectedLight.directSpecular += reflectedLight.directDiffuse * rim;
       }`);
   };
   mat.needsUpdate=true;
 }

 // 构建带真实额头/眉弓/眼窝/鼻梁/颧骨/嘴唇/下巴起伏的 3D 雕塑人像，以呈现真实伦勃朗影与鼻侧影。
 function buildMannequin(T){
   const g=new T.Group();
   const skinMat=new T.MeshPhysicalMaterial({color:0xe8d2c3,roughness:.47,metalness:.01,clearcoat:.14,clearcoatRoughness:.54,sheen:.24,sheenRoughness:.70,sheenColor:new T.Color(0xffe0cf),normalMap:skinMicroNormal(T),normalScale:new T.Vector2(.085,.085)});
   const bodyMat=new T.MeshPhysicalMaterial({color:0xcbd2de,roughness:.72,metalness:.02,sheen:.36,sheenRoughness:.66,sheenColor:new T.Color(0xe6eeff)});
   const hairMat=new T.MeshPhysicalMaterial({color:0x2b2d36,roughness:.44,metalness:.06,sheen:.55,sheenRoughness:.45,sheenColor:new T.Color(0x9aa8c4)});
   applySkinSSS(T,skinMat,.26);
   applyFresnel(T,skinMat,.18,3.4);
   applyFresnel(T,bodyMat,.24,2.8);
   applyFresnel(T,hairMat,.35,2.6);
   const standMat=new T.MeshStandardMaterial({color:0x465266,roughness:.55,metalness:.40});
   const eyeMat=new T.MeshPhysicalMaterial({color:0x141822,roughness:.04,metalness:.05,clearcoat:1,clearcoatRoughness:.04});

   if(headScanGeo){
     // 高精度 3D 真人激光扫描头雕（17,684 面，已按鼻尖 (0, 1.54, 0.163) 毫米级对齐）
     const scanHead=new T.Mesh(headScanGeo,skinMat);
     scanHead.position.set(0,1.56,0);
     scanHead.castShadow=true;scanHead.receiveShadow=true;
     scanHead.userData.isHead=true;
     g.add(scanHead);
   }else{
     // 1. 高细分头部网格并按解剖特征位移塑造五官（离线无 glb 时的回退素模）
     const headGeo=new T.SphereGeometry(.125,52,40);
     const pos=headGeo.attributes.position;
     for(let i=0;i<pos.count;i++){
       let x=pos.getX(i),y=pos.getY(i),z=pos.getZ(i);
       y*=1.22;
       if(y<0){const k=1+y*1.45;x*=clamp(k,.62,1.02);z*=clamp(.92+y*.5,.72,1.05)}
       if(z>0){
         const nx=x/.125,ny=y/.152,sq=v=>v*v;
         z+=.012*Math.exp(-sq((ny-.24)/.14))*Math.exp(-sq(nx/.68));
         z-=.016*(Math.exp(-sq((nx-.32)/.18))+Math.exp(-sq((nx+.32)/.18)))*Math.exp(-sq((ny-.10)/.13));
         const noseRidge=Math.exp(-sq(nx/.13))*Math.exp(-sq((ny+.02)/.22));
         const noseTip=Math.exp(-sq(nx/.11))*Math.exp(-sq((ny+.13)/.10));
         z+=.026*noseRidge+.020*noseTip;
         z+=.011*(Math.exp(-sq((nx-.44)/.22))+Math.exp(-sq((nx+.44)/.22)))*Math.exp(-sq((ny+.12)/.18));
         z+=.011*Math.exp(-sq(nx/.22))*Math.exp(-sq((ny+.34)/.08));
         z-=.008*Math.exp(-sq(nx/.20))*Math.exp(-sq((ny+.46)/.07));
         z+=.010*Math.exp(-sq(nx/.22))*Math.exp(-sq((ny+.62)/.13));
       }
       pos.setXYZ(i,x,y,z);
     }
     headGeo.computeVertexNormals();
     const head=new T.Mesh(headGeo,skinMat);
     head.position.set(0,1.56,0);
     head.castShadow=true;head.receiveShadow=true;head.userData.isHead=true;
     g.add(head);

     const hairGeo=new T.SphereGeometry(.131,32,22,0,Math.PI*2,0,Math.PI*.56);
     const hp=hairGeo.attributes.position;
     for(let i=0;i<hp.count;i++){
       let x=hp.getX(i),y=hp.getY(i)*1.16,z=hp.getZ(i);
       if(z>0){y=Math.max(y,.082);z*=.92}
       hp.setXYZ(i,x,y,z);
     }
     hairGeo.computeVertexNormals();
     const hairCap=new T.Mesh(hairGeo,hairMat);
     hairCap.position.set(0,1.565,-.012);hairCap.rotation.x=-.26;
     hairCap.castShadow=true;hairCap.receiveShadow=true;hairCap.userData.isHead=true;
     g.add(hairCap);

     for(const sx of [-.038,.038]){
       const eye=new T.Mesh(new T.SphereGeometry(.0135,16,12),eyeMat);
       eye.position.set(sx,1.575,.103);eye.userData.isHead=true;
       g.add(eye);
     }
     for(const sx of [-.12,.12]){
       const ear=new T.Mesh(new T.SphereGeometry(.024,14,12),skinMat);
       ear.scale.set(.45,1.25,.8);ear.position.set(sx,1.54,-.005);
       ear.castShadow=true;ear.receiveShadow=true;ear.userData.isHead=true;g.add(ear);
     }
     const neck=new T.Mesh(new T.CylinderGeometry(.048,.058,.15,24),skinMat);
     neck.position.set(0,1.38,0);neck.castShadow=true;neck.receiveShadow=true;g.add(neck);
   }
   // 圆润双肩 + 躯干（从下到上排列确保 LatheGeometry 法线朝外正常受光）
   const torsoPts=[[0,.68],[.17,.68],[.15,.82],[.18,.98],[.22,1.16],[.19,1.27],[.06,1.32],[0,1.33]].map(([r,y])=>new T.Vector2(r,y));
   const torsoGeo=new T.LatheGeometry(torsoPts,36);
   torsoGeo.scale(1.06,1,.62);
   torsoGeo.computeVertexNormals();
   bodyMat.userData.fabric=true;
   const torso=new T.Mesh(torsoGeo,bodyMat);
   torso.castShadow=true;torso.receiveShadow=true;g.add(torso);
   // 双臂自然下垂
   for(const sx of [-.21,.21]){
     const arm=new T.Mesh(new T.CapsuleGeometry(.042,.46,10,16),bodyMat);
     arm.position.set(sx,.99,0);arm.rotation.z=sx>0?-.10:.10;
     arm.castShadow=true;arm.receiveShadow=true;g.add(arm);
   }
   // 双腿站姿（在地面投射真实交叉阴影）
   for(const sx of [-.09,.09]){
     const leg=new T.Mesh(new T.CapsuleGeometry(.052,.60,10,16),bodyMat);
     leg.position.set(sx,.36,0);leg.rotation.z=sx>0?-.05:.05;
     leg.castShadow=true;leg.receiveShadow=true;g.add(leg);
   }
   // 影棚脚下定位盘
   const pad=new T.Mesh(new T.CylinderGeometry(.30,.32,.015,36),standMat);
   pad.position.set(0,.008,0);pad.receiveShadow=true;g.add(pad);
   return g;
 }

 // 构建专业 3D 影棚空间：地板 + 弯曲无影背景幕布 Cyclorama + 顶棚金属桁架 + 前方相机
 function buildStudioRoom(T,detailed=false){
   const g=new T.Group();
   // 1. 专业影棚浅灰白地板（如实反射蓝/紫/品红 RGB 氛围光与清晰地面人影！）
   const floorMat=new T.MeshStandardMaterial({color:0x7c8696,roughness:detailed?1:.76,metalness:.04,roughnessMap:detailed?studioRoughTex(T,'floor'):null});
   const floor=new T.Mesh(new T.PlaneGeometry(10,10),floorMat);
   floor.rotation.x=-Math.PI/2;floor.receiveShadow=true;g.add(floor);

   // 2. 地面细格网 + 同心距离环（1.0m / 1.6m / 2.2m）
   const grid=new T.GridHelper(6.4,16,0x5a6b85,0x49566b);
   grid.position.y=.003;grid.material.transparent=true;grid.material.opacity=.45;g.add(grid);
   for(const r of [1.0,1.6,2.2]){
     const ring=new T.Mesh(new T.RingGeometry(r-.012,r+.012,64),new T.MeshBasicMaterial({color:0x6880a6,side:T.DoubleSide,transparent:true,opacity:.45}));
     ring.rotation.x=-Math.PI/2;ring.position.y=.004;g.add(ring);
   }

   // 3. 弯曲无缝无影背景墙 Cyclorama（真 3D 曲面，接收背景洗墙 RGB 光斑与投影！）
   const cycW=5.6,cycSegs=24;
   const profile=[];
   // 底部平铺 -> 圆弧过渡 -> 垂直高墙
   profile.push([0,-1.4],[0,-1.85]);
   for(let i=1;i<=10;i++){
     const a=i/10*(Math.PI/2);
     profile.push([.55-.55*Math.cos(a),-1.85-.55*Math.sin(a)]);
   }
   profile.push([2.9,-2.40]);
   const cycGeo=new T.BufferGeometry();
   const verts=[],idx=[];
   for(let j=0;j<profile.length;j++){
     const [py,pz]=profile[j];
     for(let i=0;i<=cycSegs;i++){
       const u=i/cycSegs-.5;
       // 轻微环抱弧度，增强侧后方洗墙受光面积
       const x=u*cycW,z=pz+u*u*.95;
       verts.push(x,py+.005,z);
     }
   }
   const row=cycSegs+1;
   for(let j=0;j<profile.length-1;j++)for(let i=0;i<cycSegs;i++){
     const a=j*row+i,b=a+1,c=a+row,d=c+1;
     idx.push(a,b,d,a,d,c);
   }
   cycGeo.setAttribute('position',new T.Float32BufferAttribute(verts,3));
   cycGeo.setIndex(idx);cycGeo.computeVertexNormals();
   cycGeo.setAttribute('color',new T.BufferAttribute(new Float32Array(verts.length).fill(1),3));
   const cycMat=new T.MeshStandardMaterial({vertexColors:true,color:0xa8b2c2,roughness:detailed?1:.88,metalness:.01,roughnessMap:detailed?studioRoughTex(T,'wall'):null,side:T.DoubleSide});
   const cyc=new T.Mesh(cycGeo,cycMat);
   cyc.receiveShadow=true;g.add(cyc);
   g.userData.floor=floorMat;g.userData.wall=cycMat;g.userData.backdrop=cyc;

   // 4. 影棚顶棚金属桁架横杆
   const trussMat=new T.MeshStandardMaterial({color:0x4b5c78,roughness:.42,metalness:.72});
   for(const z of [-2.15,0.2]){
     const bar=new T.Mesh(new T.CylinderGeometry(.024,.024,5.4,12),trussMat);
     bar.rotation.z=Math.PI/2;bar.position.set(0,2.92,z);g.add(bar);
   }
   for(const x of [-2.5,2.5]){
     const sideBar=new T.Mesh(new T.CylinderGeometry(.022,.022,2.8,10),trussMat);
     sideBar.rotation.x=Math.PI/2;sideBar.position.set(x,2.92,-1.0);g.add(sideBar);
   }

   // 5. 前方 3D 专业相机与三脚架（位于 0° 正前方 z=2.35m）
   const camG=new T.Group();
   const metalMat=new T.MeshStandardMaterial({color:0x2b3648,roughness:.38,metalness:.75});
   const camBody=new T.Mesh(new T.BoxGeometry(.18,.13,.11),metalMat);
   camBody.position.set(0,1.42,2.35);camBody.castShadow=true;camG.add(camBody);
   const lens=new T.Mesh(new T.CylinderGeometry(.045,.048,.13,20),metalMat);
   lens.rotation.x=Math.PI/2;lens.position.set(0,1.42,2.24);camG.add(lens);
   const glass=new T.Mesh(new T.CircleGeometry(.038,20),new T.MeshBasicMaterial({color:0x66c2ff}));
   glass.position.set(0,1.42,2.174);glass.rotation.y=Math.PI;camG.add(glass);
   // 相机三脚架
   for(const a of [0,120,240]){
     const r=a*Math.PI/180,leg=new T.Mesh(new T.CylinderGeometry(.012,.010,1.48,8),metalMat);
     leg.position.set(.18*Math.sin(r),.70,2.35+.18*Math.cos(r));
     leg.rotation.z=.22*Math.sin(r);leg.rotation.x=-.22*Math.cos(r);
     camG.add(leg);
   }
   // 镜头取景虚线锥
   const fovGeo=new T.BufferGeometry().setFromPoints([
     new T.Vector3(0,1.42,2.18),new T.Vector3(-.75,1.85,.1),
     new T.Vector3(0,1.42,2.18),new T.Vector3(.75,1.85,.1),
     new T.Vector3(0,1.42,2.18),new T.Vector3(-.75,.35,.1),
     new T.Vector3(0,1.42,2.18),new T.Vector3(.75,.35,.1)
   ]);
   camG.add(new T.LineSegments(fovGeo,new T.LineBasicMaterial({color:0x65b8ff,transparent:true,opacity:.22})));
   g.add(camG);
   g.userData.guides=g.children.filter(o=>o!==floor&&o!==cyc);
   return g;
 }

 // 构建 8 种实体 3D 控光/柔光附件 + 三脚架灯架 + 真实 SpotLight + 体积光束
 // The editor and verification camera use the very same emitters. The
 // display-only mount, cone, handles and labels never enter the photo pass.
 // One linear, soft-edged projection per aspect. Shadow camera up follows
 // the physical modifier, so the long axis rolls even at steep pitches.
 const profiles=new Map();
 function beamProfile(T,mode){
   if(profiles.has(mode))return profiles.get(mode);
   const n=64,data=new Uint8Array(n*n*4);
   for(let y=0;y<n;y++)for(let x=0;x<n;x++){
     let v;
     if(mode==='fresnel'){
       // Concentric Fresnel lens optics: crisp luminous core with smooth feathered falloff.
       const dx=(x+.5)*2/n-1,dy=(y+.5)*2/n-1,r=Math.min(1,Math.hypot(dx,dy));
       const core=Math.exp(-3.4*r*r),halo=Math.max(0,1-r*r);
       v=Math.round(255*clamp(.68*core+.32*halo,0,1));
     }else{
       const t=clamp((Math.abs(((mode==='wide'?y:x)+.5)*2/n-1)-.12)/.63,0,1);
       v=Math.round(255*(1-.85*t*t*(3-2*t)));
     }
     data.set([v,v,v,255],(y*n+x)*4);
   }
   const map=new T.DataTexture(data,n,n,T.RGBAFormat);
   map.magFilter=map.minFilter=T.LinearFilter;map.needsUpdate=true;
   profiles.set(mode,map);
   return map;
 }
 function emitter(T,L,i,withArea=false){
   const kind=lightTarget(L),side=L.angle<0?-1:1;
   const dist=lightDistance(L,i);
   const a=L.angle*Math.PI/180,e=L.height*Math.PI/180,horiz=dist*Math.cos(e);
   const wx=horiz*Math.sin(a),wz=horiz*Math.cos(a);
   const wy=clamp(1.18+dist*Math.sin(e),.30,2.85);
   const modName=L.modifier||defaultModifier(L,i),ms=modifierSpec(modName);
   const col=new T.Color(L.hex);
   const tgtVec=kind==='背景'?new T.Vector3(wx*.62,1.12,-2.4):
     kind==='轮廓'?new T.Vector3(.19*side,1.24,-.015):
     kind==='背光'?new T.Vector3(0,1.55,-.055):new T.Vector3(0,1.38,0);
   tgtVec.y=lightAim(L);
   const origin=new T.Vector3(wx,wy,wz),up=new T.Vector3(0,1,0);
   const yaw=headAngle(L,'headYaw'),pitch=headAngle(L,'headPitch'),roll=headAngle(L,'headRoll');
   const rad=Math.PI/180;
   // Local +Z points out of the face. Rotate about world up, then the
   // head's own horizontal axis, then the resulting optical axis.
   const orientation=new T.Quaternion().setFromRotationMatrix(new T.Matrix4().lookAt(tgtVec,origin,up));
   orientation.premultiply(new T.Quaternion().setFromAxisAngle(up,-yaw*rad))
     .multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1,0,0),-pitch*rad))
     .multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),roll*rad));
   if(yaw||pitch)tgtVec.set(0,0,Math.max(.01,origin.distanceTo(tgtVec))).applyQuaternion(orientation).add(origin);
   const fresnelLens=ms.shape==='fresnel';
   const areaDims=ms.shape==='octa'?[.85,.85]:ms.shape==='para'?[.75,.75]:ms.shape==='strip'?[.30,1.10]:
     ms.shape==='tube'?[.10,.95]:ms.shape==='wash'?[.95,.24]:ms.shape==='bounce'?[.85,.85]:null;
   const useArea=withArea&&ltcReady&&!!areaDims;
   const totalPower=(kind==='背景'?10:kind==='轮廓'?19:16)*(fresnelLens?1.22:1)*2**clamp(L.ev||0,-5,2);
   const power=useArea?totalPower*.92:totalPower;
   const spotAngle=clamp(ms.spread*Math.PI/180*(fresnelLens?1.52:1.38),.22,kind==='背景'?1.05:1.22);
   const penumbra=fresnelLens?.42:ms.soft==='硬光'?.20:ms.soft==='柔光'?.88:.58;
   const spot=new T.SpotLight(col,power,11.5,spotAngle,penumbra,1.15);
   spot.position.set(wx,wy,wz);spot.target.position.copy(tgtVec);
   spot.userData.kind=kind;
   let area=null;
   if(useArea){
     const [aw,ah]=areaDims;
     const areaIntensity=totalPower*.16/(Math.max(.12,aw*ah)*3.2);
     area=new T.RectAreaLight(col,areaIntensity,aw,ah);
     area.position.set(wx,wy,wz);
     area.lookAt(tgtVec);
   }
   const wide=ms.shape==='wash',tall=ms.shape==='tube'||ms.shape==='strip';
   if(wide||tall||fresnelLens){
     spot.map=beamProfile(T,fresnelLens?'fresnel':wide?'wide':'tall');
     spot.shadow.camera.up.copy(up).applyQuaternion(orientation);
   }
   if(i<4){
     spot.castShadow=true;
     spot.shadow.mapSize.set(1024,1024);
     spot.shadow.bias=-.0005;spot.shadow.normalBias=.02;
     spot.shadow.radius=ms.soft==='柔光'?5.5:ms.soft==='中柔光'?3.5:ms.soft==='中硬光'?2.2:1.2;
   }
   return {spot,area,wx,wy,wz,modName,ms,col,tgtVec,orientation,tall,wide};
 }
 // Integrate direct irradiance over the finite floor in linear light.
 // Distribute the returned energy across the illuminated area. Each
 // patch belongs to the same emitter in both editor and review.
 function shadowBudget(count,i){
   // Keep the key shadow field stable when testing extra lights. Reserve
   // texture units for projected modifiers in large rigs.
   if(count>6)return i<2?1:0;
   return i===0?4:i===1?1:0;
 }
 function floorReturn(T,beam,model,floor,shadowSlots){
   const {spot,orientation,wide,tall}=beam;
   const origin=spot.position,axis=spot.target.position.clone().sub(origin).normalize();
   const edge=Math.cos(spot.angle),core=Math.cos(spot.angle*(1-spot.penumbra));
   if(axis.y>=Math.sin(spot.angle)||!spot.intensity||!spot.color.getHex())return null;
   const narrow=new T.Vector3(wide?0:1,wide?1:0,0).applyQuaternion(orientation);
   const smooth=t=>t*t*(3-2*t);
   let blockers=model.userData._blockers;
   if(!blockers){
     blockers=[];
     model.updateMatrixWorld(true);
     model.traverse(o=>{
       if(!o.castShadow||!o.isMesh)return;
       if(o.userData.tiles)blockers.push(...o.userData.tiles);
       else blockers.push(new T.Box3().setFromObject(o));
     });
     model.userData._blockers=blockers;
   }
   const ray=new T.Ray(origin),hit=new T.Vector3();
   const samples=[];
   let flux=0,mx=0,mz=0;
   const step=.20;
   for(let iz=0;iz<34;iz++)for(let ix=0;ix<50;ix++){
     const x=(ix+.5)*step-5,z=(iz+.5)*step-1.8;
     if(z<floor.userData.limit)continue;
     const v=ray.direction.set(x,0,z).sub(origin),d=v.length();
     v.divideScalar(d);
     const cos=axis.dot(v);
     if(cos<=edge||blockers.some(b=>ray.intersectBox(b,hit)&&hit.distanceTo(origin)<d))continue;
     let profile=smooth(clamp((cos-edge)/(core-edge)));
     if(wide||tall){
       const uv=Math.abs(narrow.dot(v))/(cos*Math.tan(spot.angle));
       profile*=1-.85*smooth(clamp((uv-.12)/.63));
     }
     const incident=spot.intensity*profile*(origin.y/d)*clamp(1-(d/spot.distance)**4)**2/d**spot.decay;
     const energy=incident*step*step;
     if(energy>0)samples.push({x,z,energy});
     flux+=energy;mx+=x*energy;mz+=z*energy;
   }
   if(flux<.01)return null;
   // Bilinear splat about the flux centroid. Preserve both total energy
   // and its first moment as the footprint moves across cell boundaries.
   const cx=mx/flux,cz=mz/flux;
   const patches=Array.from({length:4},()=>({flux:0,x:0,z:0}));
   for(const {x,z,energy} of samples){
     const u=clamp(.5+(x-cx)/1.2),v=clamp(.5+(z-cz)/1.2);
     for(let k=0;k<4;k++){
       const w=energy*(k&1?u:1-u)*(k&2?v:1-v),p=patches[k];
       p.flux+=w;p.x+=x*w;p.z+=z*w;
     }
   }
   const color=spot.color.clone().multiply(floor.color).multiplyScalar(1-floor.metalness);
   const group=new T.Group();
   group.userData.basePower=spot.intensity;
   group.userData.baseFlux=flux;
   patches.sort((a,b)=>b.flux-a.flux);
   for(const [i,p] of patches.entries()){
     if(!p.flux)continue;
     const bounce=new T.SpotLight(color,p.flux/Math.PI,10,1.55,1,2);
     bounce.userData.baseIntensity=bounce.intensity;
     bounce.position.set(p.x/p.flux,.025,p.z/p.flux);
     bounce.target.position.copy(bounce.position);bounce.target.position.y=1;
     // Bound the number of shadow maps independently of the footprint.
     if(i<shadowSlots){
       bounce.castShadow=true;bounce.shadow.mapSize.set(512,512);
       bounce.shadow.camera.near=.04;bounce.shadow.camera.up.set(0,0,1);
       bounce.shadow.bias=-.0005;bounce.shadow.normalBias=.012;
       bounce.shadow.autoUpdate=false;bounce.shadow.needsUpdate=true;
     }
     group.add(bounce,bounce.target);
   }
   // Approximate the second diffuse return of a measured rear wall.
   // A vertical Lambertian patch faces into the room. Its irradiance
   // falls with distance to the floor pool and both incidence cosines.
   const wall=floor.userData.wallReturn;
   if(wall&&Math.abs(cx)<2.8){
     const z=floor.userData.limit-.6+.95*(cx/5.6)**2,d=cz-z,h=1.1,r2=d*d+h*h;
     const received=flux/Math.PI*d*h/(r2*r2);
     const area=Math.min(4,Math.PI*r2*.5);
     const spill=new T.SpotLight(color.clone().multiplyScalar(wall),received*area/Math.PI,10,1.55,1,2);
     spill.userData.baseIntensity=spill.intensity;
     spill.userData.isWallSpill=true;
     spill.position.set(cx,h,z+.02);
     spill.target.position.set(cx,h,z+1);
     group.add(spill,spill.target);
   }
   return group;
 }
 // Share the same surface and exposure assumptions across all compared
 // lighting plans. Do not brighten the preview hemisphere with the key.
 // Some coloured floor highlights retain part of their chroma even at
 // the sensor ceiling. Use the same shoulder for every visible receiver.
 function highlightResponse(mat,amount){
   if(mat.userData.shoulder){mat.userData.shoulder.value=amount;return}
   if(!amount)return;
   const uniform=mat.userData.shoulder={value:amount};
   const previous=mat.onBeforeCompile,key=mat.customProgramCacheKey();
   mat.customProgramCacheKey=()=>key+'-shoulder';
   mat.onBeforeCompile=function(shader,renderer){
     previous.call(this,shader,renderer);
     shader.uniforms.highlightChroma=uniform;
     shader.fragmentShader='uniform float highlightChroma;\n'+shader.fragmentShader.replace(
       '#include <tonemapping_fragment>',`
       vec3 incident = gl_FragColor.rgb;
       #include <tonemapping_fragment>
       float peakIn = max(incident.r,max(incident.g,incident.b));
       float peakOut = max(gl_FragColor.r,max(gl_FragColor.g,gl_FragColor.b));
       float weight = highlightChroma * smoothstep(1.,3.,peakIn*toneMappingExposure);
       gl_FragColor.rgb = mix(gl_FragColor.rgb, incident*(peakOut/max(peakIn,1e-6)), weight);`);
   };
   mat.needsUpdate=true;
 }
 function setMaterials(room,model,hemi,r,profile,backdrop){
   const set=(mat,albedo)=>{
     highlightResponse(mat,profile?.chroma||0);
     mat.userData.base??=mat.color.clone();
     if(albedo!=null)mat.color.setScalar(albedo);else mat.color.copy(mat.userData.base);
   };
   room.userData.backdrop.position.z=profile?.wallShift||0;
   room.userData.floor.userData.limit=-1.8+room.userData.backdrop.position.z;
   room.userData.floor.userData.wallReturn=profile?.wall||0;
   set(room.userData.floor,profile?.floor);
   set(room.userData.wall,profile?.wall);
   // Two coarse wall reflectances, never a copy of the source texture.
   // The floor and subject get no emissive term from an inferred pigment.
   const attr=room.userData.backdrop.geometry.attributes;
   const sides=wallColors(backdrop,profile);
   const white=room.userData.wall.color.toArray();
   if(sides.some(Boolean))room.userData.wall.color.setScalar(1);
   else white.fill(1);
   for(let i=0;i<attr.position.count;i++){
     const mix=clamp(.5+attr.position.getX(i)*2);
     const a=sides?.[0]||white,b=sides?.[1]||white;
     const wall=clamp(attr.position.getY(i)/.55);
     const channel=k=>1-wall+wall*((1-mix)*a[k]+mix*b[k]);
     attr.color.setXYZ(i,channel(0),channel(1),channel(2));
   }
   attr.color.needsUpdate=true;
   model.traverse(o=>{if(o.material?.userData.fabric)set(o.material,profile?.cloth)});
   const gain=profile?2**profile.exposure:1;
   r.toneMappingExposure=.96*gain;
   hemi.intensity=hemi.userData.base/gain;
 }
 function configure(r){
   r.shadowMap.enabled=true;r.shadowMap.type=THREE.PCFSoftShadowMap;
   r.toneMapping=THREE.NeutralToneMapping||THREE.ACESFilmicToneMapping;
   r.toneMappingExposure=.96;
 }
 function disposeTree(obj){
   obj.traverse(o=>{
     o.shadow?.dispose();
     o.geometry?.dispose();
     for(const m of [].concat(o.material||[]))m.dispose();
   });
 }
 function environment(T,s,room,hemi,outdoor){
   s.background=new T.Color(outdoor?0x6d89a8:0x0b101b);
   s.fog=new T.FogExp2(outdoor?0x7c97b5:0x0b101b,outdoor?.045:.065);
   hemi.color.setHex(outdoor?0xd8e8ff:0x8aa4cc);
   hemi.groundColor.setHex(outdoor?0x4a453f:0x1a2232);
   hemi.intensity=hemi.userData.base=outdoor?.82:.34;
   room.children.forEach((ch,i)=>{ch.visible=!outdoor||i<6||i>10});
 }
 // A single soft shadow response on the reconstructed subject, shared
 // by the live camera and every candidate. No screen positions or source
 // texture in the shader. Keep black black and bright gel colours intact.
 function fabricFinish(T,mesh,finish){
   if(!finish)return;
   const {albedo,response}=finish;
   const mat=mesh.material;
   if(albedo){
     const weights=new Float32Array(3*albedo.length);
     for(let i=0;i<albedo.length;i++)weights.fill(albedo[i],3*i,3*i+3);
     mesh.geometry.setAttribute('color',new T.BufferAttribute(weights,3));
     mat.vertexColors=true;
   }
   if(!response)return;
   mesh.geometry.setAttribute('fabricMask',new T.BufferAttribute(finish.mask,1));
   mat.onBeforeCompile=shader=>{
     shader.vertexShader='attribute float fabricMask; varying float fabricWeight;\n'+
       shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nfabricWeight = fabricMask;');
     const {strength,low,high,red,blue}=response;
     shader.uniforms.fabricRange={value:new T.Vector3(low,high,strength)};
     shader.uniforms.fabricBias={value:new T.Vector2(red,blue)};
     shader.fragmentShader='varying float fabricWeight; uniform vec3 fabricRange; uniform vec2 fabricBias;\n'+
       shader.fragmentShader.replace('#include <fog_fragment>',`#include <fog_fragment>
       vec3 rgb = gl_FragColor.rgb;
       vec3 luma = vec3(.2126, .7152, .0722);
       float y = pow(dot(pow(max(rgb, vec3(0.)), vec3(2.2)), luma), 1./2.2);
       vec3 bias = vec3(fabricBias.x, 0., fabricBias.y);
       float amount = (1. - smoothstep(fabricRange.x, fabricRange.y, y))*fabricRange.z*fabricWeight;
       float toe = min(.05, fabricRange.x*.28)*smoothstep(0.,fabricRange.x,y);
       vec3 neutral = vec3(y+toe) + (bias-dot(bias,luma))*smoothstep(0.,fabricRange.x,y);
       gl_FragColor.rgb = mix(rgb, max(neutral,vec3(0.)), amount);`);
   };
 }
 function groupSubject(T,layout){
   const group=new T.Group(),heads=[];
   for(const p of layout){
     const model=buildMannequin(T),head=new T.Group();
     // Move the head components together around the neck pivot.
     for(const mesh of model.children.filter(o=>o.userData.isHead)){mesh.position.y-=1.56;head.add(mesh)}
     head.position.y=1.56;
     head.rotation.set(p.pitch,p.yaw,p.roll,'ZXY');
     model.add(head);model.position.set(p.x,p.y-1.56,p.z);
     group.add(model);heads[p.id]=head;
   }
   group.userData.heads=heads;
   return group;
 }
 function buildSubject(T,data,layout){
   if(layout&&!data)return groupSubject(T,layout);
   if(!data)return buildMannequin(T);
   const geo=new T.BufferGeometry();
   geo.setAttribute('position',new T.Float32BufferAttribute(data.vertices,3));
   if(data.garment)geo.setAttribute('garment',new T.BufferAttribute(data.garment,1));
   if(data.skin)geo.setAttribute('skin',new T.BufferAttribute(data.skin,1));
   if(data.rimBand)geo.setAttribute('rimBand',new T.BufferAttribute(data.rimBand,1));
   if(data.rimGap)geo.setAttribute('rimGap',new T.BufferAttribute(data.rimGap,1));
   if(data.rimLift)geo.setAttribute('rimLift',new T.BufferAttribute(data.rimLift,1));
   if(data.fringe)geo.setAttribute('fringe',new T.BufferAttribute(data.fringe,1));
   if(data.cheek)geo.setAttribute('cheek',new T.BufferAttribute(data.cheek,1));
   geo.setIndex(data.triangles);geo.computeVertexNormals();
   const mesh=new T.Mesh(geo,new T.MeshStandardMaterial({color:0xcbd2de,roughness:.72,side:T.DoubleSide}));
   mesh.castShadow=true;mesh.receiveShadow=true;
   // A single bounding box around an image-wide silhouette would block
   // the incident beam even in empty space beside or beneath the subject.
   const tiles=new Map(),point=new T.Vector3();
   for(const index of new Set(data.triangles)){
     point.fromBufferAttribute(geo.attributes.position,index);
     const id=Math.floor(point.y*5)*128+Math.floor(point.x*5);
     if(!tiles.has(id))tiles.set(id,new T.Box3());
     tiles.get(id).expandByPoint(point);
   }
   mesh.userData.tiles=[...tiles.values()].map(tile=>tile.expandByScalar(.012));
   mesh.material.userData.fabric=true;
   if(!data.garment)applyFresnel(T,mesh.material,.20,3.0);
   fabricFinish(T,mesh,data.finish);
   return mesh;
 }
 function syncSubject(){
   const data=deepReview.surface(),layout=portrait?.layout?.();
   if(subject&&(data||layout)===subjectData)return;
   if(subject){scene.remove(subject);disposeTree(subject)}
   subjectData=data||layout;subject=buildSubject(THREE,data,layout);scene.add(subject);
 }
 function photoCamera(T,aspect){
   const cam=new T.PerspectiveCamera(49,aspect,.08,30);
   cam.position.set(0,.94,2.12);cam.lookAt(0,.94,0);
   return cam;
 }
 // Approximate indirect fill from a lit cyclorama and nearby surfaces.
 // Every active backdrop wash returns soft diffuse bounce from its wall
 // impact point (Studio GI); high-key returnSide rigs add directional fill.
 function roomReturn(T,lamp,spot){
   if(spot.userData.kind!=='背景'||!spot.intensity)return;
   const p=spot.position,d=spot.target.position.clone().sub(p).normalize();
   if(d.z>=0||p.z<=-2.4)return;
   const t=(-2.4-p.z)/d.z,x=p.x+t*d.x,y=p.y+t*d.y;
   const area=clamp((2.8-Math.abs(x))/.8)*clamp(Math.min(y,2.9-y)/.6);
   const geomFactor=area*(-d.z)*Math.min(1,(1-Math.cos(spot.angle))/.4);
   const flux=spot.intensity*geomFactor;
   if(!(flux>0))return;
   if([1,-1].includes(lamp.returnSide)){
     const fill=new T.HemisphereLight(spot.color,spot.color.clone().multiplyScalar(.18),Math.min(3.5,flux/Math.PI));
     // The hemisphere uses a world-space direction but is parented to the spot.
     fill.position.set(lamp.returnSide,.35,.65).sub(p);
     spot.add(fill);
     // Split the estimated return between diffuse room fill and a
     // directional reflection. Both disappear with the incident beam.
     const mix=Number.isFinite(lamp.returnMix)&&Number.isFinite(lamp.returnHeight)&&Number.isFinite(lamp.returnAngle)?clamp(lamp.returnMix,0,.5):0;
     let board=null;
     if(mix){
       const h=lamp.returnHeight*Math.PI/180,a=lamp.returnAngle*Math.PI/180;
       board=new T.DirectionalLight(spot.color,fill.intensity*mix);
       board.position.set(lamp.returnSide*Math.sin(a)*Math.cos(h),Math.sin(h),Math.cos(a)*Math.cos(h)).sub(p);
       fill.intensity*=1-mix;
       spot.add(board);
     }
     spot.userData.roomMeta={kind:'side',geomFactor,mix,fill,board};
     return;
   }
   // Diffuse secondary bounce from the illuminated cyclorama patch back into
   // the studio volume (softens dead-black shadows and carries colour bleed).
   const bounce=new T.PointLight(spot.color,Math.min(5.5,flux*.16),7.5,1.25);
   bounce.position.set(clamp(x,-2.6,2.6)-p.x,clamp(y,.25,2.65)-p.y,-2.15-p.z);
   spot.add(bounce);
   spot.userData.roomMeta={kind:'cyc',geomFactor,bounce};
 }
 // One diffuse response per receiving material. A projected mesh shares
 // one draw call, so keep garment and skin responses separate.
 function receiverMaterial(T,mat,masked,params,flux,face,rims,edge,cheeks){
   let u=mat.userData.receiver;
   if(!u&&!params&&!(masked&&face))return;
   if(!u){
     u=mat.userData.receiver={value:new T.Vector4(0,0,0,1)};
     const scatter=mat.userData.scatter={value:0};
     const head=mat.userData.head={value:new T.Vector4()};
     const response=mat.userData.response={value:1};
     const scatterL=mat.userData.scatterL={value:new T.Vector3()};
     const closeGap=mat.userData.closeGap={value:0};
     const border=mat.userData.border={value:0};
     const band=mat.userData.band={value:new T.Vector4()};
     const dermal=mat.userData.dermal={value:new T.Vector4()};
     const scatterR=mat.userData.scatterR={value:new T.Vector3()};
     const cheekL=mat.userData.cheekL={value:new T.Vector4(0,0,0,1.8)};
     const cheekR=mat.userData.cheekR={value:new T.Vector4(0,0,0,1.8)};
     const previous=mat.onBeforeCompile,key=mat.customProgramCacheKey();
     mat.customProgramCacheKey=()=>key+'-receiver-'+masked;
     mat.onBeforeCompile=function(shader,renderer){
       previous.call(this,shader,renderer);
       shader.uniforms.receiver=u;
       if(masked){
         shader.uniforms.scatter=scatter;
         shader.uniforms.headFrame=head;
         shader.uniforms.skinResponse=response;
         shader.uniforms.fringeL=scatterL;
         shader.uniforms.fringeR=scatterR;
         shader.uniforms.border=border;
         shader.uniforms.closeGap=closeGap;
         shader.uniforms.band=band;
         shader.uniforms.dermal=dermal;
         shader.uniforms.cheekL=cheekL;
         shader.uniforms.cheekR=cheekR;
         // The silhouette stays in photo space. Evaluate beam falloff and
         // direction at the corresponding point on the studio-sized face.
         shader.vertexShader='uniform float border, closeGap; uniform vec4 headFrame; varying vec3 facePoint;\n'+
           shader.vertexShader.replace('#include <project_vertex>',`
           // The depth mesh ends at sample centres. Cover only the missing
           // half cell on the illuminated side and the upper hair edge.
           if(rimEdge*border>0.){
             float cell = abs(border)*(2.12-transformed.z);
             if(abs(rimEdge)>.99)transformed.x += sign(border)*cell;
             transformed.y += rimLift*cell;
           }
           #include <project_vertex>
           vec3 pointOnHead = (transformed - headFrame.xyz) * headFrame.w + vec3(0.,1.56,.09);
           facePoint = (modelViewMatrix * vec4(pointOnHead,1.)).xyz;`);
         shader.fragmentShader='uniform vec4 headFrame; uniform float skinResponse; varying vec3 facePoint;\n'+
           shader.fragmentShader.replace('#include <lights_fragment_begin>',
             T.ShaderChunk.lights_fragment_begin.replace('vec3 geometryPosition = - vViewPosition;',`
             float faceWeight = headFrame.w > 0. ? smoothstep(.5,1.,skinPart) : 0.;
             vec3 geometryPosition = mix(-vViewPosition, facePoint, faceWeight);`));
       }
       if(masked)shader.vertexShader='attribute float garment, skin, fringe, rimBand, rimLift, rimGap, cheek; varying float clothPart, skinPart, hairEdge, rimEdge, cheekSide;\n'+
         shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nclothPart = garment; skinPart = skin; hairEdge = fringe; cheekSide = cheek; rimEdge = closeGap > 0. && rimGap*border > 0. ? rimGap : rimBand;');
       shader.fragmentShader='uniform vec4 receiver;\n'+(masked?'uniform vec4 band, dermal, cheekL, cheekR; uniform vec3 fringeL, fringeR; uniform float scatter; varying float clothPart, skinPart, hairEdge, rimEdge, cheekSide;\n':'')+
         shader.fragmentShader.replace('#include <tonemapping_fragment>',
           'gl_FragColor.rgb = mix(gl_FragColor.rgb, gl_FragColor.rgb * receiver.a + receiver.rgb, '+
           (masked?'clothPart':'1.')+');'+(masked?`
           gl_FragColor.rgb *= mix(1., skinResponse, faceWeight);
           gl_FragColor.rgb += skinPart * receiver.rgb * scatter;
           if(skinPart>.99 && clothPart<.01){
             if(cheekSide < 0.) gl_FragColor.rgb += pow(-cheekSide, cheekL.w) * cheekL.rgb;
             else if(cheekSide > 0.) gl_FragColor.rgb += pow(cheekSide, cheekR.w) * cheekR.rgb;
           }
           if(max(skinPart,clothPart)<.01)
             gl_FragColor.rgb += max(-hairEdge,0.) * fringeL + max(hairEdge,0.) * fringeR;
           if(band.w != 0. && clothPart < .01){
             float grazing = max(0.,rimEdge*band.w);
             if(grazing>0.){
               vec3 bounce = mix(band.rgb, dermal.rgb, skinPart);
               gl_FragColor.rgb += grazing * bounce;
             }else if(abs(rimEdge)<.01 && skinPart>.99){
               float lightness = dot(gl_FragColor.rgb,vec3(.213,.715,.072));
               gl_FragColor.rgb *= 1. - dermal.w*smoothstep(.06,.45,lightness);
             }
           }`:'')+'\n#include <tonemapping_fragment>');
     };
     mat.needsUpdate=true;
   }
   mat.userData.scatter.value=params?.scatter||0;
   if(masked){
     if(face)mat.userData.head.value.fromArray(face.frame);
     else mat.userData.head.value.set(0,0,0,0);
     mat.userData.response.value=face?.gain??1;
     mat.userData.scatterL.value.fromArray(rims?.[0]??[0,0,0]);
     mat.userData.scatterR.value.fromArray(rims?.[1]??[0,0,0]);
     const cL=cheeks?.[0]??[0,0,0],cR=cheeks?.[1]??[0,0,0];
     mat.userData.cheekL.value.set(cL[0],cL[1],cL[2],cL[3]??1.8);
     mat.userData.cheekR.value.set(cR[0],cR[1],cR[2],cR[3]??1.8);
     mat.userData.closeGap.value=edge?.closeGap?1:0;
     mat.userData.border.value=edge?.border??0;
     if(edge){
       mat.userData.band.value.set(...edge.outer,edge.side);
       mat.userData.dermal.value.set(...edge.skin,edge.balance);
     }else mat.userData.band.value.set(0,0,0,0);
   }
   if(!params){u.value.set(0,0,0,1);return}
   const {gain,tint,bounce}=params;
   u.value.set(...tint.map((v,k)=>v*bounce*flux[k]),gain);
 }
 function receiverFlux(spots){
   // Approximate flux intercepted in the subject's vicinity. Turning a
   // head away or disabling it removes its contribution to the return.
   const power=[0,0,0];
   for(const s of spots){
     const ray=s.target.position.clone().sub(s.position).normalize();
     const to=s.position.clone().set(0,1.25,0).sub(s.position);
     const d=Math.max(.5,to.length()),edge=Math.cos(s.angle);
     const coverage=clamp((ray.dot(to.normalize())-edge)/(1-edge));
     const amount=s.intensity*(1-edge)*coverage/d**s.decay;
     s.color.toArray().forEach((v,i)=>power[i]+=v*amount);
   }
   return power.map(v=>Math.min(2,v/Math.PI));
 }
 function fringeFlux(spots){
   return [-1,1].map(side=>receiverFlux(spots.filter(s=>
     s.userData.kind==='轮廓'&&s.position.z<0&&s.position.x*side>0)));
 }
 function receiverLight(room,model,spots,profile){
   room.userData.receivers=!!profile;
   const flux=receiverFlux(spots);
   const powers=(profile?.fringe||profile?.cheek)&&fringeFlux(spots);
   const rims=profile?.fringe&&powers?.map((power,i)=>
     power.map((v,k)=>v*profile.fringe[i][k]));
   const cheeks=profile?.cheek&&powers?.map((power,i)=>
     [...power.map((v,k)=>v*profile.cheek[i][k]),profile.cheekPow?.[i]??1.8]);
   const fit=profile?.rimDetail;
   let edge;
   if(fit&&powers){
     const power=powers[fit.side<0?0:1];
     const apply=tint=>power.map((p,k)=>p*tint[k]);
     const ratio=Math.min(1,Math.max(...power)/fit.reference);
     edge={side:fit.side,closeGap:fit.closeGap,border:fit.side*ratio*(fit.span||0),outer:apply(fit.outer),skin:apply(fit.skin),balance:ratio*fit.balance};
   }
   receiverMaterial(THREE,room.userData.wall,false,profile?.wall,flux);
   receiverMaterial(THREE,room.userData.floor,false,profile?.floor,flux);
   model.traverse(o=>{
     if(!o.material?.userData.fabric)return;
     receiverMaterial(THREE,o.material,!!o.geometry.attributes.garment,profile?.cloth,flux,profile?.face,rims,edge,cheeks);
   });
 }
 function framed(){return !outdoorMode&&rigState.floorProfile&&rigState.photoFrame}
 async function openReview(w,h,outdoor,surface=null,profile=rigState.floorProfile,backdrop=rigState.backdrop,layout=null){
   const T=await ensureThree();
   const r=new T.WebGLRenderer({antialias:true,alpha:false,preserveDrawingBuffer:true});
   configure(r);r.setSize(w,h,false);
   const world=new T.Scene(),room=buildStudioRoom(T),hemi=new T.HemisphereLight(),probe=new T.LightProbe();
   environment(T,world,room,hemi,outdoor);
   world.environment=studioEnv(T,r,outdoor);
   world.environmentIntensity=outdoor?.52:.24;
   // Fixed frontal view, just inside the editor's camera prop.
   const cam=photoCamera(T,w/h);
   const lights=new T.Group();
   const mannequin=buildSubject(T,surface,layout);
   world.add(mannequin);
   const c=document.createElement('canvas');c.width=w;c.height=h;
   const ctx=c.getContext('2d',{willReadFrequently:true});
   // Project the actual subject once. Pixel coordinates in the source
   // photograph and in the studio need not describe the same surfaces.
   const matte=new T.MeshBasicMaterial({color:0xffffff,fog:false,toneMapped:false});
   const background=world.background;
   world.background=new T.Color(0);
   world.overrideMaterial=matte;
   r.render(world,cam);ctx.drawImage(r.domElement,0,0);
   const mask=ctx.getImageData(0,0,w,h).data;
   const owners=[];
   if(layout&&!surface){
     // Depth test each head against all bodies. Never sample a nearer
     // person's shoulder or face as the hidden person's cheek.
     const black=new T.MeshBasicMaterial({color:0,fog:false,toneMapped:false});
     world.overrideMaterial=null;
     const saved=new Map();
     mannequin.traverse(o=>{if(o.isMesh){saved.set(o,o.material);o.material=black}});
     for(const [id,head] of mannequin.userData.heads.entries()){
       head.traverse(o=>{if(o.isMesh)o.material=matte});
       r.render(world,cam);ctx.drawImage(r.domElement,0,0);
       owners[id]=ctx.getImageData(0,0,w,h).data;
       head.traverse(o=>{if(o.isMesh)o.material=black});
     }
     for(const [o,m] of saved)o.material=m;
     black.dispose();
   }
   world.overrideMaterial=null;world.background=background;matte.dispose();
   world.add(room,hemi,probe,lights);
   setMaterials(room,mannequin,hemi,r,outdoor?null:profile,outdoor?null:backdrop);
   if(profile&&!outdoor)room.userData.guides.forEach(o=>o.visible=false);
   function region(hint){
     const indices=[],side=Math.sign(hint.angle)||1;
     const inside=(x,y)=>x>=0&&x<w&&y>=0&&y<h&&mask[4*(y*w+x)]>127;
     const dx=Math.max(1,round(h*.028));
     for(let y=0;y<h*.9;y++)for(let x=0;x<w;x++){
       if((x+.5-w/2)*side<=0)continue;
       const fg=inside(x,y);
       const match=hint.role==='背景'?!fg:
         hint.role==='背光'?fg&&y<h*.32&&!inside(x,y-dx):
         fg&&y<h*.72&&!inside(x+side*dx,y);
       if(match)indices.push(4*(y*w+x));
     }
     return indices;
   }
   let last=[];
   function render(plan,reflect=rigState.floorEnabled!==false,receivers=null){
     const floorMat=room.userData.floor;
     const next=plan.map((l,i)=>{
       const geomKey=JSON.stringify([reflect,shadowBudget(plan.length,i),i,l.role,l.returnSide,l.returnMix,l.returnHeight,l.returnAngle,l.dist,l.aimY,l.headYaw,l.headPitch,l.headRoll,l.angle,l.height,l.modifier,l.soft]);
       const key=geomKey+'|'+JSON.stringify([l.ev,l.hex]);
       const prev=last[i];
       if(prev?.key===key)return prev;
       // Geometry-invariant fast path: when only ev or hex changes (both non-zero),
       // reuse baked 1024x1024 shadow map & 1700-ray floorReturn distribution in-place.
       if(prev&&prev.geomKey===geomKey){
         const newCol=new T.Color(l.hex);
         const kind=lightTarget(l),ms=modifierSpec(l.modifier||defaultModifier(l,i));
         const newPower=(kind==='背景'?10:kind==='轮廓'?19:16)*(ms.shape==='fresnel'?1.22:1)*2**clamp(l.ev||0,-5,2);
         const oldOk=prev.spot.intensity>0&&prev.spot.color.getHex()>0;
         const newOk=newPower>0&&newCol.getHex()>0;
         const bounceOk=!prev.bounce||(prev.bounce.userData.baseFlux*(newPower/prev.bounce.userData.basePower)>=.01);
         const noFloorSafe=!prev.noFloor||newPower<=prev.spot.intensity;
         if(oldOk&&newOk&&bounceOk&&(!reflect||outdoor||prev.bounce||(prev.noFloor&&noFloorSafe))){
           prev.spot.color.copy(newCol);
           prev.spot.intensity=newPower;
           const rm=prev.spot.userData.roomMeta;
           if(rm){
             const flux=newPower*rm.geomFactor;
             if(rm.kind==='side'){
               const fillInt=Math.min(3.5,flux/Math.PI);
               rm.fill.color.copy(newCol);
               rm.fill.groundColor.copy(newCol).multiplyScalar(.18);
               rm.fill.intensity=fillInt*(1-rm.mix);
               if(rm.board){rm.board.color.copy(newCol);rm.board.intensity=fillInt*rm.mix}
             }else{
               rm.bounce.color.copy(newCol);
               rm.bounce.intensity=Math.min(5.5,flux*.16);
             }
           }
           if(prev.bounce){
             const scale=newPower/prev.bounce.userData.basePower;
             const bounceCol=newCol.clone().multiply(floorMat.color).multiplyScalar(1-floorMat.metalness);
             const wall=floorMat.userData.wallReturn||0;
             for(const ch of prev.bounce.children){
               if(!ch.isSpotLight)continue;
               ch.intensity=ch.userData.baseIntensity*scale;
               ch.color.copy(bounceCol);
               if(ch.userData.isWallSpill)ch.color.multiplyScalar(wall);
             }
           }
           prev.key=key;
           return prev;
         }
       }
       const beam=emitter(T,l,i),{spot,area}=beam;
       const bounce=reflect&&!outdoor?floorReturn(T,beam,mannequin,floorMat,shadowBudget(plan.length,i)):null;
       if(!outdoor)roomReturn(T,l,spot);
       spot.shadow.autoUpdate=false;spot.shadow.needsUpdate=true;
       return {key,geomKey,spot,area,bounce,noFloor:reflect&&!outdoor&&!bounce};
     });
     lights.clear();
     last.forEach(({spot,bounce},i)=>{if(spot!==next[i]?.spot){spot.shadow.dispose();if(bounce)disposeTree(bounce)}});
     last=next;
     for(const {spot,area,bounce} of next){lights.add(spot,spot.target);if(area)lights.add(area);if(bounce)lights.add(bounce)}
     updateLightProbe(T,probe,outdoor?[]:next.map(q=>q.spot));
     if(receivers||room.userData.receivers)receiverLight(room,mannequin,next.map(q=>q.spot),receivers);
     r.render(world,cam);
     if(r.getContext().isContextLost())throw Error('3D 影棚渲染中断，本次参数未应用');
     ctx.drawImage(r.domElement,0,0);
     return ctx.getImageData(0,0,w,h);
   }
   function close(){disposeTree(world);r.dispose();r.forceContextLoss()}
   function projectFace(x,y,z,id){
     const head=mannequin.userData.heads?.[id];
     const p=head?head.localToWorld(new T.Vector3(x,y-1.56,z)).project(cam):new T.Vector3(x,y,z).project(cam);
     return [(1+p.x)*w/2,(1-p.y)*h/2];
   }
   function flux(){return receiverFlux(last.map(q=>q.spot))}
   const rimPower=()=>fringeFlux(last.map(q=>q.spot));
   return {render,close,region,flux,rimPower,projectFace,foreground:(j,id)=>(owners[id]||mask)[j]>127};
 }
 function buildLightRig(T,L,i,isSel){
   const g=new T.Group(),localPickables=[];
   const sourceBeam=emitter(T,L,i,true),{spot,area,wx,wy,wz,modName,ms,col,tgtVec,orientation,tall,wide}=sourceBeam;
   const muted=mutedPreview.has(L);
   if(muted){spot.intensity=0;if(area)area.intensity=0}
   if(!outdoorMode)roomReturn(T,L,spot);
   if(!outdoorMode&&rigState.floorEnabled!==false){
     const bounce=floorReturn(T,sourceBeam,subject,roomGroup.userData.floor,shadowBudget(rigState.lights.length,i));
     if(bounce)g.add(bounce);
   }
   if(framed()){g.add(spot,spot.target);if(area)g.add(area);g.userData={spot,pickables:localPickables,anchor:null};return g}
   const anchor={i,role:L.role+(muted?'（关）':''),mod:modName,hex:L.hex,label:L.label,isSel,center:spot.position,pos:new T.Vector3(wx,wy+(isSel?.66:.32),wz)};

   // 1. 金属灯架三脚架
   const standMat=new T.MeshStandardMaterial({color:isSel?0x9bc4f7:0x3e4d66,roughness:.4,metalness:.75});
   const pole=new T.Mesh(new T.CylinderGeometry(.014,.018,wy,10),standMat);
   pole.position.set(wx,wy/2,wz);g.add(pole);
   for(const deg of [0,120,240]){
     const r=deg*Math.PI/180,leg=new T.Mesh(new T.CylinderGeometry(.010,.010,.46,8),standMat);
     leg.position.set(wx+.16*Math.sin(r),.15,wz+.16*Math.cos(r));
     leg.rotation.z=.62*Math.sin(r);leg.rotation.x=-.62*Math.cos(r);
     g.add(leg);
   }
   // 底座发光定位圈 + 选中灯 3D 建模级 Gizmo 操控手柄（绿箭头 Y 轴调高度 + 红环 XZ 平面自由移动灯架）
   const baseRing=new T.Mesh(new T.RingGeometry(.10,.16,24),new T.MeshBasicMaterial({color:isSel?0xff6464:col,side:T.DoubleSide,transparent:true,opacity:isSel?.92:.38}));
   baseRing.rotation.x=-Math.PI/2;baseRing.position.set(wx,.009,wz);g.add(baseRing);
   if(isSel&&!rigState.turnHead){
     const giz=new T.Group();giz.position.set(wx,wy,wz);
     // 🟢 Y 轴高度箭头（上下拖动精准升降高度）
     const yMat=new T.MeshBasicMaterial({color:0x42f59b,depthTest:false});
     const yShaft=new T.Mesh(new T.CylinderGeometry(.012,.012,.38,10),yMat);
     yShaft.position.y=.22;yShaft.renderOrder=20;giz.add(yShaft);
     const yCone=new T.Mesh(new T.ConeGeometry(.045,.12,14),yMat);
     yCone.position.y=.44;yCone.renderOrder=20;giz.add(yCone);
     const yHit=new T.Mesh(new T.CylinderGeometry(.09,.09,.48,8),new T.MeshBasicMaterial({visible:false}));
     yHit.position.y=.28;yHit.userData={lightIdx:i,gizmo:'y'};giz.add(yHit);localPickables.push(yHit);
     // 🔴 XZ 水平平面拖拽环（在 3D 地面自由拖方位与灯距远近）
     const xzRing=new T.Mesh(new T.TorusGeometry(.36,.013,10,36),new T.MeshBasicMaterial({color:0xff6b6b,depthTest:false}));
     xzRing.rotation.x=Math.PI/2;xzRing.renderOrder=20;giz.add(xzRing);
     const xzHit=new T.Mesh(new T.CylinderGeometry(.42,.42,.08,16),new T.MeshBasicMaterial({visible:false}));
     xzHit.userData={lightIdx:i,gizmo:'xz'};giz.add(xzHit);localPickables.push(xzHit);
     g.add(giz);
     // 底座可抓拖拽盘
     const baseHit=new T.Mesh(new T.CylinderGeometry(.24,.24,.06,12),new T.MeshBasicMaterial({visible:false}));
     baseHit.position.set(wx,.03,wz);baseHit.userData={lightIdx:i,gizmo:'xz'};g.add(baseHit);localPickables.push(baseHit);
   }

   // 2. 实体 3D 控光附件头部（朝向受照目标）
   const head=new T.Group();
   head.position.set(wx,wy,wz);
   head.quaternion.copy(orientation);
   const housingMat=new T.MeshStandardMaterial({color:0x2d3a52,roughness:.44,metalness:.52});
   const diffMat=new T.MeshStandardMaterial({color:col,emissive:col,emissiveIntensity:muted?0:isSel?1.5:1.1,roughness:.25,side:T.DoubleSide});
   let hitMesh;
   if(ms.shape==='octa'){
     const cone=new T.Mesh(new T.ConeGeometry(.24,.17,8,1,true),housingMat);
     cone.rotation.x=-Math.PI/2;cone.position.z=-.085;head.add(cone);
     const face=new T.Mesh(new T.CircleGeometry(.235,8),diffMat);
     head.add(face);hitMesh=face;
   }else if(ms.shape==='para'){
     const cone=new T.Mesh(new T.ConeGeometry(.22,.22,16,1,true),housingMat);
     cone.rotation.x=-Math.PI/2;cone.position.z=-.11;head.add(cone);
     const face=new T.Mesh(new T.CircleGeometry(.215,16),diffMat);
     head.add(face);hitMesh=face;
   }else if(ms.shape==='strip'){
     const box=new T.Mesh(new T.BoxGeometry(.14,.46,.11),housingMat);
     box.position.z=-.055;head.add(box);
     const face=new T.Mesh(new T.PlaneGeometry(.12,.42),diffMat);
     face.position.z=.004;head.add(face);hitMesh=box;
   }else if(ms.shape==='dish'){
     const dish=new T.Mesh(new T.CylinderGeometry(.19,.08,.08,24),new T.MeshStandardMaterial({color:0x8a9cb8,roughness:.25,metalness:.85}));
     dish.rotation.x=Math.PI/2;dish.position.z=-.04;head.add(dish);
     const face=new T.Mesh(new T.CircleGeometry(.175,24),diffMat);
     face.position.z=.003;head.add(face);hitMesh=dish;
   }else if(ms.shape==='fresnel'){
     const barrel=new T.Mesh(new T.CylinderGeometry(.115,.12,.22,22),housingMat);
     barrel.rotation.x=Math.PI/2;barrel.position.z=-.08;head.add(barrel);
     const lens=new T.Mesh(new T.CircleGeometry(.102,22),diffMat);
     lens.position.z=.032;head.add(lens);
     const ringMat=new T.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:muted?0:.45});
     for(const r of [.04,.072,.098]){
       const ring=new T.Mesh(new T.RingGeometry(r-.005,r,24),ringMat);
       ring.position.z=.035;head.add(ring);
     }
     for(let k=0;k<4;k++){
       const a=k*Math.PI/2,flap=new T.Mesh(new T.PlaneGeometry(.12,.08),housingMat);
       flap.position.set(Math.cos(a)*.13,Math.sin(a)*.13,.055);
       flap.rotation.z=a+Math.PI/2;flap.rotation.x=-.45;head.add(flap);
     }
     hitMesh=barrel;
   }else if(ms.shape==='snoot'){
     const cup=new T.Mesh(new T.CylinderGeometry(.06,.11,.20,18),housingMat);
     cup.rotation.x=Math.PI/2;cup.position.z=-.07;head.add(cup);
     const face=new T.Mesh(new T.CircleGeometry(.058,18),diffMat);
     face.position.z=.035;head.add(face);hitMesh=cup;
   }else if(ms.shape==='tube'){
     const tube=new T.Mesh(new T.CylinderGeometry(.028,.028,.64,16),diffMat);
     head.add(tube);hitMesh=tube;
     for(const ty of [-.33,.33]){
       const cap=new T.Mesh(new T.CylinderGeometry(.034,.034,.045,12),housingMat);
       cap.position.y=ty;head.add(cap);
     }
   }else if(ms.shape==='wash'){
     const bar=new T.Mesh(new T.BoxGeometry(.36,.10,.10),housingMat);
     head.add(bar);
     const face=new T.Mesh(new T.PlaneGeometry(.32,.07),diffMat);
     face.position.z=.053;head.add(face);hitMesh=bar;
   }else{
     const board=new T.Mesh(new T.CylinderGeometry(.25,.25,.015,24),new T.MeshStandardMaterial({color:0xe8f0fa,emissive:col,emissiveIntensity:muted?0:.35,roughness:.22,metalness:.5}));
     board.rotation.x=Math.PI/2;head.add(board);hitMesh=board;
   }
   // 选中高亮环
   if(isSel){
     const selRing=new T.Mesh(new T.TorusGeometry(.28,.011,10,32),new T.MeshBasicMaterial({color:0xffffff}));
     head.add(selRing);
     const tick=new T.Mesh(new T.BoxGeometry(.025,.067,.024),new T.MeshBasicMaterial({color:0x5af4ff}));
     tick.position.y=.28;head.add(tick);
   }
   // 扩大不可见拾取球，鼠标轻松点中任意灯头
   const pickSphere=new T.Mesh(new T.SphereGeometry(.34,12,10),new T.MeshBasicMaterial({visible:false}));
   pickSphere.userData={lightIdx:i};
   head.add(pickSphere);
   localPickables.push(pickSphere);

   // 2.5 发光面柔和光学光晕（仅主舞台展示态生效，关灯或黑色光源时严格归零）
   if(!muted&&col.getHex()>0){
     const evBoost=clamp(.68+.14*clamp(L.ev||0,-3,2),.32,1.0);
     const glowOp=clamp((L.isRgb?.56:.40)*evBoost*(isSel?1.18:.92),0,.78);
     const glowMat=new T.SpriteMaterial({map:fixtureGlowTex(T),color:col,transparent:true,opacity:glowOp,depthWrite:false,blending:T.AdditiveBlending});
     const glow=new T.Sprite(glowMat);
     const glowSz=ms.shape==='octa'||ms.shape==='para'||ms.shape==='bounce'?.92:
       ms.shape==='strip'||ms.shape==='tube'||ms.shape==='wash'?.86:
       ms.shape==='dish'?.68:ms.shape==='fresnel'?.58:.46;
     glow.scale.set(glowSz,glowSz,1);
     glow.position.z=ms.shape==='fresnel'||ms.shape==='snoot'?.05:ms.shape==='wash'?.07:.03;
     head.add(glow);
   }

   // 3. 柔和物理体积光束（截顶发光面光台 + 轴向渐隐 + 视角边缘菲涅尔羽化，消除硬塑料圆锥）
   const beamLen=Math.min(2.05,head.position.distanceTo(tgtVec)*.84);
   const headRad=ms.shape==='octa'||ms.shape==='para'||ms.shape==='bounce'?.20:ms.shape==='dish'?.16:
     ms.shape==='fresnel'?.095:ms.shape==='strip'||ms.shape==='wash'?.10:ms.shape==='snoot'?.055:.045;
   const beamRad=Math.max(headRad*1.35,clamp(ms.spread*.016,.18,.64));
   const beamGeo=new T.CylinderGeometry(headRad,beamRad,beamLen,24,1,true);
   beamGeo.translate(0,-beamLen/2,0);beamGeo.rotateX(-Math.PI/2);
   beamGeo.scale(tall?.55:1,wide?.55:1,1);
   const beamOp=L.isRgb?(isSel?.32:.15):(isSel?.22:.09);
   const beamMat=new T.ShaderMaterial({
     uniforms:{uColor:{value:col.clone()},uOpacity:{value:beamOp}},
     vertexShader:`varying vec2 vUv; varying vec3 vNorm; varying vec3 vView;
       void main(){
         vUv = uv;
         vec4 mv = modelViewMatrix * vec4(position, 1.);
         vNorm = normalize(normalMatrix * normal);
         vView = normalize(-mv.xyz);
         gl_Position = projectionMatrix * mv;
       }`,
     fragmentShader:`uniform vec3 uColor; uniform float uOpacity;
       varying vec2 vUv; varying vec3 vNorm; varying vec3 vView;
       void main(){
         float axial = pow(clamp(vUv.y, 0., 1.), 1.8) * smoothstep(0., .18, vUv.y) * smoothstep(1., .92, vUv.y);
         float edge = pow(abs(dot(normalize(vNorm), normalize(vView))), 1.75);
         float alpha = axial * edge * uOpacity;
         if(alpha < .002) discard;
         gl_FragColor = vec4(uColor, alpha);
       }`,
     transparent:true,depthWrite:false,side:T.DoubleSide,blending:T.AdditiveBlending
   });
   const beam=new T.Mesh(beamGeo,beamMat);
   beam.visible=!muted;head.add(beam);
   g.add(head);

   g.add(spot,spot.target);
   if(area)g.add(area);
   g.userData={spot,pickables:localPickables,anchor};
   return g;
 }

 function updateCamera(){
   if(!camera)return;
   const yaw=rigState.view.yaw*Math.PI/180,pitch=rigState.view.pitch*Math.PI/180;
   const cp=Math.cos(pitch),sp=Math.sin(pitch);
   camera.position.set(camTargetX+camDist*cp*Math.sin(yaw),camTargetY+camDist*sp,camTargetZ+camDist*cp*Math.cos(yaw));
   camera.lookAt(camTargetX,camTargetY,camTargetZ);
 }

 function syncLabels(w,h){
   const box=hostEl?.parentElement;
   if(!box||!camera||!THREE)return;
   let layer=box.querySelector('.rig3d-labels');
   if(!layer){layer=document.createElement('div');layer.className='rig3d-labels';box.append(layer)}
   const showMod=w>=420,showCol=w>=560;
   let html='';
   for(const a of labelAnchors){
     const v=a.pos.clone().project(camera);
     if(v.z>1)continue;
     const sx=clamp((v.x*.5+.5)*w,68,w-68);
     let sy=clamp((-v.y*.5+.5)*h,38,h-18);
     if(a.isSel&&rigState.turnHead){
       const center=a.center.clone().project(camera);
       const cx=(center.x*.5+.5)*w,cy=(.5-center.y*.5)*h,r=w<420?33:46;
       const roll=headAngle(rigState.lights[a.i],'headRoll');
       if(center.z<=1){
         sy=cy-r>40?cy-r-12:Math.min(h-10,cy+r+34);
         html+='<div class="head-dial" style="left:'+cx+'px;top:'+cy+'px;width:'+2*r+'px;height:'+2*r+'px"><i style="transform:rotate('+roll+'deg)"></i><span>✥</span></div>';
       }
     }
     const shortCol=(a.label||'').split(' ')[0];
     html+='<button type="button" class="rig3d-tag'+(a.isSel?' sel':'')+'" data-do="rigSel'+a.i+'" data-mod="'+a.mod+'" style="left:'+sx.toFixed(1)+'px;top:'+sy.toFixed(1)+'px;border-color:'+a.hex+'">'+
       '<i class="chip" style="background:'+a.hex+';color:'+a.hex+'"></i><span>#'+(a.i+1)+' '+a.role+(showMod?' · '+a.mod:'')+(showCol&&shortCol?' · '+shortCol:'')+'</span></button>';
   }
   // 相机 0° 标签
   const cv=new THREE.Vector3(0,1.62,2.35).project(camera);
   if(cv.z<1){
     const cx=(cv.x*.5+.5)*w,cy=(-cv.y*.5+.5)*h;
     if(cx>10&&cx<w-10&&cy>18&&cy<h-10)html+='<span class="rig3d-cam-tag" style="left:'+cx.toFixed(1)+'px;top:'+cy.toFixed(1)+'px">相机 0°</span>';
   }
   layer.innerHTML=html;
   layer.onclick=e=>{
     const btn=e.target.closest('button[data-do^="rigSel"]');if(!btn)return;
     e.stopPropagation();
     rigState.selected=+btn.dataset.do.slice(6);
     syncLights();
     if(rigState.detached)renderRigModal();
     else if(page===6)panel(false);
   };
 }

 function renderOnce(){
   if(!renderer||!scene||!camera||!hostEl)return;
   const w=Math.max(100,hostEl.clientWidth),h=Math.max(100,hostEl.clientHeight);
   if(activeCanvas.width!==Math.round(w*devicePixelRatio)||activeCanvas.height!==Math.round(h*devicePixelRatio)){
     renderer.setSize(w,h,false);
     camera.aspect=w/h;camera.updateProjectionMatrix();
   }
   hostEl.parentElement?.classList.toggle('photoFrame',!!framed());
   if(framed()){
     const aspect=rigState.floorProfile.aspect;
     const width=Math.min(w,h*aspect),height=width/aspect;
     renderer.setViewport((w-width)/2,(h-height)/2,width,height);
     try{renderer.render(scene,photoCamera(THREE,aspect))}
     finally{renderer.setViewport(0,0,w,h)}
     return;
   }
   updateCamera();
   renderer.render(scene,camera);
   syncLabels(w,h);
 }

 function syncLights(){
   if(!THREE||!lightGroup)return;
   if(syncRaf){cancelAnimationFrame(syncRaf);syncRaf=0}
   syncSubject();
   setMaterials(roomGroup,subject,hemiLight,renderer,outdoorMode?null:rigState.floorProfile,outdoorMode?null:rigState.backdrop);
   if(!outdoorMode)roomGroup.userData.guides.forEach(o=>o.visible=!framed());
   if(liveCacheSubject!==subject){
     disposeTree(lightGroup);lightGroup.clear();
     liveRigCache=[];liveCacheSubject=subject;
   }
   const sel=clamp(rigState.selected,0,rigState.lights.length-1);
   const envKey=JSON.stringify([
     outdoorMode,!!framed(),rigState.floorEnabled!==false,!!rigState.turnHead,rigState.lights.length,
     rigState.floorProfile?.floor??null,rigState.floorProfile?.wall??null,rigState.floorProfile?.wallShift??null
   ]);
   const nextCache=[];
   pickables=[];labelAnchors=[];
   rigState.lights.forEach((L,i)=>{
     const isSel=i===sel,muted=mutedPreview.has(L);
     const key=envKey+'|'+JSON.stringify([
       i,isSel,muted,shadowBudget(rigState.lights.length,i),
       L.role,L.returnSide,L.returnMix,L.returnHeight,L.returnAngle,
       L.dist,L.aimY,L.headYaw,L.headPitch,L.headRoll,
       L.angle,L.height,L.ev,L.hex,L.modifier,L.soft,L.isRgb,L.label
     ]);
     let entry=liveRigCache[i];
     if(entry&&entry.key===key){
       nextCache[i]=entry;
     }else{
       const group=buildLightRig(THREE,L,i,isSel);
       entry={key,group,spot:group.userData.spot,pickables:group.userData.pickables,anchor:group.userData.anchor};
       nextCache[i]=entry;
     }
     if(entry.pickables.length)pickables.push(...entry.pickables);
     if(entry.anchor)labelAnchors.push(entry.anchor);
   });
   for(let i=0;i<liveRigCache.length;i++){
     const old=liveRigCache[i];
     if(old&&old!==nextCache[i]){lightGroup.remove(old.group);disposeTree(old.group)}
   }
   for(let i=0;i<nextCache.length;i++){
     const cur=nextCache[i];
     if(cur.group.parent!==lightGroup)lightGroup.add(cur.group);
   }
   liveRigCache=nextCache;
   const spots=nextCache.map(q=>q.spot).filter(s=>s&&s.userData.kind);
   if(probeLight)updateLightProbe(THREE,probeLight,outdoorMode?[]:spots);
   const profile=outdoorMode?null:deepReview.applied(true)?.reflection?.profile;
   if(profile||roomGroup.userData.receivers){
     receiverLight(roomGroup,subject,spots,profile);
   }
   renderOnce();
 }
 function scheduleSyncLights(){
   if(syncRaf)return;
   syncRaf=requestAnimationFrame(()=>{syncRaf=0;syncLights()});
 }

 function setOutdoor(on){
   if(on)rigState.photoFrame=false;
   if(outdoorMode===!!on)return;
   outdoorMode=!!on;
   if(!scene||!THREE)return;
   environment(THREE,scene,roomGroup,hemiLight,outdoorMode);
   if(renderer){scene.environment=studioEnv(THREE,renderer,outdoorMode);scene.environmentIntensity=outdoorMode?.52:.24}
   syncLights();
 }
 function setPreset(mode){
   const p=presets[mode];
   if(!p)return;
   rigState.photoFrame=false;
   rigState.view={mode,yaw:p.yaw,pitch:p.pitch};
   camDist=p.dist;camTargetX=0;camTargetY=p.ty;camTargetZ=0;
   renderOnce();
 }
 function applySceneMode(){setOutdoor(rigState.sceneMode==='outdoor')}

 async function mount(container){
   if(!container||!available())return false;
   const T=await ensureThree();
   if(!scene){
     scene=new T.Scene();

     camera=new T.PerspectiveCamera(40,1,.1,30);
     // 极低环境底光，确保影棚灯光主次和阴影立体感分明
     hemiLight=new T.HemisphereLight();
     scene.add(hemiLight);
     probeLight=new T.LightProbe();
     scene.add(probeLight);
     roomGroup=buildStudioRoom(T,true);
     environment(T,scene,roomGroup,hemiLight,rigState.sceneMode==='outdoor');
     scene.add(roomGroup);
     syncSubject();
     lightGroup=new T.Group();
     scene.add(lightGroup);
   }
   if(!renderer){
     renderer=new T.WebGLRenderer({antialias:true,alpha:false,preserveDrawingBuffer:true});
     renderer.setPixelRatio(Math.min(2,window.devicePixelRatio||1));
     configure(renderer);
     activeCanvas=renderer.domElement;
     activeCanvas.className='studio3d-canvas';
   }
   if(scene&&renderer){scene.environment=studioEnv(T,renderer,outdoorMode);scene.environmentIntensity=outdoorMode?.52:.24}
   hostEl=container;
   container.replaceChildren(activeCanvas);
   bindEvents(activeCanvas);
   syncLights();
   return true;
 }

 function bindEvents(canvas){
   if(canvas._bound)return;
   canvas._bound=true;
   const ray=new THREE.Raycaster();
   const hitPt=new THREE.Vector3();
   let drag=null;
   canvas.oncontextmenu=e=>e.preventDefault();
   const getNdc=e=>{
     const r=canvas.getBoundingClientRect();
     return new THREE.Vector2(((e.clientX-r.left)/r.width)*2-1,-((e.clientY-r.top)/r.height)*2+1);
   };
   const syncUiSliders=L=>{
     syncFocusControls(L,rigState.selected);
     const a=$('vangle'),ia=sheet.querySelector('[data-key="angle"]');
     if(a&&ia){a.textContent=L.angle+'°';ia.value=L.angle;ia.style.setProperty('--v',100*(L.angle+180)/360+'%')}
     const h=$('vheight'),ih=sheet.querySelector('[data-key="height"]');
     if(h&&ih){h.textContent=L.height+'°';ih.value=L.height;ih.style.setProperty('--v',100*L.height/75+'%')}
     const rfa=$('rfVangle'),rfia=document.querySelector('[data-rf="angle"]');
     if(rfa&&rfia){rfa.textContent=(L.angle>0?'+':'')+L.angle+'°';rfia.value=L.angle;rfia.style.setProperty('--v',100*(L.angle+180)/360+'%')}
     const rfh=$('rfVheight'),rfih=document.querySelector('[data-rf="height"]');
     if(rfh&&rfih){rfh.textContent=L.height+'°';rfih.value=L.height;rfih.style.setProperty('--v',100*L.height/75+'%')}
     if($('rig3dHud')){
       $('rig3dHud').textContent=rigHud(L,rigState.selected)+' · 距 '+lightDistance(L,rigState.selected).toFixed(2)+'m';
     }
   };
   function dialHit(e){
     const rect=rigState.turnHead&&hostEl?.parentElement?.querySelector('.head-dial')?.getBoundingClientRect();
     if(!rect)return null;
     const r=rect.width/2,x=rect.left+r,y=rect.top+r,dx=e.clientX-x,dy=e.clientY-y;
     const distance=Math.hypot(dx,dy);
     if(distance>r+10)return null;
     const l=rigState.lights[rigState.selected];
     return distance>=r-9
       ?{type:'roll',x,y,last:Math.atan2(dy,dx),angle:headAngle(l,'headRoll')}
       :{type:'aim',x0:e.clientX,y0:e.clientY,yaw:headAngle(l,'headYaw'),pitch:headAngle(l,'headPitch')};
   }
   canvas.onpointerdown=e=>{
     if(framed())return;
     canvas.setPointerCapture(e.pointerId);
     // 右键或中键拖动：平移 3D 视口中心（与 Blender/C4D 一致）
     if(e.button===2||e.button===1){
       drag={type:'pan',x0:e.clientX,y0:e.clientY,tx0:camTargetX,ty0:camTargetY,tz0:camTargetZ};
       return;
     }
     drag=dialHit(e);
     if(drag)return;
     ray.setFromCamera(getNdc(e),camera);
     const hits=ray.intersectObjects(pickables,false);
     if(hits.length){
       // 优先命中 Gizmo 轴（y 绿箭头 > xz 红环 > 灯头球）
       const picked=hits.find(h=>h.object.userData.gizmo==='y')||hits.find(h=>h.object.userData.gizmo==='xz')||hits[0];
       const idx=picked.object.userData.lightIdx;
       const giz=picked.object.userData.gizmo||(e.shiftKey?'y':'xz');
       if(idx!==rigState.selected){
         rigState.selected=idx;
         syncLights();
         if(rigState.detached)renderRigModal(true);
         else if(page===6)panel(false);
       }
       const L=rigState.lights[rigState.selected];
       if(rigState.turnHead){
         drag={type:'aim',x0:e.clientX,y0:e.clientY,yaw:headAngle(L,'headYaw'),pitch:headAngle(L,'headPitch')};
         return;
       }
       const d0=lightDistance(L,idx);
       const a0=L.angle*Math.PI/180,e0=L.height*Math.PI/180,h0=d0*Math.cos(e0);
       const wx0=h0*Math.sin(a0),wz0=h0*Math.cos(a0);
       const wy0=clamp(1.18+d0*Math.sin(e0),.30,2.85);
       const plane=new THREE.Plane(new THREE.Vector3(0,1,0),-wy0);
       // 记录初始射线落点与灯头中心的偏移，彻底消除起手跳变
       let offX=0,offZ=0;
       if(Math.abs(ray.ray.direction.y)>.08&&ray.ray.intersectPlane(plane,hitPt)&&hitPt.length()<8){
         offX=wx0-hitPt.x;offZ=wz0-hitPt.z;
       }
       drag={type:giz==='y'?'gizmo-y':'gizmo-xz',x0:e.clientX,y0:e.clientY,el0:L.height,dist0:d0,plane,offX,offZ,lastX:wx0,lastZ:wz0};
     }else{
       drag={type:'orbit',x0:e.clientX,y0:e.clientY,yaw0:rigState.view.yaw,pitch0:rigState.view.pitch};
     }
   };
   canvas.onpointermove=e=>{
     if(!drag||!canvas.hasPointerCapture(e.pointerId)){
       const dial=dialHit(e);
       if(dial){canvas.style.cursor=dial.type==='roll'?'grab':'crosshair';return}
       // 悬停提示光标
       ray.setFromCamera(getNdc(e),camera);
       const hits=ray.intersectObjects(pickables,false);
       if(hits.some(h=>h.object.userData.gizmo==='y'))canvas.style.cursor='ns-resize';
       else if(hits.length)canvas.style.cursor='move';
       else canvas.style.cursor='grab';
       return;
     }
     if(drag.type==='orbit'){
       rigState.view.yaw=round(drag.yaw0-(e.clientX-drag.x0)*.65);
       rigState.view.pitch=clamp(round(drag.pitch0+(e.clientY-drag.y0)*.45),4,85);
       rigState.view.mode='custom';
       renderOnce();
       return;
     }
     if(drag.type==='pan'){
       const yaw=rigState.view.yaw*Math.PI/180,sp=camDist*.0022;
       const dx=-(e.clientX-drag.x0)*sp,dy=(e.clientY-drag.y0)*sp;
       camTargetX=clamp(drag.tx0+dx*Math.cos(yaw),-2.5,2.5);
       camTargetZ=clamp(drag.tz0-dx*Math.sin(yaw),-2.5,2.5);
       camTargetY=clamp(drag.ty0+dy,.3,2.5);
       renderOnce();
       return;
     }
     const L=rigState.lights[rigState.selected];
     editHistory.record('rig',true);
     if(drag.type==='aim'||drag.type==='roll'){
       if(drag.type==='aim'){
         setHeadAngle(L,'headYaw',wrapHeadAngle(drag.yaw+(e.clientX-drag.x0)*.65));
         setHeadAngle(L,'headPitch',drag.pitch-(e.clientY-drag.y0)*.65);
       }else{
         const x=e.clientX-drag.x,y=e.clientY-drag.y;
         if(Math.hypot(x,y)<6)return;
         const angle=Math.atan2(y,x);
         drag.angle=wrapHeadAngle(drag.angle+(angle-drag.last)*180/Math.PI);
         drag.last=angle;setHeadAngle(L,'headRoll',drag.angle);
       }
       scheduleSyncLights();syncHeadControls(L);
       return;
     }
     if(drag.type==='gizmo-y'){
       L.height=clamp(round(drag.el0-(e.clientY-drag.y0)*.52),0,75);
     }else{
       // 真 3D 水平平面射线求交（加掠射角保护 + 相机前方校验 + 最大单帧步长，拖到边缘绝不乱跳翻转！）
       ray.setFromCamera(getNdc(e),camera);
       const dirY=Math.abs(ray.ray.direction.y);
       if(dirY>.10&&ray.ray.intersectPlane(drag.plane,hitPt)){
         const toHit=hitPt.clone().sub(camera.position);
         if(toHit.dot(ray.ray.direction)>0&&hitPt.length()<7.5){
           let tx=hitPt.x+drag.offX,tz=hitPt.z+drag.offZ;
           // 单帧平滑限幅防止边缘跳变
           const stepX=tx-drag.lastX,stepZ=tz-drag.lastZ,stepLen=Math.hypot(stepX,stepZ);
           if(stepLen>.85){tx=drag.lastX+stepX*(.85/stepLen);tz=drag.lastZ+stepZ*(.85/stepLen)}
           const rMax=3.1,rMin=.65,rNow=Math.hypot(tx,tz);
           if(rNow>rMax){tx*=rMax/rNow;tz*=rMax/rNow}
           else if(rNow<rMin&&rNow>1e-4){tx*=rMin/rNow;tz*=rMin/rNow}
           drag.lastX=tx;drag.lastZ=tz;
           const horiz=clamp(Math.hypot(tx,tz),rMin,rMax);
           const ang=round(Math.atan2(tx,tz)*180/Math.PI);
           const ce=Math.max(.26,Math.cos(L.height*Math.PI/180));
           L.angle=clamp(ang,-180,180);
           L.dist=+clamp(horiz/ce,.85,3.2).toFixed(2);
         }
       }
     }
     if(rigState.selected===0){tools.angle=L.angle;tools.height=L.height}
     scheduleSyncLights();
     syncUiSliders(L);
   };
   canvas.onlostpointercapture=()=>{drag=null;if(syncRaf){cancelAnimationFrame(syncRaf);syncRaf=0;syncLights()}};
   canvas.addEventListener('wheel',e=>{
     e.preventDefault();
     if(framed())return;
     camDist=clamp(camDist*Math.exp(e.deltaY*.0012),1.2,7.5);
     renderOnce();
   },{passive:false});
 }

 function snapshot(){return activeCanvas?activeCanvas.toDataURL('image/png'):''}
 return {available,openReview,mount,syncLights,renderOnce,setPreset,setOutdoor,applySceneMode,snapshot};
})()
