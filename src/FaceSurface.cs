using V=System.Numerics.Vector3;
namespace LightScope;
sealed record SurfaceFit(double Angle,double Elevation,double Fit,BitmapSource Map,FacialCue Cue);
static class FaceSurface
{
    public static FacialCue Shadow(Photo p,FaceMarks m){
        // 比较鼻尖斜下方两侧，与斜上方的同向区域。用中位数减少孤立鼻孔与高光的干扰。
        double Patch(double x,double y){
            var q=m.Tip+(x*m.X+y*m.Down)*m.Span;
            var light=new List<double>();
            for(int j=-4;j<=4;j++)for(int i=-4;i<=4;i++){
                var at=q+new Vector(i,j)*(.011*m.Span);
                if(at.X<0||at.X>=p.W||at.Y<0||at.Y>=p.H)continue;
                light.Add(Math.Log2(.002+p.Y[p.At(at)]));
            }
            return light.Count<50?double.NaN:StyleProfile.Median(light);
        }
        double l=Patch(-.15,.105),r=Patch(.15,.105),lu=Patch(-.15,-.115),ru=Patch(.15,-.115);
        if(!double.IsFinite(l+r+lu+ru))return new(0,0,"鼻周超出范围");
        double horizontal=r-l-.4*(ru-lu),vertical=(lu+ru-l-r)*.5;
        if(Math.Abs(horizontal)<.32 && vertical<.38)return new(0,0,"鼻周反差不足");
        // 此处只搜索鼻翼以下，无法可靠确认向上投影。
        int sx=Math.Abs(horizontal)<.32?0:Math.Sign(horizontal);
        int sy=vertical>.38?1:0;
        var screen=m.X*sx-m.Down*sy;
        string dark=(sx>0?"左":sx<0?"右":"")+(sy>0?"下":"");
        return new(Math.Abs(screen.X)>.35?Math.Sign(screen.X):0,Math.Abs(screen.Y)>.35?-Math.Sign(screen.Y):0,
            $"鼻尖{dark}偏暗 · 左右差 {Math.Abs(r-l):F2} EV");
    }

    // 眼距为单位的曲面先验。X 向画面右，Y 向上，Z 朝相机。
    internal static V Normal(FaceMarks m,Point tip,double u,double v){
        static double G(double x,double y)=>Math.Exp(-x*x-y*y);
        double Depth(double x,double y){
            double face=.49*Math.Sqrt(Math.Max(.015,1-x*x/1.13-Math.Pow((y-.17)/1.38,2)));
            double bridge=(y+.1)/(tip.Y+.1);
            double nose=.15*G((x-tip.X*Math.Clamp(bridge,0,1))/.155,(y-tip.Y*.62)/.43)
                +.14*G((x-tip.X)/.15,(y-tip.Y)/.14);
            double cheeks=.052*G((Math.Abs(x)-.52)/.27,(y-.28)/.23);
            double socket=-.067*G((Math.Abs(x)-.50)/.27,y/.14);
            double chin=.06*G((x-tip.X*.3)/.34,(y-tip.Y-.48)/.2);
            return face+nose+cheeks+socket+chin+tip.X*.44*x;
        }
        const double h=.004;
        double du=(Depth(u+h,v)-Depth(u-h,v))/(2*h);
        double dv=(Depth(u,v+h)-Depth(u,v-h))/(2*h);
        Vector slope=m.X*du+m.Down*dv;
        return V.Normalize(new((float)-slope.X,(float)slope.Y,1));
    }

    public static SurfaceFit Fit(Photo p,FaceMarks m){
        var tip=m.To(m.Tip);
        int w=(int)Math.Round(p.W*320d/Math.Max(p.W,p.H)),h=(int)Math.Round(p.H*320d/Math.Max(p.W,p.H));
        w=Math.Max(1,w);h=Math.Max(1,h);
        var bytes=new byte[4*w*h];
        var samples=new List<(V n,double y)>();
        for(int y=0;y<h;y++)for(int x=0;x<w;x++){
            var q=new Point((x+.5)*p.W/w-.5,(y+.5)*p.H/h-.5);
            var uv=m.To(q);double u=uv.X,v=uv.Y;
            if(Math.Pow(u/.96,2)+Math.Pow((v-.16)/1.24,2)>.98)continue;
            var n=Normal(m,tip,u,v);
            int i=4*(y*w+x);
            bytes[i]=StyleProfile.Clip((1+n.Z)*127.5);bytes[i+1]=StyleProfile.Clip((1+n.Y)*127.5);
            bytes[i+2]=StyleProfile.Clip((1+n.X)*127.5);
            if((x%4+y%4)!=0||Math.Abs(u)>.79||v<-.65||v>.84||
                (Math.Abs(v)<.22&&Math.Abs(u)>.20)||
                (v>tip.Y+.065&&Math.Abs(u-tip.X*.65)<.46))continue;
            double lum=p.Y[p.At(q)];
            if(lum>.007&&lum<.91)samples.Add((n,lum));
        }
        var bitmap=BitmapSource.Create(w,h,96,96,PixelFormats.Bgr32,null,bytes,w*4);
        bitmap.Freeze();
        var empty=new SurfaceFit(0,0,0,bitmap,new(0,0,"面部有效明暗不足"));
        if(samples.Count<80)return empty;
        double[] sorted=samples.Select(s=>s.y).Order().ToArray();
        double low=sorted[sorted.Length/12],high=sorted[sorted.Length-1-sorted.Length/12];
        if(high-low<.038)return empty;
        var pairs=samples.Select(s=>(s.n,y:Math.Clamp(s.y,low,high))).ToArray();
        double mean=pairs.Average(s=>s.y),variance=pairs.Sum(s=>Math.Pow(s.y-mean,2));
        if(variance<.00001)return empty;
        double best=0,azimuth=0,elevation=0;
        // 对各候选入射方向拟合漫射响应加环境项，拒绝负增益。
        for(int a=-70;a<=70;a+=5)for(int e=-35;e<=65;e+=5){
            double theta=a*Math.PI/180,phi=e*Math.PI/180;
            V light=new((float)(Math.Sin(theta)*Math.Cos(phi)),(float)Math.Sin(phi),(float)(Math.Cos(theta)*Math.Cos(phi)));
            double sx=0,sxx=0,cov=0;
            foreach(var s in pairs){
                double t=Math.Max(0,V.Dot(light,s.n));sx+=t;sxx+=t*t;cov+=t*(s.y-mean);
            }
            double vx=sxx-sx*sx/pairs.Length;
            if(cov<=0||vx<1e-6)continue;
            double score=cov*cov/(vx*variance);
            if(score<=best)continue;
            best=score;azimuth=a;elevation=e;
        }
        int Side(double d)=>Math.Abs(d)<10||best<.3?0:Math.Sign(d);
        string limit=Math.Abs(azimuth)==70||elevation is -35 or 65?" · 达到搜索边界":"";
        return new(azimuth,elevation,best,bitmap,new(Side(azimuth),Side(elevation),best<.3?
            $"拟合较弱 · R² {best:F2}":$"光向 {azimuth:+0;-0;0}°   仰角 {elevation:+0;-0;0}°   R² {best:F2}{limit}"));
    }
}
