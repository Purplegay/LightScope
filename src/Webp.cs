using System.Runtime.Loader;
using System.Runtime.InteropServices;
namespace LightScope;

static class Webp
{
    // 仅在系统没有 WebP 解码器时，按固定安装路径尝试本机已有的 Skia，不搜索当前目录。
    public static BitmapFrame Decode(Stream stream){
#if LOCAL_SKIA
        var dir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
            "Git","mingw64","libexec","git-core");
        string assembly=Path.Combine(dir,"SkiaSharp.dll");
        string native=Path.Combine(dir,"libSkiaSharp.dll");
        if(File.Exists(assembly)&&File.Exists(native)){
            lock(sync){
                if(!ready){
                    var skia=AssemblyLoadContext.Default.LoadFromAssemblyPath(assembly);
                    NativeLibrary.SetDllImportResolver(skia,(name,_,_)=>name=="libSkiaSharp"?NativeLibrary.Load(native):IntPtr.Zero);
                    ready=true;
                }
            }
            stream.Position=0;
            return ConvertImage(stream);
        }
#endif
        throw new NotSupportedException("未找到本地 WebP 解码器。可使用 PNG 或 JPG。");
    }
#if LOCAL_SKIA
    static readonly object sync=new();
    static bool ready;
    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    static BitmapFrame ConvertImage(Stream stream){
        using var codec=SkiaSharp.SKCodec.Create(stream);
        if(codec==null || (long)codec.Info.Width*codec.Info.Height>150000000)throw new InvalidDataException("WebP 数据异常或过大。");
        using var bitmap=SkiaSharp.SKBitmap.Decode(codec);
        if(bitmap==null)throw new InvalidDataException("WebP 解码失败。");
        using var data=bitmap.Encode(SkiaSharp.SKEncodedImageFormat.Png,100);
        using var memory=new MemoryStream(data.ToArray());
        return new PngBitmapDecoder(memory,BitmapCreateOptions.PreservePixelFormat,BitmapCacheOption.OnLoad).Frames[0];
    }
#endif
}
