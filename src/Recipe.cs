using System.IO.Compression;
using System.Text;
namespace LightScope;

sealed class Recipe(Study study,Point a,Point b,Profile profile,Residual? difference=null)
{
    public static readonly string[] Masks=["选区亮面","选区暗面","中间调","交界过渡","局部红润","外围暗部","提亮残差","压暗残差"];
    Photo Target=>study.Local;
    int Q(double q)=>Target.Quantile(q);
    static double Ease(double v){
        v=Math.Clamp(v,0,1);
        return v*v*(3-2*v);
    }
    public BitmapSource Mask(int type){
        var p=study.Full;
        if(type>=6 && difference!=null)return difference.Map(p,type==6);
        var box=study.Area;
        var pixels=new byte[p.W*p.H];
        int low=Q(.12),high=Q(.9),mid=Q(.5);
        var direction=b-a;
        double len=Math.Max(direction.Length,1);
        direction/=len;
        double feather=Math.Max(1,Math.Min(box.Width,box.Height)*.12);
        double radius=Math.Max(3,profile.Width??len*.3);
        double pivot=0;
        double target=(profile.Light[0]+profile.Light[^1])/2;
        if(profile.Width!=null){
            for(int j=1;j<profile.Light.Length;j++)
                if((profile.Light[j]-target)*(profile.Light[0]-target)<=0){pivot=j*len/(profile.Light.Length-1);break;}
        }else pivot=len*.5;

        Parallel.For(0,p.H,y=>{
            for(int x=0;x<p.W;x++){
                int i=y*p.W+x;
                double edge=Math.Min(Math.Min(x-box.X,box.X+box.Width-1-x),Math.Min(y-box.Y,box.Y+box.Height-1-y));
                double roi=box.Width==p.W && box.Height==p.H?1:Ease(edge/feather);
                if(roi==0 && type!=5)continue;
                int code=Photo.Encode(p.Y[i]);
                double light=Ease((code-mid)/(double)Math.Max(high-mid,6));
                double shadow=Ease((mid-code)/(double)Math.Max(mid-low,6));
                double middle=1-light-shadow;
                var q=new Point(x,y)-a;
                double along=Vector.Multiply(direction,q)-pivot,across=Vector.CrossProduct(direction,q);
                var c=p.Pixel(i);
                double red=Ease((c.R-2*c.G+c.B-6)/32d)*Ease((c.R-c.G-6)/35d);
                double value=type switch{
                    0=>light*roi,
                    1=>shadow*roi,
                    2=>middle*roi,
                    3=>roi*Math.Exp(-2*(along*along+across*across*.36)/(radius*radius)),
                    4=>roi*red*(1-shadow),
                    5=>(1-roi)*(1-Ease(code/(double)Math.Max(40,mid))),
                    _=>0
                };
                pixels[i]=(byte)Math.Round(255*value);
            }
        });
        var bitmap=BitmapSource.Create(p.W,p.H,96,96,PixelFormats.Gray8,null,pixels,p.W);
        bitmap.Freeze();return bitmap;
    }
    public int[] Gentle(){
        var first=study.Ranked[0];
        double strength=first.Error>15 || Q(.99)-Q(.01)<40?0:study.Ranked[1].Error-first.Error<2?.35:.6;
        return Model.X.Select((x,i)=>(int)Math.Round(x+(first.Points[i]-x)*strength)).ToArray();
    }
    public string Advice(){
        var direction=profile.Contrast is double d && Math.Abs(d)>.15?(d>0?"B 亮、A 暗":"A 亮、B 暗"):"端点差不明确";
        var width=profile.Width;
        string transition=width.HasValue?
            $"10–90% 宽 {width:F1} px，约为选区宽度的 {width/study.Area.Width:P1}。在交界蒙版用直径约 {Math.Max(2,Math.Round(width.Value))} px 的软笔顺着明暗交界试刷，流量 2–4%。":
            "过渡宽度不可靠。请避开毛发、眼睛和轮廓，缩短采样线。交界蒙版暂按几何中点示意。";
        return $"{direction}。{transition}";
    }
    int[][] Tint(){
        var bands=Target.Bands;
        return Enumerable.Range(0,3).Select(ch=>Model.X.Select((x,i)=>{
            var zone=bands[Band.Index(x)];
            if(i==0||i==8||zone.N<Math.Max(8,Target.Y.Length/500))return x;
            var c=zone.Mean;
            double gray=(c.R+c.G+c.B)/3d;
            double value=ch==0?c.R:ch==1?c.G:c.B;
            return x+(int)Math.Round(Math.Clamp((value-gray)*.2,-9,9));
        }).ToArray()).ToArray();
    }
    public string Guidance(){
        int delta=(int)Math.Clamp(Math.Round((Q(.9)-Q(.1))*.1),4,18);
        string color(int k)=>Band.Hex(profile.Colors[k]);
        int swing=(profile.Colors[0].R-profile.Colors[0].B)-(profile.Colors[^1].R-profile.Colors[^1].B);
        var ranked=study.Ranked;
        return string.Join(Environment.NewLine,new[]{
            "LightScope 1.1   Photoshop 复现建议",
            study.Info+"   ·   分析尺寸 "+study.Full.W+" × "+study.Full.H,
            "实测   P1 / 10 / 50 / 90 / 99",
            "全图   "+Study.Range(study.Full),"选区   "+Study.Range(Target),
            $"A {color(0)} → 中点 {color(profile.Colors.Length/2)} → B {color(profile.Colors.Length-1)}",
            $"A 和 B 的 R−B 差值相差 {swing:+0;-0;0} 级。该指标随亮度变化，不能据此确定色温。",
            Advice(),"","推测   选区分位形状误差，越小越接近等距输入假设",Study.Ranking(ranked),
            ranked[0].Error>15 || Q(.99)-Q(.01)<40?"分布不适合反推，保守版留直线。":
            ranked[1].Error-ranked[0].Error<2?"前两名差距小于 2，先试首选形变的 35%，不作唯一判断。":"先试首选形变的 60%，观察是否丢失质感。",
            "候选 1   "+Study.Nodes(ranked[0]),"候选 2   "+Study.Nodes(ranked[1]),
            "保守版   "+Study.Nodes(new Model("",Gentle(),0,"")),
            "","建议图层顺序   从下往上。所有强度均为试调起点。",
            "01  曲线 · 明度模式。载入 01-gentle.acv 或按保守版节点输入。对照选区 P10、P50、P90，先匹配面部，不用背景定曝光。",
            $"02  压暗 · 曲线 128→{128-delta}，明度模式，20–40%。用选区暗面蒙版，减去眼眶、发丝和已经发黑的区域。暗端低于 {Q(.1)} 时优先检查堵黑。",
            $"03  提亮 · 曲线 128→{128+delta}，明度模式，20–40%。用选区亮面蒙版，保留眼神光和鼻尖的高光细节。",
            "04  过渡 · 新建一提一压两层曲线。用交界过渡蒙版限制组范围，两层各加黑蒙版，软白笔沿形体刷。额头和鼻侧应分别采样。不要把已测宽度直接当成羽化半径。",
            $"05  色彩 · 参照中点 {color(profile.Colors.Length/2)} 取色，纯色填充用颜色模式，先试 3–8%，中间调蒙版限制范围。若肤色偏灰，局部红润蒙版内用色相/饱和度的红色通道试加 3–5，避开嘴唇。",
            "可选替代   03-tint.acv 按选区分段平均色与通道均值差的 20% 偏移，每点最多 9 级。用于相近中性底片，颜色模式从 20% 起试。已有相同色偏时跳过。",
            "06  背景 · 外围暗部蒙版与真实背景选区相交，曲线 64→55，先试 15%。若背景已经够暗，跳过。",
            "","蒙版为参考图位置和亮度生成的草稿，白显黑藏，无人脸识别。选区边缘向内平滑约 12%。全图模式下外围暗部为空。",
            "同构图先对齐尺寸，打开灰度 PNG 全选复制，Alt 单击调整层蒙版缩略图后粘贴。其他构图需在自己的照片上重新取样或重画。只有成片时不能恢复原图层或证明用过蒙版。",
            "ACV 为 RGB 复合曲线。PS 插值与本软件的亮度模拟可能有差异。"
        });
    }
    internal static void WriteCurve(Stream stream,int[] points,int[][]? rgb=null,int[]? axis=null){
        axis??=Model.X;
        void Word(int v){stream.WriteByte((byte)(v>>8));stream.WriteByte((byte)v);}
        Word(4);Word(4);
        for(int channel=0;channel<4;channel++){
            if(channel==0 || rgb!=null){
                var values=channel==0?points:rgb![channel-1];
                Word(values.Length);
                for(int i=0;i<values.Length;i++){Word(values[i]);Word(axis[i]);}
            }else{Word(2);Word(0);Word(0);Word(255);Word(255);}
        }
    }
    public void Export(string file,string measure,int[] selected,int[][]? channels=null){
        using var zip=ZipFile.Open(file,ZipArchiveMode.Create);
        void Save(string name,Action<Stream> write){
            using var stream=zip.CreateEntry(name).Open();
            write(stream);
        }
        Save("PS-复现步骤.txt",s=>s.Write(Encoding.UTF8.GetBytes(Guidance()+"\n\n"+difference?.Summary+"\n"+measure)));
        Save("01-gentle.acv",s=>WriteCurve(s,Gentle()));
        Save("02-selected.cube",s=>Scopes.Lut(s,selected,channels));
        Save("02-selected.acv",s=>WriteCurve(s,selected,channels));
        Save("03-tint.acv",s=>WriteCurve(s,Model.X,Tint()));
        foreach(var candidate in study.Ranked.Take(2))
            Save("候选-"+candidate.Name+".acv",s=>WriteCurve(s,candidate.Points));
        for(int k=0;k<Masks.Length-(difference==null?2:0);k++) Save(Masks[k]+".png",s=>{
            var encoder=new PngBitmapEncoder();encoder.Frames.Add(BitmapFrame.Create(Mask(k)));using var buffer=new MemoryStream();encoder.Save(buffer);buffer.Position=0;buffer.CopyTo(s);
        });
    }
}
