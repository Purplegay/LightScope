using System.Windows.Shapes;
namespace LightScope;
partial class Shell
{
    string EstimateText(){
        var candidates=models.Where(m=>m.Detail=="").ToArray();
        if(photo.Quantile(.99)-photo.Quantile(.01)<40) return "明度跨度过窄，不宜判断曲线。可手动试拉。";
        return $"首选试拉「{candidates[0].Name}」，形状误差 {candidates[0].Error:0.0}。"+
            (candidates[1].Error-candidates[0].Error<2?"前两项接近，无法区分。":"")+
            "假设原片九个亮度分位点等距，对比成片分布。布光与画面内容也会改变排名，无法确定实际修图步骤。";
    }
    string PointText()=>string.Join("    ",Editable.Select((n,i)=>$"{Model.X[i]}→{n}"));
    string SlopeText(){
        double[] slopes=Enumerable.Range(0,8).Select(i=>(Editable[i+1]-Editable[i])/(double)(Model.X[i+1]-Model.X[i])).ToArray();
        string Span(int i)=>$"{Model.X[i]}–{Model.X[i+1]}  ×{slopes[i]:0.00}";
        return "最陡 "+Span(Array.IndexOf(slopes,slopes.Max()))+"    最平 "+Span(Array.IndexOf(slopes,slopes.Min()));
    }
    void CurvePanel(){
        var current=models[modelIndex];
        Heading(current.Detail!=""?"原片拟合   /   "+current.Name:"曲线假设   /   "+current.Name);
        var components=new StackPanel{Orientation=Orientation.Horizontal,Margin=new(0,0,0,8)};
        Choices(components,["明度","红 R","绿 G","蓝 B"],component,i=>{component=i;ShowPanel();});
        Add(components);
        var graph=new Canvas{Width=268,Height=202,Background=Ink("#101316"),Cursor=Cursors.Cross,HorizontalAlignment=HorizontalAlignment.Center};
        var points=new TextBlock{Style=(Style)FindResource("Note")};
        var slopes=new TextBlock{FontSize=12,Foreground=Gold,Margin=new(0,6,0,3)};
        Add(graph);Add(slopes);Add(points);
        const double w=248,h=182;
        Point Map(int x,double y)=>new(10+w*x/255,10+h*(255-y)/255);
        void Refresh(){
            graph.Children.Clear();
            double max=Math.Log(1+photo.Histogram.Max());
            for(int i=0;i<256;i++) Segment(graph,Map(i,0),Map(i,Math.Log(1+photo.Histogram[i])/max*220),Ink("#283039"));
            for(int i=0;i<=255;i+=51){
                Segment(graph,Map(i,0),Map(i,255),Muted);
                Segment(graph,Map(0,i),Map(255,i),Muted);
            }
            Segment(graph,Map(0,0),Map(255,255),Dim);
            var table=Model.Table(Editable);
            var curve=new Polyline{Stroke=Gold,StrokeThickness=2};
            for(int i=0;i<256;i++) curve.Points.Add(Map(i,table[i]));
            graph.Children.Add(curve);
            for(int i=0;i<9;i++){
                Point p=Map(Model.X[i],Editable[i]);
                Put(graph,new Ellipse{Fill=Gold,Stroke=Brushes.Black,Width=10,Height=10},p.X-5,p.Y-5);
            }
            points.Text=PointText();
            slopes.Text=SlopeText();
        }
        int active=-1;
        graph.MouseLeftButtonDown+=(_,e)=>{
            Point p=e.GetPosition(graph);
            active=Math.Clamp((int)Math.Round((p.X-10)*8/w),0,8);
            graph.CaptureMouse();
        };
        graph.MouseMove+=(_,e)=>{
            if(active<0)return;
            int y=(int)Math.Round(255*(1-(e.GetPosition(graph).Y-10)/h));
            Editable[active]=Math.Clamp(y,active==0?0:Editable[active-1],active==8?255:Editable[active+1]);
            Refresh();
        };
        graph.LostMouseCapture+=(_,_)=>{if(active>=0){active=-1;simulation=null;view=3;ShowView();}};
        graph.MouseLeftButtonUp+=(_,_)=>graph.ReleaseMouseCapture();
        Refresh();
        var actions=new StackPanel{Orientation=Orientation.Horizontal,Margin=new(0,7,0,4)};
        actions.Children.Add(ActionButton("试拉",()=>{view=3;ShowView();},true));
        actions.Children.Add(ActionButton("重置",()=>{SelectModel(modelIndex);ShowPanel();}));
        actions.Children.Add(ActionButton("选原片拟合",()=>Pick(true)));
        Add(actions);
        Note(current.Detail==""?"上下拖节点，松开预览。对成片再次施加曲线，按空格对比。":
            $"{current.Detail}。初始亮度平均绝对误差 {current.Error:0.0}/255。请确认两图对齐，按空格对比目标成片。");
        var options=new WrapPanel();
        for(int i=0;i<models.Count;i++){
            int j=i;
            var btn=ActionButton(models[i].Name,()=>{SelectModel(j);ShowPanel();},j==modelIndex);
            btn.ToolTip=models[i].Detail==""?$"形状误差 {models[i].Error:0.00}，越低越接近假设":"使用原片作试拉输入";
            btn.Margin=new(0,3,5,3); options.Children.Add(btn);
        }
        Add(options);Note(EstimateText());
        Note("图中灰线是直线，背景是成片亮度直方图。横轴输入、纵轴输出，范围 0–255。斜率大于 1 增加反差，小于 1 压缩反差。");
    }

    string ReportText(){
        var rows=new List<string>{
            "LightScope   光影分析报告",photo.Name+"   "+photo.Info,$"分析图 {photo.W} × {photo.H}   sRGB 8 bit",
            "","一   伪色分区",$"0 EV = {zones.Zero:P3} 线性亮度，步长 {zones.Step} EV。统计成片相对值。",
            $"全黑 {photo.Black/(double)photo.Y.Length:P2}    任一通道达到 255  {photo.Clipped/(double)photo.Y.Length:P2}"};
        for(int i=10;i>=0;i--) rows.Add($"#{Zones.Palette[i]:X6}   {zones.Label(i)} EV    {zones.Counts[i]/(double)photo.Y.Length:P2}");
        rows.AddRange(["","二   过渡测量",$"A ({a.X:F1}, {a.Y:F1}) → B ({b.X:F1}, {b.Y:F1})   长 {line.Length:F1} px   宽 {radius*2+1} px",
            $"B − A  {DiffText()}   10%–90% 宽度 {WidthText()}   峰值 {line.Peak:F3} EV/px"]);
        for(int k=0;k<=10;k++){
            int i=(line.Light.Length-1)*k/10;
            rows.Add($"{k*10}%   {Photo.Stops(line.Light[i],zones.Zero)} EV    {Band.Hex(line.Colors[i])}   {Band.Describe(line.Colors[i])}");
        }
        rows.AddRange(["","三   曲线推测",EstimateText()]);
        foreach(var m in models) rows.Add(m.Detail==""?$"{m.Name}   形状误差 {m.Error:F2}":$"{input?.Name}  {m.Detail}   初始平均绝对误差 {m.Error:F2}");
        rows.AddRange(["当前曲线   "+models[modelIndex].Name,"试拉输入   "+BasePhoto().Name,"明度 "+string.Join(" ",nodes),"红 "+string.Join(" ",rgbNodes[0]),"绿 "+string.Join(" ",rgbNodes[1]),"蓝 "+string.Join(" ",rgbNodes[2]),"","四   平均色倾向",ColorSummary()]);
        for(int j=0;j<7;j++){
            var s=photo.Bands[j];
            if(s.N>0) rows.Add($"{Band.Names[j]} {Band.Cuts[j]}–{Band.Cuts[j+1]-1}   {s.N/(double)photo.Y.Length:P2}   {Band.Hex(s.Mean)}   {Band.Describe(s.Mean)}");
        }
        rows.Add(Placement.Compare(study));rows.Add(Placement.LightZones(study.Local));rows.Add(Placement.Edge(line,study.Area.Width));
        foreach(var pin in pinned) rows.Add(Study.Inspect(photo,pin.A,pin.B,pin.R));
        return string.Join(Environment.NewLine,rows);
    }
}
