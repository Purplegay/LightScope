// 布光只参考照片。LUT 记录、拟合参数、照片差异分开陈述。
let recipe=null;
const lessonNumber=(n,unit='')=>Number.isFinite(n)?(n>=.05?'+':'')+(Math.abs(n)<.05?0:n).toFixed(1)+unit:'—';
const lessonText=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
function channelLesson(name,pts){
 const value=x=>{
   const i=pts.findIndex(p=>p[0]>=x);
   if(i<0)return pts.at(-1)[1];
   if(!i)return pts[0][1];
   const [a,b]=pts[i-1],[c,d]=pts[i];return b+(d-b)*(x-a)/(c-a);
 };
 const regions=['黑场','暗部','中间调','亮部','白场'];
 const casts={红:['加红','偏青'],绿:['加绿','偏洋红'],蓝:['加蓝','偏黄'],RGB:['提亮','压暗']};
 const read=[0,48,128,208,255].map((x,i)=>{
   const y=round(value(x)),d=y-x;
   return d?regions[i]+casts[name][d>0?0:1]+' '+x+'→'+y:'';
 }).filter(Boolean);
 const turns=pts.filter(([x,y],i)=>i&&i<pts.length-1&&Math.abs(x-y)>2);
 const flips=turns.reduce((n,[x,y],i)=>n+(i&&(y-x)*(turns[i-1][1]-turns[i-1][0])<0?1:0),0);
 return [name+' 曲线 · '+(read.join('，')||'五个采样位置保持不变')+(flips>=3?'。多次跨过对角线，检查双 S 或双倒 S 的过渡。':''),
   '输入→输出  '+pts.map(p=>p.join('→')).join('  ')];
}
// Underline only the visible copy. Reports and handouts keep plain values and units.
function markLesson(text){
 const tokens=/[+−-]?\d+(?:\.\d+)?(?:→\d+)?(?:°|%| EV| 个百分点)?|RGB 复合曲线|RGB 校准|[红绿蓝]原色(?:色相|饱和度)|优化饱和度|自然饱和度|色彩分级|颜色分级|颜色混合器|明度蒙版|点颜色|范围可视化|双倒 S|VisionLOG|白平衡|黑场|白场|高光|中间调|阴影|暗部|亮部|主光|主灯|补光|柔光面|鼻影|眼神光|取色|色相|饱和度|明亮度|曝光|对比度|混合|平衡|提亮|压暗|压低|降低|增加|收窄|抬黑|偏(?:青蓝|青绿|黄绿|洋红|玫红|红|橙|黄|绿|青|蓝|紫)|(?:红|橙|黄|绿|青|蓝|紫|洋红)(?=色|　| · | 曲线)/gu;
 let html='',start=0;
 for(const match of String(text).matchAll(tokens)){
   const term=match[0],numeric=/^[+−\d-]/.test(term);
   html+=lessonText(text.slice(start,match.index))+'<u class="'+(numeric?'amount':'term')+'">'+lessonText(term)+'</u>';
   start=match.index+term.length;
 }
 return html+lessonText(text.slice(start));
}
const signedValue=v=>Number.isFinite(v)?(v>0?'+':'')+v:'—';
// Swatches belong to the screen only. Keep the handout rows as plain text.
function lessonRow(row){
 if(typeof row==='string')return markLesson(row);
 const {text,swatches,description,label}=row;
 const title=description+' · '+swatches.join(' → ');
 const chips=swatches.map(code=>'<i style="background:'+code+'"></i>').join('');
 const badge='<span class="lessonSwatches" role="img" aria-label="'+title+'" title="'+title+'">'+chips+'</span>';
 const lead=label?'<strong style="--channel:'+swatches[0]+'">'+label+'</strong>':'';
 return badge+lead+markLesson(text.slice(label.length));
}
function lessonData(withColors=false){
 const tint=(h,s,l)=>hex(lensReader.rgb((h+360)%360,clamp(s),clamp(l)).map(v=>v*255));
 const stamp=(text,description,swatches,label='')=>withColors?{text,description,swatches,label}:text;
 const channel=(text,i,label)=>stamp(text,'混色通道 · '+label,[tint(lensReader.hues[i],.82,.55)],label);
 const sample=p=>tint(p.SrcHue*60,p.SrcSat,p.SrcLum);
 const meanColor=c=>tint(c.h,c.s/100,c.l/100);
 const out=[],ref=currentRef(),pair=stylePair(),a=pair.a,target=pair.b||a,m=recipe?.measured;
 const add=(title,rows)=>out.push({title,rows:rows.filter(Boolean)});
 const plan=acrPlan(),kind=plan.label;
 const basic=Object.entries(plan.basic||{}).filter(([,v])=>Number.isFinite(v));
 const curves=Object.entries(plan.curves||{}),grades=plan.grades||[],fields=plan.hsl,points=plan.points||[];
 const calibration=Object.entries(recipe?.calibration||{});
 const mixer=lensReader.colors.map((label,i)=>({label,i,v:fields?.map(row=>row[i])||[]}))
   .filter(c=>c.v.some(Number.isFinite));
 const basicLine=basic.map(([n,v])=>n+' '+signedValue(v)).join(' · ');
 const hslLine=({label,i,v})=>channel(label+'色　色相 '+signedValue(v[0])+' / 饱和度 '+signedValue(v[1])+' / 明亮度 '+signedValue(v[2]),i,label+'色');
 const gradeLine=(g,i)=>{
   if(!g.some(Number.isFinite))return '';
   const [h,s,l]=g,name=[...lensReader.tones,'全局'][i];
   const text=name+'　色相 '+(Number.isFinite(h)?h+'°':'—')+' · 饱和度 '+(s??'—')+' · 明亮度 '+signedValue(l);
   if(s==null||s!==0&&h==null)return text;
   return stamp(text,name+(s?'分级色 · 中灰示意':' · 不染色'),[tint(h??0,s/100,.55)]);
 };
 const summary=[basicLine];
 if(curves.length){
   const [key,pts]=curves.find(([n])=>n==='RGB')||curves[0];
   const peak=pts.reduce((a,b)=>Math.abs(b[1]-b[0])>Math.abs(a[1]-a[0])?b:a);
   summary.push(key+' 曲线　'+pts.length+' 个节点 · 最大偏移 '+peak.join('→'));
 }
 const strength=c=>Math.max(...c.v.map(v=>Math.abs(v||0)));
 summary.push(...mixer.slice().sort((a,b)=>strength(b)-strength(a)).slice(0,2).map(hslLine));
 const ranked=grades.map((g,i)=>({g,i})).filter(({g})=>g.some(Number.isFinite)).sort((a,b)=>(b.g[1]||0)-(a.g[1]||0));
 if(ranked.length)summary.push(gradeLine(ranked[0].g,ranked[0].i));
 if(points.length){
   const p=points[0];
   summary.push(stamp('点颜色 1　取色 '+round(p.SrcHue*60)+'° · 范围量 '+round(p.RangeAmount*100)+' · 共 '+points.length+' 点','点颜色 1 · 取样色',[sample(p)]));
 }
 if(calibration.length)summary.push('RGB 校准　'+calibration.slice(0,2).map(([k,v])=>k+' '+signedValue(v)).join(' · '));
 if(summary.some(Boolean))add('参数速览 · '+kind,summary);
 const d=target.side,shadow=100*(target.shadow-a.shadow);
 const name=ref?.crop?'参考 B 裁切区域':ref?'参考 B':box?'当前选区':'当前照片';
 const direction=d==null||Math.abs(d)<.2?'左右亮度不足以判向，先看鼻影和眼神光。':
  '画面'+(d>0?'右':'左')+'侧较亮，可从这一侧约 45° 试灯。观察鼻影是否落向另一侧，若背景主导亮度，框选脸部重测。';
 add('前期布光 · 照片线索',[
   name+'的右侧相对左侧 '+lessonNumber(d,' EV')+'，暗部占 '+pct(target.shadow)+'。'+direction,
   ref&&Math.abs(shadow)>=3?'B 的暗部比 A '+(shadow>0?'多':'少')+Math.abs(shadow).toFixed(1)+' 个百分点。若主体和背景相近，'+(shadow>0?'先用黑旗收掉反射光，降低补光。':'先用白板补暗侧，避免抬平鼻影。'):'保持主辅光差，沿同一侧脸颊横跨明暗交界测量过渡。',
   '过渡过窄时把柔光面移近，过宽时移远并补偿曝光。灯位图按 A 估算。'+(ref?.crop?'交换 A/B 后按原图估算灯位，可框选相同区域。':ref?'交换 A/B 可查看参考图的灯位。':'')]);
 const mid=target.median-a.median,high=target.high-a.high,low=target.low-a.low;
 const shift=(x)=>Math.abs(x)<5?'保持':x>0?'提亮':'压低';
 add('明暗与曲线 · 照片判断',[
   plan.palette&&'参考图色调集中，先用基本面板的饱和度压低原色，再调 RGB 亮度曲线和红、绿、蓝通道。想保留更多原片颜色，可将饱和度往 0 调。',
   !plan.palette&&!recipe&&ref&&plan.curves?.RGB&&'建议的 RGB 复合曲线仅修正基本滑块之后的亮度差。先套基本参数，再按节点微调。',
   ref?'灰度 P5 / P50 / P95 从 A 的 '+[a.low,a.median,a.high].join(' / ')+' 到 B 的 '+[target.low,target.median,target.high].join(' / ')+'。同一主体、相近构图时，先'+shift(mid)+'中间调，再'+shift(low)+'阴影、'+shift(high)+'亮部。':'灰度 P5 / P50 / P95 为 '+[a.low,a.median,a.high].join(' / ')+'。导入参考 B 后可比较明暗层次。',
   '在 ACR 中先核对基础配置和白平衡。使用 VisionLOG 灰片时先做一次技术还原，已经还原的照片跳过。用 RGB 复合曲线控制反差，观察高光还剩多少纹理。',
   '试双倒 S 时可对照「优化饱和度」0 和 100，保持曲线节点不变。检查脸颊和嘴唇是否偏色，高光断层则减小邻近节点的斜率变化。']);
 if(m){
   add('灰阶与染色 · LUT 实测',[
    ...m.tones.map(t=>t.name+'明度 '+lessonNumber(t.delta,' 个百分点')+'，'+(t.tint?'偏'+t.tint:'接近中性')+'。'),
    '黑端 '+m.black.toFixed(1)+'%，白端 '+m.white.toFixed(1)+'%，中段反差变化 '+lessonNumber(m.contrast_delta,' 个百分点')+'。抬黑与压暗阴影可以同时出现。先对齐黑白端点，再检查中段。']);
 }
 if(basic.length||curves.length)add('曲线与基础面板 · '+kind,[
    basicLine,...curves.flatMap(([key,pts])=>channelLesson(key,pts)),
    curves.length&&'采样采用节点间线性估计。先检查复合曲线，再逐个打开红、绿、蓝通道。通道会相互抵消，最终偏色以灰阶实测为准。']);
 const rank=[],photoRows=[];
 lensReader.colors.forEach((label,i)=>{
   const a1=a.hsl[i],b=target.hsl[i];
   if(!b||b.share<.003)return;
   if(!ref||!a1||a1.share<.003){
     photoRows.push(stamp(label+' · '+name+' 占 '+pct(b.share)+'，H '+round((b.h+360)%360)+'° / S '+round(b.s)+' / L '+round(b.l)+(ref?'。A 缺少同色样本，先检查服装和场景。':''),name+' · 同色组均值',[meanColor(b)]));return;
   }
   const dh=b.h-a1.h,ds=b.s-a1.s,dl=b.l-a1.l;
   photoRows.push(stamp(label+' · '+pct(a1.share)+' → '+pct(b.share)+'　'+lessonNumber(dh,'°')+' / '+lessonNumber(ds)+' / '+lessonNumber(dl),'同色组均值 · A → B',[meanColor(a1),meanColor(b)]));
   rank.push({label,a1,ds,dl,dh,score:Math.min(a1.share,b.share)*(Math.abs(dh)+Math.abs(ds)+Math.abs(dl))});
 });
 add('八色 HSL · 照片分布',[
   ref?'比较 A → B 同色组均值。依次为面积、色相角差、饱和度差和明度差。样本占比低于 0.3% 时不推方向。':'单图显示颜色占比和平均 H / S / L。',
   ...photoRows,photoRows.length?'先用颜色混合器试方向，再检查同色背景。照片均值受材质和照明影响，不能直接填入滑块。':'彩色样本不足，先检查灰阶。']);
 if(m)add('八色 HSL · LUT 实测',['标准色样的色相偏移角度、饱和度和明度变化百分点。正值分别表示沿色环正向移动、增饱和、提亮。',
   ...m.colors.map((c,i)=>channel(c.name+'　'+lessonNumber(c.hue_delta,'°')+' / '+lessonNumber(c.sat_delta)+' / '+lessonNumber(c.lum_delta),i,c.name))]);
 if(mixer.length)add('颜色混合器 · '+kind,[
   plan.suggested?'这些是保守的试调起点。未列出的颜色缺少共同样本。':'横线表示文件未提供这个滑块。',
   ...mixer.map(hslLine)]);
 if(calibration.length)add('RGB 校准 · '+kind,[
   ...calibration.map(([label,v])=>label+' '+signedValue(v)),
   '校准会影响混合颜色，受相机配置影响。此处列出文件原值。预览仅近似模拟原色和阴影偏色。']);
 if(ranked.length)add('颜色分级 · '+kind,[
   ...grades.map(gradeLine),
   !recipe&&ref&&'高光轮取 224–252 的亮端，过渡色由红绿蓝曲线补偿。建议值按当前 B 与默认 70% 色彩匹配拟合，不含空间重打光。',
   '分别开关阴影、中间调和高光，饱和度为 0 时色相不产生染色。先看中性物体，再调整混合与平衡。']);
 const best=rank.sort((u,v)=>v.score-u.score)[0];
 const pick=best&&Math.max(Math.abs(best.ds),Math.abs(best.dl),Math.abs(best.dh))>=2?
   '优先在 A 取'+best.label+'色样，约 H '+round((best.a1.h+360)%360)+'° / S '+round(best.a1.s)+' / L '+round(best.a1.l)+'。与 B 对照，'+
   [Math.abs(best.dh)>=2?'色相往'+(best.dh>0?'正':'负')+'方向试移':'',Math.abs(best.ds)>=2?best.ds>0?'增加饱和度':'降低饱和度':'',Math.abs(best.dl)>=2?best.dl>0?'提亮':'压暗':''].filter(Boolean).join('，')+'。':
   '没有足够的同色差异支持定量调整。用吸管选主体上的目标颜色，避开纯黑、溢出高光和反光。';
 add('点颜色 · '+(points.length?kind:'选色建议'),[pick,
   !recipe&&best&&Math.max(Math.abs(best.ds),Math.abs(best.dl),Math.abs(best.dh))>=2&&'点颜色备选偏移　色相 '+signedValue(clamp(round(best.dh*100/120),-35,35))+' / 饱和度 '+signedValue(clamp(round(best.ds*50/Math.max(best.a1.s,1)),-35,35))+' / 明亮度 '+signedValue(clamp(round(best.dl*2),-35,35))+'。按同色样本差异估算，只在颜色混合器误选背景时单独试用。',
   ...points.flatMap((p,i)=>[
    stamp('点 '+(i+1)+'　取色 H '+round(p.SrcHue*60)+'° / S '+round(p.SrcSat*100)+' / L '+round(p.SrcLum*100)+'，范围量 '+round(p.RangeAmount*100)+'。','点 '+(i+1)+' · 取样色',[sample(p)]),
    '偏移 H / S / L　'+[p.HueShift,p.SatScale,p.LumScale].map(v=>lessonNumber(v*100)).join(' / ')+'（文件值 × 100）',
    ...lensReader.ranges.map((k,j)=>['色相','饱和度','明亮度'][j]+'范围　'+'主范围 '+round(p[k][1]*100)+'–'+round(p[k][2]*100)+' · 过渡至 '+round(p[k][0]*100)+'–'+round(p[k][3]*100))]),
   points.length?'范围为文件归一值 × 100。主范围内完整生效，往两端逐渐减弱。':'',
   '开启范围可视化，先收窄明亮度，再排除低饱和区域。若肤色和衣服仍一起变化，改用人物或画笔蒙版限制区域。']);
 add('复核 · 区分光线与后期',[
   '固定白平衡和曝光，分开切换曲线、颜色混合器和点颜色。若鼻影方向或边缘宽度不同，回到灯位与柔光面积，不要继续加重全局曲线。',
   '若只想改变过渡带，可在 PS 以明度蒙版限制曲线，黑笔排除五官和背景。对比暗部面积、高光纹理和肤色，逐层降低不透明度检查。']);
 return out;
}

function lensNote(){
 if(!recipe)return '导入 LUTLens 的 analysis.json、CUBE、VLT 或 XMP，可在照片判断之外查看文件证据。';
 const r=recipe,items=[r.name,r.source];
 if(r.spaces)items.push(r.spaces.join(' → '));
 if(Number.isFinite(r.p95))items.push('拟合 P95 '+r.p95.toFixed(2)+'%（模型验证）');
 if(r.raw)items.push('直接测编码值。未知输入输出色彩空间，不自动转换 Log。');
 if(r.xmp)items.push('仅解读支持的全局参数，不含局部蒙版和 Profile 渲染。');
 if(!r.raw&&!r.xmp&&!r.measured)items.push('仅有拟合参数，未提供原 LUT 实测。');
 items.push('文件只用于讲解，迁移预览仍按参考照片匹配。');
 return items.join(' · ');
}
function lessonPanel(){
 const data=lessonData(true);
 return '<section class="lesson"><div class="grid"><h3>复现步骤</h3>'+
  (recipe?htmlBtn('移除风格文件','forgetLens'):'')+htmlBtn('导出讲义','handout')+'</div><p class="sourceNote">'+lessonText(lensNote())+'</p>'+
  ((recipe||currentRef())?htmlBtn('ACR 参数与效果预览','acrPreview'):'')+data.map(({title,rows},i)=>'<details '+(i===0?'open':'')+(title.startsWith('参数速览')?' class="numbers"':'')+'><summary><b>'+String(i+1).padStart(2,'0')+'</b>'+markLesson(title)+'</summary>'+
  rows.map(row=>'<p>'+lessonRow(row)+'</p>').join('')+'</details>').join('')+'</section>';
}
function handout(){
 const lines=['光谱暗房 · 复现教学','当前 A　'+photos[active].name+(box?'（选区）':''),currentRef()?'参考 B　'+currentRef().name+(currentRef().crop?'（已裁切）':''):'单图分析',lensNote()];
 const review=deepReview.summary(false);
 if(review?.applied)lines.push('深度复核 · '+review.source+' · 可信度 '+review.confidence,review.evidence,review.limitations);
 if(review?.applied)for(const q of review.local||[])if(q.guard)lines.push(q.name+' · 目标 '+hex(q.goal)+' · 复核渲染 '+(q.rgb?hex(q.rgb):'样本不足'));
 for(const {title,rows} of lessonData())lines.push('',title,...rows);
 download('光谱暗房-复现讲义.txt','\uFEFF'+lines.join('\r\n'),'text/plain;charset=utf-8');
}
async function readLens(f){
 if(!f||frozen)return;
 frozen=true;
 try{
   if(f.size>(/\.(vlt|cube)$/i.test(f.name)?32:8)*1024*1024)throw Error('超出文件上限，LUT 最大 32 MB，JSON / XMP 最大 8 MB');
   const next=lensReader.parse(await f.text(),f.name);
   recipe={...next,name:f.name};change(4);toast('已解读 '+next.source);
 }catch(e){toast('导入失败，保留原分析。'+(e instanceof SyntaxError||e instanceof TypeError?'请检查文件格式':e.message))}
 finally{frozen=false}
}
$('lens').onchange=e=>{readLens(e.target.files[0]);e.target.value=''};
