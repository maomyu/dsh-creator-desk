const MAX_JOURNAL_READS = 4
const mutations = {
  video_edit: new Set(['new_project', 'import', 'edit', 'cut', 'transcribe', 'style', 'prepare', 'start', 'analysis']),
  video_remake: new Set(['start', 'final', 'followup', 'shot']),
  video_assets: new Set(['add', 'remove']),
  video_build: new Set(['start', 'accept']),
}

export function activityTime(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : Date.parse(value) || 0
}

function parse(text) {
  try { return JSON.parse(text) } catch { return null }
}

function writesVideo(name, rawArgs) {
  if (!Object.hasOwn(mutations, name)) return false
  const args = parse(rawArgs)
  if (name !== 'video_edit' || args?.op !== 'craft') return mutations[name].has(args?.op)
  const request = parse(args.request)
  return ['write_file', 'art_style', 'image_use'].includes(request?.op) ||
    (request?.op === 'studio' && ['init', 'compile', 'revise', 'patch-palette', 'select-orchestration'].includes(request.command))
}

function record(row, event) {
  const { type, data, time } = event
  if (!data) return
  if (type === 'user/message' && data.source?.kind === 'user') {
    const request = String(data.source.rpcId || '')
    if (request.startsWith('dsh-wb:')) return
    const content = Array.isArray(data.content) ? data.content : []
    if (!content.some(part => part.type !== 'text' || part.text?.trim())) return
    const text = content.filter(part => part.type === 'text').map(part => part.text).join(' ').replace(/\s+/gu, ' ').trim()
    if (!row.turns) row.title = text.slice(0, 24) || '素材已上传'
    row.turns++
    row.activityAt = Math.max(row.activityAt, activityTime(time))
    return
  }

  if (type === 'tool/call') {
    if (writesVideo(data.name, data.arguments)) row.writes.add(data.callId)
    return
  }
  const result = type === 'tool/result' ? data.message : type === 'tool/ptc-dispatch' ? data : null
  if (!result) return
  const writes = type === 'tool/result' ? row.writes.delete(result?.toolCallId) : writesVideo(data.name, data.arguments)
  if (!writes || result.isError) return
  const text = result.content?.find(part => part.type === 'text')?.text
  const value = parse(text)
  if (!value || value.error || value.reused || value.existing) return
  if (!row.title) row.title = typeof value.card?.title === 'string' ? value.card.title.slice(0, 24) : '视频处理记录'
  row.activityAt = Math.max(row.activityAt, activityTime(time))
}

function advance(row, events) {
  for (const event of events) record(row, event)
  row.offset += events.length
  return row
}

const emptyRow = () => ({ offset: 0, title: '', turns: 0, activityAt: 0, writes: new Set() })

/** Project a compact list entry from the host journal. Cold logs are read once, without activating agents. */
export class SessionActivity {
  constructor(host) {
    this.host = host
    this.rows = new Map()
    this.pending = new Map()
    this.queue = []
    this.reads = 0
  }

  peek(id) {
    const session = this.host.ctx?.sessions?.get?.(id)
    let row = this.rows.get(id)
    if (session?.snapshotEvents && Number.isSafeInteger(session.seq)) {
      if (!row || session.seq < row.offset) row = emptyRow()
      if (session.seq > row.offset) advance(row, session.snapshotEvents(row.offset, session.seq))
      this.rows.set(id, row)
    }
    return row
  }

  read(id) {
    const row = this.peek(id)
    if (row !== undefined) return Promise.resolve(row)
    if (this.pending.has(id)) return this.pending.get(id)
    const task = new Promise(resolve => { this.queue.push({ id, resolve }) })
    this.pending.set(id, task)
    this.drain()
    return task
  }

  async present(id) {
    if (this.host.ctx?.sessions?.get?.(id)) return true
    const storage = this.host.ctx?.sessionPersistence ?? this.host.ctx?.get?.('sessionPersistence')
    if (typeof storage?.stat !== 'function') return true
    try {
      if (await storage.stat(id)) return true
      this.rows.set(id, null)
      return false
    } catch {
      return true
    }
  }

  drain() {
    while (this.reads < MAX_JOURNAL_READS && this.queue.length) {
      const { id, resolve } = this.queue.shift()
      this.reads++
      Promise.resolve().then(() => this.host.readSessionEvents(id)).then(events => {
        if (!this.rows.has(id)) this.rows.set(id, Array.isArray(events) ? advance(emptyRow(), events) : null)
        resolve(this.peek(id))
      }).catch(() => {
        resolve(null)
      }).finally(() => {
        this.pending.delete(id)
        this.reads--
        this.drain()
      })
    }
  }
}
