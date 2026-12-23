// ==UserScript==
// @name         LightScope 小红书群聊自动收藏助手
// @namespace    https://github.com/Purplegay/LightScope
// @version      1.0.0
// @description  离线读取小红书网页版群聊分享的笔记网址，自动去重推送至本机 LightScope（127.0.0.1:47892）灵感收藏夹。
// @match        https://www.xiaohongshu.com/*
// @match        https://xiaohongshu.com/*
// @grant        GM_xmlhttpRequest
// @connect      127.0.0.1
// @run-at       document-start
// ==/UserScript==

(() => {
  'use strict';
  const BRIDGE = 'http://127.0.0.1:47892/api/vault';
  const discovered = new Map();
  const sentKeys = new Set();
  let autoWatch = localStorage.getItem('ls_xhs_auto') === '1';
  let connected = false;
  let autoTimer = null;

  function noteKey(url) {
    const m = String(url).match(/(?:explore|discovery\/item)\/([a-f0-9]{24})/i);
    return m ? 'xhs:' + m[1].toLowerCase() : String(url).trim();
  }
  function recordNote(item) {
    if (!item?.url) return false;
    const k = noteKey(item.url);
    const prev = discovered.get(k);
    const betterUrl = (!prev || (!prev.url.includes('xsec_token') && item.url.includes('xsec_token'))) ? item.url : prev.url;
    discovered.set(k, { url: betterUrl, title: item.title || prev?.title || '', author: item.author || prev?.author || '' });
    return !prev;
  }
  function scanObject(obj, depth = 0) {
    if (!obj || typeof obj !== 'object' || depth > 8) return 0;
    let added = 0;
    if (Array.isArray(obj)) { for (const x of obj) added += scanObject(x, depth + 1); return added; }
    const id = obj.note_id || obj.noteId || obj.id;
    const token = obj.xsec_token || obj.xsecToken || '';
    if (typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id)) {
      const url = token ? `https://www.xiaohongshu.com/explore/${id}?xsec_token=${encodeURIComponent(token)}&xsec_source=pc_chat` : `https://www.xiaohongshu.com/explore/${id}`;
      if (recordNote({ url, title: String(obj.title || obj.display_title || obj.desc || '').slice(0, 80), author: String(obj.user?.nickname || obj.nickname || '').slice(0, 40) })) added++;
    }
    for (const key of Object.keys(obj)) {
      const v = obj[key];
      if (typeof v === 'string' && v.length > 20 && v.length < 40000 && (v.includes('note_id') || v.includes('noteId') || v.includes('xiaohongshu.com/explore/'))) {
        try { added += scanObject(JSON.parse(v), depth + 1); } catch {}
      } else if (v && typeof v === 'object') added += scanObject(v, depth + 1);
    }
    return added;
  }
  function inspectText(t) {
    if (!t || t.length < 24 || (!t.includes('note') && !t.includes('explore'))) return;
    try {
      if (scanObject(JSON.parse(t), 0) > 0) { updateUi(); if (autoWatch) schedulePush(); }
    } catch {}
  }

  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = async function (...args) {
      const resp = await origFetch.apply(this, args);
      try { if ((resp.headers?.get('content-type') || '').includes('json')) resp.clone().text().then(inspectText).catch(() => {}); } catch {}
      return resp;
    };
  }
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', () => { try { if (!this.responseType || this.responseType === 'text') inspectText(this.responseText); } catch {} });
    return origSend.apply(this, args);
  };

  function gmReq(method, path, body) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method, url: BRIDGE + path,
        headers: body ? { 'Content-Type': 'application/json' } : {},
        data: body ? JSON.stringify(body) : undefined,
        onload: r => { try { resolve(JSON.parse(r.responseText)); } catch { reject(Error('响应解析失败')); } },
        onerror: () => reject(Error('无法连接本机 LightScope（127.0.0.1:47892）'))
      });
    });
  }

  function detectGroupName() {
    for (const s of ['[class*="chat-header"] [class*="name"]', '[class*="chat-header"] [class*="title"]', '[class*="im-chat"] header']) {
      const t = (document.querySelector(s)?.textContent || '').trim().split('\n')[0].trim();
      if (t && t.length <= 32 && t !== '消息') return t;
    }
    return '小红书群聊';
  }
  function scanDom() {
    let added = 0;
    document.querySelectorAll('a[href*="/explore/"], a[href*="/discovery/item/"], a[href*="xhslink.com"]').forEach(a => {
      const full = a.href || '';
      if (full && recordNote({ url: full, title: (a.innerText || '').trim().split('\n')[0].slice(0, 80), author: '' })) added++;
    });
    return added;
  }

  let dotEl, infoEl, msgEl, autoBtn;
  function setNote(t) { if (msgEl) msgEl.textContent = t; }
  function updateUi() {
    if (dotEl) { dotEl.textContent = connected ? '● 已连本机' : '○ 未连 LightScope'; dotEl.style.color = connected ? '#5ad497' : '#ff9a76'; }
    if (infoEl) infoEl.textContent = `当前：${detectGroupName()} · 已发现 ${discovered.size} 条笔记`;
    if (autoBtn) autoBtn.textContent = autoWatch ? '自动监听：开' : '自动监听：关';
  }
  async function pushNotes(onlyUnsent = false) {
    scanDom();
    const list = [...discovered.entries()].filter(([k]) => !onlyUnsent || !sentKeys.has(k)).map(([k, v]) => ({ k, ...v }));
    if (!list.length) { setNote(onlyUnsent ? '暂无新笔记' : '未识别到笔记链接，可点开群聊或上下滚动'); return; }
    const col = detectGroupName();
    try {
      const res = await gmReq('POST', '/auto-collect', { collection: col, items: list.map(({ url, title, author }) => ({ url, title, author })), cookie: document.cookie });
      connected = true;
      for (const it of list) sentKeys.add(it.k);
      setNote(`已入队 ${res.queued} 条，跳过重复 ${res.skipped} 条（合集：${col}）`);
    } catch (e) { connected = false; setNote(e.message); }
    updateUi();
  }
  function schedulePush() { clearTimeout(autoTimer); autoTimer = setTimeout(() => { if (autoWatch) pushNotes(true); }, 2000); }

  window.addEventListener('DOMContentLoaded', () => {
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:2147483647;background:#101724;color:#eaf2ff;border:1px solid #2a3b58;border-radius:12px;padding:10px 12px;font:12.5px/1.45 -apple-system,sans-serif;box-shadow:0 10px 28px rgba(0,0,0,.45);width:260px';
    box.innerHTML = `<div style="display:flex;justify-content:space-between;margin-bottom:6px"><strong>★ LightScope 群聊收藏</strong><span id="ls-dot">检测中…</span></div><div id="ls-info" style="font-size:11.5px;color:#9fb6d4;margin-bottom:8px"></div><div style="display:flex;gap:6px"><button id="ls-sync" style="flex:1;background:#3a8dff;color:#061224;border:0;border-radius:7px;padding:6px;font-weight:600;cursor:pointer">同步本群</button><button id="ls-auto" style="background:#1c2940;color:#d6e6fb;border:1px solid #304568;border-radius:7px;padding:6px 8px;cursor:pointer">自动监听：关</button></div><div id="ls-msg" style="margin-top:6px;font-size:11px;color:#8fa6c5"></div>`;
    document.body.appendChild(box);
    dotEl = box.querySelector('#ls-dot'); infoEl = box.querySelector('#ls-info'); msgEl = box.querySelector('#ls-msg'); autoBtn = box.querySelector('#ls-auto');
    box.querySelector('#ls-sync').onclick = () => pushNotes(false);
    autoBtn.onclick = () => { autoWatch = !autoWatch; localStorage.setItem('ls_xhs_auto', autoWatch ? '1' : '0'); updateUi(); if (autoWatch) pushNotes(true); };
    const ping = () => gmReq('GET', '/ping').then(() => { connected = true; updateUi(); }).catch(() => { connected = false; updateUi(); });
    new MutationObserver(() => { if (scanDom() > 0) { updateUi(); if (autoWatch) schedulePush(); } }).observe(document.body, { childList: true, subtree: true });
    scanDom(); ping(); setInterval(ping, 12000);
  });
})();
