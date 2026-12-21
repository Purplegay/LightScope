using Microsoft.Win32;
namespace LightScope;

partial class Shell
{
    Study study=null!;
    Point? areaStart;
    int maskIndex=-1;
    Recipe CurrentRecipe()=>new(study,a,b,line,residual);
    void Box(Point start,Point end){
        var r=new Rect(ToStage(start),ToStage(end));
        Put(Marks,new System.Windows.Shapes.Rectangle{Width=r.Width,Height=r.Height,Stroke=Teal,
            StrokeDashArray=new DoubleCollection{5,3},StrokeThickness=1.4},r.X,r.Y);
    }
    void FinishArea(Point mouse){
        if(areaStart is not Point start)return;
        areaStart=null;
        Point end=ClampPoint(ToPhoto(mouse));
        var r=new Rect(start,end);
        if(r.Width>=5 && r.Height>=5){
            study=Study.Create(photo,new((int)r.Left,(int)r.Top,(int)r.Width+1,(int)r.Height+1));
            ChangeTab(4);
        }
        DrawMarks();
    }
    void StudioPanel(){
        var recipe=CurrentRecipe();
        Heading("Photoshop   /   局部调整");
        var actions=new StackPanel{Orientation=Orientation.Horizontal};
        actions.Children.Add(ActionButton("导出 PS 包",SaveRecipe,true));
        actions.Children.Add(ActionButton("清除选区",()=>{study=Study.Create(photo,Int32Rect.Empty);ChangeTab(4);DrawMarks();}));
        actions.Children.Add(ActionButton("看成片",()=>{view=0;ShowView();ShowPanel();}));
        Add(actions);
        Note("Shift 拖框圈住主体，松开后再从亮面划到暗面。「调色曲线」分析全图，此页按框内重新估计。");
        Row(study.Local==photo?"整张照片":"手选区域",$"{study.Area.Width} × {study.Area.Height} px");
        Row("亮度 P10 / P50 / P90",string.Join("  /  ",new[]{.1,.5,.9}.Select(study.Local.Quantile)));
        Note(recipe.Advice());
        var grid=new System.Windows.Controls.Primitives.UniformGrid{Columns=3};
        for(int k=0;k<Recipe.Masks.Length-(residual==null?2:0);k++){
            int index=k;
            var btn=ActionButton(Recipe.Masks[k],()=>{
                maskIndex=index;Picture.Source=recipe.Mask(index);
                Status.Text="蒙版草稿   /   "+Recipe.Masks[index]+"    ·    白显黑藏    ·    按住空格查看成片";
                ShowPanel();
            },maskIndex==k);
            btn.Margin=new(0,2,4,2);grid.Children.Add(btn);
        }
        Add(grid);
        if(residual!=null)Note(residual.Summary);
        else Note("在「调色曲线」中选择已对齐的原片后，此处增加提亮和压暗残差蒙版。");
        Rule();
        Heading("曲线候选   /   误差越小越接近");
        foreach(var m in study.Ranked.Take(2)) Row(m.Name,$"{m.Error:F1}");
        Note(recipe.Guidance().Split("推测   ")[1]);
    }
    void SaveRecipe(){
        var dialog=new SaveFileDialog{FileName="LightScope-PS",Filter="曲线与灰度蒙版|*.zip",AddToRecent=false};
        if(dialog.ShowDialog(this)!=true)return;
        try{
            if(!dialog.FileName.EndsWith(".zip",StringComparison.OrdinalIgnoreCase))throw new Exception("请使用 ZIP 扩展名。");
            CurrentRecipe().Export(dialog.FileName,ReportText(),nodes,rgbNodes);
            Status.Text="已保存曲线、蒙版和复现建议。";
        }catch(Exception ex){MessageBox.Show(this,ex.Message,"请另存为新文件");}
    }
}
