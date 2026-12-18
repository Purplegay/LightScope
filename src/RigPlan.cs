using System.Globalization;
using System.Windows.Shapes;
namespace LightScope;
static class RigPlan
{
    public static readonly string[] Colors=["#FFBB74","#7EDCC6","#8BB6FF","#E8A9D6"];
    static Brush Ink(string value)=>new SolidColorBrush((Color)ColorConverter.ConvertFromString(value));
    const double Scale=98;
    public static Point Map(Fixture f,bool side)=>side?
        new(320+Scale*f.Position.Y,508-Scale*f.Height):new(320+Scale*f.Position.X,308-Scale*f.Position.Y);
    public static Fixture Drag(Fixture f,Point p,bool side)=>side?
        f with{Height=Math.Round(Math.Clamp((508-p.Y)/Scale,.6,3.5),2)}:
        f.Moved((p.X-320)/Scale,(308-p.Y)/Scale);
    static void Text(DrawingContext dc,string text,double x,double y,double size,string ink,bool centre=false,bool bold=false){
        var font=new Typeface(new FontFamily("Microsoft YaHei UI"),FontStyles.Normal,bold?FontWeights.SemiBold:FontWeights.Normal,FontStretches.Normal);
        var row=new FormattedText(text,CultureInfo.CurrentCulture,FlowDirection.LeftToRight,font,size,Ink(ink),1);
        dc.DrawText(row,new(x-(centre?row.Width*.5:0),y));
    }
    static void Line(DrawingContext dc,Point a,Point b,string ink,double width=1,bool dash=false){
        var pen=new Pen(Ink(ink),width);
        if(dash)pen.DashStyle=new DashStyle([4,4],0);
        dc.DrawLine(pen,a,b);
    }
    static void Shape(DrawingContext dc,Point[] points,Brush fill){
        var shape=new StreamGeometry();
        using(var ctx=shape.Open()){
            ctx.BeginFigure(points[0],true,true);
            ctx.PolyLineTo(points.Skip(1).ToArray(),true,true);
        }
        dc.DrawGeometry(fill,null,shape);
    }
    public static DrawingImage Plan(Fixture[] lamps,bool side,int selected=-1){
        var drawing=new DrawingGroup();
        using(var dc=drawing.Open()){
            dc.PushClip(new RectangleGeometry(new Rect(0,0,640,640)));
            dc.DrawRoundedRectangle(Ink("#121519"),null,new Rect(0,0,640,640),12,12);
            Point focus=side?new(320,508-1.55*Scale):new(320,308);
            for(int i=-6;i<=6;i++){
                double x=320+i*49,y=(side?508:308)+i*49;
                Line(dc,new(x,40),new(x,586),i==0?"#39404A":"#20252B");
                if(y>=40&&y<=586)Line(dc,new(26,y),new(614,y),i==0?"#39404A":"#20252B");
            }
            if(!side){
                for(int i=1;i<=2;i++){
                    dc.DrawEllipse(null,new Pen(Ink("#424A52"),1){DashStyle=DashStyles.Dash},focus,i*Scale,i*Scale);
                    Text(dc,i+" m",328,focus.Y-i*Scale-20,13,"#8C969F");
                }
                Text(dc,"背景",320,9,15,"#A6AEB8",true);
                Text(dc,"左",17,296,15,"#A6AEB8",true);
                Text(dc,"右",623,296,15,"#A6AEB8",true);
            }else{
                for(int i=0;i<=3;i++){
                    double y=508-i*Scale;
                    Line(dc,new(45,y),new(610,y),"#39404A");
                    Text(dc,$"{i} m",10,y-12,13,"#A6AEB8");
                }
                Text(dc,"相机在左    ·    左右灯位投影可重叠",320,20,15,"#A6AEB8",true);
            }
            Point camera=side?new(75,focus.Y):new(320,553);
            Line(dc,camera,focus,"#697681",1.5,true);
            var used=new List<Rect>();
            var order=Enumerable.Range(0,lamps.Length).Where(i=>lamps[i].On||i==selected).OrderBy(i=>i==selected?1:0).ToArray();
            foreach(int i in order){
                var l=lamps[i];var p=Map(l,side);
                Vector ray=focus-p;
                if(ray.Length<1)ray=new(0,1);
                ray.Normalize();
                var u=new Vector(-ray.Y,ray.X);
                double width=Math.Max(12,l.Size*.49);
                if(l.On){
                    Shape(dc,[p-u*width,p+u*width,focus+u*22,focus-u*22],Ink("#16"+Colors[i][1..]));
                    Line(dc,p,focus,Colors[i],1.5,true);
                }
                double rx=Math.Abs(u.X)*width+Math.Abs(ray.X)*19+4;
                double ry=Math.Abs(u.Y)*width+Math.Abs(ray.Y)*19+4;
                used.Add(new(p.X-rx,p.Y-ry,rx*2,ry*2));
                dc.PushOpacity(l.On?1:.45);
                dc.PushTransform(new RotateTransform(Math.Atan2(ray.Y,ray.X)*180/Math.PI-90,p.X,p.Y));
                var pen=new Pen(Ink(Colors[i]),i==selected?3:1.6);
                dc.DrawRoundedRectangle(Ink("#191C21"),pen,new Rect(p.X-width,p.Y-10,2*width,20),4,4);
                Line(dc,new(p.X-width+3,p.Y+6),new(p.X+width-3,p.Y+6),Colors[i],4);
                dc.DrawRoundedRectangle(Ink(Colors[i]),null,new Rect(p.X-8,p.Y-18,16,9),2,2);
                dc.Pop();dc.Pop();
            }
            var white=Ink("#ECE7DD");
            if(side){
                dc.DrawRoundedRectangle(Ink("#88929B"),null,new Rect(305,focus.Y+12,30,77),12,12);
                Line(dc,new(313,focus.Y+85),new(310,508),"#88929B",12);
                Line(dc,new(327,focus.Y+85),new(331,508),"#88929B",12);
                dc.DrawEllipse(white,null,focus,13,16);
                Shape(dc,[new(308,focus.Y-3),new(302,focus.Y+3),new(312,focus.Y+4)],white);
            }else{
                dc.DrawEllipse(Ink("#737E8B"),null,new(320,305),30,14);
                dc.DrawEllipse(white,new Pen(Ink("#20242C"),2),focus,14,16);
                Shape(dc,[new(314,320),new(320,329),new(326,320)],white);
            }
            Text(dc,"模特",320,focus.Y+24,14,"#E9EBEE",true,true);
            dc.PushTransform(new RotateTransform(side?90:0,camera.X,camera.Y));
            dc.DrawRoundedRectangle(white,null,new Rect(camera.X-20,camera.Y-10,40,21),4,4);
            dc.DrawRoundedRectangle(white,null,new Rect(camera.X-11,camera.Y-19,22,10),2,2);
            dc.DrawEllipse(Ink("#20242C"),null,camera,6,6);dc.Pop();
            Text(dc,"相机",camera.X,camera.Y+20,14,"#FFFFFF",true);
            used.Add(new(focus.X-44,focus.Y-20,88,70));
            used.Add(new(camera.X-32,camera.Y-21,64,64));
            foreach(int i in order){
                var l=lamps[i];var p=Map(l,side);
                Rect box=default;
                double best=double.MaxValue;
                for(int x=12;x<520;x+=10)for(int y=46;y<560;y+=10){
                    var test=new Rect(x,y,116,30);
                    double cost=Math.Pow(x+58-p.X,2)+Math.Pow(y+15-p.Y,2);
                    if(cost>=best||used.Any(test.IntersectsWith))continue;
                    best=cost;box=test;
                }
                used.Add(new Rect(box.X-4,box.Y-4,124,38));
                var centre=new Point(box.X+58,box.Y+15);
                Vector offset=centre-p;
                if(offset.Length>30){
                    offset.Normalize();
                    Line(dc,p+offset*12,centre,Colors[i],1,true);
                }
                string info=!l.On?"关闭":side?$"{l.Height:F2}m":$"{l.Angle:+0;-0;0}°";
                dc.DrawRoundedRectangle(Ink("#F01D2025"),new Pen(Ink(i==selected?Colors[i]:"#494D54"),1),box,6,6);
                Text(dc,$"{i+1}  {l.Name}  {info}",box.X+58,box.Y+4,14,Colors[i],true,true);
            }
            Text(dc,side?"侧视    /    眼高 1.55 m":"俯视    /    每格 0.5 m",22,604,15,"#A8B1BF");
            Text(dc,side?"每格 0.5 m":"正前方 0°   ·   右正左负",396,604,15,"#A8B1BF");
            dc.Pop();
        }
        var image=new DrawingImage(drawing);image.Freeze();return image;
    }
    public static BitmapSource Sheet(Fixture[] lamps){
        var visual=new DrawingVisual();
        using(var dc=visual.RenderOpen()){
            dc.DrawRectangle(Ink("#1B1D22"),null,new Rect(0,0,1392,1060));
            Text(dc,"LightScope    /    人像布光图",36,20,26,"#F1F2F5",false,true);
            Text(dc,"复拍方案    ·    机位距 2.50 m    ·    眼高 1.55 m",932,26,17,"#AFB8C3");
            dc.DrawImage(Plan(lamps,false),new Rect(36,82,640,640));
            dc.DrawImage(Plan(lamps,true),new Rect(716,82,640,640));
            for(int i=0;i<lamps.Length;i++){
                var l=lamps[i];
                double y=744+i*54;
                dc.DrawRoundedRectangle(Ink("#121519"),null,new Rect(36,y,1320,46),8,8);
                Text(dc,(i+1).ToString("00"),54,y+9,19,Colors[i],false,true);
                Text(dc,l.On?l.Summary:l.Name+"    关闭",102,y+9,19,l.On?"#ECEFF0":"#777E87");
            }
            Text(dc,"相对输出以同一基准灯的 0 EV 为准。负俯角表示仰打。柔光箱正对眼位。灯具图标与人物为示意。",38,972,16,"#B5BEC9");
            Text(dc,"先单开主灯检查鼻影和眼神光，再加补灯控制暗面，最后分开检查轮廓和发灯。距离、功率和色温需在现场校准。",38,1005,16,"#B5BEC9");
        }
        var result=new RenderTargetBitmap(1392,1060,96,96,PixelFormats.Pbgra32);
        result.Render(visual);result.Freeze();return result;
    }
}
