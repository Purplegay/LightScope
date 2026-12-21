namespace LightScope;
partial class Shell
{
    static readonly (string Name,string Title,string Code,string Lines)[] pages=[
        ("曝光伪色","曝光伪色","EXPOSURE","M12,2 A10,10 0 1 0 12,22 A10,10 0 1 0 12,2 M12,2 V22 M16,5 V19 M19,8 V16"),
        ("光影测量","光影测量","PROFILE","M2,18 L7,18 10,5 14,19 17,10 22,10"),
        ("调色曲线","调色曲线","CURVES","M3,3 V21 H21 M6,17 C16,16 9,6 21,5 M10,11 L13,11 13,14 10,14 Z"),
        ("色彩分析","色彩分析","COLOR","M12,2 A6,6 0 1 0 12,14 A6,6 0 1 0 12,2 M7,9 A6,6 0 1 0 7,21 A6,6 0 1 0 7,9 M17,9 A6,6 0 1 0 17,21 A6,6 0 1 0 17,9"),
        ("PS 图层","Photoshop 图层建议","LAYERS","M2,7 L12,2 22,7 12,12 Z M2,12 L12,17 22,12 M2,17 L12,22 22,17"),
        ("组照分析","组照分析","SERIES","M2,4 H10 V12 H2 Z M14,4 H22 V9 H14 Z M14,13 H22 V20 H14 Z M2,16 H10 V20 H2 Z"),
        ("测量工具","测量工具","SCOPES","M3,6 H7 M11,6 H21 M3,12 H14 M18,12 H21 M3,18 H6 M10,18 H21 M7,4 H11 V8 H7 Z M14,10 H18 V14 H14 Z M6,16 H10 V20 H6 Z")
    ];
    void ShowNavigation(){
        if(Tabs.Children.Count==pages.Length && PageCode.Text==pages[tab].Code)return;
        Tabs.Children.Clear();
        PageTitle.Text=pages[tab].Title;PageCode.Text=pages[tab].Code;
        for(int i=0;i<pages.Length;i++){
            var item=pages[i];
            bool active=i==tab;
            var color=active?Gold:Ink("#B0B6C1");
            var content=new StackPanel();
            var icon=new System.Windows.Shapes.Path{Data=Geometry.Parse(item.Lines),Stroke=color,
                StrokeThickness=1.65,StrokeStartLineCap=PenLineCap.Round,StrokeEndLineCap=PenLineCap.Round,StrokeLineJoin=PenLineJoin.Round};
            content.Children.Add(new Viewbox{Width=21,Height=21,Child=new Canvas{Width=24,Height=24,Children={icon}}});
            content.Children.Add(new TextBlock{Text=item.Name,Foreground=color,FontSize=12,Margin=new(0,4,0,0),HorizontalAlignment=HorizontalAlignment.Center});
            var button=new Button{Content=content,Padding=new(0),Margin=new(0,3,0,3),ToolTip=item.Title,
                Background=active?Ink("#392E25"):Brushes.Transparent,BorderBrush=active?Ink("#614831"):Brushes.Transparent};
            System.Windows.Automation.AutomationProperties.SetName(button,item.Title);
            int index=i;button.Click+=(_,_)=>ChangeTab(index);
            Tabs.Children.Add(button);
        }
    }

    void TransitionValues(){
        Metrics.Inlines.Clear();
        void Pair(string label,string value,Brush ink){
            Metrics.Inlines.Add(new System.Windows.Documents.Run(label+"  "));
            Metrics.Inlines.Add(new System.Windows.Documents.Run(value+"    "){Foreground=ink,FontFamily=new("Consolas"),FontSize=13});
        }
        Pair("明暗差",DiffText(),Gold);
        Pair("10–90%",WidthText(),Teal);
        if(Trace.ActualWidth>500)Pair("长度",$"{line.Length:0.#} px",Brushes.WhiteSmoke);
        Pair("采样",$"{2*radius+1} px",Brushes.WhiteSmoke);
    }
}

partial class Shell
{
    bool focused;
    void FocusPhoto(bool enabled){
        focused=enabled;
        Chart.Visibility=Inspector.Visibility=enabled?Visibility.Collapsed:Visibility.Visible;
        ToolsColumn.Width=new GridLength(enabled?0:358);
        ChartRow.MinHeight=enabled?0:148;
        ChartRow.Height=enabled?new GridLength(0):new GridLength(.455,GridUnitType.Star);
        FocusMode.Content=enabled?"返回分析":null;
        FocusMode.ToolTip=enabled?"退出专注看图   Esc":"专注看图   F";
        FocusMode.Foreground=enabled?Gold:Dim;
        Status.Text=enabled?"专注看图    ·    F 或 Esc 返回    ·    单击左侧工具可继续分析":"已返回分析    ·    按 F 专注看图";
    }
    UIElement RgbDistribution(){
        var plot=new Canvas{Width=256,Height=60,ClipToBounds=true};
        int[][] hist=[new int[256],new int[256],new int[256]];
        var data=photo.Bgr;
        for(int i=0;i<data.Length;i+=4){
            hist[0][data[i+2]]++;hist[1][data[i+1]]++;hist[2][data[i]]++;
        }
        Color[] colors=[Color.FromRgb(251,112,102),Color.FromRgb(94,222,163),Color.FromRgb(116,165,255)];
        double scale=hist.Max(h=>Math.Sqrt(h.Skip(1).Take(254).Max()));
        for(int x=64;x<256;x+=64)Segment(plot,new(x,0),new(x,60),Ink("#2B2E34"));
        for(int c=0;c<3;c++){
            var shape=new System.Windows.Shapes.Polygon{Fill=new SolidColorBrush(colors[c]){Opacity=.24}};
            var outline=new System.Windows.Shapes.Polyline{Stroke=new SolidColorBrush(colors[c]){Opacity=.88},StrokeThickness=1};
            shape.Points.Add(new(0,60));
            for(int x=0;x<=255;x++){
                var point=new Point(x,59-Math.Min(58,56*Math.Sqrt(hist[c][x])/Math.Max(scale,1)));
                shape.Points.Add(point);outline.Points.Add(point);
            }
            shape.Points.Add(new(255,60));plot.Children.Add(shape);plot.Children.Add(outline);
        }
        var group=new StackPanel();
        var header=new DockPanel{Margin=new(0,0,0,6)};
        var legend=new TextBlock{FontSize=12,FontFamily=new("Consolas"),HorizontalAlignment=HorizontalAlignment.Right};
        foreach(int c in Enumerable.Range(0,3))legend.Inlines.Add(new System.Windows.Documents.Run("  ● "+"RGB"[c]){Foreground=new SolidColorBrush(colors[c])});
        header.Children.Add(new TextBlock{Text="成片直方图",Foreground=Dim,FontSize=12});
        header.Children.Add(legend);group.Children.Add(header);
        group.Children.Add(new Viewbox{Stretch=Stretch.Fill,Height=60,Child=plot});
        return new Border{Child=group,Background=Ink("#121316"),CornerRadius=new(7),Padding=new(10,8,10,4),Margin=new(0,4,0,4),
            ToolTip="全图 RGB 通道分布，横轴 0–255，纵轴为频数平方根"};
    }
}
