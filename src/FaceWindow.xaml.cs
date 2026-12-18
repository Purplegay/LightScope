using System.Windows.Shapes;
namespace LightScope;
partial class FaceWindow:Window
{
    readonly Photo photo;
    readonly RigHint baseline;
    readonly Fixture reference;
    FaceMarks marks;
    internal FaceReading? Result{get;private set;}
    bool showMap,space,drag;
    int active;
    static readonly Brush Gold=Ink("#FFBD79"),Mint=Ink("#80D9C3"),Blue=Ink("#8BB6FF");
    static Brush Ink(string hex)=>new SolidColorBrush((Color)ColorConverter.ConvertFromString(hex));
    internal FaceWindow(Study source,RigHint start,FaceMarks? previous,Fixture? referenceKey=null,FaceReading? saved=null){
        InitializeComponent();
        Width=Math.Min(Width,SystemParameters.WorkArea.Width);Height=Math.Min(Height,SystemParameters.WorkArea.Height);
        baseline=start;reference=referenceKey??start.Lights[0];photo=source.Local;marks=previous??FaceMarks.Suggest(photo);
        Info.Text=source.Info;
        Status.Text="先核对两侧瞳孔中心和鼻尖。拖动标记，或选上方按钮后在照片上点选。脸太小时请回主界面 Shift 框选。";
        foreach(string label in new[]{"画面左眼","画面右眼","鼻尖"}){
            int id=Choose.Children.Count;
            var btn=new Button{Content=label,Padding=new(11,6,11,6),Margin=new(0,0,6,0)};
            btn.Click+=(_,_)=>{active=id;showMap=false;Paint();};
            Choose.Children.Add(btn);
        }
        Toggle.Click+=(_,_)=>{showMap=!showMap;Paint();};
        Reset.Click+=(_,_)=>{marks=FaceMarks.Suggest(photo);active=0;showMap=false;Evaluate();};
        Accept.Click+=(_,_)=>{if(Result!=null)DialogResult=true;};
        Stage.SizeChanged+=(_,_)=>Paint();
        Stage.MouseLeftButtonDown+=(_,e)=>{
            if(space||showMap)return;
            var q=e.GetPosition(Stage);
            var p=Unproject(q);
            if(p.X<-.5||p.Y<-.5||p.X>photo.W-.5||p.Y>photo.H-.5)return;
            var pts=marks.Points;
            int near=Enumerable.Range(0,3).MinBy(i=>(Project(pts[i])-q).Length);
            if((Project(pts[near])-q).Length<15)active=near;
            else MoveTo(p);
            Stage.CaptureMouse();drag=true;Paint();
        };
        Stage.MouseMove+=(_,e)=>{
            if(drag&&e.LeftButton==MouseButtonState.Pressed)MoveTo(Unproject(e.GetPosition(Stage)));
        };
        Stage.MouseLeftButtonUp+=(_,_)=>Stage.ReleaseMouseCapture();
        Stage.LostMouseCapture+=(_,_)=>{drag=false;Evaluate();};
        PreviewKeyDown+=(_,e)=>{
            if(e.Key==Key.Space&&!drag){space=true;Paint();e.Handled=true;}
        };
        PreviewKeyUp+=(_,e)=>{if(e.Key==Key.Space){space=false;Paint();e.Handled=true;}};
        Deactivated+=(_,_)=>{space=false;Paint();};
        EyeA.MouseRightButtonDown+=(_,_)=>SelectSpot(0);
        EyeB.MouseRightButtonDown+=(_,_)=>SelectSpot(1);
        EyeA.MouseLeftButtonDown+=(_,e)=>ZoomPick(EyeA,0,e.GetPosition(EyeA));
        EyeB.MouseLeftButtonDown+=(_,e)=>ZoomPick(EyeB,1,e.GetPosition(EyeB));
        EyeA.SizeChanged+=(_,_)=>Zoom(EyeA,0);
        EyeB.SizeChanged+=(_,_)=>Zoom(EyeB,1);
        Result=saved;Evaluate();
    }
    void SelectSpot(int id){
        if(Result==null)return;
        Result=Result.Cycle(id);
        Evaluate();
    }
    double Scale=>Math.Max(.00001,Math.Min(Stage.ActualWidth/photo.W,Stage.ActualHeight/photo.H));
    Point Project(Point p)=>new((p.X+.5-photo.W*.5)*Scale+Stage.ActualWidth*.5,(p.Y+.5-photo.H*.5)*Scale+Stage.ActualHeight*.5);
    Point Unproject(Point p)=>new((p.X-Stage.ActualWidth*.5)/Scale+photo.W*.5-.5,(p.Y-Stage.ActualHeight*.5)/Scale+photo.H*.5-.5);
    void MoveTo(Point q){
        marks=marks.Set(active,new(Math.Clamp(q.X,0,photo.W-1),Math.Clamp(q.Y,0,photo.H-1)));
        Accept.IsEnabled=false;Result=null;Paint();
    }
    void Evaluate(){
        var problem=marks.Problem(photo);
        if(Result?.Marks!=marks)Result=problem==null?FaceReading.Measure(photo,marks):null;
        Accept.IsEnabled=Toggle.IsEnabled=Result!=null;
        if(Result==null)showMap=false;
        Conclusion.Text=Result?.Verdict??problem;
        Eyeline.Text=Result?.Glints.Info??"待定位";
        NoseLine.Text=Result?.Nose.Info??"待定位";
        NormalLine.Text=Result?.Surface.Cue.Info??"待定位";
        Normals.Source=Result?.Surface.Map;
        string Spot(EyeSpot? glint)=>glint==null?"未检出":$"{glint.Pixels} px · 峰差 {glint.Rise:F0}";
        DetailA.Text="左   "+Spot(Result?.Left)+(Result?.LeftSpots.Length>1?$"  {Result.L+1}/{Result.LeftSpots.Length}":"");
        DetailB.Text="右   "+Spot(Result?.Right)+(Result?.RightSpots.Length>1?$"  {Result.R+1}/{Result.RightSpots.Length}":"");
        if(Result!=null){
            var key=Result.Adjust(baseline,reference).Lights[0];
            Change.Text=$"主灯 {key.Side} {Math.Abs(key.Angle)}°   ·   灯高 {key.Height:F2} m";
        }else Change.Text="请重新定位。";
        Paint();Zoom(EyeA,0);Zoom(EyeB,1);
    }
    static void Marker(Canvas layer,Point p,double r,Brush brush,bool diamond=false){
        Shape shape=diamond?new Rectangle{RenderTransform=new RotateTransform(45),RenderTransformOrigin=new(.5,.5)}:new Ellipse();
        shape.Width=shape.Height=r*2;shape.Stroke=brush;shape.StrokeThickness=1.7;
        Canvas.SetLeft(shape,p.X-r);Canvas.SetTop(shape,p.Y-r);layer.Children.Add(shape);
    }
    void Paint(){
        if(photo==null)return;
        Picture.Source=showMap&&!space?Result?.Surface.Map:photo.Original;
        Overlay.Children.Clear();
        Toggle.Content=showMap?"查看原图":"查看法线";
        for(int i=0;i<3;i++)((Button)Choose.Children[i]).Foreground=i==active?Gold:Brushes.WhiteSmoke;
        if(space||showMap)return;
        double radius=Math.Max(7,marks.Span*.116*Scale);
        for(int i=0;i<3;i++){
            Point q=Project(marks.Points[i]);
            Marker(Overlay,q,i<2?radius:10,i==active?Gold:Brushes.WhiteSmoke);
            Marker(Overlay,q,2,Gold);
            var tag=new Border{Background=Ink("#DA16191D"),Padding=new(5,2,5,2),CornerRadius=new(4),
                Child=new TextBlock{Text=new[]{"左眼","右眼","鼻尖"}[i],Foreground=i==active?Gold:Brushes.White,FontSize=12}};
            Canvas.SetLeft(tag,q.X-17);Canvas.SetTop(tag,q.Y-(i<2?radius:10)-26);Overlay.Children.Add(tag);
        }
        if(Result==null)return;
        foreach(var spot in new[]{Result.Left,Result.Right})
            if(spot!=null)Marker(Overlay,Project(spot.Position),5,Mint,true);
        foreach(double x in new[]{-.15,.15})foreach(double y in new[]{-.115,.105}){
            Point pos=Project(marks.Tip+(marks.X*x+marks.Down*y)*marks.Span);
            double width=Math.Max(6,Scale*marks.Span*.088);
            var box=new Rectangle{Width=width,Height=width,Stroke=Blue,StrokeThickness=1.3};
            Canvas.SetLeft(box,pos.X-width/2);Canvas.SetTop(box,pos.Y-width/2);Overlay.Children.Add(box);
        }
    }
    double EyeScale(Grid eye)=>eye.ActualWidth/Math.Max(12,marks.Span*.46);
    void Zoom(Grid eye,int i){
        if(photo==null||eye.ActualWidth<2||eye.ActualHeight<2)return;
        eye.Children.Clear();
        var canvas=new Canvas{ClipToBounds=true};
        eye.Children.Add(canvas);
        Point p=marks.Points[i],mid=new(eye.ActualWidth*.5,eye.ActualHeight*.5);
        double scale=EyeScale(eye);
        var img=new Image{Width=photo.W*scale,Height=photo.H*scale,Source=photo.Original,Stretch=Stretch.Fill};
        Canvas.SetLeft(img,mid.X-(p.X+.5)*scale);Canvas.SetTop(img,mid.Y-(p.Y+.5)*scale);canvas.Children.Add(img);
        Marker(canvas,mid,Math.Max(5,marks.Span*.116*scale),Gold);
        Marker(canvas,mid,2,Gold);
        var spot=i==0?Result?.Left:Result?.Right;
        if(Result!=null)foreach(var other in i==0?Result.LeftSpots:Result.RightSpots)
            if(other!=spot)Marker(canvas,mid+(other.Position-p)*scale,4,Brushes.Silver,true);
        if(spot!=null)Marker(canvas,mid+(spot.Position-p)*scale,6,Mint,true);
    }
    void ZoomPick(Grid eye,int i,Point pt){
        active=i;showMap=false;
        MoveTo(marks.Points[i]+(pt-new Point(eye.ActualWidth*.5,eye.ActualHeight*.5))/EyeScale(eye));
        Evaluate();
    }
}
