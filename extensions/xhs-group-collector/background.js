// LightScope 本地桥接 Service Worker（仅与本机 127.0.0.1:47892 通信，不上传任何云端）
const BRIDGE = 'http://127.0.0.1:47892/api/vault';

async function readDomainCookieHeader(domain) {
  try {
    const list = await chrome.cookies.getAll({ domain });
    if (!list || !list.length) return '';
    return list.map(c => `${c.name}=${c.value}`).join('; ');
  } catch {
    return '';
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      if (msg.type === 'ping') {
        const r = await fetch(`${BRIDGE}/ping`, { cache: 'no-store' });
        const data = await r.json();
        sendResponse({ ok: r.ok && data.ok, data });
        return;
      }
      if (msg.type === 'syncCookie') {
        const plat = msg.platform === 'bilibili' ? 'bilibili' : 'xhs';
        const domain = plat === 'bilibili' ? 'bilibili.com' : 'xiaohongshu.com';
        const cookie = await readDomainCookieHeader(domain);
        if (!cookie) { sendResponse({ ok: false, error: `未读取到 ${plat === 'bilibili' ? 'B站' : '小红书'} Cookie，请确认已登录` }); return; }
        const r = await fetch(`${BRIDGE}/sync-cookie`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ [plat]: cookie })
        });
        const data = await r.json();
        sendResponse({ ok: r.ok && data.ok, data, len: cookie.length });
        return;
      }
      if (msg.type === 'collect') {
        const plat = msg.platform === 'bilibili' ? 'bilibili' : 'xhs';
        const domain = plat === 'bilibili' ? 'bilibili.com' : 'xiaohongshu.com';
        const cookie = await readDomainCookieHeader(domain);
        const r = await fetch(`${BRIDGE}/stage-links`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            platform: plat,
            collection: msg.collection || (plat === 'bilibili' ? 'B站视频关键帧' : '小红书群聊'),
            items: msg.items || [],
            maxFrames: msg.maxFrames || 6,
            cookie,
            saveCookie: !!cookie,
            autoParse: !!msg.autoParse
          })
        });
        const data = await r.json();
        sendResponse({ ok: r.ok && data.ok, data });
        return;
      }
      if (msg.type === 'ingestFrame') {
        const r = await fetch(`${BRIDGE}/ingest-local`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(msg.payload)
        });
        const data = await r.json();
        sendResponse({ ok: r.ok && data.ok, data });
        return;
      }
      sendResponse({ ok: false, error: 'unknown message' });
    } catch (e) {
      sendResponse({ ok: false, error: e?.message || '无法连接本机 LightScope（请先启动 LightScope.exe）' });
    }
  })();
  return true;
});
