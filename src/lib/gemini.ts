const BASE = 'https://generativelanguage.googleapis.com/v1beta/models'
/** 日语老师等使用的模型。Gemini 3 Flash 见 https://ai.google.dev/gemini-api/docs/gemini-3#gemini-3-flash */
export const GEMINI_MODEL = 'gemini-3-flash-preview'

function getModel() {
  return GEMINI_MODEL
}

export type Tone = '丁寧' | '謙譲' | '親密'

export type AnalyzeResult = {
  ocrText: string
  chineseSummary: string
  intent?: string
  replySuggestion?: string
}

function parseAnalyzeResponse(text: string): AnalyzeResult {
  const out: AnalyzeResult = { ocrText: '', chineseSummary: '' }
  const strip = text.replace(/```json?\s*/gi, '').replace(/```\s*/g, '').trim()
  const jsonMatch = strip.match(/\{[\s\S]*\}/)
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>
      out.ocrText = String(parsed.ocr_text ?? parsed.ocrText ?? '')
      out.chineseSummary = String(parsed.chinese_summary ?? parsed.chineseSummary ?? '')
      out.intent = parsed.intent != null ? String(parsed.intent) : undefined
      out.replySuggestion = parsed.reply_suggestion != null ? String(parsed.reply_suggestion) : (parsed.replySuggestion != null ? String(parsed.replySuggestion) : undefined)
    } catch {
      out.chineseSummary = strip.slice(0, 800)
    }
  } else {
    out.chineseSummary = strip.slice(0, 800)
  }
  return out
}

export async function analyzeImage(apiKey: string, imageBase64: string): Promise<AnalyzeResult> {
  const res = await fetch(`${BASE}/${getModel()}:generateContent?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{
        role: 'user',
        parts: [
          { inline_data: { mime_type: 'image/png', data: imageBase64 } },
          { text: `你是一名日本游戏客服专家。请识别图片中的日语玩家提问，并严格按以下 JSON 格式回复，不要其他说明或 markdown 标记：
{
  "ocr_text": "图片中的日语原文（完整保留）",
  "chinese_summary": "日语翻译成中文的释义",
  "intent": "玩家意图分类，如：账号丢失/充值异常/游戏建议/其他",
  "reply_suggestion": "针对该问题的回复要点建议（中文，1～3 条）"
}

只输出一个 JSON 对象。` }
        ]
      }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 2048 }
    })
  })
  if (!res.ok) {
    const err = await res.text()
    throw new Error(err || `HTTP ${res.status}`)
  }
  const data = await res.json()
  const feedback = data?.promptFeedback
  if (feedback?.blockReason) throw new Error('内容被过滤: ' + (feedback.blockReason || ''))

  const cand = data?.candidates?.[0]
  if (!cand) throw new Error('无有效回复')
  const text = cand?.content?.parts?.[0]?.text
  if (!text || typeof text !== 'string') throw new Error('回复为空')

  return parseAnalyzeResponse(text)
}

export async function translateToJapanese(
  apiKey: string,
  userInput: string,
  ocrText: string,
  localKbText: string,
  tone: Tone
): Promise<string> {
  const system = `你是一名资深的日本游戏客服专家，精通中日互译。
Context:
1. 玩家问题截图内容：${ocrText || '（暂无）'}
2. 内部知识库参考：${localKbText || '（无）'}
Task: 请将客服输入的中文翻译为地道的日文。
Constraint: 必须使用${tone}语气，必须严格使用知识库中的名词术语，若知识库未提及则保持翻译的地道性。只输出日文译文，不要解释。`

  const res = await fetch(`${BASE}/${getModel()}:generateContent?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        { role: 'user', parts: [{ text: system + '\n\n客服输入的中文：\n' + userInput }] }
      ],
      generationConfig: { temperature: 0.3, maxOutputTokens: 1024 }
    })
  })
  if (!res.ok) {
    const err = await res.text()
    throw new Error(err || `HTTP ${res.status}`)
  }
  const data = await res.json()
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text
  return (text ?? '').trim()
}

/** 用户运营助手：将整段识别文字解析为【发言用户】【发言时间】【发言内容】列表 */
export type ParsedMessage = {
  nickname: string
  messageTime: string
  content: string
}

const PARSE_MESSAGES_PROMPT = `你是专业的聊天记录分析助手。用户会给出一段从截图 OCR 得到的文本，可能包含多人的发言（如 Discord/QQ 等），格式可能是「昵称 时间」后跟内容。

请严格按以下 JSON 格式输出，不要其他说明或 markdown 代码块：
{
  "messages": [
    {
      "nickname": "玩家昵称（保留原文，可含 emoji/英文/日文）",
      "messageTime": "HH:MM 格式，24 小时制",
      "content": "该条发言的完整内容，保留换行用 \\n"
    }
  ]
}

规则：
1. 准确识别每条发言的昵称、时间、内容；
2. 时间统一为 HH:MM（如 21:18、09:05）；
3. 若无法识别时间可留空字符串或根据上下文推断；
4. 只输出一个 JSON 对象，不要 \`\`\`json 等标记。`

export async function parseMessagesFromRawText(apiKey: string, rawText: string): Promise<ParsedMessage[]> {
  if (!rawText?.trim()) return []
  const res = await fetch(`${BASE}/${getModel()}:generateContent?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        { role: 'user', parts: [{ text: PARSE_MESSAGES_PROMPT + '\n\n【待解析的 OCR 原文】\n' + rawText }] }
      ],
      generationConfig: { temperature: 0.1, maxOutputTokens: 2048 }
    })
  })
  if (!res.ok) {
    const err = await res.text()
    throw new Error(err || `HTTP ${res.status}`)
  }
  const data = await res.json()
  const feedback = data?.promptFeedback
  if (feedback?.blockReason) throw new Error('内容被过滤: ' + (feedback.blockReason || ''))
  const cand = data?.candidates?.[0]
  if (!cand) throw new Error('无有效回复')
  const text = cand?.content?.parts?.[0]?.text
  if (!text || typeof text !== 'string') throw new Error('回复为空')
  const strip = text.replace(/```json?\s*/gi, '').replace(/```\s*/g, '').trim()
  const jsonMatch = strip.match(/\{[\s\S]*\}/)
  if (!jsonMatch) throw new Error('无法解析为 JSON')
  let parsed: { messages?: Array<{ nickname?: string; messageTime?: string; content?: string }> }
  try {
    parsed = JSON.parse(jsonMatch[0])
  } catch {
    throw new Error('JSON 解析失败')
  }
  const list = parsed?.messages
  if (!Array.isArray(list)) return []
  return list.map((m: any) => ({
    nickname: String(m?.nickname ?? '').trim(),
    messageTime: String(m?.messageTime ?? '').trim(),
    content: String(m?.content ?? '').trim().replace(/\\n/g, '\n')
  })).filter(m => m.nickname || m.content)
}

/** 日语老师：直译 + 语法点 + 汉字平假名注音（Gemini 仅用于此，不做解析） */
export type JapaneseTeacherResult = {
  literalTranslation: string
  grammarPoints: { name: string; explanation: string }[]
  readingAnnotation: string
}

const JAPANESE_TEACHER_PROMPT = `你是一位日语老师。对下面这段日文做三件事，并只输出一个 JSON 对象，不要任何其他文字、说明或 markdown：

1. literalTranslation：直译成中文（逐词对应、便于学习）。
2. grammarPoints：数组，列出句中语法点（如 〜ておく、敬语等），每项为 {"name":"语法名","explanation":"简要说明"}。
3. readingAnnotation：整句日文，汉字后加括号写平假名，如 日本語(にほんご)。

输出格式（只输出这一份 JSON，不要前后加任何内容）：
- 所有字符串值请勿换行，保持在一行内（可适当缩写以控制长度）。
- 若直译较长，用一句或几句短句即可，勿输出超长段落。

{"literalTranslation":"...","grammarPoints":[{"name":"...","explanation":"..."}],"readingAnnotation":"..."}

【日文原文】
`

export async function japaneseTeacher(apiKey: string, japaneseText: string): Promise<JapaneseTeacherResult> {
  if (!japaneseText?.trim()) {
    return { literalTranslation: '', grammarPoints: [], readingAnnotation: '' }
  }
  const res = await fetch(`${BASE}/${getModel()}:generateContent?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        { role: 'user', parts: [{ text: JAPANESE_TEACHER_PROMPT + '\n' + japaneseText }] }
      ],
      generationConfig: { temperature: 1.0, maxOutputTokens: 4096 }
    })
  })
  if (!res.ok) {
    const err = await res.text()
    throw new Error(err || `HTTP ${res.status}`)
  }
  const data = await res.json()
  const feedback = data?.promptFeedback
  if (feedback?.blockReason) throw new Error('内容被过滤: ' + (feedback.blockReason || ''))
  const cand = data?.candidates?.[0]
  if (!cand) throw new Error('无有效回复，请检查 API Key 与模型权限')
  // Gemini 3 可能返回多个 parts（如思考过程 + 正文），合并所有文本再提取 JSON
  const parts = cand?.content?.parts ?? []
  const text = parts
    .map((p: any) => (p?.text != null ? String(p.text) : ''))
    .filter(Boolean)
    .join('\n')
  if (!text.trim()) {
    const finishReason = (cand as any)?.finishReason || ''
    throw new Error('回复为空' + (finishReason ? ` (finishReason: ${finishReason})` : '') + '，可尝试更换模型或检查配额')
  }
  const strip = text.replace(/```json?\s*/gi, '').replace(/```\s*/g, '').trim()
  const braceStart = strip.indexOf('{')
  if (braceStart === -1) throw new Error('模型未返回 JSON 格式，返回内容: ' + text.slice(0, 300) + (text.length > 300 ? '…' : ''))
  // 从第一个 { 开始匹配成对括号，提取完整 JSON
  let depth = 0
  let end = -1
  for (let i = braceStart; i < strip.length; i++) {
    if (strip[i] === '{') depth++
    else if (strip[i] === '}') {
      depth--
      if (depth === 0) {
        end = i
        break
      }
    }
  }
  let jsonStr = end > braceStart ? strip.slice(braceStart, end + 1) : strip.slice(braceStart)
  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(jsonStr) as Record<string, unknown>
  } catch {
    // 模型常在字符串值内插入未转义换行，导致 JSON 无效；将换行替换为空格后再试
    const fixed = jsonStr.replace(/\r?\n/g, ' ')
    try {
      parsed = JSON.parse(fixed) as Record<string, unknown>
    } catch {
      throw new Error('JSON 解析失败（模型返回格式异常）。预览: ' + jsonStr.slice(0, 250) + '…')
    }
  }
  const literalTranslation = String(parsed?.literalTranslation ?? '').trim()
  const grammarPoints = Array.isArray(parsed?.grammarPoints)
    ? (parsed.grammarPoints as Array<{ name?: string; explanation?: string }>).map((g: any) => ({
        name: String(g?.name ?? '').trim(),
        explanation: String(g?.explanation ?? '').trim()
      })).filter(g => g.name || g.explanation)
    : []
  const readingAnnotation = String(parsed?.readingAnnotation ?? '').trim()
  return { literalTranslation, grammarPoints, readingAnnotation }
}

/** 对全部发言内容做概括性总结（中文），用于填入表格最后一列 */
export async function summarizeDiscussion(
  apiKey: string,
  posts: { nickname: string; content: string }[]
): Promise<string> {
  if (!posts.length) return ''
  const text = posts
    .map((p, i) => `[${i + 1}] ${p.nickname}：${p.content}`)
    .join('\n')
  const prompt = `你是一位客服总结助手。下面是一段论坛/帖子中的发言列表（可能含日语），请用中文写一段概括性总结（3～8 句话），涵盖：讨论主题、主要观点或诉求、关键结论或待解决问题。不要逐条复述，要提炼成连贯的总结。只输出总结正文，不要标题或多余说明。\n\n【发言列表】\n${text}`
  const res = await fetch(`${BASE}/${getModel()}:generateContent?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.5, maxOutputTokens: 1024 }
    })
  })
  if (!res.ok) {
    const err = await res.text()
    throw new Error(err || `HTTP ${res.status}`)
  }
  const data = await res.json()
  const feedback = data?.promptFeedback
  if (feedback?.blockReason) throw new Error('内容被过滤: ' + (feedback.blockReason || ''))
  const cand = data?.candidates?.[0]
  if (!cand) throw new Error('无有效回复')
  const parts = cand?.content?.parts ?? []
  const out = parts
    .map((p: any) => (p?.text != null ? String(p.text) : ''))
    .filter(Boolean)
    .join('')
    .trim()
  return out || '（未生成总结）'
}
