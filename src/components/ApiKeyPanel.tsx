import { useEffect, useState } from 'react'
import { loadApiKeys, saveApiKeys, clearApiKeys } from '../lib/api-keys'

export default function ApiKeyPanel() {
  const [geminiKey, setGeminiKey] = useState('')
  const [gptKey, setGptKey] = useState('')
  const [qwenKey, setQwenKey] = useState('')
  const [status, setStatus] = useState('')

  useEffect(() => {
    const keys = loadApiKeys()
    setGeminiKey(keys.gemini)
    setGptKey(keys.gpt)
    setQwenKey(keys.qwen)
  }, [])

  const handleSave = () => {
    saveApiKeys({ gemini: geminiKey, gpt: gptKey, qwen: qwenKey })
    setStatus('已保存')
    setTimeout(() => setStatus(''), 2000)
  }

  const handleClear = () => {
    clearApiKeys()
    setGeminiKey('')
    setGptKey('')
    setQwenKey('')
    setStatus('已清除')
    setTimeout(() => setStatus(''), 2000)
  }

  const fillFromFile = async () => {
    const k = await window.electronAPI?.getApiKey?.()
    if (k) setGeminiKey(k)
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-slate-900 text-slate-200 text-sm">
      <div className="p-4">
        <div className="text-slate-400 text-xs mb-2 font-semibold">API Key 保管（前端本地）</div>
        <div className="rounded border border-slate-600 bg-slate-800 p-3 text-xs space-y-3 max-w-2xl">
          <div>
            <label className="text-slate-400 text-xs block mb-0.5">Gemini API Key</label>
            <input
              type="password"
              value={geminiKey}
              onChange={(e) => setGeminiKey(e.target.value)}
              placeholder="可在此保存，优先使用"
              className="w-full rounded bg-slate-900 border border-slate-600 px-2 py-1 text-slate-200 placeholder-slate-500 focus:ring-1 focus:ring-cyan-500 text-xs"
            />
            <div className="flex items-center gap-2 mt-2">
              <button
                type="button"
                onClick={fillFromFile}
                className="px-3 py-1 rounded bg-slate-700 hover:bg-slate-600 text-white transition text-xs"
              >
                从 APIKEYS.txt 读取
              </button>
            </div>
          </div>
          <div>
            <label className="text-slate-400 text-xs block mb-0.5">GPT API Key</label>
            <input
              type="password"
              value={gptKey}
              onChange={(e) => setGptKey(e.target.value)}
              placeholder="预留（目前未使用）"
              className="w-full rounded bg-slate-900 border border-slate-600 px-2 py-1 text-slate-200 placeholder-slate-500 focus:ring-1 focus:ring-cyan-500 text-xs"
            />
          </div>
          <div>
            <label className="text-slate-400 text-xs block mb-0.5">Qwen API Key</label>
            <input
              type="password"
              value={qwenKey}
              onChange={(e) => setQwenKey(e.target.value)}
              placeholder="预留（目前未使用）"
              className="w-full rounded bg-slate-900 border border-slate-600 px-2 py-1 text-slate-200 placeholder-slate-500 focus:ring-1 focus:ring-cyan-500 text-xs"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSave}
              className="px-3 py-1 rounded bg-cyan-600 hover:bg-cyan-500 text-white transition text-xs"
            >
              保存
            </button>
            <button
              type="button"
              onClick={handleClear}
              className="px-3 py-1 rounded bg-slate-700 hover:bg-slate-600 text-white transition text-xs"
            >
              清除
            </button>
            {status && <span className="text-slate-400 text-xs">{status}</span>}
          </div>
          <div className="text-slate-500 text-[11px]">提示：保存在本机浏览器存储中，仅当前设备可用。</div>
        </div>
      </div>
    </div>
  )
}
