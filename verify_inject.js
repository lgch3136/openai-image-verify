// ── OpenAI Image Verify - Content Script for OpenAI Verify page ──
// 作为 content_script 运行（manifest 声明），不受页面 CSP 限制
// 职责：读取 storage 中的图片数据或接收 background 消息，注入到上传区域

(() => {
  'use strict';
  if (window.__oivInjected) return;
  window.__oivInjected = true;

  const TAG = '[OIV-inject]';
  console.log(TAG, 'content script loaded on', location.href);

  // ── 处理来自 background 的消息 ──────────────────────────
  chrome.runtime.onMessage.addListener((msg, sender, sendResp) => {
    if (msg.type === 'OIV_INJECT') {
      console.log(TAG, 'received OIV_INJECT message');
      checkAndInject();
      sendResp({ ok: true });
    }
  });

  // ── 检查 storage 并注入 ─────────────────────────────────
  async function checkAndInject() {
    if (window.__oivProcessing) return;
    window.__oivProcessing = true;

    const data = await chrome.storage.session.get([
      'oiv_dataUrl', 'oiv_imageUrl', 'oiv_fileName', 'oiv_ts'
    ]);

    if (!data.oiv_dataUrl && !data.oiv_imageUrl) {
      console.log(TAG, 'no image data in storage');
      window.__oivProcessing = false;
      return;
    }

    // 超过 5 分钟丢弃
    if (Date.now() - (data.oiv_ts || 0) > 300000) {
      console.log(TAG, 'data expired');
      await clearStorage();
      window.__oivProcessing = false;
      return;
    }

    console.log(TAG, 'found image:', (data.oiv_dataUrl || data.oiv_imageUrl)?.substring(0, 60));

    // 等 file input 出现
    const input = await waitForFileInput(15000);
    if (!input) {
      console.warn(TAG, 'file input not found after 15s');
      showBanner('⚠️ 未找到上传区域，请刷新页面重试', 'error');
      window.__oivProcessing = false;
      return;
    }

    // 注入
    try {
      await injectFile(input, data.oiv_dataUrl, data.oiv_imageUrl, data.oiv_fileName);
      showBanner('✅ 图片已自动填入！完成验证码后点击「检测」即可', 'success');
      await clearStorage();
    } catch (e) {
      console.error(TAG, 'inject failed:', e);
      showBanner('⚠️ 图片注入失败: ' + e.message, 'error');
    }

    window.__oivProcessing = false;
  }

  // ── 等待 file input ─────────────────────────────────────
  function waitForFileInput(timeoutMs) {
    return new Promise((resolve) => {
      const existing = document.querySelector('input[type="file"]');
      if (existing) { resolve(existing); return; }

      const obs = new MutationObserver(() => {
        const input = document.querySelector('input[type="file"]');
        if (input) { obs.disconnect(); resolve(input); }
      });
      obs.observe(document.documentElement, { childList: true, subtree: true });

      setTimeout(() => {
        obs.disconnect();
        resolve(document.querySelector('input[type="file"]'));
      }, timeoutMs);
    });
  }

  // ── 注入文件 ─────────────────────────────────────────────
  async function injectFile(input, dataUrl, imageUrl, fileName) {
    let file;
    const name = fileName || 'verified_image.png';

    if (dataUrl) {
      file = dataUrlToFile(dataUrl, name);
    } else {
      const resp = await fetch(imageUrl, { signal: AbortSignal.timeout(15000) });
      const blob = await resp.blob();
      const ext = name.split('.').pop() || (blob.type.includes('jpeg') ? 'jpg' : 'png');
      file = new File([blob], name, { type: blob.type || 'image/png' });
    }

    // DataTransfer 注入
    const dt = new DataTransfer();
    dt.items.add(file);

    // 某些浏览器 input.files 是只读的，需要绕过
    Object.defineProperty(input, 'files', { value: dt.files, configurable: true });
    input.files = dt.files;

    // 触发 React 事件
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.dispatchEvent(new Event('input', { bubbles: true }));

    console.log(TAG, 'injected:', file.name, file.size, 'bytes', file.type);
  }

  function dataUrlToFile(dataUrl, filename) {
    const [header, base64] = dataUrl.split(',');
    const mime = header.match(/:(.*?);/)[1] || 'image/png';
    const binary = atob(base64);
    const arr = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) arr[i] = binary.charCodeAt(i);
    return new File([arr], filename, { type: mime });
  }

  // ── 横幅提示 ─────────────────────────────────────────────
  function showBanner(msg, type) {
    const old = document.getElementById('oiv-banner');
    if (old) old.remove();

    const bg = type === 'success'
      ? 'linear-gradient(135deg, #1e1f3a 0%, #1a3a2e 100%)'
      : 'linear-gradient(135deg, #1e1f3a 0%, #3a1a1a 100%)';
    const border = type === 'success' ? '#22c55e' : '#ef4444';

    const banner = document.createElement('div');
    banner.id = 'oiv-banner';
    banner.style.cssText = `
      position: fixed; top: 0; left: 0; right: 0; z-index: 2147483647;
      background: ${bg}; color: #e2e8f0; padding: 14px 24px;
      display: flex; align-items: center; justify-content: center;
      font-family: system-ui, -apple-system, "PingFang SC", sans-serif;
      font-size: 14px; font-weight: 500;
      box-shadow: 0 4px 24px rgba(0,0,0,0.4);
      gap: 12px; border-bottom: 2px solid ${border};
    `;
    banner.innerHTML = `<span>${msg}</span>`;

    const closeBtn = document.createElement('button');
    closeBtn.textContent = '✕';
    closeBtn.style.cssText = `
      background: rgba(255,255,255,0.1); border: none; color: #a5b4fc;
      font-size: 16px; cursor: pointer; padding: 2px 8px; border-radius: 4px;
    `;
    closeBtn.onclick = () => banner.remove();
    banner.appendChild(closeBtn);

    if (document.body) {
      document.body.prepend(banner);
    } else {
      document.documentElement.appendChild(banner);
    }

    setTimeout(() => banner.remove(), 15000);
  }

  // ── 清除 storage ─────────────────────────────────────────
  async function clearStorage() {
    await chrome.storage.session.remove(['oiv_ready', 'oiv_imageUrl', 'oiv_dataUrl', 'oiv_fileName', 'oiv_ts']);
  }

  // ── 启动 ─────────────────────────────────────────────────
  // content script 在 document_start 加载，等待 DOM 就绪后检查
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(checkAndInject, 500));
  } else {
    setTimeout(checkAndInject, 500);
  }

  // 监听 storage 变化（panel 打开新 tab 后更新 storage 时触发）
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'session' && (changes.oiv_dataUrl || changes.oiv_imageUrl)) {
      window.__oivProcessing = false; // 重置锁，允许重新注入
      setTimeout(checkAndInject, 300);
    }
  });

})();
