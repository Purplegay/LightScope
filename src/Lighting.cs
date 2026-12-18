using V=System.Numerics.Vector3;
namespace LightScope;

// 从相机望向模特，X 向右，Y 向后，Z 向上。距离用米，角度以相机正前方为零。
sealed record Fixture(string Name,bool On,int Angle,double Reach,double Height,int Size,double Stops,int Kelvin)
{
    public V Position{
        get{
            double a=Angle*Math.PI/180;
            return new((float)(Reach*Math.Sin(a)),(float)(-Reach*Math.Cos(a)),(float)Height);
        }
    }
    public static readonly V Target=new(0,0,1.55f);
    public double Energy=>Math.Pow(2,Stops);
    public V Tint{
        get{
            // 相对 5600 K 的暖冷示意，RGB 增益，无实测光谱。
            float t=Math.Clamp((Kelvin-5600)/3000f,-1,1);
            return t<0?new(1,1+.4f*t,1+.78f*t):new(1-.39f*t,1-.22f*t,1);
        }
    }
    public string Side=>Angle==0?"正前":Math.Abs(Angle)==180?"正后":(Angle<0?"左":"右")+(Math.Abs(Angle)>90?"后":Math.Abs(Angle)==90?"侧":"前");
    public double Tilt=>Math.Atan2(Height-1.55,Reach)*180/Math.PI;
    public Fixture Moved(double x,double y)=>this with{
        Angle=(int)Math.Round(Math.Atan2(x,-y)*180/Math.PI),
        Reach=Math.Round(Math.Clamp(Math.Sqrt(x*x+y*y),.5,2.5),2)};
    public string Summary=>$"{Name}    {Side} {Math.Abs(Angle)}°    水平距 {Reach:F2} m    灯高 {Height:F2} m    俯角 {Tilt:+0;-0;0}°    方箱 {Size} cm    {Stops:+0.0;-0.0;0.0} EV    {Kelvin} K";
}
sealed record RigHint(string Evidence,string Softness,Fixture[] Lights)
{
    public FaceReading? Face {get;init;}
    public static RigHint Infer(Study study,Point? start=null,Point? end=null,Profile? line=null){
        var p=study.Local;
        double Mean(double x0,double x1,double y0,double y1){
            int x=Math.Min(p.W-1,(int)(x0*p.W)),y=Math.Min(p.H-1,(int)(y0*p.H));
            int right=Math.Clamp((int)Math.Ceiling(x1*p.W),x+1,p.W),bottom=Math.Clamp((int)Math.Ceiling(y1*p.H),y+1,p.H);
            int n=0;double sum=0;
            for(int j=y;j<bottom;j++)for(int i=x;i<right;i++){
                sum+=Math.Log2(Math.Max(p.Y[j*p.W+i],.0005));n++;
            }
            return sum/n;
        }
        double dx=Mean(.53,.87,.24,.77)-Mean(.13,.47,.24,.77);
        double dy=Mean(.25,.75,.12,.44)-Mean(.25,.75,.56,.88);
        double rawX=dx;
        string softness="未指定有效过渡线，先试 90 cm 方箱。";
        int size=90;
        if(start is Point a && end is Point b && line?.Contrast is double d && Math.Abs(d)>.35
            && line.Width is double width && line.Length>=6){
            double h=(b.X-a.X)/line.Length;
            double v=(a.Y-b.Y)/line.Length;
            if(Math.Abs(h)>.65)dx=dx*.25+d*h*.75;
            if(Math.Abs(v)>.65)dy=dy*.25+d*v*.75;
            double f=width/p.W;
            size=f<.04?40:f<.13?80:120;
            softness=$"采样线 10–90% 宽 {width:F1} px，占框宽 {f:P1}。按同材质假设先试 {size} cm 方箱。";
        }else if(line!=null)softness="线段起伏较大、反差不足或过短，已退回区域估计。";
        bool weak=Math.Abs(dx)<.22;
        int side=dx<0?-1:1;
        int angle=weak?0:side*(int)Math.Clamp(Math.Round(22+Math.Abs(dx)*18),25,80);
        double height=Math.Round(Math.Clamp(2.08+.23*dy,1.25,2.85),2);
        double ratio=-Math.Round(Math.Clamp(.7+Math.Abs(dx)*.92,.8,3.8)*10)/10;
        double left=Mean(.02,.11,.16,.77)-Mean(.12,.21,.16,.77);
        double right=Mean(.89,.98,.16,.77)-Mean(.79,.88,.16,.77);
        bool rim=Math.Max(left,right)>1.15;
        string Bias(double d,string plus,string minus)=>Math.Abs(d)<.22?"接近":(d>0?plus:minus)+"亮 "+Math.Abs(d).ToString("F2")+" EV";
        string direction=weak?"侧向证据弱，先试正面。":$"优先试{(angle<0?"左":"右")}侧光。";
        if(!weak&&Math.Abs(dx)<.5)direction+="侧向差较小。";
        string evidence=$"左右 · {Bias(rawX,"右","左")}    上下 · {Bias(dy,"上","下")}\n{direction}"+(rim?"边缘偏亮，试加轮廓灯并排查背景。":"未见明显亮边，轮廓灯默认关闭。");
        return new(evidence,softness,[
            new("主灯",true,angle,1.45,height,size,0,5600),
            new("补灯",Math.Abs(dx)<3.2,-side*32,1.7,1.6,120,ratio,5600),
            new("轮廓",rim,left>right?-135:135,1.35,2.2,45,-1,5600),
            new("发灯",false,-side*165,1,2.75,60,-1.5,5600)]);
    }
}
