using System.Diagnostics;
using System.IO;
using System.Net;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;

namespace LightScope;

// The browser's launch process can exit immediately when a profile is already open.
// Keep the service alive until the controller is closed, independently of that process.
sealed class LocalWeb : Window {
    public static Share Start(string root,ModelStore? models=null) {
        bool basic=models?.Missing.Length>0;
        string page=Path.Combine(root,basic?"LightScope-Basic.html":"LightScope-Web.html");
        return new Share(IPAddress.Loopback,File.ReadAllBytes(page),basic?null:Path.Combine(root,"ai"),models?.Paths);
    }
    public LocalWeb(Share service,bool basic=false) {
        Title="光谱暗房 · 本机网页服务";
        Width=510;SizeToContent=SizeToContent.Height;
        WindowStartupLocation=WindowStartupLocation.CenterScreen;
        ResizeMode=ResizeMode.CanMinimize;
        Background=new SolidColorBrush(Color.FromRgb(13,21,37));
        Foreground=Brushes.WhiteSmoke;FontSize=14;
        var p=new StackPanel{Margin=new Thickness(24)};
        Content=p;
        p.Children.Add(new TextBlock{Text=basic?"仅调色 · 重启可修复模型":"网页服务已启动",FontSize=22,FontWeight=FontWeights.SemiBold});
        var status=new TextBlock{Text="仅本机可访问。使用期间可以最小化此窗口。",TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,12,0,12)};
        p.Children.Add(status);
        var link=new TextBox{Text=service.Url,IsReadOnly=true,Padding=new Thickness(7),FontSize=14};
        p.Children.Add(link);
        p.Children.Add(new TextBlock{Text="在布光拆解中打开逐灯放映，或在复现教学中逐步试调 ACR。",TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,15,0,14)});
        var row=new StackPanel{Orientation=Orientation.Horizontal};
        p.Children.Add(row);
        void ButtonFor(string text,Action action) {
            var button=new Button{Content=text,Padding=new Thickness(12,6,12,6),Margin=new Thickness(0,0,10,0)};
            button.Click+=(_,_)=>action();row.Children.Add(button);
        }
        void Open(){
            try{Process.Start(new ProcessStartInfo(service.Url){UseShellExecute=true})?.Dispose();}
            catch(Exception e){status.Text="请复制地址到浏览器。"+e.Message;}
        }
        ButtonFor("打开浏览器",Open);
        ButtonFor("复制地址",()=>{
            try{Clipboard.SetText(service.Url);status.Text="已复制本机地址。请保持服务窗口开启。";}
            catch{link.Focus();link.SelectAll();status.Text="请按 Ctrl+C 复制。";}
        });
        ButtonFor("停止并退出",Close);
        p.Children.Add(new TextBlock{Text="关闭此窗口会停止本机网页服务。",Foreground=Brushes.LightGray,Margin=new Thickness(0,15,0,0)});
        ContentRendered+=(_,_)=>Open();
    }
}
