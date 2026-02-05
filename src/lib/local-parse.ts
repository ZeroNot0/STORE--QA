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

const PARSE_PROMPT = `你是专业的论坛/帖子分析助手。用户会给出一段从截图 OCR 得到的文本，可能来自一条帖子：最上方是帖子名（标题），然后是发帖日期，然后是发帖人（可能有蓝色标识「LZ」或「楼主」表示楼主/贴主），再是发言内容。

请严格按以下 JSON 格式输出，只输出一个 JSON 对象，不要任何 markdown 或说明：
{
  "postTitle": "帖子标题（最上方的标题，若无则空字符串）",
  "postDate": "发帖日期，如 2026年2月5日 或 2026-02-05（若无则空字符串）",
  "messages": [
    {
      "role": "贴主 或 回帖人（有 LZ/楼主 标识或第一条发帖人即为贴主，其余为回帖人）",
      "nickname": "昵称",
      "messageTime": "HH:MM",
      "content": "该条发言完整内容，换行用\\\\n"
    }
  ]
}

规则：
1. 贴主：带 LZ、楼主 标识的或整帖第一条发言的作者；其余均为 回帖人。
2. 准确识别帖子名、发帖日期、每条发言的 role/昵称/时间/内容。
3. 时间统一为 HH:MM，24 小时制；若无则留空 ""。
4. 只输出上述 JSON，不要 \`\`\` 等标记。

【待解析的 OCR 原文】
`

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
  const jsonMatch = strip.match(/\{[\s\S]*\}/)
  if (!jsonMatch) throw new Error('无法从回复中解析出 JSON')
  let parsed: {
    postTitle?: string
    postDate?: string
    messages?: Array<{ role?: string; nickname?: string; messageTime?: string; content?: string }>
  }
  try {
    parsed = JSON.parse(jsonMatch[0])
  } catch {
    throw new Error('JSON 解析失败')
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
