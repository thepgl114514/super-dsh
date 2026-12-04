import test from 'node:test'
import assert from 'node:assert/strict'
import { recommendSettings } from '../lib/autotune.js'

const hardware = {
  platform: 'win32', cpu: 'Test CPU', cores: 16, ramGB: 32, freeRamGB: 20,
  diskFreeGB: 100, diskTotalGB: 500, node: '24', host: 'test',
}

test('very short histories keep auto-index off to avoid index cost', () => {
  const rec = recommendSettings({
    hardware,
    routes: [{ provider: 'deepseek-official', model: 'deepseek-flash', contextWindow: 1000000 }],
    sessions: [{ sizeBytes: 1000 }],
    current: { provider: 'deepseek-official', model: 'deepseek-flash' },
  })
  assert.equal(rec.autoIndex, false)
  assert.equal(rec.contextCardMode, 'minimal')
  assert.equal(rec.indexReasoningEffort, 'high')
  assert.ok(rec.maxSessionChars >= 120000)
})

test('4k histories start auto-index early for the savings meter', () => {
  const rec = recommendSettings({
    hardware,
    routes: [{ provider: 'deepseek-official', model: 'deepseek-flash', contextWindow: 1000000 }],
    sessions: [{ sizeBytes: 4000 }],
    current: { provider: 'deepseek-official', model: 'deepseek-flash' },
  })
  assert.equal(rec.autoIndex, true)
  assert.equal(rec.autoIndexMinNewChars, 1000)
})

test('long histories enable index with bounded calls', () => {
  const rec = recommendSettings({
    hardware,
    routes: [{ provider: 'deepseek-official', model: 'deepseek-flash', contextWindow: 1000000 }],
    sessions: [{ sizeBytes: 2_000_000 }],
    current: { provider: 'deepseek-official', model: 'deepseek-flash' },
  })
  assert.equal(rec.autoIndex, true)
  assert.ok(rec.maxChapterCalls <= 4)
  assert.ok(rec.chapterChars >= 28000)
  assert.match(rec.indexModel, /deepseek/)
  assert.ok(rec.autoTuneFingerprint)
})

test('low RAM lowers the sampled window', () => {
  const rec = recommendSettings({
    hardware: { ...hardware, ramGB: 6 },
    routes: [{ provider: 'deepseek-official', model: 'deepseek-flash', contextWindow: 262144 }],
    sessions: [{ sizeBytes: 1_000_000 }],
    current: { provider: 'deepseek-official', model: 'deepseek-flash' },
  })
  assert.ok(rec.maxSessionChars <= 262144)
  assert.equal(rec.autoIndex, true)
})


