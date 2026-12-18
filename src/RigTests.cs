using System.IO.Compression;
namespace LightScope;
partial class RigWindow
{
    internal void LayoutCheck(string folder){
        timer.Stop();
        var startAngle=Active.Angle;
        Flip.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(Active.Angle!=-startAngle)throw new Exception("mirror");
        Flip.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        Preset(3,"三点布光");
        sliders[0].Value=-48;
        if(Active.Angle!=-48)throw new Exception("angle");
        SideView.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(!side)throw new Exception("side view");
        TopView.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        timer.Stop();
        Preview.Source=LightPreview.Draw(lamps);
        foreach(int w in new[]{920,1390}){
            int h=w==920?600:880;
            Board.Measure(new Size(w,h));Board.Arrange(new Rect(0,0,w,h));Board.UpdateLayout();
            if(Knobs.ActualWidth<215||Save.ActualWidth<95||Preview.ActualWidth<135||Plan.ActualWidth!=640)
                throw new Exception("lighting layout");
            var png=new RenderTargetBitmap(w,h,96,96,PixelFormats.Pbgra32);
            png.Render(Board);
            using var file=File.Create(Path.Combine(folder,$"rig-{w}.png"));
            MatchPackage.Png(file,png);
        }
    }
}
static class RigTests
{
    static void Check(bool ok,string note){if(!ok)throw new Exception(note);}
    static Study Ramp(int mode){
        var data=new byte[200*120*4];
        for(int i=0;i<200*120;i++){
            byte value=(byte)(mode==0?120:mode>0?35+i%200:235-i%200);
            for(int j=0;j<3;j++)data[i*4+j]=value;
        }
        return Study.Create(new Photo(200,120,data,"test",""),Int32Rect.Empty);
    }
    public static void Run(string folder,TextWriter log){
        var right=Ramp(1);var hint=RigHint.Infer(right);var key=hint.Lights[0];
        Check(key.Angle>0&&RigHint.Infer(Ramp(-1)).Lights[0].Angle<0,"wrong side");
        Check(RigHint.Infer(Ramp(0)).Lights[0].Angle==0,"weak");
        Point a=new(3,65),b=new(192,65);
        var measured=RigHint.Infer(right,a,b,Profile.Measure(right.Local,a,b,1));
        Check(measured.Lights[0].Size==120&&measured.Lights[0].Angle>0,"line guidance");
        Check(RigPlan.Drag(key,new(222,308),false).Angle==-90,"left position");
        Check(RigPlan.Drag(key,new(320,312),true).Height==2,"height");
        Check(RigPlan.Drag(key,RigPlan.Map(key,false),false)==key,"floor roundtrip");
        log.WriteLine("PASS rig left/right, weak input, sample line, floor and elevation drag");
        double Contrast(Fixture[] lights){
            var img=LightPreview.Draw(lights);
            var buf=new byte[256*256*4];img.CopyPixels(buf,1024,0);
            long result=0;
            for(int y=52;y<146;y++)for(int x=85;x<127;x++)
                result+=buf[4*(y*256+255-x)]-buf[4*(y*256+x)];
            return result;
        }
        Check(Contrast([key])>5000&&Contrast([key with{Angle=-key.Angle}])< -5000,"render side");
        Check(Contrast([key with{On=false}])==0,"disabled");
        log.WriteLine("PASS local light simulator mirrors cheek contrast and respects power");
        var zip=Path.Combine(folder,"lights.zip");
        RigPack.Save(zip,right,hint,hint.Lights,"test");
        using var stream=ZipFile.OpenRead(zip);
        Check(stream.Entries.Count==5,"lighting files");
        var config=Path.Combine(folder,"LightScope.json");
        stream.GetEntry("LightScope.json")!.ExtractToFile(config);
        Check(RigPack.Load(config,hint.Lights).SequenceEqual(hint.Lights),"JSON load");
        using var reader=new StreamReader(stream.GetEntry("Studio.py")!.Open());
        string script=reader.ReadToEnd();
        Check(script.Contains("CYCLES")&&script.Contains("type='AREA'")&&!script.Contains("remove(")&&!script.Contains("save_as"),"Blender scene");
        log.WriteLine("PASS lighting package, JSON roundtrip, Blender scene source check");
        var demo=Sample.Create();
        var src=Study.Create(demo,new(335,95,628,373));
        new RigWindow(src,new(420,290),new(880,290),Profile.Measure(demo,new(420,290),new(880,290),4)).LayoutCheck(folder);
        log.WriteLine("PASS lighting UI at 920/1390, mirror, angle and view switching");
    }
}
