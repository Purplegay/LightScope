namespace LightScope;
partial class Shell
{
    static Button ActionButton(string text,Action click,bool selected=false){
        var button=new Button{Content=text,Padding=new Thickness(9,5,9,5),Margin=new Thickness(0,0,4,0),
            Foreground=selected?Gold:Ink("#C2C8D0"),BorderBrush=selected?Ink("#715038"):Brushes.Transparent,Background=selected?Ink("#3A3028"):Ink("#292C32")};
        button.Click+=(_,_)=>click();
        return button;
    }
    static void Choices(Panel box,string[] names,int active,Action<int> choose){
        box.Children.Clear();
        for(int i=0;i<names.Length;i++){
            int index=i;
            var b=ActionButton(names[i],()=>choose(index),i==active);
            if(box.Name=="Views" || box.Name=="PlotOptions"){
                b.Background=i==active?Ink("#373A41"):Brushes.Transparent;
                b.Foreground=i==active?Brushes.White:Dim;
                b.BorderBrush=i==active?Ink("#4A4D56"):Brushes.Transparent;
                b.Margin=new(1,0,1,0);
            }
            box.Children.Add(b);
        }
    }
    void Add(UIElement el)=>PanelBody.Children.Add(el);
    void Heading(string text)=>Add(new TextBlock{Text=text,FontSize=15,FontWeight=FontWeights.SemiBold,Margin=new Thickness(0,8,0,10)});
    void Note(string text)=>Add(new TextBlock{Text=text,Style=(Style)FindResource("Note"),Margin=new Thickness(0,4,0,9)});
    void Rule()=>Add(new Border{Background=Muted,Height=1,Margin=new Thickness(0,9,0,8)});
    void Row(string key,string value,Brush? color=null){
        var dock=new DockPanel{Margin=new Thickness(0,5,0,5)};
        dock.Children.Add(new TextBlock{Text=key,Foreground=Dim});
        dock.Children.Add(new TextBlock{Text=value,HorizontalAlignment=HorizontalAlignment.Right,Foreground=color??Gold});
        Add(dock);
    }
    void ShowPanel(){
        PanelBody.Children.Clear();
        ShowNavigation();
        switch(tab){
            case 0: ZonePanel();break;
            case 1: LinePanel();break;
            case 2: CurvePanel();break;
            case 3: ColorPanel();break;
            case 4: StudioPanel();break;
            case 5: SeriesPanel();break;
            case 6: ToolsPanel();break;
        }
    }
    void UpdateZones(){
        falseImage=null;view=1;ShowView();ChangeTab(0);DrawLineGraph();
    }
    void ZonePanel(){
        falseImage??=zones.Map(photo);
        Add(RgbDistribution());
        Heading("分区步长");
        var steps=new StackPanel{Orientation=Orientation.Horizontal};
        double[] choices=[.1,.3,.5,1];
        Choices(steps,["0.1 EV","0.3 EV","0.5 EV","1 EV"],Array.IndexOf(choices,zones.Step),i=>{
            zones.Step=choices[i];UpdateZones();
        });
        Add(steps);
        Row("0 EV 参考亮度",$"{zones.Zero:P2}");
        var buttons=new StackPanel{Orientation=Orientation.Horizontal};
        buttons.Children.Add(ActionButton("18% 中灰",()=>{zones.Zero=.18;UpdateZones();}));
        buttons.Children.Add(ActionButton("画面中位",()=>{
            double value=Photo.Linear[photo.Quantile(.5)];
            if(value<=0){Status.Text="画面中位值为纯黑，请右键选点。";return;}
            zones.Zero=value;UpdateZones();
        }));
        buttons.Children.Add(ActionButton(view==1?"看成片":"显示伪色",()=>{view=view==1?0:1;ShowView();ShowPanel();},true));
        Add(buttons);Rule();
        for(int k=10;k>=0;k--){
            double fraction=zones.Counts[k]/(double)photo.Y.Length;
            var color=Ink($"#{Zones.Palette[k]:X6}");
            var dock=new DockPanel{Height=25};
            dock.Children.Add(new Border{Background=color,Width=22,Height=16,CornerRadius=new(3)});
            dock.Children.Add(new TextBlock{Text=zones.Label(k),Margin=new(9,0,0,0),VerticalAlignment=VerticalAlignment.Center,Width=105,FontSize=12});
            var percent=new TextBlock{Text=fraction.ToString("P1"),Width=65,TextAlignment=TextAlignment.Right,VerticalAlignment=VerticalAlignment.Center,FontSize=12};
            DockPanel.SetDock(percent,Dock.Right);dock.Children.Add(percent);
            var bar=new Grid{Background=Muted,Height=6};
            bar.ColumnDefinitions.Add(new(){Width=new(fraction,GridUnitType.Star)});
            bar.ColumnDefinitions.Add(new(){Width=new(1-fraction,GridUnitType.Star)});
            bar.Children.Add(new Border{Background=color,CornerRadius=new(2)});
            dock.Children.Add(bar);Add(dock);
        }
        Rule();
        Row("RGB 全黑",(photo.Black/(double)photo.Y.Length).ToString("P2"));
        Row("任一通道达到 255",(photo.Clipped/(double)photo.Y.Length).ToString("P2"));
        Note("右键点击照片，把该点设为 0 EV。分区表示成片相对亮度，红色区域不一定过曝。通道统计仅针对分析图。");
    }
    void LinePanel(){
        Heading("沿线采样   /   A → B");
        int[] widths=[0,2,4,10,20];
        var options=new StackPanel{Orientation=Orientation.Horizontal};
        Choices(options,["1 px","5 px","9 px","21 px","41 px"],Array.IndexOf(widths,radius),i=>{radius=widths[i];Resample();});
        Add(options);
        Note("从亮面拖到暗面。增大采样宽度可减少皮肤纹理干扰。移动图表上的指针查看局部变化。");
        Row("端部均值差  B − A",DiffText());Row("10% → 90% 过渡宽度",WidthText());
        Row("最大相邻变化",$"{line.Peak:0.000} EV/px");Row("采样线长度",$"{line.Length:0.#} px");
        if(line.Width is double w) Row("过渡占全线比例",$"{w/line.Length:P1}");
        else Note(line.Reversals?"亮度反复起伏，请缩短采样线，单独跨过一个明暗交界。":"端点过近、亮度差不足或未穿过两道阈值。");
        var tools=new WrapPanel();
        tools.Children.Add(ActionButton("交换",()=>{(a,b)=(b,a);Resample();}));
        tools.Children.Add(ActionButton("保留采样线",()=>{
            if(line.Length>0&&!pinned.Contains((a,b,radius)))pinned.Add((a,b,radius));
            DrawMarks();ShowPanel();
        }));
        tools.Children.Add(ActionButton("清除保留",()=>{pinned.Clear();DrawMarks();ShowPanel();}));
        Add(tools);
        for(int i=0;i<pinned.Count;i++){
            var pin=pinned[i];var profile=Profile.Measure(photo,pin.A,pin.B,pin.R);
            var restore=ActionButton($"线 {i+1}    {profile.Contrast:F2} EV    过渡 {profile.Width?.ToString("F1")??"未知"} px",()=>{
                a=pin.A;b=pin.B;radius=pin.R;Resample();
            });
            restore.Margin=new(0,4,0,0);Add(restore);
        }
        Rule();Heading("沿线颜色");
        Note(Placement.Edge(line,study.Area.Width));
        foreach(double t in new[]{0,.25,.5,.75,1}){
            int j=(int)Math.Round((line.Light.Length-1)*t);
            Swatch(t==0?"A":t==1?"B":t.ToString("P0"),line.Colors[j],Photo.Stops(line.Light[j],zones.Zero)+" EV");
        }
        Note("宽度按线性亮度计算。峰值使用平滑后非零亮度的相邻档差。EV 图最低显示至 −12。");
    }
    void Swatch(string name,Color c,string detail){
        var dock=new DockPanel{Margin=new(0,4,0,6)};
        dock.Children.Add(new Border{Width=44,Height=40,Background=new SolidColorBrush(c),CornerRadius=new(5),BorderBrush=Muted,BorderThickness=new(1)});
        var group=new StackPanel{Margin=new(11,0,0,0)};
        group.Children.Add(new TextBlock{Text=$"{name}     {Band.Hex(c)}     {detail}",FontSize=12});
        group.Children.Add(new TextBlock{Text=Band.Describe(c),Foreground=Dim,FontSize=12,Margin=new(0,3,0,0)});
        dock.Children.Add(group);Add(dock);
    }
    void ColorPanel(){
        Add(RgbDistribution());Heading("成片色板");
        Note("按 sRGB 亮度码值分成七段。色块为段内平均 RGB，下面列出平均色的 HSV 色相及饱和度。");
        for(int j=6;j>=0;j--){
            Band s=photo.Bands[j];
            var name=$"{Band.Names[j]} {Band.Cuts[j]}–{Band.Cuts[j+1]-1}";
            if(s.N>0) Swatch(name,s.Mean,$"{s.N/(double)photo.Y.Length:P1}");
            else Row(name,"无像素",Dim);
        }
        Rule();Heading("色彩走向");
        Note(ColorSummary());
        Note("平均色会混合画面中不同物体的颜色。请用「光影测量」中的窄采样带检查同一材质上的冷暖变化。");
    }
    string ColorSummary()=>string.Join("   →   ",Enumerable.Range(0,7)
        .Where(i=>photo.Bands[i].N>0).Select(i=>Band.Names[i]+"偏"+Band.Describe(photo.Bands[i].Mean).Split(' ')[0]));
}
