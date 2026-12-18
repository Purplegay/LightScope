using Microsoft.Win32;
using System.Windows.Threading;
namespace LightScope;
partial class RigWindow:Window
{
    readonly Study source;
    readonly Point start,end;
    readonly Profile profile;
    readonly List<Slider> sliders=[];
    readonly List<TextBlock> outputs=[];
    readonly DispatcherTimer timer=new(){Interval=TimeSpan.FromMilliseconds(90)};
    RigHint hint=null!;
    Fixture[] lamps=[];
    bool side,sync,rendering,closed;
    string origin="";
    int current,revision;
    Fixture Active=>lamps[current];
    static Brush Ink(string hex)=>new SolidColorBrush((Color)ColorConverter.ConvertFromString(hex));
    internal RigWindow(Study study,Point a,Point b,Profile line){
        InitializeComponent();
        Width=Math.Min(Width,SystemParameters.WorkArea.Width);
        Height=Math.Min(Height,SystemParameters.WorkArea.Height);
        source=study;start=a;end=b;profile=line;
        Reference.Source=study.Local.Original;
        SourceName.Text=study.Full.Name;
        Reference.ToolTip=study.Info;
        bool Inside(Point p)=>p.X>=study.Area.X&&p.Y>=study.Area.Y&&p.X<study.Area.X+study.Area.Width&&p.Y<study.Area.Y+study.Area.Height;
        UseLine.IsEnabled=Inside(a)&&Inside(b);
        if(!UseLine.IsEnabled)UseLine.Content="采样线端点需在框内";
        UseLine.Click+=(_,_)=>Analyze();
        FaceMeter.Click+=(_,_)=>{
            var basis=BaseHint();
            var initial=basis with{Lights=lamps.ToArray()};
            var dialog=new FaceWindow(source,initial,hint.Face?.Marks,basis.Lights[0],hint.Face){Owner=this};
            if(dialog.ShowDialog()!=true||dialog.Result==null)return;
            hint=dialog.Result.Adjust(initial,basis.Lights[0]);
            lamps=hint.Lights.ToArray();current=0;origin="面部校准";
            Evidence.Text=hint.Face!.Verdict+"\n"+hint.Face.Glints.Info+"    "+hint.Face.Nose.Info+"\n"+hint.Face.Surface.Cue.Info;
            RefreshRig();
        };
        Estimate.Click+=(_,_)=>Analyze();
        Flip.Click+=(_,_)=>{
            lamps=lamps.Select(l=>l with{Angle=-l.Angle}).ToArray();origin="镜像布光";RefreshRig();
        };
        TopView.Click+=(_,_)=>{side=false;RefreshRig(false);};
        SideView.Click+=(_,_)=>{side=true;RefreshRig(false);};
        Save.Click+=(_,_)=>ExportRig();
        Send.Click+=(_,_)=>{
            var dlg=new OpenFileDialog{Title="选择 Blender 程序以启动新场景",Filter="Blender|blender.exe",AddToRecent=false};
            if(dlg.ShowDialog(this)!=true)return;
            try{RigPack.Launch(dlg.FileName,lamps);Status.Text="已请求 Blender 新建场景。请在 Blender 中检查灯具并按 F12 渲染。";}
            catch(Exception ex){Status.Text="启动失败   "+ex.Message;}
        };
        LoadRig.Click+=(_,_)=>{
            var dlg=new OpenFileDialog{Filter="灯位参数|*.json",AddToRecent=false};
            if(dlg.ShowDialog(this)!=true)return;
            try{lamps=RigPack.Load(dlg.FileName,lamps);origin="已读取灯位";RefreshRig();}
            catch(Exception ex){Status.Text="读取失败   "+ex.Message;}
        };
        for(int i=0;i<4;i++){
            int k=i;
            var btn=new Button{Margin=new(0,0,4,0),Padding=new(3,7,3,7)};
            btn.Click+=(_,_)=>{current=k;RefreshRig(false);};
            Bulbs.Children.Add(btn);
            var preset=new Button{Content=new[]{"单灯侧光","蝴蝶光","冷暖双灯","三点布光"}[k],
                Margin=new(0,0,5,5),Padding=new(5,7,5,7)};
            preset.Click+=(_,_)=>Preset(k,preset.Content.ToString()!);
            Presets.Children.Add(preset);
        }
        Power.Click+=(_,_)=>Edit(Active with{On=Power.IsChecked==true});
        AddSlider("方位角",-180,180,1);
        AddSlider("水平距离",.5,2.5,.01);
        AddSlider("灯心高度",.6,3.5,.01);
        AddSlider("柔光箱边长",15,180,1);
        AddSlider("相对输出",-5,3,.1);
        AddSlider("色温",2600,8500,100);
        Plan.MouseLeftButtonDown+=(_,e)=>{
            var p=e.GetPosition(Plan);
            var hits=Enumerable.Range(0,4).Where(i=>lamps[i].On||i==current)
                .OrderBy(i=>(p-RigPlan.Map(lamps[i],side)).Length).ToArray();
            if(hits.Length<1)return;
            int id=hits[0];
            if((p-RigPlan.Map(lamps[id],side)).Length>42)return;
            current=id;RefreshRig(false);Plan.CaptureMouse();
        };
        Plan.MouseMove+=(_,e)=>{
            if(Plan.IsMouseCaptured&&e.LeftButton==MouseButtonState.Pressed)
                Edit(RigPlan.Drag(Active,e.GetPosition(Plan),side));
        };
        Plan.MouseLeftButtonUp+=(_,_)=>Plan.ReleaseMouseCapture();
        timer.Tick+=(_,_)=>{timer.Stop();RenderLatest();};
        Closed+=(_,_)=>{closed=true;timer.Stop();revision++;};
        Analyze();
    }
    void AddSlider(string name,double min,double max,double step){
        var number=new TextBlock{FontFamily=new FontFamily("Consolas"),FontSize=14};
        DockPanel.SetDock(number,Dock.Right);
        var row=new DockPanel();
        row.Children.Add(number);row.Children.Add(new TextBlock{Text=name});
        Knobs.Children.Add(row);
        var slider=new Slider{Minimum=min,Maximum=max,TickFrequency=step,IsSnapToTickEnabled=true,SmallChange=step,Margin=new(0,3,0,9)};
        sliders.Add(slider);outputs.Add(number);Knobs.Children.Add(slider);
        slider.ValueChanged+=(_,_)=>{
            if(sync)return;
            double V(int i)=>Math.Round(sliders[i].Value,2);
            Edit(Active with{Angle=(int)V(0),Reach=V(1),Height=V(2),Size=(int)V(3),Stops=V(4),Kelvin=(int)V(5)});
        };
    }
    RigHint BaseHint()=>UseLine.IsChecked==true?RigHint.Infer(source,start,end,profile):RigHint.Infer(source);
    void Analyze(){
        hint=BaseHint();
        lamps=hint.Lights.ToArray();origin="按照片推测";current=0;
        Evidence.Text=hint.Evidence+"\n"+hint.Softness;
        RefreshRig();
    }
    void Preset(int id,string name){
        int s=ActiveSide();
        lamps=[
            new("主灯",true,id==1?0:id==0?s*75:s*45,1.4,id==1?2.6:2.24,id==0?65:95,0,id==2?3600:5600),
            new("补灯",id==3,-s*35,1.65,1.6,120,-1.5,5600),
            new("轮廓",id>=2,-s*135,1.3,2.06,45,-.7,id==2?8200:5600),
            new("发灯",false,s*155,1.2,2.8,60,-1,5600)];
        current=0;origin=name;RefreshRig();
    }
    int ActiveSide()=>lamps[0].Angle>0?1:-1;
    void Edit(Fixture edit){
        if(edit==Active)return;
        lamps[current]=edit;origin="手动调整";RefreshRig();
    }
    void RefreshRig(bool render=true){
        sync=true;
        var f=Active;var tint=Ink(RigPlan.Colors[current]);
        for(int i=0;i<4;i++){
            var btn=(Button)Bulbs.Children[i];
            btn.Foreground=lamps[i].On?Ink(RigPlan.Colors[i]):Ink("#9AA2AE");
            btn.Background=Ink(i==current?"#363A42":"#24272D");
            btn.BorderBrush=i==current?tint:Brushes.Transparent;
            btn.Content=(lamps[i].On?"● ":"○ ")+lamps[i].Name;
        }
        TopView.Foreground=side?Brushes.LightGray:Ink("#FFBD79");
        SideView.Foreground=side?Ink("#FFBD79"):Brushes.LightGray;
        Power.IsChecked=f.On;
        Tilt.Text=$"{f.Side}    俯角 {f.Tilt:+0;-0;0}°";
        double[] values=[f.Angle,f.Reach,f.Height,f.Size,f.Stops,f.Kelvin];
        string[] units=[$"{f.Angle}°",$"{f.Reach:F2} m",$"{f.Height:F2} m",$"{f.Size} cm",$"{f.Stops:+0.0;-0.0;0.0} EV",$"{f.Kelvin} K"];
        for(int i=0;i<values.Length;i++){
            sliders[i].Value=values[i];sliders[i].Foreground=tint;
            outputs[i].Text=units[i];outputs[i].Foreground=tint;
        }
        sync=false;
        Plan.Source=RigPlan.Plan(lamps,side,current);
        Mode.Text=$"{origin}    /    {lamps.Count(l=>l.On)} 灯";
        Status.Text=f.On?f.Summary:"当前灯已关闭，勾选“开灯”后参与试光。";
        if(!render)return;
        revision++;timer.Stop();timer.Start();
    }
    async void RenderLatest(){
        if(closed||rendering)return;
        int id=revision;rendering=true;
        try{
            var copy=lamps.ToArray();
            var result=await Task.Run(()=>LightPreview.Draw(copy));
            if(id==revision)Preview.Source=result;
        }catch(Exception ex){Status.Text="试光失败   "+ex.Message;}
        finally{
            rendering=false;
            if(!closed&&id!=revision)timer.Start();
        }
    }
    void ExportRig(){
        var dlg=new SaveFileDialog{Filter="布光图与 Blender 场景脚本|*.zip",
            FileName="LightScope-Lights-"+DateTime.Now.ToString("yyyyMMdd-HHmmss"),AddToRecent=false};
        if(dlg.ShowDialog(this)!=true)return;
        if(File.Exists(dlg.FileName)){Status.Text="请使用新文件名，已有文件会保留。";return;}
        try{
            RigPack.Save(dlg.FileName,source,hint,lamps,origin);Status.Text="已保存   "+dlg.FileName;
        }catch(Exception ex){Status.Text="未能保存   "+ex.Message;}
    }
}
