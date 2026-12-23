// LightScope B站视频关键帧提取 & 当前帧抓取助手
(() => {
  if (window.__lsBiliPanelMounted) return;
  window.__lsBiliPanelMounted = true;

  let connected = false;
  let currentGroupId = '';
  let lastBv = '';

  function getVideoInfo() {
    const bvMatch = location.href.match(/\b(BV[0-9A-Za-z]{10})\b/);
    const bv = bvMatch ? bvMatch[1] : '';
    const title = (document.querySelector('h1.video-title, .video-info-title h1, h1')?.textContent || document.title || '')
      .replace(/_哔哩哔哩_bilibili$/i, '').trim() || bv || 'B站视频';
    const author = (document.querySelector('.up-name, .up-detail-top .name, a.username')?.textContent || '').trim() || 'B站UP主';
    const url = bv ? `https://www.bilibili.com/video/${bv}` : location.href.split('?')[0];
    if (bv !== lastBv) { lastBv = bv; currentGroupId = ''; }
    return { bv, title, author, url };
  }

  function sendMsg(payload) {
    if (!chrome?.runtime?.id) return Promise.resolve({ ok: false, error: '扩展已更新，请刷新当前 B站 页面' });
    return new Promise(resolve => {
      try {
        chrome.runtime.sendMessage(payload, r => {
          if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
          else resolve(r || { ok: false, error: '扩展通信失败' });
        });
      } catch {
        resolve({ ok: false, error: '扩展已更新，请刷新当前 B站 页面' });
      }
    });
  }

  const box = document.createElement('div');
  box.id = 'ls-bili-collector';
  box.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:2147483647;background:#101724;color:#eaf2ff;border:1px solid #2a3b58;border-radius:12px;padding:10px 12px;font:12.5px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;box-shadow:0 10px 28px rgba(0,0,0,.45);width:286px';
  box.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px">
      <strong style="font-size:13px">★ LightScope B站关键帧</strong>
      <span id="lsb-dot" style="font-size:11px;color:#93a9c8">检测中…</span>
    </div>
    <div id="lsb-info" style="font-size:11.5px;color:#9fb6d4;margin-bottom:8px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">识别视频中…</div>
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:7px">
      <label style="font-size:11.5px;color:#9fb6d4;display:flex;align-items:center;gap:4px">提取帧数
        <select id="lsb-frames" style="background:#172338;color:#eaf2ff;border:1px solid #304568;border-radius:6px;padding:3px 6px;font-size:11.5px">
          <option value="4">4 帧</option>
          <option value="6" selected>6 帧</option>
          <option value="8">8 帧</option>
          <option value="12">12 帧</option>
        </select>
      </label>
      <input id="lsb-col" type="text" value="B站视频关键帧" placeholder="合集名" style="flex:1;min-width:0;background:#172338;color:#eaf2ff;border:1px solid #304568;border-radius:6px;padding:4px 7px;font-size:11.5px">
    </div>
    <div style="display:flex;gap:6px;flex-wrap:wrap">
      <button id="lsb-parse" style="flex:1;background:#3a8dff;color:#061224;border:0;border-radius:7px;padding:6px 8px;font-weight:600;cursor:pointer">提取关键帧</button>
      <button id="lsb-snap" style="background:#233858;color:#d8ecff;border:1px solid #3a5a88;border-radius:7px;padding:6px 8px;cursor:pointer" title="直接截取当前正在播放的高清画面并入库">截当前帧</button>
      <button id="lsb-stage" style="background:#1c2940;color:#d6e6fb;border:1px solid #304568;border-radius:7px;padding:6px 8px;cursor:pointer" title="先加入 LightScope 待解析链接列表">加列表</button>
      <button id="lsb-ck" style="background:#1c2940;color:#d6e6fb;border:1px solid #304568;border-radius:7px;padding:6px 8px;cursor:pointer" title="同步完整 B站 Cookie（解锁 1080P 关键帧）">Cookie</button>
    </div>
    <div id="lsb-msg" style="margin-top:6px;font-size:11px;color:#8fa6c5;word-break:break-all"></div>
  `;
  document.documentElement.appendChild(box);

  const dotEl = box.querySelector('#lsb-dot');
  const infoEl = box.querySelector('#lsb-info');
  const msgEl = box.querySelector('#lsb-msg');
  const framesEl = box.querySelector('#lsb-frames');
  const colEl = box.querySelector('#lsb-col');

  function setNote(t) { if (msgEl) msgEl.textContent = t; }
  function updatePanel() {
    const info = getVideoInfo();
    if (dotEl) {
      dotEl.textContent = connected ? '● 已连本机' : '○ 未连 LightScope';
      dotEl.style.color = connected ? '#5ad497' : '#ff9a76';
    }
    if (infoEl) infoEl.textContent = `${info.bv ? info.bv + ' · ' : ''}${info.title}`;
  }

  async function checkPing() {
    const res = await sendMsg({ type: 'ping' });
    connected = !!res.ok;
    updatePanel();
  }

  async function submitVideo(autoParse) {
    const info = getVideoInfo();
    const maxFrames = Number(framesEl.value) || 6;
    const collection = (colEl.value || '').trim() || 'B站视频关键帧';
    setNote(autoParse ? `正在推送至 LightScope 提取 ${maxFrames} 帧高光关键帧…` : '正在加入待解析链接列表…');
    const res = await sendMsg({
      type: 'collect',
      platform: 'bilibili',
      collection,
      maxFrames,
      autoParse,
      items: [{ url: info.url, title: info.title, author: info.author }]
    });
    if (res.ok) {
      connected = true;
      setNote(autoParse
        ? `已启动关键帧提取（${maxFrames} 帧，合集：${collection}），可在 LightScope 链接列表查看进度`
        : `已加入待解析列表（跳过重复 ${res.data.skipped} 条）`);
    } else {
      connected = false;
      setNote('失败：' + (res.error || '请确认 LightScope.exe 正在运行'));
    }
    updatePanel();
  }

  async function snapCurrentFrame() {
    const video = document.querySelector('video');
    if (!video || !video.videoWidth || !video.videoHeight) {
      setNote('未找到正在播放的视频画面，请先播放视频后再截帧');
      return;
    }
    try {
      const w = video.videoWidth, h = video.videoHeight;
      const scale = Math.min(1, 1600 / Math.max(w, h));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * scale));
      c.height = Math.max(1, Math.round(h * scale));
      c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
      const dataUrl = c.toDataURL('image/jpeg', 0.93);
      const sec = Math.floor(video.currentTime || 0);
      const ts = `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
      const info = getVideoInfo();
      const collection = (colEl.value || '').trim() || 'B站视频关键帧';
      setNote(`正在收录 ${ts} 当前播放帧（${c.width}×${c.height}）…`);
      const res = await sendMsg({
        type: 'ingestFrame',
        payload: {
          title: `${info.title} [${ts}]`,
          author: info.author,
          platform: 'bilibili',
          sourceUrl: info.url,
          collection,
          groupId: currentGroupId || undefined,
          files: [{ name: `${info.bv || 'bili'}_${sec}s.jpg`, dataUrl }]
        }
      });
      if (res.ok) {
        connected = true;
        if (res.data?.groupId) currentGroupId = res.data.groupId;
        setNote(`已无损收录 ${ts} 画面到「${collection}」（同视频自动聚为一组）`);
      } else {
        connected = false;
        setNote('截帧入库失败：' + (res.error || '请确认 LightScope.exe 已运行'));
      }
    } catch (e) {
      setNote('截帧受限（可能跨域画布限制）：请点左侧「提取关键帧」由本机 FFmpeg 提取');
    }
    updatePanel();
  }

  box.querySelector('#lsb-parse').onclick = () => submitVideo(true);
  box.querySelector('#lsb-stage').onclick = () => submitVideo(false);
  box.querySelector('#lsb-snap').onclick = snapCurrentFrame;
  box.querySelector('#lsb-ck').onclick = async () => {
    setNote('正在同步完整 B站 Cookie 到本机…');
    const res = await sendMsg({ type: 'syncCookie', platform: 'bilibili' });
    if (res.ok) setNote(`已同步 B站 Cookie（${res.len} 字符，仅存本机）`);
    else setNote('同步失败：' + (res.error || '请确认 LightScope.exe 已运行'));
  };

  updatePanel();
  checkPing();
  setInterval(() => { updatePanel(); }, 2500);
  setInterval(checkPing, 12000);
})();
