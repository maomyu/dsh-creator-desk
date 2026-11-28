// Direct, native child tasks belong to the conversation. These records describe
// execution only. Adopting media still requires the normal delivery receipt.
const summaries = new WeakMap()

// The host journals this typed section when the desk context changes, including
// after a conversation is rebound. A user message containing JSON is not a binding.
export function deskBinding(source, parentId) {
  const section = source?.sections?.find(row => row.name === 'creator-desk:progress')
  const line = section?.text?.split('\n').find(part => part.startsWith('{'))
  if (!line) return
  try {
    const state = JSON.parse(line)
    if (state.session === parentId && typeof state.draft === 'string' && typeof state.platform === 'string')
      return {draft:state.draft, platform:state.platform, filmVersion:state.filmVersion ?? (typeof state.filmRegistered === 'boolean' ? Number(state.filmRegistered) : undefined), way:state.filmWay, input:state.filmInput, scriptVersion:state.version, hasNarration:state.narrationRegistered}
  } catch (error) { if (!(error instanceof SyntaxError)) throw error }
}

function liveState(session, parentId, cold = false) {
  if (session?.header?.origin !== 'subagent' || session.header.parentSession !== parentId) return
  const events = session.snapshotEvents(Math.max(session.inheritedEventCount || 0, session.seq - 32), session.seq)
  for (let i = events.length - 1; i >= 0; i--) {
    const {type, data} = events[i]
    if (type === 'turn/end') return data.reason?.kind === 'completed' ? '子任务已结束' : '子任务已停止'
    if (cold) continue
    if (type === 'turn/start') return '已接单，正在执行'
    if (type === 'tool/call') return ({
      read_image: '已接单，查看画面', present: '已接单，提交附件', skill: '已接单，读取技能',
    })[data.name] || '已接单，正在执行'
  }
}

function readTasks(session) {
  let summary = summaries.get(session)
  if (!summary || session.seq < summary.cursor) {
    summary = { cursor: session.inheritedEventCount || 0, tasks: new Map() }
    summaries.set(session, summary)
  }
  const end = session.seq
  if (summary.cursor < end) {
    for (const {type, data} of session.snapshotEvents(summary.cursor, end)) {
      const source = type === 'user/message' && data.source
      if (source?.kind === 'runtime-context' && source.form === 'snapshot') summary.binding = deskBinding(source, session.id)
      if (type === 'subagent/catalog' && data.childId && Number.isFinite(data.childCreatedAt)) {
        const id = data.childId
        summary.tasks.set(id, { binding:summary.binding, id, time:data.childCreatedAt, agent:data.name || '子 Agent',
          name:data.label || '委派任务', state:'已派单' })
      }
      if (source?.kind !== 'subagent-settled' || source.form !== 'notice') continue
      const task = summary.tasks.get(source.senderSessionId)
      if (task) task.state = !source.stopReason || source.stopReason === 'completed' ? '子任务已结束' : '子任务已停止'
    }
    summary.cursor = end
  }
  return Array.from(summary.tasks.values(), task => ({...task}))
}

async function inspect(ctx, id, read) {
  const live = ctx.sessions?.get?.(id)
  if (live) return read(live, false)
  try {
    return await ctx.get?.('sessionQuery')?.inspectSession(id, session => read(session, true))
  } catch (error) {
    if (error.code !== 'SESSION_QUERY_SESSION_NOT_FOUND') throw error
  }
}

export async function nativeDraftTaskRows(ctx, draft, platform) {
  const since = Date.parse(draft.createdAt)
  if (!Number.isFinite(since)) return []
  const parents = new Set([draft.sessionId, ...(draft.pastSessions || []).filter(p => !p.movedTo).map(p => p.sessionId)])
  const known = new Set([...(draft.videoDelegations || []), ...(draft.voiceDelegations || []),
    ...(draft.imageDelegations || [])].map(job => job.childId))
  const rows = []
  for (const parent of parents) {
    if (!parent) continue
    const tasks = await inspect(ctx, parent, readTasks)
    for (const {binding, ...task} of tasks || []) {
      if (task.time < since || known.has(task.id)) continue
      if (binding && (binding.draft !== draft.id || binding.platform !== platform)) continue
      known.add(task.id)
      const live = ctx.sessions?.get?.(task.id)
      if (live) task.state = liveState(live, parent) || task.state
      else if (task.state === '已派单') {
        task.state = await inspect(ctx, task.id, (child, cold) => liveState(child, parent, cold)) || task.state
      }
      rows.push({key:'child:' + task.id, label:'本稿对话', agent:task.agent, tasks:[task]})
    }
  }
  return rows
}
