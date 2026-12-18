// Deterministic transfer regressions. Run with node shared/transfer-check.cjs.
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),assert=require('node:assert/strict');
class ImageData {
 constructor(width,height){this.width=width;this.height=height;this.data=new Uint8ClampedArray(width*height*4)}
}
const {prepare,engine}=vm.runInNewContext(['compute.js','transfer.js'].map(f=>fs.readFileSync(path.join(__dirname,f),'utf8')).join('\n')+'\n;({prepare,engine:colorTransfer})',{ImageData});
function strip(colors,repeat=32){
 const img=new ImageData(colors.length,repeat);
 for(let i=0;i<colors.length*repeat;i++)img.data.set([...colors[i%colors.length],255],4*i);
 return img;
}
const pixels=(img)=>Array.from({length:img.width},(_,x)=>Array.from(img.data.slice(x*4,x*4+3)));
const gray=x=>[x,x,x],profile=img=>engine.profile(img);
const transfer=(a,refs,strength=100,tone=0)=>engine.render(prepare(a),engine.fit(profile(a),refs.map(profile)),strength,tone);
const neutral=strip([214,228,236,241,246,249].map(gray));
const b=strip([[251,208,196],[252,221,222],[252,229,236],[253,237,245],[252,244,248],[252,248,249]]);
const trend=pixels(transfer(neutral,[b])).map(([,g,b])=>b-g);
console.log('highlights B-G',trend);
const cold=strip([[105,131,158],[162,122,95]]),target=strip([[89,132,174],[174,120,76]]);
console.log('clusters',pixels(transfer(cold,[target])));
const skin=strip([[200,148,116],[240,115,26]]),bg=strip([[202,148,120],[230,122,44]]);
console.log('skin',pixels(transfer(skin,[bg])),profile(skin).groups.map(g=>g[4].n).filter(Boolean));
const ramp=strip(Array.from({length:256},(_,i)=>gray(i)));
assert.deepEqual(transfer(ramp,[ramp],100,100).data,ramp.data);
assert.deepEqual(transfer(neutral,[b],0,0).data,neutral.data);
assert.deepEqual(transfer(b,[b],100,100).data,b.data);
assert.ok(trend[0]<0&&trend[3]>=6&&trend[3]>trend[4]&&trend[4]>trend[5]&&trend[5]<=2);
assert.ok(trend[0]<=-8);
assert.deepEqual(transfer(cold,[cold],100,100).data,cold.data);
const [[cr,cg,cb],[wr,wg,wb]]=pixels(transfer(cold,[target]));
assert.ok(cb>158&&cr<105&&wr>162&&wb<95);
const [[sr,sg,sb],[br,bgGreen,bb]]=pixels(transfer(skin,[bg]));
assert.ok(sr>=200&&sb>116&&br<240&&bb>26);
const control=strip([[200,148,116],[240,115,26]]);
assert.equal(profile(control).groups.reduce((v,g)=>v+g[4].n,0),32);
const zeroes=new Uint8Array(2);
engine.rememberSkin(control,{w:2,h:1,rect:[0,0,2,32],masks:[null,null,zeroes,zeroes]});
assert.equal(profile(control).groups.reduce((v,g)=>v+g[4].n,0),0);
const flat=strip([[130,130,130]]),flatTarget=strip([[120,131,145]]);
assert.deepEqual(transfer(flat,[flat],100,100).data,flat.data);
assert.ok(pixels(transfer(flat,[flatTarget]))[0][2]>130);
const tint=strip([[134,132,105]],300);
assert.deepEqual(transfer(flat,[tint,flatTarget],100,100).data,transfer(flat,[flatTarget,strip([[134,132,105]],1)],100,100).data);
assert.equal(engine.profile(skin,[0,0,1,1]).count,1);
assert.equal(profile(skin).count,64);
const result=engine.fit(profile(ramp),[profile(b)]);
assert.ok(result.rgb.some((c,i)=>c[220]!==result.rgb[0][220]));
const colored=strip(Array.from({length:256},(_,v)=>[Math.min(255,v+5),v,Math.max(0,Math.min(255,v+Math.round(6*Math.sin(v/20))))]));
const smooth=pixels(transfer(ramp,[colored],100,100));
for(const [i,c] of smooth.entries())if(i)assert.ok(c.every((v,k)=>Math.abs(v-smooth[i-1][k])<=3));
console.log('PASS highlights, warm/cool, skin, segmentation, RGB fit, identity, equal references, ROI, smooth ramp');
const live=prepare(neutral),config=engine.fit(profile(neutral),[profile(b)]);
const start=engine.render(live,config,70,65);
engine.render(live,config,20,50);
assert.deepEqual(engine.render(live,config,70,65).data,start.data);
assert.deepEqual(engine.render(live,config,0,0).data,neutral.data);
assert.deepEqual(engine.render(live,engine.fit(profile(neutral),[profile(neutral)]),70,65).data,neutral.data);
console.log('PASS slider repeatability and cache invalidation');

// Identical source values must be allowed to diverge for clothing vs background.
const same=strip([gray(130),gray(130)]),separate=strip([[116,130,151],[144,130,109]]);
const empty=new Uint8Array(2),back=Uint8Array.of(255,0),clothes=Uint8Array.of(0,255);
for(const img of [same,separate])engine.rememberSkin(img,{w:2,h:1,rect:[0,0,2,32],masks:[back,empty,empty,empty,clothes]});
const [wall,coat]=pixels(transfer(same,[separate]));
assert.ok(wall[2]>wall[0]&&coat[2]<coat[0]);
const transition=strip([[216,191,177],[227,201,183],[235,209,191],[244,218,200],[229,229,237],[239,239,247],[245,245,253],[250,250,255]]);
const sourceGray=strip(Array.from(prepare(transition).k.slice(0,8),gray));
const run=vm.runInNewContext(['compute.js','transfer.js','lens.js','acr.js'].map(f=>fs.readFileSync(path.join(__dirname,f),'utf8')).join('\n')+
  '\n;(img,b)=>{const basic={},curves={},grades=[];photo=prepare(img);info=analyze(photo);const ref={img:b,stats:analyze(prepare(b))};matchTones(basic,curves,ref);fitPhotoColor(ref,basic,curves,grades);return {out:renderAcr(img,{basic,curves,grades},"all"),curves,grades}}',{ImageData,box:null,photo:null,info:null});
const {out,curves,grades}=run(sourceGray,transition);
const bgDiff=img=>pixels(img).map(([,g,b])=>b-g);
for(const delta of [bgDiff(out),bgDiff(transfer(sourceGray,[transition],70,65))])assert.ok(delta[1]<-4&&delta[5]>2);
for(const pts of Object.values(curves))assert.ok(pts.every(([x,y],i)=>!i||x>pts[i-1][0]&&y>=pts[i-1][1]));
assert.ok(grades[2][0]>=190&&grades[2][0]<=270);
console.log('PASS separate clothing/background and warm transition to cool highlights in ACR',bgDiff(out));
