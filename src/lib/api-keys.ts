export type ApiKeys = {
  gemini: string
  gpt: string
  qwen: string
}

export const API_KEY_STORAGE = {
  gemini: 'apiKey.gemini',
  gpt: 'apiKey.gpt',
  qwen: 'apiKey.qwen'
}

export function loadApiKeys(): ApiKeys {
  if (typeof window === 'undefined') return { gemini: '', gpt: '', qwen: '' }
  try {
    return {
      gemini: localStorage.getItem(API_KEY_STORAGE.gemini) || '',
      gpt: localStorage.getItem(API_KEY_STORAGE.gpt) || '',
      qwen: localStorage.getItem(API_KEY_STORAGE.qwen) || ''
    }
  } catch {
    return { gemini: '', gpt: '', qwen: '' }
  }
}

export function saveApiKeys(keys: ApiKeys) {
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(API_KEY_STORAGE.gemini, (keys.gemini || '').trim())
    localStorage.setItem(API_KEY_STORAGE.gpt, (keys.gpt || '').trim())
    localStorage.setItem(API_KEY_STORAGE.qwen, (keys.qwen || '').trim())
  } catch {
    // ignore
  }
}

export function clearApiKeys() {
  if (typeof window === 'undefined') return
  try {
    localStorage.removeItem(API_KEY_STORAGE.gemini)
    localStorage.removeItem(API_KEY_STORAGE.gpt)
    localStorage.removeItem(API_KEY_STORAGE.qwen)
  } catch {
    // ignore
  }
}

export async function resolveGeminiKey(): Promise<string> {
  const stored = loadApiKeys().gemini.trim()
  if (stored) return stored
  try {
    const fallback = await window.electronAPI?.getApiKey?.()
    return fallback || ''
  } catch {
    return ''
  }
}
