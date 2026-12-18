using Microsoft.Win32;
using System.Text;
namespace LightScope;

partial class Shell:Window
{
    Photo photo=null!;
    Photo? input;
    Residual? residual;
    Zones zones=new(){Step=.5};
    BitmapSource? falseImage,gray,simulation;
    List<Model> models=[];
    int[] nodes=[];
    int[][] rgbNodes=NewRgb();
    static int[][] NewRgb()=>Enumerable.Range(0,3).Select(_=>Model.X.ToArray()).ToArray();
    int component;
    int[] Editable=>component==0?nodes:rgbNodes[component-1];
    int modelIndex,tab,view,channel,radius=4;
    Point a,b;
    Profile line=null!;
    double zoom=1,scale=1;
    Vector pan,offset;
    Point? panStart;
    bool dragging,busy;
    string? sourcePath,inputPath;
    static readonly Brush Gold=Ink("#F9BF75"),Dim=Ink("#A5AFBB"),Muted=Ink("#343A42"),Teal=Ink("#70DBBC");
    static Brush Ink(string hex){
        var brush=new SolidColorBrush((Color)ColorConverter.ConvertFromString(hex));
        brush.Freeze();return brush;
    }

    public Shell(){
        InitializeComponent();
        Width=Math.Min(Width,SystemParameters.WorkArea.Width);
        Height=Math.Min(Height,SystemParameters.WorkArea.Height);
        Open.Click+=(_,_)=>Pick(false);
        Lighting.Click+=(_,_)=>{
            if(!busy)new RigWindow(study,a,b,line){Owner=this}.ShowDialog();
        };
        LogCurve.Click+=(_,_)=>{
            if(!busy)new VisionWindow(study,series.Items.Select(it=>it.Path).ToArray()){Owner=this}.ShowDialog();
        };
        Match.Click+=(_,_)=>{
            if(!busy)new MatchWindow(study,series.Items.Select(it=>it.Path).ToArray()){Owner=this}.ShowDialog();
        };
        Demo.Click+=(_,_)=>LoadDemo();
        Report.Click+=(_,_)=>SaveReport();
        ToggleLine.Click+=(_,_)=>{
            Marks.Visibility=Marks.IsVisible?Visibility.Hidden:Visibility.Visible;
            ToggleLine.Content=Marks.IsVisible?"隐藏线":"显示线";
        };
        FocusMode.Click+=(_,_)=>FocusPhoto(!focused);
        FitView.Click+=(_,_)=>ResetScale();
        Stage.SizeChanged+=(_,_)=>ArrangePhoto();
        Trace.SizeChanged+=(_,_)=>DrawLineGraph();
        Stage.MouseDown+=StartSample;
        Stage.MouseMove+=MoveSample;
        Stage.MouseUp+=(_,e)=>{dragging=false;panStart=null;FinishArea(e.GetPosition(Stage));Stage.ReleaseMouseCapture();};
        Stage.LostMouseCapture+=(_,_)=>{dragging=false;panStart=null;areaStart=null;};
        Stage.MouseWheel+=(_,e)=>{
            var p=e.GetPosition(Stage);
            var anchor=ToPhoto(p);
            zoom=Math.Clamp(zoom*Math.Pow(1.2,e.Delta/120d),1,16);
            if(zoom==1) pan=new();
            else {
                scale=BaseScale()*zoom;
                pan=p-new Point(Stage.ActualWidth/2,Stage.ActualHeight/2)-
                    (anchor-new Point((photo.W-1)/2d,(photo.H-1)/2d))*scale;
            }
            ArrangePhoto();
        };
        Trace.MouseMove+=(_,e)=>InspectLine(e.GetPosition(Trace).X);
        Trace.MouseLeave+=(_,_)=>DrawMarks();
        PreviewKeyDown+=(_,e)=>{
            if((e.Key==Key.F || e.Key==Key.Escape && focused)&&Keyboard.Modifiers==ModifierKeys.None&&!e.IsRepeat){
                FocusPhoto(!focused);e.Handled=true;return;
            }
            if(e.Key==Key.O && Keyboard.Modifiers==ModifierKeys.Control) Pick(false);
            if(e.Key==Key.Space && !e.IsRepeat){Picture.Source=photo.Original;e.Handled=true;}
        };
        PreviewKeyUp+=(_,e)=>{if(e.Key==Key.Space){RestorePicture();e.Handled=true;}};
        Deactivated+=(_,_)=>{if(photo!=null) RestorePicture();};
        DragOver+=(_,e)=>{e.Effects=e.Data.GetDataPresent(DataFormats.FileDrop)?DragDropEffects.Copy:DragDropEffects.None;e.Handled=true;};
        Drop+=(_,e)=>{if(e.Data.GetData(DataFormats.FileDrop) is string[] paths && paths.Length>0) OpenMany(paths);};
        LoadDemo();
    }

    void Pick(bool paired){
        if(busy) return;
        var pick=new OpenFileDialog{Title=paired?"选择已对齐的原片（当前照片是成片）":"打开摄影作品",
            Multiselect=!paired,Filter="照片|*.jpg;*.jpeg;*.png;*.tif;*.tiff;*.bmp;*.webp;*.dng;*.arw;*.cr2;*.cr3;*.nef;*.raf;*.rw2;*.orf",AddToRecent=false};
        if(pick.ShowDialog(this)==true){if(paired)LoadPath(pick.FileName,true);else OpenMany(pick.FileNames);}
    }

    void LoadDemo(){
        if(busy) return;
        SetPhoto(Sample.Create(),null);
    }

    internal async void LoadPath(string path,bool paired){
        if(busy) return;
        busy=true;Cursor=Cursors.Wait;
        Status.Text="正在本地读取照片…";
        try{
            var next=await Task.Run(()=>Photo.Read(path));
            if(paired){
                var fit=await Task.Run(()=>Model.Fit(next,photo));
                residual=await Task.Run(()=>Residual.Compare(next,photo,fit.Points));
                input=next;inputPath=path;
                models=Model.Estimate(photo);models.Insert(0,fit);
                SelectModel(0);ChangeTab(2);
                Status.Text="已拟合原片 → 成片。请核对构图和误差，按住空格看目标成片。";
            }else SetPhoto(next,path);
        }catch(Exception ex){
            Status.Text="未载入照片";
            MessageBox.Show(this,ex.Message,"无法分析照片",MessageBoxButton.OK,MessageBoxImage.Information);
        }finally{busy=false;Cursor=null;}
    }

    void SetPhoto(Photo p,string? path){
        study=Study.Create(p,Int32Rect.Empty);maskIndex=-1;
        component=0;rgbNodes=NewRgb();pinned.Clear();activeItem=-1;photo=p;sourcePath=path;input=null;inputPath=null;residual=null;zones.Zero=.18;
        falseImage=gray=simulation=null;
        models=Model.Estimate(p);
        nodes=(int[])models[modelIndex=0].Points.Clone();
        FileName.Text=p.Name+"    /    "+p.Info;
        FileName.ToolTip=FileName.Text;
        a=new((p.W-1)*.25,(p.H-1)*.45);b=new((p.W-1)*(path==null?.655:.75),a.Y);
        line=Profile.Measure(p,a,b,radius);
        zoom=1;pan=new();view=0;tab=0;
        ShowView();ArrangePhoto();DrawLineGraph();ShowPanel();
        Status.Text="拖入 JPG / PNG / TIFF / BMP   ·   按住空格查看成片   ·   测量始终基于成片";
    }

    void RestorePicture(){
        if(analysisMode>=0)Picture.Source=analysisImage;
        else if(maskIndex>=0)Picture.Source=CurrentRecipe().Mask(maskIndex);
        else ShowView();
    }
    void ShowView(){
        analysisMode=-1;analysisImage=null;maskIndex=-1;
        if(view==1) falseImage??=zones.Map(photo);
        if(view==2 && gray==null){
            byte[] bytes=new byte[photo.Bgr.Length];
            for(int i=0;i<photo.Y.Length;i++)
                bytes[i*4]=bytes[i*4+1]=bytes[i*4+2]=(byte)Photo.Encode(photo.Y[i]);
            gray=photo.Bitmap(bytes);
        }
        if(view==3) simulation??=Model.Preview(BasePhoto(),nodes,rgbNodes);
        Picture.Source=view switch {1=>falseImage,2=>gray,3=>simulation,_=>photo.Original};
        Choices(Views,["成片","伪色","黑白","曲线试拉"],view,i=>{
            maskIndex=-1;view=i;ShowView();if(i==1) ChangeTab(0);else if(i==3) ChangeTab(2);else if(tab==0) ShowPanel();
        });
    }

    Photo BasePhoto()=>input!=null && modelIndex==0?input:photo;
    void ChangeTab(int index){
        if(focused) FocusPhoto(false);
        tab=index;
        if(analysisMode>=0){view=0;ShowView();}
        if(maskIndex>=0){maskIndex=-1;view=0;ShowView();}
        if((view==3 && tab!=2) || (view==1 && tab==3)){view=0;ShowView();}
        ShowPanel();Scroll.ScrollToTop();
    }
    void SelectModel(int i){
        component=0;rgbNodes=NewRgb();modelIndex=i;nodes=(int[])models[i].Points.Clone();
        simulation=null;view=3;ShowView();
    }

    void SaveReport(){
        var dialog=new SaveFileDialog{FileName=Path.GetFileNameWithoutExtension(photo.Name).Replace('.','_')+"-光影分析",
            Filter="中文报告|*.txt|当前分析界面 PNG|*.png",AddToRecent=false};
        if(dialog.ShowDialog(this)!=true) return;
        try{
            string target=dialog.FileName;
            string extension=dialog.FilterIndex==2?".png":".txt";
            if(!string.Equals(Path.GetExtension(target),extension,StringComparison.OrdinalIgnoreCase))
                throw new Exception("请使用相应的文件扩展名 "+extension);
            if(new[]{sourcePath,inputPath}.Any(x=>string.Equals(target,x,StringComparison.OrdinalIgnoreCase)))
                throw new Exception("请勿覆盖照片。");
            if(dialog.FilterIndex==2){
                Status.Text="LightScope    ·    成片相对亮度分析    ·    sRGB";
                Layout.UpdateLayout();
                ExportPanel(target);
            }
            else File.WriteAllText(target,ReportText(),new UTF8Encoding(true));
            Status.Text="分析结果已保存    "+Path.GetFileName(target);
        }catch(Exception ex){ MessageBox.Show(this,ex.Message,"保存失败"); }
    }
}
