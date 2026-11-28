import { noticePrefix } from './shell/notifications.js'

export function conversationProgressEvent(event) {
  if (event?.type !== 'user/message') {
    return ['assistant/message', 'turn/end', 'job/registered', 'job/settled'].includes(event?.type)
  }
  const message = event.data?.message ?? event.data
  return message?.source?.kind === 'user'
}

export function summarizeProgress(events) {
  const {humanTurn, ...summary} = advanceProgress(undefined, events)
  return summary
}

/** Native binding deltas use the same classification as persisted history. No journal I/O. */
export function advanceProgress(previous, entries) {
  const summary = {...(previous || {title:'', turns:0, activityAt:0, humanTurn:false})}
  for (const entry of entries) {
    const event = entry?.event || entry
    if (!conversationProgressEvent(event)) continue
    const message = event.data?.message ?? event.data
    if (event.type === 'user/message') {
      const rpcId = String(message.source.rpcId ?? message.requestId ?? '')
      summary.humanTurn = !rpcId.startsWith(noticePrefix)
      const parts = Array.isArray(message.content) ? message.content : []
      const text = parts.filter(part => part?.type === 'text').map(part => part.text)
      if (summary.humanTurn) {
        summary.title ||= text.join(' ').replace(/\s+/gu, ' ').trim().slice(0, 24) || '附件对话'
        summary.turns++
      } else if (!rpcId.startsWith(noticePrefix + 'video:') ||
        !text.some(part => String(part).split('\n').at(-1)?.startsWith('工作台回执 '))) continue
    } else if (event.type === 'assistant/message' || event.type === 'turn/end') {
      if (!summary.humanTurn) continue
      if (event.type === 'assistant/message' && !message?.content?.some?.(part => part?.type === 'text' && part.text?.trim())) continue
      if (event.type === 'turn/end') summary.humanTurn = false
    } else if (!event.data?.jobId) continue
    summary.activityAt = Math.max(summary.activityAt, Number(event.time) || 0)
  }
  return summary
}

/** Existing sessions made before asynchronous quotes kept their request receipts in the conversation. */
export function hasUnfinishedQuote(events, { draftId, platform, since }) {
  if (!Number.isFinite(since)) return false
  const calls = new Set()
  let waiting = false
  for (const event of events || []) {
    const data = event.data
    if (!data) continue
    if ((event.type === 'user/message' && data.source?.kind === 'user' && !data.source.rpcId?.startsWith(noticePrefix)) ||
      (event.type === 'turn/end' && data.reason?.kind === 'aborted')) {
      waiting = false
      calls.clear()
    }
    if (event.type === 'tool/call' && data.name === 'video_build') {
      try {
        if (JSON.parse(data.arguments)?.op === 'quote') calls.add(data.callId)
      } catch { /* partial arguments */ }
    }
    const reply = data.message
    if (event.type !== 'tool/result' || !(event.time >= since) || !calls.has(reply?.toolCallId) || reply.isError) continue
    const text = reply.content?.filter(part => part.type === 'text').map(part => part.text).join('')
    try {
      const result = JSON.parse(text)
      if (result.draftId === draftId && result.platform === platform) waiting = result.ok === true && result.stage === 'preparing'
    } catch { /* invalid receipt */ }
  }
  return waiting
}

export function createConversationProgress(ctx) {
  const cache = new Map()
  return async (sessionId) => {
    const live = ctx.sessions?.get?.(sessionId)
    if (live?.snapshotEvents) {
      const events = live.snapshotEvents()
      const previous = cache.get(sessionId)
      if (previous?.events?.deref() === events) return previous.summary
      const summary = summarizeProgress(events)
      cache.set(sessionId, { events: new WeakRef(events), summary })
      return summary
    }
    const previous = cache.get(sessionId)
    if (previous?.pending) return previous.pending
    const pending = (async () => {
      const persistence = ctx.sessionPersistence ?? ctx.get?.('sessionPersistence')
      let handle
      try {
        const known = await persistence?.stat?.(sessionId)
        if (persistence?.stat && !known) {
          cache.delete(sessionId)
          return null
        }
        if (known?.revision != null && previous?.revision === known.revision) {
          cache.set(sessionId, previous)
          return previous.summary
        }
        handle = await persistence?.open(sessionId, 'read')
        if (!handle || handle.header?.origin === 'subagent') {
          cache.delete(sessionId)
          return null
        }
        const { events } = await handle.read()
        const summary = summarizeProgress(events)
        cache.set(sessionId, { revision: known?.revision, summary })
        return summary
      } catch {
        cache.delete(sessionId)
        return previous?.summary ?? null
      } finally {
        try { await handle?.close?.() } catch {}
      }
    })()
    cache.set(sessionId, { pending })
    return pending
  }
}

function savedWork(object) {
  return Boolean(object.hasVersion || object.ready?.length || object.media?.length || object.video ||
    Object.values(object.videos || {}).some(Boolean) || Object.keys(object.plans || {}).length ||
    Object.values(object.jobs || {}).some(job => job?.project) || object.breakdown || object.topics?.length)
}

/** Compact RPC payload for opening the desk without reading native transcripts or copying media. */
export function historyIndex(overview) {
  const objects = [...overview.drafts, ...overview.studies].map(row => ({
    id: row.id, title: row.title, form: row.form, sessionId: row.sessionId,
    activityAt: Math.max(Date.parse(row.updatedAt) || 0, Date.parse(row.making?.at) || 0, Date.parse(row.voice?.at) || 0),
    saved: savedWork(row),
  }))
  return {sessions: overview.sessions, objects}
}

/** Native DSH summaries supply the first frame. Preserve more precise, already-read journal rows. */
export function indexedRows(index, native = {}, previous = []) {
  const cached = new Map(previous.filter(row => !row.provisional && !row.virtual).map(row => [row.sessionId, row]))
  const rows = Object.entries(index.sessions).map(([sessionId, owner]) => {
    const known = cached.get(sessionId), summary = native[sessionId]
    const updatedAt = Number(summary?.updatedAt) || 0
    // DSH can derive the display title from the private workspace directory.
    const nativeTitle = [summary?.displayTitle, summary?.title].find(value => value && value !== 'conversations')
    const row = known ? {...known, activityAt: Math.max(known.activityAt || 0, updatedAt)} : {
      title: nativeTitle || owner.title || '对话',
      activityAt: updatedAt, blank: summary?.blank === true, noNativeSummary: !summary, provisional: true}
    return {...row, id:owner.id, sessionId, archived:Boolean(owner.archived)}
  })
  return addSavedRows(rows, index.objects)
}

/** Only an open directory may start a cold read. Each request owns just one conversation. */
export function directoryActivity({ids, stamp, active, load, accept}) {
  const checked = new Map()
  let open = false, version = 0, reading
  const refresh = () => {
    if (reading || !open || !active()) return reading
    const ticket = version
    const current = () => open && version === ticket && active()
    reading = Promise.resolve().then(async () => {
      for (const id of ids()) {
        if (!current()) break
        const at = stamp(id)
        if (checked.has(id) && checked.get(id) === at) continue
        let progress
        try { progress = await load(id) } catch { continue }
        if (!current()) break
        if (!progress || stamp(id) !== at) continue
        checked.set(id, at)
        accept(id, progress)
      }
    }).finally(() => {
      reading = undefined
      if (open && version !== ticket) refresh()
    })
    return reading
  }
  return {refresh, show(value) {
    if (open !== value) { open = value; version++ }
    return value ? refresh() : undefined
  }}
}

export async function conversationRows(overview, getProgress) {
  const rows = []
  const sessions = Object.entries(overview.sessions)
  for (let i = 0; i < sessions.length; i += 2) {
    const batch = await Promise.all(sessions.slice(i, i + 2).map(async ([sessionId, owner]) => {
      const summary = await getProgress(sessionId)
      if (!summary) return null
      const activityAt = summary.activityAt || 0
      return { sessionId, id: owner.id, title: summary.title || (activityAt ? owner.title : '空白对话'),
        activityAt, archived: Boolean(owner.archived), blank: !summary.turns && !activityAt }
    }))
    for (const row of batch) {
      if (!row) continue
      rows.push(row)
    }
  }
  return addSavedRows(rows, historyIndex(overview).objects)
}

function addSavedRows(rows, objects) {
  const byObject = new Map()
  for (const row of rows) {
    if (!byObject.has(row.id)) byObject.set(row.id, [])
    byObject.get(row.id).push(row)
  }
  for (const object of objects) {
    if (!object.saved) continue
    const {activityAt} = object
    const candidates = byObject.get(object.id) || []
    const row = candidates.find(item => item.sessionId === object.sessionId && !item.blank) ||
      candidates.find(item => item.sessionId === object.sessionId && candidates.length === 1) ||
      candidates.toSorted((a, b) => b.activityAt - a.activityAt).find(item => !item.blank) || candidates[0]
    // Saved work created by an older tool can predate its native conversation.
    if (!row) rows.push({ id: object.id, sessionId: 'saved:' + object.id, title: object.title, activityAt, virtual: true })
    else {
      if (row.blank) row.title = object.title
      row.blank = false
      row.activityAt = Math.max(row.activityAt, activityAt)
    }
  }
  return rows.sort((a, b) => b.activityAt - a.activityAt)
}
