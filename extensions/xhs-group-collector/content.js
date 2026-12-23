// LightScope 小红书群聊自动收藏 Content Script
(() => {
  if (window.__lsXhsPanelMounted) return;
  window.__lsXhsPanelMounted = true;

  const discovered = new Map(); // key -> { url, title, author, cover }
  const sentKeys = new Set();
  let autoWatch = false;
  let connected = false;
  let autoTimer = null;
  let lastGroup = '';
  let lastChatPath = location.pathname;
  let pingTimer = null;

  function isChatPage() {
    if (/\/(notification|message|chat|im)\b/i.test(location.pathname)) return true;
    return !!document.querySelector('textarea[placeholder*="发消息"], [contenteditable][placeholder*="发消息"], input[placeholder*="发消息"]');
  }

  function syncGroupIsolation() {
    if (!isChatPage()) return false;
    const cur = detectGroupName();
    if (cur && !lastGroup) lastGroup = cur;
    return false;
  }

  // 仅当用户在左侧会话列表实际点击切换会话时，才重置当前群缓存（向上翻历史绝不清空）
  document.addEventListener('click', e => {
    if (!isChatPage()) return;
    if (e.clientX > window.innerWidth * 0.30 || e.clientX < 60) return;
    setTimeout(() => {
      const cur = detectGroupName();
      if (cur && cur !== lastGroup) {
        lastGroup = cur;
        discovered.clear();
        if (autoWatch) {
          scanDom(true);
          setTimeout(() => {
            for (const k of discovered.keys()) sentKeys.add(k);
            updatePanel();
          }, 260);
        }
        updatePanel();
      }
    }, 350);
  }, true);

  function noteKey(url, cover = '') {
    const m = String(url || '').match(/(?:explore|discovery\/item)\/([a-f0-9]{24})/i);
    if (m) return 'xhs:' + m[1].toLowerCase();
    if (url && /^https?:\/\//i.test(url)) return url.trim();
    return cover ? 'cover:' + cover.split('?')[0] : '';
  }

  function isRealNoteUrl(u) {
    return /xiaohongshu\.com\/(?:explore|discovery\/item)\/[a-f0-9]{24}|xhslink\.com\//i.test(String(u || ''));
  }

  function recordNote(item) {
    const url = (item?.url || '').trim();
    const cover = (item?.cover || '').trim();
    // 严格只收录真正的笔记跳转网址，绝不把封面 .jpg / xhscdn.com 缩略图当成笔记链接
    if (!isRealNoteUrl(url)) return false;
    const k = noteKey(url, cover);
    if (!k) return false;
    const prev = discovered.get(k);
    const hasToken = u => String(u || '').includes('xsec_token');
    let betterUrl = prev?.url || url;
    if (!prev || (!hasToken(prev.url) && hasToken(url))) betterUrl = url;

    const merged = {
      url: betterUrl,
      title: item.title || prev?.title || '',
      author: item.author || prev?.author || '',
      cover: cover || prev?.cover || ''
    };
    const isNew = !prev;
    discovered.set(k, merged);
    return isNew;
  }

  // 精准识别当前群聊名（如“学习群”），绝不被滚动上来的日期/消息人名干扰
  function detectGroupName() {
    const minX = window.innerWidth * 0.26, maxX = window.innerWidth * 0.62;
    const badNames = new Set(['消息', '小红书', '通知', '首页', '发现', '发布', '我', '直播', 'RED', '点点', '刚刚', '昨天']);
    const isDateLike = s => /^\d{1,2}[:：]\d{2}$|^\d{1,2}月\d{1,2}日|^星期[一二三四五六日天]|^周[一二三四五六日天]|^昨天|^前天/.test(s);
    // 1. 优先查右侧固定顶部栏（y <= 78px）内的群名
    const candidates = [];
    const els = document.querySelectorAll('header, [class*="header"], [class*="title"], [class*="name"], span, div, h1, h2, h3');
    for (const el of els) {
      if (el.children.length > 2) continue;
      const rect = el.getBoundingClientRect();
      if (rect.left < minX || rect.left > maxX || rect.top < 4 || rect.top > 78 || rect.height < 14 || rect.height > 48 || rect.width < 16) continue;
      if (el.closest('#ls-xhs-collector')) continue;
      const t = (el.textContent || '').trim().replace(/\s+/g, ' ');
      if (!t || t.length > 28 || badNames.has(t) || isDateLike(t)) continue;
      candidates.push({ t, x: rect.left, y: rect.top, fs: parseFloat(getComputedStyle(el).fontSize) || 14 });
    }
    if (candidates.length) {
      candidates.sort((a, b) => (a.y - b.y) || (a.x - b.x) || (b.fs - a.fs));
      return candidates[0].t;
    }
    // 2. 兜底：左侧会话列表中当前高亮/选中的会话名
    const active = document.querySelector('[class*="active"] [class*="name"], [class*="selected"] [class*="name"]');
    const at = (active?.textContent || '').trim().split('\n')[0].trim();
    if (at && at.length <= 28 && !badNames.has(at) && !isDateLike(at)) return at;
    return lastGroup || '小红书群聊';
  }

  function scanDom(skipIsolation = false) {
    if (!isChatPage()) { updatePanel(); return 0; }
    if (!skipIsolation) syncGroupIsolation();
    let added = 0;
    // 通知 MAIN world 扫描当前群聊卡片的 Vue3 组件数据
    window.postMessage({ source: 'lightscope-xhs-scan' }, '*');

    // 仅扫描右侧聊天区（避开左侧导航、会话列表、首页推荐）
    const minX = window.innerWidth * 0.28;
    document.querySelectorAll('a[href*="/explore/"], a[href*="/discovery/item/"], a[href*="xhslink.com"]').forEach(a => {
      const rect = a.getBoundingClientRect();
      if (rect.left < minX || rect.width < 10) return;
      const href = a.href || a.getAttribute('href') || '';
      if (!href) return;
      const full = href.startsWith('http') ? href : new URL(href, location.origin).href;
      const img = a.querySelector('img[src*="xhscdn.com"]');
      const title = (a.innerText || a.getAttribute('title') || '').trim().split('\n')[0].slice(0, 80);
      if (title.includes('仅自己可见')) return;
      if (recordNote({ url: full, title, author: '', cover: img?.src || '' })) added++;
    });

    // 用右侧聊天区卡片 DOM 补全已发现笔记的标题/作者，绝不把封面 jpg 直链当笔记网址入列
    document.querySelectorAll('img[src*="xhscdn.com"]').forEach(img => {
      if (!img.src || /avatar|picasso-static\/fe-platform/i.test(img.src)) return;
      const rect = img.getBoundingClientRect();
      if (rect.left < minX || rect.width < 110 || rect.height < 110) return;
      let card = img.parentElement;
      for (let i = 0; i < 5 && card; i++) {
        const cr = card.getBoundingClientRect();
        if (cr.width <= 380 && cr.height >= rect.height + 24 && (card.innerText || '').trim().length >= 2) break;
        card = card.parentElement;
      }
      if (!card) return;
      const lines = (card.innerText || '').split('\n').map(s => s.trim()).filter(Boolean);
      const title = (lines[0] || '').slice(0, 80);
      const author = (lines[1] || '').slice(0, 40);
      if (!title || title.includes('仅自己可见')) return;
      for (const v of discovered.values()) {
        if (v.cover && v.cover.split('?')[0] === img.src.split('?')[0]) {
          if (!v.title) v.title = title;
          if (!v.author) v.author = author;
          return;
        }
      }
    });

    return added;
  }

  window.addEventListener('message', e => {
    if (e.source !== window || e.data?.source !== 'lightscope-xhs-hook') return;
    if (!isChatPage()) return;
    let changed = false;
    for (const n of e.data.notes || []) {
      if ((n.title || '').includes('仅自己可见')) continue;
      if (n.cover) {
        const ck = 'cover:' + n.cover.split('?')[0];
        if (discovered.has(ck)) {
          const old = discovered.get(ck);
          discovered.delete(ck);
          n.title = n.title || old.title;
          n.author = n.author || old.author;
        }
      }
      if (recordNote(n)) changed = true;
    }
    updatePanel();
    if (changed && autoWatch) scheduleAutoPush();
  });

  function sendMsg(payload) {
    if (!chrome?.runtime?.id) {
      if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
      return Promise.resolve({ ok: false, error: '扩展已更新，请按 F5 刷新当前小红书页面' });
    }
    return new Promise(resolve => {
      try {
        chrome.runtime.sendMessage(payload, r => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message || '扩展通信中断，请刷新页面' });
          } else {
            resolve(r || { ok: false, error: '扩展通信失败' });
          }
        });
      } catch (e) {
        if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
        resolve({ ok: false, error: '扩展已更新，请按 F5 刷新当前小红书页面' });
      }
    });
  }

  async function checkPing() {
    const res = await sendMsg({ type: 'ping' });
    connected = !!res.ok;
    updatePanel();
  }

  async function pushNotes(onlyUnsent = false) {
    scanDom();
    await new Promise(r => setTimeout(r, 240));
    const list = [];
    for (const [k, item] of discovered.entries()) {
      if (onlyUnsent && sentKeys.has(k)) continue;
      list.push({ k, ...item });
    }
    if (!list.length) {
      setNote(onlyUnsent ? '暂无新分享的笔记' : '当前页面暂未识别到笔记卡片，可点开群聊或上下滚动加载');
      setProgress(0, 0);
      return;
    }
    const group = detectGroupName();
    const BATCH = 40;
    let totalAdded = 0, totalSkipped = 0, sent = 0;
    setProgress(0, list.length, `准备推送 ${list.length} 条到「${group}」…`);
    for (let i = 0; i < list.length; i += BATCH) {
      const chunk = list.slice(i, i + BATCH);
      const res = await sendMsg({
        type: 'collect',
        collection: group,
        items: chunk.map(({ url, title, author, cover }) => ({ url, title, author, cover }))
      });
      if (!res.ok) {
        connected = false;
        setProgress(sent, list.length, `推送中断 (${sent}/${list.length})：${res.error || '请确认 LightScope.exe 正在运行'}`);
        updatePanel();
        return;
      }
      connected = true;
      for (const it of chunk) sentKeys.add(it.k);
      sent += chunk.length;
      totalAdded += (res.data.added ?? res.data.queued ?? 0);
      totalSkipped += (res.data.skipped ?? 0);
      setProgress(sent, list.length, `推送进度 ${sent} / ${list.length}（新增 ${totalAdded} · 跳过 ${totalSkipped}）`);
    }
    setNote(`完成：已提取 ${totalAdded} 条到待解析列表，跳过重复 ${totalSkipped} 条（合集：${group}）`);
    updatePanel();
  }

  function scheduleAutoPush() {
    clearTimeout(autoTimer);
    autoTimer = setTimeout(() => { if (autoWatch) pushNotes(true); }, 2000);
  }

  // 右下角轻量悬浮面板
  const box = document.createElement('div');
  box.id = 'ls-xhs-collector';
  box.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:2147483647;background:#101724;color:#eaf2ff;border:1px solid #2a3b58;border-radius:12px;padding:10px 12px;font:12.5px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;box-shadow:0 10px 28px rgba(0,0,0,.45);width:270px';
  box.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px">
      <strong style="font-size:13px">★ LightScope 群聊收藏</strong>
      <span id="ls-dot" style="font-size:11px;color:#93a9c8">检测中…</span>
    </div>
    <div id="ls-info" style="font-size:11.5px;color:#9fb6d4;margin-bottom:8px">当前群：识别中 · 已发现 0 条笔记</div>
    <div style="display:flex;gap:6px;flex-wrap:wrap">
      <button id="ls-sync" style="flex:1;background:#3a8dff;color:#061224;border:0;border-radius:7px;padding:6px 8px;font-weight:600;cursor:pointer">提取到列表</button>
      <button id="ls-auto" style="background:#1c2940;color:#d6e6fb;border:1px solid #304568;border-radius:7px;padding:6px 8px;cursor:pointer">自动提取：关</button>
      <button id="ls-ck" style="background:#1c2940;color:#d6e6fb;border:1px solid #304568;border-radius:7px;padding:6px 8px;cursor:pointer" title="同步完整小红书登录态到本机 LightScope">同步Cookie</button>
    </div>
    <div id="ls-prog" style="display:none;margin-top:7px">
      <div style="height:6px;background:#1c2940;border-radius:999px;overflow:hidden">
        <div id="ls-prog-bar" style="height:100%;width:0%;background:linear-gradient(90deg,#3a8dff,#5ad497);transition:width .2s ease"></div>
      </div>
    </div>
    <div id="ls-msg" style="margin-top:6px;font-size:11px;color:#8fa6c5;word-break:break-all"></div>
  `;
  document.documentElement.appendChild(box);

  const dotEl = box.querySelector('#ls-dot');
  const infoEl = box.querySelector('#ls-info');
  const msgEl = box.querySelector('#ls-msg');
  const progEl = box.querySelector('#ls-prog');
  const progBar = box.querySelector('#ls-prog-bar');
  const autoBtn = box.querySelector('#ls-auto');

  function setNote(t) { if (msgEl) msgEl.textContent = t; }
  function setProgress(done, total, text) {
    if (!progEl || !progBar) return;
    if (!total) { progEl.style.display = 'none'; progBar.style.width = '0%'; return; }
    progEl.style.display = 'block';
    const pct = Math.min(100, Math.round((done / total) * 100));
    progBar.style.width = pct + '%';
    if (text) setNote(text);
  }
  function updatePanel() {
    const inChat = isChatPage();
    box.style.display = inChat ? 'block' : 'none';
    if (!inChat) return;
    if (dotEl) {
      dotEl.textContent = connected ? '● 已连本机' : '○ 未连 LightScope';
      dotEl.style.color = connected ? '#5ad497' : '#ff9a76';
    }
    if (infoEl) infoEl.textContent = `当前：${detectGroupName()} · 已发现 ${discovered.size} 条笔记`;
    if (autoBtn) {
      autoBtn.textContent = autoWatch ? '自动提取：开' : '自动提取：关';
      autoBtn.style.borderColor = autoWatch ? '#5ad497' : '#304568';
    }
  }

  box.querySelector('#ls-sync').onclick = () => pushNotes(false);
  box.querySelector('#ls-auto').onclick = () => {
    autoWatch = !autoWatch;
    chrome.storage?.local?.set({ lsAutoWatch: autoWatch });
    if (autoWatch) {
      // 开启自动提取时，将当前已加载的历史记录标记为基线，绝不自动推送历史，只收此后新发
      scanDom(true);
      setProgress(0, 0);
      setTimeout(() => {
        for (const k of discovered.keys()) sentKeys.add(k);
        setNote(`已开启自动提取（已忽略当前 ${discovered.size} 条历史，仅提取此后新发笔记）`);
        updatePanel();
      }, 260);
    } else {
      setNote('已暂停自动提取');
    }
    updatePanel();
  };
  box.querySelector('#ls-ck').onclick = async () => {
    setNote('正在同步完整小红书 Cookie 到本机…');
    const res = await sendMsg({ type: 'syncCookie' });
    if (res.ok) setNote(`已同步小红书 Cookie（${res.len} 字符，仅存本机）`);
    else setNote('同步失败：' + (res.error || '请确认 LightScope.exe 已运行'));
  };

  chrome.storage?.local?.get(['lsAutoWatch'], v => {
    if (v?.lsAutoWatch) {
      autoWatch = true;
      // 刷新页面恢复自动提取时，先忽略当前已加载的历史，只收新消息
      setTimeout(() => {
        scanDom(true);
        for (const k of discovered.keys()) sentKeys.add(k);
        updatePanel();
      }, 600);
    }
  });

  let moTimer = null;
  const mo = new MutationObserver(() => {
    clearTimeout(moTimer);
    moTimer = setTimeout(() => {
      if (scanDom() > 0) {
        updatePanel();
        if (autoWatch) scheduleAutoPush();
      }
    }, 250);
  });
  mo.observe(document.body, { childList: true, subtree: true });

  scanDom();
  checkPing();
  pingTimer = setInterval(() => {
    const curPath = location.pathname;
    if (curPath !== lastChatPath) {
      const bothChats = /^\/chat\/\d+/.test(lastChatPath) && /^\/chat\/\d+/.test(curPath);
      lastChatPath = curPath;
      lastGroup = detectGroupName();
      // 仅当真正从一个群 /chat/A 切换到另一个群 /chat/B 时才清空，SPA 初次进入 /chat/A 绝不清空
      if (bothChats) {
        discovered.clear();
        updatePanel();
      }
    }
    checkPing();
  }, 4000);
})();
