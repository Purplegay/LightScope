using Microsoft.Win32;
using System.Windows.Threading;
using System.Windows.Shapes;
namespace LightScope;

partial class MatchWindow:Window
{
    readonly List<Slider> sliders=[];
    readonly DispatcherTimer timer=new(){Interval=TimeSpan.FromMilliseconds(130)};
    StyleRender? image;
    References? refs;
    BitmapSource? result;
    Transfer? transfer;
    int revision,dragIndex=-1;
    readonly int?[][] edits=Enumerable.Range(0,4).Select(_=>new int?[17]).ToArray();
    void ClearEdits(){foreach(var edit in edits)Array.Clear(edit);}
    void DragNode(Point p){
        if(dragIndex<1 || image==null || refs==null)return;
        int channel=Channel.SelectedIndex;
        int y=Math.Clamp((int)Math.Round((1-p.Y/Plot.ActualHeight)*255),0,255);
        edits[channel][dragIndex]=y;
        var t=new Transfer(image.Profile,refs.Average,Current(),edits);
        Draw(t);
        int value=(channel==0?t.Master:t.RGB[channel-1])[dragIndex];
        Schedule();
        Status.Text=$"{Channel.SelectedItem}   {StyleProfile.Axis[dragIndex]} → {value}   ·   已限制斜率，点击还原拟合清除手动节点";
    }
    bool rendering,holding,loading,closed;
    internal MatchWindow(Study study,string[] group){
        InitializeComponent();
        Width=Math.Min(Width,SystemParameters.WorkArea.Width);
        Height=Math.Min(Height,SystemParameters.WorkArea.Height);
        Group.Visibility=group.Length>0?Visibility.Visible:Visibility.Collapsed;
        UseCurrent.Click+=(_,_)=>{
            if(image==null)return;
            SetRefs(new([image.Profile],image.Source.Local.Original,[]));
            Schedule();
        };
        Group.Click+=(_,_)=>LoadFiles(group,true);
        Change.Click+=(_,_)=>Choose(false);
        Pick.Click+=(_,_)=>Choose(true);
        RefZone.MouseLeftButtonDown+=(_,_)=>Choose(true);
        RefZone.Drop+=(_,e)=>DropFiles(e,true);
        OutZone.Drop+=(_,e)=>DropFiles(e,false);
        OutZone.MouseLeftButtonDown+=(_,_)=>{holding=true;OutZone.CaptureMouse();ShowImage();};
        OutZone.MouseLeftButtonUp+=(_,_)=>OutZone.ReleaseMouseCapture();
        OutZone.LostMouseCapture+=(_,_)=>{holding=false;ShowImage();};
        Mode.ItemsSource=new[]{"调色结果"}.Concat(StyleRender.Names);
        Mode.SelectedIndex=0;
        Mode.SelectionChanged+=(_,_)=>ShowImage();
        Pack.Click+=(_,_)=>Export(true);
        Save.Click+=(_,_)=>Export(false);
        foreach(string label in new[]{"影调匹配","偏色匹配","饱和度匹配","高光折点","暗橙 · 蓝过渡","暖肤保护"}){
            var slider=new Slider{Maximum=100,IsSnapToTickEnabled=true,TickFrequency=1,Margin=new Thickness(0,4,0,7)};
            var bar=new DockPanel();
            slider.Foreground=(Brush)FindResource(sliders.Count<3?"Accent":"Ice");
            var number=new TextBlock{Foreground=slider.Foreground,FontFamily=new FontFamily("Consolas"),FontSize=14,Text="0%"};
            DockPanel.SetDock(number,Dock.Right);
            bar.Children.Add(number);bar.Children.Add(new TextBlock{Text=label});
            slider.ValueChanged+=(_,_)=>{number.Text=slider.Value.ToString("0")+"%";Schedule();};
            Knobs.Children.Add(bar);Knobs.Children.Add(slider);sliders.Add(slider);
        }
        Channel.ItemsSource=new[]{"复合","红 R","绿 G","蓝 B"};
        Channel.SelectedIndex=0;
        Channel.SelectionChanged+=(_,_)=>{if(transfer!=null)Draw(transfer);};
        ClearNodes.Click+=(_,_)=>{ClearEdits();Schedule();};
        Plot.MouseLeftButtonDown+=(_,e)=>{
            if(refs==null)return;
            var p=e.GetPosition(Plot);
            dragIndex=Math.Clamp((int)Math.Round(p.X/Plot.ActualWidth*255/16),1,15);
            Plot.CaptureMouse();DragNode(p);
        };
        Plot.MouseMove+=(_,e)=>{if(Plot.IsMouseCaptured)DragNode(e.GetPosition(Plot));};
        Plot.MouseLeftButtonUp+=(_,_)=>Plot.ReleaseMouseCapture();
        Plot.LostMouseCapture+=(_,_)=>dragIndex=-1;
        Local.Click+=(_,_)=>Schedule();
        Default.Click+=(_,_)=>Set(new());
        Zero.Click+=(_,_)=>Set(new(0,0,0,0,0,0));
        Stylize.Click+=(_,_)=>Set(Strength.OrangeBlue);
        timer.Tick+=(_,_)=>{timer.Stop();RenderLatest();};
        Closed+=(_,_)=>{closed=true;timer.Stop();revision++;};
        Loaded+=(_,_)=>LoadFiles([],false,study);
        OutPic.Source=study.Full.Original;
        Save.IsEnabled=Pack.IsEnabled=false;
        Set(new());
    }
    void Set(Strength k){
        ClearEdits();
        int[] values=[k.Tone,k.Color,k.Saturation,k.Knee,k.Split,k.Protect];
        for(int i=0;i<values.Length;i++)sliders[i].Value=values[i];
        Mode.SelectedIndex=0;
        Schedule();
    }
    Strength Current()=>new((int)sliders[0].Value,(int)sliders[1].Value,(int)sliders[2].Value,
        (int)sliders[3].Value,(int)sliders[4].Value,(int)sliders[5].Value,Local.IsChecked==true);
    void Choose(bool reference){
        var dlg=new OpenFileDialog{Multiselect=reference,AddToRecent=false,
            Filter="照片|*.jpg;*.jpeg;*.png;*.tif;*.tiff;*.bmp;*.webp;*.dng;*.arw;*.cr2;*.cr3;*.nef;*.raf;*.rw2;*.orf"};
        if(dlg.ShowDialog(this)==true)LoadFiles(dlg.FileNames,reference);
    }
    void DropFiles(DragEventArgs e,bool reference){
        if(e.Data.GetData(DataFormats.FileDrop) is string[] paths && paths.Length>0)LoadFiles(paths,reference);
    }
    void Lock(bool value,string message){
        loading=value;Board.IsEnabled=!value;
        Status.Text=message;Status.ToolTip=message;
    }
    void SetSource(StyleRender source){
        ClearEdits();image=source;
        Local.IsEnabled=source.Source.Full!=source.Source.Local;
        Local.IsChecked=Local.IsEnabled;
        result=null;transfer=null;
        Area.Text="统计"+source.Source.Info;
        OutPic.Source=source.Source.Full.Original;
        Mode.SelectedIndex=0;
    }
    async void LoadFiles(string[] paths,bool reference,Study? study=null){
        if(loading)return;
        Lock(true,reference?"正在逐张提取参考特征…":"正在分析底片与局部蒙版…");
        revision++;timer.Stop();
        string? error=null;
        try{
            if(reference)SetRefs(await Task.Run(()=>References.Load(paths)));
            else SetSource(await Task.Run(()=>{
                if(study!=null)return new StyleRender(study);
                var photo=Photo.Read(paths[0]);
                return new StyleRender(Study.Create(photo,Optics.Paper(photo)));
            }));
        }catch(Exception ex){error=ex.Message;}
        finally{Lock(false,"");}
        Schedule();
        if(error!=null)MessageBox.Show(this,error,"无法读取照片");
    }
    void Schedule(){
        if(loading || closed || image==null)return;
        revision++;Save.IsEnabled=Pack.IsEnabled=false;
        result=null;transfer=null;
        if(refs==null){
            ShowImage();
            Status.Text="左侧选择参考作品，右侧为当前底片。可拖动文件到两边更换。";
            return;
        }
        Status.Text="正在计算预览…";timer.Stop();timer.Start();
    }
    async void RenderLatest(){
        if(rendering||closed||loading||image==null||refs==null)return;
        int id=revision;
        rendering=true;
        try{
            var src=image;
            var t=new Transfer(src.Profile,refs.Average,Current(),edits);
            var png=await Task.Run(()=>src.Preview(t));
            if(id==revision)Present(t,png);
        }catch(Exception ex){if(id==revision)Status.Text=ex.Message;}
        finally{
            rendering=false;
            if(id!=revision&&!closed&&!loading)timer.Start();
        }
    }
    void Present(Transfer t,BitmapSource bitmap){
        transfer=t;result=bitmap;
        Save.IsEnabled=Pack.IsEnabled=true;
        ShowImage();
        Draw(t);
        Status.Text=t.Flat?"亮度跨度太小，已关闭自动影调匹配。":"已更新   ·   8 位 sRGB   ·   右侧下拉可检查蒙版，导出始终使用调色结果。";
    }
    void Draw(Transfer t){
        Plot.Children.Clear();
        AddGrid(Plot);
        Trace(Plot,StyleProfile.Axis,Brushes.DimGray);
        Brush[] pens=[Brushes.Salmon,Brushes.LightGreen,Brushes.CornflowerBlue];
        for(int i=0;i<3;i++)Trace(Plot,t.RGB[i],pens[i]);
        Trace(Plot,t.Master,Brushes.White);
        int ch=Channel.SelectedIndex;
        var line=ch==0?t.Master:t.RGB[ch-1];
        var dots=new Canvas{Width=255,Height=255};
        for(int j=1;j<16;j++){
            var dot=new Ellipse{Width=6,Height=12,Fill=edits[ch][j].HasValue?Brushes.Gold:ch==0?Brushes.White:pens[ch-1]};
            Canvas.SetLeft(dot,StyleProfile.Axis[j]-3);Canvas.SetTop(dot,249-line[j]);dots.Children.Add(dot);
        }
        Plot.Children.Add(new Viewbox{Stretch=Stretch.Fill,Child=dots});
        Detail.Text=t.Slopes()+"\n总饱和度 "+t.Saturation+(t.Edited?"    金点为手调节点":"    白线为复合曲线");
    }
    void ShowImage(){
        if(image==null)return;
        var p=image.Source.Full;
        int mode=Mode.SelectedIndex;
        bool raw=holding || result==null;
        OutTitle.Text="02   "+(raw?"底片":Mode.SelectedItem)+"   /   "+p.Name;
        OutPic.Source=raw?p.Original:mode<1?result:image.Gray(image.Get(mode-1,Current()));
    }
    static void Trace(Grid grid,int[] nodes,Brush pen){
        var curve=new System.Windows.Shapes.Polyline{Stroke=pen,StrokeThickness=1.6};
        var lut=Model.Table(StyleProfile.Axis,nodes);
        for(int i=0;i<256;i++)curve.Points.Add(new Point(i,255-lut[i]));
        grid.Children.Add(new Viewbox{Stretch=Stretch.Fill,Child=new Canvas{Width=255,Height=255,Children={curve}}});
    }
    static void AddGrid(Grid grid){
        var lattice=new System.Windows.Controls.Primitives.UniformGrid{Columns=4,Rows=4,IsHitTestVisible=false};
        for(int n=0;n<16;n++)lattice.Children.Add(new Border{BorderBrush=new SolidColorBrush(Color.FromRgb(44,47,52)),BorderThickness=new Thickness(0,0,1,1)});
        grid.Children.Add(lattice);
    }
    void SetRefs(References reference){
        ClearEdits();refs=reference;
        Hint.Visibility=Visibility.Collapsed;RefPic.Source=reference.Cover;
        RefTitle.Text=$"01   参考作品   /   {reference.All.Count} 张   ·   展示首张";
        RefInfo.Text=reference.All[0].Label;
        RefInfo.ToolTip=string.Join("\n",reference.All.Select(p=>p.Label));
        var profile=reference.Average;
        Evidence.Text=StyleProfile.Common(reference.All)+"\n"+profile.EdgeText()+
            "\n"+reference.All[0].Highlights+"（首张）    通道交叉  "+profile.Crossings();
        Graph.Children.Clear();Strip.Children.Clear();AddGrid(Graph);
        var panel=new Canvas{Width=510,Height=100};
        Graph.Children.Add(new Viewbox{Stretch=Stretch.Fill,Child=panel});
        double? prevH=null,prevC=null;
        for(int j=0;j<17;j++){
            var c=profile.Swatches[j];
            bool ok=profile.Support[j]>=.0005;
            var swatch=new Border{Margin=new Thickness(1,0,1,0),CornerRadius=new CornerRadius(3),Background=ok?new SolidColorBrush(c):(Brush)FindResource("Hair")};
            swatch.ToolTip=$"亮度 {StyleProfile.Axis[j]}   "+(ok?$"{Band.Hex(c)}   {Band.Describe(c)}   C* {profile.Chroma[j]:F1}":"数据不足");
            Strip.Children.Add(swatch);
            double r=c.R,g=c.G,b=c.B,hi=Math.Max(r,Math.Max(g,b)),lo=Math.Min(r,Math.Min(g,b)),d=hi-lo;
            double? hue=!ok||d<4||d/hi<.04?null:(60*(hi==r?(g-b)/d:hi==g?2+(b-r)/d:4+(r-g)/d)+360)%360/3.6;
            double? chroma=ok?Math.Min(100,profile.Chroma[j]):null;
            void Mark(double? last,double? v,Brush pen,bool cyclic){
                if(v==null)return;
                double x=15+j*30,y=98-v.Value*.96;
                if(last.HasValue && (!cyclic||Math.Abs(last.Value-v.Value)<50))
                    panel.Children.Add(new Line{X1=x-30,Y1=98-last.Value*.96,X2=x,Y2=y,Stroke=pen,StrokeThickness=2});
                var dot=new Ellipse{Width=4,Height=8,Fill=pen};
                Canvas.SetLeft(dot,x-2);Canvas.SetTop(dot,y-4);panel.Children.Add(dot);
            }
            Mark(prevH,hue,Brushes.PeachPuff,true);Mark(prevC,chroma,Brushes.Aquamarine,false);
            prevH=hue;prevC=chroma;
        }
    }
    async void Export(bool pack){
        if(transfer==null||image==null||result==null||refs==null)return;
        var dlg=new SaveFileDialog{Filter=pack?"Photoshop 调色包|*.zip":"调色结果|*.png",
            AddToRecent=false,FileName="LightScope-"+DateTime.Now.ToString("yyyyMMdd-HHmmss")};
        if(dlg.ShowDialog(this)!=true)return;
        if(File.Exists(dlg.FileName)){Status.Text="为保护原文件，请使用新文件名。";return;}
        var src=image;var reference=refs;var settings=transfer;var png=result;
        var path=dlg.FileName;
        Lock(true,"正在写入…");
        try{
            await Task.Run(()=>{
                if(pack)MatchPackage.Write(path,src,reference,settings,png);
                else{using var file=File.Open(path,FileMode.CreateNew);MatchPackage.Png(file,png);}
            });
            Lock(false,"已保存   "+path);
        }catch(Exception ex){Lock(false,"导出失败   "+ex.Message);}
    }
}
