// MAIN world 旁路监听：只读小红书网页版已拉取的群聊消息 JSON，不发起额外请求，零风控。
(() => {
  if (window.__lsXhsHooked) return;
  window.__lsXhsHooked = true;

  function emitNotes(notes) {
    if (!notes.length) return;
    window.postMessage({ source: 'lightscope-xhs-hook', notes }, '*');
  }

  function scanObject(obj, out, depth = 0) {
    if (!obj || typeof obj !== 'object' || depth > 8) return;
    if (Array.isArray(obj)) {
      for (let i = 0; i < obj.length; i++) scanObject(obj[i], out, depth + 1);
      return;
    }
    const id = obj.note_id || obj.noteId || obj.id;
    const token = obj.xsec_token || obj.xsecToken || '';
    if (typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id)) {
      const title = obj.title || obj.display_title || obj.desc || obj.note_title || '';
      const author = obj.user?.nickname || obj.author?.nickname || obj.nickname || obj.author_name || '';
      const url = token
        ? `https://www.xiaohongshu.com/explore/${id}?xsec_token=${encodeURIComponent(token)}&xsec_source=pc_chat`
        : `https://www.xiaohongshu.com/explore/${id}`;
      out.push({ id: id.toLowerCase(), url, title: String(title || '').slice(0, 80), author: String(author || '').slice(0, 40) });
    }
    for (const key of Object.keys(obj)) {
      const val = obj[key];
      if (typeof val === 'string' && val.length > 20 && val.length < 40000 && (val.includes('note_id') || val.includes('noteId') || val.includes('xiaohongshu.com/explore/'))) {
        try {
          const parsed = JSON.parse(val);
          scanObject(parsed, out, depth + 1);
        } catch {
          const m = val.match(/https?:\/\/(?:www\.)?(?:xiaohongshu\.com\/(?:explore|discovery\/item)\/[a-f0-9]{24}[^\s"'<>]*|xhslink\.com\/[^\s"'<>]+)/gi);
          if (m) for (const u of m) out.push({ id: u, url: u, title: '', author: '' });
        }
      } else if (val && typeof val === 'object') {
        scanObject(val, out, depth + 1);
      }
    }
  }

  function inspectText(text) {
    if (!text || text.length < 24 || (!text.includes('note') && !text.includes('explore') && !text.includes('xhslink'))) return;
    try {
      const data = JSON.parse(text);
      const found = [];
      scanObject(data, found, 0);
      emitNotes(found);
    } catch {}
  }

  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = async function (...args) {
      const resp = await origFetch.apply(this, args);
      try {
        const ct = resp.headers?.get('content-type') || '';
        if (ct.includes('json')) {
          resp.clone().text().then(inspectText).catch(() => {});
        }
      } catch {}
      return resp;
    };
  }

  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', () => {
      try {
        if (this.responseType === '' || this.responseType === 'text') inspectText(this.responseText);
      } catch {}
    });
    return origSend.apply(this, args);
  };
})();
