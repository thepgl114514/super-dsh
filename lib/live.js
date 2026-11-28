/**
 * Live tool-output optimizer.
 *
 * This is the layer DSH itself does not provide: compress a large *current*
 * tool result before it enters the model context, keep the exact original on
 * disk, and let the model retrieve it with `super_expand`.
 *
 * Design rules:
 *  - reversible: no spill, no compression;
 *  - text-only: images/binary/mixed blocks are untouched;
 *  - never-worse: the replacement must be <= 72% of the original bytes and
 *    save at least 500 bytes, otherwise the original passes through;
 *  - errors are never compressed;
 *  - compressed bytes are fixed once written, so the prompt cache stays warm.
 */

import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { defineTool } from './define-tool.js'

const MIN_BYTES = 1400
const MAX_BYTES = 8 * 1024 * 1024
const KEEP_RATIO = 0.72
const MIN_SAVING = 500
const DEDUPE_TTL = 600000
const ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789'

function bytesOf(text) {
  return Buffer.byteLength(text, 'utf8')
}

function tokensOf(bytes) {
  return Math.round(bytes / 3.6)
}

function shortId(prefix) {
  let out = prefix
  for (let i = 0; i < 6; i += 1) out += ID_CHARS[crypto.randomInt(ID_CHARS.length)]
  return out
}

function flattenText(decision, result) {
  const content = decision?.content !== undefined ? decision.content : result?.content
  if (!Array.isArray(content) || content.length === 0) return null
  const parts = []
  for (const block of content) {
    if (!block || block.type !== 'text' || typeof block.text !== 'string') return null
    parts.push(block.text)
  }
  return parts.join('\n')
}

function errorLike(text) {
  return /(^|\n)\s*(error|fatal|traceback|exception|failed|assert(?:ion)?|timeout)\b/i.test(text)
}

/** Compact JSON without changing its meaning. */
function compactJson(text) {
  try {
    const value = JSON.parse(text)
    if (value === null || typeof value !== 'object') return ''
    const compact = JSON.stringify(value)
    return compact.length < text.length ? compact : ''
  } catch {
    return ''
  }
}

/** JSONL/NDJSON: parse each non-empty line and compact it. */
function compactJsonl(text) {
  const lines = text.split(/\r?\n/u).filter((line) => line.trim().length > 0)
  if (lines.length < 8) return ''
  const out = []
  for (const line of lines) {
    try {
      const value = JSON.parse(line)
      if (value === null || typeof value !== 'object') return ''
      out.push(JSON.stringify(value))
    } catch {
      return ''
    }
  }
  return out.join('\n')
}

/**
 * Structure-aware text window. Head, tail, explicit error lines and an even
 * middle sample survive; line identity is kept. This is deliberately
 * conservative: callers still apply the never-worse gate.
 */
function windowText(text, maxChars) {
  const lines = text.split(/\r?\n/u)
  if (lines.length >= 12) {
    const headCount = Math.max(5, Math.min(40, Math.floor(lines.length * 0.25)))
    const tailCount = Math.max(5, Math.min(24, Math.floor(lines.length * 0.2)))
    const head = lines.slice(0, headCount)
    const tail = lines.slice(-tailCount)
    const middle = lines.slice(headCount, -tailCount)
    const errors = lines.filter((line) => /error|fatal|traceback|timeout|failed|assert|exception/i.test(line)).slice(0, 16)
    const stride = Math.max(1, Math.ceil(middle.length / 12))
    const sampled = middle.filter((_, index) => index % stride === 0).slice(0, 16)
    const seen = new Set()
    const selected = [...head, ...sampled, ...tail, ...errors].filter((line) => {
      if (seen.has(line)) return false
      seen.add(line)
      return true
    })
    let out = selected.join('\n')
    if (out.length > maxChars) out = out.slice(0, Math.max(200, maxChars - 80))
    return `${out}\n…[super-dsh: head/tail/error/stride sample; expand id to read the exact original]`
  }
  if (text.length <= maxChars) return text
  const head = Math.floor(maxChars * 0.65)
  const tail = Math.max(120, maxChars - head - 80)
  return `${text.slice(0, head)}\n…[super-dsh: middle omitted; expand id for exact original]\n${text.slice(-tail)}`
}

export class LiveToolOptimizer {
  constructor({ ctx, dataDir, logger, config = {} }) {
    this.ctx = ctx
    this.logger = logger
    this.dataDir = dataDir
    this.config = {
      enabled: config.liveCompress !== false,
      // Strict lossless is the default. Dedupe stubs are an explicit opt-in,
      // because a model that ignores the stub loses the original context.
      losslessOnly: config.liveLossless !== false,
      dedupe: config.liveDedupe === true,
      minBytes: Math.max(400, Number(config.liveMinBytes) || MIN_BYTES),
      dedupeTtlMs: Math.max(1000, Number(config.liveDedupeTtlMs) || DEDUPE_TTL),
      maxBytes: Math.max(64 * 1024, Number(config.liveMaxBytes) || MAX_BYTES),
    }
    this.spillDir = path.join(dataDir, 'spill')
    this.indexPath = path.join(dataDir, 'live-index.json')
    this.index = new Map()
    this.dedupe = new Map()
    this.stats = {
      compressions: 0, dedupes: 0, bytesBefore: 0, bytesAfter: 0,
      savedBytes: 0, avoidedTokens: 0, skipped: 0, lastSkip: '',
      byTool: new Map(), recent: [],
    }
    this.saveTimer = null
    this.disposers = []
  }

  async load() {
    try {
      const raw = JSON.parse(await fsp.readFile(this.indexPath, 'utf8'))
      for (const [id, value] of Object.entries(raw || {})) {
        if (value && typeof value.locator === 'string') this.index.set(id, value)
      }
    } catch {
      // A missing index is normal on first run; the marker still carries the
      // locator, so an old id can be traced manually.
    }
  }

  setConfig(patch = {}) {
    if (patch.liveCompress !== undefined) this.config.enabled = Boolean(patch.liveCompress)
    if (patch.liveDedupe !== undefined) this.config.dedupe = Boolean(patch.liveDedupe)
    if (patch.liveMinBytes !== undefined) this.config.minBytes = Math.max(400, Number(patch.liveMinBytes) || MIN_BYTES)
    if (patch.liveDedupeTtlMs !== undefined) this.config.dedupeTtlMs = Math.max(1000, Number(patch.liveDedupeTtlMs) || DEDUPE_TTL)
  }

  attach() {
    if (this.attached) return
    this.attached = true
    this.ctx.on('tools/post-execute', async (exec, result, next) => {
      const decision = await next()
      return this.#transform(exec, result, decision)
    }, { prepend: true })

    this.ctx.tools.register(defineTool({
      name: 'super_expand',
      description: 'Retrieve the FULL ORIGINAL text behind a [super-dsh #id ...] compressed tool-output notice. Use it when an omitted region may contain the detail you need; do not guess from the preview.',
      parameters: {
        id: { type: 'string', required: true, description: 'The short id from the [super-dsh #id ...] notice.' },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args, value) => [{ type: 'text', text: value?.text || value?.error || 'not found' }],
      },
      execute: async (args) => {
        const id = String(args?.id ?? '').trim()
        const entry = this.index.get(id)
        if (!entry) return { error: 'unknown or expired id. The original locator is printed in the original notice; use read on that path.' }
        const text = await this.#readSpill(entry.locator)
        if (typeof text === 'string' && text.length > 0) return { text, locator: entry.locator, truncated: false }
        return { error: `The exact original is still stored at: ${entry.locator}. Use read on that path.`, locator: entry.locator }
      },
    }))
  }

  async #transform(exec, result, decision) {
    if (!this.config.enabled) return decision
    if (!decision || decision.kind !== 'accept' || Object.prototype.hasOwnProperty.call(decision, 'value')) return decision
    if (exec?.name === 'read' || exec?.name === 'super_expand' || exec?.name === 'super_context') return decision
    if (exec?.parent !== undefined) return decision
    const text = flattenText(decision, result)
    if (!text || result?.isError === true || text.length > this.config.maxBytes) return decision
    // Never touch another compressor's notice; it means both layers are on.
    if (text.includes('[save-token #') || text.includes('[super-dsh #')) return decision
    if (text.trim().length === 0) return decision
    const sessionId = String(exec?.agent?.session?.header?.id || exec?.sessionId || '')
    if (!sessionId) return decision

    const bytes = bytesOf(text)
    if (!this.config.losslessOnly && this.config.dedupe && !errorLike(text)) {
      const key = this.#dedupeKey(sessionId, exec, text)
      const previous = this.dedupe.get(key)
      const now = Date.now()
      if (previous && now - previous.ts <= this.config.dedupeTtlMs) {
        const ref = await this.#spill(text, sessionId, exec)
        if (ref && bytes > MIN_SAVING) {
          const id = shortId('d')
          const notice = `[super-dsh #${id} deduped: same ${exec.name} output as ${Math.round((now - previous.ts) / 1000)}s ago; exact copy: ${ref.locator}. Re-run if freshness matters.]`
          const after = bytesOf(notice)
          if (bytes - after < MIN_SAVING) return decision
          this.index.set(id, { locator: ref.locator, tool: exec.name, ts: now, before: bytes, after, kind: 'dedupe' })
          this.stats.dedupes += 1
          this.stats.savedBytes += bytes - after
          this.stats.avoidedTokens += Math.max(0, tokensOf(bytes) - tokensOf(after))
          this.#note('dedupe', exec.name, `${bytes}B -> stub`, bytes - after)
          this.#saveIndex()
          return { kind: 'accept', content: [{ type: 'text', text: notice }] }
        }
      }
      this.dedupe.set(key, { ts: now })
      if (this.dedupe.size > 600) {
        for (const oldKey of this.dedupe.keys()) {
          this.dedupe.delete(oldKey)
          if (this.dedupe.size <= 400) break
        }
      }
    }

    if (bytes < this.config.minBytes || errorLike(text)) return decision
    const candidate = this.#candidate(text)
    if (!candidate || candidate.after.length >= candidate.before * KEEP_RATIO || candidate.before - candidate.after < MIN_SAVING) return decision
    const ref = await this.#spill(text, sessionId, exec)
    if (!ref) {
      this.stats.skipped += 1
      this.stats.lastSkip = 'spill store unavailable; compression skipped'
      return decision
    }
    const id = shortId('c')
    const label = this.config.losslessOnly ? 'lossless' : 'compressed'
    const notice = `[super-dsh #${id} ${label} ${exec.name}: ${candidate.before}B -> ${candidate.after}B (-${Math.round((1 - candidate.after / candidate.before) * 100)}%); exact original: ${ref.locator}; use super_expand id="${id}".]\n${candidate.text}`
    const afterBytes = bytesOf(notice)
    // The notice itself costs bytes. Re-check the actual replacement, not the
    // candidate body, so the never-worse promise still holds.
    if (afterBytes >= candidate.before * KEEP_RATIO || candidate.before - afterBytes < MIN_SAVING) return decision
    this.index.set(id, { locator: ref.locator, tool: exec.name, ts: Date.now(), before: candidate.before, after: afterBytes, kind: candidate.kind })
    this.stats.compressions += 1
    this.stats.bytesBefore += candidate.before
    this.stats.bytesAfter += afterBytes
    this.stats.savedBytes += Math.max(0, candidate.before - afterBytes)
    this.stats.avoidedTokens += Math.max(0, tokensOf(candidate.before) - tokensOf(afterBytes))
    this.#note(candidate.kind, exec.name, `${candidate.before}B -> ${afterBytes}B`, candidate.before - afterBytes)
    this.#saveIndex()
    return { kind: 'accept', content: [{ type: 'text', text: notice }] }
  }

  #candidate(text) {
    // Lossless-only: JSON / JSONL whitespace normalization keeps every value.
    // A line window is deliberately not used here, because omitted lines can
    // change the answer. Ordinary text therefore passes through untouched.
    const json = compactJson(text)
    if (json) return { text: json, before: bytesOf(text), after: bytesOf(json), kind: 'json-minify' }
    const jsonl = compactJsonl(text)
    if (jsonl) return { text: jsonl, before: bytesOf(text), after: bytesOf(jsonl), kind: 'jsonl-minify' }
    return null
  }

  #dedupeKey(sessionId, exec, text) {
    // The full output is part of the fingerprint. Arguments are deliberately
    // not: the same bytes from a re-run are safe to stub even when the command
    // wrapper adds a call id or timing field.
    return crypto.createHash('sha1')
      .update(sessionId).update('\0').update(String(exec?.name || ''))
      .update('\0').update(text)
      .digest('hex')
  }

  async #spill(text, sessionId, exec) {
    try {
      const store = this.ctx.get?.('spillStore')
      if (store && typeof store.saveText === 'function') {
        const ref = await store.saveText({
          owner: { sessionId },
          source: { toolName: exec?.name, callId: exec?.callId, label: 'result' },
          suggestedName: `${String(exec?.name || 'tool')}.txt`,
          content: text,
        })
        if (ref && typeof ref.locator === 'string') return ref
        this.stats.lastSkip = 'spill ref had no locator'
        return null
      }
      await fsp.mkdir(this.spillDir, { recursive: true })
      const name = `${sessionId.replace(/[^a-zA-Z0-9._-]/gu, '_')}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.txt`
      const locator = path.join(this.spillDir, name)
      await fsp.writeFile(locator, text, 'utf8')
      return { locator }
    } catch (error) {
      this.stats.lastSkip = `spill failed: ${String(error?.message ?? error)}`
      return null
    }
  }

  async #readSpill(locator) {
    const store = this.ctx.get?.('spillStore')
    if (store && typeof store.readText === 'function') {
      try {
        const value = await store.readText({ locator })
        if (typeof value === 'string') return value
        if (typeof value?.text === 'string') return value.text
      } catch {}
    }
    try {
      return await fsp.readFile(locator, 'utf8')
    } catch {
      return ''
    }
  }

  #note(kind, tool, detail, saved) {
    this.stats.recent.unshift({ ts: Date.now(), kind, tool, detail, saved })
    if (this.stats.recent.length > 20) this.stats.recent.length = 20
    const key = String(tool || 'unknown')
    const row = this.stats.byTool.get(key) || { count: 0, saved: 0 }
    row.count += 1
    row.saved += Math.max(0, Number(saved) || 0)
    this.stats.byTool.set(key, row)
  }

  #saveIndex() {
    if (this.saveTimer) return
    this.saveTimer = setTimeout(async () => {
      this.saveTimer = null
      try {
        const value = Object.fromEntries(this.index)
        const tmp = `${this.indexPath}.tmp-${process.pid}`
        await fsp.writeFile(tmp, JSON.stringify(value), 'utf8')
        await fsp.rename(tmp, this.indexPath)
      } catch (error) {
        this.logger?.warn?.(`super-dsh: live index save failed: ${String(error?.message ?? error)}`)
      }
    }, 400)
    this.saveTimer.unref?.()
  }

  dashboard() {
    return {
      enabled: this.config.enabled,
      losslessOnly: this.config.losslessOnly,
      dedupe: this.config.dedupe,
      minBytes: this.config.minBytes,
      dedupeTtlMs: this.config.dedupeTtlMs,
      compressions: this.stats.compressions,
      dedupes: this.stats.dedupes,
      bytesBefore: this.stats.bytesBefore,
      bytesAfter: this.stats.bytesAfter,
      savedBytes: this.stats.savedBytes,
      savedPercent: this.stats.bytesBefore > 0 ? 1 - this.stats.bytesAfter / this.stats.bytesBefore : 0,
      avoidedTokens: this.stats.avoidedTokens,
      skipped: this.stats.skipped,
      lastSkip: this.stats.lastSkip,
      byTool: [...this.stats.byTool.entries()].map(([tool, value]) => ({ tool, ...value })).sort((a, b) => b.saved - a.saved).slice(0, 8),
      recent: this.stats.recent,
      indexSize: this.index.size,
    }
  }

  close() {
    for (const dispose of this.disposers) {
      try { dispose() } catch {}
    }
    this.disposers = []
    if (this.saveTimer) clearTimeout(this.saveTimer)
  }
}
