// ── OpenAI Image Verify - Popup Script ─────────────────────

document.getElementById('openVerify').addEventListener('click', () => {
  chrome.tabs.create({
    url: 'https://openai.com/zh-Hans-CN/research/verify/',
    active: true
  });
  window.close();
});

// 检查是否有待检测的图片
chrome.storage.session.get('verifyImageUrl', (data) => {
  if (data.verifyImageUrl) {
    const resultArea = document.getElementById('resultArea');
    resultArea.style.display = 'block';
    resultArea.className = 'result-area unknown';
    resultArea.innerHTML = `
      <strong>📋 上次检测的图片</strong><br>
      <span style="word-break:break-all;font-size:11px;color:#94a3b8;">${data.verifyImageUrl.substring(0, 80)}...</span>
    `;
  }
});
