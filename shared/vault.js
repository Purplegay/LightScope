/* LightScope · 灵感收藏夹（Inspiration Vault）
 * 结合摄影光比分析、调色整合、作者聚合与同组叠卡（参考 QQMediaCleaner 归类体验）
 * 支持小红书 / B站 / 抖音链接解析、浏览器 Cookie 登录态与视频关键帧提取。
 */
const inspirationVault = (() => {
  const LIGHT_CATS = [
    '戏剧硬光 · 高光比',
    '伦勃朗 · 侧逆轮廓',
    '柔和漫射 · 中低光比',
    '高调明亮 · 白棚',
    '低调暗调 · 情绪',
    '彩光霓虹 · 洗墙'
  ];
  const COLOR_CATS = [
    '暖金电影感',
    '冷青赛博',
    '青橙冷暖分离',
    '莫兰迪 · 柔和胶片',
    '高饱和浓郁',
    '黑白 · 极简低彩'
  ];
  const PLAT_LABELS = { xhs: '小红书', bilibili: 'B站', douyin: '抖音', local: '本地', web: '网页' };

  let state = {
    loaded: false,
    items: [],
    groups: [],
    collections: [],
    cookies: {},
    ffmpeg: false,
    viewMode: 'groups', // 'groups' | 'expanded' | 'all' | 'starred'
    expandedGroup: null,
    lightboxId: null,
    filterType: 'all', // 'all' | 'light' | 'color' | 'author' | 'collection'
    filterValue: '',
    historyRange: 'all', // 'all' | 'today' | '7d' | '30d' | 'older'
    platformFilter: 'all', // 'all' | 'xhs' | 'bilibili' | 'douyin' | 'local' | 'web'
    sortOrder: 'newest', // 'newest' | 'oldest' | 'ratio'
    linkFilter: 'all', // 'all' | 'pending' | 'failed' | 'done'
    hideExistingLinks: false,
    search: '',
    busy: false,
    showCookies: false,
    showAuto: false,
    showTransfer: false,
    showAllAuthors: false,
    bridgePort: 0,
    inboxDir: '',
    queue: null,
    links: [],
    selectedLinks: new Set(),
    exportScope: 'all',
    statusText: '',
    preview: null // { token, platform, title, author, sourceUrl, warning, candidates, selected: Set }
  };
  let dialogEl = null;
  let queueTimer = null;
  let lastQueueDone = 0;

  function apiBase() {
    if (location.protocol !== 'http:' && location.protocol !== 'https:') return null;
    return location.pathname.replace(/\/$/, '') + '/api/vault/';
  }
  function available() { return !!apiBase(); }
  function mediaUrl(file) { return apiBase() ? apiBase() + 'media/' + encodeURIComponent(file) : ''; }
  function stagingUrl(token, file) { return apiBase() ? apiBase() + 'staging/' + encodeURIComponent(token) + '/' + encodeURIComponent(file) : ''; }

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  }

  // ==================== 摄影光比与调色自动归类引擎 ====================
  function classifyImageData(imgData) {
    const w = imgData.width, h = imgData.height, d = imgData.data;
    const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 14000)));
    const lums = [];
    let sumL = 0, darkCnt = 0, hiCnt = 0, satSum = 0, vividCnt = 0, n = 0;
    let hiR = 0, hiG = 0, hiB = 0, hiN = 0;
    let shR = 0, shG = 0, shB = 0, shN = 0;
    let leftL = 0, rightL = 0, sideN = 0;
    let neonPx = 0;
    const hueBins = new Float32Array(12);
    const binRgb = Array.from({ length: 12 }, () => [0, 0, 0, 0]);

    for (let y = 0; y < h; y += step) {
      for (let x = 0; x < w; x += step) {
        const i = (y * w + x) * 4;
        const r = d[i], g = d[i + 1], b = d[i + 2];
        const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        lums.push(l);
        sumL += l;
        if (l < 52) { darkCnt++; shR += r; shG += g; shB += b; shN++; }
        if (l > 196) { hiCnt++; hiR += r; hiG += g; hiB += b; hiN++; }
        if (x < w * 0.35) { leftL += l; sideN++; }
        else if (x > w * 0.65) { rightL += l; }

        const mx = Math.max(r, g, b), mn = Math.min(r, g, b), delta = mx - mn;
        const sat = mx > 0 ? delta / mx : 0;
        satSum += sat;
        if (sat > 0.45 && mx > 65) vividCnt++;
        // 区分人造霓虹/彩光（品红/紫/青绿或暗调高饱和蓝）与自然晴朗蓝天（高亮度纯蓝）
        const isMagentaNeon = r > 150 && b > 120 && g < 110;
        const isCyanNeon = g > 140 && b > 150 && r < 70;
        const isDarkBlueNeon = b > r * 1.35 && l < 120;
        if (sat > 0.62 && mx > 110 && (isMagentaNeon || isCyanNeon || isDarkBlueNeon)) neonPx++;

        if (sat > 0.16 && mx > 35) {
          let hue = 0;
          if (delta > 0) {
            if (mx === r) hue = ((g - b) / delta + (g < b ? 6 : 0)) * 60;
            else if (mx === g) hue = ((b - r) / delta + 2) * 60;
            else hue = ((r - g) / delta + 4) * 60;
          }
          const bi = Math.floor(hue / 30) % 12;
          hueBins[bi] += sat;
          binRgb[bi][0] += r; binRgb[bi][1] += g; binRgb[bi][2] += b; binRgb[bi][3]++;
        }
        n++;
      }
    }
    lums.sort((a, b) => a - b);
    const p10 = lums[Math.floor(lums.length * 0.10)] || 1;
    const p50 = lums[Math.floor(lums.length * 0.50)] || 128;
    const p90 = lums[Math.floor(lums.length * 0.90)] || 240;
    const avgL = sumL / Math.max(1, n);
    const shadowPct = darkCnt / Math.max(1, n);
    const hiPct = hiCnt / Math.max(1, n);
    const satMean = satSum / Math.max(1, n);
    const vividPct = vividCnt / Math.max(1, n);
    const neonPct = neonPx / Math.max(1, n);
    const ratioVal = +(Math.min(16, Math.max(1.1, (p90 + 10) / (p10 + 10)))).toFixed(1);
    const lrDiff = Math.abs(leftL - rightL) / Math.max(1, sideN);

    // 1. 光比分析归类
    let lightCat = '柔和漫射 · 中低光比';
    if (neonPct > 0.085 && avgL < 145) lightCat = '彩光霓虹 · 洗墙';
    else if (avgL > 165 && shadowPct < 0.10) lightCat = '高调明亮 · 白棚';
    else if (avgL < 86 && shadowPct > 0.44) lightCat = '低调暗调 · 情绪';
    else if (ratioVal >= 5.2 && (p90 - p10) > 155) lightCat = '戏剧硬光 · 高光比';
    else if (lrDiff > 24 && ratioVal >= 2.8) lightCat = '伦勃朗 · 侧逆轮廓';

    // 2. 调色整合归类
    const hiWarm = hiN ? ((hiR - hiB) / hiN) : 0;
    const shWarm = shN ? ((shR - shB) / shN) : 0;
    const overallWarm = (hiWarm + shWarm) * 0.5;
    let colorCat = '莫兰迪 · 柔和胶片';
    if (satMean < 0.11 && vividPct < 0.03) colorCat = '黑白 · 极简低彩';
    else if (hiWarm > 10 && shWarm < -6) colorCat = '青橙冷暖分离';
    else if (overallWarm < -10 || (hiWarm < -8 && shWarm < -8)) colorCat = '冷青赛博';
    else if (satMean > 0.36 && vividPct > 0.30) colorCat = '高饱和浓郁';
    else if (overallWarm > 12 || hiWarm > 14) colorCat = '暖金电影感';

    // 3. 提取 4 个代表主色 HEX
    const palette = binRgb
      .map((c, idx) => ({ w: hueBins[idx], c }))
      .filter(x => x.c[3] > 0)
      .sort((a, b) => b.w - a.w)
      .slice(0, 4)
      .map(({ c }) => '#' + [0, 1, 2].map(k => Math.round(c[k] / c[3]).toString(16).padStart(2, '0')).join(''));
    while (palette.length < 4) {
      const g = Math.round(clamp(p10 + (p90 - p10) * (palette.length / 3), 20, 235));
      palette.push('#' + g.toString(16).padStart(2, '0').repeat(3));
    }

    return {
      lightCat,
      colorCat,
      ratio: ratioVal + ':1',
      ratioNum: ratioVal,
      avgLuma: Math.round(avgL),
      shadowPct: Math.round(shadowPct * 100),
      hiPct: Math.round(hiPct * 100),
      satPct: Math.round(satMean * 100),
      palette
    };
  }

  async function analyzeUrl(url) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = url;
    await img.decode();
    const s = Math.min(1, 360 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * s));
    c.height = Math.max(1, Math.round(img.naturalHeight * s));
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0, c.width, c.height);
    const data = ctx.getImageData(0, 0, c.width, c.height);
    c.width = 1;
    return classifyImageData(data);
  }

  async function ensureAnalyzed(items) {
    const base = apiBase();
    if (!base) return;
    let updated = false;
    for (const it of items) {
      if (it.analysis && it.analysis.lightCat && it.analysis.colorCat) continue;
      try {
        const a = await analyzeUrl(mediaUrl(it.file));
        it.analysis = a;
        updated = true;
        fetch(base + 'update-analysis', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: it.id, analysis: a })
        }).catch(() => {});
      } catch {}
    }
    if (updated && dialogEl?.open) render();
  }

  // ==================== 数据同步与操作 ====================
  async function loadList() {
    const base = apiBase();
    if (!base) return;
    const r = await fetch(base + 'list', { cache: 'no-store' });
    if (!r.ok) throw Error('加载灵感收藏夹失败');
    const data = await r.json();
    state.items = data.items || [];
    state.groups = data.groups || [];
    state.collections = data.collections || [];
    state.cookies = data.cookies || {};
    state.ffmpeg = !!data.ffmpeg;
    state.bridgePort = data.bridgePort || 0;
    state.inboxDir = data.inboxDir || '';
    state.queue = data.queue || null;
    state.links = data.links || [];
    if (state.queue) lastQueueDone = state.queue.done || 0;
    state.loaded = true;
    updateHeaderBadge();
    if (dialogEl?.open) render();
    // 后台补全未分析项的光比/调色分类
    ensureAnalyzed(state.items);
  }

  async function pollQueue() {
    if (!available() || !dialogEl?.open) return;
    try {
      const r = await fetch(apiBase() + 'links', { cache: 'no-store' });
      if (!r.ok) return;
      const res = await r.json();
      if (!res.ok) return;
      const prevDone = lastQueueDone;
      const prevCount = state.links.length;
      state.links = res.links || [];
      if (res.queue) {
        state.queue = res.queue;
        lastQueueDone = res.queue.done || 0;
      }
      if (lastQueueDone > prevDone) {
        await loadList();
      } else if (state.showAuto || state.links.length !== prevCount) {
        render();
      }
    } catch {}
  }

  function startQueuePolling() {
    if (queueTimer) return;
    queueTimer = setInterval(pollQueue, 2500);
  }

  function stopQueuePolling() {
    if (queueTimer) { clearInterval(queueTimer); queueTimer = null; }
  }

  async function submitBatchAuto() {
    const txtEl = dialogEl.querySelector('#vaultBatchText');
    const colEl = dialogEl.querySelector('#vaultBatchCol');
    const text = (txtEl?.value || '').trim();
    const collection = (colEl?.value || '').trim();
    if (!text) { toast('请先粘贴包含分享链接的多行文本或口令'); return; }
    state.busy = true;
    render();
    try {
      const r = await fetch(apiBase() + 'stage-links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, collection })
      });
      const res = await r.json();
      if (!r.ok || !res.ok) throw Error(res.error || '提取链接失败');
      state.links = res.links || state.links;
      state.queue = res.queue || state.queue;
      if (txtEl) txtEl.value = '';
      toast(`已提取 ${res.added} 条新链接到列表（跳过重复 ${res.skipped} 条）`);
      render();
    } catch (e) {
      toast('提取失败：' + e.message);
    } finally {
      state.busy = false;
      render();
    }
  }

  async function parseLinks(payload) {
    try {
      const r = await fetch(apiBase() + 'parse-links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const res = await r.json();
      if (!r.ok || !res.ok) throw Error(res.error || '启动解析失败');
      state.links = res.links || state.links;
      state.queue = res.queue || state.queue;
      toast(`已加入解析队列：${res.queued} 条，正在逐条解析…`);
      render();
    } catch (e) {
      toast(e.message);
    }
  }

  async function removeLinks(payload) {
    try {
      const r = await fetch(apiBase() + 'remove-links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const res = await r.json();
      if (res.ok) {
        state.links = res.links || [];
        const alive = new Set(state.links.map(x => x.id));
        state.selectedLinks = new Set([...state.selectedLinks].filter(id => alive.has(id)));
        render();
      }
    } catch (e) { toast(e.message); }
  }

  async function previewLinkById(id) {
    const item = state.links.find(x => x.id === id);
    if (!item?.url) return;
    const inp = dialogEl.querySelector('#vaultUrlInput');
    if (inp) inp.value = item.url;
    state.showAuto = false;
    await ingestUrl();
  }

  async function queueAction(action) {
    try {
      const r = await fetch(apiBase() + 'queue-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action })
      });
      const res = await r.json();
      if (res.ok) {
        state.queue = res.queue || state.queue;
        const msgMap = {
          'retry-failed': `已重新入队 ${res.retried || 0} 条失败项`,
          'pause': '已暂停解析队列（当前条目完成后停止）',
          'resume': '已恢复继续解析',
          'stop': '已停止队列，剩余条目已复位为待解析'
        };
        toast(msgMap[action] || '已清空队列日志');
        if (action === 'stop') await pollQueue();
        render();
      }
    } catch (e) { toast(e.message); }
  }

  async function exportVault(mode) {
    if (!state.items.length) { toast('收藏夹暂无可导出的素材'); return; }
    const scopeSel = dialogEl.querySelector('#vaultExportScope')?.value || state.exportScope || 'all';
    state.exportScope = scopeSel;
    const payload = { mode, scope: scopeSel };
    if (scopeSel === 'filtered') {
      payload.scope = 'ids';
      payload.ids = filteredItems().map(x => x.id);
      if (!payload.ids.length) { toast('当前筛选结果为空'); return; }
    } else if (scopeSel === 'collection') {
      const col = state.filterType === 'collection' ? state.filterValue : (state.collections[0] || '');
      if (!col) { toast('请先在左侧选择一个合集'); return; }
      payload.collection = col;
    }
    state.busy = true;
    state.statusText = '正在打包跨端导出文件…';
    render();
    try {
      const r = await fetch(apiBase() + 'export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!r.ok) {
        const err = await r.json().catch(() => ({}));
        throw Error(err.error || '导出失败');
      }
      const blob = await r.blob();
      const cd = r.headers.get('Content-Disposition') || '';
      const m = cd.match(/filename\*=UTF-8''([^;]+)/i);
      const fname = m ? decodeURIComponent(m[1]) : `LightScope-${mode}.zip`;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = fname;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      state.statusText = `已导出：${fname}（${(blob.size / 1048576).toFixed(2)} MB）`;
      toast('导出完成：' + fname);
    } catch (e) {
      toast('导出失败：' + e.message);
      state.statusText = '导出失败：' + e.message;
    } finally {
      state.busy = false;
      render();
    }
  }

  async function importVaultZip(files) {
    const file = files?.[0];
    if (!file) return;
    state.busy = true;
    state.statusText = `正在导入迁移包 ${file.name}（自动按哈希去重合并）…`;
    render();
    try {
      const buf = await file.arrayBuffer();
      const r = await fetch(apiBase() + 'import-zip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip' },
        body: buf
      });
      const res = await r.json();
      if (!r.ok || !res.ok) throw Error(res.error || '导入失败');
      await loadList();
      state.statusText = `导入完成：新增 ${res.addedItems} 张素材（${res.addedGroups} 组），跳过重复 ${res.skippedItems} 张`;
      toast(`导入完成：新增 ${res.addedItems} 张，跳过重复 ${res.skippedItems} 张`);
    } catch (e) {
      toast('导入失败：' + e.message);
      state.statusText = '导入失败：' + e.message;
    } finally {
      state.busy = false;
      render();
    }
  }

  function updateHeaderBadge() {
    const badge = document.getElementById('vaultCount');
    if (badge) {
      badge.textContent = state.items.length ? String(state.items.length) : '';
      badge.hidden = !state.items.length;
    }
  }

  async function ingestUrl() {
    const inp = dialogEl.querySelector('#vaultUrlInput');
    const url = (inp?.value || '').trim();
    if (!url) { toast('请先粘贴小红书 / B站 / 抖音 / 视频直链或网页链接'); return; }
    state.busy = true;
    state.statusText = '正在解析链接并提取候选图片 / 视频关键帧…';
    render();
    try {
      const r = await fetch(apiBase() + 'preview-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, maxFrames: 8 })
      });
      const res = await r.json();
      if (!r.ok || !res.ok) throw Error(res.error || '解析失败');
      if (inp) inp.value = '';
      const cands = res.candidates || [];
      state.preview = {
        token: res.token,
        platform: res.platform || 'web',
        title: res.title || '网络灵感',
        author: res.author || '未知作者',
        sourceUrl: res.sourceUrl || '',
        warning: res.warning || '',
        candidates: cands,
        selected: new Set(cands.map(c => c.file))
      };
      state.statusText = `已提取 ${cands.length} 张候选素材，请勾选要保留的图/帧后点「确认收录」` + (res.warning ? ` · ${res.warning}` : '');
      toast(`解析完成：共 ${cands.length} 张，请勾选收藏`);
    } catch (e) {
      state.statusText = '解析提示：' + e.message;
      toast(e.message);
    } finally {
      state.busy = false;
      render();
    }
  }

  async function ingestFolderFiles(fileList) {
    if (!fileList || !fileList.length) return;
    const mediaFiles = Array.from(fileList).filter(f => /\.(jpe?g|png|webp|mp4|mov|webm|mkv|m4v)$/i.test(f.name));
    if (!mediaFiles.length) { toast('所选文件夹中未找到图片或视频文件'); return; }

    // 按子目录聚组，顶层文件夹名作为默认合集名
    const firstRel = (mediaFiles[0].webkitRelativePath || '').replace(/\\/g, '/');
    const rootFolder = firstRel.includes('/') ? firstRel.split('/')[0] : '本地文件夹';
    const byFolder = new Map();
    for (const f of mediaFiles) {
      const rel = (f.webkitRelativePath || f.name).replace(/\\/g, '/');
      const parts = rel.split('/');
      const groupName = parts.length >= 3 ? parts[parts.length - 2] : rootFolder;
      if (!byFolder.has(groupName)) byFolder.set(groupName, []);
      byFolder.get(groupName).push(f);
    }

    const authorInp = dialogEl.querySelector('#vaultAuthorInput');
    const author = (authorInp?.value || '').trim() || rootFolder;
    state.busy = true;
    let done = 0, addedTotal = 0;
    const total = mediaFiles.length;
    render();
    try {
      for (const [groupName, list] of byFolder.entries()) {
        let groupId = '';
        // 每批 6 个文件分批入库，避免大文件夹内存峰值
        for (let i = 0; i < list.length; i += 6) {
          const chunk = list.slice(i, i + 6);
          state.statusText = `正在导入文件夹「${rootFolder}」(${done}/${total}) · ${groupName}…`;
          render();
          const files = [];
          for (const f of chunk) {
            const dataUrl = await new Promise((res, rej) => {
              const fr = new FileReader();
              fr.onload = () => res(fr.result);
              fr.onerror = rej;
              fr.readAsDataURL(f);
            });
            files.push({ name: f.name, dataUrl });
            done++;
          }
          const r = await fetch(apiBase() + 'ingest-local', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: groupName,
              author,
              platform: 'local',
              collection: rootFolder,
              groupId: groupId || undefined,
              files
            })
          });
          const res = await r.json();
          if (r.ok && res.ok) {
            if (!groupId && res.groupId) groupId = res.groupId;
            addedTotal += (res.added || files.length);
          }
        }
      }
      await loadList();
      state.statusText = `已导入文件夹「${rootFolder}」共 ${addedTotal} 份素材（已按子目录聚组）`;
      toast(`文件夹导入完成：共 ${addedTotal} 份素材`);
    } catch (e) {
      toast('导入文件夹失败：' + e.message);
      state.statusText = '导入失败：' + e.message;
    } finally {
      state.busy = false;
      render();
    }
  }

  async function ingestLocalFiles(fileList) {
    if (!fileList || !fileList.length) return;
    const authorInp = dialogEl?.querySelector('#vaultAuthorInput');
    state.busy = true;
    state.statusText = `正在提取 ${fileList.length} 个本地文件（视频将自动抽取关键帧供勾选）…`;
    if (dialogEl?.open) render();
    try {
      const files = [];
      for (const f of Array.from(fileList).slice(0, 12)) {
        const dataUrl = await new Promise((res, rej) => {
          const fr = new FileReader();
          fr.onload = () => res(fr.result);
          fr.onerror = rej;
          fr.readAsDataURL(f);
        });
        files.push({ name: f.name, dataUrl });
      }
      const title = fileList.length === 1 ? fileList[0].name.replace(/\.[^.]+$/, '') : `${fileList[0].name.replace(/\.[^.]+$/, '')} 等 ${fileList.length} 项`;
      const r = await fetch(apiBase() + 'preview-local', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          author: (authorInp?.value || '').trim() || '本地收藏',
          maxFrames: 8,
          files
        })
      });
      const res = await r.json();
      if (!r.ok || !res.ok) throw Error(res.error || '导入失败');
      const cands = res.candidates || [];
      state.preview = {
        token: res.token,
        platform: 'local',
        title: res.title || title,
        author: res.author || '本地收藏',
        sourceUrl: '',
        warning: '',
        candidates: cands,
        selected: new Set(cands.map(c => c.file))
      };
      state.statusText = `已提取 ${cands.length} 张候选图/关键帧，请勾选后确认收录`;
      toast(`已提取 ${cands.length} 张候选图，请勾选`);
    } catch (e) {
      state.statusText = '导入失败：' + e.message;
      toast(e.message);
    } finally {
      state.busy = false;
      if (dialogEl?.open) render();
    }
  }

  async function commitPreview(cancel = false) {
    const pv = state.preview;
    if (!pv) return;
    const titleEl = dialogEl?.querySelector('#pvTitle');
    const authorEl = dialogEl?.querySelector('#pvAuthor');
    const colEl = dialogEl?.querySelector('#pvCol');
    if (titleEl) pv.title = titleEl.value.trim() || pv.title;
    if (authorEl) pv.author = authorEl.value.trim() || pv.author;
    if (!cancel && pv.selected.size === 0) { toast('请至少勾选一张图片或视频关键帧'); return; }
    state.busy = true;
    render();
    try {
      const r = await fetch(apiBase() + 'commit-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: pv.token,
          cancel,
          title: pv.title,
          author: pv.author,
          collection: colEl?.value || '',
          selected: [...pv.selected]
        })
      });
      const res = await r.json();
      if (!r.ok || !res.ok) throw Error(res.error || '操作失败');
      state.preview = null;
      if (cancel) {
        state.statusText = '已取消本次预览并清理临时文件';
      } else {
        state.statusText = `已收录「${res.title}」共 ${res.added} 张，正在自动归类光比与调色…`;
        await loadList();
        toast(`已收录 ${res.added} 张灵感素材`);
      }
    } catch (e) {
      toast(e.message);
    } finally {
      state.busy = false;
      render();
    }
  }

  async function saveCurrentPhoto() {
    if (!available()) { toast('灵感收藏夹需在桌面版（LightScope.exe）中使用'); return; }
    const cur = photos?.[active];
    if (!cur?.img) { toast('当前没有可收藏的照片'); return; }
    try {
      const c = document.createElement('canvas');
      c.width = cur.img.width; c.height = cur.img.height;
      c.getContext('2d').putImageData(cur.img, 0, 0);
      const dataUrl = c.toDataURL('image/jpeg', 0.92);
      const analysis = classifyImageData(cur.img);
      const r = await fetch(apiBase() + 'ingest-local', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: cur.name || '当前照片',
          author: '当前工作区',
          platform: 'local',
          files: [{ name: (cur.name || 'photo') + '.jpg', dataUrl, analysis }]
        })
      });
      const res = await r.json();
      if (!r.ok || !res.ok) throw Error(res.error || '保存失败');
      await loadList();
      toast(`已收入收藏夹：${analysis.lightCat} · ${analysis.colorCat}`);
    } catch (e) {
      toast('收藏失败：' + e.message);
    }
  }

  async function saveCookies() {
    const payload = {};
    for (const p of ['xhs', 'bilibili', 'douyin']) {
      const el = dialogEl.querySelector('#ck_' + p);
      if (el && el.value.trim()) payload[p] = el.value.trim();
    }
    if (!Object.keys(payload).length) { toast('请先粘贴需要更新的平台 Cookie'); return; }
    const r = await fetch(apiBase() + 'cookies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const res = await r.json();
    if (!r.ok || !res.ok) { toast(res.error || '保存失败'); return; }
    state.cookies = res.cookies || {};
    for (const p of ['xhs', 'bilibili', 'douyin']) {
      const el = dialogEl.querySelector('#ck_' + p);
      if (el) el.value = '';
    }
    toast('已安全保存至本机（仅用于桌面端本地解析）');
    render();
  }

  async function clearCookie(plat) {
    const r = await fetch(apiBase() + 'cookies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [plat]: '' })
    });
    const res = await r.json();
    if (res.ok) { state.cookies = res.cookies || {}; toast('已清除 ' + (PLAT_LABELS[plat] || plat) + ' Cookie'); render(); }
  }

  async function sendToStudio(items, asReference = false) {
    if (!items.length) return;
    toast(`正在载入 ${items.length} 张素材到${asReference ? '仿色参考 B' : '布光拆解'}…`);
    try {
      const batch = [];
      const limit = asReference ? 900 : 1600;
      for (const it of items.slice(0, 12)) {
        const resp = await fetch(mediaUrl(it.file));
        const blob = await resp.blob();
        const file = new File([blob], (it.title || it.id) + '.jpg', { type: blob.type || 'image/jpeg' });
        batch.push(await decode(file, limit));
      }
      if (!batch.length) throw Error('未能解码图片');
      dialogEl.close();
      if (asReference) {
        setRefs(batch);
        change(4);
        toast(`已将 ${batch.length} 张灵感设为仿色参考 B`);
      } else {
        const keep = photos.filter(f => !f.demo);
        photos = keep.concat(batch);
        loadStudy(keep.length, { lighting: true });
        change(6);
        toast(`已送入布光拆解：${items[0].title || '灵感素材'}`);
      }
    } catch (e) {
      toast('载入失败：' + e.message);
    }
  }

  async function toggleStar(item) {
    const next = !item.starred;
    item.starred = next;
    render();
    await fetch(apiBase() + 'update-meta', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: item.id, starred: next })
    });
  }

  async function clearVaultGallery() {
    const cur = filteredItems();
    const isFiltered = cur.length < state.items.length;
    if (!cur.length) { toast('当前没有可清空的收藏素材'); return; }
    const tip = isFiltered
      ? `确定清空当前筛选出的 ${cur.length} 张素材？（共 ${state.items.length} 张，未筛选到的会保留；此操作会删除对应本地图片）`
      : `确定清空整个灵感收藏夹的全部 ${state.items.length} 张素材？（此操作不可恢复，建议先导出跨端迁移包备份）`;
    if (!confirm(tip)) return;
    state.busy = true;
    state.statusText = `正在清空 ${cur.length} 张收藏素材…`;
    render();
    try {
      const payload = isFiltered ? { ids: cur.map(x => x.id) } : { clearAll: true };
      const r = await fetch(apiBase() + 'delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const res = await r.json().catch(() => ({}));
      // 兼容尚未重启的旧版后端：若单次 clearAll/ids 未生效，则自动按组/单条逐批删除
      if (!r.ok || !res.ok || (res.removed || 0) === 0) {
        if (!isFiltered) {
          const gids = [...new Set(state.items.map(x => x.groupId).filter(Boolean))];
          for (const gid of gids) {
            await fetch(apiBase() + 'delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ groupId: gid }) });
          }
        } else {
          for (const it of cur) {
            await fetch(apiBase() + 'delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: it.id }) });
          }
        }
      }
      state.expandedGroup = null;
      state.lightboxId = null;
      await loadList();
      state.statusText = `已清空 ${cur.length} 张收藏素材`;
      toast(`已清空 ${cur.length} 张收藏素材`);
    } catch (e) {
      toast('清空失败：' + e.message);
    } finally {
      state.busy = false;
      render();
    }
  }

  async function deleteTarget(payload) {
    const r = await fetch(apiBase() + 'delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (r.ok) {
      if (payload.groupId && state.expandedGroup === payload.groupId) state.expandedGroup = null;
      await loadList();
      toast('已从收藏夹移除');
    }
  }

  async function decodeToImageData(url) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, c.width, c.height);
    c.width = 1;
    return data;
  }

  function imageDataToJpeg(imgData, quality = 0.93) {
    const c = document.createElement('canvas');
    c.width = imgData.width; c.height = imgData.height;
    c.getContext('2d').putImageData(imgData, 0, 0);
    const url = c.toDataURL('image/jpeg', quality);
    c.width = 1;
    return url;
  }

  function cropImageData(imgData, [left, top, right, bottom]) {
    const nw = Math.max(1, imgData.width - left - right);
    const nh = Math.max(1, imgData.height - top - bottom);
    const src = imageCanvas(imgData);
    const c = document.createElement('canvas');
    c.width = nw; c.height = nh;
    const ctx = c.getContext('2d');
    ctx.drawImage(src, left, top, nw, nh, 0, 0, nw, nh);
    const out = ctx.getImageData(0, 0, nw, nh);
    src.width = 1; c.width = 1;
    return out;
  }

  async function processVaultItemSplit(item, { interactive = true, replaceOriginal = true } = {}) {
    if (typeof gridSplitter === 'undefined') { toast('拆图模块未加载'); return { changed: false }; }
    const raw = await decodeToImageData(mediaUrl(item.file));
    const border = gridSplitter.detectBorder(raw);
    const trimmed = border ? cropImageData(raw, border) : raw;
    let det = gridSplitter.detect(trimmed);

    if (!border && !det) {
      if (!interactive) return { changed: false };
      const manual = prompt('未自动检测到白边/黑边或标准拼图。\n如需强制拆图，请输入网格（如 3x3、2x2、2x3、1x3），留空取消：', '');
      if (!manual || !/^\s*[1-4]\s*[xX×]\s*[1-4]\s*$/.test(manual)) return { changed: false };
      const [cols, rows] = manual.trim().split(/[xX×]/).map(Number);
      if (cols * rows <= 1) return { changed: false };
      det = { cols, rows, label: `${cols}×${rows}` };
    }

    const outputs = det
      ? gridSplitter.sliceImage(trimmed, det.irregular ? det.rects : gridSplitter.buildRects(trimmed, det.cols, det.rows, det.xCuts ? det : null))
      : [trimmed];

    const baseTitle = (item.title || '灵感素材').replace(/\s*\(\d+\/\d+\)\s*$/, '');
    const files = outputs.map((im, idx) => ({
      name: `${item.id}_${idx + 1}.jpg`,
      dataUrl: imageDataToJpeg(im, 0.93),
      analysis: classifyImageData(im)
    }));

    const splitTag = det ? (det.irregular ? `智能${det.count}图拆分` : `${det.cols}×${det.rows}拆分`) : '';
    const r = await fetch(apiBase() + 'ingest-local', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: det ? `${baseTitle} (${splitTag})` : baseTitle,
        author: item.author || '未知作者',
        platform: item.platform || 'local',
        sourceUrl: item.sourceUrl || '',
        collection: item.collection || '',
        // 拆图时归入原图同一组，保留原拼图不丢失
        groupId: item.groupId || '',
        files
      })
    });
    const res = await r.json();
    if (!r.ok || !res.ok) throw Error(res.error || '保存拆分结果失败');

    // 仅在纯去边（未拆成多张）且显式要求替换时才删原图；拆成多张默认保留原拼图！
    if (replaceOriginal && !det) {
      await fetch(apiBase() + 'delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: item.id })
      });
    }
    return { changed: true, added: res.added || files.length, label: det ? `${splitTag}（共 ${files.length} 张，已保留原拼图）` : '自动去边' };
  }

  async function splitVaultItem(id) {
    const item = state.items.find(x => x.id === id);
    if (!item) return;
    state.busy = true;
    state.statusText = `正在分析「${item.title}」的留边与拼图网格…`;
    render();
    try {
      const r = await processVaultItemSplit(item, { interactive: true, replaceOriginal: true });
      if (r.changed) {
        await loadList();
        state.statusText = `已完成：${r.label}，已存为独立收藏素材`;
        toast(`已完成：${r.label}`);
      } else {
        state.statusText = '';
      }
    } catch (e) {
      toast('拆图/去边失败：' + e.message);
      state.statusText = '拆图失败：' + e.message;
    } finally {
      state.busy = false;
      render();
    }
  }

  async function batchSplitAndTrim() {
    const list = filteredItems();
    if (!list.length) { toast('当前筛选范围没有可整理的素材'); return; }
    if (!confirm(`将扫描当前筛选的 ${list.length} 张收藏图：\n• 自动裁掉四周白边/黑边\n• 自动智能拆分九宫格/四宫格/不规则白缝拼图（保留原拼图不删除）\n确定开始？`)) return;
    state.busy = true;
    let processed = 0, splitCnt = 0, trimCnt = 0, newTotal = 0;
    try {
      for (const it of list) {
        processed++;
        state.statusText = `正在批量检测去边/拆图 ${processed} / ${list.length}：${it.title || it.id}…`;
        render();
        try {
          const r = await processVaultItemSplit(it, { interactive: false, replaceOriginal: true });
          if (r.changed) {
            newTotal += r.added;
            if (r.added > 1) splitCnt++; else trimCnt++;
          }
        } catch {}
      }
      await loadList();
      state.statusText = `批量整理完成：拆图 ${splitCnt} 张、去边 ${trimCnt} 张，共生成 ${newTotal} 份干净单图`;
      toast(`批量整理完成：拆图 ${splitCnt} 张、去边 ${trimCnt} 张`);
    } finally {
      state.busy = false;
      render();
    }
  }

  async function clearEmptyCollections() {
    const colCounts = countBy(it => it.collection || '');
    const empties = state.collections.filter(c => !(colCounts.get(c) || 0));
    if (!empties.length) { toast('当前没有空合集'); return; }
    if (!confirm(`确定一键清空全部 ${empties.length} 个空合集？（有图的合集不受影响）`)) return;
    await fetch(apiBase() + 'update-meta', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clearEmptyCollections: true })
    });
    // 兼容未重启的旧后端：顺手逐条补删
    for (const name of empties) {
      await fetch(apiBase() + 'update-meta', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deleteCollection: name })
      });
    }
    if (state.filterType === 'collection' && empties.includes(state.filterValue)) {
      state.filterType = 'all'; state.filterValue = '';
    }
    await loadList();
    toast(`已清空 ${empties.length} 个空合集`);
  }

  async function deleteCollection(name) {
    if (!name) return;
    if (!confirm(`确定删除合集「${name}」？（该合集内的图片会保留，仅取消合集归类）`)) return;
    const r = await fetch(apiBase() + 'update-meta', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deleteCollection: name })
    });
    if (r.ok) {
      if (state.filterType === 'collection' && state.filterValue === name) {
        state.filterType = 'all';
        state.filterValue = '';
      }
      await loadList();
      toast('已删除合集：' + name);
    }
  }

  async function addCollection() {
    const name = prompt('新建灵感合集名称（如：人像侧逆光、日系胶片）');
    if (!name || !name.trim()) return;
    await fetch(apiBase() + 'update-meta', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ newCollection: name.trim() })
    });
    await loadList();
    toast('已新建合集：' + name.trim());
  }

  // ==================== 筛选与统计 ====================
  function filteredItems() {
    const q = state.search.trim().toLowerCase();
    const now = Date.now();
    const dayMs = 86400000;
    const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
    const out = state.items.filter(it => {
      if (state.viewMode === 'starred' && !it.starred) return false;
      if (state.expandedGroup && it.groupId !== state.expandedGroup) return false;
      if (state.filterType === 'light' && it.analysis?.lightCat !== state.filterValue) return false;
      if (state.filterType === 'color' && it.analysis?.colorCat !== state.filterValue) return false;
      if (state.filterType === 'author' && (it.author || '未知作者') !== state.filterValue) return false;
      if (state.filterType === 'collection' && (it.collection || '') !== state.filterValue) return false;
      if (state.platformFilter !== 'all' && (it.platform || 'local') !== state.platformFilter) return false;
      if (state.historyRange !== 'all') {
        const ts = it.createdAt || 0;
        if (state.historyRange === 'today' && ts < todayStart.getTime()) return false;
        if (state.historyRange === '7d' && now - ts > 7 * dayMs) return false;
        if (state.historyRange === '30d' && now - ts > 30 * dayMs) return false;
        if (state.historyRange === 'older' && now - ts <= 30 * dayMs) return false;
      }
      if (q) {
        const hay = [it.title, it.author, it.collection, it.analysis?.lightCat, it.analysis?.colorCat, PLAT_LABELS[it.platform]].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    if (state.sortOrder === 'oldest') out.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    else if (state.sortOrder === 'ratio') out.sort((a, b) => parseFloat(b.analysis?.ratio || 0) - parseFloat(a.analysis?.ratio || 0));
    else out.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    return out;
  }

  function linkInHistory(link) {
    if (link.status === 'done' || link.status === 'skipped') return true;
    const u = (link.url || '').split('#')[0];
    const m = u.match(/(?:explore|discovery\/item)\/([a-f0-9]{24})/i);
    const nid = m ? m[1].toLowerCase() : '';
    return state.items.some(it => {
      const su = it.sourceUrl || '';
      if (!su) return false;
      if (nid && su.toLowerCase().includes(nid)) return true;
      return su === u;
    });
  }

  function countBy(fn) {
    const m = new Map();
    for (const it of state.items) {
      const k = fn(it);
      if (!k) continue;
      m.set(k, (m.get(k) || 0) + 1);
    }
    return m;
  }

  // ==================== 渲染 UI ====================
  function lightboxItems(list) {
    const src = list || filteredItems();
    if (state.viewMode === 'expanded' && !state.expandedGroup) {
      const byGroup = new Map();
      for (const it of src) {
        if (!byGroup.has(it.groupId)) byGroup.set(it.groupId, []);
        byGroup.get(it.groupId).push(it);
      }
      const ordered = [];
      for (const arr of byGroup.values()) ordered.push(...arr);
      return ordered;
    }
    return src;
  }

  function render() {
    if (!dialogEl) return;
    const body = dialogEl.querySelector('#vaultRoot');
    if (!body) return;
    const prevScroll = {
      content: body.querySelector('.v-content')?.scrollTop || 0,
      side: body.querySelector('.v-side')?.scrollTop || 0,
      links: body.querySelector('.v-link-list')?.scrollTop || 0
    };

    const lightCounts = countBy(it => it.analysis?.lightCat);
    const colorCounts = countBy(it => it.analysis?.colorCat);
    const authorCounts = countBy(it => it.author || '未知作者');
    const colCounts = countBy(it => it.collection || '');
    const items = filteredItems();

    const activeClass = (t, v = '') => (state.filterType === t && state.filterValue === v) ? ' active' : '';
    const ckDot = p => state.cookies[p]?.configured ? '<i class="v-dot on"></i>' : '<i class="v-dot"></i>';

    const allAuthors = [...authorCounts.entries()].sort((a, b) => b[1] - a[1]);
    const topAuthors = state.showAllAuthors ? allAuthors : allAuthors.slice(0, 12);

    // 侧边多维审美分类树
    const sidebarHtml = `
      <aside class="v-side">
        <div class="v-side-block">
          <div class="v-side-title">浏览方式</div>
          <button class="v-nav${state.viewMode === 'groups' && !state.expandedGroup ? ' active' : ''}" data-vact="mode" data-val="groups"><span>同组叠卡</span><b>${state.groups.length}</b></button>
          <button class="v-nav${state.viewMode === 'expanded' && !state.expandedGroup ? ' active' : ''}" data-vact="mode" data-val="expanded"><span>同组全展开（带边框）</span><b>${state.groups.length}</b></button>
          <button class="v-nav${state.viewMode === 'all' ? ' active' : ''}" data-vact="mode" data-val="all"><span>全部单图 / 关键帧</span><b>${state.items.length}</b></button>
          <button class="v-nav${state.viewMode === 'starred' ? ' active' : ''}" data-vact="mode" data-val="starred"><span>★ 星标精选</span><b>${state.items.filter(x => x.starred).length}</b></button>
        </div>
        <div class="v-side-block">
          <div class="v-side-title">光比分析分类</div>
          <button class="v-nav${activeClass('all')}" data-vact="filter" data-ft="all" data-fv=""><span>全部光比</span><b>${state.items.length}</b></button>
          ${LIGHT_CATS.map(c => `<button class="v-nav${activeClass('light', c)}" data-vact="filter" data-ft="light" data-fv="${esc(c)}"><span>${esc(c)}</span><b>${lightCounts.get(c) || 0}</b></button>`).join('')}
        </div>
        <div class="v-side-block">
          <div class="v-side-title">调色整合分类</div>
          ${COLOR_CATS.map(c => `<button class="v-nav${activeClass('color', c)}" data-vact="filter" data-ft="color" data-fv="${esc(c)}"><span>${esc(c)}</span><b>${colorCounts.get(c) || 0}</b></button>`).join('')}
        </div>
        <div class="v-side-block">
          <div class="v-side-title">按作者聚合 (${allAuthors.length}) ${allAuthors.length > 12 ? `<button class="v-mini-add" data-vact="toggleAuthors" style="width:auto;padding:0 6px;font-size:11px">${state.showAllAuthors ? '收起' : '全部'}</button>` : ''}</div>
          ${topAuthors.length ? topAuthors.map(([a, cnt]) => `<button class="v-nav${activeClass('author', a)}" data-vact="filter" data-ft="author" data-fv="${esc(a)}"><span>${esc(a)}</span><b>${cnt}</b></button>`).join('') : '<div class="v-empty-mini">暂无作者</div>'}
          ${!state.showAllAuthors && allAuthors.length > 12 ? `<button class="v-nav" data-vact="toggleAuthors" style="justify-content:center;color:#7ec0ff">展开其余 ${allAuthors.length - 12} 位作者 ▾</button>` : ''}
        </div>
        <div class="v-side-block">
          <div class="v-side-title">自定义审美合集 <span style="display:inline-flex;gap:4px"><button class="v-mini-add" data-vact="clearEmptyCols" title="一键清空所有 0 张的空合集" style="width:auto;padding:0 6px;font-size:11px">清零</button><button class="v-mini-add" data-vact="addCol" title="新建合集">+</button></span></div>
          ${state.collections.map(c => `<div class="v-col-row"><button class="v-nav${activeClass('collection', c)}" data-vact="filter" data-ft="collection" data-fv="${esc(c)}"><span>${esc(c)}</span><b>${colCounts.get(c) || 0}</b></button><button class="v-col-del" data-vact="delCol" data-val="${esc(c)}" title="删除合集「${esc(c)}」">×</button></div>`).join('')}
        </div>
      </aside>
    `;

    // Cookie 登录态配置面板
    const cookiePanel = state.showCookies ? `
      <div class="v-cookie-box">
        <div class="v-cookie-head">
          <b>平台浏览器 Cookie 登录态（仅存本机 %LocalAppData%\\LightScope\\Vault\\cookies.json）</b>
          <span>在 Chrome / Edge 登录对应网站 → F12 → Network 任意请求 → 复制请求头中的 <code>Cookie</code> 值粘贴到下方（支持 Netscape cookies.txt）。</span>
        </div>
        <div class="v-cookie-grid">
          ${[['xhs', '小红书 (xiaohongshu.com)'], ['bilibili', 'B站 (bilibili.com)'], ['douyin', '抖音 (douyin.com)']].map(([k, lbl]) => `
            <div class="v-ck-row">
              <label>${ckDot(k)} ${lbl} ${state.cookies[k]?.configured ? `<small>已配置 (${state.cookies[k].length} 字符)</small>` : '<small>未配置</small>'}</label>
              <div class="v-ck-inp">
                <input id="ck_${k}" type="password" placeholder="粘贴新的 ${PLAT_LABELS[k]} Cookie（留空保持不变）">
                ${state.cookies[k]?.configured ? `<button type="button" data-vact="clearCk" data-val="${k}">清除</button>` : ''}
              </div>
            </div>
          `).join('')}
        </div>
        <div class="v-cookie-actions">
          <button type="button" class="main" data-vact="saveCk">保存登录态</button>
          <button type="button" data-vact="toggleCk">收起</button>
        </div>
      </div>
    ` : '';

    // 主网格：同组叠卡 vs 单图展开
    let gridHtml = '';
    if (!items.length) {
      gridHtml = `<div class="v-empty"><h3>灵感收藏夹暂无匹配素材</h3><p>在上方粘贴 <b>小红书 / B站 / 抖音</b> 链接（自动抓高清图与视频关键帧），或点击「导入本地图/视频」、「收入当前照片」开始积累你的光比与调色审美库。</p></div>`;
    } else if (state.viewMode === 'expanded' && !state.expandedGroup) {
      // 一键展开全部同组，但每组用圆角边框独立围起来
      const byGroup = new Map();
      for (const it of items) {
        if (!byGroup.has(it.groupId)) byGroup.set(it.groupId, []);
        byGroup.get(it.groupId).push(it);
      }
      gridHtml = `<div class="v-group-list">${[...byGroup.entries()].map(([gid, arr]) => {
        const lead = arr[0];
        return `
          <section class="v-group-box" data-gid="${esc(gid)}">
            <div class="v-group-head">
              <span class="v-plat p-${esc(lead.platform)}">${esc(PLAT_LABELS[lead.platform] || lead.platform)}</span>
              <b>${esc((lead.title || '同组素材').replace(/\s*\(\d+\/\d+\)\s*$/, ''))}</b>
              <small>@${esc(lead.author || '未知')} · ${arr.length} 张</small>
              <div class="v-group-ops">
                <button data-vact="groupToRef" data-val="${esc(gid)}">整组仿色B</button>
                <button class="danger" data-vact="delGroup" data-val="${esc(gid)}" title="删除整组">删除整组</button>
              </div>
            </div>
            <div class="v-grid">${arr.map(it => {
              const a = it.analysis;
              const pal = (a?.palette || []).map(h => `<i style="background:${h}"></i>`).join('');
              return `
                <article class="v-card">
                  <div class="v-thumb" data-vact="openLightbox" data-val="${esc(it.id)}" title="点击查看大图并支持 ← / → 左右切换">
                    <img src="${mediaUrl(it.file)}" loading="lazy" alt="${esc(it.title)}">
                    <button class="v-star${it.starred ? ' on' : ''}" data-vact="star" data-val="${esc(it.id)}" title="星标">${it.starred ? '★' : '☆'}</button>
                  </div>
                  <div class="v-card-body">
                    <div class="v-card-title" title="${esc(it.title)}">${esc(it.title)}</div>
                    <div class="v-card-meta"><span>@${esc(it.author || '未知')}</span>${a ? `<span>光比 ${esc(a.ratio)}</span>` : '<span>分析中…</span>'}</div>
                    ${a ? `<div class="v-tags"><span class="t-light">${esc(a.lightCat)}</span><span class="t-color">${esc(a.colorCat)}</span></div><div class="v-pal">${pal}</div>` : ''}
                    <div class="v-card-ops">
                      <button class="main" data-vact="toLight" data-val="${esc(it.id)}" title="送入布光拆解">布光</button>
                      <button data-vact="toRef" data-val="${esc(it.id)}" title="设为仿色参考 B">仿色B</button>
                      <button data-vact="splitItem" data-val="${esc(it.id)}" title="自动去白/黑边或将九宫格拆成多份存库">拆图</button>
                      <button class="danger" data-vact="delItem" data-val="${esc(it.id)}" title="删除">×</button>
                    </div>
                  </div>
                </article>`;
            }).join('')}</div>
          </section>`;
      }).join('')}</div>`;
    } else if (state.viewMode === 'groups' && !state.expandedGroup) {
      // 按 groupId 聚成一叠叠会话/帖子卡片
      const byGroup = new Map();
      for (const it of items) {
        if (!byGroup.has(it.groupId)) byGroup.set(it.groupId, []);
        byGroup.get(it.groupId).push(it);
      }
      gridHtml = `<div class="v-grid">${[...byGroup.entries()].map(([gid, arr]) => {
        const lead = arr[0];
        const a = lead.analysis;
        const pal = (a?.palette || []).map(h => `<i style="background:${h}"></i>`).join('');
        return `
          <article class="v-card v-stack" data-gid="${esc(gid)}">
            <div class="v-thumb" data-vact="openGroup" data-val="${esc(gid)}">
              <img src="${mediaUrl(lead.file)}" loading="lazy" alt="${esc(lead.title)}">
              <span class="v-plat p-${esc(lead.platform)}">${esc(PLAT_LABELS[lead.platform] || lead.platform)}</span>
              <span class="v-stack-cnt">${arr.length} ${lead.kind === 'video_frame' ? '关键帧' : '张'}</span>
            </div>
            <div class="v-card-body">
              <div class="v-card-title" title="${esc(lead.title)}">${esc(lead.title)}</div>
              <div class="v-card-meta"><span>@${esc(lead.author || '未知')}</span>${a ? `<span>光比 ${esc(a.ratio)}</span>` : '<span>分析中…</span>'}</div>
              ${a ? `<div class="v-tags"><span class="t-light">${esc(a.lightCat)}</span><span class="t-color">${esc(a.colorCat)}</span></div><div class="v-pal">${pal}</div>` : ''}
              <div class="v-card-ops">
                <button data-vact="openGroup" data-val="${esc(gid)}" title="展开查看同组全部素材">展开</button>
                <button data-vact="splitItem" data-val="${esc(lead.id)}" title="自动去边或将九宫格/拼图拆成多份存入收藏夹">拆图</button>
                <button data-vact="toLight" data-val="${esc(lead.id)}" title="送入布光拆解">布光</button>
                <button data-vact="groupToRef" data-val="${esc(gid)}" title="整组设为仿色参考 B">仿色B</button>
                <button class="danger" data-vact="delGroup" data-val="${esc(gid)}" title="删除整组">×</button>
              </div>
            </div>
          </article>`;
      }).join('')}</div>`;
    } else {
      let backBar = '';
      if (state.expandedGroup) {
        const allGroups = [];
        const seenG = new Set();
        const prevExp = state.expandedGroup;
        state.expandedGroup = null;
        for (const it of filteredItems()) {
          if (!seenG.has(it.groupId)) { seenG.add(it.groupId); allGroups.push(it.groupId); }
        }
        state.expandedGroup = prevExp;
        const gi = allGroups.indexOf(state.expandedGroup);
        const prevG = gi > 0 ? allGroups[gi - 1] : '';
        const nextG = gi >= 0 && gi < allGroups.length - 1 ? allGroups[gi + 1] : '';
        backBar = `<div class="v-subbar">
          <button data-vact="closeGroup">← 返回同组叠卡</button>
          <button data-vact="openGroup" data-val="${esc(prevG)}" ${prevG ? '' : 'disabled'}>‹ 上一组</button>
          <span>第 ${gi >= 0 ? gi + 1 : 1} / ${Math.max(1, allGroups.length)} 组 · 共 ${items.length} 张</span>
          <button data-vact="openGroup" data-val="${esc(nextG)}" ${nextG ? '' : 'disabled'}>下一组 ›</button>
          <button data-vact="groupToRef" data-val="${esc(state.expandedGroup)}">整组设为仿色参考 B</button>
        </div>`;
      }
      gridHtml = backBar + `<div class="v-grid">${items.map(it => {
        const a = it.analysis;
        const pal = (a?.palette || []).map(h => `<i style="background:${h}"></i>`).join('');
        return `
          <article class="v-card">
            <div class="v-thumb" data-vact="openLightbox" data-val="${esc(it.id)}" title="点击查看大图并支持 ← / → 左右切换">
              <img src="${mediaUrl(it.file)}" loading="lazy" alt="${esc(it.title)}">
              <span class="v-plat p-${esc(it.platform)}">${esc(PLAT_LABELS[it.platform] || it.platform)}${it.kind === 'video_frame' ? ' · 帧' : ''}</span>
              <button class="v-star${it.starred ? ' on' : ''}" data-vact="star" data-val="${esc(it.id)}" title="星标">${it.starred ? '★' : '☆'}</button>
            </div>
            <div class="v-card-body">
              <div class="v-card-title" title="${esc(it.title)}">${esc(it.title)}</div>
              <div class="v-card-meta"><span>@${esc(it.author || '未知')}</span>${a ? `<span>光比 ${esc(a.ratio)} · 亮度 ${a.avgLuma}</span>` : '<span>分析中…</span>'}</div>
              ${a ? `<div class="v-tags"><span class="t-light">${esc(a.lightCat)}</span><span class="t-color">${esc(a.colorCat)}</span></div><div class="v-pal">${pal}</div>` : ''}
              <div class="v-card-ops">
                <button class="main" data-vact="toLight" data-val="${esc(it.id)}" title="送入布光拆解">布光</button>
                <button data-vact="toRef" data-val="${esc(it.id)}" title="设为仿色参考 B">仿色B</button>
                <button data-vact="splitItem" data-val="${esc(it.id)}" title="自动去白/黑边或将九宫格拆成多份存库">拆图</button>
                <button class="danger" data-vact="delItem" data-val="${esc(it.id)}" title="删除">×</button>
              </div>
            </div>
          </article>`;
      }).join('')}</div>`;
    }

    // 解析预览勾选面板（小红书/B站/抖音/单独视频直链/网页多图通用）
    const pv = state.preview;
    const previewHtml = pv ? `
      <div class="v-preview-panel">
        <div class="v-pv-head">
          <div class="v-pv-meta">
            <span class="v-plat p-${esc(pv.platform)}">${esc(PLAT_LABELS[pv.platform] || pv.platform)}</span>
            <input id="pvTitle" type="text" value="${esc(pv.title)}" placeholder="标题">
            <input id="pvAuthor" type="text" value="${esc(pv.author)}" placeholder="作者">
            <select id="pvCol">
              <option value="">默认不分组</option>
              ${state.collections.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}
            </select>
          </div>
          <div class="v-pv-ops">
            <button type="button" data-vact="pvAll">全选</button>
            <button type="button" data-vact="pvInvert">反选</button>
            <button type="button" data-vact="pvNone">全不选</button>
            <button type="button" class="main" data-vact="pvCommit" ${state.busy ? 'disabled' : ''}>确认收录已选 (${pv.selected.size}/${pv.candidates.length})</button>
            <button type="button" data-vact="pvCancel" ${state.busy ? 'disabled' : ''}>取消</button>
          </div>
        </div>
        ${pv.warning ? `<div class="v-pv-warn">${esc(pv.warning)}</div>` : ''}
        <div class="v-pv-grid">
          ${pv.candidates.map(c => {
            const checked = pv.selected.has(c.file);
            return `
              <div class="v-pv-card${checked ? ' sel' : ''}" data-vact="pvToggle" data-val="${esc(c.file)}">
                <img src="${stagingUrl(pv.token, c.file)}" alt="${esc(c.label)}">
                <span class="v-pv-check">${checked ? '✓' : ''}</span>
                <span class="v-pv-lbl">${esc(c.label)}</span>
              </div>`;
          }).join('')}
        </div>
      </div>
    ` : '';

    const q = state.queue;
    const queueRunning = !!(q && (q.pending > 0 || q.active || q.cooldownSeconds > 0));
    const staleCount = queueRunning ? 0 : state.links.filter(x => x.status === 'queued' || x.status === 'parsing').length;
    const pendingLinksCount = state.links.filter(x => x.status === 'pending' || x.status === 'failed').length + staleCount;
    const activeLinksCount = queueRunning ? state.links.filter(x => x.status === 'queued' || x.status === 'parsing').length : 0;
    const doneLinksCount = state.links.filter(x => x.status === 'done' || x.status === 'skipped').length;
    const failedLinksCount = state.links.filter(x => x.status === 'failed').length;
    const totalLinksCount = state.links.length;
    const finishedCount = doneLinksCount + failedLinksCount;
    const progressPct = totalLinksCount ? Math.round((finishedCount / totalLinksCount) * 100) : 0;
    const parsingItem = state.links.find(x => x.status === 'parsing');
    const statusLabel = s => ({ pending: '待解析', queued: '排队中', parsing: '解析中…', done: '已收录', skipped: '已存在', failed: '失败' }[s] || s);
    const autoPanel = state.showAuto ? `
      <div class="v-cookie-box v-auto-box">
        <div class="v-cookie-head">
          <b>待解析链接列表（先提取排入列表，再逐条或批量解析）</b>
          <span>
            ${state.bridgePort ? `<i class="v-dot on"></i> 本机接收桥 <code>127.0.0.1:${state.bridgePort}</code> 已就绪` : '<i class="v-dot"></i> 本机接收桥未监听'}
            ${state.inboxDir ? ` · 离线投递目录：<code>${esc(state.inboxDir)}</code>` : ''}
          </span>
        </div>
        <div class="v-batch-row">
          <textarea id="vaultBatchText" rows="2" placeholder="粘贴多条小红书 / B站 / 抖音分享链接或整段聊天记录，先提取排到下方列表，再挑需要解析的链接…"></textarea>
          <div class="v-batch-side">
            <input id="vaultBatchCol" type="text" list="vaultColList" placeholder="归入合集（如：学习群）" value="${esc(state.filterType === 'collection' ? state.filterValue : '学习群')}">
            <datalist id="vaultColList">${state.collections.map(c => `<option value="${esc(c)}">`).join('')}</datalist>
            <button type="button" class="main" data-vact="batchAuto" ${state.busy ? 'disabled' : ''}>提取链接到列表</button>
          </div>
        </div>
        ${totalLinksCount ? `
          <div class="v-prog-wrap">
            <div class="v-prog-head">
              <span>${q?.paused ? `⏸ 已暂停解析（剩余 ${activeLinksCount} 条，点「继续解析」恢复）` : parsingItem ? `正在解析：${esc(parsingItem.title || parsingItem.url)}` : q?.cooldownSeconds ? `防风控冷却等待 ${q.cooldownSeconds}s（剩余 ${activeLinksCount} 条）…` : activeLinksCount ? `队列排队中（剩余 ${activeLinksCount} 条）` : `列表进度 ${finishedCount} / ${totalLinksCount}（已收录 ${doneLinksCount} · 失败 ${failedLinksCount}）`}</span>
              <b>${progressPct}%</b>
            </div>
            <div class="v-prog-track"><i style="width:${progressPct}%"></i></div>
          </div>
        ` : ''}
        <div class="v-q-bar">
          <span>列表共 <b>${state.links.length}</b> 条 · 待解析 <b>${pendingLinksCount}</b> · 进行中 <b>${activeLinksCount}</b> · 已选 <b>${state.selectedLinks.size}</b></span>
          <div class="v-q-ops">
            ${queueRunning || q?.paused ? (q?.paused
              ? '<button type="button" class="main" data-vact="qResume">▶ 继续解析</button>'
              : '<button type="button" data-vact="qPause">⏸ 暂停解析</button>') : ''}
            ${queueRunning || q?.paused ? '<button type="button" class="danger" data-vact="qStop">⏹ 停止队列</button>' : ''}
            <label style="display:inline-flex;align-items:center;gap:4px;font-size:11.5px;color:#9fb6d4">筛选
              <select id="vaultLinkFilterSel" style="padding:3px 6px;font-size:11.5px;background:#0e1522;color:#e8f2ff;border:1px solid #2b3c58;border-radius:6px">
                <option value="all"${state.linkFilter === 'all' ? ' selected' : ''}>全部状态</option>
                <option value="pending"${state.linkFilter === 'pending' ? ' selected' : ''}>仅待解析</option>
                <option value="failed"${state.linkFilter === 'failed' ? ' selected' : ''}>仅失败</option>
                <option value="done"${state.linkFilter === 'done' ? ' selected' : ''}>仅已收录</option>
              </select>
            </label>
            <label style="display:inline-flex;align-items:center;gap:4px;font-size:11.5px;color:#9fb6d4;cursor:pointer">
              <input id="vaultHideHistCk" type="checkbox"${state.hideExistingLinks ? ' checked' : ''} style="margin:0;accent-color:#4ea1ff"> 隐藏历史已藏
            </label>
            <label style="display:inline-flex;align-items:center;gap:4px;font-size:11.5px;color:#9fb6d4">间隔
              <select id="vaultIntervalSel" style="padding:3px 6px;font-size:11.5px;background:#0e1522;color:#e8f2ff;border:1px solid #2b3c58;border-radius:6px">
                ${[3, 6, 10, 15, 25].map(s => `<option value="${s}"${(q?.intervalSeconds || 6) === s ? ' selected' : ''}>${s}s±随机</option>`).join('')}
              </select>
            </label>
            <button type="button" data-vact="lnkAll">全选待解析</button>
            <button type="button" data-vact="lnkNone">取消选择</button>
            <button type="button" class="main" data-vact="lnkParseSel" ${state.selectedLinks.size ? '' : 'disabled'}>解析已选 (${state.selectedLinks.size})</button>
            <button type="button" data-vact="lnkParseAll" ${pendingLinksCount ? '' : 'disabled'}>全部解析 (${pendingLinksCount})</button>
            <button type="button" data-vact="lnkClearDone">清空已收录</button>
            <button type="button" data-vact="lnkClearFailed" ${failedLinksCount ? '' : 'disabled'}>清空失败 (${failedLinksCount})</button>
            <button type="button" class="danger" data-vact="lnkDelSel" ${state.selectedLinks.size ? '' : 'disabled'}>删除已选 (${state.selectedLinks.size})</button>
            <button type="button" class="danger" data-vact="lnkClearAll" ${totalLinksCount ? '' : 'disabled'}>清空全部</button>
            <button type="button" data-vact="toggleAuto">收起</button>
          </div>
        </div>
        ${(() => {
          const shownLinks = state.links.filter(l => {
            if (state.hideExistingLinks && linkInHistory(l)) return false;
            if (state.linkFilter === 'pending' && !(l.status === 'pending' || (!queueRunning && (l.status === 'queued' || l.status === 'parsing')))) return false;
            if (state.linkFilter === 'failed' && l.status !== 'failed') return false;
            if (state.linkFilter === 'done' && !(l.status === 'done' || l.status === 'skipped')) return false;
            return true;
          });
          return shownLinks.length ? `
          <div class="v-link-list">
            ${shownLinks.map(l => {
              const checked = state.selectedLinks.has(l.id);
              const busyItem = queueRunning && (l.status === 'queued' || l.status === 'parsing');
              const inHist = linkInHistory(l);
              return `
                <div class="v-link-row st-${esc(l.status)}">
                  <input type="checkbox" data-vact="lnkToggle" data-val="${esc(l.id)}" ${checked ? 'checked' : ''}>
                  <span class="v-lnk-st">${esc(statusLabel(l.status))}</span>
                  <div class="v-lnk-info">
                    <div class="v-lnk-title">
                      <b>${esc(l.title || l.url)}</b>
                      ${l.collection ? `<em>${esc(l.collection)}</em>` : ''}
                      ${inHist && l.status === 'pending' ? '<em>历史已有</em>' : ''}
                      ${l.author ? `<small>@${esc(l.author)}</small>` : ''}
                    </div>
                    <div class="v-lnk-url"><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.url)}</a> · <span>${esc(l.message || '')}</span></div>
                  </div>
                  <div class="v-lnk-ops">
                    <button type="button" class="main" data-vact="lnkParseOne" data-val="${esc(l.id)}" ${busyItem ? 'disabled' : ''}>${l.status === 'failed' ? '重试' : '解析'}</button>
                    <button type="button" data-vact="lnkPreviewOne" data-val="${esc(l.id)}" ${busyItem ? 'disabled' : ''}>选图</button>
                    <button type="button" class="danger" data-vact="lnkDelOne" data-val="${esc(l.id)}" title="从列表移除">×</button>
                  </div>
                </div>`;
            }).join('')}
          </div>
        ` : '<div class="v-empty-mini" style="margin-top:8px">当前筛选条件下暂无链接。</div>';
        })()}
      </div>
    ` : '';

    const transferPanel = state.showTransfer ? `
      <div class="v-cookie-box v-transfer-box">
        <div class="v-cookie-head">
          <b>跨端导出与增量合并导入（100% 本机离线打包）</b>
          <span>支持导出后通过网盘 / NAS / 微信 / AirDrop 传到其他电脑、手机或 iPad 查看与二次处理。</span>
        </div>
        <div class="v-tr-row">
          <label>导出范围
            <select id="vaultExportScope">
              <option value="all"${state.exportScope === 'all' ? ' selected' : ''}>全部收藏 (${state.items.length} 张)</option>
              <option value="filtered"${state.exportScope === 'filtered' ? ' selected' : ''}>当前筛选结果 (${items.length} 张)</option>
              <option value="starred"${state.exportScope === 'starred' ? ' selected' : ''}>仅 ★ 星标精选 (${state.items.filter(x => x.starred).length} 张)</option>
              ${state.filterType === 'collection' ? `<option value="collection"${state.exportScope === 'collection' ? ' selected' : ''}>当前合集「${esc(state.filterValue)}」</option>` : ''}
            </select>
          </label>
          <button type="button" class="main" data-vact="expBackup" ${state.busy ? 'disabled' : ''}>导出跨端迁移包 (.zip)</button>
          <button type="button" data-vact="expHtml" ${state.busy ? 'disabled' : ''}>导出手机/iPad 离线画册</button>
          <button type="button" data-vact="expFolders" ${state.busy ? 'disabled' : ''}>按分类导出图片目录</button>
          <button type="button" data-vact="impZip" ${state.busy ? 'disabled' : ''}>导入迁移包 (.zip)</button>
          <button type="button" data-vact="toggleTransfer">收起</button>
        </div>
      </div>
    ` : '';

    const activeFilterTip = (state.filterType !== 'all' || state.historyRange !== 'all' || state.platformFilter !== 'all' || state.search.trim())
      ? `<div class="v-subbar" style="margin-bottom:10px"><span>当前筛选：${state.filterType !== 'all' ? `${{ light: '光比', color: '调色', author: '作者', collection: '合集' }[state.filterType] || ''}「${esc(state.filterValue)}」` : ''}${state.historyRange !== 'all' ? ` · 时间` : ''}${state.platformFilter !== 'all' ? ` · ${esc(PLAT_LABELS[state.platformFilter] || state.platformFilter)}` : ''}${state.search.trim() ? ` · 搜索「${esc(state.search.trim())}」` : ''}（共 ${items.length} 张）</span><button type="button" data-vact="clearFilter">× 清除筛选看全部</button></div>`
      : '';

    body.innerHTML = `
      <div class="v-top">
        <div class="v-ingest-row">
          <input id="vaultUrlInput" type="text" placeholder="粘贴小红书 / B站 / 抖音 / 单独视频直链(.mp4/.m3u8)或任意网页链接（解析后自由勾选）…" ${state.busy ? 'disabled' : ''}>
          <button type="button" class="main" data-vact="ingestUrl" ${state.busy ? 'disabled' : ''}>${state.busy ? '解析中…' : '解析选图'}</button>
          <button type="button" data-vact="pickLocal" ${state.busy ? 'disabled' : ''}>导入图/视频</button>
          <button type="button" data-vact="pickFolder" ${state.busy ? 'disabled' : ''} title="选择整个本地文件夹（含子目录）批量导入到收藏夹">导入文件夹</button>
          <button type="button" data-vact="saveCur" ${state.busy ? 'disabled' : ''}>收入当前照片</button>
          <button type="button" class="v-ck-btn${state.showAuto ? ' active' : ''}" data-vact="toggleAuto">${activeLinksCount ? `<i class="v-dot on"></i> 解析中 (${activeLinksCount})` : pendingLinksCount ? `<i class="v-dot on"></i> 链接列表 (${pendingLinksCount})` : `链接列表 (${state.links.length})`}</button>
          <button type="button" data-vact="batchClean" ${state.busy ? 'disabled' : ''} title="批量扫描当前收藏，自动去白/黑边并把九宫格拆成多份存库">一键拆图/去边</button>
          <button type="button" class="v-ck-btn${state.showTransfer ? ' active' : ''}" data-vact="toggleTransfer">跨端导出/导入</button>
          <button type="button" class="danger" data-vact="clearGallery" ${state.busy || !items.length ? 'disabled' : ''} title="清空当前筛选结果或整个灵感收藏夹">${items.length < state.items.length ? `清空当前 (${items.length})` : '清空收藏夹'}</button>
          <button type="button" class="v-ck-btn" data-vact="toggleCk">${ckDot('xhs')}${ckDot('bilibili')}${ckDot('douyin')} 登录态</button>
        </div>
        <div class="v-toolbar">
          <input id="vaultSearch" type="search" value="${esc(state.search)}" placeholder="搜索标题、作者、光比或调色标签…">
          <select id="vaultHistorySel" title="按收藏时间过滤" style="background:#0e1522;color:#e8f2ff;border:1px solid #2b3c58;border-radius:8px;padding:6px 8px;font:12px inherit">
            <option value="all"${state.historyRange === 'all' ? ' selected' : ''}>全部时间</option>
            <option value="today"${state.historyRange === 'today' ? ' selected' : ''}>今天收藏</option>
            <option value="7d"${state.historyRange === '7d' ? ' selected' : ''}>近 7 天</option>
            <option value="30d"${state.historyRange === '30d' ? ' selected' : ''}>近 30 天</option>
            <option value="older"${state.historyRange === 'older' ? ' selected' : ''}>30 天前历史</option>
          </select>
          <select id="vaultPlatSel" title="按来源平台过滤" style="background:#0e1522;color:#e8f2ff;border:1px solid #2b3c58;border-radius:8px;padding:6px 8px;font:12px inherit">
            <option value="all"${state.platformFilter === 'all' ? ' selected' : ''}>全部平台</option>
            <option value="xhs"${state.platformFilter === 'xhs' ? ' selected' : ''}>小红书</option>
            <option value="bilibili"${state.platformFilter === 'bilibili' ? ' selected' : ''}>B站</option>
            <option value="douyin"${state.platformFilter === 'douyin' ? ' selected' : ''}>抖音</option>
            <option value="local"${state.platformFilter === 'local' ? ' selected' : ''}>本地</option>
            <option value="web"${state.platformFilter === 'web' ? ' selected' : ''}>网页</option>
          </select>
          <select id="vaultSortSel" title="排序方式" style="background:#0e1522;color:#e8f2ff;border:1px solid #2b3c58;border-radius:8px;padding:6px 8px;font:12px inherit">
            <option value="newest"${state.sortOrder === 'newest' ? ' selected' : ''}>最新优先</option>
            <option value="oldest"${state.sortOrder === 'oldest' ? ' selected' : ''}>最早优先</option>
            <option value="ratio"${state.sortOrder === 'ratio' ? ' selected' : ''}>高光比优先</option>
          </select>
          <button type="button" data-vact="toggleExpandAll" class="${state.viewMode === 'expanded' ? 'main' : ''}" title="一键展开所有同组素材，并保留同组边框">${state.viewMode === 'expanded' ? '收起为叠卡' : '一键展开同组'}</button>
          <input id="vaultAuthorInput" type="text" placeholder="本地导入作者名（选填）">
          <span class="v-status">${esc(state.statusText || (state.ffmpeg ? '视频关键帧引擎就绪 (FFmpeg)' : '提示：未检测到 FFmpeg，视频链接将仅存封面'))}</span>
        </div>
        ${autoPanel}
        ${transferPanel}
        ${cookiePanel}
      </div>
      <div class="v-main">
        ${sidebarHtml}
        <section class="v-content">${activeFilterTip}${previewHtml}${gridHtml}</section>
      </div>
      ${(() => {
        if (!state.lightboxId) return '';
        const lbList = lightboxItems(items);
        const lbIdx = lbList.findIndex(x => x.id === state.lightboxId);
        if (lbIdx < 0) return '';
        const cur = lbList[lbIdx];
        const prevId = lbIdx > 0 ? lbList[lbIdx - 1].id : '';
        const nextId = lbIdx < lbList.length - 1 ? lbList[lbIdx + 1].id : '';
        return `
          <div class="v-lightbox" data-vact="closeLightbox">
            <div class="v-lb-box">
              <div class="v-lb-top">
                <b>${esc(cur.title || '灵感预览')} (${lbIdx + 1} / ${lbList.length})</b>
                <span>@${esc(cur.author || '未知')}${cur.analysis ? ` · 光比 ${esc(cur.analysis.ratio)} · ${esc(cur.analysis.lightCat)} · ${esc(cur.analysis.colorCat)}` : ''}</span>
                <button type="button" data-vact="closeLightbox">× 关闭</button>
              </div>
              <div class="v-lb-stage">
                <button type="button" class="v-lb-nav" data-vact="openLightbox" data-val="${esc(prevId)}" ${prevId ? '' : 'disabled'} title="上一张 (←)">‹</button>
                <img src="${mediaUrl(cur.file)}" alt="${esc(cur.title)}">
                <button type="button" class="v-lb-nav" data-vact="openLightbox" data-val="${esc(nextId)}" ${nextId ? '' : 'disabled'} title="下一张 (→)">›</button>
              </div>
              <div class="v-lb-ops">
                <button type="button" class="main" data-vact="toLight" data-val="${esc(cur.id)}">送入布光拆解</button>
                <button type="button" data-vact="toRef" data-val="${esc(cur.id)}">设为仿色参考 B</button>
                <button type="button" data-vact="splitItem" data-val="${esc(cur.id)}">拆图/去边</button>
                <button type="button" data-vact="star" data-val="${esc(cur.id)}">${cur.starred ? '★ 已星标' : '☆ 星标'}</button>
                <button type="button" class="danger" data-vact="lbDelete" data-val="${esc(cur.id)}">删除</button>
                ${cur.sourceUrl ? `<a class="v-lb-link" href="${esc(cur.sourceUrl)}" target="_blank" rel="noopener">打开原帖 ↗</a>` : ''}
              </div>
            </div>
          </div>`;
      })()}
    `;

    const searchEl = body.querySelector('#vaultSearch');
    if (searchEl) searchEl.oninput = e => { state.search = e.target.value; render(); };
    const cEl = body.querySelector('.v-content'); if (cEl && prevScroll.content) cEl.scrollTop = prevScroll.content;
    const sEl = body.querySelector('.v-side'); if (sEl && prevScroll.side) sEl.scrollTop = prevScroll.side;
    const lEl = body.querySelector('.v-link-list'); if (lEl && prevScroll.links) lEl.scrollTop = prevScroll.links;
    const histSel = body.querySelector('#vaultHistorySel');
    if (histSel) histSel.onchange = e => { state.historyRange = e.target.value; render(); };
    const platSel = body.querySelector('#vaultPlatSel');
    if (platSel) platSel.onchange = e => { state.platformFilter = e.target.value; render(); };
    const sortSel = body.querySelector('#vaultSortSel');
    if (sortSel) sortSel.onchange = e => { state.sortOrder = e.target.value; render(); };
    const lnkFilt = body.querySelector('#vaultLinkFilterSel');
    if (lnkFilt) lnkFilt.onchange = e => { state.linkFilter = e.target.value; render(); };
    const hideHist = body.querySelector('#vaultHideHistCk');
    if (hideHist) hideHist.onchange = e => { state.hideExistingLinks = !!e.target.checked; render(); };
    const intSel = body.querySelector('#vaultIntervalSel');
    if (intSel) intSel.onchange = async e => {
      const seconds = Number(e.target.value) || 6;
      try {
        const r = await fetch(apiBase() + 'queue-action', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'set-interval', seconds })
        });
        const res = await r.json();
        if (res.ok) { state.queue = res.queue || state.queue; toast(`已调整抓取间隔为 ${seconds}s（带随机抖动防风控）`); }
      } catch {}
    };
  }

  async function readDroppedEntries(dt) {
    const items = Array.from(dt.items || []);
    const collected = [];
    let hasDir = false;

    async function walk(entry, prefix = '') {
      if (!entry) return;
      if (entry.isFile) {
        const file = await new Promise(res => entry.file(res, () => res(null)));
        if (file) {
          if (prefix) {
            try { Object.defineProperty(file, 'webkitRelativePath', { value: prefix + file.name, configurable: true }); } catch {}
          }
          collected.push(file);
        }
      } else if (entry.isDirectory) {
        hasDir = true;
        const reader = entry.createReader();
        const readBatch = () => new Promise(res => reader.readEntries(res, () => res([])));
        let batch = await readBatch();
        while (batch && batch.length) {
          for (const child of batch) await walk(child, prefix + entry.name + '/');
          batch = await readBatch();
        }
      }
    }

    const entries = items.map(it => it.webkitGetAsEntry?.()).filter(Boolean);
    if (entries.length) {
      for (const ent of entries) await walk(ent, '');
    } else {
      for (const f of Array.from(dt.files || [])) collected.push(f);
    }
    return { files: collected, hasDir };
  }

  async function handleVaultDrop(e) {
    e.preventDefault();
    e.stopPropagation();
    dialogEl?.classList.remove('v-dragover');
    if (state.busy) return;
    const dt = e.dataTransfer;
    if (!dt) return;

    const { files, hasDir } = await readDroppedEntries(dt);
    if (files.length) {
      const media = files.filter(f => /\.(jpe?g|png|webp|mp4|mov|webm|mkv|m4v)$/i.test(f.name));
      if (!media.length) { toast('拖入内容中未发现支持的图片或视频格式'); return; }
      if (hasDir || media.length > 12) {
        await ingestFolderFiles(media);
      } else {
        await ingestLocalFiles(media);
      }
      return;
    }

    const droppedText = (dt.getData('text/uri-list') || dt.getData('text/plain') || '').trim();
    if (/https?:\/\//i.test(droppedText)) {
      const inp = dialogEl.querySelector('#vaultUrlInput');
      if (inp) inp.value = droppedText;
      await ingestUrl();
    }
  }

  function bindDialog() {
    if (dialogEl) return;
    dialogEl = document.getElementById('vaultDialog');
    if (!dialogEl) return;
    const fileInp = document.getElementById('vaultLocalFiles');
    if (fileInp) fileInp.onchange = e => { ingestLocalFiles(e.target.files); fileInp.value = ''; };
    let folderInp = document.getElementById('vaultFolderInput');
    if (!folderInp) {
      folderInp = document.createElement('input');
      folderInp.id = 'vaultFolderInput';
      folderInp.type = 'file';
      folderInp.multiple = true;
      folderInp.setAttribute('webkitdirectory', '');
      folderInp.setAttribute('directory', '');
      folderInp.hidden = true;
      dialogEl.appendChild(folderInp);
    }
    folderInp.onchange = e => { ingestFolderFiles(e.target.files); folderInp.value = ''; };
    let zipInp = document.getElementById('vaultImportZipInput');
    if (!zipInp) {
      zipInp = document.createElement('input');
      zipInp.id = 'vaultImportZipInput';
      zipInp.type = 'file';
      zipInp.accept = '.zip,application/zip';
      zipInp.hidden = true;
      dialogEl.appendChild(zipInp);
    }
    zipInp.onchange = e => { importVaultZip(e.target.files); zipInp.value = ''; };
    dialogEl.addEventListener('close', () => { state.lightboxId = null; dialogEl.classList.remove('v-dragover'); stopQueuePolling(); });
    let dragDepth = 0;
    dialogEl.addEventListener('dragenter', e => {
      e.preventDefault();
      dragDepth++;
      dialogEl.classList.add('v-dragover');
    });
    dialogEl.addEventListener('dragover', e => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    });
    dialogEl.addEventListener('dragleave', e => {
      e.preventDefault();
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) dialogEl.classList.remove('v-dragover');
    });
    dialogEl.addEventListener('drop', e => {
      dragDepth = 0;
      handleVaultDrop(e);
    });
    dialogEl.addEventListener('keydown', e => {
      if (!state.lightboxId) return;
      const items = lightboxItems();
      const idx = items.findIndex(x => x.id === state.lightboxId);
      if (e.key === 'ArrowLeft' && idx > 0) { e.preventDefault(); state.lightboxId = items[idx - 1].id; render(); }
      else if (e.key === 'ArrowRight' && idx >= 0 && idx < items.length - 1) { e.preventDefault(); state.lightboxId = items[idx + 1].id; render(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); state.lightboxId = null; render(); }
    });

    dialogEl.addEventListener('click', e => {
      const btn = e.target.closest('[data-vact]');
      if (!btn) return;
      e.stopPropagation();
      const act = btn.dataset.vact, val = btn.dataset.val || '';
      if (act === 'ingestUrl') ingestUrl();
      else if (act === 'pickLocal') fileInp?.click();
      else if (act === 'pickFolder') folderInp?.click();
      else if (act === 'saveCur') saveCurrentPhoto();
      else if (act === 'toggleCk') { state.showCookies = !state.showCookies; state.showAuto = false; state.showTransfer = false; render(); }
      else if (act === 'toggleAuto') { state.showAuto = !state.showAuto; state.showCookies = false; state.showTransfer = false; render(); if (state.showAuto) pollQueue(); }
      else if (act === 'toggleTransfer') { state.showTransfer = !state.showTransfer; state.showCookies = false; state.showAuto = false; render(); }
      else if (act === 'batchAuto') submitBatchAuto();
      else if (act === 'lnkToggle') {
        if (state.selectedLinks.has(val)) state.selectedLinks.delete(val); else state.selectedLinks.add(val);
        render();
      }
      else if (act === 'lnkAll') {
        const qRun = !!(state.queue && (state.queue.pending > 0 || state.queue.active || state.queue.cooldownSeconds > 0));
        state.selectedLinks = new Set(state.links.filter(x => x.status === 'pending' || x.status === 'failed' || (!qRun && (x.status === 'queued' || x.status === 'parsing'))).map(x => x.id));
        render();
      }
      else if (act === 'lnkNone') { state.selectedLinks = new Set(); render(); }
      else if (act === 'lnkParseSel') parseLinks({ ids: [...state.selectedLinks] });
      else if (act === 'lnkParseAll') parseLinks({ allPending: true });
      else if (act === 'lnkParseOne') parseLinks({ ids: [val] });
      else if (act === 'lnkPreviewOne') previewLinkById(val);
      else if (act === 'lnkDelOne') removeLinks({ id: val });
      else if (act === 'lnkClearDone') removeLinks({ clearDone: true });
      else if (act === 'lnkClearFailed') {
        const ids = state.links.filter(x => x.status === 'failed').map(x => x.id);
        if (ids.length) removeLinks({ ids, clearFailed: true });
      }
      else if (act === 'lnkDelSel') {
        const ids = [...state.selectedLinks];
        if (ids.length) removeLinks({ ids });
      }
      else if (act === 'lnkClearAll') {
        if (state.links.length && confirm(`确定清空列表中全部 ${state.links.length} 条链接？（不影响已收藏进画廊的图片）`)) {
          removeLinks({ clearAll: true });
        }
      }
      else if (act === 'qRetry') queueAction('retry-failed');
      else if (act === 'qPause') queueAction('pause');
      else if (act === 'qResume') queueAction('resume');
      else if (act === 'qStop') queueAction('stop');
      else if (act === 'qClear') queueAction('clear-logs');
      else if (act === 'openLightbox' && val) { state.lightboxId = val; render(); }
      else if (act === 'lbDelete' && val) {
        const curList = lightboxItems();
        const idx = curList.findIndex(x => x.id === val);
        const nextItem = curList[idx + 1] || curList[idx - 1] || null;
        state.lightboxId = nextItem ? nextItem.id : null;
        deleteTarget({ id: val });
      }
      else if (act === 'closeLightbox') {
        if (!btn.classList.contains('v-lightbox') || e.target === btn) {
          state.lightboxId = null;
          render();
        }
      }
      else if (act === 'expBackup') exportVault('backup');
      else if (act === 'expHtml') exportVault('html');
      else if (act === 'expFolders') exportVault('folders');
      else if (act === 'impZip') zipInp?.click();
      else if (act === 'saveCk') saveCookies();
      else if (act === 'clearCk') clearCookie(val);
      else if (act === 'addCol') addCollection();
      else if (act === 'delCol') deleteCollection(val);
      else if (act === 'clearEmptyCols') clearEmptyCollections();
      else if (act === 'toggleAuthors') { state.showAllAuthors = !state.showAllAuthors; render(); }
      else if (act === 'mode') {
        if (val === 'groups' || val === 'expanded' || val === 'all') {
          state.filterType = 'all';
          state.filterValue = '';
        }
        state.viewMode = val;
        state.expandedGroup = null;
        render();
      }
      else if (act === 'clearFilter') {
        state.filterType = 'all'; state.filterValue = '';
        state.historyRange = 'all'; state.platformFilter = 'all'; state.search = '';
        state.expandedGroup = null;
        render();
      }
      else if (act === 'toggleExpandAll') { state.viewMode = state.viewMode === 'expanded' ? 'groups' : 'expanded'; state.expandedGroup = null; render(); }
      else if (act === 'filter') { state.filterType = btn.dataset.ft; state.filterValue = btn.dataset.fv; state.expandedGroup = null; render(); }
      else if (act === 'openGroup') { state.expandedGroup = val; render(); }
      else if (act === 'closeGroup') { state.expandedGroup = null; render(); }
      else if (act === 'star') { const it = state.items.find(x => x.id === val); if (it) toggleStar(it); }
      else if (act === 'toLight') { const it = state.items.find(x => x.id === val); if (it) sendToStudio([it], false); }
      else if (act === 'toRef') { const it = state.items.find(x => x.id === val); if (it) sendToStudio([it], true); }
      else if (act === 'groupToRef') { const grp = state.items.filter(x => x.groupId === val); if (grp.length) sendToStudio(grp, true); }
      else if (act === 'delItem') deleteTarget({ id: val });
      else if (act === 'delGroup') deleteTarget({ groupId: val });
      else if (act === 'clearGallery') clearVaultGallery();
      else if (act === 'splitItem') splitVaultItem(val);
      else if (act === 'batchClean') batchSplitAndTrim();
      else if (act === 'pvToggle' && state.preview) {
        const s = state.preview.selected;
        if (s.has(val)) s.delete(val); else s.add(val);
        render();
      }
      else if (act === 'pvAll' && state.preview) {
        state.preview.selected = new Set(state.preview.candidates.map(c => c.file));
        render();
      }
      else if (act === 'pvNone' && state.preview) {
        state.preview.selected = new Set();
        render();
      }
      else if (act === 'pvInvert' && state.preview) {
        const next = new Set();
        for (const c of state.preview.candidates) if (!state.preview.selected.has(c.file)) next.add(c.file);
        state.preview.selected = next;
        render();
      }
      else if (act === 'pvCommit') commitPreview(false);
      else if (act === 'pvCancel') commitPreview(true);
    });
  }

  async function open() {
    if (!available()) { toast('灵感收藏夹需在桌面版（LightScope.exe）中使用'); return; }
    bindDialog();
    if (!dialogEl) return;
    dialogEl.showModal();
    startQueuePolling();
    render();
    try { await loadList(); } catch (e) { state.statusText = e.message; render(); }
  }

  // 初始化顶部入口按钮
  function initVaultBtn() {
    const btn = document.getElementById('vaultBtn');
    if (btn) {
      btn.hidden = !available();
      btn.onclick = () => open();
    }
    if (available()) loadList().catch(() => {});
  }
  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', initVaultBtn);
  else initVaultBtn();

  return { available, open, loadList, saveCurrentPhoto, classifyImageData };
})();
