import test from 'node:test'
import assert from 'node:assert/strict'
import { PRICE_BOOK, isDeepSeekPeak, priceBookRows, priceCall, resolvePrice } from '../lib/pricing.js'

test('DeepSeek peak/off-peak rates resolve from the official table', () => {
  const peak = resolvePrice('deepseek-official', 'deepseek-flash', Date.UTC(2026, 10, 27, 2, 0, 0))
  assert.equal(peak.tier, 'peak')
  assert.equal(peak.input, 0.3)
  assert.equal(peak.cacheRead, 0.006)
  assert.equal(peak.output, 1.2)
  const off = resolvePrice('deepseek-official', 'deepseek-flash', Date.UTC(2026, 10, 27, 12, 0, 0))
  assert.equal(off.tier, 'off-peak')
  assert.equal(off.input, 0.15)
  assert.equal(off.cacheRead, 0.003)
  assert.equal(off.output, 0.6)
  // Weekends are off-peak all day.
  assert.equal(isDeepSeekPeak(Date.UTC(2026, 10, 28, 2, 0, 0)), false)
})

test('priceCall bills cache hits at the cache rate, not the miss rate', () => {
  const priced = priceCall({
    provider: 'deepseek-official', model: 'deepseek-flash',
    ts: Date.UTC(2026, 10, 27, 2, 0, 0),
    input: 1_000_000, cacheRead: 1_000_000, cacheWrite: 0, output: 1_000_000,
  })
  assert.equal(priced.priced, true)
  assert.ok(Math.abs(priced.costUsd - (0.3 + 0.006 + 1.2)) < 1e-9)
  assert.ok(priced.cacheSavingsUsd > 0.2)
  assert.ok(Math.abs(priced.cacheHitRate - 0.5) < 1e-9)
})

test('legacy DeepSeek aliases and Kimi routes are priced', () => {
  assert.equal(resolvePrice('deepseek-official', 'deepseek-v4-flash', Date.now()).key, 'deepseek-official/deepseek-flash')
  assert.equal(resolvePrice('kimi-coding', 'kimi-for-coding', Date.now()).input, 0.95)
  assert.equal(resolvePrice('moonshotai', 'kimi-k3', Date.now()).output, 15)
  assert.equal(resolvePrice('our-free-model', 'anything', Date.now()).input, 0)
  assert.equal(resolvePrice('unknown', 'unknown', Date.now()), null)
})

test('OpenAI, Claude, GLM and Qwen families resolve through aliases', () => {
  assert.equal(resolvePrice('openai', 'gpt-5.2', Date.now()).output, 10)
  assert.equal(resolvePrice('openai-codex', 'gpt-5.2', Date.now()).output, 10)
  assert.equal(resolvePrice('claude', 'claude-sonnet-4-5', Date.now()).input, 3)
  assert.equal(resolvePrice('bigmodel', 'glm-5.3', Date.now()).source, 'zhipu')
  assert.equal(resolvePrice('qwen', 'qwen3-max', Date.now()).source, 'dashscope')
})

test('price book is complete enough for console display', () => {
  const rows = priceBookRows(Date.UTC(2026, 10, 27, 2, 0, 0))
  assert.ok(rows.length >= 14)
  assert.ok(rows.some((row) => row.model === 'deepseek-flash' && row.cacheRead === 0.006))
  assert.ok(rows.some((row) => row.model === 'kimi-k3' && row.output === 15))
  assert.ok(Object.keys(PRICE_BOOK).some((key) => key.includes('deepseek-v4-pro')))
})
