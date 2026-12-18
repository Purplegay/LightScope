using System.Windows.Shapes;
namespace LightScope;
partial class Shell
{
    readonly List<(Point A,Point B,int R)> pinned=[];
    double BaseScale()=>Math.Max(.0001,Math.Min(Stage.ActualWidth/photo.W,Stage.ActualHeight/photo.H));
    void ResetScale(){zoom=1;pan=new();ArrangePhoto();}
    Point ToPhoto(Point p)=>new((p.X-offset.X)/scale-.5,(p.Y-offset.Y)/scale-.5);
    Point ToStage(Point p)=>new((p.X+.5)*scale+offset.X,(p.Y+.5)*scale+offset.Y);
    void ArrangePhoto(){
        if(photo==null)return;
        scale=BaseScale()*zoom;
        double w=photo.W*scale,h=photo.H*scale;
        double dx=(Stage.ActualWidth-w)/2,dy=(Stage.ActualHeight-h)/2;
        pan.X=Math.Clamp(pan.X,Math.Min(dx,0),Math.Max(-dx,0));
        pan.Y=Math.Clamp(pan.Y,Math.Min(dy,0),Math.Max(-dy,0));
        offset=pan+new Vector(dx,dy);
        Picture.Width=w;Picture.Height=h;
        Canvas.SetLeft(Picture,offset.X);Canvas.SetTop(Picture,offset.Y);
        Dimensions.Text=$"分析  {photo.W} × {photo.H}    {zoom:0.#}×";
        DrawMarks();
    }
    Point ClampPoint(Point p)=>new(Math.Clamp(p.X,0,photo.W-1),Math.Clamp(p.Y,0,photo.H-1));
    bool Inside(Point p)=>p.X>=-.5 && p.Y>=-.5 && p.X<photo.W-.5 && p.Y<photo.H-.5;
    void StartSample(object sender,MouseButtonEventArgs e){
        var mouse=e.GetPosition(Stage);
        var p=ToPhoto(mouse);
        if(e.ChangedButton==MouseButton.Middle){panStart=mouse;Stage.CaptureMouse();return;}
        if(!Inside(p)) return;
        if(e.ChangedButton==MouseButton.Right){
            var y=photo.Y[photo.At(p)];
            if(y<=0){Status.Text="纯黑点不能作为 0 EV 基准，请选择其他位置。";return;}
            zones.Zero=y;UpdateZones();return;
        }
        if(Keyboard.Modifiers.HasFlag(ModifierKeys.Shift)){
            areaStart=ClampPoint(p);Stage.CaptureMouse();return;
        }
        if(e.ClickCount==2){ResetScale();return;}
        if((mouse-ToStage(a)).Length<12) (a,b)=(b,a);
        else if((mouse-ToStage(b)).Length>=12) a=ClampPoint(p);
        b=ClampPoint(p);
        dragging=true;Stage.CaptureMouse();Resample();
    }

    void MoveSample(object sender,MouseEventArgs e){
        var mouse=e.GetPosition(Stage);
        if(panStart is Point previous){
            pan+=mouse-previous;panStart=mouse;ArrangePhoto();return;
        }
        var p=ToPhoto(mouse);
        if(areaStart is Point start){DrawMarks();Box(start,ClampPoint(p));return;}
        if(dragging){b=ClampPoint(p);Resample();}
        if(!Inside(p)) return;
        int i=photo.At(p);
        var c=photo.Pixel(i);
        Status.Text=$"成片    X {i%photo.W}    Y {i/photo.W}      {Band.Hex(c)}     RGB  {c.R}  {c.G}  {c.B}      {Photo.Stops(photo.Y[i],zones.Zero)} EV      {Band.Describe(c)}";
    }
    void Resample(){
        line=Profile.Measure(photo,a,b,radius);
        DrawMarks();DrawLineGraph();
        if(tab==4 && maskIndex>=0){view=0;ShowView();}
        if(tab==1 || tab==4) ShowPanel();
    }
    static void Put(Canvas canvas,UIElement element,double x,double y){
        Canvas.SetLeft(element,x);Canvas.SetTop(element,y);canvas.Children.Add(element);
    }
    static void Segment(Canvas c,Point a,Point b,Brush color,double width=1){
        c.Children.Add(new Line{X1=a.X,Y1=a.Y,X2=b.X,Y2=b.Y,Stroke=color,StrokeThickness=width});
    }
    void DrawMarks(Point? cursor=null){
        Marks.Children.Clear();
        if(study.Local!=photo && areaStart==null) Box(new(study.Area.X,study.Area.Y),new(study.Area.X+study.Area.Width-1,study.Area.Y+study.Area.Height-1));
        for(int i=0;i<pinned.Count;i++){
            Point start=ToStage(pinned[i].A);
            Segment(Marks,start,ToStage(pinned[i].B),Gold,1.3);
            Put(Marks,new TextBlock{Text=(i+1).ToString(),Background=Brushes.Black,Foreground=Gold},start.X,start.Y);
        }
        Point u=ToStage(a),v=ToStage(b);
        Segment(Marks,u,v,Ink("#91000000"),3);
        Segment(Marks,u,v,Brushes.White,1.3);
        void Mark(Point q,string name,Brush color){
            Put(Marks,new Ellipse{Width=11,Height=11,Fill=color,Stroke=Brushes.Black},q.X-5.5,q.Y-5.5);
            if(name.Length>0) Put(Marks,new Border{Background=Ink("#CE0A0B0C"),Padding=new Thickness(4,1,4,1),CornerRadius=new CornerRadius(3),
                Child=new TextBlock{Text=name,Foreground=color,FontSize=11,FontWeight=FontWeights.Bold}},q.X-8,q.Y>27?q.Y-26:q.Y+9);
        }
        Mark(u,"A",Gold);Mark(v,"B",Teal);
        if(cursor is Point p) Mark(ToStage(p),"",Brushes.White);
    }
    string WidthText()=>line.Width is double w?$"{w:0.#} px":line.Reversals?"多段起伏":"无法判定";
    string DiffText()=>line.Contrast is double d?$"{d:+0.00;-0.00;0.00} EV":"含纯黑";
    void InspectLine(double x){
        int i=(int)Math.Round(Math.Clamp((x-38)/Math.Max(Trace.ActualWidth-48,1),0,1)*(line.Light.Length-1));
        double f=i/(line.Light.Length-1d);
        DrawMarks(a+(b-a)*f);
        Status.Text=$"沿线  {line.Length*f:0.#} px    ·    {Photo.Stops(line.Light[i],zones.Zero)} EV    ·    {Band.Hex(line.Colors[i])}    ·    {Band.Describe(line.Colors[i])}";
    }
    void DrawLineGraph(){
        if(line==null) return;
        Choices(PlotOptions,["相对 EV","线性亮度","RGB"],channel,i=>{channel=i;DrawLineGraph();});
        TransitionValues();
        Trace.Children.Clear();
        double w=Trace.ActualWidth-48,h=Trace.ActualHeight-29;
        if(w<=0 || h<=0)return;
        var ev=line.Light.Select(y=>Math.Max(-12,Photo.Ev(y,zones.Zero))).ToArray();
        double lo=channel==0?Math.Floor(ev.Min()):0,hi=channel==0?Math.Max(lo+1,Math.Ceiling(ev.Max())):channel==1?1:255;
        for(int j=0;j<=2;j++){
            double y=7+j*h/2;
            Segment(Trace,new(38,y),new(w+38,y),Muted);
            Put(Trace,new TextBlock{Text=(hi-j*(hi-lo)/2).ToString("0.#"),FontSize=10,Foreground=Dim},1,y-7);
        }
        int n=line.Light.Length;
        void Plot(Brush brush,Func<int,double> sample){
            var path=new Polyline{Stroke=brush,StrokeThickness=1.6,StrokeLineJoin=PenLineJoin.Round};
            for(int i=0;i<n;i++)path.Points.Add(new(38+w*i/(n-1),7+h*(hi-sample(i))/(hi-lo)));
            if(channel!=2){
                var fill=new Polygon{Fill=new LinearGradientBrush(Color.FromArgb(55,255,189,121),Color.FromArgb(0,255,189,121),90)};
                fill.Points.Add(new(38,h+7));
                foreach(var point in path.Points)fill.Points.Add(point);
                fill.Points.Add(new(38+w,h+7));Trace.Children.Add(fill);
            }
            Trace.Children.Add(path);
            if(channel!=2){
                void Dot(Point p,Brush c)=>Put(Trace,new Ellipse{Fill=c,Width=7,Height=7,Stroke=Ink("#1A1B21")},p.X-3.5,p.Y-3.5);
                Dot(path.Points[0],Gold);Dot(path.Points[^1],Teal);
            }
        }
        if(channel==2){
            Plot(Ink("#FF7669"),i=>line.Colors[i].R);Plot(Teal,i=>line.Colors[i].G);Plot(Ink("#75ABFF"),i=>line.Colors[i].B);
        }else Plot(Gold,i=>channel==0?ev[i]:line.Light[i]);
        var gradient=new LinearGradientBrush{StartPoint=new(0,0),EndPoint=new(1,0)};
        for(int i=0;i<Math.Min(n,256);i++){
            double t=i/(Math.Min(n,256)-1d);
            gradient.GradientStops.Add(new(line.Colors[(int)Math.Round(t*(n-1))],t));
        }
        Put(Trace,new Rectangle{Width=w,Height=9,RadiusX=3,RadiusY=3,Fill=gradient},38,h+15);
    }
}
