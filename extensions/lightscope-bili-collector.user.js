// ==UserScript==
// @name         LightScope B站视频关键帧提取助手
// @namespace    https://github.com/Purplegay/LightScope
// @version      1.0.0
// @description  在 B站 视频页一键提取视频高光关键帧（经本机 FFmpeg）或直接抓取当前播放帧到 LightScope 灵感收藏夹（127.0.0.1:47892）。
// @match        https://www.bilibili.com/video/*
// @match        https://www.bilibili.com/list/*
// @grant        GM_xmlhttpRequest
// @connect      127.0.0.1
// @run-at       document-idle
// ==/UserScript==

(() => {
  'use strict';
  const BRIDGE = 'http://127.0.0.1:47892/api/vault';
  let connected = false, currentGroupId = '', lastBv = '';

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

  function getInfo() {
    const m = location.href.match(/\b(BV[0-9A-Za-z]{10})\b/), bv = m ? m[1] : '';
    const title = (document.querySelector('h1.video-title, h1')?.textContent || document.title || '').replace(/_哔哩哔哩_bilibili$/i, '').trim() || bv || 'B站视频';
    const author = (document.querySelector('.up-name, a.username')?.textContent || '').trim() || 'B站UP主';
    if (bv !== lastBv) { lastBv = bv; currentGroupId = ''; }
    return { bv, title, author, url: bv ? `https://www.bilibili.com/video/${bv}` : location.href.split('?')[0] };
  }

  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:2147483647;background:#101724;color:#eaf2ff;border:1px solid #2a3b58;border-radius:12px;padding:10px 12px;font:12.5px/1.45 -apple-system,sans-serif;box-shadow:0 10px 28px rgba(0,0,0,.45);width:280px';
  box.innerHTML = `<div style="display:flex;justify-content:space-between;margin-bottom:6px"><strong>★ LightScope B站关键帧</strong><span id="lsb-dot">检测中…</span></div><div id="lsb-info" style="font-size:11.5px;color:#9fb6d4;margin-bottom:8px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></div><div style="display:flex;gap:6px;margin-bottom:7px"><select id="lsb-frames" style="background:#172338;color:#eaf2ff;border:1px solid #304568;border-radius:6px;padding:3px 6px"><option value="4">4帧</option><option value="6" selected>6帧</option><option value="8">8帧</option><option value="12">12帧</option></select><input id="lsb-col" value="B站视频关键帧" style="flex:1;background:#172338;color:#eaf2ff;border:1px solid #304568;border-radius:6px;padding:4px 7px;font-size:11.5px"></div><div style="display:flex;gap:6px"><button id="lsb-parse" style="flex:1;background:#3a8dff;color:#061224;border:0;border-radius:7px;padding:6px;font-weight:600;cursor:pointer">提取关键帧</button><button id="lsb-snap" style="background:#233858;color:#d8ecff;border:1px solid #3a5a88;border-radius:7px;padding:6px 8px;cursor:pointer">截当前帧</button><button id="lsb-stage" style="background:#1c2940;color:#d6e6fb;border:1px solid #304568;border-radius:7px;padding:6px 8px;cursor:pointer">加列表</button></div><div id="lsb-msg" style="margin-top:6px;font-size:11px;color:#8fa6c5"></div>`;
  document.body.appendChild(box);
  const dotEl = box.querySelector('#lsb-dot'), infoEl = box.querySelector('#lsb-info'), msgEl = box.querySelector('#lsb-msg');
  const setNote = t => { msgEl.textContent = t; };
  const update = () => {
    const i = getInfo();
    dotEl.textContent = connected ? '● 已连本机' : '○ 未连 LightScope';
    dotEl.style.color = connected ? '#5ad497' : '#ff9a76';
    infoEl.textContent = `${i.bv ? i.bv + ' · ' : ''}${i.title}`;
  };
  async function submit(autoParse) {
    const i = getInfo(), maxFrames = Number(box.querySelector('#lsb-frames').value) || 6, collection = box.querySelector('#lsb-col').value.trim() || 'B站视频关键帧';
    try {
      await gmReq('POST', '/stage-links', { platform: 'bilibili', collection, maxFrames, autoParse, cookie: document.cookie, saveCookie: !!document.cookie, items: [{ url: i.url, title: i.title, author: i.author }] });
      connected = true; setNote(autoParse ? `已启动 ${maxFrames} 帧关键帧提取（${collection}）` : '已加入待解析列表');
    } catch (e) { connected = false; setNote(e.message); }
    update();
  }
  box.querySelector('#lsb-parse').onclick = () => submit(true);
  box.querySelector('#lsb-stage').onclick = () => submit(false);
  box.querySelector('#lsb-snap').onclick = async () => {
    const v = document.querySelector('video');
    if (!v || !v.videoWidth) return setNote('请先播放视频后再截帧');
    try {
      const s = Math.min(1, 1600 / Math.max(v.videoWidth, v.videoHeight)), c = document.createElement('canvas');
      c.width = Math.round(v.videoWidth * s); c.height = Math.round(v.videoHeight * s);
      c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
      const sec = Math.floor(v.currentTime || 0), ts = `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`, i = getInfo();
      const res = await gmReq('POST', '/ingest-local', { title: `${i.title} [${ts}]`, author: i.author, platform: 'bilibili', sourceUrl: i.url, collection: box.querySelector('#lsb-col').value.trim() || 'B站视频关键帧', groupId: currentGroupId || undefined, files: [{ name: `${i.bv}_${sec}s.jpg`, dataUrl: c.toDataURL('image/jpeg', 0.93) }] });
      if (res.groupId) currentGroupId = res.groupId;
      connected = true; setNote(`已收录 ${ts} 画面（同视频自动聚组）`);
    } catch { setNote('截帧受限，请点「提取关键帧」由本机 FFmpeg 提取'); }
    update();
  };
  const ping = () => gmReq('GET', '/ping').then(() => { connected = true; update(); }).catch(() => { connected = false; update(); });
  update(); ping(); setInterval(update, 2500); setInterval(ping, 12000);
})();
