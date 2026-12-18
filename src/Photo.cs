namespace LightScope;

sealed class Photo
{
    public readonly int W,H;
    public readonly string Name,Info;
    public readonly byte[] Bgr;
    public readonly float[] Y;
    public readonly BitmapSource Original;
    public readonly int[] Histogram=new int[256];
    public readonly Band[] Bands=Enumerable.Range(0,7).Select(_=>new Band()).ToArray();
    public int Black,Clipped;
    public static readonly double[] Linear=Enumerable.Range(0,256).Select(i=>{
        double v=i/255d;
        return v<=.04045?v/12.92:Math.Pow((v+.055)/1.055,2.4);
    }).ToArray();
    public static int Encode(double y)=>Math.Clamp((int)Math.Round(255*(y<=.0031308?12.92*y:1.055*Math.Pow(y,1/2.4)-.055)),0,255);
    public static double Ev(double y,double reference)=>Math.Log2(Math.Max(1e-7,y)/reference);
    public static string Stops(double y,double reference)=>y<=0?"−∞":Ev(y,reference).ToString("+0.00;-0.00;0.00");

    public Photo(int w,int h,byte[] data,string name,string info)
    {
        W=w;H=h;Bgr=data;Name=name;Info=info;
        Original=Bitmap(data);
        Y=new float[w*h];
        for(int i=0;i<Y.Length;i++){
            int b=data[i*4],g=data[i*4+1],r=data[i*4+2];
            double y=.2126*Linear[r]+.7152*Linear[g]+.0722*Linear[b];
            Y[i]=(float)y;
            int code=Encode(y);
            Histogram[code]++;
            Bands[Band.Index(code)].Add(r,g,b);
            if(b+g+r==0) Black++;
            if(b==255 || g==255 || r==255) Clipped++;
        }
    }

    public BitmapSource Bitmap(byte[] pixels){
        var result=BitmapSource.Create(W,H,96,96,PixelFormats.Bgr32,null,pixels,W*4);
        result.Freeze();
        return result;
    }

    public int At(Point p)=>Math.Clamp((int)Math.Round(p.Y),0,H-1)*W+Math.Clamp((int)Math.Round(p.X),0,W-1);
    public Color Pixel(int i)=>Color.FromRgb(Bgr[i*4+2],Bgr[i*4+1],Bgr[i*4]);
    public int Quantile(double fraction){
        int n=0;
        for(int i=0;i<256;i++) if((n+=Histogram[i])>=fraction*Y.Length) return i;
        return 255;
    }

    public static Photo Read(string path){
        using var stream=File.OpenRead(path);
        var frame=Camera.Read(stream,path,out string origin);
        int w=frame.PixelWidth,h=frame.PixelHeight;
        if(w<2 || h<2 || (long)w*h>150_000_000) throw new Exception("请使用宽高至少 2 px、总像素不超过 1.5 亿的照片。");
        int orientation=1;
        if(frame.Metadata is BitmapMetadata meta)
            foreach(string key in new[]{"/app1/ifd/{ushort=274}","/ifd/{ushort=274}"}){
                try { if(meta.GetQuery(key) is ushort o) orientation=o; } catch(NotSupportedException) {}
            }
        BitmapSource src=frame;
        string profile="假定 sRGB";
        if(frame.ColorContexts is {Count:>0} contexts){
            src=new ColorConvertedBitmap(frame,contexts[0],new ColorContext(PixelFormats.Bgra32),PixelFormats.Bgra32);
            profile="ICC → sRGB";
        }
        if(src.Format!=PixelFormats.Bgra32)
            src=new FormatConvertedBitmap(src,PixelFormats.Bgra32,null,0);
        double scale=Math.Min(1,3200d/Math.Max(w,h));
        if(scale<1) src=new TransformedBitmap(src,new ScaleTransform(scale,scale));
        var transform=new TransformGroup();
        if(orientation is 2 or 5 or 7) transform.Children.Add(new ScaleTransform(-1,1));
        if(orientation==4) transform.Children.Add(new ScaleTransform(1,-1));
        if(orientation is 3 or 5 or 6 or 7 or 8)
            transform.Children.Add(new RotateTransform(orientation switch {3=>180,5 or 8=>270,_=>90}));
        if(transform.Children.Count>0) src=new TransformedBitmap(src,transform);
        var data=new byte[src.PixelWidth*src.PixelHeight*4];
        src.CopyPixels(data,src.PixelWidth*4,0);
        for(int i=3;i<data.Length;i+=4) if(data[i]!=255)
            throw new Exception("照片含透明区域。请先在指定背景上合并图层再分析。");
        return new Photo(src.PixelWidth,src.PixelHeight,data,Path.GetFileName(path),
            origin+$"{w} × {h}   ·   {profile}"+(scale<1?"   ·   已缩样":""));
    }
}
