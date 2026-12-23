using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace LightScope;

// 本地灵感收藏夹（Inspiration Vault）服务：
// 1. 持久化目录：%LocalAppData%\LightScope\Vault（vault.json、cookies.json、media/）
// 2. 支持小红书 / B站 / 抖音链接解析（自动识别短链重定向，携带用户配置的浏览器 Cookie）
// 3. 视频链接或本地视频自动通过本机 ffmpeg 提取高光关键帧并聚为同一组
// 4. 所有数据 100% 存于本机，Cookie 仅在本机服务端使用，不明文回传前端
sealed partial class VaultHost : IDisposable {
    readonly string rootDir;
    readonly string mediaDir;
    readonly string stagingDir;
    readonly string inboxDir;
    readonly string vaultPath;
    readonly string cookiePath;
    readonly SemaphoreSlim gate = new(1, 1);
    readonly JsonSerializerOptions jsonOpts = new() { WriteIndented = true };
    static readonly string DesktopUa = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

    public VaultHost(string? customRoot = null, bool enableBridge = true) {
        string? envRoot = Environment.GetEnvironmentVariable("LIGHTSCOPE_VAULT_DIR");
        rootDir = customRoot ?? (!string.IsNullOrWhiteSpace(envRoot) ? envRoot : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LightScope", "Vault"));
        mediaDir = Path.Combine(rootDir, "media");
        stagingDir = Path.Combine(rootDir, "staging");
        inboxDir = Path.Combine(rootDir, "inbox");
        vaultPath = Path.Combine(rootDir, "vault.json");
        cookiePath = Path.Combine(rootDir, "cookies.json");
        Directory.CreateDirectory(mediaDir);
        Directory.CreateDirectory(stagingDir);
        Directory.CreateDirectory(inboxDir);
        StartSyncServices(enableBridge);
    }

    public void Dispose() {
        DisposeSyncServices();
        gate.Dispose();
    }

    JsonObject LoadVaultUnsafe() {
        if (File.Exists(vaultPath)) {
            try {
                var obj = JsonNode.Parse(File.ReadAllText(vaultPath, Encoding.UTF8))?.AsObject();
                if (obj != null) {
                    obj["items"] ??= new JsonArray();
                    obj["groups"] ??= new JsonArray();
                    obj["collections"] ??= new JsonArray();
                    return obj;
                }
            } catch { }
        }
        return new JsonObject {
            ["version"] = 1,
            ["collections"] = new JsonArray { "人像布光参考", "电影调色库", "霓虹彩光灵感" },
            ["groups"] = new JsonArray(),
            ["items"] = new JsonArray()
        };
    }

    void SaveVaultUnsafe(JsonObject data) {
        string tmp = vaultPath + ".tmp";
        File.WriteAllText(tmp, data.ToJsonString(jsonOpts), Encoding.UTF8);
        File.Move(tmp, vaultPath, true);
    }

    Dictionary<string, string> LoadCookiesUnsafe() {
        var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (!File.Exists(cookiePath)) return map;
        try {
            var obj = JsonNode.Parse(File.ReadAllText(cookiePath, Encoding.UTF8))?.AsObject();
            if (obj != null) {
                foreach (var kv in obj) {
                    string v = kv.Value?.GetValue<string>() ?? "";
                    if (!string.IsNullOrWhiteSpace(v)) map[kv.Key] = v;
                }
            }
        } catch { }
        return map;
    }

    void SaveCookiesUnsafe(Dictionary<string, string> map) {
        var obj = new JsonObject();
        foreach (var kv in map) if (!string.IsNullOrWhiteSpace(kv.Value)) obj[kv.Key] = kv.Value;
        string tmp = cookiePath + ".tmp";
        File.WriteAllText(tmp, obj.ToJsonString(jsonOpts), Encoding.UTF8);
        File.Move(tmp, cookiePath, true);
    }

    JsonObject CookieStatusUnsafe() {
        var c = LoadCookiesUnsafe();
        var status = new JsonObject();
        foreach (var plat in new[] { "xhs", "bilibili", "douyin" }) {
            bool has = c.TryGetValue(plat, out var val) && !string.IsNullOrWhiteSpace(val);
            status[plat] = new JsonObject {
                ["configured"] = has,
                ["length"] = has ? val!.Length : 0
            };
        }
        return status;
    }

    public async Task<(int status, byte[] body)> ListAsync(CancellationToken ct) {
        await gate.WaitAsync(ct);
        try {
            var data = LoadVaultUnsafe();
            data["cookies"] = CookieStatusUnsafe();
            data["ffmpeg"] = ResolveFfmpeg() != null;
            data["bridgePort"] = BridgePortActive;
            data["inboxDir"] = inboxDir;
            data["queue"] = BuildQueueSnapshot();
            data["links"] = LoadLinksUnsafe();
            return (200, Encoding.UTF8.GetBytes(data.ToJsonString()));
        } finally { gate.Release(); }
    }

    public string? ResolveMediaFile(string name) {
        if (string.IsNullOrWhiteSpace(name) || name.Contains('/') || name.Contains('\\') || name.Contains("..")) return null;
        string ext = Path.GetExtension(name).ToLowerInvariant();
        if (ext is not (".jpg" or ".jpeg" or ".png" or ".webp")) return null;
        string full = Path.Combine(mediaDir, name);
        return File.Exists(full) ? full : null;
    }

    public string? ResolveStagingFile(string token, string name) {
        if (!Regex.IsMatch(token, "^[a-f0-9]{12}$")) return null;
        if (string.IsNullOrWhiteSpace(name) || name.Contains('/') || name.Contains('\\') || name.Contains("..")) return null;
        string ext = Path.GetExtension(name).ToLowerInvariant();
        if (ext is not (".jpg" or ".jpeg" or ".png" or ".webp")) return null;
        string full = Path.Combine(stagingDir, token, name);
        return File.Exists(full) ? full : null;
    }

    void CleanupOldStaging() {
        try {
            if (!Directory.Exists(stagingDir)) return;
            var cutoff = DateTime.UtcNow.AddHours(-2);
            foreach (var d in Directory.GetDirectories(stagingDir)) {
                if (Directory.GetCreationTimeUtc(d) < cutoff)
                    try { Directory.Delete(d, true); } catch { }
            }
        } catch { }
    }

    public async Task<(int status, byte[] body)> PreviewUrlAsync(byte[] reqBody, CancellationToken ct) {
        var req = JsonNode.Parse(reqBody)?.AsObject();
        if (req == null) return Err(400, "无效的 JSON 请求");
        string rawText = (req["url"]?.GetValue<string>() ?? "").Trim();
        int maxFrames = Math.Clamp(req["maxFrames"]?.GetValue<int>() ?? 8, 2, 12);

        var urlMatch = Regex.Match(rawText, @"https?://[^\s""'<>，。！？、\]】）)]+", RegexOptions.IgnoreCase);
        if (!urlMatch.Success) return Err(400, "未在粘贴内容中识别到有效的 http/https 链接");
        string inputUrl = urlMatch.Value.TrimEnd('.', ',', ';', ')', ']', '】', '）');

        Dictionary<string, string> cookies;
        await gate.WaitAsync(ct);
        try { cookies = LoadCookiesUnsafe(); } finally { gate.Release(); }

        string platform = DetectPlatform(inputUrl);
        string cookie = cookies.TryGetValue(platform, out var ck) ? ck : "";

        ParsedPost post;
        try {
            post = platform switch {
                "bilibili" => await ParseBilibiliAsync(inputUrl, cookie, ct),
                "xhs" => await ParseXiaohongshuAsync(inputUrl, cookie, ct),
                "douyin" => await ParseDouyinAsync(inputUrl, cookie, ct),
                _ => await ParseGenericImageOrPageAsync(inputUrl, cookie, ct)
            };
        } catch (Exception e) {
            return Err(422, e.Message);
        }

        CleanupOldStaging();
        string token = NewId();
        string stagePath = Path.Combine(stagingDir, token);
        Directory.CreateDirectory(stagePath);

        var candidates = new JsonArray();
        int idx = 1;
        // 1. Download candidate images (up to 18 for web pages / posts)
        foreach (var imgUrl in post.ImageUrls.Distinct().Take(18)) {
            try {
                var (bytes, ext) = await DownloadBytesAsync(imgUrl, post.Referer, cookie, ct);
                if (bytes.Length < 1536) continue;
                string fn = $"c_{idx:D2}{ext}";
                await File.WriteAllBytesAsync(Path.Combine(stagePath, fn), bytes, ct);
                candidates.Add(new JsonObject {
                    ["file"] = fn,
                    ["label"] = post.ImageUrls.Count > 1 ? $"图片 {idx}" : "原图",
                    ["kind"] = "image"
                });
                idx++;
            } catch { }
        }

        // 2. Extract video keyframes if video stream / direct video URL is available
        string videoWarning = "";
        if (!string.IsNullOrWhiteSpace(post.VideoUrl)) {
            string? ffmpeg = ResolveFfmpeg();
            if (ffmpeg == null) {
                videoWarning = "本机未检测到 ffmpeg，无法自动提取视频关键帧。";
            } else {
                string tmpVid = Path.Combine(Path.GetTempPath(), "ls_dl_" + NewId() + ".mp4");
                try {
                    bool isHls = post.VideoUrl.Contains(".m3u8", StringComparison.OrdinalIgnoreCase);
                    List<byte[]> frames;
                    if (isHls) {
                        frames = await ExtractVideoKeyframesAsync(post.VideoUrl, maxFrames, ct);
                    } else {
                        await DownloadToFileAsync(post.VideoUrl, post.Referer, cookie, tmpVid, ct);
                        frames = await ExtractVideoKeyframesAsync(tmpVid, maxFrames, ct);
                    }
                    int fIdx = 1;
                    foreach (var fb in frames) {
                        string fn = $"kf_{fIdx:D2}.jpg";
                        await File.WriteAllBytesAsync(Path.Combine(stagePath, fn), fb, ct);
                        candidates.Add(new JsonObject {
                            ["file"] = fn,
                            ["label"] = $"视频关键帧 {fIdx}",
                            ["kind"] = "video_frame"
                        });
                        fIdx++;
                    }
                } catch (Exception ve) {
                    videoWarning = "视频关键帧提取受限：" + ve.Message;
                } finally {
                    try { if (File.Exists(tmpVid)) File.Delete(tmpVid); } catch { }
                }
            }
        }

        if (candidates.Count == 0) {
            try { Directory.Delete(stagePath, true); } catch { }
            string hint = string.IsNullOrEmpty(cookie)
                ? $"未能提取到图片或视频，请先在「登录态」填入 {PlatformLabel(platform)} 浏览器 Cookie 后重试（或直接导入本地图/视频）。"
                : $"未能从该链接提取到图片或视频（可能遇到风控、需更新 {PlatformLabel(platform)} Cookie 或链接已失效）。";
            return Err(422, hint);
        }

        var metaObj = new JsonObject {
            ["token"] = token,
            ["platform"] = post.Platform,
            ["sourceUrl"] = post.SourceUrl,
            ["title"] = post.Title,
            ["author"] = post.Author,
            ["warning"] = videoWarning,
            ["candidates"] = candidates
        };
        await File.WriteAllTextAsync(Path.Combine(stagePath, "meta.json"), metaObj.ToJsonString(jsonOpts), Encoding.UTF8, ct);
        metaObj["ok"] = true;
        return (200, Encoding.UTF8.GetBytes(metaObj.ToJsonString()));
    }

    public async Task<(int status, byte[] body)> PreviewLocalAsync(byte[] reqBody, CancellationToken ct) {
        var req = JsonNode.Parse(reqBody)?.AsObject();
        if (req == null) return Err(400, "无效的 JSON 请求");
        string title = (req["title"]?.GetValue<string>() ?? "本地灵感").Trim();
        string author = (req["author"]?.GetValue<string>() ?? "本地收藏").Trim();
        int maxFrames = Math.Clamp(req["maxFrames"]?.GetValue<int>() ?? 8, 2, 12);
        var files = req["files"]?.AsArray();
        if (files == null || files.Count == 0) return Err(400, "未提供图片或视频文件");

        CleanupOldStaging();
        string token = NewId();
        string stagePath = Path.Combine(stagingDir, token);
        Directory.CreateDirectory(stagePath);

        var candidates = new JsonArray();
        int idx = 1;
        foreach (var node in files) {
            var f = node?.AsObject();
            if (f == null) continue;
            string fname = f["name"]?.GetValue<string>() ?? "media";
            string dataUrl = f["dataUrl"]?.GetValue<string>() ?? "";
            int comma = dataUrl.IndexOf(',');
            if (comma < 0) continue;
            string meta = dataUrl[..comma].ToLowerInvariant();
            byte[] bytes = Convert.FromBase64String(dataUrl[(comma + 1)..]);
            bool isVideo = meta.Contains("video/") || Regex.IsMatch(fname, @"\.(mp4|mov|webm|mkv|m4v)$", RegexOptions.IgnoreCase);
            if (isVideo) {
                string tmpVid = Path.Combine(Path.GetTempPath(), "ls_vid_" + NewId() + Path.GetExtension(fname));
                try {
                    await File.WriteAllBytesAsync(tmpVid, bytes, ct);
                    var frames = await ExtractVideoKeyframesAsync(tmpVid, maxFrames, ct);
                    int fIdx = 1;
                    foreach (var fb in frames) {
                        string fn = $"kf_{idx++:D2}.jpg";
                        await File.WriteAllBytesAsync(Path.Combine(stagePath, fn), fb, ct);
                        candidates.Add(new JsonObject {
                            ["file"] = fn,
                            ["label"] = $"{Path.GetFileNameWithoutExtension(fname)} · 关键帧 {fIdx++}",
                            ["kind"] = "video_frame"
                        });
                    }
                } finally {
                    try { if (File.Exists(tmpVid)) File.Delete(tmpVid); } catch { }
                }
            } else {
                string ext = meta.Contains("png") ? ".png" : meta.Contains("webp") ? ".webp" : ".jpg";
                string fn = $"c_{idx++:D2}{ext}";
                await File.WriteAllBytesAsync(Path.Combine(stagePath, fn), bytes, ct);
                candidates.Add(new JsonObject {
                    ["file"] = fn,
                    ["label"] = Path.GetFileNameWithoutExtension(fname),
                    ["kind"] = "image"
                });
            }
        }
        if (candidates.Count == 0) {
            try { Directory.Delete(stagePath, true); } catch { }
            return Err(400, "未能提取有效图片或视频关键帧");
        }
        var metaObj = new JsonObject {
            ["token"] = token,
            ["platform"] = "local",
            ["sourceUrl"] = "",
            ["title"] = title,
            ["author"] = author,
            ["warning"] = "",
            ["candidates"] = candidates
        };
        await File.WriteAllTextAsync(Path.Combine(stagePath, "meta.json"), metaObj.ToJsonString(jsonOpts), Encoding.UTF8, ct);
        metaObj["ok"] = true;
        return (200, Encoding.UTF8.GetBytes(metaObj.ToJsonString()));
    }

    public async Task<(int status, byte[] body)> CommitPreviewAsync(byte[] reqBody, CancellationToken ct) {
        var req = JsonNode.Parse(reqBody)?.AsObject();
        if (req == null) return Err(400, "无效的 JSON 请求");
        string token = req["token"]?.GetValue<string>() ?? "";
        if (!Regex.IsMatch(token, "^[a-f0-9]{12}$")) return Err(400, "无效的预览令牌");
        string stagePath = Path.Combine(stagingDir, token);
        string metaPath = Path.Combine(stagePath, "meta.json");
        if (!File.Exists(metaPath)) return Err(404, "预览已过期或已被取消");

        if (req["cancel"]?.GetValue<bool>() == true) {
            try { Directory.Delete(stagePath, true); } catch { }
            return (200, Encoding.UTF8.GetBytes("{\"ok\":true,\"cancelled\":true}"));
        }

        var selected = req["selected"]?.AsArray()?.Select(x => x?.GetValue<string>() ?? "").Where(x => !string.IsNullOrEmpty(x)).ToHashSet() ?? new HashSet<string>();
        if (selected.Count == 0) return Err(400, "请至少勾选一张图片或关键帧");

        var meta = JsonNode.Parse(await File.ReadAllTextAsync(metaPath, Encoding.UTF8, ct))!.AsObject();
        string title = (req["title"]?.GetValue<string>() ?? meta["title"]?.GetValue<string>() ?? "灵感素材").Trim();
        string author = (req["author"]?.GetValue<string>() ?? meta["author"]?.GetValue<string>() ?? "未知作者").Trim();
        string platform = meta["platform"]?.GetValue<string>() ?? "web";
        string sourceUrl = meta["sourceUrl"]?.GetValue<string>() ?? "";
        string collection = (req["collection"]?.GetValue<string>() ?? "").Trim();

        string groupId = "g_" + NewId();
        long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var savedItems = new List<JsonObject>();
        int idx = 1;

        foreach (var candNode in meta["candidates"]!.AsArray()) {
            var c = candNode?.AsObject();
            if (c == null) continue;
            string fn = c["file"]?.GetValue<string>() ?? "";
            if (!selected.Contains(fn)) continue;
            string? srcFile = ResolveStagingFile(token, fn);
            if (srcFile == null) continue;
            string ext = Path.GetExtension(fn).ToLowerInvariant();
            string id = "i_" + NewId();
            string destName = id + ext;
            File.Move(srcFile, Path.Combine(mediaDir, destName), true);
            string kind = c["kind"]?.GetValue<string>() ?? "image";
            string itemTitle = selected.Count > 1
                ? (kind == "video_frame" ? $"{title} · 关键帧 {idx++}" : $"{title} ({idx++}/{selected.Count})")
                : title;
            savedItems.Add(MakeItem(id, groupId, destName, itemTitle, author, platform, sourceUrl, kind, collection, now, null));
        }

        try { Directory.Delete(stagePath, true); } catch { }
        if (savedItems.Count == 0) return Err(400, "未找到已勾选的文件");

        await gate.WaitAsync(ct);
        try {
            var vault = LoadVaultUnsafe();
            UpsertGroupUnsafe(vault, groupId, title, author, platform, sourceUrl, collection, now, savedItems.Count);
            var arr = vault["items"]!.AsArray();
            foreach (var it in savedItems) arr.Insert(0, it);
            SaveVaultUnsafe(vault);
            var resp = new JsonObject {
                ["ok"] = true,
                ["groupId"] = groupId,
                ["added"] = savedItems.Count,
                ["title"] = title
            };
            return (200, Encoding.UTF8.GetBytes(resp.ToJsonString()));
        } finally { gate.Release(); }
    }

    public async Task<(int status, byte[] body)> SaveCookiesAsync(byte[] reqBody, CancellationToken ct) {
        var req = JsonNode.Parse(reqBody)?.AsObject();
        if (req == null) return Err(400, "无效的 JSON 请求");
        await gate.WaitAsync(ct);
        try {
            var map = LoadCookiesUnsafe();
            foreach (var plat in new[] { "xhs", "bilibili", "douyin" }) {
                if (req.ContainsKey(plat)) {
                    string raw = (req[plat]?.GetValue<string>() ?? "").Trim();
                    raw = NormalizeCookieHeader(raw);
                    if (string.IsNullOrEmpty(raw)) map.Remove(plat);
                    else map[plat] = raw;
                }
            }
            SaveCookiesUnsafe(map);
            var res = new JsonObject { ["ok"] = true, ["cookies"] = CookieStatusUnsafe() };
            return (200, Encoding.UTF8.GetBytes(res.ToJsonString()));
        } finally { gate.Release(); }
    }

    static string NormalizeCookieHeader(string raw) {
        if (string.IsNullOrWhiteSpace(raw)) return "";
        // Support pasting Netscape cookies.txt lines as well as standard "k=v; k2=v2" header strings.
        if (raw.Contains('\t') && raw.Contains('\n')) {
            var pairs = new List<string>();
            foreach (var line in raw.Split('\n')) {
                string l = line.Trim();
                if (l.Length == 0 || l.StartsWith('#')) continue;
                var cols = l.Split('\t');
                if (cols.Length >= 7 && !string.IsNullOrWhiteSpace(cols[5]))
                    pairs.Add($"{cols[5].Trim()}={cols[6].Trim()}");
            }
            if (pairs.Count > 0) return string.Join("; ", pairs);
        }
        if (raw.StartsWith("Cookie:", StringComparison.OrdinalIgnoreCase))
            raw = raw["Cookie:".Length..].Trim();
        return raw.Replace("\r", "").Replace("\n", "; ").Trim();
    }

    public async Task<(int status, byte[] body)> IngestLocalAsync(byte[] reqBody, CancellationToken ct) {
        var req = JsonNode.Parse(reqBody)?.AsObject();
        if (req == null) return Err(400, "无效的 JSON 请求");
        string title = (req["title"]?.GetValue<string>() ?? "本地灵感").Trim();
        string author = (req["author"]?.GetValue<string>() ?? "本地收藏").Trim();
        string platform = (req["platform"]?.GetValue<string>() ?? "local").Trim();
        string sourceUrl = (req["sourceUrl"]?.GetValue<string>() ?? "").Trim();
        string collection = (req["collection"]?.GetValue<string>() ?? "").Trim();
        string groupId = (req["groupId"]?.GetValue<string>() ?? "").Trim();
        if (string.IsNullOrEmpty(groupId)) groupId = "g_" + NewId();

        var files = req["files"]?.AsArray();
        if (files == null || files.Count == 0) return Err(400, "未提供图片或视频文件");

        var savedItems = new List<JsonObject>();
        long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

        foreach (var node in files) {
            var f = node?.AsObject();
            if (f == null) continue;
            string fname = f["name"]?.GetValue<string>() ?? "image.jpg";
            string dataUrl = f["dataUrl"]?.GetValue<string>() ?? "";
            if (string.IsNullOrWhiteSpace(dataUrl)) continue;
            int comma = dataUrl.IndexOf(',');
            if (comma < 0) continue;
            string meta = dataUrl[..comma].ToLowerInvariant();
            byte[] bytes = Convert.FromBase64String(dataUrl[(comma + 1)..]);

            bool isVideo = meta.Contains("video/") || Regex.IsMatch(fname, @"\.(mp4|mov|webm|mkv|m4v)$", RegexOptions.IgnoreCase);
            if (isVideo) {
                string tmpVid = Path.Combine(Path.GetTempPath(), "ls_vid_" + NewId() + Path.GetExtension(fname));
                try {
                    await File.WriteAllBytesAsync(tmpVid, bytes, ct);
                    var frames = await ExtractVideoKeyframesAsync(tmpVid, 6, ct);
                    int idx = 1;
                    foreach (var frameBytes in frames) {
                        string id = "i_" + NewId();
                        string file = id + ".jpg";
                        await File.WriteAllBytesAsync(Path.Combine(mediaDir, file), frameBytes, ct);
                        savedItems.Add(MakeItem(id, groupId, file, $"{title} · 关键帧 {idx++}", author, platform, sourceUrl, "video_frame", collection, now, f["analysis"]?.DeepClone()));
                    }
                } finally {
                    try { if (File.Exists(tmpVid)) File.Delete(tmpVid); } catch { }
                }
            } else {
                string ext = meta.Contains("png") ? ".png" : meta.Contains("webp") ? ".webp" : ".jpg";
                string id = "i_" + NewId();
                string file = id + ext;
                await File.WriteAllBytesAsync(Path.Combine(mediaDir, file), bytes, ct);
                savedItems.Add(MakeItem(id, groupId, file, title, author, platform, sourceUrl, "image", collection, now, f["analysis"]?.DeepClone()));
            }
        }

        if (savedItems.Count == 0) return Err(400, "未能提取有效图片或视频关键帧");

        await gate.WaitAsync(ct);
        try {
            var vault = LoadVaultUnsafe();
            UpsertGroupUnsafe(vault, groupId, title, author, platform, sourceUrl, collection, now, savedItems.Count);
            var arr = vault["items"]!.AsArray();
            foreach (var it in savedItems) arr.Insert(0, it);
            SaveVaultUnsafe(vault);
            var resp = new JsonObject {
                ["ok"] = true,
                ["groupId"] = groupId,
                ["added"] = savedItems.Count,
                ["items"] = new JsonArray(savedItems.Select(x => x.DeepClone()).ToArray())
            };
            return (200, Encoding.UTF8.GetBytes(resp.ToJsonString()));
        } finally { gate.Release(); }
    }

    public async Task<(int status, byte[] body)> IngestUrlAsync(byte[] reqBody, CancellationToken ct) {
        var req = JsonNode.Parse(reqBody)?.AsObject();
        if (req == null) return Err(400, "无效的 JSON 请求");
        string rawText = (req["url"]?.GetValue<string>() ?? "").Trim();
        string collection = (req["collection"]?.GetValue<string>() ?? "").Trim();
        int maxFrames = Math.Clamp(req["maxFrames"]?.GetValue<int>() ?? 6, 2, 10);

        var urlMatch = Regex.Match(rawText, @"https?://[^\s""'<>，。！？、\]】）)]+", RegexOptions.IgnoreCase);
        if (!urlMatch.Success) return Err(400, "未在粘贴内容中识别到有效的 http/https 链接");
        string inputUrl = urlMatch.Value.TrimEnd('.', ',', ';', ')', ']', '】', '）');

        Dictionary<string, string> cookies;
        await gate.WaitAsync(ct);
        try { cookies = LoadCookiesUnsafe(); } finally { gate.Release(); }

        string platform = DetectPlatform(inputUrl);
        string cookie = cookies.TryGetValue(platform, out var ck) ? ck : "";

        ParsedPost post;
        try {
            post = platform switch {
                "bilibili" => await ParseBilibiliAsync(inputUrl, cookie, ct),
                "xhs" => await ParseXiaohongshuAsync(inputUrl, cookie, ct),
                "douyin" => await ParseDouyinAsync(inputUrl, cookie, ct),
                _ => await ParseGenericImageOrPageAsync(inputUrl, cookie, ct)
            };
        } catch (Exception e) {
            return Err(422, e.Message);
        }

        string groupId = "g_" + NewId();
        long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var savedItems = new List<JsonObject>();

        // 1. Download images if present
        int imgIdx = 1;
        foreach (var imgUrl in post.ImageUrls.Distinct().Take(12)) {
            try {
                var (bytes, ext) = await DownloadBytesAsync(imgUrl, post.Referer, cookie, ct);
                if (bytes.Length < 1024) continue;
                string id = "i_" + NewId();
                string file = id + ext;
                await File.WriteAllBytesAsync(Path.Combine(mediaDir, file), bytes, ct);
                string itemTitle = post.ImageUrls.Count > 1 ? $"{post.Title} ({imgIdx++}/{post.ImageUrls.Count})" : post.Title;
                savedItems.Add(MakeItem(id, groupId, file, itemTitle, post.Author, post.Platform, post.SourceUrl, "image", collection, now, null));
            } catch { }
        }

        // 2. If video stream available, download & extract keyframes via ffmpeg
        string videoWarning = "";
        if (!string.IsNullOrWhiteSpace(post.VideoUrl)) {
            string? ffmpeg = ResolveFfmpeg();
            if (ffmpeg == null) {
                videoWarning = "本机未检测到 ffmpeg，已保留封面图；安装 ffmpeg 后可自动提取视频关键帧。";
            } else {
                string tmpVid = Path.Combine(Path.GetTempPath(), "ls_dl_" + NewId() + ".mp4");
                try {
                    await DownloadToFileAsync(post.VideoUrl, post.Referer, cookie, tmpVid, ct);
                    var frames = await ExtractVideoKeyframesAsync(tmpVid, maxFrames, ct);
                    int fIdx = 1;
                    foreach (var fb in frames) {
                        string id = "i_" + NewId();
                        string file = id + ".jpg";
                        await File.WriteAllBytesAsync(Path.Combine(mediaDir, file), fb, ct);
                        savedItems.Add(MakeItem(id, groupId, file, $"{post.Title} · 关键帧 {fIdx++}", post.Author, post.Platform, post.SourceUrl, "video_frame", collection, now, null));
                    }
                } catch (Exception ve) {
                    videoWarning = "视频关键帧提取部分受限：" + ve.Message;
                } finally {
                    try { if (File.Exists(tmpVid)) File.Delete(tmpVid); } catch { }
                }
            }
        }

        if (savedItems.Count == 0) {
            string hint = string.IsNullOrEmpty(cookie)
                ? $"未能提取到媒体文件，请先在「平台登录态」填入 {PlatformLabel(platform)} 浏览器 Cookie 后重试（或直接拖入本地图片/视频）。"
                : $"未能从该链接提取到图片或视频（可能遇到平台风控、需更新 {PlatformLabel(platform)} Cookie 或链接已失效）。";
            return Err(422, hint);
        }

        await gate.WaitAsync(ct);
        try {
            var vault = LoadVaultUnsafe();
            UpsertGroupUnsafe(vault, groupId, post.Title, post.Author, post.Platform, post.SourceUrl, collection, now, savedItems.Count);
            var arr = vault["items"]!.AsArray();
            foreach (var it in savedItems) arr.Insert(0, it);
            SaveVaultUnsafe(vault);
            var resp = new JsonObject {
                ["ok"] = true,
                ["groupId"] = groupId,
                ["platform"] = post.Platform,
                ["author"] = post.Author,
                ["title"] = post.Title,
                ["added"] = savedItems.Count,
                ["warning"] = videoWarning,
                ["items"] = new JsonArray(savedItems.Select(x => x.DeepClone()).ToArray())
            };
            return (200, Encoding.UTF8.GetBytes(resp.ToJsonString()));
        } finally { gate.Release(); }
    }

    public async Task<(int status, byte[] body)> UpdateAnalysisAsync(byte[] reqBody, CancellationToken ct) {
        var req = JsonNode.Parse(reqBody)?.AsObject();
        if (req == null) return Err(400, "无效的 JSON 请求");
        string id = req["id"]?.GetValue<string>() ?? "";
        var analysis = req["analysis"];
        if (string.IsNullOrEmpty(id) || analysis == null) return Err(400, "缺少 id 或 analysis");

        await gate.WaitAsync(ct);
        try {
            var vault = LoadVaultUnsafe();
            foreach (var node in vault["items"]!.AsArray()) {
                var o = node?.AsObject();
                if (o != null && o["id"]?.GetValue<string>() == id) {
                    o["analysis"] = analysis.DeepClone();
                    SaveVaultUnsafe(vault);
                    return (200, Encoding.UTF8.GetBytes("{\"ok\":true}"));
                }
            }
            return Err(404, "未找到对应收藏项");
        } finally { gate.Release(); }
    }

    public async Task<(int status, byte[] body)> UpdateMetaAsync(byte[] reqBody, CancellationToken ct) {
        var req = JsonNode.Parse(reqBody)?.AsObject();
        if (req == null) return Err(400, "无效的 JSON 请求");
        string id = req["id"]?.GetValue<string>() ?? "";
        string groupId = req["groupId"]?.GetValue<string>() ?? "";

        await gate.WaitAsync(ct);
        try {
            var vault = LoadVaultUnsafe();
            bool changed = false;
            foreach (var node in vault["items"]!.AsArray()) {
                var o = node?.AsObject();
                if (o == null) continue;
                bool match = (!string.IsNullOrEmpty(id) && o["id"]?.GetValue<string>() == id)
                    || (!string.IsNullOrEmpty(groupId) && o["groupId"]?.GetValue<string>() == groupId);
                if (!match) continue;
                if (req.ContainsKey("author")) o["author"] = req["author"]?.GetValue<string>() ?? "";
                if (req.ContainsKey("collection")) o["collection"] = req["collection"]?.GetValue<string>() ?? "";
                if (req.ContainsKey("title") && !string.IsNullOrEmpty(id)) o["title"] = req["title"]?.GetValue<string>() ?? "";
                if (req.ContainsKey("starred")) o["starred"] = req["starred"]?.GetValue<bool>() ?? false;
                if (req.ContainsKey("note")) o["note"] = req["note"]?.GetValue<string>() ?? "";
                changed = true;
            }
            if (!string.IsNullOrEmpty(groupId)) {
                foreach (var node in vault["groups"]!.AsArray()) {
                    var g = node?.AsObject();
                    if (g != null && g["id"]?.GetValue<string>() == groupId) {
                        if (req.ContainsKey("author")) g["author"] = req["author"]?.GetValue<string>() ?? "";
                        if (req.ContainsKey("collection")) g["collection"] = req["collection"]?.GetValue<string>() ?? "";
                        if (req.ContainsKey("title")) g["title"] = req["title"]?.GetValue<string>() ?? "";
                    }
                }
            }
            if (req["newCollection"]?.GetValue<string>() is string nc && !string.IsNullOrWhiteSpace(nc)) {
                var cols = vault["collections"]!.AsArray();
                if (!cols.Any(x => x?.GetValue<string>() == nc.Trim())) {
                    cols.Add(nc.Trim());
                    changed = true;
                }
            }
            if (req["deleteCollection"]?.GetValue<string>() is string dc && !string.IsNullOrWhiteSpace(dc)) {
                string targetCol = dc.Trim();
                var cols = vault["collections"]!.AsArray();
                for (int i = cols.Count - 1; i >= 0; i--) {
                    if (string.Equals(cols[i]?.GetValue<string>(), targetCol, StringComparison.OrdinalIgnoreCase)) {
                        cols.RemoveAt(i);
                        changed = true;
                    }
                }
                foreach (var node in vault["items"]!.AsArray()) {
                    var o = node?.AsObject();
                    if (o != null && string.Equals(o["collection"]?.GetValue<string>(), targetCol, StringComparison.OrdinalIgnoreCase)) {
                        o["collection"] = "";
                        changed = true;
                    }
                }
                foreach (var node in vault["groups"]!.AsArray()) {
                    var g = node?.AsObject();
                    if (g != null && string.Equals(g["collection"]?.GetValue<string>(), targetCol, StringComparison.OrdinalIgnoreCase)) {
                        g["collection"] = "";
                        changed = true;
                    }
                }
            }
            if (req["clearEmptyCollections"]?.GetValue<bool>() == true) {
                var used = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach (var node in vault["items"]!.AsArray()) {
                    string c = (node?["collection"]?.GetValue<string>() ?? "").Trim();
                    if (!string.IsNullOrEmpty(c)) used.Add(c);
                }
                var cols = vault["collections"]!.AsArray();
                for (int i = cols.Count - 1; i >= 0; i--) {
                    string c = (cols[i]?.GetValue<string>() ?? "").Trim();
                    if (!used.Contains(c)) { cols.RemoveAt(i); changed = true; }
                }
            }
            if (changed) SaveVaultUnsafe(vault);
            return (200, Encoding.UTF8.GetBytes("{\"ok\":true}"));
        } finally { gate.Release(); }
    }

    public async Task<(int status, byte[] body)> DeleteAsync(byte[] reqBody, CancellationToken ct) {
        var req = JsonNode.Parse(reqBody)?.AsObject();
        if (req == null) return Err(400, "无效的 JSON 请求");
        string id = req["id"]?.GetValue<string>() ?? "";
        string groupId = req["groupId"]?.GetValue<string>() ?? "";
        bool clearAll = req["clearAll"]?.GetValue<bool>() == true;
        var idSet = req["ids"]?.AsArray()?.Select(x => x?.GetValue<string>() ?? "").Where(x => !string.IsNullOrEmpty(x)).ToHashSet() ?? new HashSet<string>();

        await gate.WaitAsync(ct);
        try {
            var vault = LoadVaultUnsafe();
            var items = vault["items"]!.AsArray();
            var removedFiles = new List<string>();
            for (int i = items.Count - 1; i >= 0; i--) {
                var o = items[i]?.AsObject();
                if (o == null) continue;
                string itemId = o["id"]?.GetValue<string>() ?? "";
                bool match = clearAll
                    || (!string.IsNullOrEmpty(id) && itemId == id)
                    || (!string.IsNullOrEmpty(groupId) && o["groupId"]?.GetValue<string>() == groupId)
                    || (idSet.Count > 0 && idSet.Contains(itemId));
                if (!match) continue;
                if (o["file"]?.GetValue<string>() is string fn) removedFiles.Add(fn);
                items.RemoveAt(i);
            }
            var remainingGroups = new HashSet<string>(items.Select(x => x?["groupId"]?.GetValue<string>() ?? ""));
            var groups = vault["groups"]!.AsArray();
            for (int i = groups.Count - 1; i >= 0; i--) {
                string gid = groups[i]?["id"]?.GetValue<string>() ?? "";
                if (!remainingGroups.Contains(gid)) groups.RemoveAt(i);
            }
            SaveVaultUnsafe(vault);
            foreach (var fn in removedFiles) {
                string? full = ResolveMediaFile(fn);
                if (full != null) try { File.Delete(full); } catch { }
            }
            return (200, Encoding.UTF8.GetBytes($"{{\"ok\":true,\"removed\":{removedFiles.Count}}}"));
        } finally { gate.Release(); }
    }

    // ==================== Platform Parsers ====================
    sealed record ParsedPost(string Platform, string SourceUrl, string Referer, string Title, string Author, List<string> ImageUrls, string? VideoUrl);

    static string DetectPlatform(string url) {
        string u = url.ToLowerInvariant();
        if (u.Contains("bilibili.com") || u.Contains("b23.tv")) return "bilibili";
        if (u.Contains("xiaohongshu.com") || u.Contains("xhslink.com")) return "xhs";
        if (u.Contains("douyin.com") || u.Contains("iesdouyin.com")) return "douyin";
        return "web";
    }

    static string PlatformLabel(string p) => p switch {
        "bilibili" => "B站",
        "xhs" => "小红书",
        "douyin" => "抖音",
        _ => "网页"
    };

    HttpClient CreateClient(bool autoRedirect = true) {
        var handler = new HttpClientHandler {
            AutomaticDecompression = DecompressionMethods.All,
            AllowAutoRedirect = autoRedirect,
            UseCookies = false
        };
        var client = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(35) };
        client.DefaultRequestHeaders.TryAddWithoutValidation("User-Agent", DesktopUa);
        return client;
    }

    async Task<string> ResolveFinalUrlAsync(string url, string cookie, CancellationToken ct) {
        using var http = CreateClient(true);
        using var req = new HttpRequestMessage(HttpMethod.Get, url);
        if (!string.IsNullOrEmpty(cookie)) req.Headers.TryAddWithoutValidation("Cookie", cookie);
        using var resp = await http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
        return resp.RequestMessage?.RequestUri?.AbsoluteUri ?? url;
    }

    async Task<string> FetchTextAsync(string url, string referer, string cookie, CancellationToken ct) {
        using var http = CreateClient(true);
        using var req = new HttpRequestMessage(HttpMethod.Get, url);
        if (!string.IsNullOrEmpty(referer)) req.Headers.TryAddWithoutValidation("Referer", referer);
        if (!string.IsNullOrEmpty(cookie)) req.Headers.TryAddWithoutValidation("Cookie", cookie);
        req.Headers.TryAddWithoutValidation("Accept", "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8");
        req.Headers.TryAddWithoutValidation("Accept-Language", "zh-CN,zh;q=0.9");
        using var resp = await http.SendAsync(req, ct);
        return await resp.Content.ReadAsStringAsync(ct);
    }

    async Task<ParsedPost> ParseBilibiliAsync(string url, string cookie, CancellationToken ct) {
        string finalUrl = url.Contains("b23.tv", StringComparison.OrdinalIgnoreCase)
            ? await ResolveFinalUrlAsync(url, cookie, ct) : url;
        var bvMatch = Regex.Match(finalUrl, @"BV[0-9A-Za-z]{10}");
        var avMatch = Regex.Match(finalUrl, @"/av(\d+)", RegexOptions.IgnoreCase);
        if (bvMatch.Success || avMatch.Success) {
            string query = bvMatch.Success ? $"bvid={bvMatch.Value}" : $"aid={avMatch.Groups[1].Value}";
            string viewJson = await FetchTextAsync($"https://api.bilibili.com/x/web-interface/view?{query}", "https://www.bilibili.com/", cookie, ct);
            var root = JsonNode.Parse(viewJson)?.AsObject();
            var data = root?["data"]?.AsObject();
            if (data == null) throw new InvalidOperationException("B站视频信息读取失败（可能需要配置 B站 Cookie）");
            string title = data["title"]?.GetValue<string>() ?? "B站视频";
            string author = data["owner"]?["name"]?.GetValue<string>() ?? "B站UP主";
            string pic = data["pic"]?.GetValue<string>() ?? "";
            long cid = data["cid"]?.GetValue<long>() ?? 0;
            string bvid = data["bvid"]?.GetValue<string>() ?? bvMatch.Value;
            var imgs = new List<string>();
            if (!string.IsNullOrWhiteSpace(pic)) imgs.Add(pic.StartsWith("//") ? "https:" + pic : pic);
            string? videoUrl = null;
            if (cid > 0 && !string.IsNullOrEmpty(bvid)) {
                try {
                    string playJson = await FetchTextAsync($"https://api.bilibili.com/x/player/playurl?bvid={bvid}&cid={cid}&qn=64&fnval=1&platform=html5&high_quality=1",
                        $"https://www.bilibili.com/video/{bvid}", cookie, ct);
                    var pData = JsonNode.Parse(playJson)?["data"]?.AsObject();
                    videoUrl = pData?["durl"]?[0]?["url"]?.GetValue<string>();
                } catch { }
            }
            return new ParsedPost("bilibili", finalUrl, "https://www.bilibili.com/", title, author, imgs, videoUrl);
        }
        // Fallback: Bilibili opus / dynamic post HTML
        string html = await FetchTextAsync(finalUrl, "https://www.bilibili.com/", cookie, ct);
        return ExtractFromHtml("bilibili", finalUrl, "https://www.bilibili.com/", html);
    }

    async Task<ParsedPost> ParseXiaohongshuAsync(string url, string cookie, CancellationToken ct) {
        string finalUrl = url.Contains("xhslink.com", StringComparison.OrdinalIgnoreCase)
            ? await ResolveFinalUrlAsync(url, cookie, ct) : url;

        var candidatesToTry = new List<string> { finalUrl };
        var idMatch = Regex.Match(finalUrl, @"xiaohongshu\.com/(?:explore|discovery/item)/([a-f0-9]{24})", RegexOptions.IgnoreCase);
        if (idMatch.Success && !finalUrl.Contains("xsec_token=", StringComparison.OrdinalIgnoreCase)) {
            string nid = idMatch.Groups[1].Value;
            string discUrl = $"https://www.xiaohongshu.com/discovery/item/{nid}";
            if (!candidatesToTry.Contains(discUrl, StringComparer.OrdinalIgnoreCase)) candidatesToTry.Add(discUrl);
        }

        string title = "小红书笔记", author = "小红书作者";
        var imgs = new List<string>();
        string? videoUrl = null;
        string lastError = "该小红书链接不含有效图片或视频（可能为纯文本、缺少 xsec_token 或页面已失效）";

        foreach (var tryUrl in candidatesToTry) {
            string html = await FetchTextAsync(tryUrl, "https://www.xiaohongshu.com/", cookie, ct);
            if (html.Contains("captcha", StringComparison.OrdinalIgnoreCase) && !html.Contains("__INITIAL_STATE__")) {
                lastError = "小红书返回了安全校验页面，请先在「平台登录态」粘贴已登录的浏览器 Cookie 后重试。";
                continue;
            }
            if (html.Contains("你访问的页面不见了", StringComparison.Ordinal)
                || html.Contains("当前笔记暂时无法浏览", StringComparison.Ordinal)
                || html.Contains("该笔记已删除", StringComparison.Ordinal)) {
                lastError = "小红书返回「你访问的页面不见了」（缺少有效 xsec_token、非笔记 ID 或笔记已失效）。";
                continue;
            }

            var m = Regex.Match(html, @"window\.__INITIAL_STATE__\s*=\s*(\{.*?\})\s*</script>", RegexOptions.Singleline);
            if (m.Success) {
                string rawState = m.Groups[1].Value;
                // 小红书 __INITIAL_STATE__ 包含非标准 JSON 的 JS 构造器（new Map([])、new Set([])、undefined 等）
                string json = Regex.Replace(rawState, @"\bnew\s+Map\s*\(\s*\[\s*\]\s*\)", "{}");
                json = Regex.Replace(json, @"\bnew\s+Set\s*\(\s*\[\s*\]\s*\)", "[]");
                json = Regex.Replace(json, @":\s*undefined\b", ":null");
                json = Regex.Replace(json, @",\s*undefined\b", ",null");
                json = Regex.Replace(json, @"\[\s*undefined\b", "[null");
                json = Regex.Replace(json, @":\s*(?:NaN|Infinity|-Infinity)\b", ":null");
                try {
                    var state = JsonNode.Parse(json)?.AsObject();
                    var map = state?["note"]?["noteDetailMap"]?.AsObject();
                    JsonObject? note = null;
                    if (map != null) {
                        string wantId = idMatch.Success ? idMatch.Groups[1].Value : "";
                        // 跳过空占位（如 "undefined": { "note": {} }），优先命中带 imageList/video 的真实笔记
                        foreach (var kv in map) {
                            var cand = kv.Value?["note"]?.AsObject();
                            if (cand == null || cand.Count == 0) continue;
                            bool hasMedia = (cand["imageList"]?.AsArray()?.Count ?? 0) > 0 || cand["video"] != null;
                            if (!string.IsNullOrEmpty(wantId) && string.Equals(kv.Key, wantId, StringComparison.OrdinalIgnoreCase) && hasMedia) {
                                note = cand; break;
                            }
                            if (hasMedia && note == null) note = cand;
                        }
                    }
                    if (note != null) {
                        string t = note["title"]?.GetValue<string>() ?? "";
                        string desc = note["desc"]?.GetValue<string>() ?? "";
                        title = !string.IsNullOrWhiteSpace(t) ? t : (!string.IsNullOrWhiteSpace(desc) ? desc[..Math.Min(36, desc.Length)] : title);
                        author = note["user"]?["nickname"]?.GetValue<string>() ?? author;
                        var imgList = note["imageList"]?.AsArray();
                        if (imgList != null) {
                            foreach (var item in imgList) {
                                string? u = item?["urlDefault"]?.GetValue<string>();
                                if (string.IsNullOrWhiteSpace(u) && item?["infoList"] is JsonArray infoList) {
                                    foreach (var info in infoList) {
                                        if (string.Equals(info?["imageScene"]?.GetValue<string>(), "WB_DFT", StringComparison.OrdinalIgnoreCase)) {
                                            u = info?["url"]?.GetValue<string>(); break;
                                        }
                                    }
                                    u ??= infoList.FirstOrDefault()?["url"]?.GetValue<string>();
                                }
                                u ??= item?["url"]?.GetValue<string>() ?? item?["urlPre"]?.GetValue<string>();
                                if (!string.IsNullOrWhiteSpace(u)) {
                                    u = u.Replace("\\u002F", "/");
                                    imgs.Add(u.StartsWith("http") ? u : "https:" + u);
                                }
                            }
                        }
                        var stream = note["video"]?["media"]?["stream"]?.AsObject();
                        if (stream != null) {
                            foreach (var codec in new[] { "h264", "h265" }) {
                                string? vu = stream[codec]?[0]?["masterUrl"]?.GetValue<string>();
                                if (!string.IsNullOrWhiteSpace(vu)) { videoUrl = vu; break; }
                            }
                        }
                    }
                } catch {
                    // 双保险：若小红书未来新增其他非 JSON 构造器，直接从原始 state 中正则提取全部高清 urlDefault
                    foreach (Match um in Regex.Matches(rawState, @"""urlDefault""\s*:\s*""(https?:\\?/\\?/[^""]+xhscdn\.com[^""]+)""", RegexOptions.IgnoreCase)) {
                        string u = um.Groups[1].Value.Replace("\\u002F", "/").Replace("\\/", "/");
                        if (!IsJunkMediaUrl(u)) imgs.Add(u);
                    }
                }
            }

            // 补充解析小红书 SSR HTML 中的多条 og:image（仅收 xhscdn 内容图，排除站点 Logo）
            if (imgs.Count <= 1) {
                foreach (Match om in Regex.Matches(html, @"<meta[^>]+(?:name|property)=[""']og:image[""'][^>]+content=[""']([^""']+)[""']", RegexOptions.IgnoreCase)) {
                    string u = WebUtility.HtmlDecode(om.Groups[1].Value).Trim();
                    if (u.StartsWith("//")) u = "https:" + u;
                    if (u.Contains("xhscdn.com", StringComparison.OrdinalIgnoreCase) && !IsJunkMediaUrl(u))
                        imgs.Add(u);
                }
            }

            imgs = imgs.Where(u => !IsJunkMediaUrl(u)).Distinct().ToList();
            if (imgs.Count > 0 || videoUrl != null) {
                finalUrl = tryUrl;
                break;
            }
        }

        if (imgs.Count == 0 && videoUrl == null) {
            throw new InvalidOperationException(lastError);
        }
        return new ParsedPost("xhs", finalUrl, "https://www.xiaohongshu.com/", title, author, imgs, videoUrl);
    }

    static bool IsJunkMediaUrl(string url) {
        if (string.IsNullOrWhiteSpace(url)) return true;
        return Regex.IsMatch(url, @"(?:picasso-static|fe-platform|/logo|favicon|avatar|404|not[_-]?found|placeholder|blank\.gif|\.svg(\?|$))", RegexOptions.IgnoreCase);
    }

    static bool IsInvalidPageTitle(string? title) {
        if (string.IsNullOrWhiteSpace(title)) return false;
        return title.Contains("你访问的页面不见了", StringComparison.Ordinal)
            || title.Contains("当前笔记暂时无法浏览", StringComparison.Ordinal)
            || title.Contains("该笔记已删除", StringComparison.Ordinal)
            || title.Contains("页面不存在", StringComparison.Ordinal);
    }

    async Task<ParsedPost> ParseDouyinAsync(string url, string cookie, CancellationToken ct) {
        string finalUrl = url.Contains("v.douyin.com", StringComparison.OrdinalIgnoreCase)
            ? await ResolveFinalUrlAsync(url, cookie, ct) : url;
        string html = await FetchTextAsync(finalUrl, "https://www.douyin.com/", cookie, ct);
        string title = "抖音作品", author = "抖音作者";
        var imgs = new List<string>();
        string? videoUrl = null;

        // Parse RENDER_DATA or _ROUTER_DATA JSON embedded in Douyin page
        var m = Regex.Match(html, @"<script id=""RENDER_DATA""[^>]*>(.*?)</script>", RegexOptions.Singleline);
        if (m.Success) {
            try {
                string decoded = Uri.UnescapeDataString(m.Groups[1].Value);
                ExtractDouyinMediaFromJson(decoded, ref title, ref author, imgs, ref videoUrl);
            } catch { }
        }
        if (imgs.Count == 0 && videoUrl == null) {
            var m2 = Regex.Match(html, @"window\._ROUTER_DATA\s*=\s*(\{.*?\})\s*</script>", RegexOptions.Singleline);
            if (m2.Success) ExtractDouyinMediaFromJson(m2.Groups[1].Value, ref title, ref author, imgs, ref videoUrl);
        }
        if (imgs.Count == 0 && videoUrl == null) {
            var fb = ExtractFromHtml("douyin", finalUrl, "https://www.douyin.com/", html);
            if (fb.ImageUrls.Count > 0) return fb;
            throw new InvalidOperationException("未解析到抖音图片或视频，请在「平台登录态」填入抖音浏览器 Cookie 后重试（或拖入本地视频自动抽关键帧）。");
        }
        return new ParsedPost("douyin", finalUrl, "https://www.douyin.com/", title, author, imgs, videoUrl);
    }

    static void ExtractDouyinMediaFromJson(string json, ref string title, ref string author, List<string> imgs, ref string? videoUrl) {
        var tMatch = Regex.Match(json, @"""desc""\s*:\s*""([^""]{2,80})""");
        if (tMatch.Success) title = Regex.Unescape(tMatch.Groups[1].Value);
        var aMatch = Regex.Match(json, @"""nickname""\s*:\s*""([^""]{1,40})""");
        if (aMatch.Success) author = Regex.Unescape(aMatch.Groups[1].Value);
        foreach (Match im in Regex.Matches(json, @"https?:\\?/\\?/[^""\\]+?(?:douyinpic|byteimg|ibytedtos)[^""\\]+\.(?:jpeg|jpg|png|webp)[^""\\]*", RegexOptions.IgnoreCase)) {
            string u = im.Value.Replace("\\u002F", "/").Replace("\\/", "/");
            if (!u.Contains("avatar") && !u.Contains("100x100")) imgs.Add(u);
            if (imgs.Count >= 9) break;
        }
        var vm = Regex.Match(json, @"""play_addr""\s*:\s*\{[^}]*""url_list""\s*:\s*\[\s*""([^""]+)""");
        if (vm.Success) videoUrl = vm.Groups[1].Value.Replace("\\u002F", "/").Replace("\\/", "/").Replace("playwm", "play");
    }

    async Task<ParsedPost> ParseGenericImageOrPageAsync(string url, string cookie, CancellationToken ct) {
        if (url.Contains("xhscdn.com", StringComparison.OrdinalIgnoreCase)) {
            return new ParsedPost("xhs", url, "https://www.xiaohongshu.com/", "小红书图片", "小红书", new List<string> { url }, null);
        }
        string cleanName = "网页视频";
        try { cleanName = Path.GetFileNameWithoutExtension(new Uri(url).AbsolutePath); } catch { }
        if (string.IsNullOrWhiteSpace(cleanName)) cleanName = "网络素材";

        // 1. Direct image URL
        if (Regex.IsMatch(url, @"\.(jpg|jpeg|png|webp)(\?|$)", RegexOptions.IgnoreCase)) {
            return new ParsedPost("web", url, url, cleanName, "网络直链", new List<string> { url }, null);
        }
        // 2. Direct video URL (.mp4 / .mov / .webm / .m4v / .m3u8)
        if (Regex.IsMatch(url, @"\.(mp4|mov|webm|mkv|m4v|m3u8)(\?|$)", RegexOptions.IgnoreCase)) {
            return new ParsedPost("web", url, url, cleanName, "视频直链", new List<string>(), url);
        }
        // 3. Probe Content-Type via HEAD/GET headers in case URL has no extension (e.g. CDN video/image link)
        using (var http = CreateClient(true)) {
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            if (!string.IsNullOrEmpty(cookie)) req.Headers.TryAddWithoutValidation("Cookie", cookie);
            using var resp = await http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
            string mediaType = resp.Content.Headers.ContentType?.MediaType?.ToLowerInvariant() ?? "";
            string finalUrl = resp.RequestMessage?.RequestUri?.AbsoluteUri ?? url;
            if (mediaType.StartsWith("video/") || mediaType.Contains("mpegurl")) {
                return new ParsedPost("web", finalUrl, finalUrl, cleanName, "视频直链", new List<string>(), finalUrl);
            }
            if (mediaType.StartsWith("image/")) {
                return new ParsedPost("web", finalUrl, finalUrl, cleanName, "网络直链", new List<string> { finalUrl }, null);
            }
            string html = await resp.Content.ReadAsStringAsync(ct);
            return ExtractFromHtml("web", finalUrl, finalUrl, html);
        }
    }

    static ParsedPost ExtractFromHtml(string platform, string url, string referer, string html) {
        string title = Regex.Match(html, @"<meta[^>]+property=""og:title""[^>]+content=""([^""]+)""", RegexOptions.IgnoreCase).Groups[1].Value;
        if (string.IsNullOrWhiteSpace(title))
            title = Regex.Match(html, @"<title[^>]*>([^<]+)</title>", RegexOptions.IgnoreCase).Groups[1].Value.Trim();
        if (string.IsNullOrWhiteSpace(title)) title = PlatformLabel(platform) + "灵感";
        string author = Regex.Match(html, @"<meta[^>]+name=""author""[^>]+content=""([^""]+)""", RegexOptions.IgnoreCase).Groups[1].Value;
        if (string.IsNullOrWhiteSpace(author)) {
            try { author = new Uri(url).Host.Replace("www.", ""); } catch { author = PlatformLabel(platform) + "作者"; }
        }
        var imgs = new List<string>();
        Uri? baseUri = null;
        try { baseUri = new Uri(url); } catch { }
        void AddImg(string raw) {
            string u = WebUtility.HtmlDecode(raw).Trim();
            if (string.IsNullOrWhiteSpace(u) || u.StartsWith("data:", StringComparison.OrdinalIgnoreCase)) return;
            if (u.StartsWith("//")) u = "https:" + u;
            else if (!u.StartsWith("http", StringComparison.OrdinalIgnoreCase) && baseUri != null) {
                try { u = new Uri(baseUri, u).AbsoluteUri; } catch { return; }
            }
            string low = u.ToLowerInvariant();
            if (low.EndsWith(".svg") || low.EndsWith(".ico") || low.Contains("favicon") || low.Contains("logo") || low.Contains("avatar") || low.Contains("emoji")) return;
            if (!imgs.Contains(u)) imgs.Add(u);
        }

        foreach (Match m in Regex.Matches(html, @"<meta[^>]+property=""og:image""[^>]+content=""([^""]+)""", RegexOptions.IgnoreCase))
            AddImg(m.Groups[1].Value);
        foreach (Match m in Regex.Matches(html, @"<img[^>]+(?:data-src|data-original|src)=""([^""]+)""", RegexOptions.IgnoreCase)) {
            AddImg(m.Groups[1].Value);
            if (imgs.Count >= 18) break;
        }

        string? videoUrl = null;
        var vm = Regex.Match(html, @"<meta[^>]+property=""og:video(?::url|:secure_url)?""[^>]+content=""([^""]+)""", RegexOptions.IgnoreCase);
        if (vm.Success) videoUrl = WebUtility.HtmlDecode(vm.Groups[1].Value);
        if (string.IsNullOrWhiteSpace(videoUrl)) {
            var vtag = Regex.Match(html, @"<(?:video|source)[^>]+src=""([^""]+\.(?:mp4|webm|mov|m3u8)[^""]*)""", RegexOptions.IgnoreCase);
            if (vtag.Success) {
                string raw = WebUtility.HtmlDecode(vtag.Groups[1].Value);
                if (raw.StartsWith("//")) videoUrl = "https:" + raw;
                else if (raw.StartsWith("http", StringComparison.OrdinalIgnoreCase)) videoUrl = raw;
                else if (baseUri != null) try { videoUrl = new Uri(baseUri, raw).AbsoluteUri; } catch { }
            }
        }
        return new ParsedPost(platform, url, referer, WebUtility.HtmlDecode(title), WebUtility.HtmlDecode(author), imgs, videoUrl);
    }

    async Task<(byte[] bytes, string ext)> DownloadBytesAsync(string url, string referer, string cookie, CancellationToken ct) {
        using var http = CreateClient(true);
        using var req = new HttpRequestMessage(HttpMethod.Get, url);
        if (!string.IsNullOrEmpty(referer)) req.Headers.TryAddWithoutValidation("Referer", referer);
        if (!string.IsNullOrEmpty(cookie)) req.Headers.TryAddWithoutValidation("Cookie", cookie);
        using var resp = await http.SendAsync(req, ct);
        resp.EnsureSuccessStatusCode();
        string ctType = resp.Content.Headers.ContentType?.MediaType ?? "";
        string ext = ctType.Contains("png") ? ".png" : ctType.Contains("webp") ? ".webp" : ".jpg";
        return (await resp.Content.ReadAsByteArrayAsync(ct), ext);
    }

    async Task DownloadToFileAsync(string url, string referer, string cookie, string dest, CancellationToken ct) {
        using var http = CreateClient(true);
        using var req = new HttpRequestMessage(HttpMethod.Get, url);
        if (!string.IsNullOrEmpty(referer)) req.Headers.TryAddWithoutValidation("Referer", referer);
        if (!string.IsNullOrEmpty(cookie)) req.Headers.TryAddWithoutValidation("Cookie", cookie);
        using var resp = await http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
        resp.EnsureSuccessStatusCode();
        await using var fs = File.Create(dest);
        await resp.Content.CopyToAsync(fs, ct);
    }

    // ==================== Video Keyframe Extraction ====================
    static string? ResolveFfmpeg() {
        var candidates = new List<string> {
            Path.Combine(AppContext.BaseDirectory, "ffmpeg.exe"),
            Path.Combine(AppContext.BaseDirectory, "vlm", "ffmpeg.exe"),
        };
        string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (var dir in pathEnv.Split(';', StringSplitOptions.RemoveEmptyEntries))
            candidates.Add(Path.Combine(dir.Trim(), "ffmpeg.exe"));
        // Also check common Python imageio_ffmpeg binary on Windows
        string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        string pyRoot = Path.Combine(appData, "Python");
        if (Directory.Exists(pyRoot)) {
            foreach (var bin in Directory.GetFiles(pyRoot, "ffmpeg*.exe", SearchOption.AllDirectories))
                candidates.Add(bin);
        }
        return candidates.FirstOrDefault(File.Exists);
    }

    async Task<List<byte[]>> ExtractVideoKeyframesAsync(string videoPath, int maxFrames, CancellationToken ct) {
        string? ffmpeg = ResolveFfmpeg();
        if (ffmpeg == null) throw new InvalidOperationException("未找到本机 ffmpeg.exe，无法提取视频关键帧");
        string outDir = Path.Combine(Path.GetTempPath(), "ls_kf_" + NewId());
        Directory.CreateDirectory(outDir);
        try {
            // Pass 1: scene-change keyframe detection (skips static/black intros, captures distinct lighting cuts)
            string pattern = Path.Combine(outDir, "kf_%03d.jpg");
            await RunFfmpegAsync(ffmpeg, new[] {
                "-hide_banner", "-loglevel", "error", "-y", "-i", videoPath,
                "-vf", "select=gt(scene\\,0.25),scale=min(1440\\,iw):-2",
                "-fps_mode", "vfr", "-frames:v", maxFrames.ToString(), "-q:v", "2", pattern
            }, ct);
            var files = Directory.GetFiles(outDir, "kf_*.jpg").OrderBy(x => x).ToList();
            // Pass 2: fallback representative thumbnail sampling if scene-change yielded fewer than 2 frames
            if (files.Count < 2) {
                foreach (var f in files) File.Delete(f);
                await RunFfmpegAsync(ffmpeg, new[] {
                    "-hide_banner", "-loglevel", "error", "-y", "-i", videoPath,
                    "-vf", "thumbnail=24,scale=min(1440\\,iw):-2",
                    "-fps_mode", "vfr", "-frames:v", maxFrames.ToString(), "-q:v", "2", pattern
                }, ct);
                files = Directory.GetFiles(outDir, "kf_*.jpg").OrderBy(x => x).ToList();
            }
            if (files.Count == 0) {
                await RunFfmpegAsync(ffmpeg, new[] {
                    "-hide_banner", "-loglevel", "error", "-y", "-i", videoPath,
                    "-vf", "scale=min(1440\\,iw):-2",
                    "-frames:v", "1", "-q:v", "2", Path.Combine(outDir, "kf_001.jpg")
                }, ct);
                files = Directory.GetFiles(outDir, "kf_*.jpg").OrderBy(x => x).ToList();
            }
            var result = new List<byte[]>();
            foreach (var f in files.Take(maxFrames)) result.Add(await File.ReadAllBytesAsync(f, ct));
            return result;
        } finally {
            try { Directory.Delete(outDir, true); } catch { }
        }
    }

    static async Task RunFfmpegAsync(string ffmpeg, string[] args, CancellationToken ct) {
        var psi = new ProcessStartInfo(ffmpeg) {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardError = true,
            RedirectStandardOutput = true
        };
        foreach (var a in args) psi.ArgumentList.Add(a);
        using var proc = Process.Start(psi) ?? throw new InvalidOperationException("无法启动 ffmpeg");
        await proc.WaitForExitAsync(ct);
    }

    static JsonObject MakeItem(string id, string groupId, string file, string title, string author, string platform, string sourceUrl, string kind, string collection, long createdAt, JsonNode? analysis) => new() {
        ["id"] = id,
        ["groupId"] = groupId,
        ["file"] = file,
        ["title"] = title,
        ["author"] = author,
        ["platform"] = platform,
        ["sourceUrl"] = sourceUrl,
        ["kind"] = kind,
        ["collection"] = collection,
        ["starred"] = false,
        ["note"] = "",
        ["createdAt"] = createdAt,
        ["analysis"] = analysis
    };

    static void UpsertGroupUnsafe(JsonObject vault, string groupId, string title, string author, string platform, string sourceUrl, string collection, long createdAt, int count) {
        var groups = vault["groups"]!.AsArray();
        foreach (var node in groups) {
            var g = node?.AsObject();
            if (g != null && g["id"]?.GetValue<string>() == groupId) {
                g["count"] = (g["count"]?.GetValue<int>() ?? 0) + count;
                return;
            }
        }
        groups.Insert(0, new JsonObject {
            ["id"] = groupId,
            ["title"] = title,
            ["author"] = author,
            ["platform"] = platform,
            ["sourceUrl"] = sourceUrl,
            ["collection"] = collection,
            ["createdAt"] = createdAt,
            ["count"] = count
        });
    }

    static string NewId() => Convert.ToHexString(RandomNumberGenerator.GetBytes(6)).ToLowerInvariant();
    static (int, byte[]) Err(int code, string msg) => (code, Encoding.UTF8.GetBytes(new JsonObject { ["ok"] = false, ["error"] = msg }.ToJsonString()));
}
