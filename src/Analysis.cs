namespace LightScope;

sealed class Band
{
    public static readonly int[] Cuts=[0,32,64,96,160,192,224,256];
    public static readonly string[] Names=["深黑","暗部","中暗","中间","中亮","亮部","高光"];
    public static int Index(int code)=>Array.FindLastIndex(Cuts,x=>code>=x);
    public long N,R,G,B;
    public void Add(int r,int g,int b){N++; R+=r; G+=g; B+=b;}
    public Color Mean=>N==0?Colors.Transparent:Color.FromRgb((byte)Math.Round(R/(double)N),(byte)Math.Round(G/(double)N),(byte)Math.Round(B/(double)N));
    public static string Hex(Color c)=>$"#{c.R:X2}{c.G:X2}{c.B:X2}";
    public static string Describe(Color c){
        double r=c.R,g=c.G,b=c.B,hi=Math.Max(r,Math.Max(g,b)),lo=Math.Min(r,Math.Min(g,b)),d=hi-lo;
        if(d<4 || d/hi<.04) return "近中性";
        double h=(60*(hi==r?(g-b)/d:hi==g?2+(b-r)/d:4+(r-g)/d)+360)%360;
        string[] colors=["红","橙","黄","黄绿","绿","青绿","青","青蓝","蓝","紫","品红","玫红"];
        return $"{colors[(int)((h+15)/30)%12]}  {h:0}°  S {d/hi:P0}";
    }
}

sealed class Zones
{
    public static readonly int[] Palette=[0x392561,0x4633B0,0x235DDD,0x1199E6,0x36CDD3,0x51BD80,
        0xB4DA62,0xFFE367,0xFEA143,0xF35C38,0xC71F54];
    public double Zero=.18,Step=1;
    public int[] Counts=new int[11];
    public int Index(double y)=>Math.Clamp((int)Math.Floor(Photo.Ev(y,Zero)/Step+5.5),0,10);
    public string Label(int zone){
        string F(double x)=>(x*Step).ToString("+0.##;-0.##;0");
        return zone==0?"< "+F(-4.5):zone==10?"≥ "+F(4.5):F(zone-5.5)+"  ~  "+F(zone-4.5);
    }
    public BitmapSource Map(Photo photo){
        Array.Clear(Counts);
        var pixels=new byte[photo.Bgr.Length];
        for(int i=0;i<photo.Y.Length;i++){
            int zone=Index(photo.Y[i]);
            Counts[zone]++;
            int color=Palette[zone];
            pixels[4*i]=(byte)color; pixels[4*i+1]=(byte)(color>>8); pixels[4*i+2]=(byte)(color>>16);
        }
        return photo.Bitmap(pixels);
    }
}

sealed record Profile(double[] Light,Color[] Colors,double Length,double? Width,double? Contrast,double Peak,bool Reversals)
{
    public static Profile Measure(Photo p,Point a,Point b,int radius){
        var v=b-a;
        double len=v.Length;
        int n=Math.Max(2,(int)Math.Ceiling(len)+1);
        var ys=new double[n];
        var rgb=new Color[n];
        var normal=len==0?new Vector():new Vector(-v.Y/len,v.X/len);
        for(int i=0;i<n;i++){
            Point center=a+v*(i/(n-1d));
            double r=0,g=0,blue=0;
            int count=0;
            for(int j=-radius;j<=radius;j++){
                var q=center+normal*j;
                if(q.X<-.5 || q.Y<-.5 || q.X>=p.W-.5 || q.Y>=p.H-.5) continue;
                int k=p.At(q);
                ys[i]+=p.Y[k];
                var c=p.Pixel(k);
                r+=Photo.Linear[c.R];g+=Photo.Linear[c.G];blue+=Photo.Linear[c.B];count++;
            }
            count=Math.Max(count,1);
            ys[i]/=count;
            rgb[i]=Color.FromRgb((byte)Photo.Encode(r/count),(byte)Photo.Encode(g/count),(byte)Photo.Encode(blue/count));
        }
        // 沿线做轻度平滑，只用于宽度和斜率，曲线仍显示实际采样。
        int edge=Math.Clamp(n/30,1,15);
        double first=ys.Take(edge).Average(),last=ys.TakeLast(edge).Average();
        double? diff=first>0 && last>0?Math.Log2(last/first):null;
        var smooth=new double[n];
        int half=Math.Min(2,n/20);
        double peak=0,back=0;
        for(int i=0;i<n;i++){
            int start=Math.Max(0,i-half),end=Math.Min(n-1,i+half);
            for(int j=start;j<=end;j++) smooth[i]+=ys[j];
            smooth[i]/=end-start+1;
            if(i==0) continue;
            double change=smooth[i]-smooth[i-1];
            if(change*(last-first)<0) back+=Math.Abs(change);
            if(smooth[i]>0 && smooth[i-1]>0 && len>0) peak=Math.Max(peak,Math.Abs(Math.Log2(smooth[i]/smooth[i-1]))*(n-1)/len);
        }
        double Cross(double fraction){
            for(int i=1;i<n;i++){
                double l=(smooth[i-1]-first)/(last-first),r=(smooth[i]-first)/(last-first);
                if(l<=fraction && r>fraction) return (i-1+(fraction-l)/(r-l))*len/(n-1);
            }
            return double.NaN;
        }
        double width=Cross(.9)-Cross(.1);
        bool multi=back>Math.Abs(last-first)*.25;
        return new(ys,rgb,len,!multi && Math.Abs(last-first)>.00001 && width>0 && len>=5?width:null,diff,peak,multi);
    }
}
