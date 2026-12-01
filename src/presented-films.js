import { createHash, randomUUID } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import { mkdir, open, rename, rm, stat } from 'node:fs/promises'
import { basename, isAbsolute, join } from 'node:path'
import { filmOf, kindOf } from './flow.js'
import { remakeInputKey, videoAudioSources } from './remake-data.js'
import { settledEditors, editorAttachment } from './native-edit-receipts.js'
import { OwnerTurns, nativeQuestionReply } from './publish/owner.js'
import { sniffMedia, VIDEO_TYPES } from './store/core.js'

const movie = /\.(?:mp4|m4v|mov)$/iu
const material = /(?:^|[\s_.｜|-])(?:ref(?:erence)?|source|shot|scene|sample|preview|take)(?:[\s_.-]|\d|$)|参考(?:视频|原片|素材)|分镜|素材片段|样片|测试片|预览片|^原片(?:[.：:｜]|$)|镜头\s*\d/iu
const final = /成片|终稿|最终版|完整版|讲解动画|^动画\.(?:mp4|m4v|mov)$|(?:^|[\s_.-])final(?:[\s_.-]|$)/iu

function selectedMovie(files) {
  const videos = (Array.isArray(files) ? files : []).filter(file => typeof file?.path === 'string' &&
    isAbsolute(file.path) && movie.test(file.path) && !material.test(basename(file.path)) &&
    !material.test(String(file.description || '').split(/[｜|：:，,]/u)[0]))
  if (videos.length === 1) return videos[0]
  const finals = videos.filter(file => final.test(basename(file.path)) || final.test(file.description || ''))
  return finals.length === 1 ? finals[0] : null
}

// Only a receipt in the native session journal can connect a finished job to the
// conversation that started it. The projection does not invoke or grant any tools.
function backgroundExports(sessionId) {
  const calls = new Map(), jobs = new Map(), notices = new Map()
  let inherited = 0, blocked = false
  function notice(message) {
    if (message?.role !== 'user' || message.source?.kind !== 'tool-jobs' || message.source.form !== 'notice' ||
      message.content?.length !== 1 || message.content[0].type !== 'text') return
    return /^background job (bash-[a-f\d]{16})(?=[ (\n])/u.exec(message.content[0].text)?.[1]
  }
  function reset() { calls.clear(); jobs.clear(); notices.clear(); inherited = 0 }
  return (type, data, turn, ownerStart) => {
    if (type === 'turn/start') { inherited = 0; blocked = false }
    if (type === 'turn/end' && data.reason?.kind !== 'completed') reset()
    if (type === 'agent/inbox/spliced') for (const message of data.inserted || []) {
      const id = notice(message)
      if (id && message.id) notices.set(message.id, id)
    }
    if (type === 'user/message') {
      const source = data.source
      if (['user', 'retry'].includes(source?.kind)) reset()
      if (source?.principal && source.principal.kind !== 'owner' || source?.rpcId?.startsWith?.('im:')) {
        reset(); blocked = true
      } else if (source?.kind === 'user-question-reply') {
        reset()
        if (!nativeQuestionReply(data)) blocked = true
      } else if (source?.kind === 'tool-jobs') {
        const id = notice(data), job = jobs.get(id)
        if (id && job?.done && notices.get(data.id) === id) inherited = job.startedAt
        else blocked = true
        notices.delete(data.id); jobs.delete(id)
      } else if (!['user', 'retry', 'runtime-context', 'time-context', 'agent-instructions', 'skill-catalog', 'compact-checkpoint', 'working-directory'].includes(source?.kind)) {
        reset()
      }
    }
    if (!blocked && type === 'tool/call' && data.turn === turn && data.name === 'bash' && (ownerStart || inherited))
      calls.set(data.callId, ownerStart || inherited)
    if (type === 'job/registered' && data.kind === 'bash' && data.owner === sessionId && calls.has(data.toolCall?.callId)) {
      const callId = data.toolCall.callId
      jobs.set(data.jobId, { callId, startedAt: calls.get(callId) }); calls.delete(callId)
    }
    if (type === 'job/settled') {
      const job = jobs.get(data.jobId)
      if (job && data.owner === sessionId && data.toolCall?.callId === job.callId)
        job.done = data.kind === 'bash' && data.status === 'completed' && data.cause === 'producer' && data.producerReported === true
    }
    return blocked ? 0 : inherited
  }
}

// Use the host's actual delivered file card AND its successful matching tool result.
// Assistant prose, inbound uploads and a requested but unsuccessful present are not deliveries.
export function presentedMovies(events, sessionId) {
  const result = [], cards = new Map(), calls = new Set(), owners = new OwnerTurns(), agent = { session: { id: sessionId } }
  const background = backgroundExports(sessionId)
  let turn, startedAt
  for (const { type, data, time, seq } of events) {
    const continued = background(type, data, turn, owners.allows(agent) && startedAt)
    if (type === 'turn/start') {
      turn = data.turn
      startedAt = time
      cards.clear()
      calls.clear()
      owners.begin(agent, turn)
    } else if (type === 'turn/end') {
      turn = undefined
    } else if (turn !== undefined && type === 'user/message') {
      const source = data.source
      if (['user', 'retry'].includes(source?.kind) && !source.rpcId) continue
      owners.note(agent, turn, [data])
    } else if (turn !== undefined && data?.turn === turn && (owners.allows(agent) || continued)) {
      if (type === 'tool/call' && data.name === 'present') calls.add(data.callId)
      if (type === 'deliverables/presented' && calls.has(data.callId)) {
        const file = selectedMovie(data.files)
        if (file && Number.isSafeInteger(seq) && Number.isFinite(time) && Number.isFinite(startedAt))
          cards.set(data.callId, { callId: data.callId, path: file.path, name: basename(file.path), time, seq, startedAt: continued || startedAt, sessionId })
      }
      if (type === 'tool/result') {
        const message = data.message, card = cards.get(message?.toolCallId)
        if (card && message.role === 'tool' && message.isError === false) result.push(card)
        cards.delete(message?.toolCallId)
      }
    }
  }
  return result
}

function afterCurrent(card, current) {
  if (!current?.path) return true
  const time = Date.parse(current.at)
  return card.time > time || (card.time === time && current.presentedSession === card.sessionId && card.seq > current.presentedSeq)
}

async function digest(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

// The handle pins the exact file during copying. Incomplete or replaced exports never
// become the current film. Memory stays bounded even for large portrait videos.
async function copyMovie(card, temp) {
  const source = await open(card.path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
  try {
    const info = await source.stat()
    if (!info.isFile() || !info.size || info.size > 800 * 1024 * 1024 || info.mtimeMs > card.time + 1) return null
    const header = Buffer.alloc(12)
    if ((await source.read(header, 0, header.length, 0)).bytesRead !== 12) return null
    const mime = sniffMedia(header)
    if (!VIDEO_TYPES[mime]) return null
    const target = await open(temp, 'wx', 0o600), hash = createHash('sha256')
    try {
      for await (const chunk of source.createReadStream({ start: 0, autoClose: false })) {
        hash.update(chunk)
        await target.writeFile(chunk)
      }
    } finally { await target.close() }
    const end = await source.stat()
    if (info.size !== end.size || info.mtimeMs !== end.mtimeMs || info.ctimeMs !== end.ctimeMs) return null
    return { sha256: hash.digest('hex'), bytes: info.size, mime }
  } finally { await source.close() }
}

function recorded(draft, card) {
  return draft.lastPresentedFilm?.sessionId === card.sessionId && draft.lastPresentedFilm.seq >= card.seq
}

function bindingMatches(draft, platform, way, card) {
  const owns = draft?.sessionId === card.sessionId || (card.edit && draft?.pastSessions?.some(p => p.sessionId === card.sessionId && !p.movedTo))
  return owns && (card.edit || draft.platform === platform) && draft.kind !== 'desk' &&
    kindOf(draft, platform).form === 'video' && kindOf(draft, platform).way === way && Date.parse(draft.createdAt) <= card.startedAt
}

export function filmInput(draft, platform) {
  const film = filmOf(draft, platform), kind = kindOf(draft, platform)
  const narration = draft.remake?.[platform]?.audio?.narration
  return JSON.stringify([kind.form, kind.way, draft.current?.[kind.key], narration?.file, narration?.at,
    film?.path, film?.version, film?.at])
}

export function filmInputDigest(draft, platform) {
  const audio = draft.remake?.[platform]?.audio || {}
  const key = [filmInput(draft,platform), audio.noNarration, audio.noBgm, audio.bgm?.file, audio.bgm?.at,
    audio.bgm?.stale, videoAudioSources(draft,platform).map(source => source.key), remakeInputKey(draft,platform)]
  return createHash('sha256').update(JSON.stringify(key)).digest('hex')
}

function staleEdit(draft, platform, card) {
  const binding = card.edit
  if (binding.input) return filmInputDigest(draft, platform) !== binding.input
  const film = filmOf(draft, platform), kind = kindOf(draft,platform)
  const audio = draft.remake?.[platform]?.audio
  return (film?.version || (film?.path ? 1 : 0)) !== binding.filmVersion || Date.parse(film?.at) > card.startedAt ||
    binding.scriptVersion !== (draft.current?.[kind.key] ?? -1) + 1 ||
    binding.hasNarration !== Boolean(audio?.narration?.file && !audio.noNarration && !audio.narration.stale) ||
    Boolean(audio?.narration?.file && !(Date.parse(audio.narration.at) <= card.startedAt))
}

export async function receiveMovie(desk, id, platform, way, card) {
  const snapshot = await desk.draft(id), prior = filmOf(snapshot, platform)
  const job = card.job
  if (job) {
    if (!snapshot.videoDelegations?.some(t => t.childId === job.childId && t.status === 'pending') ||
      snapshot.sessionId !== job.sessionId || id !== job.draftId) return
  } else if (!bindingMatches(snapshot, platform, way, card) || (!card.edit && !afterCurrent(card, prior)) || recorded(snapshot, card)) return
  if (snapshot.refs?.[platform]?.video === card.path || snapshot.media?.some(m => m.role !== 'video' && m.path === card.path)) return
  const dir = join(await desk.root(), 'media', id.replace(/[^a-zA-Z0-9-]/g, ''))
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const temp = join(dir, '.present-' + randomUUID() + '.tmp')
  try {
    const info = await copyMovie(card, temp)
    if (!info || (job && info.sha256 !== job.sha256)) return
    const previous = snapshot.media?.find(m => m.platform === platform && m.role === 'video' && m.path === prior?.path)
    let old
    if (prior?.path && !previous) {
      const previousInfo = await stat(prior.path)
      old = { role: 'video', platform, way, slot: 0, id: 'm-' + randomUUID(), file: basename(prior.path), path: prior.path,
        mime: /\.mov$/iu.test(prior.path) ? 'video/quicktime' : 'video/mp4', bytes: previousInfo.size, sha256: await digest(prior.path),
        source: prior.name || prior.source || '成片', prompt: '', at: prior.at }
    }
    return await desk.update(async state => {
      const d = state.drafts.find(item => item.id === id)
      const task = job && d?.videoDelegations?.find(j => j.childId === job.childId)
      if (job && (task?.status !== 'pending' || d.sessionId !== job.sessionId)) return
      if ((!job && !bindingMatches(d, platform, way, card)) || state.drafts.some(item => item.pastSessions?.some(row =>
        row.sessionId === card.sessionId && row.movedTo && Date.parse(row.at) >= card.startedAt))) return
      const current = filmOf(d, platform)
      if (!job && (current?.path !== prior?.path || current?.at !== prior?.at || (!card.edit && !afterCurrent(card, current)) || recorded(d, card))) return
      const historical = card.edit && (staleEdit(d,platform,card) || !afterCurrent(card,current)) || job && (d.platform !== platform || filmInput(d, platform) !== job.base ||
        d.videoDelegations.findLast(j => j.platform === platform && j.way === way)?.childId !== job.childId)
      if (task) task.status = historical ? 'history' : 'delivered'
      const at = new Date(card.time).toISOString(), slot = platform + ':' + way
      const same = (previous || old)?.sha256 === info.sha256
      let film = current
      if (historical && same && current?.path === prior?.path) return true
      if (!same || historical) {
        d.media ||= []
        if (old && !d.media.some(m => m.role === 'video' && m.platform === platform && m.path === old.path)) d.media.push(old)
        const file = 'present-' + info.sha256 + '.' + VIDEO_TYPES[info.mime], path = join(dir, file)
        await rename(temp, path)
        let item = d.media.find(m => m.role === 'video' && m.platform === platform && m.way === way && m.path === path)
        if (!item) {
          item = { ...info, file, path, id: 'm-' + randomUUID(), role: 'video', platform, way, slot: 0, source: card.name, prompt: '', at }
          d.media.push(item)
        }
        if (task) task.mediaId = item.id
        if (historical) {
          if (card.edit) d.lastPresentedFilm = { sessionId:card.sessionId, seq:card.seq }
          return true
        }
        const remake = d.remake?.[platform] || {}
        d.remake = { ...d.remake, [platform]: { ...remake, production: { ...remake.production, stage: 'review', at } } }
        film = { path, way, name: card.name, mediaId: item.id, duration: 0, version: (Number(current?.version) || (current?.path ? 1 : 0)) + 1, review: true }
      }
      d.videos = { ...d.videos, [slot]: { ...film, at, presentedSeq: card.seq, presentedSession: job?.childId || card.sessionId } }
      if (platform === 'douyin') d.video = d.videos[slot]
      if (!job) d.lastPresentedFilm = { sessionId: card.sessionId, seq: card.seq }
      d.updatedAt = new Date().toISOString()
      return true
    })
  } finally { await rm(temp, { force: true }) }
}

function multipleSlots(draft, platform, way) {
  const slot = platform + ':' + way
  return Object.keys(draft.videos || {}).some(key => key !== slot && key !== platform) ||
    Object.keys(draft.kinds || {}).some(key => key !== platform && kindOf(draft,key).form === 'video')
}

export class PresentedFilms {
  constructor(desk, readEvents, report, readEditor) {
    this.desk = desk
    this.readEvents = readEvents
    this.readEditor = readEditor
    this.report = report
    this.checked = new Set()
    this.pending = new Map()
    this.liveCalls = new WeakMap()
  }

  async event(session, event) {
    if (!session?.id || session.header?.origin === 'subagent') return
    if (this.readEditor && event.type === 'user/message' && event.data.source?.kind === 'subagent-settled' &&
        event.data.source.stopReason === 'completed') {
      const id = await this.desk.readSessionOwner(session.id)
      if (id) await this.observe(await this.desk.draft(id), true, undefined, session.id)
    }
    if (event.type === 'turn/end') this.liveCalls.delete(session)
    if (event.type === 'deliverables/presented' && selectedMovie(event.data.files)) {
      if (!this.liveCalls.has(session)) this.liveCalls.set(session, new Set())
      this.liveCalls.get(session).add(event.data.callId)
    } else if (event.type === 'tool/result' && this.liveCalls.has(session) &&
        this.liveCalls.get(session).delete(event.data.message?.toolCallId)) {
      if (event.data.message.isError) return
      const id = await this.desk.readSessionOwner(session.id)
      if (id) await this.observe(await this.desk.draft(id), true, event.data.message.toolCallId)
    }
  }

  async editCards(draft, sessionId, events, retry) {
    const cards = []
    for (const req of settledEditors(events, sessionId, draft.id)) {
      const {platform, way:boundWay} = req.binding
      const {form, way} = kindOf(draft, platform)
      const sameTurnWaySwitch = Boolean(boundWay && boundWay !== way && req.binding.filmVersion === 0 && !multipleSlots(draft, platform, way))
      if (form !== 'video' || !Number.isSafeInteger(req.binding.filmVersion) ||
          (boundWay ? (boundWay !== way && !sameTurnWaySwitch) : multipleSlots(draft,platform,way))) continue
      let child
      try { child = await this.readEditor(req.id) }
      catch (error) {
        if (error.code !== 'SESSION_QUERY_SESSION_NOT_FOUND') { this.report(error); retry() }
        continue
      }
      const exported = editorAttachment(child, sessionId, req, files => {
        const file = selectedMovie(files)
        return file && (final.test(basename(file.path)) || final.test(file.description || '')) ? file : null
      })
      if (exported) cards.push({sessionId, callId:exported.callId, seq:req.seq, time:exported.time, platform, way,
        startedAt:req.startedAt, edit:req.binding, path:exported.file.path, name:basename(exported.file.path)})
    }
    return cards
  }

  observe(draft, changed = false, liveCall, sender) {
    const { id, sessionId, platform } = draft
    const { form, way } = kindOf(draft, platform)
    if (draft.kind === 'desk' || draft.kind === 'study' || (!this.readEditor && (!sessionId || form !== 'video'))) return
    const parents = new Set([sessionId,...(this.readEditor ? (draft.pastSessions || []).filter(p=>!p.movedTo).map(p=>p.sessionId) : [])].filter(Boolean))
    const key = JSON.stringify([id, [...parents], platform, way])
    if (!changed && (this.checked.has(key) || this.pending.has(key))) return this.pending.get(key)
    const scan = async () => {
      const all = []
      let retry = false
      for (const parent of sender ? [sender] : parents) {
        if (!parents.has(parent)) continue
        const events = await this.readEvents(parent)
        if (!events) continue
        if (parent === sessionId && form === 'video')
          for (const card of presentedMovies(events,parent)) {
            if (multipleSlots(draft,platform,way) && card.callId !== liveCall) continue
            if (afterCurrent(card,filmOf(draft,platform))) all.push({...card,platform,way})
          }
        if (this.readEditor) {
          const edits = await this.editCards(draft,parent,events,() => { retry = true })
          all.push(...edits)
        }
      }
      all.sort((a,b) => a.time - b.time || a.seq - b.seq)
      for (const card of all) {
        try { await receiveMovie(this.desk, id, card.platform, card.way, card) }
        catch (error) { if (error.code !== 'ENOENT' && error.code !== 'ELOOP') throw error }
      }
      if (retry || sender) { this.checked.delete(key); return }
      this.checked.delete(key)
      this.checked.add(key)
      if (this.checked.size > 128) this.checked.delete(this.checked.values().next().value)
    }
    const work = (this.pending.get(key) || Promise.resolve()).then(scan).catch(error => this.report(error))
    this.pending.set(key, work)
    void work.then(() => { if (this.pending.get(key) === work) this.pending.delete(key) })
    return work
  }
}
