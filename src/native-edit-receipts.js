// A native editor has no workbench write access. Its attachment is eligible
// only after the originating desk session receives the host's completion notice.
import { deskBinding } from './native-draft-tasks.js'

function notice(message) {
  const src = message?.source
  if (message?.role === 'user' && message.id && src?.kind === 'subagent-settled' &&
      src.form === 'notice') return src.senderSessionId
}

function argsOf(call) {
  if (typeof call.arguments !== 'string') return call.arguments || {}
  try { return JSON.parse(call.arguments) }
  catch (error) { if (!(error instanceof SyntaxError)) throw error; return {} }
}

export function settledEditors(events, sessionId, draftId) {
  const requests = new Map(), editors = new Map(), active = new Map(), posted = new Map(), ready = []
  let turn, owner, denied, binding
  for (const {type,data,seq,time} of events) {
    if (type === 'agent/inbox/spliced') {
      for (const msg of data.inserted || []) if (notice(msg)) posted.set(msg.id, notice(msg))
    } else if (type === 'turn/start') {
      turn = data.turn
      owner = denied = false
      requests.clear()
    } else if (type === 'turn/end') {
      turn = undefined
    } else if (type === 'user/message') {
      const src = data.source
      if (src?.kind === 'runtime-context' && src.form === 'snapshot') binding = deskBinding(src, sessionId)
      if (src?.principal && src.principal.kind !== 'owner' || src?.rpcId?.startsWith('im:')) denied = true
      if (['user','retry'].includes(src?.kind) && typeof src.rpcId === 'string' && src.rpcId) owner = true
      const id = notice(data), request = id && active.get(id)
      if (request && posted.get(data.id) === id) {
        if (src.stopReason === 'completed') ready.push({...request, id, seq, time})
        active.delete(id)
      }
      posted.delete(data.id)
      if (src?.kind && !['user','retry','runtime-context','agent-instructions','time-context','skill-catalog',
        'compact-checkpoint','working-directory'].includes(src.kind)) denied = true
    } else if (type === 'tool/call' && turn !== undefined && data.turn === turn && ['subagent','send_message'].includes(data.name)) {
      const args = argsOf(data)
      if (!owner || denied || binding?.draft !== draftId) {
        if (data.name === 'send_message' && editors.has(args.agent)) active.delete(editors.get(args.agent))
        continue
      }
      if (data.name === 'subagent' && args.name === 'video-editor')
        requests.set(data.callId,{name:args.name,startedAt:time,binding})
      if (data.name === 'send_message' && editors.has(args.agent))
        requests.set(data.callId,{name:args.agent,id:editors.get(args.agent),startedAt:time,binding})
    } else if (type === 'subagent/catalog' && data.mode === 'continuable' && data.childId) {
      for (const req of requests.values()) if (!req.id && req.name === data.name && data.childCreatedAt >= req.startedAt)
        req.id = data.childId
    } else if (type === 'tool/result' && data.turn === turn) {
      const msg = data.message, req = requests.get(msg?.toolCallId)
      if (req?.id && owner && !denied && msg.role === 'tool' && msg.isError === false) {
        editors.set(req.name,req.id)
        if (!active.has(req.id)) active.set(req.id,req)
      }
      requests.delete(msg?.toolCallId)
    }
  }
  return ready
}

export function editorAttachment(child, parent, request, selectFinal) {
  if (child?.header?.origin !== 'subagent' || child.header.parentSession !== parent) return
  let turn, selected, completed, foreign
  const calls = new Map()
  for (const {type,data,time} of child.events || []) {
    if (time > request.time) continue
    if (type === 'turn/start') {
      turn = data.turn
      selected = completed = undefined
      foreign = false
      calls.clear()
    } else if (type === 'user/message' && turn !== undefined) {
      const src = data.source
      if ((src?.kind === 'agent-message' && src.senderSessionId !== parent) || src?.rpcId ||
          (src?.principal && src.principal.kind !== 'owner')) foreign = true
    } else if (turn !== undefined && data.turn === turn && time >= request.startedAt) {
      if (type === 'tool/call' && data.name === 'present') calls.set(data.callId, null)
      if (type === 'deliverables/presented' && calls.has(data.callId)) {
        const file = selectFinal(data.files)
        if (file) calls.set(data.callId,{file,time,callId:data.callId})
      }
      if (type === 'tool/result') {
        const msg = data.message, card = calls.get(msg?.toolCallId)
        if (card && msg.role === 'tool' && msg.isError === false) selected = card
        calls.delete(msg?.toolCallId)
      }
      if (type === 'turn/end') {
        if (!foreign && data.reason?.kind === 'completed') completed = selected
        turn = undefined
      }
    }
  }
  return completed
}
