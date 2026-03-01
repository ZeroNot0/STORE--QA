import { useState } from 'react'
import * as XLSX from 'xlsx'

const REQUIRED_COLUMNS = [
  '帖子主题',
  '帖子时间',
  '讨论主题',
  '内容标签',
  '发言用户',
  '发言内容'
]

type AnyRow = Record<string, any>

type PostRow = {
  帖子时间: string
  帖子主题: string
  回帖数: number
  帖子讨论内容: string
  内容标签: string
}

type TagRow = {
  内容标签名: string
  讨论帖数: number
  占比: string
}

type UserRow = {
  用户名: string
  发帖数: number
  回帖数: number
  发言字数: number
}

type MergedRow = AnyRow & {
  帖子回复: string
  帖子回复内容: string
}

function normalizeStr(s: any): string | null {
  if (s == null) return null
  const v = String(s).trim()
  return v ? v : null
}

function uniqJoin(values: any[], sep = '；'): string {
  const items: string[] = []
  const seen = new Set<string>()
  values.forEach((v) => {
    const sv = normalizeStr(v)
    if (!sv || seen.has(sv)) return
    seen.add(sv)
    items.push(sv)
  })
  return items.join(sep)
}

function splitTags(value: any): string[] {
  if (value == null) return []
  const text = String(value).trim()
  if (!text) return []
  const bracket = text.match(/【([^】]+)】/g)
  let parts: string[] = []
  if (bracket && bracket.length > 0) {
    parts = bracket.map((s) => s.replace(/[【】]/g, ''))
  } else {
    parts = text.split(/[；;、,，|/]+/)
  }
  const tags: string[] = []
  const seen = new Set<string>()
  parts.forEach((p) => {
    const t = p.trim()
    if (!t || seen.has(t)) return
    seen.add(t)
    tags.push(t)
  })
  return tags
}

function countChars(value: any): number {
  if (value == null) return 0
  const text = String(value).replace(/\s+/g, '')
  return text.length
}

function normalizeUserName(value: any): string {
  return String(value || '').trim()
}

function hasUser(name: string, target: string): boolean {
  if (!name) return false
  if (target === 'akira') return name.toLowerCase().includes('akira')
  return name.includes(target)
}

function buildMergedTable(data: AnyRow[]): MergedRow[] {
  const map = new Map<string, AnyRow[]>()
  data.forEach((row) => {
    const postTime = normalizeStr(row['帖子时间']) || ''
    const postTitle = normalizeStr(row['帖子主题']) || ''
    const key = `${postTime}||${postTitle}`
    if (!map.has(key)) map.set(key, [])
    map.get(key)!.push(row)
  })

  const merged: MergedRow[] = []
  map.forEach((rows) => {
    const hasAkira = rows.some((r) => hasUser(normalizeUserName(r['发言用户']), 'akira'))
    const hasEiren = rows.some((r) => hasUser(normalizeUserName(r['发言用户']), 'エイレーン'))
    const noReply = !hasAkira && !hasEiren
    const groupLabel = noReply ? '未回复' : (hasAkira && hasEiren ? 'akira/エイレーン' : (hasEiren ? 'エイレーン' : 'akira'))

    rows.forEach((r) => {
      const name = normalizeUserName(r['发言用户'])
      let replyContent = ''
      if (!noReply && hasUser(name, 'エイレーン')) {
        replyContent = normalizeStr(r['发言内容']) || ''
      } else if (!noReply && hasUser(name, 'akira')) {
        replyContent = normalizeStr(r['发言内容']) || ''
      }
      const baseRow = { ...r }
      delete baseRow.__row_index
      merged.push({
        ...baseRow,
        帖子回复: groupLabel,
        帖子回复内容: replyContent
      })
    })
  })

  return merged
}

function baseName(path: string): string {
  const parts = path.split(/[\\/]/)
  return parts[parts.length - 1] || path
}

function readSheetRows(buffer: ArrayBuffer, filePath: string): AnyRow[] {
  const ext = filePath.toLowerCase()
  if (ext.endsWith('.csv')) {
    const text = decodeCsv(buffer)
    const wb = XLSX.read(text, { type: 'string' })
    const sheet = wb.Sheets[wb.SheetNames[0]]
    return XLSX.utils.sheet_to_json(sheet, { defval: null }) as AnyRow[]
  }
  const wb = XLSX.read(buffer, { type: 'array' })
  const sheet = wb.Sheets[wb.SheetNames[0]]
  return XLSX.utils.sheet_to_json(sheet, { defval: null }) as AnyRow[]
}

function decodeCsv(buffer: ArrayBuffer): string {
  const tryDecode = (enc: string) => {
    try {
      return new TextDecoder(enc).decode(buffer)
    } catch {
      return null
    }
  }
  return (
    tryDecode('utf-8') ||
    tryDecode('gbk') ||
    tryDecode('gb18030') ||
    new TextDecoder().decode(buffer)
  )
}

function buildPostTable(data: AnyRow[]): PostRow[] {
  const map = new Map<string, { 帖子时间: string; 帖子主题: string; rows: AnyRow[] }>()
  data.forEach((row) => {
    const postTime = normalizeStr(row['帖子时间']) || ''
    const postTitle = normalizeStr(row['帖子主题']) || ''
    const key = `${postTime}||${postTitle}`
    if (!map.has(key)) {
      map.set(key, { 帖子时间: postTime, 帖子主题: postTitle, rows: [] })
    }
    map.get(key)!.rows.push(row)
  })

  const postTable: PostRow[] = Array.from(map.values()).map((g) => {
    const discussion = uniqJoin(g.rows.map((r) => r['讨论主题']))
    const tags = uniqJoin(g.rows.map((r) => r['内容标签']))
    return {
      帖子时间: g.帖子时间,
      帖子主题: g.帖子主题,
      回帖数: g.rows.length,
      帖子讨论内容: discussion,
      内容标签: tags
    }
  })

  postTable.sort((a, b) => {
    const t = String(a.帖子时间 || '').localeCompare(String(b.帖子时间 || ''), 'zh-CN')
    if (t !== 0) return t
    return String(a.帖子主题 || '').localeCompare(String(b.帖子主题 || ''), 'zh-CN')
  })

  return postTable
}

function buildTagTable(postTable: PostRow[]): TagRow[] {
  const counts = new Map<string, number>()
  postTable.forEach((row) => {
    const tags = splitTags(row.内容标签)
    tags.forEach((t) => counts.set(t, (counts.get(t) || 0) + 1))
  })
  const totalPosts = postTable.length || 1
  const list: TagRow[] = Array.from(counts.entries()).map(([name, count]) => {
    const pct = ((count / totalPosts) * 100).toFixed(1) + '%'
    return {
      内容标签名: name,
      讨论帖数: count,
      占比: pct
    }
  })
  list.sort((a, b) => {
    if (b.讨论帖数 !== a.讨论帖数) return b.讨论帖数 - a.讨论帖数
    return String(a.内容标签名).localeCompare(String(b.内容标签名), 'zh-CN')
  })
  return list
}

function buildUserTable(data: AnyRow[]): UserRow[] {
  const postCounts = new Map<string, number>()
  const replyCounts = new Map<string, number>()
  const charCounts = new Map<string, number>()

  data.forEach((row) => {
    const user = normalizeStr(row['发言用户']) || ''
    const isPost = Number(row['__row_index']) === 0
    const chars = countChars(row['发言内容'])

    if (isPost) postCounts.set(user, (postCounts.get(user) || 0) + 1)
    else replyCounts.set(user, (replyCounts.get(user) || 0) + 1)
    charCounts.set(user, (charCounts.get(user) || 0) + chars)
  })

  const users = new Set<string>([...postCounts.keys(), ...replyCounts.keys(), ...charCounts.keys()])
  const list: UserRow[] = Array.from(users.values()).map((u) => ({
    用户名: u,
    发帖数: postCounts.get(u) || 0,
    回帖数: replyCounts.get(u) || 0,
    发言字数: charCounts.get(u) || 0
  }))

  list.sort((a, b) => {
    if (b.发言字数 !== a.发言字数) return b.发言字数 - a.发言字数
    if (b.发帖数 !== a.发帖数) return b.发帖数 - a.发帖数
    if (b.回帖数 !== a.回帖数) return b.回帖数 - a.回帖数
    return String(a.用户名).localeCompare(String(b.用户名), 'zh-CN')
  })

  return list
}

function DataTable({ title, columns, rows, wrapColumns = [] }: { title: string; columns: string[]; rows: AnyRow[]; wrapColumns?: string[] }) {
  return (
    <div className="rounded border border-slate-600 bg-slate-800 overflow-auto">
      <div className="px-3 py-2 text-xs font-semibold text-slate-400 border-b border-slate-600 bg-slate-800/70 sticky top-0">
        {title}
      </div>
      <table className="w-full text-left border-collapse text-xs">
        <thead className="sticky top-[28px] bg-slate-700 text-slate-300 z-10">
          <tr>
            {columns.map((c) => (
              <th key={c} className="px-2 py-1.5 border-b border-slate-600 whitespace-nowrap">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td className="px-2 py-2 text-slate-500" colSpan={columns.length}>
                暂无数据
              </td>
            </tr>
          ) : (
            rows.map((r, i) => (
              <tr key={i} className="border-b border-slate-700/50">
                {columns.map((c) => (
                  <td
                    key={c}
                    className={`px-2 py-1 align-top text-slate-200 ${wrapColumns.includes(c) ? 'whitespace-pre-wrap' : 'whitespace-nowrap'}`}
                  >
                    {r[c] != null && r[c] !== '' ? String(r[c]) : '—'}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  )
}

export default function DataAnalysisPanel() {
  const [inputDir, setInputDir] = useState('')
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [postTable, setPostTable] = useState<PostRow[]>([])
  const [tagTable, setTagTable] = useState<TagRow[]>([])
  const [userTable, setUserTable] = useState<UserRow[]>([])
  const [mergedTable, setMergedTable] = useState<MergedRow[]>([])
  const [fileCount, setFileCount] = useState(0)

  const parseInputMeta = (pathStr: string) => {
    const clean = String(pathStr || '').replace(/\\/g, '/').replace(/\/+$/g, '')
    if (!clean) return { range: '', board: '' }
    const parts = clean.split('/')
    const range = parts[parts.length - 1] || ''
    const board = parts[parts.length - 2] || ''
    return { range, board }
  }

  const chooseFolder = async () => {
    const dir = await window.electronAPI?.selectFolder?.()
    if (dir) setInputDir(dir)
  }

  const analyze = async () => {
    if (!inputDir.trim()) {
      setError('请先选择文件夹路径')
      return
    }
    setError('')
    setStatus('读取文件中…')
    try {
      const files = await window.electronAPI?.readDirFiles?.(inputDir)
      if (!files || files.length === 0) {
        const subfolders = await window.electronAPI?.listSubfolders?.(inputDir)
        if (!subfolders || subfolders.length === 0) {
          setError('未找到表格文件或周目录（xlsx/xls/xlsm/csv）')
          setStatus('')
          return
        }

        setStatus('检测到多周目录，分析中…')
        const boardName = parseInputMeta(inputDir).board || baseName(inputDir)
        const weeks: Array<{ weekName: string; postTable: AnyRow[]; tagTable: AnyRow[]; userTable: AnyRow[]; mergedTable: AnyRow[] }> = []
        let totalFiles = 0
        for (const weekPath of subfolders) {
          const weekFiles = await window.electronAPI?.readDirFiles?.(weekPath)
          if (!weekFiles || weekFiles.length === 0) continue
          totalFiles += weekFiles.length
          const allRows: AnyRow[] = []
          for (const f of weekFiles) {
            const buffer = await window.electronAPI?.readFileBuffer?.(f)
            if (!buffer) continue
            const rows = readSheetRows(buffer, f)
            rows.forEach((row, idx) => {
              REQUIRED_COLUMNS.forEach((col) => {
                if (!(col in row)) row[col] = null
              })
              row['__source'] = baseName(f)
              row['__row_index'] = idx
              allRows.push(row)
            })
          }
          if (allRows.length === 0) continue
          const post = buildPostTable(allRows)
          const tag = buildTagTable(post)
          const user = buildUserTable(allRows)
          const merged = buildMergedTable(allRows)
          weeks.push({
            weekName: baseName(weekPath),
            postTable: post,
            tagTable: tag,
            userTable: user,
            mergedTable: merged
          })
        }

        if (weeks.length === 0) {
          setError('未读取到有效周数据')
          setStatus('')
          return
        }

        setFileCount(totalFiles)
        const outputDir = await window.electronAPI?.selectFolder?.()
        if (!outputDir) {
          setStatus('')
          return
        }
        const res = await window.electronAPI?.exportMultiweekZip?.({
          outputDir,
          boardName,
          weeks
        })
        if (!res?.ok) {
          setError(res?.error || '导出失败')
          setStatus('')
          return
        }
        setStatus('已导出多周统计')
        setTimeout(() => setStatus(''), 2000)
        return
      }

      setFileCount(files.length)
      const allRows: AnyRow[] = []
      for (const f of files) {
        const buffer = await window.electronAPI?.readFileBuffer?.(f)
        if (!buffer) continue
        const rows = readSheetRows(buffer, f)
        rows.forEach((row, idx) => {
          REQUIRED_COLUMNS.forEach((col) => {
            if (!(col in row)) row[col] = null
          })
          row['__source'] = baseName(f)
          row['__row_index'] = idx
          allRows.push(row)
        })
      }

      if (allRows.length === 0) {
        setError('未读取到有效数据')
        setStatus('')
        return
      }

      setStatus('分析中…')
      const post = buildPostTable(allRows)
      const tag = buildTagTable(post)
      const user = buildUserTable(allRows)
      const merged = buildMergedTable(allRows)
      setPostTable(post)
      setTagTable(tag)
      setUserTable(user)
      setMergedTable(merged)
      setStatus('分析完成')
      setTimeout(() => setStatus(''), 2000)
    } catch (e: any) {
      setError(e?.message || '分析失败')
      setStatus('')
    }
  }

  const exportTables = async () => {
    if (postTable.length === 0 && tagTable.length === 0 && userTable.length === 0) {
      setError('请先完成分析')
      return
    }
    const dir = await window.electronAPI?.selectFolder?.()
    if (!dir) return
    setError('')
    setStatus('导出中…')
    const res = await window.electronAPI?.exportAnalysisTables?.({
      outputDir: dir,
      postTable,
      tagTable,
      userTable
    })
    if (!res?.ok) {
      setError(res?.error || '导出失败')
      setStatus('')
      return
    }
    setStatus('已导出')
    setTimeout(() => setStatus(''), 2000)
  }

  const exportMerged = async () => {
    if (mergedTable.length === 0) {
      setError('请先完成分析')
      return
    }
    const dir = await window.electronAPI?.selectFolder?.()
    if (!dir) return
    setError('')
    setStatus('导出中…')
    const res = await window.electronAPI?.exportMergedTable?.({
      outputDir: dir,
      rows: mergedTable
    })
    if (!res?.ok) {
      setError(res?.error || '导出失败')
      setStatus('')
      return
    }
    setStatus('已导出')
    setTimeout(() => setStatus(''), 2000)
  }

  const meta = parseInputMeta(inputDir)
  const postStats = meta.range || meta.board
    ? `${meta.range} ${meta.board}板块共${postTable.length}个帖子`
    : `共${postTable.length}个帖子`
  const tagStats = meta.range || meta.board
    ? `${meta.range} ${meta.board}板块共${tagTable.length}个标签`
    : `共${tagTable.length}个标签`
  const userStats = meta.range || meta.board
    ? `${meta.range} ${meta.board}板块共${userTable.length}个用户`
    : `共${userTable.length}个用户`

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-slate-900 text-slate-200 text-sm">
      <div className="p-4 border-b border-slate-700 bg-slate-800">
        <div className="text-slate-400 text-xs mb-2 font-semibold">数据分析</div>
        <div className="flex items-center gap-2 mb-2">
          <input
            type="text"
            value={inputDir}
            onChange={(e) => setInputDir(e.target.value)}
            placeholder="选择文件夹路径（时间段文件-各个帖子标文件）"
            className="flex-1 rounded bg-slate-900 border border-slate-600 px-2 py-1 text-slate-200 placeholder-slate-500 focus:ring-1 focus:ring-cyan-500 text-xs"
          />
          <button
            type="button"
            onClick={chooseFolder}
            className="px-3 py-1.5 rounded bg-slate-700 hover:bg-slate-600 text-white transition text-xs"
          >
            选择文件夹
          </button>
          <button
            type="button"
            onClick={analyze}
            className="px-3 py-1.5 rounded bg-cyan-600 hover:bg-cyan-500 text-white transition text-xs"
          >
            开始分析
          </button>
          <button
            type="button"
            onClick={exportTables}
            className="px-3 py-1.5 rounded bg-amber-600 hover:bg-amber-500 text-white transition text-xs"
          >
            一键导出三表
          </button>
          <button
            type="button"
            onClick={exportMerged}
            className="px-3 py-1.5 rounded bg-indigo-600 hover:bg-indigo-500 text-white transition text-xs"
          >
            导出原始整合表
          </button>
        </div>
        <div className="text-slate-500 text-xs">支持 xlsx / xls / xlsm / csv。当前文件数：{fileCount}</div>
        {status && <div className="text-amber-400 text-xs mt-1">{status}</div>}
        {error && <div className="text-red-400 text-xs mt-1">{error}</div>}
      </div>

      <div className="flex-1 overflow-auto p-4 grid grid-cols-1 gap-4">
        <DataTable
          title="帖子维度"
          columns={['帖子时间', '帖子主题', '回帖数', '帖子讨论内容', '内容标签']}
          rows={postTable as AnyRow[]}
          wrapColumns={['帖子讨论内容']}
        />
        <div className="text-slate-500 text-xs -mt-2">{postStats}</div>
        <DataTable
          title="标签维度"
          columns={['内容标签名', '讨论帖数', '占比']}
          rows={tagTable as AnyRow[]}
        />
        <div className="text-slate-500 text-xs -mt-2">{tagStats}</div>
        <DataTable
          title="用户维度"
          columns={['用户名', '发帖数', '回帖数', '发言字数']}
          rows={userTable as AnyRow[]}
        />
        <div className="text-slate-500 text-xs -mt-2">{userStats}</div>
        <div className="text-slate-400 text-xs">原始整合表行数：{mergedTable.length}</div>
      </div>
    </div>
  )
}
