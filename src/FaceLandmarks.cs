namespace LightScope;
sealed record FaceMarks(Point Left,Point Right,Point Tip)
{
    public double Span=>(Right-Left).Length;
    public Point Mid=>Left+(Right-Left)*.5;
    public Vector X=>(Right-Left)/Span;
    public Vector Down=>new(-X.Y,X.X);
    public Point From(double u,double v)=>Mid+(X*u+Down*v)*Span;
    public Point To(Point p)=>new((p-Mid)*X/Span,(p-Mid)*Down/Span);
    public Point[] Points=>[Left,Right,Tip];
    public FaceMarks Set(int i,Point p)=>i switch{0=>this with{Left=p},1=>this with{Right=p},_=>this with{Tip=p}};
    public string? Problem(Photo p){
        if(Points.Any(q=>!double.IsFinite(q.X)||!double.IsFinite(q.Y)||q.X<0||q.Y<0||q.X>p.W-1||q.Y>p.H-1))return "标记需在画面内。";
        if(Span<30)return "双眼间距不足 30 px，请使用更清晰的照片。";
        if(Right.X-Left.X<.65*Span)return "请依次标记画面左眼、右眼。大幅侧倾时请先旋转照片。";
        var tip=To(Tip);
        if(tip.Y<.23||tip.Y>1.05||Math.Abs(tip.X)>.49)return "鼻尖应在双眼下方。侧脸遮挡时建议沿用区域估计。";
        return null;
    }
    // 搜索框内有暗中心且周围较亮的成对区域。只为定位提供起点。
    public static FaceMarks Suggest(Photo p){
        Point Eye(double center){
            double best=double.NegativeInfinity;
            Point eye=new(center*(p.W-1),.42*(p.H-1));
            double r=Math.Max(2,Math.Min(p.W*.046,p.H*.05));
            int step=Math.Max(1,(int)(r/7));
            double At(double x,double y)=>Math.Log(.002+p.Y[p.At(new(x,y))]);
            for(int y=(int)(p.H*.30);y<p.H*.55;y+=step)
            for(int x=(int)(p.W*(center-.147));x<p.W*(center+.147);x+=step){
                double inner=0,outer=0;
                for(int k=0;k<12;k++){
                    double a=k*Math.PI/6;
                    double dx=Math.Cos(a)*r,dy=Math.Sin(a)*r;
                    inner+=At(x+dx*.54,y+dy*.54);
                    outer+=At(x+dx*1.58,y+dy*1.40);
                }
                double score=(outer-inner)/12-12*Math.Pow(x/(double)p.W-center,2)-35*Math.Pow(y/(double)p.H-.425,2);
                if(score>best){best=score;eye=new(x,y);}
            }
            return eye;
        }
        var marks=new FaceMarks(Eye(.295),Eye(.705),new());
        if(marks.Span<.26*p.W||marks.Span>.65*p.W||Math.Abs(marks.X.Y)>.35)
            marks=new(new(.295*(p.W-1),.42*(p.H-1)),new(.705*(p.W-1),.42*(p.H-1)),new());
        double best=double.NegativeInfinity;
        Point nose=marks.From(0,.54);
        for(int j=37;j<=72;j++)for(int i=-28;i<=28;i++){
            var q=marks.From(i*.01,j*.01);
            double At(double u,double v)=>Math.Log(.01+p.Y[p.At(q+(marks.X*u+marks.Down*v)*marks.Span)]);
            double score=(At(0,0)+At(.025,0)+At(-.025,0))/3-(At(0,.085)+At(-.055,.085)+At(.055,.085))/3
                -Math.Pow(i/39d,2)-Math.Pow((j-54)/23d,2);
            if(score>best){best=score;nose=q;}
        }
        return marks with{Tip=new(Math.Clamp(nose.X,0,p.W-1),Math.Clamp(nose.Y,0,p.H-1))};
    }
}
sealed record EyeSpot(Point Position,Vector Offset,double Rise,int Pixels);
sealed record FacialCue(int Side,int Up,string Info);
static class Catchlight
{
    // 局部阈值分割亮斑，剔除连到眼白、边界或过大的反光。
    public static EyeSpot[] Find(Photo p,Point eye,double span){
        double radius=span*.116;
        if(radius<3.4)return [];
        int x0=Math.Max(0,(int)(eye.X-radius)),x1=Math.Min(p.W-1,(int)Math.Ceiling(eye.X+radius));
        int y0=Math.Max(0,(int)(eye.Y-radius)),y1=Math.Min(p.H-1,(int)Math.Ceiling(eye.Y+radius));
        var codes=new List<int>();
        int Code(int i)=>Photo.Encode(p.Y[i]);
        for(int y=y0;y<=y1;y++)for(int x=x0;x<=x1;x++)
            if((new Point(x,y)-eye).Length<=radius)codes.Add(Code(y*p.W+x));
        if(codes.Count<32)return [];
        codes.Sort();
        double median=codes[codes.Count/2];
        if(codes[^1]-median<29)return [];
        double cut=median+Math.Max(19,(codes[^1]-median)*.30);
        var seen=new HashSet<int>();var candidates=new List<(EyeSpot Spot,double Weight)>();
        for(int y=y0;y<=y1;y++)for(int x=x0;x<=x1;x++){
            int index=y*p.W+x;
            if(Code(index)<cut||!seen.Add(index))continue;
            var queue=new Queue<int>();queue.Enqueue(index);
            double mass=0,sx=0,sy=0,peak=0;int n=0;bool border=false;
            while(queue.TryDequeue(out int i)){
                Point q=new(i%p.W,i/p.W);
                double rise=Code(i)-median;
                peak=Math.Max(peak,rise);n++;mass+=rise;sx+=q.X*rise;sy+=q.Y*rise;
                if((q-eye).Length>=radius||q.X<=x0||q.X>=x1||q.Y<=y0||q.Y>=y1){border=true;continue;}
                foreach(int k in new[]{i-1,i+1,i-p.W,i+p.W})
                    if(Code(k)>=cut&&seen.Add(k))queue.Enqueue(k);
            }
            if(border||n>codes.Count*.19||peak<29)continue;
            var pos=new Point(sx/mass,sy/mass);
            var offset=(pos-eye)/radius;
            double weight=peak*Math.Sqrt(Math.Min(n,6))*(1-offset.Length*.3);
            candidates.Add((new(pos,offset,peak,n),weight));
        }
        return candidates.OrderByDescending(item=>item.Weight).Take(4).Select(item=>item.Spot).ToArray();
    }
    public static FacialCue Combine(EyeSpot? a,EyeSpot? b){
        var spots=new[]{a,b}.OfType<EyeSpot>().ToArray();
        if(spots.Length==0)return new(0,0,"未检出孤立亮斑");
        if(spots.Length==2&&(spots[0].Offset-spots[1].Offset).Length>.46)return new(0,0,"双眼亮斑偏移不一致，暂不采用");
        double x=spots.Average(s=>s.Offset.X),y=spots.Average(s=>s.Offset.Y);
        int side=Math.Abs(x)<.12?0:Math.Sign(x),up=Math.Abs(y)<.12?0:-Math.Sign(y);
        string label=(side<0?"左":side>0?"右":"")+(up>0?"上":up<0?"下":"");
        return new(side,up,(spots.Length==2?"双眼":"单眼")+" · "+(label==""?"近中心":label+"方亮斑"));
    }
}
