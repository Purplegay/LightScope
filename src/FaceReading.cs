namespace LightScope;
sealed record FaceReading(FaceMarks Marks,EyeSpot[] LeftSpots,EyeSpot[] RightSpots,int L,int R,FacialCue Nose,SurfaceFit Surface)
{
    public EyeSpot? Left=>LeftSpots.ElementAtOrDefault(L);
    public EyeSpot? Right=>RightSpots.ElementAtOrDefault(R);
    public FacialCue Glints=>Catchlight.Combine(Left,Right);
    public FaceReading Cycle(int i)=>i==0?this with{L=(L+1)%Math.Max(1,LeftSpots.Length)}:this with{R=(R+1)%Math.Max(1,RightSpots.Length)};
    public static FaceReading Measure(Photo p,FaceMarks m){
        if(m.Problem(p) is string problem)throw new InvalidDataException(problem);
        var a=Catchlight.Find(p,m.Left,m.Span);var b=Catchlight.Find(p,m.Right,m.Span);
        return new(m,a,b,0,0,FaceSurface.Shadow(p,m),FaceSurface.Fit(p,m));
    }
    public static int Vote(int a,int b,int c){
        if(Math.Min(a,Math.Min(b,c))<0&&Math.Max(a,Math.Max(b,c))>0)return 0;
        return Math.Abs(a+b+c)>=2?Math.Sign(a+b+c):0;
    }
    public int Horizontal=>Vote(Glints.Side,Nose.Side,Surface.Cue.Side);
    public int Vertical=>Vote(Glints.Up,Nose.Up,Surface.Cue.Up);
    public string Verdict{
        get{
            var x=Horizontal<0?"左":Horizontal>0?"右":"";
            var y=Vertical<0?"下":Vertical>0?"上":"";
            if(x+y=="")return "证据不足或方向冲突，保留区域推测。";
            return $"建议从画面{x}{y}方试光。"+(x==""?"左右未定。":y==""?"高度未定。":"");
        }
    }
    static string PointInfo(Point point)=>$"({point.X:0.0}, {point.Y:0.0})";
    public static string SpotInfo(EyeSpot? spot)=>spot==null?"未检出":$"{PointInfo(spot.Position)}   {spot.Pixels} px   峰差 {spot.Rise:0} 级";
    public string Report()=> $"""
面部测光   坐标相对参考区域左上角，左右以相机画面为准
画面左眼 {PointInfo(Marks.Left)}    右眼 {PointInfo(Marks.Right)}    鼻尖 {PointInfo(Marks.Tip)}
左眼亮斑   {SpotInfo(Left)}    候选数 {LeftSpots.Length}
右眼亮斑   {SpotInfo(Right)}    候选数 {RightSpots.Length}
眼神光   {Glints.Info}
鼻影   {Nose.Info}
曲面光向   {Surface.Cue.Info}
拟合达到边界时只参考方向，参与灯位估算的侧向角度最大取 55°，与区域结果加权。
{Verdict}
同一方向需至少两类线索相符且没有相反票。每个轴独立判断。单侧亮斑、眼球转动、眼镜、鼻孔、妆容及局部后期均可能误导。
FaceNormals.png 是根据三点定位的通用脸部曲面法线，黑色为未估计区域。RGB 分别编码朝右、朝上、朝相机的分量，范围 −1 到 +1 映射为 0–255。它不能还原个人真实面部深度。
曲面光向用亮度与简化漫反射模型拟合。R² 仅为拟合程度，低于 0.30 时不参与判断。方位向右为正，仰角向上为正。
面部建议只作用于当前照片初始布光。最终灯具以 Lighting.png 与复拍步骤为准。
""";
    public RigHint Adjust(RigHint original,Fixture? reference=null){
        var lamps=original.Lights.ToArray();
        var key=lamps[0];reference??=key;int x=Horizontal,y=Vertical;
        if(x!=0){
            double estimate=Surface.Cue.Side==x?Math.Min(55,Math.Abs(Surface.Angle)):35;
            int degrees=(int)Math.Round(Math.Clamp(.55*Math.Abs(reference.Angle)+.45*estimate,18,68));
            key=key with{Angle=x*degrees};

        }
        if(y!=0){
            double angle=Surface.Cue.Up==y?Math.Clamp(Math.Abs(Surface.Elevation),12,45):23;
            double target=1.55+y*key.Reach*Math.Tan(angle*Math.PI/180);
            key=key with{Height=Math.Round(Math.Clamp(1.55+y*(Math.Abs(target-1.55)*.65+Math.Abs(reference.Height-1.55)*.35),.6,3.5),2)};
        }
        lamps[0]=key;
        return original with{Lights=lamps,Evidence=original.Evidence+"\n面部校准   "+Verdict,Face=this};
    }
}
static class FaceCommand
{
    public static int Run(string[] args){
        if(args.Length!=7&&args.Length!=13)return 2;
        try{
            var p=Photo.Read(args[1]);
            var v=args.Skip(3).Select(int.Parse).ToArray();
            if(v[0]<0||v[1]<0||v[2]<30||v[3]<30||v[0]>p.W-v[2]||v[1]>p.H-v[3])return 2;
            var study=Study.Create(p,new Int32Rect(v[0],v[1],v[2],v[3]));
            Point Pt(int i)=>new((double)v[i]-v[0],(double)v[i+1]-v[1]);
            var marks=args.Length==13?new FaceMarks(Pt(4),Pt(6),Pt(8)):FaceMarks.Suggest(study.Local);
            var face=FaceReading.Measure(study.Local,marks);
            if(args[0]=="--face-view"){
                new FaceWindow(study,RigHint.Infer(study),marks).Snapshot(args[2],1230,865);
                return 0;
            }
            var hint=face.Adjust(RigHint.Infer(study));
            RigPack.Save(args[2],study,hint,hint.Lights,args.Length==13?"面部校准":"面部自动估点 · 需核对");
            return 0;
        }catch(Exception ex){Console.Error.WriteLine(ex.Message);return 1;}
    }
}
