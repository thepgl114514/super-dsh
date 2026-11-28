/** Small durable JSON store with atomic replacement and serialized writes. */

import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'

export function resolveDshHome(env = process.env) {
  if (env.DSH_HOME && path.isAbsolute(env.DSH_HOME)) return env.DSH_HOME
  const home = env.USERPROFILE || env.HOME || process.cwd()
  return path.join(home, '.dsh')
}

export class JsonStore {
  constructor(baseDir) {
    this.baseDir = baseDir
    this.indexDir = path.join(baseDir, 'index')
    this.queue = new Map()
  }

  async ensure() {
    await fsp.mkdir(this.indexDir, { recursive: true })
  }

  pathOf(name) {
    return path.join(this.baseDir, name)
  }

  readSync(name, fallback = null) {
    try {
      return JSON.parse(fs.readFileSync(this.pathOf(name), 'utf8'))
    } catch {
      return fallback
    }
  }

  async read(name, fallback = null) {
    try {
      return JSON.parse(await fsp.readFile(this.pathOf(name), 'utf8'))
    } catch {
      return fallback
    }
  }

  /**
   * Write one JSON document atomically. Writes to the same name are serialized
   * so a debounced usage save can never land before an earlier one.
   */
  async write(name, value) {
    const previous = this.queue.get(name) ?? Promise.resolve()
    const next = previous.catch(() => {}).then(async () => {
      await this.ensure()
      const target = this.pathOf(name)
      const tmp = `${target}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`
      const body = JSON.stringify(value, null, 2)
      await fsp.writeFile(tmp, body, 'utf8')
      try {
        await fsp.rename(tmp, target)
      } catch (error) {
        // Windows can refuse a replace while a reader has the file open.
        await fsp.rm(target, { force: true }).catch(() => {})
        await fsp.rename(tmp, target).catch(async () => {
          await fsp.rm(tmp, { force: true }).catch(() => {})
          throw error
        })
      }
    })
    this.queue.set(name, next)
    try {
      await next
      return true
    } finally {
      if (this.queue.get(name) === next) this.queue.delete(name)
    }
  }

  async listIndexes() {
    await this.ensure()
    let entries = []
    try {
      entries = await fsp.readdir(this.indexDir)
    } catch {
      return []
    }
    const out = []
    for (const name of entries) {
      if (!name.endsWith('.json')) continue
      try {
        const value = JSON.parse(await fsp.readFile(path.join(this.indexDir, name), 'utf8'))
        if (value && typeof value === 'object') out.push(value)
      } catch {
        // A corrupt cache is disposable; the source log is the truth.
      }
    }
    return out
  }

  indexPath(sessionId) {
    const safe = String(sessionId).replace(/[^a-zA-Z0-9._-]/gu, '_')
    return path.join(this.indexDir, `${safe}.json`)
  }

  async readIndex(sessionId) {
    try {
      return JSON.parse(await fsp.readFile(this.indexPath(sessionId), 'utf8'))
    } catch {
      return null
    }
  }

  async writeIndex(index) {
    await this.ensure()
    const target = this.indexPath(index.sessionId)
    const tmp = `${target}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`
    await fsp.writeFile(tmp, JSON.stringify(index, null, 2), 'utf8')
    await fsp.rename(tmp, target)
  }

  async removeIndex(sessionId) {
    await fsp.rm(this.indexPath(sessionId), { force: true })
  }
}

/** Today's local date as YYYY-MM-DD. */
export function localDateKey(date = new Date()) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** Deep clone through JSON (all values stored here are lossless JSON). */
export function cloneJson(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}
