// LightScope 本地桥接 Service Worker（仅与本机 127.0.0.1:47892 通信，不上传任何云端）
const BRIDGE = 'http://127.0.0.1:47892/api/vault';

async function readXhsCookieHeader() {
  try {
    const list = await chrome.cookies.getAll({ domain: 'xiaohongshu.com' });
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
        const cookie = await readXhsCookieHeader();
        if (!cookie) { sendResponse({ ok: false, error: '未读取到小红书 Cookie，请确认已登录' }); return; }
        const r = await fetch(`${BRIDGE}/sync-cookie`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ xhs: cookie })
        });
        const data = await r.json();
        sendResponse({ ok: r.ok && data.ok, data, len: cookie.length });
        return;
      }
      if (msg.type === 'collect') {
        const cookie = await readXhsCookieHeader();
        const r = await fetch(`${BRIDGE}/stage-links`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            collection: msg.collection || '小红书群聊',
            items: msg.items || [],
            cookie,
            saveCookie: !!cookie,
            autoParse: !!msg.autoParse
          })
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
