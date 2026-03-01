/// <reference types="vite/client" />

interface Window {
  electronAPI?: {
    getApiKey: () => Promise<string | null>
    getApiKeyPath: () => Promise<string>
    onScreenshotResult: (cb: (base64: string) => void) => (() => void)
    onScreenshotError: (cb: (msg: string) => void) => (() => void)
    pasteClipboardImage: () => Promise<void>
    selectFolder: () => Promise<string | null>
    readDirFiles: (dirPath: string) => Promise<string[]>
    listSubfolders: (dirPath: string) => Promise<string[]>
    readFileBuffer: (filePath: string) => Promise<ArrayBuffer | null>
    exportAnalysisTables: (payload: { outputDir: string; postTable: any[]; tagTable: any[]; userTable: any[] }) => Promise<{ ok: boolean; paths?: string[]; error?: string }>
    exportMergedTable: (payload: { outputDir: string; rows: any[] }) => Promise<{ ok: boolean; path?: string; error?: string }>
    exportMultiweekZip: (payload: { outputDir: string; boardName: string; weeks: Array<{ weekName: string; postTable: any[]; tagTable: any[]; userTable: any[]; mergedTable: any[] }> }) => Promise<{ ok: boolean; path?: string; error?: string }>
    callLMStudio: (url: string, options: { method?: string; headers?: any; body?: any }) => Promise<{
      ok: boolean
      status: number
      data?: any
      error?: string
    }>
    // Monitor API
    startMonitorAreaSelection: () => Promise<unknown>
    onMonitorAreaSelected: (callback: (area: { x: number; y: number; width: number; height: number }) => void) => (() => void) | undefined
    startMonitor: (config: any) => Promise<{ success: boolean }>
    stopMonitor: () => Promise<{ success: boolean }>
    onMonitorMessage?: (callback: (message: any) => void) => (() => void) | undefined
    onMonitorStats?: (callback: (stats: any) => void) => (() => void) | undefined
    onMonitorScreenshot?: (callback: (data: { thumbnailBase64: string; time: string }) => void) => (() => void) | undefined
    onMonitorExcelReady?: (callback: (data: { path: string }) => void) => (() => void) | undefined
    onMonitorStopped?: (callback: (data: { excelPath: string }) => void) => (() => void) | undefined
    exportAssistantXlsx: (payload: { tableName: string; firstPostDate?: string; discussionSummary?: string; contentTags?: string[]; rows: any[] }) => Promise<{ ok: boolean; canceled?: boolean; error?: string; path?: string }>
  }
}
