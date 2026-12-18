using System.Security.Cryptography;
using System.Text;
namespace LightScope;

sealed record Reading(string Name,string Source,string Key,Int32Rect Box,int[] Levels,double Dark,double Bright,
    Color Shadow,Color Mid,Color Light,double Texture,string Gradient,string PlacementInfo,string Candidate,double Error,double Gap,string Sample)
{
    public static string KeyOf(Photo p)=>p.W+"x"+p.H+"-"+Convert.ToHexString(SHA256.HashData(p.Bgr));

    public static Reading Measure(Study s,string sample=""){
        Photo p=s.Local;
        int[] levels=new[]{.01,.10,.5,.90,.99}.Select(p.Quantile).ToArray();
        var low=new Band();var high=new Band();var mid=new Band();
        var codes=Optics.Codes(p);
        var blur=Optics.Blur(codes,p.W,p.H,2);
        double texture=0,x=0,y=0;
        int dark=0,bright=0;
        for(int i=0;i<codes.Length;i++){
            int v=codes[i];if(v<48)dark++;if(v>=208)bright++;
            var c=p.Pixel(i);
            var band=v<=levels[1]?low:v>=levels[3]?high:mid;
            band.Add(c.R,c.G,c.B);
            texture+=Math.Abs(v-blur[i]);
            x+=(i%p.W/(p.W-1d)-.5)*v;
            y+=(i/p.W/(p.H-1d)-.5)*v;
        }
        x=12*x/codes.Length;y=12*y/codes.Length;
        string side=Math.Sqrt(x*x+y*y)<12?"分布较均衡":(x,y) switch{
            _ when Math.Abs(x)>2*Math.Abs(y)=>x>0?"右":"左",
            _ when Math.Abs(y)>2*Math.Abs(x)=>y>0?"下":"上",
            _=>(x>0?"右":"左")+(y>0?"下":"上")};
        var first=s.Ranked[0];
        return new(s.Full.Name,s.Full.Info,KeyOf(s.Full),s.Area,levels,(double)dark/codes.Length,(double)bright/codes.Length,
            low.Mean,mid.N==0?low.Mean:mid.Mean,high.N==0?low.Mean:high.Mean,texture/codes.Length,side,Placement.LightZones(p),first.Name,first.Error,s.Ranked[1].Error-first.Error,sample);
    }
    public string Details()=>$"{Name}   ({Box.X},{Box.Y}) {Box.Width}×{Box.Height} px   {Source}\n"+
        $"P1/10/50/90/99   {string.Join(" / ",Levels)}    深暗 {Dark:P1}    高亮 {Bright:P1}\n"+
        $"暗 {Band.Hex(Shadow)}   中 {Band.Hex(Mid)}   亮 {Band.Hex(Light)}\n"+
        $"中间色 {Lab.From(Mid)}    高频 {Texture:F2}    亮度偏向 {Gradient}\n"+
        $"{PlacementInfo}\n首位 {Candidate}   误差 {Error:F1}   与次位差 {Gap:F1}   {(Error>15||Gap<2?"低区分度":"仅作候选")}\n"+Sample;
}

sealed class Portfolio
{
    public readonly List<(string Path,Reading Data)> Items=[];
    public readonly List<string> Skipped=[];
    public static Portfolio Load(string[] paths){
        var group=new Portfolio();
        var keys=new HashSet<string>();
        foreach(string path in paths){
            try{
                var p=Photo.Read(path);
                var study=Study.Create(p,Optics.Paper(p));
                var entry=Reading.Measure(study);
                if(keys.Add(entry.Key))group.Items.Add((path,entry));
                else group.Skipped.Add(p.Name+" · 重复像素");
            }catch(Exception ex){group.Skipped.Add(Path.GetFileName(path)+" · "+ex.Message);}
        }
        return group;
    }

    public string Summary(){
        var data=Items.Select(e=>e.Data).ToArray();
        if(data.Length<2)return "至少需要两张不同的有效照片。";
        string Spread(Func<Reading,double> get,string format="F1"){
            var a=data.Select(get).Order().ToArray();
            double median=(a[(a.Length-1)/2]+a[a.Length/2])/2;
            return median.ToString(format)+"  ["+a[0].ToString(format)+" – "+a[^1].ToString(format)+"]";
        }
        string Vote(Func<Reading,string> key){
            var ordered=data.GroupBy(key).OrderByDescending(g=>g.Count());
            return string.Join("，",ordered.Select(g=>$"{g.Key} {g.Count()}/{data.Length}"));
        }
        return $"有效 {data.Length} 张，跳过 {Skipped.Count} 张。每张等权，中位数 [最小 – 最大]。\n"+
            $"中位亮度  {Spread(r=>r.Levels[2])}\n暗部占比  {Spread(r=>r.Dark,"P1")}\n高亮占比  {Spread(r=>r.Bright,"P1")}\n"+
            $"中间色 a*  {Spread(r=>Lab.From(r.Mid).A)}\n中间色 b*  {Spread(r=>Lab.From(r.Mid).B)}\n"+
            $"高频均差  {Spread(r=>r.Texture,"F2")}\n中间色黄蓝  {Vote(r=>Lab.From(r.Mid).Bias)}\n"+
            $"亮度偏向  {Vote(r=>r.Gradient)}\n曲线首位  {Vote(r=>r.Error>15||r.Gap<2?"难区分":r.Candidate)}\n"+
            "统计仅限本组。布景、服装、裁切、压缩和曝光都可能影响结果。";
    }
    public string Text()=>Summary()+"\n\n"+string.Join("\n\n",Items.Select(p=>p.Data.Details()))+
        "\n\n跳过\n"+string.Join("\n",Skipped)+"\n\n暗部指亮度码值小于 48，高亮为 208 及以上。暗、中、亮平均色按每图 P10 和 P90 划分。亮度偏向是线性平面拟合的上升方向，不能确定灯位。高频均差为 5×5 平滑前后平均绝对差，尺寸不同时谨慎比较。";
    public static int Run(string[] args){
        try{
            var group=Load(args.Skip(2).ToArray());
            using var report=new StreamWriter(new FileStream(args[1],FileMode.CreateNew),new UTF8Encoding(true));
            report.Write(group.Text());
            return group.Items.Count<2?2:0;
        }catch(Exception e){Console.Error.WriteLine(e.Message);return 1;}
    }
}
