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
  // 从第一个 { 开始匹配成对括号，忽略字符串内的 { }，避免长直译里的字符截断 JSON
  let depth = 1
  let end = strip.length - 1
  let inString = false
  let escape = false
  for (let i = braceStart + 1; i < strip.length; i++) {
    const c = strip[i]
    if (inString) {
      if (escape) {
        escape = false
        continue
      }
      if (c === '\\') {
        escape = true
        continue
      }
      if (c === '"') {
        inString = false
        continue
      }
      continue
    }
    if (c === '"') {
      inString = true
      continue
    }
    if (c === '{') depth++
    else if (c === '}') {
      depth--
      if (depth === 0) {
        end = i
        break
      }
    }
  }
  let jsonStr = strip.slice(braceStart, end + 1)
  let parsed: Record<string, unknown> | null = null
  try {
    parsed = JSON.parse(jsonStr) as Record<string, unknown>
  } catch {
    try {
      const fixed = jsonStr.replace(/\r?\n/g, ' ')
      parsed = JSON.parse(fixed) as Record<string, unknown>
    } catch {
      // 仍失败则从原文提取 literalTranslation 值，保证至少能显示直译
      const extracted = extractLiteralTranslationFromRaw(strip)
      if (extracted !== '') {
        return { literalTranslation: extracted.slice(0, 8000), grammarPoints: [], readingAnnotation: '' }
      }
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

/** 从原始文本中提取 "literalTranslation" 的字符串值（兼容值内换行、未转义引号、截断） */
function extractLiteralTranslationFromRaw(raw: string): string {
  const key = '"literalTranslation"'
  const i = raw.indexOf(key)
  if (i === -1) return ''
  const afterKey = raw.slice(i + key.length)
  const colonQuote = afterKey.match(/\s*:\s*"/)
  if (!colonQuote) return ''
  const valueStart = colonQuote.index! + colonQuote[0].length
  let end = valueStart
  while (end < afterKey.length) {
    if (afterKey[end] === '\\' && end + 1 < afterKey.length) {
      end += 2
      continue
    }
    if (afterKey[end] === '"') break
    end++
  }
  return afterKey
    .slice(valueStart, end)
    .replace(/\\n/g, '\n')
    .replace(/\\"/g, '"')
    .trim()
}

/** 8 个内容标签（与 docs/话题标签池.md 日文原文一致，导出时格式为【xxx】【xxx】） */
export const CONTENT_TAGS = [
  '育成関連',
  '戦闘関連',
  'イベント関連',
  'BUG関連',
  '仕様・システム関連',
  '課金・補填関連',
  'ギルド関連',
  'ソーシャル関連'
] as const

/** 中文标签 → 日文标签（Gemini 常返回中文，此处映射后保证能生成标签） */
const TAG_ZH_TO_JA: Record<string, (typeof CONTENT_TAGS)[number]> = {
  '育成相关': '育成関連',
  '战斗相关': '戦闘関連',
  '活动相关': 'イベント関連',
  'BUG相关': 'BUG関連',
  '仕样系统相关': '仕様・システム関連',
  '仕样系统': '仕様・システム関連',
  '课金补填相关': '課金・補填関連',
  '公会相关': 'ギルド関連',
  '社交相关': 'ソーシャル関連'
}

export type SummaryWithTags = { summary: string; tags: string[] }

/** 对全部发言内容做概括性总结（中文）+ 从 8 个标签中选 1 个或多个 */
export async function summarizeDiscussion(
  apiKey: string,
  posts: { nickname: string; content: string }[]
): Promise<SummaryWithTags> {
  if (!posts.length) return { summary: '', tags: [] }
  const text = posts
    .map((p, i) => `[${i + 1}] ${p.nickname}：${p.content}`)
    .join('\n')
  const tagsList = CONTENT_TAGS.join('、')
  const prompt = `你是一位客服总结助手。下面是一段论坛/帖子中的发言列表（可能含日语），请严格按 JSON 格式输出（只输出一个 JSON 对象，不要 \`\`\` 或 markdown、不要任何说明文字）：

1. discussionSummary：用中文写一句概括性总结，**不超过 100 字**。涵盖：讨论主题、主要观点或关键结论。不要逐条复述，不要用英文。
2. contentTags：从以下 8 个**日文标签**中选出与本帖讨论内容相符的一个或多个（数组），**必须原样使用这 8 个日文标签，不要改成中文**：${tagsList}

输出格式（仅此一行 JSON，字符串内不要换行）：
{"discussionSummary":"中文总结100字以内","contentTags":["育成関連","戦闘関連"]}

【发言列表】
${text}`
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
  const allowed = new Set<string>(CONTENT_TAGS)
  const toJapaneseTag = (t: string): string | null => {
    const s = t.trim()
    if (allowed.has(s)) return s
    const ja = TAG_ZH_TO_JA[s]
    if (ja) return ja
    return null
  }
  let summary = ''
  let tags: string[] = []
  const stripForSummary = (s: string) => s.replace(/^```\w*\s*/, '').replace(/\s*```\s*$/, '').replace(/\s+/g, ' ').trim()

  /** JSON 解析失败或返回被截断时，从原始文本中提取 discussionSummary 的字符串值（兼容值内换行、转义） */
  function extractSummaryFromRaw(raw: string): string {
    const key = '"discussionSummary"'
    const i = raw.indexOf(key)
    if (i === -1) return ''
    const afterKey = raw.slice(i + key.length)
    const colonQuote = afterKey.match(/\s*:\s*"/)
    if (!colonQuote) return ''
    const valueStart = colonQuote.index! + colonQuote[0].length
    let end = valueStart
    while (end < afterKey.length) {
      if (afterKey[end] === '\\' && end + 1 < afterKey.length) {
        end += 2
        continue
      }
      if (afterKey[end] === '"') break
      end++
    }
    const value = afterKey.slice(valueStart, end).replace(/\\n/g, '\n').replace(/\\"/g, '"').trim()
    return value
  }

  const jsonMatch = out.match(/\{[\s\S]*\}/)
  if (jsonMatch) {
    let parsed: { discussionSummary?: string; contentTags?: string[] } | null = null
    try {
      parsed = JSON.parse(jsonMatch[0]) as { discussionSummary?: string; contentTags?: string[] }
    } catch {
      try {
        const normalized = jsonMatch[0].replace(/\r?\n/g, ' ').replace(/,(\s*[}\]])/g, '$1')
        parsed = JSON.parse(normalized) as { discussionSummary?: string; contentTags?: string[] }
      } catch {
        // 仍失败则用正则从原文提取总结，不把整段 JSON 当总结
        const extracted = extractSummaryFromRaw(out)
        summary = (extracted ? stripForSummary(extracted) : '').slice(0, 100) || '（未生成总结）'
      }
    }
    if (parsed) {
      const rawSummary = String(parsed?.discussionSummary ?? '').trim()
      summary = stripForSummary(rawSummary).slice(0, 100) || '（未生成总结）'
      const raw = Array.isArray(parsed?.contentTags) ? parsed.contentTags : Array.isArray((parsed as any)?.content_tags) ? (parsed as any).content_tags : Array.isArray((parsed as any)?.tags) ? (parsed as any).tags : []
      if (raw.length > 0) {
        const seen = new Set<string>()
        for (const t of raw) {
          const ja = toJapaneseTag(String(t))
          if (ja && !seen.has(ja)) {
            seen.add(ja)
            tags.push(ja)
          }
        }
      }
    }
  } else {
    const extracted = extractSummaryFromRaw(out)
    summary = (extracted ? stripForSummary(extracted) : stripForSummary(out)).slice(0, 100) || '（未生成总结）'
  }
  if (summary.startsWith('{"') || summary.includes('"discussionSummary"')) {
    const again = extractSummaryFromRaw(summary) || extractSummaryFromRaw(out)
    if (again) summary = stripForSummary(again).slice(0, 100) || '（未生成总结）'
  }
  return { summary, tags }
}
