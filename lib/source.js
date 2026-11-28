/** Read Session logs through the mounted persistence service, never the raw files. */

export class SessionSource {
  constructor(ctx, logger = console) {
    this.ctx = ctx
    this.logger = logger
    this.listCache = { at: 0, value: [] }
  }

  persistence() {
    return this.ctx.get ? this.ctx.get('sessionPersistence') : undefined
  }

  sessions() {
    return this.ctx.get ? this.ctx.get('sessions') : undefined
  }

  /** Read the complete event log of a live or stored Session. */
  async read(sessionId, signal) {
    const id = String(sessionId)
    const store = this.sessions()
    const live = store && typeof store.get === 'function' ? store.get(id) : undefined
    if (live && typeof live.snapshotEvents === 'function') {
      try {
        const events = live.snapshotEvents()
        if (Array.isArray(events)) {
          const header = live.header ?? (live.meta ?? {})
          return { id, header, events, live: true }
        }
      } catch (error) {
        this.logger.warn?.(`super-dsh: live snapshot failed for ${id}: ${String(error?.message ?? error)}`)
      }
    }
    const persistence = this.persistence()
    if (!persistence) throw new Error('Session persistence is not available in this profile.')
    const handle = await persistence.open(id, 'read', signal ? { signal } : undefined)
    try {
      const read = await handle.read(0, undefined, signal ? { signal } : undefined)
      return {
        id,
        header: handle.header ?? {},
        events: Array.isArray(read?.events) ? read.events : [],
        live: false,
      }
    } finally {
      await handle.close().catch(() => {})
    }
  }

  /** List visible Sessions, newest first, including the live store. */
  async list({ signal, maxAgeMs = 120000 } = {}) {
    const now = Date.now()
    if (now - this.listCache.at < maxAgeMs && this.listCache.value.length > 0) return this.listCache.value
    const byId = new Map()
    const persistence = this.persistence()
    if (persistence && typeof persistence.list === 'function') {
      try {
        const snapshots = await persistence.list(signal ? { signal } : undefined)
        for (const item of snapshots) {
          const header = item?.header ?? {}
          if (!header.id) continue
          byId.set(String(header.id), {
            id: String(header.id),
            title: '',
            cwd: String(header.cwd ?? ''),
            createdAt: Number(header.createdAt ?? 0),
            sizeBytes: Number(item.sizeBytes ?? 0),
            live: false,
          })
        }
      } catch (error) {
        this.logger.warn?.(`super-dsh: session list failed: ${String(error?.message ?? error)}`)
      }
    }
    const store = this.sessions()
    if (store && typeof store.list === 'function') {
      for (const live of store.list()) {
        const header = live.header ?? {}
        if (!header.id) continue
        const id = String(header.id)
        byId.set(id, {
          ...(byId.get(id) ?? {}),
          id,
          cwd: String(header.cwd ?? ''),
          createdAt: Number(header.createdAt ?? 0),
          live: true,
        })
      }
    }
    const value = [...byId.values()].sort((a, b) => b.createdAt - a.createdAt)
    this.listCache = { at: now, value }
    return value
  }

  /** Read only the display title from a stored Session. */
  async titleOf(sessionId) {
    try {
      const { events } = await this.read(sessionId)
      return titleFromEvents(events)
    } catch {
      return ''
    }
  }
}

export function titleFromEvents(events) {
  if (!Array.isArray(events)) return ''
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type === 'session/title' && typeof event.data?.title === 'string') {
      return event.data.title.trim()
    }
  }
  return ''
}

/** The first human prompt, a stable fallback title. */
export function firstUserText(events) {
  for (const event of Array.isArray(events) ? events : []) {
    if (event?.type !== 'user/message') continue
    if (event.data?.source?.kind !== 'user') continue
    const blocks = Array.isArray(event.data?.content) ? event.data.content : []
    const text = blocks.filter((block) => block?.type === 'text').map((block) => block.text).join('\n').trim()
    if (text) return text
  }
  return ''
}
