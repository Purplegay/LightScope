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
    // 1. 完整网页链接
    const web = str.match(/https?:\/\/(?:www\.)?(?:xiaohongshu\.com\/(?:explore|discovery\/item)\/[a-f0-9]{24}[^\s"'<>\\]*|xhslink\.com\/[^\s"'<>\\]+)/i);
    if (web) return web[0].replace(/\\u0026/gi, '&').replace(/\\u002F/gi, '/');
    // 2. 小红书 App/IM 卡片内部协议 xhsdiscover://item/<24hex>?xsec_token=...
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

  // 深度扫描右侧聊天窗口已渲染的卡片（同时兼容 Vue 3 / Vue 2 / React Fiber / DOM dataset）
  function scanVueCards() {
    if (!isChatContext()) return;
    const found = [];
    const visited = new WeakSet();
    const minX = window.innerWidth * 0.25;
    const imgs = document.querySelectorAll('img[src*="xhscdn.com"]');
    let cardCount = 0;
    for (const img of imgs) {
      const rect = img.getBoundingClientRect();
      if (rect.left < minX || rect.width < 90 || rect.height < 90) continue;
      cardCount++;
      let el = img;
      const beforeCard = found.length;
      for (let up = 0; up < 16 && el; up++, el = el.parentElement) {
        // 1. DOM data-* attributes
        if (el.dataset) {
          for (const k of Object.keys(el.dataset)) {
            const v = el.dataset[k];
            if (isHex24(v) && /note|item|target|id/i.test(k)) {
              found.push({ id: v.toLowerCase(), url: `https://www.xiaohongshu.com/explore/${v}`, title: '', author: '', cover: img.src });
            } else {
              const u = extractNoteUrlFromString(v);
              if (u) found.push({ id: u, url: u, title: '', author: '', cover: img.src });
            }
          }
        }
        // 2. Vue 3 component & vnode
        const comp = el.__vueParentComponent;
        if (comp && !visited.has(comp)) {
          visited.add(comp);
          try { if (comp.props) scanObject(comp.props, found, 0); } catch {}
          try { if (comp.setupState) scanObject(comp.setupState, found, 0); } catch {}
          try { if (comp.data) scanObject(comp.data, found, 0); } catch {}
          try { if (comp.ctx) scanObject(comp.ctx, found, 0); } catch {}
        }
        if (el.__vnode?.props && !visited.has(el.__vnode.props)) {
          visited.add(el.__vnode.props);
          try { scanObject(el.__vnode.props, found, 0); } catch {}
        }
        // 3. Vue 2 instance
        if (el.__vue__ && !visited.has(el.__vue__)) {
          visited.add(el.__vue__);
          try { if (el.__vue__.$props) scanObject(el.__vue__.$props, found, 0); } catch {}
          try { if (el.__vue__.$data) scanObject(el.__vue__.$data, found, 0); } catch {}
        }
        // 4. React Fiber / React Props
        let ownKeys = [];
        try { ownKeys = Object.keys(el); } catch {}
        for (const k of ownKeys) {
          if (k.startsWith('__reactProps')) {
            const rp = el[k];
            if (rp && !visited.has(rp)) {
              visited.add(rp);
              try { scanObject(rp, found, 0); } catch {}
            }
          } else if (k.startsWith('__reactFiber') || k.startsWith('__reactInternalInstance')) {
            let fiber = el[k];
            for (let step = 0; step < 12 && fiber; step++, fiber = fiber.return) {
              if (visited.has(fiber)) break;
              visited.add(fiber);
              try { if (fiber.memoizedProps) scanObject(fiber.memoizedProps, found, 0); } catch {}
              try { if (fiber.memoizedState) scanObject(fiber.memoizedState, found, 0); } catch {}
            }
          }
        }
      }
      if (found.length > beforeCard) {
        for (let k = beforeCard; k < found.length; k++) {
          if (!found[k].cover && img.src && !/avatar/i.test(img.src)) found[k].cover = img.src;
        }
      }
    }
    if (cardCount > 0 && found.length === 0) {
      // 仅在开发排障时输出首个卡片节点挂接的属性名（不含隐私）
      const firstImg = [...imgs].find(i => { const r = i.getBoundingClientRect(); return r.left >= minX && r.width >= 90 && r.height >= 90; });
      if (firstImg) {
        const chain = [];
        let p = firstImg;
        for (let i = 0; i < 6 && p; i++, p = p.parentElement) {
          chain.push({ tag: p.tagName, cls: String(p.className || '').slice(0, 40), keys: Object.keys(p).filter(k => k.startsWith('__')).slice(0, 5) });
        }
        console.info('[LightScope] 未从群聊卡片读到 note_id，节点特征：', chain);
      }
    }
    emitNotes(found);
  }

  window.addEventListener('message', e => {
    if (e.source === window && e.data?.source === 'lightscope-xhs-scan') scanVueCards();
  });

  // 1. 监听 window.open（用户在群聊中点开任意笔记卡片时，立刻捕获带完整 xsec_token 的真实跳转网址）
  const origOpen = window.open;
  if (typeof origOpen === 'function') {
    window.open = function (url, ...rest) {
      try {
        const u = extractNoteUrlFromString(String(url || ''));
        if (u) emitNotes([{ id: u, url: u, title: '', author: '', cover: '' }]);
      } catch {}
      return origOpen.call(this, url, ...rest);
    };
  }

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
