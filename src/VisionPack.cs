using System.IO.Compression;
using System.Text;
namespace LightScope;
static class VisionPack
{
    public static void Save(string path,Study before,VisionCurve curve,Study after){
        using var zip=ZipFile.Open(path,ZipArchiveMode.Create);
        using(var stream=zip.CreateEntry("Vision-RGB.xmp").Open())curve.Write(stream);
        using(var stream=zip.CreateEntry("Base.png").Open())MatchPackage.Png(stream,after.Full.Original);
        string text=$"""
LightScope 1.7   VisionLOG 还原
输入   {before.Full.Name}    {before.Full.Info}
统计   {before.Info}
RGB 复合点曲线   {curve.Nodes}
优化饱和度   {curve.Refine}

处理顺序
在 ACR / Lightroom 里打开原始 RAW，选好与本次灰片相同的 VisionLOG 配置和基本调整。
导入 Vision-RGB.xmp 作为预设，应用一次。检查点曲线和优化饱和度。未写入相机配置、曝光、白平衡、分通道曲线或蒙版。
如软件版本不识别预设，在 RGB 复合点曲线里照上面坐标手动输入即可。已有另一条复合点曲线时请先留副本，同一曲线槽会被替换。
此包只含还原阶段。需要调色时，把还原后的图像带到 PS，再执行风格迁移包的操作。
Base.png 是本地 8 位 sRGB 还原预览，已应用曲线。请勿再次套还原预设。
原尺寸精修优先使用 ACR 的实际还原结果，可将其重新导出后直接进入“风格迁移”。

亮度分位 P1 / P10 / P50 / P90 / P99
之前   {Study.Range(before.Local)}
之后   {Study.Range(after.Local)}
任一通道达到 255 的像素占比   {before.Local.Clipped/(double)before.Local.Y.Length:P2} → {after.Local.Clipped/(double)after.Local.Y.Length:P2}

选区只影响测量和建议，复合曲线作用整张图。软件不解析 VisionLOG DCP，也不直接显影 RAW。
预览采用单调分段三次插值。在 0 端按最大通道同比缩放，尽量保留 HSV 饱和度，在 100 端对三个通道查同一条曲线，中间值混合。Adobe 的 RAW 渲染、色域和插值可能不同。
""";
        using var note=zip.CreateEntry("还原说明.txt").Open();
        note.Write(Encoding.UTF8.GetBytes(text));
    }
    public static int Run(string[] args){
        if(args.Length!=4)return 2;
        try{
            var input=Study.Create(Photo.Read(args[1]),Int32Rect.Empty);
            var curve=VisionCurve.Read(args[2]);
            Save(args[3],input,curve,curve.Restore(input));
            return 0;
        }catch(Exception ex){Console.Error.WriteLine(ex.Message);return 1;}
    }
}
