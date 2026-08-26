const editorContainer = document.getElementById('editorContainer');
const noImage = document.getElementById('noImage');
const selectAreaBtn = document.getElementById('selectAreaBtn');
const confirmCropBtn = document.getElementById('confirmCropBtn');
const resetZoomBtn = document.getElementById('resetZoomBtn');
const zoomInBtn = document.getElementById('zoomInBtn');
const zoomOutBtn = document.getElementById('zoomOutBtn');
const copyImageBtn = document.getElementById('copyImageBtn');
const exportPngBtn = document.getElementById('exportPngBtn');
const exportPdfBtn = document.getElementById('exportPdfBtn');
const closeBtn = document.getElementById('closeBtn');
const zoomInfo = document.getElementById('zoomInfo');
const hintText = document.getElementById('hintText');

let originalImage = null;
let canvasWrapper = null;
let cropOverlay = null;
let cropArea = null;
let isSelecting = false;
let isDragging = false;
let jsPdfLoaded = false;

// 应用多语言翻译
function applyTranslations() {
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    const text = t(key);
    if (text) {
      el.textContent = text;
    }
  });
}

// 页面加载时应用翻译
applyTranslations();

// 动态加载 jsPDF 库（使用本地文件）
function loadJsPdf() {
  return new Promise((resolve, reject) => {
    if (jsPdfLoaded && window.jspdf && window.jspdf.jsPDF) {
      resolve();
      return;
    }
    
    if (window.jspdf && window.jspdf.jsPDF) {
      jsPdfLoaded = true;
      resolve();
      return;
    }
    
    const script = document.createElement('script');
    // 使用本地文件，避免网络问题
    script.src = 'jspdf.umd.min.js';
    script.onload = () => {
      setTimeout(() => {
        if (window.jspdf && window.jspdf.jsPDF) {
          jsPdfLoaded = true;
          resolve();
        } else {
          reject(new Error('jsPDF 库初始化失败'));
        }
      }, 50);
    };
    script.onerror = () => {
      reject(new Error('jsPDF 库加载失败'));
    };
    document.head.appendChild(script);
  });
}
let isResizing = false;
let selectionMode = false;
let zoomLevel = 1;
let initialZoomLevel = 1; // 关键修复：保存初始缩放比例，用于重置
let baseWidth = 0;
let baseHeight = 0;
let dragStart = { x: 0, y: 0 };
let resizeStart = { x: 0, y: 0, left: 0, top: 0, width: 0, height: 0 };
let resizeHandle = null;

// 选区数据（相对于原始图片的坐标）
let cropData = { left: 0, top: 0, width: 0, height: 0 };

function getIdFromUrl() {
  const params = new URLSearchParams(window.location.search);
  return params.get('id');
}

function showLoading(message) {
  noImage.innerHTML = `
    <div class="progress-info">
      <div class="spinner"></div>
      <p style="color:#fff;font-size:14px;">${message}</p>
    </div>
  `;
  noImage.style.display = 'block';
}

function showError(message) {
  noImage.innerHTML = `
    <div style="text-align:center;">
      <h2 style="color:#dc2626;font-size:20px;margin-bottom:10px;">错误</h2>
      <p style="color:#666;font-size:14px;">${message}</p>
    </div>
  `;
  noImage.style.display = 'block';
}

async function initEditor() {
  const id = getIdFromUrl();
  if (!id) { showError('未找到截图数据'); return; }

  showLoading('正在加载截图...');

  try {
    let data = null;
    try {
      const sessionData = await chrome.storage.session.get(id);
      if (sessionData && sessionData[id]) {
        data = sessionData[id];
        await chrome.storage.session.remove(id);
      }
    } catch (e) { }
    
    if (!data) {
      const localData = await chrome.storage.local.get(id);
      if (localData && localData[id]) {
        data = localData[id];
        await chrome.storage.local.remove(id);
      }
    }

    if (!data) { showError('截图数据已过期或不存在'); return; }

    if (data.type === 'fullpage') {
      showLoading('正在拼接全屏截图...');
      await processFullpageData(data.imageData);
    } else if (data.type === 'selection') {
      showLoading('正在处理选区截图...');
      await processSelectionImage(data.imageData, data.selection);
    } else {
      await processSingleImage(data.imageData);
    }
  } catch (error) {
    console.error('Failed to load image:', error);
    showError('加载截图失败: ' + error.message);
  }
}

async function processSingleImage(imageData) {
  const img = new Image();
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = () => reject(new Error('图片加载失败'));
    img.src = imageData;
  });
  originalImage = img;
  noImage.style.display = 'none';
  setupCanvas();
}

async function processSelectionImage(imageData, selection) {
  const img = new Image();
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = () => reject(new Error('图片加载失败'));
    img.src = imageData;
  });

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  canvas.width = selection.width;
  canvas.height = selection.height;
  ctx.drawImage(img, selection.x, selection.y, selection.width, selection.height, 0, 0, selection.width, selection.height);

  const croppedImg = new Image();
  await new Promise((resolve, reject) => {
    croppedImg.onload = resolve;
    croppedImg.onerror = () => reject(new Error('裁剪图片失败'));
    croppedImg.src = canvas.toDataURL('image/png');
  });

  originalImage = croppedImg;
  noImage.style.display = 'none';
  setupCanvas();
}

async function processFullpageData(jsonData) {
  try {
    const fullpageData = JSON.parse(jsonData);

    // 验证数据的有效性
    if (!fullpageData.segments || fullpageData.segments.length === 0) {
      throw new Error('没有有效的截图段落');
    }

    if (!fullpageData.fullWidth || !fullpageData.dpr) {
      throw new Error('页面尺寸信息无效');
    }

    // 关键修复：动态计算实际内容总高度
    // 不使用初始测量的fullHeight（可能包含固定元素）
    // 而是计算所有segment的y+height的最大值，得到实际内容高度
    let actualTotalHeight = 0;
    for (const segment of fullpageData.segments) {
      if (typeof segment.y === 'number' && typeof segment.height === 'number' &&
          segment.y >= 0 && segment.height > 0) {
        // 使用y+height的最大值，确保包含最后一段
        const segmentEndY = segment.y + segment.height;
        if (segmentEndY > actualTotalHeight) {
          actualTotalHeight = segmentEndY;
        }
      }
    }

    // 如果无法计算出实际高度，使用累加所有height作为fallback
    if (actualTotalHeight <= 0) {
      for (const segment of fullpageData.segments) {
        if (typeof segment.height === 'number' && segment.height > 0) {
          actualTotalHeight += segment.height;
        }
      }
    }

    // 最终fallback
    if (actualTotalHeight <= 0) {
      actualTotalHeight = fullpageData.fullHeight || 1000;
    }

    const canvas = document.createElement('canvas');
    canvas.width = fullpageData.fullWidth * fullpageData.dpr;
    canvas.height = actualTotalHeight * fullpageData.dpr; // 使用实际高度
    const ctx = canvas.getContext('2d');

    // 验证canvas尺寸的有效性
    if (canvas.width <= 0 || canvas.height <= 0) {
      throw new Error('画布尺寸无效');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    for (let i = 0; i < fullpageData.segments.length; i++) {
      const segment = fullpageData.segments[i];
      showLoading(`正在拼接截图 ${i + 1}/${fullpageData.segments.length}...`);

      try {
        const img = new Image();
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = () => reject(new Error('分段图片加载失败'));
          img.src = segment.imageData;
        });

        // 验证segment数据的有效性（修复：0是有效值）
        if (typeof segment.y !== 'number' || typeof segment.height !== 'number' ||
            segment.y < 0 || segment.height <= 0) {
          continue;
        }

        // 计算拼接位置和尺寸（考虑DPR）
        const targetY = segment.y * fullpageData.dpr;
        const targetHeight = segment.height * fullpageData.dpr;
        const sourceY = (segment.sourceY || 0) * fullpageData.dpr;
        const canvasWidth = canvas.width;

        // 验证计算结果的有效性（关键修复：对最后一页放宽验证条件）
        const isLastSegment = segment.isLast || (i === fullpageData.segments.length - 1);

        // 最后一页的验证放宽：允许超出canvas.height（自动裁剪）
        if (!isLastSegment) {
          if (targetY < 0 || targetHeight <= 0 || sourceY < 0 ||
              targetY + targetHeight > canvas.height ||
              sourceY + targetHeight > img.height) {
            continue;
          }
        } else {
          // 最后一页：基本验证，但允许超出canvas.height
          if (targetY < 0 || targetHeight <= 0 || sourceY < 0 ||
              sourceY + targetHeight > img.height) {
            continue;
          }
        }

        // 使用sourceY来确定从源图片的哪个位置开始截取
        // sourceY > 0 表示需要从截图的中部或底部开始截取（最后一段的情况）
        
        // 关键调试：检查img.height是否足够
        ctx.drawImage(img,
          0, sourceY, img.width, targetHeight,           // 源区域
          0, targetY, canvasWidth, targetHeight          // 目标区域
        );
      } catch (segmentError) {
        console.error(`[Editor] Failed to process segment ${i}:`, segmentError);
        // 继续处理下一个segment
      }
    }

    const finalImg = new Image();
    await new Promise((resolve, reject) => {
      finalImg.onload = resolve;
      finalImg.onerror = () => reject(new Error('最终图片生成失败'));
      finalImg.src = canvas.toDataURL('image/png');
    });

    originalImage = finalImg;
    noImage.style.display = 'none';
    setupCanvas();
  } catch (error) {
    console.error('[Editor] processFullpageData error:', error);
    showError(error.message || '处理全屏截图失败');
  }
}

function setupCanvas() {
  const maxWidth = window.innerWidth - 80;
  const maxHeight = window.innerHeight - 150;

  // 关键修复：baseWidth和baseHeight应该是原始截图尺寸
  // 而不是缩小后的尺寸（避免双重缩放）
  baseWidth = originalImage.width;
  baseHeight = originalImage.height;

  // 计算初始缩放比例（如果截图太大，需要缩小以适应窗口）
  const fitRatio = Math.min(maxWidth / originalImage.width, maxHeight / originalImage.height);

  // 初始化zoomLevel为实际缩放比例
  zoomLevel = Math.min(1, fitRatio); // 最大不超过1（不放大）
  initialZoomLevel = zoomLevel; // 保存初始比例，用于重置

  canvasWrapper = document.createElement('div');
  canvasWrapper.className = 'canvas-wrapper';
  // 关键：使用原始尺寸 * zoomLevel计算实际显示尺寸
  canvasWrapper.style.width = (baseWidth * zoomLevel) + 'px';
  canvasWrapper.style.height = (baseHeight * zoomLevel) + 'px';

  const imgElement = document.createElement('img');
  imgElement.src = originalImage.src;
  imgElement.style.width = '100%';
  imgElement.style.height = '100%';
  imgElement.style.objectFit = 'contain';

  cropOverlay = document.createElement('div');
  cropOverlay.className = 'crop-overlay hidden';

  canvasWrapper.appendChild(imgElement);
  canvasWrapper.appendChild(cropOverlay);
  editorContainer.appendChild(canvasWrapper);

  updateZoomInfo();
}

function updateZoomInfo() {
  zoomInfo.textContent = Math.round(zoomLevel * 100) + '%';
}

function applyZoom() {
  if (!canvasWrapper) return;
  canvasWrapper.style.width = (baseWidth * zoomLevel) + 'px';
  canvasWrapper.style.height = (baseHeight * zoomLevel) + 'px';
  updateZoomInfo();
  
  if (cropArea && cropData.width > 0) {
    updateCropAreaPosition();
    updateOverlayMask();
  }
}

function updateCropAreaPosition() {
  if (!cropArea) return;
  cropArea.style.left = (cropData.left * zoomLevel) + 'px';
  cropArea.style.top = (cropData.top * zoomLevel) + 'px';
  cropArea.style.width = (cropData.width * zoomLevel) + 'px';
  cropArea.style.height = (cropData.height * zoomLevel) + 'px';
  updateCropInfo();
}

function updateOverlayMask() {
  if (!cropOverlay || !cropArea) return;
  
  const wrapperWidth = baseWidth * zoomLevel;
  const wrapperHeight = baseHeight * zoomLevel;
  const cropLeft = cropData.left * zoomLevel;
  const cropTop = cropData.top * zoomLevel;
  const cropWidth = cropData.width * zoomLevel;
  const cropHeight = cropData.height * zoomLevel;
  
  cropOverlay.innerHTML = `
    <div style="position:absolute; top:0; left:0; width:100%; height:${cropTop}px; background:rgba(0,0,0,0.5);"></div>
    <div style="position:absolute; top:${cropTop}px; left:0; width:${cropLeft}px; height:${cropHeight}px; background:rgba(0,0,0,0.5);"></div>
    <div style="position:absolute; top:${cropTop + cropHeight}px; left:0; width:100%; height:${wrapperHeight - cropTop - cropHeight}px; background:rgba(0,0,0,0.5);"></div>
    <div style="position:absolute; top:${cropTop}px; left:${cropLeft + cropWidth}px; width:${wrapperWidth - cropLeft - cropWidth}px; height:${cropHeight}px; background:rgba(0,0,0,0.5);"></div>
  `;
}

function enterSelectionMode() {
  selectionMode = true;
  selectAreaBtn.textContent = t('cancelSelect');
  selectAreaBtn.classList.remove('btn-success');
  selectAreaBtn.classList.add('btn-secondary');
  
  cropOverlay.classList.remove('hidden');
  cropOverlay.classList.add('active');
  
  hintText.style.display = 'block';
  hintText.textContent = t('hintSelect');
  
  cropOverlay.addEventListener('mousedown', startSelection);
}

function exitSelectionMode() {
  selectionMode = false;
  selectAreaBtn.textContent = t('selectCrop');
  selectAreaBtn.classList.remove('btn-secondary');
  selectAreaBtn.classList.add('btn-success');
  
  cropOverlay.classList.remove('active');
  
  hintText.style.display = 'none';
  
  cropOverlay.removeEventListener('mousedown', startSelection);
}

function showConfirmButton() {
  confirmCropBtn.style.display = 'inline-flex';
}

function hideConfirmButton() {
  confirmCropBtn.style.display = 'none';
}

function startSelection(e) {
  if (!selectionMode) return;
  
  const rect = canvasWrapper.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;
  
  if (cropArea) cropArea.remove();
  
  cropArea = document.createElement('div');
  cropArea.className = 'crop-area';
  cropArea.style.left = x + 'px';
  cropArea.style.top = y + 'px';
  cropArea.style.width = '1px';
  cropArea.style.height = '1px';
  
  const clearArea = document.createElement('div');
  clearArea.className = 'clear-area';
  cropArea.appendChild(clearArea);
  
  const handles = ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'top', 'bottom', 'left', 'right'];
  handles.forEach(position => {
    const handle = document.createElement('div');
    handle.className = `resize-handle ${position}`;
    handle.dataset.position = position;
    handle.addEventListener('mousedown', startResize);
    cropArea.appendChild(handle);
  });
  
  cropArea.addEventListener('mousedown', startDrag);
  canvasWrapper.appendChild(cropArea);
  
  isSelecting = true;
  resizeStart = { x: e.clientX, y: e.clientY, left: x, top: y, width: 1, height: 1 };
  resizeHandle = { position: 'bottom-right' };
  
  document.addEventListener('mousemove', onResize);
  document.addEventListener('mouseup', stopSelection);
  
  hintText.textContent = t('selectionRelease');
}

function stopSelection(e) {
  isSelecting = false;
  document.removeEventListener('mousemove', onResize);
  document.removeEventListener('mouseup', stopSelection);
  
  cropData.left = parseFloat(cropArea.style.left) / zoomLevel;
  cropData.top = parseFloat(cropArea.style.top) / zoomLevel;
  cropData.width = parseFloat(cropArea.style.width) / zoomLevel;
  cropData.height = parseFloat(cropArea.style.height) / zoomLevel;
  
  if (cropData.width < 10 || cropData.height < 10) {
    if (cropArea) cropArea.remove();
    cropArea = null;
    cropData = { left: 0, top: 0, width: 0, height: 0 };
    cropOverlay.innerHTML = '';
    hintText.textContent = t('hintSelect');
    hideConfirmButton();
    return;
  }
  
  updateOverlayMask();
  updateCropInfo();
  
  cropOverlay.classList.remove('active');
  hintText.textContent = t('hintConfirm');
  showConfirmButton();
  
  cropArea.addEventListener('mousedown', startDrag);
}

function startDrag(e) {
  if (e.target.classList.contains('resize-handle')) return;
  e.preventDefault();
  
  isDragging = true;
  dragStart = {
    x: e.clientX,
    y: e.clientY,
    left: parseFloat(cropArea.style.left),
    top: parseFloat(cropArea.style.top)
  };
  
  document.addEventListener('mousemove', onDrag);
  document.addEventListener('mouseup', stopDrag);
}

function onDrag(e) {
  if (!isDragging) return;
  
  const dx = e.clientX - dragStart.x;
  const dy = e.clientY - dragStart.y;
  
  const wrapperWidth = baseWidth * zoomLevel;
  const wrapperHeight = baseHeight * zoomLevel;
  const cropWidth = parseFloat(cropArea.style.width);
  const cropHeight = parseFloat(cropArea.style.height);
  
  let newLeft = dragStart.left + dx;
  let newTop = dragStart.top + dy;
  
  newLeft = Math.max(0, Math.min(newLeft, wrapperWidth - cropWidth));
  newTop = Math.max(0, Math.min(newTop, wrapperHeight - cropHeight));
  
  cropArea.style.left = newLeft + 'px';
  cropArea.style.top = newTop + 'px';
  
  cropData.left = newLeft / zoomLevel;
  cropData.top = newTop / zoomLevel;
  
  updateOverlayMask();
  updateCropInfo();
}

function stopDrag() {
  isDragging = false;
  document.removeEventListener('mousemove', onDrag);
  document.removeEventListener('mouseup', stopDrag);
}

function startResize(e) {
  e.stopPropagation();
  e.preventDefault();
  
  isResizing = true;
  resizeHandle = { position: e.target.dataset.position };
  resizeStart = {
    x: e.clientX,
    y: e.clientY,
    left: parseFloat(cropArea.style.left),
    top: parseFloat(cropArea.style.top),
    width: parseFloat(cropArea.style.width),
    height: parseFloat(cropArea.style.height)
  };
  
  document.addEventListener('mousemove', onResize);
  document.addEventListener('mouseup', stopResize);
}

function onResize(e) {
  if (!isResizing && !isSelecting) return;
  
  const dx = e.clientX - resizeStart.x;
  const dy = e.clientY - resizeStart.y;
  
  let newLeft = resizeStart.left;
  let newTop = resizeStart.top;
  let newWidth = resizeStart.width;
  let newHeight = resizeStart.height;
  
  const pos = resizeHandle.position;
  const minSize = 30;
  const wrapperWidth = baseWidth * zoomLevel;
  const wrapperHeight = baseHeight * zoomLevel;
  
  if (pos.includes('left')) {
    newWidth = Math.max(minSize, resizeStart.width - dx);
    if (newWidth > minSize) newLeft = resizeStart.left + dx;
  }
  if (pos.includes('right')) {
    newWidth = Math.max(minSize, resizeStart.width + dx);
  }
  if (pos.includes('top')) {
    newHeight = Math.max(minSize, resizeStart.height - dy);
    if (newHeight > minSize) newTop = resizeStart.top + dy;
  }
  if (pos.includes('bottom')) {
    newHeight = Math.max(minSize, resizeStart.height + dy);
  }
  
  newLeft = Math.max(0, Math.min(newLeft, wrapperWidth - newWidth));
  newTop = Math.max(0, Math.min(newTop, wrapperHeight - newHeight));
  
  cropArea.style.left = newLeft + 'px';
  cropArea.style.top = newTop + 'px';
  cropArea.style.width = newWidth + 'px';
  cropArea.style.height = newHeight + 'px';
  
  cropData.left = newLeft / zoomLevel;
  cropData.top = newTop / zoomLevel;
  cropData.width = newWidth / zoomLevel;
  cropData.height = newHeight / zoomLevel;
  
  updateOverlayMask();
  updateCropInfo();
}

function stopResize() {
  isResizing = false;
  document.removeEventListener('mousemove', onResize);
  document.removeEventListener('mouseup', stopResize);
}

function updateCropInfo() {
  if (!canvasWrapper) return;
  const existingInfo = canvasWrapper.querySelector('.crop-info');
  if (existingInfo) existingInfo.remove();
  
  if (!cropArea || cropData.width < 10) return;
  
  const infoElement = document.createElement('div');
  infoElement.className = 'crop-info';
  infoElement.textContent = `裁剪区域: ${Math.round(cropData.width)} × ${Math.round(cropData.height)} px | 位置: (${Math.round(cropData.left)}, ${Math.round(cropData.top)})`;
  canvasWrapper.appendChild(infoElement);
}

function getCroppedImage() {
  if (!cropArea || cropData.width < 10) {
    return originalImage;
  }
  
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  
  const scaleRatio = originalImage.width / baseWidth;
  const left = cropData.left * scaleRatio;
  const top = cropData.top * scaleRatio;
  const width = cropData.width * scaleRatio;
  const height = cropData.height * scaleRatio;
  
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  ctx.drawImage(originalImage, left, top, width, height, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function confirmCrop() {
  if (!cropArea || cropData.width < 10) return;
  
  const result = getCroppedImage();
  if (result instanceof HTMLCanvasElement) {
    const croppedImg = new Image();
    croppedImg.onload = () => {
      originalImage = croppedImg;
      // 清除选区
      if (cropArea) cropArea.remove();
      cropArea = null;
      cropData = { left: 0, top: 0, width: 0, height: 0 };
      cropOverlay.innerHTML = '';
      cropOverlay.classList.add('hidden');
      hideConfirmButton();
      exitSelectionMode();
      
      // 重新设置画布
      canvasWrapper.remove();
      setupCanvas();
      
      hintText.textContent = t('hintCropDone');
      hintText.style.display = 'block';
      setTimeout(() => hintText.style.display = 'none', 3000);
    };
    croppedImg.src = result.toDataURL('image/png');
  }
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(url); }, 100);
}

// 选区裁剪按钮
selectAreaBtn.addEventListener('click', () => {
  if (selectionMode) {
    exitSelectionMode();
    if (cropArea) cropArea.remove();
    cropArea = null;
    cropData = { left: 0, top: 0, width: 0, height: 0 };
    cropOverlay.innerHTML = '';
    cropOverlay.classList.add('hidden');
    hideConfirmButton();
  } else {
    enterSelectionMode();
  }
});

// 确定裁剪按钮
confirmCropBtn.addEventListener('click', confirmCrop);

// 回车键确定裁剪
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && cropArea && cropData.width >= 10) {
    confirmCrop();
  }
});

// 加减缩放按钮
zoomInBtn.addEventListener('click', () => {
  zoomLevel = Math.min(20, zoomLevel + 0.1); // 最大缩放2000%（20倍）
  applyZoom();
});

zoomOutBtn.addEventListener('click', () => {
  zoomLevel = Math.max(0.1, zoomLevel - 0.1);
  applyZoom();
});

// 重置缩放
resetZoomBtn.addEventListener('click', () => {
  zoomLevel = initialZoomLevel; // 关键修复：恢复到初始适应比例，而不是100%
  applyZoom();
});

// Ctrl + 滚轮缩放，普通滚轮滚动查看
editorContainer.addEventListener('wheel', (e) => {
  if (e.ctrlKey) {
    e.preventDefault();
    const delta = e.deltaY > 0 ? -0.1 : 0.1;
    zoomLevel = Math.max(0.1, Math.min(20, zoomLevel + delta)); // 最大缩放2000%（20倍）
    applyZoom();
  }
  // 普通滚轮不阻止默认行为，允许滚动
});

// 复制图片到剪贴板
async function copyImageToClipboard() {
  if (!originalImage) return;
  try {
    const result = getCroppedImage();
    let blob;
    
    if (result instanceof HTMLImageElement) {
      const canvas = document.createElement('canvas');
      canvas.width = originalImage.width;
      canvas.height = originalImage.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(originalImage, 0, 0);
      blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    } else {
      blob = await new Promise(resolve => result.toBlob(resolve, 'image/png'));
    }
    
    if (!blob) {
      alert('生成图片失败');
      return;
    }
    
    // 复制到剪贴板
    await navigator.clipboard.write([
      new ClipboardItem({ 'image/png': blob })
    ]);
    
    // 显示复制成功提示
    hintText.textContent = t('hintCopied');
    hintText.style.display = 'block';
    setTimeout(() => hintText.style.display = 'none', 2000);
  } catch (error) {
    alert('复制失败: ' + error.message);
  }
}

// 复制按钮点击
copyImageBtn.addEventListener('click', copyImageToClipboard);

// Ctrl+C 快捷键复制
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'c' && originalImage) {
    if (!window.getSelection().toString()) {
      e.preventDefault();
      copyImageToClipboard();
    }
  }
});

// 导出PNG
exportPngBtn.addEventListener('click', () => {
  if (!originalImage) return;
  try {
    const result = getCroppedImage();
    if (result instanceof HTMLImageElement) {
      const canvas = document.createElement('canvas');
      canvas.width = originalImage.width;
      canvas.height = originalImage.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(originalImage, 0, 0);
      canvas.toBlob((blob) => {
        if (blob) downloadBlob(blob, `截图_${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.png`);
      }, 'image/png');
    } else {
      result.toBlob((blob) => {
        if (blob) downloadBlob(blob, `截图_${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.png`);
      }, 'image/png');
    }
  } catch (error) { alert('导出失败: ' + error.message); }
});

// 导出PDF
exportPdfBtn.addEventListener('click', async () => {
  if (!originalImage) return;
  try {
    // 先加载 jsPDF 库
    hintText.textContent = t('hintPdfLoading');
    hintText.style.display = 'block';
    await loadJsPdf();
    hintText.style.display = 'none';
    
    const result = getCroppedImage();
    let imgData, width, height;
    
    // result 可能是 HTMLImageElement 或 HTMLCanvasElement
    if (result instanceof HTMLCanvasElement) {
      imgData = result.toDataURL('image/png');
      width = result.width;
      height = result.height;
    } else {
      // HTMLImageElement - 需要先绘制到 canvas
      const canvas = document.createElement('canvas');
      canvas.width = originalImage.width;
      canvas.height = originalImage.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(originalImage, 0, 0);
      imgData = canvas.toDataURL('image/png');
      width = canvas.width;
      height = canvas.height;
    }
    
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({
      orientation: width > height ? 'landscape' : 'portrait',
      unit: 'px',
      format: [width, height]
    });
    
    pdf.addImage(imgData, 'PNG', 0, 0, width, height);
    pdf.save(`截图_${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.pdf`);
    
    hintText.textContent = t('hintPdfExported');
    hintText.style.display = 'block';
    setTimeout(() => hintText.style.display = 'none', 2000);
  } catch (error) { 
    hintText.style.display = 'none';
    alert('导出PDF失败: ' + error.message); 
  }
});

closeBtn.addEventListener('click', () => { window.close(); });

document.addEventListener('DOMContentLoaded', () => { initEditor(); });