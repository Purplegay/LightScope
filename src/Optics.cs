namespace LightScope;

readonly record struct Lab(double L,double A,double B){
    public static Lab From(Color c){
        double r=Photo.Linear[c.R],g=Photo.Linear[c.G],b=Photo.Linear[c.B];
        static double F(double x)=>x>216d/24389?Math.Cbrt(x):x*841/108+4d/29;
        double x=F((.4124564*r+.3575761*g+.1804375*b)/.95047);
        double y=F(.2126729*r+.7151522*g+.072175*b);
        double z=F((.0193339*r+.119192*g+.9503041*b)/1.08883);
        return new(116*y-16,500*(x-y),200*(y-z));
    }
    public string Bias=>Math.Abs(B)<3?"中性":B>0?"偏黄":"偏蓝";
    public override string ToString()=>$"L* {L:0.0}   a* {A:+0.0;-0.0;0}   b* {B:+0.0;-0.0;0}";
}

static class Optics{
    public static Int32Rect Paper(Photo p){
        // 四角同色、四边均有连续留白才裁边，保留高调背景和无框图。
        bool Blank(int i){
            var c=p.Pixel(i);
            return c.R>=248 && c.G>=248 && c.B>=248;
        }
        int w=p.W,h=p.H;
        if(!Blank(0)||!Blank(w-1)||!Blank(w*h-1)||!Blank(w*(h-1))) return Int32Rect.Empty;
        bool Edge(bool horizontal,int k){
            int n=horizontal?w:h,occupied=0;
            for(int j=0;j<n;j++) if(!Blank(horizontal?k*w+j:j*w+k) && ++occupied>n*.12)return false;
            return true;
        }
        int Scan(bool horizontal,bool reverse){
            int n=horizontal?h:w,i=0;
            while(i<n*.38 && Edge(horizontal,reverse?n-1-i:i))i++;
            return i;
        }
        int l=Scan(false,false),r=Scan(false,true),t=Scan(true,false),b=Scan(true,true);
        if(Math.Min(l,r)<w*.015||Math.Min(t,b)<h*.015||Math.Abs(l-r)>w*.08||Math.Abs(t-b)>h*.08||
           (w-l-r)*(h-t-b)<.25*w*h)return Int32Rect.Empty;
        return new(l,t,w-l-r,h-t-b);
    }

    public static byte[] Codes(Photo p){
        var values=new byte[p.Y.Length];
        for(int i=0;i<values.Length;i++)values[i]=(byte)Photo.Encode(p.Y[i]);
        return values;
    }
    // 可分离方框低通，使用有效窗口像素数归一化。
    public static byte[] Blur(byte[] data,int w,int h,int r){
        byte[] tmp=new byte[data.Length],output=new byte[data.Length];
        void Pass(byte[] source,byte[] dest,int n,int lines,int step,int stride){
            for(int i=0;i<lines;i++){
                int start=i*stride,sum=0;
                for(int k=0;k<Math.Min(n,r);k++)sum+=source[start+k*step];
                for(int j=0;j<n;j++){
                    if(j+r<n)sum+=source[start+(j+r)*step];
                    if(j>r)sum-=source[start+(j-r-1)*step];
                    int width=Math.Min(n-1,j+r)-Math.Max(0,j-r)+1;
                    dest[start+j*step]=(byte)((sum+width/2)/width);
                }
            }
        }
        Pass(data,tmp,w,h,1,w);Pass(tmp,output,h,w,w,1);return output;
    }
    public static string[] Modes=["低频光影","中频形体","高频细节","冷暖 b*","等高线","通道端点","饱和度"];
    public static BitmapSource View(Photo p,int mode,Zones zones){
        var code=Codes(p);
        var fine=mode<3?Blur(code,p.W,p.H,2):code;
        var broad=mode<2?Blur(fine,p.W,p.H,Math.Max(5,Math.Min(p.W,p.H)/35)):code;
        var pixels=new byte[p.Bgr.Length];
        static byte B(double x)=>(byte)Math.Clamp(Math.Round(x),0,255);
        for(int i=0;i<code.Length;i++){
            var c=p.Pixel(i);int k=i*4;
            byte hi=Math.Max(c.R,Math.Max(c.G,c.B)),lo=Math.Min(c.R,Math.Min(c.G,c.B));
            byte v=mode switch{
                0=>broad[i],1=>B(128+3*(fine[i]-broad[i])),2=>B(128+5*(code[i]-fine[i])),
                6=>hi==0?(byte)0:B(255d*(hi-lo)/hi),_=>code[i]};
            if(mode==3){
                double t=Math.Clamp(Lab.From(c).B/40,-1,1);
                pixels[k]=B(135-t*119);pixels[k+1]=B(135+t*22);pixels[k+2]=B(135+t*119);
            }else if(mode==4 && ((i%p.W>0 && zones.Index(p.Y[i])!=zones.Index(p.Y[i-1]))||
                      (i>=p.W && zones.Index(p.Y[i])!=zones.Index(p.Y[i-p.W])))){
                pixels[k]=45;pixels[k+1]=192;pixels[k+2]=255;
            }else if(mode==5 && (hi==255||hi==0)){
                pixels[k]=(byte)(hi==0?255:30);pixels[k+2]=hi;
            }else pixels[k]=pixels[k+1]=pixels[k+2]=v;
        }
        return p.Bitmap(pixels);
    }
}
