namespace LightScope;
partial class Shell
{
    internal void RenderCheck(string folder,int page){
        if(page==1) UpdateZones();
        if(page==2){SelectModel(models.FindIndex(m=>m.Name=="双倒 S"));ChangeTab(2);}
        if(page==3) ChangeTab(3);
        if(page==4) ChangeTab(1);
        if(page==5){
            study=Study.Create(photo,new(260,160,740,450));
            ChangeTab(4);
        }
        if(page==6) ChangeTab(6);
        if(page==7){
            series.Items.Add(("a",Reading.Measure(study)));
            series.Items.Add(("b",Reading.Measure(Study.Create(photo,Int32Rect.Empty))));
            ChangeTab(5);
        }
        var size=page==4?new Size(930,610):new Size(1250,800);
        Layout.Measure(size);Layout.Arrange(new Rect(size));Layout.UpdateLayout();
        ArrangePhoto();DrawLineGraph();Layout.UpdateLayout();
        ExportPanel(Path.Combine(folder,$"panel{page}.png"));
        if(!ReportText().Contains("成片")) throw new Exception("报告为空");
        File.WriteAllText(Path.Combine(folder,"report.txt"),ReportText());
    }
    internal void CheckFocus(string folder){
        ChangeTab(0);view=0;ShowView();ShowPanel();
        var size=new Size(1400,900);
        void ArrangeStage(){
            Layout.Measure(size);Layout.Arrange(new Rect(size));Layout.UpdateLayout();
            ArrangePhoto();DrawLineGraph();Layout.UpdateLayout();
        }
        ArrangeStage();double width=Stage.ActualWidth,height=Stage.ActualHeight;
        var before=(a,b,zoom,tab);
        FocusPhoto(true);ArrangeStage();
        if(Stage.ActualWidth<=width||Stage.ActualHeight<=height||Inspector.Visibility!=Visibility.Collapsed)
            throw new Exception("focus stage");
        FocusPhoto(false);ArrangeStage();
        if((a,b,zoom,tab)!=before||Stage.ActualWidth!=width||Stage.ActualHeight!=height)
            throw new Exception("focus restore");
        ExportPanel(Path.Combine(folder,"LightScope.png"));
        FocusPhoto(true);ChangeTab(2);ArrangeStage();
        if(Inspector.Visibility!=Visibility.Visible||tab!=2)throw new Exception("focus rail");
    }
    void ExportPanel(string target){
        var render=new RenderTargetBitmap((int)Math.Ceiling(Layout.ActualWidth),(int)Math.Ceiling(Layout.ActualHeight),96,96,PixelFormats.Pbgra32);
        render.Render(Layout);
        var png=new PngBitmapEncoder();png.Frames.Add(BitmapFrame.Create(render));
        using var output=File.Create(target);
        png.Save(output);
    }
}
static class Checks
{
    public static int Run(string folder){
        Directory.CreateDirectory(folder);
        using var log=new StreamWriter(Path.Combine(folder,"results.txt")){AutoFlush=true};
        try{
            NumericChecks.Verify(folder,log);
            GroupTests.Run(folder,log);
            var shell=new Shell();
            shell.CheckFocus(folder);
            log.WriteLine("PASS focus sizing, restore and navigation");
            shell=new Shell();
            for(int i=0;i<8;i++) shell.RenderCheck(folder,i);
            log.WriteLine("PASS layout");
            TransferTests.Run(folder,log);
            VisionTests.Run(folder,log);
            RigTests.Run(folder,log);
            FaceTests.Run(folder,log);
            return 0;
        }catch(Exception ex){log.WriteLine(ex);return 1;}
    }
}
