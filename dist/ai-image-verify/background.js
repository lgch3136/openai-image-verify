// ── OpenAI Image Verify - Background ────────────────────────

// 去掉阻止 iframe 嵌入的响应头（X-Frame-Options / CSP）
chrome.runtime.onInstalled.addListener(async () => {
  chrome.contextMenus.create({
    id: 'verify-image',
    title: '🔍 ' + chrome.i18n.getMessage('ctxMenuTitle'),
    contexts: ['image']
  });

  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [1001, 1002],
    addRules: [
      {
        id: 1001,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          responseHeaders: [
            { header: 'x-frame-options', operation: 'remove' },
            { header: 'content-security-policy', operation: 'remove' }
          ]
        },
        condition: {
          urlFilter: '||openai.com',
          resourceTypes: ['sub_frame', 'main_frame']
        }
      },
      {
        id: 1002,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          responseHeaders: [
            { header: 'x-frame-options', operation: 'remove' },
            { header: 'content-security-policy', operation: 'remove' }
          ]
        },
        condition: {
          urlFilter: '||matrix.tencent.com',
          resourceTypes: ['sub_frame', 'main_frame']
        }
      }
    ]
  });
});

// 记录弹窗的 tabId（panel 打开后请求时返回）
let panelTabId = null;

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== 'verify-image') return;
  if (!info.srcUrl) return;

  // 只存 URL，立即开窗口（不在 background fetch，由 panel 自己加载）
  await chrome.storage.session.set({
    oiv_imageUrl: info.srcUrl,
    oiv_fileName: info.srcUrl.split('/').pop() || 'image.png',
    oiv_ts: Date.now()
  });

  const win = await chrome.windows.create({
    url: chrome.runtime.getURL('panel/panel.html'),
    type: 'popup', width: 1100, height: 700, focused: true
  });
  panelTabId = win.tabs[0].id;
});

// 运行在 OpenAI 页面 MAIN world 的 helper 函数
// chrome.scripting.executeScript 传函数引用，不走 new Function()，绕过 CSP
function oivHelper() {
  if (window.__oivHelper) return;
  window.__oivHelper = true;
  console.log('[OIV-h] helper loaded in MAIN world', location.href);

  // 查找文件上传 input（兼容不同网站的 DOM 结构）
  function findFileInput() {
    // 1. 标准 file input
    var el = document.querySelector('input[type="file"]');
    if (el) return el;
    // 2. 各种 upload 组件（腾讯朱雀、antd、element-ui 等）
    el = document.querySelector('[class*="upload"] input[type="file"]') ||
         document.querySelector('[class*="Upload"] input[type="file"]') ||
         document.querySelector('[class*="drop"] input[type="file"]');
    return el || null;
  }

  window.addEventListener('message', function(e) {
    if (!e.data || e.data.type !== 'OIV_IMAGE') return;
    console.log('[OIV-h] got image, fileName:', e.data.fileName);

    var attempts = 0;
    var iv = setInterval(function() {
      attempts++;
      var input = findFileInput();
      if (input) {
        clearInterval(iv);
        try {
          var parts = e.data.dataUrl.split(',');
          var mime = (parts[0].match(/:(.*?);/) || ['', 'image/png'])[1];
          var binary = atob(parts[1]);
          var arr = new Uint8Array(binary.length);
          for (var i = 0; i < binary.length; i++) arr[i] = binary.charCodeAt(i);
          var file = new File([arr], e.data.fileName || 'image.png', { type: mime });
          var dt = new DataTransfer();
          dt.items.add(file);
          Object.defineProperty(input, 'files', { value: dt.files, configurable: true });
          input.files = dt.files;
          input.dispatchEvent(new Event('change', { bubbles: true }));
          input.dispatchEvent(new Event('input', { bubbles: true }));
          console.log('[OIV-h] injected!', file.name, file.size);
          var old = document.getElementById('oiv-banner');
          if (old) old.remove();
          var b = document.createElement('div');
          b.id = 'oiv-banner';
          b.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483647;background:linear-gradient(135deg,#1e1f3a,#1a3a2e);color:#e2e8f0;padding:12px;text-align:center;font:500 13px system-ui;box-shadow:0 4px 20px rgba(0,0,0,.4);';
          b.textContent = '✅ 图片已自动填入！完成验证码后点击「检测」';
          document.body.prepend(b);
          setTimeout(function() { b.remove(); }, 10000);
        } catch (err) {
          console.error('[OIV-h] inject error:', err);
        }
      } else if (attempts > 40) {
        clearInterval(iv);
        console.warn('[OIV-h] file input not found after 20s');
      }
    }, 500);
  });
}

chrome.runtime.onMessage.addListener((req, sender, sendResp) => {

  // panel 获取自己所在 tab 的 id（用于 chrome.scripting.executeScript）
  if (req.type === 'GET_PANEL_TAB') {
    sendResp({ tabId: panelTabId });
    return;
  }

  // panel 请求往 iframe frame 里注入 helper（直接传函数引用，不走 new Function）
  if (req.type === 'EXEC_IN_FRAME') {
    const { tabId, frameId } = req;
    chrome.scripting.executeScript({
      target: { tabId, frameIds: [frameId] },
      world: 'MAIN',
      func: oivHelper
    }).then(r => sendResp({ success: true, result: r }))
      .catch(e => sendResp({ success: false, error: e.message }));
    return true;
  }

  if (req.type === 'FETCH_IMAGE_DATA') {
    fetchImageAsDataUrl(req.imageUrl)
      .then(d => sendResp({ success: true, dataUrl: d }))
      .catch(e => sendResp({ success: false, error: e.message }));
    return true;
  }
});

async function fetchImageAsDataUrl(url) {
  const resp = await fetch(url, { signal: AbortSignal.timeout(15000), credentials: 'omit' });
  if (!resp.ok) throw new Error('HTTP ' + resp.status);
  const blob = await resp.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}
