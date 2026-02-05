import { useState, useEffect } from 'react'
import AssistantPanel from './components/AssistantPanel'

const LM_STUDIO_URL = 'http://127.0.0.1:1234'

async function testConnection(): Promise<{ ok: boolean; error?: string }> {
  try {
    if (!window.electronAPI?.callLMStudio) {
      return { ok: false, error: 'electronAPI not available' }
    }
    const result = await window.electronAPI.callLMStudio(`${LM_STUDIO_URL}/v1/models`, { method: 'GET' })
    if (!result.ok) return { ok: false, error: result.error || `Server error ${result.status}` }
    return { ok: true }
  } catch (err: any) {
    return { ok: false, error: String(err?.message || err) }
  }
}

export default function App() {
  const [connectionStatus, setConnectionStatus] = useState<'checking' | 'ok' | 'error'>('checking')
  const [connectionError, setConnectionError] = useState('')

  useEffect(() => {
    testConnection().then((result) => {
      if (result.ok) setConnectionStatus('ok')
      else {
        setConnectionStatus('error')
        setConnectionError(result.error || 'Connection failed')
      }
    })
  }, [])

  return (
    <div className="h-screen flex flex-col bg-slate-900 text-slate-200 text-sm">
      <header className="flex items-center justify-between border-b border-slate-700 bg-slate-800 px-4 py-2 shrink-0">
        <h1 className="font-semibold text-slate-100">Jp-Linker 用户运营助手</h1>
        {connectionStatus === 'checking' && (
          <span className="text-xs text-yellow-400">检测中…</span>
        )}
        {connectionStatus === 'error' && (
          <span className="text-xs text-red-400" title={connectionError}>⚠️ 本地模型未连接</span>
        )}
        {connectionStatus === 'ok' && (
          <span className="text-xs text-green-400">● 已连接</span>
        )}
      </header>
      <AssistantPanel />
    </div>
  )
}
