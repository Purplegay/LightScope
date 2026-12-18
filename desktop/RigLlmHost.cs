using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Text;

namespace LightScope;

// 按需懒启动本机 llama-server.exe（Vulkan 独显加速，兼容 RTX 4070S 12GB / 5060 Ti 16GB 等各代显卡）。
// 查找顺序：1) 程序同目录 .\vlm\（绿色拷机即用） 2) %USERPROFILE%\.lightscope-vlm\（本机持久目录）。
sealed class RigLlmHost : IDisposable {
    readonly SemaphoreSlim gate = new(1, 1);
    readonly HttpClient http = new(new HttpClientHandler { UseProxy = false }) { Timeout = TimeSpan.FromMinutes(3) };
    Process? proc;
    int port;
    bool disposed;

    public static (string? dir, string? exe, string? model, string? mmproj) Resolve() {
        var candidates = new[] {
            Path.Combine(AppContext.BaseDirectory, "vlm"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".lightscope-vlm")
        };
        foreach (var dir in candidates) {
            if (!Directory.Exists(dir)) continue;
            string exe = Path.Combine(dir, "llama-server.exe");
            if (!File.Exists(exe)) continue;
            var ggufs = Directory.GetFiles(dir, "*.gguf");
            string? mmproj = ggufs.FirstOrDefault(f => Path.GetFileName(f).StartsWith("mmproj", StringComparison.OrdinalIgnoreCase));
            string? model = ggufs
                .Where(f => !Path.GetFileName(f).StartsWith("mmproj", StringComparison.OrdinalIgnoreCase))
                .OrderByDescending(f => Path.GetFileName(f).Contains("7b", StringComparison.OrdinalIgnoreCase))
                .ThenByDescending(f => new FileInfo(f).Length)
                .FirstOrDefault();
            if (model != null && mmproj != null) return (dir, exe, model, mmproj);
        }
        return (null, null, null, null);
    }

    public string StatusJson() {
        var (dir, exe, model, mmproj) = Resolve();
        bool avail = exe != null && model != null && mmproj != null;
        string name = model != null ? Path.GetFileNameWithoutExtension(model) : "";
        bool running = proc != null && !proc.HasExited;
        return $"{{\"available\":{(avail ? "true" : "false")},\"running\":{(running ? "true" : "false")},\"model\":\"{Escape(name)}\"}}";
    }

    static string Escape(string s) => s.Replace("\\", "\\\\").Replace("\"", "\\\"");

    static int FreePort() {
        using var l = new TcpListener(IPAddress.Loopback, 0);
        l.Start();
        return ((IPEndPoint)l.LocalEndpoint).Port;
    }

    async Task<int> EnsureStarted(CancellationToken ct) {
        await gate.WaitAsync(ct);
        try {
            if (proc != null && !proc.HasExited && port > 0) return port;
            var (dir, exe, model, mmproj) = Resolve();
            if (exe == null || model == null || mmproj == null)
                throw new InvalidOperationException("未找到本地 7B 视觉模型（请运行 fetch-vlm-7b.ps1 或将 vlm 文件夹放到程序同目录）");
            port = FreePort();
            var psi = new ProcessStartInfo(exe) {
                WorkingDirectory = dir!,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            };
            psi.ArgumentList.Add("--model"); psi.ArgumentList.Add(model);
            psi.ArgumentList.Add("--mmproj"); psi.ArgumentList.Add(mmproj);
            psi.ArgumentList.Add("--host"); psi.ArgumentList.Add("127.0.0.1");
            psi.ArgumentList.Add("--port"); psi.ArgumentList.Add(port.ToString());
            psi.ArgumentList.Add("-ngl"); psi.ArgumentList.Add("99");
            psi.ArgumentList.Add("--ctx-size"); psi.ArgumentList.Add("4096");
            psi.ArgumentList.Add("--parallel"); psi.ArgumentList.Add("1");
            proc = Process.Start(psi) ?? throw new InvalidOperationException("无法启动 llama-server.exe");
            proc.OutputDataReceived += (_, _) => { };
            proc.ErrorDataReceived += (_, _) => { };
            proc.BeginOutputReadLine();
            proc.BeginErrorReadLine();

            var sw = Stopwatch.StartNew();
            while (sw.Elapsed < TimeSpan.FromSeconds(75)) {
                ct.ThrowIfCancellationRequested();
                if (proc.HasExited) throw new InvalidOperationException("llama-server 启动后异常退出（请检查显卡驱动是否支持 Vulkan）");
                try {
                    using var r = await http.GetAsync($"http://127.0.0.1:{port}/health", ct);
                    if (r.IsSuccessStatusCode) return port;
                } catch { }
                await Task.Delay(400, ct);
            }
            throw new TimeoutException("本地 7B 模型加载超时");
        } finally {
            gate.Release();
        }
    }

    public async Task<(int status, byte[] body)> ProxyChatAsync(byte[] reqBody, CancellationToken ct) {
        int p = await EnsureStarted(ct);
        using var content = new ByteArrayContent(reqBody);
        content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("application/json");
        using var resp = await http.PostAsync($"http://127.0.0.1:{p}/v1/chat/completions", content, ct);
        byte[] bytes = await resp.Content.ReadAsByteArrayAsync(ct);
        return ((int)resp.StatusCode, bytes);
    }

    public void Dispose() {
        if (disposed) return;
        disposed = true;
        try { if (proc != null && !proc.HasExited) proc.Kill(true); } catch { }
        try { proc?.Dispose(); } catch { }
        http.Dispose();
        gate.Dispose();
    }
}
