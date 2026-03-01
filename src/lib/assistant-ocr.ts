/**
 * 用户运营助手：使用本地 LM Studio 视觉模型对截图做 OCR
 */

const LM_STUDIO_URL = 'http://127.0.0.1:1234'
const OCR_MODEL = 'allenai/olmocr-2-7b'
/** 最长边不超过此值，避免 LM Studio/olmocr 报 "failed to process image" */
const OCR_MAX_DIMENSION = 512
const OCR_FALLBACK_DIMENSION = 384
const OCR_MIN_DIMENSION = 256
const OCR_JPEG_QUALITY = 0.65
const OCR_FALLBACK_QUALITY = 0.5
const VLM_OCR_PROMPT = `这是一张 DC/论坛帖子的截图。DC 帖子由两大部分构成，请识别出每条发帖的完整内容：

【第一部分：贴头 + 首帖】
- 帖名：整帖最上方的**帖子/话题标题**（通常字号较大、单独一行），不是某条回复里的引用文。若某行是「@某人 + 一段引用文字」，那是回复的引用块，不要把它当帖名。
- 发帖日期：如 2026年2月5日 或 2026-02-05，可能在标题下方或右侧。
- 贴主首条：发言用户 + LZ/楼主 标签 + 发言时间 + 发言内容。**只要发言用户中含 LZ**（可为「名字LZ」或「名字 LZ」，有无空格均可），即视为贴主。必须完整保留昵称、LZ、时间、内容。

【第二部分：跟帖（可能有多条）】
每条跟帖包含：发言用户、发言时间、发言内容。跟帖者不是贴主，没有 LZ 标识。
- **发言用户**：指**本条发帖的撰写者**，即**主内容块**（大块、带时间戳的那块）旁的头像昵称，不是上方引用块里被 @ 的人。例如：若画面是「小引用块里有 @しい + 引用文」、下面**大块**是「会心の攻撃 2026/2/4 12:56 + 三条正文」，则发言用户填「会心の攻撃」，不是「しい」。
- **发言时间**：与**发言用户**同属主内容块，在用户名同一行或下方，如 2026/2/4 12:29、昨天18:07。
- **发言内容**：多行正文。**回复他人时**：DC 常在主内容块**上方**有一小块「@被回复者 + 引用原文」。要求：
  (1) **@ 符号必须输出**，不能漏掉。
  (2) 内容里**只写「@+被回复者用户名」**，不写引用原文（如不写「本国のパッチを...」等）。例如只输出「@しい」后换行，再接本条实际正文。实际回复正文从下一行开始。

【输出要求】
- 按顺序输出：先帖名与发帖日期，再贴主首条（用户 LZ 时间 + 换行 + 内容），再每条跟帖（用户 时间 + 换行 + 内容）；每条跟帖之间可用空行分隔。
- 发言内容若为回复他人：第一行仅「@被回复者的用户名」（如 @しい），不包含该行后面的引用原文；@ 必须识别。本条发言用户填**写这条回复的人**（主块旁的昵称），不是被 @ 的人。
- 其余内容中的日文、emoji、颜文字等原样保留。
- 只输出提取的文本，不要解释、不要加【帖名】等额外标记。

重要：你的回复里只能包含从图片中识别出的内容（帖名、发帖日期、各条发言的用户/时间/内容），严禁复制、重复或输出本提示中的任何规则、说明、小节标题（如【第一部分】、【第二部分】、【输出要求】）或示例条文（如「帖名：整帖最上方的...」「发帖日期：如...」等）。`

function compressImageForOCR(
  base64Image: string,
  mime: 'image/png' | 'image/jpeg' = 'image/png',
  maxDim: number = OCR_MAX_DIMENSION,
  quality: number = OCR_JPEG_QUALITY
): Promise<{ base64: string; mime: string }> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      const w = img.naturalWidth
      const h = img.naturalHeight
      const longest = Math.max(w, h)
      const scale = longest > maxDim ? maxDim / longest : 1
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
      const dataUrl = canvas.toDataURL(outMime, quality)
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
  const requestWithMaxDim = async (maxDim: number, quality: number) => {
    const { base64: compressed, mime } = await compressImageForOCR(base64Image, 'image/png', maxDim, quality)
    const dataUrl = `data:${mime};base64,${compressed}`
    return api.callLMStudio(`${LM_STUDIO_URL}/v1/chat/completions`, {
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
  }

  const attempts: Array<{ dim: number; quality: number }> = [
    { dim: OCR_MAX_DIMENSION, quality: OCR_JPEG_QUALITY },
    { dim: OCR_FALLBACK_DIMENSION, quality: OCR_FALLBACK_QUALITY },
    { dim: OCR_MIN_DIMENSION, quality: OCR_FALLBACK_QUALITY }
  ]

  let result: any = null
  let lastMsg = ''
  for (const attempt of attempts) {
    if (attempt.dim <= 0) continue
    result = await requestWithMaxDim(attempt.dim, attempt.quality)
    if (result.ok) break
    const errorText = result.error || result.data?.error?.message || String(result.data?.error || '')
    const msg = errorText.trim() || `OCR 请求失败 (${result.status})`
    lastMsg = msg
    if (!/failed to process image|Channel Error/i.test(msg)) {
      throw new Error(msg)
    }
  }

  if (!result || !result.ok) {
    const errorText = result.error || result.data?.error?.message || String(result.data?.error || '')
    const msg = errorText.trim() || lastMsg || `OCR 请求失败 (${result?.status ?? 'unknown'})`
    if (/failed to process image|Channel Error/i.test(msg)) {
      throw new Error('图片无法被模型处理（failed to process image）。已自动降尺寸/降质量重试仍失败，请尝试：1) 截取更小区域再识别；2) 继续降低 OCR_MAX_DIMENSION；3) 切换更轻量的视觉模型。')
    }
    throw new Error(msg)
  }
  const text = result.data?.choices?.[0]?.message?.content
  if (text === undefined || text === null) {
    throw new Error('模型未返回文字，请确认已加载视觉模型（如 ' + OCR_MODEL + '）')
  }
  return stripPromptEcho(String(text).trim())
}

/** 移除模型回显的 prompt 片段（规则说明、小节标题等），只保留识别结果 */
function stripPromptEcho(text: string): string {
  const promptSignatures = [
    '【第一部分：贴头',
    '【第二部分：跟帖',
    '【输出要求】',
    '整帖最上方的**帖子',
    '不是某条回复里的引用文',
    '发帖日期：如 2026年2月5日',
    '贴主首条：发言用户 + LZ',
    '每条跟帖包含：发言用户',
    '指**本条发帖的撰写者**',
    '主内容块**（大块、带时间戳',
    '不要输出、复制或重复',
    '（通常字号较大、单独一行）',
    '（如 昨天20:49、今天10:11',
    '与**发言用户**同属主内容块',
    '内容里**只写「@+被回复者',
    '本条发言用户填**写这条回复的人**',
    '不要输出、不要加【帖名】',
    '严禁复制、重复或输出本提示'
  ]
  const lines = text.split(/\r?\n/)
  const kept = lines.filter((line) => {
    const t = line.trim()
    if (!t) return true
    return !promptSignatures.some((sig) => t.includes(sig))
  })
  return kept.join('\n').trim()
}
