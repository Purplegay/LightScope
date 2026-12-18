using System.IO.Compression;
using System.Xml;
namespace LightScope;
partial class VisionWindow
{
    internal void CheckLayout(string folder,VisionCurve c,Study output){
        Set(c,"当前为合成测试图。",2);timer.Stop();Display(output);
        var size=new Size(1190,840);
        Board.Measure(size);Board.Arrange(new Rect(size));Board.UpdateLayout();
        var target=new RenderTargetBitmap(1190,840,96,96,PixelFormats.Pbgra32);
        target.Render(Board);
        using var file=File.Create(System.IO.Path.Combine(folder,"vision.png"));
        MatchPackage.Png(file,target);
        size=new Size(920,600);
        Board.Measure(size);Board.Arrange(new Rect(size));Board.UpdateLayout();
        if(Levels.Children.Count!=5 || Refine.ActualWidth<250 || Next.ActualWidth<90)throw new Exception("small vision window");
        Edit(85,63);
        if(curve.X[2]!=85||curve.Y[2]!=63||Next.IsEnabled)throw new Exception("stale curve");
        RemoveAt(2);timer.Stop();
        if(curve.X.Length!=c.X.Length-1)throw new Exception("remove");
    }
}
static class VisionTests
{
    static void Assert(bool ok,string reason){if(!ok)throw new Exception(reason);}
    public static void Run(string folder,TextWriter log){
        var p=Sample.Create();var input=Study.Create(p,new(25,60,1100,780));
        string src=Path.Combine(folder,"sample.xmp");
        File.WriteAllText(src,"""
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" crs:Exposure2012="+2.00" crs:CurveRefineSaturation="0">
<crs:ToneCurvePV2012><rdf:Seq>
<rdf:li>4, 8</rdf:li><rdf:li>38, 22</rdf:li><rdf:li>83, 61</rdf:li>
<rdf:li>136, 140</rdf:li><rdf:li>198, 229</rdf:li><rdf:li>251, 252</rdf:li>
</rdf:Seq></crs:ToneCurvePV2012>
<crs:ToneCurvePV2012Red><rdf:Seq><rdf:li>0, 15</rdf:li><rdf:li>255, 200</rdf:li></rdf:Seq></crs:ToneCurvePV2012Red>
</rdf:Description></rdf:RDF></x:xmpmeta>
""");
        var c=VisionCurve.Read(src);
        var table=c.Table();
        Assert(c.X.Length==6&&c.Refine==0&&table[0]==8&&table[255]==252&&table[83]==61,"parsed curve");
        foreach(int amount in new[]{0,31,100}){
            string file=Path.Combine(folder,$"curve-{amount}.xmp");
            using(var stream=File.Create(file))(c with {Refine=amount}).Write(stream);
            var read=VisionCurve.Read(file);
            Assert(read.Nodes==c.Nodes&&read.Refine==amount,"XMP roundtrip");
            Assert(!File.ReadAllText(file).Contains("Exposure2012")&&!File.ReadAllText(file).Contains("ToneCurvePV2012Red"),"unrelated settings copied");
            Assert((VisionCurve.Linear with {Refine=amount}).Pixels(p).SequenceEqual(p.Bgr),"linear identity");
        }
        log.WriteLine("PASS Vision XMP irregular nodes and moved endpoints, roundtrip 0/31/100, RGB isolation, linear identity");
        var rgb=new Photo(2,2,Enumerable.Repeat(new byte[]{60,90,198,255},4).SelectMany(a=>a).ToArray(),"RGB","test");
        var a=c.Pixels(rgb);var b=(c with {Refine=100}).Pixels(rgb);
        Assert(a[2]==229 && a[0]==69 && b[0]==table[60] && b[0]!=a[0],"refine endpoints");
        var restored=c.Restore(input);
        Assert(restored.Area==input.Area&&restored.Full!=input.Full,"area");
        Assert(VisionCurve.Suggest(input.Local,0).Table().Length==256,"auto start");
        var name=Path.Combine(folder,"base.zip");
        VisionPack.Save(name,input,c,restored);
        using var zip=ZipFile.OpenRead(name);
        Assert(zip.Entries.Count==3&&zip.GetEntry("Base.png")!=null,"base export");
        log.WriteLine("PASS Vision refine, ROI, suggestion and restore package");
        var bad=Path.Combine(folder,"bad.xmp");
        File.WriteAllText(bad,File.ReadAllText(src).Replace("83, 61","37, 61"));
        try{VisionCurve.Read(bad);throw new Exception("bad order accepted");}catch(InvalidDataException){}
        File.WriteAllText(bad,"<!DOCTYPE test><test/>");
        try{VisionCurve.Read(bad);throw new Exception("DTD accepted");}catch(XmlException){}
        var render=new StyleRender(restored);
        var refs=new References([render.Profile],restored.Full.Original,[]);
        var t=new Transfer(render.Profile,refs.Average,new());
        Assert(MatchPackage.Guide(render,refs,t).Contains("只含还原之后"),"missing stage");
        var bytes=new byte[p.Bgr.Length];render.Preview(t).CopyPixels(bytes,p.W*4,0);
        for(int k=0;k<bytes.Length;k++)if(k%4!=3)Assert(bytes[k]==restored.Full.Bgr[k],"restore doubled");
        new VisionWindow(input,[]).CheckLayout(folder,c,restored);
        log.WriteLine("PASS Vision invalid data, DTD block, no duplicate restore, input and UI layout");
    }
}
