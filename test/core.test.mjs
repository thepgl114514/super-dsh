import test from 'node:test'
import assert from 'node:assert/strict'
import {
  callCost, chapterize, extractComponents, extractCommands, heuristicChapterSummary,
  normalizeChapterSummary, parseAiJson, renderTranscript,
} from '../lib/core.js'

const events = [
  { seq: 0, type: 'turn/start', data: { turn: 1 } },
  { seq: 1, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Build a small site and deploy it.' }] } },
  { seq: 2, type: 'assistant/message', data: { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'reasoning', text: 'hidden' }, { type: 'text', text: 'I will inspect the workspace first, then write the files and run the build.' }] } } },
  { seq: 3, type: 'tool/call', data: { turn: 1, step: 1, name: 'pwsh', arguments: '{"command":"Get-ChildItem -Force"}' } },
  { seq: 4, type: 'tool/result', data: { turn: 1, step: 1, message: { role: 'tool', isError: false, content: [{ type: 'text', text: 'app\npackage.json' }] } } },
  { seq: 5, type: 'assistant/message', data: { turn: 1, step: 2, message: { role: 'assistant', content: [{ type: 'text', text: 'The workspace already contains a package.json, so I will reuse it instead of creating a second project.' }] } } },
  { seq: 6, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
  { seq: 7, type: 'turn/start', data: { turn: 2 } },
  { seq: 8, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Now deploy it to Cloudflare.' }] } },
  { seq: 9, type: 'assistant/message', data: { turn: 2, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: 'Deployment needs a login, so I will stop and ask for credentials rather than guessing.' }] } } },
]

test('extractComponents keeps human prompts and visible answers but drops reasoning', () => {
  const components = extractComponents(events)
  assert.equal(components.length, 7)
  assert.equal(components[0].kind, 'user')
  assert.equal(components[1].kind, 'assistant')
  assert.ok(!components.some((part) => part.text.includes('hidden')))
  assert.equal(components[2].name, 'pwsh')
  assert.equal(components[2].command, 'Get-ChildItem -Force')
  assert.equal(components[3].kind, 'tool-result')
  assert.equal(components[5].kind, 'user')
})

test('chapterize preserves order and produces commands', () => {
  const components = extractComponents(events)
  const chapters = chapterize(components, { chapterChars: 2000 })
  assert.equal(chapters.length, 1)
  assert.equal(chapters[0].commands.length, 1)
  assert.match(renderTranscript(components), /\[CMD pwsh t1 #3\]/)
  assert.equal(extractCommands(components)[0].text, 'Get-ChildItem -Force')
})

test('heuristic summary is usable without a model', () => {
  const chapters = chapterize(extractComponents(events), { chapterChars: 2000 })
  const summary = heuristicChapterSummary(chapters[0])
  assert.ok(summary.summary.length > 0)
  assert.ok(summary.keyPoints.length > 0)
  assert.equal(summary.commands[0].text, 'Get-ChildItem -Force')
})

test('parseAiJson accepts fences and surrounding prose', () => {
  assert.deepEqual(parseAiJson('```json\n{"a":1}\n```'), { a: 1 })
  assert.deepEqual(parseAiJson('Here: {"a":2} done'), { a: 2 })
  assert.throws(() => parseAiJson('not json'))
})

test('normalizeChapterSummary only keeps verbatim command and answer quotes', () => {
  const chapters = chapterize(extractComponents(events), { chapterChars: 2000 })
  const chapter = chapters[0]
  const summary = normalizeChapterSummary({
    title: 'Inspect',
    summary: 'The assistant inspected the workspace.',
    keyPoints: ['reused package.json'],
    commands: [{ text: 'Get-ChildItem -Force', why: 'inspect' }, { text: 'rm -rf /', why: 'not present' }],
    answers: [{ quote: 'The workspace already contains a package.json', why: 'decision' }, { quote: 'invented quote', why: 'bad' }],
  }, chapter)
  assert.equal(summary.commands.length, 1)
  assert.equal(summary.commands[0].text, 'Get-ChildItem -Force')
  assert.equal(summary.answers.length, 1)
  assert.match(summary.answers[0].quote, /package\.json/u)
})

test('callCost is per million tokens and flags unknown models', () => {
  const priced = callCost({ provider: 'deepseek-official', model: 'deepseek-flash', input: 1e6, cacheRead: 0, cacheWrite: 0, output: 0 }, {
    'deepseek-official/deepseek-flash': { input: 0.28, cacheRead: 0.028, cacheWrite: 0.28, output: 0.42 },
  })
  assert.equal(priced.priced, true)
  assert.ok(Math.abs(priced.usd - 0.28) < 1e-9)
  const free = callCost({ provider: 'x', model: 'unknown', input: 100, output: 100 }, {})
  assert.equal(free.priced, false)
  assert.equal(free.usd, 0)
})
