using System.Collections.Concurrent;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace LightScope;

// 灵感收藏夹扩展能力：
// 1. 批量/群聊自动收藏队列（note_id 增量去重 + 2.2s 限速防风控 + 自动按群名建合集 + 失败一键重试）
// 2. 离线 inbox/*.txt 文件夹监听（把链接清单丢进 %LocalAppData%\LightScope\Vault\inbox 即可自动收藏）
// 3. 固定本机回环桥（http://127.0.0.1:47892），供小红书网页版 Chrome/Edge 扩展与油猴脚本静默推送
// 4. 跨端导出（双向迁移包 ZIP / 手机平板离线 HTML 画册 ZIP / 后期软件分类文件夹 ZIP）与增量去重导入
sealed partial class VaultHost {
    public const int DefaultBridgePort = 47892;
    int BridgePortActive;

    sealed class CollectTask {
        public string Id { get; init; } = NewId();
        public string LinkId { get; init; } = "";
        public string Url { get; init; } = "";
        public string Key { get; init; } = "";
        public string Collection { get; init; } = "";
        public string FallbackTitle { get; init; } = "";
        public string FallbackAuthor { get; init; } = "";
        public List<string> FallbackImages { get; init; } = new();
        public string CookieOverride { get; init; } = "";
        public int MaxFrames { get; init; } = 6;
        public bool Force { get; init; }
    }

    sealed class QueueLogEntry {
        public string Url { get; init; } = "";
        public string Title { get; init; } = "";
        public string Collection { get; init; } = "";
        public string Status { get; init; } = ""; // done | skipped | failed
        public string Message { get; init; } = "";
        public int Added { get; init; }
        public long At { get; init; }
    }

    readonly CancellationTokenSource syncStop = new();
    readonly ConcurrentQueue<CollectTask> collectQueue = new();
    readonly SemaphoreSlim queueSignal = new(0);
    readonly object queueLock = new();
    readonly HashSet<string> pendingKeys = new(StringComparer.OrdinalIgnoreCase);
    readonly HashSet<string> cancelledLinkIds = new(StringComparer.OrdinalIgnoreCase);
    readonly List<CollectTask> failedTasks = new();
    readonly List<QueueLogEntry> recentLogs = new();
    CollectTask? activeTask;
    int totalDone, totalSkipped, totalFailed;
    int intervalSeconds = 6; // 默认 6 秒（实际带随机抖动 5–9 秒），防小红书风控
    int cooldownSecondsLeft;
    int batchProcessed;
    volatile bool queuePaused;
    TcpListener? bridgeListener;

    void StartSyncServices(bool enableBridge) {
        RecoverStaleLinks();
        _ = Task.Run(() => RunCollectWorkerAsync(syncStop.Token));
        _ = Task.Run(() => RunInboxWatcherAsync(syncStop.Token));
        if (enableBridge) StartLocalBridge();
    }

    // 启动自愈：把上次退出/中断遗留在 links.json 中的 queued / parsing 复位为 pending，防止卡死无法继续解析
    void RecoverStaleLinks() {
        gate.Wait();
        try {
            var links = LoadLinksUnsafe();
            bool changed = false;
            foreach (var n in links) {
                var o = n?.AsObject();
                if (o == null) continue;
                string st = o["status"]?.GetValue<string>() ?? "";
                if (st is "queued" or "parsing") {
                    o["status"] = "pending";
                    o["message"] = "待解析（已自动恢复）";
                    changed = true;
                }
            }
            if (changed) SaveLinksUnsafe(links);
        } catch { } finally { gate.Release(); }
    }

    void DisposeSyncServices() {
        try { syncStop.Cancel(); } catch { }
        try { bridgeListener?.Stop(); } catch { }
        try { queueSignal.Dispose(); } catch { }
        try { syncStop.Dispose(); } catch { }
    }

    // ==================== 归一化去重键 ====================
    static string CanonicalKey(string url) {
        string u = url.Trim();
        var xhs = Regex.Match(u, @"(?:xiaohongshu\.com/(?:explore|discovery/item|user/profile/[^/]+)/|noteId=)([a-f0-9]{24})", RegexOptions.IgnoreCase);
        if (xhs.Success) return "xhs:" + xhs.Groups[1].Value.ToLowerInvariant();
        var bv = Regex.Match(u, @"\b(BV[0-9A-Za-z]{10})\b");
        if (bv.Success) return "bili:" + bv.Groups[1].Value;
        var dy = Regex.Match(u, @"douyin\.com/(?:video|note)/(\d+)", RegexOptions.IgnoreCase);
        if (dy.Success) return "dy:" + dy.Groups[1].Value;
        int hash = u.IndexOf('#');
        if (hash >= 0) u = u[..hash];
        return "url:" + u.TrimEnd('/').ToLowerInvariant();
    }

    static List<string> ExtractUrlsFromText(string raw) {
        var list = new List<string>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (Match m in Regex.Matches(raw, @"https?://[^\s""'<>，。！？、\]】）)]+", RegexOptions.IgnoreCase)) {
            string u = m.Value.TrimEnd('.', ',', ';', ')', ']', '】', '）');
            if (u.Length < 10) continue;
            string k = CanonicalKey(u);
            if (seen.Add(k)) list.Add(u);
        }
        return list;
    }

    HashSet<string> CollectExistingKeysUnsafe(JsonObject vault) {
        var set = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var g in vault["groups"]!.AsArray()) {
            string u = g?["sourceUrl"]?.GetValue<string>() ?? "";
            if (!string.IsNullOrWhiteSpace(u)) set.Add(CanonicalKey(u));
        }
        foreach (var it in vault["items"]!.AsArray()) {
            string u = it?["sourceUrl"]?.GetValue<string>() ?? "";
            if (!string.IsNullOrWhiteSpace(u)) set.Add(CanonicalKey(u));
        }
        return set;
    }

    static void EnsureCollectionUnsafe(JsonObject vault, string collection) {
        if (string.IsNullOrWhiteSpace(collection)) return;
        var cols = vault["collections"]!.AsArray();
        foreach (var c in cols) {
            if (string.Equals(c?.GetValue<string>(), collection, StringComparison.OrdinalIgnoreCase)) return;
        }
        cols.Add(collection);
    }

    void AppendLog(QueueLogEntry entry) {
        lock (queueLock) {
            recentLogs.Insert(0, entry);
            if (recentLogs.Count > 60) recentLogs.RemoveRange(60, recentLogs.Count - 60);
        }
    }

    JsonObject BuildQueueSnapshot() {
        lock (queueLock) {
            return new JsonObject {
                ["pending"] = collectQueue.Count,
                ["active"] = activeTask == null ? null : new JsonObject {
                    ["url"] = activeTask.Url,
                    ["title"] = activeTask.FallbackTitle,
                    ["collection"] = activeTask.Collection
                },
                ["done"] = totalDone,
                ["skipped"] = totalSkipped,
                ["failed"] = failedTasks.Count,
                ["totalFailed"] = totalFailed,
                ["intervalSeconds"] = intervalSeconds,
                ["cooldownSeconds"] = cooldownSecondsLeft,
                ["paused"] = queuePaused,
                ["bridgePort"] = BridgePortActive,
                ["inboxDir"] = inboxDir,
                ["logs"] = new JsonArray(recentLogs.Take(25).Select(l => (JsonNode)new JsonObject {
                    ["url"] = l.Url,
                    ["title"] = l.Title,
                    ["collection"] = l.Collection,
                    ["status"] = l.Status,
                    ["message"] = l.Message,
                    ["added"] = l.Added,
                    ["at"] = l.At
                }).ToArray())
            };
        }
    }

    string LinksPath => Path.Combine(rootDir, "links.json");

    JsonArray LoadLinksUnsafe() {
        if (File.Exists(LinksPath)) {
            try {
                var arr = JsonNode.Parse(File.ReadAllText(LinksPath, Encoding.UTF8))?.AsArray();
                if (arr != null) return arr;
            } catch { }
        }
        return new JsonArray();
    }

    void SaveLinksUnsafe(JsonArray links) {
        string tmp = LinksPath + ".tmp";
        File.WriteAllText(tmp, links.ToJsonString(jsonOpts), Encoding.UTF8);
        File.Move(tmp, LinksPath, true);
    }

    async Task UpdateLinkStatusAsync(string linkId, string status, string message, int added = 0, string? title = null, string? author = null, CancellationToken ct = default) {
        if (string.IsNullOrEmpty(linkId)) return;
        await gate.WaitAsync(ct);
        try {
            var links = LoadLinksUnsafe();
            foreach (var n in links) {
                var o = n?.AsObject();
                if (o != null && o["id"]?.GetValue<string>() == linkId) {
                    o["status"] = status;
                    o["message"] = message;
                    if (added > 0) o["added"] = added;
                    if (!string.IsNullOrWhiteSpace(title)) o["title"] = title;
                    if (!string.IsNullOrWhiteSpace(author)) o["author"] = author;
                    o["updatedAt"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                    SaveLinksUnsafe(links);
                    return;
                }
            }
        } finally { gate.Release(); }
    }

    public async Task<(int status, byte[] body)> ListLinksAsync(CancellationToken ct) {
        await gate.WaitAsync(ct);
        try {
            var links = LoadLinksUnsafe();
            return (200, Encoding.UTF8.GetBytes(new JsonObject {
                ["ok"] = true,
                ["links"] = links,
                ["queue"] = BuildQueueSnapshot()
            }.ToJsonString()));
        } finally { gate.Release(); }
    }

    public async Task<(int status, byte[] body)> StageLinksAsync(byte[] reqBody, CancellationToken ct) {
        var req = JsonNode.Parse(reqBody)?.AsObject();
        if (req == null) return Err(400, "无效的 JSON 请求");
        string defaultCollection = (req["collection"]?.GetValue<string>() ?? "").Trim();
        string reqCookie = NormalizeCookieHeader(req["cookie"]?.GetValue<string>() ?? "");
        string cookiePlatform = (req["platform"]?.GetValue<string>() ?? "xhs").Trim().ToLowerInvariant();
        bool saveCookie = req["saveCookie"]?.GetValue<bool>() == true;
        bool autoParse = req["autoParse"]?.GetValue<bool>() == true;
        int maxFrames = Math.Clamp(req["maxFrames"]?.GetValue<int>() ?? 6, 2, 16);

        var incoming = new List<(string url, string key, string title, string author, string col, string cover)>();
        if (req["items"] is JsonArray arr && arr.Count > 0) {
            foreach (var n in arr) {
                var o = n?.AsObject();
                if (o == null) continue;
                string rawUrl = (o["url"]?.GetValue<string>() ?? "").Trim();
                var urls = ExtractUrlsFromText(rawUrl);
                if (urls.Count == 0) continue;
                string url = urls[0];
                incoming.Add((
                    url, CanonicalKey(url),
                    (o["title"]?.GetValue<string>() ?? "").Trim(),
                    (o["author"]?.GetValue<string>() ?? "").Trim(),
                    (o["collection"]?.GetValue<string>() ?? defaultCollection).Trim(),
                    (o["cover"]?.GetValue<string>() ?? "").Trim()
                ));
            }
        }
        string rawText = (req["text"]?.GetValue<string>() ?? req["url"]?.GetValue<string>() ?? "").Trim();
        if (!string.IsNullOrEmpty(rawText)) {
            foreach (var url in ExtractUrlsFromText(rawText))
                incoming.Add((url, CanonicalKey(url), "", "", defaultCollection, ""));
        }
        if (incoming.Count == 0) return Err(400, "未识别到有效的分享链接");

        int added = 0, skipped = 0;
        var addedIds = new List<string>();
        JsonArray linksSnapshot;
        await gate.WaitAsync(ct);
        try {
            var vault = LoadVaultUnsafe();
            var existingVaultKeys = CollectExistingKeysUnsafe(vault);
            if (!string.IsNullOrEmpty(defaultCollection)) {
                EnsureCollectionUnsafe(vault, defaultCollection);
                SaveVaultUnsafe(vault);
            }
            if (saveCookie && !string.IsNullOrEmpty(reqCookie)) {
                var cookies = LoadCookiesUnsafe();
                string ckKey = cookiePlatform is "bilibili" or "douyin" ? cookiePlatform : "xhs";
                cookies[ckKey] = reqCookie;
                SaveCookiesUnsafe(cookies);
            }
            var links = LoadLinksUnsafe();
            var existingLinkKeys = new Dictionary<string, JsonObject>(StringComparer.OrdinalIgnoreCase);
            foreach (var n in links) {
                var o = n?.AsObject();
                string k = o?["key"]?.GetValue<string>() ?? "";
                if (!string.IsNullOrEmpty(k)) existingLinkKeys[k] = o!;
            }
            long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            var batchSeen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var it in incoming) {
                if (!batchSeen.Add(it.key)) { skipped++; continue; }
                if (existingLinkKeys.TryGetValue(it.key, out var prev)) {
                    string oldUrl = prev["url"]?.GetValue<string>() ?? "";
                    if (!oldUrl.Contains("xsec_token") && it.url.Contains("xsec_token")) prev["url"] = it.url;
                    if (string.IsNullOrWhiteSpace(prev["title"]?.GetValue<string>()) && !string.IsNullOrWhiteSpace(it.title)) prev["title"] = it.title;
                    if (string.IsNullOrWhiteSpace(prev["author"]?.GetValue<string>()) && !string.IsNullOrWhiteSpace(it.author)) prev["author"] = it.author;
                    if (string.IsNullOrWhiteSpace(prev["cover"]?.GetValue<string>()) && !string.IsNullOrWhiteSpace(it.cover)) prev["cover"] = it.cover;
                    // 若用户此前已将收藏夹里的图片删除，则自动复活该链接为待解析，不再误判为已导入过
                    string prevSt = prev["status"]?.GetValue<string>() ?? "";
                    if (!existingVaultKeys.Contains(it.key) && prevSt is "done" or "skipped") {
                        prev["status"] = "pending";
                        prev["message"] = "待解析（原收藏已删，可重新导入）";
                        prev["collection"] = string.IsNullOrEmpty(it.col) ? (prev["collection"]?.GetValue<string>() ?? "") : it.col;
                        prev["updatedAt"] = now;
                        added++;
                        addedIds.Add(prev["id"]?.GetValue<string>() ?? "");
                        continue;
                    }
                    skipped++;
                    continue;
                }
                bool alreadyInVault = existingVaultKeys.Contains(it.key);
                string lid = "l_" + NewId();
                var entry = new JsonObject {
                    ["id"] = lid,
                    ["key"] = it.key,
                    ["url"] = it.url,
                    ["platform"] = DetectPlatform(it.url),
                    ["title"] = it.title,
                    ["author"] = it.author,
                    ["collection"] = it.col,
                    ["cover"] = it.cover,
                    ["maxFrames"] = maxFrames,
                    ["status"] = alreadyInVault ? "skipped" : "pending",
                    ["message"] = alreadyInVault ? "收藏夹中已存在" : "待解析",
                    ["added"] = 0,
                    ["createdAt"] = now,
                    ["updatedAt"] = now
                };
                links.Insert(0, entry);
                existingLinkKeys[it.key] = entry;
                if (alreadyInVault) skipped++;
                else { added++; addedIds.Add(lid); }
            }
            SaveLinksUnsafe(links);
            linksSnapshot = links.DeepClone().AsArray();
        } finally { gate.Release(); }

        if (autoParse && addedIds.Count > 0) {
            var parseReq = new JsonObject { ["ids"] = new JsonArray(addedIds.Select(x => (JsonNode)JsonValue.Create(x)!).ToArray()) };
            await ParseLinksAsync(Encoding.UTF8.GetBytes(parseReq.ToJsonString()), ct);
        }

        return (200, Encoding.UTF8.GetBytes(new JsonObject {
            ["ok"] = true,
            ["added"] = added,
            ["skipped"] = skipped,
            ["queued"] = added,
            ["links"] = linksSnapshot,
            ["queue"] = BuildQueueSnapshot()
        }.ToJsonString()));
    }

    public async Task<(int status, byte[] body)> ParseLinksAsync(byte[] reqBody, CancellationToken ct) {
        var req = JsonNode.Parse(reqBody)?.AsObject();
        if (req == null) return Err(400, "无效的 JSON 请求");
        bool allPending = req["allPending"]?.GetValue<bool>() == true;
        var idSet = req["ids"]?.AsArray()?.Select(x => x?.GetValue<string>() ?? "").Where(x => !string.IsNullOrEmpty(x)).ToHashSet() ?? new HashSet<string>();

        bool queueIdle;
        lock (queueLock) queueIdle = collectQueue.IsEmpty && activeTask == null;

        var toQueue = new List<CollectTask>();
        JsonArray linksSnapshot;
        await gate.WaitAsync(ct);
        try {
            var links = LoadLinksUnsafe();
            foreach (var n in links) {
                var o = n?.AsObject();
                if (o == null) continue;
                string lid = o["id"]?.GetValue<string>() ?? "";
                string st = o["status"]?.GetValue<string>() ?? "pending";
                bool match = allPending
                    ? (st is "pending" or "failed" || (queueIdle && st is "queued" or "parsing"))
                    : idSet.Contains(lid);
                if (!match) continue;
                string url = o["url"]?.GetValue<string>() ?? "";
                string key = o["key"]?.GetValue<string>() ?? CanonicalKey(url);
                string cover = o["cover"]?.GetValue<string>() ?? "";
                var fbImgs = new List<string>();
                if (cover.StartsWith("http", StringComparison.OrdinalIgnoreCase)) fbImgs.Add(cover);
                o["status"] = "queued";
                o["message"] = "排队等待解析…";
                o["updatedAt"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                toQueue.Add(new CollectTask {
                    LinkId = lid,
                    Url = url,
                    Key = key,
                    Collection = o["collection"]?.GetValue<string>() ?? "",
                    FallbackTitle = o["title"]?.GetValue<string>() ?? "",
                    FallbackAuthor = o["author"]?.GetValue<string>() ?? "",
                    FallbackImages = fbImgs,
                    MaxFrames = Math.Clamp(o["maxFrames"]?.GetValue<int>() ?? 6, 2, 16),
                    Force = !allPending
                });
            }
            SaveLinksUnsafe(links);
            linksSnapshot = links.DeepClone().AsArray();
        } finally { gate.Release(); }

        int queued = 0;
        lock (queueLock) {
            foreach (var t in toQueue) {
                if (pendingKeys.Add(t.Key)) {
                    collectQueue.Enqueue(t);
                    queueSignal.Release();
                    queued++;
                }
            }
        }
        return (200, Encoding.UTF8.GetBytes(new JsonObject {
            ["ok"] = true,
            ["queued"] = queued,
            ["links"] = linksSnapshot,
            ["queue"] = BuildQueueSnapshot()
        }.ToJsonString()));
    }

    public async Task<(int status, byte[] body)> RemoveLinksAsync(byte[] reqBody, CancellationToken ct) {
        var req = JsonNode.Parse(reqBody)?.AsObject();
        if (req == null) return Err(400, "无效的 JSON 请求");
        bool clearDone = req["clearDone"]?.GetValue<bool>() == true;
        bool clearFailed = req["clearFailed"]?.GetValue<bool>() == true;
        bool clearAll = req["clearAll"]?.GetValue<bool>() == true;
        var idSet = req["ids"]?.AsArray()?.Select(x => x?.GetValue<string>() ?? "").Where(x => !string.IsNullOrEmpty(x)).ToHashSet() ?? new HashSet<string>();
        string singleId = req["id"]?.GetValue<string>() ?? "";
        if (!string.IsNullOrEmpty(singleId)) idSet.Add(singleId);

        JsonArray next;
        var removedLinkIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var removedKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        await gate.WaitAsync(ct);
        try {
            var links = LoadLinksUnsafe();
            next = new JsonArray();
            foreach (var n in links) {
                var o = n?.AsObject();
                if (o == null) continue;
                string lid = o["id"]?.GetValue<string>() ?? "";
                string key = o["key"]?.GetValue<string>() ?? "";
                string st = o["status"]?.GetValue<string>() ?? "";
                bool drop = clearAll
                    || (clearDone && st is "done" or "skipped")
                    || (clearFailed && st == "failed")
                    || idSet.Contains(lid);
                if (drop) {
                    if (!string.IsNullOrEmpty(lid)) removedLinkIds.Add(lid);
                    if (!string.IsNullOrEmpty(key)) removedKeys.Add(key);
                    continue;
                }
                next.Add(o.DeepClone());
            }
            SaveLinksUnsafe(next);
        } finally { gate.Release(); }

        // 同步清理内存排队队列，防止已删除的链接继续在后台被解析下载
        lock (queueLock) {
            if (clearAll) {
                while (collectQueue.TryDequeue(out var dropped)) {
                    pendingKeys.Remove(dropped.Key);
                    if (!string.IsNullOrEmpty(dropped.LinkId)) cancelledLinkIds.Add(dropped.LinkId);
                }
                if (activeTask != null && !string.IsNullOrEmpty(activeTask.LinkId))
                    cancelledLinkIds.Add(activeTask.LinkId);
                failedTasks.Clear();
                cooldownSecondsLeft = 0;
            } else if (removedLinkIds.Count > 0 || removedKeys.Count > 0) {
                var kept = new List<CollectTask>();
                while (collectQueue.TryDequeue(out var t)) {
                    if (removedLinkIds.Contains(t.LinkId) || removedKeys.Contains(t.Key)) {
                        pendingKeys.Remove(t.Key);
                        if (!string.IsNullOrEmpty(t.LinkId)) cancelledLinkIds.Add(t.LinkId);
                    } else kept.Add(t);
                }
                foreach (var t in kept) collectQueue.Enqueue(t);
                if (activeTask != null && (removedLinkIds.Contains(activeTask.LinkId) || removedKeys.Contains(activeTask.Key))) {
                    if (!string.IsNullOrEmpty(activeTask.LinkId)) cancelledLinkIds.Add(activeTask.LinkId);
                }
                failedTasks.RemoveAll(t => removedLinkIds.Contains(t.LinkId) || removedKeys.Contains(t.Key));
            }
        }

        return (200, Encoding.UTF8.GetBytes(new JsonObject {
            ["ok"] = true,
            ["links"] = next,
            ["queue"] = BuildQueueSnapshot()
        }.ToJsonString()));
    }

    public Task<(int status, byte[] body)> QueueStatusAsync() =>
        Task.FromResult((200, Encoding.UTF8.GetBytes(new JsonObject {
            ["ok"] = true,
            ["queue"] = BuildQueueSnapshot()
        }.ToJsonString())));

    public Task<(int status, byte[] body)> QueueActionAsync(byte[] reqBody) {
        var req = JsonNode.Parse(reqBody)?.AsObject();
        string action = req?["action"]?.GetValue<string>() ?? "";
        if (action == "retry-failed") {
            int retried = 0;
            lock (queueLock) {
                var list = failedTasks.ToList();
                failedTasks.Clear();
                foreach (var t in list) {
                    if (pendingKeys.Add(t.Key)) {
                        collectQueue.Enqueue(t);
                        queueSignal.Release();
                        retried++;
                    }
                }
            }
            return Task.FromResult((200, Encoding.UTF8.GetBytes(new JsonObject {
                ["ok"] = true,
                ["retried"] = retried,
                ["queue"] = BuildQueueSnapshot()
            }.ToJsonString())));
        }
        if (action == "pause") {
            queuePaused = true;
            return Task.FromResult((200, Encoding.UTF8.GetBytes(new JsonObject {
                ["ok"] = true, ["paused"] = true, ["queue"] = BuildQueueSnapshot()
            }.ToJsonString())));
        }
        if (action == "resume") {
            queuePaused = false;
            return Task.FromResult((200, Encoding.UTF8.GetBytes(new JsonObject {
                ["ok"] = true, ["paused"] = false, ["queue"] = BuildQueueSnapshot()
            }.ToJsonString())));
        }
        if (action == "stop") {
            queuePaused = false;
            lock (queueLock) {
                while (collectQueue.TryDequeue(out var dropped)) pendingKeys.Remove(dropped.Key);
                cooldownSecondsLeft = 0;
            }
            RecoverStaleLinks();
            return Task.FromResult((200, Encoding.UTF8.GetBytes(new JsonObject {
                ["ok"] = true, ["stopped"] = true, ["queue"] = BuildQueueSnapshot()
            }.ToJsonString())));
        }
        if (action == "set-interval") {
            int sec = Math.Clamp(req?["seconds"]?.GetValue<int>() ?? 6, 2, 60);
            lock (queueLock) intervalSeconds = sec;
            return Task.FromResult((200, Encoding.UTF8.GetBytes(new JsonObject {
                ["ok"] = true,
                ["intervalSeconds"] = sec,
                ["queue"] = BuildQueueSnapshot()
            }.ToJsonString())));
        }
        if (action == "clear-logs") {
            lock (queueLock) {
                recentLogs.Clear();
                failedTasks.Clear();
                totalDone = totalSkipped = totalFailed = 0;
            }
            return Task.FromResult((200, Encoding.UTF8.GetBytes(new JsonObject {
                ["ok"] = true,
                ["queue"] = BuildQueueSnapshot()
            }.ToJsonString())));
        }
        return Task.FromResult(Err(400, "未知队列操作"));
    }

    public async Task<(int status, byte[] body)> AutoCollectAsync(byte[] reqBody, CancellationToken ct) {
        var req = JsonNode.Parse(reqBody)?.AsObject();
        if (req == null) return Err(400, "无效的 JSON 请求");
        string defaultCollection = (req["collection"]?.GetValue<string>() ?? "").Trim();
        string reqCookie = NormalizeCookieHeader(req["cookie"]?.GetValue<string>() ?? "");
        string cookiePlatform = (req["platform"]?.GetValue<string>() ?? "xhs").Trim().ToLowerInvariant();
        bool saveCookie = req["saveCookie"]?.GetValue<bool>() == true;
        int maxFrames = Math.Clamp(req["maxFrames"]?.GetValue<int>() ?? 6, 2, 16);

        var candidates = new List<CollectTask>();
        if (req["items"] is JsonArray arr && arr.Count > 0) {
            foreach (var n in arr) {
                var o = n?.AsObject();
                if (o == null) continue;
                string rawUrl = (o["url"]?.GetValue<string>() ?? "").Trim();
                var urls = ExtractUrlsFromText(rawUrl);
                if (urls.Count == 0) continue;
                string url = urls[0];
                string col = (o["collection"]?.GetValue<string>() ?? defaultCollection).Trim();
                string title = (o["title"]?.GetValue<string>() ?? "").Trim();
                string author = (o["author"]?.GetValue<string>() ?? "").Trim();
                string ck = NormalizeCookieHeader(o["cookie"]?.GetValue<string>() ?? reqCookie);
                var fbImgs = new List<string>();
                if (o["images"] is JsonArray imgArr) {
                    foreach (var iu in imgArr) {
                        string s = (iu?.GetValue<string>() ?? "").Trim();
                        if (s.StartsWith("http", StringComparison.OrdinalIgnoreCase)) fbImgs.Add(s);
                    }
                }
                string singleCover = (o["cover"]?.GetValue<string>() ?? "").Trim();
                if (singleCover.StartsWith("http", StringComparison.OrdinalIgnoreCase) && !fbImgs.Contains(singleCover))
                    fbImgs.Add(singleCover);
                candidates.Add(new CollectTask {
                    Url = url, Key = CanonicalKey(url), Collection = col,
                    FallbackTitle = title, FallbackAuthor = author, FallbackImages = fbImgs,
                    CookieOverride = ck, MaxFrames = maxFrames
                });
            }
        }
        string rawText = (req["text"]?.GetValue<string>() ?? req["url"]?.GetValue<string>() ?? "").Trim();
        if (!string.IsNullOrEmpty(rawText)) {
            foreach (var url in ExtractUrlsFromText(rawText)) {
                candidates.Add(new CollectTask {
                    Url = url, Key = CanonicalKey(url), Collection = defaultCollection,
                    CookieOverride = reqCookie, MaxFrames = maxFrames
                });
            }
        }
        if (candidates.Count == 0) return Err(400, "未识别到有效的分享链接");

        HashSet<string> existing;
        await gate.WaitAsync(ct);
        try {
            var vault = LoadVaultUnsafe();
            existing = CollectExistingKeysUnsafe(vault);
            if (!string.IsNullOrEmpty(defaultCollection)) {
                EnsureCollectionUnsafe(vault, defaultCollection);
                SaveVaultUnsafe(vault);
            }
            if (saveCookie && !string.IsNullOrEmpty(reqCookie)) {
                var cookies = LoadCookiesUnsafe();
                string ckKey = cookiePlatform is "bilibili" or "douyin" ? cookiePlatform : "xhs";
                cookies[ckKey] = reqCookie;
                SaveCookiesUnsafe(cookies);
            }
        } finally { gate.Release(); }

        int queued = 0, skipped = 0;
        var batchSeen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        lock (queueLock) {
            foreach (var task in candidates) {
                if (!batchSeen.Add(task.Key)) continue;
                if (existing.Contains(task.Key) || !pendingKeys.Add(task.Key)) {
                    skipped++;
                    totalSkipped++;
                    recentLogs.Insert(0, new QueueLogEntry {
                        Url = task.Url, Title = string.IsNullOrEmpty(task.FallbackTitle) ? task.Key : task.FallbackTitle,
                        Collection = task.Collection, Status = "skipped", Message = "已收藏过，自动跳过",
                        Added = 0, At = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
                    });
                    continue;
                }
                collectQueue.Enqueue(task);
                queueSignal.Release();
                queued++;
            }
            if (recentLogs.Count > 60) recentLogs.RemoveRange(60, recentLogs.Count - 60);
        }

        var resp = new JsonObject {
            ["ok"] = true,
            ["queued"] = queued,
            ["skipped"] = skipped,
            ["queue"] = BuildQueueSnapshot()
        };
        return (200, Encoding.UTF8.GetBytes(resp.ToJsonString()));
    }

    async Task RunCollectWorkerAsync(CancellationToken ct) {
        while (!ct.IsCancellationRequested) {
            try {
                await queueSignal.WaitAsync(ct);
            } catch (OperationCanceledException) { break; }
            while (queuePaused && !ct.IsCancellationRequested) {
                try { await Task.Delay(400, ct); } catch (OperationCanceledException) { break; }
            }
            if (ct.IsCancellationRequested) break;
            if (!collectQueue.TryDequeue(out var task)) continue;
            bool isCancelled;
            lock (queueLock) isCancelled = !string.IsNullOrEmpty(task.LinkId) && cancelledLinkIds.Remove(task.LinkId);
            if (isCancelled) {
                lock (queueLock) pendingKeys.Remove(task.Key);
                continue;
            }
            lock (queueLock) activeTask = task;
            await UpdateLinkStatusAsync(task.LinkId, "parsing", "正在解析并下载图片…", 0, null, null, ct);
            try {
                await ProcessCollectTaskAsync(task, ct);
            } catch (OperationCanceledException) {
                break;
            } catch (Exception e) {
                lock (queueLock) {
                    failedTasks.Add(task);
                    totalFailed++;
                }
                await UpdateLinkStatusAsync(task.LinkId, "failed", e.Message, 0, null, null, CancellationToken.None);
                AppendLog(new QueueLogEntry {
                    Url = task.Url, Title = string.IsNullOrEmpty(task.FallbackTitle) ? task.Url : task.FallbackTitle,
                    Collection = task.Collection, Status = "failed", Message = e.Message,
                    Added = 0, At = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
                });
            } finally {
                lock (queueLock) {
                    activeTask = null;
                    pendingKeys.Remove(task.Key);
                }
            }
            // 队列防风控限速：按可配置基础间隔叠加随机抖动（0.85x–1.45x），每满 15 条额外长冷却 12–18 秒
            if (!collectQueue.IsEmpty) {
                int baseSec;
                int doneBatch;
                lock (queueLock) {
                    baseSec = intervalSeconds;
                    doneBatch = ++batchProcessed;
                }
                int waitMs = Random.Shared.Next((int)(baseSec * 850), (int)(baseSec * 1450) + 1);
                if (doneBatch % 15 == 0) waitMs += Random.Shared.Next(12000, 18000);
                int secs = Math.Max(1, (int)Math.Ceiling(waitMs / 1000.0));
                for (int rem = secs; rem > 0 && !ct.IsCancellationRequested; rem--) {
                    lock (queueLock) cooldownSecondsLeft = rem;
                    try { await Task.Delay(1000, ct); } catch (OperationCanceledException) { break; }
                }
                lock (queueLock) cooldownSecondsLeft = 0;
            } else {
                lock (queueLock) { cooldownSecondsLeft = 0; batchProcessed = 0; }
            }
        }
    }

    async Task ProcessCollectTaskAsync(CollectTask task, CancellationToken ct) {
        Dictionary<string, string> cookies;
        await gate.WaitAsync(ct);
        try {
            var vault = LoadVaultUnsafe();
            if (!task.Force && CollectExistingKeysUnsafe(vault).Contains(task.Key)) {
                lock (queueLock) totalSkipped++;
                await UpdateLinkStatusAsync(task.LinkId, "skipped", "收藏夹中已存在", 0, null, null, CancellationToken.None);
                AppendLog(new QueueLogEntry {
                    Url = task.Url, Title = string.IsNullOrEmpty(task.FallbackTitle) ? task.Key : task.FallbackTitle,
                    Collection = task.Collection, Status = "skipped", Message = "已存在，跳过",
                    Added = 0, At = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
                });
                return;
            }
            cookies = LoadCookiesUnsafe();
        } finally { gate.Release(); }

        string platform = DetectPlatform(task.Url);
        string cookie = !string.IsNullOrEmpty(task.CookieOverride) ? task.CookieOverride
            : (cookies.TryGetValue(platform, out var ck) ? ck : "");

        var fbClean = task.FallbackImages.Where(u => !IsJunkMediaUrl(u)).Distinct().ToList();
        ParsedPost post;
        bool usedCoverFallback = false;
        try {
            post = platform switch {
                "bilibili" => await ParseBilibiliAsync(task.Url, cookie, ct),
                "xhs" => await ParseXiaohongshuAsync(task.Url, cookie, ct),
                "douyin" => await ParseDouyinAsync(task.Url, cookie, ct),
                _ => await ParseGenericImageOrPageAsync(task.Url, cookie, ct)
            };
        } catch (Exception) when (fbClean.Count > 0) {
            usedCoverFallback = true;
            post = new ParsedPost(platform, task.Url, platform == "xhs" ? "https://www.xiaohongshu.com/" : task.Url,
                string.IsNullOrWhiteSpace(task.FallbackTitle) ? "群聊分享笔记" : task.FallbackTitle,
                string.IsNullOrWhiteSpace(task.FallbackAuthor) ? "小红书作者" : task.FallbackAuthor,
                fbClean, null);
        }

        if (IsInvalidPageTitle(post.Title)) {
            throw new InvalidOperationException("已排除失效页面：" + post.Title);
        }

        string title = !string.IsNullOrWhiteSpace(post.Title) && post.Title != "小红书笔记" && post.Title != "网页灵感"
            ? post.Title : (!string.IsNullOrWhiteSpace(task.FallbackTitle) ? task.FallbackTitle : post.Title);
        string author = !string.IsNullOrWhiteSpace(post.Author) && post.Author != "未知作者"
            ? post.Author : (!string.IsNullOrWhiteSpace(task.FallbackAuthor) ? task.FallbackAuthor : post.Author);

        string groupId = "g_" + NewId();
        long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var savedItems = new List<JsonObject>();

        int imgIdx = 1;
        var distinctImgs = post.ImageUrls.Where(u => !IsJunkMediaUrl(u)).Distinct().Take(24).ToList();
        foreach (var imgUrl in distinctImgs) {
            try {
                if (imgIdx > 1) await Task.Delay(Random.Shared.Next(300, 650), ct);
                var (bytes, ext) = await DownloadBytesAsync(imgUrl, post.Referer, cookie, ct);
                // 排除极小占位图 / 坏图（< 2KB）
                if (bytes.Length < 2048) continue;
                string id = "i_" + NewId();
                string file = id + ext;
                await File.WriteAllBytesAsync(Path.Combine(mediaDir, file), bytes, ct);
                string itemTitle = distinctImgs.Count > 1 ? $"{title} ({imgIdx++}/{distinctImgs.Count})" : title;
                savedItems.Add(MakeItem(id, groupId, file, itemTitle, author, post.Platform, post.SourceUrl, "image", task.Collection, now, null));
            } catch { }
        }

        if (!string.IsNullOrWhiteSpace(post.VideoUrl) && ResolveFfmpeg() != null) {
            string tmpVid = Path.Combine(Path.GetTempPath(), "ls_auto_" + NewId() + ".mp4");
            try {
                await DownloadToFileAsync(post.VideoUrl, post.Referer, cookie, tmpVid, ct);
                var frames = await ExtractVideoKeyframesAsync(tmpVid, task.MaxFrames, ct);
                int fIdx = 1;
                foreach (var fb in frames) {
                    string id = "i_" + NewId();
                    string file = id + ".jpg";
                    await File.WriteAllBytesAsync(Path.Combine(mediaDir, file), fb, ct);
                    savedItems.Add(MakeItem(id, groupId, file, $"{title} · 关键帧 {fIdx++}", author, post.Platform, post.SourceUrl, "video_frame", task.Collection, now, null));
                }
            } catch { } finally {
                try { if (File.Exists(tmpVid)) File.Delete(tmpVid); } catch { }
            }
        }

        if (savedItems.Count == 0) {
            throw new InvalidOperationException(string.IsNullOrEmpty(cookie)
                ? $"未提取到图片，请先配置 {PlatformLabel(platform)} Cookie"
                : "未提取到图片（可能触发风控或需刷新 Cookie）");
        }

        bool droppedWhileParsing;
        lock (queueLock) droppedWhileParsing = !string.IsNullOrEmpty(task.LinkId) && cancelledLinkIds.Remove(task.LinkId);
        if (droppedWhileParsing) {
            foreach (var it in savedItems) {
                if (it["file"]?.GetValue<string>() is string fn) {
                    string? full = ResolveMediaFile(fn);
                    if (full != null) try { File.Delete(full); } catch { }
                }
            }
            return;
        }

        await gate.WaitAsync(ct);
        try {
            var vault = LoadVaultUnsafe();
            EnsureCollectionUnsafe(vault, task.Collection);
            UpsertGroupUnsafe(vault, groupId, title, author, post.Platform, post.SourceUrl, task.Collection, now, savedItems.Count);
            var arr = vault["items"]!.AsArray();
            foreach (var it in savedItems) arr.Insert(0, it);
            SaveVaultUnsafe(vault);
        } finally { gate.Release(); }

        string doneMsg = usedCoverFallback
            ? $"仅收录封面 {savedItems.Count} 张（原链缺 xsec_token 无法拉整篇多图）"
            : $"已收录 {savedItems.Count} 张";
        lock (queueLock) totalDone++;
        await UpdateLinkStatusAsync(task.LinkId, "done", doneMsg, savedItems.Count, title, author, CancellationToken.None);
        AppendLog(new QueueLogEntry {
            Url = post.SourceUrl, Title = title, Collection = task.Collection,
            Status = "done", Message = doneMsg,
            Added = savedItems.Count, At = now
        });
    }

    // ==================== 离线 inbox 文件夹监控 ====================
    async Task RunInboxWatcherAsync(CancellationToken ct) {
        string doneDir = Path.Combine(inboxDir, "done");
        while (!ct.IsCancellationRequested) {
            try {
                await Task.Delay(6000, ct);
                if (!Directory.Exists(inboxDir)) continue;
                var files = Directory.GetFiles(inboxDir, "*.txt").Concat(Directory.GetFiles(inboxDir, "*.urls")).ToList();
                foreach (var file in files) {
                    string content = await File.ReadAllTextAsync(file, Encoding.UTF8, ct);
                    string col = Path.GetFileNameWithoutExtension(file).Trim();
                    if (col.Equals("inbox", StringComparison.OrdinalIgnoreCase) || col.Equals("urls", StringComparison.OrdinalIgnoreCase)) col = "";
                    var payload = new JsonObject { ["text"] = content, ["collection"] = col };
                    await AutoCollectAsync(Encoding.UTF8.GetBytes(payload.ToJsonString()), ct);
                    Directory.CreateDirectory(doneDir);
                    string dest = Path.Combine(doneDir, DateTime.Now.ToString("yyyyMMdd_HHmmss_") + Path.GetFileName(file));
                    File.Move(file, dest, true);
                }
            } catch (OperationCanceledException) { break; } catch { }
        }
    }

    // ==================== 固定本机回环收集桥（127.0.0.1:47892） ====================
    void StartLocalBridge() {
        try {
            bridgeListener = new TcpListener(IPAddress.Loopback, DefaultBridgePort);
            bridgeListener.Start(16);
            BridgePortActive = DefaultBridgePort;
            _ = Task.Run(() => ServeBridgeAsync(syncStop.Token));
        } catch {
            BridgePortActive = 0;
        }
    }

    async Task ServeBridgeAsync(CancellationToken ct) {
        if (bridgeListener == null) return;
        while (!ct.IsCancellationRequested) {
            try {
                var client = await bridgeListener.AcceptTcpClientAsync(ct);
                _ = HandleBridgeClientAsync(client, ct);
            } catch { if (ct.IsCancellationRequested) break; }
        }
    }

    static bool IsAllowedBridgeOrigin(string origin) {
        if (string.IsNullOrEmpty(origin)) return true;
        return origin.StartsWith("https://www.xiaohongshu.com", StringComparison.OrdinalIgnoreCase)
            || origin.StartsWith("https://xiaohongshu.com", StringComparison.OrdinalIgnoreCase)
            || origin.StartsWith("https://www.bilibili.com", StringComparison.OrdinalIgnoreCase)
            || origin.StartsWith("https://bilibili.com", StringComparison.OrdinalIgnoreCase)
            || origin.StartsWith("https://m.bilibili.com", StringComparison.OrdinalIgnoreCase)
            || origin.StartsWith("chrome-extension://", StringComparison.OrdinalIgnoreCase)
            || origin.StartsWith("extension://", StringComparison.OrdinalIgnoreCase)
            || origin.StartsWith("http://127.0.0.1:", StringComparison.OrdinalIgnoreCase)
            || origin.StartsWith("http://localhost:", StringComparison.OrdinalIgnoreCase);
    }

    async Task HandleBridgeClientAsync(TcpClient client, CancellationToken token) {
        using (client)
        try {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
            timeout.CancelAfter(15000);
            var stream = client.GetStream();
            byte[] header = new byte[16384];
            int n = 0, headEnd = -1;
            while (n < header.Length) {
                int read = await stream.ReadAsync(header.AsMemory(n), timeout.Token);
                if (read == 0) break;
                n += read;
                headEnd = header.AsSpan(0, n).IndexOf("\r\n\r\n"u8);
                if (headEnd >= 0) break;
            }
            if (headEnd < 0) return;
            string reqText = Encoding.ASCII.GetString(header, 0, headEnd);
            var lines = reqText.Split("\r\n");
            var first = lines[0].Split(' ');
            string method = first.Length > 0 ? first[0] : "";
            string reqPath = first.Length > 1 ? first[1].Split('?')[0] : "";
            string origin = "";
            int cl = 0;
            foreach (var line in lines.Skip(1)) {
                if (line.StartsWith("Origin:", StringComparison.OrdinalIgnoreCase))
                    origin = line["Origin:".Length..].Trim();
                else if (line.StartsWith("Content-Length:", StringComparison.OrdinalIgnoreCase))
                    int.TryParse(line["Content-Length:".Length..].Trim(), out cl);
            }
            if (!IsAllowedBridgeOrigin(origin)) {
                await WriteBridgeJsonAsync(stream, 403, Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"Origin not allowed\"}"), "", timeout.Token);
                return;
            }
            string allowOrigin = string.IsNullOrEmpty(origin) ? "*" : origin;
            if (method == "OPTIONS") {
                string preflight =
                    "HTTP/1.1 204 No Content\r\n" +
                    $"Access-Control-Allow-Origin: {allowOrigin}\r\n" +
                    "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n" +
                    "Access-Control-Allow-Headers: Content-Type\r\n" +
                    "Access-Control-Allow-Private-Network: true\r\n" +
                    "Access-Control-Max-Age: 600\r\n" +
                    "Connection: close\r\n\r\n";
                await stream.WriteAsync(Encoding.ASCII.GetBytes(preflight), timeout.Token);
                return;
            }

            if (method == "GET" && reqPath == "/api/vault/ping") {
                var obj = new JsonObject {
                    ["ok"] = true,
                    ["app"] = "LightScope",
                    ["port"] = BridgePortActive,
                    ["inboxDir"] = inboxDir,
                    ["queue"] = BuildQueueSnapshot()
                };
                await WriteBridgeJsonAsync(stream, 200, Encoding.UTF8.GetBytes(obj.ToJsonString()), allowOrigin, timeout.Token);
                return;
            }
            if (method == "GET" && reqPath == "/api/vault/queue") {
                var (st, body) = await QueueStatusAsync();
                await WriteBridgeJsonAsync(stream, st, body, allowOrigin, timeout.Token);
                return;
            }
            if (method == "POST" && cl > 0 && cl <= 16 * 1024 * 1024) {
                byte[] reqBody = new byte[cl];
                int bodyStart = headEnd + 4, have = Math.Min(cl, n - bodyStart);
                if (have > 0) Buffer.BlockCopy(header, bodyStart, reqBody, 0, have);
                while (have < cl) {
                    int r = await stream.ReadAsync(reqBody.AsMemory(have, cl - have), timeout.Token);
                    if (r == 0) break;
                    have += r;
                }
                if (reqPath == "/api/vault/stage-links") {
                    var (st, body) = await StageLinksAsync(reqBody, timeout.Token);
                    await WriteBridgeJsonAsync(stream, st, body, allowOrigin, timeout.Token);
                    return;
                }
                if (reqPath == "/api/vault/auto-collect") {
                    var (st, body) = await AutoCollectAsync(reqBody, timeout.Token);
                    await WriteBridgeJsonAsync(stream, st, body, allowOrigin, timeout.Token);
                    return;
                }
                if (reqPath == "/api/vault/sync-cookie") {
                    var (st, body) = await SaveCookiesAsync(reqBody, timeout.Token);
                    await WriteBridgeJsonAsync(stream, st, body, allowOrigin, timeout.Token);
                    return;
                }
                if (reqPath == "/api/vault/ingest-local") {
                    var (st, body) = await IngestLocalAsync(reqBody, timeout.Token);
                    await WriteBridgeJsonAsync(stream, st, body, allowOrigin, timeout.Token);
                    return;
                }
            }
            await WriteBridgeJsonAsync(stream, 404, Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"Not Found\"}"), allowOrigin, timeout.Token);
        } catch { }
    }

    static async Task WriteBridgeJsonAsync(NetworkStream stream, int status, byte[] body, string allowOrigin, CancellationToken ct) {
        string reason = status == 200 ? "OK" : status == 400 ? "Bad Request" : status == 403 ? "Forbidden" : "Error";
        string cors = string.IsNullOrEmpty(allowOrigin) ? ""
            : $"Access-Control-Allow-Origin: {allowOrigin}\r\nAccess-Control-Allow-Private-Network: true\r\n";
        string resp = $"HTTP/1.1 {status} {reason}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {body.Length}\r\n{cors}Cache-Control: no-store\r\nConnection: close\r\n\r\n";
        await stream.WriteAsync(Encoding.ASCII.GetBytes(resp), ct);
        await stream.WriteAsync(body, ct);
    }

    // ==================== 跨端导出（ZIP 迁移包 / 离线 HTML 画册 / 后期软件分类目录） ====================
    public async Task<(int status, byte[] body, string filename, string contentType)> ExportZipAsync(byte[] reqBody, CancellationToken ct) {
        var req = reqBody.Length > 0 ? JsonNode.Parse(reqBody)?.AsObject() : new JsonObject();
        string mode = (req?["mode"]?.GetValue<string>() ?? "backup").ToLowerInvariant(); // backup | html | folders
        string scope = (req?["scope"]?.GetValue<string>() ?? "all").ToLowerInvariant(); // all | collection | starred | ids
        string collection = (req?["collection"]?.GetValue<string>() ?? "").Trim();
        var idSet = req?["ids"]?.AsArray()?.Select(x => x?.GetValue<string>() ?? "").Where(x => !string.IsNullOrEmpty(x)).ToHashSet() ?? new HashSet<string>();

        JsonObject vaultSnapshot;
        await gate.WaitAsync(ct);
        try {
            vaultSnapshot = LoadVaultUnsafe().DeepClone().AsObject();
        } finally { gate.Release(); }

        var allItems = vaultSnapshot["items"]!.AsArray().Select(x => x?.AsObject()).Where(x => x != null).Cast<JsonObject>().ToList();
        var selectedItems = allItems.Where(it => scope switch {
            "collection" => string.Equals(it["collection"]?.GetValue<string>() ?? "", collection, StringComparison.OrdinalIgnoreCase),
            "starred" => it["starred"]?.GetValue<bool>() == true,
            "ids" => idSet.Contains(it["id"]?.GetValue<string>() ?? ""),
            _ => true
        }).ToList();

        if (selectedItems.Count == 0) {
            var (st, errBody) = Err(400, "当前筛选范围内没有可导出的收藏素材");
            return (st, errBody, "", "application/json; charset=utf-8");
        }

        var groupIds = selectedItems.Select(x => x["groupId"]?.GetValue<string>() ?? "").ToHashSet();
        var selectedGroups = vaultSnapshot["groups"]!.AsArray()
            .Select(x => x?.AsObject()).Where(g => g != null && groupIds.Contains(g["id"]?.GetValue<string>() ?? "")).Cast<JsonObject>().ToList();
        var selectedCollections = selectedItems.Select(x => x["collection"]?.GetValue<string>() ?? "")
            .Where(s => !string.IsNullOrWhiteSpace(s)).Distinct().ToList();

        var manifest = new JsonObject {
            ["format"] = "lightscope-vault-export",
            ["version"] = 1,
            ["mode"] = mode,
            ["exportedAt"] = DateTimeOffset.UtcNow.ToString("O"),
            ["collections"] = new JsonArray(selectedCollections.Select(c => (JsonNode)JsonValue.Create(c)!).ToArray()),
            ["groups"] = new JsonArray(selectedGroups.Select(g => g.DeepClone()).ToArray()),
            ["items"] = new JsonArray(selectedItems.Select(it => it.DeepClone()).ToArray())
        };

        using var ms = new MemoryStream();
        using (var zip = new ZipArchive(ms, ZipArchiveMode.Create, true)) {
            if (mode == "folders") {
                var csv = new StringBuilder();
                csv.AppendLine("文件名,合集,调色分类,光比分类,标题,作者,平台,星标,来源链接");
                int seq = 1;
                foreach (var it in selectedItems) {
                    string fn = it["file"]?.GetValue<string>() ?? "";
                    string full = Path.Combine(mediaDir, fn);
                    if (!File.Exists(full)) continue;
                    string colDir = SafePathPart(it["collection"]?.GetValue<string>(), "未分类合集");
                    string colorDir = SafePathPart(it["analysis"]?["colorCat"]?.GetValue<string>(), "未分析调色");
                    string lightCat = it["analysis"]?["lightCat"]?.GetValue<string>() ?? "";
                    string author = SafePathPart(it["author"]?.GetValue<string>(), "未知作者");
                    string title = SafePathPart(it["title"]?.GetValue<string>(), "素材");
                    string ext = Path.GetExtension(fn);
                    string entryPath = $"{colDir}/{colorDir}/{author}_{title}_{seq++:D3}{ext}";
                    var e = zip.CreateEntry(entryPath, CompressionLevel.NoCompression);
                    await using var es = e.Open();
                    await using var fs = File.OpenRead(full);
                    await fs.CopyToAsync(es, ct);
                    csv.AppendLine(string.Join(",", new[] {
                        entryPath, it["collection"]?.GetValue<string>() ?? "", it["analysis"]?["colorCat"]?.GetValue<string>() ?? "",
                        lightCat, it["title"]?.GetValue<string>() ?? "", it["author"]?.GetValue<string>() ?? "",
                        it["platform"]?.GetValue<string>() ?? "", (it["starred"]?.GetValue<bool>() == true) ? "是" : "否",
                        it["sourceUrl"]?.GetValue<string>() ?? ""
                    }.Select(CsvEscape)));
                }
                var csvEntry = zip.CreateEntry("index.csv", CompressionLevel.Optimal);
                await using (var s = csvEntry.Open()) {
                    var bom = Encoding.UTF8.GetPreamble();
                    await s.WriteAsync(bom, ct);
                    await s.WriteAsync(Encoding.UTF8.GetBytes(csv.ToString()), ct);
                }
                var jsonEntry = zip.CreateEntry("vault-export.json", CompressionLevel.Optimal);
                await using (var s = jsonEntry.Open())
                    await s.WriteAsync(Encoding.UTF8.GetBytes(manifest.ToJsonString(jsonOpts)), ct);
            } else {
                var jsonEntry = zip.CreateEntry("vault-export.json", CompressionLevel.Optimal);
                await using (var s = jsonEntry.Open())
                    await s.WriteAsync(Encoding.UTF8.GetBytes(manifest.ToJsonString(jsonOpts)), ct);

                var addedFiles = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach (var it in selectedItems) {
                    string fn = it["file"]?.GetValue<string>() ?? "";
                    if (string.IsNullOrEmpty(fn) || !addedFiles.Add(fn)) continue;
                    string full = Path.Combine(mediaDir, fn);
                    if (!File.Exists(full)) continue;
                    var e = zip.CreateEntry("media/" + fn, CompressionLevel.NoCompression);
                    await using var es = e.Open();
                    await using var fs = File.OpenRead(full);
                    await fs.CopyToAsync(es, ct);
                }

                if (mode == "html") {
                    var htmlEntry = zip.CreateEntry("index.html", CompressionLevel.Optimal);
                    await using var hs = htmlEntry.Open();
                    await hs.WriteAsync(Encoding.UTF8.GetBytes(BuildOfflineGalleryHtml(manifest)), ct);
                } else {
                    var readme = zip.CreateEntry("README.txt", CompressionLevel.Optimal);
                    await using var rs = readme.Open();
                    await rs.WriteAsync(Encoding.UTF8.GetBytes(
                        "LightScope 灵感收藏夹跨端迁移包\r\n" +
                        "1. 在另一台电脑打开 LightScope → 灵感收藏夹 → 点击「导入迁移包」，直接选择本 ZIP 即可增量去重合并。\r\n" +
                        "2. media/ 目录包含全部高清原图，vault-export.json 包含完整合集、光比/调色分类与来源链接。\r\n"), ct);
                }
            }
        }

        string tag = scope == "collection" && !string.IsNullOrEmpty(collection) ? SafePathPart(collection, "col") : scope;
        string suffix = mode == "html" ? "offline-gallery" : mode == "folders" ? "folders" : "vault-backup";
        string filename = $"LightScope-{suffix}-{tag}-{DateTime.Now:yyyyMMdd-HHmm}.zip";
        return (200, ms.ToArray(), filename, "application/zip");
    }

    // ==================== 跨端增量去重导入 ====================
    public async Task<(int status, byte[] body)> ImportZipAsync(byte[] reqBody, CancellationToken ct) {
        if (reqBody.Length < 22) return Err(400, "无效的 ZIP 迁移包");
        byte[] zipBytes = reqBody;
        // 兼容前端传 JSON { dataUrl / base64 } 或直接二进制 application/zip
        if (reqBody[0] == (byte)'{') {
            var req = JsonNode.Parse(reqBody)?.AsObject();
            string b64 = req?["base64"]?.GetValue<string>() ?? "";
            int comma = b64.IndexOf(',');
            if (comma >= 0) b64 = b64[(comma + 1)..];
            if (string.IsNullOrWhiteSpace(b64)) return Err(400, "缺少 ZIP 数据");
            zipBytes = Convert.FromBase64String(b64);
        }

        JsonObject? manifest = null;
        var mediaBlobs = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);
        try {
            using var ms = new MemoryStream(zipBytes);
            using var zip = new ZipArchive(ms, ZipArchiveMode.Read);
            var mEntry = zip.GetEntry("vault-export.json");
            if (mEntry == null) return Err(400, "ZIP 中未找到 vault-export.json（请确认是 LightScope 导出的迁移包）");
            using (var sr = new StreamReader(mEntry.Open(), Encoding.UTF8))
                manifest = JsonNode.Parse(await sr.ReadToEndAsync(ct))?.AsObject();
            foreach (var entry in zip.Entries) {
                if (!entry.FullName.StartsWith("media/", StringComparison.OrdinalIgnoreCase) || string.IsNullOrEmpty(entry.Name)) continue;
                using var ems = new MemoryStream();
                await using var es = entry.Open();
                await es.CopyToAsync(ems, ct);
                mediaBlobs[entry.Name] = ems.ToArray();
            }
        } catch (Exception e) {
            return Err(400, "解析 ZIP 迁移包失败：" + e.Message);
        }

        if (manifest == null || manifest["items"] is not JsonArray inItems)
            return Err(400, "迁移包元数据格式无效");

        int addedItems = 0, skippedItems = 0, addedGroups = 0, addedCollections = 0;

        await gate.WaitAsync(ct);
        try {
            var vault = LoadVaultUnsafe();
            var existingIds = vault["items"]!.AsArray().Select(x => x?["id"]?.GetValue<string>() ?? "").ToHashSet(StringComparer.OrdinalIgnoreCase);
            var existingGroupIds = vault["groups"]!.AsArray().Select(x => x?["id"]?.GetValue<string>() ?? "").ToHashSet(StringComparer.OrdinalIgnoreCase);
            var existingHashes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var it in vault["items"]!.AsArray()) {
                string fn = it?["file"]?.GetValue<string>() ?? "";
                string full = Path.Combine(mediaDir, fn);
                if (File.Exists(full)) {
                    try { existingHashes.Add(Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(full)))); } catch { }
                }
            }

            if (manifest["collections"] is JsonArray inCols) {
                var curCols = vault["collections"]!.AsArray();
                foreach (var c in inCols) {
                    string name = (c?.GetValue<string>() ?? "").Trim();
                    if (string.IsNullOrEmpty(name)) continue;
                    if (!curCols.Any(x => string.Equals(x?.GetValue<string>(), name, StringComparison.OrdinalIgnoreCase))) {
                        curCols.Add(name);
                        addedCollections++;
                    }
                }
            }

            var groupMap = new Dictionary<string, JsonObject>(StringComparer.OrdinalIgnoreCase);
            if (manifest["groups"] is JsonArray inGroups) {
                foreach (var g in inGroups) {
                    var go = g?.AsObject();
                    string gid = go?["id"]?.GetValue<string>() ?? "";
                    if (!string.IsNullOrEmpty(gid)) groupMap[gid] = go!;
                }
            }

            var itemsArr = vault["items"]!.AsArray();
            var groupsArr = vault["groups"]!.AsArray();

            foreach (var node in inItems) {
                var it = node?.AsObject();
                if (it == null) continue;
                string id = it["id"]?.GetValue<string>() ?? ("i_" + NewId());
                string fn = it["file"]?.GetValue<string>() ?? "";
                if (!mediaBlobs.TryGetValue(fn, out var bytes) || bytes.Length == 0) {
                    skippedItems++;
                    continue;
                }
                string hash = Convert.ToHexString(SHA256.HashData(bytes));
                if (existingIds.Contains(id) || existingHashes.Contains(hash)) {
                    skippedItems++;
                    continue;
                }
                string ext = Path.GetExtension(fn).ToLowerInvariant();
                if (ext is not (".jpg" or ".jpeg" or ".png" or ".webp")) ext = ".jpg";
                string destFile = id + ext;
                if (File.Exists(Path.Combine(mediaDir, destFile))) {
                    id = "i_" + NewId();
                    destFile = id + ext;
                }
                await File.WriteAllBytesAsync(Path.Combine(mediaDir, destFile), bytes, ct);
                var clone = it.DeepClone().AsObject();
                clone["id"] = id;
                clone["file"] = destFile;
                itemsArr.Insert(0, clone);
                existingIds.Add(id);
                existingHashes.Add(hash);
                addedItems++;

                string gid = clone["groupId"]?.GetValue<string>() ?? "";
                if (!string.IsNullOrEmpty(gid) && !existingGroupIds.Contains(gid)) {
                    if (groupMap.TryGetValue(gid, out var gObj)) {
                        groupsArr.Insert(0, gObj.DeepClone());
                    } else {
                        UpsertGroupUnsafe(vault, gid, clone["title"]?.GetValue<string>() ?? "导入灵感",
                            clone["author"]?.GetValue<string>() ?? "未知作者", clone["platform"]?.GetValue<string>() ?? "local",
                            clone["sourceUrl"]?.GetValue<string>() ?? "", clone["collection"]?.GetValue<string>() ?? "",
                            clone["createdAt"]?.GetValue<long>() ?? DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), 1);
                    }
                    existingGroupIds.Add(gid);
                    addedGroups++;
                }
            }

            SaveVaultUnsafe(vault);
        } finally { gate.Release(); }

        var resp = new JsonObject {
            ["ok"] = true,
            ["addedItems"] = addedItems,
            ["skippedItems"] = skippedItems,
            ["addedGroups"] = addedGroups,
            ["addedCollections"] = addedCollections
        };
        return (200, Encoding.UTF8.GetBytes(resp.ToJsonString()));
    }

    static string SafePathPart(string? raw, string fallback) {
        string s = (raw ?? "").Trim();
        if (string.IsNullOrEmpty(s)) return fallback;
        s = Regex.Replace(s, @"[\\/:*?""<>|\r\n\t]+", "_").Trim('.', ' ', '_');
        if (s.Length > 48) s = s[..48].Trim();
        return string.IsNullOrEmpty(s) ? fallback : s;
    }

    static string CsvEscape(string s) => "\"" + s.Replace("\"", "\"\"") + "\"";

    static string BuildOfflineGalleryHtml(JsonObject manifest) {
        string json = manifest.ToJsonString().Replace("</", "<\\/");
        return $$"""
<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>LightScope 离线灵感画册</title>
<style>
  :root{--bg:#0f131a;--card:#171d27;--line:#273244;--ink:#eaf1fb;--muted:#8fa2bd;--accent:#4ea1ff}
  *{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
  header{position:sticky;top:0;z-index:5;background:rgba(15,19,26,.92);backdrop-filter:blur(8px);border-bottom:1px solid var(--line);padding:12px 16px;display:flex;flex-wrap:wrap;gap:10px;align-items:center}
  header h1{font-size:16px;margin:0 8px 0 0}
  input,select{background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:8px;padding:6px 10px;font:inherit}
  .meta{margin-left:auto;color:var(--muted);font-size:12px}
  main{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:14px;padding:16px}
  .card{background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden;display:flex;flex-direction:column;cursor:pointer}
  .card img{width:100%;aspect-ratio:4/5;object-fit:cover;background:#090c11;display:block}
  .info{padding:10px}.title{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .sub{color:var(--muted);font-size:12px;margin-top:4px;display:flex;gap:6px;flex-wrap:wrap}
  .tag{background:#222c3c;color:#c7d8ef;padding:2px 6px;border-radius:999px;font-size:11px}
  dialog{background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:14px;max-width:94vw;max-height:92vh;padding:14px}
  dialog::backdrop{background:rgba(0,0,0,.78)}
  .viewer img{max-width:88vw;max-height:74vh;display:block;margin:0 auto;border-radius:8px}
  .vbar{display:flex;gap:10px;align-items:center;justify-content:space-between;margin-top:10px;flex-wrap:wrap}
  a.btn,button.btn{background:var(--accent);color:#081220;border:0;border-radius:8px;padding:6px 12px;font-weight:600;text-decoration:none;cursor:pointer}
</style>
</head>
<body>
<header>
  <h1>LightScope 离线灵感画册</h1>
  <input id="q" placeholder="搜索标题 / 作者 / 合集…">
  <select id="col"><option value="">全部合集</option></select>
  <select id="color"><option value="">全部色调</option></select>
  <select id="light"><option value="">全部光比</option></select>
  <span class="meta" id="stat"></span>
</header>
<main id="grid"></main>
<dialog id="dlg"><div class="viewer"><img id="vimg"><div class="vbar"><div id="vmeta"></div><div><a id="vlink" class="btn" target="_blank" rel="noopener">打开原帖</a> <button class="btn" onclick="dlg.close()">关闭</button></div></div></div></dialog>
<script>
const DATA = {{json}};
const items = DATA.items || [];
const uniq = fn => [...new Set(items.map(fn).filter(Boolean))];
for (const [id, list] of [['col', uniq(x=>x.collection)], ['color', uniq(x=>x.analysis?.colorCat)], ['light', uniq(x=>x.analysis?.lightCat)]]) {
  const el = document.getElementById(id);
  for (const v of list) { const o = document.createElement('option'); o.value = o.textContent = v; el.appendChild(o); }
}
function render() {
  const kw = q.value.trim().toLowerCase(), fc = col.value, fcl = color.value, fl = light.value;
  const list = items.filter(it =>
    (!fc || it.collection === fc) && (!fcl || it.analysis?.colorCat === fcl) && (!fl || it.analysis?.lightCat === fl) &&
    (!kw || `${it.title||''} ${it.author||''} ${it.collection||''}`.toLowerCase().includes(kw))
  );
  stat.textContent = `显示 ${list.length} / ${items.length} 张`;
  grid.innerHTML = list.map((it, idx) => `<article class="card" data-i="${idx}"><img loading="lazy" src="media/${encodeURIComponent(it.file)}"><div class="info"><div class="title">${(it.title||'').replace(/</g,'&lt;')}</div><div class="sub">${it.collection?`<span class="tag">${it.collection}</span>`:''}${it.analysis?.colorCat?`<span class="tag">${it.analysis.colorCat}</span>`:''}${it.analysis?.lightCat?`<span class="tag">${it.analysis.lightCat}</span>`:''}<span>${it.author||''}</span></div></div></article>`).join('');
  grid.onclick = e => {
    const card = e.target.closest('.card'); if (!card) return;
    const it = list[+card.dataset.i];
    vimg.src = 'media/' + encodeURIComponent(it.file);
    vmeta.textContent = `${it.title||''} · ${it.author||''} ${it.collection?'· '+it.collection:''}`;
    vlink.style.display = it.sourceUrl ? '' : 'none';
    vlink.href = it.sourceUrl || '#';
    dlg.showModal();
  };
}
q.oninput = col.onchange = color.onchange = light.onchange = render;
render();
</script>
</body>
</html>
""";
    }
}
