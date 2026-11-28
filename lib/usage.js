/** API usage, exact token buckets, cost, cache savings, and anomaly ledger. */

import { priceBookRows, priceCall, resolvePrice, PRICE_SOURCES } from './pricing.js'
import { localDateKey } from './store.js'

const PRICING_VERSION = 2
const STATUS_VERSION = 3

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
    totalTokens: 0,
    costUsd: 0,
    costNoCacheUsd: 0,
    cacheSavingsUsd: 0,
    unpricedCalls: 0,
    unattributedCalls: 0,
    peakCalls: 0,
    offPeakCalls: 0,
    byModel: {},
  }
}

const SUM_FIELDS = [
  'calls', 'auxCalls', 'failedCalls', 'input', 'cacheRead', 'cacheWrite', 'output',
  'reasoning', 'totalTokens', 'costUsd', 'costNoCacheUsd', 'cacheSavingsUsd',
  'unpricedCalls', 'unattributedCalls', 'peakCalls', 'offPeakCalls',
]

function addInto(target, record) {
  target.calls += 1
  if (record.aux) target.auxCalls += 1
  if (record.status !== 'ok') target.failedCalls += 1
  target.input += record.input || 0
  target.cacheRead += record.cacheRead || 0
  target.cacheWrite += record.cacheWrite || 0
  target.output += record.output || 0
  target.reasoning += record.reasoning || 0
  target.totalTokens += record.totalTokens || 0
  target.costUsd += record.costUsd || 0
  target.costNoCacheUsd += record.costNoCacheUsd || 0
  target.cacheSavingsUsd += record.cacheSavingsUsd || 0
  if (record.peak) target.peakCalls += 1
  else target.offPeakCalls += 1
  if (!record.priced) target.unpricedCalls += 1
  if (!record.sessionId && !record.aux) target.unattributedCalls += 1
  const key = `${record.provider}/${record.model}`
  const model = target.byModel[key] ?? {
    calls: 0, input: 0, cacheRead: 0, output: 0, costUsd: 0, cacheSavingsUsd: 0, tier: record.priceTier || '',
  }
  model.calls += 1
  model.input += record.input || 0
  model.cacheRead += record.cacheRead || 0
  model.output += record.output || 0
  model.costUsd += record.costUsd || 0
  model.cacheSavingsUsd += record.cacheSavingsUsd || 0
  model.tier = record.priceTier || model.tier
  target.byModel[key] = model
}

function sumDays(days, keys) {
  const total = emptyDay()
  for (const key of keys) {
    const day = days[key]
    if (!day) continue
    for (const field of SUM_FIELDS) total[field] += Number(day[field] || 0)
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

function promptTokens(day) {
  return (day.input || 0) + (day.cacheRead || 0) + (day.cacheWrite || 0)
}

function aggregateCalls(calls) {
  const total = emptyDay()
  for (const call of calls) addInto(total, call)
  return total
}

function callsByDate(calls, dateKey) {
  return calls.filter((call) => localDateKey(new Date(call.ts)) === dateKey)
}

function cacheHitRate(day) {
  const prompt = promptTokens(day)
  return prompt > 0 ? day.cacheRead / prompt : 0
}

export class UsageLedger {
  constructor(store, options = {}) {
    this.store = store
    this.logger = options.logger ?? console
    this.config = options.config ?? {}
    this.state = {
      version: 2,
      pricingVersion: PRICING_VERSION,
      statusVersion: STATUS_VERSION,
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
      if (saved.pricingVersion !== PRICING_VERSION || saved.statusVersion !== STATUS_VERSION) this.repriceAll()
    }
    if (this.state.calls.length > 800) this.state.calls = this.state.calls.slice(-800)
    return this
  }

  /**
   * Recalculate every retained call from its exact DSH buckets with the current
   * official book. Day aggregates are rebuilt only for dates with retained
   * calls; older aggregate-only days keep their historical record.
   */
  repriceAll() {
    const affected = new Set()
    for (const call of this.state.calls) {
      // Older builds treated `tool-calls`/`length` finish reasons as errors.
      // Repair those explicit terminal success reasons; genuine failures keep
      // their structured error text.
      const benign = new Set(['tool-calls', 'tool_calls', 'length', 'max-tokens', 'stop', 'completed', '[object Object]'])
      if (call.status === 'error' && (benign.has(String(call.finishKind || '')) || benign.has(String(call.error || '')))) {
        call.status = 'ok'
        call.error = ''
      }
      const priced = priceCall(call, {
        pricing: this.config.pricing ?? {},
        deepseekHolidays: this.config.deepseekHolidays ?? [],
      })
      call.totalTokens = priced.totalTokens
      call.costUsd = priced.costUsd
      call.costNoCacheUsd = priced.noCacheCostUsd
      call.cacheSavingsUsd = priced.cacheSavingsUsd
      call.cacheHitRate = priced.cacheHitRate
      call.priced = priced.priced
      call.priceKey = priced.price?.key ?? ''
      call.priceLabel = priced.price?.label ?? ''
      call.priceTier = priced.tier ?? 'unknown'
      call.peak = Boolean(priced.price?.peak)
      call.inputRate = priced.price?.input ?? null
      call.outputRate = priced.price?.output ?? null
      call.cacheReadRate = priced.price?.cacheRead ?? null
      affected.add(localDateKey(new Date(call.ts)))
    }
    for (const dayKey of affected) {
      this.state.days[dayKey] = emptyDay()
      for (const call of this.state.calls) {
        if (localDateKey(new Date(call.ts)) === dayKey) addInto(this.state.days[dayKey], call)
      }
    }
    this.state.pricingVersion = PRICING_VERSION
    this.state.statusVersion = STATUS_VERSION
    this.dirty = true
    this.scheduleSave()
  }

  setConfig(config = {}) {
    this.config = { ...this.config, ...config }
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
    const ts = Number(record.ts) || Date.now()
    const dayKey = localDateKey(new Date(ts))
    const day = this.state.days[dayKey] ?? emptyDay()
    const priced = priceCall({ ...record, ts }, {
      pricing: this.config.pricing ?? {},
      deepseekHolidays: this.config.deepseekHolidays ?? [],
    })
    const entry = {
      ts,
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
      totalTokens: priced.totalTokens,
      durationMs: Number(record.durationMs) || 0,
      status: record.status || 'ok',
      finishKind: record.finishKind ? String(record.finishKind).slice(0, 80) : '',
      error: record.error ? String(record.error).slice(0, 240) : '',
      costUsd: priced.costUsd,
      costNoCacheUsd: priced.noCacheCostUsd,
      cacheSavingsUsd: priced.cacheSavingsUsd,
      cacheHitRate: priced.cacheHitRate,
      priced: priced.priced,
      priceKey: priced.price?.key ?? '',
      priceLabel: priced.price?.label ?? '',
      priceTier: priced.tier ?? 'unknown',
      peak: Boolean(priced.price?.peak),
      inputRate: priced.price?.input ?? null,
      outputRate: priced.price?.output ?? null,
      cacheReadRate: priced.price?.cacheRead ?? null,
    }
    addInto(day, entry)
    this.state.days[dayKey] = day
    this.state.calls.push(entry)
    if (this.state.calls.length > 800) this.state.calls.splice(0, this.state.calls.length - 800)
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

  /** Dashboard for one Session, used when the console scope is "current". */
  sessionDashboard(sessionId) {
    const now = Date.now()
    const id = String(sessionId)
    const calls = this.state.calls.filter((call) => call.sessionId === id)
    const todayKey = localDateKey()
    const todayCalls = callsByDate(calls, todayKey)
    const today = aggregateCalls(todayCalls)
    const week = aggregateCalls(calls.filter((call) => {
      const date = new Date(call.ts)
      return date.getTime() >= now - 7 * 86400000
    }))
    const month = aggregateCalls(calls.filter((call) => {
      const date = new Date(call.ts)
      return date.getTime() >= now - 30 * 86400000
    }))
    const all = aggregateCalls(calls)
    const lastHour = calls.filter((call) => call.ts >= now - 3600000)
    const lastMinute = calls.filter((call) => call.ts >= now - 60000)
    const lastCall = calls[calls.length - 1]
    const series = []
    for (let index = 23; index >= 0; index -= 1) {
      const start = new Date(now - index * 3600000)
      start.setMinutes(0, 0, 0)
      const end = start.getTime() + 3600000
      const bucket = calls.filter((call) => call.ts >= start.getTime() && call.ts < end)
      series.push({
        hour: start.getHours(),
        label: `${String(start.getHours()).padStart(2, '0')}:00`,
        calls: bucket.length,
        costUsd: bucket.reduce((sum, call) => sum + call.costUsd, 0),
        tokens: bucket.reduce((sum, call) => sum + (call.totalTokens || 0), 0),
        cacheRead: bucket.reduce((sum, call) => sum + call.cacheRead, 0),
        output: bucket.reduce((sum, call) => sum + call.output, 0),
      })
    }
    const cfg = this.config
    const alerts = []
    const hourly = Number(cfg.hourlyCallWarning ?? 120)
    if (lastHour.length >= hourly) {
      alerts.push({
        level: 'warn', code: 'hourly-burst',
        title: '本会话最近 1 小时调用量偏高',
        detail: `本会话最近 1 小时 ${lastHour.length} 次调用，阈值 ${hourly} 次。`,
      })
    }
    const perMinute = Number(cfg.minuteCallWarning ?? 20)
    if (lastMinute.length >= perMinute) {
      alerts.push({
        level: 'critical', code: 'minute-burst',
        title: '本会话最近 1 分钟调用量异常',
        detail: `本会话最近 1 分钟 ${lastMinute.length} 次调用。若不是你本人操作，请检查密钥。`,
      })
    }
    if (today.unpricedCalls > 0) {
      alerts.push({
        level: 'info', code: 'unpriced',
        title: '本会话存在未配置单价的模型',
        detail: `${today.unpricedCalls} 次调用只能统计 Token，费用按 0 计。`,
      })
    }
    if (today.failedCalls > 0) {
      alerts.push({
        level: 'info', code: 'failures',
        title: '本会话存在失败调用',
        detail: `${today.failedCalls} 次调用以错误或中止结束。`,
      })
    }
    const hit = cacheHitRate(today)
    if (today.calls >= 10 && hit < 0.2 && (today.input + today.cacheRead) > 200000) {
      alerts.push({
        level: 'info', code: 'cache-low',
        title: '本会话缓存命中率偏低',
        detail: `本会话缓存命中 ${(hit * 100).toFixed(1)}%。`,
      })
    }
    const priceNow = lastCall
      ? resolvePrice(lastCall.provider, lastCall.model, now, { deepseekHolidays: cfg.deepseekHolidays ?? [], pricing: cfg.pricing ?? {} })
      : null
    return {
      startedAt: this.state.startedAt,
      today, week, month, all,
      cache: {
        hitRate: hit,
        weekHitRate: cacheHitRate(week),
        monthHitRate: cacheHitRate(month),
        platformDiscountUsd: today.cacheSavingsUsd,
        savingsUsd: today.cacheSavingsUsd,
        costNoCacheUsd: today.costNoCacheUsd,
        promptTokens: promptTokens(today),
      },
      series,
      recent: calls.slice(-80).reverse(),
      official: { ...(this.state.official ?? {}), gapUsd: null, scope: 'account-level', note: '官方账单是账户级数据；当前为单会话视图，不做官方差额判断。' },
      alerts,
      pricing: priceBookRows(now, { deepseekHolidays: cfg.deepseekHolidays ?? [], pricing: cfg.pricing ?? {} }),
      sources: PRICE_SOURCES,
      priceNow,
      peakNow: priceNow?.peak ?? false,
      scope: { kind: 'session', sessionId: id, retainedCalls: calls.length, note: '本插件只保留最近 800 次调用的明细；更早已按日聚合。' },
    }
  }

  dashboard() {
    const now = Date.now()
    const today = this.today()
    const week = sumDays(this.state.days, recentDayKeys(7))
    const month = sumDays(this.state.days, recentDayKeys(30))
    const all = sumDays(this.state.days, Object.keys(this.state.days))
    const lastHour = this.state.calls.filter((call) => call.ts >= now - 3600000)
    const lastMinute = this.state.calls.filter((call) => call.ts >= now - 60000)
    const lastCall = this.state.calls[this.state.calls.length - 1]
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
        tokens: calls.reduce((sum, call) => sum + (call.totalTokens || 0), 0),
        cacheRead: calls.reduce((sum, call) => sum + call.cacheRead, 0),
        output: calls.reduce((sum, call) => sum + call.output, 0),
      })
    }
    const official = this.state.official ?? {}
    const officialToday = official.date === localDateKey() && official.amountUsd !== null && official.amountUsd !== undefined && Number.isFinite(Number(official.amountUsd))
      ? Number(official.amountUsd) : null
    const gapUsd = officialToday === null ? null : Number((officialToday - today.costUsd).toFixed(6))
    const cfg = this.config
    const alerts = []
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
        detail: `${today.unpricedCalls} 次调用只能统计 Token，费用按 0 计。请在价格表中补充该模型。`,
      })
    }
    if (today.failedCalls > 0) {
      alerts.push({
        level: 'info', code: 'failures',
        title: '今日存在失败调用',
        detail: `${today.failedCalls} 次调用以错误或中止结束。异常重试也会消耗预算。`,
      })
    }
    const hit = cacheHitRate(today)
    if (today.calls >= 10 && hit < 0.2 && (today.input + today.cacheRead) > 200000) {
      alerts.push({
        level: 'info', code: 'cache-low',
        title: '缓存命中率偏低',
        detail: `今日缓存命中 ${(hit * 100).toFixed(1)}%。请避免频繁改写系统提示/历史前缀，并尽量使用稳定的档案卡。`,
      })
    }
    const priceNow = lastCall
      ? resolvePrice(lastCall.provider, lastCall.model, now, { deepseekHolidays: cfg.deepseekHolidays ?? [], pricing: cfg.pricing ?? {} })
      : null
    return {
      startedAt: this.state.startedAt,
      today,
      week,
      month,
      all,
      cache: {
        hitRate: hit,
        weekHitRate: cacheHitRate(week),
        monthHitRate: cacheHitRate(month),
        // This is a DeepSeek platform cache discount, not a Super DSH saving.
        platformDiscountUsd: today.cacheSavingsUsd,
        savingsUsd: today.cacheSavingsUsd,
        costNoCacheUsd: today.costNoCacheUsd,
        promptTokens: promptTokens(today),
      },
      series,
      recent: this.state.calls.slice(-80).reverse(),
      official: { ...official, gapUsd },
      alerts,
      pricing: priceBookRows(now, { deepseekHolidays: cfg.deepseekHolidays ?? [], pricing: cfg.pricing ?? {} }),
      sources: PRICE_SOURCES,
      priceNow,
      peakNow: priceNow?.peak ?? false,
    }
  }
}
