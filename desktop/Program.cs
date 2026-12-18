using System.Net.Http;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace LightScope;

static class Program {
    static readonly string FilePath=Path.Combine(AppContext.BaseDirectory,"LightScope-Web.html");
    static ProcessStartInfo Desktop(){
        foreach(var app in new[]{@"Google\Chrome\Application\chrome.exe",@"Microsoft\Edge\Application\msedge.exe"})
            foreach(var root in new[]{Environment.SpecialFolder.ProgramFiles,Environment.SpecialFolder.ProgramFilesX86,Environment.SpecialFolder.LocalApplicationData}){
                string exe=Path.Combine(Environment.GetFolderPath(root),app);
                if(File.Exists(exe)) return new(exe){UseShellExecute=false,ArgumentList={"--app="+new Uri(FilePath).AbsoluteUri}};
            }
        return new(FilePath){UseShellExecute=true};
    }
    [STAThread]
    public static int Main(string[] args){
        try{
            if(!File.Exists(FilePath))throw new FileNotFoundException("请解压完整目录，保留 LightScope-Web.html。");
            if(args.Contains("--test"))return SelfCheck().GetAwaiter().GetResult();
            if(args.Contains("--phone")||Path.GetFileNameWithoutExtension(Environment.ProcessPath)=="手机连接"){
                var app=new Application();
                return app.Run(new Phone(File.ReadAllBytes(FilePath)));
            }
            Process.Start(Desktop());return 0;
        }catch(Exception e){
            if(!args.Contains("--test")) MessageBox.Show(e.Message,"LightScope");
            return 1;
        }
    }
    static bool CheckQr(string address){
        var blocks=Qr.Encode(address);
        var raw=new List<int>();
        int[] columns=[28,26,24,22,20,18,16,14,12,10,8,5,3,1];
        int delta=-1;
        foreach(int col in columns){
            for(int y=delta<0?28:0;y>=0&&y<29;y+=delta){
                for(int x=col;x>=col-1;x--){
                    if(x==6||y==6||x<9&&y<9||x<9&&y>=21||y<9&&x>=21||
                       x>=20&&x<=24&&y>=20&&y<=24)continue;
                    raw.Add(blocks[x,y]==((x+y)%2!=0)?1:0);
                }
            }
            delta=-delta;
        }
        int Value(int offset,int length)=>raw.Skip(offset).Take(length).Aggregate(0,(a,b)=>a*2+b);
        if(raw.Count!=567||Value(0,4)!=4||Value(4,8)!=address.Length)return false;
        for(int i=0;i<address.Length;i++)if(Value(12+8*i,8)!=address[i])return false;
        for(int power=0;power<15;power++){
            int v=0;
            for(int i=0;i<70;i++){
                for(int j=0;j<power;j++)v=v<128?v*2:v*2^285;
                v^=Value(8*i,8);
            }
            if(v!=0)return false;
        }
        return true;
    }
    static async Task<int> SelfCheck(){
        byte[] page=File.ReadAllBytes(FilePath);
        using var server=new Share(IPAddress.Loopback,page);
        using var client=new HttpClient(new HttpClientHandler{UseProxy=false});
        if(!(await client.GetByteArrayAsync(server.Url)).SequenceEqual(page))return 2;
        if((await client.GetAsync(server.Url+"/other")).StatusCode!=HttpStatusCode.NotFound)return 3;
        if((await client.PostAsync(server.Url,null)).StatusCode!=HttpStatusCode.NotFound)return 4;
        if(!Desktop().ArgumentList.Contains("--app="+new Uri(FilePath).AbsoluteUri)&&Desktop().FileName!=FilePath)return 5;
        if(!CheckQr(server.Url)||!CheckQr("http://192.168.255.255:65535/01234567890123456789"))return 6;
        return 0;
    }
}

// 只对选定网卡返回常驻内存的 HTML。忽略其他路径，不接收照片、参数或文件名。
sealed class Share:IDisposable {
    readonly TcpListener socket;
    readonly CancellationTokenSource stop=new();
    readonly string path="/"+Convert.ToHexString(RandomNumberGenerator.GetBytes(10));
    readonly byte[] html;
    public string Url {get;}
    public Share(IPAddress ip,byte[] content){
        html=content;
        socket=new(ip,0);socket.Start(12);
        Url="http://"+socket.LocalEndpoint+path;
        _=Serve(stop.Token);
    }
    async Task Serve(CancellationToken token){
        try{
            while(!token.IsCancellationRequested){
                using var client=await socket.AcceptTcpClientAsync(token);
                try{
                    using var timeout=CancellationTokenSource.CreateLinkedTokenSource(token);
                    timeout.CancelAfter(3500);
                    var stream=client.GetStream();
                    byte[] header=new byte[8192];int n=0;
                    while(n<header.Length){
                        int read=await stream.ReadAsync(header.AsMemory(n),timeout.Token);
                        if(read==0)break;
                        n+=read;
                        if(header.AsSpan(0,n).IndexOf("\r\n\r\n"u8)>=0)break;
                    }
                    var request=Encoding.ASCII.GetString(header,0,n);
                    bool ok=request.StartsWith("GET "+path+" HTTP/1.",StringComparison.Ordinal);
                    byte[] body=ok?html:[];
                    string response="HTTP/1.1 "+(ok?"200 OK":"404 Not Found")+"\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: "+body.Length+"\r\nReferrer-Policy: no-referrer\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n";
                    await stream.WriteAsync(Encoding.ASCII.GetBytes(response),timeout.Token);
                    if(ok)await stream.WriteAsync(body,timeout.Token);
                }catch(Exception e) when(e is IOException or SocketException or OperationCanceledException){}
            }
        }catch(Exception) when(token.IsCancellationRequested){}
    }
    public void Dispose(){stop.Cancel();socket.Stop();stop.Dispose();}
}

sealed class Phone:Window{
    Share? service;
    public Phone(byte[] html){
        Title="LightScope · 手机连接";Width=456;Height=593;
        WindowStartupLocation=WindowStartupLocation.CenterScreen;
        ResizeMode=ResizeMode.NoResize;
        Background=new SolidColorBrush(Color.FromRgb(24,24,33));
        Foreground=Brushes.WhiteSmoke;FontSize=14;
        var p=new StackPanel{Margin=new Thickness(26,20,26,14)};
        Content=p;
        p.Children.Add(new TextBlock{Text="LightScope   /   手机连接",FontSize=22,FontWeight=FontWeights.SemiBold});
        var tips=new TextBlock{Text="请连同一可信 Wi-Fi，用系统相机扫码后在浏览器打开。",TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,12,0,12)};
        p.Children.Add(tips);
        var list=new ComboBox{Padding=new Thickness(7)};
        p.Children.Add(list);
        var preview=new Image{Width=259,Height=259,Margin=new Thickness(0,16,0,12)};
        RenderOptions.SetBitmapScalingMode(preview,BitmapScalingMode.NearestNeighbor);
        p.Children.Add(preview);
        var link=new TextBox{IsReadOnly=true,BorderThickness=new Thickness(0),Foreground=Brushes.Lavender,Background=Brushes.Transparent,TextAlignment=TextAlignment.Center};
        p.Children.Add(link);
        p.Children.Add(new TextBlock{Text="仅发送工具页面，照片在手机内处理。关闭此窗口即可停止分享。已打开的页面仍可使用，刷新需重新连接。",Foreground=Brushes.LightGray,TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,15,0,0)});
        var ips=new List<IPAddress>();
        foreach(var adapter in NetworkInterface.GetAllNetworkInterfaces().Where(a=>a.OperationalStatus==OperationalStatus.Up).OrderByDescending(a=>a.NetworkInterfaceType==NetworkInterfaceType.Wireless80211))
            foreach(var unicast in adapter.GetIPProperties().UnicastAddresses){
                IPAddress ip=unicast.Address;
                if(ip.AddressFamily!=AddressFamily.InterNetwork)continue;
                var b=ip.GetAddressBytes();
                if(!(b[0]==10||b[0]==192&&b[1]==168||b[0]==172&&b[1]>=16&&b[1]<=31))continue;
                ips.Add(ip);list.Items.Add(adapter.Name+"   ·   "+ip);
            }

        list.SelectionChanged+=(_,_)=>{
            service?.Dispose();preview.Source=null;
            try{
                service=new Share(ips[list.SelectedIndex],html);
                link.Text=service.Url;
                var grid=Qr.Encode(service.Url);byte[] pixels=new byte[37*37];
                for(int y=0;y<37;y++)for(int x=0;x<37;x++)
                    pixels[y*37+x]=(byte)(x>=4&&x<33&&y>=4&&y<33&&grid[x-4,y-4]?0:255);
                preview.Source=BitmapSource.Create(37,37,96,96,PixelFormats.Gray8,null,pixels,37);
            }catch(Exception e){link.Text=e.Message;service?.Dispose();service=null;}
        };
        if(ips.Count>0)list.SelectedIndex=0;
        else tips.Text="未发现局域网 IPv4 地址。连接可信网络后重新打开。";
        Closed+=(_,_)=>service?.Dispose();
    }
}
