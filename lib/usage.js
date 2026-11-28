/** API usage, cost estimate, and anomaly ledger for Super DSH. */

import { callCost } from './core.js'
import { localDateKey } from './store.js'

export const DEFAULT_PRICING = {
  'deepseek-official/deepseek-flash': { input: 0.28, cacheRead: 0.028, cacheWrite: 0.28, output: 0.42 },
  'deepseek-official/deepseek-v4-flash': { input: 0.28, cacheRead: 0.028, cacheWrite: 0.28, output: 0.42 },
  'deepseek-official/deepseek-chat': { input: 0.28, cacheRead: 0.028, cacheWrite: 0.28, output: 0.42 },
  'deepseek-official/deepseek-reasoner': { input: 0.56, cacheRead: 0.056, cacheWrite: 0.56, output: 1.68 },
  'kimi-coding/k3': { input: 0.6, cacheRead: 0.15, cacheWrite: 0.6, output: 2.5 },
  'kimi-coding/kimi-for-coding': { input: 0.6, cacheRead: 0.15, cacheWrite: 0.6, output: 2.5 },
  'moonshotai/kimi-k2.6': { input: 0.6, cacheRead: 0.15, cacheWrite: 0.6, output: 2.5 },
  'moonshotai/kimi-k2.7-code': { input: 0.6, cacheRead: 0.15, cacheWrite: 0.6, output: 2.5 },
  'moonshotai/kimi-k3': { input: 0.6, cacheRead: 0.15, cacheWrite: 0.6, output: 2.5 },
  'moonshotai-cn/kimi-k2.6': { input: 0.6, cacheRead: 0.15, cacheWrite: 0.6, output: 2.5 },
  'moonshotai-cn/kimi-k3': { input: 0.6, cacheRead: 0.15, cacheWrite: 0.6, output: 2.5 },
}

function emptyDay() {
  return {
    calls: 0,
    auxCalls: 0,
    failedCalls: 0,
    input: 0,
    cacheRead: 0,
    cacheWrite: 0,
    output: 0,
    reasoning: 0,
    costUsd: 0,
    unpricedCalls: 0,
    unattributedCalls: 0,
    byModel: {},
  }
}

function addInto(target, record) {
  target.calls += 1
  if (record.aux) target.auxCalls += 1
  if (record.status !== 'ok') target.failedCalls += 1
  target.input += record.input || 0
  target.cacheRead += record.cacheRead || 0
  target.cacheWrite += record.cacheWrite || 0
  target.output += record.output || 0
  target.reasoning += record.reasoning || 0
  target.costUsd += record.costUsd || 0
  if (!record.priced) target.unpricedCalls += 1
  if (!record.sessionId && !record.aux) target.unattributedCalls += 1
  const key = `${record.provider}/${record.model}`
  const model = target.byModel[key] ?? { calls: 0, input: 0, output: 0, costUsd: 0 }
  model.calls += 1
  model.input += (record.input || 0) + (record.cacheRead || 0) + (record.cacheWrite || 0)
  model.output += record.output || 0
  model.costUsd += record.costUsd || 0
  target.byModel[key] = model
}

function sumDays(days, keys) {
  const total = emptyDay()
  for (const key of keys) {
    const day = days[key]
    if (!day) continue
    for (const field of ['calls', 'auxCalls', 'failedCalls', 'input', 'cacheRead', 'cacheWrite', 'output', 'reasoning', 'costUsd', 'unpricedCalls', 'unattributedCalls']) {
      total[field] += Number(day[field] || 0)
    }
  }
  return total
}

function recentDayKeys(count) {
  const keys = []
  const now = new Date()
  for (let index = count - 1; index >= 0; index -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - index)
    keys.push(localDateKey(date))
  }
  return keys
}

export class UsageLedger {
  constructor(store, options = {}) {
    this.store = store
    this.logger = options.logger ?? console
    this.config = options.config ?? {}
    this.pricing = { ...DEFAULT_PRICING, ...(this.config.pricing ?? {}) }
    this.state = {
      version: 1,
      startedAt: Date.now(),
      days: {},
      calls: [],
      official: { date: localDateKey(), amountUsd: null, note: '' },
    }
    this.timer = null
    this.dirty = false
  }

  async load() {
    const saved = await this.store.read('usage.json', null)
    if (saved && typeof saved === 'object') {
      this.state = {
        ...this.state,
        ...saved,
        days: saved.days && typeof saved.days === 'object' ? saved.days : {},
        calls: Array.isArray(saved.calls) ? saved.calls : [],
        official: saved.official && typeof saved.official === 'object' ? saved.official : this.state.official,
      }
      this.state.startedAt = Number(this.state.startedAt) || Date.now()
    }
    // Keep only a bounded recent-call list; the day aggregates remain forever.
    if (this.state.calls.length > 600) this.state.calls = this.state.calls.slice(-600)
    return this
  }

  scheduleSave() {
    this.dirty = true
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.flush().catch((error) => this.logger.warn?.(`super-dsh: usage save failed: ${String(error?.message ?? error)}`))
    }, 1200)
    this.timer.unref?.()
  }

  async flush() {
    if (!this.dirty) return
    this.dirty = false
    await this.store.write('usage.json', this.state)
  }

  record(record) {
    const dayKey = localDateKey(new Date(record.ts || Date.now()))
    const day = this.state.days[dayKey] ?? emptyDay()
    const priced = callCost(record, this.pricing)
    const entry = {
      ts: Number(record.ts) || Date.now(),
      sessionId: record.sessionId ? String(record.sessionId) : '',
      provider: String(record.provider || ''),
      model: String(record.model || ''),
      purpose: String(record.purpose || ''),
      aux: record.aux === true || Boolean(record.purpose),
      input: Number(record.input) || 0,
      cacheRead: Number(record.cacheRead) || 0,
      cacheWrite: Number(record.cacheWrite) || 0,
      output: Number(record.output) || 0,
      reasoning: Number(record.reasoning) || 0,
      durationMs: Number(record.durationMs) || 0,
      status: record.status || 'ok',
      error: record.error ? String(record.error).slice(0, 240) : '',
      costUsd: priced.usd,
      priced: priced.priced,
    }
    addInto(day, entry)
    this.state.days[dayKey] = day
    this.state.calls.push(entry)
    if (this.state.calls.length > 600) this.state.calls.splice(0, this.state.calls.length - 600)
    this.scheduleSave()
    return entry
  }

  setOfficial(amountUsd, note, date) {
    const empty = amountUsd === null || amountUsd === undefined || amountUsd === ''
    const parsed = empty ? null : Number(amountUsd)
    this.state.official = {
      date: date || localDateKey(),
      amountUsd: Number.isFinite(parsed) ? parsed : null,
      note: String(note ?? '').slice(0, 500),
      updatedAt: Date.now(),
    }
    this.scheduleSave()
  }

  reset() {
    this.state.days = {}
    this.state.calls = []
    this.state.startedAt = Date.now()
    this.state.official = { date: localDateKey(), amountUsd: null, note: '' }
    this.scheduleSave()
  }

  today() {
    return this.state.days[localDateKey()] ?? emptyDay()
  }

  dashboard() {
    const now = Date.now()
    const today = this.today()
    const week = sumDays(this.state.days, recentDayKeys(7))
    const month = sumDays(this.state.days, recentDayKeys(30))
    const all = sumDays(this.state.days, Object.keys(this.state.days))
    const lastHour = this.state.calls.filter((call) => call.ts >= now - 3600000)
    const lastMinute = this.state.calls.filter((call) => call.ts >= now - 60000)
    const series = []
    for (let index = 23; index >= 0; index -= 1) {
      const start = new Date(now - index * 3600000)
      start.setMinutes(0, 0, 0)
      const end = start.getTime() + 3600000
      const calls = this.state.calls.filter((call) => call.ts >= start.getTime() && call.ts < end)
      series.push({
        hour: start.getHours(),
        label: `${String(start.getHours()).padStart(2, '0')}:00`,
        calls: calls.length,
        costUsd: calls.reduce((sum, call) => sum + call.costUsd, 0),
        tokens: calls.reduce((sum, call) => sum + call.input + call.cacheRead + call.cacheWrite + call.output, 0),
      })
    }
    const official = this.state.official ?? {}
    const officialToday = official.date === localDateKey() && official.amountUsd !== null && official.amountUsd !== undefined && Number.isFinite(Number(official.amountUsd))
      ? Number(official.amountUsd) : null
    const gapUsd = officialToday === null ? null : Number((officialToday - today.costUsd).toFixed(6))
    const cfg = this.config
    const alerts = []
    const dailyBudget = Number(cfg.dailyBudgetUsd ?? 2)
    if (dailyBudget > 0 && today.costUsd >= dailyBudget) {
      alerts.push({
        level: 'critical', code: 'daily-budget',
        title: '今日 API 花费已达到预算线',
        detail: `今日估算 $${today.costUsd.toFixed(4)}，预算 $${dailyBudget.toFixed(2)}。建议暂停自动索引或检查异常调用。`,
      })
    }
    const hourly = Number(cfg.hourlyCallWarning ?? 120)
    if (lastHour.length >= hourly) {
      alerts.push({
        level: 'warn', code: 'hourly-burst',
        title: '最近 1 小时调用量偏高',
        detail: `最近 1 小时 ${lastHour.length} 次调用，阈值 ${hourly} 次。`,
      })
    }
    const perMinute = Number(cfg.minuteCallWarning ?? 20)
    if (lastMinute.length >= perMinute) {
      alerts.push({
        level: 'critical', code: 'minute-burst',
        title: '最近 1 分钟调用量异常',
        detail: `最近 1 分钟 ${lastMinute.length} 次调用。若不是你本人操作，请立即在供应商控制台轮换密钥。`,
      })
    }
    if (today.unattributedCalls > 0) {
      alerts.push({
        level: 'warn', code: 'unattributed',
        title: '发现无法归属到会话的调用',
        detail: `${today.unattributedCalls} 次调用没有 sessionId。可能是标题/压缩等辅助调用，也可能是其他程序复用本机配置；请核对调用详情。`,
      })
    }
    if (gapUsd !== null && gapUsd > Number(cfg.officialGapWarningUsd ?? 0.5)) {
      alerts.push({
        level: 'critical', code: 'official-gap',
        title: '官方账单高于本地账本，疑似存在未记录调用',
        detail: `官方今日 $${officialToday.toFixed(4)}，本地记录 $${today.costUsd.toFixed(4)}，差额 $${gapUsd.toFixed(4)}。若差额无法由其他设备解释，请立即轮换 API Key。`,
      })
    }
    if (today.unpricedCalls > 0) {
      alerts.push({
        level: 'info', code: 'unpriced',
        title: '存在未配置单价的模型',
        detail: `${today.unpricedCalls} 次调用只能统计 Token，费用按 0 计。可在配置 pricing 中补充单价。`,
      })
    }
    if (today.failedCalls > 0) {
      alerts.push({
        level: 'info', code: 'failures',
        title: '今日存在失败调用',
        detail: `${today.failedCalls} 次调用以错误或中止结束。异常重试也会消耗预算。`,
      })
    }
    return {
      startedAt: this.state.startedAt,
      today,
      week,
      month,
      all,
      series,
      recent: this.state.calls.slice(-60).reverse(),
      official: { ...official, gapUsd },
      alerts,
      pricingModels: Object.keys(this.pricing),
      rates: this.pricing,
    }
  }
}
