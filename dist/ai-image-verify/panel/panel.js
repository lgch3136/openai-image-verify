// ── AI Image Verify Panel ──────────────────────────────────
// 左侧图片预览 + 右侧标签页（OpenAI / 腾讯朱雀）

console.log('PANEL LOADED');

(function() {
  'use strict';
  const log = (...a) => console.log('[panel]', ...a);
  const t = (key) => chrome.i18n.getMessage(key) || key;

  const imgBox = document.getElementById('imgBox');
  const imgStatus = document.getElementById('imgStatus');
  const fileInput = document.getElementById('fileInput');
  const detectBtn = document.getElementById('detectBtn');

  let currentFile = null;
  let panelTabId = null;

  // ── 每个检测引擎的状态 ───────────────────────────────────
  const engines = {
    openai: {
      url: 'https://openai.com/zh-Hans-CN/research/verify/',
      nameKey: 'tabOpenAI',
      match: (u) => u.includes('openai.com'),
      iframe: document.getElementById('iframe-openai'),
      helperInjected: false
    },
    tencent: {
      url: 'https://matrix.tencent.com/ai-detect/',
      nameKey: 'tabTencent',
      match: (u) => u.includes('tencent.com'),
      iframe: document.getElementById('iframe-tencent'),
      helperInjected: false
    }
  };
  let activeEngine = 'openai';

  // ── 标签切换 ─────────────────────────────────────────────
  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.target;
      if (target === activeEngine) return;
      document.querySelector('.tab.active').classList.remove('active');
      tab.classList.add('active');
      engines[activeEngine].iframe.classList.add('hidden');
      engines[target].iframe.classList.remove('hidden');
      activeEngine = target;
      log('switched to', target);
    });
  });

  // ── 选图 ─────────────────────────────────────────────────
  imgBox.addEventListener('click', () => fileInput.click());
  imgBox.addEventListener('dragover', (e) => { e.preventDefault(); imgBox.style.borderColor = '#818cf8'; });
  imgBox.addEventListener('dragleave', () => { imgBox.style.borderColor = ''; });
  imgBox.addEventListener('drop', (e) => {
    e.preventDefault(); imgBox.style.borderColor = '';
    const f = e.dataTransfer?.files?.[0];
    if (f?.type.startsWith('image/')) handleFile(f);
  });
  fileInput.addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    if (f) handleFile(f);
  });

  function handleFile(file) {
    log('handleFile:', file.name, file.size);
    currentFile = file;
    imgBox.innerHTML = '';
    imgBox.classList.add('has-img');
    const img = document.createElement('img');
    img.src = URL.createObjectURL(file);
    imgBox.appendChild(img);
    imgStatus.textContent = file.name + ' · ' + fmt(file.size);
  }

  // ── 检测按钮 ─────────────────────────────────────────────
  if (detectBtn) {
    detectBtn.onclick = async () => {
      if (!currentFile) { fileInput.click(); return; }
      if (!panelTabId) { imgStatus.textContent = '⚠️ ' + t('statusNotReady'); return; }

      const eng = engines[activeEngine];
      log('detect: injecting into', activeEngine);
      imgStatus.textContent = '⏳ ' + t('statusInjecting');

      try {
        await injectInto(currentFile, eng);
        const name = t(eng.nameKey);
        const msg = t('statusInjected').replace('%ENGINENAME%', name);
        imgStatus.textContent = '✅ ' + msg;
      } catch (e) {
        log('inject failed:', e);
        imgStatus.textContent = '⚠️ ' + e.message;
      }
    };
  }

  // ── postMessage 注入到指定引擎 ───────────────────────────
  async function injectInto(file, eng) {
    const dataUrl = await fileToDataUrl(file);
    if (!eng.helperInjected) {
      await injectHelper(eng);
    }
    eng.iframe.contentWindow.postMessage({
      type: 'OIV_IMAGE',
      dataUrl,
      fileName: file.name
    }, '*');
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = reject;
      r.readAsDataURL(file);
    });
  }

  // ── 注入 helper 到指定 iframe ────────────────────────────
  async function injectHelper(eng) {
    const frames = await new Promise(resolve => {
      chrome.webNavigation.getAllFrames({ tabId: panelTabId }, resolve);
    });
    if (chrome.runtime.lastError) {
      throw new Error(chrome.runtime.lastError.message);
    }
    const frame = frames.find(f => f.url && eng.match(f.url));
    if (!frame) throw new Error('iframe frame not found');
    log('found frame:', frame.frameId, frame.url);

    const resp = await chrome.runtime.sendMessage({
      type: 'EXEC_IN_FRAME',
      tabId: panelTabId,
      frameId: frame.frameId
    });
    if (!resp?.success) throw new Error(resp?.error || 'inject failed');
    eng.helperInjected = true;
    log('helper injected for', activeEngine);
  }

  // ── 加载两个 iframe ──────────────────────────────────────
  log('loading iframes...');
  engines.openai.iframe.src = engines.openai.url;
  engines.tencent.iframe.src = engines.tencent.url;

  let loadedCount = 0;
  function onIframeLoaded(name) {
    log(name + ' iframe loaded');
    loadedCount++;
    if (loadedCount === 1) {
      chrome.runtime.sendMessage({ type: 'GET_PANEL_TAB' }).then(resp => {
        panelTabId = resp?.tabId;
        log('panelTabId:', panelTabId);
        if (panelTabId) {
          imgStatus.textContent = '✅ ' + t('statusReady');
        }
      });
    }
    const eng = engines[name];
    if (panelTabId) {
      injectHelper(eng).catch(e => log('auto inject ' + name + ' failed:', e));
    }
  }
  engines.openai.iframe.onload = () => onIframeLoaded('openai');
  engines.tencent.iframe.onload = () => onIframeLoaded('tencent');

  // ── 从 storage 加载图片 ──────────────────────────────────
  loadImage();

  async function loadImage() {
    imgStatus.textContent = t('statusLoading');
    for (let i = 0; i < 20; i++) {
      await new Promise(r => setTimeout(r, 150));
      const d = await chrome.storage.session.get(['oiv_imageUrl', 'oiv_dataUrl', 'oiv_fileName']);
      if (d.oiv_dataUrl) {
        const blob = toBlob(d.oiv_dataUrl);
        handleFile(new File([blob], d.oiv_fileName || 'image.png', { type: blob.type }));
        return;
      } else if (d.oiv_imageUrl) {
        try {
          imgStatus.textContent = '⏳ ' + t('statusLoadingImage');
          const resp = await chrome.runtime.sendMessage({
            type: 'FETCH_IMAGE_DATA',
            imageUrl: d.oiv_imageUrl
          });
          if (resp?.success && resp.dataUrl) {
            const blob = toBlob(resp.dataUrl);
            handleFile(new File([blob], d.oiv_fileName || 'image.png', { type: blob.type }));
          } else {
            showRaw(d.oiv_imageUrl, d.oiv_fileName || 'image.png');
          }
        } catch {
          showRaw(d.oiv_imageUrl, d.oiv_fileName || 'image.png');
        }
        return;
      }
    }
    imgStatus.textContent = t('statusSelectImage');
  }

  function showRaw(url, name) {
    imgBox.innerHTML = '';
    imgBox.classList.add('has-img');
    const img = document.createElement('img');
    img.src = url;
    imgBox.appendChild(img);
    imgStatus.textContent = name + ' (' + t('statusDetectHint') + ')';
  }

  function toBlob(d) {
    const [h, b] = d.split(',');
    const m = (h.match(/:(.*?);/) || ['','image/png'])[1];
    const bin = atob(b);
    const a = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    return new Blob([a], { type: m });
  }

  function fmt(n) { return n < 1024 ? n+' B' : (n/1024).toFixed(1)+' KB' }

  // ── 按钮 ─────────────────────────────────────────────────
  document.getElementById('closeBtn').onclick = () => window.close();
  document.getElementById('reloadBtn').onclick = () => {
    engines.openai.helperInjected = false;
    engines.tencent.helperInjected = false;
    engines.openai.iframe.src = engines.openai.url;
    engines.tencent.iframe.src = engines.tencent.url;
    loadImage();
  };
  document.getElementById('newTabBtn').onclick = () => {
    chrome.tabs.create({ url: engines[activeEngine].url });
  };

  // ── 分栏拖拽 ─────────────────────────────────────────────
  const rh = document.getElementById('resizeHandle');
  const lp = document.querySelector('.left');
  if (rh) {
    let dragging = false;
    rh.addEventListener('mousedown', (e) => { dragging = true; e.preventDefault(); });
    document.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const w = e.clientX;
      if (w > 150 && w < window.innerWidth - 300) lp.style.width = w + 'px';
    });
    document.addEventListener('mouseup', () => { dragging = false; });
  }

  log('init done');
})();
