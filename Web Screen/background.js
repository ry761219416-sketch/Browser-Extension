// 语言配置（用于 service worker）
const locales = {
  zh: {
    selectionHint: '拖拽鼠标选择截图区域',
    selectionRelease: '松开鼠标完成选择',
    selectionSize: '选区',
    restrictedPage: '无法截取浏览器内部页面，请访问普通网页后重试'
  },
  en: {
    selectionHint: 'Drag to select screenshot area',
    selectionRelease: 'Release to complete selection',
    selectionSize: 'Selection',
    restrictedPage: 'Cannot capture browser internal pages, please visit a normal webpage'
  }
};

// 全局语言变量
let currentLang = 'zh';

// 获取浏览器语言
function getLang() {
  return currentLang;
}

// 设置语言
function setLang(lang) {
  if (lang && locales[lang]) {
    currentLang = lang;
  }
}

// 翻译函数
function t(key) {
  return locales[getLang()][key] || locales.zh[key] || key;
}

const LOG_KEY = 'screenshot_logs';
const MAX_LOG_ENTRIES = 50;

async function logError(error, context, url = '') {
  const logEntry = {
    timestamp: Date.now(),
    error: error.message || String(error),
    context: context,
    url: url
  };

  try {
    const existingLogs = await chrome.storage.local.get(LOG_KEY);
    const logs = existingLogs[LOG_KEY] || [];
    logs.unshift(logEntry);
    if (logs.length > MAX_LOG_ENTRIES) logs.length = MAX_LOG_ENTRIES;
    await chrome.storage.local.set({ [LOG_KEY]: logs });
  } catch (e) {
    console.error('[Screenshot] Failed to save log:', e);
  }
  console.error('[Screenshot]', context, '-', error);
}

function isRestrictedUrl(url) {
  if (!url) return true;
  const restrictedProtocols = ['chrome://', 'edge://', 'chrome-extension://', 'about:', 'file://'];
  return restrictedProtocols.some(protocol => url.toLowerCase().startsWith(protocol));
}

async function captureVisibleTabWithRetry(windowId, maxRetries = 5) {
  for (let retry = 0; retry < maxRetries; retry++) {
    try {
      return await chrome.tabs.captureVisibleTab(windowId, { format: 'png', quality: 100 });
    } catch (error) {
      if (error.message.includes('MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND') || error.message.includes('quota')) {
        const delay = (retry + 1) * 1000;
        await new Promise(resolve => setTimeout(resolve, delay));
      } else {
        throw error;
      }
    }
  }
  throw new Error('截图失败：超过最大重试次数');
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // 接收并保存语言信息
  if (message.lang) {
    setLang(message.lang);
  }
  
  if (message.action === 'capture') {
    handleCapture(message.type, sendResponse);
    return true;
  } else if (message.action === 'getLogs') {
    getLogs(sendResponse);
    return true;
  } else if (message.action === 'clearLogs') {
    clearLogs(sendResponse);
    return true;
  }
});

async function handleCapture(type, sendResponse) {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.url) {
      await logError(new Error('无法获取当前标签页'), 'handleCapture');
      sendResponse({ success: false, error: '无法获取当前标签页' });
      return;
    }
    if (isRestrictedUrl(tab.url)) {
      await logError(new Error('受限URL'), 'handleCapture', tab.url);
      sendResponse({ success: false, error: '无法截取浏览器内部页面，请访问普通网页后重试' });
      return;
    }
    switch (type) {
      case 'fullpage': await captureFullPage(tab, sendResponse); break;
      case 'selection': await captureSelection(tab, sendResponse); break;
      case 'visible': await captureVisible(tab, sendResponse); break;
      default: sendResponse({ success: false, error: '未知的截图类型' });
    }
  } catch (error) {
    await logError(error, 'handleCapture');
    sendResponse({ success: false, error: error.message });
  }
}

async function captureVisible(tab, sendResponse) {
  try {
    const imageData = await captureVisibleTabWithRetry(tab.windowId);
    await saveImageAndOpenEditor(imageData, null, 'visible');
    sendResponse({ success: true });
  } catch (error) {
    await logError(error, 'captureVisible', tab.url);
    sendResponse({ success: false, error: error.message });
  }
}

async function captureSelection(tab, sendResponse) {
  try {
    const result = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (lang) => {
        return new Promise((resolve) => {
          // 创建四个遮罩区域（用于覆盖选区外的区域）
          const masks = {
            top: document.createElement('div'),
            bottom: document.createElement('div'),
            left: document.createElement('div'),
            right: document.createElement('div')
          };
          
          Object.entries(masks).forEach(([key, el]) => {
            el.id = `screenshot-mask-${key}`;
            el.style.cssText = `
              position: fixed; z-index: 2147483647; user-select: none;
              background: rgba(0, 0, 0, 0.4); pointer-events: none;
              display: none;
            `;
            document.body.appendChild(el);
          });
          
          // 初始全屏遮罩（开始选择前）
          const fullOverlay = document.createElement('div');
          fullOverlay.id = 'screenshot-full-overlay';
          fullOverlay.style.cssText = `
            position: fixed; top: 0; left: 0; width: 100vw; height: 100vh;
            background: rgba(0, 0, 0, 0.4); z-index: 2147483647; user-select: none;
          `;
          document.body.appendChild(fullOverlay);

          // 创建十字准线
          const crosshair = document.createElement('div');
          crosshair.id = 'screenshot-crosshair';
          crosshair.style.cssText = `
            position: fixed; width: 30px; height: 30px; z-index: 2147483649;
            pointer-events: none; display: none;
          `;
          crosshair.innerHTML = `
            <svg width="30" height="30" viewBox="0 0 30 30">
              <line x1="15" y1="0" x2="15" y2="30" stroke="#fff" stroke-width="2"/>
              <line x1="0" y1="15" x2="30" y2="15" stroke="#fff" stroke-width="2"/>
              <circle cx="15" cy="15" r="5" fill="none" stroke="#fff" stroke-width="2"/>
            </svg>
          `;
          document.body.appendChild(crosshair);

          // 提示文字
          const hint = document.createElement('div');
          hint.id = 'screenshot-hint';
          hint.style.cssText = `
            position: fixed; top: 20px; left: 50%; transform: translateX(-50%);
            background: rgba(79, 70, 229, 0.95); color: white;
            padding: 12px 24px; border-radius: 8px; font-size: 14px;
            z-index: 2147483650; font-weight: 500;
          `;
          hint.textContent = lang === 'zh' ? '拖拽鼠标选择截图区域' : 'Drag to select screenshot area';
          document.body.appendChild(hint);

          // 选区框
          let selectionBox = null;
          let startX = 0, startY = 0;
          let isSelecting = false;

          const cleanup = () => {
            fullOverlay.remove();
            Object.values(masks).forEach(el => el.remove());
            crosshair.remove();
            hint.remove();
            if (selectionBox) selectionBox.remove();
          };

          const updateMasks = (x, y, w, h) => {
            // 更新四个遮罩区域的位置和大小
            masks.top.style.cssText = `
              position: fixed; top: 0; left: 0; width: 100vw; height: ${y}px;
              background: rgba(0, 0, 0, 0.4); z-index: 2147483647;
              user-select: none; pointer-events: none; display: block;
            `;
            masks.bottom.style.cssText = `
              position: fixed; top: ${y + h}px; left: 0; width: 100vw; height: ${window.innerHeight - y - h}px;
              background: rgba(0, 0, 0, 0.4); z-index: 2147483647;
              user-select: none; pointer-events: none; display: block;
            `;
            masks.left.style.cssText = `
              position: fixed; top: ${y}px; left: 0; width: ${x}px; height: ${h}px;
              background: rgba(0, 0, 0, 0.4); z-index: 2147483647;
              user-select: none; pointer-events: none; display: block;
            `;
            masks.right.style.cssText = `
              position: fixed; top: ${y}px; left: ${x + w}px; width: ${window.innerWidth - x - w}px; height: ${h}px;
              background: rgba(0, 0, 0, 0.4); z-index: 2147483647;
              user-select: none; pointer-events: none; display: block;
            `;
          };

          // 显示十字准线跟随鼠标
          fullOverlay.addEventListener('mousemove', (e) => {
            if (!isSelecting) {
              crosshair.style.display = 'block';
              crosshair.style.left = (e.clientX - 15) + 'px';
              crosshair.style.top = (e.clientY - 15) + 'px';
            }
          });

          fullOverlay.addEventListener('mousedown', (e) => {
            isSelecting = true;
            crosshair.style.display = 'none';
            startX = e.clientX;
            startY = e.clientY;
            
            // 隐藏全屏遮罩，显示四个区域遮罩
            fullOverlay.style.display = 'none';
            Object.values(masks).forEach(el => el.style.display = 'block');
            
            selectionBox = document.createElement('div');
            selectionBox.id = 'screenshot-selection';
            selectionBox.style.cssText = `
              position: fixed; border: 3px solid #fff;
              background: transparent; z-index: 2147483648;
              pointer-events: none; box-shadow: 0 0 0 1px rgba(0,0,0,0.5);
            `;
            document.body.appendChild(selectionBox);
            hint.textContent = lang === 'zh' ? '松开鼠标完成选择' : 'Release to complete selection';
          });

          document.addEventListener('mousemove', (e) => {
            if (!isSelecting || !selectionBox) return;
            const x = Math.min(startX, e.clientX);
            const y = Math.min(startY, e.clientY);
            const w = Math.abs(e.clientX - startX);
            const h = Math.abs(e.clientY - startY);
            selectionBox.style.left = x + 'px';
            selectionBox.style.top = y + 'px';
            selectionBox.style.width = w + 'px';
            selectionBox.style.height = h + 'px';
            updateMasks(x, y, w, h);
            hint.textContent = (lang === 'zh' ? '选区' : 'Selection') + `: ${w} × ${h} px`;
          });

          document.addEventListener('mouseup', (e) => {
            isSelecting = false;
            const w = Math.abs(e.clientX - startX);
            const h = Math.abs(e.clientY - startY);
            cleanup();
            if (w < 10 || h < 10) {
              resolve(null);
              return;
            }
            const dpr = window.devicePixelRatio;
            resolve({
              x: Math.min(startX, e.clientX) * dpr,
              y: Math.min(startY, e.clientY) * dpr,
              width: w * dpr,
              height: h * dpr,
              dpr: dpr
            });
          }, { once: true });

          // ESC取消
          document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
              cleanup();
              resolve(null);
            }
          }, { once: true });

          // 30秒超时
          setTimeout(() => {
            if (!isSelecting) { cleanup(); resolve(null); }
          }, 30000);
        });
      },
      args: [getLang()]
    });

    if (!result || !result[0] || !result[0].result) {
      sendResponse({ success: false, error: '未选择有效区域或已取消' });
      return;
    }

    const selection = result[0].result;
    const imageData = await captureVisibleTabWithRetry(tab.windowId);
    
    // 直接裁剪选区内容
    await saveImageAndOpenEditor(imageData, selection, 'selection');
    sendResponse({ success: true });
  } catch (error) {
    await logError(error, 'captureSelection', tab.url);
    sendResponse({ success: false, error: error.message });
  }
}

// 辅助函数：隐藏固定定位和粘性定位的元素，以及滚动条
async function hideFixedElementsAndScrollbar(tab, hideFixed = true) {
  return await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: (shouldHideFixed) => {
      // 处理固定定位和粘性定位的元素
      const fixedElements = [];
      const allElements = document.querySelectorAll('*');
      allElements.forEach(el => {
        const style = window.getComputedStyle(el);
        const position = style.position;
        
        if (position === 'fixed' || position === 'sticky') {
          // 保存完整的原始样式信息
          const originalVisibility = el.style.visibility || '';
          const originalOpacity = el.style.opacity || '';
          const originalDisplay = el.style.display || '';
          
          fixedElements.push({
            element: el,
            originalVisibility: originalVisibility,
            originalOpacity: originalOpacity,
            originalDisplay: originalDisplay,
            computedPosition: position
          });
          
          if (shouldHideFixed) {
            // 后续截图：隐藏固定元素但不改变布局（关键修复）
            // 不使用display:none，避免页面重新布局
            el.style.setProperty('visibility', 'hidden', 'important');
            el.style.setProperty('opacity', '0', 'important');
            // 注意：不使用display:none，因为它会改变页面布局，导致高度变化
          }
          // 第一张截图：不修改fixed元素，保持原样显示
        }
      });

      // 隐藏滚动条（始终隐藏）
      const originalDocOverflow = document.documentElement.style.overflow || '';
      const originalDocOverflowY = document.documentElement.style.overflowY || '';
      const originalBodyOverflow = document.body?.style.overflow || '';
      const originalBodyOverflowY = document.body?.style.overflowY || '';

      document.documentElement.style.setProperty('overflow', 'hidden', 'important');
      document.documentElement.style.setProperty('overflow-y', 'hidden', 'important');
      if (document.body) {
        document.body.style.setProperty('overflow', 'hidden', 'important');
        document.body.style.setProperty('overflow-y', 'hidden', 'important');
      }

      return {
        hideFixed: shouldHideFixed,
        fixedElementsCount: fixedElements.length,
        originalDocOverflow: originalDocOverflow,
        originalDocOverflowY: originalDocOverflowY,
        originalBodyOverflow: originalBodyOverflow,
        originalBodyOverflowY: originalBodyOverflowY
      };
    },
    args: [hideFixed]
  });
}

// 辅助函数：恢复固定定位和粘性定位的元素，以及滚动条
async function restoreFixedElementsAndScrollbar(tab) {
  return await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => {
      // 恢复固定元素的所有样式属性
      const allElements = document.querySelectorAll('*');
      allElements.forEach(el => {
        const style = window.getComputedStyle(el);
        if (style.position === 'fixed' || style.position === 'sticky') {
          // 恢复所有我们修改的属性（不再包括display，因为我们没有设置它）
          el.style.removeProperty('visibility');
          el.style.removeProperty('opacity');
          // 注意：不再移除display属性
        }
      });

      // 恢复滚动条
      document.documentElement.style.removeProperty('overflow');
      document.documentElement.style.removeProperty('overflow-y');
      if (document.body) {
        document.body.style.removeProperty('overflow');
        document.body.style.removeProperty('overflow-y');
      }
    }
  });
}

// 辅助函数：获取页面尺寸信息
async function getPageInfo(tab) {
  const result = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => {
      // 验证页面尺寸的有效性
      const scrollHeight = Math.max(
        document.documentElement.scrollHeight || 0,
        document.body?.scrollHeight || 0,
        document.documentElement.offsetHeight || 0
      );
      const scrollWidth = Math.max(
        document.documentElement.scrollWidth || 0,
        document.body?.scrollWidth || 0,
        document.documentElement.offsetWidth || 0
      );

      // 边界检查
      if (scrollHeight <= 0 || scrollWidth <= 0) {
        return {
          error: '无法获取有效的页面尺寸',
          scrollHeight: 0,
          scrollWidth: 0
        };
      }

      return {
        scrollHeight: scrollHeight,
        scrollWidth: scrollWidth,
        innerHeight: window.innerHeight || 0,
        innerWidth: window.innerWidth || 0,
        dpr: window.devicePixelRatio || 1,
        originalScrollY: window.scrollY || 0
      };
    }
  });

  return result[0].result;
}

async function captureFullPage(tab, sendResponse) {
  try {
    // 获取页面信息（原始尺寸，不隐藏固定元素）
    const info = await getPageInfo(tab);

    // 检查是否有错误
    if (info.error) {
      await logError(new Error(info.error), 'captureFullPage-getPageInfo', tab.url);
      sendResponse({ success: false, error: info.error });
      return;
    }

    // 关键修复：使用let而不是const，因为可能在第一次截图时需要更新高度
    let fullHeight = info.scrollHeight;
    const fullWidth = info.scrollWidth;
    const viewportHeight = info.innerHeight;
    let viewportWidth = info.innerWidth; // 也改为let，因为宽度可能变化
    const dpr = info.dpr;

    // 边界检查：确保尺寸有效（严格的类型和数值检查）
    if (typeof fullHeight !== 'number' || typeof fullWidth !== 'number' ||
        typeof viewportHeight !== 'number' || typeof viewportWidth !== 'number' ||
        fullHeight <= 0 || fullWidth <= 0 || viewportHeight <= 0 || viewportWidth <= 0) {
      await logError(new Error('页面尺寸无效'), 'captureFullPage', tab.url);
      sendResponse({ success: false, error: '页面尺寸无效，无法截图' });
      return;
    }

    // 如果页面高度小于视口高度，直接截取可见区域
    if (fullHeight <= viewportHeight) {
      await captureVisible(tab, sendResponse);
      return;
    }

    const segments = [];
    let accumulatedY = 0; // 关键修复：使用累加的Y位置，而不是scrollY
    let currentY = 0; // 滚动位置
    let totalSegments = Math.ceil(fullHeight / viewportHeight);

    while (currentY < fullHeight) {
      try {
        // 简化策略：第1张截图不隐藏固定元素，后续截图隐藏（使用opacity:0，不改变布局）
        const isFirstScreenshot = currentY === 0;
        const hideFixed = !isFirstScreenshot;

        // 滚动到指定位置（使用当前 currentY）
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: (scrollY) => {
            window.scrollTo({ top: scrollY, behavior: 'instant' });
          },
          args: [currentY]
        });

        // 等待滚动完成
        await new Promise(resolve => setTimeout(resolve, 500));

        // 关键修复：所有截图都应该隐藏滚动条（无论是否隐藏固定元素）
        // hideFixed=false：只隐藏滚动条，不隐藏固定元素（第1张截图）
        // hideFixed=true：隐藏滚动条和固定元素（后续截图）
        await hideFixedElementsAndScrollbar(tab, hideFixed);
        await new Promise(resolve => setTimeout(resolve, 200));

        // 关键修复：在第一次隐藏滚动条后，重新测量页面尺寸
        // 因为隐藏滚动条可能导致页面宽度变化，进而导致响应式布局变化
        if (isFirstScreenshot) {
          const remeasureInfo = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: () => {
              return {
                newInnerWidth: window.innerWidth,
                newScrollWidth: document.documentElement.scrollWidth,
                newScrollHeight: Math.max(
                  document.documentElement.scrollHeight || 0,
                  document.body?.scrollHeight || 0,
                  document.documentElement.offsetHeight || 0
                )
              };
            }
          });
          const newInfo = remeasureInfo[0].result;

          // 检查宽度是否变化
          const widthDiff = newInfo.newInnerWidth - viewportWidth;
          if (Math.abs(widthDiff) > 10) {
            // 更新viewportWidth为新宽度
            viewportWidth = newInfo.newInnerWidth;

            // 更新fullHeight为新高度（关键修复！）
            const heightDiff = newInfo.newScrollHeight - fullHeight;
            if (Math.abs(heightDiff) > 50) {
              fullHeight = newInfo.newScrollHeight;
              totalSegments = Math.ceil(fullHeight / viewportHeight);
            }
          }
        }

        // 在截图前，测量当前状态
        const preScreenshotMeasure = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => {
            return {
              actualY: window.scrollY,
              innerHeight: window.innerHeight,
              scrollHeight: document.documentElement.scrollHeight
            };
          }
        });
        const preScreenshotData = preScreenshotMeasure[0].result;
        const preActualY = preScreenshotData.actualY;
        const preInnerHeight = preScreenshotData.innerHeight;
        const preScrollHeight = preScreenshotData.scrollHeight;

        // 输出滚动位置诊断信息（改进：区分正常到达底部和真正的偏差）
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: (expectedY, measuredY, measuredVH, measuredScrollH, hideFixedStatus, isFirst, baseFullHeight) => {
            const diff = measuredY - expectedY;
            const maxY = baseFullHeight - measuredVH;
            const isNearBottom = Math.abs(measuredY - maxY) < 10;
            
            // 改进判断逻辑：区分正常到达底部和真正的偏差
            if (isNearBottom && expectedY > maxY) {
              // 正常到达底部：期望滚动位置超过底部，但浏览器只能到达底部
              } else if (Math.abs(diff) > 5 && !isNearBottom) {
              // 真正的偏差：不在底部，但滚动位置不准确
              } else {
              }
            },
          args: [currentY, preActualY, preInnerHeight, preScrollHeight, hideFixed, isFirstScreenshot, fullHeight]
        });

        // 截图
        const imageData = await captureVisibleTabWithRetry(tab.windowId);
        if (!imageData) {
          console.error('[Screenshot] Failed to capture at Y=', currentY);
          break;
        }

        // 在截图后测量页面高度（验证是否保持稳定）
        const postScreenshotMeasure = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => {
            return {
              postActualY: window.scrollY,
              postInnerHeight: window.innerHeight,
              postScrollHeight: document.documentElement.scrollHeight
            };
          }
        });
        const postScreenshotData = postScreenshotMeasure[0].result;
        const measuredVH = postScreenshotData.postInnerHeight;
        const measuredScrollH = postScreenshotData.postScrollHeight;

        // 关键验证：页面高度是否保持稳定
        // 注意：页面高度变化是正常现象，无需额外处理

        // 获取scrollInfo，使用实时scrollHeight（关键修复：避免页面高度变化导致计算错误）
        const scrollInfo = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: (stableY, measuredVH, isHideFixed, isFirstScreenshot) => {
            // 关键修复：使用实时的scrollHeight，而不是传递的baseFullHeight
            const actualScrollHeight = Math.max(
              document.documentElement.scrollHeight || 0,
              document.body?.scrollHeight || 0,
              document.documentElement.offsetHeight || 0
            );

            const maxY = actualScrollHeight - measuredVH;

            // 计算固定元素的总高度（如果第一张截图没有隐藏固定元素）
            let fixedElementsHeight = 0;
            if (!isHideFixed) {
              const fixedElements = document.querySelectorAll('*');
              fixedElements.forEach(el => {
                const style = window.getComputedStyle(el);
                if (style.position === 'fixed' || style.position === 'sticky') {
                  const rect = el.getBoundingClientRect();
                  if (rect.top < 100 && rect.height > 0) {
                    fixedElementsHeight += rect.height;
                  }
                }
              });
            }

            // 简化且可靠的计算逻辑：使用稳定的滚动位置和实时scrollHeight
            let effectiveHeight;
            let sourceY = 0;

            // 关键修复：计算视口底部，避免重叠（maxY已在前面定义）
            const viewportBottom = stableY + measuredVH;

            // 判断是否接近页面底部（视口底部接近页面总高度）
            const isNearBottom = Math.abs(viewportBottom - actualScrollHeight) < 20 || viewportBottom >= actualScrollHeight;
            // 判断视口是否超过maxY（下一次滚动会失败）
            const exceedsMaxY = viewportBottom > maxY + 5; // 5像素容差

            if (isNearBottom) {
              // 视口底部已接近或超过页面底部：这是最后一个段落
              const remaining = actualScrollHeight - stableY;

              if (remaining <= measuredVH) {
                // 剩余内容不足一个完整视口
                effectiveHeight = remaining;
                sourceY = measuredVH - remaining;
              } else {
                // 剩余内容超过视口高度（理论上不应该发生，但作为保险）
                effectiveHeight = measuredVH;
                sourceY = 0;
              }

              } else if (exceedsMaxY) {
              // 关键修复：视口底部超过maxY，下一次滚动会失败
              // 只截取视口的顶部部分（从stableY到maxY），避免与下一段重叠
              const remainingToMaxY = maxY - stableY;

              if (remainingToMaxY > 0 && remainingToMaxY <= measuredVH) {
                // 从视口顶部截取（sourceY=0），而不是底部
                effectiveHeight = remainingToMaxY;
                sourceY = 0; // 关键修复：从顶部开始截取
                } else {
                // fallback：如果计算异常，仍然截取完整视口
                effectiveHeight = measuredVH;
                sourceY = 0;
                }
            } else {
              // 未到底部：正常截取整个视口
              effectiveHeight = measuredVH;
              sourceY = 0;
            }

            // 确保effectiveHeight是整数（避免浮点数问题）
            effectiveHeight = Math.floor(effectiveHeight);
            sourceY = Math.ceil(sourceY);

            // 详细的调试输出（使用actualScrollHeight）
            if (effectiveHeight <= 0) {
              return {
                error: '计算的有效截图高度无效',
                actualScrollY: stableY,
                effectiveHeight: 0,
                sourceY: 0,
                actualViewportHeight: measuredVH,
                isBottom: isNearBottom,
                actualScrollHeight: actualScrollHeight
              };
            }

            return {
              actualScrollY: stableY,
              effectiveHeight: effectiveHeight,
              sourceY: sourceY,
              isBottom: isNearBottom || stableY >= maxY,
              actualViewportHeight: measuredVH,
              fixedElementsHeight: fixedElementsHeight,
              actualScrollHeight: actualScrollHeight
            };
          },
          args: [preActualY, measuredVH, hideFixed, isFirstScreenshot] // 移除fullHeight参数，使用实时scrollHeight
        });

        // 截图前的最后确认与诊断信息（添加页面宽度变化检测）
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: (scrollInfoData, isFirst, originalWidth) => {
            // 关键诊断：检查页面宽度是否变化（滚动条消失可能导致宽度变化）
            const currentInnerWidth = window.innerWidth;
            const currentScrollWidth = document.documentElement.scrollWidth;
            const widthDiff = currentInnerWidth - originalWidth;

            if (Math.abs(widthDiff) > 5) {
              }
          },
          args: [scrollInfo[0].result, isFirstScreenshot, fullWidth]
        });
        const scrollInfoResult = scrollInfo[0].result;

        // 检查是否有错误
        if (scrollInfoResult.error) {
          console.error('[Screenshot] Scroll info error:', scrollInfoResult.error);
          break; // 停止截图
        }

        // 验证数据的有效性（修复：0是有效值，不能用!判断）
        if (typeof scrollInfoResult.actualScrollY !== 'number' ||
            typeof scrollInfoResult.effectiveHeight !== 'number' ||
            scrollInfoResult.actualScrollY < 0 ||
            scrollInfoResult.effectiveHeight <= 0) {
          console.error('[Screenshot] Invalid scroll info data:', scrollInfoResult);
          break;
        }

        // 关键诊断：检查截图数据有效性
        const imageDataSize = imageData.length;
        // 简单的图片有效性检查：dataURL应该以"data:image"开头
        if (!imageData || !imageData.startsWith('data:image')) {
          console.error('[Screenshot] 无效的图片数据！');
          break;
        }
        
        segments.push({
          imageData: imageData,
          y: accumulatedY, // 关键修复：使用累加的Y位置，而不是scrollY
          height: scrollInfoResult.effectiveHeight,
          sourceY: scrollInfoResult.sourceY,
          isLast: scrollInfoResult.isBottom,
          actualViewportHeight: scrollInfoResult.actualViewportHeight
        });

        // 关键修复：无论是否到达底部，都累加实际截取的有效高度
        // 因为effectiveHeight包含了所有情况（正常段、exceedsMaxY段、底部段）
        accumulatedY += scrollInfoResult.effectiveHeight;
        // 关键修复：使用实际的截取高度来计算下一次滚动的位置
        // 而不是使用视口高度（避免滚动距离超出maxY）
        const nextScrollY = currentY + scrollInfoResult.effectiveHeight;

        // 输出滚动增量信息到页面console
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: (nextY, actualHeight) => {
            },
          args: [nextScrollY, scrollInfoResult.effectiveHeight]
        });

        // 移动到下一个位置（使用实际截取高度）
        currentY = nextScrollY;

        // 关键优化：如果已经到达底部，提前结束循环
        if (scrollInfoResult.isBottom) {
          await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: (lastAccumulatedY, lastEffectiveHeight, lastSourceY, totalSegments) => {
              },
            args: [accumulatedY, scrollInfoResult.effectiveHeight, scrollInfoResult.sourceY, segments.length]
          });
          break;
        }

        // 每次截图后等待足够时间避免频率限制
        await new Promise(resolve => setTimeout(resolve, 1000));

      } catch (segmentError) {
        console.error('[Screenshot] Segment capture failed:', segmentError);
        
        // 输出错误信息到页面console
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: (errorMsg, currentYPos) => {
            console.error('[截图错误] Segment截取失败:', errorMsg);
            console.error('[截图错误] 当前位置 Y:', currentYPos);
          },
          args: [segmentError.message, currentY]
        });
        
        // 如果失败，尝试继续，但使用初始viewportHeight作为fallback
        currentY += viewportHeight;
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    }

    // 检查是否有有效的segments
    if (segments.length === 0) {
      await restoreFixedElementsAndScrollbar(tab);
      await logError(new Error('未能截取到任何有效内容'), 'captureFullPage', tab.url);
      sendResponse({ success: false, error: '未能截取到任何有效内容' });
      return;
    }

    // 关键验证：输出最终的累加高度和segments统计（仅用于调试）
    // 如果需要调试，可以取消注释以下代码
    /*
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (totalSegments, finalAccumulatedY, originalFullHeight, diff) => {
        console.log(`[Screenshot Debug] Segments: ${totalSegments}, Final Y: ${finalAccumulatedY}, Original Height: ${originalFullHeight}, Diff: ${diff}`);
      },
      args: [segments.length, accumulatedY, fullHeight, fullHeight - accumulatedY]
    });
    */

    // 恢复固定元素和滚动条
    await restoreFixedElementsAndScrollbar(tab);

    // 恢复滚动位置
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (originalY) => {
        window.scrollTo({ top: originalY, behavior: 'instant' });
      },
      args: [info.originalScrollY]
    });

    const screenshotData = {
      type: 'fullpage',
      segments: segments,
      fullWidth: fullWidth,
      fullHeight: fullHeight,
      viewportWidth: viewportWidth,
      viewportHeight: viewportHeight,
      dpr: dpr
    };

    await saveImageAndOpenEditor(JSON.stringify(screenshotData), null, 'fullpage');
    sendResponse({ success: true });
  } catch (error) {
    // 确保出错时也恢复页面状态
    try {
      await restoreFixedElementsAndScrollbar(tab);
    } catch (restoreError) {
      console.error('[Screenshot] Failed to restore page state:', restoreError);
    }
    await logError(error, 'captureFullPage', tab.url);
    sendResponse({ success: false, error: error.message });
  }
}

async function saveImageAndOpenEditor(imageData, selection, type) {
  const id = 'screenshot_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
  const dataToSave = { imageData, selection, type, timestamp: Date.now() };

  try {
    await chrome.storage.session.set({ [id]: dataToSave });
  } catch (e) {
    await chrome.storage.local.set({ [id]: dataToSave });
  }

  chrome.tabs.create({ url: chrome.runtime.getURL('editor.html') + '?id=' + encodeURIComponent(id) });
}

async function getLogs(sendResponse) {
  try {
    const data = await chrome.storage.local.get(LOG_KEY);
    sendResponse({ success: true, logs: data[LOG_KEY] || [] });
  } catch (error) {
    sendResponse({ success: false, error: error.message });
  }
}

async function clearLogs(sendResponse) {
  try {
    await chrome.storage.local.remove(LOG_KEY);
    sendResponse({ success: true });
  } catch (error) {
    sendResponse({ success: false, error: error.message });
  }
}