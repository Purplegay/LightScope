// ==UserScript==
// @name         LightScope 小红书群聊自动收藏助手
// @namespace    https://github.com/Purplegay/LightScope
// @version      1.1.0
// @description  离线读取小红书网页版群聊分享的笔记网址与卡片，自动去重推送至本机 LightScope（127.0.0.1:47892）灵感收藏夹。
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

  const isHex24 = v => typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v);
  function noteKey(url, cover = '') {
    const m = String(url || '').match(/(?:explore|discovery\/item)\/([a-f0-9]{24})/i);
    if (m) return 'xhs:' + m[1].toLowerCase();
    return url && /^https?:\/\//i.test(url) ? url.trim() : (cover ? 'cover:' + cover.split('?')[0] : '');
  }
  function recordNote(item) {
    const url = (item?.url || item?.cover || '').trim(), cover = (item?.cover || '').trim();
    if (!url) return false;
    const k = noteKey(url, cover);
    if (!k) return false;
    const prev = discovered.get(k);
    const betterUrl = (!prev || (!prev.url.includes('xsec_token') && url.includes('xsec_token'))) ? url : prev.url;
    discovered.set(k, { url: betterUrl, title: item.title || prev?.title || '', author: item.author || prev?.author || '', cover: cover || prev?.cover || '' });
    return !prev;
  }
  function scanObject(obj, depth = 0, seen = new WeakSet()) {
    if (!obj || typeof obj !== 'object' || depth > 9 || seen.has(obj)) return 0;
    seen.add(obj);
    let added = 0;
    if (Array.isArray(obj)) { for (let i = 0; i < obj.length && i < 120; i++) added += scanObject(obj[i], depth + 1, seen); return added; }
    const explicitId = obj.note_id || obj.noteId, token = obj.xsec_token || obj.xsecToken || '';
    const hasNoteShape = !!(explicitId || token || obj.note_card || obj.image_list || obj.imageList || obj.display_title);
    const id = isHex24(explicitId) ? explicitId : (hasNoteShape && isHex24(obj.id) ? obj.id : '');
    if (id && (token || obj.title || obj.display_title)) {
      const url = token ? `https://www.xiaohongshu.com/explore/${id}?xsec_token=${encodeURIComponent(token)}&xsec_source=pc_chat` : `https://www.xiaohongshu.com/explore/${id}`;
      if (recordNote({ url, title: String(obj.title || obj.display_title || obj.desc || '').slice(0, 80), author: String(obj.user?.nickname || obj.nickname || '').slice(0, 40), cover: obj.cover?.url_default || obj.cover?.url || '' })) added++;
    }
    for (const key of Object.keys(obj)) {
      if (key.startsWith('_')) continue;
      const v = obj[key];
      if (typeof v === 'string' && v.length > 20 && v.length < 60000 && (v[0] === '{' || v[0] === '[') && (v.includes('note_id') || v.includes('noteId') || v.includes('xsec_token'))) {
        try { added += scanObject(JSON.parse(v), depth + 1, seen); } catch {}
      } else if (v && typeof v === 'object') added += scanObject(v, depth + 1, seen);
    }
    return added;
  }
  function inspectText(t) {
    if (!t || t.length < 24 || (!t.includes('note_id') && !t.includes('noteId') && !t.includes('xsec_token'))) return;
    try { if (scanObject(JSON.parse(t), 0) > 0) { updateUi(); if (autoWatch) schedulePush(); } } catch {}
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
  const OrigWS = window.WebSocket;
  if (typeof OrigWS === 'function') {
    window.WebSocket = function (...args) {
      const ws = new OrigWS(...args);
      ws.addEventListener('message', ev => { try { if (typeof ev.data === 'string') inspectText(ev.data); } catch {} });
      return ws;
    };
    window.WebSocket.prototype = OrigWS.prototype;
    Object.assign(window.WebSocket, OrigWS);
  }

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
    const minX = window.innerWidth * 0.26, bad = new Set(['消息', '小红书', '通知', '首页', '发现', '发布', '我', '直播', 'RED', '点点']), list = [];
    document.querySelectorAll('header, [class*="header"], [class*="title"], [class*="name"], span, div').forEach(el => {
      if (el.children.length > 2) return;
      const r = el.getBoundingClientRect();
      if (r.left < minX || r.top < 0 || r.top > 110 || r.height < 14 || r.height > 56) return;
      const t = (el.textContent || '').trim().replace(/\s+/g, ' ');
      if (t && t.length <= 32 && !bad.has(t) && !/^\d{1,2}:\d{2}$/.test(t)) list.push({ t, x: r.left, y: r.top });
    });
    if (list.length) { list.sort((a, b) => (a.y - b.y) || (a.x - b.x)); return list[0].t; }
    return '小红书群聊';
  }
  function scanDom() {
    let added = 0, minX = window.innerWidth * 0.28;
    document.querySelectorAll('img[src*="xhscdn.com"]').forEach(img => {
      if (!img.src || /avatar|picasso-static\/fe-platform/i.test(img.src)) return;
      const r = img.getBoundingClientRect();
      if (r.left < minX || r.width < 110 || r.height < 110) return;
      let el = img;
      for (let up = 0; up < 8 && el; up++, el = el.parentElement) {
        const comp = el.__vueParentComponent;
        if (comp) { if (comp.props) added += scanObject(comp.props, 0); if (comp.setupState) added += scanObject(comp.setupState, 0); }
      }
      let card = img.parentElement;
      for (let i = 0; i < 5 && card; i++) {
        const cr = card.getBoundingClientRect();
        if (cr.width <= 380 && cr.height >= r.height + 24 && (card.innerText || '').trim().length >= 2) break;
        card = card.parentElement;
      }
      if (card) {
        const lines = (card.innerText || '').split('\n').map(s => s.trim()).filter(Boolean);
        if (lines[0] && recordNote({ url: img.src, title: lines[0].slice(0, 80), author: (lines[1] || '').slice(0, 40), cover: img.src })) added++;
      }
    });
    return added;
  }

  let dotEl, infoEl, msgEl, autoBtn, progEl, progBar;
  function setNote(t) { if (msgEl) msgEl.textContent = t; }
  function setProgress(done, total, text) {
    if (!progEl || !progBar) return;
    if (!total) { progEl.style.display = 'none'; progBar.style.width = '0%'; return; }
    progEl.style.display = 'block';
    progBar.style.width = Math.min(100, Math.round((done / total) * 100)) + '%';
    if (text) setNote(text);
  }
  function updateUi() {
    if (dotEl) { dotEl.textContent = connected ? '● 已连本机' : '○ 未连 LightScope'; dotEl.style.color = connected ? '#5ad497' : '#ff9a76'; }
    if (infoEl) infoEl.textContent = `当前：${detectGroupName()} · 已发现 ${discovered.size} 条笔记`;
    if (autoBtn) autoBtn.textContent = autoWatch ? '自动提取：开' : '自动提取：关';
  }
  async function pushNotes(onlyUnsent = false) {
    scanDom();
    const list = [...discovered.entries()].filter(([k]) => !onlyUnsent || !sentKeys.has(k)).map(([k, v]) => ({ k, ...v }));
    if (!list.length) { setNote(onlyUnsent ? '暂无新笔记' : '未识别到笔记卡片，可点开群聊或上下滚动'); setProgress(0, 0); return; }
    const col = detectGroupName(), BATCH = 40;
    let added = 0, skipped = 0, sent = 0;
    setProgress(0, list.length, `准备推送 ${list.length} 条到「${col}」…`);
    for (let i = 0; i < list.length; i += BATCH) {
      const chunk = list.slice(i, i + BATCH);
      try {
        const res = await gmReq('POST', '/stage-links', { collection: col, items: chunk.map(({ url, title, author, cover }) => ({ url, title, author, cover })), cookie: document.cookie, autoParse: false });
        connected = true;
        for (const it of chunk) sentKeys.add(it.k);
        sent += chunk.length; added += (res.added ?? res.queued ?? 0); skipped += (res.skipped ?? 0);
        setProgress(sent, list.length, `推送进度 ${sent} / ${list.length}（新增 ${added} · 跳过 ${skipped}）`);
      } catch (e) { connected = false; setProgress(sent, list.length, e.message); updateUi(); return; }
    }
    setNote(`完成：已提取 ${added} 条到待解析列表，跳过重复 ${skipped} 条（合集：${col}）`);
    updateUi();
  }
  function schedulePush() { clearTimeout(autoTimer); autoTimer = setTimeout(() => { if (autoWatch) pushNotes(true); }, 2000); }

  window.addEventListener('DOMContentLoaded', () => {
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:2147483647;background:#101724;color:#eaf2ff;border:1px solid #2a3b58;border-radius:12px;padding:10px 12px;font:12.5px/1.45 -apple-system,sans-serif;box-shadow:0 10px 28px rgba(0,0,0,.45);width:266px';
    box.innerHTML = `<div style="display:flex;justify-content:space-between;margin-bottom:6px"><strong>★ LightScope 群聊收藏</strong><span id="ls-dot">检测中…</span></div><div id="ls-info" style="font-size:11.5px;color:#9fb6d4;margin-bottom:8px"></div><div style="display:flex;gap:6px"><button id="ls-sync" style="flex:1;background:#3a8dff;color:#061224;border:0;border-radius:7px;padding:6px;font-weight:600;cursor:pointer">提取到列表</button><button id="ls-auto" style="background:#1c2940;color:#d6e6fb;border:1px solid #304568;border-radius:7px;padding:6px 8px;cursor:pointer">自动提取：关</button></div><div id="ls-prog" style="display:none;margin-top:7px"><div style="height:6px;background:#1c2940;border-radius:999px;overflow:hidden"><div id="ls-prog-bar" style="height:100%;width:0%;background:linear-gradient(90deg,#3a8dff,#5ad497);transition:width .2s ease"></div></div></div><div id="ls-msg" style="margin-top:6px;font-size:11px;color:#8fa6c5"></div>`;
    document.body.appendChild(box);
    dotEl = box.querySelector('#ls-dot'); infoEl = box.querySelector('#ls-info'); msgEl = box.querySelector('#ls-msg'); autoBtn = box.querySelector('#ls-auto'); progEl = box.querySelector('#ls-prog'); progBar = box.querySelector('#ls-prog-bar');
    box.querySelector('#ls-sync').onclick = () => pushNotes(false);
    autoBtn.onclick = () => { autoWatch = !autoWatch; localStorage.setItem('ls_xhs_auto', autoWatch ? '1' : '0'); updateUi(); if (autoWatch) pushNotes(true); };
    const ping = () => gmReq('GET', '/ping').then(() => { connected = true; updateUi(); }).catch(() => { connected = false; updateUi(); });
    new MutationObserver(() => { if (scanDom() > 0) { updateUi(); if (autoWatch) schedulePush(); } }).observe(document.body, { childList: true, subtree: true });
    scanDom(); ping(); setInterval(ping, 12000);
  });
})();
