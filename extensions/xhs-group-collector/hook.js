// MAIN world 旁路监听：从小红书群聊 JSON / WebSocket / Vue3 组件树 / window.open 提取真实笔记跳转链接（含 xsec_token），绝不把封面 jpg 当网址。
(() => {
  if (window.__lsXhsHooked) return;
  window.__lsXhsHooked = true;

  function isChatContext() {
    if (/\/(notification|message|chat|im)\b/i.test(location.pathname)) return true;
    return !!document.querySelector('textarea[placeholder*="发消息"], [contenteditable][placeholder*="发消息"], input[placeholder*="发消息"]');
  }

  function isIgnoredApiUrl(url) {
    return /\/(homefeed|user_posted|user\/collect|user\/like|feed\/recommend|search\/notes|activity)/i.test(String(url || ''));
  }

  function emitNotes(notes) {
    if (!notes.length) return;
    window.postMessage({ source: 'lightscope-xhs-hook', notes }, '*');
  }

  const isHex24 = v => typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v);

  function extractNoteUrlFromString(str) {
    if (typeof str !== 'string' || str.length < 16) return null;
    // 1. 完整网页链接或协议相对链接
    const web = str.match(/(?:https?:)?\/\/(?:www\.)?(?:xiaohongshu\.com\/(?:explore|discovery\/item)\/[a-f0-9]{24}[^\s"'<>\\]*|xhslink\.com\/[^\s"'<>\\]+)/i);
    if (web) {
      let u = web[0].replace(/\\u0026/gi, '&').replace(/\\u002F/gi, '/');
      if (u.startsWith('//')) u = 'https:' + u;
      return u;
    }
    // 2. 相对路径 /explore/<24hex>?xsec_token=... 或 /discovery/item/<24hex>
    const rel = str.match(/(?:^|[\s"'=(])(\/(?:explore|discovery\/item)\/[a-f0-9]{24}[^\s"'<>\\]*)/i);
    if (rel) {
      return 'https://www.xiaohongshu.com' + rel[1].replace(/\\u0026/gi, '&').replace(/\\u002F/gi, '/');
    }
    // 3. 小红书 App/IM 卡片内部协议 xhsdiscover://item/<24hex>?xsec_token=...
    const disc = str.match(/xhsdiscover:\/\/(?:item|note)\/([a-f0-9]{24})([^\s"'<>\\]*)/i);
    if (disc) {
      const qs = (disc[2] || '').replace(/\\u0026/gi, '&');
      return `https://www.xiaohongshu.com/explore/${disc[1]}${qs}`;
    }
    return null;
  }

  function pickCover(obj) {
    const candidates = [
      obj.cover?.url_default, obj.cover?.urlDefault, obj.cover?.url, obj.cover?.info_list?.[0]?.url,
      obj.image_list?.[0]?.url_default, obj.image_list?.[0]?.urlDefault, obj.image_list?.[0]?.url,
      obj.imageList?.[0]?.urlDefault, obj.imageList?.[0]?.url,
      obj.cover_url, obj.coverUrl, obj.imgUrl, obj.img_url, obj.picUrl, obj.pic_url,
      obj.thumbUrl, obj.thumb_url, obj.img, obj.image, obj.pic, obj.thumb
    ];
    for (const u of candidates) {
      if (typeof u === 'string' && /^https?:\/\/.+xhscdn\.com/i.test(u) && !/avatar|picasso-static\/fe-platform/i.test(u)) return u;
    }
    return '';
  }

  function scanObject(obj, out, depth = 0, seen = new WeakSet()) {
    if (!obj || typeof obj !== 'object' || depth > 10) return;
    if (seen.has(obj)) return;
    seen.add(obj);

    if (Array.isArray(obj)) {
      for (let i = 0; i < obj.length && i < 150; i++) scanObject(obj[i], out, depth + 1, seen);
      return;
    }

    // 检查是否直接包含跳转链接字段（jump_url / link / note_url / url / schema）
    let directUrl = '';
    for (const lk of ['jump_url', 'jumpUrl', 'note_url', 'noteUrl', 'link', 'schema', 'url', 'href']) {
      let lv;
      try { lv = obj[lk]; } catch { continue; }
      const hit = extractNoteUrlFromString(lv);
      if (hit) { directUrl = hit; break; }
    }

    const cover = pickCover(obj);
    const title = String(obj.title || obj.display_title || obj.note_title || obj.desc || '').slice(0, 80);
    const author = String(obj.user?.nickname || obj.author?.nickname || obj.user_info?.nickname || obj.nickname || obj.author_name || '').slice(0, 40);
    const explicitId = obj.note_id || obj.noteId || obj.item_id || obj.itemId;
    const token = obj.xsec_token || obj.xsecToken || '';
    const hasNoteShape = !!(
      explicitId || token || directUrl || cover ||
      obj.note_card || obj.noteCard ||
      obj.image_list || obj.imageList ||
      obj.display_title || obj.note_title ||
      (title && (obj.type === 'normal' || obj.type === 'video' || obj.user || obj.author || obj.nickname))
    );
    const id = isHex24(explicitId) ? explicitId
      : (hasNoteShape && isHex24(obj.target_id || obj.targetId) ? (obj.target_id || obj.targetId)
        : (hasNoteShape && isHex24(obj.id) ? obj.id : ''));

    if (directUrl) {
      out.push({ id: id ? id.toLowerCase() : directUrl, url: directUrl, title, author, cover });
    } else if (id && (token || cover || title)) {
      const url = token
        ? `https://www.xiaohongshu.com/explore/${id}?xsec_token=${encodeURIComponent(token)}&xsec_source=pc_chat`
        : `https://www.xiaohongshu.com/explore/${id}`;
      out.push({ id: id.toLowerCase(), url, title, author, cover });
    }

    let keys;
    try { keys = Object.keys(obj); } catch { return; }
    for (let i = 0; i < keys.length && i < 90; i++) {
      const key = keys[i];
      if (key.startsWith('_') || key === 'parent' || key === 'root' || key === 'vnode' || key === 'el' || key === 'subTree' || key === 'appContext') continue;
      let val;
      try { val = obj[key]; } catch { continue; }
      if (typeof val === 'string' && val.length > 16 && val.length < 80000) {
        if ((val[0] === '{' || val[0] === '[') && (val.includes('note') || val.includes('item') || val.includes('xsec') || val.includes('xhsdiscover') || val.includes('explore'))) {
          try { scanObject(JSON.parse(val), out, depth + 1, seen); } catch {}
        } else {
          const u = extractNoteUrlFromString(val);
          if (u) out.push({ id: u, url: u, title: '', author: '', cover: '' });
        }
      } else if (val && typeof val === 'object') {
        scanObject(val, out, depth + 1, seen);
      }
    }
  }

  function inspectText(text, apiUrl = '') {
    if (!isChatContext() || isIgnoredApiUrl(apiUrl)) return;
    if (!text || text.length < 24 || text.length > 1500000) return;
    if (!text.includes('note') && !text.includes('item') && !text.includes('xsec') && !text.includes('xhsdiscover') && !text.includes('explore/') && !text.includes('xhscdn')) return;
    const found = [];
    try {
      const data = JSON.parse(text);
      scanObject(data, found, 0);
    } catch {
      // 非标准 JSON（如二进制 WebSocket 帧解出的可读文本）：直接正则提取跳转链接
      for (const m of text.matchAll(/(?:https?:\/\/(?:www\.)?xiaohongshu\.com\/(?:explore|discovery\/item)\/[a-f0-9]{24}[^\s"'<>\\\x00-\x1f]*|xhsdiscover:\/\/(?:item|note)\/[a-f0-9]{24}[^\s"'<>\\\x00-\x1f]*)/gi)) {
        const u = extractNoteUrlFromString(m[0]);
        if (u) found.push({ id: u, url: u, title: '', author: '', cover: '' });
      }
    }
    emitNotes(found);
  }

  let silentCapture = false;
  let capturedForCard = null;
  let silentUntil = 0;
  const cardCache = new WeakMap(); // cardEl -> { url, title, author, cover }

  function findChatNoteCards() {
    const set = new Set();
    document.querySelectorAll('.xhs-im-bubble-card-note, [class*="bubble-card-note"], [class*="card-note"]').forEach(el => {
      if (el.querySelector('img[src*="xhscdn.com"]')) set.add(el);
    });
    // 兜底：若小红书更换类名，按右侧聊天区含封面图+标题的卡片结构定位
    const minX = window.innerWidth * 0.28;
    document.querySelectorAll('img[src*="xhscdn.com"]').forEach(img => {
      if (!img.src || /avatar|picasso-static\/fe-platform/i.test(img.src)) return;
      const rect = img.getBoundingClientRect();
      if (rect.left < minX || rect.width < 110 || rect.height < 110 || rect.width > 420) return;
      let card = img.closest('.xhs-im-bubble-card-note, [class*="bubble-card-note"], [class*="card-note"], [class*="note-card"]');
      if (!card) {
        let cur = img.parentElement;
        for (let i = 0; i < 4 && cur; i++) {
          const cr = cur.getBoundingClientRect();
          if (cr.width <= 380 && cr.height >= rect.height + 24 && (cur.innerText || '').trim().length >= 1) { card = cur; break; }
          cur = cur.parentElement;
        }
      }
      if (card) set.add(card);
    });
    return [...set];
  }

  function extractFromVueTree(el) {
    const tmp = [];
    let cur = el;
    for (let i = 0; i < 6 && cur; i++) {
      const vc = cur.__vueParentComponent || cur.__vue__;
      if (vc) {
        try { if (vc.props) scanObject(vc.props, tmp, 0); } catch {}
        try { if (vc.setupState) scanObject(vc.setupState, tmp, 0); } catch {}
        try { if (vc.data) scanObject(vc.data, tmp, 0); } catch {}
        try { if (vc.ctx?.$props) scanObject(vc.ctx.$props, tmp, 0); } catch {}
      }
      if (cur.__vnode?.props) {
        try { scanObject(cur.__vnode.props, tmp, 0); } catch {}
      }
      if (tmp.length) break;
      cur = cur.parentElement;
    }
    const withToken = tmp.find(x => x.url && x.url.includes('xsec_token'));
    return withToken || tmp.find(x => x.url) || null;
  }

  // 针对小红书群聊卡片：优先无侵入读 Vue3 组件 props/setupState；若未拿到带 xsec_token 链接，再静默拦截 window.open / a.click 触发单次点击并缓存结果
  function scanVueCards() {
    if (!isChatContext()) return;
    const found = [];
    const cards = findChatNoteCards();
    for (const card of cards) {
      const cached = cardCache.get(card);
      if (cached && cached.url) {
        found.push({ id: cached.url, ...cached });
        continue;
      }
      const img = card.querySelector('img.xhs-im-bubble-card-note-cover, img[src*="xhscdn.com"]');
      const lines = (card.innerText || '').split('\n').map(s => s.trim()).filter(Boolean);
      const title = (lines[0] || '').slice(0, 80);
      const author = (lines[1] || '').slice(0, 40);
      const cover = img?.src || '';
      if (title.includes('仅自己可见')) continue;

      let bestUrl = '';
      const vueHit = extractFromVueTree(card);
      if (vueHit?.url && vueHit.url.includes('xsec_token')) {
        bestUrl = vueHit.url;
      } else {
        capturedForCard = { url: '', title, author, cover };
        silentCapture = true;
        silentUntil = Date.now() + 120;
        try {
          card.click();
          if (!capturedForCard.url && img) img.click();
        } catch {}
        silentCapture = false;
        bestUrl = capturedForCard.url || vueHit?.url || '';
        capturedForCard = null;
      }

      if (bestUrl) {
        const rec = { url: bestUrl, title, author, cover };
        cardCache.set(card, rec);
        found.push({ id: bestUrl, ...rec });
      }
    }
    emitNotes(found);
  }

  window.addEventListener('message', e => {
    if (e.source === window && e.data?.source === 'lightscope-xhs-scan') scanVueCards();
  });

  // 1. 监听 window.open（静默捕获模式下直接收下真实跳转网址且不弹出新标签页）
  const origOpen = window.open;
  if (typeof origOpen === 'function') {
    window.open = function (url, ...rest) {
      const inSilent = silentCapture || Date.now() <= silentUntil;
      try {
        const u = extractNoteUrlFromString(String(url || ''));
        if (u) {
          if (silentCapture && capturedForCard) {
            capturedForCard.url = u;
            return null;
          }
          emitNotes([{ id: u, url: u, title: '', author: '', cover: '' }]);
          if (inSilent) return null;
        }
      } catch {}
      if (inSilent) return null;
      return origOpen.call(this, url, ...rest);
    };
  }

  // 1b. 监听动态 <a>.click()（防止卡片通过创建隐藏 <a> 跳转）
  const origAnchorClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (...args) {
    const inSilent = silentCapture || Date.now() <= silentUntil;
    if (inSilent) {
      try {
        const u = extractNoteUrlFromString(this.href || this.getAttribute('href') || '');
        if (u) {
          if (silentCapture && capturedForCard) capturedForCard.url = u;
          else emitNotes([{ id: u, url: u, title: '', author: '', cover: '' }]);
          return;
        }
      } catch {}
      return;
    }
    return origAnchorClick.apply(this, args);
  };

  // 2. Fetch 旁路（不强限 content-type，兼容所有 JSON / 文本 IM 响应）
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = async function (...args) {
      const reqUrl = typeof args[0] === 'string' ? args[0] : (args[0]?.url || '');
      const resp = await origFetch.apply(this, args);
      try {
        const ct = (resp.headers?.get('content-type') || '').toLowerCase();
        if (!ct || ct.includes('json') || ct.includes('text')) {
          resp.clone().text().then(t => inspectText(t, reqUrl)).catch(() => {});
        }
      } catch {}
      return resp;
    };
  }

  // 3. XHR 旁路
  const origOpenXhr = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__lsUrl = url;
    return origOpenXhr.call(this, method, url, ...rest);
  };
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', () => {
      try { if (this.responseType === '' || this.responseType === 'text') inspectText(this.responseText, this.__lsUrl); } catch {}
    });
    return origSend.apply(this, args);
  };

  // 4. WebSocket 只读旁路（同时兼容文本帧与二进制 ArrayBuffer / Blob 帧）
  const OrigWS = window.WebSocket;
  const decoder = new TextDecoder('utf-8', { fatal: false });
  if (typeof OrigWS === 'function') {
    window.WebSocket = function (...args) {
      const ws = new OrigWS(...args);
      ws.addEventListener('message', ev => {
        try {
          if (typeof ev.data === 'string') inspectText(ev.data, 'ws');
          else if (ev.data instanceof ArrayBuffer) inspectText(decoder.decode(ev.data), 'ws');
          else if (ev.data instanceof Blob) ev.data.arrayBuffer().then(b => inspectText(decoder.decode(b), 'ws')).catch(() => {});
        } catch {}
      });
      return ws;
    };
    window.WebSocket.prototype = OrigWS.prototype;
    Object.assign(window.WebSocket, OrigWS);
  }
})();
