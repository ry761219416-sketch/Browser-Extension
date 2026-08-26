const fullPageBtn = document.getElementById('fullPageBtn');
const selectionBtn = document.getElementById('selectionBtn');
const visibleBtn = document.getElementById('visibleBtn');
const logsBtn = document.getElementById('logsBtn');
const clearLogsBtn = document.getElementById('clearLogsBtn');
const logsContainer = document.getElementById('logsContainer');
const logsList = document.getElementById('logsList');
const spinner = document.getElementById('spinner');
const status = document.getElementById('status');

// 应用多语言翻译
function applyTranslations() {
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    const text = t(key);
    if (text) {
      // 保留 emoji 前缀
      const emojiMatch = el.textContent.match(/^[\u{1F300}-\u{1F9FF}]+\s*/u);
      if (emojiMatch) {
        el.textContent = emojiMatch[0] + text;
      } else {
        el.textContent = text;
      }
    }
  });
}

// 页面加载时应用翻译
applyTranslations();

function showLoading(text) {
  spinner.style.display = 'block';
  status.textContent = text;
  status.style.color = '#666';
  disableButtons(true);
}

function hideLoading() {
  spinner.style.display = 'none';
  status.textContent = '';
  disableButtons(false);
}

function showError(text) {
  spinner.style.display = 'none';
  status.textContent = text;
  status.style.color = '#dc2626';
  disableButtons(false);
  setTimeout(hideLoading, 3000);
}

function disableButtons(disabled) {
  fullPageBtn.disabled = disabled;
  selectionBtn.disabled = disabled;
  visibleBtn.disabled = disabled;
  logsBtn.disabled = disabled;
}

async function captureAndOpenEditor(captureType) {
  const messages = {
    fullpage: t('loading'),
    selection: t('selectionHint'),
    visible: t('loading')
  };
  
  showLoading(messages[captureType] || t('loading'));
  
  try {
    // 获取当前语言并发送给 background
    const currentLang = navigator.language.startsWith('zh') ? 'zh' : 'en';
    
    const response = await chrome.runtime.sendMessage({
      action: 'capture',
      type: captureType,
      lang: currentLang
    });
    
    if (response && response.success) {
      hideLoading();
      window.close();
    } else {
      const errorMsg = response?.error || t('errorLoadFailed');
      showError(errorMsg);
    }
  } catch (error) {
    showError(t('errorLoadFailed') + ': ' + error.message);
  }
}

async function toggleLogs() {
  if (logsContainer.style.display === 'block') {
    logsContainer.style.display = 'none';
    logsBtn.textContent = '📋 ' + t('viewLogs');
  } else {
    logsContainer.style.display = 'block';
    logsBtn.textContent = '📋 ' + t('close');
    await loadLogs();
  }
}

async function loadLogs() {
  try {
    const response = await chrome.runtime.sendMessage({ action: 'getLogs' });
    if (response && response.success) {
      const logs = response.logs;
      if (logs.length === 0) {
        logsList.innerHTML = '<p style="text-align:center; padding:8px; color:#888;">' + t('noLogs') + '</p>';
        return;
      }
      
      logsList.innerHTML = logs.map(log => `
        <div style="background:#fff; padding:8px; margin-bottom:4px; border-radius:4px; border-left:3px solid #dc2626;">
          <div style="font-weight:bold; color:#333; font-size:11px;">${new Date(log.timestamp).toLocaleString()}</div>
          <div style="color:#dc2626; margin-top:2px; font-size:12px;">${log.error}</div>
          <div style="color:#888; font-size:10px; margin-top:2px;">${t('logContext')}: ${log.context}</div>
          ${log.url ? `<div style="color:#888; font-size:10px;">${t('logUrl')}: ${log.url.substring(0, 50)}${log.url.length > 50 ? '...' : ''}</div>` : ''}
        </div>
      `).join('');
    }
  } catch (error) {
    logsList.innerHTML = '<p style="color:#dc2626; text-align:center;">' + t('errorLoadFailed') + ': ' + error.message + '</p>';
  }
}

async function clearLogs() {
  try {
    const response = await chrome.runtime.sendMessage({ action: 'clearLogs' });
    if (response && response.success) {
      logsList.innerHTML = '<p style="text-align:center; padding:8px; color:#888;">' + t('clearLogs') + '</p>';
    }
  } catch (error) {
    logsList.innerHTML = '<p style="color:#dc2626; text-align:center;">' + t('errorLoadFailed') + ': ' + error.message + '</p>';
  }
}

fullPageBtn.addEventListener('click', () => {
  captureAndOpenEditor('fullpage');
});

selectionBtn.addEventListener('click', () => {
  captureAndOpenEditor('selection');
});

visibleBtn.addEventListener('click', () => {
  captureAndOpenEditor('visible');
});

logsBtn.addEventListener('click', toggleLogs);

clearLogsBtn.addEventListener('click', clearLogs);