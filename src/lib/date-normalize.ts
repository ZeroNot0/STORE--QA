/**
 * 发帖日期与发言时间规范化：将「昨天/前天/今天」等转为真实日期，并得到完整发言时间
 */

function todayLocal(): Date {
  const d = new Date()
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

/** 将「昨天」「前天」「今天」或「2026年2月5日」转为 YYYY-MM-DD */
export function normalizePostDate(raw: string): string {
  const s = String(raw || '').trim()
  if (!s) {
    const t = todayLocal()
    return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0')
  }
  const today = todayLocal()
  const oneDay = 24 * 60 * 60 * 1000
  if (/今天|今日/.test(s)) {
    return today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0')
  }
  if (/昨天|昨日/.test(s)) {
    const d = new Date(today.getTime() - oneDay)
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
  }
  if (/前天/.test(s)) {
    const d = new Date(today.getTime() - 2 * oneDay)
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
  }
  const match = s.match(/(\d{4})[年\-](\d{1,2})[月\-](\d{1,2})/)
  if (match) {
    const [, y, m, d] = match
    return `${y}-${String(parseInt(m, 10)).padStart(2, '0')}-${String(parseInt(d, 10)).padStart(2, '0')}`
  }
  return s
}

/** 发言用户中的 LZ 去掉，表中不出现 LZ。支持「名字LZ」「名字 LZ」「LZ 名字」等（只要有 LZ 即会被识别为贴主）。 */
export function stripLZFromNickname(nickname: string): string {
  if (!nickname || typeof nickname !== 'string') return nickname || ''
  return nickname.replace(/\s*LZ\s*/gi, ' ').replace(/\s+/g, ' ').trim()
}

/** 去掉发言内容开头的「用户名 + 时间」，只保留正文（一般为第二行起） */
export function cleanSpeechContent(content: string, nickname: string, messageTime: string): string {
  if (!content?.trim()) return content || ''
  const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0)
  if (lines.length > 1) {
    const first = lines[0]
    const nick = nickname.replace(/\s*LZ\s*/gi, '').trim()
    if (first.includes(nickname) || first.includes(nick) || (messageTime && first.includes(messageTime))) {
      return lines.slice(1).join('\n').trim()
    }
  }
  const esc = (s: string) => String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`^\\s*${esc(nickname)}[\\sLZ]*${messageTime ? esc(messageTime) + '\\s*' : ''}\\n?`, 'i')
  const out = content.replace(re, '').trim()
  return out || content.trim()
}

/** 从发言内容中提取 @回复人（若有） */
export function extractReplyTo(content: string): string {
  const m = content.match(/@([\w\u3040-\u309f\u30a0-\u30ff\u4e00-\u9fff\u2e80-\u9fff\s]+?)(?=\s|$|[,，.。])/)
  return m ? m[1].trim() : ''
}

/**
 * 将相对时间（如 19:13、昨天19:13）与发帖日期结合，得到真实时间 "YYYY-MM-DD HH:mm"
 */
export function toRealMessageTime(postDateYMD: string, messageTimeRaw: string): string {
  const t = String(messageTimeRaw || '').trim()
  const toYMD = (d: Date) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
  let dateYMD = postDateYMD
  let timePart = t
  const isYesterdayWithColon = /(?:昨天|昨日)\s*[：:]/.test(t)
  const isBeforeYesterdayWithColon = /前天\s*[：:]/.test(t)
  const isTodayWithColon = /(?:今天|今日)\s*[：:]/.test(t)
  if (/昨天|昨日/.test(t)) {
    if (isYesterdayWithColon) {
      const base = todayLocal()
      base.setDate(base.getDate() - 1)
      dateYMD = toYMD(base)
    } else if (postDateYMD) {
      const [y, m, d] = postDateYMD.split('-').map(Number)
      const d2 = new Date(y, m - 1, d)
      d2.setDate(d2.getDate() - 1)
      dateYMD = toYMD(d2)
    }
    timePart = t.replace(/昨天|昨日/g, '').trim()
  } else if (/前天/.test(t)) {
    if (isBeforeYesterdayWithColon) {
      const base = todayLocal()
      base.setDate(base.getDate() - 2)
      dateYMD = toYMD(base)
    } else if (postDateYMD) {
      const [y, m, d] = postDateYMD.split('-').map(Number)
      const d2 = new Date(y, m - 1, d)
      d2.setDate(d2.getDate() - 2)
      dateYMD = toYMD(d2)
    }
    timePart = t.replace(/前天/g, '').trim()
  } else if (/今天|今日/.test(t)) {
    if (isTodayWithColon) {
      dateYMD = toYMD(todayLocal())
    }
    timePart = t.replace(/今天|今日/g, '').trim()
  }
  timePart = timePart.replace(/^[：:\s]+/, '').trim()
  const hm = timePart.match(/(\d{1,2}):(\d{2})/)
  if (hm) {
    const [, h, min] = hm
    return `${dateYMD} ${String(parseInt(h, 10)).padStart(2, '0')}:${String(parseInt(min, 10)).padStart(2, '0')}`
  }
  return dateYMD + (timePart ? ' ' + timePart : '')
}

/** 统一格式为 xxxx-xx-xx xx:xx（到分钟），兼容 2025/12/8 18:04、2025-12-08 等 */
export function formatDateTimeToMinute(raw: string): string {
  const s = String(raw || '').trim()
  if (!s) return ''
  const normalized = s.replace(/\//g, '-')
  const dateMatch = normalized.match(/(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (!dateMatch) return s
  const [, y, m, d] = dateMatch
  const dateStr = `${y}-${String(parseInt(m, 10)).padStart(2, '0')}-${String(parseInt(d, 10)).padStart(2, '0')}`
  const timeMatch = normalized.match(/(\d{1,2}):(\d{2})/)
  if (timeMatch) {
    const [, h, min] = timeMatch
    return `${dateStr} ${String(parseInt(h, 10)).padStart(2, '0')}:${String(parseInt(min, 10)).padStart(2, '0')}`
  }
  return `${dateStr} 00:00`
}
