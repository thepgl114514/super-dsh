/**
 * Super DSH — Host half.
 *
 * One persistent Cordis plugin that provides:
 *  - a layered Session archive (project summary → chapter catalog → exact reads),
 *  - Super Agent links across Sessions,
 *  - an API usage/cost/anomaly ledger,
 *  - PowerShell 7 detection and user-initiated provisioning,
 *  - the package-private API and display metadata for the Web console.
 *
 * The Session log remains the source of truth. This plugin only writes derived
 * JSON under $DSH_HOME/super-dsh and never appends to a Session log.
 */

import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineTool } from './lib/define-tool.js'
import { JsonStore, resolveDshHome } from './lib/store.js'
import { SessionSource } from './lib/source.js'
import { UsageLedger } from './lib/usage.js'
import { ContextIndexer } from './lib/indexer.js'
import { detectPowerShell, ensureRuntimeOnPath, installPowerShell } from './lib/powershell.js'
import { clip, oneLine } from './lib/core.js'
import { collectModelRoutes, hardwareFacts, recommendSettings } from './lib/autotune.js'
import { LiveToolOptimizer } from './lib/live.js'

export const name = 'super-dsh'

/** `tools` is the only hard dependency: the archive degrades without the rest. */
export const inject = ['tools']

const PKG_DIR = fileURLToPath(new URL('./', import.meta.url))

// This bundle deliberately declares no Config schema: it is installed outside
// the DSH package tree, and a schema import would make the Host half depend on
// a package that is not resolvable from a linked bundle. The patch still supplies
// defaults, and `readConfig` accepts either plain values or schema accessors.


const VERSION = readVersion()

function readVersion() {
  try {
    return String(JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'package.json'), 'utf8')).version || '1.0.0')
  } catch {
    return '1.0.0'
  }
}

function valueOf(config, key, fallback) {
  const raw = config && typeof config === 'object' ? config[key] : undefined
  if (raw && typeof raw === 'object' && typeof raw.get === 'function') {
    try {
      const value = raw.get()
      return value === undefined ? fallback : value
    } catch {
      return fallback
    }
  }
  return raw === undefined ? fallback : raw
}

function readConfig(config) {
  return {
    autoIndex: Boolean(valueOf(config, 'autoIndex', true)),
    autoIndexMinNewChars: Number(valueOf(config, 'autoIndexMinNewChars', 1800)) || 1800,
    chapterChars: Math.max(4000, Number(valueOf(config, 'chapterChars', 26000)) || 26000),
    maxSessionChars: Math.max(20000, Number(valueOf(config, 'maxSessionChars', 700000)) || 700000),
    maxChapterCalls: Math.max(1, Number(valueOf(config, 'maxChapterCalls', 6)) || 6),
    officialGapWarningUsd: Math.max(0, Number(valueOf(config, 'officialGapWarningUsd', 0.5)) || 0),
    hourlyCallWarning: Math.max(1, Number(valueOf(config, 'hourlyCallWarning', 120)) || 120),
    minuteCallWarning: Math.max(1, Number(valueOf(config, 'minuteCallWarning', 20)) || 20),
    maxGroupMembers: Math.max(2, Number(valueOf(config, 'maxGroupMembers', 10)) || 10),
    indexModel: String(valueOf(config, 'indexModel', '') || ''),
    indexReasoningEffort: String(valueOf(config, 'indexReasoningEffort', 'low') || 'low'),
    contextCardMode: String(valueOf(config, 'contextCardMode', 'minimal') || 'minimal'),
    mode: String(valueOf(config, 'mode', 'auto') || 'auto'),
    autoFast: valueOf(config, 'autoFast', true) !== false,
    liveCompress: valueOf(config, 'liveCompress', true) !== false,
    liveDedupe: valueOf(config, 'liveDedupe', true) !== false,
    liveMinBytes: Math.max(400, Number(valueOf(config, 'liveMinBytes', 1400)) || 1400),
    liveDedupeTtlMs: Math.max(1000, Number(valueOf(config, 'liveDedupeTtlMs', 600000)) || 600000),
    liveMaxBytes: Math.max(65536, Number(valueOf(config, 'liveMaxBytes', 8388608)) || 8388608),
    toolOutputPreview: Math.max(200, Number(valueOf(config, 'toolOutputPreview', 600)) || 600),
    readLimit: Math.max(2000, Number(valueOf(config, 'readLimit', 12000)) || 12000),
    maxContextTokens: Math.max(0, Number(valueOf(config, 'maxContextTokens', 0)) || 0),
    maxOutputTokens: Math.max(0, Number(valueOf(config, 'maxOutputTokens', 0)) || 0),
    maxConcurrency: Math.max(0, Number(valueOf(config, 'maxConcurrency', 0)) || 0),
    usdCnyRate: Math.max(0.01, Number(valueOf(config, 'usdCnyRate', 7.1)) || 7.1),
    autoTune: valueOf(config, 'autoTune', true) !== false,
    pwshPath: String(valueOf(config, 'pwshPath', '') || ''),
    pricing: valueOf(config, 'pricing', {}) || {},
    deepseekHolidays: Array.isArray(valueOf(config, 'deepseekHolidays', []))
      ? valueOf(config, 'deepseekHolidays', [])
      : [],
  }
}

function readBody(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('request body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {})
      } catch (error) {
        reject(new Error(`invalid JSON: ${String(error?.message ?? error)}`))
      }
    })
    req.on('error', reject)
  })
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

function sendFile(res, filePath, contentType) {
  try {
    const stat = fs.statSync(filePath)
    res.writeHead(200, {
      'content-type': contentType,
      'cache-control': 'public, max-age=3600',
      'content-length': stat.size,
      'x-content-type-options': 'nosniff',
    })
    fs.createReadStream(filePath).pipe(res)
  } catch {
    sendJson(res, 404, { ok: false, error: 'asset not found' })
  }
}

function sameOrigin(req) {
  const origin = String(req.headers.origin ?? '')
  if (!origin) return true
  try {
    const parsed = new URL(origin)
    const host = String(req.headers.host ?? '')
    return parsed.host === host
  } catch {
    return false
  }
}

function cleanSessionId(value) {
  return String(value ?? '').trim()
}

function renderToolResult(value) {
  if (typeof value === 'string') return value
  if (value && typeof value.text === 'string') return value.text
  return JSON.stringify(value, null, 2)
}

export function apply(ctx, rawConfig) {
  const logger = ctx.logger ?? console
  const home = resolveDshHome(process.env)
  const dataDir = path.join(home, 'super-dsh')
  // Prefer the plugin-owned portable runtime before the first tool call. The
  // DSH pwsh executor reads process.env.PATH lazily, so this is the switch.
  ensureRuntimeOnPath(dataDir)
  const store = new JsonStore(dataDir)
  const cfg = readConfig(rawConfig)
  const savedSettings = store.readSync('settings.json', {}) ?? {}
  const initialConfig = { ...cfg, ...savedSettings }
  let settings = { ...initialConfig }
  // Budget was removed by product request; ignore and drop any legacy value.
  delete settings.dailyBudgetUsd
  const source = new SessionSource(ctx, logger)
  const ledger = new UsageLedger(store, { config: initialConfig, logger })
  const indexer = new ContextIndexer({
    ctx, store, source, ledger, config: initialConfig, logger,
  })
  const live = new LiveToolOptimizer({ ctx, dataDir, logger, config: initialConfig })
  live.load().then(() => live.attach()).catch((error) => logger.warn?.(`super-dsh: live optimizer failed: ${String(error?.message ?? error)}`))
  let readyError = ''
  let powerShellCache = { at: 0, value: null }
  const agentDisposers = new Map()
  const autoTimers = new Set()

  const rebindPwsh = (shell) => {
    if (!shell) return
    const executable = ensureRuntimeOnPath(dataDir)
    if (!executable) return
    try {
      // dsh-pwsh-local caches its resolved executable at construction. The Host
      // process is long-lived, so setting PATH is not enough for the already
      // constructed executor; rebind its resolved field. The executor's getter
      // re-resolves only when the declared config changes, so keep that in sync.
      if ('resolvedPwshPath' in shell) {
        shell.resolvedPwshPath = executable
        if (shell.config?.pwshPath?.get) shell.declaredPwshPath = shell.config.pwshPath.get()
        logger.info?.(`super-dsh: rebound pwsh executor to ${executable}`)
      }
    } catch (error) {
      logger.warn?.(`super-dsh: pwsh rebind failed: ${String(error?.message ?? error)}`)
    }
  }

  ctx.inject(['shell'], (scoped) => {
    rebindPwsh(scoped.shell)
    scoped.on('app-boot/config-reload', () => rebindPwsh(scoped.shell))
  })

  const ready = (async () => {
    await store.ensure()
    await ledger.load()
    await indexer.load()
    indexer.setConfig(settings)
    ledger.setConfig(settings)
    logger.info?.(`super-dsh: data ${dataDir}`)
  })().catch((error) => {
    readyError = String(error?.message ?? error)
    logger.error?.(`super-dsh: initialization failed: ${readyError}`)
  })

  // -------------------------------------------------------------------------
  // Exact DSH usage + auto-tune
  // -------------------------------------------------------------------------
  function exactUsageOf(sessionId) {
    const session = ctx.get?.('sessions')?.get?.(String(sessionId))
    if (!session) return null
    try {
      const value = ctx.get?.('sessionProjections')?.stateOf?.(session, 'tokenUsage')
      return value?.totals ? { ...value.totals, source: 'dsh-token-meter' } : null
    } catch {
      return null
    }
  }

  function ledgerUsageOf(sessionId) {
    const id = String(sessionId)
    const calls = ledger.state.calls.filter((call) => call.sessionId === id)
    const totals = {
      calls: calls.length,
      input: 0, cacheRead: 0, cacheWrite: 0, output: 0, totalTokens: 0,
      costUsd: 0, cacheSavingsUsd: 0, source: 'super-dsh-ledger',
    }
    for (const call of calls) {
      totals.input += Number(call.input) || 0
      totals.cacheRead += Number(call.cacheRead) || 0
      totals.cacheWrite += Number(call.cacheWrite) || 0
      totals.output += Number(call.output) || 0
      totals.totalTokens += Number(call.totalTokens) || 0
      totals.costUsd += Number(call.costUsd) || 0
      totals.cacheSavingsUsd += Number(call.cacheSavingsUsd) || 0
    }
    return totals
  }

  function exactAggregate(sessions) {
    const totals = {
      liveSessions: 0, uncachedInputTokens: 0, cacheReadTokens: 0,
      cacheWriteTokens: 0, outputTokens: 0, totalTokens: 0,
      ledgerTokens: 0, ledgerCostUsd: 0,
    }
    for (const session of sessions) {
      const exact = session.exactUsage
      if (exact) {
        totals.liveSessions += 1
        totals.uncachedInputTokens += Number(exact.uncachedInputTokens) || 0
        totals.cacheReadTokens += Number(exact.cacheReadTokens) || 0
        totals.cacheWriteTokens += Number(exact.cacheWriteTokens) || 0
        totals.outputTokens += Number(exact.outputTokens) || 0
      }
      const ledgerUsage = session.ledgerUsage
      if (ledgerUsage) {
        totals.ledgerTokens += Number(ledgerUsage.totalTokens) || 0
        totals.ledgerCostUsd += Number(ledgerUsage.costUsd) || 0
      }
    }
    totals.totalTokens = totals.uncachedInputTokens + totals.cacheReadTokens + totals.cacheWriteTokens + totals.outputTokens
    totals.deltaTokens = totals.totalTokens - totals.ledgerTokens
    totals.note = 'DSH tokenUsage 是会话日志的精确折叠；本插件账本只覆盖插件启用后的调用。delta 含安装前历史与未经过本插件的调用，不等于泄露。'
    return totals
  }

  let autoTuneState = {
    applied: Boolean(settings.autoTuneFingerprint),
    autoTune: settings.autoTune !== false,
    at: Number(settings.autoTuneAt) || 0,
    fingerprint: String(settings.autoTuneFingerprint ?? ''),
    reasons: Array.isArray(settings.autoTuneReasons) ? settings.autoTuneReasons : [],
    hardware: settings.hardware ?? null,
  }

  async function applyAutoTune(force = false) {
    await ready
    if (readyError) throw new Error(readyError)
    if (!force && settings.autoTune === false) {
      return { ok: true, skipped: true, reason: 'auto-tune disabled', state: autoTuneState }
    }
    const selection = ctx.get?.('agentDefaultModel')?.currentSelection?.() ?? {}
    const routes = await collectModelRoutes(ctx)
    const sessions = await source.list()
    const usage = ledger.dashboard()
    const recommendation = recommendSettings({
      dataDir,
      hardware: hardwareFacts(dataDir),
      routes,
      indexes: indexer.list(),
      sessions,
      current: selection,
      usage,
      pricingOptions: { pricing: settings.pricing ?? {}, deepseekHolidays: settings.deepseekHolidays ?? [] },
    })
    if (!force && autoTuneState.fingerprint && recommendation.autoTuneFingerprint === autoTuneState.fingerprint) {
      return { ok: true, skipped: true, reason: 'fingerprint unchanged', state: autoTuneState }
    }
    const applied = { ...recommendation, autoTune: force ? true : settings.autoTune !== false }
    settings = { ...settings, ...applied }
    indexer.setConfig(applied)
    ledger.setConfig(applied)
    await store.write('settings.json', settings)
    autoTuneState = {
      applied: true,
      autoTune: settings.autoTune !== false,
      at: Date.now(),
      fingerprint: applied.autoTuneFingerprint,
      reasons: applied.autoTuneReasons,
      hardware: applied.hardware,
    }
    logger.info?.(`super-dsh: auto-tuned (${applied.autoIndex ? 'index on' : 'index off'}, ${applied.indexModel || 'default model'})`)
    return { ok: true, applied: true, recommendation: applied, state: autoTuneState }
  }

  // Run after the service graph is ready. It never blocks tool or UI activation.
  ready.then(() => {
    const timer = setTimeout(() => {
      applyAutoTune(false).catch((error) => logger.warn?.(`super-dsh: auto-tune failed: ${String(error?.message ?? error)}`))
    }, 1200)
    timer.unref?.()
  }).catch(() => {})

  // -------------------------------------------------------------------------
  // Prompt guidance and per-agent archive context
  // -------------------------------------------------------------------------
  const guidance = [
    '## Super DSH 长期上下文',
    '本机已安装 Super DSH。长对话或跨会话任务请优先使用 `super_context` 工具的分层档案，而不是盲目重读全部历史：',
    '1. `action="overview"` 读取当前会话的全文摘要、关键点和目录；',
    '2. `action="toc"` 查看章节，再用 `action="chapter" chapterId="ch-03"` 只读相关章节；',
    '3. 需要逐字证据、命令输出或原始措辞时用 `action="read"`（可带 fromSeq/toSeq/query）；',
    '4. 多会话任务先用 `action="group"` 读取已关联的 Super Agent 会话组；组内共享目录与摘要，但原文仍按会话隔离；',
    '5. 档案缺失或明显过期时用 `action="refresh"` 建立/重建。自动索引会在回合结束后运行。',
    '省 Token 规则：同一任务只读一次 overview，不重复读已读章节；优先 chapter，最后才用 read 取精确片段；不要为了“确认”反复 refresh；能基于当前对话回答时不要额外读档案。',
    '归档是派生缓存，不是会话日志本身；任何摘要都可用 `read` 回到原文核对。',
  ].join('\n')

  const MODE_IDS = ['auto', 'fast', 'ppt', 'code', 'paper', 'data', 'research', 'translate', 'writing']

  function modeGuidance(mode) {
    switch (mode) {
      case 'fast':
        return '极速模式：先直接给出答案，最多 3 步；简单任务不要调用档案或工具，除非缺少关键信息；不要为了展示过程而展开推理。'
      case 'ppt':
        return 'PPT 模式：先用 3–5 行确认主题、受众、页数；再按“封面→问题→方案→证据/数据→结论”搭大纲并生成 .pptx。图表要有数据来源，页面文字要短；完成后校验页数、文字溢出和数字口径。'
      case 'code':
        return '代码模式：先读相关文件再改；最小改动，不重构无关代码；能运行就运行测试；最终说明改了什么、如何验证、还有什么风险。'
      case 'paper':
        return '论文模式：按“摘要→引言→相关工作→方法→实验/结果→讨论→参考文献”组织；只引用可验证来源，不编造数据、DOI 或结论；方法与局限要写清楚。'
      case 'data':
        return '数据模式：先确认口径、单位和时间范围；公式/透视/统计要可复现；输出关键校验数；不要把估算值写成实测值。'
      case 'research':
        return '研究模式：先检索再回答；区分事实、推断和观点；给出可点击来源；冲突来源要并列说明，不要只挑支持结论的一条。'
      case 'translate':
        return '翻译模式：保持原文事实、语气、术语和格式；不增删信息；专有名词首次出现可保留原文；只给译文，除非用户要求解释。'
      case 'writing':
        return '写作模式：先定受众与目的，再列提纲；正文具体、少套话；保留用户给定的事实与数字；完成后自检逻辑和重复。'
      default:
        return '简单任务（单步问答、事实查询、短文案、格式转换）直接回答，不调用工具或档案，不展开内部推理；只有需要文件、外部信息、代码修改或证据时才用工具。复杂任务才按档案分层读取。'
    }
  }

  function isSimpleRequest(options) {
    if (!settings.autoFast || options?.purpose) return false
    const messages = Array.isArray(options?.messages) ? options.messages : []
    let last = ''
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]
      if (message?.role !== 'user') continue
      const blocks = Array.isArray(message.content) ? message.content : []
      last = blocks.map((block) => typeof block?.text === 'string' ? block.text : '').join(' ').trim()
      break
    }
    if (!last || last.length > 220) return false
    if (/```|https?:\/\/|\b(file|test|build|install|download|search|ppt|paper|code|bug|error|api|json|sql|git|npm|python|debug)\b/i.test(last)) return false
    if (/写|生成|实现|修改|分析|对比|调研|查一?下|找一?下|下载|安装|修复|测试|论文|幻灯片|表格|代码|重构|部署|为什么/.test(last)) return false
    return true
  }

  ctx.inject(['systemPrompt'], (scoped) => {
    scoped.effect(() => scoped.systemPrompt.section({
      name: 'super-dsh:protocol',
      order: 9200,
      text: guidance,
    }), 'super-dsh: prompt guidance')
  })

  const attachAgent = (agent) => {
    if (!agent?.ctx || !agent.id) return
    const id = String(agent.id)
    if (agentDisposers.has(id)) return
    try {
      // The card is dynamic: it reads the archive at each prompt assembly, so a
      // turn that finishes indexing becomes visible without a plugin reload.
      const scoped = agent.ctx
      const register = (target) => {
        const dispose = target.effect(() => target.systemPrompt.context({
          name: 'super-dsh:archive',
          order: 9100,
          text: () => [modeGuidance(settings.mode), indexer.contextCard(id)].filter(Boolean).join('\n\n'),
        }), `super-dsh: archive card ${id}`)
        agentDisposers.set(id, dispose)
      }
      if (scoped.get?.('systemPrompt')) register(scoped)
      else if (typeof scoped.inject === 'function') scoped.inject(['systemPrompt'], register)
    } catch (error) {
      logger.warn?.(`super-dsh: attach ${id} failed: ${String(error?.message ?? error)}`)
    }
  }

  ctx.on('agent/created', ({ agent }) => attachAgent(agent))
  ctx.on('agent/disposed', ({ agent }) => {
    const id = String(agent?.id ?? '')
    const dispose = agentDisposers.get(id)
    if (dispose) {
      try { dispose() } catch {}
      agentDisposers.delete(id)
    }
  })

  // Attach to agents that already existed when the plugin was installed.
  ready.then(() => {
    const agents = ctx.get?.('agents')
    if (!agents || typeof agents.list !== 'function') return
    for (const agent of agents.list()) attachAgent(agent)
  }).catch(() => {})

  // -------------------------------------------------------------------------
  // API usage accounting
  // -------------------------------------------------------------------------
  ctx.on('llm/stream', function superDshUsage(options, next) {
    const record = {
      ts: Date.now(),
      sessionId: options?.sessionId ? String(options.sessionId) : '',
      provider: String(options?.provider ?? ''),
      model: String(options?.model ?? ''),
      purpose: String(options?.purpose ?? ''),
      aux: Boolean(options?.purpose),
      input: 0, cacheRead: 0, cacheWrite: 0, output: 0, reasoning: 0,
      status: 'ok', error: '', finishKind: '', durationMs: 0,
      mode: settings.mode || 'auto', fastPath: false,
    }
    const simple = isSimpleRequest(options)
    record.fastPath = simple
    const effort = options?.purpose ? '' : simple || settings.mode === 'fast'
      ? 'low'
      : settings.mode === 'paper'
        ? 'high'
        : settings.mode === 'ppt' || settings.mode === 'code'
          ? 'medium'
          : ''
    if (effort) {
      try { options.reasoningEffort = effort } catch {}
    }
    let closed = false
    const close = () => {
      if (closed) return
      closed = true
      record.durationMs = Date.now() - record.ts
      try {
        ledger.record(record)
      } catch (error) {
        logger.warn?.(`super-dsh: usage record failed: ${String(error?.message ?? error)}`)
      }
    }
    const inner = next()
    async function* tracked() {
      try {
        for await (const chunk of inner) {
          if (chunk && chunk.type === 'usage' && chunk.usage) {
            record.input += Number(chunk.usage.inputTokens) || 0
            record.cacheRead += Number(chunk.usage.cacheReadTokens) || 0
            record.cacheWrite += Number(chunk.usage.cacheWriteTokens) || 0
            record.output += Number(chunk.usage.outputTokens) || 0
            record.reasoning += Number(chunk.usage.reasoningTokens) || 0
          } else if (chunk && chunk.type === 'finish') {
            const kind = String(chunk.reason?.kind ?? '')
            record.finishKind = kind
            // `tool-calls`, `length`, `stop` and `completed` are successful
            // terminal reasons. Only explicit aborts/errors are failures.
            if (kind === 'aborted' || kind === 'error' || kind === 'failed') {
              record.status = kind === 'aborted' ? 'aborted' : 'error'
              const failure = chunk.reason?.failure ?? chunk.reason
              record.error = String(failure?.message ?? failure?.code ?? kind).slice(0, 240)
            }
          }
          yield chunk
        }
      } catch (error) {
        record.status = record.status === 'ok' ? 'error' : record.status
        record.error = String(error?.message ?? error).slice(0, 240)
        throw error
      } finally {
        close()
      }
    }
    return tracked()
  })

  // -------------------------------------------------------------------------
  // Automatic indexing at turn boundaries
  // -------------------------------------------------------------------------
  ctx.on('session/event', (session, event) => {
    if (!event || event.type !== 'turn/end') return
    if (!indexer.config.autoIndex) return
    const id = String(session?.header?.id ?? session?.id ?? '')
    if (!id) return
    indexer.scheduleAuto(id)
  })

  // -------------------------------------------------------------------------
  // Agent-facing tool
  // -------------------------------------------------------------------------
  ctx.tools.register(defineTool({
    name: 'super_context',
    description: [
      'Read Super DSH layered context archives for the current or another local Session.',
      'Use overview first (project summary + TOC), then toc/chapter for only the relevant parts, and read for exact evidence.',
      'Super Agent groups share catalogs and summaries across linked Sessions; raw text stays Session-scoped.',
      'refresh rebuilds the archive with the current model (costs tokens) — prefer the automatic index unless it is missing or stale.',
    ].join(' '),
    parameters: {
      action: {
        type: 'string', required: true,
        description: 'overview | toc | chapter | read | search | refresh | status | group | list_groups | create_group | link | unlink | delete_group | list_sessions',
      },
      sessionId: { type: 'string', description: 'Target Session id. Defaults to the calling Agent session, then the newest Session.' },
      chapterId: { type: 'string', description: 'Chapter id such as ch-03 for action=chapter.' },
      query: { type: 'string', description: 'Search text for action=search, or a filter for action=read.' },
      groupId: { type: 'string', description: 'Super Agent group id for group/link/unlink/delete_group.' },
      name: { type: 'string', description: 'Group name for action=create_group.' },
      note: { type: 'string', description: 'Optional group note.' },
      members: {
        type: 'array', items: { type: 'string' },
        description: 'Session ids for action=create_group.',
      },
      mode: { type: 'string', description: 'refresh mode: auto | full. Defaults to full for an explicit tool refresh.' },
      fromSeq: { type: 'number', description: 'Inclusive start seq for action=read.' },
      toSeq: { type: 'number', description: 'Inclusive end seq for action=read.' },
      offset: { type: 'number', description: 'Character offset for action=read paging.' },
      limit: { type: 'number', description: 'Character limit for action=read, up to 50000.' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: clip(renderToolResult(value), 60000) }],
    },
    timeoutMs: 180000,
    execute: async (args, exec) => {
      await ready
      if (readyError) return { ok: false, error: `Super DSH initialization failed: ${readyError}` }
      const action = String(args.action ?? '').trim()
      let sessionId = cleanSessionId(args.sessionId)
      if (!sessionId) sessionId = String(exec.agent?.session?.header?.id ?? exec.agent?.id ?? '')
      if (!sessionId) {
        const sessions = await source.list()
        sessionId = sessions[0]?.id ?? ''
      }
      if (!sessionId && !['status', 'list_groups', 'list_sessions'].includes(action)) {
        return { ok: false, error: 'No Session id available. Pass sessionId explicitly.' }
      }

      if (action === 'overview') {
        let index = indexer.get(sessionId)
        if (!index) {
          const out = await indexer.refresh(sessionId, { mode: 'full', reason: 'tool-overview', signal: exec.signal })
          index = out.index
        }
        return {
          ok: true, ...indexer.overview(sessionId),
          exactUsage: exactUsageOf(sessionId), ledgerUsage: ledgerUsageOf(sessionId),
        }
      }
      if (action === 'toc') return { ok: true, ...indexer.toc(sessionId) }
      if (action === 'chapter') {
        if (!args.chapterId) return { ok: false, error: 'chapterId is required for action=chapter' }
        return indexer.chapter(sessionId, String(args.chapterId))
      }
      if (action === 'read') {
        return { ok: true, ...(await indexer.readRange(sessionId, {
          fromSeq: args.fromSeq, toSeq: args.toSeq, query: args.query,
          offset: args.offset, limit: args.limit,
        })) }
      }
      if (action === 'search') {
        const query = String(args.query ?? '').trim()
        if (!query) return { ok: false, error: 'query is required for action=search' }
        const archiveHits = indexer.searchIndex(sessionId, query)
        const raw = await indexer.readRange(sessionId, { query, limit: Math.min(30000, Number(args.limit) || 12000) })
        return { ok: true, sessionId, archiveHits, rawMatches: raw.text, truncated: raw.truncated }
      }
      if (action === 'refresh') {
        const out = await indexer.refresh(sessionId, {
          mode: String(args.mode ?? 'full') === 'auto' ? 'auto' : 'full',
          reason: 'tool', signal: exec.signal,
        })
        return { ok: Boolean(out.ok), sessionId, aiCalls: out.aiCalls, skipped: out.skipped, degraded: out.degraded, error: out.error, overview: indexer.overview(sessionId) }
      }
      if (action === 'status') {
        const status = powerShellStatus(true)
        const usage = ledger.dashboard()
        return {
          ok: true, version: readVersion(), dataDir,
          sessions: (await source.list()).length,
          indexes: indexer.list().length,
          groups: indexer.groups.length,
          powerShell: status,
          usage: summaryOfUsage(usage),
          cacheHitRate: usage.cache?.hitRate ?? 0,
          cacheSavingsUsd: usage.today?.cacheSavingsUsd ?? 0,
          priceTier: usage.priceNow?.tier ?? 'unknown',
          autoIndex: indexer.config.autoIndex,
          autoTune: autoTuneState,
          contextCardMode: indexer.config.contextCardMode,
        }
      }
      if (action === 'group') {
        let groupId = String(args.groupId ?? '')
        if (!groupId) {
          const group = indexer.groupForSession(sessionId)
          groupId = group?.id ?? indexer.groups[0]?.id ?? ''
        }
        if (!groupId) return { ok: true, groups: [], hint: '还没有 Super Agent 关联组。用 action=create_group 创建。' }
        return indexer.groupView(groupId)
      }
      if (action === 'list_groups') return { ok: true, groups: indexer.listGroups() }
      if (action === 'list_sessions') {
        const sessions = await source.list()
        return { ok: true, sessions: indexer.dashboardSessions(sessions).slice(0, 100) }
      }
      if (action === 'create_group') {
        const group = await indexer.createGroup(args.name, args.members, args.note)
        return { ok: true, group: indexer.groupView(group.id).group }
      }
      if (action === 'link') {
        if (!args.groupId) return { ok: false, error: 'groupId is required' }
        const group = await indexer.link(String(args.groupId), sessionId)
        return { ok: true, group: indexer.groupView(group.id).group }
      }
      if (action === 'unlink') {
        if (!args.groupId) return { ok: false, error: 'groupId is required' }
        const group = await indexer.unlink(String(args.groupId), sessionId)
        return { ok: true, group: group ? indexer.groupView(group.id).group : null }
      }
      if (action === 'delete_group') {
        if (!args.groupId) return { ok: false, error: 'groupId is required' }
        await indexer.deleteGroup(String(args.groupId))
        return { ok: true }
      }
      return { ok: false, error: `Unknown action: ${action}` }
    },
  }))

  // -------------------------------------------------------------------------
  // PowerShell 7
  // -------------------------------------------------------------------------
  function powerShellStatus(force = false) {
    const now = Date.now()
    if (!force && powerShellCache.value && now - powerShellCache.at < 60000) return powerShellCache.value
    const value = detectPowerShell({
      configured: initialConfig.pwshPath || String(valueOf(rawConfig, 'pwshPath', '') || ''),
      dataDir,
    })
    if (value.ok && ensureRuntimeOnPath(dataDir)) value.portableActive = true
    powerShellCache = { at: now, value }
    return value
  }

  // -------------------------------------------------------------------------
  // Package-private HTTP API and assets
  // -------------------------------------------------------------------------
  async function dashboardPayloadReal(requestedSessionId, scope = 'all') {
    const currentScope = scope === 'current' && requestedSessionId
    const usage = currentScope ? ledger.sessionDashboard(requestedSessionId) : ledger.dashboard()
    const sessions = indexer.dashboardSessions((await source.list()).slice(0, 100)).map((session) => ({
      ...session,
      exactUsage: exactUsageOf(session.id),
      ledgerUsage: ledgerUsageOf(session.id),
    }))
    const liveStats = live.dashboard()
    const current = requestedSessionId ? indexer.overview(requestedSessionId) : null
    if (current) {
      current.exactUsage = exactUsageOf(requestedSessionId)
      current.ledgerUsage = ledgerUsageOf(requestedSessionId)
    }
    const reconciliation = currentScope
      ? {
          ...exactAggregate([sessions.find((session) => session.id === requestedSessionId)].filter(Boolean)),
          note: '当前为单会话视图；差额仅针对该会话。',
        }
      : exactAggregate(sessions)
    usage.exact = reconciliation
    const allIndexes = indexer.list()
    const visibleIndexes = currentScope
      ? allIndexes.filter((index) => index.sessionId === requestedSessionId)
      : allIndexes
    return {
      ok: true,
      version: readVersion(),
      now: Date.now(),
      dataDir,
      live: liveStats,
      scope: currentScope ? 'current' : 'all',
      requestedSessionId: requestedSessionId || '',
      current,
      indexes: visibleIndexes.map((index) => ({
        sessionId: index.sessionId, title: index.title, cwd: index.cwd,
        updatedAt: index.updatedAt, chapters: index.chapters.length,
        summary: index.project?.summary ?? '', keyPoints: index.project?.keyPoints ?? [],
        stats: index.stats, degraded: index.degraded, sampled: index.sampled,
        compression: indexer.overview(index.sessionId).compression,
      })),
      sessions,
      groups: indexer.listGroups(),
      usage,
      powerShell: powerShellStatus(),
      autoTune: autoTuneState,
      settings: {
        autoTune: settings.autoTune !== false,
        autoIndex: indexer.config.autoIndex,
        autoIndexMinNewChars: indexer.config.autoIndexMinNewChars,
        chapterChars: indexer.config.chapterChars,
        maxSessionChars: indexer.config.maxSessionChars,
        maxChapterCalls: indexer.config.maxChapterCalls,
        maxGroupMembers: indexer.config.maxGroupMembers,
        indexModel: indexer.config.indexModel,
        indexReasoningEffort: indexer.config.indexReasoningEffort,
        contextCardMode: indexer.config.contextCardMode,
        mode: settings.mode || 'auto',
        autoFast: settings.autoFast !== false,
        liveCompress: liveStats.enabled,
        liveDedupe: liveStats.dedupe,
        toolOutputPreview: indexer.config.toolOutputPreview,
        readLimit: indexer.config.readLimit,
        maxContextTokens: indexer.config.maxContextTokens,
        maxOutputTokens: indexer.config.maxOutputTokens,
        maxConcurrency: indexer.config.maxConcurrency,
        usdCnyRate: settings.usdCnyRate || 7.1,
      },
    }
  }

  function summaryOfUsage(usage) {
    return {
      todayCalls: usage.today.calls,
      todayCostUsd: usage.today.costUsd,
      todayTokens: usage.today.totalTokens,
      cacheHitRate: usage.cache?.hitRate ?? 0,
      cacheSavingsUsd: usage.today.cacheSavingsUsd,
      alerts: usage.alerts.length,
    }
  }

  async function handleApi(req, res) {
    try {
      await handleApiUnsafe(req, res)
    } catch (error) {
      logger.warn?.(`super-dsh: API error: ${String(error?.stack ?? error)}`)
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
      else res.end()
    }
  }

  async function handleApiUnsafe(req, res) {
    if (!sameOrigin(req)) {
      sendJson(res, 403, { ok: false, error: 'cross-origin request rejected' })
      return
    }
    const parsed = new URL(String(req.url ?? '/'), 'http://127.0.0.1')
    if (req.method === 'GET' && parsed.pathname === '/super-dsh/api/dashboard') {
      await ready
      sendJson(res, 200, await dashboardPayloadReal(
        parsed.searchParams.get('sessionId') || '',
        parsed.searchParams.get('scope') === 'current' ? 'current' : 'all',
      ))
      return
    }
    if (req.method === 'POST' && parsed.pathname === '/super-dsh/api/action') {
      if (!String(req.headers['content-type'] ?? '').toLowerCase().includes('application/json')) {
        sendJson(res, 415, { ok: false, error: 'application/json required' })
        return
      }
      await ready
      if (readyError) {
        sendJson(res, 500, { ok: false, error: `initialization failed: ${readyError}` })
        return
      }
      const body = await readBody(req)
      const action = String(body.action ?? '')
      if (action === 'refresh') {
        const sessionId = cleanSessionId(body.sessionId)
        if (!sessionId) throw new Error('sessionId is required')
        const out = await indexer.refresh(sessionId, { mode: body.mode === 'auto' ? 'auto' : 'full', reason: 'console' })
        sendJson(res, 200, { ok: Boolean(out.ok), sessionId, aiCalls: out.aiCalls, degraded: out.degraded, error: out.error, overview: indexer.overview(sessionId) })
        return
      }
      if (action === 'read') {
        const sessionId = cleanSessionId(body.sessionId)
        if (!sessionId) throw new Error('sessionId is required')
        const result = await indexer.readRange(sessionId, {
          fromSeq: body.fromSeq, toSeq: body.toSeq, query: body.query,
          offset: body.offset, limit: body.limit,
        })
        sendJson(res, 200, { ok: true, ...result })
        return
      }
      if (action === 'group') {
        const groupId = String(body.groupId ?? '')
        if (!groupId) throw new Error('groupId is required')
        sendJson(res, 200, indexer.groupView(groupId))
        return
      }
      if (action === 'chapter') {
        const sessionId = cleanSessionId(body.sessionId)
        const chapterId = String(body.chapterId ?? '')
        if (!sessionId || !chapterId) throw new Error('sessionId and chapterId are required')
        sendJson(res, 200, indexer.chapter(sessionId, chapterId))
        return
      }
      if (action === 'createGroup') {
        const group = await indexer.createGroup(body.name, body.members, body.note)
        sendJson(res, 200, { ok: true, group: indexer.groupView(group.id).group })
        return
      }
      if (action === 'link') {
        const group = await indexer.link(String(body.groupId ?? ''), cleanSessionId(body.sessionId))
        sendJson(res, 200, { ok: true, group: indexer.groupView(group.id).group })
        return
      }
      if (action === 'unlink') {
        const group = await indexer.unlink(String(body.groupId ?? ''), cleanSessionId(body.sessionId))
        sendJson(res, 200, { ok: true, group: group ? indexer.groupView(group.id).group : null })
        return
      }
      if (action === 'deleteGroup') {
        await indexer.deleteGroup(String(body.groupId ?? ''))
        sendJson(res, 200, { ok: true })
        return
      }
      if (action === 'deleteIndex') {
        await indexer.deleteIndex(cleanSessionId(body.sessionId))
        sendJson(res, 200, { ok: true })
        return
      }
      if (action === 'setOfficial') {
        ledger.setOfficial(body.amountUsd, body.note, body.date)
        sendJson(res, 200, { ok: true, usage: ledger.dashboard() })
        return
      }
      if (action === 'clearOfficial') {
        ledger.setOfficial(null, '')
        await ledger.flush()
        sendJson(res, 200, { ok: true, usage: ledger.dashboard() })
        return
      }
      if (action === 'resetUsage') {
        ledger.reset()
        await ledger.flush()
        sendJson(res, 200, { ok: true })
        return
      }
      if (action === 'setAutoIndex') {
        const enabled = Boolean(body.enabled)
        indexer.setConfig({ autoIndex: enabled })
        settings.autoIndex = enabled
        await store.write('settings.json', settings)
        sendJson(res, 200, { ok: true, autoIndex: enabled })
        return
      }
      if (action === 'setLimits') {
        const context = Number(body.maxContextTokens)
        const output = Number(body.maxOutputTokens)
        const concurrency = Number(body.maxConcurrency)
        const rate = body.usdCnyRate === undefined ? settings.usdCnyRate : Number(body.usdCnyRate)
        if (!Number.isFinite(context) || context < 0) throw new Error('maxContextTokens must be >= 0')
        if (!Number.isFinite(output) || output < 0) throw new Error('maxOutputTokens must be >= 0')
        if (!Number.isFinite(concurrency) || concurrency < 0) throw new Error('maxConcurrency must be >= 0')
        if (!Number.isFinite(rate) || rate <= 0) throw new Error('usdCnyRate must be > 0')
        settings.maxContextTokens = Math.floor(context)
        settings.maxOutputTokens = Math.floor(output)
        settings.maxConcurrency = Math.floor(concurrency)
        settings.usdCnyRate = rate
        indexer.setConfig({
          maxContextTokens: settings.maxContextTokens,
          maxOutputTokens: settings.maxOutputTokens,
          maxConcurrency: settings.maxConcurrency,
        })
        await store.write('settings.json', settings)
        sendJson(res, 200, {
          ok: true, maxContextTokens: settings.maxContextTokens,
          maxOutputTokens: settings.maxOutputTokens,
          maxConcurrency: settings.maxConcurrency,
          usdCnyRate: settings.usdCnyRate,
        })
        return
      }
      if (action === 'autoTune') {
        const result = await applyAutoTune(true)
        sendJson(res, 200, result)
        return
      }
      if (action === 'setAutoTune') {
        settings.autoTune = Boolean(body.enabled)
        await store.write('settings.json', settings)
        if (settings.autoTune) {
          const result = await applyAutoTune(true)
          sendJson(res, 200, { ok: true, autoTune: true, result })
        } else {
          sendJson(res, 200, { ok: true, autoTune: false })
        }
        return
      }
      if (action === 'setLiveCompress') {
        settings.liveCompress = Boolean(body.enabled)
        live.setConfig({ liveCompress: settings.liveCompress })
        await store.write('settings.json', settings)
        sendJson(res, 200, { ok: true, liveCompress: settings.liveCompress })
        return
      }
      if (action === 'setLiveDedupe') {
        settings.liveDedupe = Boolean(body.enabled)
        live.setConfig({ liveDedupe: settings.liveDedupe })
        await store.write('settings.json', settings)
        sendJson(res, 200, { ok: true, liveDedupe: settings.liveDedupe })
        return
      }
      if (action === 'resetLive') {
        live.stats.compressions = 0
        live.stats.dedupes = 0
        live.stats.bytesBefore = 0
        live.stats.bytesAfter = 0
        live.stats.savedBytes = 0
        live.stats.avoidedTokens = 0
        live.stats.skipped = 0
        live.stats.lastSkip = ''
        live.stats.byTool.clear()
        live.stats.recent.length = 0
        sendJson(res, 200, { ok: true })
        return
      }
      if (action === 'setMode') {
        const mode = String(body.mode ?? 'auto')
        if (!MODE_IDS.includes(mode)) throw new Error(`mode must be one of: ${MODE_IDS.join(', ')}`)
        settings.mode = mode
        indexer.setConfig({ mode })
        await store.write('settings.json', settings)
        sendJson(res, 200, { ok: true, mode })
        return
      }
      if (action === 'setAutoFast') {
        settings.autoFast = Boolean(body.enabled)
        await store.write('settings.json', settings)
        sendJson(res, 200, { ok: true, autoFast: settings.autoFast })
        return
      }
      if (action === 'setContextCardMode') {
        const mode = String(body.mode ?? 'minimal')
        if (!['off', 'minimal', 'summary'].includes(mode)) throw new Error('mode must be off | minimal | summary')
        settings.contextCardMode = mode
        indexer.setConfig({ contextCardMode: mode })
        await store.write('settings.json', settings)
        sendJson(res, 200, { ok: true, contextCardMode: mode })
        return
      }
      if (action === 'installPwsh') {
        const result = await installPowerShell({ dataDir, configured: initialConfig.pwshPath })
        powerShellCache = { at: 0, value: null }
        rebindPwsh(ctx.get?.('shell'))
        sendJson(res, 200, { ok: Boolean(result.ok), ...result, status: powerShellStatus(true) })
        return
      }
      if (action === 'status') {
        sendJson(res, 200, { ok: true, powerShell: powerShellStatus(true), usage: summaryOfUsage(ledger.dashboard()) })
        return
      }
      throw new Error(`unknown action: ${action}`)
    }
    sendJson(res, 404, { ok: false, error: 'not found' })
  }

  ctx.inject(['webServer'], (scoped) => {
    const server = scoped.webServer
    scoped.effect(() => server.register({ kind: 'prefix', path: '/super-dsh', handler: handleApi }), 'super-dsh: API routes')
    logger.info?.('super-dsh: console API mounted at /super-dsh/api')
    scoped.effect(() => () => {
      for (const timer of autoTimers) clearTimeout(timer)
      for (const id of [...indexer.autoTimers.keys()]) indexer.cancelAuto(id)
      for (const dispose of agentDisposers.values()) {
        try { dispose() } catch {}
      }
      agentDisposers.clear()
      live.close()
      ledger.flush().catch(() => {})
    }, 'super-dsh: cleanup')
  })

  // Assets are served by exact routes so the browser bundle stays small.
  ctx.inject(['webServer'], (scoped) => {
    const server = scoped.webServer
    scoped.effect(() => server.register({
      kind: 'exact', path: '/super-dsh/asset/trying-logo',
      handler: (_req, res) => sendFile(res, path.join(PKG_DIR, 'assets', 'trying-logo.jpg'), 'image/jpeg'),
    }), 'super-dsh: trying logo')
    scoped.effect(() => server.register({
      kind: 'exact', path: '/super-dsh/asset/reward',
      handler: (_req, res) => sendFile(res, path.join(PKG_DIR, 'assets', 'reward.jpg'), 'image/jpeg'),
    }), 'super-dsh: reward code')
  })
}
