/** Auto-tune for this machine, this DSH profile, and the configured model. */

import fs from 'node:fs'
import os from 'node:os'
import { hashText } from './core.js'
import { cheapestRoute, resolvePrice } from './pricing.js'

export function hardwareFacts(dataDir) {
  let diskFreeGB = null
  let diskTotalGB = null
  try {
    const stats = fs.statfsSync(dataDir)
    diskFreeGB = (stats.bavail * stats.bsize) / 1e9
    diskTotalGB = (stats.blocks * stats.bsize) / 1e9
  } catch {
    // statfs is unavailable on some Node builds; disk is informational only.
  }
  const cpus = os.cpus()
  return {
    platform: `${os.platform()} ${os.release()} ${os.arch()}`,
    cpu: cpus[0]?.model?.trim() || 'unknown',
    cores: cpus.length,
    ramGB: os.totalmem() / 1e9,
    freeRamGB: os.freemem() / 1e9,
    diskFreeGB,
    diskTotalGB,
    node: process.versions.node,
    electron: process.versions.electron ?? '',
    host: os.hostname(),
  }
}

/** Collect provider/model routes exposed by the mounted LLM registry. */
export async function collectModelRoutes(ctx) {
  const llm = ctx.get?.('llm')
  if (!llm || typeof llm.listProviders !== 'function') return []
  let providers = []
  try {
    providers = llm.listProviders()
  } catch {
    return []
  }
  const routes = []
  for (const info of Array.isArray(providers) ? providers : []) {
    const provider = String(info?.id ?? info?.provider ?? info?.name ?? '').trim()
    if (!provider) continue
    try {
      const models = await llm.listModels(provider)
      for (const model of Array.isArray(models) ? models : []) {
        const id = String(model?.id ?? model?.model ?? '').trim()
        if (!id) continue
        routes.push({
          provider, model: id,
          label: String(model?.name ?? id),
          contextWindow: Number(model?.contextWindow ?? model?.context ?? 0) || 0,
          maxTokens: Number(model?.maxTokens ?? 0) || 0,
          reasoning: Boolean(model?.reasoning),
        })
      }
    } catch {
      // A provider with a configuration diagnostic must not stop auto-tune.
    }
  }
  return routes
}

function median(values) {
  const list = values.filter((value) => Number.isFinite(value) && value > 0).sort((a, b) => a - b)
  if (list.length === 0) return 0
  return list[Math.floor(list.length / 2)]
}

function sameProvider(a, b) {
  const norm = (value) => String(value ?? '').toLowerCase() === 'deepseek' ? 'deepseek-official' : String(value ?? '').toLowerCase()
  return norm(a) === norm(b)
}

/**
 * Pick settings that minimize expected token spend for this machine/profile.
 *
 * Rationale:
 *  - Indexing costs tokens; it only pays for sessions large enough to be read
 *    repeatedly, so short histories keep auto-index off.
 *  - Long histories get larger chapters and fewer model calls.
 *  - Low-RAM machines get a smaller sampled window and fewer calls.
 *  - A minimal, stable archive card preserves the prompt prefix/cache instead
 *    of injecting a changing summary every request.
 *  - Index calls use the cheapest sufficiently capable route at low reasoning.
 */
const TUNE_VERSION = 3

export function recommendSettings(input = {}) {
  const hardware = input.hardware ?? hardwareFacts(input.dataDir ?? process.cwd())
  const routes = Array.isArray(input.routes) ? input.routes : []
  const indexes = Array.isArray(input.indexes) ? input.indexes : []
  const sessions = Array.isArray(input.sessions) ? input.sessions : []
  const current = input.current ?? {}
  const usage = input.usage ?? {}

  const indexedChars = indexes.map((item) => Number(item?.stats?.chars ?? 0)).filter(Boolean)
  const sessionBytes = sessions.map((item) => Number(item?.sizeBytes ?? 0)).filter(Boolean)
  const observedChars = Math.max(median(indexedChars), median(sessionBytes) * 2.6, 0)
  const longest = Math.max(0, ...indexedChars, ...sessionBytes.map((value) => value * 2.6))
  const large = observedChars >= 60000 || longest >= 220000
  const huge = longest >= 500000
  const lowRam = hardware.ramGB < 8
  const lowDisk = hardware.diskFreeGB != null && hardware.diskFreeGB < 1.5

  const currentRoute = routes.find((route) => sameProvider(route.provider, current.provider) && route.model === current.model)
    ?? routes.find((route) => route.model === current.model)
    ?? routes[0]
  const currentPrice = currentRoute
    ? resolvePrice(currentRoute.provider, currentRoute.model, Date.now(), input.pricingOptions)
    : null
  const contextWindow = currentRoute?.contextWindow || currentPrice?.contextWindow || 262144
  const maxByContext = Math.max(120000, Math.min(700000, Math.floor(contextWindow * 0.65)))
  const maxByRam = lowRam ? 220000 : hardware.ramGB < 16 ? 480000 : 700000
  const recommendedMax = Math.min(maxByContext, maxByRam, huge ? 700000 : large ? 500000 : 260000)

  const cheapest = cheapestRoute(routes, Math.min(200000, Math.max(131072, contextWindow * 0.5)))
  let indexModel = ''
  // Reliability beats a nominally free route: auto-tune must never switch
  // indexing to a provider whose credential is missing or expired. The current
  // route is already proven by the live session, so keep it unless the user
  // explicitly configured another indexModel.
  if (current.provider && current.model) {
    indexModel = `${current.provider}/${current.model}`
  } else if (cheapest) {
    indexModel = `${cheapest.provider}/${cheapest.model}`
  }

  const autoIndex = !lowDisk && (large || longest >= 160000) && hardware.ramGB >= 6
  const chapterChars = huge ? 32000 : large ? 28000 : 18000
  const maxChapterCalls = huge ? 4 : large ? 5 : 6
  const dailyBudgetUsd = lowRam ? 1 : 1.5

  const reasons = []
  reasons.push(`CPU ${hardware.cores} 核 / RAM ${hardware.ramGB.toFixed(1)} GB${lowRam ? '（低内存档）' : ''}`)
  reasons.push(`会话规模：中位约 ${Math.round(observedChars).toLocaleString()} 字符，最长约 ${Math.round(longest).toLocaleString()} 字符`)
  reasons.push(`当前路由上下文 ${contextWindow.toLocaleString()} tokens；采样上限 ${recommendedMax.toLocaleString()} 字符`)
  reasons.push(autoIndex ? '长会话重复读取收益大于索引成本 → 开启自动索引' : '会话还不够长 → 暂不开自动索引，避免为少量内容付费')
  reasons.push(`索引模型：${indexModel || '跟随默认模型'}（优先使用已验证的当前路由；避免切到无凭据的免费路由）；推理强度 low`)
  reasons.push('档案卡使用固定最小提示，避免每次改写系统提示导致缓存失效')
  reasons.push(`章节 ${chapterChars.toLocaleString()} 字符、单次最多 ${maxChapterCalls} 次 AI 调用；大章节减少调用次数`)
  if (lowDisk) reasons.push('磁盘剩余空间不足 → 暂停自动索引')
  if (usage?.cache?.hitRate != null && usage.cache.hitRate > 0) {
    reasons.push(`今日缓存命中 ${(usage.cache.hitRate * 100).toFixed(1)}%；固定前缀比频繁改写更省`)
  }

  const recommended = {
    autoTune: true,
    autoIndex,
    autoIndexMinNewChars: huge ? 5000 : large ? 3500 : 2500,
    chapterChars,
    maxSessionChars: recommendedMax,
    maxChapterCalls,
    dailyBudgetUsd,
    contextCardMode: 'minimal',
    indexModel,
    indexReasoningEffort: 'low',
    toolOutputPreview: 400,
    readLimit: 12000,
    autoTuneFingerprint: hashText(JSON.stringify({
      v: TUNE_VERSION,
      cpu: hardware.cpu, cores: hardware.cores, ram: Math.round(hardware.ramGB),
      model: current.model, provider: current.provider, contextWindow,
      bucket: observedChars > 500000 ? 'huge' : observedChars > 60000 ? 'large' : 'small',
    })),
    autoTuneReasons: reasons,
    autoTuneAt: Date.now(),
    hardware,
  }
  return recommended
}
