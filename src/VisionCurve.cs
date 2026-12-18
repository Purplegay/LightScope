using System.Globalization;
using System.Xml;
using System.Xml.Linq;
namespace LightScope;

sealed record VisionCurve(int[] X,int[] Y,int Refine)
{
    static readonly XNamespace R="http://www.w3.org/1999/02/22-rdf-syntax-ns#",
        C="http://ns.adobe.com/camera-raw-settings/1.0/",A="adobe:ns:meta/";
    public static VisionCurve Linear=>new([0,255],[0,255],0);
    public static VisionCurve Suggest(Photo p,int refine){
        int low=p.Quantile(.01),mid=p.Quantile(.5),high=p.Quantile(.99);
        if(high-low<36)throw new InvalidDataException("亮度跨度太小，请手动布点。");
        // 仅适度扩展两端，避免强行把低调人像的中位数推到 128。
        var pairs=new SortedDictionary<int,int>{{0,0},{255,255}};
        int bottom=Math.Max(0,low-Math.Min(55,(int)Math.Round(low*.7)));
        int top=Math.Min(255,high+Math.Min(52,(int)Math.Round((255-high)*.68)));
        if(low>=5)pairs[low]=bottom;
        if(mid>low+10 && mid<high-10)pairs[mid]=Math.Clamp(mid,bottom+1,top-1);
        if(high<=250)pairs[high]=top;
        return new(pairs.Keys.ToArray(),pairs.Values.ToArray(),refine);
    }
    public static VisionCurve Read(string file){
        using var stream=File.OpenRead(file);
        using var reader=XmlReader.Create(stream,new XmlReaderSettings{
            DtdProcessing=DtdProcessing.Prohibit,XmlResolver=null,MaxCharactersInDocument=16*1024*1024});
        var xml=XDocument.Load(reader);
        var entries=xml.Descendants(R+"RDF").Where(r=>!r.Ancestors(R+"RDF").Any())
            .Elements(R+"Description").Where(d=>d.Element(C+"ToneCurvePV2012")!=null).ToArray();
        if(entries.Length!=1)throw new InvalidDataException("需要一条全局 RGB 点曲线 ToneCurvePV2012。请在 ACR 保存含点曲线的 XMP。");
        var d=entries[0];
        var rows=d.Elements(C+"ToneCurvePV2012").Single().Elements(R+"Seq").Single().Elements(R+"li").ToArray();
        if(rows.Length<2||rows.Length>256)throw new InvalidDataException("点数应为 2–256。");
        var x=new int[rows.Length];var y=new int[rows.Length];
        for(int i=0;i<rows.Length;i++){
            var pair=rows[i].Value.Split(',');
            if(pair.Length!=2 || !int.TryParse(pair[0],out x[i])||!int.TryParse(pair[1],out y[i])||
                x[i]<0||x[i]>255||y[i]<0||y[i]>255||i>0&&x[i]<=x[i-1])
                throw new InvalidDataException("曲线点需在 0–255 内，输入必须递增。");
        }
        string value=(string?)d.Attribute(C+"CurveRefineSaturation")??(string?)d.Element(C+"CurveRefineSaturation")??"100";
        if(!double.TryParse(value,NumberStyles.Float,CultureInfo.InvariantCulture,out double raw) ||
            !double.IsFinite(raw)||raw<0||raw>100||raw!=Math.Round(raw))throw new InvalidDataException("优化饱和度应为 0–100 的整数。");
        return new(x,y,(int)raw);
    }
    public byte[] Table(){
        var lut=Model.Table(X,Y);
        Array.Fill(lut,(byte)Y[0],0,X[0]);
        Array.Fill(lut,(byte)Y[^1],X[^1],256-X[^1]);
        return lut;
    }
    public string Nodes=>string.Join("   ",X.Zip(Y,(x,y)=>$"{x}→{y}"));
    public void Write(Stream stream){
        var id=Guid.NewGuid().ToString("N").ToUpperInvariant();
        var d=new XElement(R+"Description",new XAttribute(R+"about",""),
            new XAttribute(XNamespace.Xmlns+"crs",C),
            new XAttribute(C+"PresetType","Normal"),new XAttribute(C+"UUID",id),
            new XAttribute(C+"SupportsAmount","False"),new XAttribute(C+"SupportsColor","True"),
            new XAttribute(C+"SupportsMonochrome","True"),new XAttribute(C+"SupportsNormalDynamicRange","True"),
            new XAttribute(C+"Version","15.3"),
            new XAttribute(C+"CurveRefineSaturation",Refine),new XAttribute(C+"ToneCurveName2012","Custom"),
            new XAttribute(C+"HasSettings","True"),
            new XElement(C+"Name",new XElement(R+"Alt",new XElement(R+"li",
                new XAttribute(XNamespace.Xml+"lang","x-default"),"LightScope RGB "+id[..6]))),
            new XElement(C+"ToneCurvePV2012",new XElement(R+"Seq",
                X.Zip(Y,(x,y)=>new XElement(R+"li",$"{x}, {y}")))));
        var doc=new XDocument(new XElement(A+"xmpmeta",new XAttribute(XNamespace.Xmlns+"x",A),
            new XElement(R+"RDF",new XAttribute(XNamespace.Xmlns+"rdf",R),d)));
        doc.Save(stream);
    }
    // 本地 sRGB 近似。0 端按最大通道的比例保留 HSV 饱和度，100 端逐通道查表。
    public byte[] Pixels(Photo p){
        var lut=Table();var bytes=p.Bgr.ToArray();
        int amount=Refine;
        Parallel.For(0,p.H,y=>{
            for(int i=4*y*p.W;i<4*(y+1)*p.W;i+=4){
                int hi=Math.Max(bytes[i],Math.Max(bytes[i+1],bytes[i+2]));
                for(int ch=i;ch<i+3;ch++){
                    int v=bytes[ch];
                    int keep=hi==0?lut[0]:(v*lut[hi]+hi/2)/hi;
                    bytes[ch]=(byte)((amount*lut[v]+(100-amount)*keep+50)/100);
                }
            }
        });
        return bytes;
    }
    public Study Restore(Study source){
        var p=source.Full;
        var result=new Photo(p.W,p.H,Pixels(p),"已还原 · "+p.Name,"VisionLOG RGB 预览 · sRGB");
        return Study.Create(result,source.Area);
    }
}
