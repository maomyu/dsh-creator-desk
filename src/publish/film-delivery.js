import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { kindOf } from '../flow.js'
import { sniffMedia } from '../store/core.js'
import { nativeQuestionReply } from './owner.js'

// DSH 0.2.2 carries the job ID in its own completion notice. Match the notice
// recorded by the inbox to successful host job events before accepting it.
function noticedJob(message) {
  if (message?.role !== 'user' || message.source?.kind !== 'tool-jobs'
    || message.source.form !== 'notice' || message.content?.length !== 1
    || message.content[0].type !== 'text') return ''
  return /^background job (bash-[a-f\d]{16})(?=[ (\n])/u.exec(message.content[0].text)?.[1] || ''
}

export function isFilmDeliveryTurn(session, callId) {
  if (!session?.id || !callId || session.header?.origin === 'subagent') return false
  const notes = new Map(), calls = new Map(), jobs = new Map()
  let turn, owner, lastOwnerTurn = false, continued, denied, revision = 0
  for (const { type, data, time } of session.snapshotEvents?.() || []) {
    switch (type) {
      case 'turn/start':
        turn = data.turn
        owner = denied = false
        continued = 0
        break
      case 'turn/end':
        if (data.reason?.kind !== 'completed') {
          revision++
          lastOwnerTurn = false
        } else {
          lastOwnerTurn = Boolean((owner || continued) && !denied)
        }
        turn = undefined
        break
      case 'agent/inbox/spliced':
        for (const message of data.inserted || []) {
          const job = noticedJob(message)
          if (job && message.id) notes.set(message.id, job)
        }
        break
      case 'user/message': {
        const source = data.source
        if (source?.principal && source.principal.kind !== 'owner'
          || typeof source?.rpcId === 'string' && source.rpcId.startsWith('im:')) {
          denied = true
          revision++
        } else if (source?.kind === 'user' || source?.kind === 'retry') {
          revision++
          // Owner RPC messages have an ID. In-process receipts also use 'user'
          // in this host version, but cannot supply owner authority here.
          owner = typeof source.rpcId === 'string' && source.rpcId.length > 0
        } else if (source?.kind === 'user-question-reply') {
          revision++
          if (nativeQuestionReply(data) && (owner || lastOwnerTurn)) owner = true
          else denied = true
        } else if (turn !== undefined && source?.kind === 'tool-jobs') {
          const job = noticedJob(data)
          const settled = job && notes.get(data.id) === job && jobs.get(job)
          if (settled?.done && settled.revision === revision) {
            continued = settled.startedAt
            jobs.delete(job)
          } else denied = true
          notes.delete(data.id)
        } else if (!['runtime-context', 'time-context', 'skill-catalog', 'compact-checkpoint', 'agent-instructions', 'working-directory'].includes(source?.kind)) {
          denied = true
          revision++
        }
        break
      }
      case 'tool/call': {
        if (data.callId === callId) {
          return turn !== undefined && data.turn === turn && data.name === 'desk_origin' && !denied
            ? (continued || false) : false
        }
        if (turn !== undefined && data.turn === turn && data.name === 'bash' && !denied && (owner || continued)) {
          calls.set(data.callId, { revision, startedAt: owner ? 0 : continued })
        }
        break
      }
      case 'job/registered':
        if (data.owner === session.id && data.kind === 'bash' && calls.has(data.toolCall?.callId) && Number.isFinite(time) && time > 0) {
          const { revision, startedAt } = calls.get(data.toolCall.callId)
          jobs.set(data.jobId, { callId: data.toolCall.callId, revision, startedAt: startedAt || time, done: false })
        }
        break
      case 'job/settled': {
        const job = jobs.get(data.jobId)
        if (job && data.owner === session.id && data.toolCall?.callId === job.callId) {
          job.done = data.kind === 'bash' && data.status === 'completed' && data.cause === 'producer'
            && data.producerReported === true
        }
        break
      }
    }
  }
  return false
}

export async function allowFilmDelivery({ desk, name, args, exec }) {
  if (name !== 'desk_origin' || args?.op !== 'attach' || args.role !== 'film' || args.title
    || !args.draftId || !args.platform || exec?.signal?.aborted
    || typeof args.file !== 'string' || !isAbsolute(args.file)
    || !/\.(?:mp4|m4v|mov)$/iu.test(args.file)) return false
  const agent = exec?.agent, session = agent?.session
  const principal = agent?.ctx?.invocation?.peer?.principal
  if (principal && principal.kind !== 'owner' || !session?.id) return false
  const startedAt = isFilmDeliveryTurn(session, exec.callId)
  if (!startedAt) return false
  const draftId = await desk.readSessionOwner(session.id)
  if (!draftId || args.draftId !== draftId) return false
  const draft = await desk.draft(draftId)
  if (draft.sessionId !== session.id || draft.kind === 'desk'
    || args.platform !== draft.platform || kindOf(draft, draft.platform).form !== 'video') return false
  const file = await open(args.file, constants.O_RDONLY | constants.O_NONBLOCK)
  try {
    const info = await file.stat()
    if (!info.isFile() || info.size > 800 * 1024 * 1024) return false
    const header = Buffer.alloc(12)
    const { bytesRead } = await file.read(header, 0, header.length, 0)
    return !exec.signal?.aborted && bytesRead === header.length && sniffMedia(header).startsWith('video/')
      ? { sessionId: session.id, startedAt } : false
  } finally {
    await file.close()
  }
}
