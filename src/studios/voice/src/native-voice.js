/**
 * DSH 原生会话持有对话记录。本地声音工程持有音频及版本。
 * 历史结果可懒绑定到原生会话，旧版面板对话在归档中只读打开。
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SessionHub } from './session-hub.js'
import { outcomeGuide } from './shell/card-policy.js'
import { summarizeEvents } from './panel.js'

/** Recover ownership only from a successful native start/import tool response. */
export function separationStarts(events) {
  const calls = new Set()
  const ids = new Set()
  const isStart = (name, args) => {
    if (name !== 'voice_separate') return false
    try {
      const input = typeof args === 'string' ? JSON.parse(args) : args
      return ['start', 'import'].includes(input?.op)
    } catch { return false }
  }
  for (const event of events) {
    const data = event.data || {}
    if (event.type === 'tool/call' && isStart(data.name, data.arguments) && data.callId) calls.add(data.callId)
    const result = event.type === 'tool/ptc-dispatch' && isStart(data.name, data.arguments) ? data
      : event.type === 'tool/result' && calls.has(data.message?.toolCallId) ? data.message : null
    if (!result || result.isError) continue
    try {
      const payload = JSON.parse(result.content.filter(part => part.type === 'text').map(part => part.text).join(''))
      if (payload.ok === true && /^sep-[a-f0-9]{8}$/u.test(payload.id)) ids.add(payload.id)
    } catch {}
  }
  return ids
}

export const HOME = Object.freeze({ id: 'home', kind: 'home', title: '声音工作台' })
export const PAGES = Object.freeze([{ id: 'alist', label: '全部声音' }, { id: 'voices', label: '音色库' }])
const PAGE_IDS = new Set(PAGES.map((page) => page.id))
export const projectObject = (p, link) => ({
  id: 'project:' + p.id, kind: 'project', projectId: p.id, title: p.title,
  activityAt: Math.max(Date.parse(p.updatedAt || p.createdAt) || 0, Date.parse(link?.updatedAt) || 0, Date.parse(link?.versions?.at(-1)?.at) || 0),
  ...(link?.originSession ? { originSession: link.originSession } : {}),
  ...(link ? { activityBySession: [
    ...(link.versions || []).filter(v => v.originSession).map(v => [v.originSession, Date.parse(v.at) || 0]),
    ...(link.watch?.sessionId ? [[link.watch.sessionId, Date.parse(link.watch.at) || 0]] : []),
  ] } : {}),
  ...(link?.draftId ? { source: { kind: 'creator', id: link.draftId, title: link.source?.title,
    ...(link.source?.sessionId || link.originSession ? { sessionId: link.source?.sessionId || link.originSession } : {}) } }
    : link?.source ? { source: link.source } : {})
})

const resultTitle = object => object.kind === 'project'
  ? '给《' + object.title.replace(/\s*·\s*旁白$/u, '') + '》配音'
  : object.title

export function voiceSessionGuide(object, project, link) {
  const lines = [
    '你是配音 Agent，在「声音工作台」里帮用户把文字配成声音、管理音色。用中文，简短。',
    outcomeGuide,
    '- 配旁白用 voice_narrate。先 op=voices 看候选音色：用户没指定、候选不止一个时，用一张 ask_user_question 摆 2–4 个音色（「我的声音」可用就放第一个），label 写音色名，description 写一句适合什么，有 preview 就在末尾接「 · 试听：<preview 原样>」。再 op=quote 报价，用 ask_user_question 确认后 op=start。开始后说明任务状态，用户可以在当前对话接着做。',
    '- 用户改了某段字、或要重读某几段：op=quote 带 projectId 和 segments（第几段，从 1 起）报价，确认后 op=redo（confirmed=true，新的 requestId）。旧的音频都留着。',
    '- 用户明确要修改当前旁白的某一段文稿、音色或语速时用 op=edit 保存。只想问报价时直接用 quote；修改设置和确认付费制作是两步。',
    '- 用户要改用另一版整段旁白：op=adopt 带 projectId 和 version（第几版）。不花钱，不用确认。',
    '- 分离人声和伴奏用 voice_separate；做「我的声音」用 voice_clone（先问清授权）。',
    '- 不读取或修改插件源码、宿主配置和存储文件。',
  ]
  if (object?.kind === 'project' && project) {
    lines.push(`- 当前这段声音：「${project.title}」（projectId: ${project.id}），${project.segments.length} 段，音色 ${project.settings.voiceId}，语速 ${project.settings.speed}。`)
    lines.push('- 当前对话可以继续用这段文稿、已有音频和版本。用户明确要求做一份独立配音时才用 newProject=true。')
    if (link?.draftId) lines.push(`- 它挂在自媒体工作台的稿子上（draftId: ${link.draftId}，${link.platform === 'xiaohongshu' ? '小红书' : '抖音'}）。配好的整段旁白每一版都保留，采用中的那版放回稿子。`)
  } else {
    lines.push('- 当前在声音工作台首页。用户贴来一段字要配音时用 text 报价；说稿子名时用 title。')
  }
  return lines.join('\n')
}

export class VoiceObjects {
  /**
   * @param ctx       scope with sessionController, workspaceRegistry, sessionTitle, systemPrompt, agents
   * @param directory the voice workbench data folder
   * @param engine    VoiceEngine
   * @param library   from createVoiceTools (narration links, sounds, voices)
   * @param archive   () => old panel chat links ({key: [{sessionId,title,…}]})
   */
  constructor(ctx, { directory, engine, library, archive = async () => ({}) }) {
    this.ctx = ctx
    this.engine = engine
    this.library = library
    this.archive = archive
    this.file = join(directory, 'native-sessions.json')
    this.directory = directory
    this.sessions = {}
    this.queue = Promise.resolve()
    this.ready = readFile(this.file, 'utf8').then((raw) => { const v = JSON.parse(raw); if (v && typeof v === 'object' && !Array.isArray(v)) this.sessions = v }).catch((e) => { if (e.code !== 'ENOENT') ctx.logger?.warn?.('voice-workbench: native sessions unreadable (%s)', e.message) })
    this.projects = new Map()
    this.hub = new SessionHub(ctx, {
      name: 'voice-workbench', workspace: '声音工作台', folder: join(directory, 'conversations'),
      lookup: (sid) => this.sessions[sid]?.id, ready: this.ready, tools: () => [],
      guide: (owner) => {
        const id = owner.startsWith('project:') ? owner.slice(8) : ''
        if (owner.startsWith('separation:')) return voiceSessionGuide(HOME)
          + '\n- 当前是一次本机分离。查询状态或重新分离时用 voice_separate，可以省略原文件；当前对话会自动选中它。'
        return voiceSessionGuide(id ? { kind: 'project' } : HOME, this.projects.get(id), id ? this.library?.linkOf?.(id) : null)
      },
    })
  }

  serial(work) { const run = this.queue.then(work); this.queue = run.catch(() => {}); return run }

  async save() {
    await mkdir(this.directory, { recursive: true })
    const tmp = this.file + '.' + randomUUID()
    await writeFile(tmp, JSON.stringify(this.sessions), { mode: 0o600 })
    await rename(tmp, this.file)
  }

  /** Projects shown as objects: everything except a voice's preview clip. */
  async catalog(includeArchive = true) {
    await this.ready
    const snap = await this.engine.snapshot()
    const hidden = await this.library?.previewProjects?.() || new Set()
    this.projects = new Map(snap.projects.map((p) => [p.id, p]))
    const objects = [
      ...PAGES.map((page) => ({ id: page.id, kind: 'page', title: page.label })),
      ...snap.projects.filter((p) => !hidden.has(p.id)).map(p => projectObject(p, this.library?.linkOf?.(p.id))),
      ...(await this.library?.separationObjects?.() || []),
      ...(await this.library?.sampleObjects?.() || []),
    ]
    if (!includeArchive) return objects
    const links = await this.archive().catch(() => ({}))
    for (const entries of Object.values(links || {})) {
      for (const old of Array.isArray(entries) ? entries : []) {
        if (typeof old?.sessionId === 'string' && old.sessionId) objects.push({ id: 'archive:' + old.sessionId, kind: 'archive', title: old.title || '以前的对话', detail: '以前的对话' })
      }
    }
    return objects
  }

  async find(id) {
    if (id === 'home' || PAGE_IDS.has(id)) return { ...HOME }
    return (await this.catalog()).find((o) => o.id === id) || null
  }

  /** The session of an object: reused while it exists, made on first use. */
  async open(object) {
    await this.ready
    if (object.kind === 'archive') throw Object.assign(new Error('以前的对话只能查看。'), { code: 'ARCHIVE' })
    return this.serial(async () => {
      const archived = this.archivedSessions()
      const candidates = this.chatEntries(object).filter(([sid]) => !archived.has(sid))
      for (const [sid, row] of candidates) {
        if (!(await this.hub.exists(sid))) continue
        if (row.past) {
          const { past, ...current } = row
          this.sessions[sid] = current
          await this.save()
        }
        return sid
      }
      const title = object.kind === 'home' ? '声音工作台' : '声音 · ' + object.title
      const sid = await this.hub.create(object.id, title)
      this.sessions[sid] = { id: object.id, kind: object.kind, title: object.title }
      await this.save()
      return sid
    })
  }

  /** 新对话：同一段声音上开一个新会话，旧的标成 past，仍归这段声音（同视频工作台 5a 第 2 项）。 */
  async fresh(object) {
    await this.ready
    return this.serial(async () => {
      const sid = await this.hub.create(object.id, object.kind === 'home' ? '声音工作台' : '声音 · ' + object.title)
      const archived = this.archivedSessions()
      for (const [previous, v] of this.chatEntries(object)) if (!v.past && !archived.has(previous)) this.sessions[previous] = { ...v, past: Date.now() }
      this.sessions[sid] = { id: object.id, kind: object.kind, title: object.title }
      await this.save()
      return sid
    })
  }

  /** The object's native conversations, newest meaningful activity first, followed by the old panel archive. */
  async past(object) {
    await this.ready
    const rows = this.chatEntries(object)
    const archiveState = this.archivedSessions()
    const { bySession } = await this.separationProgress()
    const out = []
    for (const [sid, v] of rows) {
      const archived = archiveState.has(sid)
      const summary = await this.hub.summary(sid)
      if (!summary && !archived && !(await this.hub.exists(sid))) continue
      const activityAt = Math.max(summary?.activityAt || 0, bySession.get(sid) || 0)
      const when = activityAt ? new Date(activityAt) : null
      out.push({ sessionId: sid, title: (v.past || archived ? '' : '当前 · ') + (summary?.title || '还没说话'),
        detail: [when ? (when.getMonth() + 1) + '/' + when.getDate() : '', (summary?.turns || 0) + ' 轮'].filter(Boolean).join(' · '), archived, activityAt })
    }
    out.sort((a, b) => b.activityAt - a.activityAt)
    const links = await this.archive().catch(() => ({}))
    const key = object.kind === 'home' ? 'desk' : object.projectId
    for (const old of (links?.[key] || [])) if (old?.sessionId) out.push({ sessionId: 'archive:' + old.sessionId, title: old.title || '以前的对话', detail: '面板对话 · 只读', archive: true })
    return out
  }

  async switchTo(object, sid) {
    await this.ready
    return this.serial(async () => {
      if (this.sessions[sid]?.id !== object.id) throw Object.assign(new Error('这段对话不属于这段声音。'), { code: 'NOT_OWNED' })
      const archived = this.archivedSessions()
      if (archived.has(sid)) throw Object.assign(new Error('请先恢复这段已归档的对话。'), { code: 'ARCHIVED' })
      if (!(await this.hub.exists(sid))) throw Object.assign(new Error('这段对话已无法打开。'), { code: 'NOT_FOUND' })
      for (const [other, v] of this.chatEntries(object)) if (other !== sid && !v.past && !archived.has(other)) this.sessions[other] = { ...v, past: Date.now() }
      const { past, ...current } = this.sessions[sid]
      this.sessions[sid] = current
      await this.save()
      return sid
    })
  }

  archivedSessions() { return new Set(this.ctx.workspaceRegistry.archivedSessionIds) }

  chatEntries(object) {
    return Object.entries(this.sessions).filter(([, entry]) => entry.id === object.id)
      .sort(([, a], [, b]) => (a.past ? 1 : 0) - (b.past ? 1 : 0) || (b.past || 0) - (a.past || 0))
  }

  async setArchived(object, sessionId, archived) {
    await this.ready
    return this.serial(async () => {
      if (this.sessions[sessionId]?.id !== object.id) throw Object.assign(new Error('这段对话不属于这段声音。'), { code: 'NOT_OWNED' })
      const registry = this.ctx.workspaceRegistry
      if (archived) {
        try { await registry.archiveSession(sessionId) }
        catch (error) {
          if (error.name !== 'WorkspaceActiveSessionError') throw error
          throw Object.assign(new Error('这段对话正在处理任务，请等完成后再归档。'), { code: 'SESSION_BUSY' })
        }
      } else {
        await registry.unarchiveSession(sessionId)
        // 恢复的对话回到历史，当前会话仍然打开。
        const current = this.sessions[sessionId]
        if (!current.past && this.chatEntries(object).some(([id, row]) => id !== sessionId && !row.past && !this.archivedSessions().has(id))) {
          this.sessions[sessionId] = { ...current, past: Date.now() }
          await this.save()
        }
      }
      return { sessionId, archived }
    })
  }

  /** The object a conversation belongs to ('' when none of ours). */
  ownerOf(sessionId) { return this.sessions[sessionId]?.id || '' }

  /** Only join durable object IDs. A caller or a title can belong to several drafts. */
  async linkedResults() {
    await this.ready
    const [links, separations] = await Promise.all([
      this.library?.narrationLinks?.() || [], this.library?.separationObjects?.() || [],
    ])
    const titles = new Map(Object.values(this.sessions).map(row => [row.id, row.title]))
    const projects = links.map(link => projectObject({
      id: link.projectId, title: titles.get('project:' + link.projectId) || link.source?.title || '旁白',
      updatedAt: link.at,
    }, link))
    return new Map([...projects, ...separations].filter(row => row.source).map(row => [row.id, row]))
  }

  async bindings(results) {
    const linked = results || await this.linkedResults()
    return Object.fromEntries(Object.entries(this.sessions).map(([sid, entry]) => {
      const source = entry.source || linked.get(entry.id)?.source
      return [sid, source ? { ...entry, source } : entry]
    }))
  }

  async draftIndex(draftId) {
    const results = await this.linkedResults()
    const archived = this.archivedSessions(), sessions = {}, conversations = []
    const belongs = row => row.source?.kind === 'creator' && row.source.id === draftId
    const bindings = await this.bindings(results)
    const bound = new Set(Object.values(bindings).map(entry => entry.id))
    for (const [sid, entry] of Object.entries(bindings)) {
      if (!belongs(entry)) continue
      const result = results.get(entry.id)
      const activityAt = result?.activityAt || 0
      sessions[sid] = { ...entry, archived: archived.has(sid), activityAt }
      conversations.push({ ...sessions[sid], sessionId: sid, title: entry.title || result?.title })
    }
    for (const result of results.values()) {
      if (belongs(result) && !bound.has(result.id)) conversations.push({ sessionId: 'result:' + result.id,
        id: result.id, source: result.source, title: resultTitle(result), activityAt: result.activityAt, virtual: true })
    }
    return { sessions, conversations: conversations.sort((a, b) => b.activityAt - a.activityAt), workspaceId: await this.hub.knownWorkspaceId() }
  }

  async sourceOfSession(session) {
    await this.ready
    if (!session?.id) return null
    if (this.ownerOf(session.id)) return { kind: 'standalone' }
    const cwd = session.header?.cwd || session.cwd
    const byPath = cwd ? await this.ctx.workspaceRegistry.resolveByPath(cwd).catch(() => null) : null
    // A workbench project can set the conversation's cwd without moving it out of its native workspace.
    const workspace = byPath?.sessionIds?.includes(session.id) ? byPath : this.ctx.workspaceRegistry.list?.()
      ?.find(item => ['自媒体工作台', '视频工作台', '生图工作台'].includes(item.title) && item.sessionIds?.includes(session.id))
    if (!workspace?.sessionIds?.includes(session.id) || workspace.id === await this.hub.knownWorkspaceId()) return null
    return { kind: 'dsh', id: workspace.id, title: workspace.title, sessionId: session.id }
  }

  /**
   * A narration started in the home conversation: that conversation carries on as the new
   * project's own (same as 视频工作台 binding an imported clip); home gets a fresh one next time.
   */
  async adoptProject(sessionId, project) {
    return this.adoptObject(sessionId, projectObject(project))
  }

  async adoptObject(sessionId, object) {
    await this.ready
    const adopted = await this.serial(async () => {
      if (this.sessions[sessionId]?.id !== 'home' || this.archivedSessions().has(sessionId)
        || Object.values(this.sessions).some((v) => v.id === object.id)) return false
      this.sessions[sessionId] = { id: object.id, kind: object.kind, title: object.title }
      this.hub.owners.set(sessionId, object.id)
      await this.save()
      return true
    })
    if (adopted) await this.hub.rename(sessionId, '声音 · ' + object.title)
    return adopted
  }

  async readEvents(sessionId, strict = false) {
    const persistence = this.ctx.sessionPersistence ?? this.ctx.get?.('sessionPersistence')
    if (!persistence) return []
    let handle
    try {
      handle = await persistence.open(sessionId, 'read', {})
      return (await handle.read(0, Number.MAX_SAFE_INTEGER, {}))?.events ?? []
    } catch (error) { if (strict) throw error; return [] } finally { try { await handle?.close?.() } catch {} }
  }

  /** This runs once, separately from opening the page. Old unverified rows stay unclassified. */
  async recoverSeparationSources() {
    await this.ready
    const pending = new Set(await (this.library?.unscannedLegacySeparations?.() ?? this.library?.legacySeparations?.()) || [])
    if (!pending.size) return
    const matches = new Map(), ambiguous = new Set()
    const registry = this.ctx.workspaceRegistry
    const own = await this.hub.knownWorkspaceId()
    const jobs = []
    for (const workspace of (registry.list?.() || [])) {
      for (const sessionId of (workspace.sessionIds || []).slice(0, 8)) jobs.push({ workspace, sessionId })
    }
    const BATCH = 6
    for (let i = 0; i < jobs.length; i += BATCH) {
      const slice = jobs.slice(i, i + BATCH)
      const results = await Promise.all(slice.map(async ({ workspace, sessionId }) => ({
        workspace, sessionId, events: await this.readEvents(sessionId),
      })))
      for (const { workspace, sessionId, events } of results) {
        for (const id of separationStarts(events)) {
          if (!pending.has(id)) continue
          if (matches.has(id) && matches.get(id).originSession !== sessionId) ambiguous.add(id)
          else matches.set(id, { originSession: sessionId, provenance: workspace.id === own ? { kind: 'standalone' }
            : { kind: 'dsh', id: workspace.id, title: workspace.title, sessionId } })
        }
      }
      if (i + BATCH < jobs.length) await new Promise(resolve => setImmediate(resolve))
    }
    for (const id of ambiguous) matches.delete(id)
    await this.library?.recoverSeparations?.(matches, [...pending])
  }

  /** What the page needs: the list of objects and which session is whose. */
  async index(conversationsOnly = false) {
    const objects = await this.catalog()
    const archived = this.archivedSessions()
    const { byProject, bySession } = await this.separationProgress()
    const titles = new Map()
    const origins = new Map()
    const conversations = []
    const items = objects.filter(row => ['project', 'separation', 'sample'].includes(row.kind))
    const objectOrigins = new Map(items.filter(row => row.source).map(row => [row.id, row.source]))
    const results = this.resultSessions()
    for (const object of items) {
      const sid = this.resultSession(object, results)
      if (sid) {
        if (object.source && !origins.has(sid)) origins.set(sid, object.source)
        titles.set(sid, titles.get(sid) || resultTitle(object))
        bySession.set(sid, Math.max(bySession.get(sid) || 0, object.activityAt || 0))
      } else {
        conversations.push({ sessionId: 'result:' + object.id, id: object.id, title: resultTitle(object),
          activityAt: object.activityAt, virtual: true, ...(object.source && { source: object.source }) })
      }
      for (const [author, at] of object.activityBySession || []) {
        if (!this.ownerOf(author)) continue
        if (object.source && !origins.has(author)) origins.set(author, object.source)
        titles.set(author, titles.get(author) || resultTitle(object))
        bySession.set(author, Math.max(bySession.get(author) || 0, at))
      }
    }
    const sessions = {}
    for (const [sid, entry] of Object.entries(this.sessions)) {
      const summary = await this.hub.summary(sid)
      const activityAt = Math.max(summary?.activityAt || 0, bySession.get(sid) || 0)
      const source = objectOrigins.get(entry.id) || origins.get(sid) || entry.source
      sessions[sid] = { ...entry, archived: archived.has(sid), activityAt, ...(source && { source }) }
      byProject.set(entry.id, Math.max(byProject.get(entry.id) || 0, activityAt))
      const title = summary?.title || titles.get(sid)
      conversations.push({ sessionId: sid, id: entry.id, title: title || '空白对话', activityAt, ...(source && { source }),
        ...(!title && !activityAt && { blank: true }), ...(archived.has(sid) && { archived: true }) })
    }
    for (const old of objects.filter(row => row.kind === 'archive')) {
      conversations.push({ sessionId: old.id, id: old.id, title: old.title, activityAt: 0, archived: true, legacy: true })
    }
    conversations.sort((a, b) => b.activityAt - a.activityAt)
    const workspaceId = await this.hub.knownWorkspaceId()
    if (conversationsOnly) return { sessions, conversations, workspaceId }
    const ranked = objects.map(object => ({ ...object, activityAt: Math.max(object.activityAt || 0, byProject.get(object.id) || 0) }))
    return { objects: ranked, sessions, conversations, workspaceId, pages: await this.library?.counts?.() || {} }
  }

  resultSessions() {
    const results = new Map()
    // Old artifacts had one primary conversation. The first binding is stable across switching and archiving.
    for (const [sid, row] of Object.entries(this.sessions)) if (!results.has(row.id)) results.set(row.id, sid)
    return results
  }

  resultSession(object, results) {
    return this.ownerOf(object.originSession) ? object.originSession : results.get(object.id)
  }

  async separationProgress() {
    const byProject = new Map(), bySession = new Map()
    for (const { projectId, sessionId, at } of await this.library?.separationProgress?.() || []) {
      byProject.set(projectId, Math.max(byProject.get(projectId) || 0, at))
      if (sessionId) bySession.set(sessionId, Math.max(bySession.get(sessionId) || 0, at))
    }
    return { byProject, bySession }
  }

  /** Show legacy tracks confirmed by this conversation's receipts without guessing their global owner. */
  async legacyReceiptIds(sessionId) {
    const ids = await this.library?.legacySeparations?.()
    if (!ids?.length) return undefined
    const storage = this.ctx?.sessionPersistence ?? this.ctx?.get?.('sessionPersistence')
    let stat
    if (storage?.stat) {
      try { stat = await storage.stat(sessionId) } catch { return undefined }
      if (!stat) return undefined
    }
    const key = JSON.stringify([ids.toSorted(), stat?.revision, stat?.eventCount])
    this.legacyReceipts ??= new Map()
    let cached = this.legacyReceipts.get(sessionId)
    if (cached?.key !== key) {
      const entry = { key }
      entry.matches = this.readEvents(sessionId, true).then(events => {
        const started = separationStarts(events)
        const matches = new Set(ids.filter(id => started.has(id)))
        if (!stat && !matches.size && this.legacyReceipts.get(sessionId) === entry) this.legacyReceipts.delete(sessionId)
        return matches
      }).catch(() => {
        if (this.legacyReceipts.get(sessionId) === entry) this.legacyReceipts.delete(sessionId)
        return undefined
      })
      cached = entry
      this.legacyReceipts.set(sessionId, cached)
    }
    return cached.matches
  }

  async result(id, sessionId) {
    if (id.startsWith('archive:')) {
      const object = await this.find(id)
      if (!object) throw Object.assign(new Error('找不到这段声音。'), { code: 'NOT_FOUND' })
      return { archive: summarizeEvents(await this.readEvents(id.slice(8))).messages.filter(m => m.role === 'user' || m.role === 'assistant') }
    }
    await this.ready
    if (this.ownerOf(sessionId) !== id) return { narrations: [], separations: [] }
    const catalog = await this.catalog(false)
    const results = this.resultSessions()
    const ownsNarration = row => this.resultSession(row, results) === sessionId || row.activityBySession?.some(([sid]) => sid === sessionId)
    const [narrations, byOrigin, imported, separationReceipts, sampleRows, importedSamples] = await Promise.all([
      Promise.all(catalog.filter(row => row.kind === 'project' && ownsNarration(row)).map(async row => {
        const data = await this.library.narration(row.projectId, {
          sessionId, primary: this.resultSession(row, results) === sessionId, owns: sid => Boolean(this.ownerOf(sid)),
        })
        const source = row.source?.kind === 'creator' && !data.draft?.available ? undefined : row.source
        return { ...data, id: row.id, source }
      })),
      this.legacyReceiptIds(sessionId).then(legacyIds => this.library.separations?.({ originSession: sessionId, all: true, ...(legacyIds?.size && { legacyIds }) }) || []),
      Promise.all(catalog.filter(row => row.kind === 'separation' && this.resultSession(row, results) === sessionId
        && row.originSession !== sessionId).map(async row => (await this.library.separation(row.id.slice('separation:'.length))).separations[0])),
      this.library.separationReceipts?.(sessionId),
      this.library.samples?.(sessionId) || [],
      Promise.all(catalog.filter(row => row.kind === 'sample' && this.resultSession(row, results) === sessionId
        && row.originSession !== sessionId).map(row => this.library.sample(row.id.slice('sample:'.length)))),
    ])
    const byId = new Map()
    for (const row of [...byOrigin, ...imported, ...narrations.flatMap(row => row.separations || [])]) {
      if (row && !byId.has(row.id)) byId.set(row.id, row)
    }
    const separations = [...byId.values()]
    return { narrations, separations, separationReceipts, samples: [...sampleRows, ...importedSamples.filter(Boolean)] }
  }
}

/** One HTTP endpoint for the page (api/voice/native). */
export async function nativeRequest(objects, input) {
  if (!objects) throw Object.assign(new Error('声音工作台还在启动，请稍后再试。'), { code: 'STARTING' })
  switch (input.op) {
    case 'ownership': {
      await objects.ready
      const workspaceId = await objects.hub.knownWorkspaceId()
      let bindings = objects.sessions
      if (objects.bindings) {
        try { bindings = await objects.bindings() }
        catch (error) { if (error.code !== 'RECORD_CORRUPT') throw error }
      }
      const sessionIds = Object.keys(bindings), archived = objects.archivedSessions?.()
      return { ids: workspaceId ? [workspaceId] : [], sessionIds, bindings, archived: sessionIds.filter(sid => archived?.has(sid)) }
    }
    case 'index': {
      if (input.conversationsOnly === true && typeof input.draftId === 'string' && input.draftId) return objects.draftIndex(input.draftId)
      // Old separation receipts need a one-time ownership migration when history is requested.
      // Never block directory opening for seconds on large workspace histories; complete in background if slow.
      if (!objects.recoveredSources && objects.recoverSeparationSources) {
        objects.recoveredSources = objects.recoverSeparationSources().catch(error => {
          objects.recoveredSources = null
          objects.ctx.logger?.warn?.('voice-workbench: cannot recover separation sources (%s)', error.message)
        })
      }
      if (objects.recoveredSources) {
        let timer
        await Promise.race([
          objects.recoveredSources,
          new Promise(resolve => { timer = setTimeout(resolve, 80); timer.unref?.() }),
        ])
        clearTimeout(timer)
      }
      return objects.index(input.conversationsOnly === true)
    }
    case 'open': {
      const object = await objects.find(String(input.id || ''))
      if (!object) throw Object.assign(new Error('找不到这段声音。'), { code: 'NOT_FOUND' })
      if (object.kind === 'archive') return { object, archive: true }
      return { object, sessionId: await objects.open(object) }
    }
    case 'result': return objects.result(String(input.id || ''), String(input.sessionId || ''))
    case 'job-progress': return objects.library.voiceProgress(input)
    case 'cancel-separation': return objects.library.cancelSeparation(String(input.id || '').replace(/^separation:/u, ''))
    case 'new': {
      const object = await objects.find(String(input.id || ''))
      if (!object || object.kind === 'archive') throw Object.assign(new Error('找不到这段声音。'), { code: 'NOT_FOUND' })
      return { sessionId: await objects.fresh(object) }
    }
    case 'past': {
      const object = await objects.find(String(input.id || ''))
      return { sessions: object ? await objects.past(object) : [] }
    }
    case 'switch': {
      const object = await objects.find(String(input.id || ''))
      if (!object) throw Object.assign(new Error('找不到这段声音。'), { code: 'NOT_FOUND' })
      return { sessionId: await objects.switchTo(object, String(input.sessionId || '')) }
    }
    case 'archive': case 'restore': {
      const object = await objects.find(String(input.id || ''))
      if (!object || object.kind === 'archive') throw Object.assign(new Error('找不到这段声音的可归档对话。'), { code: 'NOT_FOUND' })
      return objects.setArchived(object, String(input.sessionId || ''), input.op === 'archive')
    }
    // 画布「音色库」那页：一段旁白里也要看全部候选，不带上整页的其它数据。
    case 'voices': return { voices: await objects.library.voices() }
    case 'edit': return objects.library.editSegment(input)
    // 采用中：改用某一版整段旁白（不花钱）。
    case 'adopt': return objects.library.adopt(String(input.projectId || ''), input.version)
    // 音色库 ▶：我的声音的试听用授权样本（不花钱）；别的音色要先在对话里确认才会配一句。
    case 'voice-preview': return { voices: await objects.library.voices() }
    default: throw Object.assign(new Error('无法识别这项操作。'), { code: 'BAD_OP' })
  }
}
