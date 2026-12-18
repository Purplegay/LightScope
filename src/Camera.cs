namespace LightScope;

static class Camera
{
    static readonly string[] raw=[".arw",".cr2",".cr3",".dng",".nef",".raf",".rw2",".orf"];
    public static bool IsRaw(string path)=>raw.Contains(Path.GetExtension(path),StringComparer.OrdinalIgnoreCase);

    // 无系统解码器时只取文件里已显影的 JPEG。明确标注来源，不能用于估计传感器曝光余量。
    public static BitmapFrame Embedded(Stream stream){
        if(stream.Length>512*1024*1024) throw new IOException("无系统解码器且文件超过预览大小限制。");
        stream.Position=0;
        var bytes=new byte[stream.Length];stream.ReadExactly(bytes);
        BitmapFrame? best=null;
        int attempts=0;
        for(int i=0;i<bytes.Length-3 && attempts<32;i++){
            if(bytes[i]!=255||bytes[i+1]!=216||bytes[i+2]!=255)continue;
            if(bytes[i+3]<192||bytes[i+3]>254)continue;
            attempts++;
            try{
                using var block=new MemoryStream(bytes,i,bytes.Length-i,false);
                var frame=new JpegBitmapDecoder(block,BitmapCreateOptions.PreservePixelFormat,BitmapCacheOption.OnLoad).Frames[0];
                if(frame.PixelWidth<320||frame.PixelHeight<240)continue;
                if(best==null || (long)frame.PixelWidth*frame.PixelHeight>(long)best.PixelWidth*best.PixelHeight)best=frame;
            }catch(Exception e) when(e is IOException or NotSupportedException or ArgumentException or System.Runtime.InteropServices.COMException){}
        }
        return best??throw new NotSupportedException("系统无法解码此 RAW，也未找到可用的内嵌 JPEG。请用相机软件导出 sRGB TIFF。");
    }

    public static BitmapFrame Read(Stream stream,string path,out string label){
        bool camera=IsRaw(path);
        label=camera?"RAW 容器 · 系统渲染帧 · ":"";
        try{
            var decoder=BitmapDecoder.Create(stream,BitmapCreateOptions.PreservePixelFormat|BitmapCreateOptions.IgnoreColorProfile,BitmapCacheOption.OnLoad);
            if(!camera || decoder is not TiffBitmapDecoder)return decoder.Frames[0];
        }catch(NotSupportedException) when(Path.GetExtension(path).Equals(".webp",StringComparison.OrdinalIgnoreCase)){
            label="WebP 本机解码 · ";return Webp.Decode(stream);
        }catch(Exception e) when(camera && e is IOException or NotSupportedException or ArgumentException or System.Runtime.InteropServices.COMException){}
        label="RAW 容器 · 内嵌 JPEG · ";
        return Embedded(stream);
    }
}
