// 多语言配置
const locales = {
  // 中文
  zh: {
    // 扩展名称
    extName: '网页截图工具',
    extDesc: '全屏截取当前网页，支持裁剪和导出PNG/PDF格式',
    
    // Popup 界面
    title: '网页截图工具',
    captureFull: '截取全屏',
    captureSelection: '区域截图',
    captureVisible: '截取可见区域',
    viewLogs: '查看日志',
    clearLogs: '清空日志',
    close: '关闭',
    loading: '正在截图...',
    restrictedPage: '无法截取浏览器内部页面，请访问普通网页后重试',
    noLogs: '暂无日志记录',
    
    // Editor 界面
    editorTitle: '图片裁剪编辑器',
    selectCrop: '选区裁剪',
    cancelSelect: '取消选区',
    confirmCrop: '确定裁剪',
    resetZoom: '重置缩放',
    copyImage: '复制图片',
    exportPng: '导出 PNG',
    exportPdf: '导出 PDF',
    cropArea: '裁剪区域',
    position: '位置',
    
    // 提示信息
    hintSelect: '拖拽鼠标选择裁剪区域，按 Enter 确定',
    hintConfirm: '拖拽选区调整位置，按 Enter 或点击"确定裁剪"确认',
    hintCopied: '图片已复制！',
    hintPdfLoading: '正在加载 PDF 库...',
    hintPdfExported: 'PDF 已导出！',
    hintCropDone: '裁剪完成！点击"选区裁剪"继续裁剪，或导出图片',
    
    // 区域截图
    selectionHint: '拖拽鼠标选择截图区域',
    selectionRelease: '松开鼠标完成选择',
    selectionSize: '选区',
    
    // 错误信息
    errorNoImage: '未找到图片',
    errorLoadFailed: '加载截图失败',
    errorExportFailed: '导出失败',
    errorPdfFailed: '导出PDF失败',
    errorCopyFailed: '复制失败',
    errorPdfLibFailed: 'jsPDF 库加载失败',
    errorTimeout: '截图超时，请重试',
    errorApiLimit: '截图频率超限，正在重试...',
    
    // 日志
    logTitle: '错误日志',
    logTime: '时间',
    logError: '错误',
    logContext: '上下文',
    logUrl: 'URL'
  },
  
  // 英文
  en: {
    // Extension
    extName: 'Web Screenshot Tool',
    extDesc: 'Capture full webpage, support cropping and export to PNG/PDF',
    
    // Popup UI
    title: 'Web Screenshot Tool',
    captureFull: 'Capture Full Page',
    captureSelection: 'Area Selection',
    captureVisible: 'Capture Visible',
    viewLogs: 'View Logs',
    clearLogs: 'Clear Logs',
    close: 'Close',
    loading: 'Capturing...',
    restrictedPage: 'Cannot capture browser internal pages, please visit a normal webpage',
    noLogs: 'No logs',
    
    // Editor UI
    editorTitle: 'Image Crop Editor',
    selectCrop: 'Select Crop',
    cancelSelect: 'Cancel',
    confirmCrop: 'Confirm Crop',
    resetZoom: 'Reset Zoom',
    copyImage: 'Copy Image',
    exportPng: 'Export PNG',
    exportPdf: 'Export PDF',
    cropArea: 'Crop Area',
    position: 'Position',
    
    // Hints
    hintSelect: 'Drag to select crop area, press Enter to confirm',
    hintConfirm: 'Drag to adjust position, press Enter or click "Confirm Crop"',
    hintCopied: 'Image copied!',
    hintPdfLoading: 'Loading PDF library...',
    hintPdfExported: 'PDF exported!',
    hintCropDone: 'Crop done! Click "Select Crop" to continue, or export image',
    
    // Selection
    selectionHint: 'Drag to select screenshot area',
    selectionRelease: 'Release to complete selection',
    selectionSize: 'Selection',
    
    // Errors
    errorNoImage: 'No image found',
    errorLoadFailed: 'Failed to load screenshot',
    errorExportFailed: 'Export failed',
    errorPdfFailed: 'PDF export failed',
    errorCopyFailed: 'Copy failed',
    errorPdfLibFailed: 'jsPDF library load failed',
    errorTimeout: 'Screenshot timeout, please retry',
    errorApiLimit: 'API rate limit exceeded, retrying...',
    
    // Logs
    logTitle: 'Error Logs',
    logTime: 'Time',
    logError: 'Error',
    logContext: 'Context',
    logUrl: 'URL'
  }
};

// 获取浏览器语言
function getBrowserLanguage() {
  const lang = navigator.language || navigator.userLanguage || 'en';
  // zh-CN, zh-TW, zh-HK 等都映射到 zh
  if (lang.startsWith('zh')) {
    return 'zh';
  }
  return 'en';
}

// 获取当前语言的文本
function t(key) {
  const lang = getBrowserLanguage();
  const texts = locales[lang] || locales.en;
  return texts[key] || locales.en[key] || key;
}

// 导出供其他文件使用
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { locales, getBrowserLanguage, t };
}