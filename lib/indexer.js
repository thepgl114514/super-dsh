/**
 * The Super DSH context archive.
 *
 * The archive is a derived cache over the Session log. It never replaces the
 * log: every summary points at a seq range, and the `read` action reconstructs
 * exact text from the source. AI writes the catalog; deterministic code writes
 * the fallback, extracts commands, validates quotes, and enforces budgets.
 */

import crypto from 'node:crypto'
import {
  chapterToc, chapterize, clip, extractCommands, extractComponents,
  hashText, heuristicChapterSummary, heuristicProjectSummary, oneLine,
  normalizeChapterSummary, normalizeProjectSummary, parseAiJson,
  renderTranscript,
} from './core.js'
import { firstUserText, titleFromEvents } from './source.js'
import { cloneJson, localDateKey } from './store.js'

const DEFAULT_INDEX_OPTIONS = {
  chapterChars: 26000,
  maxSessionChars: 700000,
  maxChapterCalls: 6,
  autoIndex: true,
  autoIndexMinNewChars: 1800,
  dailyBudgetUsd: 2,
  indexModel: '',
  maxGroupMembers: 10,
  contextCardMode: 'minimal',
  indexReasoningEffort: 'low',
  toolOutputPreview: 400,
  readLimit: 12000,
  maxContextTokens: 0,
  maxOutputTokens: 0,
  maxConcurrency: 0,
}

const ARCHIVE_PROMPT = `你是 Super DSH 的“上下文档案员”。你的工作不是改写项目，而是把一段真实的对话记录压缩成可导航的档案，让另一个 AI 在不重读全文的情况下快速决定读哪一章。

请严格只输出一个 JSON 对象，不要 Markdown 围栏，不要解释。字段：
{
  "title": "本章的短标题，不超过 24 个汉字/字符",
  "summary": "120-260 字的本章摘要，说明用户目标、实际做了什么、结果如何",
  "keyPoints": ["3-6 条关键事实，每条不超过 60 字"],
  "commands": [{"text": "从 [CMD] 行逐字摘取的一条命令", "why": "为什么重要"}],
  "answers": [{"quote": "从 [A] 行逐字摘取的原文片段（12-300 字）", "why": "为什么这是重要回答"}]
}

硬性规则：
1. 只使用给定原文，不补充未出现的事实。
2. commands 和 answers 必须能在原文中逐字找到；找不到就不要写。
3. 优先保留：用户明确要求、关键决策、踩坑与修复、可复现命令、最终交付结果。
4. 不要保留 API Key、密码、令牌、Cookie；遇到时写成 [已脱敏]。
5. 如果本章主要是寒暄或重复，summary 可以很短，keyPoints 可以为空数组。

本章原文（带 [U]/[A]/[CMD]/[OUT]/[ERR] 行号）：
`

const PROJECT_PROMPT = `你是 Super DSH 的项目档案员。下面是一组按时间排序的章节摘要。请把整个项目压缩成一份可长期保存的“全文摘要 + 目录”。

严格只输出一个 JSON 对象，不要 Markdown 围栏，不要解释：
{
  "title": "项目短标题，不超过 30 字",
  "summary": "250-500 字的全文摘要：项目是什么、为什么做、最终做到哪一步、关键设计取舍、未完成事项",
  "keyPoints": ["5-10 条全项目关键点，每条不超过 80 字"],
  "parts": [{"name": "项目部分名称", "chapterIds": ["ch-01"], "summary": "这一部分的一句话说明"}]
}

规则：
1. 只依据章节摘要，不虚构。
2. 把章节按主题归并为 2-6 个“部分”；每个章节至少出现在一个部分里。
3. 优先保留最终结论、重要命令、失败原因、下一步。
4. 不要保留密钥；遇到时写 [已脱敏]。

章节摘要：
`

function emptyIndex(sessionId, header, title) {
  return {
    version: 1,
    sessionId,
    title: title || '',
    cwd: String(header?.cwd ?? ''),
    createdAt: Number(header?.createdAt ?? 0),
    updatedAt: Date.now(),
    sourceSeq: -1,
    sourceHash: '',
    sampled: false,
    omittedChars: 0,
    stats: { events: 0, components: 0, chars: 0, chapters: 0, aiCalls: 0 },
    project: {
      title: title || '未命名项目', summary: '', keyPoints: [], parts: [], mode: 'empty',
    },
    chapters: [],
    commands: [],
    answers: [],
    model: '',
    degraded: true,
    lastError: '',
    lastIndexedAt: 0,
  }
}

function manualTitle(events) {
  const explicit = titleFromEvents(events)
  if (explicit) return explicit
  const first = firstUserText(events)
  return first ? oneLine(first.split(/\r?\n/u)[0], 80) : ''
}

function indexComponents(components, maxChars) {
  if (maxChars <= 0) return { components, sampled: false, omittedChars: 0 }
  let total = 0
  for (const part of components) total += part.text.length
  if (total <= maxChars) return { components, sampled: false, omittedChars: 0 }

  // Keep every human prompt, every command, and errors; sample assistant prose
  // and ordinary tool output across the complete timeline. This preserves the
  // project's skeleton when a log is too large to summarize call-by-call.
  const keep = []
  const keepSet = new Set()
  const prose = []
  for (const part of components) {
    if (part.kind === 'user' || part.kind === 'tool-call' || part.kind === 'command' || part.isError) {
      keep.push(part)
      keepSet.add(part)
    } else {
      prose.push(part)
    }
  }
  let keptChars = keep.reduce((sum, part) => sum + part.text.length, 0)
  const proseBudget = Math.max(0, maxChars - keptChars)
  const proseTotal = prose.reduce((sum, part) => sum + part.text.length, 0)
  const ratio = proseTotal > 0 ? Math.min(1, proseBudget / proseTotal) : 0
  const selected = new Set()
  if (ratio >= 0.999) {
    for (const part of prose) selected.add(part)
  } else {
    // Always retain the newest assistant answer: it is the current state.
    const newest = [...prose].reverse().find((part) => part.kind === 'assistant')
    if (newest) selected.add(newest)
    const stride = Math.max(2, Math.ceil(1 / Math.max(0.02, ratio)))
    for (let index = 0; index < prose.length; index += stride) selected.add(prose[index])
  }
  const result = components.filter((part) => keepSet.has(part) || selected.has(part))
  const resultChars = result.reduce((sum, part) => sum + part.text.length, 0)
  return {
    components: result,
    sampled: true,
    omittedChars: Math.max(0, total - resultChars),
  }
}

/** One archive engine per plugin instance. */
export class ContextIndexer {
  constructor({ ctx, store, source, ledger, config, logger = console }) {
    this.ctx = ctx
    this.store = store
    this.source = source
    this.ledger = ledger
    this.config = { ...DEFAULT_INDEX_OPTIONS, ...(config ?? {}) }
    this.logger = logger
    this.indexes = new Map()
    this.groups = []
    this.jobs = new Map()
    this.autoTimers = new Map()
    this.pendingAuto = new Set()
    this.componentCache = new Map()
    this.outputCapCache = new Map()
    this.activeCalls = 0
    this.waiters = []
    this.loaded = false
    this.lastAiError = ''
  }

  setConfig(config) {
    const previousPreview = this.config.toolOutputPreview
    this.config = { ...this.config, ...(config ?? {}) }
    if (config && config.toolOutputPreview !== undefined && config.toolOutputPreview !== previousPreview) {
      this.componentCache.clear()
    }
  }

  async load() {
    if (this.loaded) return this
    const indexes = await this.store.listIndexes()
    for (const index of indexes) if (index?.sessionId) this.indexes.set(String(index.sessionId), index)
    const groups = await this.store.read('groups.json', null)
    this.groups = Array.isArray(groups?.groups) ? groups.groups : []
    this.loaded = true
    return this
  }

  get(sessionId) {
    return this.indexes.get(String(sessionId)) ?? null
  }

  list() {
    return [...this.indexes.values()].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
  }

  async saveGroups() {
    await this.store.write('groups.json', { version: 1, groups: this.groups })
  }

  /** Compact archive card injected into the agent's runtime context. */
  contextCard(sessionId) {
    const index = this.get(sessionId)
    if (!index || !index.project?.summary) return ''
    const mode = this.config.contextCardMode || 'minimal'
    if (mode === 'off') return ''
    if (mode !== 'summary') {
      // A fixed, tiny pointer. It never changes when the archive updates, so it
      // does not invalidate the prompt prefix/cache on every turn.
      return 'Super DSH 分层上下文档案可用。先调用 `super_context action="overview"` 读取全文摘要与目录；只读相关章节，最后才用 `read` 查逐字原文。不要重复读已读章节或反复 refresh。'
    }
    const toc = index.chapters.slice(0, 10).map((chapter) => {
      const title = chapter.summary?.title || chapter.title || chapter.fallbackTitle
      return `${chapter.id} ${title}`
    }).join(' · ')
    const group = this.groupForSession(sessionId)
    const groupLine = group
      ? `关联会话组「${group.name}」：${group.members.length} 个会话；用 super_context action="group" groupId="${group.id}" 读取共享目录。`
      : ''
    return [
      'Super DSH 长期上下文档案已建立。',
      `项目摘要：${clip(index.project.summary, 720)}`,
      index.project.keyPoints?.length ? `关键点：${index.project.keyPoints.slice(0, 5).map((item) => clip(item, 80)).join('；')}` : '',
      `目录：${clip(toc, 500)}${index.chapters.length > 10 ? ` …共 ${index.chapters.length} 章` : ''}`,
      groupLine,
      '读法：先 super_context action="overview"；再 action="toc"；只读相关 action="chapter"；需要逐字证据时 action="read"。',
    ].filter(Boolean).join('\n')
  }

  /** Schedule one auto refresh after a turn ends. */
  scheduleAuto(sessionId, delayMs = 12000) {
    if (!this.config.autoIndex) return
    const id = String(sessionId)
    const previous = this.autoTimers.get(id)
    if (previous) clearTimeout(previous)
    const timer = setTimeout(() => {
      this.autoTimers.delete(id)
      this.pendingAuto.add(id)
      this.refresh(id, { mode: 'auto', reason: 'turn/end' })
        .catch((error) => this.logger.warn?.(`super-dsh: auto index failed for ${id}: ${String(error?.message ?? error)}`))
        .finally(() => this.pendingAuto.delete(id))
    }, Math.max(2000, Number(delayMs) || 12000))
    timer.unref?.()
    this.autoTimers.set(id, timer)
  }

  cancelAuto(sessionId) {
    const timer = this.autoTimers.get(String(sessionId))
    if (timer) clearTimeout(timer)
    this.autoTimers.delete(String(sessionId))
  }

  hasBudget() {
    // Budget feature removed by product request: the plugin never silently
    // stops indexing because of a spend ceiling. User-selected output/context/
    // concurrency limits are the only caps.
    return true
  }

  effectiveMaxChars() {
    const tokens = Number(this.config.maxContextTokens) || 0
    if (tokens > 0) return Math.max(20000, Math.floor(tokens * 2.6))
    return Math.max(20000, Number(this.config.maxSessionChars) || 700000)
  }

  async #acquireCallSlot() {
    const limit = Math.max(0, Number(this.config.maxConcurrency) || 0)
    if (limit === 0) return () => {}
    if (this.activeCalls < limit) {
      this.activeCalls += 1
      return () => this.#releaseCallSlot()
    }
    await new Promise((resolve) => this.waiters.push(resolve))
    this.activeCalls += 1
    return () => this.#releaseCallSlot()
  }

  #releaseCallSlot() {
    this.activeCalls = Math.max(0, this.activeCalls - 1)
    const next = this.waiters.shift()
    if (next) next()
  }

  async #outputCap(route, signal) {
    const configured = Number(this.config.maxOutputTokens) || 0
    if (configured > 0) return configured
    const key = `${route.provider}/${route.model}`
    if (this.outputCapCache.has(key)) return this.outputCapCache.get(key)
    let cap = 0
    try {
      const info = await this.ctx.get?.('llm')?.resolveModelInfo?.(route.provider, route.model, signal)
      cap = Number(info?.maxTokens ?? info?.defaultMaxTokens ?? info?.output?.maxTokens ?? 0) || 0
    } catch {
      cap = 0
    }
    if (!cap) cap = 8192
    this.outputCapCache.set(key, cap)
    return cap
  }

  selectModel() {
    const selection = this.ctx.get?.('agentDefaultModel')?.currentSelection?.() ?? {}
    const configured = String(this.config.indexModel || '').trim()
    let provider = String(selection.provider || 'deepseek-official')
    let model = String(selection.model || 'deepseek-flash')
    if (configured) {
      const slash = configured.indexOf('/')
      if (slash > 0) {
        provider = configured.slice(0, slash)
        model = configured.slice(slash + 1)
      } else {
        model = configured
      }
    }
    return { provider, model }
  }

  /**
   * Call the current model through ctx.llm. The call is tagged with a purpose so
   * the same usage ledger sees it as an auxiliary request and anomaly detection
   * does not confuse it with a user turn.
   */
  async callModel(prompt, options = {}) {
    const route = options.routeOverride ?? this.selectModel()
    const release = await this.#acquireCallSlot()
    try {
      try {
        return await this.#callModelOnce(prompt, { ...options, route })
      } catch (error) {
        const selection = this.ctx.get?.('agentDefaultModel')?.currentSelection?.() ?? {}
        const fallback = { provider: String(selection.provider || ''), model: String(selection.model || '') }
        const canFallback = options.allowFallback !== false
          && fallback.provider && fallback.model
          && (fallback.provider !== route.provider || fallback.model !== route.model)
        if (!canFallback) throw error
        this.logger.warn?.(`super-dsh: index route ${route.provider}/${route.model} failed; falling back to ${fallback.provider}/${fallback.model}: ${String(error?.message ?? error)}`)
        return this.#callModelOnce(prompt, { ...options, route: fallback, allowFallback: false })
      }
    } finally {
      release()
    }
  }

  async #callModelOnce(prompt, { maxTokens = 0, sessionId, signal, label = 'archive', route } = {}) {
    const llm = this.ctx.get?.('llm')
    if (!llm || typeof llm.stream !== 'function') throw new Error('LLM service is not available')
    if (signal?.aborted) throw new Error('archive refresh aborted')
    if (!this.hasBudget()) throw new Error('daily AI budget reached')
    const cap = maxTokens > 0 ? maxTokens : await this.#outputCap(route, signal)
    const messages = [{ role: 'user', content: [{ type: 'text', text: prompt }] }]
    let text = ''
    let finish = null
    const usage = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, reasoning: 0 }
    const baseOptions = {
      provider: route.provider,
      model: route.model,
      messages,
      maxTokens: cap,
      temperature: 0.1,
      purpose: `super-dsh:${label}`,
      ...(sessionId ? { sessionId } : {}),
      ...(signal ? { signal } : {}),
    }
    let stream
    if (typeof llm.prepareCall === 'function') {
      try {
        const prepared = await llm.prepareCall(
          { provider: route.provider, model: route.model },
          signal,
          (controls, info) => {
            const efforts = Array.isArray(info?.reasoning?.efforts)
              ? info.reasoning.efforts.map((effort) => String(effort?.id ?? effort)).filter(Boolean)
              : []
            const wanted = String(this.config.indexReasoningEffort || 'low')
            const effort = efforts.includes(wanted)
              ? wanted
              : efforts.find((id) => id !== 'off') || controls.reasoningEffort
            return {
              ...controls,
              maxTokens: cap,
              temperature: 0.1,
              ...(effort ? { reasoningEffort: effort } : {}),
            }
          },
        )
        stream = prepared.stream({
          ...prepared.config,
          messages,
          purpose: baseOptions.purpose,
          ...(sessionId ? { sessionId } : {}),
          ...(signal ? { signal } : {}),
        })
      } catch (error) {
        this.logger.warn?.(`super-dsh: prepared low-reasoning call failed, using plain stream: ${String(error?.message ?? error)}`)
        stream = llm.stream(baseOptions)
      }
    } else {
      stream = llm.stream(baseOptions)
    }
    for await (const chunk of stream) {
      if (!chunk || typeof chunk !== 'object') continue
      if (chunk.type === 'text-delta') text += String(chunk.text ?? '')
      else if (chunk.type === 'usage' && chunk.usage) {
        usage.input += Number(chunk.usage.inputTokens) || 0
        usage.cacheRead += Number(chunk.usage.cacheReadTokens) || 0
        usage.cacheWrite += Number(chunk.usage.cacheWriteTokens) || 0
        usage.output += Number(chunk.usage.outputTokens) || 0
        usage.reasoning += Number(chunk.usage.reasoningTokens) || 0
      } else if (chunk.type === 'finish') {
        finish = chunk
      }
    }
    if (finish && finish.reason && finish.reason.kind && finish.reason.kind !== 'stop' && finish.reason.kind !== 'completed') {
      const failure = finish.reason.failure ?? finish.reason
      throw new Error(`model finish: ${String(failure?.code ?? finish.reason.kind ?? 'error')} ${String(failure?.message ?? '')}`.trim())
    }
    if (!text.trim()) throw new Error('model returned no text')
    return { text, usage, route }
  }

  async summarizeChapter(chapter, sessionId, signal) {
    // 18k characters is enough for a 120–260-character summary while keeping
    // the input small enough that the model has room to finish its JSON.
    const prompt = `${ARCHIVE_PROMPT}${clip(chapter.text, 18000)}`
    let result
    try {
      result = await this.callModel(prompt, { maxTokens: 0, sessionId, signal, label: 'chapter' })
    } catch (error) {
      if (!String(error?.message ?? error).includes('max-tokens')) throw error
      result = await this.callModel(prompt, { maxTokens: 0, sessionId, signal, label: 'chapter-retry' })
    }
    const raw = parseAiJson(result.text)
    return {
      summary: normalizeChapterSummary(raw, chapter),
      route: result.route,
      usage: result.usage,
    }
  }

  async summarizeProject(chapters, sessionId, previous, signal) {
    const toc = chapters.map((chapter) => {
      const summary = chapter.summary ?? heuristicChapterSummary(chapter)
      return [
        `## ${chapter.id} ${summary.title}`,
        summary.summary,
        summary.keyPoints?.length ? `要点：${summary.keyPoints.join('；')}` : '',
        summary.commands?.length ? `命令：${summary.commands.slice(0, 5).map((item) => item.text).join(' | ')}` : '',
      ].filter(Boolean).join('\n')
    }).join('\n\n')
    const previousBlock = previous?.summary
      ? `\n\n上一版全文摘要（可参考，但以章节摘要为准）：\n${clip(previous.summary, 2000)}`
      : ''
    const prompt = `${PROJECT_PROMPT}${clip(toc, 30000)}${previousBlock}`
    const result = await this.callModel(prompt, { maxTokens: 0, sessionId, signal, label: 'project' })
    const raw = parseAiJson(result.text)
    return {
      project: normalizeProjectSummary(raw, chapters, previous?.title),
      route: result.route,
      usage: result.usage,
    }
  }

  /**
   * Build or refresh one Session archive.
   * @returns {Promise<object>} a concise operation result.
   */
  async refresh(sessionId, { mode = 'auto', signal, reason = 'manual' } = {}) {
    await this.load()
    const id = String(sessionId)
    if (this.jobs.has(id)) return this.jobs.get(id)
    const job = this.#refresh(id, { mode, signal, reason }).finally(() => this.jobs.delete(id))
    this.jobs.set(id, job)
    return job
  }

  async #refresh(id, { mode, signal, reason }) {
    const startedAt = Date.now()
    const source = await this.source.read(id, signal)
    const events = source.events
    // Logs are append-only, so the previous component fold is a valid prefix
    // cache. Only parse the new suffix; a seq mismatch (repair/fork) falls back
    // to a complete parse.
    const cached = this.componentCache.get(id)
    let allComponents
    let totalChars
    const suffixHasReplacement = cached && events.slice(cached.eventCount).some((event) =>
      event?.surfaceOp && typeof event.surfaceOp === 'object' && event.surfaceOp.op === 'replace')
    if (cached && !suffixHasReplacement && events.length >= cached.eventCount && cached.lastSeq === events[cached.eventCount - 1]?.seq) {
      const fresh = extractComponents(events.slice(cached.eventCount), { toolPreview: this.config.toolOutputPreview })
      allComponents = cached.components.concat(fresh)
      totalChars = cached.chars + fresh.reduce((sum, part) => sum + part.text.length, 0)
    } else {
      allComponents = extractComponents(events, { toolPreview: this.config.toolOutputPreview })
      totalChars = allComponents.reduce((sum, part) => sum + part.text.length, 0)
    }
    const lastEventSeq = events.length > 0 ? Number(events[events.length - 1].seq) : -1
    this.componentCache.set(id, {
      eventCount: events.length, lastSeq: lastEventSeq, components: allComponents, chars: totalChars,
    })
    const title = manualTitle(events) || `${oneLine(source.header?.cwd ?? '', 40) || '会话'} ${id.slice(-6)}`
    const existing = this.get(id) ?? emptyIndex(id, source.header, title)
    if (mode === 'auto' && existing.lastIndexedAt > 0) {
      const newChars = totalChars - Number(existing.stats?.chars ?? 0)
      if (newChars < Number(this.config.autoIndexMinNewChars ?? 1800)) {
        return { ok: true, skipped: true, reason: 'below-min-new-chars', newChars, index: existing }
      }
    }
    const selected = indexComponents(allComponents, this.effectiveMaxChars())
    const chapters = chapterize(selected.components, { chapterChars: Number(this.config.chapterChars) || 26000 })
    if (chapters.length === 0) {
      const empty = {
        ...emptyIndex(id, source.header, title),
        sourceSeq: events.length > 0 ? Number(events[events.length - 1].seq) : -1,
        updatedAt: Date.now(),
        lastIndexedAt: Date.now(),
        degraded: false,
      }
      this.indexes.set(id, empty)
      await this.store.writeIndex(empty)
      return { ok: true, index: empty, aiCalls: 0, reason: 'empty-session' }
    }

    const oldByHash = new Map()
    for (const chapter of existing.chapters ?? []) if (chapter.hash) oldByHash.set(chapter.hash, chapter)

    const budgetAvailable = this.hasBudget()
    let aiCalls = 0
    let degraded = !budgetAvailable
    let lastError = budgetAvailable ? '' : 'daily budget reached; heuristic summaries used'
    const maxCalls = Math.max(1, Number(this.config.maxChapterCalls ?? 8))
    const summarized = []
    const aiUsage = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, reasoning: 0 }
    let model = existing.model || ''

    for (let index = 0; index < chapters.length; index += 1) {
      const chapter = chapters[index]
      const reused = oldByHash.get(chapter.hash)
      // An explicit rebuild retries heuristic chapters after a transient model
      // failure; auto refresh keeps them to avoid paying twice for the same
      // content. AI chapters are always reused across refreshes.
      const reusable = reused?.summary && (reused.summary.mode === 'ai' || mode !== 'full')
      if (reusable) {
        summarized.push({ ...chapter, title: reused.title, summary: reused.summary })
        continue
      }
      const isLast = index === chapters.length - 1
      const canCall = !signal?.aborted && budgetAvailable && aiCalls < maxCalls && (mode === 'full' || chapter.chars >= 2500 || isLast)
      if (canCall) {
        try {
          const out = await this.summarizeChapter(chapter, id, signal)
          aiCalls += 1
          model = `${out.route.provider}/${out.route.model}`
          for (const key of Object.keys(aiUsage)) aiUsage[key] += Number(out.usage?.[key]) || 0
          summarized.push({
            ...chapter,
            title: out.summary.title,
            summary: out.summary,
            mode: 'ai',
          })
          continue
        } catch (error) {
          lastError = String(error?.message ?? error)
          degraded = true
          this.logger.warn?.(`super-dsh: chapter summary failed (${chapter.id}): ${lastError}`)
        }
      }
      const fallback = heuristicChapterSummary(chapter)
      summarized.push({ ...chapter, title: fallback.title, summary: fallback, mode: fallback.mode })
    }

    // Chapters that were already summarized but whose boundary did not change
    // are reused above; the project summary is regenerated when any chapter is
    // new, when there is no project summary, or on an explicit rebuild.
    let project = existing.project
    const changed = summarized.some((chapter) => !oldByHash.has(chapter.hash))
      || !project?.summary
      || (mode === 'full' && project.mode !== 'ai')
    if (changed && !signal?.aborted && budgetAvailable && aiCalls < maxCalls + 1) {
      try {
        const out = await this.summarizeProject(summarized, id, existing.project, signal)
        aiCalls += 1
        model = `${out.route.provider}/${out.route.model}`
        for (const key of Object.keys(aiUsage)) aiUsage[key] += Number(out.usage?.[key]) || 0
        project = out.project
      } catch (error) {
        lastError = String(error?.message ?? error)
        degraded = true
        project = heuristicProjectSummary(summarized, title)
      }
    } else if (!project?.summary || changed) {
      project = heuristicProjectSummary(summarized, title)
      degraded = true
    }

    const commands = extractCommands(selected.components, 120)
    const answers = []
    const seenQuotes = new Set()
    for (const chapter of summarized) {
      for (const answer of chapter.summary?.answers ?? []) {
        const quote = String(answer.quote ?? '')
        if (quote.length < 12 || seenQuotes.has(quote)) continue
        seenQuotes.add(quote)
        answers.push({ chapterId: chapter.id, quote, why: answer.why ?? '' })
        if (answers.length >= 40) break
      }
      if (answers.length >= 40) break
    }

    const lastSeq = events.length > 0 ? Number(events[events.length - 1].seq) : -1
    const index = {
      version: 1,
      sessionId: id,
      title: project.title || title,
      cwd: String(source.header?.cwd ?? existing.cwd ?? ''),
      createdAt: Number(source.header?.createdAt ?? existing.createdAt ?? 0),
      updatedAt: Date.now(),
      sourceSeq: lastSeq,
      sourceHash: hashText(events.map((event) => `${event.seq}:${event.type}`).join('|')),
      sampled: selected.sampled,
      omittedChars: selected.omittedChars,
      stats: {
        events: events.length,
        components: allComponents.length,
        chars: totalChars,
        chapters: summarized.length,
        aiCalls,
      },
      project,
      chapters: summarized.map((chapter) => ({
        id: chapter.id,
        fromSeq: chapter.fromSeq,
        toSeq: chapter.toSeq,
        fromTurn: chapter.fromTurn,
        toTurn: chapter.toTurn,
        chars: chapter.chars,
        hash: chapter.hash,
        title: chapter.summary?.title || chapter.title || chapter.fallbackTitle,
        preview: clip(chapter.text, 5000),
        summary: chapter.summary,
      })),
      commands,
      answers,
      model,
      degraded,
      lastError,
      lastIndexedAt: Date.now(),
      durationMs: Date.now() - startedAt,
      date: localDateKey(),
    }
    this.indexes.set(id, index)
    await this.store.writeIndex(index)
    return {
      ok: true,
      index,
      aiCalls,
      usage: aiUsage,
      degraded,
      error: lastError,
      reason,
      durationMs: index.durationMs,
    }
  }

  async ensureIndex(sessionId, options = {}) {
    await this.load()
    const existing = this.get(sessionId)
    if (existing?.project?.summary) return existing
    const result = await this.refresh(sessionId, { mode: 'full', ...options })
    return result.index ?? existing
  }

  overview(sessionId) {
    const index = this.get(sessionId)
    if (!index) {
      return {
        indexed: false, sessionId,
        hint: '该会话还没有 Super DSH 档案。调用 super_context action="refresh" 建立档案，或先看 action="read" 的原文。',
      }
    }
    const archiveChars = String(index.project?.summary ?? '').length
      + String(index.project?.keyPoints?.join('') ?? '').length
      + (index.chapters ?? []).reduce((sum, chapter) => sum
        + String(chapter.summary?.summary ?? '').length
        + String(chapter.summary?.keyPoints?.join('') ?? '').length, 0)
    const fullChars = Number(index.stats?.chars ?? 0)
    const compressionRatio = fullChars > 0 ? Math.max(0, 1 - archiveChars / fullChars) : 0
    return {
      indexed: true,
      sessionId: index.sessionId,
      title: index.title,
      cwd: index.cwd,
      updatedAt: index.updatedAt,
      sourceSeq: index.sourceSeq,
      sampled: index.sampled,
      omittedChars: index.omittedChars,
      stats: index.stats,
      degraded: index.degraded,
      model: index.model,
      project: index.project,
      toc: chapterToc(index.chapters),
      topCommands: index.commands.slice(0, 10).map((item) => ({ ...item, text: clip(item.text, 260) })),
      answerCount: index.answers.length,
      group: this.groupForSession(index.sessionId)?.id ?? null,
      compression: { fullChars, archiveChars, savedChars: Math.max(0, fullChars - archiveChars), ratio: compressionRatio },
    }
  }

  toc(sessionId) {
    const index = this.get(sessionId)
    if (!index) return { indexed: false, sessionId, chapters: [] }
    return {
      indexed: true,
      sessionId,
      title: index.title,
      chapters: index.chapters.map((chapter) => ({
        id: chapter.id,
        title: chapter.summary?.title || chapter.title,
        turns: chapter.fromTurn === chapter.toTurn ? `T${chapter.fromTurn}` : `T${chapter.fromTurn}-T${chapter.toTurn}`,
        seqs: `${chapter.fromSeq}-${chapter.toSeq}`,
        chars: chapter.chars,
        summary: chapter.summary?.summary ?? '',
      })),
    }
  }

  chapter(sessionId, chapterId) {
    const index = this.get(sessionId)
    if (!index) return { indexed: false, sessionId }
    const chapter = index.chapters.find((item) => item.id === chapterId)
    if (!chapter) return { indexed: true, error: `chapter ${chapterId} not found`, available: index.chapters.map((item) => item.id) }
    return {
      indexed: true,
      sessionId,
      chapter: {
        ...chapter,
        preview: chapter.preview,
      },
      guidance: '需要逐字细节时用 super_context action="read" fromSeq/toSeq 读取原始记录；preview 只是可搜索摘录。',
    }
  }

  searchIndex(sessionId, query) {
    const index = this.get(sessionId)
    if (!index) return []
    const needle = String(query ?? '').toLowerCase()
    if (!needle) return []
    const hits = []
    for (const chapter of index.chapters) {
      const haystacks = [
        chapter.title, chapter.summary?.summary ?? '',
        ...(chapter.summary?.keyPoints ?? []),
        ...(chapter.summary?.commands ?? []).map((item) => item.text),
        ...(chapter.summary?.answers ?? []).map((item) => item.quote),
        chapter.preview ?? '',
      ]
      for (const hay of haystacks) {
        const at = String(hay).toLowerCase().indexOf(needle)
        if (at < 0) continue
        hits.push({
          chapterId: chapter.id, title: chapter.title,
          snippet: clip(String(hay).slice(Math.max(0, at - 80), at + 240), 340),
        })
        break
      }
      if (hits.length >= 30) break
    }
    return hits
  }

  async readRange(sessionId, { fromSeq, toSeq, query, offset = 0, limit = 20000 } = {}) {
    const { events } = await this.source.read(sessionId)
    let components = extractComponents(events)
    if (Number.isFinite(Number(fromSeq)) || Number.isFinite(Number(toSeq))) {
      const from = Number.isFinite(Number(fromSeq)) ? Number(fromSeq) : -Infinity
      const to = Number.isFinite(Number(toSeq)) ? Number(toSeq) : Infinity
      components = components.filter((part) => part.seq >= from && part.seq <= to)
    }
    const needle = String(query ?? '').toLowerCase()
    let text = ''
    if (needle) {
      const matched = components.filter((part) => part.text.toLowerCase().includes(needle))
      text = matched.map((part) => {
        const at = part.text.toLowerCase().indexOf(needle)
        return `[${part.kind.toUpperCase()} #${part.seq} T${part.turn}] ...${clip(part.text.slice(Math.max(0, at - 400), at + 800), 1200)}...`
      }).join('\n\n')
    } else {
      text = renderTranscript(components)
    }
    const total = text.length
    const start = Math.max(0, Number(offset) || 0)
    const max = Math.min(50000, Math.max(1000, Number(limit) || Number(this.config.readLimit) || 12000))
    const sliced = text.slice(start, start + max)
    return {
      sessionId,
      totalChars: total,
      offset: start,
      nextOffset: start + sliced.length < total ? start + sliced.length : null,
      truncated: start + sliced.length < total,
      text: sliced,
    }
  }

  groupForSession(sessionId) {
    return this.groups.find((group) => group.members.includes(String(sessionId))) ?? null
  }

  groupView(groupId) {
    const group = this.groups.find((item) => item.id === String(groupId))
    if (!group) return { ok: false, error: `group ${groupId} not found` }
    const members = group.members.map((id) => {
      const index = this.get(id)
      return {
        sessionId: id,
        title: index?.title ?? id,
        indexed: Boolean(index),
        summary: index?.project?.summary ?? '',
        keyPoints: index?.project?.keyPoints ?? [],
        chapters: index?.chapters.length ?? 0,
        updatedAt: index?.updatedAt ?? 0,
      }
    })
    return {
      ok: true,
      group: {
        id: group.id, name: group.name, createdAt: group.createdAt,
        note: group.note ?? '', members,
        sharedSummary: members.filter((member) => member.summary).map((member) => `### ${member.title}\n${member.summary}`).join('\n\n'),
        toc: members.flatMap((member) => (this.get(member.sessionId)?.chapters ?? []).map((chapter) => ({
          sessionId: member.sessionId, sessionTitle: member.title,
          chapterId: chapter.id, title: chapter.summary?.title || chapter.title,
          summary: chapter.summary?.summary ?? '',
        }))),
      },
    }
  }

  listGroups() {
    return this.groups.map((group) => this.groupView(group.id).group)
  }

  async createGroup(name, members, note = '') {
    const clean = String(name ?? '').trim()
    if (!clean) throw new Error('组名不能为空')
    const unique = [...new Set((Array.isArray(members) ? members : []).map(String).filter(Boolean))]
    const max = Math.max(2, Number(this.config.maxGroupMembers ?? 10))
    if (unique.length < 2) throw new Error('Super Agent 至少需要关联 2 个会话')
    if (unique.length > max) throw new Error(`最多关联 ${max} 个会话`)
    const group = {
      id: `grp-${crypto.randomBytes(4).toString('hex')}`,
      name: clean.slice(0, 80),
      note: String(note ?? '').slice(0, 500),
      members: unique,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }
    this.groups.push(group)
    await this.saveGroups()
    return group
  }

  async link(groupId, sessionId) {
    const group = this.groups.find((item) => item.id === groupId)
    if (!group) throw new Error('关联组不存在')
    const id = String(sessionId)
    if (group.members.includes(id)) return group
    if (group.members.length >= Number(this.config.maxGroupMembers ?? 10)) throw new Error('关联组已达到成员上限')
    group.members.push(id)
    group.updatedAt = Date.now()
    await this.saveGroups()
    return group
  }

  async unlink(groupId, sessionId) {
    const group = this.groups.find((item) => item.id === groupId)
    if (!group) throw new Error('关联组不存在')
    group.members = group.members.filter((id) => id !== String(sessionId))
    group.updatedAt = Date.now()
    if (group.members.length === 0) this.groups = this.groups.filter((item) => item.id !== group.id)
    await this.saveGroups()
    return group
  }

  async deleteGroup(groupId) {
    this.groups = this.groups.filter((item) => item.id !== groupId)
    await this.saveGroups()
  }

  async deleteIndex(sessionId) {
    this.indexes.delete(String(sessionId))
    await this.store.removeIndex(sessionId)
  }

  /** Build a small dashboard without exposing prompts or tool outputs. */
  dashboardSessions(sessions) {
    return sessions.map((session) => {
      const index = this.get(session.id)
      return {
        ...session,
        title: index?.title || session.title || session.id,
        indexed: Boolean(index),
        chapters: index?.chapters.length ?? 0,
        updatedAt: index?.updatedAt ?? 0,
        summary: index?.project?.summary ?? '',
        groupId: this.groupForSession(session.id)?.id ?? null,
      }
    })
  }
}
