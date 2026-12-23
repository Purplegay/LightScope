// MAIN world 旁路监听：只读小红书网页版已拉取的群聊消息 JSON、WebSocket 与 Vue3 组件树，不发起额外请求，零风控。
(() => {
  if (window.__lsXhsHooked) return;
  window.__lsXhsHooked = true;

  function emitNotes(notes) {
    if (!notes.length) return;
    window.postMessage({ source: 'lightscope-xhs-hook', notes }, '*');
  }

  function isHex24(v) {
    return typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v);
  }

  function pickCover(obj) {
    const candidates = [
      obj.cover?.url_default, obj.cover?.urlDefault, obj.cover?.url, obj.cover?.info_list?.[0]?.url,
      obj.image_list?.[0]?.url_default, obj.image_list?.[0]?.urlDefault, obj.image_list?.[0]?.url,
      obj.imageList?.[0]?.urlDefault, obj.imageList?.[0]?.url,
      obj.cover_url, obj.coverUrl, obj.img, obj.image, obj.pic, obj.thumb
    ];
    for (const u of candidates) {
      if (typeof u === 'string' && /^https?:\/\/.+xhscdn\.com/i.test(u) && !/avatar|picasso-static\/fe-platform/i.test(u)) {
        return u;
      }
    }
    return '';
  }

  function scanObject(obj, out, depth = 0, seen = new WeakSet()) {
    if (!obj || typeof obj !== 'object' || depth > 9) return;
    if (seen.has(obj)) return;
    seen.add(obj);

    if (Array.isArray(obj)) {
      for (let i = 0; i < obj.length && i < 120; i++) scanObject(obj[i], out, depth + 1, seen);
      return;
    }

    // 严格区分真正的笔记对象，绝不把群 ID / 用户 ID 的通用 obj.id 当作 note_id
    const explicitId = obj.note_id || obj.noteId;
    const token = obj.xsec_token || obj.xsecToken || '';
    const hasNoteShape = !!(
      explicitId ||
      token ||
      obj.note_card || obj.noteCard ||
      obj.image_list || obj.imageList ||
      obj.display_title || obj.note_title ||
      (obj.cover && (obj.title || obj.desc || obj.type === 'normal' || obj.type === 'video'))
    );
    const id = isHex24(explicitId) ? explicitId : (hasNoteShape && isHex24(obj.id) ? obj.id : '');

    if (id) {
      const title = obj.title || obj.display_title || obj.note_title || obj.desc || '';
      const author = obj.user?.nickname || obj.author?.nickname || obj.user_info?.nickname || obj.nickname || obj.author_name || '';
      const cover = pickCover(obj);
      const url = token
        ? `https://www.xiaohongshu.com/explore/${id}?xsec_token=${encodeURIComponent(token)}&xsec_source=pc_chat`
        : `https://www.xiaohongshu.com/explore/${id}`;
      // 必须有 xsec_token 或真实封面图，杜绝无 token 裸 ID 触发小红书「你访问的页面不见了」
      if (token || cover) {
        out.push({
          id: id.toLowerCase(),
          url,
          title: String(title || '').slice(0, 80),
          author: String(author || '').slice(0, 40),
          cover
        });
      }
    }

    let keys;
    try { keys = Object.keys(obj); } catch { return; }
    for (let i = 0; i < keys.length && i < 80; i++) {
      const key = keys[i];
      if (key.startsWith('_') || key === 'parent' || key === 'root' || key === 'vnode' || key === 'el' || key === 'subTree') continue;
      let val;
      try { val = obj[key]; } catch { continue; }
      if (typeof val === 'string' && val.length > 18 && val.length < 60000) {
        if ((val[0] === '{' || val[0] === '[') && (val.includes('note_id') || val.includes('noteId') || val.includes('xsec_token') || val.includes('xhscdn'))) {
          try { scanObject(JSON.parse(val), out, depth + 1, seen); } catch {}
        } else if (val.includes('xiaohongshu.com/explore/') || val.includes('xiaohongshu.com/discovery/item/') || val.includes('xhslink.com/')) {
          const m = val.match(/https?:\/\/(?:www\.)?(?:xiaohongshu\.com\/(?:explore|discovery\/item)\/[a-f0-9]{24}[^\s"'<>]*|xhslink\.com\/[^\s"'<>]+)/gi);
          if (m) for (const u of m) out.push({ id: u, url: u, title: '', author: '', cover: '' });
        }
      } else if (val && typeof val === 'object') {
        scanObject(val, out, depth + 1, seen);
      }
    }
  }

  function isChatContext() {
    if (/\/(notification|message|chat|im)\b/i.test(location.pathname)) return true;
    return !!document.querySelector('textarea[placeholder*="发消息"], [contenteditable][placeholder*="发消息"], input[placeholder*="发消息"]');
  }

  function isIgnoredApiUrl(url) {
    const u = String(url || '');
    // 排除首页推荐流、个人主页、点赞收藏、活动页等非群聊接口
    return /\/(homefeed|user_posted|user\/collect|user\/like|feed\/recommend|search\/notes|activity)/i.test(u);
  }

  function inspectText(text, apiUrl = '') {
    if (!isChatContext() || isIgnoredApiUrl(apiUrl)) return;
    if (!text || text.length < 24 || (!text.includes('note_id') && !text.includes('noteId') && !text.includes('xsec_token') && !text.includes('explore/'))) return;
    try {
      const data = JSON.parse(text);
      const found = [];
      scanObject(data, found, 0);
      emitNotes(found);
    } catch {}
  }

  // 扫描右侧聊天窗口已渲染的 Vue 3 组件实例，直接提取群聊卡片的 note_id / xsec_token / cover
  function scanVueCards() {
    if (!isChatContext()) return;
    const found = [];
    const visitedComp = new WeakSet();
    const minX = window.innerWidth * 0.25;
    const imgs = document.querySelectorAll('img[src*="xhscdn.com"]');
    for (const img of imgs) {
      const rect = img.getBoundingClientRect();
      if (rect.left < minX || rect.width < 90 || rect.height < 90) continue;
      let el = img;
      for (let up = 0; up < 8 && el; up++, el = el.parentElement) {
        const comp = el.__vueParentComponent;
        if (comp && !visitedComp.has(comp)) {
          visitedComp.add(comp);
          const before = found.length;
          if (comp.props) scanObject(comp.props, found, 0);
          if (comp.setupState) scanObject(comp.setupState, found, 0);
          if (comp.data) scanObject(comp.data, found, 0);
          // 补齐封面图
          if (found.length > before) {
            for (let k = before; k < found.length; k++) {
              if (!found[k].cover && img.src && !/avatar/i.test(img.src)) found[k].cover = img.src;
            }
          }
        }
      }
    }
    emitNotes(found);
  }

  window.addEventListener('message', e => {
    if (e.source === window && e.data?.source === 'lightscope-xhs-scan') {
      scanVueCards();
    }
  });

  // 1. Fetch 旁路
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = async function (...args) {
      const reqUrl = typeof args[0] === 'string' ? args[0] : (args[0]?.url || '');
      const resp = await origFetch.apply(this, args);
      try {
        const ct = resp.headers?.get('content-type') || '';
        if (ct.includes('json')) resp.clone().text().then(t => inspectText(t, reqUrl)).catch(() => {});
      } catch {}
      return resp;
    };
  }

  // 2. XHR 旁路
  const origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__lsUrl = url;
    return origOpen.call(this, method, url, ...rest);
  };
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', () => {
      try { if (this.responseType === '' || this.responseType === 'text') inspectText(this.responseText, this.__lsUrl); } catch {}
    });
    return origSend.apply(this, args);
  };

  // 3. WebSocket 只读旁路（捕获群聊实时推送的新消息）
  const OrigWS = window.WebSocket;
  if (typeof OrigWS === 'function') {
    window.WebSocket = function (...args) {
      const ws = new OrigWS(...args);
      ws.addEventListener('message', ev => {
        try {
          if (typeof ev.data === 'string') inspectText(ev.data);
        } catch {}
      });
      return ws;
    };
    window.WebSocket.prototype = OrigWS.prototype;
    Object.assign(window.WebSocket, OrigWS);
  }
})();
