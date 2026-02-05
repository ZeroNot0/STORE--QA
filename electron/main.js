const { app, BrowserWindow, globalShortcut, ipcMain, dialog, screen, clipboard } = require('electron')
const path = require('path')
const fs = require('fs')
const os = require('os')
const { spawnSync } = require('child_process')
const MonitorManager = require('./monitor')

const isDev = process.env.NODE_ENV === 'development' || process.env.APP_DEV === '1'
const isMac = process.platform === 'darwin'

let mainWindow = null
let cropWindow = null
let monitorManager = null

const getApiKeyPath = () => {
  const base = app.isPackaged ? process.resourcesPath : process.cwd()
  return path.join(base, 'APIKEYS', 'APIKEYS.txt')
}

const readApiKey = () => {
  try {
    const p = getApiKeyPath()
    if (!fs.existsSync(p)) return null
    const content = fs.readFileSync(p, 'utf8').trim()
    const line = content.split('\n')[0].trim()
    if (line.startsWith('GEMINI') && line.includes('=')) return line.split('=')[1].trim()
    return line
  } catch {
    return null
  }
}

const createMainWindow = () => {
  const win = new BrowserWindow({
    width: 420,
    height: 720,
    minWidth: 380,
    minHeight: 400,
    alwaysOnTop: true,
    frame: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  if (isDev) {
    const port = process.env.VITE_PORT || '5173'
    win.loadURL(`http://localhost:${port}`)
    win.webContents.openDevTools({ mode: 'detach' })
  } else {
    win.loadFile(path.join(app.getAppPath(), 'dist', 'index.html'))
  }
  mainWindow = win
}

/** 全屏截图用于 crop 窗口（与 OCR 框选同一套流程）：截屏时隐藏主窗口，crop 关闭后由 on('closed') 恢复 */
async function captureFullScreenForCrop () {
  if (isMac) {
    const tmpPath = path.join(os.tmpdir(), `jplinker_crop_${Date.now()}.png`)
    if (mainWindow) mainWindow.hide()
    const result = spawnSync('screencapture', ['-x', tmpPath], { stdio: 'inherit', shell: false })
    if (result.status !== 0 || !fs.existsSync(tmpPath)) {
      if (mainWindow) mainWindow.show()
      try { fs.unlinkSync(tmpPath) } catch {}
      return null
    }
    try {
      const base64 = fs.readFileSync(tmpPath).toString('base64')
      return base64
    } finally {
      try { fs.unlinkSync(tmpPath) } catch {}
    }
  }
  if (mainWindow) mainWindow.hide()
  try {
    const screenshot = require('screenshot-desktop')
    const img = await screenshot({ format: 'png' })
    return img.toString('base64')
  } catch (e) {
    console.error('captureFullScreenForCrop error:', e)
    if (mainWindow) mainWindow.show()
    return null
  }
}

const createCropWindow = (imageBase64, mode = 'ocr') => {
  if (cropWindow) {
    cropWindow.close()
    cropWindow = null
  }
  const { width, height } = screen.getPrimaryDisplay().workAreaSize
  cropWindow = new BrowserWindow({
    width,
    height,
    fullscreen: true,
    frame: false,
    transparent: false,
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload-crop.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  cropWindow.loadFile(path.join(__dirname, 'crop.html'))
  cropWindow.webContents.on('did-finish-load', () => {
    if (mode === 'monitor') cropWindow.webContents.send('set-mode', 'monitor')
    cropWindow.webContents.send('screenshot-data', imageBase64)
  })
  cropWindow.on('closed', () => {
    cropWindow = null
    if (mainWindow) mainWindow.show()
  })
}

function captureMac () {
  const tmpPath = path.join(os.tmpdir(), `jplinker_${Date.now()}.png`)
  if (mainWindow) mainWindow.hide()
  const result = spawnSync('screencapture', ['-i', '-s', tmpPath], {
    stdio: 'inherit',
    shell: false
  })
  if (mainWindow) mainWindow.show()
  if (result.status !== 0) {
    if (mainWindow) mainWindow.webContents.send('screenshot-error', '已取消截屏')
    try { fs.unlinkSync(tmpPath) } catch {}
    return
  }
  if (!fs.existsSync(tmpPath)) {
    if (mainWindow) mainWindow.webContents.send('screenshot-error', '截屏未生成')
    return
  }
  try {
    const base64 = fs.readFileSync(tmpPath).toString('base64')
    if (mainWindow) mainWindow.webContents.send('screenshot-result', base64)
  } catch (e) {
    if (mainWindow) mainWindow.webContents.send('screenshot-error', e.message)
  }
  try { fs.unlinkSync(tmpPath) } catch {}
}

function pasteClipboardImage () {
  const img = clipboard.readImage()
  if (!img || img.isEmpty()) {
    if (mainWindow) mainWindow.webContents.send('screenshot-error', '剪贴板无图片')
    return false
  }
  try {
    const base64 = img.toPNG().toString('base64')
    if (mainWindow) mainWindow.webContents.send('screenshot-result', base64)
    return true
  } catch (e) {
    if (mainWindow) mainWindow.webContents.send('screenshot-error', '剪贴板图片读取失败: ' + (e && e.message))
    return false
  }
}

app.whenReady().then(() => {
  createMainWindow()

  // 框选区域：与 OCR 同一套 crop 窗口，必须在 app ready 后注册
  ipcMain.handle('start-monitor-area-selection', async () => {
    const base64 = await captureFullScreenForCrop()
    if (!base64) return null
    createCropWindow(base64, 'monitor')
    return {}
  })

  globalShortcut.register('Alt+Q', () => {
    if (isMac) {
      captureMac()
    } else {
      if (mainWindow) mainWindow.hide()
      try {
        const screenshot = require('screenshot-desktop')
        screenshot({ format: 'png' }).then(img => {
          const base64 = img.toString('base64')
          createCropWindow(base64, 'ocr')
        }).catch(e => {
          if (mainWindow) {
            mainWindow.show()
            mainWindow.webContents.send('screenshot-error', e.message)
          }
        })
      } catch (e) {
        if (mainWindow) {
          mainWindow.show()
          mainWindow.webContents.send('screenshot-error', e.message)
        }
      }
    }
  })
  globalShortcut.register(isMac ? 'Cmd+Shift+V' : 'Control+Shift+V', () => {
    pasteClipboardImage()
  })

  // 用户运营助手：导出发言表为 xlsx（在 app ready 后注册，确保 renderer 可调用）
  ipcMain.handle('export-assistant-xlsx', async (event, payload) => {
    const ExcelJS = require('exceljs')
    const { tableName, rows, firstPostDate, discussionSummary = '' } = payload || {}
    if (!Array.isArray(rows) || rows.length === 0) {
      return { ok: false, error: '没有可导出的数据' }
    }
    const datePart = (firstPostDate && /^\d{4}-\d{2}-\d{2}$/.test(firstPostDate)) ? firstPostDate : ''
    const safeName = (tableName || '发言表').replace(/[/\\*?:[\]]/g, '_').slice(0, 50)
    const defaultName = (datePart ? `【${datePart}】` : '') + safeName + '.xlsx'
    const result = await dialog.showSaveDialog(mainWindow, {
      defaultPath: defaultName,
      filters: [{ name: 'Excel', extensions: ['xlsx'] }]
    })
    if (result.canceled || !result.filePath) return { ok: false, canceled: true }
    try {
      const workbook = new ExcelJS.Workbook()
      const sheetName = (tableName || '发言表').replace(/[/\\*?:[\]]/g, '_').slice(0, 31)
      const sheet = workbook.addWorksheet(sheetName, { views: [{ state: 'frozen', ySplit: 1 }] })
      sheet.columns = [
        { header: '发帖序号', key: 'order', width: 10 },
        { header: '发帖角色', key: 'roleLabel', width: 12 },
        { header: '发言用户', key: 'nickname', width: 18 },
        { header: '发言时间', key: 'realMessageTime', width: 18 },
        { header: '发言内容', key: 'content', width: 50 },
        { header: '是否回复他人', key: 'replyLabel', width: 16 },
        { header: '日语直译', key: 'literalTranslation', width: 40 },
        { header: '讨论总结', key: 'discussionSummary', width: 50 }
      ]
      sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }
      sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4472C4' } }
      rows.forEach((r, idx) => {
        const roleLabel = r.role === '贴主' ? 'LZ' : '跟帖'
        const replyLabel = r.isReply ? (r.replyTo ? `是 @${r.replyTo}` : '是') : '否'
        sheet.addRow({
          order: r.order,
          roleLabel,
          nickname: r.nickname,
          realMessageTime: r.realMessageTime || r.messageTime,
          content: r.content,
          replyLabel,
          literalTranslation: r.literalTranslation || '',
          discussionSummary: idx === 0 ? (discussionSummary || '') : ''
        })
      })
      if (rows.length > 1 && discussionSummary) {
        sheet.mergeCells(2, 8, rows.length + 1, 8)
      }
      sheet.eachRow((row, rowNumber) => {
        if (rowNumber > 1) row.alignment = { wrapText: true, vertical: 'top' }
      })
      await workbook.xlsx.writeFile(result.filePath)
      return { ok: true, path: result.filePath }
    } catch (e) {
      return { ok: false, error: e.message }
    }
  })
})

ipcMain.handle('paste-clipboard-image', () => pasteClipboardImage())

app.on('window-all-closed', () => {
  globalShortcut.unregisterAll()
  app.quit()
})

ipcMain.handle('get-api-key', () => readApiKey())
ipcMain.handle('get-api-key-path', () => getApiKeyPath())

ipcMain.on('screenshot-selected', (event, data) => {
  if (typeof data === 'string') {
    if (cropWindow) { cropWindow.close(); cropWindow = null }
    if (mainWindow) mainWindow.webContents.send('screenshot-result', data)
    return
  }
  if (typeof data === 'object' && data != null && 'x' in data) {
    if (cropWindow) { cropWindow.close(); cropWindow = null }
    if (mainWindow) mainWindow.webContents.send('monitor-area-selected', data)
  }
})

ipcMain.on('screenshot-cancel', () => {
  if (cropWindow) cropWindow.close()
})

ipcMain.handle('select-folder', () => {
  if (!mainWindow) return null
  const r = dialog.showOpenDialogSync(mainWindow, { properties: ['openDirectory'] })
  return r && r[0] ? r[0] : null
})

ipcMain.handle('read-dir-files', (_, dirPath) => {
  try {
    const names = fs.readdirSync(dirPath)
    return names.filter(n => /\.(xlsx)$/i.test(n)).map(n => path.join(dirPath, n))
  } catch {
    return []
  }
})

ipcMain.handle('read-file-buffer', (_, filePath) => {
  try {
    const buf = fs.readFileSync(filePath)
    return buf.toString('base64')
  } catch {
    return null
  }
})

// LM Studio API proxy
ipcMain.handle('call-lmstudio', async (_, url, options) => {
  try {
    const fetch = require('node-fetch')
    
    const fetchOptions = {
      method: options.method || 'GET',
      headers: options.headers || {}
    }
    
    if (options.body) {
      fetchOptions.body = JSON.stringify(options.body)
    }
    
    console.log('Calling LM Studio:', url, fetchOptions)
    
    const response = await fetch(url, fetchOptions)
    const data = await response.json()
    
    console.log('LM Studio response:', { ok: response.ok, status: response.status, data })
    
    return {
      ok: response.ok,
      status: response.status,
      data: data
    }
  } catch (error) {
    console.error('LM Studio call error:', error)
    return {
      ok: false,
      status: 0,
      error: error.message
    }
  }
})

// 监控系统 IPC handlers
ipcMain.handle('start-monitor', async (event, config) => {
  if (!monitorManager) {
    monitorManager = new MonitorManager(mainWindow)
  }
  await monitorManager.startMonitor(config)
  return { success: true }
})

ipcMain.handle('stop-monitor', async () => {
  if (monitorManager) {
    monitorManager.stopMonitor()
  }
  return { success: true }
})

