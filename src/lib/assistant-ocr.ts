/**
 * 用户运营助手：使用本地 LM Studio 视觉模型对截图做 OCR
 */

const LM_STUDIO_URL = 'http://127.0.0.1:1234'
const OCR_MODEL = 'allenai/olmocr-2-7b'
/** 最长边不超过此值，避免 LM Studio 报 "failed to process image" */
const OCR_MAX_DIMENSION = 1024
const OCR_JPEG_QUALITY = 0.72
const VLM_OCR_PROMPT = `请从这张图片中按阅读顺序提取全部文字，保持合理的换行与段落结构。
要求：
1. 若图中有发言者昵称（含 LZ、楼主 等标识）、发帖/发言时间（如 2026/1/31 10:11），必须一并按出现顺序提取，不要省略。
2. 每条发言建议按「昵称 时间」再换行接「发言内容」的形式输出，便于后续解析。
3. 若为日文请原样输出日文。
只输出提取出的文本内容，不要解释、不要加标题。`

function compressImageForOCR(base64Image: string, mime: 'image/png' | 'image/jpeg' = 'image/png'): Promise<{ base64: string; mime: string }> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      const w = img.naturalWidth
      const h = img.naturalHeight
      const maxDim = Math.max(w, h)
      const scale = maxDim > OCR_MAX_DIMENSION ? OCR_MAX_DIMENSION / maxDim : 1
      const cw = Math.round(w * scale)
      const ch = Math.round(h * scale)
      const canvas = document.createElement('canvas')
      canvas.width = cw
      canvas.height = ch
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        resolve({ base64: base64Image, mime: mime })
        return
      }
      ctx.drawImage(img, 0, 0, cw, ch)
      const outMime = 'image/jpeg'
      const dataUrl = canvas.toDataURL(outMime, OCR_JPEG_QUALITY)
      const outBase64 = dataUrl.split(',')[1]
      if (!outBase64) {
        resolve({ base64: base64Image, mime: mime })
        return
      }
      resolve({ base64: outBase64, mime: outMime })
    }
    img.onerror = () => reject(new Error('Failed to load image for compression'))
    img.src = `data:${mime};base64,${base64Image}`
  })
}

/** 使用 LM Studio 视觉模型识别图片中的文字（需在 Electron 中通过 callLMStudio） */
export async function recognizeWithLMStudio(base64Image: string): Promise<string> {
  const api = (window as any).electronAPI
  if (!api?.callLMStudio) {
    throw new Error('请在 Electron 应用中运行，并确保 LM Studio 已启动')
  }
  const { base64: compressed, mime } = await compressImageForOCR(base64Image)
  const dataUrl = `data:${mime};base64,${compressed}`
  const result = await api.callLMStudio(`${LM_STUDIO_URL}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: {
      model: OCR_MODEL,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: VLM_OCR_PROMPT },
            { type: 'image_url', image_url: { url: dataUrl } }
          ]
        }
      ],
      temperature: 0.1,
      max_tokens: 2000
    }
  })
  if (!result.ok) {
    const errorText = result.error || result.data?.error?.message || String(result.data?.error || '')
    throw new Error(errorText.trim() || `OCR 请求失败 (${result.status})`)
  }
  const text = result.data?.choices?.[0]?.message?.content
  if (text === undefined || text === null) {
    throw new Error('模型未返回文字，请确认已加载视觉模型（如 ' + OCR_MODEL + '）')
  }
  return String(text).trim()
}
