namespace LightScope;

sealed class StyleProfile
{
    public static readonly int[] Axis=Enumerable.Range(0,17).Select(i=>Math.Min(255,16*i)).ToArray();
    public readonly int[] Quantiles=new int[101];
    public readonly Color[] Swatches=new Color[17];
    public readonly double[] Chroma=new double[17],Support=new double[17];
    public string Label="";
    public double EdgeShare,BlueShare,WarmShare;
    public string Highlights="";
    internal static string Gap(int[] hist){
        int pixels=hist.Sum(),bright=hist.Skip(176).Sum();
        string clip=$"近白 ≥250 占 {hist.Skip(250).Sum()/(double)Math.Max(1,pixels):P2}";
        if(bright<Math.Max(200,pixels*.001))return clip+"，高光样本不足";
        // 两侧都有密集亮度样本，才把中间的稀疏段列为疑似缺阶。
        int start=0,end=0;
        double contrast=0;
        for(int i=180;i<=244;i++){
            int left=hist[(i-4)..i].Sum();
            int width=0;
            for(int j=i+3;j<=Math.Min(i+18,251);j++){
                width=j-i;
                int right=hist[j..(j+4)].Sum();
                double flank=Math.Min(left,right)/4d;
                double floor=hist[i..j].Average();
                if(flank<Math.Max(4,bright*.001)||floor>flank*.18)continue;
                double score=width*Math.Pow(1-floor/flank,2)*Math.Log(1+flank);
                if(score>contrast){contrast=score;start=i;end=j-1;}
            }
        }
        return clip+(contrast>0?$"，疑似高光缺阶 {start}–{end}":"，未见明显高光缺阶");
    }
    public static double Median(IEnumerable<double> values){
        var v=values.Order().ToArray();return (v[(v.Length-1)/2]+v[v.Length/2])/2;
    }
    public static double Mix(double[] v,double x){
        double pos=Math.Clamp(x,0,255);
        int i=Math.Min((int)pos/16,15);
        return v[i]+(v[i+1]-v[i])*(pos-Axis[i])/(Axis[i+1]-Axis[i]);
    }
    public static byte Clip(double x)=>(byte)Math.Clamp(Math.Round(x),0,255);

    public static StyleProfile Read(Study study){
        var p=study.Local;
        var result=new StyleProfile{Label=study.Full.Name+"   "+study.Info};
        for(int i=0;i<=100;i++)result.Quantiles[i]=p.Quantile(Math.Max(.0000001,i/100d));
        result.Highlights=Gap(p.Histogram);
        var codes=Optics.Codes(p);
        var blurred=Optics.Blur(codes,p.W,p.H,1);
        var r=new double[17];var g=new double[17];var b=new double[17];
        int edges=0,blue=0,warm=0;
        for(int i=0;i<codes.Length;i++){
            var c=p.Pixel(i);
            int v=codes[i];
            int index=(v+8)/16;
            r[index]+=c.R;g[index]+=c.G;b[index]+=c.B;
            result.Support[index]++;
            var lab=Lab.From(c);
            result.Chroma[index]+=Math.Sqrt(lab.A*lab.A+lab.B*lab.B);
            if(i<p.W+1||i>=codes.Length-p.W-1||i%p.W==0||i%p.W==p.W-1)continue;
            int rise=Math.Max(Math.Abs(blurred[i-1]-blurred[i+1]),Math.Abs(blurred[i-p.W]-blurred[i+p.W]));
            if(rise>=32 && v>=128){
                edges++;
                if(lab.B< -7)blue++;
                if(lab.B>9 && lab.A>4)warm++;
            }
        }
        result.EdgeShare=edges/(double)codes.Length;
        result.BlueShare=edges==0?0:blue/(double)edges;
        result.WarmShare=edges==0?0:warm/(double)edges;
        for(int i=0;i<17;i++){
            double count=result.Support[i];
            byte neutral=(byte)Axis[i];
            result.Swatches[i]=count==0?Color.FromRgb(neutral,neutral,neutral):
                Color.FromRgb(Clip(r[i]/count),Clip(g[i]/count),Clip(b[i]/count));
            result.Chroma[i]/=Math.Max(count,1);result.Support[i]/=codes.Length;
        }
        return result;
    }

    public static StyleProfile Combine(IReadOnlyList<StyleProfile> group){
        if(group.Count==0)throw new ArgumentException("至少选一张参考图。");
        if(group.Count==1)return group[0];
        var result=new StyleProfile{Label=$"{group.Count} 张逐段中位数",
            EdgeShare=Median(group.Select(s=>s.EdgeShare)),BlueShare=Median(group.Select(s=>s.BlueShare)),
            WarmShare=Median(group.Select(s=>s.WarmShare))};
        for(int i=0;i<=100;i++)result.Quantiles[i]=(int)Math.Round(Median(group.Select(s=>(double)s.Quantiles[i])));
        for(int j=0;j<17;j++){
            var used=group.Where(s=>s.Support[j]>=.0005).ToArray();
            result.Support[j]=Median(group.Select(s=>s.Support[j]));
            byte gray=(byte)Axis[j];
            if(used.Length*2<group.Count){result.Swatches[j]=Color.FromRgb(gray,gray,gray);result.Support[j]=0;continue;}
            byte Channel(Func<Color,byte> f)=>Clip(Median(used.Select(s=>(double)f(s.Swatches[j]))));
            result.Swatches[j]=Color.FromRgb(Channel(c=>c.R),Channel(c=>c.G),Channel(c=>c.B));
            result.Chroma[j]=Median(used.Select(s=>s.Chroma[j]));
        }
        return result;
    }

    public static string Common(List<StyleProfile> group){
        string Votes(string name,int start,int end,Func<Lab,bool> predicate){
            int count=0,valid=0;
            foreach(var p in group){
                var bins=Enumerable.Range(start,end-start+1).Where(i=>p.Support[i]>=.002).ToArray();
                if(bins.Length<2)continue;
                valid++;
                if(bins.Count(i=>predicate(Lab.From(p.Swatches[i])))*2>bins.Length)count++;
            }
            return name+" "+(valid==0?"样本不足":$"{count}/{valid}"+(valid>=2&&count*3>=valid*2?" 较一致":valid>=2&&count>0?" 有分歧":""));
        }
        return Votes("暗部偏橙",2,7,c=>c.B>9&&c.A>4)+"    "+Votes("中亮偏蓝",8,13,c=>c.B< -7)+
            $"    亮部急变范围 {group.Min(p=>p.EdgeShare):P2}–{group.Max(p=>p.EdgeShare):P2}";
    }
    public string EdgeText()=> $"亮部急变占画面 {EdgeShare:P2}，其中偏蓝 {BlueShare:P0}、偏暖橙 {WarmShare:P0}。";
    public string Crossings(){
        var text=new List<string>();
        for(int i=1;i<17;i++){
            if(Math.Min(Support[i],Support[i-1])<.001) continue;
            var l=Swatches[i-1];var h=Swatches[i];
            void Cross(string pair,int before,int after){
                if(before*after<0 && Math.Abs(before-after)>=8)text.Add($"{Axis[i-1]}–{Axis[i]} {pair}");
            }
            Cross("红/蓝",l.R-l.B,h.R-h.B);Cross("红/绿",l.R-l.G,h.R-h.G);Cross("绿/蓝",l.G-l.B,h.G-h.B);
        }
        return text.Count>0?string.Join("、",text):"未检出稳定交叉";
    }
}
