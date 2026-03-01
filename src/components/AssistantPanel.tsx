import { useState, useEffect, useRef } from 'react'
import { recognizeWithLMStudio } from '../lib/assistant-ocr'
import { parseRawTextToMessages, type ParseResult, type ParsedMessage } from '../lib/local-parse'
import { japaneseTeacher, summarizeDiscussion, type JapaneseTeacherResult, GEMINI_MODEL } from '../lib/gemini'
import { normalizePostDate, toRealMessageTime, extractReplyTo, cleanSpeechContent, formatDateTimeToMinute, stripLZFromNickname } from '../lib/date-normalize'
import { resolveGeminiKey } from '../lib/api-keys'

type TableRow = Omit<ParsedMessage, 'role'> & {
  role: '贴主' | '跟帖'
  order: number
  isReply: boolean
  realMessageTime: string
  replyTo: string
  literalTranslation?: string
  teacherResult?: JapaneseTeacherResult
}

function detectIsReply(content: string): boolean {
  return /@[\w\u3040-\u309f\u30a0-\u30ff\u4e00-\u9fff\s]+/.test(content) || /@\s*/.test(content)
}

/** 只要昵称中含 LZ（名字+LZ 或 名字+空格+LZ 均可），即识别为贴主；与贴主同昵称（去 LZ 后）的也为贴主。表中展示的昵称统一去掉 LZ。 */
function normalizeNicknameAndRole(messages: { nickname: string; role: string }[]): { nickname: string; role: string }[] {
  const list = messages.map((m) => {
    const hadLZ = /LZ/i.test(m.nickname || '')
    const nickname = stripLZFromNickname(m.nickname || '')
    return { nickname, hadLZ }
  })
  const hostNicknames = new Set(list.filter((r) => r.hadLZ).map((r) => r.nickname))
  return list.map((r) => ({
    nickname: r.nickname,
    role: r.hadLZ || hostNicknames.has(r.nickname) ? '贴主' : '跟帖'
  }))
}

export default function AssistantPanel() {
  const [screenshotB64, setScreenshotB64] = useState<string | null>(null)
  const [ocrText, setOcrText] = useState('')
  const [ocrLoading, setOcrLoading] = useState(false)
  const [ocrError, setOcrError] = useState('')
  const [tableName, setTableName] = useState('')
  const [postDate, setPostDate] = useState('')
  const [rows, setRows] = useState<TableRow[]>([])
  const [parseLoading, setParseLoading] = useState(false)
  const [parseError, setParseError] = useState('')
  const [autoFillStatus, setAutoFillStatus] = useState('')
  const [discussionSummary, setDiscussionSummary] = useState<string | null>(null)
  const [summaryLoading, setSummaryLoading] = useState(false)
  const [summaryError, setSummaryError] = useState('')
  const [exportMessage, setExportMessage] = useState('')
  const screenshotRef = useRef<string | null>(null)
  const lastFilledRowRef = useRef<number | null>(null)

  const [teacherInput, setTeacherInput] = useState('')
  const [teacherResult, setTeacherResult] = useState<JapaneseTeacherResult | null>(null)
  const [teacherLoading, setTeacherLoading] = useState(false)
  const [teacherError, setTeacherError] = useState('')
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null)


  function reorderRows(fromIndex: number, toIndex: number) {
    if (fromIndex === toIndex) return
    setRows((prev) => {
      const copy = prev.slice()
      const [item] = copy.splice(fromIndex, 1)
      copy.splice(toIndex, 0, item)
      return copy.map((r, i) => ({ ...r, order: i + 1 }))
    })
  }

  function removeRow(index: number) {
    setRows((prev) => prev.filter((_, i) => i !== index).map((r, i) => ({ ...r, order: i + 1 })))
  }

  useEffect(() => {
    const handleScreenshot = (base64: string) => {
      screenshotRef.current = base64
      setScreenshotB64(base64)
      setOcrText('')
      setOcrError('')
      setParseError('')
      setOcrLoading(true)
      recognizeWithLMStudio(base64)
        .then((text) => {
          if (screenshotRef.current === base64) setOcrText(text)
        })
        .catch((err) => {
          if (screenshotRef.current === base64) setOcrError(err?.message || '识别失败')
        })
        .finally(() => {
          if (screenshotRef.current === base64) setOcrLoading(false)
        })
    }
    const handleError = (msg: string) => setOcrError('截屏失败: ' + msg)
    const offResult = window.electronAPI?.onScreenshotResult(handleScreenshot)
    const offError = window.electronAPI?.onScreenshotError(handleError)
    return () => {
      offResult?.()
      offError?.()
    }
  }, [])


  const handleParse = async () => {
    const raw = ocrText.trim()
    if (!raw) {
      setParseError('请先完成截图识别，或手动输入上方识别文字')
      return
    }
    setParseError('')
    setParseLoading(true)
    try {
      const result: ParseResult = await parseRawTextToMessages(raw)
      const resolvedDate = normalizePostDate(result.postDate)
      if (result.postTitle && rows.length === 0) setTableName(result.postTitle)
      setPostDate(resolvedDate)
      const baseOrder = rows.length
      const withRole = normalizeNicknameAndRole(
        result.messages.map((m) => ({ nickname: m.nickname, role: m.role }))
      )
      const newRows: TableRow[] = result.messages.map((m, i) => {
        const { nickname, role } = withRole[i]
        const content = cleanSpeechContent(m.content, m.nickname, m.messageTime)
        const displayNickname = stripLZFromNickname(nickname)
        return {
          ...m,
          nickname: displayNickname,
          role: role as '贴主' | '跟帖',
          content,
          order: baseOrder + i + 1,
          isReply: detectIsReply(content),
          realMessageTime: formatDateTimeToMinute(toRealMessageTime(resolvedDate, m.messageTime)),
          replyTo: extractReplyTo(content),
          literalTranslation: undefined
        }
      })
      setRows((prev) => [...prev, ...newRows])
      setParseLoading(false)

      // 解析完成后自动调用 API 填入直译与详细结果
      const apiKey = await resolveGeminiKey()
      if (apiKey && newRows.length > 0) {
        for (let i = 0; i < newRows.length; i++) {
          setAutoFillStatus(`正在填入直译 ${i + 1}/${newRows.length}`)
          try {
            const res = await japaneseTeacher(apiKey, newRows[i].content)
            setRows((prev) => {
              const idx = baseOrder + i
              if (idx >= prev.length) return prev
              const next = [...prev]
              next[idx] = { ...next[idx], literalTranslation: res.literalTranslation, teacherResult: res }
              return next
            })
          } catch {
            // 单行失败不阻塞，可稍后点击「日语老师」重试
          }
        }
        setAutoFillStatus('')
      }
    } catch (e: any) {
      setParseError(e?.message || '解析失败')
    } finally {
      setParseLoading(false)
    }
  }

  const handleTeacher = async () => {
    const text = teacherInput.trim()
    if (!text) {
      setTeacherError('请先输入或粘贴日文')
      return
    }
    const apiKey = await resolveGeminiKey()
    if (!apiKey) {
      setTeacherError('未配置 Gemini API Key，请在 API Key 页面保存，或在 APIKEYS/APIKEYS.txt 中填写')
      return
    }
    setTeacherError('')
    setTeacherLoading(true)
    setTeacherResult(null)
    try {
      const result = await japaneseTeacher(apiKey, text)
      setTeacherResult(result)
      const idx = lastFilledRowRef.current
      if (idx !== null && rows[idx] && rows[idx].content === text) {
        setRows((prev) =>
          prev.map((r, i) => (i === idx ? { ...r, literalTranslation: result.literalTranslation, teacherResult: result } : r))
        )
      }
    } catch (e: any) {
      setTeacherError(e?.message || '请求失败')
    } finally {
      setTeacherLoading(false)
    }
  }

  const fillTeacherFromRow = (content: string, rowIndex: number) => {
    setTeacherInput(content)
    lastFilledRowRef.current = rowIndex
    setTeacherError('')
    // 若该行已有 API 结果则直接展示详细语法/注音，否则清空待用户点击「直译·语法·注音」
    setTeacherResult(rows[rowIndex]?.teacherResult ?? null)
  }

  /** 总结内容并导出为 xlsx：调用 Gemini 生成讨论主题+内容标签 → 导出 xlsx（格式同截图），导出后不清空发言表 */
  const handleSummarizeAndExport = async () => {
    if (rows.length === 0) {
      setSummaryError('请先解析出发言列表')
      setExportMessage('')
      return
    }
    if (typeof window.electronAPI?.exportAssistantXlsx !== 'function') {
      setSummaryError('导出功能仅在 Electron 环境中可用')
      return
    }
    const apiKey = await resolveGeminiKey()
    if (!apiKey) {
      setSummaryError('未配置 Gemini API Key，请在 API Key 页面保存，或在 APIKEYS/APIKEYS.txt 中填写')
      return
    }
    setSummaryError('')
    setParseError('')
    setExportMessage('')
    setSummaryLoading(true)
    try {
      const { summary, tags } = await summarizeDiscussion(
        apiKey,
        rows.map((r) => ({ nickname: r.nickname, content: r.content }))
      )
      setDiscussionSummary(summary)
      const firstPostDate = rows[0]?.realMessageTime?.slice(0, 10) || ''
      const payload = {
        tableName: tableName || '发言表',
        firstPostDate,
        discussionSummary: summary,
        contentTags: tags,
        rows: rows.map((r) => ({
          order: r.order,
          role: r.role,
          nickname: r.nickname,
          messageTime: r.messageTime,
          realMessageTime: formatDateTimeToMinute(r.realMessageTime),
          content: r.content,
          isReply: r.isReply,
          replyTo: r.replyTo,
          literalTranslation: r.literalTranslation || ''
        }))
      }
      const result = await window.electronAPI.exportAssistantXlsx(payload)
      if (result?.canceled) {
        setSummaryLoading(false)
        return
      }
      if (!result?.ok) {
        setParseError(result?.error || '导出失败')
        setSummaryLoading(false)
        return
      }
      const pathMsg = result.path ? `已导出到：${result.path}` : '导出成功'
      setExportMessage(pathMsg)
      setTimeout(() => setExportMessage(''), 8000)
    } catch (e: any) {
      setSummaryError(e?.message || '总结或导出失败')
    } finally {
      setSummaryLoading(false)
    }
  }

  const handlePaste = () => window.electronAPI?.pasteClipboardImage?.()
  const screenshotShortcut = (typeof window !== 'undefined' && (window as any).electronAPI?.platform === 'darwin') ? 'Option+L' : 'Alt+L'

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-slate-900 text-slate-200 text-sm">
      <div className="flex items-center gap-2 p-2 border-b border-slate-700 bg-slate-800 shrink-0">
        <div className="px-3 py-1.5 rounded bg-slate-700 text-slate-300 font-medium">截屏 {screenshotShortcut}</div>
        <button
          type="button"
          onClick={handlePaste}
          className="px-3 py-1.5 rounded bg-cyan-600 hover:bg-cyan-500 text-white transition"
        >
          粘贴图片
        </button>
        <div className="flex-1" />
      </div>

      <div className="flex-1 flex overflow-hidden min-h-0">
        <div className="w-1/3 border-r border-slate-700 flex flex-col p-3 overflow-auto shrink-0">
          <div className="text-slate-400 text-xs mb-2 font-semibold">1. 截图识别（本地模型）</div>
          {screenshotB64 && (
            <div className="mb-3">
              <div className="text-slate-400 text-xs mb-1">截图预览</div>
              <img
                src={'data:image/png;base64,' + screenshotB64}
                alt="截图"
                className="max-w-full rounded border border-slate-600 max-h-32 object-contain"
              />
            </div>
          )}
          <div className="mb-3">
            <div className="text-slate-400 text-xs mb-1">识别文字（可编辑后再解析）</div>
            <textarea
              value={ocrText}
              onChange={(e) => setOcrText(e.target.value)}
              placeholder={screenshotB64 ? (ocrLoading ? '识别中…' : '') : '截屏或粘贴图片后自动识别'}
              className="w-full h-36 rounded bg-slate-800 border border-slate-600 p-2 resize-y text-slate-200 placeholder-slate-500 focus:ring-2 focus:ring-cyan-500 text-xs"
              readOnly={ocrLoading}
            />
            {ocrLoading && <div className="text-cyan-400 text-xs mt-1">正在识别…</div>}
            {ocrError && <div className="text-red-400 text-xs mt-1">{ocrError}</div>}
          </div>
          {!screenshotB64 && (
            <div className="text-slate-500 text-xs text-center py-4">
              使用 {screenshotShortcut} 截屏或点击「粘贴图片」
            </div>
          )}
        </div>

        <div className="w-1/3 border-r border-slate-700 flex flex-col p-3 overflow-hidden min-w-0">
          <div className="text-slate-400 text-xs mb-2 font-semibold">2. 解析成表（本地模型）</div>
          <div className="flex items-center gap-2 mb-2">
            <button
              type="button"
              onClick={handleParse}
              disabled={parseLoading || !ocrText.trim()}
              className="px-3 py-1.5 rounded bg-cyan-600 hover:bg-cyan-500 text-white transition disabled:opacity-50 disabled:cursor-not-allowed text-xs"
            >
              {parseLoading ? '解析中…' : '解析为发言列表'}
            </button>
            <button
              type="button"
              onClick={handleSummarizeAndExport}
              disabled={rows.length === 0 || summaryLoading}
              className="px-3 py-1.5 rounded bg-amber-600 hover:bg-amber-500 text-white transition disabled:opacity-50 disabled:cursor-not-allowed text-xs"
            >
              {summaryLoading ? '总结并导出中…' : '总结内容并导出为 xlsx'}
            </button>
            <button
              type="button"
              onClick={() => {
                if (rows.length === 0 && !tableName && !postDate && discussionSummary == null) return
                setRows([])
                setTableName('')
                setPostDate('')
                setDiscussionSummary(null)
                setParseError('')
                setExportMessage('')
                setSummaryError('')
              }}
              className="px-3 py-1.5 rounded bg-red-600 hover:bg-red-500 text-white transition text-xs"
            >
              清空
            </button>
          </div>
          {parseError && <div className="text-red-400 text-xs mb-2">{parseError}</div>}
          {exportMessage && <div className="text-green-400 text-xs mb-2">{exportMessage}</div>}
          {autoFillStatus && <div className="text-amber-400 text-xs mb-2">{autoFillStatus}</div>}
          {summaryError && <div className="text-red-400 text-xs mb-2">{summaryError}</div>}

          <div className="mb-2 flex gap-2">
            <div className="flex-1">
              <label className="text-slate-400 text-xs block mb-0.5">表名（贴名）</label>
              <input
                type="text"
                value={tableName}
                onChange={(e) => setTableName(e.target.value)}
                placeholder="解析后自动填入，导出时作工作表名"
                className="w-full rounded bg-slate-800 border border-slate-600 px-2 py-1 text-slate-200 placeholder-slate-500 focus:ring-1 focus:ring-cyan-500 text-xs"
              />
            </div>
            <div className="w-28">
              <label className="text-slate-400 text-xs block mb-0.5">发帖日期</label>
              <input
                type="text"
                value={postDate}
                onChange={(e) => setPostDate(e.target.value)}
                placeholder="解析后自动换算为真实日期"
                className="w-full rounded bg-slate-800 border border-slate-600 px-2 py-1 text-slate-200 placeholder-slate-500 focus:ring-1 focus:ring-cyan-500 text-xs"
              />
            </div>
          </div>

          <div className="text-slate-400 text-xs mb-1 font-semibold">发言表（新解析结果追加在下方）</div>
          <div className="flex-1 overflow-auto rounded border border-slate-600 bg-slate-800">
            {rows.length === 0 ? (
              <div className="p-3 text-slate-500 text-center text-xs">
                解析后显示：发帖序号、发帖角色、发言用户、发言时间（真实）、发言内容、是否回复他人、日语直译
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-700 text-slate-300 z-10">
                  <tr>
                    <th className="px-1.5 py-1.5 border-b border-slate-600 w-8">序</th>
                    <th className="px-1.5 py-1.5 border-b border-slate-600 w-14">发帖角色</th>
                    <th className="px-1.5 py-1.5 border-b border-slate-600 w-16">发言用户</th>
                    <th className="px-1.5 py-1.5 border-b border-slate-600 w-18">发言时间</th>
                    <th className="px-1.5 py-1.5 border-b border-slate-600 min-w-0">发言内容</th>
                    <th className="px-1.5 py-1.5 border-b border-slate-600 w-10">回复他人</th>
                    <th className="px-1.5 py-1.5 border-b border-slate-600 w-12">日语直译</th>
                    <th className="px-1.5 py-1.5 border-b border-slate-600 w-10">→日语老师</th>
                    <th className="px-1.5 py-1.5 border-b border-slate-600 min-w-[140px]">讨论总结</th>
                    <th className="px-1.5 py-1.5 border-b border-slate-600 w-10">删除</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, i) => (
                    <tr
                      key={i}
                      draggable
                      data-row-index={i}
                      className={`border-b border-slate-600/50 hover:bg-slate-700/50 cursor-grab active:cursor-grabbing ${draggingIndex === i ? 'opacity-50' : ''}`}
                      onDragStart={(e) => {
                        setDraggingIndex(i)
                        e.dataTransfer.setData('text/plain', String(i))
                        e.dataTransfer.effectAllowed = 'move'
                      }}
                      onDragOver={(e) => {
                        e.preventDefault()
                        e.dataTransfer.dropEffect = 'move'
                      }}
                      onDragEnd={() => setDraggingIndex(null)}
                      onDrop={(e) => {
                        e.preventDefault()
                        const from = Number(e.dataTransfer.getData('text/plain'))
                        const to = Number((e.currentTarget as HTMLTableRowElement).dataset.rowIndex)
                        if (from !== to) reorderRows(from, to)
                        setDraggingIndex(null)
                      }}
                    >
                      <td className="px-1.5 py-1 align-top whitespace-nowrap text-slate-400">{row.order}</td>
                      <td className="px-1.5 py-1 align-top whitespace-nowrap">
                        <span className={row.role === '贴主' ? 'text-amber-400' : 'text-slate-400'}>{row.role}</span>
                      </td>
                      <td className="px-1.5 py-1 align-top whitespace-nowrap text-cyan-300">{row.nickname}</td>
                      <td className="px-1.5 py-1 align-top whitespace-nowrap text-slate-400">{formatDateTimeToMinute(row.realMessageTime)}</td>
                      <td className="px-1.5 py-1 align-top whitespace-pre-wrap break-words text-slate-200 max-w-[120px] line-clamp-2">{row.content}</td>
                      <td className="px-1.5 py-1 align-top whitespace-nowrap text-slate-400">{row.isReply ? (row.replyTo ? `是 @${row.replyTo}` : '是') : '否'}</td>
                      <td className="px-1.5 py-1 align-top whitespace-pre-wrap break-words text-slate-300 max-w-[100px] line-clamp-2">{row.literalTranslation || '—'}</td>
                      <td className="px-1.5 py-1 align-top">
                        <button
                          type="button"
                          onClick={() => fillTeacherFromRow(row.content, i)}
                          className="text-amber-400 hover:text-amber-300 text-xs"
                        >
                          日语老师
                        </button>
                      </td>
                      {i === 0 && (
                        <td rowSpan={rows.length} className="px-1.5 py-1 align-top whitespace-pre-wrap break-words text-slate-300 bg-slate-700/50 border-l border-slate-600" style={{ minWidth: 140 }}>
                          {discussionSummary ?? '—'}
                        </td>
                      )}
                      <td className="px-1.5 py-1 align-top">
                        <button
                          type="button"
                          onClick={() => removeRow(i)}
                          className="text-red-400 hover:text-red-300 text-xs"
                        >
                          删除
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        <div className="w-1/3 flex flex-col p-3 overflow-hidden min-w-0">
          <div className="text-slate-400 text-xs mb-2 font-semibold">3. 日语老师（Gemini）</div>
          <p className="text-slate-500 text-xs mb-1">当前模型：<span className="text-cyan-400 font-mono">{GEMINI_MODEL}</span></p>
          <p className="text-slate-500 text-xs mb-2">解析后会自动调用 API 填入直译。点击某行「日语老师」可在此查看该句的详细语法与注音；未自动填入时可点「直译·语法·注音」补填。</p>
          <textarea
            value={teacherInput}
            onChange={(e) => setTeacherInput(e.target.value)}
            placeholder="输入或粘贴日文，获取直译、语法与注音"
            className="w-full h-28 rounded bg-slate-800 border border-slate-600 p-2 resize-y text-slate-200 placeholder-slate-500 focus:ring-2 focus:ring-amber-500/50 text-xs mb-2"
          />
          <button
            type="button"
            onClick={handleTeacher}
            disabled={teacherLoading || !teacherInput.trim()}
            className="px-3 py-1.5 rounded bg-amber-600 hover:bg-amber-500 text-white transition disabled:opacity-50 disabled:cursor-not-allowed text-xs mb-2"
          >
            {teacherLoading ? '解析中…' : '直译·语法·注音'}
          </button>
          {teacherError && <div className="text-red-400 text-xs mb-2">{teacherError}</div>}

          <div className="flex-1 overflow-auto rounded border border-slate-600 bg-slate-800 p-3 text-xs">
            {!teacherResult ? (
              <div className="text-slate-500">点击上方按钮后在此显示结果</div>
            ) : (
              <div className="space-y-3">
                <div>
                  <span className="text-slate-500 font-medium">直译：</span>
                  <p className="text-slate-200 mt-0.5">{teacherResult.literalTranslation}</p>
                </div>
                {teacherResult.grammarPoints?.length > 0 && (
                  <div>
                    <span className="text-slate-500 font-medium">语法：</span>
                    <ul className="list-disc pl-4 mt-0.5 space-y-0.5 text-cyan-200/90">
                      {teacherResult.grammarPoints.map((g, k) => (
                        <li key={k}><strong>{g.name}</strong> {g.explanation}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <div>
                  <span className="text-slate-500 font-medium">注音：</span>
                  <p className="text-slate-200 mt-0.5 whitespace-pre-wrap">{teacherResult.readingAnnotation}</p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
