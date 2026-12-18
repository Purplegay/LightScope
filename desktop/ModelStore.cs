// SPDX-License-Identifier: GPL-3.0-only
using System.IO;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text.Json;

namespace LightScope;

sealed record Model(string File,string Label,Uri Url,string Sha256,long Bytes) {
    public bool Valid(string path) {
        try {
            using var stream=System.IO.File.OpenRead(path);
            return stream.Length==Bytes && Convert.ToHexString(SHA256.HashData(stream)).Equals(Sha256,StringComparison.OrdinalIgnoreCase);
        } catch(IOException) { return false; }
          catch(UnauthorizedAccessException) { return false; }
    }
}

sealed class ModelStore {
    static Model[] ReadManifest() {
        using var data=typeof(ModelStore).Assembly.GetManifestResourceStream("LightScope.AiAssets.json")!;
        using var json=JsonDocument.Parse(data);
        return json.RootElement.EnumerateObject().Where(x=>x.Value.TryGetProperty("model",out _))
            .Select(x=>new Model(x.Name,x.Value.GetProperty("model").GetString()!,
                new Uri(x.Value.GetProperty("url").GetString()!),x.Value.GetProperty("sha256").GetString()!,
                x.Value.GetProperty("bytes").GetInt64())).ToArray();
    }
    public static readonly Model[] Models=ReadManifest();
    static readonly HttpClient Client=new(){Timeout=Timeout.InfiniteTimeSpan};
    readonly string packaged;
    readonly string cache=Environment.GetEnvironmentVariable("LIGHTSCOPE_MODEL_DIR") ??
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"LightScope","models");
    string Cached(Model m)=>Path.Combine(cache,m.Sha256,m.File);
    public Dictionary<string,string> Paths {get;}=new(StringComparer.OrdinalIgnoreCase);
    public Model[] Missing=>Models.Where(m=>!Paths.ContainsKey(m.File)).ToArray();

    public ModelStore(string root) {
        packaged=Path.Combine(root,"ai");
        Rescan();
    }
    public void Rescan() {
        Paths.Clear();
        foreach(var model in Models) {
            string file=Path.Combine(packaged,model.File);
            if(model.Valid(file))Paths[model.File]=file;
            else if(model.Valid(Cached(model)))Paths[model.File]=Cached(model);
        }
    }

    public async Task FillAsync(string? folder,IProgress<string>? progress,CancellationToken cancel) {
        var errors=new List<string>();
        foreach(var model in Missing) {
            cancel.ThrowIfCancellationRequested();
            try {
                using var timeout=CancellationTokenSource.CreateLinkedTokenSource(cancel);
                timeout.CancelAfter(TimeSpan.FromMinutes(6));
                await InstallAsync(model,folder,progress,timeout.Token).ConfigureAwait(false);
            } catch(OperationCanceledException) when(!cancel.IsCancellationRequested) {
                errors.Add(model.Label+"下载超时");
            } catch(Exception e) when(e is IOException or HttpRequestException or UnauthorizedAccessException or InvalidDataException) {
                errors.Add(model.Label+" · "+e.Message);
            }
        }
        Rescan();
        if(Missing.Length!=0)throw new IOException(string.Join("\n",errors));
    }

    async Task InstallAsync(Model model,string? folder,IProgress<string>? progress,CancellationToken ct) {
        string target=Cached(model);
        Directory.CreateDirectory(Path.GetDirectoryName(target)!);
        string temp=target+"."+Guid.NewGuid().ToString("N")+".part";
        progress?.Report(model.Label+" · 正在连接…");
        try {
            using Stream input=folder==null
                ?await Client.GetStreamAsync(model.Url,ct).ConfigureAwait(false)
                :File.OpenRead(Path.Combine(folder,model.File));
            await using(var output=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None,81920,true)) {
                byte[] buffer=new byte[81920];
                int n,last=-1;
                while((n=await input.ReadAsync(buffer,ct).ConfigureAwait(false))>0) {
                    if(output.Position+n>model.Bytes)throw new InvalidDataException("文件大小不匹配");
                    await output.WriteAsync(buffer.AsMemory(0,n),ct).ConfigureAwait(false);
                    int percent=(int)(output.Position*100/model.Bytes);
                    if(percent!=last)progress?.Report($"{model.Label} · {percent}%");
                    last=percent;
                }
            }
            ct.ThrowIfCancellationRequested();
            if(!model.Valid(temp))throw new InvalidDataException("文件不完整或 SHA-256 校验失败");
            File.Move(temp,target,true);
        } finally { File.Delete(temp); }
    }
}
