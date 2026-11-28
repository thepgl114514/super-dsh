/**
 * Pure helpers for Super DSH.
 *
 * Everything in this file is deterministic and side-effect free. It is used by
 * the Host indexer, the tests, and (through the Host API) the console. Keeping
 * this module free of Cordis imports makes the compression contract auditable.
 */

import { createHash } from 'node:crypto'

export const INDEX_VERSION = 1
export const SHELL_TOOL_NAMES = new Set([
  'pwsh', 'super_shell', 'powershell', 'bash', 'shell', 'terminal', 'job_output',
])

const DEFAULT_LIMITS = {
  user: 5000,
  assistant: 5500,
  toolResult: 900,
  command: 2400,
  chapterChars: 14000,
}

/** Hash arbitrary text into a short stable id. */
export function hashText(value) {
  return createHash('sha256').update(String(value)).digest('hex').slice(0, 16)
}

/** Clamp a string without splitting a surrogate pair. */
export function clip(value, max) {
  const text = String(value ?? '')
  if (!Number.isFinite(max) || max <= 0 || text.length <= max) return text
  let end = Math.max(0, Math.floor(max))
  const code = text.charCodeAt(end - 1)
  if (code >= 0xd800 && code <= 0xdbff) end -= 1
  return text.slice(0, end)
}

/** Collapse a value to one display line. */
export function oneLine(value, max = 160) {
  const text = String(value ?? '').replace(/\s+/gu, ' ').trim()
  return clip(text, max)
}

/** Extract readable blocks from a content array. */
export function contentText(content, blockTypes = ['text']) {
  if (!Array.isArray(content)) return ''
  const out = []
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    if (block.type === 'text' && blockTypes.includes('text') && typeof block.text === 'string') {
      out.push(block.text)
    }
  }
  return out.join('\n').trim()
}

/** Read the canonical event bag regardless of whether the payload nests `message`. */
export function eventMessageData(event) {
  const data = event && typeof event === 'object' ? event.data : undefined
  if (!data || typeof data !== 'object') return undefined
  if (data.message && typeof data.message === 'object') return data.message
  return data
}

function sourceKind(event) {
  const data = event && typeof event === 'object' ? event.data : undefined
  return data && data.source && typeof data.source === 'object' ? String(data.source.kind ?? '') : ''
}

function parseArguments(raw) {
  if (raw && typeof raw === 'object') return raw
  if (typeof raw !== 'string' || raw.length === 0) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

/**
 * Turn raw Session events into the pieces a context archive can index.
 * Reasoning, stream chunks, request headers and unknown log-only events are
 * intentionally ignored: they are not part of what the user or model said.
 */
/**
 * Structure-aware tool-result preview. Do not blindly cut the head: keep the
 * first lines, the last lines and any error-looking lines. Long tabular/log
 * output then remains navigable while exact output stays in Session history.
 */
function compressToolText(raw, max) {
  if (raw.length <= max) return raw
  const lines = raw.split('\n')
  if (lines.length < 12) {
    const head = Math.max(40, Math.floor(max * 0.65))
    const tail = Math.max(20, max - head - 40)
    return `${raw.slice(0, head)}\n…[中段省略；原文可用 read 回查]\n${raw.slice(-tail)}`
  }
  const errorLines = lines.filter((line) => /error|fatal|traceback|timeout|failed|assert|exception/i.test(line)).slice(0, 12)
  const headCount = Math.max(4, Math.min(28, Math.floor(lines.length * 0.25)))
  const tailCount = Math.max(4, Math.min(18, Math.floor(lines.length * 0.2)))
  const head = lines.slice(0, headCount)
  const tail = lines.slice(-tailCount)
  const middle = lines.slice(headCount, -tailCount)
  const stride = Math.max(1, Math.ceil(middle.length / 8))
  const sampled = middle.filter((_, index) => index % stride === 0).slice(0, 10)
  const seen = new Set()
  const selected = [...head, ...sampled, ...tail, ...errorLines].filter((line) => {
    if (seen.has(line)) return false
    seen.add(line)
    return true
  })
  let out = selected.join('\n')
  if (out.length > max) out = out.slice(0, max - 60)
  return `${out}\n…[已按头/尾/错误行/等距采样压缩；原文可用 read 回查]`
}

export function extractComponents(events, options = {}) {
  const limits = { ...DEFAULT_LIMITS, ...(options ?? {}) }
  const toolPreview = Math.max(160, Number(options?.toolPreview) || 360)
  const components = []
  let turn = 0
  let step = 0
  const list = Array.isArray(events) ? events : []
  // Compaction appends replacement events instead of deleting history. A
  // replacement's shadowed range must not be indexed as if it were still live.
  const shadowed = new Set()
  for (const event of list) {
    const op = event && typeof event === 'object' ? event.surfaceOp : undefined
    if (op && typeof op === 'object' && op.op === 'replace') {
      const start = Number(op.startSeq)
      const end = Number(op.endSeq)
      if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
        for (let seq = start; seq <= end; seq += 1) shadowed.add(seq)
      }
    }
  }
  for (const event of list) {
    if (!event || typeof event !== 'object') continue
    if (shadowed.has(Number(event.seq))) continue
    if (event.type === 'turn/start') {
      turn = Number(event.data?.turn ?? turn) || turn
      step = 0
      continue
    }
    if (event.type === 'step/start') {
      step = Number(event.data?.step ?? step) || step
      continue
    }
    if (event.type === 'user/message') {
      const data = event.data ?? {}
      const kind = sourceKind(event)
      // Generated context, goal rounds, approval notices and inbox splices are
      // real history but not the human project narrative. Keep the index about
      // the user's own prompts and the assistant's answers.
      if (kind !== 'user') continue
      const text = contentText(data.content)
      if (!text) continue
      components.push({
        kind: 'user', seq: event.seq, turn: Number(data.turn ?? turn) || turn,
        step: Number(data.step ?? step) || step, text: clip(text, limits.user),
      })
      continue
    }
    if (event.type === 'assistant/message') {
      const data = event.data ?? {}
      const message = data.message ?? {}
      const text = contentText(message.content)
      if (!text) continue
      components.push({
        kind: 'assistant', seq: event.seq, turn: Number(data.turn ?? turn) || turn,
        step: Number(data.step ?? step) || step, text: clip(text, limits.assistant),
      })
      continue
    }
    if (event.type === 'tool/call') {
      const data = event.data ?? {}
      const name = String(data.name ?? 'tool')
      const args = parseArguments(data.arguments)
      const command = typeof args.command === 'string' ? args.command
        : typeof args.cmd === 'string' ? args.cmd
          : typeof args.code === 'string' ? args.code : ''
      // A write/edit call can carry an entire file in `arguments`. Never index
      // that payload as prose: the command is enough, and the tool result is
      // separately reduced to a short preview.
      const label = typeof args.description === 'string' ? args.description
        : typeof args.file_path === 'string' ? args.file_path
          : typeof args.path === 'string' ? args.path
            : typeof args.query === 'string' ? args.query
              : Object.keys(args).length > 0 ? Object.keys(args).slice(0, 5).join(', ') : ''
      const text = command || `${name}${label ? `: ${oneLine(label, 180)}` : ''}`
      if (!text) continue
      components.push({
        kind: 'tool-call', seq: event.seq, turn: Number(data.turn ?? turn) || turn,
        step: Number(data.step ?? step) || step, name,
        command: command ? clip(command, limits.command) : '',
        text: clip(text, limits.command),
        isShell: SHELL_TOOL_NAMES.has(name) || command.length > 0,
      })
      continue
    }
    if (event.type === 'tool/result') {
      const data = event.data ?? {}
      const message = data.message ?? {}
      const raw = contentText(message.content)
      if (!raw) continue
      const isError = message.isError === true || data.isError === true
      // Large successful tool output is context noise for a summary; exact
      // output remains available through `read`. Errors get a larger preview.
      const text = isError ? clip(raw, 1800) : compressToolText(raw, toolPreview)
      components.push({
        kind: 'tool-result', seq: event.seq, turn: Number(data.turn ?? turn) || turn,
        step: Number(data.step ?? step) || step,
        text,
        isError,
      })
      continue
    }
    if (event.type === 'command/run') {
      const data = event.data ?? {}
      const text = `/${String(data.name ?? '')} ${String(data.args ?? '')}`.trim()
      components.push({
        kind: 'command', seq: event.seq, turn, step, name: String(data.name ?? ''),
        text: clip(text, DEFAULT_LIMITS.command),
      })
    }
  }
  return components
}

/** Render components as a compact, line-addressed transcript. */
export function renderTranscript(components) {
  const lines = []
  for (const part of components) {
    const marker = part.kind === 'user' ? 'U'
      : part.kind === 'assistant' ? 'A'
        : part.kind === 'tool-call' ? 'CMD'
          : part.kind === 'tool-result' ? (part.isError ? 'ERR' : 'OUT')
            : 'SLASH'
    const meta = [part.kind === 'tool-call' ? part.name : '', part.turn ? `t${part.turn}` : '', `#${part.seq}`]
      .filter(Boolean).join(' ')
    lines.push(`[${marker} ${meta}]\n${part.text}`)
  }
  return lines.join('\n\n')
}

/** Split a long component list into chapter-sized, order-preserving sections. */
export function chapterize(components, options = {}) {
  const budget = Math.max(2000, Number(options.chapterChars) || DEFAULT_LIMITS.chapterChars)
  const chapters = []
  let current = []
  let chars = 0
  let lastUserTitle = ''

  const flush = () => {
    if (current.length === 0) return
    const first = current[0]
    const last = current[current.length - 1]
    const text = renderTranscript(current)
    const commands = current
      .filter((part) => part.kind === 'tool-call' && part.isShell && part.command)
      .map((part) => ({ text: part.command, seq: part.seq, tool: part.name }))
    const answers = current
      .filter((part) => part.kind === 'assistant' && part.text.length >= 160)
      .slice(-3)
      .map((part) => ({ quote: clip(part.text, 700), seq: part.seq }))
    const firstUser = current.find((part) => part.kind === 'user')
    const firstAssistant = current.find((part) => part.kind === 'assistant')
    const titleSeed = firstUser?.text || lastUserTitle || firstAssistant?.text || `片段 ${chapters.length + 1}`
    chapters.push({
      id: `ch-${String(chapters.length + 1).padStart(2, '0')}`,
      fromSeq: Number(first.seq),
      toSeq: Number(last.seq),
      fromTurn: Number(first.turn) || 0,
      toTurn: Number(last.turn) || 0,
      chars: text.length,
      hash: hashText(text),
      fallbackTitle: oneLine(titleSeed.split(/\r?\n/u)[0], 72),
      text,
      commands: commands.slice(0, 28),
      answers,
    })
    current = []
    chars = 0
  }

  for (const part of Array.isArray(components) ? components : []) {
    if (part.kind === 'user' && part.text) lastUserTitle = part.text
    const size = part.text.length + 48
    // Prefer a user boundary once a chapter is reasonably full.
    if (current.length > 0 && chars + size > budget && (part.kind === 'user' || chars > budget * 0.62)) {
      flush()
    }
    current.push(part)
    chars += size
  }
  flush()
  return chapters
}

/** Extract shell commands without any model call. */
export function extractCommands(components, limit = 80) {
  const seen = new Set()
  const out = []
  for (const part of components) {
    if (part.kind !== 'tool-call' || !part.isShell || !part.command) continue
    const text = oneLine(part.command, 420)
    if (!text || seen.has(text)) continue
    seen.add(text)
    out.push({ text, seq: part.seq, tool: part.name })
    if (out.length >= limit) break
  }
  return out
}

/** Build a useful, zero-cost archive when the model is unavailable. */
export function heuristicChapterSummary(chapter) {
  const paragraphs = String(chapter.text ?? '')
    .split(/\n{2,}/u)
    .map((line) => line.replace(/^\[[^\]]+\]\s*/u, '').trim())
    .filter((line) => line.length > 80)
  const summary = paragraphs.length > 0 ? clip(paragraphs[0], 260) : clip(chapter.text, 260)
  const keyPoints = []
  const candidates = chapter.text.split(/\r?\n/u)
  for (const line of candidates) {
    const clean = line.replace(/^\[[^\]]+\]\s*/u, '').trim()
    if (clean.length >= 12 && !/^\[/u.test(clean)) {
      keyPoints.push(oneLine(clean, 120))
      if (keyPoints.length >= 5) break
    }
  }
  return {
    title: chapter.fallbackTitle,
    summary,
    keyPoints,
    commands: chapter.commands.slice(0, 8).map((item) => ({
      text: item.text,
      why: `第 ${chapter.fromTurn || '?'} 轮执行过的命令`,
    })),
    answers: chapter.answers.slice(0, 2).map((item) => ({
      quote: item.quote,
      why: '本章较长的一段原始回答，保留为可回查证据',
    })),
    mode: 'heuristic',
  }
}

/** Build the project-level fallback from chapter summaries. */
export function heuristicProjectSummary(chapters, title) {
  const chaptersWithSummary = chapters.map((chapter) => ({
    id: chapter.id,
    title: chapter.summary?.title || chapter.title || chapter.fallbackTitle,
    summary: chapter.summary?.summary || '',
  }))
  const keyPoints = chaptersWithSummary.slice(0, 8).map((chapter) => `${chapter.title}：${oneLine(chapter.summary, 90)}`)
  return {
    title: title || chapters[0]?.summary?.title || '未命名项目',
    summary: chaptersWithSummary.length === 0
      ? '暂时没有可整理的对话内容。'
      : `本档案按时间顺序整理了 ${chaptersWithSummary.length} 个章节，包含 ${chaptersWithSummary.map((chapter) => chapter.title).join('、')}。`,
    keyPoints,
    parts: chaptersWithSummary.map((chapter) => ({ name: chapter.title, chapterIds: [chapter.id], summary: chapter.summary })),
    mode: 'heuristic',
  }
}

/** Robustly pull one JSON object out of a model answer. */
export function parseAiJson(text) {
  const raw = String(text ?? '').trim()
  if (!raw) throw new Error('模型返回了空内容')
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/iu)
  const candidates = [fenced ? fenced[1] : raw]
  const first = raw.indexOf('{')
  const last = raw.lastIndexOf('}')
  if (first >= 0 && last > first) candidates.push(raw.slice(first, last + 1))
  for (const candidate of candidates) {
    try {
      const value = JSON.parse(candidate.trim())
      if (value && typeof value === 'object' && !Array.isArray(value)) return value
    } catch {
      // try the next candidate
    }
  }
  throw new Error('模型没有返回合法 JSON')
}

/** Keep only array strings, clipped. */
export function stringList(value, limit = 8, max = 220) {
  if (!Array.isArray(value)) return []
  const out = []
  for (const item of value) {
    const text = oneLine(item, max)
    if (text) out.push(text)
    if (out.length >= limit) break
  }
  return out
}

/**
 * Normalize a model-provided chapter summary against the exact source text.
 * Quotes that do not occur verbatim in the chapter are discarded: a summary
 * may be lossy, but a quoted "important answer" must remain evidence.
 */
export function normalizeChapterSummary(raw, chapter) {
  const title = oneLine(raw?.title, 80) || chapter.fallbackTitle
  const summary = clip(String(raw?.summary ?? '').trim(), 900) || clip(chapter.text, 500)
  const keyPoints = stringList(raw?.keyPoints, 7, 180)
  const commands = []
  const commandSeen = new Set(chapter.commands.map((item) => oneLine(item.text, 420)))
  if (Array.isArray(raw?.commands)) {
    for (const item of raw.commands.slice(0, 12)) {
      const text = typeof item === 'string' ? item : item?.text
      const why = typeof item === 'string' ? '' : item?.why
      const clean = oneLine(text, 420)
      if (!clean) continue
      if (commandSeen.size > 0 && ![...commandSeen].some((known) => known.includes(clean.slice(0, 60)))) continue
      commands.push({ text: clean, why: oneLine(why, 160) })
    }
  }
  if (commands.length === 0) {
    for (const item of chapter.commands.slice(0, 8)) commands.push({ text: item.text, why: '从原始工具调用中提取' })
  }
  const answers = []
  if (Array.isArray(raw?.answers)) {
    for (const item of raw.answers.slice(0, 6)) {
      const quote = typeof item === 'string' ? item : item?.quote
      const why = typeof item === 'string' ? '' : item?.why
      const clean = String(quote ?? '').trim()
      if (clean.length < 12) continue
      const exact = clip(clean, 500)
      if (!chapter.text.includes(exact)) continue
      answers.push({ quote: exact, why: oneLine(why, 160) })
    }
  }
  if (answers.length === 0) {
    for (const item of chapter.answers.slice(0, 2)) answers.push({ quote: item.quote, why: '原文较长且信息密度较高的回答' })
  }
  return { title, summary, keyPoints, commands, answers, mode: 'ai' }
}

/** Normalize the project summary. */
export function normalizeProjectSummary(raw, chapters, fallbackTitle) {
  const validIds = new Set(chapters.map((chapter) => chapter.id))
  const parts = []
  if (Array.isArray(raw?.parts)) {
    for (const part of raw.parts.slice(0, 16)) {
      const name = oneLine(part?.name, 80)
      const ids = Array.isArray(part?.chapterIds) ? part.chapterIds.filter((id) => validIds.has(id)) : []
      if (!name || ids.length === 0) continue
      parts.push({ name, chapterIds: ids, summary: clip(String(part?.summary ?? ''), 500) })
    }
  }
  if (parts.length === 0) {
    for (const chapter of chapters) {
      parts.push({
        name: chapter.summary?.title || chapter.title || chapter.fallbackTitle,
        chapterIds: [chapter.id],
        summary: chapter.summary?.summary ?? '',
      })
    }
  }
  return {
    title: oneLine(raw?.title, 100) || fallbackTitle || chapters[0]?.summary?.title || '未命名项目',
    summary: clip(String(raw?.summary ?? '').trim(), 1400) || `共 ${chapters.length} 章。`,
    keyPoints: stringList(raw?.keyPoints, 10, 220),
    parts,
    mode: 'ai',
  }
}

/** Price one call in USD using a per-million-token table. */
export function callCost(record, pricing) {
  const table = pricing && typeof pricing === 'object' ? pricing : {}
  const modelKey = `${record.provider}/${record.model}`
  const price = table[modelKey] || table[record.model] || table['*'] || null
  if (!price) return { usd: 0, priced: false }
  const inRate = Number(price.input) || 0
  const cacheRate = Number(price.cacheRead ?? price.input) || 0
  const writeRate = Number(price.cacheWrite ?? price.input) || 0
  const outRate = Number(price.output) || 0
  const usd = (Number(record.input) || 0) * inRate / 1e6
    + (Number(record.cacheRead) || 0) * cacheRate / 1e6
    + (Number(record.cacheWrite) || 0) * writeRate / 1e6
    + (Number(record.output) || 0) * outRate / 1e6
  return { usd, priced: true }
}

/** Human-readable chapter index for prompts and tools. */
export function chapterToc(chapters) {
  return (Array.isArray(chapters) ? chapters : []).map((chapter) => ({
    id: chapter.id,
    title: chapter.summary?.title || chapter.title || chapter.fallbackTitle,
    turns: chapter.fromTurn === chapter.toTurn ? `T${chapter.fromTurn}` : `T${chapter.fromTurn}-T${chapter.toTurn}`,
    chars: chapter.chars,
    summary: chapter.summary?.summary || '',
  }))
}
