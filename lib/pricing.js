/**
 * Official model price book used by Super DSH.
 *
 * Units: USD per 1,000,000 tokens. DeepSeek publishes peak/off-peak rates;
 * off-peak is 50% of peak. Peak is 01:00-04:00 and 06:00-10:00 UTC, Monday
 * through Friday, excluding Chinese public holidays. Holiday overrides are
 * configuration, because official holiday calendars change every year.
 *
 * Sources (checked 2026-11-28):
 *  - DeepSeek: https://api-docs.deepseek.com/quick_start/pricing
 *  - Kimi / Moonshot: https://platform.kimi.com/docs/pricing/chat
 *  - DSH pi-ai catalog (bundled): @earendil-works/pi-ai/dist/providers/data/*.json
 */

export const PRICE_SOURCES = {
  deepseek: {
    label: 'DeepSeek 官方价目表',
    url: 'https://api-docs.deepseek.com/quick_start/pricing',
    currency: 'USD',
    note: '峰时 01:00-04:00、06:00-10:00 UTC（周一至周五，中国法定节假日除外）；谷时价格为峰时 50%。缓存命中按 cacheRead 单独计费；缓存写入为 0。',
  },
  kimi: {
    label: 'Kimi / Moonshot 官方价目表',
    url: 'https://platform.kimi.com/docs/pricing/chat',
    currency: 'USD',
    note: 'Kimi 自动启用上下文缓存；缓存命中按优惠价。K3 系列缓存写入按 TTL 单独计费，本表按官方 USD 目录价折算；实际账单以平台为准。',
  },
  openai: {
    label: 'OpenAI API 价目表',
    url: 'https://openai.com/api/pricing/',
    currency: 'USD',
    note: '按官方 USD 目录价；缓存命中按输入价的 10% 估算。实际账单以平台为准。',
  },
  anthropic: {
    label: 'Anthropic Claude 价目表',
    url: 'https://www.anthropic.com/pricing',
    currency: 'USD',
    note: '按官方 USD 目录价；Claude 缓存读取约为输入价 10%，缓存写入约为输入价 125%。',
  },
  zhipu: {
    label: '智谱 GLM 价目表',
    url: 'https://open.bigmodel.cn/pricing',
    currency: 'CNY',
    note: '按人民币目录价折算为 USD（1 USD ≈ 7.1 CNY）；缓存价以平台实际规则为准。',
  },
  dashscope: {
    label: '阿里云百炼 / 千问价目表',
    url: 'https://www.alibabacloud.com/help/en/model-studio/models',
    currency: 'CNY',
    note: '按人民币目录价折算为 USD（1 USD ≈ 7.1 CNY）；不同地域和上下文档位价格可能不同。',
  },
  free: {
    label: 'Our Free Model',
    url: 'https://github.com/',
    currency: 'USD',
    note: '该路由由本地插件提供免费额度；本表按 0 计费。',
  },
}

/**
 * Exact catalog rates. `key` is `provider/model` exactly as DSH reports it.
 * `peakInput`/`peakOutput`/`peakCacheRead` are DeepSeek's peak rates; the
 * base fields are the published peak values for consistency, and off-peak is
 * derived with `offPeakMultiplier`.
 */
export const PRICE_BOOK = {
  'deepseek-official/deepseek-flash': {
    input: 0.3, output: 1.2, cacheRead: 0.006, cacheWrite: 0,
    contextWindow: 1000000, maxTokens: 384000,
    source: 'deepseek', peak: true, offPeakMultiplier: 0.5,
    aliases: ['deepseek-v4-flash', 'deepseek-v4-flash-vision-exp'],
    label: 'DeepSeek V4.1 Flash',
  },
  'deepseek-official/deepseek-v4-pro': {
    input: 1.32, output: 3.96, cacheRead: 0.044, cacheWrite: 0,
    contextWindow: 1000000, maxTokens: 384000,
    source: 'deepseek', peak: true, offPeakMultiplier: 0.5,
    label: 'DeepSeek V4 Pro',
  },
  'deepseek-official/deepseek-chat': {
    input: 0.3, output: 1.2, cacheRead: 0.006, cacheWrite: 0,
    contextWindow: 1000000, maxTokens: 384000,
    source: 'deepseek', peak: true, offPeakMultiplier: 0.5,
    label: 'DeepSeek Chat（兼容路由，按 Flash 计）',
  },
  'deepseek-official/deepseek-reasoner': {
    input: 0.6, output: 2.4, cacheRead: 0.012, cacheWrite: 0,
    contextWindow: 1000000, maxTokens: 384000,
    source: 'deepseek', peak: true, offPeakMultiplier: 0.5,
    label: 'DeepSeek Reasoner（兼容路由，按 2× Flash 计）',
  },
  'kimi-coding/k3': {
    input: 3, output: 15, cacheRead: 0.3, cacheWrite: 0,
    contextWindow: 1048576, maxTokens: 131072, source: 'kimi', peak: false, label: 'Kimi K3',
  },
  'kimi-coding/k3-256k': {
    input: 0, output: 0, cacheRead: 0, cacheWrite: 0,
    contextWindow: 262144, maxTokens: 131072, source: 'kimi', peak: false, label: 'Kimi K3-256K（免费额度）',
  },
  'kimi-coding/k3.1-pro': {
    input: 2, output: 10, cacheRead: 0.2, cacheWrite: 0,
    contextWindow: 1048576, maxTokens: 131072, source: 'kimi', peak: false, label: 'Kimi K3.1 Pro',
  },
  'kimi-coding/k3.1-pro-highspeed': {
    input: 4, output: 20, cacheRead: 0.4, cacheWrite: 0,
    contextWindow: 1048576, maxTokens: 131072, source: 'kimi', peak: false, label: 'Kimi K3.1 Pro HighSpeed',
  },
  'kimi-coding/kimi-for-coding': {
    input: 0.95, output: 4, cacheRead: 0.19, cacheWrite: 0,
    contextWindow: 1048576, maxTokens: 32768, source: 'kimi', peak: false, label: 'Kimi For Coding',
  },
  'kimi-coding/kimi-for-coding-highspeed': {
    input: 1.9, output: 8, cacheRead: 0.38, cacheWrite: 0,
    contextWindow: 262144, maxTokens: 32768, source: 'kimi', peak: false, label: 'Kimi For Coding HighSpeed',
  },
  'moonshotai/kimi-k2.6': {
    input: 0.95, output: 4, cacheRead: 0.16, cacheWrite: 0,
    contextWindow: 262144, maxTokens: 262144, source: 'kimi', peak: false, label: 'Kimi K2.6',
  },
  'moonshotai/kimi-k2.7-code': {
    input: 0.95, output: 4, cacheRead: 0.19, cacheWrite: 0,
    contextWindow: 262144, maxTokens: 262144, source: 'kimi', peak: false, label: 'Kimi K2.7 Code',
  },
  'moonshotai/kimi-k2.7-code-highspeed': {
    input: 1.9, output: 8, cacheRead: 0.38, cacheWrite: 0,
    contextWindow: 262144, maxTokens: 262144, source: 'kimi', peak: false, label: 'Kimi K2.7 Code HighSpeed',
  },
  'moonshotai/kimi-k3': {
    input: 3, output: 15, cacheRead: 0.3, cacheWrite: 0,
    contextWindow: 1048576, maxTokens: 1048576, source: 'kimi', peak: false, label: 'Kimi K3',
  },
  'moonshotai/kimi-k3.1-pro': {
    input: 2, output: 10, cacheRead: 0.2, cacheWrite: 0,
    contextWindow: 1048576, maxTokens: 1048576, source: 'kimi', peak: false, label: 'Kimi K3.1 Pro',
  },
  'moonshotai-cn/kimi-k2.6': {
    input: 0.95, output: 4, cacheRead: 0.16, cacheWrite: 0,
    contextWindow: 262144, maxTokens: 262144, source: 'kimi', peak: false, label: 'Kimi K2.6（CN）',
  },
  'moonshotai-cn/kimi-k2.7-code': {
    input: 0.95, output: 4, cacheRead: 0.19, cacheWrite: 0,
    contextWindow: 262144, maxTokens: 262144, source: 'kimi', peak: false, label: 'Kimi K2.7 Code（CN）',
  },
  'moonshotai-cn/kimi-k2.7-code-highspeed': {
    input: 1.9, output: 8, cacheRead: 0.38, cacheWrite: 0,
    contextWindow: 262144, maxTokens: 262144, source: 'kimi', peak: false, label: 'Kimi K2.7 Code HighSpeed（CN）',
  },
  'moonshotai-cn/kimi-k3': {
    input: 3, output: 15, cacheRead: 0.3, cacheWrite: 0,
    contextWindow: 1048576, maxTokens: 1048576, source: 'kimi', peak: false, label: 'Kimi K3（CN）',
  },
  'moonshotai-cn/kimi-k3.1-pro': {
    input: 2, output: 10, cacheRead: 0.2, cacheWrite: 0,
    contextWindow: 1048576, maxTokens: 1048576, source: 'kimi', peak: false, label: 'Kimi K3.1 Pro（CN）',
  },
  'openai/gpt-5.2': {
    input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 1.25,
    contextWindow: 400000, maxTokens: 128000, source: 'openai', peak: false,
    label: 'OpenAI GPT-5.2（参考价）', aliases: ['gpt-5.2', 'gpt-5-2'],
  },
  'openai/gpt-5.1': {
    input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 1.25,
    contextWindow: 400000, maxTokens: 128000, source: 'openai', peak: false,
    label: 'OpenAI GPT-5.1（参考价）', aliases: ['gpt-5.1'],
  },
  'openai/gpt-5': {
    input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 1.25,
    contextWindow: 400000, maxTokens: 128000, source: 'openai', peak: false,
    label: 'OpenAI GPT-5（参考价）',
  },
  'openai/gpt-5-mini': {
    input: 0.25, output: 2, cacheRead: 0.025, cacheWrite: 0.25,
    contextWindow: 400000, maxTokens: 128000, source: 'openai', peak: false,
    label: 'OpenAI GPT-5 mini（参考价）',
  },
  'openai/gpt-4.1': {
    input: 2, output: 8, cacheRead: 0.5, cacheWrite: 2,
    contextWindow: 1000000, maxTokens: 32768, source: 'openai', peak: false,
    label: 'OpenAI GPT-4.1（参考价）',
  },
  'openai/gpt-4.1-mini': {
    input: 0.4, output: 1.6, cacheRead: 0.1, cacheWrite: 0.4,
    contextWindow: 1000000, maxTokens: 32768, source: 'openai', peak: false,
    label: 'OpenAI GPT-4.1 mini（参考价）',
  },
  'openai/o4-mini': {
    input: 1.1, output: 4.4, cacheRead: 0.275, cacheWrite: 1.1,
    contextWindow: 200000, maxTokens: 100000, source: 'openai', peak: false,
    label: 'OpenAI o4-mini（参考价）',
  },
  'anthropic/claude-opus-4-5': {
    input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75,
    contextWindow: 200000, maxTokens: 64000, source: 'anthropic', peak: false,
    label: 'Claude Opus 4.5（参考价）', aliases: ['claude-opus-4-5', 'claude-opus-4.5'],
  },
  'anthropic/claude-sonnet-4-5': {
    input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75,
    contextWindow: 200000, maxTokens: 64000, source: 'anthropic', peak: false,
    label: 'Claude Sonnet 4.5（参考价）', aliases: ['claude-sonnet-4-5', 'claude-sonnet-4.5'],
  },
  'anthropic/claude-haiku-4-5': {
    input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25,
    contextWindow: 200000, maxTokens: 64000, source: 'anthropic', peak: false,
    label: 'Claude Haiku 4.5（参考价）', aliases: ['claude-haiku-4-5', 'claude-haiku-4.5'],
  },
  'zhipu/glm-5.3': {
    input: 0.85, output: 3.4, cacheRead: 0.17, cacheWrite: 0,
    contextWindow: 200000, maxTokens: 128000, source: 'zhipu', peak: false,
    label: '智谱 GLM-5.3（参考价）', aliases: ['glm-5.3'],
  },
  'zhipu/glm-5.3-flash': {
    input: 0.28, output: 1.13, cacheRead: 0.056, cacheWrite: 0,
    contextWindow: 200000, maxTokens: 128000, source: 'zhipu', peak: false,
    label: '智谱 GLM-5.3 Flash（参考价）', aliases: ['glm-5.3-flash'],
  },
  'zhipu/glm-4.7': {
    input: 0.56, output: 2.25, cacheRead: 0.11, cacheWrite: 0,
    contextWindow: 200000, maxTokens: 128000, source: 'zhipu', peak: false,
    label: '智谱 GLM-4.7（参考价）', aliases: ['glm-4.7'],
  },
  'zhipu/glm-4.6': {
    input: 0.56, output: 2.25, cacheRead: 0.11, cacheWrite: 0,
    contextWindow: 200000, maxTokens: 128000, source: 'zhipu', peak: false,
    label: '智谱 GLM-4.6（参考价）', aliases: ['glm-4.6'],
  },
  'zhipu/glm-4.5-air': {
    input: 0.14, output: 0.56, cacheRead: 0.028, cacheWrite: 0,
    contextWindow: 128000, maxTokens: 96000, source: 'zhipu', peak: false,
    label: '智谱 GLM-4.5 Air（参考价）', aliases: ['glm-4.5-air'],
  },
  'dashscope/qwen3-max': {
    input: 0.85, output: 3.4, cacheRead: 0.17, cacheWrite: 0,
    contextWindow: 262144, maxTokens: 65536, source: 'dashscope', peak: false,
    label: '千问 Qwen3-Max（参考价）', aliases: ['qwen3-max', 'qwen-max'],
  },
  'dashscope/qwen3-coder-plus': {
    input: 0.56, output: 2.25, cacheRead: 0.11, cacheWrite: 0,
    contextWindow: 1048576, maxTokens: 65536, source: 'dashscope', peak: false,
    label: '千问 Qwen3-Coder-Plus（参考价）', aliases: ['qwen3-coder-plus'],
  },
  'dashscope/qwen-plus': {
    input: 0.11, output: 0.28, cacheRead: 0.022, cacheWrite: 0,
    contextWindow: 131072, maxTokens: 32768, source: 'dashscope', peak: false,
    label: '千问 Qwen-Plus（参考价）', aliases: ['qwen-plus'],
  },
  'dashscope/qwen-turbo': {
    input: 0.04, output: 0.08, cacheRead: 0.008, cacheWrite: 0,
    contextWindow: 131072, maxTokens: 16384, source: 'dashscope', peak: false,
    label: '千问 Qwen-Turbo（参考价）', aliases: ['qwen-turbo'],
  },
  'our-free-model/*': {
    input: 0, output: 0, cacheRead: 0, cacheWrite: 0,
    contextWindow: 1048576, maxTokens: 262144, source: 'free', peak: false, label: 'Our Free Model（免费）',
  },
  'our-free-model-region/*': {
    input: 0, output: 0, cacheRead: 0, cacheWrite: 0,
    contextWindow: 262144, maxTokens: 131072, source: 'free', peak: false, label: 'Our Free Model Region（免费）',
  },
}

/** Return true during DeepSeek's peak window, in UTC. */
export function isDeepSeekPeak(timestamp = Date.now(), holidays = []) {
  const date = new Date(timestamp)
  const day = date.getUTCDay()
  if (day === 0 || day === 6) return false
  const key = date.toISOString().slice(0, 10)
  if (Array.isArray(holidays) && holidays.includes(key)) return false
  const hour = date.getUTCHours()
  return (hour >= 1 && hour < 4) || (hour >= 6 && hour < 10)
}

function normalizeProvider(provider) {
  const value = String(provider ?? '').toLowerCase()
  if (value === 'deepseek') return 'deepseek-official'
  if (value === 'openai-official' || value === 'azure-openai') return 'openai'
  if (value === 'claude' || value === 'anthropic-official') return 'anthropic'
  if (value === 'bigmodel' || value === 'glm' || value === 'zhipu-ai') return 'zhipu'
  if (value === 'aliyun' || value === 'alibaba' || value === 'qwen' || value === 'dashscope-cn') return 'dashscope'
  return value
}

function findEntry(provider, model) {
  const p = normalizeProvider(provider)
  const m = String(model ?? '')
  const exact = PRICE_BOOK[`${p}/${m}`]
  if (exact) return { key: `${p}/${m}`, entry: exact }
  for (const [key, entry] of Object.entries(PRICE_BOOK)) {
    if (!key.endsWith('/*')) continue
    if (`${p}/`.startsWith(key.slice(0, -1))) return { key, entry }
  }
  for (const [key, entry] of Object.entries(PRICE_BOOK)) {
    if (Array.isArray(entry.aliases) && entry.aliases.includes(m) && key.startsWith(`${p}/`)) {
      return { key, entry }
    }
  }
  // Some DSH adapters expose a provider brand (openai-codex, claude-code,
  // qwen-portal) rather than the billing family. Match a known model id once,
  // only when the model is unambiguous.
  const byModel = Object.entries(PRICE_BOOK).filter(([key, entry]) => {
    if (key.includes('/*')) return false
    const model = key.slice(key.indexOf('/') + 1)
    return model === m || (Array.isArray(entry.aliases) && entry.aliases.includes(m))
  })
  if (byModel.length === 1) return { key: byModel[0][0], entry: byModel[0][1] }
  return null
}

/**
 * Resolve the rates that apply to one route at one instant.
 * @returns effective per-million rates plus tier/source metadata, or null.
 */
export function resolvePrice(provider, model, timestamp = Date.now(), options = {}) {
  const found = findEntry(provider, model)
  if (!found) return null
  const override = options.pricing?.[found.key]
    ?? options.pricing?.[`${normalizeProvider(provider)}/${model}`]
    ?? null
  const entry = override
    ? {
        ...found.entry,
        ...Object.fromEntries(['input', 'output', 'cacheRead', 'cacheWrite'].filter((key) => Number.isFinite(Number(override[key]))).map((key) => [key, Number(override[key])])),
        source: 'custom',
        label: `${found.entry.label}（自定义单价）`,
      }
    : found.entry
  const peak = entry.peak === true && isDeepSeekPeak(timestamp, options.deepseekHolidays ?? [])
  const factor = entry.peak === true ? (peak ? 1 : (entry.offPeakMultiplier ?? 0.5)) : 1
  return {
    key: found.key,
    label: entry.label,
    source: entry.source,
    sourceInfo: PRICE_SOURCES[entry.source] ?? null,
    currency: 'USD',
    unit: 'per 1M tokens',
    tier: peak ? 'peak' : entry.peak ? 'off-peak' : 'standard',
    peak: Boolean(peak),
    contextWindow: entry.contextWindow,
    maxTokens: entry.maxTokens,
    input: Number((entry.input * factor).toFixed(9)),
    output: Number((entry.output * factor).toFixed(9)),
    cacheRead: Number((entry.cacheRead * factor).toFixed(9)),
    cacheWrite: Number((entry.cacheWrite * factor).toFixed(9)),
    base: { input: entry.input, output: entry.output, cacheRead: entry.cacheRead, cacheWrite: entry.cacheWrite },
    offPeakMultiplier: entry.offPeakMultiplier ?? 1,
  }
}

/**
 * Exact cost of one provider attempt.
 *
 * DSH's usage buckets are:
 *  - input: uncached input (cache miss)
 *  - cacheRead: cached input (cache hit)
 *  - cacheWrite: cache write
 *  - output: generated output; reasoning tokens are a subset, never added again
 *
 * This is intentionally not "input + cacheRead + cacheWrite" repriced at the
 * miss rate: cache hits are billed at their own cheaper rate.
 */
export function priceCall(record, options = {}) {
  const price = resolvePrice(record.provider, record.model, record.ts, options)
  const tier = price?.tier ?? 'unknown'
  const input = Math.max(0, Number(record.input) || 0)
  const cacheRead = Math.max(0, Number(record.cacheRead) || 0)
  const cacheWrite = Math.max(0, Number(record.cacheWrite) || 0)
  const output = Math.max(0, Number(record.output) || 0)
  const totalTokens = input + cacheRead + cacheWrite + output
  if (!price) {
    return {
      priced: false, price: null, totalTokens, tier,
      costUsd: 0, noCacheCostUsd: 0, cacheSavingsUsd: 0,
      cacheHitRate: totalTokens > 0 ? cacheRead / (input + cacheRead + cacheWrite) : 0,
    }
  }
  const costUsd = (input * price.input + cacheRead * price.cacheRead + cacheWrite * price.cacheWrite + output * price.output) / 1e6
  const noCacheCostUsd = ((input + cacheRead + cacheWrite) * price.input + output * price.output) / 1e6
  const promptTokens = input + cacheRead + cacheWrite
  return {
    priced: true,
    price,
    totalTokens,
    tier,
    costUsd,
    noCacheCostUsd,
    cacheSavingsUsd: Math.max(0, noCacheCostUsd - costUsd),
    cacheHitRate: promptTokens > 0 ? cacheRead / promptTokens : 0,
  }
}

/** Flatten the price book for the console's price table. */
export function priceBookRows(timestamp = Date.now(), options = {}) {
  const rows = []
  const seen = new Set()
  for (const key of Object.keys(PRICE_BOOK)) {
    if (key.includes('/*')) continue
    const slash = key.indexOf('/')
    const provider = key.slice(0, slash)
    const model = key.slice(slash + 1)
    const price = resolvePrice(provider, model, timestamp, options)
    if (!price) continue
    const dedupe = `${price.label}|${price.input}|${price.cacheRead}|${price.output}`
    if (seen.has(dedupe)) continue
    seen.add(dedupe)
    rows.push({
      key, provider, model,
      label: price.label,
      input: price.input,
      cacheRead: price.cacheRead,
      cacheWrite: price.cacheWrite,
      output: price.output,
      tier: price.tier,
      contextWindow: price.contextWindow,
      source: price.source,
      sourceLabel: price.sourceInfo?.label ?? '',
      sourceUrl: price.sourceInfo?.url ?? '',
    })
  }
  return rows
}

/** The cheapest priced route with a sufficient context window. */
export function cheapestRoute(routes, minimumContext = 131072, options = {}) {
  const candidates = []
  for (const route of Array.isArray(routes) ? routes : []) {
    const price = resolvePrice(route.provider, route.model, Date.now(), options)
    if (!price) continue
    if ((price.contextWindow ?? 0) < minimumContext) continue
    // Cost of a representative 10k input + 2k cache hit + 1k output call.
    const sample = (10000 * price.input + 2000 * price.cacheRead + 1000 * price.output) / 1e6
    candidates.push({ ...route, price, sampleCostUsd: sample })
  }
  candidates.sort((a, b) => a.sampleCostUsd - b.sampleCostUsd || a.model.localeCompare(b.model))
  return candidates[0] ?? null
}
