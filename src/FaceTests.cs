using System.IO.Compression;
using V=System.Numerics.Vector3;
namespace LightScope;

partial class FaceWindow
{
    internal void Snapshot(string path,int w,int h){
        Board.Measure(new Size(w,h));Board.Arrange(new Rect(0,0,w,h));Board.UpdateLayout();
        Paint();Zoom(EyeA,0);Zoom(EyeB,1);Board.UpdateLayout();
        if(Stage.ActualWidth<370||EyeA.ActualWidth<125||!Accept.IsEnabled)throw new Exception("face layout");
        var bitmap=new RenderTargetBitmap(w,h,96,96,PixelFormats.Pbgra32);bitmap.Render(Board);
        using var file=File.Open(path,FileMode.CreateNew);
        MatchPackage.Png(file,bitmap);
    }
    internal void Exercise(){
        Point p=marks.Left;
        if((p-Unproject(Project(p))).Length>.01)throw new Exception("projection");
        active=0;MoveTo(marks.Right);Evaluate();
        if(Accept.IsEnabled||Result!=null)throw new Exception("invalid landmarks");
        MoveTo(p);Evaluate();
        if(!Accept.IsEnabled||Result==null)throw new Exception("restore landmarks");
        Toggle.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(Picture.Source!=Result.Surface.Map)throw new Exception("normal toggle");
    }
}

static class FaceTests
{
    static void Check(bool ok,string what){if(!ok)throw new Exception(what);}
    static readonly FaceMarks marks=new(new(90,120),new(210,120),new(150,186));
    static Photo Fixture(int side,bool flat=false){
        const int w=300,h=324;
        var pixels=new byte[w*h*4];
        var light=V.Normalize(new V(side*.7f,.45f,.85f));
        var tip=marks.To(marks.Tip);
        for(int y=0;y<h;y++)for(int x=0;x<w;x++){
            Point q=new(x,y);
            var uv=marks.To(q);
            var normal=FaceSurface.Normal(marks,tip,uv.X,uv.Y);
            double lum=.06+.6*Math.Max(0,V.Dot(light,normal));
            if(Math.Abs((uv.X-tip.X)+side*.15)<.06&&Math.Abs(uv.Y-tip.Y-.105)<.07)lum=.025;
            foreach(var eye in new[]{marks.Left,marks.Right}){
                if((q-eye).Length<20)lum=.015;
                if((q-eye-new Vector(4*side,-5)).Length<2.2)lum=.98;
                if((q-eye-new Vector(-5*side,2)).Length<1.6)lum=.4;
            }
            byte k=(byte)Photo.Encode(flat?.2:lum);
            int i=4*(y*w+x);pixels[i]=pixels[i+1]=pixels[i+2]=k;
        }
        return new(w,h,pixels,"标定样片","方向测试");
    }
    public static void Run(string folder,TextWriter log){
        foreach(int sign in new[]{-1,1}){
            var p=Fixture(sign);
            var f=FaceReading.Measure(p,marks);
            Check(f.LeftSpots.Length==2&&f.RightSpots.Length==2,"catchlight peaks");
            Check(f.Glints.Side==sign&&f.Glints.Up==1,"eye direction");
            Check(f.Cycle(1).Glints.Side==0,"disagreeing eyes");
            Check(f.Nose.Side==sign&&f.Nose.Up==1,"shadow direction");
            Check(f.Surface.Fit>.85&&f.Surface.Cue.Side==sign&&f.Surface.Cue.Up==1,"normal fit "+f.Surface.Cue.Info);
            Check(f.Horizontal==sign&&f.Vertical==1,"fusion");
            var s=Study.Create(p,Int32Rect.Empty);
            var baseRig=RigHint.Infer(s);
            var rig=f.Adjust(baseRig);
            Check(Math.Sign(rig.Lights[0].Angle)==sign&&rig.Lights[0].Height>1.55,"fixture angle");
            Check(rig.Lights.Skip(1).SequenceEqual(baseRig.Lights.Skip(1)),"manual fixture changes");
            log.WriteLine($"PASS known light {sign}   {f.Glints.Info}   {f.Nose.Info}   {f.Surface.Cue.Info}");
            if(sign<0)continue;
            var file=Path.Combine(folder,"face-test.zip");
            RigPack.Save(file,s,rig,rig.Lights,"test");
            using var zip=ZipFile.OpenRead(file);
            Check(zip.Entries.Count==7&&zip.GetEntry("FaceNormals.png")!=null&&zip.GetEntry("面部测光.txt")!=null,"face package");
            var window=new FaceWindow(s,baseRig,marks);
            window.Snapshot(Path.Combine(folder,"face-small.png"),900,600);
            window.Exercise();
            log.WriteLine("PASS face layout, mapping, disabled invalid landmarks, normal toggle, ZIP contents and light preservation");
        }
        var flat=Fixture(1,true);
        var neutral=FaceReading.Measure(flat,marks);
        Check(neutral.Horizontal==0&&neutral.Vertical==0&&neutral.Left==null&&neutral.Surface.Fit==0,"flat");
        var prior=RigHint.Infer(Study.Create(flat,Int32Rect.Empty));
        Check(neutral.Adjust(prior).Lights.SequenceEqual(prior.Lights),"weak shifted lamps");
        Check(FaceReading.Vote(-1,1,1)==0&&FaceReading.Vote(0,1,0)==0,"conflict");
        Check(marks.Set(0,marks.Right).Problem(flat)!=null&&marks.Set(2,new Point(12,-1)).Problem(flat)!=null,"outside");
        Check(FaceMarks.Suggest(Fixture(-1)).Problem(flat)==null,"auto start");
        log.WriteLine("PASS face conflict, low signal, invalid ROI and automatic candidates");
    }
}
