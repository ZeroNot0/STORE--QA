/**
 * 用户运营助手：使用本地 LM Studio 将整段 OCR 文字解析为发言列表
 * 支持论坛帖：帖子名、发帖日期、发帖角色（贴主/回帖人，LZ=贴主）
 */

const LM_STUDIO_URL = 'http://127.0.0.1:1234'
const OCR_MODEL = 'allenai/olmocr-2-7b'

export type PostRole = '贴主' | '回帖人'

export type ParsedMessage = {
  role: PostRole
  nickname: string
  messageTime: string
  content: string
}

export type ParseResult = {
  postTitle: string
  postDate: string
  messages: ParsedMessage[]
}

const PARSE_PROMPT = `你是专业的 DC/论坛帖子分析助手。DC 帖子由两大部分构成，用户会给出一段从截图 OCR 得到的文本：

【第一部分：贴头 + 首帖】
帖名、发帖日期、贴主首条（发言用户 + LZ/楼主 + 发言时间 + 发言内容）。只有首条带 LZ。

【第二部分：跟帖（可能有多条）】
每条跟帖：发言用户、发言时间、发言内容；无 LZ。跟帖内容中可能含 @用户名（回复他人），需完整保留在 content 中。

【区分规则】
- 发帖日期：匹配 年/月/日 或 YYYY-MM-DD，或相对词 今天/昨天/昨日。
- 发帖角色：**只要发言用户中含 LZ**（名字+LZ 或 名字+空格+LZ 均可）或含 楼主 的为贴主；与贴主同昵称（去 LZ 后）的也为贴主；无 LZ 的为跟帖。
- 发言时间：保留原文如 昨天20:49、今天10:11、昨天18:07，或 HH:mm（24 小时制）；时间一定与**本条发言人**在同一行/同一块。
- 发言内容：用户/时间行之后到文末或下一条「昵称+时间」之前；content 中保留 @某人 以便判断回复他人。
- **回复条目的发言人**：若某条内容以「@某用户名」开头（回复他人），则 nickname 必须是**写这条回复的人**（和本条 messageTime 在同一行的那个昵称），不是 @ 后面的被回复者。例如「しい 2026/2/4 12:56」+ 三行正文且首行是「@しい」时，若上下文表明本条是「会心の攻撃」在回复 しい，则 nickname 填「会心の攻撃」，content 含「@しい」及后续正文。
- **一条回复 = 一条发言（不要拆成两人）**：若 OCR 文本结构为「第一行：@被回复者 引用片段（可能以...结尾）」、紧接着「第二行：发言用户 发言时间」、再接着多行正文，则这**整段属于同一条发言**，发言人 = 第二行的用户。只输出**一条** message：nickname = 第二行的用户（如 しろ），messageTime = 第二行的时间（如 2026/2/4 12:46），content = 「@被回复者」+ 换行 + 第二行之后的所有正文。不要把第一行「@会心の攻撃 何度声を...」误判成会心の攻撃的独立发言，也不要把「@某人」所在行当成另一个昵称。

请严格按以下 JSON 格式输出，只输出一个 JSON 对象，不要任何 markdown 或说明：
{
  "postTitle": "帖子标题（最上方标题，若无则空字符串）",
  "postDate": "发帖日期，如 2026年2月5日 或 2026-02-05 或 今天/昨天（若无则空字符串）",
  "messages": [
    {
      "role": "贴主 或 回帖人",
      "nickname": "昵称（含 LZ 则保留在 nickname 中，名字LZ 或 名字 LZ 均可，解析逻辑会识别为贴主）",
      "messageTime": "发言时间原文，如 昨天20:49、今天10:11 或 HH:mm",
      "content": "该条发言完整内容，换行用\\\\n"
    }
  ]
}

规则：
1. 贴主：昵称中含 LZ（名字LZ 或 名字 LZ 均可）或 楼主 的，或整帖第一条发言的作者；与贴主同昵称的也为贴主。
2. 准确识别帖名、发帖日期、每条发言的 昵称/时间/内容。
3. messageTime 可保留 昨天20:49、今天10:11 等原文，后续会做日期规范化。
4. 「@被回复者 引用...」+「用户 时间」+ 多行正文 = 同一条发言，只输出一条，nickname 取「用户」。
5. 只输出上述 JSON，不要 \`\`\` 等标记。

【待解析的 OCR 原文】
`

/** 从文本中提取最外层 {...} 的 JSON 字符串（匹配成对大括号） */
function extractOuterJson(text: string): string | null {
  const start = text.indexOf('{')
  if (start === -1) return null
  let depth = 0
  let inString: string | null = null
  let escape = false
  for (let i = start; i < text.length; i++) {
    const c = text[i]
    if (escape) {
      escape = false
      continue
    }
    if (c === '\\' && inString) {
      escape = true
      continue
    }
    if (inString) {
      if (c === inString) inString = null
      continue
    }
    if (c === '"' || c === "'") {
      inString = c
      continue
    }
    if (c === '{') depth++
    else if (c === '}') {
      depth--
      if (depth === 0) return text.slice(start, i + 1)
    }
  }
  return null
}

/** 尝试修复常见导致 JSON.parse 失败的问题：尾部逗号；字符串内未转义换行改为 \\n */
function normalizeJsonString(s: string): string {
  let out = s
  // 移除尾部逗号：, } 或 , ]
  out = out.replace(/,(\s*[}\]])/g, '$1')
  // 在双引号字符串内将未转义的换行替换为 \\n（逐字符扫描，进入字符串后替换 \n）
  const buf: string[] = []
  let i = 0
  let inStr = false
  let escape = false
  while (i < out.length) {
    const c = out[i]
    if (inStr) {
      if (escape) {
        buf.push(c)
        escape = false
        i++
        continue
      }
      if (c === '\\') {
        buf.push(c)
        escape = true
        i++
        continue
      }
      if (c === '"') {
        buf.push(c)
        inStr = false
        i++
        continue
      }
      if (c === '\n' || c === '\r') {
        buf.push('\\n')
        if (c === '\r' && out[i + 1] === '\n') i++
        i++
        continue
      }
      buf.push(c)
      i++
      continue
    }
    if (c === '"') inStr = true
    buf.push(c)
    i++
  }
  return buf.join('')
}

export async function parseRawTextToMessages(rawText: string): Promise<ParseResult> {
  if (!rawText?.trim()) return { postTitle: '', postDate: '', messages: [] }
  const api = (window as any).electronAPI
  if (!api?.callLMStudio) throw new Error('请在 Electron 中运行，并确保 LM Studio 已启动')
  const result = await api.callLMStudio(`${LM_STUDIO_URL}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: {
      model: OCR_MODEL,
      messages: [{ role: 'user', content: PARSE_PROMPT + '\n' + rawText }],
      temperature: 0.1,
      max_tokens: 2048
    }
  })
  if (!result.ok) {
    const err = result.error || result.data?.error?.message || String(result.data?.error || '')
    throw new Error(err.trim() || `解析请求失败 (${result.status})`)
  }
  const text = result.data?.choices?.[0]?.message?.content
  if (text === undefined || text === null) throw new Error('本地模型未返回内容')
  const strip = String(text).replace(/```json?\s*/gi, '').replace(/```\s*/g, '').trim()
  const jsonStr = extractOuterJson(strip)
  if (!jsonStr) throw new Error('无法从回复中解析出 JSON')
  let parsed: {
    postTitle?: string
    postDate?: string
    messages?: Array<{ role?: string; nickname?: string; messageTime?: string; content?: string }>
  }
  try {
    parsed = JSON.parse(jsonStr)
  } catch (e1) {
    try {
      parsed = JSON.parse(normalizeJsonString(jsonStr))
    } catch (e2) {
      const msg = e2 instanceof Error ? e2.message : String(e2)
      throw new Error('JSON 解析失败：' + msg.slice(0, 80))
    }
  }
  const postTitle = String(parsed?.postTitle ?? '').trim()
  const postDate = String(parsed?.postDate ?? '').trim()
  const list = parsed?.messages
  if (!Array.isArray(list)) {
    return { postTitle, postDate, messages: [] }
  }
  const messages: ParsedMessage[] = list.map((m: any) => {
    const roleRaw = String(m?.role ?? '').trim()
    const role: PostRole = roleRaw === '贴主' ? '贴主' : '回帖人'
    return {
      role,
      nickname: String(m?.nickname ?? '').trim(),
      messageTime: String(m?.messageTime ?? '').trim(),
      content: String(m?.content ?? '').trim().replace(/\\n/g, '\n')
    }
  }).filter(m => m.nickname || m.content)
  return { postTitle, postDate, messages }
}
