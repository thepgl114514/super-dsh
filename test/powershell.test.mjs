import test from 'node:test'
import assert from 'node:assert/strict'
import { candidatePwshPaths, detectPowerShell, findWinget } from '../lib/powershell.js'

test('candidate paths prefer the well-known PowerShell 7 install', () => {
  const paths = candidatePwshPaths({ ProgramFiles: 'C:\\Program Files', PATH: 'C:\\Tools;' }, '')
  assert.equal(paths[0], 'C:\\Program Files\\PowerShell\\7\\pwsh.exe')
  assert.ok(paths.includes('C:\\Tools\\pwsh.exe'))
})

test('detectPowerShell always returns a structured status', () => {
  const status = detectPowerShell({})
  assert.equal(typeof status.ok, 'boolean')
  assert.equal(typeof status.installed, 'boolean')
  assert.equal(typeof status.major, 'number')
  assert.equal(typeof status.recommendation, 'string')
  assert.ok(Array.isArray(status.candidates))
})

test('findWinget returns a path or an empty string', () => {
  const found = findWinget({})
  assert.equal(typeof found, 'string')
})
