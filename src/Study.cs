
namespace LightScope;

sealed record Study(Photo Full,Int32Rect Area,Photo Local,List<Model> Ranked)
{
    public static Study Create(Photo full,Int32Rect area){
        if(area.IsEmpty) area=new(0,0,full.W,full.H);
        int w=area.Width,h=area.Height;
        var local=full;
        if(w!=full.W || h!=full.H){
            byte[] data=new byte[w*h*4];
            for(int j=0;j<h;j++) Buffer.BlockCopy(full.Bgr,4*((j+area.Y)*full.W+area.X),data,j*w*4,w*4);
            local=new Photo(w,h,data,"选区","sRGB");
        }
        return new(full,area,local,Model.Estimate(local));
    }
    public string Info=>$"选区 ({Area.X}, {Area.Y})   {Area.Width} × {Area.Height} px";
    public static string Range(Photo p)=>string.Join(" / ",new[]{.01,.1,.5,.9,.99}.Select(q=>p.Quantile(q)));
    public static string Ranking(List<Model> models)=>string.Join("   ",models.Where(m=>m.Detail=="").Select(m=>$"{m.Name} {m.Error:F1}"));
    public static string Nodes(Model model)=>string.Join("   ",Model.X.Zip(model.Points,(x,y)=>$"{x}→{y}"));
    public static string Inspect(Photo p,Point a,Point b,int radius){
        var line=Profile.Measure(p,a,b,radius);
        var values=new List<string>();
        for(int k=0;k<=10;k++){
            int i=(int)Math.Round(k*(line.Light.Length-1)/10d);
            values.Add($"{Photo.Encode(line.Light[i])} {Band.Hex(line.Colors[i])}");
        }
        string width=line.Width is double w?$"{w:F1} px":line.Reversals?"多段起伏":"未确定";
        return $"({a.X:F0},{a.Y:F0}) → ({b.X:F0},{b.Y:F0})   带宽 {2*radius+1} px   {line.Contrast:F2} EV   10–90% {width}   峰值 {line.Peak:F3} EV/px\n"+string.Join("   ",values);
    }
}

partial class Shell
{
    internal static int Analyze(string[] args){
        try{
            int[] v=args.Skip(3).Select(int.Parse).ToArray();
            if(v.Length<9 || (v.Length-4)%5!=0) return 2;
            var p=Photo.Read(args[1]);
            var area=new Int32Rect(v[0],v[1],v[2],v[3]);
            if(area.X<0||area.Y<0||area.Width<2||area.Height<2||area.Width>p.W-area.X||area.Height>p.H-area.Y) return 2;
            var s=Study.Create(p,area);
            var rows=new List<string>{p.Name+"  "+p.Info,s.Info,"P1 / P10 / P50 / P90 / P99",
                "全图 "+Study.Range(p),"选区 "+Study.Range(s.Local),
                Study.Ranking(Model.Estimate(p)),Study.Ranking(s.Ranked),Study.Nodes(s.Ranked[0])};
            for(int i=4;i<v.Length;i+=5){
                if(new[]{v[i],v[i+2]}.Any(x=>x<0||x>=p.W)||new[]{v[i+1],v[i+3]}.Any(y=>y<0||y>=p.H)||v[i+4]<0||v[i+4]>40)return 2;
                rows.Add(Study.Inspect(p,new(v[i],v[i+1]),new(v[i+2],v[i+3]),v[i+4]));
            }
            Directory.CreateDirectory(args[2]);
            using var stream=new StreamWriter(new FileStream(Path.Combine(args[2],"measure.txt"),FileMode.CreateNew));
            foreach(string row in rows) stream.WriteLine(row);
            for(int i=4;i<v.Length;i+=5){
                var a=new Point(v[i],v[i+1]);var b=new Point(v[i+2],v[i+3]);
                var recipe=new Recipe(s,a,b,Profile.Measure(p,a,b,v[i+4]));
                recipe.Export(Path.Combine(args[2],$"PS-{(i-4)/5+1}.zip"),"全图排名   "+rows[5]+"\n"+rows[8+(i-4)/5],s.Ranked[0].Points);
            }
            return 0;
        }catch(Exception ex){Console.Error.WriteLine(ex);return 1;}
    }
}
