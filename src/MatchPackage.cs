using System.IO.Compression;
using System.Text;
using System.Globalization;
namespace LightScope;
static class MatchPackage
{
    public static void Png(Stream stream,BitmapSource image){
        var encoder=new PngBitmapEncoder();encoder.Frames.Add(BitmapFrame.Create(image));
        using var memory=new MemoryStream();encoder.Save(memory);memory.Position=0;memory.CopyTo(stream);
    }
    public static void Cube(Stream stream,Transfer t){
        using var writer=new StreamWriter(stream,new UTF8Encoding(false),65536,true);
        writer.WriteLine("TITLE \"LightScope global style\"");
        writer.WriteLine("LUT_3D_SIZE 33");
        string[] values=Enumerable.Range(0,256).Select(i=>(i/255d).ToString("F7",CultureInfo.InvariantCulture)).ToArray();
        for(int b=0;b<=32;b++)for(int g=0;g<=32;g++)for(int r=0;r<=32;r++){
            byte Channel(int i)=>StyleProfile.Clip(i*255/32d);
            var c=t.Apply(Color.FromRgb(Channel(r),Channel(g),Channel(b)));
            writer.WriteLine($"{values[c.R]} {values[c.G]} {values[c.B]}");
        }
    }
    static string Positions(int[] v)=>string.Join("  ",StyleProfile.Axis.Zip(v,(x,y)=>$"{x}→{y}"));
    public static string Guide(StyleRender image,References refs,Transfer t){
        var p=image.Source.Full;var k=t.Knobs;
        var text=new StringBuilder();
        text.AppendLine($"LightScope 1.7   本地风格迁移\n底片   {p.Name}    {p.Info}    处理尺寸 {p.W} × {p.H}\n{image.Source.Info}");
        if(p.Info.StartsWith("VisionLOG RGB"))text.AppendLine("此包只含还原之后的风格层。打开已还原底片 Base.png 或在 ACR 已应用还原曲线的等构图照片，再执行 PS 操作。不要对原灰片直接套用。");
        text.AppendLine($"影调 {k.Tone}%   偏色 {k.Color}%   饱和度匹配 {k.Saturation}%   高光折点 {k.Knee}%   暗橙亮蓝 {k.Split}%   暖肤保护 {k.Protect}%   {(k.Local?"选区内应用":"整张应用")}");
        text.AppendLine("参考图只影响统计。曲线描述对这张底片的调整，无法证明作者用过这些步骤。");
        if(t.Edited)text.AppendLine("本次曲线含手动节点调整。下方已记录限制斜率后的实际控制点。");
        if(t.Flat)text.AppendLine("输入或参考的亮度跨度太小，已关闭自动影调匹配。");
        text.AppendLine("\nPhotoshop   任选一种方式");
        text.AppendLine("① 完整解压，打开与分析时相同的 RGB 底片，使用 文件 → 脚本 → 浏览，选择 Layers.jsx。它将复制文档，在副本创建调整组并尝试导入组蒙版，不保存文档。建议先核对文档比例与组蒙版。");
        text.AppendLine("② 手工从下向上建立两个正常模式曲线层，依次载入 01-tone.acv 和 02-color.acv，最上方添加色相/饱和度，总饱和度 "+t.Saturation+"。");
        text.AppendLine("③ 快速试色可单独建立颜色查找层，载入 Global.cube。不要和上面的调整组叠加。");
        text.AppendLine("② 和 ③ 需手动载入 mask-apply.png。将蒙版缩放到同构图的原尺寸，全选复制，Alt 单击组蒙版或 LUT 蒙版缩略图，粘贴。白显黑藏。");
        text.AppendLine("Result.png 是本软件渲染效果，基于分析尺寸和 8 位 sRGB。PS 曲线插值、饱和度算法、配置文件或 LUT 插值可能产生差异。");
        text.AppendLine("mask-1 至 mask-5 依次是高光急变、蓝过渡、暗橙、局部反差和暖肤候选。它们供局部微调，不需全叠。肤色按颜色近似，注意衣物与灯光误选。");
        text.AppendLine("\n局部试调   以下为可选起点，不包含在 Result.png 中。");
        text.AppendLine("亮部折点   在组内新建曲线，混合模式选明度，挂 mask-1。试 160→153、195→203、228→228，从 15% 不透明度开始，避免鼻尖、眼白和轮廓出现白边。");
        text.AppendLine("冷暖分离   新建曲线，试蓝通道 96→96、164→175、225→225，用黑蒙版在明暗交界轻刷。若底片已有偏蓝边缘，可用 mask-2 限定。另建蓝通道 64→55、128→128 曲线挂 mask-3，加深现有暗橙，不动中性黑。");
        text.AppendLine("形体反差   在明度模式下试 75→70、180→185，挂 mask-4 从 10% 开始。若皮肤过硬，用 mask-5 选区在该蒙版上涂黑减弱，注意排除背景。");
        text.AppendLine("渐变映射   取下方有数据的暗、中、亮三至五档，按百分比放置色标。先试颜色模式 10%，保留底片原有明暗。");
        text.AppendLine("\n本次迁移曲线   "+t.Slopes());
        text.AppendLine("复合  "+Positions(t.Master));
        for(int i=0;i<3;i++)text.AppendLine("RGB"[i]+"     "+Positions(t.RGB[i]));
        text.AppendLine("下方每段为输入范围、复合斜率、红绿蓝斜率。大于 1 增强该段反差。");
        double S(int[] v,int i)=>Transfer.Slope(v,i);
        for(int i=0;i<16;i++)text.AppendLine($"{StyleProfile.Axis[i]}–{StyleProfile.Axis[i+1]}   {S(t.Master,i):F2}   {S(t.RGB[0],i):F2}  {S(t.RGB[1],i):F2}  {S(t.RGB[2],i):F2}");
        text.AppendLine("\n亮部急变按 3×3 平滑后跨两像素亮度变化至少 32 级、中心码值至少 128 统计。蓝带 b* < −7，暖橙 b* > 9 且 a* > 4。纹理、遮挡和物体边界也会触发。");
        text.AppendLine("高光缺阶单独检查亮度直方图。≥176 的像素中，在两侧各四级样本充足时，连续 3–18 级的平均频数低于两侧较低均值的 18% 才提示。物体分色、压缩和缩图也可能导致空档。");
        text.AppendLine("底片   "+t.Input.EdgeText()+t.Input.Highlights);
        text.AppendLine(StyleProfile.Common(refs.All));
        text.AppendLine("票数分母为有至少两档有效均色的作品数。暗部 32–112、中亮 128–208，各有超过半数有效档达到色偏阈值记一票。每档需至少占画面 0.2%。");
        foreach(var r in refs.All)text.AppendLine(r.Label+"   "+r.EdgeText()+r.Highlights+"   通道交叉 "+r.Crossings());
        text.AppendLine("\n参考色标与轨迹   "+t.Reference.Label+"\n通道交叉   "+t.Reference.Crossings());
        text.AppendLine("均色按亮度分档。H 为平均色的 HSV 色相，C* 为像素的 Lab 色度均值。可在渐变映射中用有支持的颜色试样，按需降低不透明度。");
        for(int i=0;i<17;i++){
            var color=t.Reference.Swatches[i];
            int n=refs.All.Count(r=>r.Support[i]>.0005);
            text.AppendLine($"{StyleProfile.Axis[i]/255d:P1}   {n}/{refs.All.Count}  "+
                (t.Reference.Support[i]<.0005?"数据不足":$"{Band.Hex(color)}   {Band.Describe(color)}   C* {t.Reference.Chroma[i]:F1}"));
        }
        return text.ToString();
    }
    public static void Write(string file,StyleRender image,References refs,Transfer t,BitmapSource result){
        using var zip=ZipFile.Open(file,ZipArchiveMode.Create);
        void Save(string name,Action<Stream> action){
            using var stream=zip.CreateEntry(name).Open();
            action(stream);
        }
        Save("PS.txt",s=>s.Write(Encoding.UTF8.GetBytes(Guide(image,refs,t))));
        Save("Layers.jsx",s=>s.Write(Encoding.UTF8.GetBytes(LayerScript.Build(t))));
        Save("Result.png",s=>Png(s,result));
        Save("Global.cube",s=>Cube(s,t));
        Save("01-tone.acv",s=>Recipe.WriteCurve(s,t.Master,null,StyleProfile.Axis));
        Save("02-color.acv",s=>Recipe.WriteCurve(s,StyleProfile.Axis,t.RGB,StyleProfile.Axis));
        for(int i=0;i<6;i++)Save(i==0?"mask-apply.png":$"mask-{i}.png",s=>Png(s,image.Gray(image.Get(i,t.Knobs))));
    }
    public static int Run(string[] args){
        try{
            var src=Photo.Read(args[1]);
            var image=new StyleRender(Study.Create(src,Optics.Paper(src)));
            var refs=References.Load(args.Skip(3).ToArray());
            var knobs=args[0]=="--transfer-split"?Strength.OrangeBlue:new Strength();
            var t=new Transfer(image.Profile,refs.Average,knobs with {Local=image.Source.Local!=src});
            Write(args[2],image,refs,t,image.Preview(t));
            return 0;
        }catch(Exception ex){Console.Error.WriteLine(ex);return 1;}
    }
}
