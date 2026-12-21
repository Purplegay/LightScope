using System.Globalization;
using Microsoft.Win32;
namespace LightScope;

static class Scopes
{
    public static BitmapSource Draw(Photo p,int mode){
        const int w=480,h=300;
        byte[] pixels=new byte[w*h*4];
        void Dot(int x,int y,int c,int v){
            if(x<0||x>=w||y<0||y>=h)return;
            int j=4*(y*w+x)+c;
            pixels[j]=(byte)Math.Min(255,pixels[j]+v);
        }
        for(int i=0;i<w*h;i++){
            bool grid=i%w%80==0||i/w%50==0;
            for(int c=0;c<3;c++)pixels[i*4+c]=(byte)(grid?50:14);
        }
        if(mode==1){
            for(int t=0;t<3600;t++){
                double angle=t*Math.PI/1800;
                for(int c=0;c<3;c++)Dot(240+(int)(135*Math.Cos(angle)),150+(int)(135*Math.Sin(angle)),c,35);
            }
        }
        int step=Math.Max(1,p.Y.Length/220000);
        while(step>1 && p.W%step==0)step--;
        for(int i=0;i<p.Y.Length;i+=step){
            Color color=p.Pixel(i);
            int x=i%p.W;
            if(mode==0){
                for(int c=0;c<3;c++)Dot((2-c)*160+x*160/p.W,299-p.Bgr[i*4+c]*299/255,c,30);
            }else if(mode==1){
                double y=.2126*color.R+.7152*color.G+.0722*color.B;
                int col=240+(int)((color.B-y)/1.8556);
                int row=150-(int)((color.R-y)/1.5748);
                for(int c=0;c<3;c++)Dot(col,row,c,p.Bgr[i*4+c]/7+2);
            }else{
                int col=Photo.Encode(p.Y[i])*479/255;
                double max=Math.Max(color.R,Math.Max(color.G,color.B)),min=Math.Min(color.R,Math.Min(color.G,color.B));
                double d=max-min;
                if(mode==3 && d<4)continue;
                double hue=d==0?0:(360+60*(max==color.R?(color.G-color.B)/d:max==color.G?2+(color.B-color.R)/d:4+(color.R-color.G)/d))%360;
                int row=299-(int)(299*(mode==2?(max==0?0:d/max):hue/360));
                for(int c=0;c<3;c++)Dot(col,row,c,p.Bgr[i*4+c]/5+3);
            }
        }
        var result=BitmapSource.Create(w,h,96,96,PixelFormats.Bgr32,null,pixels,4*w);
        result.Freeze();return result;
    }

    public static void Lut(Stream stream,int[] nodes,int[][]? channels=null){
        var lut=Model.Table(nodes);
        using var writer=new StreamWriter(stream,new System.Text.UTF8Encoding(false),4096,true);
        writer.WriteLine("TITLE \"LightScope composite curve\"");
        writer.WriteLine("LUT_3D_SIZE 33");
        string[] Channel(int j){
            var map=Model.Table(channels?[j]??Model.X);
            return Enumerable.Range(0,33).Select(i=>{
                double x=i*255/32d;
                int a=(int)x,b=Math.Min(a+1,255);
                return ((map[lut[a]]*(1-x+a)+map[lut[b]]*(x-a))/255d).ToString("F7",CultureInfo.InvariantCulture);
            }).ToArray();
        }
        var red=Channel(0);var green=Channel(1);var blue=Channel(2);
        foreach(string b in blue)foreach(string g in green)foreach(string r in red)writer.WriteLine($"{r} {g} {b}");
    }
}

partial class Shell
{
    int scopeMode;
    void ToolsPanel(){
        Heading("光影与质感  /  全图");
        var options=new WrapPanel();
        for(int i=0;i<Optics.Modes.Length;i++){
            int index=i;
            var btn=ActionButton(Optics.Modes[i],()=>{
                analysisMode=index;analysisImage=Optics.View(photo,index,zones);Picture.Source=analysisImage;
                ShowPanel();Status.Text="按住空格对照成片，点击左上方成片退出分析视图。";
            },i==analysisMode);
            btn.Margin=new(0,3,4,3);options.Children.Add(btn);
        }
        Add(options);
        Note(analysisMode switch{
            0=>"大范围灰度明暗。观察主光覆盖、反射光和背景分离。",
            1=>"中尺度灰度差放大 3 倍。观察形体转折和局部修饰。",
            2=>"相对 5×5 平滑的灰度差放大 5 倍。纹理和压缩伪影都会增强。",
            3=>"Lab D65 的 b*。黄为正、蓝为负，灰为接近零。不代表现场色温。",
            4=>"沿伪色分区边界画线。线密集处亮度变化快，分区步长在「曝光伪色」中调整。",
            5=>"红色表示任一通道达到 255，蓝色表示三通道全黑。",
            6=>"白色饱和度最高，黑色为中性。HSV 色彩模型。",
            _=>"点上方按钮切换分析视图。按住空格对比成片。"});
        Rule();
        Heading(study.Local==photo?"示波器  /  全图":"示波器  /  选区");
        var controls=new StackPanel{Orientation=Orientation.Horizontal};
        Choices(controls,["RGB","矢量","饱和度","色相"],scopeMode,i=>{scopeMode=i;ShowPanel();});
        Add(controls);
        Add(new Image{Source=Scopes.Draw(study.Local,scopeMode),Margin=new(0,8,0,4)});
        Note(scopeMode switch{0=>"左 R、中 G、右 B。每段横轴为照片位置，纵轴从下到上为 0–255。",
            1=>"横轴 Cb、纵轴 Cr，中心为中性。点离中心越远色度越高。",2=>"横轴由暗到亮，纵轴饱和度 0–100%。",
            _=>"横轴由暗到亮，纵轴色相 0–360°。跳过近中性色。"});
        var reading=Reading.Measure(study);
        Note($"亮度偏向   {reading.Gradient}     高频均差   {reading.Texture:F2}\n中间色   {Lab.From(reading.Mid)}");
        Note("亮度方向受材质和背景影响。建议框选同一材质，用过渡宽度评估软硬，不能唯一确定灯位。");
        Note(Placement.Compare(study));
        Note(reading.PlacementInfo);
        Add(ActionButton("导出曲线 LUT  ·  .cube",SaveCube,true));
        Note("使用「调色曲线」的当前节点分别映射 RGB。与软件按亮度试拉的结果可能有差异。");
    }
    void SaveCube(){
        var dialog=new SaveFileDialog{Filter="3D LUT|*.cube",FileName="LightScope",AddToRecent=false};
        if(dialog.ShowDialog(this)!=true)return;
        try{
            if(!dialog.FileName.EndsWith(".cube",StringComparison.OrdinalIgnoreCase))throw new IOException("请使用 .cube 扩展名。");
            using var file=File.Create(dialog.FileName);Scopes.Lut(file,nodes,rgbNodes);
            Status.Text="已导出 33³ 曲线 LUT";
        }catch(Exception e){MessageBox.Show(this,e.Message);}
    }
}
