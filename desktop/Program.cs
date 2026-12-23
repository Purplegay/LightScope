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
    static readonly string BasicPath=Path.Combine(AppContext.BaseDirectory,"LightScope-Basic.html");
    static readonly string AiDir=Path.Combine(AppContext.BaseDirectory,"ai");
    static ProcessStartInfo Desktop(string? url=null){
        string target=url??new Uri(FilePath).AbsoluteUri;
        foreach(var app in new[]{@"Google\Chrome\Application\chrome.exe",@"Microsoft\Edge\Application\msedge.exe"})
            foreach(var root in new[]{Environment.SpecialFolder.ProgramFiles,Environment.SpecialFolder.ProgramFilesX86,Environment.SpecialFolder.LocalApplicationData}){
                string exe=Path.Combine(Environment.GetFolderPath(root),app);
                if(File.Exists(exe)){
                    var psi=new ProcessStartInfo(exe){UseShellExecute=false};
                    if(url!=null){
                        string prof=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"LightScope","AppProfile");
                        Directory.CreateDirectory(prof);
                        psi.ArgumentList.Add("--user-data-dir="+prof);
                        psi.ArgumentList.Add("--enable-unsafe-webgpu");
                    }
                    psi.ArgumentList.Add("--app="+target);
                    return psi;
                }
            }
        return new(target){UseShellExecute=true};
    }
    [STAThread]
    public static int Main(string[] args){
        bool cli=args.Contains("--serve-stdio")||args.Contains("--test")||args.Contains("--download-models")||args.Contains("--import-models");
        try{
            if(!File.Exists(FilePath))throw new FileNotFoundException("请解压完整目录，保留 LightScope-Web.html。");
            var models=File.Exists(BasicPath)?new ModelStore(AppContext.BaseDirectory):null;
            if(args.Contains("--download-models")||args.Contains("--import-models")){
                if(models==null)return 11;
                int i=Array.IndexOf(args,"--import-models");
                if(i>=0&&i+1>=args.Length)return 12;
                models.FillAsync(i<0?null:args[i+1],null,CancellationToken.None).GetAwaiter().GetResult();
            }
            if(args.Contains("--test")){
                if(args.Contains("--expect-basic")&&(models==null||models.Missing.Length==0))return 13;
                if(args.Contains("--expect-full")&&(models==null||models.Missing.Length!=0))return 14;
                return SelfCheck(models).GetAwaiter().GetResult();
            }
            if(args.Contains("--serve-stdio")){
                if(!Console.IsInputRedirected||!Console.IsOutputRedirected)return 16;
                using var local=LocalWeb.Start(AppContext.BaseDirectory,models);
                Console.WriteLine(local.Url);
                Console.Out.Flush();
                Console.ReadLine();
                return 0;
            }
            if(cli)return 0;
            var launcher=Path.GetFileNameWithoutExtension(Environment.ProcessPath);
            if(launcher!="手机连接"&&(models!=null||args.Contains("--web")||launcher=="启动网页版")){
                var app=new Application{ShutdownMode=ShutdownMode.OnExplicitShutdown};
                if(models!=null&&models.Missing.Length>0&&new ModelSetup(models).ShowDialog()!=true)return 0;
                using var service=LocalWeb.Start(AppContext.BaseDirectory,models);
                app.ShutdownMode=ShutdownMode.OnLastWindowClose;
                return app.Run(new LocalWeb(service,models?.Missing.Length>0));
            }
            if(args.Contains("--phone")||launcher=="手机连接"){
                var app=new Application();
                return app.Run(new Phone(File.ReadAllBytes(FilePath),Directory.Exists(AiDir)?AiDir:null));
            }
            if(Directory.Exists(AiDir)){
                using var local=new Share(IPAddress.Loopback,File.ReadAllBytes(FilePath),Directory.Exists(AiDir)?AiDir:null);
                using var proc=Process.Start(Desktop(local.Url));
                proc?.WaitForExit();
                return 0;
            }
            Process.Start(Desktop());return 0;
        }catch(Exception e){
            if(!cli) MessageBox.Show(e.Message,"光谱暗房");
            else Console.Error.WriteLine(e.Message);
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
    static async Task<int> SelfCheck(ModelStore? models){
        bool basic=models?.Missing.Length>0;
        byte[] page=File.ReadAllBytes(basic?BasicPath:FilePath);
        using var server=LocalWeb.Start(AppContext.BaseDirectory,models);
        using var client=new HttpClient(new HttpClientHandler{UseProxy=false});
        if(!(await client.GetByteArrayAsync(server.Url)).SequenceEqual(page))return 2;
        if((await client.GetAsync(server.Url+"/other")).StatusCode!=HttpStatusCode.NotFound)return 3;
        if((await client.PostAsync(server.Url,null)).StatusCode!=HttpStatusCode.NotFound)return 4;
        if(!Desktop().ArgumentList.Contains("--app="+new Uri(FilePath).AbsoluteUri)&&Desktop().FileName!=FilePath)return 5;
        if(new Uri(server.Url).Host!="127.0.0.1")return 7;
        if((await client.GetAsync(server.Url+"/api/vlm-status")).StatusCode!=HttpStatusCode.NotFound)return 8;
        if((await client.PostAsync(server.Url+"/api/vlm-rig",null)).StatusCode!=HttpStatusCode.NotFound)return 9;
        foreach(var asset in ModelStore.Models.Select(m=>m.File)){
            if(basic){
                if((await client.GetAsync(server.Url+"/ai/"+asset)).StatusCode!=HttpStatusCode.NotFound)return 15;
                continue;
            }
            string file=models?.Paths[asset]??Path.Combine(AiDir,asset);
            if(File.Exists(file)&&!(await client.GetByteArrayAsync(server.Url+"/ai/"+asset)).SequenceEqual(File.ReadAllBytes(file)))return 10;
        }
        if(!CheckQr(server.Url)||!CheckQr("http://192.168.255.255:65535/01234567890123456789"))return 6;
        return 0;
    }
}

// Serve the page and its local static analysis assets only.
sealed class Share:IDisposable {
    readonly TcpListener socket;
    readonly CancellationTokenSource stop=new();
    readonly string path="/"+Convert.ToHexString(RandomNumberGenerator.GetBytes(10));
    readonly byte[] html;
    readonly string? htmlFile;
    readonly string? aiDir;
    readonly RigLlmHost? rigLlm;
    readonly VaultHost? vault;
    public string Url {get;}
    readonly IReadOnlyDictionary<string,string>? models;
    public Share(IPAddress ip,byte[] content,string? assetsDir=null,IReadOnlyDictionary<string,string>? modelFiles=null){
        html=content;aiDir=assetsDir;models=modelFiles;
        if(IPAddress.IsLoopback(ip)){
            string candidate=Path.Combine(AppContext.BaseDirectory,"LightScope-Web.html");
            if(File.Exists(candidate))htmlFile=candidate;
            rigLlm=new RigLlmHost();vault=new VaultHost();
        }
        socket=new(ip,0);socket.Start(16);
        Url="http://"+socket.LocalEndpoint+path;
        _=Serve(stop.Token);
    }
    static string MimeType(string file)=>Path.GetExtension(file).ToLowerInvariant() switch{
        ".mjs" or ".js"=>"application/javascript; charset=utf-8",
        ".wasm"=>"application/wasm",
        ".json"=>"application/json; charset=utf-8",
        ".glb"=>"model/gltf-binary",
        ".jpg" or ".jpeg"=>"image/jpeg",
        ".png"=>"image/png",
        ".webp"=>"image/webp",
        _=>"application/octet-stream"
    };
    string? ResolveAsset(string reqPath){
        if(aiDir==null)return null;
        string prefix=path+"/ai/";
        if(!reqPath.StartsWith(prefix,StringComparison.Ordinal))return null;
        string name=reqPath[prefix.Length..];
        if(name.Length==0||name.Contains('/')||name.Contains('\\')||name.Contains(".."))return null;
        if(models!=null){
            if(models.TryGetValue(name,out var model))return model;
            if(Path.GetExtension(name).ToLowerInvariant() is not (".js" or ".mjs" or ".wasm" or ".glb"))return null;
        }
        string full=Path.Combine(aiDir,name);
        return File.Exists(full)?full:null;
    }
    async Task Handle(TcpClient client,CancellationToken token){
        using(client)
        try{
            using var timeout=CancellationTokenSource.CreateLinkedTokenSource(token);
            timeout.CancelAfter(5000);
            var stream=client.GetStream();
            byte[] header=new byte[8192];int n=0,headEnd=-1;
            while(n<header.Length){
                int read=await stream.ReadAsync(header.AsMemory(n),timeout.Token);
                if(read==0)break;
                n+=read;
                headEnd=header.AsSpan(0,n).IndexOf("\r\n\r\n"u8);
                if(headEnd>=0)break;
            }
            if(headEnd<0)return;
            var request=Encoding.ASCII.GetString(header,0,headEnd);
            int lineEnd=request.IndexOf("\r\n",StringComparison.Ordinal);
            var parts=(lineEnd>0?request[..lineEnd]:request).Split(' ');
            string method=parts.Length>0?parts[0]:"",reqPath=parts.Length>1?parts[1].Split('?')[0]:"";
            if(method=="GET"&&reqPath==path){
                byte[] body=html;
                if(htmlFile!=null&&File.Exists(htmlFile))try{body=File.ReadAllBytes(htmlFile);}catch{}
                string response="HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: "+body.Length+"\r\nReferrer-Policy: no-referrer\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n";
                if(body.Length>4*1024*1024)timeout.CancelAfter(TimeSpan.FromMinutes(3));
                await stream.WriteAsync(Encoding.ASCII.GetBytes(response),timeout.Token);
                await stream.WriteAsync(body,timeout.Token);
                return;
            }
            if(rigLlm!=null&&method=="GET"&&reqPath==path+"/api/rig-llm-status"){
                byte[] body=Encoding.UTF8.GetBytes(rigLlm.StatusJson());
                string resp="HTTP/1.1 200 OK\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: "+body.Length+"\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n";
                await stream.WriteAsync(Encoding.ASCII.GetBytes(resp),timeout.Token);
                await stream.WriteAsync(body,timeout.Token);
                return;
            }
            if(rigLlm!=null&&method=="POST"&&reqPath==path+"/api/rig-llm-chat"){
                int cl=0;
                foreach(var line in request.Split("\r\n"))
                    if(line.StartsWith("Content-Length:",StringComparison.OrdinalIgnoreCase))
                        int.TryParse(line["Content-Length:".Length..].Trim(),out cl);
                if(cl<=0||cl>12*1024*1024)return;
                timeout.CancelAfter(TimeSpan.FromMinutes(3));
                byte[] reqBody=new byte[cl];
                int bodyStart=headEnd+4,have=Math.Min(cl,n-bodyStart);
                if(have>0)Buffer.BlockCopy(header,bodyStart,reqBody,0,have);
                while(have<cl){
                    int r=await stream.ReadAsync(reqBody.AsMemory(have,cl-have),timeout.Token);
                    if(r==0)break;
                    have+=r;
                }
                var (st,respBody)=await rigLlm.ProxyChatAsync(reqBody,timeout.Token);
                string resp=$"HTTP/1.1 {st} OK\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {respBody.Length}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n";
                await stream.WriteAsync(Encoding.ASCII.GetBytes(resp),timeout.Token);
                await stream.WriteAsync(respBody,timeout.Token);
                return;
            }
            if(vault!=null&&reqPath.StartsWith(path+"/api/vault/",StringComparison.Ordinal)){
                string sub=reqPath[(path+"/api/vault/").Length..];
                if(method=="GET"&&sub=="list"){
                    var (st,body)=await vault.ListAsync(timeout.Token);
                    await WriteJsonAsync(stream,st,body,timeout.Token);
                    return;
                }
                if(method=="GET"&&sub=="queue"){
                    var (st,body)=await vault.QueueStatusAsync();
                    await WriteJsonAsync(stream,st,body,timeout.Token);
                    return;
                }
                if(method=="GET"&&sub=="links"){
                    var (st,body)=await vault.ListLinksAsync(timeout.Token);
                    await WriteJsonAsync(stream,st,body,timeout.Token);
                    return;
                }
                if(method=="GET"&&sub.StartsWith("media/",StringComparison.Ordinal)){
                    string? mf=vault.ResolveMediaFile(sub["media/".Length..]);
                    if(mf!=null){
                        var fi=new FileInfo(mf);
                        timeout.CancelAfter(TimeSpan.FromMinutes(2));
                        string response="HTTP/1.1 200 OK\r\nContent-Type: "+MimeType(mf)+"\r\nContent-Length: "+fi.Length+"\r\nCache-Control: public, max-age=3600\r\nConnection: close\r\n\r\n";
                        await stream.WriteAsync(Encoding.ASCII.GetBytes(response),timeout.Token);
                        using var fs=File.OpenRead(mf);
                        await fs.CopyToAsync(stream,65536,timeout.Token);
                        return;
                    }
                }
                if(method=="GET"&&sub.StartsWith("staging/",StringComparison.Ordinal)){
                    var sp=sub["staging/".Length..].Split('/',2);
                    string? sf=sp.Length==2?vault.ResolveStagingFile(sp[0],sp[1]):null;
                    if(sf!=null){
                        var fi=new FileInfo(sf);
                        timeout.CancelAfter(TimeSpan.FromMinutes(1));
                        string response="HTTP/1.1 200 OK\r\nContent-Type: "+MimeType(sf)+"\r\nContent-Length: "+fi.Length+"\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n";
                        await stream.WriteAsync(Encoding.ASCII.GetBytes(response),timeout.Token);
                        using var fs=File.OpenRead(sf);
                        await fs.CopyToAsync(stream,65536,timeout.Token);
                        return;
                    }
                }
                if(method=="POST"){
                    int cl=0;
                    foreach(var line in request.Split("\r\n"))
                        if(line.StartsWith("Content-Length:",StringComparison.OrdinalIgnoreCase))
                            int.TryParse(line["Content-Length:".Length..].Trim(),out cl);
                    int maxCl=sub=="import-zip"?256*1024*1024:96*1024*1024;
                    if(cl>=0&&cl<=maxCl){
                        timeout.CancelAfter(TimeSpan.FromMinutes(5));
                        byte[] reqBody=cl>0?new byte[cl]:Array.Empty<byte>();
                        int bodyStart=headEnd+4,have=Math.Min(cl,n-bodyStart);
                        if(have>0)Buffer.BlockCopy(header,bodyStart,reqBody,0,have);
                        while(have<cl){
                            int r=await stream.ReadAsync(reqBody.AsMemory(have,cl-have),timeout.Token);
                            if(r==0)break;
                            have+=r;
                        }
                        if(sub=="export"){
                            var (st,respBody,fname,ctype)=await vault.ExportZipAsync(reqBody,timeout.Token);
                            if(st!=200){
                                await WriteJsonAsync(stream,st,respBody,timeout.Token);
                                return;
                            }
                            string disp=Uri.EscapeDataString(fname);
                            string resp=$"HTTP/1.1 200 OK\r\nContent-Type: {ctype}\r\nContent-Length: {respBody.Length}\r\nContent-Disposition: attachment; filename=\"export.zip\"; filename*=UTF-8''{disp}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n";
                            await stream.WriteAsync(Encoding.ASCII.GetBytes(resp),timeout.Token);
                            await stream.WriteAsync(respBody,timeout.Token);
                            return;
                        }
                        var (st2,respBody2)=sub switch{
                            "cookies"=>await vault.SaveCookiesAsync(reqBody,timeout.Token),
                            "preview-url"=>await vault.PreviewUrlAsync(reqBody,timeout.Token),
                            "preview-local"=>await vault.PreviewLocalAsync(reqBody,timeout.Token),
                            "commit-preview"=>await vault.CommitPreviewAsync(reqBody,timeout.Token),
                            "ingest-url"=>await vault.IngestUrlAsync(reqBody,timeout.Token),
                            "ingest-local"=>await vault.IngestLocalAsync(reqBody,timeout.Token),
                            "auto-collect"=>await vault.AutoCollectAsync(reqBody,timeout.Token),
                            "stage-links"=>await vault.StageLinksAsync(reqBody,timeout.Token),
                            "parse-links"=>await vault.ParseLinksAsync(reqBody,timeout.Token),
                            "remove-links"=>await vault.RemoveLinksAsync(reqBody,timeout.Token),
                            "queue-action"=>await vault.QueueActionAsync(reqBody),
                            "import-zip"=>await vault.ImportZipAsync(reqBody,timeout.Token),
                            "update-analysis"=>await vault.UpdateAnalysisAsync(reqBody,timeout.Token),
                            "update-meta"=>await vault.UpdateMetaAsync(reqBody,timeout.Token),
                            "delete"=>await vault.DeleteAsync(reqBody,timeout.Token),
                            _=>((int)404,Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"Not Found\"}"))
                        };
                        await WriteJsonAsync(stream,st2,respBody2,timeout.Token);
                        return;
                    }
                }
            }
            string? asset=method=="GET"?ResolveAsset(reqPath):null;
            if(asset!=null){
                var fi=new FileInfo(asset);
                timeout.CancelAfter(TimeSpan.FromMinutes(3));
                string response="HTTP/1.1 200 OK\r\nContent-Type: "+MimeType(asset)+"\r\nContent-Length: "+fi.Length+"\r\nReferrer-Policy: no-referrer\r\nCache-Control: public, max-age=86400\r\nConnection: close\r\n\r\n";
                await stream.WriteAsync(Encoding.ASCII.GetBytes(response),timeout.Token);
                using var fs=File.OpenRead(asset);
                await fs.CopyToAsync(stream,65536,timeout.Token);
                return;
            }
            string notFound="HTTP/1.1 404 Not Found\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
            await stream.WriteAsync(Encoding.ASCII.GetBytes(notFound),timeout.Token);
        }catch(Exception e) when(e is IOException or SocketException or OperationCanceledException){}
    }
    async Task Serve(CancellationToken token){
        try{
            while(!token.IsCancellationRequested){
                var client=await socket.AcceptTcpClientAsync(token);
                _=Handle(client,token);
            }
        }catch(Exception) when(token.IsCancellationRequested){}
    }
    static async Task WriteJsonAsync(NetworkStream stream,int status,byte[] body,CancellationToken ct){
        string reason=status switch{200=>"OK",400=>"Bad Request",404=>"Not Found",422=>"Unprocessable Entity",_=>"Error"};
        string resp=$"HTTP/1.1 {status} {reason}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {body.Length}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n";
        await stream.WriteAsync(Encoding.ASCII.GetBytes(resp),ct);
        await stream.WriteAsync(body,ct);
    }
    public void Dispose(){stop.Cancel();socket.Stop();rigLlm?.Dispose();vault?.Dispose();stop.Dispose();}
}

sealed class Phone:Window{
    Share? service;
    public Phone(byte[] html,string? aiDir=null){
        Title="光谱暗房 · 手机连接";Width=456;Height=593;
        WindowStartupLocation=WindowStartupLocation.CenterScreen;
        ResizeMode=ResizeMode.NoResize;
        Background=new SolidColorBrush(Color.FromRgb(24,24,33));
        Foreground=Brushes.WhiteSmoke;FontSize=14;
        var p=new StackPanel{Margin=new Thickness(26,20,26,14)};
        Content=p;
        p.Children.Add(new TextBlock{Text="光谱暗房   /   手机连接",FontSize=22,FontWeight=FontWeights.SemiBold});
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
                service=new Share(ips[list.SelectedIndex],html,aiDir);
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
