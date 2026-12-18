using Microsoft.Win32;
using System.Windows.Threading;
using System.Windows.Shapes;
namespace LightScope;
partial class VisionWindow:Window
{
    readonly Study input;
    readonly string[] group;
    readonly DispatcherTimer timer=new(){Interval=TimeSpan.FromMilliseconds(105)};
    VisionCurve curve=VisionCurve.Linear;
    Study? after;
    int selected,revision;
    bool busy,closed,drag;
    internal VisionWindow(Study source,string[] files){
        InitializeComponent();input=source;group=files;
        Width=Math.Min(Width,SystemParameters.WorkArea.Width);
        Height=Math.Min(Height,SystemParameters.WorkArea.Height);
        Preview.Source=input.Full.Original;
        TitleLine.Text="当前底片    /    "+input.Full.Name;
        Zone.MouseLeftButtonDown+=(_,_)=>{Zone.CaptureMouse();Preview.Source=input.Full.Original;};
        Zone.LostMouseCapture+=(_,_)=>Preview.Source=after?.Full.Original??input.Full.Original;
        Zone.MouseLeftButtonUp+=(_,_)=>Zone.ReleaseMouseCapture();
        Import.Click+=(_,_)=>{
            var dlg=new OpenFileDialog{Filter="ACR / Lightroom|*.xmp",AddToRecent=false};
            if(dlg.ShowDialog(this)==true)LoadCurve(dlg.FileName);
        };
        Drop+=(_,e)=>{
            if(e.Data.GetData(DataFormats.FileDrop) is string[] paths && paths.Length==1)LoadCurve(paths[0]);
        };
        Preset.Click+=(_,_)=>Save(false);
        Package.Click+=(_,_)=>Save(true);
        Next.Click+=(_,_)=>{if(after!=null)new MatchWindow(after,group){Owner=this}.ShowDialog();};
        Reset.Click+=(_,_)=>Set(VisionCurve.Linear with {Refine=curve.Refine},"已重置曲线，保留优化饱和度。");
        Suggest.Click+=(_,_)=>{
            try{Set(VisionCurve.Suggest(input.Local,curve.Refine),"已根据当前选区估算，适合作为起点。");}
            catch(Exception ex){Status.Text=ex.Message;}
        };
        DoubleS.Click+=(_,_)=>Set(new(Model.X,[0,44,64,84,128,172,192,212,255],curve.Refine),"已替换为双倒 S 起点，不与原曲线叠加。");
        Refine.ValueChanged+=(_,_)=>{
            if(curve.Refine!=(int)Refine.Value)Set(curve with {Refine=(int)Refine.Value},"已调整优化饱和度。",selected);
        };
        Update.Click+=(_,_)=>EnterCode();
        foreach(var box in new[]{InputCode,OutputCode})box.KeyDown+=(_,e)=>{if(e.Key==Key.Enter)EnterCode();};
        Remove.Click+=(_,_)=>RemoveAt(selected);
        Plot.MouseLeftButtonDown+=(_,e)=>{
            var p=e.GetPosition(Plot);
            int i=Hit(p);
            if(i<0){
                int x=Code(p.X-10);
                if(curve.X.Contains(x)){Status.Text="同一输入只允许一个点。";return;}
                i=curve.X.Count(v=>v<x);
                var xx=curve.X.ToList();var yy=curve.Y.ToList();
                xx.Insert(i,x);yy.Insert(i,Code(265-p.Y));
                Set(new(xx.ToArray(),yy.ToArray(),curve.Refine),"已加点。",i);
            }else{selected=i;Draw();}
            drag=true;Plot.CaptureMouse();
        };
        Plot.MouseMove+=(_,e)=>{
            if(!drag)return;
            var p=e.GetPosition(Plot);
            Edit(Math.Clamp(Code(p.X-10),Low,High),Code(265-p.Y));
        };
        Plot.MouseLeftButtonUp+=(_,_)=>Plot.ReleaseMouseCapture();
        Plot.LostMouseCapture+=(_,_)=>drag=false;
        Plot.MouseRightButtonDown+=(_,e)=>{int i=Hit(e.GetPosition(Plot));if(i>=0)RemoveAt(i);};
        timer.Tick+=(_,_)=>{timer.Stop();Calculate();};
        Closed+=(_,_)=>{closed=true;revision++;timer.Stop();};
        Set(curve,"原片需先在 ACR 套用 VisionLOG。拖入 XMP 可读取复合曲线，未指定优化饱和度时按 100 读取。");
    }
    void LoadCurve(string path){
        try{Set(VisionCurve.Read(path),"已读取 "+System.IO.Path.GetFileName(path)+" 的 RGB 复合曲线。其他显影参数未导入。");}
        catch(Exception ex){Status.Text="未更改当前曲线   "+ex.Message;}
    }
    int Low=>selected==0?0:curve.X[selected-1]+1;
    int High=>selected==curve.X.Length-1?255:curve.X[selected+1]-1;
    static int Code(double x)=>(int)Math.Clamp(Math.Round(x),0,255);
    int Hit(Point p){
        double Distance(int i)=>Math.Pow(curve.X[i]+10-p.X,2)+Math.Pow(265-curve.Y[i]-p.Y,2);
        int i=Enumerable.Range(0,curve.X.Length).MinBy(Distance);
        return Distance(i)<=60?i:-1;
    }
    void EnterCode(){
        if(int.TryParse(InputCode.Text,out int x)&&x>=Low&&x<=High&&int.TryParse(OutputCode.Text,out int y)&&y>=0&&y<=255)Edit(x,y);
        else Status.Text=$"当前点的输入范围为 {Low}–{High}，输出范围 0–255。";
    }
    void Edit(int x,int y){
        var xx=curve.X.ToArray();var yy=curve.Y.ToArray();xx[selected]=x;yy[selected]=y;
        Set(new(xx,yy,curve.Refine),$"当前点   {x} → {y}",selected);
    }
    void RemoveAt(int i){
        if(curve.X.Length<=2)return;
        int[] Without(int[] values)=>values.Where((_,k)=>k!=i).ToArray();
        Set(new(Without(curve.X),Without(curve.Y),curve.Refine),"已删除节点。",Math.Max(i-1,0));
    }
    void Set(VisionCurve v,string message,int index=0){
        curve=v;selected=index;revision++;
        Refine.Value=v.Refine;
        Status.Text=message;
        after=null;Package.IsEnabled=Next.IsEnabled=false;
        Readout.Text="正在更新还原结果…";Levels.Children.Clear();
        Draw();timer.Stop();timer.Start();
    }
    void Draw(){
        Plot.Children.Clear();
        double top=Math.Sqrt(input.Local.Histogram.Max());
        var hist=new Polygon{Fill=new SolidColorBrush(Color.FromRgb(43,70,69))};
        hist.Points.Add(new(10,265));
        for(int i=0;i<256;i++)hist.Points.Add(new(i+10,265-240*Math.Sqrt(input.Local.Histogram[i])/top));
        hist.Points.Add(new(265,265));Plot.Children.Add(hist);
        var grid=new SolidColorBrush(Color.FromRgb(62,73,82));
        for(int i=0;i<=4;i++){
            double pos=10+i*255d/4;
            Plot.Children.Add(new Line{X1=10,Y1=pos,X2=265,Y2=pos,Stroke=grid});
            Plot.Children.Add(new Line{X1=pos,Y1=10,X2=pos,Y2=265,Stroke=grid});
        }
        Plot.Children.Add(new Line{X1=10,Y1=265,X2=265,Y2=10,Stroke=Brushes.Gray});
        var lut=curve.Table();
        var line=new Polyline{Stroke=Brushes.White,StrokeThickness=1.6};
        for(int i=0;i<256;i++)line.Points.Add(new(10+i,265-lut[i]));
        Plot.Children.Add(line);
        for(int i=0;i<curve.X.Length;i++){
            var dot=new Ellipse{Width=10,Height=10,Stroke=Brushes.Black,Fill=i==selected?(Brush)FindResource("Accent"):Brushes.WhiteSmoke};
            Canvas.SetLeft(dot,curve.X[i]+5);Canvas.SetTop(dot,260-curve.Y[i]);Plot.Children.Add(dot);
        }
        InputCode.Text=curve.X[selected].ToString();OutputCode.Text=curve.Y[selected].ToString();
        Remove.IsEnabled=curve.X.Length>2;
        RefineNumber.Text=curve.Refine.ToString();Nodes.Text=curve.Nodes;
    }
    void Display(Study output){
        after=output;
        if(!Zone.IsMouseCaptured)Preview.Source=output.Full.Original;
        Readout.Text=$"通道触顶    {input.Local.Clipped/(double)input.Local.Y.Length:P2} → {output.Local.Clipped/(double)output.Local.Y.Length:P2}";
        Levels.Children.Clear();
        string[] names=["暗部","阴影","中间调","亮部","高光"];
        int j=0;
        foreach(int q in new[]{1,10,50,90,99}){
            int before=input.Local.Quantile(q/100d),now=output.Local.Quantile(q/100d);
            var stack=new StackPanel{Margin=new Thickness(0,2,10,0)};
            stack.Children.Add(new TextBlock{Text=$"{names[j++]}  P{q}",Style=(Style)FindResource("Label")});
            var numbers=new TextBlock{FontSize=15,FontFamily=new("Consolas"),Margin=new Thickness(0,5,0,6)};
            numbers.Inlines.Add(new System.Windows.Documents.Run(before+" "){Foreground=Brushes.LightGray});
            numbers.Inlines.Add(new System.Windows.Documents.Run("→ "+now){Foreground=(Brush)FindResource("Ice")});
            stack.Children.Add(numbers);
            var track=new Grid{Height=4,Background=(Brush)FindResource("Hair")};
            track.ColumnDefinitions.Add(new(){Width=new(now,GridUnitType.Star)});
            track.ColumnDefinitions.Add(new(){Width=new(255-now,GridUnitType.Star)});
            track.Children.Add(new Border{CornerRadius=new(2),Background=(Brush)FindResource("Ice")});
            stack.Children.Add(track);Levels.Children.Add(stack);
        }
        Package.IsEnabled=Next.IsEnabled=true;
    }
    async void Calculate(){
        if(closed||busy)return;
        int id=revision;var snapshot=curve;busy=true;
        try{
            var result=await Task.Run(()=>snapshot.Restore(input));
            if(id==revision)Display(result);
        }catch(Exception ex){if(id==revision)Status.Text=ex.Message;}
        finally{
            busy=false;
            if(!closed&&id!=revision)timer.Start();
        }
    }
    async void Save(bool pack){
        if(pack&&after==null)return;
        var dlg=new SaveFileDialog{Filter=pack?"还原包|*.zip":"ACR 复合点曲线|*.xmp",
            FileName="LightScope-RGB-"+DateTime.Now.ToString("yyyyMMdd-HHmmss"),AddToRecent=false};
        if(dlg.ShowDialog(this)!=true)return;
        var path=dlg.FileName;
        if(File.Exists(path)){Status.Text="为保留原有预设，请使用新文件名。";return;}
        var snapshot=curve;var output=after;
        Board.IsEnabled=false;
        try{
            await Task.Run(()=>{
                if(pack)VisionPack.Save(path,input,snapshot,output!);
                else{using var stream=File.Open(path,FileMode.CreateNew);snapshot.Write(stream);}
            });
            Status.Text="已保存   "+path;
        }catch(Exception ex){Status.Text=ex.Message;}
        finally{Board.IsEnabled=true;}
    }
}
