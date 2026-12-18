using System.IO.Compression;
namespace LightScope;
partial class MatchWindow
{
    internal void TestLayout(string folder,StyleRender renderer,References reference){
        SetSource(renderer);SetRefs(reference);
        Set(new(45,45,50,65,70,35));timer.Stop();
        var t=new Transfer(renderer.Profile,reference.Average,Current());
        Present(t,renderer.Preview(t));
        for(int k=1;k<=6;k++)Mode.SelectedIndex=k;
        Mode.SelectedIndex=0;
        var size=new Size(1280,840);
        Board.Measure(size);Board.Arrange(new Rect(size));Board.UpdateLayout();
        var target=new RenderTargetBitmap(1280,840,96,96,PixelFormats.Pbgra32);
        target.Render(Board);
        using var stream=File.Create(Path.Combine(folder,"transfer.png"));
        MatchPackage.Png(stream,target);
        size=new Size(920,600);Board.Measure(size);Board.Arrange(new Rect(size));Board.UpdateLayout();
        if(OutZone.ActualWidth<210||RefZone.ActualWidth<210||Pack.ActualWidth<86)throw new Exception("small transfer window");
        var track=(System.Windows.Controls.Primitives.Track)sliders[0].Template.FindName("PART_Track",sliders[0]);
        if(track.Maximum!=100||track.Value!=45||track.Thumb.ActualWidth<=0)throw new Exception("slider track disconnected");
        sliders[0].Value=62;
        if(Current().Tone!=62 || Pack.IsEnabled)throw new Exception("stale transfer");
        timer.Stop();
    }
}
static class TransferTests
{
    static void Require(bool ok,string reason){if(!ok)throw new Exception(reason);}
    public static void Run(string folder,TextWriter log){
        int[] gap=Enumerable.Repeat(120,256).ToArray();
        Require(StyleProfile.Gap(gap).Contains("未见"),"flat histogram");
        Array.Clear(gap,206,7);
        Require(StyleProfile.Gap(gap).Contains("206–212"),"known highlight gap");
        log.WriteLine("PASS highlight gap 206–212 and negative control");
        var p=Sample.Create();
        var source=Study.Create(p,Int32Rect.Empty);
        var renderer=new StyleRender(source);
        var input=renderer.Profile;
        var data=p.Bgr.ToArray();
        for(int i=0;i<data.Length;i+=4){
            data[i]=StyleProfile.Clip(data[i]*1.05+29);
            data[i+1]=StyleProfile.Clip(data[i+1]*1.1+16);
            data[i+2]=StyleProfile.Clip(data[i+2]*.99+12);
        }
        var q=new Photo(p.W,p.H,data,"合成冷调参考","sRGB");
        var target=StyleProfile.Read(Study.Create(q,Int32Rect.Empty));
        var reference=new References([target],q.Original,[]);
        var zero=new Transfer(input,target,new(0,0,0,0,0,0));
        var same=new Transfer(input,input,new());
        foreach(var t in new[]{zero,same}){
            for(int i=0;i<256;i++){
                var c=Color.FromRgb((byte)i,(byte)(255-i),(byte)(i/2));
                Require(t.Apply(c)==c,"identity "+i);
            }
        }
        var edits=Enumerable.Range(0,4).Select(_=>new int?[17]).ToArray();
        edits[3][9]=158;edits[0][6]=89;
        var manual=new Transfer(input,input,new(0,0,0,0,0,0),edits);
        Require(manual.Edited&&manual.Master[6]==89&&manual.RGB[2][9]==158&&manual.Apply(Color.FromRgb(144,144,144)).B==158,"manual nodes");
        var style=new Transfer(input,target,new());
        var png=renderer.Preview(style);
        string demo=Path.Combine(folder,"demo-source.png");
        using(var stream=File.Create(demo))MatchPackage.Png(stream,p.Original);
        string name=Path.Combine(folder,"transfer.zip");
        MatchPackage.Write(name,renderer,reference,style,png);
        using var zip=ZipFile.OpenRead(name);
        Require(zip.Entries.Count==12,"package");
        using(var stream=zip.GetEntry("Result.png")!.Open()){
            var path=Path.Combine(folder,"processed.png");
            using(var output=File.Create(path))stream.CopyTo(output);
            var result=Photo.Read(path);
            double Error(Photo photo)=>Enumerable.Range(1,99).Average(i=>Math.Abs(photo.Quantile(i/100d)-target.Quantiles[i]));
            log.WriteLine($"Luma quantile MAE {Error(p):F2} -> {Error(result):F2}");
            Require(Error(result)<Error(p)*.8,"match luminance");
        }
        using(var reader=new StreamReader(zip.GetEntry("Global.cube")!.Open())){
            Require(reader.ReadToEnd().Split('\n',StringSplitOptions.RemoveEmptyEntries).Length==35939,"LUT");
        }
        foreach(string file in new[]{"01-tone.acv","02-color.acv"}){
            using var acv=zip.GetEntry(file)!.Open();
            int Word()=>acv.ReadByte()*256+acv.ReadByte();
            Require(Word()==4&&Word()==4,"ACV header");
            for(int k=0;k<4;k++){
                bool simple=k>0&&file.StartsWith("01");
                int[] axis=simple?[0,255]:StyleProfile.Axis;
                int[] y=simple?axis:k>0?style.RGB[k-1]:file.StartsWith("01")?style.Master:axis;
                Require(Word()==axis.Length,"ACV count");
                for(int i=0;i<axis.Length;i++)Require(Word()==y[i]&&Word()==axis[i],"ACV nodes");
            }
        }
        var roi=new StyleRender(Study.Create(p,new(220,110,840,590)));
        var warm=new Transfer(input,input,new(0,0,0,75,95,0,true));
        Color Gray(byte v)=>warm.Apply(Color.FromRgb(v,v,v));
        Require(Gray(70).R>Gray(70).B&&Gray(176).B>Gray(176).R,"split");
        var buffer=new byte[data.Length];roi.Preview(warm).CopyPixels(buffer,p.W*4,0);
        int changed=0;
        for(int i=0;i<p.Y.Length;i++){
            if(Enumerable.Range(0,3).Any(k=>buffer[4*i+k]!=p.Bgr[4*i+k])){
                Require(i%p.W>=220 && i%p.W<1060 && i/p.W>=110 && i/p.W<700,"ROI leak");changed++;
            }
        }
        Require(changed>10000,"ROI unchanged");
        Require(References.Load([demo,demo]).All.Count==1,"duplicate");
        Require(StyleProfile.Combine([input,input,target]).Quantiles.SequenceEqual(input.Quantiles),"median");
        log.WriteLine($"PASS match, identity, split, ROI ({changed}), package, ACV nodes, LUT, dedup, median");
        new MatchWindow(source,[]).TestLayout(folder,renderer,reference);
        log.WriteLine("PASS migration controls and masks");
    }
}
