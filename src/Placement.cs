namespace LightScope;
static class Placement
{
    // 以用户选区代理主体，选区外包含其余人物、布景与留白，不做自动抠图。
    public static string Compare(Study s){
        var p=s.Full;var r=s.Area;
        if(r.Width==p.W && r.Height==p.H)return "Shift 框选可对比框内与框外的明暗和颜色。";
        var inside=new Band();var outside=new Band();
        double first=0,second=0;
        for(int i=0;i<p.Y.Length;i++){
            var c=p.Pixel(i);
            int x=i%p.W-r.X,y=i/p.W-r.Y;
            if(x>=0&&x<r.Width&&y>=0&&y<r.Height){
                inside.Add(c.R,c.G,c.B);first+=p.Y[i];
            }else{outside.Add(c.R,c.G,c.B);second+=p.Y[i];}
        }
        var one=Lab.From(inside.Mean);var two=Lab.From(outside.Mean);
        double delta=Math.Sqrt(Math.Pow(one.L-two.L,2)+Math.Pow(one.A-two.A,2)+Math.Pow(one.B-two.B,2));
        string diff=first*second>0?Photo.Stops(first/inside.N,second/outside.N)+" EV":"含纯黑";
        return $"框内 {Band.Hex(inside.Mean)}   框外 {Band.Hex(outside.Mean)}\n平均亮度差 {diff}   均色 ΔE76 {delta:F1}。框外可能包含排版边框。";
    }

    public static string LightZones(Photo p){
        var counts=new int[9];
        int n=0;
        for(int i=0;i<p.Y.Length;i++)if(Photo.Encode(p.Y[i])>=208){
            counts[3*(3*(i/p.W)/p.H)+3*(i%p.W)/p.W]++;
            n++;
        }
        if(n==0)return "画面没有亮度达到 208 的像素";
        string[] positions=["左上","上中","右上","左中","中心","右中","左下","下中","右下"];
        return "高亮位置   "+string.Join("  ",Enumerable.Range(0,9).OrderByDescending(i=>counts[i]).Take(3)
            .Select(i=>$"{positions[i]} {counts[i]/(double)n:P0}"))+"（占高亮总量）";
    }

    public static string Edge(Profile line,int width){
        if(line.Width is not double w||line.Contrast is not double d||Math.Abs(d)<.4)
            return "跨越多个边缘或反差太小，不判断过渡软硬。";
        var t=w/width;
        string label=t<.04?"窄":t<.15?"中等":"宽";
        return $"过渡相对选区{label}，占宽度 {t:P1}。沿同一材质从亮到暗取样时，亮端一侧可作为主光方向候选。";
    }
}
