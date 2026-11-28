import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'
import { JsonStore } from '../lib/store.js'
import { UsageLedger } from '../lib/usage.js'

async function ledgerWith(config = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'super-dsh-test-'))
  const store = new JsonStore(dir)
  const ledger = new UsageLedger(store, { config })
  await ledger.load()
  return { dir, store, ledger }
}

test('usage ledger aggregates calls and estimates cost', async () => {
  const { dir, ledger } = await ledgerWith()
  ledger.record({
    ts: Date.now(), sessionId: 's1', provider: 'deepseek-official', model: 'deepseek-flash',
    input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0, status: 'ok',
  })
  const dashboard = ledger.dashboard()
  assert.equal(dashboard.today.calls, 1)
  assert.ok(dashboard.today.costUsd >= 0.14 && dashboard.today.costUsd <= 0.31)
  assert.equal(dashboard.today.totalTokens, 1_000_000)
  assert.equal(dashboard.alerts.some((alert) => alert.code === 'unpriced'), false)
  await ledger.flush()
  const again = new UsageLedger(new JsonStore(dir), {})
  await again.load()
  assert.equal(again.dashboard().today.calls, 1)
  await fs.rm(dir, { recursive: true, force: true })
})

test('official bill gap becomes a critical alert', async () => {
  const { dir, ledger } = await ledgerWith({ officialGapWarningUsd: 0.1 })
  const today = new Date()
  const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  ledger.record({
    ts: Date.now(), sessionId: 's1', provider: 'deepseek-official', model: 'deepseek-flash',
    input: 1000, output: 10, status: 'ok',
  })
  ledger.setOfficial(2, 'supplier console', date)
  const dashboard = ledger.dashboard()
  assert.ok(dashboard.official.gapUsd > 1)
  assert.equal(dashboard.alerts.some((alert) => alert.code === 'official-gap'), true)
  await fs.rm(dir, { recursive: true, force: true })
})

test('unattributed non-aux calls are flagged', async () => {
  const { dir, ledger } = await ledgerWith()
  ledger.record({ ts: Date.now(), provider: 'deepseek-official', model: 'deepseek-flash', input: 10, output: 10, status: 'ok' })
  assert.equal(ledger.dashboard().today.unattributedCalls, 1)
  assert.equal(ledger.dashboard().alerts.some((alert) => alert.code === 'unattributed'), true)
  await fs.rm(dir, { recursive: true, force: true })
})
