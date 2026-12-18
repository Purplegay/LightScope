namespace LightScope;

sealed class StyleRender
{
    public readonly Study Source;
    public readonly StyleProfile Profile;
    public readonly byte[] Codes,Detail,Blue,Orange,Skin,Area,Highlight;
    public StyleRender(Study source){
        Source=source;Profile=StyleProfile.Read(source);
        var p=source.Full;
        Codes=Optics.Codes(p);
        var soft=Optics.Blur(Codes,p.W,p.H,2);
        var broad=Optics.Blur(soft,p.W,p.H,Math.Max(5,Math.Min(38,Math.Min(p.W,p.H)/45)));
        var box=source.Area;
        int n=Codes.Length;
        Detail=new byte[n];Blue=new byte[n];Orange=new byte[n];Skin=new byte[n];Area=new byte[n];Highlight=new byte[n];
        double feather=Math.Max(1,Math.Min(box.Width,box.Height)*.10);
        Parallel.For(0,p.H,y=>{
            for(int x=0;x<p.W;x++){
                int i=y*p.W+x;
                var c=p.Pixel(i);
                var lab=Lab.From(c);
                int v=Codes[i];
                double edge=Math.Min(Math.Min(x-box.X,box.X+box.Width-1-x),Math.Min(y-box.Y,box.Y+box.Height-1-y));
                Area[i]=source.Full==source.Local?(byte)255:StyleProfile.Clip(255*Ease(edge/feather));
                Detail[i]=StyleProfile.Clip(Math.Abs(soft[i]-broad[i])*5);
                int transition=0;
                if(x>0 && y>0 && x+1<p.W && y+1<p.H)
                    transition=Math.Max(Math.Abs(soft[i-1]-soft[i+1]),Math.Abs(soft[i-p.W]-soft[i+p.W]));
                Highlight[i]=StyleProfile.Clip(Ease((v-125)/90d)*Ease(transition/35d)*255);
                Blue[i]=StyleProfile.Clip(Ease((v-65)/85d)*Ease(-lab.B/20)*Ease(transition/18d)*255);
                Orange[i]=StyleProfile.Clip(Ease((175-v)/50d)*Ease(lab.A/13)*Ease(lab.B/18)*255);
                Skin[i]=StyleProfile.Clip(255*Ease((lab.A+1)/10)*Ease((lab.B+2)/10)
                    *Ease((46-lab.B)/14)*Ease((39-lab.A)/12)*Ease((v-32)/55d)*Ease((255-v)/35d));
            }
        });
        Skin=Optics.Blur(Skin,p.W,p.H,3);
    }
    static double Ease(double v){v=Math.Clamp(v,0,1);return v*v*(3-2*v);}
    public byte Weight(int i,Strength knobs)=>StyleProfile.Clip((knobs.Local?Area[i]:255)*(1-knobs.Protect*Skin[i]/25500d));
    public byte[] Protection(Strength knobs){
        var bytes=new byte[Codes.Length];
        for(int i=0;i<bytes.Length;i++)bytes[i]=Weight(i,knobs);
        return bytes;
    }
    public BitmapSource Gray(byte[] mask){
        Photo p=Source.Full;
        var image=BitmapSource.Create(p.W,p.H,96,96,PixelFormats.Gray8,null,mask,p.W);
        image.Freeze();return image;
    }
    public BitmapSource Preview(Transfer mapping){
        var p=Source.Full;
        var data=new byte[p.Bgr.Length];
        Parallel.For(0,p.H,y=>{
            int end=(y+1)*p.W;
            for(int i=y*p.W;i<end;i++){
                var result=mapping.Apply(p.Pixel(i));
                int k=i*4,w=Weight(i,mapping.Knobs);
                data[k]=(byte)((p.Bgr[k]*(255-w)+w*result.B+127)/255);
                data[k+1]=(byte)((p.Bgr[k+1]*(255-w)+w*result.G+127)/255);
                data[k+2]=(byte)((p.Bgr[k+2]*(255-w)+w*result.R+127)/255);
            }
        });
        return p.Bitmap(data);
    }
    public static string[] Names=["应用范围","高光急变","过渡偏蓝","暗橙区域","局部反差","暖肤候选"];
    public byte[] Get(int k,Strength knobs)=>k switch{1=>Highlight,2=>Blue,3=>Orange,4=>Detail,5=>Skin,_=>Protection(knobs)};
}

sealed record References(List<StyleProfile> All,BitmapSource Cover,string[] Files)
{
    public StyleProfile Average=>StyleProfile.Combine(All);
    public static References Load(string[] files){
        var profiles=new List<StyleProfile>();var seen=new HashSet<string>();
        BitmapSource? first=null;
        foreach(var file in files){
            var photo=Photo.Read(file);
            if(!seen.Add(Reading.KeyOf(photo)))continue;
            var study=Study.Create(photo,Optics.Paper(photo));
            first??=study.Local.Original;
            profiles.Add(StyleProfile.Read(study));
        }
        if(first==null)throw new Exception("请选择参考图。");
        return new(profiles,first,files);
    }
}
